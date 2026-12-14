import { describe, expect, it } from 'vitest';
import { generateIndustrialRgbdDemo } from '../src/engine/algorithms/syntheticDemos';
import { voxelDownsample } from '../src/engine/algorithms/voxelDownsample';
import { statisticalOutlierRemoval } from '../src/engine/algorithms/sorFilter';
import { runProcessingPipeline } from '../src/engine/algorithms/transforms';

describe('Point Cloud Processing Algorithms', () => {
  it('voxelDownsample reduces point count while preserving bounding range and colors', () => {
    const cloud = generateIndustrialRgbdDemo(false);
    const down = voxelDownsample(cloud, 0.08);
    expect(down.count).toBeLessThan(cloud.count * 0.4);
    expect(down.count).toBeGreaterThan(500);
    expect(down.stats.hasColors).toBe(true);
    expect(down.stats.min[0]).toBeGreaterThanOrEqual(cloud.stats.min[0] - 0.01);
    expect(down.stats.max[0]).toBeLessThanOrEqual(cloud.stats.max[0] + 0.01);
  });

  it('statisticalOutlierRemoval removes flying outliers from noisy RGB-D scan', () => {
    const noisy = generateIndustrialRgbdDemo(true);
    // Downsample slightly first for fast unit test
    const down = voxelDownsample(noisy, 0.06);
    const { cloud: cleaned, removedCount } = statisticalOutlierRemoval(down, 12, 1.0);
    expect(removedCount).toBeGreaterThan(50);
    expect(cleaned.count).toBe(down.count - removedCount);
    // Cleaned vertical span should tighten significantly after removing flying specular outliers
    expect(cleaned.stats.size[1]).toBeLessThan(down.stats.size[1]);
  });

  it('runProcessingPipeline applies center/ground alignment + voxel + SOR', () => {
    const noisy = generateIndustrialRgbdDemo(true);
    const { cloud, summary } = runProcessingPipeline(noisy, {
      enableVoxel: true,
      voxelSize: 0.09,
      enableSor: true,
      sorMeanK: 10,
      sorStdRatio: 1.2,
      centerToOrigin: true,
      alignGround: true,
      swapYZ: false,
    });
    expect(cloud.count).toBeGreaterThan(100);
    expect(cloud.stats.min[1]).toBeCloseTo(0, 1);
    expect(summary).toContain('Voxel');
    expect(summary).toContain('SOR');
  });
});
