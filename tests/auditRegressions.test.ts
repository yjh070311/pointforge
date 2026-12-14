import { describe, expect, it } from 'vitest';
import { SimpleGifEncoder } from '../src/recorder/gifEncoder';
import { parsePCD } from '../src/engine/parsers/pcdParser';
import { generateQcMarkdownReport } from '../src/engine/exporters/qcReportExporter';
import { pickNearestPointFromRay } from '../src/engine/algorithms/picking';
import { voxelDownsample } from '../src/engine/algorithms/voxelDownsample';
import { statisticalOutlierRemoval } from '../src/engine/algorithms/sorFilter';
import { computeCloudStats } from '../src/engine/algorithms/stats';
import type { PointCloudData } from '../src/types/pointcloud';

/**
 * Standard GIF89a deferred-change LZW decoder used to verify SimpleGifEncoder bit-width transitions (9->10->11 bit).
 */
function decodeFirstGifFrameLzw(gifBytes: Uint8Array): Uint8Array {
  // Locate Image Descriptor (0x2C) after Header(6) + LSD(7) + GCT(768) + NETSCAPE(19) + GCE(8)
  let pos = 6 + 7 + 256 * 3;
  // Skip application & graphic control extensions
  while (pos < gifBytes.length && gifBytes[pos] === 0x21) {
    pos += 2; // 0x21, label
    while (pos < gifBytes.length && gifBytes[pos] !== 0) {
      pos += 1 + gifBytes[pos];
    }
    pos += 1; // block terminator
  }
  expect(gifBytes[pos]).toBe(0x2c); // Image Descriptor
  const width = gifBytes[pos + 5] | (gifBytes[pos + 6] << 8);
  const height = gifBytes[pos + 7] | (gifBytes[pos + 8] << 8);
  pos += 10;

  const minCodeSize = gifBytes[pos++];
  // Gather sub-blocks
  const lzwData: number[] = [];
  while (pos < gifBytes.length && gifBytes[pos] !== 0) {
    const len = gifBytes[pos++];
    for (let i = 0; i < len; i++) lzwData.push(gifBytes[pos++]);
  }

  let bitPos = 0;
  const readCode = (bits: number): number => {
    let val = 0;
    for (let b = 0; b < bits; b++) {
      const byteIdx = (bitPos + b) >> 3;
      const bitIdx = (bitPos + b) & 7;
      val |= ((lzwData[byteIdx] >> bitIdx) & 1) << b;
    }
    bitPos += bits;
    return val;
  };

  const clearCode = 1 << minCodeSize;
  const eoiCode = clearCode + 1;
  let codeSize = minCodeSize + 1;
  let nextCode = eoiCode + 1;
  let table: number[][] = [];
  const resetTable = () => {
    table = [];
    for (let i = 0; i < clearCode; i++) table[i] = [i];
    table[clearCode] = [];
    table[eoiCode] = [];
    codeSize = minCodeSize + 1;
    nextCode = eoiCode + 1;
  };
  resetTable();

  const out: number[] = [];
  let prevCode = -1;

  while (bitPos + codeSize <= lzwData.length * 8) {
    const code = readCode(codeSize);
    if (code === clearCode) {
      resetTable();
      prevCode = -1;
      continue;
    }
    if (code === eoiCode) break;

    let entry: number[];
    if (code < table.length && table[code]) {
      entry = table[code];
    } else if (code === nextCode && prevCode >= 0) {
      entry = [...table[prevCode], table[prevCode][0]];
    } else {
      throw new Error(`Invalid LZW code ${code} (nextCode=${nextCode}, codeSize=${codeSize})`);
    }

    for (let i = 0; i < entry.length; i++) out.push(entry[i]);

    if (prevCode >= 0 && nextCode < 4096) {
      table[nextCode++] = [...table[prevCode], entry[0]];
      if (nextCode >= (1 << codeSize) && codeSize < 12) {
        codeSize++;
      }
    }
    prevCode = code;
  }

  expect(out.length).toBe(width * height);
  return new Uint8Array(out);
}

/**
 * Simple literal-only LZF packer (splits payload into <=32-byte literal runs) for testing PCD binary_compressed.
 */
