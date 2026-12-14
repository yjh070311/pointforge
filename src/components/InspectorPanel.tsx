import React, { useState } from 'react';
import {
  Activity,
  ArrowRightLeft,
  Calculator,
  Camera,
  Eye,
  FileJson,
  FileText,
  RotateCcw,
  Scissors,
  Sliders,
  Sparkles,
  Trash2,
  Wrench,
} from 'lucide-react';
import type {
  BackgroundPreset,
  ClipBoxConfig,
  ColorMode,
  ColormapName,
  MeasurementSegment,
  PointCloudData,
  ProcessingConfig,
  ViewMode,
  ViewerSettings,
} from '../types/pointcloud';
import { COLORMAP_GRADIENTS } from './ColormapLegend';

interface InspectorPanelProps {
  collapsed: boolean;
  cloudA: PointCloudData | null;
  cloudB: PointCloudData | null;
  viewMode: ViewMode;
  processing: ProcessingConfig;
  onProcessingChange: (next: ProcessingConfig) => void;
  onApplyProcess: (target: 'replace-A' | 'send-to-B') => void;
  onResetOriginal: () => void;
  canReset: boolean;
  isBusy: boolean;
  settings: ViewerSettings;
  onSettingsChange: (next: ViewerSettings) => void;
  clipBox: ClipBoxConfig;
  onClipBoxChange: (next: ClipBoxConfig) => void;
  onSnapshot: () => void;
  onComputeC2C: () => void;
  onExportQcReport: (format: 'md' | 'json') => void;
  measurements: MeasurementSegment[];
  onClearMeasurements: () => void;
}

const PillToggle: React.FC<{
  label: string;
  checked: boolean;
  onChange: (next: boolean) => void;
  disabled?: boolean;
  tone?: 'cyan' | 'amber';
}> = ({ label, checked, onChange, disabled, tone = 'cyan' }) => (
  <div
    className={`toggle-row ${disabled ? 'disabled' : ''}`}
    onClick={() => !disabled && onChange(!checked)}
  >
    <span>{label}</span>
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      className={`toggle-switch ${checked ? 'on' : ''} ${tone === 'amber' ? 'amber' : ''}`}
    >
      <span className="toggle-switch-knob" />
    </button>
  </div>
);

