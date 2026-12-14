import type { PointCloudData } from '../../types/pointcloud';

function padTo4(n: number): number {
  return (n + 3) & ~3;
}

/**
 * Pure binary glTF 2.0 (.glb) exporter — works both on main thread and inside Web Workers.
 * - `mode: 'points'` exports standard glTF POINTS primitive (ideal for Three.js, Web, Blender, MeshLab).
 * - `mode: 'mesh'` converts each point into a compact micro-tetrahedron (4 verts, 4 tris) so Microsoft PowerPoint
 *   and Apple Keynote 3D viewers (which ignore glTF POINTS primitives) render every point reliably!
 */
export function exportGLB(
  cloud: PointCloudData,
  options: { mode?: 'points' | 'mesh'; includeColors?: boolean; splatRadius?: number } = {}
): Uint8Array {
  const mode = options.mode ?? 'points';
  const includeColors = (options.includeColors ?? true) && Boolean(cloud.colors);

  let posData: Float32Array;
  let colData: Float32Array | undefined;
  let indicesData: Uint32Array | undefined;
  let minPos: [number, number, number];
  let maxPos: [number, number, number];
  let primitiveMode: number;

  if (mode === 'points') {
    posData = cloud.positions;
    colData = includeColors ? cloud.colors : undefined;
    minPos = [...cloud.stats.min];
    maxPos = [...cloud.stats.max];
    primitiveMode = 0; // POINTS
  } else {
    // Micro-tetrahedron splat mesh for PPT / Keynote / Windows 3D Viewer compatibility
    // Cap at 100k points for PPT mesh mode so file stays fast & manageable
    const maxMeshPts = 100_000;
    const step = cloud.count > maxMeshPts ? Math.ceil(cloud.count / maxMeshPts) : 1;
    const outPts = Math.ceil(cloud.count / step);
    const radius = options.splatRadius ?? Math.max(cloud.stats.boundingRadius * 0.0045, 0.002);

    posData = new Float32Array(outPts * 4 * 3);
    colData = includeColors ? new Float32Array(outPts * 4 * 3) : undefined;
    indicesData = new Uint32Array(outPts * 12);

    // Regular tetrahedron unit offsets
    const o = [
      [0, radius, 0],
      [radius * 0.9428, -radius * 0.3333, 0],
      [-radius * 0.4714, -radius * 0.3333, radius * 0.8165],
      [-radius * 0.4714, -radius * 0.3333, -radius * 0.8165],
    ];

    let minX = Infinity, minY = Infinity, minZ = Infinity;
    let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;

    let writeIdx = 0;
    for (let i = 0; i < cloud.count; i += step) {
      const px = cloud.positions[i * 3];
      const py = cloud.positions[i * 3 + 1];
      const pz = cloud.positions[i * 3 + 2];
      const r = colData && cloud.colors ? cloud.colors[i * 3] : 0.7;
      const g = colData && cloud.colors ? cloud.colors[i * 3 + 1] : 0.8;
      const b = colData && cloud.colors ? cloud.colors[i * 3 + 2] : 0.9;

      const vBase = writeIdx * 4;
      for (let k = 0; k < 4; k++) {
        const vx = px + o[k][0];
        const vy = py + o[k][1];
        const vz = pz + o[k][2];
        const pOff = (vBase + k) * 3;
        posData[pOff] = vx;
        posData[pOff + 1] = vy;
        posData[pOff + 2] = vz;
        if (vx < minX) minX = vx;
        if (vy < minY) minY = vy;
        if (vz < minZ) minZ = vz;
        if (vx > maxX) maxX = vx;
        if (vy > maxY) maxY = vy;
        if (vz > maxZ) maxZ = vz;

        if (colData) {
          colData[pOff] = r;
          colData[pOff + 1] = g;
          colData[pOff + 2] = b;
        }
      }

      const iOff = writeIdx * 12;
      // 4 faces of tetrahedron
      indicesData[iOff] = vBase; indicesData[iOff + 1] = vBase + 1; indicesData[iOff + 2] = vBase + 2;
      indicesData[iOff + 3] = vBase; indicesData[iOff + 4] = vBase + 2; indicesData[iOff + 5] = vBase + 3;
      indicesData[iOff + 6] = vBase; indicesData[iOff + 7] = vBase + 3; indicesData[iOff + 8] = vBase + 1;
      indicesData[iOff + 9] = vBase + 1; indicesData[iOff + 10] = vBase + 3; indicesData[iOff + 11] = vBase + 2;
      writeIdx++;
    }

    minPos = [minX, minY, minZ];
    maxPos = [maxX, maxY, maxZ];
    primitiveMode = 4; // TRIANGLES
  }

  const posBytes = new Uint8Array(posData.buffer, posData.byteOffset, posData.byteLength);
  const colBytes = colData ? new Uint8Array(colData.buffer, colData.byteOffset, colData.byteLength) : null;
  const idxBytes = indicesData ? new Uint8Array(indicesData.buffer, indicesData.byteOffset, indicesData.byteLength) : null;

  const bufferViews: Record<string, unknown>[] = [];
  const accessors: Record<string, unknown>[] = [];
  const attributes: Record<string, number> = {};

  let binOffset = 0;

  // Position bufferView & accessor
  const posViewIdx = bufferViews.length;
  bufferViews.push({
    buffer: 0,
    byteOffset: binOffset,
    byteLength: posBytes.byteLength,
    target: 34962, // ARRAY_BUFFER
  });
  const posAccIdx = accessors.length;
  accessors.push({
    bufferView: posViewIdx,
    componentType: 5126, // FLOAT
    count: posData.length / 3,
    type: 'VEC3',
    min: minPos,
    max: maxPos,
  });
  attributes.POSITION = posAccIdx;
  binOffset = padTo4(binOffset + posBytes.byteLength);

  let colOffset = 0;
  if (colBytes && colData) {
    colOffset = binOffset;
    const colViewIdx = bufferViews.length;
    bufferViews.push({
      buffer: 0,
      byteOffset: binOffset,
      byteLength: colBytes.byteLength,
      target: 34962,
    });
    const colAccIdx = accessors.length;
    accessors.push({
      bufferView: colViewIdx,
      componentType: 5126,
      count: colData.length / 3,
      type: 'VEC3',
    });
    attributes.COLOR_0 = colAccIdx;
    binOffset = padTo4(binOffset + colBytes.byteLength);
  }

  let idxOffset = 0;
  let indicesAccIdx: number | undefined;
  if (idxBytes && indicesData) {
    idxOffset = binOffset;
    const idxViewIdx = bufferViews.length;
    bufferViews.push({
      buffer: 0,
      byteOffset: binOffset,
      byteLength: idxBytes.byteLength,
      target: 34963, // ELEMENT_ARRAY_BUFFER
    });
    indicesAccIdx = accessors.length;
    accessors.push({
      bufferView: idxViewIdx,
      componentType: 5125, // UNSIGNED_INT
      count: indicesData.length,
      type: 'SCALAR',
    });
    binOffset = padTo4(binOffset + idxBytes.byteLength);
  }

  const totalBinLength = binOffset;
  const binChunk = new Uint8Array(totalBinLength);
  binChunk.set(posBytes, 0);
  if (colBytes) binChunk.set(colBytes, colOffset);
  if (idxBytes) binChunk.set(idxBytes, idxOffset);

  const primitive: Record<string, unknown> = {
    attributes,
    mode: primitiveMode,
    material: 0,
  };
  if (indicesAccIdx !== undefined) {
    primitive.indices = indicesAccIdx;
  }

  const gltf = {
    asset: {
      version: '2.0',
      generator: 'PointForge Local 3D Engine',
    },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0, name: cloud.name }],
    materials: [
      {
        name: 'PointForgeMaterial',
        pbrMetallicRoughness: {
          baseColorFactor: [1, 1, 1, 1],
          metallicFactor: 0.0,
          roughnessFactor: 0.85,
        },
        doubleSided: true,
      },
    ],
    meshes: [
      {
        name: cloud.name,
        primitives: [primitive],
      },
    ],
    buffers: [{ byteLength: totalBinLength }],
    bufferViews,
    accessors,
  };

  const jsonRaw = new TextEncoder().encode(JSON.stringify(gltf));
  const jsonPaddedLen = padTo4(jsonRaw.byteLength);
  const jsonChunk = new Uint8Array(jsonPaddedLen);
  jsonChunk.fill(0x20); // space padding per glTF 2.0 spec
  jsonChunk.set(jsonRaw, 0);

  const totalLength = 12 + 8 + jsonPaddedLen + 8 + totalBinLength;
  const glb = new Uint8Array(totalLength);
  const view = new DataView(glb.buffer);

  // Header
  view.setUint32(0, 0x46546c67, true); // 'glTF'
  view.setUint32(4, 2, true); // version 2
  view.setUint32(8, totalLength, true);

  // JSON chunk header
  view.setUint32(12, jsonPaddedLen, true);
  view.setUint32(16, 0x4e4f534a, true); // 'JSON'
  glb.set(jsonChunk, 20);

  // BIN chunk header
  const binHeaderOffset = 20 + jsonPaddedLen;
  view.setUint32(binHeaderOffset, totalBinLength, true);
  view.setUint32(binHeaderOffset + 4, 0x004e4942, true); // 'BIN\0'
  glb.set(binChunk, binHeaderOffset + 8);

  return glb;
}
