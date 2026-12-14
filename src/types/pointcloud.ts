export type SourceFormat = 'ply' | 'pcd' | 'las' | 'obj' | 'rgbd' | 'demo';

export type ColorMode = 'rgb' | 'elevation' | 'intensity' | 'depth' | 'error' | 'solid';
export type ColormapName = 'turbo' | 'viridis' | 'plasma' | 'grayscale';
export type ViewMode = 'single' | 'split' | 'curtain';
export type ToolMode = 'orbit' | 'pick' | 'measure';
export type BackgroundPreset = 'dark' | 'light' | 'white' | 'transparent';

export interface ClipBoxConfig {
  enabled: boolean;
  /** Normalized [0..1] lower bounds along cloud bbox X/Y/Z */
  min: [number, number, number];
  /** Normalized [0..1] upper bounds along cloud bbox X/Y/Z */
  max: [number, number, number];
}

export interface C2CStats {
  count: number;
  rmse: number;
  mae: number;
  p95: number;
  max: number;
  chamfer: number;
  fScore: number;
  fThreshold: number;
  histogram: number[];
  durationMs: number;
}

export interface PickedPointInfo {
  slot: 'A' | 'B';
  index: number;
  position: [number, number, number];
  color?: [number, number, number];
  intensity?: number;
  error?: number;
}

export interface MeasurementSegment {
  id: string;
  p1: [number, number, number];
  p2: [number, number, number];
  distance: number;
  delta: [number, number, number];
}

export interface PointCloudStats {
  count: number;
  invalidCount: number;
  min: [number, number, number];
  max: [number, number, number];
  size: [number, number, number];
  center: [number, number, number];
  boundingRadius: number;
  hasColors: boolean;
  hasIntensity: boolean;
  hasNormals: boolean;
  elevationHistogram: number[];
  estimatedMemoryMB: number;
}

export interface PointCloudData {
  id: string;
  name: string;
  format: SourceFormat;
  count: number;
  positions: Float32Array;
  colors?: Float32Array;
  intensities?: Float32Array;
  normals?: Float32Array;
  errors?: Float32Array;
  stats: PointCloudStats;
  metadata?: {
    sourceBytes?: number;
    parseTimeMs?: number;
    processTimeMs?: number;
    pipelineSummary?: string;
    originalCount?: number;
    c2c?: C2CStats;
  };
}

export interface ProcessingConfig {
  enableVoxel: boolean;
  voxelSize: number;
  enableSor: boolean;
  sorMeanK: number;
  sorStdRatio: number;
  centerToOrigin: boolean;
  alignGround: boolean;
  swapYZ: boolean;
}

export interface RgbdIntrinsics {
  fx: number;
  fy: number;
  cx: number;
  cy: number;
  depthScale: number; // e.g., 1000 for 16-bit mm -> meters
  minDepth: number; // meters
  maxDepth: number; // meters
  stride: number; // pixel step (1 = full res, 2 = 1/4 points)
  flipY: boolean;
  autoNormalize8Bit: boolean;
}

export interface ViewerSettings {
  colorMode: ColorMode;
  colormap: ColormapName;
  pointSize: number;
  sizeAttenuation: boolean;
  background: BackgroundPreset;
  showGrid: boolean;
  showAxes: boolean;
  showBBox: boolean;
  autoRotate: boolean;
  autoRotateSpeed: number;
  errorScaleMax?: number;
}

export interface ExportOptions {
  format: 'glb-points' | 'glb-mesh' | 'ply-binary' | 'ply-ascii' | 'pcd-binary' | 'pcd-ascii';
  includeColors: boolean;
  includeNormals: boolean;
  splatRadius?: number; // used for glb-mesh (PPT 100% compatible micro-tetrahedron mode)
}

export interface RecordConfig {
  format: 'mp4' | 'webm' | 'gif';
  width: number;
  height: number;
  fps: number;
  durationSec: number;
  orbitTurns: number;
  elevationDeg: number;
  background: BackgroundPreset;
  showLabels: boolean;
  labelA: string;
  labelB: string;
  splitMode: boolean;
  curtainSweep?: boolean;
}
