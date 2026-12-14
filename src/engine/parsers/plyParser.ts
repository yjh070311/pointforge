import type { PointCloudData } from '../../types/pointcloud';
import { computeCloudStats } from '../algorithms/stats';

type PlyType =
  | 'char' | 'int8'
  | 'uchar' | 'uint8'
  | 'short' | 'int16'
  | 'ushort' | 'uint16'
  | 'int' | 'int32'
  | 'uint' | 'uint32'
  | 'float' | 'float32'
  | 'double' | 'float64';

interface PlyProperty {
  name: string;
  type: PlyType;
  byteSize: number;
  isList: boolean;
}

function getTypeSize(t: string): number {
  switch (t) {
    case 'char': case 'int8': case 'uchar': case 'uint8': return 1;
    case 'short': case 'int16': case 'ushort': case 'uint16': return 2;
    case 'int': case 'int32': case 'uint': case 'uint32': case 'float': case 'float32': return 4;
    case 'double': case 'float64': return 8;
    default: return 4;
  }
}

function readTypedValue(view: DataView, offset: number, type: PlyType, littleEndian: boolean): number {
  switch (type) {
    case 'char': case 'int8': return view.getInt8(offset);
    case 'uchar': case 'uint8': return view.getUint8(offset);
    case 'short': case 'int16': return view.getInt16(offset, littleEndian);
    case 'ushort': case 'uint16': return view.getUint16(offset, littleEndian);
    case 'int': case 'int32': return view.getInt32(offset, littleEndian);
    case 'uint': case 'uint32': return view.getUint32(offset, littleEndian);
    case 'float': case 'float32': return view.getFloat32(offset, littleEndian);
    case 'double': case 'float64': return view.getFloat64(offset, littleEndian);
  }
}

/**
 * Parse ASCII, binary_little_endian, and binary_big_endian PLY files.
 */
