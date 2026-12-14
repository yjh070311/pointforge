import { decode } from 'fast-png';
import type { PointCloudData, RgbdIntrinsics } from '../../types/pointcloud';
import { computeCloudStats } from '../algorithms/stats';

export interface RgbdCameraPreset {
  id: string;
  label: string;
  description: string;
  intrinsics: RgbdIntrinsics;
}

export const RGBD_CAMERA_PRESETS: RgbdCameraPreset[] = [
  {
    id: 'realsense-d435i-640',
    label: 'Intel RealSense D435i (640×480)',
    description: '16-bit mm 深度图 (depthScale = 1000)',
    intrinsics: {
      fx: 615.0,
      fy: 615.0,
      cx: 320.0,
      cy: 240.0,
      depthScale: 1000,
      minDepth: 0.15,
      maxDepth: 6.0,
      stride: 1,
      flipY: true,
      autoNormalize8Bit: false,
    },
  },
  {
    id: 'tum-fr1',
    label: 'TUM RGB-D Benchmark (640×480)',
    description: '16-bit PNG (depthScale = 5000)',
    intrinsics: {
      fx: 517.3,
      fy: 516.5,
      cx: 318.6,
      cy: 255.3,
      depthScale: 5000,
      minDepth: 0.2,
      maxDepth: 5.5,
      stride: 1,
      flipY: true,
      autoNormalize8Bit: false,
    },
  },
  {
    id: 'scannet',
    label: 'ScanNet v2 (640×480)',
    description: '16-bit mm PNG (depthScale = 1000)',
    intrinsics: {
      fx: 577.87,
      fy: 577.87,
      cx: 319.5,
      cy: 239.5,
      depthScale: 1000,
      minDepth: 0.2,
      maxDepth: 8.0,
      stride: 1,
      flipY: true,
      autoNormalize8Bit: false,
    },
  },
  {
    id: 'generic-8bit',
    label: '通用 8-bit 相对深度图 (DepthAnything / MiDaS)',
    description: '8-bit 灰度自动映射至 0.5m–4.0m',
    intrinsics: {
      fx: 525.0,
      fy: 525.0,
      cx: 320.0,
      cy: 240.0,
      depthScale: 255,
      minDepth: 0.3,
      maxDepth: 4.5,
      stride: 1,
      flipY: true,
      autoNormalize8Bit: true,
    },
  },
];

export interface DecodedDepthImage {
  width: number;
  height: number;
  bitDepth: 8 | 16;
  values: Uint16Array | Uint8Array;
}

export interface DecodedRgbImage {
  width: number;
  height: number;
  rgba: Uint8ClampedArray;
}

function isPngSignature(buf: ArrayBuffer): boolean {
  if (buf.byteLength < 8) return false;
  const b = new Uint8Array(buf, 0, 8);
  return b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47;
}

/**
 * Decode a 16-bit or 8-bit PNG depth buffer losslessly via `fast-png`.
 */
export function decodeDepthPngBuffer(buffer: ArrayBuffer): DecodedDepthImage {
  if (!isPngSignature(buffer)) {
    throw new Error('Not a PNG buffer');
  }
  const png = decode(new Uint8Array(buffer));
  const { width, height, channels, depth, data } = png;
  const pixelCount = width * height;

  if (depth === 16) {
    const out = new Uint16Array(pixelCount);
    const src = data as Uint16Array;
    if (channels === 1) {
      out.set(src.subarray(0, pixelCount));
    } else {
      for (let i = 0; i < pixelCount; i++) {
        out[i] = src[i * channels];
      }
    }
    return { width, height, bitDepth: 16, values: out };
  }

  const out = new Uint8Array(pixelCount);
  const src = data as Uint8Array;
  if (channels === 1) {
    out.set(src.subarray(0, pixelCount));
  } else {
    for (let i = 0; i < pixelCount; i++) {
      // Luminance fallback for RGB-encoded depth preview PNG
      const base = i * channels;
      out[i] = Math.round(0.299 * src[base] + 0.587 * src[base + 1] + 0.114 * src[base + 2]);
    }
  }
  return { width, height, bitDepth: 8, values: out };
}

