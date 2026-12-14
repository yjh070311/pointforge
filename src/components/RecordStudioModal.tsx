import React, { useEffect, useRef, useState } from 'react';
import { Download, Film, Play, Square, X } from 'lucide-react';
import type { BackgroundPreset, RecordConfig, ViewMode } from '../types/pointcloud';
import { recordTurntableVideo, type FrameRenderer, type RecordResult } from '../recorder/videoRecorder';

interface RecordStudioModalProps {
  renderer: FrameRenderer | null;
  viewMode: ViewMode;
  hasCloudB: boolean;
  defaultBackground: BackgroundPreset;
  defaultLabelA: string;
  defaultLabelB: string;
  onClose: () => void;
}

const RES_PRESETS = [
  { label: '1280 × 720 (HD 16:9)', w: 1280, h: 720 },
  { label: '1920 × 1080 (Full HD 16:9)', w: 1920, h: 1080 },
  { label: '1080 × 1080 (正方形 / 论文配图)', w: 1080, h: 1080 },
  { label: '720 × 480 (轻量 GIF 推荐)', w: 720, h: 480 },
];

export const RecordStudioModal: React.FC<RecordStudioModalProps> = ({
  renderer,
  viewMode,
  hasCloudB,
  defaultBackground,
  defaultLabelA,
  defaultLabelB,
  onClose,
}) => {
  const [config, setConfig] = useState<RecordConfig>({
    format: 'mp4',
    width: 1280,
    height: 720,
    fps: 30,
    durationSec: 4,
    orbitTurns: 1,
    elevationDeg: 24,
    background: defaultBackground,
    showLabels: true,
    labelA: defaultLabelA,
    labelB: defaultLabelB,
    splitMode: viewMode !== 'single' && hasCloudB,
    curtainSweep: viewMode === 'curtain' && hasCloudB,
  });

  const [recording, setRecording] = useState(false);
  const [progress, setProgress] = useState(0);
  const [statusText, setStatusText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{ url: string; meta: RecordResult } | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const resultUrlRef = useRef<string | null>(null);

  const webcodecsSupported = typeof VideoEncoder !== 'undefined' && typeof VideoFrame !== 'undefined';

  // Keep latest result URL tracked and revoke on unmount to prevent memory leaks
  useEffect(() => {
    resultUrlRef.current = result?.url ?? null;
  }, [result]);

  useEffect(() => {
    return () => {
      if (resultUrlRef.current) {
        URL.revokeObjectURL(resultUrlRef.current);
      }
    };
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !recording) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [recording, onClose]);

  const handleStart = async () => {
    if (!renderer) return;
    if (result) URL.revokeObjectURL(result.url);
    setResult(null);
    setError(null);
    setRecording(true);
    setProgress(0);

    const ctrl = new AbortController();
    abortRef.current = ctrl;

    try {
      const res = await recordTurntableVideo(
        renderer,
        config,
        (ratio, label) => {
          setProgress(ratio);
          setStatusText(label);
        },
        ctrl.signal
      );
      const url = URL.createObjectURL(res.blob);
      setResult({ url, meta: res });
      setStatusText(`录制完成！使用编码器：${res.encoderUsed}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setRecording(false);
      abortRef.current = null;
    }
  };

  const handleCancel = () => {
    abortRef.current?.abort();
  };

  const handleDownload = () => {
    if (!result) return;
    const a = document.createElement('a');
    a.href = result.url;
    const tag = config.curtainSweep ? 'curtain_sweep' : config.splitMode ? 'split_compare' : 'turntable_360';
    a.download = `pointforge_${tag}${result.meta.ext}`;
    a.click();
  };

  return (
    <div className="modal-backdrop" onClick={() => !recording && onClose()}>
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div className="modal-title">
            <Film size={16} color="#fb7185" />
            360° 与双屏 / 卷帘录屏工作台 (WebCodecs)
          </div>
          <button className="btn btn-sm" disabled={recording} onClick={onClose} aria-label="关闭录屏窗口">
            <X size={14} />
          </button>
        </div>

        <div className="modal-body">
          <div className="card">
            <div className="card-header">
              <span>输出格式</span>
              <span className="card-subtitle">
                {webcodecsSupported ? '✓ 浏览器支持 WebCodecs 硬件编码' : '自动降级至 MediaRecorder'}
              </span>
            </div>
            <div className="grid-3">
              {(
                [
                  ['mp4', 'MP4 (H.264 极速)'],
                  ['webm', 'WebM (支持透明)'],
                  ['gif', 'GIF (本地 LZW)'],
                ] as const
              ).map(([fmt, label]) => (
                <button
                  key={fmt}
                  className={`chip-btn ${config.format === fmt ? 'active' : ''}`}
                  disabled={recording}
                  onClick={() =>
                    setConfig((prev) => {
                      const leavingGif = prev.format === 'gif' && fmt !== 'gif';
                      return {
                        ...prev,
                        format: fmt,
                        width: fmt === 'gif' ? 720 : leavingGif ? 1280 : prev.width,
                        height: fmt === 'gif' ? 480 : leavingGif ? 720 : prev.height,
                        fps: fmt === 'gif' ? 15 : leavingGif ? 30 : prev.fps,
                      };
                    })
                  }
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="card">
            <div className="card-header">画面与运镜参数</div>
            <div className="grid-2">
              <div className="field-row">
                <span className="stat-label">分辨率</span>
                <select
                  className="select-clean"
                  disabled={recording}
                  value={`${config.width}x${config.height}`}
                  onChange={(e) => {
                    const [w, h] = e.target.value.split('x').map(Number);
                    setConfig({ ...config, width: w, height: h });
                  }}
                >
                  {RES_PRESETS.map((r) => (
                    <option key={r.label} value={`${r.w}x${r.h}`}>
                      {r.label}
                    </option>
                  ))}
                </select>
              </div>

              <div className="field-row">
                <span className="stat-label">背景风格</span>
                <select
                  className="select-clean"
                  disabled={recording}
                  value={config.background}
                  onChange={(e) =>
                    setConfig({ ...config, background: e.target.value as BackgroundPreset })
                  }
                >
                  <option value="dark">深色科研工作台 (#080A0F)</option>
                  <option value="white">纯白无边框 (PPT 嵌入)</option>
                  <option value="light">论文浅灰 (#F1F5F9)</option>
                  <option value="transparent">透明无背景 (WebM 推荐)</option>
                </select>
              </div>
            </div>

            <div className="grid-4">
              <div className="field-row">
                <span className="stat-label">帧率 (FPS)</span>
                <select
                  className="select-clean"
                  disabled={recording}
                  value={config.fps}
                  onChange={(e) => setConfig({ ...config, fps: parseInt(e.target.value, 10) })}
                >
                  <option value={15}>15 FPS</option>
                  <option value={24}>24 FPS</option>
                  <option value={30}>30 FPS</option>
                  <option value={60}>60 FPS</option>
                </select>
              </div>

              <div className="field-row">
                <span className="stat-label">时长 (秒)</span>
                <input
                  className="text-input"
                  type="number"
                  min={2}
                  max={15}
                  disabled={recording}
                  value={config.durationSec}
                  onChange={(e) =>
                    setConfig({ ...config, durationSec: Math.max(1, parseInt(e.target.value, 10) || 4) })
                  }
                />
              </div>

              <div className="field-row">
                <span className="stat-label">俯仰角 (°)</span>
                <input
                  className="text-input"
                  type="number"
                  min={-60}
                  max={80}
                  disabled={recording}
                  value={config.elevationDeg}
                  onChange={(e) =>
                    setConfig({ ...config, elevationDeg: parseInt(e.target.value, 10) || 24 })
                  }
                />
              </div>

              <div className="field-row">
                <span className="stat-label">旋转圈数</span>
                <input
                  className="text-input"
                  type="number"
                  min={0}
                  max={3}
                  step={0.5}
                  disabled={recording}
                  value={config.orbitTurns}
                  onChange={(e) =>
                    setConfig({ ...config, orbitTurns: Math.max(0, parseFloat(e.target.value) || 0) })
                  }
                />
              </div>
            </div>

            <div
              className={`toggle-row ${!hasCloudB || recording ? 'disabled' : ''}`}
              onClick={() =>
                hasCloudB &&
                !recording &&
                setConfig((prev) => ({
                  ...prev,
                  splitMode: !prev.splitMode,
                  curtainSweep: !prev.splitMode ? prev.curtainSweep : false,
                }))
              }
            >
              <span>双模型同步对比录制 (Slot A vs Slot B)</span>
              <button
                type="button"
                role="switch"
                aria-checked={config.splitMode}
                disabled={!hasCloudB || recording}
                className={`toggle-switch ${config.splitMode ? 'on' : ''}`}
              >
                <span className="toggle-switch-knob" />
              </button>
            </div>

            {hasCloudB && config.splitMode && (
              <div
                className={`toggle-row ${recording ? 'disabled' : ''}`}
                onClick={() =>
                  !recording && setConfig((prev) => ({ ...prev, curtainSweep: !prev.curtainSweep }))
                }
              >
                <span>动态全幅卷帘扫掠动画 (Animated Curtain Sweep)</span>
                <button
                  type="button"
                  role="switch"
                  aria-checked={Boolean(config.curtainSweep)}
                  disabled={recording}
                  className={`toggle-switch ${config.curtainSweep ? 'on amber' : ''}`}
                >
                  <span className="toggle-switch-knob" />
                </button>
              </div>
            )}

            <div
              className={`toggle-row ${recording ? 'disabled' : ''}`}
              onClick={() => !recording && setConfig((prev) => ({ ...prev, showLabels: !prev.showLabels }))}
            >
              <span>画面叠加论文级对比角标</span>
              <button
                type="button"
                role="switch"
                aria-checked={config.showLabels}
                disabled={recording}
                className={`toggle-switch ${config.showLabels ? 'on' : ''}`}
              >
                <span className="toggle-switch-knob" />
              </button>
            </div>

            {config.showLabels && (
              <div className="grid-2">
                <input
                  className="text-input"
                  placeholder="左侧 / 主画面角标"
                  value={config.labelA}
                  disabled={recording}
                  onChange={(e) => setConfig({ ...config, labelA: e.target.value })}
                />
                {config.splitMode && (
                  <input
                    className="text-input"
                    placeholder="右侧 B 槽角标"
                    value={config.labelB}
                    disabled={recording}
                    onChange={(e) => setConfig({ ...config, labelB: e.target.value })}
                  />
                )}
              </div>
            )}
          </div>

          {(recording || statusText) && (
            <div className="card">
              <div className="field-label-line">
                <span>{statusText}</span>
                <span className="field-val">{Math.round(progress * 100)}%</span>
              </div>
              <div className="progress-track">
                <div className="progress-fill" style={{ width: `${Math.round(progress * 100)}%` }} />
              </div>
            </div>
          )}

          {result && (
            <div className="card">
              <div className="card-header">
                <span>本地合成预览</span>
                <span className="card-subtitle tabular-nums">
                  {(result.meta.blob.size / (1024 * 1024)).toFixed(2)} MB · {result.meta.frameCount} 帧
                </span>
              </div>
              {result.meta.ext === '.gif' ? (
                <img
                  src={result.url}
                  alt="GIF preview"
                  style={{ width: '100%', borderRadius: 8, maxHeight: 240, objectFit: 'contain' }}
                />
              ) : (
                <video
                  src={result.url}
                  controls
                  autoPlay
                  loop
                  muted
                  style={{ width: '100%', borderRadius: 8, maxHeight: 240, background: '#000' }}
                />
              )}
            </div>
          )}

          {error && <div style={{ color: '#fb7185', fontSize: 12 }}>{error}</div>}
        </div>

        <div className="modal-footer">
          {recording ? (
            <button className="btn btn-record" onClick={handleCancel}>
              <Square size={14} />
              中止录制
            </button>
          ) : (
            <>
              <button className="btn" onClick={onClose}>
                关闭
              </button>
              {result && (
                <button className="btn btn-emerald" onClick={handleDownload}>
                  <Download size={14} />
                  下载 {result.meta.ext.toUpperCase()}
                </button>
              )}
              <button className="btn btn-primary" disabled={!renderer} onClick={handleStart}>
                <Play size={14} />
                {result ? '重新渲染录制' : '开始逐帧合成'}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
