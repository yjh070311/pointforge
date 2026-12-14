import { describe, expect, it } from 'vitest';
import { encode as encodePng } from 'fast-png';
import { parsePLY, parsePCD, parseLAS, parseOBJ, decodeDepthPngBuffer, unprojectRgbdToPointCloud } from '../src/engine/parsers';

describe('Point Cloud & RGB-D Parsers', () => {
  it('parses ASCII PLY with RGB and skips NaN points', () => {
    const asciiPly = [
      'ply',
      'format ascii 1.0',
      'element vertex 3',
      'property float x',
      'property float y',
      'property float z',
      'property uchar red',
      'property uchar green',
      'property uchar blue',
      'end_header',
      '1.0 2.0 3.0 255 0 128',
      'NaN 1.0 2.0 0 0 0',
      '-1.5 0.5 2.5 0 255 0',
    ].join('\n');

    const buf = new TextEncoder().encode(asciiPly).buffer;
    const cloud = parsePLY(buf, 'sample.ply');

    expect(cloud.count).toBe(2);
    expect(cloud.stats.invalidCount).toBe(1);
    expect(cloud.stats.hasColors).toBe(true);
    expect(cloud.positions[0]).toBeCloseTo(1.0);
    expect(cloud.positions[3]).toBeCloseTo(-1.5);
    expect(cloud.colors![0]).toBeCloseTo(1.0);
    expect(cloud.colors![4]).toBeCloseTo(1.0);
  });

  it('parses Binary PCD v0.7 with packed RGB', () => {
    const header = [
      'VERSION 0.7',
      'FIELDS x y z rgb',
      'SIZE 4 4 4 4',
      'TYPE F F F U',
      'COUNT 1 1 1 1',
      'WIDTH 2',
      'HEIGHT 1',
      'POINTS 2',
      'DATA binary',
      '',
    ].join('\n');
    const headerBytes = new TextEncoder().encode(header);
    const out = new Uint8Array(headerBytes.length + 32);
    out.set(headerBytes, 0);
    const view = new DataView(out.buffer, headerBytes.length);
    // Point 0
    view.setFloat32(0, 1.25, true);
    view.setFloat32(4, -2.5, true);
    view.setFloat32(8, 3.75, true);
    view.setUint32(12, (255 << 16) | (128 << 8) | 0, true);
    // Point 1
    view.setFloat32(16, 4.0, true);
    view.setFloat32(20, 5.0, true);
    view.setFloat32(24, 6.0, true);
    view.setUint32(28, (0 << 16) | (255 << 8) | 255, true);

    const cloud = parsePCD(out.buffer, 'test.pcd');
    expect(cloud.count).toBe(2);
    expect(cloud.positions[0]).toBeCloseTo(1.25);
    expect(cloud.positions[5]).toBeCloseTo(6.0);
    expect(cloud.colors![0]).toBeCloseTo(1.0);
    expect(cloud.colors![5]).toBeCloseTo(1.0);
  });

  it('parses LAS 1.2 binary header & point records (PDRF 2 with RGB)', () => {
    const headerLen = 227;
    const recordLen = 26;
    const numPts = 2;
    const buf = new ArrayBuffer(headerLen + numPts * recordLen);
    const view = new DataView(buf);
    // LASF signature
    view.setUint8(0, 'L'.charCodeAt(0));
    view.setUint8(1, 'A'.charCodeAt(0));
    view.setUint8(2, 'S'.charCodeAt(0));
    view.setUint8(3, 'F'.charCodeAt(0));
    view.setUint8(24, 1);
    view.setUint8(25, 2);
    view.setUint32(96, headerLen, true);
    view.setUint8(104, 2); // PDRF 2 (XYZ + intensity + RGB)
    view.setUint16(105, recordLen, true);
    view.setUint32(107, numPts, true);
    view.setFloat64(131, 0.01, true);
    view.setFloat64(139, 0.01, true);
    view.setFloat64(147, 0.01, true);
    view.setFloat64(155, 0, true);
    view.setFloat64(163, 0, true);
    view.setFloat64(171, 0, true);

    // Point 0: (100, 200, 300) * 0.01 = (1, 2, 3) -> Z-up to Y-up => (1, 3, -2)
    view.setInt32(headerLen, 100, true);
    view.setInt32(headerLen + 4, 200, true);
    view.setInt32(headerLen + 8, 300, true);
    view.setUint16(headerLen + 12, 500, true);
    view.setUint16(headerLen + 20, 65535, true);
    view.setUint16(headerLen + 22, 0, true);
    view.setUint16(headerLen + 24, 32768, true);

    // Point 1: (400, 500, 600) * 0.01 = (4, 5, 6)
    const p1 = headerLen + recordLen;
    view.setInt32(p1, 400, true);
    view.setInt32(p1 + 4, 500, true);
    view.setInt32(p1 + 8, 600, true);
    view.setUint16(p1 + 12, 1000, true);
    view.setUint16(p1 + 20, 0, true);
    view.setUint16(p1 + 22, 65535, true);
    view.setUint16(p1 + 24, 0, true);

    const cloud = parseLAS(buf, 'survey.las');
    expect(cloud.count).toBe(2);
    expect(cloud.positions[0]).toBeCloseTo(1.0);
    expect(cloud.positions[1]).toBeCloseTo(3.0);
    expect(cloud.positions[2]).toBeCloseTo(-2.0);
    expect(cloud.colors![0]).toBeCloseTo(1.0);
    expect(cloud.intensities![0]).toBeCloseTo(0.5);
    expect(cloud.intensities![1]).toBeCloseTo(1.0);
  });

  it('parses OBJ vertices with optional vertex colors', () => {
    const obj = ['# test', 'v 0 1 2 1.0 0.5 0.0', 'v 3 4 5 0.0 1.0 0.5', 'f 1 2 1'].join('\n');
    const cloud = parseOBJ(new TextEncoder().encode(obj).buffer, 'mesh.obj');
    expect(cloud.count).toBe(2);
    expect(cloud.stats.hasColors).toBe(true);
    expect(cloud.positions[4]).toBeCloseTo(4);
    expect(cloud.colors![1]).toBeCloseTo(0.5);
  });

  it('losslessly decodes 16-bit PNG depth map and unprojects RGB-D into metric 3D points', () => {
    const width = 4;
    const height = 4;
    const depth16 = new Uint16Array(width * height).fill(2000); // 2.0m at scale=1000
    depth16[0] = 0; // invalid depth hole
    const pngBytes = encodePng({ width, height, data: depth16, depth: 16, channels: 1 });

    const decoded = decodeDepthPngBuffer(pngBytes.buffer as ArrayBuffer);
    expect(decoded.bitDepth).toBe(16);
    expect(decoded.values[5]).toBe(2000);

    const cloud = unprojectRgbdToPointCloud(
      decoded,
      null,
      {
        fx: 500,
        fy: 500,
        cx: 2,
        cy: 2,
        depthScale: 1000,
        minDepth: 0.2,
        maxDepth: 5.0,
        stride: 1,
        flipY: true,
        autoNormalize8Bit: false,
      },
      'depth_test'
    );

    expect(cloud.count).toBe(15);
    expect(cloud.stats.invalidCount).toBe(1);
    // All valid points sit at zWorld = -2.0m
    expect(cloud.positions[2]).toBeCloseTo(-2.0);
  });
});
