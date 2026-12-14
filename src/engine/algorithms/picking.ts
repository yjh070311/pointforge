import type { ClipBoxConfig, PointCloudData } from '../../types/pointcloud';

export interface RayPickHit {
  index: number;
  position: [number, number, number];
  color?: [number, number, number];
  intensity?: number;
  error?: number;
  screenDistPx: number;
}

const CHUNK_SIZE = 4096;

/**
 * WeakMap cache mapping `cloud.positions` -> packed Float32Array of `[cx, cy, cz, radius]`
 * per 4096-point chunk so repeated ray picks over 100k+ points execute in <2ms.
 */
const chunkSphereCache = new WeakMap<Float32Array, Float32Array>();

function getChunkBoundingSpheres(positions: Float32Array, count: number): Float32Array {
  const cached = chunkSphereCache.get(positions);
  if (cached) return cached;

  const numChunks = Math.ceil(count / CHUNK_SIZE);
  const spheres = new Float32Array(numChunks * 4);

  for (let c = 0; c < numChunks; c++) {
    const start = c * CHUNK_SIZE;
    const end = Math.min(count, start + CHUNK_SIZE);

    let minX = Infinity;
    let minY = Infinity;
    let minZ = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    let maxZ = -Infinity;

    for (let i = start; i < end; i++) {
      const i3 = i * 3;
      const x = positions[i3];
      const y = positions[i3 + 1];
      const z = positions[i3 + 2];
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (z < minZ) minZ = z;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
      if (z > maxZ) maxZ = z;
    }

    const cx = 0.5 * (minX + maxX);
    const cy = 0.5 * (minY + maxY);
    const cz = 0.5 * (minZ + maxZ);

    let maxR2 = 0;
    for (let i = start; i < end; i++) {
      const i3 = i * 3;
      const dx = positions[i3] - cx;
      const dy = positions[i3 + 1] - cy;
      const dz = positions[i3 + 2] - cz;
      const r2 = dx * dx + dy * dy + dz * dz;
      if (r2 > maxR2) maxR2 = r2;
    }

    const s4 = c * 4;
    spheres[s4] = cx;
    spheres[s4 + 1] = cy;
    spheres[s4 + 2] = cz;
    spheres[s4 + 3] = Math.sqrt(maxR2);
  }

  chunkSphereCache.set(positions, spheres);
  return spheres;
}

/**
 * Convert normalized [0..1] ClipBoxConfig into world-space AABB bounds for a cloud.
 */
export function computeClipBoxWorldBounds(
  cloud: PointCloudData,
  clipBox: ClipBoxConfig
): { min: [number, number, number]; max: [number, number, number] } {
  const sMin = cloud.stats.min;
  const sSize = cloud.stats.size;
  const eps = 1e-6;
  return {
    min: [
      sMin[0] + Math.min(clipBox.min[0], clipBox.max[0]) * sSize[0] - eps,
      sMin[1] + Math.min(clipBox.min[1], clipBox.max[1]) * sSize[1] - eps,
      sMin[2] + Math.min(clipBox.min[2], clipBox.max[2]) * sSize[2] - eps,
    ],
    max: [
      sMin[0] + Math.max(clipBox.min[0], clipBox.max[0]) * sSize[0] + eps,
      sMin[1] + Math.max(clipBox.min[1], clipBox.max[1]) * sSize[1] + eps,
      sMin[2] + Math.max(clipBox.min[2], clipBox.max[2]) * sSize[2] + eps,
    ],
  };
}

/**
 * Fast chunk-accelerated 3D ray-to-point picker.
 *
 * Uses cached 4096-point chunk bounding spheres (`WeakMap` keyed by `cloud.positions`)
 * to prune non-intersecting point batches in <2ms on 100k+ point clouds.
 * Respects active normalized `clipBox` so clipped/hidden points are never picked.
 */
