import React, { useEffect, useState } from 'react';
import { Download, X } from 'lucide-react';
import type { ExportOptions, PointCloudData } from '../types/pointcloud';

interface ExportModalProps {
  cloudA: PointCloudData | null;
  cloudB: PointCloudData | null;
  onClose: () => void;
  onExport: (cloud: PointCloudData, options: ExportOptions) => Promise<void>;
}

const FORMAT_CARDS: {
  id: ExportOptions['format'];
  title: string;
  badge: string;
  desc: string;
}[] = [
  {
    id: 'glb-mesh',
    title: 'GLB 2.0 (PPT / Keynote 100% 兼容面片)',
    badge: 'PPT 推荐',
    desc: '将每个点封装为微型四面体网格（自动限 10 万点），PowerPoint / Keynote / Windows 3D 零兼容问题。',
  },
  {
    id: 'glb-points',
    title: 'GLB 2.0 (标准点云 POINTS)',
    badge: 'Web / Blender',
    desc: '体积最小、零三角化开销，适合 Three.js / Babylon.js / Blender / 网页展示嵌入。',
  },
  {
    id: 'ply-binary',
    title: 'PLY (Binary Little Endian)',
    badge: '科研标准',
    desc: 'CloudCompare / Open3D / MeshLab 原生高速读写格式，完整保留顶点坐标与 RGB 颜色。',
  },
  {
    id: 'pcd-binary',
    title: 'PCD v0.7 (Binary)',
    badge: 'ROS / PCL',
    desc: '机器人、自动驾驶与 PCL 点云库标准二进制格式，支持打包 RGB 通道。',
  },
  {
    id: 'ply-ascii',
    title: 'PLY (ASCII 文本)',
    badge: '可读调试',
    desc: '纯文本格式，方便脚本检查与教学示例。',
  },
  {
    id: 'pcd-ascii',
    title: 'PCD v0.7 (ASCII 文本)',
    badge: '可读调试',
    desc: 'PCL 纯文本点云格式。',
  },
];

