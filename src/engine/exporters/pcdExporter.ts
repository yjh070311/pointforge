import type { PointCloudData } from '../../types/pointcloud';

/**
 * Export PointCloudData to PCD v0.7 (binary or ascii).
 */
export function exportPCD(
  cloud: PointCloudData,
  options: { binary?: boolean; includeColors?: boolean } = {}
): Uint8Array {
  const binary = options.binary ?? true;
  const hasColors = (options.includeColors ?? true) && Boolean(cloud.colors);

  const fields = hasColors ? 'x y z rgb' : 'x y z';
  const sizes = hasColors ? '4 4 4 4' : '4 4 4';
  const types = hasColors ? 'F F F U' : 'F F F';
  const counts = hasColors ? '1 1 1 1' : '1 1 1';

  const header = [
    '# .PCD v0.7 - Point Cloud Data file format (PointForge)',
    'VERSION 0.7',
    `FIELDS ${fields}`,
    `SIZE ${sizes}`,
    `TYPE ${types}`,
    `COUNT ${counts}`,
    `WIDTH ${cloud.count}`,
    'HEIGHT 1',
    'VIEWPOINT 0 0 0 1 0 0 0',
    `POINTS ${cloud.count}`,
    binary ? 'DATA binary' : 'DATA ascii',
    '',
  ].join('\n');

  const headerBytes = new TextEncoder().encode(header);

  if (!binary) {
    const lines: string[] = [];
    for (let i = 0; i < cloud.count; i++) {
      const o3 = i * 3;
      let line = `${cloud.positions[o3].toFixed(5)} ${cloud.positions[o3 + 1].toFixed(5)} ${cloud.positions[o3 + 2].toFixed(5)}`;
      if (hasColors && cloud.colors) {
        const r = Math.round(Math.min(1, Math.max(0, cloud.colors[o3])) * 255);
        const g = Math.round(Math.min(1, Math.max(0, cloud.colors[o3 + 1])) * 255);
        const b = Math.round(Math.min(1, Math.max(0, cloud.colors[o3 + 2])) * 255);
        const packed = ((r << 16) | (g << 8) | b) >>> 0;
        line += ` ${packed}`;
      }
      lines.push(line);
    }
    const body = new TextEncoder().encode(lines.join('\n') + '\n');
    const out = new Uint8Array(headerBytes.byteLength + body.byteLength);
    out.set(headerBytes, 0);
    out.set(body, headerBytes.byteLength);
    return out;
  }

  const stride = hasColors ? 16 : 12;
  const out = new Uint8Array(headerBytes.byteLength + cloud.count * stride);
  out.set(headerBytes, 0);
  const view = new DataView(out.buffer, headerBytes.byteLength);

  for (let i = 0; i < cloud.count; i++) {
    const o3 = i * 3;
    const off = i * stride;
    view.setFloat32(off, cloud.positions[o3], true);
    view.setFloat32(off + 4, cloud.positions[o3 + 1], true);
    view.setFloat32(off + 8, cloud.positions[o3 + 2], true);
    if (hasColors && cloud.colors) {
      const r = Math.round(Math.min(1, Math.max(0, cloud.colors[o3])) * 255);
      const g = Math.round(Math.min(1, Math.max(0, cloud.colors[o3 + 1])) * 255);
      const b = Math.round(Math.min(1, Math.max(0, cloud.colors[o3 + 2])) * 255);
      const packed = ((r << 16) | (g << 8) | b) >>> 0;
      view.setUint32(off + 12, packed, true);
    }
  }
  return out;
}
