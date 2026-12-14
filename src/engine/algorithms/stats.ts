import type { PointCloudStats } from '../../types/pointcloud';

/**
 * Compute bounding box, centroid, bounding radius, elevation histogram, and memory footprint.
 */
export function computeCloudStats(
  positions: Float32Array,
  colors?: Float32Array,
  intensities?: Float32Array,
  normals?: Float32Array,
  invalidCount = 0
): PointCloudStats {
  const count = Math.floor(positions.length / 3);
  if (count === 0) {
    return {
      count: 0,
      invalidCount,
      min: [0, 0, 0],
      max: [0, 0, 0],
      size: [0, 0, 0],
      center: [0, 0, 0],
      boundingRadius: 1,
      hasColors: Boolean(colors && colors.length >= 3),
      hasIntensity: Boolean(intensities && intensities.length >= 1),
      hasNormals: Boolean(normals && normals.length >= 3),
      elevationHistogram: new Array(24).fill(0),
      estimatedMemoryMB: 0,
    };
  }

  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  let sumX = 0, sumY = 0, sumZ = 0;

  for (let i = 0; i < count; i++) {
    const x = positions[i * 3];
    const y = positions[i * 3 + 1];
    const z = positions[i * 3 + 2];
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (z < minZ) minZ = z;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
    if (z > maxZ) maxZ = z;
    sumX += x;
    sumY += y;
    sumZ += z;
  }

  const cx = sumX / count;
  const cy = sumY / count;
  const cz = sumZ / count;

  let maxR2 = 0;
  const bins = 24;
  const hist = new Array<number>(bins).fill(0);
  const ySpan = Math.max(maxY - minY, 1e-6);

  for (let i = 0; i < count; i++) {
    const dx = positions[i * 3] - cx;
    const dy = positions[i * 3 + 1] - cy;
    const dz = positions[i * 3 + 2] - cz;
    const r2 = dx * dx + dy * dy + dz * dz;
    if (r2 > maxR2) maxR2 = r2;

    const bin = Math.min(bins - 1, Math.max(0, Math.floor(((positions[i * 3 + 1] - minY) / ySpan) * bins)));
    hist[bin]++;
  }

  const totalBytes =
    positions.byteLength +
    (colors?.byteLength ?? 0) +
    (intensities?.byteLength ?? 0) +
    (normals?.byteLength ?? 0);

  return {
    count,
    invalidCount,
    min: [minX, minY, minZ],
    max: [maxX, maxY, maxZ],
    size: [maxX - minX, maxY - minY, maxZ - minZ],
    center: [cx, cy, cz],
    boundingRadius: Math.max(Math.sqrt(maxR2), 1e-3),
    hasColors: Boolean(colors && colors.length === count * 3),
    hasIntensity: Boolean(intensities && intensities.length === count),
    hasNormals: Boolean(normals && normals.length === count * 3),
    elevationHistogram: hist,
    estimatedMemoryMB: +(totalBytes / (1024 * 1024)).toFixed(2),
  };
}
