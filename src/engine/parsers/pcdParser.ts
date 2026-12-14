import type { PointCloudData } from '../../types/pointcloud';
import { computeCloudStats } from '../algorithms/stats';

/**
 * LZF decompression for PCD `binary_compressed` payload.
 */
function decompressLZF(input: Uint8Array, expectedOutLen: number): Uint8Array {
  const output = new Uint8Array(expectedOutLen);
  let iidx = 0;
  let oidx = 0;
  const inLen = input.length;

  while (iidx < inLen && oidx < expectedOutLen) {
    const ctrl = input[iidx++];
    if (ctrl < 32) {
      const len = ctrl + 1;
      if (iidx + len > inLen) {
        throw new Error('Corrupt PCD LZF stream: literal run exceeds compressed payload');
      }
      for (let k = 0; k < len && oidx < expectedOutLen; k++) {
        output[oidx++] = input[iidx++];
      }
    } else {
      let len = ctrl >> 5;
      let ref = oidx - ((ctrl & 0x1f) << 8) - 1;
      if (len === 7) {
        if (iidx >= inLen) {
          throw new Error('Corrupt PCD LZF stream: truncated extended match length');
        }
        len += input[iidx++];
      }
      if (iidx >= inLen) {
        throw new Error('Corrupt PCD LZF stream: truncated back-reference offset');
      }
      ref -= input[iidx++];
      len += 2;
      if (ref < 0 || ref >= oidx) {
        throw new Error(`Corrupt PCD LZF stream: invalid back-reference (${ref} vs ${oidx})`);
      }
      for (let k = 0; k < len && oidx < expectedOutLen; k++) {
        output[oidx++] = output[ref++];
      }
    }
  }
  return output;
}

function readPcdField(view: DataView, offset: number, type: string, size: number): number {
  if (type === 'F') {
    return size === 8 ? view.getFloat64(offset, true) : view.getFloat32(offset, true);
  }
  if (type === 'I') {
    if (size === 1) return view.getInt8(offset);
    if (size === 2) return view.getInt16(offset, true);
    return view.getInt32(offset, true);
  }
  if (size === 1) return view.getUint8(offset);
  if (size === 2) return view.getUint16(offset, true);
  return view.getUint32(offset, true);
}

function unpackRgbFloat(floatVal: number): [number, number, number] {
  const buf = new ArrayBuffer(4);
  new Float32Array(buf)[0] = floatVal;
  const rgb = new Uint32Array(buf)[0];
  return [((rgb >> 16) & 0xff) / 255, ((rgb >> 8) & 0xff) / 255, (rgb & 0xff) / 255];
}

function unpackRgbUint(u32: number): [number, number, number] {
  return [((u32 >> 16) & 0xff) / 255, ((u32 >> 8) & 0xff) / 255, (u32 & 0xff) / 255];
}

/**
 * Parse PCD v0.7 ASCII, binary, and binary_compressed files.
 */
