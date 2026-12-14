<div align="center">

# PointForge

**零安装、100% 浏览器本地处理（零上传）的 3D 点云 / RGB-D 质检、计量对比、格式转换与论文 Demo 录屏工作台**

[![在线体验](https://img.shields.io/badge/在线体验-浏览器即点即用-0ea5e9?style=for-the-badge&logo=googlechrome&logoColor=white)](https://yjh070311.github.io/pointforge/)
[![License: MIT](https://img.shields.io/badge/License-MIT-34d399?style=for-the-badge)](LICENSE)
[![单元测试](https://img.shields.io/badge/Vitest-27%2F27_通过-10b981?style=for-the-badge&logo=vitest&logoColor=white)](tests/)
[![零上传隐私](https://img.shields.io/badge/数据安全-100%25_纯本地零上传-38bdf8?style=for-the-badge)](src/engine/worker.ts)

[English](README.md) · [简体中文](README.zh-CN.md)

<br />

![PointForge 卷帘对比与 C2C 误差热力图](docs/assets/hero-curtain-c2c.png)

*交互式全画幅卷帘对比（内置合成含噪 RGB-D 表面 vs. 洁净对比云 + C2C 几何误差 Turbo 色带 + 科学 Colorbar 图例），WebGL2 浏览器本地满帧 VSync 实时渲染。*

</div>

---

## 为什么做 PointForge？

机器人、自动驾驶、三维重建、测绘与 RGB-D 方向的研究者和学生，经常只是想对刚导出的 `.ply` / `.pcd` / `.las` / `.obj` 或 16-bit 深度图做几件小事：
- 快速看一眼点云几何和飞点噪声；
- 跑一遍 **Voxel 下采样** + **SOR 统计滤波** 并前后对比；
- 算一下滤波前后或预测与真值之间的 **C2C 几何误差（`RMSE / MAE / P95 / Chamfer / F-Score`）**；
- 转成放进 **PowerPoint / Keynote** 不会消失的 `.glb`；
- 录一段丝滑的 **360° 旋转或双模型同步分屏/卷帘 MP4/GIF** 放进组会 PPT 或论文主页。

为此去装几百 MB 的 CloudCompare / MeshLab / Blender 太重，而把未发表论文或实验室私有扫描数据传上 Sketchfab 又有泄密风险。**PointForge 在浏览器标签页内 100% 本地完成所有解析、滤波、误差计量、格式转换与视频编码——零安装、零上传、打开即用。**

---

## 核心功能

- **多格式本地解析 & 16-bit RGB-D 反投影**：
  - 支持 `.ply`（ASCII / Binary Little & Big Endian）、`.pcd`（ASCII / Binary / `binary_compressed` LZF 解压，含打包与分离 RGB 及法向）、`.las`（1.2–1.4 二进制，大坐标 UTM 自动局部归零）、`.obj`。
  - 通过 `fast-png` 无损解码 **16-bit PNG 深度图**（内置 Intel RealSense D435i / TUM / ScanNet / 8-bit 相对深度预设与 1 键测试对），实时反投影为彩色 3D 点云。
- **科研级 3D 计量与质检**：
  - **C2C 云到云几何误差引擎**：Web Worker 空间哈希最近邻计算 `RMSE`、`MAE`、`P95`、`Max`、双向 `Chamfer`、`F-Score@τ` 与 32 桶直方图，联动 GPU 误差热力图与科学 Colorbar。
  - **3D 点拾取 & 同步空间测距尺**：单屏 / 分屏 / 卷帘全模式支持 4096 点分块包围球加速拾取，显示点坐标/RGB/强度/误差，两点拉尺同步显示欧氏距离与 `ΔX/ΔY/ΔZ`，双击点云聚焦旋转中心。
  - **全画幅卷帘对比（Curtain Wipe）& GPU 3D 剖切盒**：拖拽 `< A | B >` 手柄重叠比对，着色器零重建 3D 剖切切片。
  - **一键质检审计报告**：导出包含几何健康度、处理流水线、3D 测距与**可直接粘贴进论文的 LaTeX `\begin{table}` 指标表**的 `.md` / `.json` 报告。
- **PPT 100% 兼容导出 & WebCodecs 录屏**：
  - `.glb` 提供 **PPT/Keynote 兼容微型四面体面片模式**（解决 PPT 忽略 glTF `POINTS` 图元的经典坑）及标准点云模式，另支持 Binary/ASCII `.ply` 与 `.pcd`。
  - 录屏支持 **WebCodecs H.264/VP9 逐帧 MP4**、**透明无背景 WebM（MediaRecorder）** 与 **纯本地 GIF89a**，支持叠加自定义 A/B 文本角标（计算 C2C 后自动附带 RMSE）与卷帘扫掠动画。

<table>
  <tr>
    <td><img src="docs/assets/split-pick-measure.png" alt="3D 点拾取与同步测距" /><br /><sub><b>3D 点拾取 + 双屏同步测距标尺</b></sub></td>
    <td><img src="docs/assets/gpu-clipping-box.png" alt="GPU 3D 剖切盒" /><br /><sub><b>零重建 GPU 3D 剖切盒（Clipping Box）</b></sub></td>
  </tr>
  <tr>
    <td colspan="2"><img src="docs/assets/elevation-split-colorbar.png" alt="分屏锁定色标" /><br /><sub><b>双屏锁定统一量程 + 科学 Colorbar 图例（Turbo / Viridis / Plasma / Grayscale）</b></sub></td>
  </tr>
</table>

---

## 键盘快捷键

| 按键 | 功能 | 按键 | 功能 |
|---|---|---|---|
| `1` / `2` / `3` / `4` | ISO / 顶视 / 前视 / 侧视 | `P` / `M` | 3D 点拾取 / 3D 两点测距 |
| `R` | 重置相机视角 | `S` | 循环切换 单屏 / 分屏 / 卷帘 |
| `I` | 折叠 / 展开右侧属性面板 | `G` / `B` | 开关参考网格 / 包围盒线框 |
| `Space` | 开关 360° 自动旋转 | `Esc` | 退出当前工具 / 关闭弹窗 |

---

## 本地运行

```bash
git clone https://github.com/yjh070311/pointforge.git
cd pointforge
npm install
npm run dev      # 启动本地开发服务
npm test         # 运行 27 项单元测试与回归测试
npm run build    # TypeScript 类型检查 + 生产构建
```

当前所有计算默认在 TypeScript Web Worker 中运行（视 GPU/浏览器而定，约 30–50 万点内体验较流畅）。`crates/pointforge-core/` 为已预留的 **Rust/WASM 内核骨架（尚未编译接入 `computeEngine.ts`）**，安装 `wasm-pack` 后可按需编译：

```bash
wasm-pack build crates/pointforge-core --target web --out-dir ../../src/engine/wasm-pkg
```

## 开源协议
[MIT](LICENSE)