/**
 * Unproject a Depth Map (+ optional aligned RGB image) into a 3D PointCloudData using pinhole intrinsics.
 */
export function unprojectRgbdToPointCloud(
  depthImg: DecodedDepthImage,
  rgbImg: DecodedRgbImage | null,
  intrinsics: RgbdIntrinsics,
  name = 'rgbd_cloud'
): PointCloudData {
  const t0 = performance.now();
  const { width, height, bitDepth, values } = depthImg;
  const stride = Math.max(1, Math.round(intrinsics.stride));
  const fx = intrinsics.fx || width * 0.85;
  const fy = intrinsics.fy || width * 0.85;
  const cx = intrinsics.cx ?? width / 2;
  const cy = intrinsics.cy ?? height / 2;

  const maxPts = Math.ceil(width / stride) * Math.ceil(height / stride);
  const posBuf = new Float32Array(maxPts * 3);
  const colBuf = rgbImg ? new Float32Array(maxPts * 3) : undefined;
  const depthMetricBuf = new Float32Array(maxPts);

  let valid = 0;
  let invalid = 0;
  const scaleX = rgbImg ? rgbImg.width / width : 1;
  const scaleY = rgbImg ? rgbImg.height / height : 1;

  for (let v = 0; v < height; v += stride) {
    for (let u = 0; u < width; u += stride) {
      const raw = values[v * width + u];
      if (raw === 0) {
        invalid++;
        continue;
      }

      let z: number;
      if (bitDepth === 8 && intrinsics.autoNormalize8Bit) {
        const norm = raw / 255;
        z = intrinsics.minDepth + norm * (intrinsics.maxDepth - intrinsics.minDepth);
      } else {
        z = raw / Math.max(intrinsics.depthScale, 1e-6);
      }

      if (!Number.isFinite(z) || z < intrinsics.minDepth || z > intrinsics.maxDepth) {
        invalid++;
        continue;
      }

      const x = ((u - cx) * z) / fx;
      const yCam = ((v - cy) * z) / fy;
      const y = intrinsics.flipY ? -yCam : yCam;
      const zWorld = -z;

      const o3 = valid * 3;
      posBuf[o3] = x;
      posBuf[o3 + 1] = y;
      posBuf[o3 + 2] = zWorld;
      depthMetricBuf[valid] = z;

      if (colBuf && rgbImg) {
        const ru = Math.min(rgbImg.width - 1, Math.floor(u * scaleX));
        const rv = Math.min(rgbImg.height - 1, Math.floor(v * scaleY));
        const rIdx = (rv * rgbImg.width + ru) * 4;
        colBuf[o3] = rgbImg.rgba[rIdx] / 255;
        colBuf[o3 + 1] = rgbImg.rgba[rIdx + 1] / 255;
        colBuf[o3 + 2] = rgbImg.rgba[rIdx + 2] / 255;
      }
      valid++;
    }
  }

  const positions = posBuf.slice(0, valid * 3);
  const colors = colBuf ? colBuf.slice(0, valid * 3) : undefined;
  const intensities = depthMetricBuf.slice(0, valid);

  // Normalize depth into [0,1] in intensities channel for depth visualization
  const dSpan = Math.max(intrinsics.maxDepth - intrinsics.minDepth, 1e-5);
  for (let i = 0; i < valid; i++) {
    intensities[i] = Math.min(1, Math.max(0, (intensities[i] - intrinsics.minDepth) / dSpan));
  }

  const stats = computeCloudStats(positions, colors, intensities, undefined, invalid);
  return {
    id: crypto.randomUUID ? crypto.randomUUID() : `rgbd-${Date.now()}`,
    name,
    format: 'rgbd',
    count: valid,
    positions,
    colors,
    intensities,
    stats,
    metadata: {
      parseTimeMs: +(performance.now() - t0).toFixed(1),
      originalCount: valid,
      pipelineSummary: `RGB-D ${width}×${height} (${bitDepth}-bit, fx=${fx.toFixed(0)})`,
    },
  };
}
