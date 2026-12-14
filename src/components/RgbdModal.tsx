import React, { useEffect, useState } from 'react';
import { Layers, Sparkles, Upload, X } from 'lucide-react';
import type { RgbdIntrinsics } from '../types/pointcloud';
import {
  RGBD_CAMERA_PRESETS,
  type DecodedDepthImage,
  type DecodedRgbImage,
} from '../engine/parsers/rgbdUnprojector';

interface RgbdModalProps {
  initialDepthFile?: File | null;
  initialRgbFile?: File | null;
  initialTargetSlot?: 'A' | 'B';
  onClose: () => void;
  onUnproject: (params: {
    depthPngBuffer?: ArrayBuffer;
    depthDecoded?: DecodedDepthImage;
    rgbDecoded?: DecodedRgbImage | null;
    intrinsics: RgbdIntrinsics;
    name: string;
    targetSlot: 'A' | 'B';
  }) => Promise<void>;
}

async function decodeImageFileToRgba(file: File): Promise<DecodedRgbImage> {
  const bitmap = await createImageBitmap(file);
  const canvas = document.createElement('canvas');
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context unavailable');
  ctx.drawImage(bitmap, 0, 0);
  const imgData = ctx.getImageData(0, 0, bitmap.width, bitmap.height);
  bitmap.close();
  return { width: imgData.width, height: imgData.height, rgba: imgData.data };
}

/**
 * Generates a realistic 320x240 16-bit RealSense-style synthetic depth + RGB test pair in-memory.
 */
function buildSyntheticRgbdPair(): { depth: DecodedDepthImage; rgb: DecodedRgbImage } {
  const width = 320;
  const height = 240;
  const values = new Uint16Array(width * height);
  const rgba = new Uint8ClampedArray(width * height * 4);

  for (let v = 0; v < height; v++) {
    for (let u = 0; u < width; u++) {
      const idx = v * width + u;
      const nx = (u - width / 2) / 110;
      const ny = (v - height / 2) / 110;

      let depthMeters = 1.65 + 0.18 * ny;
      let r = 82, g = 98, b = 118;

      const rSphere = Math.hypot(nx + 0.35, ny);
      if (rSphere < 0.55) {
        const dome = Math.sqrt(Math.max(0, 0.55 * 0.55 - rSphere * rSphere));
        depthMeters -= dome * 0.45;
        r = 56;
        g = 178;
        b = 228;
      }

      const inBlock = Math.abs(nx - 0.55) < 0.36 && Math.abs(ny + 0.05) < 0.42;
      if (inBlock) {
        depthMeters -= 0.24;
        r = 242;
        g = 158;
        b = 64;
        if (Math.abs(ny + 0.05 - (nx - 0.55) * 0.5) < 0.045) {
          depthMeters += 0.09;
          r = 244;
          g = 63;
          b = 94;
        }
      }

      if (u < 6 || u > width - 7 || v < 6 || v > height - 7) {
        values[idx] = 0;
      } else {
        values[idx] = Math.round(depthMeters * 1000);
      }

      const p4 = idx * 4;
      const shade = 0.85 + 0.15 * Math.sin(u * 0.12) * Math.cos(v * 0.12);
      rgba[p4] = Math.min(255, Math.round(r * shade));
      rgba[p4 + 1] = Math.min(255, Math.round(g * shade));
      rgba[p4 + 2] = Math.min(255, Math.round(b * shade));
      rgba[p4 + 3] = 255;
    }
  }
  return {
    depth: { width, height, bitDepth: 16, values },
    rgb: { width, height, rgba },
  };
}

