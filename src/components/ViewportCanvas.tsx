import React, { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type {
  BackgroundPreset,
  ClipBoxConfig,
  ColorMode,
  ColormapName,
  MeasurementSegment,
  PickedPointInfo,
  PointCloudData,
  RecordConfig,
  ToolMode,
  ViewMode,
  ViewerSettings,
} from '../types/pointcloud';
import type { FrameRenderer } from '../recorder/videoRecorder';
import { pickNearestPointFromRay } from '../engine/algorithms/picking';

export interface ViewportHandle extends FrameRenderer {
  resetCamera: () => void;
  setCameraPreset: (preset: 'iso' | 'top' | 'front' | 'side') => void;
  captureSnapshotPng: () => string | null;
}

interface ViewportCanvasProps {
  cloudA: PointCloudData | null;
  cloudB: PointCloudData | null;
  viewMode: ViewMode;
  curtainRatio: number;
  onCurtainRatioChange: (ratio: number) => void;
  settings: ViewerSettings;
  clipBox: ClipBoxConfig;
  toolMode: ToolMode;
  pickedPoint: PickedPointInfo | null;
  onPickPoint: (hit: PickedPointInfo | null) => void;
  pendingMeasureStart: [number, number, number] | null;
  measurements: MeasurementSegment[];
  onMeasureClick: (point: [number, number, number]) => void;
  cameraFitKey: number;
  onFpsUpdate?: (fps: number) => void;
}

const VERTEX_SHADER = /* glsl */ `
  attribute float aIntensity;
  attribute float aError;
  varying vec3 vColor;
  varying float vElevation;
  varying float vIntensity;
  varying float vDepth;
  varying float vError;

  uniform float uPointSize;
  uniform float uPixelRatio;
  uniform float uSizeAttenuation;
  uniform float uMinY;
  uniform float uMaxY;
  uniform float uNearRef;
  uniform float uFarRef;
  uniform float uClipEnabled;
  uniform vec3 uClipMin;
  uniform vec3 uClipMax;

  void main() {
    if (uClipEnabled > 0.5) {
      if (
        position.x < uClipMin.x || position.x > uClipMax.x ||
        position.y < uClipMin.y || position.y > uClipMax.y ||
        position.z < uClipMin.z || position.z > uClipMax.z
      ) {
        gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
        gl_PointSize = 0.0;
        return;
      }
    }

    vColor = color;
    vIntensity = aIntensity;
    vError = aError;
    float ySpan = max(uMaxY - uMinY, 0.0001);
    vElevation = clamp((position.y - uMinY) / ySpan, 0.0, 1.0);

    vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
    float dist = max(-mvPosition.z, 0.001);
    vDepth = clamp((dist - uNearRef) / max(uFarRef - uNearRef, 0.001), 0.0, 1.0);

    gl_Position = projectionMatrix * mvPosition;
    float baseSize = uPointSize * uPixelRatio;
    if (uSizeAttenuation > 0.5) {
      gl_PointSize = clamp(baseSize * (6.0 / dist), 1.5 * uPixelRatio, 26.0 * uPixelRatio);
    } else {
      gl_PointSize = baseSize;
    }
  }
`;

const FRAGMENT_SHADER = /* glsl */ `
  varying vec3 vColor;
  varying float vElevation;
  varying float vIntensity;
  varying float vDepth;
  varying float vError;

  uniform int uColorMode;   // 0=rgb, 1=elevation, 2=intensity, 3=depth, 4=solid, 5=error
  uniform int uColormap;    // 0=turbo, 1=viridis, 2=plasma, 3=grayscale
  uniform float uHasRgb;
  uniform float uHasError;
  uniform float uErrorMax;

  vec3 colormapTurbo(float x) {
    const vec4 kRedVec4 = vec4(0.13572138, 4.61539260, -42.66032258, 132.13108234);
    const vec4 kGreenVec4 = vec4(0.09140261, 2.19418839, 4.84296658, -14.18503333);
    const vec4 kBlueVec4 = vec4(0.10667330, 12.64194608, -60.58204836, 110.36276771);
    const vec2 kRedVec2 = vec2(-152.94239396, 59.28637943);
    const vec2 kGreenVec2 = vec2(4.27729857, 2.82956604);
    const vec2 kBlueVec2 = vec2(-89.90310912, 27.34824973);
    x = clamp(x, 0.0, 1.0);
    vec4 v4 = vec4(1.0, x, x * x, x * x * x);
    vec2 v2 = v4.zw * v4.z;
    return clamp(vec3(
      dot(v4, kRedVec4) + dot(v2, kRedVec2),
      dot(v4, kGreenVec4) + dot(v2, kGreenVec2),
      dot(v4, kBlueVec4) + dot(v2, kBlueVec2)
    ), 0.0, 1.0);
  }

  vec3 colormapViridis(float t) {
    t = clamp(t, 0.0, 1.0);
    vec3 c0 = vec3(0.267, 0.004, 0.329);
    vec3 c1 = vec3(0.282, 0.140, 0.457);
    vec3 c2 = vec3(0.127, 0.566, 0.550);
    vec3 c3 = vec3(0.993, 0.906, 0.144);
    if (t < 0.33) return mix(c0, c1, t / 0.33);
    if (t < 0.66) return mix(c1, c2, (t - 0.33) / 0.33);
    return mix(c2, c3, (t - 0.66) / 0.34);
  }

  vec3 colormapPlasma(float t) {
    t = clamp(t, 0.0, 1.0);
    vec3 c0 = vec3(0.050, 0.029, 0.527);
    vec3 c1 = vec3(0.494, 0.011, 0.658);
    vec3 c2 = vec3(0.898, 0.419, 0.365);
    vec3 c3 = vec3(0.940, 0.975, 0.131);
    if (t < 0.33) return mix(c0, c1, t / 0.33);
    if (t < 0.66) return mix(c1, c2, (t - 0.33) / 0.33);
    return mix(c2, c3, (t - 0.66) / 0.34);
  }

  vec3 sampleColormap(float t) {
    if (uColormap == 0) return colormapTurbo(t);
    if (uColormap == 1) return colormapViridis(t);
    if (uColormap == 2) return colormapPlasma(t);
    return vec3(clamp(t, 0.0, 1.0));
  }

  void main() {
    vec2 uv = gl_PointCoord - vec2(0.5);
    float r2 = dot(uv, uv);
    if (r2 > 0.25) discard;

    vec3 col;
    if (uColorMode == 5) {
      if (uHasError > 0.5) {
        col = sampleColormap(clamp(vError / max(uErrorMax, 1e-6), 0.0, 1.0));
      } else if (uHasRgb > 0.5) {
        col = vColor;
      } else {
        col = sampleColormap(vElevation);
      }
    } else if (uColorMode == 0 && uHasRgb > 0.5) {
      col = vColor;
    } else if (uColorMode == 1 || (uColorMode == 0 && uHasRgb <= 0.5)) {
      col = sampleColormap(vElevation);
    } else if (uColorMode == 2) {
      col = sampleColormap(vIntensity);
    } else if (uColorMode == 3) {
      col = sampleColormap(1.0 - vDepth);
    } else {
      col = vec3(0.24, 0.76, 0.98);
    }

    float shade = 0.84 + 0.22 * (1.0 - r2 * 4.0);
    float alpha = 1.0 - smoothstep(0.20, 0.25, r2);
    gl_FragColor = vec4(col * shade, alpha);
  }
`;

function colorModeToInt(mode: ColorMode): number {
  switch (mode) {
    case 'rgb': return 0;
    case 'elevation': return 1;
    case 'intensity': return 2;
    case 'depth': return 3;
    case 'solid': return 4;
    case 'error': return 5;
  }
}

function colormapToInt(cm: ColormapName): number {
  switch (cm) {
    case 'turbo': return 0;
    case 'viridis': return 1;
    case 'plasma': return 2;
    case 'grayscale': return 3;
  }
}

function getBackgroundClearColor(preset: BackgroundPreset): { color: number; alpha: number; css: string } {
  switch (preset) {
    case 'dark': return { color: 0x080a0f, alpha: 1, css: '#080a0f' };
    case 'light': return { color: 0xf1f5f9, alpha: 1, css: '#f1f5f9' };
    case 'white': return { color: 0xffffff, alpha: 1, css: '#ffffff' };
    case 'transparent': return { color: 0x000000, alpha: 0, css: 'transparent' };
  }
}

function computeSharedBounds(
  cloudA: PointCloudData | null,
  cloudB: PointCloudData | null,
  viewMode: ViewMode
) {
  const isDual = viewMode !== 'single' && Boolean(cloudA && cloudB);
  const primary = cloudA ?? cloudB;
  if (!primary) {
    return {
      min: [-1, -1, -1] as [number, number, number],
      max: [1, 1, 1] as [number, number, number],
      size: [2, 2, 2] as [number, number, number],
      boundingRadius: 2,
    };
  }
  if (!isDual || !cloudA || !cloudB) {
    return {
      min: [...primary.stats.min] as [number, number, number],
      max: [...primary.stats.max] as [number, number, number],
      size: [...primary.stats.size] as [number, number, number],
      boundingRadius: primary.stats.boundingRadius,
    };
  }
  const min: [number, number, number] = [
    Math.min(cloudA.stats.min[0], cloudB.stats.min[0]),
    Math.min(cloudA.stats.min[1], cloudB.stats.min[1]),
    Math.min(cloudA.stats.min[2], cloudB.stats.min[2]),
  ];
  const max: [number, number, number] = [
    Math.max(cloudA.stats.max[0], cloudB.stats.max[0]),
    Math.max(cloudA.stats.max[1], cloudB.stats.max[1]),
    Math.max(cloudA.stats.max[2], cloudB.stats.max[2]),
  ];
  return {
    min,
    max,
    size: [max[0] - min[0], max[1] - min[1], max[2] - min[2]] as [number, number, number],
    boundingRadius: Math.max(cloudA.stats.boundingRadius, cloudB.stats.boundingRadius),
  };
}

function computeClipWorldBox(
  bounds: { min: [number, number, number]; size: [number, number, number] },
  clipBox: ClipBoxConfig
): { min: THREE.Vector3; max: THREE.Vector3 } {
  const eps = 1e-4;
  return {
    min: new THREE.Vector3(
      bounds.min[0] + Math.min(clipBox.min[0], clipBox.max[0]) * bounds.size[0] - eps,
      bounds.min[1] + Math.min(clipBox.min[1], clipBox.max[1]) * bounds.size[1] - eps,
      bounds.min[2] + Math.min(clipBox.min[2], clipBox.max[2]) * bounds.size[2] - eps
    ),
    max: new THREE.Vector3(
      bounds.min[0] + Math.max(clipBox.min[0], clipBox.max[0]) * bounds.size[0] + eps,
      bounds.min[1] + Math.max(clipBox.min[1], clipBox.max[1]) * bounds.size[1] + eps,
      bounds.min[2] + Math.max(clipBox.min[2], clipBox.max[2]) * bounds.size[2] + eps
    ),
  };
}

function buildPointCloudObject(cloud: PointCloudData, settings: ViewerSettings, pixelRatio: number) {
  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.BufferAttribute(cloud.positions, 3));

  if (cloud.colors && cloud.colors.length === cloud.count * 3) {
    geom.setAttribute('color', new THREE.BufferAttribute(cloud.colors, 3));
  } else {
    const fallback = new Float32Array(cloud.count * 3).fill(0.8);
    geom.setAttribute('color', new THREE.BufferAttribute(fallback, 3));
  }

  const intensities =
    cloud.intensities && cloud.intensities.length === cloud.count
      ? cloud.intensities
      : new Float32Array(cloud.count).fill(0.5);
  geom.setAttribute('aIntensity', new THREE.BufferAttribute(intensities, 1));

  const hasError = Boolean(cloud.errors && cloud.errors.length === cloud.count);
  const errors = hasError && cloud.errors ? cloud.errors : new Float32Array(cloud.count);
  geom.setAttribute('aError', new THREE.BufferAttribute(errors, 1));
  geom.computeBoundingSphere();

  const defaultErrorMax =
    settings.errorScaleMax ??
    (cloud.metadata?.c2c ? Math.max(0.001, cloud.metadata.c2c.p95 * 1.25) : 0.05);

  const material = new THREE.ShaderMaterial({
    vertexShader: VERTEX_SHADER,
    fragmentShader: FRAGMENT_SHADER,
    vertexColors: true,
    transparent: true,
    depthTest: true,
    depthWrite: true,
    uniforms: {
      uPointSize: { value: settings.pointSize },
      uPixelRatio: { value: pixelRatio },
      uSizeAttenuation: { value: settings.sizeAttenuation ? 1.0 : 0.0 },
      uMinY: { value: cloud.stats.min[1] },
      uMaxY: { value: cloud.stats.max[1] },
      uNearRef: { value: Math.max(0.1, cloud.stats.boundingRadius * 0.4) },
      uFarRef: { value: Math.max(1.0, cloud.stats.boundingRadius * 4.0) },
      uColorMode: { value: colorModeToInt(settings.colorMode) },
      uColormap: { value: colormapToInt(settings.colormap) },
      uHasRgb: { value: cloud.stats.hasColors ? 1.0 : 0.0 },
      uHasError: { value: hasError ? 1.0 : 0.0 },
      uErrorMax: { value: defaultErrorMax },
      uClipEnabled: { value: 0.0 },
      uClipMin: { value: new THREE.Vector3(-1e6, -1e6, -1e6) },
      uClipMax: { value: new THREE.Vector3(1e6, 1e6, 1e6) },
    },
  });

  const points = new THREE.Points(geom, material);

  const box = new THREE.Box3(
    new THREE.Vector3(...cloud.stats.min),
    new THREE.Vector3(...cloud.stats.max)
  );
  const bboxHelper = new THREE.Box3Helper(box, new THREE.Color(0x38bdf8));
  bboxHelper.visible = settings.showBBox;

  return { points, material, geom, bboxHelper };
}

