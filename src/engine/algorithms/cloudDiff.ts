import type { C2CStats, PointCloudData } from '../../types/pointcloud';

export interface C2CDiffResult {
  errors: Float32Array;
  stats: C2CStats;
}

const CELL_BIAS = 65536; // 2^16 -> supports cell coords in [-65536, 65535]
const CELL_STRIDE = 131072; // 2^17 -> 2^51 < Number.MAX_SAFE_INTEGER (2^53 - 1)
const MAX_SHELL_RADIUS = 4;
const MAX_REVERSE_SAMPLES = 25000;
const COARSE_FALLBACK_SAMPLES = 2048;
const HISTOGRAM_BINS = 32;

function packCellKey(cx: number, cy: number, cz: number): number {
  const bx = cx + CELL_BIAS;
  const by = cy + CELL_BIAS;
  const bz = cz + CELL_BIAS;
  if (
    bx < 0 || bx >= CELL_STRIDE ||
    by < 0 || by >= CELL_STRIDE ||
    bz < 0 || bz >= CELL_STRIDE
  ) {
    return -1;
  }
  return (bx * CELL_STRIDE + by) * CELL_STRIDE + bz;
}

class SpatialHashIndex {
  readonly count: number;
  readonly positions: Float32Array;
  readonly minX: number;
  readonly minY: number;
  readonly minZ: number;
  readonly maxX: number;
  readonly maxY: number;
  readonly maxZ: number;
  readonly cellSize: number;
  readonly invCell: number;
  readonly minCx: number;
  readonly maxCx: number;
  readonly minCy: number;
  readonly maxCy: number;
  readonly minCz: number;
  readonly maxCz: number;
  readonly grid: Map<number, number[]>;
  readonly coarseSamples: Int32Array;

  constructor(cloud: PointCloudData) {
    this.count = cloud.count;
    this.positions = cloud.positions;
    const [minX, minY, minZ] = cloud.stats.min;
    const [maxX, maxY, maxZ] = cloud.stats.max;
    const [sizeX, sizeY, sizeZ] = cloud.stats.size;
    this.minX = minX;
    this.minY = minY;
    this.minZ = minZ;
    this.maxX = maxX;
    this.maxY = maxY;
    this.maxZ = maxZ;

    // Derive cell size robust for both volumetric 3D and thin planar/linear clouds
    const maxSpan = Math.max(sizeX, sizeY, sizeZ, 1e-4);
    const effX = Math.max(sizeX, maxSpan * 0.01);
    const effY = Math.max(sizeY, maxSpan * 0.01);
    const effZ = Math.max(sizeZ, maxSpan * 0.01);
    const effVol = effX * effY * effZ;
    const densityCell = Math.cbrt((effVol / Math.max(this.count, 1)) * 8);
    this.cellSize = Math.max(densityCell, maxSpan / 256, 1e-5);
    this.invCell = 1 / this.cellSize;

    const grid = new Map<number, number[]>();
    let minCx = Infinity;
    let maxCx = -Infinity;
    let minCy = Infinity;
    let maxCy = -Infinity;
    let minCz = Infinity;
    let maxCz = -Infinity;

    const pos = this.positions;
    for (let i = 0; i < this.count; i++) {
      const i3 = i * 3;
      const cx = Math.floor((pos[i3] - minX) * this.invCell);
      const cy = Math.floor((pos[i3 + 1] - minY) * this.invCell);
      const cz = Math.floor((pos[i3 + 2] - minZ) * this.invCell);
      if (cx < minCx) minCx = cx;
      if (cx > maxCx) maxCx = cx;
      if (cy < minCy) minCy = cy;
      if (cy > maxCy) maxCy = cy;
      if (cz < minCz) minCz = cz;
      if (cz > maxCz) maxCz = cz;

      const key = packCellKey(cx, cy, cz);
      if (key === -1) continue;
      let bucket = grid.get(key);
      if (!bucket) {
        bucket = [];
        grid.set(key, bucket);
      }
      bucket.push(i);
    }

    this.grid = grid;
    this.minCx = Number.isFinite(minCx) ? minCx : 0;
    this.maxCx = Number.isFinite(maxCx) ? maxCx : 0;
    this.minCy = Number.isFinite(minCy) ? minCy : 0;
    this.maxCy = Number.isFinite(maxCy) ? maxCy : 0;
    this.minCz = Number.isFinite(minCz) ? minCz : 0;
    this.maxCz = Number.isFinite(maxCz) ? maxCz : 0;

    // Stratified coarse sample indices for fallback on far outliers
    const sampleCount = Math.min(this.count, COARSE_FALLBACK_SAMPLES);
    const coarseSamples = new Int32Array(sampleCount);
    if (sampleCount > 0) {
      const step = this.count / sampleCount;
      for (let s = 0; s < sampleCount; s++) {
        coarseSamples[s] = Math.min(this.count - 1, Math.floor(s * step));
      }
    }
    this.coarseSamples = coarseSamples;
  }

