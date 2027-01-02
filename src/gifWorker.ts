import { encodeAnimatedWebpBytesToGif, getImageDecoderCtor } from './content/gifEncodeCore';
import {
  encodeAnimatedStickerBytesToMp4,
  hasWebCodecsMp4Apis,
} from './content/mp4EncodeCore';
import {
  tryEncodeVideoRangeToGifBytesWebCodecs,
  tryEncodeVideoRangeToWebmBytesWebCodecs,
  type NormalizedCropRect,
} from './content/webCodecsClipExport';

interface GifWorkerJob {
  id: number;
  kind: 'gif' | 'mp4' | 'static' | 'videoClipGif' | 'videoClipWebm';
  buffer: ArrayBuffer;
  mimeIn?: string;
  targetFormat?: 'png' | 'jpeg';
  quality?: number;
  startSec?: number;
  endSec?: number;
  segments?: Array<{ start: number; end: number }> | null;
  fps?: number;
  includeAudio?: boolean;
  audioPcmBuffer?: ArrayBuffer;
  audioChannels?: number;
  audioFrames?: number;
  maxShortSide?: number | null;
  allowUpscale?: boolean;
  fitSquare?: boolean;
  crop?: NormalizedCropRect | null;
}

interface WorkerScopeLike {
  onmessage: ((ev: MessageEvent<GifWorkerJob>) => void) | null;
  postMessage(message: unknown, transfer?: Transferable[]): void;
}

const workerSelf = self as unknown as WorkerScopeLike;

const convertStaticInWorker = async (
  buffer: ArrayBuffer,
  mimeIn: string,
  format: 'png' | 'jpeg',
  quality = 0.92
): Promise<ArrayBuffer> => {
  if (typeof OffscreenCanvas === 'undefined' || typeof createImageBitmap !== 'function') {
    throw new Error('OffscreenCanvas/createImageBitmap unavailable in worker');
  }
  const srcBlob = new Blob([buffer], { type: mimeIn });
  const bitmap = await createImageBitmap(srcBlob);
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
  try {
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Failed to initialize 2D OffscreenCanvas context');
    }
    if (format === 'jpeg') {
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
    }
    ctx.drawImage(bitmap, 0, 0);
    const targetMime = format === 'jpeg' ? 'image/jpeg' : 'image/png';
    const outBlob = await canvas.convertToBlob({
      type: targetMime,
      quality: format === 'jpeg' ? quality : undefined,
    });
    return await outBlob.arrayBuffer();
  } finally {
    bitmap.close();
    canvas.width = 0;
    canvas.height = 0;
  }
};

