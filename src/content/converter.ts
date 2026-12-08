import {
  base64ToBytes,
  cloneToOwnUint8Array,
  encodeAnimatedWebpBytesToGif,
  isAnimatedWebpBytes,
  isFirefoxContentSandbox,
  isGifBytes,
  type GifEncodeOptions,
} from './gifEncodeCore';
import {
  encodeAnimatedStickerBytesToMp4,
  hasWebCodecsMp4Apis,
  isMp4Bytes,
  isMp4EncodingSupportedSync,
  probeMp4EncodingSupport,
  resetMp4SupportCache,
} from './mp4EncodeCore';
import type { DownloadFormatConfig } from './types';

export {
  base64ToBytes,
  cloneToOwnUint8Array,
  hasWebCodecsMp4Apis,
  isAnimatedWebpBytes,
  isGifBytes,
  isMp4Bytes,
  isMp4EncodingSupportedSync,
  probeMp4EncodingSupport,
  resetMp4SupportCache,
};

export type GifConversionOptions = Pick<GifEncodeOptions, 'shouldCancel'>;
export type Mp4ConversionOptions = Pick<GifEncodeOptions, 'shouldCancel'>;

/**
 * Reads a Blob into a 100% own-realm Uint8Array.
 * - On Firefox / GeckoView content scripts (`wrappedJSObject` present), uses
 *   `FileReader.readAsDataURL` -> `base64ToBytes` so NO cross-compartment Xray ArrayBuffer is
 *   ever constructed or copied (prevents both JSZip Xray `constructor` errors AND Firefox
 *   Nightly Android ARM64 SIGSEGV crashes).
 * - On Chrome & standard realms, uses direct `FileReader.readAsArrayBuffer` / `blob.arrayBuffer()`.
 */
export const readBlobBytes = (blob: Blob): Promise<Uint8Array> => {
  if (typeof FileReader !== 'undefined') {
    if (isFirefoxContentSandbox()) {
      return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onloadend = () => {
          const res = typeof reader.result === 'string' ? reader.result : '';
          const commaIdx = res.indexOf(',');
          const b64 = commaIdx !== -1 ? res.slice(commaIdx + 1) : res;
          try {
            resolve(base64ToBytes(b64));
          } catch (err) {
            reject(err);
          }
        };
        reader.onerror = () => reject(reader.error || new Error('Failed to read blob data URL'));
        reader.readAsDataURL(blob);
      });
    }

    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onloadend = () => {
        const res = reader.result as unknown;
        if (res instanceof ArrayBuffer) {
          resolve(cloneToOwnUint8Array(res));
          return;
        }
        if (res && typeof (res as ArrayBuffer).byteLength === 'number') {
          resolve(cloneToOwnUint8Array(res as ArrayBuffer));
          return;
        }
        resolve(new Uint8Array(0));
      };
      reader.onerror = () => reject(reader.error || new Error('Failed to read blob bytes'));
      reader.readAsArrayBuffer(blob);
    });
  }
  return blob.arrayBuffer().then((buf) => cloneToOwnUint8Array(buf));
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
 * Uses OffscreenCanvas when available for lower DOM overhead, with HTMLCanvasElement fallback.
 */
export const convertStaticBlob = async (
  blob: Blob,
  format: 'png' | 'jpeg',
  quality = 0.92
): Promise<Blob> => {
  const targetMime = format === 'jpeg' ? 'image/jpeg' : 'image/png';
  const drawable = await loadDrawableFromBlob(blob);

  try {
    if (typeof OffscreenCanvas !== 'undefined') {
      const offscreen = new OffscreenCanvas(drawable.width, drawable.height);
      const offCtx = offscreen.getContext('2d');
      if (offCtx) {
        try {
          if (format === 'jpeg') {
            offCtx.fillStyle = '#FFFFFF';
            offCtx.fillRect(0, 0, offscreen.width, offscreen.height);
          }
          offCtx.drawImage(drawable.source, 0, 0);
          return await offscreen.convertToBlob({
            type: targetMime,
            quality: format === 'jpeg' ? quality : undefined,
          });
        } finally {
          offscreen.width = 0;
          offscreen.height = 0;
        }
      }
    }

    const canvas = document.createElement('canvas');
    canvas.width = drawable.width;
    canvas.height = drawable.height;
    try {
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
      canvas.width = 0;
      canvas.height = 0;
    }
  } finally {
    drawable.cleanup();
  }
};

