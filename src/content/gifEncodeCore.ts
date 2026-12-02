import { quantize } from 'gifenc';
import { FastGifWriter, type GifRgbColor } from './gifWriter';

export interface DecodedVideoFrame {
  displayWidth: number;
  displayHeight: number;
  codedWidth?: number;
  codedHeight?: number;
  duration?: number | null;
  close(): void;
}

export interface ImageDecoderTrack {
  frameCount: number;
}

export interface ImageDecoderInstance {
  tracks: {
    ready: Promise<void>;
    selectedTrack: ImageDecoderTrack | null;
  };
  decode(options?: { frameIndex?: number }): Promise<{ image: DecodedVideoFrame }>;
  close(): void;
}

export interface ImageDecoderConstructor {
  new (init: {
    data: Uint8Array | ArrayBuffer | ReadableStream<Uint8Array>;
    type: string;
  }): ImageDecoderInstance;
  isTypeSupported?: (type: string) => Promise<boolean>;
}

export interface GifEncodeOptions {
  shouldCancel?: () => boolean;
  /** Yield to event loop periodically when running on the main UI thread (not needed in Workers). */
  yieldToMain?: boolean;
}

interface PendingGifFrame {
  left: number;
  top: number;
  width: number;
  height: number;
  delayMs: number;
  transparent: boolean;
  dispose: number;
}

type Any2DCanvas = HTMLCanvasElement | OffscreenCanvas;
type Any2DContext = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

const TARGET_SAMPLE_PIXELS = 16000;
const YIELD_INTERVAL_MS = 32;

const nowMs = (): number =>
  typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();

export const getImageDecoderCtor = (): ImageDecoderConstructor | undefined => {
  return (globalThis as unknown as { ImageDecoder?: ImageDecoderConstructor }).ImageDecoder;
};

export const isFirefoxContentSandbox = (): boolean =>
  typeof (globalThis as unknown as { wrappedJSObject?: unknown }).wrappedJSObject !== 'undefined';

/**
 * Stack-safe Uint8Array -> Base64 encoder (chunked at 8 KiB to avoid call-stack limits).
 */
export const bytesToBase64 = (bytes: Uint8Array): string => {
  const CHUNK = 8192;
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += CHUNK) {
    const end = Math.min(i + CHUNK, bytes.length);
    let chunk = '';
    for (let j = i; j < end; j++) {
      chunk += String.fromCharCode(bytes[j]);
    }
    parts.push(chunk);
  }
  return btoa(parts.join(''));
};

/**
 * Decodes Base64 directly into a fresh own-realm Uint8Array (never touches cross-compartment
 * Xray ArrayBuffers on Firefox / GeckoView).
 */
export const base64ToBytes = (b64: string): Uint8Array => {
  if (!b64) return new Uint8Array(0);
  const bin = atob(b64);
  const len = bin.length;
  const out = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
};

/**
 * Copies any ArrayBuffer into a fresh own-realm Uint8Array.
 * Avoids TypedArray.prototype.set() on cross-compartment Xray ArrayBuffers (which can trigger
 * SpiderMonkey ARM64 crashes on Firefox Nightly Android).
 */
export const cloneToOwnUint8Array = (buf: ArrayBuffer): Uint8Array => {
  const view = new Uint8Array(buf);
  const len = view.byteLength;
  const copy = new Uint8Array(len);
  if (buf instanceof ArrayBuffer) {
    copy.set(view);
  } else {
    for (let i = 0; i < len; i++) {
      copy[i] = view[i];
    }
  }
  return copy;
};

/**
 * Inspects the first 21+ bytes of a WebP file (RIFF + WEBP + VP8X + ANIM flag bit 0x02)
 * without decoding the image.
 */
export const isAnimatedWebpBytes = (bytes: Uint8Array): boolean => {
  if (bytes.length < 21) return false;
  const isRiff =
    bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46;
  const isWebp =
    bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50;
  if (!isRiff || !isWebp) return false;

  const isVp8x =
    bytes[12] === 0x56 && bytes[13] === 0x50 && bytes[14] === 0x38 && bytes[15] === 0x58;
  if (!isVp8x) return false;

  return (bytes[20] & 0x02) !== 0;
};

