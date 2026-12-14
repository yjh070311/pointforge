/**
 * Lightweight pure-TypeScript GIF89a encoder with 6x6x6 web-safe + grayscale 256-color palette
 * and LZW compression. Works 100% locally in browser with zero external WASM/worker deps.
 */
export class SimpleGifEncoder {
  private width: number;
  private height: number;
  private chunks: Uint8Array[] = [];
  private palette: Uint8Array;

  constructor(width: number, height: number) {
    this.width = width;
    this.height = height;
    this.palette = this.buildPalette();
    this.writeHeader();
  }

  private buildPalette(): Uint8Array {
    // 216 RGB cube (6x6x6) + 40 grayscale ramp = 256 colors
    const pal = new Uint8Array(256 * 3);
    let idx = 0;
    for (let r = 0; r < 6; r++) {
      for (let g = 0; g < 6; g++) {
        for (let b = 0; b < 6; b++) {
          pal[idx++] = Math.round((r * 255) / 5);
          pal[idx++] = Math.round((g * 255) / 5);
          pal[idx++] = Math.round((b * 255) / 5);
        }
      }
    }
    for (let i = 0; i < 40; i++) {
      const v = Math.round((i * 255) / 39);
      pal[idx++] = v;
      pal[idx++] = v;
      pal[idx++] = v;
    }
    return pal;
  }

  private pushBytes(bytes: number[] | Uint8Array) {
    this.chunks.push(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes));
  }

  private writeHeader() {
    // GIF89a
    this.pushBytes([0x47, 0x49, 0x46, 0x38, 0x39, 0x61]);
    // Logical Screen Descriptor
    this.pushBytes([
      this.width & 0xff, (this.width >> 8) & 0xff,
      this.height & 0xff, (this.height >> 8) & 0xff,
      0xf7, // Global Color Table flag (1), color res (7), sort (0), size (7 => 256 colors)
      0x00, // background color index
      0x00, // pixel aspect ratio
    ]);
    this.pushBytes(this.palette);
    // NETSCAPE2.0 looping application extension
    this.pushBytes([
      0x21, 0xff, 0x0b,
      0x4e, 0x45, 0x54, 0x53, 0x43, 0x41, 0x50, 0x45, 0x32, 0x2e, 0x30,
      0x03, 0x01, 0x00, 0x00, 0x00,
    ]);
  }

  private quantizeFrame(rgba: Uint8ClampedArray): Uint8Array {
    const count = this.width * this.height;
    const indices = new Uint8Array(count);
    for (let i = 0; i < count; i++) {
      const o = i * 4;
      const r = rgba[o];
      const g = rgba[o + 1];
      const b = rgba[o + 2];
      // Fast uniform 6x6x6 quantization
      const ri = Math.round((r * 5) / 255);
      const gi = Math.round((g * 5) / 255);
      const bi = Math.round((b * 5) / 255);
      indices[i] = ri * 36 + gi * 6 + bi;
    }
    return indices;
  }

  private lzwEncode(indices: Uint8Array): Uint8Array {
    const minCodeSize = 8;
    const clearCode = 1 << minCodeSize;
    const eoiCode = clearCode + 1;

    const out: number[] = [minCodeSize];
    const subBlock: number[] = [];
    let bitBuf = 0;
    let bitCount = 0;

    const flushSubBlock = () => {
      if (subBlock.length > 0) {
        out.push(subBlock.length, ...subBlock);
        subBlock.length = 0;
      }
    };

    const emit = (code: number, size: number) => {
      bitBuf |= code << bitCount;
      bitCount += size;
      while (bitCount >= 8) {
        subBlock.push(bitBuf & 0xff);
        if (subBlock.length === 255) flushSubBlock();
        bitBuf >>= 8;
        bitCount -= 8;
      }
    };

    let codeSize = minCodeSize + 1;
    let nextCode = eoiCode + 1;
    let dict = new Map<number, number>();

    emit(clearCode, codeSize);

    let prefix = indices[0];
    for (let i = 1; i < indices.length; i++) {
      const k = indices[i];
      const key = (prefix << 8) | k;
      const found = dict.get(key);
      if (found !== undefined) {
        prefix = found;
      } else {
        emit(prefix, codeSize);
        if (nextCode < 4096) {
          dict.set(key, nextCode++);
          if (nextCode > (1 << codeSize) && codeSize < 12) {
            codeSize++;
          }
        } else {
          emit(clearCode, codeSize);
          dict.clear();
          codeSize = minCodeSize + 1;
          nextCode = eoiCode + 1;
        }
        prefix = k;
      }
    }

    emit(prefix, codeSize);
    emit(eoiCode, codeSize);
    if (bitCount > 0) {
      subBlock.push(bitBuf & 0xff);
    }
    flushSubBlock();
    out.push(0x00); // block terminator
    return new Uint8Array(out);
  }

  addFrame(rgba: Uint8ClampedArray, delayCs: number) {
    const d = Math.max(2, Math.round(delayCs));
    // Graphic Control Extension
    this.pushBytes([0x21, 0xf9, 0x04, 0x00, d & 0xff, (d >> 8) & 0xff, 0x00, 0x00]);
    // Image Descriptor
    this.pushBytes([
      0x2c,
      0x00, 0x00, 0x00, 0x00,
      this.width & 0xff, (this.width >> 8) & 0xff,
      this.height & 0xff, (this.height >> 8) & 0xff,
      0x00,
    ]);
    const indices = this.quantizeFrame(rgba);
    this.pushBytes(this.lzwEncode(indices));
  }

  finish(): Blob {
    this.pushBytes([0x3b]); // GIF trailer
    const total = this.chunks.reduce((acc, c) => acc + c.byteLength, 0);
    const merged = new Uint8Array(total);
    let offset = 0;
    for (const c of this.chunks) {
      merged.set(c, offset);
      offset += c.byteLength;
    }
    return new Blob([merged], { type: 'image/gif' });
  }
}