const createMainThreadCanvas = (width: number, height: number): HTMLCanvasElement => {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas;
};

/**
 * Main-thread strictly single-pass animated WebP -> GIF89a encoder returning raw Uint8Array bytes.
 */
export const convertAnimatedWebpToGifBytes = async (
  blob: Blob,
  options?: GifConversionOptions
): Promise<Uint8Array | null> => {
  if (options?.shouldCancel?.()) return null;
  const bytes = await readBlobBytes(blob);
  if (options?.shouldCancel?.()) return null;
  return encodeAnimatedWebpBytesToGif(bytes, createMainThreadCanvas, {
    shouldCancel: options?.shouldCancel,
    yieldToMain: true,
  });
};

export const bytesToBlob = (bytes: Uint8Array, mime: string): Blob => {
  const buf =
    bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength
      ? (bytes.buffer as ArrayBuffer)
      : (bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);
  return new Blob([buf], { type: mime });
};

/**
 * Converts an animated WebP into an animated GIF89a Blob.
 */
export const convertAnimatedWebpToGif = async (
  blob: Blob,
  options?: GifConversionOptions
): Promise<Blob> => {
  const gifBytes = await convertAnimatedWebpToGifBytes(blob, options);
  if (!gifBytes) {
    throw new Error('GIF conversion cancelled');
  }
  return bytesToBlob(gifBytes, 'image/gif');
};

/**
 * Main-thread animated WebP / GIF -> H.264 MP4 encoder returning raw Uint8Array bytes.
 */
export const convertAnimatedStickerToMp4Bytes = async (
  blob: Blob,
  options?: Mp4ConversionOptions
): Promise<Uint8Array | null> => {
  if (options?.shouldCancel?.()) return null;
  const bytes = await readBlobBytes(blob);
  if (options?.shouldCancel?.()) return null;
  return encodeAnimatedStickerBytesToMp4(bytes, createMainThreadCanvas, {
    shouldCancel: options?.shouldCancel,
    yieldToMain: true,
  });
};

/**
 * Converts an animated WebP / GIF into an H.264 MP4 Blob (black background for transparency).
 */
export const convertAnimatedStickerToMp4 = async (
  blob: Blob,
  options?: Mp4ConversionOptions
): Promise<Blob> => {
  const mp4Bytes = await convertAnimatedStickerToMp4Bytes(blob, options);
  if (!mp4Bytes) {
    throw new Error('MP4 conversion cancelled');
  }
  return bytesToBlob(mp4Bytes, 'video/mp4');
};

export interface ConvertedStickerResult {
  blob: Blob;
  bytes?: Uint8Array;
  ext: string;
}

/**
 * Converts a sticker blob according to user's static/animated format selection.
 * Fast-paths when both formats are 'original' with zero overhead.
 * Returns direct `bytes` when available so ZIP packaging avoids Base64/Blob round-trips.
 * Gracefully falls back to the original blob if conversion fails in older runtimes.
 */
export const convertStickerBlob = async (
  blob: Blob,
  origExt: string,
  config: DownloadFormatConfig,
  options?: GifConversionOptions
): Promise<ConvertedStickerResult> => {
  if (config.staticFormat === 'original' && config.animatedFormat === 'original') {
    return { blob, ext: origExt };
  }

  const animated = await isAnimatedStickerBlob(blob, origExt);

  if (animated) {
    if (config.animatedFormat === 'gif' && origExt !== 'gif') {
      try {
        const gifBytes = await convertAnimatedWebpToGifBytes(blob, options);
        if (!gifBytes) {
          return { blob, ext: origExt };
        }
        return {
          blob: bytesToBlob(gifBytes, 'image/gif'),
          bytes: gifBytes,
          ext: 'gif',
        };
      } catch (err) {
        console.warn('[Sticky] Animated WebP -> GIF conversion failed, keeping original:', err);
        return { blob, ext: origExt };
      }
    }
    if (config.animatedFormat === 'mp4' && origExt !== 'mp4') {
      try {
        const mp4Bytes = await convertAnimatedStickerToMp4Bytes(blob, options);
        if (!mp4Bytes) {
          return { blob, ext: origExt };
        }
        return {
          blob: bytesToBlob(mp4Bytes, 'video/mp4'),
          bytes: mp4Bytes,
          ext: 'mp4',
        };
      } catch (err) {
        console.warn('[Sticky] Animated -> MP4 conversion failed, keeping original:', err);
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
