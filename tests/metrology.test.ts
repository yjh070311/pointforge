import { describe, expect, it } from 'vitest';
import type { ClipBoxConfig, MeasurementSegment, PointCloudData } from '../src/types/pointcloud';
import { computeCloudStats } from '../src/engine/algorithms/stats';
import { computeCloudToCloudDiff } from '../src/engine/algorithms/cloudDiff';
import { pickNearestPointFromRay } from '../src/engine/algorithms/picking';
import { generateIndustrialRgbdDemo } from '../src/engine/algorithms/syntheticDemos';
import { generateQcJsonReport, generateQcMarkdownReport } from '../src/engine/exporters/qcReportExporter';

function makeTestCloud(
  id: string,
  name: string,
  coords: number[],
  opts?: {
    colors?: number[];
    intensities?: number[];
    errors?: number[];
    invalidCount?: number;
    pipelineSummary?: string;
  }
): PointCloudData {
  const positions = new Float32Array(coords);
  const count = Math.floor(coords.length / 3);
  const colors = opts?.colors ? new Float32Array(opts.colors) : undefined;
  const intensities = opts?.intensities ? new Float32Array(opts.intensities) : undefined;
  const errors = opts?.errors ? new Float32Array(opts.errors) : undefined;
  const stats = computeCloudStats(positions, colors, intensities, undefined, opts?.invalidCount ?? 0);
  return {
    id,
    name,
    format: 'demo',
    count,
    positions,
    colors,
    intensities,
    errors,
    stats,
    metadata: {
      originalCount: count + (opts?.invalidCount ?? 0),
      pipelineSummary: opts?.pipelineSummary,
      parseTimeMs: 4,
    },
  };
}

describe('Cloud-to-Cloud (C2C) Metrology Engine', () => {
  it('returns ~0 error and F-Score = 1 for identical clouds', () => {
    const cloud = generateIndustrialRgbdDemo(false);
    const { errors, stats } = computeCloudToCloudDiff(cloud, cloud);

    expect(errors.length).toBe(cloud.count);
    expect(stats.count).toBe(cloud.count);
    expect(stats.rmse).toBeCloseTo(0, 6);
    expect(stats.mae).toBeCloseTo(0, 6);
    expect(stats.p95).toBeCloseTo(0, 6);
    expect(stats.max).toBeCloseTo(0, 6);
    expect(stats.chamfer).toBeCloseTo(0, 6);
    expect(stats.fScore).toBeCloseTo(1, 6);
    expect(stats.histogram.length).toBe(32);
    expect(stats.histogram.reduce((a, b) => a + b, 0)).toBe(cloud.count);
  });

  it('computes exact MAE, RMSE, Chamfer, and F-Score for a rigidly shifted planar cloud', () => {
    const coordsA: number[] = [];
    const coordsB: number[] = [];
    const shiftY = 0.25;

    // 25x25 planar grid in XZ plane (625 points), shifted perpendicularly along Y
    for (let ix = 0; ix < 25; ix++) {
      for (let iz = 0; iz < 25; iz++) {
        const x = ix * 0.05;
        const z = iz * 0.05;
        coordsA.push(x, 0, z);
        coordsB.push(x, shiftY, z);
      }
    }

    const refA = makeTestCloud('ref-plane', 'plane_ref.ply', coordsA);
    const tgtB = makeTestCloud('tgt-plane', 'plane_shifted.ply', coordsB);

    // Threshold below shift => F-Score should be 0
    const resTight = computeCloudToCloudDiff(refA, tgtB, 0.1);
    expect(resTight.stats.mae).toBeCloseTo(shiftY, 5);
    expect(resTight.stats.rmse).toBeCloseTo(shiftY, 5);
    expect(resTight.stats.p95).toBeCloseTo(shiftY, 5);
    expect(resTight.stats.max).toBeCloseTo(shiftY, 5);
    expect(resTight.stats.chamfer).toBeCloseTo(shiftY, 5);
    expect(resTight.stats.fScore).toBe(0);
    expect(resTight.stats.fThreshold).toBeCloseTo(0.1, 6);

    // Threshold above shift => F-Score should be 1
    const resLoose = computeCloudToCloudDiff(refA, tgtB, 0.3);
    expect(resLoose.stats.mae).toBeCloseTo(shiftY, 5);
    expect(resLoose.stats.rmse).toBeCloseTo(shiftY, 5);
    expect(resLoose.stats.fScore).toBeCloseTo(1, 6);
  });

  it('handles sparse far outliers without Infinity or NaN', () => {
    const coordsA: number[] = [];
    const coordsB: number[] = [];
    for (let i = 0; i < 200; i++) {
      const x = (i % 20) * 0.05;
      const z = Math.floor(i / 20) * 0.05;
      coordsA.push(x, 0, z);
      coordsB.push(x, 0, z);
    }
    // Add an extreme outlier 50 units away along Y (far outside 4-cell shell reach)
    coordsB.push(0, 50, 0);

    const refA = makeTestCloud('ref', 'ref.ply', coordsA);
    const tgtB = makeTestCloud('tgt', 'tgt_outlier.ply', coordsB);

    const { errors, stats } = computeCloudToCloudDiff(refA, tgtB, 0.05);
    expect(Number.isFinite(stats.rmse)).toBe(true);
    expect(Number.isFinite(stats.mae)).toBe(true);
    expect(Number.isFinite(stats.chamfer)).toBe(true);
    expect(errors[errors.length - 1]).toBeCloseTo(50, 4);
    expect(stats.max).toBeCloseTo(50, 4);
    expect(stats.p95).toBeCloseTo(0, 5);
    expect(stats.fScore).toBeGreaterThan(0.95);
  });

  it('evaluates noisy vs clean RGB-D demo clouds with consistent statistical ordering', () => {
    const clean = generateIndustrialRgbdDemo(false);
    const noisy = generateIndustrialRgbdDemo(true);
    const { errors, stats } = computeCloudToCloudDiff(clean, noisy);

    expect(errors.length).toBe(noisy.count);
    expect(stats.mae).toBeGreaterThan(0);
    expect(stats.rmse).toBeGreaterThanOrEqual(stats.mae);
    expect(stats.max).toBeGreaterThanOrEqual(stats.p95);
    expect(stats.chamfer).toBeGreaterThan(0);
    expect(stats.fScore).toBeGreaterThan(0);
    expect(stats.fScore).toBeLessThanOrEqual(1);
    expect(stats.histogram.length).toBe(32);
    expect(stats.histogram.reduce((a, b) => a + b, 0)).toBe(noisy.count);
  });

  it('handles empty clouds gracefully', () => {
    const empty = makeTestCloud('empty', 'empty.ply', []);
    const { errors, stats } = computeCloudToCloudDiff(empty, empty);
    expect(errors.length).toBe(0);
    expect(stats.count).toBe(0);
    expect(stats.rmse).toBe(0);
    expect(stats.histogram.length).toBe(32);
  });
});