export function parsePLY(buffer: ArrayBuffer, fileName = 'cloud.ply'): PointCloudData {
  const t0 = performance.now();
  const bytes = new Uint8Array(buffer);
  const headerSliceLen = Math.min(bytes.length, 65536);
  const headerText = new TextDecoder('ascii').decode(bytes.subarray(0, headerSliceLen));
  const endHeaderMatch = headerText.match(/end_header\r?\n/);
  if (!endHeaderMatch || endHeaderMatch.index === undefined) {
    throw new Error('Invalid PLY file: missing end_header');
  }

  const headerEndOffset = endHeaderMatch.index + endHeaderMatch[0].length;
  const headerLines = headerText.slice(0, endHeaderMatch.index).split(/\r?\n/);

  let format: 'ascii' | 'binary_little_endian' | 'binary_big_endian' = 'ascii';
  let vertexCount = 0;
  let inVertexElement = false;
  const vertexProps: PlyProperty[] = [];

  for (const rawLine of headerLines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('comment') || line.startsWith('obj_info')) continue;
    const tokens = line.split(/\s+/);
    if (tokens[0] === 'format') {
      if (tokens[1] === 'ascii' || tokens[1] === 'binary_little_endian' || tokens[1] === 'binary_big_endian') {
        format = tokens[1];
      }
    } else if (tokens[0] === 'element') {
      if (tokens[1] === 'vertex') {
        inVertexElement = true;
        vertexCount = parseInt(tokens[2], 10);
      } else {
        inVertexElement = false;
      }
    } else if (tokens[0] === 'property' && inVertexElement) {
      if (tokens[1] === 'list') {
        vertexProps.push({ name: tokens[4], type: 'uint8', byteSize: 0, isList: true });
      } else {
        const pType = tokens[1] as PlyType;
        vertexProps.push({
          name: tokens[2],
          type: pType,
          byteSize: getTypeSize(pType),
          isList: false,
        });
      }
    }
  }

  if (vertexCount <= 0) {
    throw new Error('PLY file contains 0 vertices');
  }

  const propIndex = (names: string[]): number =>
    vertexProps.findIndex((p) => names.includes(p.name.toLowerCase()));

  const ix = propIndex(['x']);
  const iy = propIndex(['y']);
  const iz = propIndex(['z']);
  if (ix < 0 || iy < 0 || iz < 0) {
    throw new Error('PLY vertex element missing x/y/z coordinates');
  }

  const ir = propIndex(['red', 'r', 'diffuse_red']);
  const ig = propIndex(['green', 'g', 'diffuse_green']);
  const ib = propIndex(['blue', 'b', 'diffuse_blue']);
  const hasColors = ir >= 0 && ig >= 0 && ib >= 0;

  const inx = propIndex(['nx']);
  const iny = propIndex(['ny']);
  const inz = propIndex(['nz']);
  const hasNormals = inx >= 0 && iny >= 0 && inz >= 0;

  const iInt = propIndex(['intensity', 'scalar_intensity', 'reflectance']);
  const hasIntensity = iInt >= 0;

  const posBuf = new Float32Array(vertexCount * 3);
  const colBuf = hasColors ? new Float32Array(vertexCount * 3) : undefined;
  const normBuf = hasNormals ? new Float32Array(vertexCount * 3) : undefined;
  const intBuf = hasIntensity ? new Float32Array(vertexCount) : undefined;

  let validCount = 0;
  let invalidCount = 0;

  const colorIsFloat =
    hasColors && (vertexProps[ir].type === 'float' || vertexProps[ir].type === 'float32' || vertexProps[ir].type === 'double' || vertexProps[ir].type === 'float64');

  if (format === 'ascii') {
    const bodyText = new TextDecoder('ascii').decode(bytes.subarray(headerEndOffset));
    const lines = bodyText.split(/\r?\n/);
    let readVertices = 0;
    for (let li = 0; li < lines.length && readVertices < vertexCount; li++) {
      const line = lines[li].trim();
      if (!line) continue;
      const parts = line.split(/\s+/);
      readVertices++;

      const x = parseFloat(parts[ix]);
      const y = parseFloat(parts[iy]);
      const z = parseFloat(parts[iz]);
      if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) {
        invalidCount++;
        continue;
      }

      const o3 = validCount * 3;
      posBuf[o3] = x;
      posBuf[o3 + 1] = y;
      posBuf[o3 + 2] = z;

      if (colBuf) {
        const r = parseFloat(parts[ir]);
        const g = parseFloat(parts[ig]);
        const b = parseFloat(parts[ib]);
        const scale = colorIsFloat || (r <= 1 && g <= 1 && b <= 1 && vertexProps[ir].type.includes('float')) ? 1 : 1 / 255;
        colBuf[o3] = Math.min(1, Math.max(0, r * scale));
        colBuf[o3 + 1] = Math.min(1, Math.max(0, g * scale));
        colBuf[o3 + 2] = Math.min(1, Math.max(0, b * scale));
      }
      if (normBuf) {
        normBuf[o3] = parseFloat(parts[inx]);
        normBuf[o3 + 1] = parseFloat(parts[iny]);
        normBuf[o3 + 2] = parseFloat(parts[inz]);
      }
      if (intBuf) {
        intBuf[validCount] = parseFloat(parts[iInt]);
      }
      validCount++;
    }
  } else {
    const littleEndian = format === 'binary_little_endian';
    const view = new DataView(buffer, headerEndOffset);
    const offsets: number[] = [];
    let stride = 0;
    for (const p of vertexProps) {
      offsets.push(stride);
      stride += p.byteSize;
    }

    const colorScale = colorIsFloat ? 1 : 1 / 255;
    const maxReadable = Math.min(vertexCount, Math.floor((buffer.byteLength - headerEndOffset) / Math.max(stride, 1)));

    for (let i = 0; i < maxReadable; i++) {
      const base = i * stride;
      const x = readTypedValue(view, base + offsets[ix], vertexProps[ix].type, littleEndian);
      const y = readTypedValue(view, base + offsets[iy], vertexProps[iy].type, littleEndian);
      const z = readTypedValue(view, base + offsets[iz], vertexProps[iz].type, littleEndian);
      if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) {
        invalidCount++;
        continue;
      }

      const o3 = validCount * 3;
      posBuf[o3] = x;
      posBuf[o3 + 1] = y;
      posBuf[o3 + 2] = z;

      if (colBuf) {
        colBuf[o3] = readTypedValue(view, base + offsets[ir], vertexProps[ir].type, littleEndian) * colorScale;
        colBuf[o3 + 1] = readTypedValue(view, base + offsets[ig], vertexProps[ig].type, littleEndian) * colorScale;
        colBuf[o3 + 2] = readTypedValue(view, base + offsets[ib], vertexProps[ib].type, littleEndian) * colorScale;
      }
      if (normBuf) {
        normBuf[o3] = readTypedValue(view, base + offsets[inx], vertexProps[inx].type, littleEndian);
        normBuf[o3 + 1] = readTypedValue(view, base + offsets[iny], vertexProps[iny].type, littleEndian);
        normBuf[o3 + 2] = readTypedValue(view, base + offsets[inz], vertexProps[inz].type, littleEndian);
      }
      if (intBuf) {
        intBuf[validCount] = readTypedValue(view, base + offsets[iInt], vertexProps[iInt].type, littleEndian);
      }
      validCount++;
    }
  }

  const positions = validCount === vertexCount ? posBuf : posBuf.slice(0, validCount * 3);
  const colors = colBuf ? (validCount === vertexCount ? colBuf : colBuf.slice(0, validCount * 3)) : undefined;
  const normals = normBuf ? (validCount === vertexCount ? normBuf : normBuf.slice(0, validCount * 3)) : undefined;
  let intensities = intBuf ? (validCount === vertexCount ? intBuf : intBuf.slice(0, validCount)) : undefined;

  // Normalize intensity into [0, 1] for visualization
  if (intensities && intensities.length > 0) {
    let minI = Infinity, maxI = -Infinity;
    for (let i = 0; i < intensities.length; i++) {
      if (intensities[i] < minI) minI = intensities[i];
      if (intensities[i] > maxI) maxI = intensities[i];
    }
    const span = maxI - minI;
    if (span > 1e-6) {
      for (let i = 0; i < intensities.length; i++) {
        intensities[i] = (intensities[i] - minI) / span;
      }
    }
  }

  const stats = computeCloudStats(positions, colors, intensities, normals, invalidCount);
  return {
    id: crypto.randomUUID ? crypto.randomUUID() : `ply-${Date.now()}`,
    name: fileName,
    format: 'ply',
    count: validCount,
    positions,
    colors,
    intensities,
    normals,
    stats,
    metadata: {
      sourceBytes: buffer.byteLength,
      parseTimeMs: +(performance.now() - t0).toFixed(1),
      originalCount: validCount,
    },
  };
}
