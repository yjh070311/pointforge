<div align="center">

# PointForge

**Zero-Install, 100% Local Browser Workbench for 3D Point Cloud / RGB-D Inspection, Metrology QC, Conversion & Paper-Demo Video Recording**

[![Live Demo](https://img.shields.io/badge/Live_Demo-Try_in_Browser-0ea5e9?style=for-the-badge&logo=googlechrome&logoColor=white)](https://yjh070311.github.io/pointforge/)
[![License: MIT](https://img.shields.io/badge/License-MIT-34d399?style=for-the-badge)](LICENSE)
[![Tests](https://img.shields.io/badge/Vitest-27%2F27_Passed-10b981?style=for-the-badge&logo=vitest&logoColor=white)](tests/)
[![Privacy](https://img.shields.io/badge/Privacy-100%25_Local_Zero_Upload-38bdf8?style=for-the-badge)](src/engine/worker.ts)

[English](README.md) · [简体中文](README.zh-CN.md)

<br />

![PointForge Curtain Wipe & C2C Error Heatmap](docs/assets/hero-curtain-c2c.png)

*Interactive Curtain Wipe comparing a procedural noisy RGB-D surface against a cleaned cloud with Cloud-to-Cloud (C2C) RMSE / Chamfer / F-Score metrology, Turbo error colormap, and synchronized scientific colorbar — running 100% locally in WebGL2 (refresh-rate-locked).*

</div>

---

## Why PointForge?

Robotics, autonomous driving, 3D reconstruction, and RGB-D researchers constantly export `.ply`, `.pcd`, `.las`, `.obj`, or 16-bit depth PNGs just to:
- quickly inspect geometry and outlier noise,
- downsample (`Voxel Grid`) and denoise (`SOR`),
- quantitatively compare **Before vs. After** or **Prediction vs. Ground Truth** (`RMSE / Chamfer / F-Score`),
- export a `.glb` that actually renders inside **PowerPoint / Keynote**, or
- record a silky **360° turntable or synchronized split-screen MP4/GIF** for a paper or group meeting.

Installing heavy desktop suites (CloudCompare / MeshLab / Blender) or uploading NDA / unpublished lab scans to cloud viewers (Sketchfab) breaks flow. **PointForge runs entirely inside your browser tab** via WebGL2, zero-copy Transferable Web Workers, and WebCodecs — **zero servers, zero uploads, zero install**.

| Capability | PointForge | CloudCompare / MeshLab | Rerun / Lichtblick | Sketchfab |
|---|---|---|---|---|
| **Zero-Install Instant Launch** | ✅ Browser tab (no install) | ❌ Heavy desktop install | ⚠️ SDK / Docker / App | ✅ Cloud |
| **100% Local Private Sandbox** | ✅ Zero upload (NDA/paper safe) | ✅ Local | ✅ Local | ❌ Free tier forces public |
| **Lossless 16-bit PNG RGB-D Unproject** | ✅ Built-in (`fast-png` + RealSense/TUM/ScanNet) | ⚠️ Manual plugin/script | ✅ Via SDK code | ❌ |
| **A/B Split & Curtain Wipe + C2C Heatmap** | ✅ RMSE / MAE / P95 / Chamfer / F-Score + Colorbar | ✅ Desktop C2C | ⚠️ Viewer-only | ❌ |
| **PowerPoint-Safe `.glb` Export** | ✅ Micro-tetrahedron mesh mode + standard POINTS | ⚠️ POINTS invisible in PPT | ❌ | ❌ |
| **360° / Split / Curtain MP4, WebM & GIF** | ✅ WebCodecs MP4 + MediaRecorder Alpha WebM + GIF89a | ❌ Complex camera scripting | ⚠️ Screen record | ❌ |

---

## Core Features

### 1. Multi-Format Local Parsers & 16-bit RGB-D Unprojection
- **`.ply`** — ASCII, `binary_little_endian`, and `binary_big_endian` (XYZ, RGB, normals, intensity, automatic NaN/Inf filtering).
- **`.pcd`** — v0.7 ASCII, binary, and **`binary_compressed`** (pure-TS bounds-checked LZF decompression supporting packed RGB, split `r/g/b`, intensity, and normals).
- **`.las`** — ASPRS LAS 1.2–1.4 binary records (PDRF 0–10, `float64` UTM/ECEF local origin centering, automatic Z-up → Y-up).
- **`.obj`** — Vertex coordinates + optional per-vertex RGB.
- **RGB-D Depth + Color → 3D Point Cloud** — Lossless **16-bit PNG** depth decoding (`fast-png`) + 8-bit relative depth fallback, with **Intel RealSense D435i**, **TUM RGB-D**, **ScanNet v2**, and generic MiDaS/DepthAnything presets + 1-click synthetic 16-bit test pair.

### 2. Quantitative 3D Metrology & Spatial QC
- **Cloud-to-Cloud (C2C) Geometric Error Engine**: Spatial-hash nearest-neighbor error computation in Web Worker outputting **`RMSE`**, **`MAE`**, **`P95`**, **`Max`**, bidirectional **`Chamfer Distance`**, **`F-Score@τ`**, 32-bin error histogram, and GPU 3D Error Heatmap.
- **Interactive 3D Point Picking & 3D Ruler**: 4096-point chunk-sphere accelerated ray picking across Single / Split / Curtain modes — inspect `(Slot, Index, XYZ, RGB, Intensity, Error)`, double-click to focus orbit target, and measure 2-point 3D Euclidean distances synced across A & B viewports.
- **GPU Vertex-Shader 3D Clipping Box**: Real-time `X/Y/Z` cross-section slicing with zero geometry rebuild and synced picking bounds.
- **1-Click QC Audit Report (`.md` + LaTeX Table / `.json`)**: Export geometry health, processing provenance, active 3D measurements, and a ready-to-paste LaTeX `\begin{table}` for papers.

<table>
  <tr>
    <td><img src="docs/assets/split-pick-measure.png" alt="3D Picking & Ruler" /><br /><sub><b>3D Point Picking + Synchronized A/B 3D Ruler</b></sub></td>
    <td><img src="docs/assets/gpu-clipping-box.png" alt="GPU Clipping Box" /><br /><sub><b>Zero-Rebuild GPU 3D Clipping / Slice Box</b></sub></td>
  </tr>
  <tr>
    <td colspan="2"><img src="docs/assets/elevation-split-colorbar.png" alt="Locked Split Colorbar" /><br /><sub><b>Locked A/B Scalar Range + Scientific Colorbar Legend (Turbo / Viridis / Plasma / Grayscale)</b></sub></td>
  </tr>
</table>

### 3. Web Worker Processing & PPT-Ready Exporters
- **$O(N)$ Spatial-Hash Voxel Grid Downsampling** (centroid + RGB/intensity/normal averaging) & **Statistical Outlier Removal (SOR)** with 1-click **"Process → Slot B Split Compare"**.
- **GLB 2.0 Exporter**:
  - *PPT / Keynote Compatible Mesh Mode*: converts points into compact micro-tetrahedra so Microsoft PowerPoint & Keynote render point clouds reliably.
  - *Standard POINTS Mode*: compact glTF 2.0 `POINTS` primitive for Three.js / Blender / Web.
- **PLY & PCD Exporters**: Binary and ASCII round-trip export.

### 4. Local 360° & Curtain-Sweep Video Studio
- Offscreen turntable & curtain-sweep recording directly in your browser:
  - **MP4** — deterministic frame-by-frame **WebCodecs (`H.264` / `VP9-in-MP4`) + `mp4-muxer`** (avoids real-time frame drops)
  - **WebM** — real-time `MediaRecorder` stream with **Alpha Transparency** (`background: transparent`)
  - **GIF89a** — pure-local TypeScript LZW encoder
- Optional burn-in comparison text badges (`labelA` / `labelB`) and **animated Curtain Wipe sweep**.

---

## Keyboard Shortcuts

| Key | Action | Key | Action |
|---|---|---|---|
| `1` / `2` / `3` / `4` | ISO / Top / Front / Side view | `P` / `M` | 3D Point Pick / 3D Ruler mode |
| `R` | Reset camera | `S` | Cycle Single / Split / Curtain |
| `I` | Toggle collapsible Inspector | `G` / `B` | Toggle Grid / Bounding Box |
| `Space` | Toggle 360° auto-rotate | `Esc` | Clear active tool / close modal |

---

## Quick Start

```bash
git clone https://github.com/yjh070311/pointforge.git
cd pointforge
npm install
npm run dev       # Launch local dev server
npm test          # Run 27 unit & regression tests (Vitest)
npm run build     # TypeScript check + production bundle
```

### Optional Rust / WASM Kernel Scaffold (`crates/pointforge-core`)
PointForge currently runs all parsing, filtering, and C2C metrology inside a dedicated TypeScript ES Web Worker (practical smooth ceiling ~300k–500k points depending on GPU/browser). `crates/pointforge-core` provides an **uncompiled Rust/WASM crate scaffold** (`voxel_downsample`, `statistical_outlier_removal`) that is not yet wired into `src/engine/computeEngine.ts`. To compile it locally once `wasm-pack` is installed:

```bash
wasm-pack build crates/pointforge-core --target web --out-dir ../../src/engine/wasm-pkg
```

---

## Tech Stack
- **Rendering**: Three.js (WebGL2 custom anti-aliased splat GLSL shaders, single-context scissor split/curtain)
- **Compute**: Dedicated ES Web Worker with Transferable `Float32Array` buffers + Rust/WASM scaffold (`crates/pointforge-core`)
- **I/O & Media**: Custom PLY/PCD/LAS/OBJ/GLB binary codecs, `fast-png` (16-bit PNG depth), WebCodecs + `mp4-muxer`, local GIF89a encoder
- **UI**: React 18 + TypeScript + Vite (canvas-first layout inspired by PlayCanvas SuperSplat, Rerun, Lichtblick & Potree)

## License
[MIT](LICENSE)