export const RgbdModal: React.FC<RgbdModalProps> = ({
  initialDepthFile = null,
  initialRgbFile = null,
  initialTargetSlot = 'A',
  onClose,
  onUnproject,
}) => {
  const [presetId, setPresetId] = useState(RGBD_CAMERA_PRESETS[0].id);
  const [intrinsics, setIntrinsics] = useState<RgbdIntrinsics>({
    ...RGBD_CAMERA_PRESETS[0].intrinsics,
  });
  const [targetSlot, setTargetSlot] = useState<'A' | 'B'>(initialTargetSlot);
  const [depthFile, setDepthFile] = useState<File | null>(initialDepthFile);
  const [rgbFile, setRgbFile] = useState<File | null>(initialRgbFile);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !loading) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [loading, onClose]);

  const handlePresetChange = (id: string) => {
    setPresetId(id);
    const p = RGBD_CAMERA_PRESETS.find((x) => x.id === id);
    if (p) setIntrinsics({ ...p.intrinsics });
  };

  const handleRun = async () => {
    if (!depthFile) {
      setError('请先选择一张深度图（推荐 16-bit PNG 或 8-bit 灰度深度图）');
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const rgbDecoded = rgbFile ? await decodeImageFileToRgba(rgbFile) : null;
      const isPng = depthFile.name.toLowerCase().endsWith('.png') || depthFile.type === 'image/png';
      if (isPng) {
        const depthPngBuffer = await depthFile.arrayBuffer();
        await onUnproject({
          depthPngBuffer,
          rgbDecoded,
          intrinsics,
          name: depthFile.name.replace(/\.[^.]+$/, '_rgbd.ply'),
          targetSlot,
        });
      } else {
        const decoded = await decodeImageFileToRgba(depthFile);
        const gray = new Uint8Array(decoded.width * decoded.height);
        for (let i = 0; i < gray.length; i++) {
          gray[i] = Math.round(
            0.299 * decoded.rgba[i * 4] + 0.587 * decoded.rgba[i * 4 + 1] + 0.114 * decoded.rgba[i * 4 + 2]
          );
        }
        await onUnproject({
          depthDecoded: { width: decoded.width, height: decoded.height, bitDepth: 8, values: gray },
          rgbDecoded,
          intrinsics: { ...intrinsics, autoNormalize8Bit: true },
          name: depthFile.name.replace(/\.[^.]+$/, '_rgbd.ply'),
          targetSlot,
        });
      }
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  };

  const handleSyntheticTest = async () => {
    setLoading(true);
    setError(null);
    try {
      const { depth, rgb } = buildSyntheticRgbdPair();
      await onUnproject({
        depthDecoded: depth,
        rgbDecoded: rgb,
        intrinsics: {
          fx: 310,
          fy: 310,
          cx: 160,
          cy: 120,
          depthScale: 1000,
          minDepth: 0.2,
          maxDepth: 5.0,
          stride: 1,
          flipY: intrinsics.flipY,
          autoNormalize8Bit: false,
        },
        name: 'synthetic_realsense_16bit_rgbd.ply',
        targetSlot,
      });
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={() => !loading && onClose()}>
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div className="modal-title">
            <Layers size={16} color="#38bdf8" />
            RGB-D 深度图反投影生成 3D 点云
          </div>
          <button className="btn btn-sm" disabled={loading} onClick={onClose} aria-label="关闭 RGB-D 窗口">
            <X size={14} />
          </button>
        </div>

        <div className="modal-body">
          <div className="card">
            <div className="card-header">
              <span>选择深度图与可选对齐 RGB 图像</span>
              <span className="card-subtitle">支持无损 16-bit PNG</span>
            </div>
            <div className="grid-2">
              <label className="option-card" style={{ cursor: 'pointer' }}>
                <span className="option-card-title">
                  <span>深度图 (必选)</span>
                  <Upload size={13} />
                </span>
                <span className="option-card-desc">
                  {depthFile ? depthFile.name : '点击选择 16-bit / 8-bit PNG'}
                </span>
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  style={{ display: 'none' }}
                  onChange={(e) => setDepthFile(e.target.files?.[0] ?? null)}
                />
              </label>

              <label className="option-card" style={{ cursor: 'pointer' }}>
                <span className="option-card-title">
                  <span>彩色 RGB 图 (可选)</span>
                  <Upload size={13} />
                </span>
                <span className="option-card-desc">
                  {rgbFile ? rgbFile.name : '对齐彩色纹理 (PNG / JPG)'}
                </span>
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  style={{ display: 'none' }}
                  onChange={(e) => setRgbFile(e.target.files?.[0] ?? null)}
                />
              </label>
            </div>
          </div>

          <div className="card">
            <div className="card-header">
              <span>目标槽位与坐标系</span>
              <div className="segmented" role="group" aria-label="目标载入槽位">
                <button
                  type="button"
                  className={targetSlot === 'A' ? 'active' : ''}
                  onClick={() => setTargetSlot('A')}
                >
                  载入 Slot A
                </button>
                <button
                  type="button"
                  className={targetSlot === 'B' ? 'active' : ''}
                  onClick={() => setTargetSlot('B')}
                >
                  载入 Slot B (分屏)
                </button>
              </div>
            </div>

            <div
              className="toggle-row"
              onClick={() => setIntrinsics((prev) => ({ ...prev, flipY: !prev.flipY }))}
            >
              <span>翻转 Y 轴 (OpenCV 向下 → Three.js Y-up)</span>
              <button
                type="button"
                role="switch"
                aria-checked={intrinsics.flipY}
                className={`toggle-switch ${intrinsics.flipY ? 'on' : ''}`}
              >
                <span className="toggle-switch-knob" />
              </button>
            </div>
          </div>

          <div className="card">
            <div className="card-header">相机内参预设</div>
            <select
              className="select-clean"
              value={presetId}
              onChange={(e) => handlePresetChange(e.target.value)}
            >
              {RGBD_CAMERA_PRESETS.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label} — {p.description}
                </option>
              ))}
            </select>

            <div className="grid-4">
              {(
                [
                  ['fx', 'fx'],
                  ['fy', 'fy'],
                  ['cx', 'cx'],
                  ['cy', 'cy'],
                ] as const
              ).map(([key, lbl]) => (
                <div className="field-row" key={key}>
                  <span className="stat-label">{lbl}</span>
                  <input
                    className="text-input"
                    type="number"
                    step="0.5"
                    value={intrinsics[key]}
                    onChange={(e) =>
                      setIntrinsics({ ...intrinsics, [key]: parseFloat(e.target.value) || 0 })
                    }
                  />
                </div>
              ))}
            </div>

            <div className="grid-4">
              <div className="field-row">
                <span className="stat-label">Depth Scale</span>
                <input
                  className="text-input"
                  type="number"
                  value={intrinsics.depthScale}
                  onChange={(e) =>
                    setIntrinsics({ ...intrinsics, depthScale: parseFloat(e.target.value) || 1000 })
                  }
                />
              </div>
              <div className="field-row">
                <span className="stat-label">Min (m)</span>
                <input
                  className="text-input"
                  type="number"
                  step="0.05"
                  value={intrinsics.minDepth}
                  onChange={(e) =>
                    setIntrinsics({ ...intrinsics, minDepth: parseFloat(e.target.value) || 0.1 })
                  }
                />
              </div>
              <div className="field-row">
                <span className="stat-label">Max (m)</span>
                <input
                  className="text-input"
                  type="number"
                  step="0.5"
                  value={intrinsics.maxDepth}
                  onChange={(e) =>
                    setIntrinsics({ ...intrinsics, maxDepth: parseFloat(e.target.value) || 6 })
                  }
                />
              </div>
              <div className="field-row">
                <span className="stat-label">采样步长</span>
                <select
                  className="select-clean"
                  value={intrinsics.stride}
                  onChange={(e) =>
                    setIntrinsics({ ...intrinsics, stride: parseInt(e.target.value, 10) })
                  }
                >
                  <option value={1}>1× 全分辨率</option>
                  <option value={2}>2× (1/4 点)</option>
                  <option value={4}>4× (1/16 点)</option>
                </select>
              </div>
            </div>
          </div>

          {error && <div style={{ color: '#fb7185', fontSize: 12 }}>{error}</div>}
        </div>

        <div className="modal-footer" style={{ justifyContent: 'space-between' }}>
          <button className="btn btn-emerald" disabled={loading} onClick={handleSyntheticTest}>
            <Sparkles size={14} />
            1 键生成 16-bit RGB-D 测试对
          </button>
          <div style={{ display: 'flex', gap: 8 }}>
            <button className="btn" disabled={loading} onClick={onClose}>
              取消
            </button>
            <button className="btn btn-primary" disabled={loading || !depthFile} onClick={handleRun}>
              {loading ? '反投影中...' : '生成 3D 点云'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