describe('Chunk-Accelerated 3D Ray Point Picking', () => {
  it('picks the closest foreground point along a ray and returns all attributes', () => {
    const cloud = makeTestCloud(
      'pick-test',
      'pick.ply',
      [
        0, 0, -2, // index 0: foreground target along -Z
        0, 0, -5, // index 1: occluded background point along -Z
        2, 2, -3, // index 2: off-ray point
      ],
      {
        colors: [1, 0.2, 0.1, 0.1, 1, 0.2, 0.2, 0.3, 1],
        intensities: [0.85, 0.4, 0.1],
        errors: [0.012, 0.09, 0.05],
      }
    );

    const tanHalfFov = Math.tan((45 * Math.PI) / 180 / 2);
    const hit = pickNearestPointFromRay(cloud, [0, 0, 0], [0, 0, -1], tanHalfFov, 800, undefined, 10);

    expect(hit).not.toBeNull();
    expect(hit!.index).toBe(0);
    expect(hit!.position).toEqual([0, 0, -2]);
    expect(hit!.color?.[0]).toBeCloseTo(1, 5);
    expect(hit!.intensity).toBeCloseTo(0.85, 5);
    expect(hit!.error).toBeCloseTo(0.012, 5);
    expect(hit!.screenDistPx).toBeCloseTo(0, 5);
  });

  it('respects active normalized clipBox and ignores clipped points', () => {
    // Points spanning Z in [-5, -2]: index 0 is at z=-2 (normalized z=1.0), index 1 is at z=-5 (normalized z=0.0)
    const cloud = makeTestCloud('clip-test', 'clip.ply', [
      0, 0, -2,
      0, 0, -5,
      1, 1, -3,
    ]);

    const tanHalfFov = Math.tan((45 * Math.PI) / 180 / 2);

    // Clip away the upper half of Z (z > -3.5), hiding index 0 (z = -2) so index 1 (z = -5) is picked
    const clipHideFront: ClipBoxConfig = {
      enabled: true,
      min: [0, 0, 0],
      max: [1, 1, 0.5],
    };
    const hitBack = pickNearestPointFromRay(cloud, [0, 0, 0], [0, 0, -1], tanHalfFov, 800, clipHideFront, 10);
    expect(hitBack).not.toBeNull();
    expect(hitBack!.index).toBe(1);
    expect(hitBack!.position).toEqual([0, 0, -5]);

    // Clip to a region containing neither point on the ray => null
    const clipMissAll: ClipBoxConfig = {
      enabled: true,
      min: [0.5, 0.5, 0],
      max: [1, 1, 1],
    };
    const hitNone = pickNearestPointFromRay(cloud, [0, 0, 0], [0, 0, -1], tanHalfFov, 800, clipMissAll, 10);
    expect(hitNone).toBeNull();
  });

  it('returns null when ray misses all points outside pixelRadius', () => {
    const cloud = makeTestCloud('miss-test', 'miss.ply', [5, 5, -2, -5, -5, -2]);
    const tanHalfFov = Math.tan((45 * Math.PI) / 180 / 2);
    const hit = pickNearestPointFromRay(cloud, [0, 0, 0], [0, 0, -1], tanHalfFov, 800, undefined, 8);
    expect(hit).toBeNull();
  });

  it('accelerates multi-chunk clouds (>10k points) and hits target accurately', () => {
    const count = 12000;
    const coords = new Array<number>(count * 3);
    for (let i = 0; i < count; i++) {
      coords[i * 3] = ((i % 100) - 50) * 0.1;
      coords[i * 3 + 1] = (Math.floor(i / 100) - 60) * 0.1;
      coords[i * 3 + 2] = -4.0;
    }
    // Place a known target point in chunk #2 (index 9001) right on the ray
    const targetIdx = 9001;
    coords[targetIdx * 3] = 0;
    coords[targetIdx * 3 + 1] = 0;
    coords[targetIdx * 3 + 2] = -1.5;

    const cloud = makeTestCloud('multi-chunk', 'chunked.ply', coords);
    const tanHalfFov = Math.tan((45 * Math.PI) / 180 / 2);

    const hit1 = pickNearestPointFromRay(cloud, [0, 0, 0], [0, 0, -1], tanHalfFov, 900, undefined, 10);
    const hit2 = pickNearestPointFromRay(cloud, [0, 0, 0], [0, 0, -1], tanHalfFov, 900, undefined, 10);

    expect(hit1).not.toBeNull();
    expect(hit1!.index).toBe(targetIdx);
    expect(hit2!.index).toBe(targetIdx);
  });
});

