import { applyPalette, GIFEncoder, quantize } from 'gifenc';
import type { DownloadFormatConfig } from './types';

interface DecodedVideoFrame {
  displayWidth: number;
  displayHeight: number;
  codedWidth?: number;
  codedHeight?: number;
  duration?: number | null;
  close(): void;
}

interface ImageDecoderTrack {
  frameCount: number;
}

interface ImageDecoderInstance {
  tracks: {
    ready: Promise<void>;
    selectedTrack: ImageDecoderTrack | null;
  };
  decode(options?: { frameIndex?: number }): Promise<{ image: DecodedVideoFrame }>;
  close(): void;
}

interface ImageDecoderConstructor {
  new (init: { data: Uint8Array | ArrayBuffer | ReadableStream<Uint8Array>; type: string }): ImageDecoderInstance;
  isTypeSupported?: (type: string) => Promise<boolean>;
}

const getImageDecoderCtor = (): ImageDecoderConstructor | undefined => {
  return (globalThis as unknown as { ImageDecoder?: ImageDecoderConstructor }).ImageDecoder;
};

/**
 * Reads a Blob into a Uint8Array via FileReader when available (immune to Firefox Android
 * GeckoView/Xray ArrayBuffer wrapper issues) with blob.arrayBuffer() fallback.
 */
export const readBlobBytes = (blob: Blob): Promise<Uint8Array> => {
  if (typeof FileReader !== 'undefined') {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onloadend = () => {
        const res = reader.result as unknown;
        if (res instanceof ArrayBuffer) {
          resolve(new Uint8Array(res));
          return;
        }
        if (res && typeof (res as ArrayBuffer).byteLength === 'number') {
          resolve(new Uint8Array(res as ArrayBuffer));
          return;
        }
        resolve(new Uint8Array(0));
      };
      reader.onerror = () => reject(reader.error || new Error('Failed to read blob bytes'));
      reader.readAsArrayBuffer(blob);
    });
  }
  return blob.arrayBuffer().then((buf) => new Uint8Array(buf));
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

export const isAnimatedStickerBlob = async (blob: Blob, extHint?: string): Promise<boolean> => {
  if (extHint === 'gif') return true;
  if (blob.size < 6) return false;
  try {
    const header = await readBlobBytes(blob.slice(0, 32));
    return isAnimatedWebpBytes(header) || isGifBytes(header);
  } catch {
    return false;
  }
};

const loadDrawableFromBlob = async (
  blob: Blob
): Promise<{
  source: CanvasImageSource;
  width: number;
  height: number;
  cleanup: () => void;
}> => {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(blob);
      return {
        source: bitmap,
        width: bitmap.width,
        height: bitmap.height,
        cleanup: () => bitmap.close(),
      };
    } catch {
      // Fallback to HTMLImageElement below
    }
  }

  const objectUrl = URL.createObjectURL(blob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = document.createElement('img');
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Failed to decode static image'));
      el.src = objectUrl;
    });
    return {
      source: img,
      width: img.naturalWidth || img.width,
      height: img.naturalHeight || img.height,
      cleanup: () => URL.revokeObjectURL(objectUrl),
    };
  } catch (err) {
    URL.revokeObjectURL(objectUrl);
    throw err;
  }
};

/**
 * Converts a static sticker blob into PNG or JPEG (white-backed to avoid black alpha artifacts).
 */
export const convertStaticBlob = async (
  blob: Blob,
  format: 'png' | 'jpeg',
  quality = 0.92
): Promise<Blob> => {
  const targetMime = format === 'jpeg' ? 'image/jpeg' : 'image/png';
  const drawable = await loadDrawableFromBlob(blob);

  try {
    const canvas = document.createElement('canvas');
    canvas.width = drawable.width;
    canvas.height = drawable.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Failed to initialize 2D canvas context');
    }

    if (format === 'jpeg') {
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
    }

    ctx.drawImage(drawable.source, 0, 0);

    return await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (result) => {
          if (result) resolve(result);
          else reject(new Error(`Canvas toBlob failed for ${targetMime}`));
        },
        targetMime,
        format === 'jpeg' ? quality : undefined
      );
    });
  } finally {
    drawable.cleanup();
  }
};

const frameHasTransparency = (rgba: Uint8ClampedArray): boolean => {
  for (let i = 3; i < rgba.length; i += 4) {
    if (rgba[i] < 128) return true;
  }
  return false;
};

/**
 * Converts an animated WebP into an animated GIF89a using native ImageDecoder (Chrome 94+,
 * Firefox 133+ Desktop & Android) and lightweight pure-JS gifenc, preserving transparency
 * and immediately releasing every VideoFrame to stay OOM-safe on mobile.
 */
