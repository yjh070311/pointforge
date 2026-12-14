import React, { useEffect, useRef, useState } from 'react';
import {
  Box,
  ChevronDown,
  Columns2,
  Download,
  FolderOpen,
  Github,
  HelpCircle,
  Layers,
  PanelRightClose,
  PanelRightOpen,
  Radar,
  ScanLine,
  Sparkles,
  SplitSquareHorizontal,
  Square,
  Video,
} from 'lucide-react';
import type { ViewMode } from '../types/pointcloud';

interface TopBarProps {
  viewMode: ViewMode;
  onViewModeChange: (mode: ViewMode) => void;
  onOpenFile: (file: File, targetSlot: 'A' | 'B') => void;
  onLoadDemo: (demoId: 'rgbd-pair' | 'lidar' | 'recon') => void;
  onOpenRgbdModal: () => void;
  onOpenExportModal: () => void;
  onOpenRecordModal: () => void;
  hasCloud: boolean;
  inspectorOpen: boolean;
  onToggleInspector: () => void;
  showShortcuts: boolean;
  onToggleShortcuts: () => void;
  onCloseShortcuts: () => void;
}

const SHORTCUT_ITEMS: [string, string][] = [
  ['1 / 2 / 3 / 4', 'ISO / TOP / FRONT / SIDE 视角'],
  ['R', '重置相机视角'],
  ['I', '折叠 / 展开右侧属性面板'],
  ['S', '切换 单屏 / 分屏 / 卷帘 模式'],
  ['P', '3D 点拾取探针 (Pick)'],
  ['M', '3D 两点测距标尺 (Ruler)'],
  ['G / B', '显示/隐藏 网格 / 包围盒'],
  ['Space', '开关 360° 自动旋转'],
  ['Esc', '退出当前工具 / 关闭弹窗'],
];