  private scanBucket(
    cx: number,
    cy: number,
    cz: number,
    px: number,
    py: number,
    pz: number,
    bestD2: number
  ): number {
    const key = packCellKey(cx, cy, cz);
    if (key === -1) return bestD2;
    const bucket = this.grid.get(key);
    if (!bucket) return bestD2;
    const pos = this.positions;
    for (let b = 0; b < bucket.length; b++) {
      const j3 = bucket[b] * 3;
      const dx = pos[j3] - px;
      const dy = pos[j3 + 1] - py;
      const dz = pos[j3 + 2] - pz;
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 < bestD2) bestD2 = d2;
    }
    return bestD2;
  }

  private scanNeighborhood(
    centerCx: number,
    centerCy: number,
    centerCz: number,
    radius: number,
    px: number,
    py: number,
    pz: number,
    bestD2: number
  ): number {
    for (let dx = -radius; dx <= radius; dx++) {
      const nx = centerCx + dx;
      if (nx < this.minCx || nx > this.maxCx) continue;
      for (let dy = -radius; dy <= radius; dy++) {
        const ny = centerCy + dy;
        if (ny < this.minCy || ny > this.maxCy) continue;
        for (let dz = -radius; dz <= radius; dz++) {
          const nz = centerCz + dz;
          if (nz < this.minCz || nz > this.maxCz) continue;
          bestD2 = this.scanBucket(nx, ny, nz, px, py, pz, bestD2);
        }
      }
    }
    return bestD2;
  }

  nearestDistance(px: number, py: number, pz: number): number {
    if (this.count === 0) return 0;

    const cx = Math.floor((px - this.minX) * this.invCell);
    const cy = Math.floor((py - this.minY) * this.invCell);
    const cz = Math.floor((pz - this.minZ) * this.invCell);

    let bestD2 = Infinity;

    const withinShellReach =
      cx >= this.minCx - MAX_SHELL_RADIUS &&
      cx <= this.maxCx + MAX_SHELL_RADIUS &&
      cy >= this.minCy - MAX_SHELL_RADIUS &&
      cy <= this.maxCy + MAX_SHELL_RADIUS &&
      cz >= this.minCz - MAX_SHELL_RADIUS &&
      cz <= this.maxCz + MAX_SHELL_RADIUS;

    if (withinShellReach) {
      // Shell 0 (same cell)
      bestD2 = this.scanBucket(cx, cy, cz, px, py, pz, bestD2);

      // Expanding shells r = 1..MAX_SHELL_RADIUS with exact early termination
      for (let r = 1; r <= MAX_SHELL_RADIUS; r++) {
        const minShellDist = (r - 1) * this.cellSize;
        if (bestD2 <= minShellDist * minShellDist) break;

        for (let dx = -r; dx <= r; dx++) {
          const nx = cx + dx;
          if (nx < this.minCx || nx > this.maxCx) continue;
          const absDx = Math.abs(dx);
          for (let dy = -r; dy <= r; dy++) {
            const ny = cy + dy;
            if (ny < this.minCy || ny > this.maxCy) continue;
            const absDy = Math.abs(dy);
            for (let dz = -r; dz <= r; dz++) {
              if (absDx !== r && absDy !== r && Math.abs(dz) !== r) continue;
              const nz = cz + dz;
              if (nz < this.minCz || nz > this.maxCz) continue;
              bestD2 = this.scanBucket(nx, ny, nz, px, py, pz, bestD2);
            }
          }
        }
      }
    }

    // Fallback for sparse outliers or large rigid shifts outside 4-cell reach
    if (!Number.isFinite(bestD2)) {
      // 1. Clamp to grid bounds and inspect local 3x3x3 neighborhood (O(1) exact hit for planar shifts)
      const clampedCx = Math.max(this.minCx, Math.min(this.maxCx, cx));
      const clampedCy = Math.max(this.minCy, Math.min(this.maxCy, cy));
      const clampedCz = Math.max(this.minCz, Math.min(this.maxCz, cz));
      bestD2 = this.scanNeighborhood(clampedCx, clampedCy, clampedCz, 1, px, py, pz, bestD2);

      // Lower bound on squared distance to the cloud AABB; if we already hit it, it's globally optimal
      const bx = px < this.minX ? this.minX - px : px > this.maxX ? px - this.maxX : 0;
      const by = py < this.minY ? this.minY - py : py > this.maxY ? py - this.maxY : 0;
      const bz = pz < this.minZ ? this.minZ - pz : pz > this.maxZ ? pz - this.maxZ : 0;
      const aabbDistSq = bx * bx + by * by + bz * bz;

      if (bestD2 > aabbDistSq + 1e-9) {
        const pos = this.positions;
        if (this.count <= 4096) {
          // Small cloud: exact linear scan is sub-millisecond
          for (let j = 0; j < this.count; j++) {
            const j3 = j * 3;
            const dx = pos[j3] - px;
            const dy = pos[j3 + 1] - py;
            const dz = pos[j3 + 2] - pz;
            const d2 = dx * dx + dy * dy + dz * dz;
            if (d2 < bestD2) bestD2 = d2;
          }
        } else {
          // Large cloud: stratified coarse scan + 5x5x5 cell refinement around nearest sample
          let bestSampleIdx = -1;
          let bestSampleD2 = bestD2;
          const samples = this.coarseSamples;
          for (let s = 0; s < samples.length; s++) {
            const idx = samples[s];
            const j3 = idx * 3;
            const dx = pos[j3] - px;
            const dy = pos[j3 + 1] - py;
            const dz = pos[j3 + 2] - pz;
            const d2 = dx * dx + dy * dy + dz * dz;
            if (d2 < bestSampleD2) {
              bestSampleD2 = d2;
              bestSampleIdx = idx;
            }
          }
          if (bestSampleD2 < bestD2) bestD2 = bestSampleD2;
          if (bestSampleIdx >= 0) {
            const s3 = bestSampleIdx * 3;
            const scx = Math.floor((pos[s3] - this.minX) * this.invCell);
            const scy = Math.floor((pos[s3 + 1] - this.minY) * this.invCell);
            const scz = Math.floor((pos[s3 + 2] - this.minZ) * this.invCell);
            bestD2 = this.scanNeighborhood(scx, scy, scz, 2, px, py, pz, bestD2);
          }
        }
      }
    }

    return Number.isFinite(bestD2) && bestD2 >= 0 ? Math.sqrt(bestD2) : 0;
  }
}

