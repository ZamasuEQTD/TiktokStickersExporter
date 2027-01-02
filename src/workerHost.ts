import { base64ToBytes, bytesToBase64 } from './content/gifEncodeCore';

/**
 * Extension-origin iframe host that manages a multi-core Dedicated Web Worker pool
 * (`gifWorker.js`) immune to host-page Content Security Policy restrictions.
 */

interface HostInitMessage {
  type: 'init';
  poolSize: number;
  maxGifConcurrency: number;
  useBase64Transport?: boolean;
}

interface HostJobMessage {
  type: 'job';
  id: number;
  kind: 'gif' | 'mp4' | 'static' | 'videoClipGif' | 'videoClipWebm';
  buffer?: ArrayBuffer;
  base64?: string;
  mimeIn?: string;
  targetFormat?: 'png' | 'jpeg';
  quality?: number;
  startSec?: number;
  endSec?: number;
  segments?: Array<{ start: number; end: number }> | null;
  fps?: number;
  includeAudio?: boolean;
  audioPcmBuffer?: ArrayBuffer;
  audioPcmBase64?: string;
  audioChannels?: number;
  audioFrames?: number;
  maxShortSide?: number | null;
  allowUpscale?: boolean;
  fitSquare?: boolean;
  crop?: { x: number; y: number; w: number; h: number } | null;
}

interface HostDisposeMessage {
  type: 'dispose';
}

type IncomingHostMessage = HostInitMessage | HostJobMessage | HostDisposeMessage;

interface WorkerSlot {
  worker: Worker;
  busy: boolean;
  currentJobId: number | null;
  currentKind: 'gif' | 'mp4' | 'static' | 'videoClipGif' | 'videoClipWebm' | null;
}

const isAllowedParentOrigin = (origin: string): boolean => {
  try {
    const url = new URL(origin);
    if (url.protocol !== 'https:') return false;
    return url.hostname === 'tiktok.com' || url.hostname.endsWith('.tiktok.com');
  } catch {
    return false;
  }
};

let parentOrigin = '';
let workers: WorkerSlot[] = [];
let maxGifConcurrency = 4;
let maxMp4Concurrency = 2;
let activeGifCount = 0;
let activeMp4Count = 0;
let useBase64Transport = false;
const pendingQueue: HostJobMessage[] = [];

const postToParent = (payload: unknown, transfer?: Transferable[]) => {
  if (!parentOrigin || !window.parent || window.parent === window) return;
  try {
    if (transfer && transfer.length > 0) {
      window.parent.postMessage(payload, parentOrigin, transfer);
    } else {
      window.parent.postMessage(payload, parentOrigin);
    }
  } catch {
    window.parent.postMessage(payload, parentOrigin);
  }
};

const disposeWorkers = () => {
  while (pendingQueue.length > 0) {
    const dropped = pendingQueue.shift()!;
    postToParent({ type: 'result', id: dropped.id, ok: false, error: 'Pool disposed' });
  }
  for (const slot of workers) {
    slot.worker.terminate();
  }
  workers = [];
  activeGifCount = 0;
  activeMp4Count = 0;
};

const releaseSlotKind = (kind: WorkerSlot['currentKind']) => {
  if (kind === 'gif') {
    activeGifCount = Math.max(0, activeGifCount - 1);
  } else if (kind === 'mp4') {
    activeMp4Count = Math.max(0, activeMp4Count - 1);
  }
};