workerSelf.onmessage = async (event: MessageEvent<GifWorkerJob>) => {
  const job = event.data;
  if (!job || typeof job.id !== 'number') return;

  try {
    if (job.kind === 'gif') {
      if (typeof OffscreenCanvas === 'undefined' || !getImageDecoderCtor()) {
        throw new Error('ImageDecoder/OffscreenCanvas unavailable in worker');
      }
      const inBytes = new Uint8Array(job.buffer);
      const gifBytes = await encodeAnimatedWebpBytesToGif(
        inBytes,
        (w, h) => new OffscreenCanvas(w, h),
        { yieldToMain: false }
      );
      if (!gifBytes) {
        workerSelf.postMessage({ id: job.id, ok: false, error: 'GIF encoding aborted' });
        return;
      }
      const outBuf =
        gifBytes.byteOffset === 0 && gifBytes.byteLength === gifBytes.buffer.byteLength
          ? (gifBytes.buffer as ArrayBuffer)
          : (gifBytes.buffer.slice(
              gifBytes.byteOffset,
              gifBytes.byteOffset + gifBytes.byteLength
            ) as ArrayBuffer);
      workerSelf.postMessage({ id: job.id, ok: true, buffer: outBuf, ext: 'gif' }, [outBuf]);
      return;
    }

    if (job.kind === 'mp4') {
      if (typeof OffscreenCanvas === 'undefined' || !hasWebCodecsMp4Apis()) {
        throw new Error('ImageDecoder/VideoEncoder/OffscreenCanvas unavailable in worker');
      }
      const inBytes = new Uint8Array(job.buffer);
      const mp4Bytes = await encodeAnimatedStickerBytesToMp4(
        inBytes,
        (w, h) => new OffscreenCanvas(w, h),
        { yieldToMain: false }
      );
      if (!mp4Bytes) {
        workerSelf.postMessage({ id: job.id, ok: false, error: 'MP4 encoding aborted' });
        return;
      }
      const outBuf =
        mp4Bytes.byteOffset === 0 && mp4Bytes.byteLength === mp4Bytes.buffer.byteLength
          ? (mp4Bytes.buffer as ArrayBuffer)
          : (mp4Bytes.buffer.slice(
              mp4Bytes.byteOffset,
              mp4Bytes.byteOffset + mp4Bytes.byteLength
            ) as ArrayBuffer);
      workerSelf.postMessage({ id: job.id, ok: true, buffer: outBuf, ext: 'mp4' }, [outBuf]);
      return;
    }

    if (job.kind === 'videoClipGif') {
      if (typeof OffscreenCanvas === 'undefined') {
        throw new Error('OffscreenCanvas unavailable in worker');
      }
      const inBytes = new Uint8Array(job.buffer);
      let lastReportedRatio = -1;
      const gifBytes = await tryEncodeVideoRangeToGifBytesWebCodecs(inBytes, {
        startSec: job.startSec ?? 0,
        endSec: job.endSec ?? 10,
        segments: job.segments ?? null,
        includeAudio: false,
        fps: job.fps,
        maxShortSide: job.maxShortSide ?? null,
        allowUpscale: Boolean(job.allowUpscale),
        fitSquare: Boolean(job.fitSquare),
        crop: job.crop ?? null,
        createCanvas: (w, h) => new OffscreenCanvas(w, h),
        yieldToMain: false,
        onProgress: (ratio: number) => {
          if (ratio - lastReportedRatio >= 0.02 || ratio >= 1) {
            lastReportedRatio = ratio;
            workerSelf.postMessage({ type: 'progress', id: job.id, ratio });
          }
        },
      });
      if (!gifBytes) {
        workerSelf.postMessage({ id: job.id, ok: false, error: 'WebCodecs GIF unsupported in worker' });
        return;
      }
      const outBuf =
        gifBytes.byteOffset === 0 && gifBytes.byteLength === gifBytes.buffer.byteLength
          ? (gifBytes.buffer as ArrayBuffer)
          : (gifBytes.buffer.slice(
              gifBytes.byteOffset,
              gifBytes.byteOffset + gifBytes.byteLength
            ) as ArrayBuffer);
      workerSelf.postMessage({ id: job.id, ok: true, buffer: outBuf, ext: 'gif' }, [outBuf]);
      return;
    }

    if (job.kind === 'videoClipWebm') {
      if (typeof OffscreenCanvas === 'undefined') {
        throw new Error('OffscreenCanvas unavailable in worker');
      }
      const inBytes = new Uint8Array(job.buffer);
      let predecodedAudio: {
        planar: Float32Array;
        numberOfChannels: number;
        numberOfFrames: number;
      } | null = null;
      if (
        job.includeAudio &&
        job.audioPcmBuffer &&
        job.audioChannels &&
        job.audioFrames
      ) {
        predecodedAudio = {
          planar: new Float32Array(job.audioPcmBuffer),
          numberOfChannels: job.audioChannels,
          numberOfFrames: job.audioFrames,
        };
      }
      let lastReportedRatio = -1;
      const webmBytes = await tryEncodeVideoRangeToWebmBytesWebCodecs(inBytes, {
        startSec: job.startSec ?? 0,
        endSec: job.endSec ?? 10,
        segments: job.segments ?? null,
        includeAudio: Boolean(job.includeAudio && predecodedAudio),
        predecodedAudio,
        maxShortSide: job.maxShortSide ?? null,
        allowUpscale: Boolean(job.allowUpscale),
        fitSquare: Boolean(job.fitSquare),
        crop: job.crop ?? null,
        createCanvas: (w, h) => new OffscreenCanvas(w, h),
        yieldToMain: false,
        onProgress: (ratio: number) => {
          if (ratio - lastReportedRatio >= 0.02 || ratio >= 1) {
            lastReportedRatio = ratio;
            workerSelf.postMessage({ type: 'progress', id: job.id, ratio });
          }
        },
      });
      if (!webmBytes) {
        workerSelf.postMessage({
          id: job.id,
          ok: false,
          error: 'WebCodecs WebM unsupported in worker',
        });
        return;
      }
      const outBuf =
        webmBytes.byteOffset === 0 && webmBytes.byteLength === webmBytes.buffer.byteLength
          ? (webmBytes.buffer as ArrayBuffer)
          : (webmBytes.buffer.slice(
              webmBytes.byteOffset,
              webmBytes.byteOffset + webmBytes.byteLength
            ) as ArrayBuffer);
      workerSelf.postMessage({ id: job.id, ok: true, buffer: outBuf, ext: 'webm' }, [outBuf]);
      return;
    }

    if (job.kind === 'static') {
      const format = job.targetFormat === 'jpeg' ? 'jpeg' : 'png';
      const outBuf = await convertStaticInWorker(
        job.buffer,
        job.mimeIn || 'image/webp',
        format,
        job.quality ?? 0.92
      );
      workerSelf.postMessage(
        { id: job.id, ok: true, buffer: outBuf, ext: format === 'jpeg' ? 'jpg' : 'png' },
        [outBuf]
      );
      return;
    }

    workerSelf.postMessage({ id: job.id, ok: false, error: 'Unknown job kind' });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    workerSelf.postMessage({ id: job.id, ok: false, error: message });
  }
};
