import type { PointCloudData } from '../../types/pointcloud';
import { computeCloudStats } from './stats';

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Demo 1: Industrial RGB-D Surface Scan (Steel Plate + Machined Groove + Surface Defect + Flying Outliers)
 * Perfect for demonstrating Voxel + SOR cleaning and before/after split-screen comparison!
 */
export function generateIndustrialRgbdDemo(withNoise = true): PointCloudData {
  const rand = mulberry32(withNoise ? 20261212 : 20261213);
  const gridW = 240;
  const gridH = 180;
  const baseCount = gridW * gridH;
  const outlierCount = withNoise ? 3200 : 0;
  const total = baseCount + outlierCount;

  const positions = new Float32Array(total * 3);
  const colors = new Float32Array(total * 3);
  const intensities = new Float32Array(total);

  let idx = 0;
  for (let iy = 0; iy < gridH; iy++) {
    for (let ix = 0; ix < gridW; ix++) {
      const u = (ix / (gridW - 1) - 0.5) * 4.2;
      const v = (iy / (gridH - 1) - 0.5) * 3.1;

      // Subtle machined curvature + flange step + scratch defect + pit cluster
      let h = 0.08 * Math.cos(u * 0.9) * Math.cos(v * 0.8);

      // Raised machined mounting boss
      const bossR = Math.hypot(u + 0.95, v - 0.25);
      if (bossR < 0.72) {
        const bevel = Math.min(1, (0.72 - bossR) * 8);
        h += 0.34 * bevel;
        if (bossR < 0.28) h -= 0.28 * Math.min(1, (0.28 - bossR) * 10);
      }

      // Linear surface scratch defect (simulated industrial surface defect!)
      const scratchDist = Math.abs((v + 0.35) - 0.32 * u) / Math.hypot(1, 0.32);
      const inScratchSpan = u > -0.2 && u < 1.55;
      const isScratch = inScratchSpan && scratchDist < 0.065;
      if (isScratch) {
        h -= 0.14 * (1 - scratchDist / 0.065);
      }

      // Pitting defect region
      const pitR = Math.hypot(u - 0.85, v + 0.65);
      const isPit = pitR < 0.28;
      if (isPit) {
        h -= 0.11 * Math.cos((pitR / 0.28) * Math.PI * 0.5);
      }

      const jitter = withNoise ? (rand() - 0.5) * 0.022 : 0;
      const o3 = idx * 3;
      positions[o3] = u;
      positions[o3 + 1] = h + jitter;
      positions[o3 + 2] = v;

      // Metallic brushed steel shading + highlighted red/amber defect mask cue
      const grain = 0.06 * Math.sin(u * 26 + v * 3);
      if (isScratch) {
        colors[o3] = 0.95;
        colors[o3 + 1] = 0.32;
        colors[o3 + 2] = 0.24;
        intensities[idx] = 0.95;
      } else if (isPit) {
        colors[o3] = 0.96;
        colors[o3 + 1] = 0.66;
        colors[o3 + 2] = 0.18;
        intensities[idx] = 0.85;
      } else if (bossR < 0.72) {
        colors[o3] = 0.38 + grain;
        colors[o3 + 1] = 0.54 + grain;
        colors[o3 + 2] = 0.72 + grain;
        intensities[idx] = 0.62;
      } else {
        colors[o3] = 0.56 + grain;
        colors[o3 + 1] = 0.62 + grain;
        colors[o3 + 2] = 0.68 + grain;
        intensities[idx] = 0.4 + h * 0.5;
      }
      idx++;
    }
  }

  // Flying depth-discontinuity & specular reflection outliers (classic RealSense / ToF artifacts)
  for (let k = 0; k < outlierCount; k++) {
    const o3 = idx * 3;
    positions[o3] = (rand() - 0.5) * 5.2;
    positions[o3 + 1] = (rand() - 0.3) * 2.2;
    positions[o3 + 2] = (rand() - 0.5) * 4.0;
    colors[o3] = 0.82;
    colors[o3 + 1] = 0.88;
    colors[o3 + 2] = 0.95;
    intensities[idx] = 0.15;
    idx++;
  }

  const stats = computeCloudStats(positions, colors, intensities);
  return {
    id: `demo-rgbd-${withNoise ? 'noisy' : 'clean'}`,
    name: withNoise ? 'industrial_rgbd_raw_noisy.ply' : 'industrial_rgbd_cleaned.ply',
    format: 'demo',
    count: total,
    positions,
    colors,
    intensities,
    stats,
    metadata: {
      parseTimeMs: 4.2,
      originalCount: total,
      pipelineSummary: withNoise ? 'Simulated RealSense D435i Scan + Specular Outliers' : 'Clean Ground-Truth Surface',
    },
  };
}