describe('QC Audit Report Exporter', () => {
  it('generates Markdown + LaTeX table + JSON reports with geometry, C2C, and ruler measurements', () => {
    const refA = makeTestCloud('slot-a', 'scan_raw_01.ply', [0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 1, 0], {
      invalidCount: 12,
      pipelineSummary: 'Raw Import',
    });
    const tgtB = makeTestCloud('slot-b', 'scan_denoised_01.ply', [0, 0, 0.05, 1, 0, 0.05, 0, 1, 0.05, 1, 1, 0.05], {
      invalidCount: 0,
      pipelineSummary: 'Voxel(0.02) + SOR(16, 1.5)',
    });
    const { stats: c2c } = computeCloudToCloudDiff(refA, tgtB, 0.1);

    const measurements: MeasurementSegment[] = [
      {
        id: 'M-1',
        p1: [0, 0, 0],
        p2: [1, 0, 0],
        distance: 1.0,
        delta: [1, 0, 0],
      },
    ];

    const md = generateQcMarkdownReport({
      cloudA: refA,
      cloudB: tgtB,
      c2c,
      measurements,
      clipBox: { enabled: true, min: [0.1, 0, 0], max: [0.9, 1, 1] },
      generatedAt: '2026-12-13T00:00:00.000Z',
    });

    expect(md).toContain('# PointForge 3D/RGB-D Quality Control Audit Report');
    expect(md).toContain('scan_raw_01.ply');
    expect(md).toContain('scan_denoised_01.ply');
    expect(md).toContain('SANITIZED');
    expect(md).toContain('CLEAN');
    expect(md).toContain('Voxel(0.02) + SOR(16, 1.5)');
    expect(md).toContain('| RMSE |');
    expect(md).toContain('| Chamfer (L1 Sym.) |');
    expect(md).toContain('\\begin{table}[t]');
    expect(md).toContain('scan\\_denoised\\_01.ply');
    expect(md).toContain('\\end{table}');
    expect(md).toContain('M-1');
    expect(md).toContain('Active 3D Clip Box');

    const jsonStr = generateQcJsonReport({
      cloudA: refA,
      cloudB: tgtB,
      c2c,
      measurements,
      generatedAt: '2026-12-13T00:00:00.000Z',
    });
    const parsed = JSON.parse(jsonStr);
    expect(parsed.schemaVersion).toBe('1.0.0');
    expect(parsed.slotA.name).toBe('scan_raw_01.ply');
    expect(parsed.slotA.invalidCount).toBe(12);
    expect(parsed.slotB.name).toBe('scan_denoised_01.ply');
    expect(parsed.c2c.mae).toBeCloseTo(0.05, 5);
    expect(parsed.c2c.rmse).toBeCloseTo(0.05, 5);
    expect(parsed.measurements).toHaveLength(1);
    expect(parsed.measurements[0].distance).toBe(1.0);
    // Ensure heavy TypedArrays were not serialized into JSON
    expect(parsed.slotA.positions).toBeUndefined();
  });
});
