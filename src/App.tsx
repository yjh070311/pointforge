import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Crosshair,
  FolderOpen,
  Loader2,
  Ruler,
  Trash2,
  UploadCloud,
  X,
} from 'lucide-react';
import type {
  ClipBoxConfig,
  ExportOptions,
  MeasurementSegment,
  PickedPointInfo,
  PointCloudData,
  ProcessingConfig,
  RgbdIntrinsics,
  ToolMode,
  ViewMode,
  ViewerSettings,
} from './types/pointcloud';
import { computeEngine } from './engine/computeEngine';
import {
  generateIndustrialRgbdDemo,
  generateLidarStreetDemo,
  generateReconstructionDemo,
} from './engine/algorithms/syntheticDemos';
import {
  generateQcJsonReport,
  generateQcMarkdownReport,
} from './engine/exporters/qcReportExporter';
import type { DecodedDepthImage, DecodedRgbImage } from './engine/parsers/rgbdUnprojector';
import { TopBar } from './components/TopBar';
import { ViewportCanvas, type ViewportHandle } from './components/ViewportCanvas';
import { ViewportToolRail } from './components/ViewportToolRail';
import { ColormapLegend } from './components/ColormapLegend';
import { InspectorPanel } from './components/InspectorPanel';
import { RgbdModal } from './components/RgbdModal';
import { ExportModal } from './components/ExportModal';
import { RecordStudioModal } from './components/RecordStudioModal';

function makeDefaultProcessing(cloud: PointCloudData | null): ProcessingConfig {
  const suggestedVoxel = cloud ? Math.max(0.005, +(cloud.stats.boundingRadius * 0.015).toFixed(3)) : 0.03;
  return {
    enableVoxel: true,
    voxelSize: suggestedVoxel,
    enableSor: true,
    sorMeanK: 14,
    sorStdRatio: 1.2,
    centerToOrigin: false,
    alignGround: false,
    swapYZ: false,
  };
}

const DEFAULT_CLIP_BOX: ClipBoxConfig = {
  enabled: false,
  min: [0, 0, 0],
  max: [1, 1, 1],
};