export function parsePCD(buffer: ArrayBuffer, fileName = 'cloud.pcd'): PointCloudData {
  const t0 = performance.now();
  const bytes = new Uint8Array(buffer);
  const headerText = new TextDecoder('ascii').decode(bytes.subarray(0, Math.min(bytes.length, 32768)));
  const dataMatch = headerText.match(/^DATA\s+(\S+)\r?\n/m);
  if (!dataMatch || dataMatch.index === undefined) {
    throw new Error('Invalid PCD file: missing DATA header');
  }

  const dataMode = dataMatch[1].toLowerCase();
  const dataOffset = dataMatch.index + dataMatch[0].length;
  const headerLines = headerText.slice(0, dataMatch.index).split(/\r?\n/);

  let fields: string[] = [];
  let sizes: number[] = [];
  let types: string[] = [];
  let counts: number[] = [];
  let points = 0;

  for (const raw of headerLines) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const parts = line.split(/\s+/);
    const key = parts[0].toUpperCase();
    if (key === 'FIELDS') fields = parts.slice(1).map((f) => f.toLowerCase());
    else if (key === 'SIZE') sizes = parts.slice(1).map(Number);
    else if (key === 'TYPE') types = parts.slice(1).map((t) => t.toUpperCase());
    else if (key === 'COUNT') counts = parts.slice(1).map(Number);
    else if (key === 'POINTS') points = parseInt(parts[1], 10);
  }

  if (counts.length === 0) counts = fields.map(() => 1);
  if (points <= 0) throw new Error('PCD file contains 0 points');

  const ix = fields.indexOf('x');
  const iy = fields.indexOf('y');
  const iz = fields.indexOf('z');
  if (ix < 0 || iy < 0 || iz < 0) throw new Error('PCD missing x/y/z fields');

  const iRgb = fields.findIndex((f) => f === 'rgb' || f === 'rgba');
  const ir = fields.indexOf('r');
  const ig = fields.indexOf('g');
  const ib = fields.indexOf('b');
  const hasPackedRgb = iRgb >= 0;
  const hasSplitRgb = !hasPackedRgb && ir >= 0 && ig >= 0 && ib >= 0;
  const hasColors = hasPackedRgb || hasSplitRgb;

  const iInt = fields.indexOf('intensity');
  const hasIntensity = iInt >= 0;
  const inx = fields.indexOf('normal_x');
  const iny = fields.indexOf('normal_y');
  const inz = fields.indexOf('normal_z');
  const hasNormals = inx >= 0 && iny >= 0 && inz >= 0;

  const posBuf = new Float32Array(points * 3);
  const colBuf = hasColors ? new Float32Array(points * 3) : undefined;
  const intBuf = hasIntensity ? new Float32Array(points) : undefined;
  const normBuf = hasNormals ? new Float32Array(points * 3) : undefined;

  let validCount = 0;
  let invalidCount = 0;

  if (dataMode === 'ascii') {
    const body = new TextDecoder('ascii').decode(bytes.subarray(dataOffset));
    const lines = body.split(/\r?\n/);
    let read = 0;
    for (let li = 0; li < lines.length && read < points; li++) {
      const line = lines[li].trim();
      if (!line) continue;
      read++;
      const p = line.split(/\s+/);
      const x = parseFloat(p[ix]);
      const y = parseFloat(p[iy]);
      const z = parseFloat(p[iz]);
      if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) {
        invalidCount++;
        continue;
      }
      const o3 = validCount * 3;
      posBuf[o3] = x;
      posBuf[o3 + 1] = y;
      posBuf[o3 + 2] = z;

      if (colBuf) {
        if (hasPackedRgb) {
          const rgbVal = parseFloat(p[iRgb]);
          const [r, g, b] = types[iRgb] === 'F' ? unpackRgbFloat(rgbVal) : unpackRgbUint(parseInt(p[iRgb], 10));
          colBuf[o3] = r;
          colBuf[o3 + 1] = g;
          colBuf[o3 + 2] = b;
        } else {
          const r = parseFloat(p[ir]);
          const g = parseFloat(p[ig]);
          const b = parseFloat(p[ib]);
          const s = r > 1 || g > 1 || b > 1 ? 1 / 255 : 1;
          colBuf[o3] = r * s;
          colBuf[o3 + 1] = g * s;
          colBuf[o3 + 2] = b * s;
        }
      }
      if (intBuf) intBuf[validCount] = parseFloat(p[iInt]);
      if (normBuf) {
        normBuf[o3] = parseFloat(p[inx]);
        normBuf[o3 + 1] = parseFloat(p[iny]);
        normBuf[o3 + 2] = parseFloat(p[inz]);
      }
      validCount++;
    }
  } else if (dataMode === 'binary') {
    const view = new DataView(buffer, dataOffset);
    const offsets: number[] = [];
    let stride = 0;
    for (let f = 0; f < fields.length; f++) {
      offsets.push(stride);
      stride += sizes[f] * counts[f];
    }
    const maxPts = Math.min(points, Math.floor((buffer.byteLength - dataOffset) / Math.max(stride, 1)));
    for (let i = 0; i < maxPts; i++) {
      const base = i * stride;
      const x = readPcdField(view, base + offsets[ix], types[ix], sizes[ix]);
      const y = readPcdField(view, base + offsets[iy], types[iy], sizes[iy]);
      const z = readPcdField(view, base + offsets[iz], types[iz], sizes[iz]);
      if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) {
        invalidCount++;
        continue;
      }
      const o3 = validCount * 3;
      posBuf[o3] = x;
      posBuf[o3 + 1] = y;
      posBuf[o3 + 2] = z;

      if (colBuf) {
        if (hasPackedRgb) {
          const u32 = view.getUint32(base + offsets[iRgb], true);
          const [r, g, b] = unpackRgbUint(u32);
          colBuf[o3] = r;
          colBuf[o3 + 1] = g;
          colBuf[o3 + 2] = b;
        } else {
          const s = types[ir] === 'F' ? 1 : 1 / 255;
          colBuf[o3] = readPcdField(view, base + offsets[ir], types[ir], sizes[ir]) * s;
          colBuf[o3 + 1] = readPcdField(view, base + offsets[ig], types[ig], sizes[ig]) * s;
          colBuf[o3 + 2] = readPcdField(view, base + offsets[ib], types[ib], sizes[ib]) * s;
        }
      }
      if (intBuf) intBuf[validCount] = readPcdField(view, base + offsets[iInt], types[iInt], sizes[iInt]);
      if (normBuf) {
        normBuf[o3] = readPcdField(view, base + offsets[inx], types[inx], sizes[inx]);
        normBuf[o3 + 1] = readPcdField(view, base + offsets[iny], types[iny], sizes[iny]);
        normBuf[o3 + 2] = readPcdField(view, base + offsets[inz], types[inz], sizes[inz]);
      }
      validCount++;
    }
  } else if (dataMode === 'binary_compressed') {
    const headerView = new DataView(buffer, dataOffset, 8);
    const compressedSize = headerView.getUint32(0, true);
    const uncompressedSize = headerView.getUint32(4, true);
    const compressedBytes = new Uint8Array(buffer, dataOffset + 8, compressedSize);
    const raw = decompressLZF(compressedBytes, uncompressedSize);
    const view = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);

    // In binary_compressed, fields are stored in column-major blocks!
    const colOffsets: number[] = [];
    let cursor = 0;
    for (let f = 0; f < fields.length; f++) {
      colOffsets.push(cursor);
      cursor += sizes[f] * counts[f] * points;
    }

    for (let i = 0; i < points; i++) {
      const x = readPcdField(view, colOffsets[ix] + i * sizes[ix], types[ix], sizes[ix]);
      const y = readPcdField(view, colOffsets[iy] + i * sizes[iy], types[iy], sizes[iy]);
      const z = readPcdField(view, colOffsets[iz] + i * sizes[iz], types[iz], sizes[iz]);
      if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) {
        invalidCount++;
        continue;
      }
      const o3 = validCount * 3;
      posBuf[o3] = x;
      posBuf[o3 + 1] = y;
      posBuf[o3 + 2] = z;

      if (colBuf) {
        if (hasPackedRgb) {
          const u32 = view.getUint32(colOffsets[iRgb] + i * sizes[iRgb], true);
          const [r, g, b] = unpackRgbUint(u32);
          colBuf[o3] = r;
          colBuf[o3 + 1] = g;
          colBuf[o3 + 2] = b;
        } else if (hasSplitRgb) {
          const s = types[ir] === 'F' ? 1 : 1 / 255;
          colBuf[o3] = readPcdField(view, colOffsets[ir] + i * sizes[ir], types[ir], sizes[ir]) * s;
          colBuf[o3 + 1] = readPcdField(view, colOffsets[ig] + i * sizes[ig], types[ig], sizes[ig]) * s;
          colBuf[o3 + 2] = readPcdField(view, colOffsets[ib] + i * sizes[ib], types[ib], sizes[ib]) * s;
        }
      }
      if (intBuf) {
        intBuf[validCount] = readPcdField(view, colOffsets[iInt] + i * sizes[iInt], types[iInt], sizes[iInt]);
      }
      if (normBuf) {
        normBuf[o3] = readPcdField(view, colOffsets[inx] + i * sizes[inx], types[inx], sizes[inx]);
        normBuf[o3 + 1] = readPcdField(view, colOffsets[iny] + i * sizes[iny], types[iny], sizes[iny]);
        normBuf[o3 + 2] = readPcdField(view, colOffsets[inz] + i * sizes[inz], types[inz], sizes[inz]);
      }
      validCount++;
    }
  } else {
    throw new Error(`Unsupported PCD DATA mode: ${dataMode}`);
  }

  const positions = validCount === points ? posBuf : posBuf.slice(0, validCount * 3);
  const colors = colBuf ? (validCount === points ? colBuf : colBuf.slice(0, validCount * 3)) : undefined;
  const normals = normBuf ? (validCount === points ? normBuf : normBuf.slice(0, validCount * 3)) : undefined;
  const intensities = intBuf ? (validCount === points ? intBuf : intBuf.slice(0, validCount)) : undefined;

  if (intensities && intensities.length > 0) {
    let minI = Infinity, maxI = -Infinity;
    for (let i = 0; i < intensities.length; i++) {
      if (intensities[i] < minI) minI = intensities[i];
      if (intensities[i] > maxI) maxI = intensities[i];
    }
    const span = maxI - minI;
    if (span > 1e-6) {
      for (let i = 0; i < intensities.length; i++) intensities[i] = (intensities[i] - minI) / span;
    }
  }

  const stats = computeCloudStats(positions, colors, intensities, normals, invalidCount);
  return {
    id: crypto.randomUUID ? crypto.randomUUID() : `pcd-${Date.now()}`,
    name: fileName,
    format: 'pcd',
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