export function pickNearestPointFromRay(
  cloud: PointCloudData,
  rayOrigin: readonly [number, number, number],
  rayDir: readonly [number, number, number],
  tanHalfFov: number,
  viewportHeight: number,
  clipBox?: ClipBoxConfig,
  pixelRadius = 10,
  worldClipBounds?: { min: readonly [number, number, number]; max: readonly [number, number, number] }
): RayPickHit | null {
  const count = cloud.count;
  if (count === 0) return null;

  const dirLen = Math.hypot(rayDir[0], rayDir[1], rayDir[2]);
  if (dirLen < 1e-12) return null;
  const dx = rayDir[0] / dirLen;
  const dy = rayDir[1] / dirLen;
  const dz = rayDir[2] / dirLen;

  const ox = rayOrigin[0];
  const oy = rayOrigin[1];
  const oz = rayOrigin[2];

  const safeTanHalfFov = Math.max(tanHalfFov, 1e-6);
  const safeHeight = Math.max(viewportHeight, 1);
  const safePixelRadius = Math.max(pixelRadius, 0.5);

  // At depth t along the ray, world radius of 1 screen pixel = (2 * t * tanHalfFov) / viewportHeight
  const pxScale = safeHeight / (2 * safeTanHalfFov);
  const coneSlope = safePixelRadius / pxScale;

  const useClip = Boolean(worldClipBounds || (clipBox && clipBox.enabled));
  let clipMinX = -Infinity;
  let clipMinY = -Infinity;
  let clipMinZ = -Infinity;
  let clipMaxX = Infinity;
  let clipMaxY = Infinity;
  let clipMaxZ = Infinity;

  if (worldClipBounds) {
    const eps = 1e-6;
    clipMinX = worldClipBounds.min[0] - eps;
    clipMinY = worldClipBounds.min[1] - eps;
    clipMinZ = worldClipBounds.min[2] - eps;
    clipMaxX = worldClipBounds.max[0] + eps;
    clipMaxY = worldClipBounds.max[1] + eps;
    clipMaxZ = worldClipBounds.max[2] + eps;
  } else if (useClip && clipBox) {
    const bounds = computeClipBoxWorldBounds(cloud, clipBox);
    clipMinX = bounds.min[0];
    clipMinY = bounds.min[1];
    clipMinZ = bounds.min[2];
    clipMaxX = bounds.max[0];
    clipMaxY = bounds.max[1];
    clipMaxZ = bounds.max[2];
  }

  const positions = cloud.positions;
  const spheres = getChunkBoundingSpheres(positions, count);
  const numChunks = spheres.length / 4;

  let bestIdx = -1;
  let bestT = Infinity;
  let bestScreenPx = Infinity;

  for (let c = 0; c < numChunks; c++) {
    const s4 = c * 4;
    const scx = spheres[s4];
    const scy = spheres[s4 + 1];
    const scz = spheres[s4 + 2];
    const sr = spheres[s4 + 3];

    // Quick clipBox rejection against chunk sphere
    if (useClip) {
      if (
        scx + sr < clipMinX || scx - sr > clipMaxX ||
        scy + sr < clipMinY || scy - sr > clipMaxY ||
        scz + sr < clipMinZ || scz - sr > clipMaxZ
      ) {
        continue;
      }
    }

    const ocx = scx - ox;
    const ocy = scy - oy;
    const ocz = scz - oz;
    const tProj = ocx * dx + ocy * dy + ocz * dz;

    // Entire chunk behind camera
    if (tProj + sr <= 0) continue;

    // Entire chunk farther than current best hit (plus surface tie-break band)
    if (bestIdx >= 0) {
      const surfaceBand = bestT * coneSlope * 1.5;
      if (tProj - sr > bestT + surfaceBand) continue;
    }

    // Perpendicular distance from chunk center to ray
    const px = ocx - tProj * dx;
    const py = ocy - tProj * dy;
    const pz = ocz - tProj * dz;
    const dPerpSq = px * px + py * py + pz * pz;
    const tFar = Math.max(tProj + sr, 0);
    const maxAllowed = sr + tFar * coneSlope;
    if (dPerpSq > maxAllowed * maxAllowed) continue;

    // Inspect points in this chunk
    const start = c * CHUNK_SIZE;
    const end = Math.min(count, start + CHUNK_SIZE);

    for (let i = start; i < end; i++) {
      const i3 = i * 3;
      const vx = positions[i3];
      const vy = positions[i3 + 1];
      const vz = positions[i3 + 2];

      if (useClip) {
        if (
          vx < clipMinX || vx > clipMaxX ||
          vy < clipMinY || vy > clipMaxY ||
          vz < clipMinZ || vz > clipMaxZ
        ) {
          continue;
        }
      }

      const rx = vx - ox;
      const ry = vy - oy;
      const rz = vz - oz;
      const t = rx * dx + ry * dy + rz * dz;
      if (t <= 1e-5) continue;

      const ex = rx - t * dx;
      const ey = ry - t * dy;
      const ez = rz - t * dz;
      const perpSq = ex * ex + ey * ey + ez * ez;
      const maxPerp = t * coneSlope;
      if (perpSq > maxPerp * maxPerp) continue;

      const screenDistPx = (Math.sqrt(perpSq) / t) * pxScale;

      if (bestIdx < 0) {
        bestIdx = i;
        bestT = t;
        bestScreenPx = screenDistPx;
      } else {
        // Foreground occludes background; within same surface depth band prefer smaller screen distance
        const depthBand = bestT * coneSlope * 1.5;
        if (t < bestT - depthBand || (Math.abs(t - bestT) <= depthBand && screenDistPx < bestScreenPx)) {
          bestIdx = i;
          bestT = t;
          bestScreenPx = screenDistPx;
        }
      }
    }
  }

  if (bestIdx < 0) return null;

  const b3 = bestIdx * 3;
  const hit: RayPickHit = {
    index: bestIdx,
    position: [positions[b3], positions[b3 + 1], positions[b3 + 2]],
    screenDistPx: bestScreenPx,
  };

  if (cloud.colors && cloud.colors.length >= b3 + 3) {
    hit.color = [cloud.colors[b3], cloud.colors[b3 + 1], cloud.colors[b3 + 2]];
  }
  if (cloud.intensities && cloud.intensities.length > bestIdx) {
    hit.intensity = cloud.intensities[bestIdx];
  }
  if (cloud.errors && cloud.errors.length > bestIdx) {
    hit.error = cloud.errors[bestIdx];
  }

  return hit;
}
