import { encodeAnimatedWebpBytesToGif, getImageDecoderCtor } from './content/gifEncodeCore';

interface GifWorkerJob {
  id: number;
  kind: 'gif' | 'static';
  buffer: ArrayBuffer;
  mimeIn?: string;
  targetFormat?: 'png' | 'jpeg';
  quality?: number;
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