function packLzfLiterals(raw: Uint8Array): Uint8Array {
  const chunks: number[] = [];
  let i = 0;
  while (i < raw.length) {
    const run = Math.min(32, raw.length - i);
    chunks.push(run - 1);
    for (let k = 0; k < run; k++) chunks.push(raw[i++]);
  }
  return new Uint8Array(chunks);
}

describe('Cross-Model Audit Regression Tests', () => {
  it('SimpleGifEncoder LZW stream decodes cleanly across 9->10->11 bit transitions (>1000 dict entries)', async () => {
    // 64x64 = 4096 varied pixels -> guarantees dictionary grows well past 512 and 1024 entries!
    const width = 64;
    const height = 64;
    const rgba = new Uint8ClampedArray(width * height * 4);
    const expectedIndices = new Uint8Array(width * height);

    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const idx = y * width + x;
        // High-entropy color pattern across the 6x6x6 cube
        const ri = (x * 7 + y * 13 + ((x * y) % 5)) % 6;
        const gi = (x * 3 + y * 5 + ((x ^ y) % 6)) % 6;
        const bi = (x * 11 + y * 2) % 6;
        rgba[idx * 4] = Math.round((ri * 255) / 5);
        rgba[idx * 4 + 1] = Math.round((gi * 255) / 5);
        rgba[idx * 4 + 2] = Math.round((bi * 255) / 5);
        rgba[idx * 4 + 3] = 255;
        expectedIndices[idx] = ri * 36 + gi * 6 + bi;
      }
    }

    const enc = new SimpleGifEncoder(width, height);
    enc.addFrame(rgba, 5);
    const blob = enc.finish();
    const bytes = new Uint8Array(await blob.arrayBuffer());

    const decoded = decodeFirstGifFrameLzw(bytes);
    expect(decoded).toEqual(expectedIndices);
  });

  it('parsePCD binary_compressed parses split r/g/b and normal_x/y/z columns accurately', () => {
    const header = [
      'VERSION 0.7',
      'FIELDS x y z r g b normal_x normal_y normal_z',
      'SIZE 4 4 4 1 1 1 4 4 4',
      'TYPE F F F U U U F F F',
      'COUNT 1 1 1 1 1 1 1 1 1',
      'WIDTH 2',
      'HEIGHT 1',
      'POINTS 2',
      'DATA binary_compressed',
      '',
    ].join('\n');

    // Column-major raw payload: 2 points * (3*4 + 3*1 + 3*4) = 54 bytes
    const raw = new Uint8Array(54);
    const dv = new DataView(raw.buffer);
    // x: [1, 2], y: [3, 4], z: [5, 6]
    dv.setFloat32(0, 1.0, true); dv.setFloat32(4, 2.0, true);
    dv.setFloat32(8, 3.0, true); dv.setFloat32(12, 4.0, true);
    dv.setFloat32(16, 5.0, true); dv.setFloat32(20, 6.0, true);
    // r: [255, 0], g: [0, 255], b: [128, 64]
    raw[24] = 255; raw[25] = 0;
    raw[26] = 0; raw[27] = 255;
    raw[28] = 128; raw[29] = 64;
    // normal_x: [0, 1], normal_y: [1, 0], normal_z: [0, 0]
    dv.setFloat32(30, 0.0, true); dv.setFloat32(34, 1.0, true);
    dv.setFloat32(38, 1.0, true); dv.setFloat32(42, 0.0, true);
    dv.setFloat32(46, 0.0, true); dv.setFloat32(50, 0.0, true);

    const compressed = packLzfLiterals(raw);
    const headerBytes = new TextEncoder().encode(header);
    const full = new Uint8Array(headerBytes.length + 8 + compressed.length);
    full.set(headerBytes, 0);
    const hdrView = new DataView(full.buffer, headerBytes.length, 8);
    hdrView.setUint32(0, compressed.length, true);
    hdrView.setUint32(4, raw.length, true);
    full.set(compressed, headerBytes.length + 8);

    const cloud = parsePCD(full.buffer, 'compressed_split.pcd');
    expect(cloud.count).toBe(2);
    expect(cloud.colors![0]).toBeCloseTo(1.0);
    expect(cloud.colors![4]).toBeCloseTo(1.0);
    expect(cloud.normals![1]).toBeCloseTo(1.0);
    expect(cloud.normals![3]).toBeCloseTo(1.0);
  });

  it('parsePCD binary_compressed rejects corrupted LZF back-references cleanly', () => {
    const header = [
      'VERSION 0.7',
      'FIELDS x y z',
      'SIZE 4 4 4',
      'TYPE F F F',
      'COUNT 1 1 1',
      'WIDTH 1',
      'HEIGHT 1',
      'POINTS 1',
      'DATA binary_compressed',
      '',
    ].join('\n');
    const headerBytes = new TextEncoder().encode(header);
    // Corrupt LZF: back-reference before any literal byte (ctrl=0x20, offset=0x05 -> ref < 0)
    const badPayload = new Uint8Array([0x20, 0x05]);
    const full = new Uint8Array(headerBytes.length + 8 + badPayload.length);
    full.set(headerBytes, 0);
    const hv = new DataView(full.buffer, headerBytes.length, 8);
    hv.setUint32(0, badPayload.length, true);
    hv.setUint32(4, 12, true);
    full.set(badPayload, headerBytes.length + 8);

    expect(() => parsePCD(full.buffer, 'bad.pcd')).toThrow(/Corrupt PCD LZF/);
  });

  it('generateQcMarkdownReport escapes backslashes in LaTeX without double-escaping braces', () => {
    const pos = new Float32Array([0, 0, 0, 1, 1, 1]);
    const cloud: PointCloudData = {
      id: 'c1',
      name: 'C:\\scans\\plate_01%test&1.ply',
      format: 'ply',
      count: 2,
      positions: pos,
      stats: computeCloudStats(pos),
    };
    const md = generateQcMarkdownReport({
      cloudA: cloud,
      cloudB: cloud,
      c2c: {
        count: 2,
        rmse: 0.001,
        mae: 0.001,
        p95: 0.002,
        max: 0.002,
        chamfer: 0.002,
        fScore: 1,
        fThreshold: 0.01,
        histogram: new Array(32).fill(0),
        durationMs: 1.0,
      },
    });
    expect(md).toContain('C:\\textbackslash{}scans\\textbackslash{}plate\\_01\\%test\\&1.ply');
    expect(md).not.toContain('\\textbackslash\\{\\}');
  });

  it('pickNearestPointFromRay respects explicit shared worldClipBounds over per-cloud bbox', () => {
    const pos = new Float32Array([0, 0, 0, 10, 0, 0]);
    const cloud: PointCloudData = {
      id: 'c-pick',
      name: 'pick.ply',
      format: 'ply',
      count: 2,
      positions: pos,
      stats: computeCloudStats(pos),
    };
    // Shared world clip excludes x=0 (only allows x in [5, 20])
    const miss = pickNearestPointFromRay(
      cloud,
      [0, 0, 5],
      [0, 0, -1],
      Math.tan(Math.PI / 6),
      600,
      { enabled: true, min: [0, 0, 0], max: [1, 1, 1] },
      14,
      { min: [5, -1, -1], max: [20, 1, 1] }
    );
    expect(miss).toBeNull();
  });

  it('voxelDownsample and statisticalOutlierRemoval clear stale errors arrays', () => {
    const pos = new Float32Array([
      0, 0, 0, 0.01, 0, 0, 0, 0.01, 0, 0.01, 0.01, 0,
      0.02, 0, 0, 0, 0.02, 0, 10, 10, 10,
    ]);
    const cloud: PointCloudData = {
      id: 'c-err',
      name: 'err.ply',
      format: 'ply',
      count: 7,
      positions: pos,
      errors: new Float32Array([0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7]),
      stats: computeCloudStats(pos),
    };
    const down = voxelDownsample(cloud, 0.05);
    expect(down.errors).toBeUndefined();

    const { cloud: sorCloud } = statisticalOutlierRemoval(cloud, 3, 1.0);
    expect(sorCloud.errors).toBeUndefined();
  });
});