export const ExportModal: React.FC<ExportModalProps> = ({ cloudA, cloudB, onClose, onExport }) => {
  const [slot, setSlot] = useState<'A' | 'B'>(cloudB ? 'B' : 'A');
  const [format, setFormat] = useState<ExportOptions['format']>('glb-mesh');
  const selectedCloud = slot === 'B' && cloudB ? cloudB : cloudA;
  const hasColors = Boolean(selectedCloud?.stats.hasColors);

  const [includeColors, setIncludeColors] = useState(hasColors);
  const [splatRadius, setSplatRadius] = useState<number>(() =>
    selectedCloud ? Math.max(0.002, +(selectedCloud.stats.boundingRadius * 0.005).toFixed(4)) : 0.01
  );
  const [busy, setBusy] = useState(false);

  // Sync color checkbox and suggested splat radius when slot changes
  useEffect(() => {
    setIncludeColors(hasColors);
    if (selectedCloud) {
      setSplatRadius(Math.max(0.002, +(selectedCloud.stats.boundingRadius * 0.005).toFixed(4)));
    }
  }, [hasColors, selectedCloud]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [busy, onClose]);

  const minSplat = selectedCloud ? Math.max(0.0005, +(selectedCloud.stats.boundingRadius * 0.001).toFixed(4)) : 0.001;
  const maxSplat = selectedCloud ? Math.max(0.02, +(selectedCloud.stats.boundingRadius * 0.025).toFixed(4)) : 0.05;

  const estBytes = (() => {
    if (!selectedCloud) return 0;
    const n = selectedCloud.count;
    const exportColor = hasColors && includeColors;
    if (format === 'glb-mesh') return Math.min(n, 100_000) * (4 * 24 + 48);
    if (format === 'glb-points') return n * (exportColor ? 24 : 12) + 1024;
    if (format === 'ply-binary') return n * (exportColor ? 15 : 12) + 256;
    if (format === 'pcd-binary') return n * (exportColor ? 16 : 12) + 256;
    return n * 38;
  })();

  const handleDownload = async () => {
    if (!selectedCloud) return;
    setBusy(true);
    try {
      await onExport(selectedCloud, {
        format,
        includeColors: hasColors && includeColors,
        includeNormals: true,
        splatRadius: format === 'glb-mesh' ? splatRadius : undefined,
      });
      onClose();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={() => !busy && onClose()}>
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div className="modal-title">
            <Download size={16} color="#38bdf8" />
            本地格式转换与导出
          </div>
          <button className="btn btn-sm" disabled={busy} onClick={onClose} aria-label="关闭导出窗口">
            <X size={14} />
          </button>
        </div>

        <div className="modal-body">
          {cloudA && cloudB && (
            <div className="card">
              <div className="card-header">选择要导出的模型槽位</div>
              <div className="grid-2">
                <button
                  className={`option-card ${slot === 'A' ? 'active' : ''}`}
                  onClick={() => setSlot('A')}
                >
                  <span className="option-card-title">Slot A (原始/当前)</span>
                  <span className="option-card-desc">
                    {cloudA.name} · {cloudA.count.toLocaleString()} pts
                  </span>
                </button>
                <button
                  className={`option-card ${slot === 'B' ? 'active' : ''}`}
                  onClick={() => setSlot('B')}
                >
                  <span className="option-card-title">Slot B (处理/对比)</span>
                  <span className="option-card-desc">
                    {cloudB.name} · {cloudB.count.toLocaleString()} pts
                  </span>
                </button>
              </div>
            </div>
          )}

          <div className="card">
            <div className="card-header">
              <span>目标格式</span>
              <span className="card-subtitle tabular-nums">
                预计体积：{(estBytes / (1024 * 1024)).toFixed(2)} MB
              </span>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {FORMAT_CARDS.map((fc) => (
                <button
                  key={fc.id}
                  className={`option-card ${format === fc.id ? 'active' : ''}`}
                  onClick={() => setFormat(fc.id)}
                >
                  <span className="option-card-title">
                    <span>{fc.title}</span>
                    <span className="attr-pill on">{fc.badge}</span>
                  </span>
                  <span className="option-card-desc">{fc.desc}</span>
                </button>
              ))}
            </div>
          </div>

          {format === 'glb-mesh' && (
            <div className="card">
              <div className="field-row">
                <div className="field-label-line">
                  <span>四面体微粒半径 (Splat Radius)</span>
                  <span className="field-val">{splatRadius.toFixed(4)}</span>
                </div>
                <div className="slider-num-row">
                  <input
                    type="range"
                    min={minSplat}
                    max={maxSplat}
                    step={(maxSplat - minSplat) / 100}
                    value={Math.min(maxSplat, Math.max(minSplat, splatRadius))}
                    onChange={(e) => setSplatRadius(parseFloat(e.target.value))}
                  />
                  <input
                    className="num-inline"
                    type="number"
                    min={0.0001}
                    step={0.001}
                    value={splatRadius}
                    onChange={(e) => {
                      const v = parseFloat(e.target.value);
                      if (Number.isFinite(v) && v > 0) setSplatRadius(v);
                    }}
                  />
                </div>
              </div>
            </div>
          )}

          <div
            className={`toggle-row ${!hasColors ? 'disabled' : ''}`}
            onClick={() => hasColors && setIncludeColors((v) => !v)}
          >
            <span>
              写入顶点颜色 (RGB Vertex Color)
              {!hasColors && (
                <span className="card-subtitle" style={{ marginLeft: 6 }}>
                  当前点云不含 RGB 通道
                </span>
              )}
            </span>
            <button
              type="button"
              role="switch"
              aria-checked={hasColors && includeColors}
              disabled={!hasColors}
              className={`toggle-switch ${hasColors && includeColors ? 'on' : ''}`}
            >
              <span className="toggle-switch-knob" />
            </button>
          </div>
        </div>

        <div className="modal-footer">
          <button className="btn" disabled={busy} onClick={onClose}>
            取消
          </button>
          <button className="btn btn-primary" disabled={!selectedCloud || busy} onClick={handleDownload}>
            <Download size={14} />
            {busy ? 'Worker 打包中...' : '立即本地导出'}
          </button>
        </div>
      </div>
    </div>
  );
};