function disposeGroupChildren(group: THREE.Group) {
  while (group.children.length > 0) {
    const child = group.children[0];
    group.remove(child);
    if ((child as THREE.Mesh | THREE.Line).geometry) {
      (child as THREE.Mesh | THREE.Line).geometry.dispose();
    }
    const mat = (child as THREE.Mesh | THREE.Line).material;
    if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
    else if (mat) mat.dispose();
  }
}

export const ViewportCanvas = forwardRef<ViewportHandle, ViewportCanvasProps>(
  (
    {
      cloudA,
      cloudB,
      viewMode,
      curtainRatio,
      onCurtainRatioChange,
      settings,
      clipBox,
      toolMode,
      pickedPoint,
      onPickPoint,
      pendingMeasureStart,
      measurements,
      onMeasureClick,
      cameraFitKey,
      onFpsUpdate,
    },
    ref
  ) => {
    const containerRef = useRef<HTMLDivElement>(null);
    const [webglError, setWebglError] = useState<string | null>(null);
    const [draggingCurtain, setDraggingCurtain] = useState(false);

    const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
    const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
    const controlsRef = useRef<OrbitControls | null>(null);

    const sceneARef = useRef<THREE.Scene | null>(null);
    const sceneBRef = useRef<THREE.Scene | null>(null);

    const objARef = useRef<ReturnType<typeof buildPointCloudObject> | null>(null);
    const objBRef = useRef<ReturnType<typeof buildPointCloudObject> | null>(null);

    const helpersARef = useRef<{
      grid: THREE.GridHelper;
      axes: THREE.AxesHelper;
      clipHelper: THREE.Box3Helper;
      overlayGroup: THREE.Group;
    } | null>(null);
    const helpersBRef = useRef<{
      grid: THREE.GridHelper;
      axes: THREE.AxesHelper;
      clipHelper: THREE.Box3Helper;
      overlayGroup: THREE.Group;
    } | null>(null);

    const pillRefs = useRef<Map<string, HTMLDivElement>>(new Map());
    const pointerDownRef = useRef<{ x: number; y: number; button: number } | null>(null);

    const settingsRef = useRef(settings);
    const viewModeRef = useRef(viewMode);
    const curtainRatioRef = useRef(curtainRatio);
    const cloudARef = useRef(cloudA);
    const cloudBRef = useRef(cloudB);
    const clipBoxRef = useRef(clipBox);
    const toolModeRef = useRef(toolMode);
    const measurementsRef = useRef(measurements);

    settingsRef.current = settings;
    viewModeRef.current = viewMode;
    curtainRatioRef.current = curtainRatio;
    cloudARef.current = cloudA;
    cloudBRef.current = cloudB;
    clipBoxRef.current = clipBox;
    toolModeRef.current = toolMode;
    measurementsRef.current = measurements;

    const fitCameraToCloud = useCallback(
      (cloud: PointCloudData | null, preset: 'iso' | 'top' | 'front' | 'side' = 'iso') => {
        const cam = cameraRef.current;
        const ctrl = controlsRef.current;
        if (!cam || !ctrl) return;

        const center = cloud ? new THREE.Vector3(...cloud.stats.center) : new THREE.Vector3(0, 0, 0);
        const radius = cloud ? Math.max(cloud.stats.boundingRadius, 0.25) : 3.0;
        const dist = radius * 2.25;

        ctrl.target.copy(center);
        if (preset === 'top') {
          cam.position.set(center.x, center.y + dist * 1.15, center.z + 0.001);
        } else if (preset === 'front') {
          cam.position.set(center.x, center.y + radius * 0.15, center.z + dist);
        } else if (preset === 'side') {
          cam.position.set(center.x + dist, center.y + radius * 0.15, center.z);
        } else {
          cam.position.set(center.x + dist * 0.68, center.y + dist * 0.54, center.z + dist * 0.72);
        }
        cam.near = Math.max(0.005, radius * 0.002);
        cam.far = Math.max(200, radius * 80);
        cam.updateProjectionMatrix();
        ctrl.update();
      },
      []
    );

    const renderScenePass = useCallback(
      (
        renderer: THREE.WebGLRenderer,
        camera: THREE.PerspectiveCamera,
        width: number,
        height: number,
        mode: ViewMode,
        bgPreset: BackgroundPreset,
        ratio: number
      ) => {
        const clear = getBackgroundClearColor(bgPreset);
        renderer.setClearColor(clear.color, clear.alpha);
        renderer.setScissorTest(false);
        renderer.clear(true, true, true);

        const sceneA = sceneARef.current;
        const sceneB = sceneBRef.current;
        if (!sceneA || !sceneB) return;

        if (mode === 'single') {
          camera.aspect = width / Math.max(1, height);
          camera.updateProjectionMatrix();
          renderer.setViewport(0, 0, width, height);
          renderer.render(sceneA, camera);
        } else if (mode === 'split') {
          const halfW = Math.floor(width / 2);
          const rightW = width - halfW;
          camera.aspect = halfW / Math.max(1, height);
          camera.updateProjectionMatrix();

          renderer.setScissorTest(true);

          renderer.setViewport(0, 0, halfW, height);
          renderer.setScissor(0, 0, halfW, height);
          renderer.render(sceneA, camera);

          renderer.setViewport(halfW, 0, rightW, height);
          renderer.setScissor(halfW, 0, rightW, height);
          renderer.render(sceneB, camera);

          renderer.setScissorTest(false);
        } else {
          // Full-frame Curtain Wipe mode: identical full-frame camera aspect for both scenes
          const splitX = Math.max(1, Math.min(width - 1, Math.round(width * ratio)));
          camera.aspect = width / Math.max(1, height);
          camera.updateProjectionMatrix();

          renderer.setViewport(0, 0, width, height);
          renderer.setScissorTest(true);

          renderer.setScissor(0, 0, splitX, height);
          renderer.render(sceneA, camera);

          renderer.setScissor(splitX, 0, width - splitX, height);
          renderer.render(sceneB, camera);

          renderer.setScissorTest(false);
        }
      },
      []
    );

    const projectMeasurementPills = useCallback((camera: THREE.PerspectiveCamera, width: number, height: number) => {
      const segs = measurementsRef.current;
      if (segs.length === 0) return;

      const mode = viewModeRef.current;
      const paneW = mode === 'split' ? Math.floor(width / 2) : width;
      const projCamAspect = paneW / Math.max(1, height);
      if (Math.abs(camera.aspect - projCamAspect) > 1e-4) {
        camera.aspect = projCamAspect;
        camera.updateProjectionMatrix();
      }

      const v = new THREE.Vector3();
      for (const seg of segs) {
        const el = pillRefs.current.get(seg.id);
        if (!el) continue;
        v.set(
          0.5 * (seg.p1[0] + seg.p2[0]),
          0.5 * (seg.p1[1] + seg.p2[1]),
          0.5 * (seg.p1[2] + seg.p2[2])
        );
        v.project(camera);
        if (v.z < -1 || v.z > 1) {
          el.style.display = 'none';
          continue;
        }
        const sx = (v.x * 0.5 + 0.5) * paneW;
        const sy = (-v.y * 0.5 + 0.5) * height;
        el.style.display = 'block';
        el.style.left = `${sx.toFixed(1)}px`;
        el.style.top = `${sy.toFixed(1)}px`;
      }
    }, []);

    // Expose imperative methods & deterministic recorder hook
    useImperativeHandle(ref, () => ({
      resetCamera: () => fitCameraToCloud(cloudARef.current ?? cloudBRef.current, 'iso'),
      setCameraPreset: (preset) => fitCameraToCloud(cloudARef.current ?? cloudBRef.current, preset),
      captureSnapshotPng: () => {
        const renderer = rendererRef.current;
        const cam = cameraRef.current;
        const container = containerRef.current;
        if (!renderer || !cam || !container) return null;
        const w = container.clientWidth;
        const h = container.clientHeight;
        const mode = viewModeRef.current;
        const bg = settingsRef.current.background;
        renderScenePass(renderer, cam, w, h, mode, bg, curtainRatioRef.current);

        if (mode === 'single') {
          return renderer.domElement.toDataURL('image/png');
        }
        // Composite divider onto snapshot in split / curtain modes
        const out = document.createElement('canvas');
        out.width = renderer.domElement.width;
        out.height = renderer.domElement.height;
        const ctx = out.getContext('2d');
        if (!ctx) return renderer.domElement.toDataURL('image/png');
        ctx.drawImage(renderer.domElement, 0, 0);
        const divX = Math.round(out.width * (mode === 'curtain' ? curtainRatioRef.current : 0.5));
        const isDark = bg === 'dark' || bg === 'transparent';
        ctx.fillStyle = isDark ? 'rgba(56, 189, 248, 0.72)' : 'rgba(15, 23, 42, 0.38)';
        ctx.fillRect(divX - 1, 0, 2, out.height);
        return out.toDataURL('image/png');
      },
      renderFrameToCanvas: (ctx, width, height, angleRad, elevationDeg, config: RecordConfig) => {
        const renderer = rendererRef.current;
        const cam = cameraRef.current;
        if (!renderer || !cam) return;

        const prevSize = new THREE.Vector2();
        renderer.getSize(prevSize);
        const prevPR = renderer.getPixelRatio();
        const prevPos = cam.position.clone();
        const prevQuat = cam.quaternion.clone();
        const prevAspect = cam.aspect;

        const targetCloud = cloudARef.current ?? cloudBRef.current;
        const center = targetCloud ? new THREE.Vector3(...targetCloud.stats.center) : new THREE.Vector3();
        const radius = targetCloud ? Math.max(targetCloud.stats.boundingRadius, 0.25) : 3.0;
        const dist = radius * 2.25;
        const elevRad = (elevationDeg * Math.PI) / 180;

        cam.position.set(
          center.x + dist * Math.cos(elevRad) * Math.sin(angleRad),
          center.y + dist * Math.sin(elevRad),
          center.z + dist * Math.cos(elevRad) * Math.cos(angleRad)
        );
        cam.lookAt(center);

        try {
          renderer.setPixelRatio(1);
          renderer.setSize(width, height, false);
          if (objARef.current) objARef.current.material.uniforms.uPixelRatio.value = 1;
          if (objBRef.current) objBRef.current.material.uniforms.uPixelRatio.value = 1;

          const useCurtain = Boolean(config.splitMode && config.curtainSweep);
          const sweepRatio = useCurtain ? 0.5 + 0.35 * Math.sin(angleRad) : 0.5;
          const passMode: ViewMode = useCurtain ? 'curtain' : config.splitMode ? 'split' : 'single';

          renderScenePass(renderer, cam, width, height, passMode, config.background, sweepRatio);

          ctx.clearRect(0, 0, width, height);
          const clear = getBackgroundClearColor(config.background);
          if (clear.alpha > 0) {
            ctx.fillStyle = clear.css;
            ctx.fillRect(0, 0, width, height);
          }
          ctx.drawImage(renderer.domElement, 0, 0, width, height);

          const isDarkBg = config.background === 'dark' || config.background === 'transparent';
          if (config.splitMode) {
            const splitX = Math.floor(width * sweepRatio);
            ctx.fillStyle = isDarkBg ? 'rgba(56, 189, 248, 0.78)' : 'rgba(15, 23, 42, 0.42)';
            ctx.fillRect(splitX - 1, 0, 2, height);
          }

          if (config.showLabels) {
            const drawBadge = (text: string, x: number, y: number, accent: string, alignRight = false) => {
              ctx.save();
              ctx.font = '600 18px Inter, system-ui, -apple-system, sans-serif';
              const tw = ctx.measureText(text).width;
              const padX = 14;
              const boxW = tw + padX * 2 + 10;
              const boxH = 34;
              const bx = alignRight ? x - boxW : x;
              ctx.fillStyle = isDarkBg ? 'rgba(11, 14, 20, 0.8)' : 'rgba(255, 255, 255, 0.9)';
              ctx.strokeStyle = isDarkBg ? 'rgba(148, 163, 184, 0.32)' : 'rgba(15, 23, 42, 0.18)';
              ctx.lineWidth = 1;
              ctx.beginPath();
              if (typeof ctx.roundRect === 'function') {
                ctx.roundRect(bx, y, boxW, boxH, 8);
              } else {
                ctx.rect(bx, y, boxW, boxH);
              }
              ctx.fill();
              ctx.stroke();

              ctx.fillStyle = accent;
              ctx.beginPath();
              ctx.arc(bx + 14, y + boxH / 2, 4, 0, Math.PI * 2);
              ctx.fill();

              ctx.fillStyle = isDarkBg ? '#f8fafc' : '#0f172a';
              ctx.textBaseline = 'middle';
              ctx.fillText(text, bx + 26, y + boxH / 2 + 0.5);
              ctx.restore();
            };

            if (useCurtain) {
              drawBadge(config.labelA || 'Slot A', 20, 20, '#38bdf8', false);
              drawBadge(config.labelB || 'Slot B', width - 20, 20, '#34d399', true);
            } else if (config.splitMode) {
              drawBadge(config.labelA || 'Before (Raw)', 20, 20, '#38bdf8', false);
              drawBadge(config.labelB || 'After (Filtered)', Math.floor(width / 2) + 20, 20, '#34d399', false);
            } else {
              drawBadge(config.labelA || targetCloud?.name || 'PointForge 3D', 20, 20, '#38bdf8', false);
            }
          }
        } finally {
          renderer.setPixelRatio(prevPR);
          renderer.setSize(prevSize.x, prevSize.y, false);
          if (objARef.current) objARef.current.material.uniforms.uPixelRatio.value = prevPR;
          if (objBRef.current) objBRef.current.material.uniforms.uPixelRatio.value = prevPR;
          cam.position.copy(prevPos);
          cam.quaternion.copy(prevQuat);
          cam.aspect = prevAspect;
          cam.updateProjectionMatrix();
        }
      },
    }));

    // Initialize WebGLRenderer, Scenes, Camera, OrbitControls once
    useEffect(() => {
      const container = containerRef.current;
      if (!container) return;

      let renderer: THREE.WebGLRenderer;
      try {
        renderer = new THREE.WebGLRenderer({
          antialias: true,
          alpha: true,
          preserveDrawingBuffer: true,
          powerPreference: 'high-performance',
        });
      } catch (e) {
        setWebglError(e instanceof Error ? e.message : 'WebGL initialization failed');
        return;
      }

      const pr = Math.min(window.devicePixelRatio || 1, 2);
      renderer.setPixelRatio(pr);
      renderer.setSize(container.clientWidth, container.clientHeight);
      container.appendChild(renderer.domElement);
      rendererRef.current = renderer;

      const camera = new THREE.PerspectiveCamera(
        50,
        container.clientWidth / Math.max(1, container.clientHeight),
        0.01,
        1000
      );
      camera.position.set(4, 3, 4.5);
      cameraRef.current = camera;

      const controls = new OrbitControls(camera, renderer.domElement);
      controls.enableDamping = true;
      controls.dampingFactor = 0.07;
      controls.rotateSpeed = 0.85;
      controls.zoomSpeed = 1.1;
      controlsRef.current = controls;

      const makeScene = () => {
        const scene = new THREE.Scene();
        const grid = new THREE.GridHelper(12, 24, 0x334155, 0x1e293b);
        const axes = new THREE.AxesHelper(1.2);
        const clipHelper = new THREE.Box3Helper(new THREE.Box3(), new THREE.Color(0xf59e0b));
        clipHelper.visible = false;
        const overlayGroup = new THREE.Group();
        scene.add(grid);
        scene.add(axes);
        scene.add(clipHelper);
        scene.add(overlayGroup);
        return { scene, grid, axes, clipHelper, overlayGroup };
      };

      const sA = makeScene();
      const sB = makeScene();
      sceneARef.current = sA.scene;
      sceneBRef.current = sB.scene;
      helpersARef.current = {
        grid: sA.grid,
        axes: sA.axes,
        clipHelper: sA.clipHelper,
        overlayGroup: sA.overlayGroup,
      };
      helpersBRef.current = {
        grid: sB.grid,
        axes: sB.axes,
        clipHelper: sB.clipHelper,
        overlayGroup: sB.overlayGroup,
      };

      const ro = new ResizeObserver(() => {
        if (!container || !rendererRef.current) return;
        const w = Math.max(1, container.clientWidth);
        const h = Math.max(1, container.clientHeight);
        rendererRef.current.setSize(w, h);
      });
      ro.observe(container);

      let rafId = 0;
      let frameCounter = 0;
      let lastFpsTime = performance.now();

      const animate = () => {
        rafId = requestAnimationFrame(animate);
        controls.autoRotate = settingsRef.current.autoRotate;
        controls.autoRotateSpeed = settingsRef.current.autoRotateSpeed;
        controls.update();

        const w = container.clientWidth;
        const h = container.clientHeight;
        if (w > 0 && h > 0) {
          renderScenePass(
            renderer,
            camera,
            w,
            h,
            viewModeRef.current,
            settingsRef.current.background,
            curtainRatioRef.current
          );
          projectMeasurementPills(camera, w, h);
        }

        frameCounter++;
        const now = performance.now();
        if (now - lastFpsTime >= 600) {
          const fps = Math.round((frameCounter * 1000) / (now - lastFpsTime));
          onFpsUpdate?.(fps);
          frameCounter = 0;
          lastFpsTime = now;
        }
      };
      animate();

      return () => {
        cancelAnimationFrame(rafId);
        ro.disconnect();
        controls.dispose();
        renderer.dispose();
        if (renderer.domElement.parentNode === container) {
          container.removeChild(renderer.domElement);
        }
      };
    }, [onFpsUpdate, projectMeasurementPills, renderScenePass]);

    // Sync Cloud A into Scene A (does NOT blindly reset camera!)
    useEffect(() => {
      const scene = sceneARef.current;
      const renderer = rendererRef.current;
      if (!scene || !renderer) return;

      if (objARef.current) {
        scene.remove(objARef.current.points);
        scene.remove(objARef.current.bboxHelper);
        objARef.current.geom.dispose();
        objARef.current.material.dispose();
        objARef.current.bboxHelper.geometry.dispose();
        const bMat = objARef.current.bboxHelper.material;
        if (Array.isArray(bMat)) bMat.forEach((m) => m.dispose());
        else bMat.dispose();
        objARef.current = null;
      }

      if (cloudA) {
        const built = buildPointCloudObject(cloudA, settingsRef.current, renderer.getPixelRatio());
        scene.add(built.points);
        scene.add(built.bboxHelper);
        objARef.current = built;
      }
    }, [cloudA]);

    // Sync Cloud B into Scene B
    useEffect(() => {
      const scene = sceneBRef.current;
      const renderer = rendererRef.current;
      if (!scene || !renderer) return;

      if (objBRef.current) {
        scene.remove(objBRef.current.points);
        scene.remove(objBRef.current.bboxHelper);
        objBRef.current.geom.dispose();
        objBRef.current.material.dispose();
        objBRef.current.bboxHelper.geometry.dispose();
        const bMat = objBRef.current.bboxHelper.material;
        if (Array.isArray(bMat)) bMat.forEach((m) => m.dispose());
        else bMat.dispose();
        objBRef.current = null;
      }

      if (cloudB) {
        const built = buildPointCloudObject(cloudB, settingsRef.current, renderer.getPixelRatio());
        scene.add(built.points);
        scene.add(built.bboxHelper);
        objBRef.current = built;
      }
    }, [cloudB]);

    // Fit camera ONLY when explicitly requested via new source load (zero camera jolt on filtering!)
    useEffect(() => {
      const target = cloudARef.current ?? cloudBRef.current;
      if (target) {
        fitCameraToCloud(target, 'iso');
      }
    }, [cameraFitKey, fitCameraToCloud]);

    // Align BOTH grids/axes to a shared reference plane & adapt grid colors to background theme
    useEffect(() => {
      const isLight = settings.background === 'light' || settings.background === 'white';
      const refCloud =
        viewMode !== 'single' && cloudB ? cloudB : cloudA ?? cloudB;

      const rebuildGrid = (
        scene: THREE.Scene | null,
        helpers: typeof helpersARef.current
      ) => {
        if (!scene || !helpers) return;
        scene.remove(helpers.grid);
        helpers.grid.geometry.dispose();
        const oldMat = helpers.grid.material;
        if (Array.isArray(oldMat)) oldMat.forEach((m) => m.dispose());
        else oldMat.dispose();

        const nextGrid = new THREE.GridHelper(
          12,
          24,
          isLight ? 0x94a3b8 : 0x334155,
          isLight ? 0xcbd5e1 : 0x1a2232
        );
        nextGrid.visible = settings.showGrid;
        if (refCloud) {
          const span = Math.max(4, Math.ceil(refCloud.stats.boundingRadius * 3));
          nextGrid.position.set(refCloud.stats.center[0], refCloud.stats.min[1], refCloud.stats.center[2]);
          nextGrid.scale.setScalar(span / 12);
          helpers.axes.position.set(refCloud.stats.center[0], refCloud.stats.min[1], refCloud.stats.center[2]);
          helpers.axes.scale.setScalar(Math.max(0.3, refCloud.stats.boundingRadius * 0.35));
        }
        scene.add(nextGrid);
        helpers.grid = nextGrid;
      };

      rebuildGrid(sceneARef.current, helpersARef.current);
      rebuildGrid(sceneBRef.current, helpersBRef.current);
    }, [cloudA, cloudB, viewMode, settings.background, settings.showGrid]);

    // Live update shared elevation/depth/error uniforms, GPU clip box, and helper visibility
    useEffect(() => {
      const shared = computeSharedBounds(cloudA, cloudB, viewMode);
      const clipWorld = computeClipWorldBox(shared, clipBox);
      const errorMax =
        settings.errorScaleMax ??
        (cloudB?.metadata?.c2c
          ? Math.max(0.001, cloudB.metadata.c2c.p95 * 1.25)
          : cloudA?.metadata?.c2c
          ? Math.max(0.001, cloudA.metadata.c2c.p95 * 1.25)
          : 0.05);

      for (const obj of [objARef.current, objBRef.current]) {
        if (!obj) continue;
        const u = obj.material.uniforms;
        u.uPointSize.value = settings.pointSize;
        u.uSizeAttenuation.value = settings.sizeAttenuation ? 1.0 : 0.0;
        u.uColorMode.value = colorModeToInt(settings.colorMode);
        u.uColormap.value = colormapToInt(settings.colormap);
        u.uMinY.value = shared.min[1];
        u.uMaxY.value = shared.max[1];
        u.uNearRef.value = Math.max(0.1, shared.boundingRadius * 0.4);
        u.uFarRef.value = Math.max(1.0, shared.boundingRadius * 4.0);
        u.uErrorMax.value = errorMax;
        u.uClipEnabled.value = clipBox.enabled ? 1.0 : 0.0;
        u.uClipMin.value.copy(clipWorld.min);
        u.uClipMax.value.copy(clipWorld.max);
        obj.bboxHelper.visible = settings.showBBox;
      }

      for (const h of [helpersARef.current, helpersBRef.current]) {
        if (!h) continue;
        h.grid.visible = settings.showGrid;
        h.axes.visible = settings.showAxes;
        h.clipHelper.box.set(clipWorld.min, clipWorld.max);
        h.clipHelper.visible = clipBox.enabled && Boolean(cloudA || cloudB);
      }
    }, [settings, clipBox, cloudA, cloudB, viewMode]);

    // Sync 3D Picked Point marker & 3D Ruler segments identically into Scene A & Scene B
    useEffect(() => {
      const refRadius = Math.max(
        cloudA?.stats.boundingRadius ?? cloudB?.stats.boundingRadius ?? 1.5,
        0.2
      );
      const markerRadius = Math.max(0.006, refRadius * 0.017);

      const populateOverlay = (group: THREE.Group | undefined) => {
        if (!group) return;
        disposeGroupChildren(group);

        // Picked point marker (cyan sphere + crisp white ring)
        if (pickedPoint) {
          const geom = new THREE.SphereGeometry(markerRadius * 1.15, 16, 16);
          const mat = new THREE.MeshBasicMaterial({ color: 0x38bdf8, depthTest: false });
          const sphere = new THREE.Mesh(geom, mat);
          sphere.position.set(...pickedPoint.position);
          sphere.renderOrder = 10;
          group.add(sphere);
        }

        // Pending first point of 3D ruler
        if (pendingMeasureStart) {
          const geom = new THREE.SphereGeometry(markerRadius, 14, 14);
          const mat = new THREE.MeshBasicMaterial({ color: 0xf59e0b, depthTest: false });
          const sphere = new THREE.Mesh(geom, mat);
          sphere.position.set(...pendingMeasureStart);
          sphere.renderOrder = 10;
          group.add(sphere);
        }

        // Completed 3D ruler lines + endpoint spheres
        for (const seg of measurements) {
          const sGeom1 = new THREE.SphereGeometry(markerRadius * 0.9, 12, 12);
          const sMat1 = new THREE.MeshBasicMaterial({ color: 0xf59e0b, depthTest: false });
          const m1 = new THREE.Mesh(sGeom1, sMat1);
          m1.position.set(...seg.p1);
          m1.renderOrder = 10;
          group.add(m1);

          const sGeom2 = new THREE.SphereGeometry(markerRadius * 0.9, 12, 12);
          const sMat2 = new THREE.MeshBasicMaterial({ color: 0xf59e0b, depthTest: false });
          const m2 = new THREE.Mesh(sGeom2, sMat2);
          m2.position.set(...seg.p2);
          m2.renderOrder = 10;
          group.add(m2);

          const lineGeom = new THREE.BufferGeometry().setFromPoints([
            new THREE.Vector3(...seg.p1),
            new THREE.Vector3(...seg.p2),
          ]);
          const lineMat = new THREE.LineBasicMaterial({ color: 0xfbbf24, depthTest: false });
          const line = new THREE.Line(lineGeom, lineMat);
          line.renderOrder = 9;
          group.add(line);
        }
      };

      populateOverlay(helpersARef.current?.overlayGroup);
      populateOverlay(helpersBRef.current?.overlayGroup);
    }, [pickedPoint, pendingMeasureStart, measurements, cloudA, cloudB]);

    // Raycast helper aware of single / split / curtain modes
    const runPickAtClientPos = useCallback((clientX: number, clientY: number): PickedPointInfo | null => {
      const container = containerRef.current;
      const cam = cameraRef.current;
      if (!container || !cam) return null;

      const rect = container.getBoundingClientRect();
      const x = clientX - rect.left;
      const y = clientY - rect.top;
      const width = Math.max(1, rect.width);
      const height = Math.max(1, rect.height);
      const mode = viewModeRef.current;

      let slot: 'A' | 'B' = 'A';
      let ndcX = 0;
      let ndcY = -(y / height) * 2 + 1;
      let paneAspect = width / height;

      if (mode === 'split') {
        const halfW = Math.floor(width / 2);
        if (x < halfW) {
          slot = 'A';
          ndcX = (x / Math.max(1, halfW)) * 2 - 1;
          paneAspect = halfW / height;
        } else {
          slot = 'B';
          const rightW = Math.max(1, width - halfW);
          ndcX = ((x - halfW) / rightW) * 2 - 1;
          paneAspect = rightW / height;
        }
      } else if (mode === 'curtain') {
        const splitX = width * curtainRatioRef.current;
        slot = x < splitX ? 'A' : 'B';
        ndcX = (x / width) * 2 - 1;
        paneAspect = width / height;
      } else {
        slot = 'A';
        ndcX = (x / width) * 2 - 1;
        paneAspect = width / height;
      }

      const targetCloud = slot === 'B' && cloudBRef.current ? cloudBRef.current : cloudARef.current;
      if (!targetCloud) return null;

      const prevAspect = cam.aspect;
      cam.aspect = paneAspect;
      cam.updateProjectionMatrix();

      const raycaster = new THREE.Raycaster();
      raycaster.setFromCamera(new THREE.Vector2(ndcX, ndcY), cam);

      cam.aspect = prevAspect;
      cam.updateProjectionMatrix();

      const o = raycaster.ray.origin;
      const d = raycaster.ray.direction;
      const tanHalfFov = Math.tan(THREE.MathUtils.degToRad(cam.fov * 0.5));

      const sharedBounds = computeSharedBounds(cloudARef.current, cloudBRef.current, mode);
      const activeClipWorld = clipBoxRef.current.enabled
        ? computeClipWorldBox(sharedBounds, clipBoxRef.current)
        : null;

      const hit = pickNearestPointFromRay(
        targetCloud,
        [o.x, o.y, o.z],
        [d.x, d.y, d.z],
        tanHalfFov,
        height,
        clipBoxRef.current,
        14,
        activeClipWorld
          ? {
              min: [activeClipWorld.min.x, activeClipWorld.min.y, activeClipWorld.min.z],
              max: [activeClipWorld.max.x, activeClipWorld.max.y, activeClipWorld.max.z],
            }
          : undefined
      );
      if (!hit) return null;

      return {
        slot,
        index: hit.index,
        position: hit.position,
        color: hit.color,
        intensity: hit.intensity,
        error: hit.error,
      };
    }, []);

    const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
      pointerDownRef.current = { x: e.clientX, y: e.clientY, button: e.button };
    };

    const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
      const start = pointerDownRef.current;
      pointerDownRef.current = null;
      if (!start || start.button !== 0 || e.button !== 0) return;
      if (Math.hypot(e.clientX - start.x, e.clientY - start.y) > 5) return;

      const mode = toolModeRef.current;
      if (mode === 'orbit') return;

      const hit = runPickAtClientPos(e.clientX, e.clientY);
      if (mode === 'pick') {
        onPickPoint(hit);
      } else if (mode === 'measure' && hit) {
        onMeasureClick(hit.position);
      }
    };

    const handleDoubleClick = (e: React.MouseEvent<HTMLDivElement>) => {
      if (toolModeRef.current !== 'orbit') return;
      const hit = runPickAtClientPos(e.clientX, e.clientY);
      if (hit && controlsRef.current) {
        controlsRef.current.target.set(...hit.position);
        controlsRef.current.update();
      }
    };

    // Draggable curtain handle pointer handlers
    const handleCurtainPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
      e.stopPropagation();
      e.currentTarget.setPointerCapture(e.pointerId);
      setDraggingCurtain(true);
    };

    const handleCurtainPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
      if (!draggingCurtain || !containerRef.current) return;
      e.stopPropagation();
      const rect = containerRef.current.getBoundingClientRect();
      const next = Math.max(0.05, Math.min(0.95, (e.clientX - rect.left) / Math.max(1, rect.width)));
      onCurtainRatioChange(next);
    };

    const handleCurtainPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
      if (!draggingCurtain) return;
      e.stopPropagation();
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
      setDraggingCurtain(false);
    };

    const bgStyle =
      settings.background === 'transparent'
        ? {
            backgroundImage:
              'linear-gradient(45deg, #18202c 25%, transparent 25%), linear-gradient(-45deg, #18202c 25%, transparent 25%), linear-gradient(45deg, transparent 75%, #18202c 75%), linear-gradient(-45deg, transparent 75%, #18202c 75%)',
            backgroundSize: '20px 20px',
            backgroundPosition: '0 0, 0 10px, 10px -10px, -10px 0px',
            backgroundColor: '#11151f',
          }
        : { backgroundColor: getBackgroundClearColor(settings.background).css };

    const cursorStyle =
      toolMode === 'pick' || toolMode === 'measure' ? 'crosshair' : undefined;

    return (
      <div
        className="viewport-root"
        style={{ ...bgStyle, cursor: cursorStyle }}
        ref={containerRef}
        onPointerDown={handlePointerDown}
        onPointerUp={handlePointerUp}
        onDoubleClick={handleDoubleClick}
      >
        {webglError && (
          <div className="viewport-error">
            <strong>WebGL 初始化失败：</strong> {webglError}
          </div>
        )}

        {viewMode === 'split' && (
          <div className="split-divider">
            <div className="split-handle">A | B</div>
          </div>
        )}

        {viewMode === 'curtain' && (
          <div
            className={`curtain-divider ${draggingCurtain ? 'dragging' : ''}`}
            style={{ left: `${(curtainRatio * 100).toFixed(2)}%` }}
            onPointerDown={handleCurtainPointerDown}
            onPointerMove={handleCurtainPointerMove}
            onPointerUp={handleCurtainPointerUp}
            onPointerCancel={handleCurtainPointerUp}
            onDoubleClick={(e) => {
              e.stopPropagation();
              onCurtainRatioChange(0.5);
            }}
            title="左右拖拽卷帘分割线（双击居中）"
          >
            <div className="curtain-handle">◀ A | B ▶</div>
          </div>
        )}

        {/* 2D Projected 3D Ruler Distance Pills */}
        {measurements.length > 0 && (
          <div className="ruler-overlay-layer">
            {measurements.map((seg) => (
              <div
                key={seg.id}
                className="ruler-pill"
                ref={(el) => {
                  if (el) pillRefs.current.set(seg.id, el);
                  else pillRefs.current.delete(seg.id);
                }}
              >
                D = {seg.distance.toFixed(3)} m | Δ({seg.delta[0].toFixed(2)}, {seg.delta[1].toFixed(2)},{' '}
                {seg.delta[2].toFixed(2)})
              </div>
            ))}
          </div>
        )}
      </div>
    );
  }
);

ViewportCanvas.displayName = 'ViewportCanvas';
