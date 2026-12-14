import type { PointCloudData } from '../../types/pointcloud';
import { computeCloudStats } from '../algorithms/stats';

/**
 * Parse Wavefront OBJ vertices (supports optional per-vertex RGB `v x y z r g b` and vertex normals).
 */
export function parseOBJ(buffer: ArrayBuffer, fileName = 'model.obj'): PointCloudData {
  const t0 = performance.now();
  const text = new TextDecoder('utf-8').decode(buffer);
  const lines = text.split(/\r?\n/);

  const posList: number[] = [];
  const colList: number[] = [];
  let hasColors = false;
  let invalidCount = 0;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line.startsWith('v ')) continue;
    const parts = line.split(/\s+/);
    if (parts.length < 4) continue;
    const x = parseFloat(parts[1]);
    const y = parseFloat(parts[2]);
    const z = parseFloat(parts[3]);
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) {
      invalidCount++;
      continue;
    }
    posList.push(x, y, z);
    if (parts.length >= 7) {
      hasColors = true;
      let r = parseFloat(parts[4]);
      let g = parseFloat(parts[5]);
      let b = parseFloat(parts[6]);
      if (r > 1 || g > 1 || b > 1) {
        r /= 255;
        g /= 255;
        b /= 255;
      }
      colList.push(
        Number.isFinite(r) ? Math.min(1, Math.max(0, r)) : 0.7,
        Number.isFinite(g) ? Math.min(1, Math.max(0, g)) : 0.7,
        Number.isFinite(b) ? Math.min(1, Math.max(0, b)) : 0.7
      );
    } else if (hasColors) {
      colList.push(0.7, 0.7, 0.7);
    }
  }

  const count = posList.length / 3;
  if (count === 0) {
    throw new Error('OBJ file contains 0 vertices');
  }

  const positions = new Float32Array(posList);
  const colors = hasColors && colList.length === posList.length ? new Float32Array(colList) : undefined;
  const stats = computeCloudStats(positions, colors, undefined, undefined, invalidCount);

  return {
    id: crypto.randomUUID ? crypto.randomUUID() : `obj-${Date.now()}`,
    name: fileName,
    format: 'obj',
    count,
    positions,
    colors,
    stats,
    metadata: {
      sourceBytes: buffer.byteLength,
      parseTimeMs: +(performance.now() - t0).toFixed(1),
      originalCount: count,
    },
  };
}
