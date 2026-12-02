/**
 * High-performance GIF89a binary writer with true sub-rectangle Image Descriptor
 * support (left, top, width, height) and reusable typed-array LZW tables.
 */

export type GifRgbColor = readonly [number, number, number];

export interface GifSubFrameOptions {
  pixels: Uint8Array;
  left: number;
  top: number;
  width: number;
  height: number;
  delayMs: number;
  transparent: boolean;
  transparentIndex: number;
  dispose: number;
}

const LZW_HSIZE = 5003;
const LZW_MAX_CODE = 4096;

export class FastGifWriter {
  private buf: Uint8Array;
  private pos = 0;
  private readonly colorDepth: number;
  private readonly htab = new Int32Array(LZW_HSIZE);
  private readonly codetab = new Int32Array(LZW_HSIZE);
  private readonly block = new Uint8Array(256);

  constructor(canvasWidth: number, canvasHeight: number, palette: GifRgbColor[], repeat = 0) {
    let ctBits = 1;
    while (1 << ctBits < palette.length && ctBits < 8) {
      ctBits++;
    }
    const ctLen = 1 << ctBits;
    this.colorDepth = Math.max(2, ctBits);

    const initialSize = Math.max(65536, canvasWidth * canvasHeight);
    this.buf = new Uint8Array(initialSize);

    this.ensure(13 + ctLen * 3 + 19);

    // Header "GIF89a"
    this.buf[this.pos++] = 0x47;
    this.buf[this.pos++] = 0x49;
    this.buf[this.pos++] = 0x46;
    this.buf[this.pos++] = 0x38;
    this.buf[this.pos++] = 0x39;
    this.buf[this.pos++] = 0x61;

    // Logical Screen Descriptor
    this.writeU16(canvasWidth);
    this.writeU16(canvasHeight);
    this.buf[this.pos++] = 0x80 | ((this.colorDepth - 1) << 4) | (ctBits - 1);
    this.buf[this.pos++] = 0; // Background color index
    this.buf[this.pos++] = 0; // Pixel aspect ratio

    // Global Color Table
    for (let i = 0; i < ctLen; i++) {
      if (i < palette.length) {
        const c = palette[i];
        this.buf[this.pos++] = c[0];
        this.buf[this.pos++] = c[1];
        this.buf[this.pos++] = c[2];
      } else {
        this.buf[this.pos++] = 0;
        this.buf[this.pos++] = 0;
        this.buf[this.pos++] = 0;
      }
    }

    // NETSCAPE2.0 Application Extension for looping
    if (repeat >= 0) {
      this.buf[this.pos++] = 0x21;
      this.buf[this.pos++] = 0xff;
      this.buf[this.pos++] = 11;
      const appId = 'NETSCAPE2.0';
      for (let i = 0; i < 11; i++) {
        this.buf[this.pos++] = appId.charCodeAt(i);
      }
      this.buf[this.pos++] = 3;
      this.buf[this.pos++] = 1;
      this.writeU16(repeat);
      this.buf[this.pos++] = 0;
    }
  }

  private ensure(extraBytes: number): void {
    if (this.pos + extraBytes <= this.buf.length) return;
    let next = this.buf.length;
    const required = this.pos + extraBytes;
    while (next < required) {
      next = next < 1048576 ? next * 2 : next + (next >> 1);
    }
    const resized = new Uint8Array(next);
    resized.set(this.buf.subarray(0, this.pos));
    this.buf = resized;
  }

  private writeU16(value: number): void {
    this.buf[this.pos++] = value & 0xff;
    this.buf[this.pos++] = (value >> 8) & 0xff;
  }

  public writeFrame(opts: GifSubFrameOptions): void {
    const { pixels, left, top, width, height, delayMs, transparent, transparentIndex, dispose } =
      opts;
    const len = width * height;
    if (len <= 0) return;

    const delayCs = Math.max(2, Math.round(delayMs / 10));
    this.ensure(24 + len + 1024);

    // Graphic Control Extension
    this.buf[this.pos++] = 0x21;
    this.buf[this.pos++] = 0xf9;
    this.buf[this.pos++] = 4;
    this.buf[this.pos++] = ((dispose & 7) << 2) | (transparent ? 1 : 0);
    this.writeU16(delayCs);
    this.buf[this.pos++] = transparent ? transparentIndex & 0xff : 0;
    this.buf[this.pos++] = 0;

    // Image Descriptor (with true sub-rectangle left, top, width, height)
    this.buf[this.pos++] = 0x2c;
    this.writeU16(left);
    this.writeU16(top);
    this.writeU16(width);
    this.writeU16(height);
    this.buf[this.pos++] = 0; // Use Global Color Table

    // LZW Minimum Code Size
    const initCodeSize = this.colorDepth;
    this.buf[this.pos++] = initCodeSize;

    const htab = this.htab;
    const codetab = this.codetab;
    const block = this.block;
    htab.fill(-1);

    const clearCode = 1 << initCodeSize;
    const eofCode = clearCode + 1;
    let freeEnt = clearCode + 2;
    let nBits = initCodeSize + 1;
    let maxCode = (1 << nBits) - 1;
    let curAccum = 0;
    let curBits = 0;
    let bCount = 0;

    const emit = (code: number) => {
      curAccum |= code << curBits;
      curBits += nBits;
      while (curBits >= 8) {
        block[bCount++] = curAccum & 0xff;
        if (bCount === 254) {
          this.ensure(256);
          this.buf[this.pos++] = 254;
          this.buf.set(block.subarray(0, 254), this.pos);
          this.pos += 254;
          bCount = 0;
        }
        curAccum >>>= 8;
        curBits -= 8;
      }
    };

    emit(clearCode);
    let ent = pixels[0];

    for (let idx = 1; idx < len; idx++) {
      const c = pixels[idx];
      const fcode = (c << 12) + ent;
      let i = (c << 4) ^ ent;

      if (htab[i] === fcode) {
        ent = codetab[i];
        continue;
      }

      if (htab[i] >= 0) {
        const disp = i === 0 ? 1 : LZW_HSIZE - i;
        let found = false;
        for (;;) {
          i -= disp;
          if (i < 0) i += LZW_HSIZE;
          if (htab[i] === fcode) {
            ent = codetab[i];
            found = true;
            break;
          }
          if (htab[i] < 0) break;
        }
        if (found) continue;
      }

      emit(ent);
      ent = c;

      if (freeEnt < LZW_MAX_CODE) {
        codetab[i] = freeEnt++;
        htab[i] = fcode;
        if (freeEnt > maxCode + 1) {
          nBits++;
          maxCode = (1 << nBits) - 1;
        }
      } else {
        emit(clearCode);
        htab.fill(-1);
        freeEnt = clearCode + 2;
        nBits = initCodeSize + 1;
        maxCode = (1 << nBits) - 1;
      }
    }

    emit(ent);
    emit(eofCode);

    if (curBits > 0) {
      block[bCount++] = curAccum & 0xff;
    }
    if (bCount > 0) {
      this.ensure(bCount + 2);
      this.buf[this.pos++] = bCount;
      this.buf.set(block.subarray(0, bCount), this.pos);
      this.pos += bCount;
    }
    this.buf[this.pos++] = 0; // Block terminator
  }

  public finish(): Uint8Array {
    this.ensure(1);
    this.buf[this.pos++] = 0x3b; // GIF trailer
    return this.buf.slice(0, this.pos);
  }
}