/**
 * Demo 2: Autonomous Driving 64-beam LiDAR Street Scene (rings, vehicles, curbs, trees, intensity).
 */
export function generateLidarStreetDemo(): PointCloudData {
  const rand = mulberry32(424242);
  const posList: number[] = [];
  const colList: number[] = [];
  const intList: number[] = [];

  const pushPt = (x: number, y: number, z: number, r: number, g: number, b: number, intensity: number) => {
    posList.push(x, y, z);
    colList.push(r, g, b);
    intList.push(intensity);
  };

  // Concentric LiDAR rings on road + lane markings
  for (let ring = 0; ring < 52; ring++) {
    const radius = 1.6 + ring * 0.38;
    const ptsInRing = Math.floor(140 + ring * 14);
    for (let j = 0; j < ptsInRing; j++) {
      const ang = (j / ptsInRing) * Math.PI * 2 + rand() * 0.008;
      const x = Math.cos(ang) * radius;
      const z = Math.sin(ang) * radius;
      if (Math.abs(x) > 16 || Math.abs(z) > 18) continue;

      let y = (rand() - 0.5) * 0.03;
      let isSidewalk = Math.abs(x) > 5.2;
      if (isSidewalk) y += 0.22;

      const isLane = !isSidewalk && (Math.abs(x) < 0.16 || Math.abs(Math.abs(x) - 3.6) < 0.14);
      if (isLane) {
        pushPt(x, y + 0.01, z, 0.96, 0.92, 0.55, 0.98);
      } else if (isSidewalk) {
        pushPt(x, y, z, 0.48, 0.52, 0.58, 0.45);
      } else {
        pushPt(x, y, z, 0.24, 0.29, 0.36, 0.22);
      }
    }
  }

  // Vehicles (sampled 3D boxes with cabins)
  const addVehicle = (cx: number, cz: number, yaw: number, cr: number, cg: number, cb: number) => {
    const cos = Math.cos(yaw), sin = Math.sin(yaw);
    for (let i = 0; i < 4200; i++) {
      const u = (rand() - 0.5) * 2.0;
      const v = (rand() - 0.5) * 4.4;
      const isCabin = Math.abs(v) < 1.25 && rand() > 0.45;
      const h = isCabin ? 0.85 + rand() * 0.65 : 0.25 + rand() * 0.65;
      // Snap mostly to shell
      let lx = u, lz = v, ly = h;
      const face = Math.floor(rand() * 5);
      if (face === 0) lx = u > 0 ? 1.0 : -1.0;
      else if (face === 1) lz = v > 0 ? 2.2 : -2.2;
      else if (face === 2) ly = isCabin ? 1.5 : 0.9;
      const wx = cx + lx * cos - lz * sin;
      const wz = cz + lx * sin + lz * cos;
      pushPt(wx, ly, wz, cr, cg, cb, 0.82);
    }
  };

  addVehicle(-1.8, -6.2, 0.04, 0.22, 0.78, 0.95);
  addVehicle(1.9, 5.4, -0.05, 0.95, 0.42, 0.35);
  addVehicle(-1.9, 9.8, 0.02, 0.38, 0.88, 0.55);

  // Building facades & roadside trees
  for (let side of [-1, 1]) {
    for (let i = 0; i < 6500; i++) {
      const x = side * (8.5 + (rand() - 0.5) * 0.25);
      const y = rand() * 6.5;
      const z = (rand() - 0.5) * 32;
      pushPt(x, y, z, 0.42, 0.48, 0.6, 0.52 + (y / 6.5) * 0.25);
    }
    for (let tz = -12; tz <= 12; tz += 8) {
      const tx = side * 6.6;
      for (let i = 0; i < 650; i++) {
        const theta = rand() * Math.PI * 2;
        const phi = Math.acos(2 * rand() - 1);
        const rad = 0.6 + rand() * 1.1;
        const px = tx + rad * Math.sin(phi) * Math.cos(theta);
        const py = 2.8 + rad * Math.cos(phi) * 1.25;
        const pz = tz + rad * Math.sin(phi) * Math.sin(theta);
        pushPt(px, py, pz, 0.22 + rand() * 0.12, 0.68 + rand() * 0.15, 0.34, 0.65);
      }
    }
  }

  const positions = new Float32Array(posList);
  const colors = new Float32Array(colList);
  const intensities = new Float32Array(intList);
  const stats = computeCloudStats(positions, colors, intensities);

  return {
    id: 'demo-lidar-street',
    name: 'autonomous_lidar_64beam.pcd',
    format: 'demo',
    count: positions.length / 3,
    positions,
    colors,
    intensities,
    stats,
    metadata: {
      parseTimeMs: 6.1,
      originalCount: positions.length / 3,
      pipelineSummary: 'Simulated 64-Beam Urban LiDAR Frame',
    },
  };
}