export const App: React.FC = () => {
  const viewportRef = useRef<ViewportHandle>(null);
  const slotBInputRef = useRef<HTMLInputElement>(null);
  const dragDepthRef = useRef(0);
  const loadSeqRef = useRef<{ A: number; B: number }>({ A: 0, B: 0 });
  const activeLoadsRef = useRef(0);

  const [cloudA, setCloudA] = useState<PointCloudData | null>(null);
  const [originalCloudA, setOriginalCloudA] = useState<PointCloudData | null>(null);
  const [cloudB, setCloudB] = useState<PointCloudData | null>(null);
  const [viewMode, setViewMode] = useState<ViewMode>('split');
  const [curtainRatio, setCurtainRatio] = useState(0.5);
  const [cameraFitKey, setCameraFitKey] = useState(0);

  const [inspectorOpen, setInspectorOpen] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 1024 : true
  );
  const [showShortcuts, setShowShortcuts] = useState(false);

  const [toolMode, setToolMode] = useState<ToolMode>('orbit');
  const [pickedPoint, setPickedPoint] = useState<PickedPointInfo | null>(null);
  const [pendingMeasureStart, setPendingMeasureStart] = useState<[number, number, number] | null>(null);
  const [measurements, setMeasurements] = useState<MeasurementSegment[]>([]);
  const [clipBox, setClipBox] = useState<ClipBoxConfig>(DEFAULT_CLIP_BOX);

  const [processing, setProcessing] = useState<ProcessingConfig>(() => makeDefaultProcessing(null));
  const [settings, setSettings] = useState<ViewerSettings>({
    colorMode: 'rgb',
    colormap: 'turbo',
    pointSize: 3.5,
    sizeAttenuation: true,
    background: 'dark',
    showGrid: true,
    showAxes: true,
    showBBox: false,
    autoRotate: false,
    autoRotateSpeed: 1.6,
  });

  const [fps, setFps] = useState(60);
  const [busyLabel, setBusyLabel] = useState<string | null>(null);
  const [toast, setToast] = useState<{ text: string; kind: 'info' | 'error' } | null>(null);
  const [dragging, setDragging] = useState(false);

  const [showRgbdModal, setShowRgbdModal] = useState(false);
  const [droppedRgbd, setDroppedRgbd] = useState<{
    depth: File | null;
    rgb: File | null;
    slot: 'A' | 'B';
  } | null>(null);
  const [showExportModal, setShowExportModal] = useState(false);
  const [showRecordModal, setShowRecordModal] = useState(false);

  const showToast = useCallback((text: string, kind: 'info' | 'error' = 'info') => {
    setToast({ text, kind });
  }, []);

  useEffect(() => {
    if (!toast) return;
    const ms = toast.kind === 'error' ? 7500 : 4200;
    const t = setTimeout(() => setToast(null), ms);
    return () => clearTimeout(t);
  }, [toast]);

  // Load initial demo pair on startup so the workbench is immediately rich & interactive
  useEffect(() => {
    const noisy = generateIndustrialRgbdDemo(true);
    const clean = generateIndustrialRgbdDemo(false);
    setCloudA(noisy);
    setOriginalCloudA(noisy);
    setCloudB(clean);
    setProcessing(makeDefaultProcessing(noisy));
    setViewMode('split');
    setCameraFitKey((k) => k + 1);
  }, []);

  const handleViewModeChange = useCallback(
    (mode: ViewMode) => {
      setViewMode(mode);
      if (mode !== 'single' && !cloudB && cloudA) {
        setCloudB(cloudA);
        showToast('B 槽为空，已自动复制 Slot A 至 Slot B 以便对比');
      }
    },
    [cloudA, cloudB, showToast]
  );

  const handleLoadDemo = useCallback(
    (demoId: 'rgbd-pair' | 'lidar' | 'recon') => {
      setPickedPoint(null);
      setPendingMeasureStart(null);
      setMeasurements([]);
      setClipBox(DEFAULT_CLIP_BOX);

      if (demoId === 'rgbd-pair') {
        const noisy = generateIndustrialRgbdDemo(true);
        const clean = generateIndustrialRgbdDemo(false);
        setCloudA(noisy);
        setOriginalCloudA(noisy);
        setCloudB(clean);
        setProcessing(makeDefaultProcessing(noisy));
        setViewMode('split');
        setSettings((s) => ({ ...s, colorMode: 'rgb', pointSize: 3.5, errorScaleMax: undefined }));
        setCameraFitKey((k) => k + 1);
        showToast('已载入工业 RGB-D 表面缺陷演示对（左：原始含噪 · 右：洁净对比）');
      } else if (demoId === 'lidar') {
        const lidar = generateLidarStreetDemo();
        setCloudA(lidar);
        setOriginalCloudA(lidar);
        setCloudB(null);
        setProcessing(makeDefaultProcessing(lidar));
        setViewMode('single');
        setSettings((s) => ({
          ...s,
          colorMode: 'intensity',
          colormap: 'turbo',
          pointSize: 3.0,
          errorScaleMax: undefined,
        }));
        setCameraFitKey((k) => k + 1);
        showToast(`已载入 64 线城市 LiDAR 街景（${lidar.count.toLocaleString()} 点）`);
      } else {
        const recon = generateReconstructionDemo();
        setCloudA(recon);
        setOriginalCloudA(recon);
        setCloudB(null);
        setProcessing(makeDefaultProcessing(recon));
        setViewMode('single');
        setSettings((s) => ({ ...s, colorMode: 'rgb', pointSize: 3.2, errorScaleMax: undefined }));
        setCameraFitKey((k) => k + 1);
        showToast('已载入三维重建稠密扫描（含 4,500 离群噪点，可尝试点云处理一键去噪对比）');
      }
    },
    [showToast]
  );

  const handleOpenFile = useCallback(
    async (file: File, slot: 'A' | 'B') => {
      const reqSeq = ++loadSeqRef.current[slot];
      activeLoadsRef.current += 1;
      setBusyLabel(`Worker 正在解析 ${file.name}...`);
      try {
        const parsed = await computeEngine.parseFile(file);
        // Ignore stale out-of-order response if a newer file load started for this slot
        if (loadSeqRef.current[slot] !== reqSeq) return;

        if (slot === 'A') {
          setCloudA(parsed);
          setOriginalCloudA(parsed);
          setProcessing(makeDefaultProcessing(parsed));
          setPickedPoint(null);
          setPendingMeasureStart(null);
          setMeasurements([]);
          if (!parsed.stats.hasColors) {
            setSettings((s) => ({
              ...s,
              colorMode: parsed.stats.hasIntensity ? 'intensity' : 'elevation',
            }));
          } else {
            setSettings((s) => ({ ...s, colorMode: 'rgb' }));
          }
          setCameraFitKey((k) => k + 1);
        } else {
          setCloudB(parsed);
          setViewMode((prev) => (prev === 'single' ? 'split' : prev));
        }
        showToast(
          `已载入 Slot ${slot} · ${parsed.name}：${parsed.count.toLocaleString()} 点（${parsed.metadata?.parseTimeMs ?? 0} ms）`
        );
      } catch (e) {
        if (loadSeqRef.current[slot] === reqSeq) {
          showToast(`解析失败：${e instanceof Error ? e.message : String(e)}`, 'error');
        }
      } finally {
        activeLoadsRef.current = Math.max(0, activeLoadsRef.current - 1);
        if (activeLoadsRef.current === 0) {
          setBusyLabel(null);
        }
      }
    },
    [showToast]
  );

  const handleApplyProcess = useCallback(
    async (target: 'replace-A' | 'send-to-B') => {
      const source = originalCloudA ?? cloudA;
      if (!source) return;
      if (
        !processing.enableVoxel &&
        !processing.enableSor &&
        !processing.swapYZ &&
        !processing.centerToOrigin &&
        !processing.alignGround
      ) {
        showToast('请至少启用一项下采样、滤波或坐标系变换步骤', 'error');
        return;
      }
      setBusyLabel('Worker 正在执行体素下采样 / SOR 统计滤波...');
      try {
        const { cloud: processed, summary, durationMs } = await computeEngine.processCloud(
          source,
          processing
        );
        if (target === 'send-to-B') {
          setCloudB({
            ...processed,
            name: `${source.name.replace(/\.[^.]+$/, '')}_filtered.${source.format === 'demo' ? 'ply' : source.format}`,
          });
          setViewMode((prev) => (prev === 'single' ? 'split' : prev));
          showToast(`已输出至 B 槽对比（${durationMs} ms）：${summary}`);
        } else {
          // Do NOT bump cameraFitKey so camera framing stays rock-steady!
          setCloudA(processed);
          showToast(`处理完成（${durationMs} ms）：${summary}`);
        }
      } catch (e) {
        showToast(`处理失败：${e instanceof Error ? e.message : String(e)}`, 'error');
      } finally {
        setBusyLabel(null);
      }
    },
    [cloudA, originalCloudA, processing, showToast]
  );

  const handleResetOriginal = useCallback(() => {
    if (!originalCloudA) return;
    setCloudA(originalCloudA);
    showToast('已还原 Slot A 为初始点云');
  }, [originalCloudA, showToast]);

  const handleComputeC2C = useCallback(async () => {
    if (!cloudA || !cloudB) return;
    setBusyLabel('Worker 正在计算 Slot B → Slot A 的 C2C 几何误差...');
    try {
      const { errors, stats } = await computeEngine.computeC2CDiff(cloudA, cloudB);
      setCloudB((prev) =>
        prev
          ? {
              ...prev,
              errors,
              metadata: { ...prev.metadata, c2c: stats },
            }
          : prev
      );
      const suggestedMax = Math.max(0.001, +(stats.p95 * 1.25).toFixed(4));
      setSettings((s) => ({
        ...s,
        colorMode: 'error',
        errorScaleMax: suggestedMax,
      }));
      showToast(
        `C2C 误差计算完成（${stats.durationMs} ms）：RMSE = ${stats.rmse.toFixed(4)} m · F-Score = ${(
          stats.fScore * 100
        ).toFixed(1)}%`
      );
    } catch (e) {
      showToast(`C2C 误差计算失败：${e instanceof Error ? e.message : String(e)}`, 'error');
    } finally {
      setBusyLabel(null);
    }
  }, [cloudA, cloudB, showToast]);

  const handleExportQcReport = useCallback(
    (format: 'md' | 'json') => {
      if (!cloudA) return;
      const snapshotDataUrl = viewportRef.current?.captureSnapshotPng();
      const params = {
        cloudA,
        cloudB,
        c2c: cloudB?.metadata?.c2c ?? cloudA.metadata?.c2c ?? null,
        measurements,
        processingConfig: processing,
        clipBox,
        snapshotDataUrl,
      };
      const content =
        format === 'md' ? generateQcMarkdownReport(params) : generateQcJsonReport(params);
      const mime = format === 'md' ? 'text/markdown;charset=utf-8' : 'application/json;charset=utf-8';
      const blob = new Blob([content], { type: mime });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `pointforge_qc_report_${Date.now()}.${format}`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
      showToast(`已导出质检审计报告：${a.download}`);
    },
    [cloudA, cloudB, clipBox, measurements, processing, showToast]
  );

  const handleUnprojectRgbd = useCallback(
    async (params: {
      depthPngBuffer?: ArrayBuffer;
      depthDecoded?: DecodedDepthImage;
      rgbDecoded?: DecodedRgbImage | null;
      intrinsics: RgbdIntrinsics;
      name: string;
      targetSlot: 'A' | 'B';
    }) => {
      setBusyLabel('Worker 正在执行 RGB-D 深度图反投影...');
      try {
        const cloud = await computeEngine.unprojectRgbd(params);
        if (params.targetSlot === 'B') {
          setCloudB(cloud);
          setViewMode((prev) => (prev === 'single' ? 'split' : prev));
        } else {
          setCloudA(cloud);
          setOriginalCloudA(cloud);
          setProcessing(makeDefaultProcessing(cloud));
          setViewMode('single');
          setSettings((s) => ({
            ...s,
            colorMode: cloud.stats.hasColors ? 'rgb' : 'intensity',
          }));
          setCameraFitKey((k) => k + 1);
        }
        showToast(
          `RGB-D 反投影至 Slot ${params.targetSlot}：${cloud.count.toLocaleString()} 点（${cloud.metadata?.parseTimeMs} ms）`
        );
      } catch (e) {
        showToast(`RGB-D 反投影失败：${e instanceof Error ? e.message : String(e)}`, 'error');
        throw e;
      } finally {
        setBusyLabel(null);
      }
    },
    [showToast]
  );

  const handleExport = useCallback(
    async (cloud: PointCloudData, options: ExportOptions) => {
      setBusyLabel('Worker 正在打包导出二进制文件...');
      try {
        const { bytes, mime, ext } = await computeEngine.exportCloud(cloud, options);
        const blob = new Blob([bytes.buffer as ArrayBuffer], { type: mime });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `${cloud.name.replace(/\.[^.]+$/, '')}${ext}`;
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 4000);
        showToast(`导出成功：${a.download}（${(bytes.byteLength / (1024 * 1024)).toFixed(2)} MB）`);
      } catch (e) {
        showToast(`导出失败：${e instanceof Error ? e.message : String(e)}`, 'error');
      } finally {
        setBusyLabel(null);
      }
    },
    [showToast]
  );

  const handleSnapshot = useCallback(() => {
    const dataUrl = viewportRef.current?.captureSnapshotPng();
    if (!dataUrl) return;
    const a = document.createElement('a');
    a.href = dataUrl;
    a.download = `pointforge_snapshot_${Date.now()}.png`;
    a.click();
    showToast('已保存当前视图高清 PNG 快照');
  }, [showToast]);

  const handleMeasureClick = useCallback(
    (pt: [number, number, number]) => {
      if (!pendingMeasureStart) {
        setPendingMeasureStart(pt);
      } else {
        const dx = pt[0] - pendingMeasureStart[0];
        const dy = pt[1] - pendingMeasureStart[1];
        const dz = pt[2] - pendingMeasureStart[2];
        const distance = Math.hypot(dx, dy, dz);
        const seg: MeasurementSegment = {
          id: `seg_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          p1: pendingMeasureStart,
          p2: pt,
          distance,
          delta: [dx, dy, dz],
        };
        setMeasurements((prev) => [...prev, seg]);
        setPendingMeasureStart(null);
      }
    },
    [pendingMeasureStart]
  );

  // Global keyboard shortcuts (ignoring inputs & active modals)
  useEffect(() => {
    const anyModalOpen = showRgbdModal || showExportModal || showRecordModal;

    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isEditing =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);

      if (e.key === 'Escape') {
        setShowShortcuts(false);
        setPendingMeasureStart(null);
        setToolMode('orbit');
        setPickedPoint(null);
        return;
      }

      if (isEditing || anyModalOpen || e.ctrlKey || e.metaKey || e.altKey) return;

      const key = e.key.toLowerCase();
      if (key === '1') {
        viewportRef.current?.setCameraPreset('iso');
      } else if (key === '2') {
        viewportRef.current?.setCameraPreset('top');
      } else if (key === '3') {
        viewportRef.current?.setCameraPreset('front');
      } else if (key === '4') {
        viewportRef.current?.setCameraPreset('side');
      } else if (key === 'r') {
        viewportRef.current?.resetCamera();
      } else if (key === 'i') {
        setInspectorOpen((v) => !v);
      } else if (key === 'g') {
        setSettings((s) => ({ ...s, showGrid: !s.showGrid }));
      } else if (key === 'b') {
        setSettings((s) => ({ ...s, showBBox: !s.showBBox }));
      } else if (e.code === 'Space') {
        e.preventDefault();
        setSettings((s) => ({ ...s, autoRotate: !s.autoRotate }));
      } else if (key === 's') {
        const order: ViewMode[] = ['single', 'split', 'curtain'];
        const next = order[(order.indexOf(viewMode) + 1) % order.length];
        handleViewModeChange(next);
      } else if (key === 'p') {
        setToolMode((m) => (m === 'pick' ? 'orbit' : 'pick'));
      } else if (key === 'm') {
        setToolMode((m) => (m === 'measure' ? 'orbit' : 'measure'));
      } else if (e.key === '?') {
        setShowShortcuts((v) => !v);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleViewModeChange, showExportModal, showRecordModal, showRgbdModal, viewMode]);

  // Flicker-free drag-and-drop with dual-file support
  const handleDragEnter = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    dragDepthRef.current += 1;
    if (dragDepthRef.current === 1) setDragging(true);
  };

  const handleDragOver = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
  };

  const handleDragLeave = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) setDragging(false);
  };

  const handleDrop = useCallback(
    async (e: React.DragEvent<HTMLDivElement>) => {
      e.preventDefault();
      dragDepthRef.current = 0;
      setDragging(false);
      const files = Array.from(e.dataTransfer.files ?? []);
      if (files.length === 0) return;

      const isImageFile = (f: File) =>
        /\.(png|jpe?g|webp)$/i.test(f.name) || f.type.startsWith('image/');
      const imageFiles = files.filter(isImageFile);
      const rect = e.currentTarget.getBoundingClientRect();
      const targetSlot: 'A' | 'B' =
        viewMode !== 'single' && e.clientX > rect.left + rect.width / 2 ? 'B' : 'A';

      if (imageFiles.length > 0) {
        const depth =
          imageFiles.find((f) => /depth/i.test(f.name)) ??
          imageFiles.find((f) => /\.png$/i.test(f.name)) ??
          imageFiles[0];
        const rgb = imageFiles.find((f) => f !== depth) ?? null;
        setDroppedRgbd({ depth, rgb, slot: targetSlot });
        setShowRgbdModal(true);
        showToast(`已识别图像文件，自动填入 RGB-D 反投影弹窗（深度图：${depth.name}）`);
        return;
      }

      if (files.length >= 2) {
        await handleOpenFile(files[0], 'A');
        await handleOpenFile(files[1], 'B');
        setViewMode('split');
        return;
      }

      await handleOpenFile(files[0], targetSlot);
    },
    [handleOpenFile, showToast, viewMode]
  );

  const hasErrorData = Boolean(
    (cloudB?.errors && cloudB.errors.length === cloudB.count) ||
      (cloudA?.errors && cloudA.errors.length === cloudA.count)
  );

  return (
    <div className="app-shell">
      <TopBar
        viewMode={viewMode}
        onViewModeChange={handleViewModeChange}
        onOpenFile={handleOpenFile}
        onLoadDemo={handleLoadDemo}
        onOpenRgbdModal={() => {
          setDroppedRgbd(null);
          setShowRgbdModal(true);
        }}
        onOpenExportModal={() => setShowExportModal(true)}
        onOpenRecordModal={() => setShowRecordModal(true)}
        hasCloud={Boolean(cloudA)}
        inspectorOpen={inspectorOpen}
        onToggleInspector={() => setInspectorOpen((v) => !v)}
        showShortcuts={showShortcuts}
        onToggleShortcuts={() => setShowShortcuts((v) => !v)}
        onCloseShortcuts={() => setShowShortcuts(false)}
      />

      <input
        ref={slotBInputRef}
        type="file"
        accept=".ply,.pcd,.las,.obj"
        style={{ display: 'none' }}
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) handleOpenFile(f, 'B');
          e.target.value = '';
        }}
      />

      <main className="workspace">
        <div
          className="viewport-stage"
          data-canvas-bg={settings.background}
          onDragEnter={handleDragEnter}
          onDragOver={handleDragOver}
          onDragLeave={handleDragLeave}
          onDrop={handleDrop}
        >
          <ViewportCanvas
            ref={viewportRef}
            cloudA={cloudA}
            cloudB={cloudB}
            viewMode={viewMode}
            curtainRatio={curtainRatio}
            onCurtainRatioChange={setCurtainRatio}
            settings={settings}
            clipBox={clipBox}
            toolMode={toolMode}
            pickedPoint={pickedPoint}
            onPickPoint={setPickedPoint}
            pendingMeasureStart={pendingMeasureStart}
            measurements={measurements}
            onMeasureClick={handleMeasureClick}
            cameraFitKey={cameraFitKey}
            onFpsUpdate={setFps}
          />

          {/* Floating Left Tool Rail */}
          <ViewportToolRail
            toolMode={toolMode}
            onToolModeChange={(mode) => {
              setToolMode(mode);
              if (mode !== 'measure') setPendingMeasureStart(null);
            }}
            clipBox={clipBox}
            onToggleClipBox={() => setClipBox((prev) => ({ ...prev, enabled: !prev.enabled }))}
            settings={settings}
            onSettingsChange={setSettings}
            onSnapshot={handleSnapshot}
            hasErrorData={hasErrorData}
          />

          {/* Floating Slot A badge */}
          {cloudA && (
            <div className="hud-slot-badge hud-slot-a">
              <span className="slot-dot a" />
              <div style={{ minWidth: 0 }}>
                <div className="hud-title">
                  {viewMode !== 'single' ? 'SLOT A · ' : ''}
                  {cloudA.name}
                </div>
                <div className="hud-meta">
                  {cloudA.count.toLocaleString()} pts · {cloudA.stats.estimatedMemoryMB} MB
                </div>
              </div>
            </div>
          )}

          {/* Floating Slot B badge (with contextual upload button) */}
          {viewMode !== 'single' && cloudB && (
            <div
              className={`hud-slot-badge hud-slot-b ${viewMode === 'curtain' ? 'curtain-right' : ''}`}
            >
              <span className="slot-dot b" />
              <div style={{ minWidth: 0 }}>
                <div className="hud-title">SLOT B · {cloudB.name}</div>
                <div className="hud-meta">
                  {cloudB.count.toLocaleString()} pts
                  {cloudA && cloudA.count > 0
                    ? ` (${(((cloudB.count - cloudA.count) / cloudA.count) * 100).toFixed(1)}%)`
                    : ''}
                  {cloudB.metadata?.c2c ? ` · RMSE ${cloudB.metadata.c2c.rmse.toFixed(4)}` : ''}
                </div>
              </div>
              <button
                className="hud-inline-btn"
                title="替换载入 Slot B 对比点云"
                aria-label="载入 Slot B 文件"
                onClick={() => slotBInputRef.current?.click()}
              >
                <FolderOpen size={12} />
              </button>
            </div>
          )}

          {/* Active Pick / Measure Tool Status Pill */}
          {toolMode !== 'orbit' && (
            <div className={`tool-status-banner ${toolMode === 'pick' ? 'pick' : ''}`}>
              {toolMode === 'pick' ? (
                <>
                  <Crosshair size={13} />
                  <span>点拾取模式：点击画布上任意 3D 点查看坐标、颜色与误差</span>
                </>
              ) : (
                <>
                  <Ruler size={13} />
                  <span>
                    {pendingMeasureStart
                      ? '测距模式：请点击第 2 个目标点完成 3D 标尺测量'
                      : '测距模式：依次点击两点测量 3D 欧氏距离'}
                  </span>
                  {measurements.length > 0 && (
                    <button
                      className="btn btn-sm"
                      onClick={() => {
                        setMeasurements([]);
                        setPendingMeasureStart(null);
                      }}
                    >
                      <Trash2 size={11} />
                      清空 ({measurements.length})
                    </button>
                  )}
                </>
              )}
              <button
                className="toast-close"
                title="退出工具 [Esc]"
                onClick={() => {
                  setToolMode('orbit');
                  setPendingMeasureStart(null);
                }}
              >
                <X size={13} />
              </button>
            </div>
          )}

          {/* Floating Picked Point Inspector Card */}
          {pickedPoint && (
            <div className="picked-point-card" role="region" aria-label="拾取点属性">
              <div className="picked-point-head">
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                  <Crosshair size={12} />
                  Slot {pickedPoint.slot} · Point #{pickedPoint.index.toLocaleString()}
                </span>
                <button
                  className="toast-close"
                  aria-label="关闭拾取卡片"
                  onClick={() => setPickedPoint(null)}
                >
                  <X size={13} />
                </button>
              </div>
              <div className="picked-point-grid tabular-nums">
                <span className="picked-point-key">XYZ</span>
                <span className="picked-point-val">
                  {pickedPoint.position.map((v) => v.toFixed(4)).join(', ')}
                </span>
                {pickedPoint.color && (
                  <>
                    <span className="picked-point-key">RGB</span>
                    <span
                      className="picked-point-val"
                      style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'flex-end', gap: 6 }}
                    >
                      <span
                        style={{
                          width: 10,
                          height: 10,
                          borderRadius: 3,
                          border: '1px solid rgba(255,255,255,0.3)',
                          background: `rgb(${Math.round(pickedPoint.color[0] * 255)}, ${Math.round(
                            pickedPoint.color[1] * 255
                          )}, ${Math.round(pickedPoint.color[2] * 255)})`,
                        }}
                      />
                      {pickedPoint.color.map((c) => Math.round(c * 255)).join(', ')}
                    </span>
                  </>
                )}
                {pickedPoint.intensity !== undefined && (
                  <>
                    <span className="picked-point-key">Intensity</span>
                    <span className="picked-point-val">{pickedPoint.intensity.toFixed(3)}</span>
                  </>
                )}
                {pickedPoint.error !== undefined && (
                  <>
                    <span className="picked-point-key">C2C Error</span>
                    <span className="picked-point-val" style={{ color: '#fb7185' }}>
                      {pickedPoint.error.toFixed(5)} m
                    </span>
                  </>
                )}
              </div>
            </div>
          )}

          {/* Floating Scientific Colormap Legend */}
          <ColormapLegend
            cloudA={cloudA}
            cloudB={cloudB}
            viewMode={viewMode}
            settings={settings}
            onColormapChange={(colormap) => setSettings((s) => ({ ...s, colormap }))}
          />

          {/* Bottom left compact telemetry HUD */}
          <div className="hud-bottom-bar">
            <span className="hud-pill">
              <span className="pulse-dot" />
              Local Worker · WebGL2 · {fps} FPS
            </span>
            <span className="hud-pill hint-pill">
              LMB 旋转 · RMB 平移 · 双击聚焦 · ? 快捷键
            </span>
          </div>

          {/* Bottom right camera preset bar with shortcut hints */}
          <div className="camera-bar">
            <button onClick={() => viewportRef.current?.setCameraPreset('iso')} title="等轴测 [1]">
              ISO <kbd>1</kbd>
            </button>
            <button onClick={() => viewportRef.current?.setCameraPreset('top')} title="俯视图 [2]">
              TOP <kbd>2</kbd>
            </button>
            <button onClick={() => viewportRef.current?.setCameraPreset('front')} title="正视图 [3]">
              FRONT <kbd>3</kbd>
            </button>
            <button onClick={() => viewportRef.current?.setCameraPreset('side')} title="侧视图 [4]">
              SIDE <kbd>4</kbd>
            </button>
            <button onClick={() => viewportRef.current?.resetCamera()} title="重置视角 [R]">
              RESET <kbd>R</kbd>
            </button>
          </div>

          {/* Dual-Zone Drag & Drop Overlay */}
          {dragging && (
            <div className={`drop-overlay ${viewMode !== 'single' ? 'dual-zone' : ''}`}>
              {viewMode !== 'single' ? (
                <>
                  <div className="drop-zone-pane">
                    <UploadCloud size={36} color="#38bdf8" />
                    <div style={{ fontSize: 15, fontWeight: 700 }}>拖放到此加载至 Slot A</div>
                    <div style={{ color: '#94a3b8', fontSize: 12 }}>
                      支持 .ply / .pcd / .las / .obj 或 16-bit PNG 深度图 · 拖入 2 个点云自动分屏 A & B
                    </div>
                  </div>
                  <div className="drop-zone-pane slot-b">
                    <UploadCloud size={36} color="#34d399" />
                    <div style={{ fontSize: 15, fontWeight: 700 }}>拖放到此加载至 Slot B</div>
                    <div style={{ color: '#94a3b8', fontSize: 12 }}>
                      100% 本地 Web Worker 零上传解析
                    </div>
                  </div>
                </>
              ) : (
                <>
                  <UploadCloud size={42} color="#38bdf8" />
                  <div style={{ fontSize: 15, fontWeight: 700 }}>
                    释放文件以本地加载点云 (.ply / .pcd / .las / .obj) 或 PNG 深度图
                  </div>
                  <div style={{ color: '#94a3b8', fontSize: 12 }}>
                    同时拖入 2 个文件可自动进入 A / B 分屏对比 · 100% 本地零上传
                  </div>
                </>
              )}
            </div>
          )}

          {busyLabel && (
            <div className="busy-banner">
              <Loader2 size={14} className="spin" />
              {busyLabel}
            </div>
          )}

          {toast && (
            <div className={`toast-banner ${toast.kind === 'error' ? 'error' : ''}`} role="status">
              {toast.kind === 'error' && <AlertCircle size={14} color="#fb7185" />}
              <span>{toast.text}</span>
              <button
                className="toast-close"
                aria-label="关闭提示"
                onClick={() => setToast(null)}
              >
                <X size={13} />
              </button>
            </div>
          )}
        </div>

        <InspectorPanel
          collapsed={!inspectorOpen}
          cloudA={cloudA}
          cloudB={cloudB}
          viewMode={viewMode}
          processing={processing}
          onProcessingChange={setProcessing}
          onApplyProcess={handleApplyProcess}
          onResetOriginal={handleResetOriginal}
          canReset={Boolean(originalCloudA && cloudA && cloudA.id !== originalCloudA.id)}
          isBusy={Boolean(busyLabel)}
          settings={settings}
          onSettingsChange={setSettings}
          clipBox={clipBox}
          onClipBoxChange={setClipBox}
          onSnapshot={handleSnapshot}
          onComputeC2C={handleComputeC2C}
          onExportQcReport={handleExportQcReport}
          measurements={measurements}
          onClearMeasurements={() => {
            setMeasurements([]);
            setPendingMeasureStart(null);
          }}
        />
      </main>

      {showRgbdModal && (
        <RgbdModal
          initialDepthFile={droppedRgbd?.depth ?? null}
          initialRgbFile={droppedRgbd?.rgb ?? null}
          initialTargetSlot={droppedRgbd?.slot ?? 'A'}
          onClose={() => {
            setShowRgbdModal(false);
            setDroppedRgbd(null);
          }}
          onUnproject={handleUnprojectRgbd}
        />
      )}

      {showExportModal && (
        <ExportModal
          cloudA={cloudA}
          cloudB={cloudB}
          onClose={() => setShowExportModal(false)}
          onExport={handleExport}
        />
      )}

      {showRecordModal && (
        <RecordStudioModal
          renderer={viewportRef.current}
          viewMode={viewMode}
          hasCloudB={Boolean(cloudB)}
          defaultBackground={settings.background}
          defaultLabelA={cloudA ? `Raw (${cloudA.count.toLocaleString()} pts)` : 'Slot A'}
          defaultLabelB={
            cloudB
              ? `Cleaned (${cloudB.count.toLocaleString()} pts)${
                  cloudB.metadata?.c2c ? ` · RMSE ${cloudB.metadata.c2c.rmse.toFixed(4)}` : ''
                }`
              : 'Slot B'
          }
          onClose={() => setShowRecordModal(false)}
        />
      )}
    </div>
  );
};

export default App;
