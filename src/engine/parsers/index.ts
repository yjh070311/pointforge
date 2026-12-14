import type { PointCloudData } from '../../types/pointcloud';
import { parsePLY } from './plyParser';
import { parsePCD } from './pcdParser';
import { parseLAS } from './lasParser';
import { parseOBJ } from './objParser';

export function detectFormat(fileName: string, buffer?: ArrayBuffer): 'ply' | 'pcd' | 'las' | 'obj' {
  const lower = fileName.toLowerCase();
  if (lower.endsWith('.ply')) return 'ply';
  if (lower.endsWith('.pcd')) return 'pcd';
  if (lower.endsWith('.las')) return 'las';
  if (lower.endsWith('.obj')) return 'obj';

  if (buffer && buffer.byteLength >= 4) {
    const head = new TextDecoder('ascii').decode(new Uint8Array(buffer, 0, Math.min(16, buffer.byteLength)));
    if (head.startsWith('ply')) return 'ply';
    if (head.startsWith('LASF')) return 'las';
    if (head.includes('VERSION') || head.startsWith('# .PCD')) return 'pcd';
  }
  return 'obj';
}

export function parsePointCloudBuffer(buffer: ArrayBuffer, fileName: string): PointCloudData {
  const fmt = detectFormat(fileName, buffer);
  switch (fmt) {
    case 'ply': return parsePLY(buffer, fileName);
    case 'pcd': return parsePCD(buffer, fileName);
    case 'las': return parseLAS(buffer, fileName);
    case 'obj': return parseOBJ(buffer, fileName);
  }
}

export { parsePLY, parsePCD, parseLAS, parseOBJ };
export * from './rgbdUnprojector';