const pumpQueue = () => {
  if (pendingQueue.length === 0) return;

  for (const slot of workers) {
    if (slot.busy) continue;

    // Pick next eligible job (respecting animated concurrency limits so static jobs never block behind GIF/MP4)
    const nextIdx = pendingQueue.findIndex(
      (job) =>
        (job.kind !== 'gif' || activeGifCount < maxGifConcurrency) &&
        (job.kind !== 'mp4' || activeMp4Count < maxMp4Concurrency)
    );
    if (nextIdx === -1) break;

    const job = pendingQueue.splice(nextIdx, 1)[0];
    slot.busy = true;
    slot.currentJobId = job.id;
    slot.currentKind = job.kind;
    if (job.kind === 'gif') {
      activeGifCount++;
    } else if (job.kind === 'mp4') {
      activeMp4Count++;
    }

    try {
      let workerBuf: ArrayBuffer;
      if (job.buffer) {
        workerBuf = job.buffer;
      } else if (job.base64) {
        const decoded = base64ToBytes(job.base64);
        workerBuf = decoded.buffer as ArrayBuffer;
      } else {
        throw new Error('Missing input payload');
      }

      let audioPcmBuf: ArrayBuffer | undefined;
      if (job.audioPcmBuffer) {
        audioPcmBuf = job.audioPcmBuffer;
      } else if (job.audioPcmBase64) {
        const decodedAudio = base64ToBytes(job.audioPcmBase64);
        audioPcmBuf = decodedAudio.buffer as ArrayBuffer;
      }

      const transfers: Transferable[] = [workerBuf];
      if (audioPcmBuf) transfers.push(audioPcmBuf);

      slot.worker.postMessage(
        {
          id: job.id,
          kind: job.kind,
          buffer: workerBuf,
          mimeIn: job.mimeIn,
          targetFormat: job.targetFormat,
          quality: job.quality,
          startSec: job.startSec,
          endSec: job.endSec,
          segments: job.segments ?? null,
          fps: job.fps,
          includeAudio: job.includeAudio,
          audioPcmBuffer: audioPcmBuf,
          audioChannels: job.audioChannels,
          audioFrames: job.audioFrames,
          maxShortSide: job.maxShortSide,
          allowUpscale: Boolean(job.allowUpscale),
          fitSquare: Boolean(job.fitSquare),
          crop: job.crop ?? null,
        },
        transfers
      );
    } catch (err: unknown) {
      slot.busy = false;
      slot.currentJobId = null;
      releaseSlotKind(slot.currentKind);
      slot.currentKind = null;
      const message = err instanceof Error ? err.message : String(err);
      postToParent({ type: 'result', id: job.id, ok: false, error: message });
    }
  }
};

const initPool = (requestedSize: number, requestedMaxGif: number, base64Mode = false) => {
  disposeWorkers();
  useBase64Transport = Boolean(base64Mode);
  const safeSize = Math.max(1, Math.min(8, Math.floor(requestedSize || 2)));
  maxGifConcurrency = Math.max(1, Math.min(safeSize, Math.floor(requestedMaxGif || safeSize)));
  maxMp4Concurrency = Math.max(1, Math.min(2, maxGifConcurrency));

  const workerUrl = new URL('gifWorker.js', window.location.href).href;

  for (let i = 0; i < safeSize; i++) {
    const worker = new Worker(workerUrl);
    const slot: WorkerSlot = {
      worker,
      busy: false,
      currentJobId: null,
      currentKind: null,
    };

    worker.onmessage = (
      ev: MessageEvent<{
        type?: 'progress';
        id: number;
        ok?: boolean;
        ratio?: number;
        buffer?: ArrayBuffer;
        ext?: string;
        error?: string;
      }>
    ) => {
      const res = ev.data;
      if (res?.type === 'progress') {
        postToParent({ type: 'progress', id: res.id, ratio: res.ratio ?? 0 });
        return;
      }

      slot.busy = false;
      slot.currentJobId = null;
      releaseSlotKind(slot.currentKind);
      slot.currentKind = null;

      if (res && res.ok && res.buffer) {
        if (useBase64Transport) {
          postToParent({
            type: 'result',
            id: res.id,
            ok: true,
            base64: bytesToBase64(new Uint8Array(res.buffer)),
            ext: res.ext,
          });
        } else {
          postToParent(
            { type: 'result', id: res.id, ok: true, buffer: res.buffer, ext: res.ext },
            [res.buffer]
          );
        }
      } else {
        postToParent({
          type: 'result',
          id: res?.id ?? -1,
          ok: false,
          error: res?.error || 'Worker conversion failed',
        });
      }
      pumpQueue();
    };

    worker.onerror = (err) => {
      const failedId = slot.currentJobId;
      slot.busy = false;
      slot.currentJobId = null;
      releaseSlotKind(slot.currentKind);
      slot.currentKind = null;
      if (failedId !== null) {
        postToParent({
          type: 'result',
          id: failedId,
          ok: false,
          error: err.message || 'Worker runtime error',
        });
      }
      pumpQueue();
    };

    workers.push(slot);
  }

  postToParent({ type: 'ready', poolSize: workers.length, maxGifConcurrency });
};

window.addEventListener('message', (event: MessageEvent<IncomingHostMessage>) => {
  if (!isAllowedParentOrigin(event.origin)) return;
  const data = event.data;
  if (!data || typeof data.type !== 'string') return;

  parentOrigin = event.origin;

  if (data.type === 'init') {
    initPool(data.poolSize, data.maxGifConcurrency, data.useBase64Transport);
  } else if (data.type === 'job') {
    pendingQueue.push(data);
    pumpQueue();
  } else if (data.type === 'dispose') {
    disposeWorkers();
  }
});

// Signal parent immediately on load so handshake completes in <10ms
if (window.parent && window.parent !== window) {
  window.parent.postMessage({ type: 'host-loaded' }, '*');
}
