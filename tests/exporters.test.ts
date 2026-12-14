import { describe, expect, it } from 'vitest';
import { computeCloudStats } from '../src/engine/algorithms/stats';
import { exportGLB } from '../src/engine/exporters/glbExporter';
import { exportPLY } from '../src/engine/exporters/plyExporter';
import { exportPCD } from '../src/engine/exporters/pcdExporter';
import { parsePLY, parsePCD } from '../src/engine/parsers';
import type { PointCloudData } from '../src/types/pointcloud';

function makeTinyCloud(): PointCloudData {
  const positions = new Float32Array([0, 0, 0, 1, 2, 3, -1, 0.5, 2]);
  const colors = new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 1]);
  return {
    id: 'tiny',
    name: 'tiny.ply',
    format: 'ply',
    count: 3,
    positions,
    colors,
    stats: computeCloudStats(positions, colors),
  };
}

describe('Exporters (GLB / PLY / PCD)', () => {
  it('exports valid GLB 2.0 binary in both POINTS and PPT-compatible MESH modes', () => {
    const cloud = makeTinyCloud();

    for (const mode of ['points', 'mesh'] as const) {
      const glb = exportGLB(cloud, { mode, includeColors: true });
      const view = new DataView(glb.buffer, glb.byteOffset, glb.byteLength);
      // Magic 'glTF', version 2, exact total length
      expect(view.getUint32(0, true)).toBe(0x46546c67);
      expect(view.getUint32(4, true)).toBe(2);
      expect(view.getUint32(8, true)).toBe(glb.byteLength);

      const jsonLen = view.getUint32(12, true);
      expect(view.getUint32(16, true)).toBe(0x4e4f534a); // JSON
      const jsonStr = new TextDecoder().decode(glb.subarray(20, 20 + jsonLen)).trim();
      const gltf = JSON.parse(jsonStr);

      expect(gltf.asset.version).toBe('2.0');
      expect(gltf.meshes[0].primitives[0].mode).toBe(mode === 'points' ? 0 : 4);
      if (mode === 'mesh') {
        expect(gltf.meshes[0].primitives[0].indices).toBeDefined();
      }
    }
  });

  it('round-trips PLY binary and ASCII losslessly', () => {
    const cloud = makeTinyCloud();
    for (const binary of [true, false]) {
      const bytes = exportPLY(cloud, { binary, includeColors: true });
      const parsed = parsePLY(bytes.buffer as ArrayBuffer, 'roundtrip.ply');
      expect(parsed.count).toBe(3);
      expect(parsed.positions[3]).toBeCloseTo(1, 3);
      expect(parsed.positions[4]).toBeCloseTo(2, 3);
      expect(parsed.colors![0]).toBeCloseTo(1, 2);
      expect(parsed.colors![4]).toBeCloseTo(1, 2);
    }
  });

  it('round-trips PCD binary and ASCII losslessly', () => {
    const cloud = makeTinyCloud();
    for (const binary of [true, false]) {
      const bytes = exportPCD(cloud, { binary, includeColors: true });
      const parsed = parsePCD(bytes.buffer as ArrayBuffer, 'roundtrip.pcd');
      expect(parsed.count).toBe(3);
      expect(parsed.positions[6]).toBeCloseTo(-1, 3);
      expect(parsed.colors![8]).toBeCloseTo(1, 2);
    }
  });
});