/**
 * Demo 3: Dense 3D Reconstruction Torus Knot + Floating Reconstruction Noise (80k pts).
 */
export function generateReconstructionDemo(): PointCloudData {
  const rand = mulberry32(991122);
  const mainCount = 72000;
  const noiseCount = 4500;
  const total = mainCount + noiseCount;
  const positions = new Float32Array(total * 3);
  const colors = new Float32Array(total * 3);
  const intensities = new Float32Array(total);

  for (let i = 0; i < mainCount; i++) {
    const t = rand() * Math.PI * 2;
    const p = 2, q = 3;
    const r = Math.cos(q * t) + 2.2;
    const cx = r * Math.cos(p * t);
    const cy = -Math.sin(q * t);
    const cz = r * Math.sin(p * t);

    // Tube cross-section
    const u = rand() * Math.PI * 2;
    const tubeR = 0.42 + 0.06 * Math.sin(t * 12);
    const nx = Math.cos(u) * Math.cos(p * t);
    const ny = Math.sin(u);
    const nz = Math.cos(u) * Math.sin(p * t);

    const x = cx + nx * tubeR + (rand() - 0.5) * 0.03;
    const y = cy + ny * tubeR + (rand() - 0.5) * 0.03;
    const z = cz + nz * tubeR + (rand() - 0.5) * 0.03;

    const o3 = i * 3;
    positions[o3] = x;
    positions[o3 + 1] = y;
    positions[o3 + 2] = z;

    const hue = (t / (Math.PI * 2));
    colors[o3] = 0.5 + 0.45 * Math.cos(6.28318 * (hue + 0.0));
    colors[o3 + 1] = 0.5 + 0.45 * Math.cos(6.28318 * (hue + 0.33));
    colors[o3 + 2] = 0.5 + 0.45 * Math.cos(6.28318 * (hue + 0.67));
    intensities[i] = (y + 1.6) / 3.2;
  }

  for (let k = 0; k < noiseCount; k++) {
    const idx = mainCount + k;
    const o3 = idx * 3;
    positions[o3] = (rand() - 0.5) * 8.5;
    positions[o3 + 1] = (rand() - 0.5) * 4.5;
    positions[o3 + 2] = (rand() - 0.5) * 8.5;
    colors[o3] = 0.9;
    colors[o3 + 1] = 0.3;
    colors[o3 + 2] = 0.4;
    intensities[idx] = 0.1;
  }

  const stats = computeCloudStats(positions, colors, intensities);
  return {
    id: 'demo-recon-knot',
    name: 'sfm_mvs_reconstruction_noisy.ply',
    format: 'demo',
    count: total,
    positions,
    colors,
    intensities,
    stats,
    metadata: {
      parseTimeMs: 5.4,
      originalCount: total,
      pipelineSummary: 'Simulated MVS Dense Scan + 4,500 Outliers',
    },
  };
}
