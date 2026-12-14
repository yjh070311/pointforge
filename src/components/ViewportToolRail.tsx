import React from 'react';
import {
  Axis3d,
  Box,
  Camera,
  Crosshair,
  Grid3x3,
  MousePointer2,
  Palette,
  RotateCw,
  Ruler,
  Scissors,
  SunMoon,
} from 'lucide-react';
import type {
  BackgroundPreset,
  ClipBoxConfig,
  ColorMode,
  ToolMode,
  ViewerSettings,
} from '../types/pointcloud';

interface ViewportToolRailProps {
  toolMode: ToolMode;
  onToolModeChange: (mode: ToolMode) => void;
  clipBox: ClipBoxConfig;
  onToggleClipBox: () => void;
  settings: ViewerSettings;
  onSettingsChange: (next: ViewerSettings) => void;
  onSnapshot: () => void;
  hasErrorData: boolean;
}

const BG_ORDER: BackgroundPreset[] = ['dark', 'light', 'white', 'transparent'];

export const ViewportToolRail: React.FC<ViewportToolRailProps> = ({
  toolMode,
  onToolModeChange,
  clipBox,
  onToggleClipBox,
  settings,
  onSettingsChange,
  onSnapshot,
  hasErrorData,
}) => {
  const cycleColorMode = () => {
    const modes: ColorMode[] = hasErrorData
      ? ['rgb', 'elevation', 'intensity', 'depth', 'error', 'solid']
      : ['rgb', 'elevation', 'intensity', 'depth', 'solid'];
    const idx = modes.indexOf(settings.colorMode);
    const next = modes[(idx + 1) % modes.length];
    onSettingsChange({ ...settings, colorMode: next });
  };

  const cycleBackground = () => {
    const idx = BG_ORDER.indexOf(settings.background);
    const next = BG_ORDER[(idx + 1) % BG_ORDER.length];
    onSettingsChange({ ...settings, background: next });
  };

  return (
    <div className="viewport-tool-rail" role="toolbar" aria-label="视口快捷工具栏">
      <button
        className={`rail-btn ${toolMode === 'orbit' ? 'active' : ''}`}
        onClick={() => onToolModeChange('orbit')}
        title="自由旋转漫游 (Orbit) [Esc]"
        aria-label="漫游模式"
      >
        <MousePointer2 size={15} />
      </button>

      <button
        className={`rail-btn ${toolMode === 'pick' ? 'active' : ''}`}
        onClick={() => onToolModeChange(toolMode === 'pick' ? 'orbit' : 'pick')}
        title="3D 点拾取探针 (读取 XYZ / RGB / 误差) [P]"
        aria-label="点拾取工具"
      >
        <Crosshair size={15} />
      </button>

      <button
        className={`rail-btn ${toolMode === 'measure' ? 'active-amber' : ''}`}
        onClick={() => onToolModeChange(toolMode === 'measure' ? 'orbit' : 'measure')}
        title="3D 两点测距标尺 [M]"
        aria-label="3D 测距标尺"
      >
        <Ruler size={15} />
      </button>

      <button
        className={`rail-btn ${clipBox.enabled ? 'active-amber' : ''}`}
        onClick={onToggleClipBox}
        title="GPU 3D 剖切裁剪盒 (Clip Box)"
        aria-label="开关 3D 裁剪盒"
      >
        <Scissors size={15} />
      </button>

      <div className="rail-divider" />

      <button
        className="rail-btn"
        onClick={cycleColorMode}
        title={`切换着色模式（当前：${settings.colorMode.toUpperCase()}）`}
        aria-label="切换着色模式"
      >
        <Palette size={15} />
      </button>

      <button
        className="rail-btn"
        onClick={cycleBackground}
        title={`切换背景主题（当前：${settings.background}）`}
        aria-label="切换画布背景"
      >
        <SunMoon size={15} />
      </button>

      <button
        className={`rail-btn ${settings.showGrid ? 'active' : ''}`}
        onClick={() => onSettingsChange({ ...settings, showGrid: !settings.showGrid })}
        title="显示 / 隐藏参考网格 [G]"
        aria-label="切换网格"
      >
        <Grid3x3 size={15} />
      </button>

      <button
        className={`rail-btn ${settings.showAxes ? 'active' : ''}`}
        onClick={() => onSettingsChange({ ...settings, showAxes: !settings.showAxes })}
        title="显示 / 隐藏三轴指示器"
        aria-label="切换坐标轴"
      >
        <Axis3d size={15} />
      </button>

      <button
        className={`rail-btn ${settings.showBBox ? 'active' : ''}`}
        onClick={() => onSettingsChange({ ...settings, showBBox: !settings.showBBox })}
        title="显示 / 隐藏包围盒线框 [B]"
        aria-label="切换包围盒"
      >
        <Box size={15} />
      </button>

      <button
        className={`rail-btn ${settings.autoRotate ? 'active-emerald' : ''}`}
        onClick={() => onSettingsChange({ ...settings, autoRotate: !settings.autoRotate })}
        title="开关 360° 自动旋转 [Space]"
        aria-label="切换自动旋转"
      >
        <RotateCw size={15} />
      </button>

      <div className="rail-divider" />

      <button
        className="rail-btn"
        onClick={onSnapshot}
        title="截取高清 PNG 快照"
        aria-label="截取 PNG 快照"
      >
        <Camera size={15} />
      </button>
    </div>
  );
};