export const isGifBytes = (bytes: Uint8Array): boolean => {
  if (bytes.length < 6) return false;
  return (
    bytes[0] === 0x47 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x38 &&
    (bytes[4] === 0x37 || bytes[4] === 0x39) &&
    bytes[5] === 0x61
  );
};

/**
 * Quantizes a single 12-bit rgb444 Global Color Table (max 255 opaque colors +
 * 1 reserved transparency/delta slot) from an already-decoded RGBA frame.
 */
const buildGlobalPaletteFromRgba = (
  src32: Uint32Array
): {
  palette: GifRgbColor[];
  transparentIndex: number;
  hasAlpha: boolean;
} => {
  const totalPixels = src32.length;
  const stride = Math.max(1, Math.floor(totalPixels / TARGET_SAMPLE_PIXELS));
  const maxSamplePixels = Math.ceil(totalPixels / stride) + 4;
  const sampleBytes = new Uint8Array(maxSamplePixels * 4);
  let sPos = 0;
  let hasAlpha = false;

  for (let p = 0; p < totalPixels; p += stride) {
    const c = src32[p];
    if (((c >>> 24) & 0xff) < 128) {
      hasAlpha = true;
    } else if (sPos + 4 <= sampleBytes.length) {
      sampleBytes[sPos++] = c & 0xff;
      sampleBytes[sPos++] = (c >>> 8) & 0xff;
      sampleBytes[sPos++] = (c >>> 16) & 0xff;
      sampleBytes[sPos++] = 255;
    }
  }

  // Note: gifenc quantize() reads the entire rgba.buffer, so slice to exact sPos!
  const quantized =
    sPos > 0 ? quantize(sampleBytes.slice(0, sPos), 255, { format: 'rgb444' }) : [[0, 0, 0]];

  const palette: GifRgbColor[] = quantized.map((c) => [c[0], c[1], c[2]] as const);
  const transparentIndex = palette.length;
  palette.push([0, 0, 0]);

  return { palette, transparentIndex, hasAlpha };
};

/**
 * High-performance strictly single-pass sequential animated WebP -> GIF89a encoder.
 * Works identically in Dedicated Web Workers (OffscreenCanvas) and on the main thread
 * (HTMLCanvasElement), preserving 100% original FPS and 100% original resolution.
 */