export const convertAnimatedWebpToGif = async (blob: Blob): Promise<Blob> => {
  const ImageDecoderCtor = getImageDecoderCtor();
  if (!ImageDecoderCtor) {
    throw new Error('ImageDecoder is not supported in this browser');
  }

  const bytes = await readBlobBytes(blob);
  const decoder = new ImageDecoderCtor({ data: bytes, type: 'image/webp' });

  try {
    await decoder.tracks.ready;
    const track = decoder.tracks.selectedTrack;
    const frameCount = Math.max(1, track?.frameCount ?? 1);

    const gif = GIFEncoder();
    const canvas = document.createElement('canvas');
    let ctx: CanvasRenderingContext2D | null = null;

    for (let frameIndex = 0; frameIndex < frameCount; frameIndex++) {
      const { image: frame } = await decoder.decode({ frameIndex });
      try {
        const width = frame.displayWidth || frame.codedWidth || 0;
        const height = frame.displayHeight || frame.codedHeight || 0;
        if (width <= 0 || height <= 0) continue;

        if (!ctx || canvas.width !== width || canvas.height !== height) {
          canvas.width = width;
          canvas.height = height;
          ctx = canvas.getContext('2d', { willReadFrequently: true });
        }
        if (!ctx) {
          throw new Error('Failed to initialize 2D canvas context for GIF encoding');
        }

        ctx.clearRect(0, 0, width, height);
        ctx.drawImage(frame as unknown as CanvasImageSource, 0, 0, width, height);
        const rgba = ctx.getImageData(0, 0, width, height).data;

        const durationUs = frame.duration && frame.duration > 0 ? frame.duration : 100_000;
        const delayMs = Math.max(20, Math.round(durationUs / 1000));

        const hasAlpha = frameHasTransparency(rgba);
        const quantFormat = hasAlpha ? 'rgba4444' : 'rgb565';
        const palette = quantize(
          rgba,
          256,
          hasAlpha ? { format: 'rgba4444', oneBitAlpha: true } : { format: 'rgb565' }
        );
        const indexed = applyPalette(rgba, palette, quantFormat);

        let transparentIndex = -1;
        if (hasAlpha) {
          transparentIndex = palette.findIndex((c) => c.length >= 4 && c[3] === 0);
        }
        const useTransparent = transparentIndex >= 0;

        gif.writeFrame(indexed, width, height, {
          palette,
          delay: delayMs,
          repeat: frameIndex === 0 ? 0 : undefined,
          transparent: useTransparent,
          transparentIndex: useTransparent ? transparentIndex : 0,
          dispose: useTransparent ? 2 : -1,
        });
      } finally {
        frame.close();
      }

      // Yield briefly every 4 frames so progress bar & Cancel remain responsive
      if (frameIndex > 0 && frameIndex % 4 === 0) {
        await new Promise((r) => setTimeout(r, 0));
      }
    }

    gif.finish();
    const outBytes = gif.bytes();
    const buffer = outBytes.buffer.slice(
      outBytes.byteOffset,
      outBytes.byteOffset + outBytes.byteLength
    ) as ArrayBuffer;
    return new Blob([buffer], { type: 'image/gif' });
  } finally {
    decoder.close();
  }
};

export interface ConvertedStickerResult {
  blob: Blob;
  ext: string;
}

/**
 * Converts a sticker blob according to user's static/animated format selection.
 * Fast-paths when both formats are 'original' with zero overhead.
 * Gracefully falls back to the original blob if conversion fails in older runtimes.
 */
export const convertStickerBlob = async (
  blob: Blob,
  origExt: string,
  config: DownloadFormatConfig
): Promise<ConvertedStickerResult> => {
  if (config.staticFormat === 'original' && config.animatedFormat === 'original') {
    return { blob, ext: origExt };
  }

  const animated = await isAnimatedStickerBlob(blob, origExt);

  if (animated) {
    if (config.animatedFormat === 'gif' && origExt !== 'gif') {
      try {
        const gifBlob = await convertAnimatedWebpToGif(blob);
        return { blob: gifBlob, ext: 'gif' };
      } catch (err) {
        console.warn('[Sticky] Animated WebP -> GIF conversion failed, keeping original:', err);
        return { blob, ext: origExt };
      }
    }
    return { blob, ext: origExt };
  }

  if (config.staticFormat === 'png' && origExt !== 'png') {
    try {
      const pngBlob = await convertStaticBlob(blob, 'png');
      return { blob: pngBlob, ext: 'png' };
    } catch (err) {
      console.warn('[Sticky] Static -> PNG conversion failed, keeping original:', err);
      return { blob, ext: origExt };
    }
  }

  if (config.staticFormat === 'jpeg' && origExt !== 'jpg') {
    try {
      const jpgBlob = await convertStaticBlob(blob, 'jpeg');
      return { blob: jpgBlob, ext: 'jpg' };
    } catch (err) {
      console.warn('[Sticky] Static -> JPG conversion failed, keeping original:', err);
      return { blob, ext: origExt };
    }
  }

  return { blob, ext: origExt };
};
