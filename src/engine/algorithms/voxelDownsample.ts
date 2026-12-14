import type { PointCloudData } from '../../types/pointcloud';
import { computeCloudStats } from './stats';

/**
 * High-speed O(N) spatial-hash Voxel Grid downsampling using centroid & color averaging.
 * Uses BigInt-free 21-bit packed integer keys (within +/-1M voxels per axis) with fallback string key if exceeded.
 */
export function voxelDownsample(cloud: PointCloudData, voxelSize: number): PointCloudData {
  const safeVoxel = Math.max(voxelSize, 1e-6);
  const inv = 1 / safeVoxel;
  const n = cloud.count;
  const pos = cloud.positions;
  const col = cloud.colors;
  const inten = cloud.intensities;
  const norm = cloud.normals;

  const minX = cloud.stats.min[0];
  const minY = cloud.stats.min[1];
  const minZ = cloud.stats.min[2];

  // Check whether coordinates fit in safe 17-bit positive indices (up to 131,071 bins per axis -> 51-bit JS safe integer!)
  const spanX = (cloud.stats.max[0] - minX) * inv;
  const spanY = (cloud.stats.max[1] - minY) * inv;
  const spanZ = (cloud.stats.max[2] - minZ) * inv;
  const useNumericKey = spanX < 130000 && spanY < 130000 && spanZ < 130000;

  // Store dense index in map -> typed arrays avoid per-voxel object GC overhead!
  const map = new Map<number | string, number>();
  const capacity = Math.min(n, Math.max(1024, Math.ceil(n * 0.6)));
  let accX = new Float64Array(capacity);
  let accY = new Float64Array(capacity);
  let accZ = new Float64Array(capacity);
  let accCount = new Uint32Array(capacity);
  let accR = col ? new Float64Array(capacity) : null;
  let accG = col ? new Float64Array(capacity) : null;
  let accB = col ? new Float64Array(capacity) : null;
  let accI = inten ? new Float64Array(capacity) : null;
  let accNx = norm ? new Float64Array(capacity) : null;
  let accNy = norm ? new Float64Array(capacity) : null;
  let accNz = norm ? new Float64Array(capacity) : null;

  let numVoxels = 0;

  const grow = () => {
    const nextCap = Math.min(n, accX.length * 2);
    const resize64 = (a: Float64Array) => {
      const b = new Float64Array(nextCap);
      b.set(a);
      return b;
    };
    const resize32 = (a: Uint32Array) => {
      const b = new Uint32Array(nextCap);
      b.set(a);
      return b;
    };
    accX = resize64(accX);
    accY = resize64(accY);
    accZ = resize64(accZ);
    accCount = resize32(accCount);
    if (accR && accG && accB) {
      accR = resize64(accR);
      accG = resize64(accG);
      accB = resize64(accB);
    }
    if (accI) accI = resize64(accI);
    if (accNx && accNy && accNz) {
      accNx = resize64(accNx);
      accNy = resize64(accNy);
      accNz = resize64(accNz);
    }
  };

  for (let i = 0; i < n; i++) {
    const o3 = i * 3;
    const x = pos[o3];
    const y = pos[o3 + 1];
    const z = pos[o3 + 2];

    const vx = Math.floor((x - minX) * inv);
    const vy = Math.floor((y - minY) * inv);
    const vz = Math.floor((z - minZ) * inv);

    const key = useNumericKey ? vx + vy * 131072 + vz * 17179869184 : `${vx},${vy},${vz}`;
    let slot = map.get(key);
    if (slot === undefined) {
      if (numVoxels >= accX.length) grow();
      slot = numVoxels++;
      map.set(key, slot);
    }
    accX[slot] += x;
    accY[slot] += y;
    accZ[slot] += z;
    accCount[slot]++;

    if (col && accR && accG && accB) {
      accR[slot] += col[o3];
      accG[slot] += col[o3 + 1];
      accB[slot] += col[o3 + 2];
    }
    if (inten && accI) {
      accI[slot] += inten[i];
    }
    if (norm && accNx && accNy && accNz) {
      accNx[slot] += norm[o3];
      accNy[slot] += norm[o3 + 1];
      accNz[slot] += norm[o3 + 2];
    }
  }

  const outPos = new Float32Array(numVoxels * 3);
  const outCol = col ? new Float32Array(numVoxels * 3) : undefined;
  const outInt = inten ? new Float32Array(numVoxels) : undefined;
  const outNorm = norm ? new Float32Array(numVoxels * 3) : undefined;

  for (let s = 0; s < numVoxels; s++) {
    const c = accCount[s];
    const o3 = s * 3;
    outPos[o3] = accX[s] / c;
    outPos[o3 + 1] = accY[s] / c;
    outPos[o3 + 2] = accZ[s] / c;
    if (outCol && accR && accG && accB) {
      outCol[o3] = accR[s] / c;
      outCol[o3 + 1] = accG[s] / c;
      outCol[o3 + 2] = accB[s] / c;
    }
    if (outInt && accI) {
      outInt[s] = accI[s] / c;
    }
    if (outNorm && accNx && accNy && accNz) {
      const nx = accNx[s], ny = accNy[s], nz = accNz[s];
      const len = Math.hypot(nx, ny, nz) || 1;
      outNorm[o3] = nx / len;
      outNorm[o3 + 1] = ny / len;
      outNorm[o3 + 2] = nz / len;
    }
  }

  const stats = computeCloudStats(outPos, outCol, outInt, outNorm, cloud.stats.invalidCount);
  const { c2c: _staleC2C, ...restMeta } = cloud.metadata ?? {};
  return {
    ...cloud,
    count: numVoxels,
    positions: outPos,
    colors: outCol,
    intensities: outInt,
    normals: outNorm,
    errors: undefined,
    metadata: cloud.metadata ? restMeta : undefined,
    stats,
  };
}
