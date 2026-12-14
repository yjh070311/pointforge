import type { PointCloudData } from '../../types/pointcloud';
import { computeCloudStats } from '../algorithms/stats';

/**
 * Parse ASPRS LAS 1.2 - 1.4 binary files (uncompressed .las).
 * Supports Point Data Record Formats 0, 1, 2, 3, 6, 7, 8, 10 with scale/offset, intensity, and 16-bit RGB.
 */
export function parseLAS(buffer: ArrayBuffer, fileName = 'cloud.las'): PointCloudData {
  const t0 = performance.now();
  if (buffer.byteLength < 227) {
    throw new Error('File too small to be a valid LAS file');
  }

  const view = new DataView(buffer);
  const sig = String.fromCharCode(view.getUint8(0), view.getUint8(1), view.getUint8(2), view.getUint8(3));
  if (sig !== 'LASF') {
    throw new Error(`Invalid LAS signature "${sig}" (expected "LASF")`);
  }

  const versionMajor = view.getUint8(24);
  const versionMinor = view.getUint8(25);
  const pointDataOffset = view.getUint32(96, true);
  const pointFormatRaw = view.getUint8(104);
  const isCompressed = (pointFormatRaw & 0x80) !== 0;
  if (isCompressed) {
    throw new Error('LAZ compressed files require LASzip decompression; please convert to .las or .ply first.');
  }
  const pointFormat = pointFormatRaw & 0x3f;
  const recordLength = view.getUint16(105, true);

  let pointCount = view.getUint32(107, true);
  if (versionMajor === 1 && versionMinor >= 4 && pointCount === 0 && buffer.byteLength >= 255) {
    pointCount = Number(view.getBigUint64(247, true));
  }

  const scaleX = view.getFloat64(131, true);
  const scaleY = view.getFloat64(139, true);
  const scaleZ = view.getFloat64(147, true);
  const offsetX = view.getFloat64(155, true);
  const offsetY = view.getFloat64(163, true);
  const offsetZ = view.getFloat64(171, true);

  const maxPoints = Math.min(pointCount, Math.floor((buffer.byteLength - pointDataOffset) / Math.max(recordLength, 1)));
  if (maxPoints <= 0) {
    throw new Error('LAS file contains 0 readable point records');
  }

  // RGB byte offset within a point record depending on PDRF
  let rgbOffset = -1;
  if (pointFormat === 2) rgbOffset = 20;
  else if (pointFormat === 3 || pointFormat === 5) rgbOffset = 28;
  else if (pointFormat === 7 || pointFormat === 8 || pointFormat === 10) rgbOffset = 30;
  const hasColors = rgbOffset >= 0 && rgbOffset + 6 <= recordLength;

  const positions = new Float32Array(maxPoints * 3);
  const intensities = new Float32Array(maxPoints);
  const colors = hasColors ? new Float32Array(maxPoints * 3) : undefined;

  // Center coordinates using first point offset in float64 to preserve precision for UTM/ECEF surveys!
  const x0 = view.getInt32(pointDataOffset, true) * scaleX + offsetX;
  const y0 = view.getInt32(pointDataOffset + 4, true) * scaleY + offsetY;
  const z0 = view.getInt32(pointDataOffset + 8, true) * scaleZ + offsetZ;
  const useLocalOrigin = Math.abs(x0) > 1e4 || Math.abs(y0) > 1e4 || Math.abs(z0) > 1e4;
  const originX = useLocalOrigin ? x0 : 0;
  const originY = useLocalOrigin ? y0 : 0;
  const originZ = useLocalOrigin ? z0 : 0;

  let maxInt = 0;
  let maxRgb = 0;

  for (let i = 0; i < maxPoints; i++) {
    const base = pointDataOffset + i * recordLength;
    const x = view.getInt32(base, true) * scaleX + offsetX - originX;
    const y = view.getInt32(base + 4, true) * scaleY + offsetY - originY;
    const z = view.getInt32(base + 8, true) * scaleZ + offsetZ - originZ;

    // Convert geospatial Z-up -> Three.js Y-up cleanly (x, z, -y)
    positions[i * 3] = x;
    positions[i * 3 + 1] = z;
    positions[i * 3 + 2] = -y;

    const intensity = view.getUint16(base + 12, true);
    intensities[i] = intensity;
    if (intensity > maxInt) maxInt = intensity;

    if (colors) {
      const r = view.getUint16(base + rgbOffset, true);
      const g = view.getUint16(base + rgbOffset + 2, true);
      const b = view.getUint16(base + rgbOffset + 4, true);
      if (r > maxRgb) maxRgb = r;
      if (g > maxRgb) maxRgb = g;
      if (b > maxRgb) maxRgb = b;
      colors[i * 3] = r;
      colors[i * 3 + 1] = g;
      colors[i * 3 + 2] = b;
    }
  }

  if (maxInt > 0) {
    for (let i = 0; i < maxPoints; i++) intensities[i] /= maxInt;
  }
  if (colors) {
    const rgbDiv = maxRgb > 255 ? 65535 : Math.max(maxRgb, 255);
    for (let i = 0; i < colors.length; i++) colors[i] = Math.min(1, colors[i] / rgbDiv);
  }

  const stats = computeCloudStats(positions, colors, intensities, undefined, 0);
  return {
    id: crypto.randomUUID ? crypto.randomUUID() : `las-${Date.now()}`,
    name: fileName,
    format: 'las',
    count: maxPoints,
    positions,
    colors,
    intensities,
    stats,
    metadata: {
      sourceBytes: buffer.byteLength,
      parseTimeMs: +(performance.now() - t0).toFixed(1),
      originalCount: maxPoints,
      pipelineSummary: useLocalOrigin ? 'UTM/Geospatial auto-centered & Z-up→Y-up' : 'LAS Z-up→Y-up',
    },
  };
}