export const encodeAnimatedWebpBytesToGif = async (
  bytes: Uint8Array,
  createCanvas: (width: number, height: number) => Any2DCanvas,
  options?: GifEncodeOptions
): Promise<Uint8Array | null> => {
  const ImageDecoderCtor = getImageDecoderCtor();
  if (!ImageDecoderCtor) {
    throw new Error('ImageDecoder is not supported in this browser');
  }

  const shouldCancel = options?.shouldCancel;
  const yieldToMain = options?.yieldToMain ?? true;
  if (shouldCancel?.()) return null;

  const decoder = new ImageDecoderCtor({ data: bytes, type: 'image/webp' });
  let canvas: Any2DCanvas | null = null;

  try {
    await decoder.tracks.ready;
    if (shouldCancel?.()) return null;

    const track = decoder.tracks.selectedTrack;
    const frameCount = Math.max(1, track?.frameCount ?? 1);

    let width = 0;
    let height = 0;
    let pixelCount = 0;
    let ctx: Any2DContext | null = null;

    let writer: FastGifWriter | null = null;
    let transparentIndex = 0;
    let palLen = 0;
    let palR = new Int32Array(0);
    let palG = new Int32Array(0);
    let palB = new Int32Array(0);
    let lut = new Int16Array(0);
    let prevIdx = new Uint8Array(0);
    let currIdx = new Uint8Array(0);
    let pendingBuf = new Uint8Array(0);
    let stickerHasAlpha = false;
    let pending: PendingGifFrame | null = null;
    let leadingEmptyDelayMs = 0;
    let hasEmittedFirstFrame = false;
    let lastYieldTime = nowMs();

    const flushPending = () => {
      if (!pending || !writer) return;
      writer.writeFrame({
        pixels: pendingBuf,
        left: pending.left,
        top: pending.top,
        width: pending.width,
        height: pending.height,
        delayMs: pending.delayMs,
        transparent: pending.transparent,
        transparentIndex,
        dispose: pending.dispose,
      });
      pending = null;
    };

    const initEncoderWithPalette = (src32: Uint32Array) => {
      const built = buildGlobalPaletteFromRgba(src32);
      transparentIndex = built.transparentIndex;
      stickerHasAlpha = built.hasAlpha || leadingEmptyDelayMs > 0;
      palLen = transparentIndex;
      palR = new Int32Array(palLen);
      palG = new Int32Array(palLen);
      palB = new Int32Array(palLen);
      for (let i = 0; i < palLen; i++) {
        palR[i] = built.palette[i][0];
        palG[i] = built.palette[i][1];
        palB[i] = built.palette[i][2];
      }
      lut = new Int16Array(4096).fill(-1);
      prevIdx = new Uint8Array(pixelCount);
      currIdx = new Uint8Array(pixelCount);
      pendingBuf = new Uint8Array(pixelCount);
      writer = new FastGifWriter(width, height, built.palette, 0);

      if (leadingEmptyDelayMs > 0) {
        pendingBuf[0] = transparentIndex;
        writer.writeFrame({
          pixels: pendingBuf,
          left: 0,
          top: 0,
          width: 1,
          height: 1,
          delayMs: leadingEmptyDelayMs,
          transparent: true,
          transparentIndex,
          dispose: 2,
        });
        leadingEmptyDelayMs = 0;
      }
    };

    for (let frameIndex = 0; frameIndex < frameCount; frameIndex++) {
      if (shouldCancel?.()) return null;

      const { image: frame } = await decoder.decode({ frameIndex });
      let delayMs = 100;
      let frameHasAlpha = false;
      let changed = !hasEmittedFirstFrame;
      let opaqueMinX = 0;
      let opaqueMinY = 0;
      let opaqueMaxX = -1;
      let opaqueMaxY = -1;
      let diffMinX = 0;
      let diffMinY = 0;
      let diffMaxX = -1;
      let diffMaxY = -1;
      let deferredEmptyFrame = false;

      try {
        const fw = frame.displayWidth || frame.codedWidth || 0;
        const fh = frame.displayHeight || frame.codedHeight || 0;
        if (fw <= 0 || fh <= 0) continue;

        if (!ctx) {
          width = fw;
          height = fh;
          pixelCount = width * height;
          canvas = createCanvas(width, height);
          ctx = canvas.getContext('2d', { willReadFrequently: true }) as Any2DContext | null;
          if (!ctx) {
            throw new Error('Failed to initialize 2D canvas context for GIF encoding');
          }
        }

        const durationUs = frame.duration && frame.duration > 0 ? frame.duration : 100_000;
        delayMs = Math.max(20, Math.round(durationUs / 1000));

        ctx.clearRect(0, 0, width, height);
        ctx.drawImage(frame as unknown as CanvasImageSource, 0, 0, width, height);
        const rgba = ctx.getImageData(0, 0, width, height).data;
        const src32 = new Uint32Array(rgba.buffer, rgba.byteOffset, pixelCount);

        if (!writer) {
          let hasVisiblePixel = false;
          for (let p = 0; p < pixelCount; p += 4) {
            if (((src32[p] >>> 24) & 0xff) >= 128) {
              hasVisiblePixel = true;
              break;
            }
          }
          if (!hasVisiblePixel && frameIndex < frameCount - 1) {
            leadingEmptyDelayMs += delayMs;
            deferredEmptyFrame = true;
          } else {
            initEncoderWithPalette(src32);
          }
        }

        if (!deferredEmptyFrame && writer) {
          opaqueMinX = width;
          opaqueMinY = height;
          diffMinX = width;
          diffMinY = height;

          let p = 0;
          for (let y = 0; y < height; y++) {
            for (let x = 0; x < width; x++, p++) {
              const c = src32[p];
              let idx: number;
              if (((c >>> 24) & 0xff) < 128) {
                idx = transparentIndex;
                frameHasAlpha = true;
              } else {
                const r = c & 0xff;
                const g = (c >>> 8) & 0xff;
                const b = (c >>> 16) & 0xff;
                const key = ((r >> 4) << 8) | (g & 0xf0) | (b >> 4);
                idx = lut[key];
                if (idx < 0) {
                  let best = 0;
                  let bestDist = 0x7fffffff;
                  for (let k = 0; k < palLen; k++) {
                    const dr = r - palR[k];
                    const dg = g - palG[k];
                    const db = b - palB[k];
                    const dist = dr * dr + dg * dg + db * db;
                    if (dist < bestDist) {
                      bestDist = dist;
                      best = k;
                    }
                  }
                  idx = lut[key] = best;
                }
                if (x < opaqueMinX) opaqueMinX = x;
                if (x > opaqueMaxX) opaqueMaxX = x;
                if (y < opaqueMinY) opaqueMinY = y;
                if (y > opaqueMaxY) opaqueMaxY = y;
              }

              currIdx[p] = idx;
              if (hasEmittedFirstFrame && idx !== prevIdx[p]) {
                changed = true;
                if (x < diffMinX) diffMinX = x;
                if (x > diffMaxX) diffMaxX = x;
                if (y < diffMinY) diffMinY = y;
                if (y > diffMaxY) diffMaxY = y;
              }
            }
          }
        }
      } finally {
        frame.close();
      }

      if (deferredEmptyFrame || !writer) {
        continue;
      }

      if (pending && !changed) {
        pending.delayMs += delayMs;
        continue;
      }

      if (pending) {
        if (frameHasAlpha && !stickerHasAlpha) {
          stickerHasAlpha = true;
          pendingBuf.set(prevIdx);
          pending.left = 0;
          pending.top = 0;
          pending.width = width;
          pending.height = height;
          pending.transparent = false;
          pending.dispose = 2;
        }
        flushPending();
      } else if (frameHasAlpha) {
        stickerHasAlpha = true;
      }

      if (stickerHasAlpha) {
        if (opaqueMaxX < 0) {
          pendingBuf[0] = transparentIndex;
          pending = {
            left: 0,
            top: 0,
            width: 1,
            height: 1,
            delayMs,
            transparent: true,
            dispose: 2,
          };
        } else {
          const subW = opaqueMaxX - opaqueMinX + 1;
          const subH = opaqueMaxY - opaqueMinY + 1;
          if (opaqueMinX === 0 && opaqueMinY === 0 && subW === width && subH === height) {
            pendingBuf.set(currIdx);
          } else {
            let sp = 0;
            for (let y = opaqueMinY; y <= opaqueMaxY; y++) {
              const rowOff = y * width + opaqueMinX;
              pendingBuf.set(currIdx.subarray(rowOff, rowOff + subW), sp);
              sp += subW;
            }
          }
          pending = {
            left: opaqueMinX,
            top: opaqueMinY,
            width: subW,
            height: subH,
            delayMs,
            transparent: true,
            dispose: 2,
          };
        }
      } else if (!hasEmittedFirstFrame || diffMaxX < 0) {
        pendingBuf.set(currIdx);
        pending = {
          left: 0,
          top: 0,
          width,
          height,
          delayMs,
          transparent: false,
          dispose: 1,
        };
      } else {
        const subW = diffMaxX - diffMinX + 1;
        const subH = diffMaxY - diffMinY + 1;
        let sp = 0;
        for (let y = diffMinY; y <= diffMaxY; y++) {
          const rowOff = y * width + diffMinX;
          for (let dx = 0; dx < subW; dx++) {
            const v = currIdx[rowOff + dx];
            pendingBuf[sp++] = v === prevIdx[rowOff + dx] ? transparentIndex : v;
          }
        }
        pending = {
          left: diffMinX,
          top: diffMinY,
          width: subW,
          height: subH,
          delayMs,
          transparent: true,
          dispose: 1,
        };
      }

      hasEmittedFirstFrame = true;
      const tmp = prevIdx;
      prevIdx = currIdx;
      currIdx = tmp;

      if (yieldToMain) {
        const now = nowMs();
        if (now - lastYieldTime >= YIELD_INTERVAL_MS) {
          await new Promise((r) => setTimeout(r, 0));
          lastYieldTime = nowMs();
        }
      }
    }

    if (shouldCancel?.() || !writer) return null;
    flushPending();
    return (writer as FastGifWriter).finish();
  } finally {
    decoder.close();
    if (canvas) {
      canvas.width = 0;
      canvas.height = 0;
    }
  }
};