export const TopBar: React.FC<TopBarProps> = ({
  viewMode,
  onViewModeChange,
  onOpenFile,
  onLoadDemo,
  onOpenRgbdModal,
  onOpenExportModal,
  onOpenRecordModal,
  hasCloud,
  inspectorOpen,
  onToggleInspector,
  showShortcuts,
  onToggleShortcuts,
  onCloseShortcuts,
}) => {
  const inputARef = useRef<HTMLInputElement>(null);
  const demoMenuRef = useRef<HTMLDivElement>(null);
  const shortcutsRef = useRef<HTMLDivElement>(null);
  const [demoMenuOpen, setDemoMenuOpen] = useState(false);

  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (demoMenuRef.current && !demoMenuRef.current.contains(e.target as Node)) {
        setDemoMenuOpen(false);
      }
      if (shortcutsRef.current && !shortcutsRef.current.contains(e.target as Node)) {
        onCloseShortcuts();
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setDemoMenuOpen(false);
        onCloseShortcuts();
      }
    };
    window.addEventListener('mousedown', handleOutside);
    window.addEventListener('keydown', handleEsc);
    return () => {
      window.removeEventListener('mousedown', handleOutside);
      window.removeEventListener('keydown', handleEsc);
    };
  }, [onCloseShortcuts]);

  return (
    <header className="topbar">
      <div className="topbar-left">
        <div className="brand">
          <div className="brand-mark">
            <Box size={15} strokeWidth={2.5} />
          </div>
          <div className="brand-inline">
            <span className="brand-title">PointForge</span>
            <span className="brand-tag">3D QC</span>
          </div>
        </div>

        <input
          ref={inputARef}
          type="file"
          accept=".ply,.pcd,.las,.obj"
          style={{ display: 'none' }}
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) onOpenFile(f, 'A');
            e.target.value = '';
          }}
        />

        <button
          className="btn btn-primary"
          onClick={() => inputARef.current?.click()}
          title="打开本地 .ply / .pcd / .las / .obj 文件"
        >
          <FolderOpen size={13} />
          打开
        </button>

        <button className="btn" onClick={onOpenRgbdModal} title="从 16-bit/8-bit RGB-D 深度图反投影点云">
          <Layers size={13} />
          RGB-D
        </button>

        <div className="dropdown-wrap" ref={demoMenuRef}>
          <button
            className="btn"
            aria-expanded={demoMenuOpen}
            aria-haspopup="menu"
            onClick={() => setDemoMenuOpen((o) => !o)}
          >
            <Sparkles size={13} color="#38bdf8" />
            示例
            <ChevronDown size={12} />
          </button>

          {demoMenuOpen && (
            <div className="dropdown-menu" role="menu">
              <div className="dropdown-header">内置演示数据集</div>
              <button
                className="dropdown-item"
                role="menuitem"
                onClick={() => {
                  onLoadDemo('rgbd-pair');
                  setDemoMenuOpen(false);
                }}
              >
                <ScanLine size={15} className="dropdown-item-icon" />
                <div>
                  <div className="dropdown-item-title">工业 RGB-D 表面缺陷对</div>
                  <div className="dropdown-item-desc">双屏含噪 vs 洁净真值，可直接运行 C2C 误差热图</div>
                </div>
              </button>
              <button
                className="dropdown-item"
                role="menuitem"
                onClick={() => {
                  onLoadDemo('lidar');
                  setDemoMenuOpen(false);
                }}
              >
                <Radar size={15} className="dropdown-item-icon" />
                <div>
                  <div className="dropdown-item-title">64 线城市 LiDAR 街景</div>
                  <div className="dropdown-item-desc">含反射强度通道的自动驾驶道路与车辆点云</div>
                </div>
              </button>
              <button
                className="dropdown-item"
                role="menuitem"
                onClick={() => {
                  onLoadDemo('recon');
                  setDemoMenuOpen(false);
                }}
              >
                <Sparkles size={15} className="dropdown-item-icon" />
                <div>
                  <div className="dropdown-item-title">三维重建稠密扫描（含噪点）</div>
                  <div className="dropdown-item-desc">含 4,500 离群飞点，适合测试 Voxel + SOR 去噪</div>
                </div>
              </button>
            </div>
          )}
        </div>
      </div>

      <div className="topbar-center">
        <div className="segmented" role="group" aria-label="视图模式">
          <button
            className={viewMode === 'single' ? 'active' : ''}
            onClick={() => onViewModeChange('single')}
            title="单屏质检视图 [S]"
          >
            <Square size={12} />
            单屏
          </button>
          <button
            className={viewMode === 'split' ? 'active' : ''}
            onClick={() => onViewModeChange('split')}
            title="左右双模型同步分屏 [S]"
          >
            <Columns2 size={12} />
            分屏
          </button>
          <button
            className={viewMode === 'curtain' ? 'active' : ''}
            onClick={() => onViewModeChange('curtain')}
            title="全幅可拖拽卷帘叠加对比 [S]"
          >
            <SplitSquareHorizontal size={12} />
            卷帘
          </button>
        </div>
      </div>

      <div className="topbar-right">
        <button
          className="btn"
          disabled={!hasCloud}
          onClick={onOpenExportModal}
          title="导出 GLB / PLY / PCD"
        >
          <Download size={13} />
          导出
        </button>

        <button
          className="btn btn-record"
          disabled={!hasCloud}
          onClick={onOpenRecordModal}
          title="360° 转盘与双屏 / 卷帘录屏工作台"
        >
          <Video size={13} />
          录屏
        </button>

        <div className="topbar-sep" />

        <a
          className="btn btn-ghost btn-icon"
          href="https://github.com/yjh070311/pointforge"
          target="_blank"
          rel="noopener noreferrer"
          title="GitHub 仓库 / 源码与 Issue 反馈"
          aria-label="打开 PointForge GitHub 仓库"
        >
          <Github size={15} />
        </a>

        <div className="dropdown-wrap" ref={shortcutsRef}>
          <button
            className={`btn btn-ghost btn-icon ${showShortcuts ? 'active' : ''}`}
            onClick={onToggleShortcuts}
            title="键盘快捷键速查 (?)"
            aria-label="快捷键说明"
          >
            <HelpCircle size={15} />
          </button>

          {showShortcuts && (
            <div className="dropdown-menu align-right shortcuts-popover" role="dialog" aria-label="快捷键速查">
              <div className="dropdown-header">键盘快捷键</div>
              <div className="shortcut-grid">
                {SHORTCUT_ITEMS.map(([keys, desc]) => (
                  <div className="shortcut-row" key={keys}>
                    <span>{desc}</span>
                    <kbd>{keys}</kbd>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        <button
          className={`btn btn-ghost btn-icon ${inspectorOpen ? 'active' : ''}`}
          onClick={onToggleInspector}
          title={inspectorOpen ? '折叠属性面板 [I]' : '展开属性面板 [I]'}
          aria-label={inspectorOpen ? '折叠属性面板' : '展开属性面板'}
        >
          {inspectorOpen ? <PanelRightClose size={15} /> : <PanelRightOpen size={15} />}
        </button>
      </div>
    </header>
  );
};
