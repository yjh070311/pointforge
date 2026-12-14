import type { PointCloudData, ProcessingConfig } from '../../types/pointcloud';
import { computeCloudStats } from './stats';
import { voxelDownsample } from './voxelDownsample';
import { statisticalOutlierRemoval } from './sorFilter';

export function transformCloud(
  cloud: PointCloudData,
  opts: { centerToOrigin?: boolean; alignGround?: boolean; swapYZ?: boolean }
): PointCloudData {
  const { centerToOrigin, alignGround, swapYZ } = opts;
  if (!centerToOrigin && !alignGround && !swapYZ) return cloud;

  const n = cloud.count;
  const outPos = new Float32Array(cloud.positions.length);
  const src = cloud.positions;

  for (let i = 0; i < n; i++) {
    const o3 = i * 3;
    const x = src[o3];
    const y = src[o3 + 1];
    const z = src[o3 + 2];
    if (swapYZ) {
      outPos[o3] = x;
      outPos[o3 + 1] = z;
      outPos[o3 + 2] = -y;
    } else {
      outPos[o3] = x;
      outPos[o3 + 1] = y;
      outPos[o3 + 2] = z;
    }
  }

  let stats = computeCloudStats(outPos, cloud.colors, cloud.intensities, cloud.normals, cloud.stats.invalidCount);

  if (centerToOrigin || alignGround) {
    const dx = centerToOrigin ? stats.center[0] : 0;
    const dy = alignGround ? stats.min[1] : centerToOrigin ? stats.center[1] : 0;
    const dz = centerToOrigin ? stats.center[2] : 0;
    for (let i = 0; i < n; i++) {
      const o3 = i * 3;
      outPos[o3] -= dx;
      outPos[o3 + 1] -= dy;
      outPos[o3 + 2] -= dz;
    }
    stats = computeCloudStats(outPos, cloud.colors, cloud.intensities, cloud.normals, cloud.stats.invalidCount);
  }

  return {
    ...cloud,
    positions: outPos,
    stats,
  };
}

export function runProcessingPipeline(
  input: PointCloudData,
  config: ProcessingConfig
): { cloud: PointCloudData; summary: string; durationMs: number } {
  const t0 = performance.now();
  let current = input;
  const steps: string[] = [];

  if (config.swapYZ || config.centerToOrigin || config.alignGround) {
    current = transformCloud(current, {
      swapYZ: config.swapYZ,
      centerToOrigin: config.centerToOrigin,
      alignGround: config.alignGround,
    });
    const tags: string[] = [];
    if (config.swapYZ) tags.push('Z↔Y');
    if (config.centerToOrigin) tags.push('Center');
    if (config.alignGround) tags.push('Ground=0');
    steps.push(tags.join('+'));
  }

  if (config.enableVoxel && config.voxelSize > 0) {
    const before = current.count;
    current = voxelDownsample(current, config.voxelSize);
    steps.push(`Voxel(${config.voxelSize.toFixed(3)}): ${before.toLocaleString()}→${current.count.toLocaleString()}`);
  }

  if (config.enableSor) {
    const { cloud: filtered, removedCount } = statisticalOutlierRemoval(
      current,
      config.sorMeanK,
      config.sorStdRatio
    );
    current = filtered;
    steps.push(`SOR(k=${config.sorMeanK}, σ=${config.sorStdRatio}): -${removedCount.toLocaleString()} outliers`);
  }

  const durationMs = +(performance.now() - t0).toFixed(1);
  const summary = steps.length > 0 ? steps.join(' · ') : 'No operations applied';

  return {
    cloud: {
      ...current,
      id: crypto.randomUUID ? crypto.randomUUID() : `proc-${Date.now()}`,
      metadata: {
        ...current.metadata,
        processTimeMs: durationMs,
        pipelineSummary: summary,
        originalCount: input.metadata?.originalCount ?? input.count,
      },
    },
    summary,
    durationMs,
  };
}