export const InspectorPanel: React.FC<InspectorPanelProps> = ({
  collapsed,
  cloudA,
  cloudB,
  viewMode,
  processing,
  onProcessingChange,
  onApplyProcess,
  onResetOriginal,
  canReset,
  isBusy,
  settings,
  onSettingsChange,
  clipBox,
  onClipBoxChange,
  onSnapshot,
  onComputeC2C,
  onExportQcReport,
  measurements,
  onClearMeasurements,
}) => {
  const [tab, setTab] = useState<'qc' | 'process' | 'render'>('qc');
  const [inspectSlot, setInspectSlot] = useState<'A' | 'B'>('A');

  const activeQcCloud = inspectSlot === 'B' && cloudB ? cloudB : cloudA;
  const maxHist = activeQcCloud ? Math.max(...activeQcCloud.stats.elevationHistogram, 1) : 1;

  const baseCloud = cloudA;
  const maxSuggestedVoxel = baseCloud
    ? Math.max(0.01, +(baseCloud.stats.boundingRadius * 0.08).toFixed(3))
    : 0.2;
  const minSuggestedVoxel = baseCloud
    ? Math.max(0.001, +(baseCloud.stats.boundingRadius * 0.002).toFixed(4))
    : 0.002;

  const reductionPct =
    cloudA && cloudB && cloudA.count > 0
      ? (((cloudB.count - cloudA.count) / cloudA.count) * 100).toFixed(1)
      : null;

  const c2c = cloudB?.metadata?.c2c ?? cloudA?.metadata?.c2c ?? null;
  const hasErrorData = Boolean(
    (cloudB?.errors && cloudB.errors.length === cloudB.count) ||
      (cloudA?.errors && cloudA.errors.length === cloudA.count)
  );
  const hasAnyIntensity = Boolean(cloudA?.stats.hasIntensity || cloudB?.stats.hasIntensity);
  const maxErrHist = c2c ? Math.max(...c2c.histogram, 1) : 1;
  const maxSliderErr = c2c ? Math.max(0.005, +(c2c.max * 1.1).toFixed(4)) : 0.2;
  const currentErrorMax = settings.errorScaleMax ?? (c2c ? Math.max(0.001, +(c2c.p95 * 1.25).toFixed(4)) : 0.05);

  const updateClipAxis = (axis: 0 | 1 | 2, bound: 'min' | 'max', value: number) => {
    const clamped = Math.max(0, Math.min(1, value));
    const nextMin: [number, number, number] = [...clipBox.min];
    const nextMax: [number, number, number] = [...clipBox.max];
    if (bound === 'min') {
      nextMin[axis] = Math.min(clamped, nextMax[axis] - 0.02);
    } else {
      nextMax[axis] = Math.max(clamped, nextMin[axis] + 0.02);
    }
    onClipBoxChange({ ...clipBox, min: nextMin, max: nextMax });
  };

  return (
    <aside className={`inspector ${collapsed ? 'collapsed' : ''}`} aria-hidden={collapsed}>
      <div className="inspector-inner">
        <div className="inspector-tabs">
          <button className={tab === 'qc' ? 'active' : ''} onClick={() => setTab('qc')}>
            <Activity size={13} />
            质检诊断
          </button>
          <button className={tab === 'process' ? 'active' : ''} onClick={() => setTab('process')}>
            <Wrench size={13} />
            点云处理
          </button>
          <button className={tab === 'render' ? 'active' : ''} onClick={() => setTab('render')}>
            <Eye size={13} />
            渲染外观
          </button>
        </div>

        <div className="inspector-body">
          {tab === 'qc' && (
            <>
              {!activeQcCloud ? (
                <div className="inspector-section">
                  <div className="inspector-section-head">等待载入数据</div>
                  <div className="card-subtitle">
                    拖入 .ply / .pcd / .las / .obj 或从顶部载入示例数据集。
                  </div>
                </div>
              ) : (
                <>
                  {/* Geometry Telemetry + Slot A/B Switcher */}
                  <div className="inspector-section">
                    <div className="inspector-section-head">
                      <span>几何诊断指标</span>
                      {cloudB ? (
                        <div className="segmented" role="group" aria-label="切换质检槽位">
                          <button
                            className={inspectSlot === 'A' ? 'active' : ''}
                            onClick={() => setInspectSlot('A')}
                          >
                            Slot A
                          </button>
                          <button
                            className={inspectSlot === 'B' ? 'active' : ''}
                            onClick={() => setInspectSlot('B')}
                          >
                            Slot B
                          </button>
                        </div>
                      ) : (
                        <span className="card-subtitle">{activeQcCloud.format.toUpperCase()}</span>
                      )}
                    </div>

                    <div className="stat-grid">
                      <div className="stat-box">
                        <div className="stat-label">有效点数</div>
                        <div className={`stat-value ${inspectSlot === 'B' && cloudB ? 'emerald' : 'accent'}`}>
                          {activeQcCloud.count.toLocaleString()}
                        </div>
                      </div>
                      <div className="stat-box">
                        <div className="stat-label">内存占用</div>
                        <div className="stat-value">{activeQcCloud.stats.estimatedMemoryMB} MB</div>
                      </div>
                      <div className="stat-box">
                        <div className="stat-label">无效 / NaN 点</div>
                        <div className="stat-value">{activeQcCloud.stats.invalidCount.toLocaleString()}</div>
                      </div>
                      <div className="stat-box">
                        <div className="stat-label">解析/处理耗时</div>
                        <div className="stat-value emerald">
                          {activeQcCloud.metadata?.processTimeMs ?? activeQcCloud.metadata?.parseTimeMs ?? 0} ms
                        </div>
                      </div>
                    </div>

                    <div className="field-row">
                      <div className="field-label-line">
                        <span>包围盒 (X × Y × Z)</span>
                        <span className="field-val">
                          {activeQcCloud.stats.size.map((v) => v.toFixed(2)).join(' × ')}
                        </span>
                      </div>
                      <div className="field-label-line">
                        <span>质心坐标</span>
                        <span className="field-val">
                          ({activeQcCloud.stats.center.map((v) => v.toFixed(2)).join(', ')})
                        </span>
                      </div>
                    </div>

                    <div className="pill-row">
                      <span className={`attr-pill ${activeQcCloud.stats.hasColors ? 'on' : ''}`}>
                        RGB {activeQcCloud.stats.hasColors ? '✓' : '—'}
                      </span>
                      <span className={`attr-pill ${activeQcCloud.stats.hasIntensity ? 'on' : ''}`}>
                        Intensity {activeQcCloud.stats.hasIntensity ? '✓' : '—'}
                      </span>
                      <span className={`attr-pill ${activeQcCloud.stats.hasNormals ? 'on' : ''}`}>
                        Normals {activeQcCloud.stats.hasNormals ? '✓' : '—'}
                      </span>
                      {activeQcCloud.errors && (
                        <span className="attr-pill on">C2C Error ✓</span>
                      )}
                    </div>
                  </div>

                  {/* Elevation Histogram */}
                  <div className="inspector-section">
                    <div className="inspector-section-head">
                      <span>高程分布直方图 (Y 轴)</span>
                      <span className="card-subtitle tabular-nums">
                        {activeQcCloud.stats.min[1].toFixed(2)} ~ {activeQcCloud.stats.max[1].toFixed(2)} m
                      </span>
                    </div>
                    <div className="histogram" title="点云高程分布（24 桶）">
                      {activeQcCloud.stats.elevationHistogram.map((val, idx) => (
                        <div
                          key={idx}
                          className="hist-bar"
                          style={{ height: `${Math.max(4, Math.round((val / maxHist) * 100))}%` }}
                        />
                      ))}
                    </div>
                    {activeQcCloud.metadata?.pipelineSummary && (
                      <div className="card-subtitle">流水线：{activeQcCloud.metadata.pipelineSummary}</div>
                    )}
                  </div>

                  {/* C2C Geometric Error Metrology (Slot A vs B) */}
                  {cloudA && cloudB && (
                    <div className="inspector-section">
                      <div className="inspector-section-head">
                        <span>C2C 几何误差评估 (A vs B)</span>
                        {reductionPct !== null && (
                          <span className="card-subtitle tabular-nums">点数 Δ {reductionPct}%</span>
                        )}
                      </div>

                      <button
                        className="btn btn-primary btn-full"
                        disabled={isBusy}
                        onClick={onComputeC2C}
                      >
                        <Calculator size={13} />
                        {c2c ? '重新计算 C2C 几何误差' : '计算 C2C 几何误差'}
                      </button>

                      {c2c && (
                        <>
                          <div className="stat-grid-3">
                            <div className="stat-box">
                              <div className="stat-label">RMSE</div>
                              <div className="stat-value rose">{c2c.rmse.toFixed(4)}</div>
                            </div>
                            <div className="stat-box">
                              <div className="stat-label">MAE</div>
                              <div className="stat-value amber">{c2c.mae.toFixed(4)}</div>
                            </div>
                            <div className="stat-box">
                              <div className="stat-label">P95</div>
                              <div className="stat-value accent">{c2c.p95.toFixed(4)}</div>
                            </div>
                            <div className="stat-box">
                              <div className="stat-label">Chamfer</div>
                              <div className="stat-value">{c2c.chamfer.toFixed(4)}</div>
                            </div>
                            <div className="stat-box">
                              <div className="stat-label">F-Score</div>
                              <div className="stat-value emerald">{(c2c.fScore * 100).toFixed(1)}%</div>
                            </div>
                            <div className="stat-box">
                              <div className="stat-label">耗时</div>
                              <div className="stat-value">{c2c.durationMs} ms</div>
                            </div>
                          </div>

                          <div className="field-row">
                            <div className="field-label-line">
                              <span>误差分布直方图 (32 桶)</span>
                              <span className="card-subtitle tabular-nums">
                                Max {c2c.max.toFixed(4)} m
                              </span>
                            </div>
                            <div className="histogram" title="C2C 点对点误差直方图">
                              {c2c.histogram.map((val, idx) => (
                                <div
                                  key={idx}
                                  className="hist-bar error"
                                  style={{ height: `${Math.max(4, Math.round((val / maxErrHist) * 100))}%` }}
                                />
                              ))}
                            </div>
                          </div>

                          <div className="field-row">
                            <div className="field-label-line">
                              <span>热图色标上限 (Error Max)</span>
                              <span className="field-val">{currentErrorMax.toFixed(4)} m</span>
                            </div>
                            <div className="slider-num-row">
                              <input
                                type="range"
                                min={0.001}
                                max={maxSliderErr}
                                step={Math.max(0.0005, maxSliderErr / 100)}
                                value={Math.min(maxSliderErr, Math.max(0.001, currentErrorMax))}
                                onChange={(e) =>
                                  onSettingsChange({
                                    ...settings,
                                    colorMode: 'error',
                                    errorScaleMax: parseFloat(e.target.value),
                                  })
                                }
                              />
                              <input
                                className="num-inline"
                                type="number"
                                min={0.0005}
                                step={0.002}
                                value={currentErrorMax}
                                onChange={(e) => {
                                  const v = parseFloat(e.target.value);
                                  if (Number.isFinite(v) && v > 0) {
                                    onSettingsChange({ ...settings, colorMode: 'error', errorScaleMax: v });
                                  }
                                }}
                              />
                            </div>
                          </div>
                        </>
                      )}
                    </div>
                  )}

                  {/* 3D Ruler Measurements summary */}
                  {measurements.length > 0 && (
                    <div className="inspector-section">
                      <div className="inspector-section-head">
                        <span>3D 测距记录 ({measurements.length})</span>
                        <button className="btn btn-sm" onClick={onClearMeasurements}>
                          <Trash2 size={11} />
                          清空
                        </button>
                      </div>
                      {measurements.map((seg, i) => (
                        <div className="field-label-line" key={seg.id}>
                          <span>#{i + 1} 距离 D</span>
                          <span className="field-val">{seg.distance.toFixed(4)} m</span>
                        </div>
                      ))}
                    </div>
                  )}

                  {/* QC Audit Report Export */}
                  <div className="inspector-section">
                    <div className="inspector-section-head">
                      <span>质检审计报告导出</span>
                      <span className="card-subtitle">含 LaTeX 表</span>
                    </div>
                    <div className="grid-2">
                      <button
                        className="btn"
                        disabled={!cloudA}
                        onClick={() => onExportQcReport('md')}
                        title="导出包含指标表、LaTeX 代码和快照的 Markdown 质检报告"
                      >
                        <FileText size={13} />
                        导出报告 (.md)
                      </button>
                      <button
                        className="btn"
                        disabled={!cloudA}
                        onClick={() => onExportQcReport('json')}
                        title="导出结构化 JSON 质检审计文件"
                      >
                        <FileJson size={13} />
                        导出 JSON
                      </button>
                    </div>
                  </div>
                </>
              )}
            </>
          )}

          {tab === 'process' && (
            <>
              <div className="inspector-section">
                <div className="inspector-section-head">
                  <span>1. Voxel 体素下采样</span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={processing.enableVoxel}
                    className={`toggle-switch ${processing.enableVoxel ? 'on' : ''}`}
                    onClick={() =>
                      onProcessingChange({ ...processing, enableVoxel: !processing.enableVoxel })
                    }
                  >
                    <span className="toggle-switch-knob" />
                  </button>
                </div>
                <div className="card-subtitle">O(N) 空间哈希质心融合与 RGB 平均</div>

                {processing.enableVoxel && (
                  <div className="field-row">
                    <div className="field-label-line">
                      <span>体素边长 (Voxel Size)</span>
                      <span className="field-val">{processing.voxelSize.toFixed(4)}</span>
                    </div>
                    <div className="slider-num-row">
                      <input
                        type="range"
                        min={minSuggestedVoxel}
                        max={maxSuggestedVoxel}
                        step={(maxSuggestedVoxel - minSuggestedVoxel) / 100}
                        value={Math.min(maxSuggestedVoxel, Math.max(minSuggestedVoxel, processing.voxelSize))}
                        onChange={(e) =>
                          onProcessingChange({ ...processing, voxelSize: parseFloat(e.target.value) })
                        }
                      />
                      <input
                        className="num-inline"
                        type="number"
                        min={0.0005}
                        step={0.005}
                        value={processing.voxelSize}
                        onChange={(e) => {
                          const v = parseFloat(e.target.value);
                          if (Number.isFinite(v) && v > 0) {
                            onProcessingChange({ ...processing, voxelSize: v });
                          }
                        }}
                      />
                    </div>
                  </div>
                )}
              </div>

              <div className="inspector-section">
                <div className="inspector-section-head">
                  <span>2. SOR 统计离群点滤波</span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={processing.enableSor}
                    className={`toggle-switch ${processing.enableSor ? 'on' : ''}`}
                    onClick={() =>
                      onProcessingChange({ ...processing, enableSor: !processing.enableSor })
                    }
                  >
                    <span className="toggle-switch-knob" />
                  </button>
                </div>
                <div className="card-subtitle">去除飞点、杂散深度噪点与漂浮离群点</div>

                {processing.enableSor && (
                  <>
                    <div className="field-row">
                      <div className="field-label-line">
                        <span>近邻点数 K (MeanK)</span>
                        <span className="field-val">{processing.sorMeanK}</span>
                      </div>
                      <div className="slider-num-row">
                        <input
                          type="range"
                          min={6}
                          max={36}
                          step={2}
                          value={processing.sorMeanK}
                          onChange={(e) =>
                            onProcessingChange({ ...processing, sorMeanK: parseInt(e.target.value, 10) })
                          }
                        />
                        <input
                          className="num-inline"
                          type="number"
                          min={2}
                          max={64}
                          step={1}
                          value={processing.sorMeanK}
                          onChange={(e) => {
                            const v = parseInt(e.target.value, 10);
                            if (Number.isFinite(v) && v >= 2) {
                              onProcessingChange({ ...processing, sorMeanK: v });
                            }
                          }}
                        />
                      </div>
                    </div>

                    <div className="field-row">
                      <div className="field-label-line">
                        <span>标准差倍数 (σ Ratio)</span>
                        <span className="field-val">{processing.sorStdRatio.toFixed(2)} σ</span>
                      </div>
                      <div className="slider-num-row">
                        <input
                          type="range"
                          min={0.5}
                          max={3.0}
                          step={0.1}
                          value={processing.sorStdRatio}
                          onChange={(e) =>
                            onProcessingChange({ ...processing, sorStdRatio: parseFloat(e.target.value) })
                          }
                        />
                        <input
                          className="num-inline"
                          type="number"
                          min={0.2}
                          max={5}
                          step={0.1}
                          value={processing.sorStdRatio}
                          onChange={(e) => {
                            const v = parseFloat(e.target.value);
                            if (Number.isFinite(v) && v > 0) {
                              onProcessingChange({ ...processing, sorStdRatio: v });
                            }
                          }}
                        />
                      </div>
                    </div>
                  </>
                )}
              </div>

              <div className="inspector-section">
                <div className="inspector-section-head">
                  <span>3. 坐标系与对齐变换</span>
                  <span className="card-subtitle">PPT / Web</span>
                </div>
                <PillToggle
                  label="坐标轴转换 (Z-up → Y-up)"
                  checked={processing.swapYZ}
                  onChange={(v) => onProcessingChange({ ...processing, swapYZ: v })}
                />
                <PillToggle
                  label="质心归零 (Center to Origin)"
                  checked={processing.centerToOrigin}
                  onChange={(v) => onProcessingChange({ ...processing, centerToOrigin: v })}
                />
                <PillToggle
                  label="底面贴地对齐 (Min Y = 0)"
                  checked={processing.alignGround}
                  onChange={(v) => onProcessingChange({ ...processing, alignGround: v })}
                />
              </div>
            </>
          )}

          {tab === 'render' && (
            <>
              <div className="inspector-section">
                <div className="inspector-section-head">
                  <span>着色模式 (GPU Shader)</span>
                  <Sliders size={13} color="#64748b" />
                </div>
                <div className="grid-3">
                  {(
                    [
                      ['rgb', '原始 RGB', false],
                      ['elevation', '高程伪彩', false],
                      ['intensity', '强度 / 标量', !hasAnyIntensity],
                      ['depth', '相机深度', false],
                      ['error', '误差热图', !hasErrorData],
                      ['solid', '工程单色', false],
                    ] as [ColorMode, string, boolean][]
                  ).map(([mode, label, isDisabled]) => (
                    <button
                      key={mode}
                      className={`chip-btn ${settings.colorMode === mode ? 'active' : ''}`}
                      disabled={isDisabled}
                      title={
                        isDisabled
                          ? mode === 'error'
                            ? '请先在「质检诊断」中计算 C2C 几何误差'
                            : '当前点云不含反射强度通道'
                          : label
                      }
                      onClick={() => onSettingsChange({ ...settings, colorMode: mode })}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                {settings.colorMode !== 'rgb' && settings.colorMode !== 'solid' && (
                  <div className="field-row">
                    <div className="field-label-line">
                      <span>科学色带 (Colormap)</span>
                    </div>
                    <div className="grid-4">
                      {(['turbo', 'viridis', 'plasma', 'grayscale'] as ColormapName[]).map((cm) => (
                        <button
                          key={cm}
                          className={`chip-btn ${settings.colormap === cm ? 'active' : ''}`}
                          onClick={() => onSettingsChange({ ...settings, colormap: cm })}
                        >
                          <span>{cm}</span>
                          <span
                            className="colormap-chip-bar"
                            style={{ background: COLORMAP_GRADIENTS[cm] }}
                          />
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                <div className="field-row">
                  <div className="field-label-line">
                    <span>点像素大小 (Point Size)</span>
                    <span className="field-val">{settings.pointSize.toFixed(1)} px</span>
                  </div>
                  <div className="slider-num-row">
                    <input
                      type="range"
                      min={1}
                      max={12}
                      step={0.5}
                      value={settings.pointSize}
                      onChange={(e) =>
                        onSettingsChange({ ...settings, pointSize: parseFloat(e.target.value) })
                      }
                    />
                    <input
                      className="num-inline"
                      type="number"
                      min={1}
                      max={20}
                      step={0.5}
                      value={settings.pointSize}
                      onChange={(e) => {
                        const v = parseFloat(e.target.value);
                        if (Number.isFinite(v) && v >= 0.5) {
                          onSettingsChange({ ...settings, pointSize: v });
                        }
                      }}
                    />
                  </div>
                </div>

                <PillToggle
                  label="透视距离缩放 (Size Attenuation)"
                  checked={settings.sizeAttenuation}
                  onChange={(v) => onSettingsChange({ ...settings, sizeAttenuation: v })}
                />
              </div>

              {/* GPU 3D Clipping Box */}
              <div className="inspector-section">
                <div className="inspector-section-head">
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                    <Scissors size={13} color="#f59e0b" />
                    GPU 3D 剖切裁剪盒
                  </span>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    {clipBox.enabled && (
                      <button
                        className="btn btn-sm"
                        onClick={() =>
                          onClipBoxChange({ enabled: true, min: [0, 0, 0], max: [1, 1, 1] })
                        }
                      >
                        重置
                      </button>
                    )}
                    <button
                      type="button"
                      role="switch"
                      aria-checked={clipBox.enabled}
                      className={`toggle-switch ${clipBox.enabled ? 'on amber' : ''}`}
                      onClick={() => onClipBoxChange({ ...clipBox, enabled: !clipBox.enabled })}
                    >
                      <span className="toggle-switch-knob" />
                    </button>
                  </div>
                </div>

                {clipBox.enabled ? (
                  <>
                    {(
                      [
                        [0, 'X 轴范围'],
                        [1, 'Y 轴范围'],
                        [2, 'Z 轴范围'],
                      ] as const
                    ).map(([axis, label]) => (
                      <div className="field-row" key={axis}>
                        <div className="field-label-line">
                          <span>{label}</span>
                          <span className="field-val">
                            {Math.round(clipBox.min[axis] * 100)}% – {Math.round(clipBox.max[axis] * 100)}%
                          </span>
                        </div>
                        <div className="grid-2">
                          <input
                            type="range"
                            min={0}
                            max={0.98}
                            step={0.01}
                            aria-label={`${label} 最小值`}
                            value={clipBox.min[axis]}
                            onChange={(e) => updateClipAxis(axis, 'min', parseFloat(e.target.value))}
                          />
                          <input
                            type="range"
                            min={0.02}
                            max={1}
                            step={0.01}
                            aria-label={`${label} 最大值`}
                            value={clipBox.max[axis]}
                            onChange={(e) => updateClipAxis(axis, 'max', parseFloat(e.target.value))}
                          />
                        </div>
                      </div>
                    ))}
                  </>
                ) : (
                  <div className="card-subtitle">开启后可在 GPU 顶点着色器零拷贝剖切查看内部结构。</div>
                )}
              </div>

              {/* Background & Helpers */}
              <div className="inspector-section">
                <div className="inspector-section-head">背景与辅助元素</div>
                <div className="grid-4">
                  {(
                    [
                      ['dark', '暗色'],
                      ['light', '浅灰'],
                      ['white', '纯白'],
                      ['transparent', '透明'],
                    ] as [BackgroundPreset, string][]
                  ).map(([bg, label]) => (
                    <button
                      key={bg}
                      className={`chip-btn ${settings.background === bg ? 'active' : ''}`}
                      onClick={() => onSettingsChange({ ...settings, background: bg })}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                <PillToggle
                  label="参考网格 (Grid) [G]"
                  checked={settings.showGrid}
                  onChange={(v) => onSettingsChange({ ...settings, showGrid: v })}
                />
                <PillToggle
                  label="三轴指示器 (XYZ Axes)"
                  checked={settings.showAxes}
                  onChange={(v) => onSettingsChange({ ...settings, showAxes: v })}
                />
                <PillToggle
                  label="包围盒线框 (Bounding Box) [B]"
                  checked={settings.showBBox}
                  onChange={(v) => onSettingsChange({ ...settings, showBBox: v })}
                />
                <PillToggle
                  label="360° 自动缓慢旋转 [Space]"
                  checked={settings.autoRotate}
                  onChange={(v) => onSettingsChange({ ...settings, autoRotate: v })}
                />

                <button className="btn btn-full" onClick={onSnapshot}>
                  <Camera size={13} />
                  截取当前高清 PNG 快照
                </button>
              </div>
            </>
          )}
        </div>

        {/* Sticky Footer pinned on Process tab (and compact quick CTA awareness) */}
        {tab === 'process' && (
          <div className="inspector-footer">
            <button
              className="btn btn-emerald btn-full"
              disabled={!baseCloud || isBusy}
              onClick={() => onApplyProcess('send-to-B')}
            >
              <ArrowRightLeft size={13} />
              处理并输出至 B 槽{viewMode === 'curtain' ? '卷帘' : '分屏'}对比
            </button>
            <div className="grid-2">
              <button
                className="btn btn-primary"
                disabled={!baseCloud || isBusy}
                onClick={() => onApplyProcess('replace-A')}
              >
                <Sparkles size={13} />
                覆盖当前 A 槽
              </button>
              <button className="btn" disabled={!canReset || isBusy} onClick={onResetOriginal}>
                <RotateCcw size={13} />
                还原初始 A
              </button>
            </div>
          </div>
        )}
      </div>
    </aside>
  );
};
