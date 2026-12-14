import type { PointCloudData } from '../../types/pointcloud';
import { computeCloudStats } from './stats';

/**
 * Spatial-grid accelerated Statistical Outlier Removal (SOR).
 * For each point, computes mean distance to its K nearest neighbors within expanding 3D grid shells,
 * then removes points whose mean distance > globalMean + stdRatio * globalStd.
 */
export function statisticalOutlierRemoval(
  cloud: PointCloudData,
  meanK = 16,
  stdRatio = 1.5
): { cloud: PointCloudData; removedCount: number } {
  const n = cloud.count;
  const k = Math.max(2, Math.min(64, Math.round(meanK)));
  if (n <= k + 1) {
    return { cloud, removedCount: 0 };
  }

  const pos = cloud.positions;
  const [minX, minY, minZ] = cloud.stats.min;
  const [sizeX, sizeY, sizeZ] = cloud.stats.size;
  const volume = Math.max(sizeX, 1e-3) * Math.max(sizeY, 1e-3) * Math.max(sizeZ, 1e-3);
  const cellSize = Math.max(Math.cbrt((volume / n) * k * 2.2), 1e-4);
  const invCell = 1 / cellSize;

  // Build spatial hash table: cellKey -> array of point indices
  const grid = new Map<string, number[]>();
  const cellCoords = new Int32Array(n * 3);

  for (let i = 0; i < n; i++) {
    const cx = Math.floor((pos[i * 3] - minX) * invCell);
    const cy = Math.floor((pos[i * 3 + 1] - minY) * invCell);
    const cz = Math.floor((pos[i * 3 + 2] - minZ) * invCell);
    cellCoords[i * 3] = cx;
    cellCoords[i * 3 + 1] = cy;
    cellCoords[i * 3 + 2] = cz;
    const key = `${cx},${cy},${cz}`;
    let bucket = grid.get(key);
    if (!bucket) {
      bucket = [];
      grid.set(key, bucket);
    }
    bucket.push(i);
  }

  // Max-heap / insertion-sorted k-best distances buffer (reused per point)
  const bestD2 = new Float64Array(k);
  const meanDists = new Float64Array(n);

  for (let i = 0; i < n; i++) {
    const px = pos[i * 3];
    const py = pos[i * 3 + 1];
    const pz = pos[i * 3 + 2];
    const cx = cellCoords[i * 3];
    const cy = cellCoords[i * 3 + 1];
    const cz = cellCoords[i * 3 + 2];

    let found = 0;
    let worstIdx = 0;
    let worstD2 = -1;

    const considerBucket = (bucket: number[] | undefined) => {
      if (!bucket) return;
      for (let b = 0; b < bucket.length; b++) {
        const j = bucket[b];
        if (j === i) continue;
        const dx = pos[j * 3] - px;
        const dy = pos[j * 3 + 1] - py;
        const dz = pos[j * 3 + 2] - pz;
        const d2 = dx * dx + dy * dy + dz * dz;

        if (found < k) {
          bestD2[found] = d2;
          if (d2 > worstD2) {
            worstD2 = d2;
            worstIdx = found;
          }
          found++;
        } else if (d2 < worstD2) {
          bestD2[worstIdx] = d2;
          // Recompute worst
          let maxVal = bestD2[0];
          let maxPos = 0;
          for (let m = 1; m < k; m++) {
            if (bestD2[m] > maxVal) {
              maxVal = bestD2[m];
              maxPos = m;
            }
          }
          worstD2 = maxVal;
          worstIdx = maxPos;
        }
      }
    };

    // Shell 0 (same cell)
    considerBucket(grid.get(`${cx},${cy},${cz}`));

    // Expanding shells r = 1..3 until we have >= k neighbors
    for (let r = 1; r <= 3; r++) {
      // Stop expanding if we already have k neighbors AND the farthest of those k is strictly inside shell radius
      if (found >= k && worstD2 <= (r - 1) * cellSize * (r - 1) * cellSize) break;
      for (let dx = -r; dx <= r; dx++) {
        for (let dy = -r; dy <= r; dy++) {
          for (let dz = -r; dz <= r; dz++) {
            if (Math.abs(dx) !== r && Math.abs(dy) !== r && Math.abs(dz) !== r) continue;
            considerBucket(grid.get(`${cx + dx},${cy + dy},${cz + dz}`));
          }
        }
      }
      if (found >= k) break;
    }

    if (found === 0) {
      meanDists[i] = Infinity;
    } else {
      let sum = 0;
      for (let m = 0; m < found; m++) sum += Math.sqrt(bestD2[m]);
      meanDists[i] = sum / found;
    }
  }

  // Global mean & standard deviation over finite neighbor distances
  let sumAll = 0;
  let finiteCount = 0;
  for (let i = 0; i < n; i++) {
    if (Number.isFinite(meanDists[i])) {
      sumAll += meanDists[i];
      finiteCount++;
    }
  }
  if (finiteCount === 0) {
    return { cloud, removedCount: 0 };
  }
  const globalMean = sumAll / finiteCount;
  let sumVar = 0;
  for (let i = 0; i < n; i++) {
    if (Number.isFinite(meanDists[i])) {
      const d = meanDists[i] - globalMean;
      sumVar += d * d;
    }
  }
  const globalStd = Math.sqrt(sumVar / finiteCount);
  const threshold = globalMean + stdRatio * globalStd;

  let keepCount = 0;
  const keepMask = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    if (meanDists[i] <= threshold) {
      keepMask[i] = 1;
      keepCount++;
    }
  }

  const outPos = new Float32Array(keepCount * 3);
  const outCol = cloud.colors ? new Float32Array(keepCount * 3) : undefined;
  const outInt = cloud.intensities ? new Float32Array(keepCount) : undefined;
  const outNorm = cloud.normals ? new Float32Array(keepCount * 3) : undefined;

  let w = 0;
  for (let i = 0; i < n; i++) {
    if (!keepMask[i]) continue;
    const o3 = w * 3;
    const s3 = i * 3;
    outPos[o3] = pos[s3];
    outPos[o3 + 1] = pos[s3 + 1];
    outPos[o3 + 2] = pos[s3 + 2];
    if (outCol && cloud.colors) {
      outCol[o3] = cloud.colors[s3];
      outCol[o3 + 1] = cloud.colors[s3 + 1];
      outCol[o3 + 2] = cloud.colors[s3 + 2];
    }
    if (outInt && cloud.intensities) {
      outInt[w] = cloud.intensities[i];
    }
    if (outNorm && cloud.normals) {
      outNorm[o3] = cloud.normals[s3];
      outNorm[o3 + 1] = cloud.normals[s3 + 1];
      outNorm[o3 + 2] = cloud.normals[s3 + 2];
    }
    w++;
  }

  const stats = computeCloudStats(outPos, outCol, outInt, outNorm, cloud.stats.invalidCount);
  const { c2c: _staleC2C, ...restMeta } = cloud.metadata ?? {};
  return {
    cloud: {
      ...cloud,
      count: keepCount,
      positions: outPos,
      colors: outCol,
      intensities: outInt,
      normals: outNorm,
      errors: undefined,
      metadata: cloud.metadata ? restMeta : undefined,
      stats,
    },
    removedCount: n - keepCount,
  };
}