/**
 * Spatial-grid accelerated Cloud-to-Cloud (C2C) Nearest-Neighbor distance engine.
 *
 * Computes:
 * - Per-point NN distance from each point in `targetB` to its nearest neighbor in `refA` (`errors`)
 * - Sampled reverse NN distance `refA -> targetB` (up to 25k stratified samples) for symmetric
 *   Chamfer Distance and F-Score@tau
 * - Summary metrics: `rmse`, `mae`, `p95`, `max`, `chamfer`, `fScore`, `fThreshold`, 32-bin `histogram`, `durationMs`
 */
export function computeCloudToCloudDiff(
  refA: PointCloudData,
  targetB: PointCloudData,
  fThreshold?: number
): C2CDiffResult {
  const t0 = performance.now();
  const nA = refA.count;
  const nB = targetB.count;

  const tau =
    fThreshold !== undefined && Number.isFinite(fThreshold) && fThreshold > 0
      ? fThreshold
      : Math.max(refA.stats.boundingRadius * 0.015, 1e-4);

  const errors = new Float32Array(nB);

  if (nA === 0 || nB === 0) {
    return {
      errors,
      stats: {
        count: nB,
        rmse: 0,
        mae: 0,
        p95: 0,
        max: 0,
        chamfer: 0,
        fScore: 0,
        fThreshold: tau,
        histogram: new Array<number>(HISTOGRAM_BINS).fill(0),
        durationMs: Math.round(performance.now() - t0),
      },
    };
  }

  // Forward pass: targetB -> refA
  const indexA = new SpatialHashIndex(refA);
  const posB = targetB.positions;

  let sumErr = 0;
  let sumErrSq = 0;
  let maxErr = 0;
  let precisionHits = 0;

  for (let i = 0; i < nB; i++) {
    const i3 = i * 3;
    const d = indexA.nearestDistance(posB[i3], posB[i3 + 1], posB[i3 + 2]);
    errors[i] = d;
    sumErr += d;
    sumErrSq += d * d;
    if (d > maxErr) maxErr = d;
    if (d <= tau) precisionHits++;
  }

  const mae = sumErr / nB;
  const rmse = Math.sqrt(sumErrSq / nB);
  const precision = precisionHits / nB;

  // P95 percentile
  const sorted = new Float32Array(errors);
  sorted.sort();
  const p95Idx = Math.min(nB - 1, Math.floor(0.95 * (nB - 1)));
  const p95 = sorted[p95Idx];

  // Reverse pass: refA -> targetB (stratified up to MAX_REVERSE_SAMPLES)
  const indexB = new SpatialHashIndex(targetB);
  const posA = refA.positions;
  const revCount = Math.min(nA, MAX_REVERSE_SAMPLES);
  const revStep = nA / revCount;

  let sumRev = 0;
  let recallHits = 0;
  for (let s = 0; s < revCount; s++) {
    const idx = Math.min(nA - 1, Math.floor(s * revStep));
    const i3 = idx * 3;
    const d = indexB.nearestDistance(posA[i3], posA[i3 + 1], posA[i3 + 2]);
    sumRev += d;
    if (d <= tau) recallHits++;
  }

  const meanRev = sumRev / revCount;
  const recall = recallHits / revCount;

  // Symmetric L1 Chamfer distance & F-Score@tau
  const chamfer = 0.5 * (mae + meanRev);
  const fScore = precision + recall > 0 ? (2 * precision * recall) / (precision + recall) : 0;

  // 32-bin error histogram spanning [0, maxErr]
  const histogram = new Array<number>(HISTOGRAM_BINS).fill(0);
  const histSpan = Math.max(maxErr, 1e-6);
  for (let i = 0; i < nB; i++) {
    const bin = Math.min(HISTOGRAM_BINS - 1, Math.max(0, Math.floor((errors[i] / histSpan) * HISTOGRAM_BINS)));
    histogram[bin]++;
  }

  const durationMs = Math.max(0, Math.round(performance.now() - t0));

  return {
    errors,
    stats: {
      count: nB,
      rmse,
      mae,
      p95,
      max: maxErr,
      chamfer,
      fScore,
      fThreshold: tau,
      histogram,
      durationMs,
    },
  };
}
