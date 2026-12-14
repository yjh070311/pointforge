import React from 'react';
import type { ColormapName, PointCloudData, ViewMode, ViewerSettings } from '../types/pointcloud';

export const COLORMAP_GRADIENTS: Record<ColormapName, string> = {
  turbo:
    'linear-gradient(90deg, #30123b 0%, #4454c4 18%, #28bbec 38%, #62fc6b 58%, #faba39 78%, #d23105 92%, #7a0403 100%)',
  viridis:
    'linear-gradient(90deg, #440154 0%, #3b528b 33%, #21918c 66%, #fde725 100%)',
  plasma:
    'linear-gradient(90deg, #0d0887 0%, #7e03a8 33%, #cc4778 58%, #f89540 80%, #f0f921 100%)',
  grayscale:
    'linear-gradient(90deg, #111827 0%, #6b7280 50%, #f8fafc 100%)',
};

const COLORMAP_ORDER: ColormapName[] = ['turbo', 'viridis', 'plasma', 'grayscale'];

interface ColormapLegendProps {
  cloudA: PointCloudData | null;
  cloudB: PointCloudData | null;
  viewMode: ViewMode;
  settings: ViewerSettings;
  onColormapChange: (cm: ColormapName) => void;
}

export const ColormapLegend: React.FC<ColormapLegendProps> = ({
  cloudA,
  cloudB,
  viewMode,
  settings,
  onColormapChange,
}) => {
  const { colorMode, colormap } = settings;
  if (!cloudA) return null;
  if (colorMode !== 'elevation' && colorMode !== 'intensity' && colorMode !== 'depth' && colorMode !== 'error') {
    return null;
  }

  let title = '';
  let minVal = 0;
  let maxVal = 1;
  let unit = '';
  let decimals = 2;

  const isDual = viewMode !== 'single' && Boolean(cloudB);

  if (colorMode === 'elevation') {
    title = isDual ? '高程 Y (A/B 锁定)' : '高程 Y';
    minVal = isDual && cloudB ? Math.min(cloudA.stats.min[1], cloudB.stats.min[1]) : cloudA.stats.min[1];
    maxVal = isDual && cloudB ? Math.max(cloudA.stats.max[1], cloudB.stats.max[1]) : cloudA.stats.max[1];
    unit = 'm';
    decimals = 2;
  } else if (colorMode === 'intensity') {
    title = '反射强度 / 标量';
    minVal = 0;
    maxVal = 1;
    unit = '';
    decimals = 2;
  } else if (colorMode === 'depth') {
    title = '相机深度 (近 → 远)';
    const refRadius = isDual && cloudB
      ? Math.max(cloudA.stats.boundingRadius, cloudB.stats.boundingRadius)
      : cloudA.stats.boundingRadius;
    minVal = Math.max(0.1, refRadius * 0.4);
    maxVal = Math.max(1.0, refRadius * 4.0);
    unit = 'm';
    decimals = 2;
  } else if (colorMode === 'error') {
    title = 'C2C 几何误差';
    minVal = 0;
    const c2cMax = cloudB?.metadata?.c2c?.p95 ?? cloudA?.metadata?.c2c?.p95 ?? 0.05;
    maxVal = settings.errorScaleMax ?? Math.max(0.001, c2cMax * 1.25);
    unit = 'm';
    decimals = maxVal < 0.1 ? 4 : 3;
  }

  const midVal = (minVal + maxVal) * 0.5;
  const formatTick = (v: number) => `${v.toFixed(decimals)}${unit ? ` ${unit}` : ''}`;

  const cycleColormap = () => {
    const idx = COLORMAP_ORDER.indexOf(colormap);
    onColormapChange(COLORMAP_ORDER[(idx + 1) % COLORMAP_ORDER.length]);
  };

  // For depth mode, shader samples (1.0 - vDepth), so near is right-end color and far is left-end;
  // reverse gradient visually so left tick = minDepth (near) matches shader color!
  const gradient =
    colorMode === 'depth'
      ? COLORMAP_GRADIENTS[colormap].replace('90deg', '270deg')
      : COLORMAP_GRADIENTS[colormap];

  return (
    <div className="colorbar-hud" aria-label="科学色标图例">
      <div className="colorbar-header">
        <span className="colorbar-title">{title}</span>
        <button
          type="button"
          className="colorbar-cycle-btn"
          onClick={cycleColormap}
          title="点击切换科学色带 (Turbo / Viridis / Plasma / Grayscale)"
        >
          {colormap}
        </button>
      </div>
      <div
        className="colorbar-ramp"
        style={{ background: gradient }}
        onClick={cycleColormap}
        title="点击切换色带"
      />
      <div className="colorbar-ticks">
        <span>{formatTick(minVal)}</span>
        <span>{formatTick(midVal)}</span>
        <span>{formatTick(maxVal)}</span>
      </div>
    </div>
  );
};
