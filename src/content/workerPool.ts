import browser from 'webextension-polyfill';
import { isMobileDevice } from './device';
import {
  base64ToBytes,
  bytesToBase64,
  cloneToOwnUint8Array,
  isFirefoxContentSandbox,
} from './gifEncodeCore';

export interface WorkerConversionResult {
  bytes: Uint8Array;
  ext: string;
}

interface PendingJobResolver {
  resolve: (res: WorkerConversionResult | null) => void;
  onProgress?: (ratio: number) => void;
}

interface HostResponseMessage {
  type: 'host-loaded' | 'ready' | 'result' | 'progress';
  id?: number;
  ok?: boolean;
  ratio?: number;
  buffer?: ArrayBuffer;
  base64?: string;
  ext?: string;
  error?: string;
  poolSize?: number;
}

/**
 * Client for the extension-origin multi-core Web Worker pool (`workerHost.html` + `gifWorker.js`).
 * Runs GIF & static PNG/JPG encoding across multiple real CPU threads with zero-copy Transferables,
 * immune to TikTok CSP, and falls back cleanly to main-thread encoding if unavailable.
 */
export class ExtensionWorkerPool {
  private iframe: HTMLIFrameElement | null = null;
  private hostOrigin = '';
  private ready = false;
  private disposed = false;
  private nextJobId = 1;
  private readonly pending = new Map<number, PendingJobResolver>();
  private readonly poolSize: number;
  private readonly maxGifConcurrency: number;
  private readonly useBase64Transport: boolean;
  private readyPromise: Promise<boolean> | null = null;
  private onMessageBound: ((ev: MessageEvent<HostResponseMessage>) => void) | null = null;

  constructor() {
    const mobile = isMobileDevice();
    const cores =
      typeof navigator !== 'undefined' && typeof navigator.hardwareConcurrency === 'number'
        ? navigator.hardwareConcurrency
        : 4;
    // Desktop: up to 6 real parallel CPU threads for both GIF and static PNG/JPG.
    // Mobile: 2 parallel threads for static PNG/JPG, strictly 1 active GIF ImageDecoder off main thread.
    this.poolSize = mobile ? Math.min(2, Math.max(1, cores)) : Math.min(6, Math.max(2, cores - 1));
    this.maxGifConcurrency = mobile ? 1 : this.poolSize;
    // On Firefox content-script sandboxes, use primitive Base64 strings across the cross-process
    // iframe boundary to completely avoid cross-compartment Xray ArrayBuffers / Fission Transferable crashes.
    this.useBase64Transport = isFirefoxContentSandbox();
  }

  public getPoolSize(): number {
    return this.poolSize;
  }

  public init(): Promise<boolean> {
    if (this.disposed) return Promise.resolve(false);
    if (this.readyPromise) return this.readyPromise;

    this.readyPromise = new Promise<boolean>((resolve) => {
      if (
        typeof document === 'undefined' ||
        !document.body ||
        typeof browser?.runtime?.getURL !== 'function'
      ) {
        resolve(false);
        return;
      }

      let hostUrl: string;
      try {
        hostUrl = browser.runtime.getURL('workerHost.html');
        this.hostOrigin = new URL(hostUrl).origin;
      } catch {
        resolve(false);
        return;
      }

      let settled = false;
      const finishInit = (ok: boolean) => {
        if (settled) return;
        settled = true;
        clearTimeout(timeoutId);
        this.ready = ok;
        if (!ok) {
          this.dispose();
        }
        resolve(ok);
      };

      const timeoutId = setTimeout(() => finishInit(false), 1800);

      const postToHost = (payload: unknown, transfer?: Transferable[]) => {
        const win = this.iframe?.contentWindow;
        if (!win) return;
        try {
          if (transfer && transfer.length > 0) {
            win.postMessage(payload, this.hostOrigin, transfer);
          } else {
            win.postMessage(payload, this.hostOrigin);
          }
        } catch {
          win.postMessage(payload, this.hostOrigin);
        }
      };

      this.onMessageBound = (event: MessageEvent<HostResponseMessage>) => {
        if (event.origin !== this.hostOrigin) return;
        const msg = event.data;
        if (!msg || typeof msg.type !== 'string') return;

        if (msg.type === 'host-loaded') {
          postToHost({
            type: 'init',
            poolSize: this.poolSize,
            maxGifConcurrency: this.maxGifConcurrency,
            useBase64Transport: this.useBase64Transport,
          });
        } else if (msg.type === 'ready') {
          finishInit(true);
        } else if (msg.type === 'progress' && typeof msg.id === 'number') {
          const entry = this.pending.get(msg.id);
          if (entry?.onProgress && typeof msg.ratio === 'number') {
            entry.onProgress(msg.ratio);
          }
        } else if (msg.type === 'result' && typeof msg.id === 'number') {
          const entry = this.pending.get(msg.id);
          if (!entry) return;
          this.pending.delete(msg.id);
          if (msg.ok && msg.ext && (msg.base64 || msg.buffer)) {
            const bytes = msg.base64
              ? base64ToBytes(msg.base64)
              : cloneToOwnUint8Array(msg.buffer!);
            entry.resolve({ bytes, ext: msg.ext });
          } else {
            entry.resolve(null);
          }
        }
      };

      window.addEventListener('message', this.onMessageBound);

      const iframe = document.createElement('iframe');
      iframe.src = hostUrl;
      iframe.style.position = 'fixed';
      iframe.style.width = '0';
      iframe.style.height = '0';
      iframe.style.border = '0';
      iframe.style.opacity = '0';
      iframe.style.pointerEvents = 'none';
      iframe.setAttribute('aria-hidden', 'true');
      iframe.onerror = () => finishInit(false);

      this.iframe = iframe;
      document.body.appendChild(iframe);
    });

    return this.readyPromise;
  }

  public async convertGif(rawBytes: Uint8Array): Promise<WorkerConversionResult | null> {
    if (!this.ready || this.disposed || !this.iframe?.contentWindow) return null;
    if (this.useBase64Transport) {
      return this.dispatchJob({ type: 'job', kind: 'gif', base64: bytesToBase64(rawBytes) });
    }
    const transferBuf = rawBytes.buffer.slice(
      rawBytes.byteOffset,
      rawBytes.byteOffset + rawBytes.byteLength
    ) as ArrayBuffer;
    return this.dispatchJob({ type: 'job', kind: 'gif', buffer: transferBuf }, transferBuf);
  }

  public async convertMp4(rawBytes: Uint8Array): Promise<WorkerConversionResult | null> {
    if (!this.ready || this.disposed || !this.iframe?.contentWindow) return null;
    if (this.useBase64Transport) {
      return this.dispatchJob({ type: 'job', kind: 'mp4', base64: bytesToBase64(rawBytes) });
    }
    const transferBuf = rawBytes.buffer.slice(
      rawBytes.byteOffset,
      rawBytes.byteOffset + rawBytes.byteLength
    ) as ArrayBuffer;
    return this.dispatchJob({ type: 'job', kind: 'mp4', buffer: transferBuf }, transferBuf);
  }

  public async convertStatic(
    rawBytes: Uint8Array,
    origExt: string,
    targetFormat: 'png' | 'jpeg',
    quality = 0.92
  ): Promise<WorkerConversionResult | null> {
    if (!this.ready || this.disposed || !this.iframe?.contentWindow) return null;
    const mimeIn =
      origExt === 'png'
        ? 'image/png'
        : origExt === 'jpg' || origExt === 'jpeg'
          ? 'image/jpeg'
          : 'image/webp';
    if (this.useBase64Transport) {
      return this.dispatchJob({
        type: 'job',
        kind: 'static',
        base64: bytesToBase64(rawBytes),
        mimeIn,
        targetFormat,
        quality,
      });
    }
    const transferBuf = rawBytes.buffer.slice(
      rawBytes.byteOffset,
      rawBytes.byteOffset + rawBytes.byteLength
    ) as ArrayBuffer;
    return this.dispatchJob(
      {
        type: 'job',
        kind: 'static',
        buffer: transferBuf,
        mimeIn,
        targetFormat,
        quality,
      },
      transferBuf
    );
  }

  public async convertVideoClipGif(
    mp4Bytes: Uint8Array,
    opts: {
      startSec: number;
      endSec: number;
      segments?: Array<{ start: number; end: number }> | null;
      fps?: number;
      maxShortSide?: number | null;
      allowUpscale?: boolean;
      fitSquare?: boolean;
      crop?: { x: number; y: number; w: number; h: number } | null;
      onProgress?: (ratio: number) => void;
    }
  ): Promise<WorkerConversionResult | null> {
    if (!this.ready || this.disposed || !this.iframe?.contentWindow) return null;
    if (this.useBase64Transport) {
      return this.dispatchJob(
        {
          type: 'job',
          kind: 'videoClipGif',
          base64: bytesToBase64(mp4Bytes),
          startSec: opts.startSec,
          endSec: opts.endSec,
          segments: opts.segments ?? null,
          fps: opts.fps,
          maxShortSide: opts.maxShortSide ?? null,
          allowUpscale: Boolean(opts.allowUpscale),
          fitSquare: Boolean(opts.fitSquare),
          crop: opts.crop ?? null,
        },
        undefined,
        opts.onProgress
      );
    }
    const transferBuf = mp4Bytes.buffer.slice(
      mp4Bytes.byteOffset,
      mp4Bytes.byteOffset + mp4Bytes.byteLength
    ) as ArrayBuffer;
    return this.dispatchJob(
      {
        type: 'job',
        kind: 'videoClipGif',
        buffer: transferBuf,
        startSec: opts.startSec,
        endSec: opts.endSec,
        segments: opts.segments ?? null,
        fps: opts.fps,
        maxShortSide: opts.maxShortSide ?? null,
        allowUpscale: Boolean(opts.allowUpscale),
        fitSquare: Boolean(opts.fitSquare),
        crop: opts.crop ?? null,
      },
      transferBuf,
      opts.onProgress
    );
  }

  public async encodeVideoClipToWebm(
    mp4Bytes: Uint8Array,
    opts: {
      startSec: number;
      endSec: number;
      segments?: Array<{ start: number; end: number }> | null;
      includeAudio: boolean;
      audioPcm?: { planar: Float32Array; numberOfChannels: number; numberOfFrames: number } | null;
      maxShortSide?: number | null;
      allowUpscale?: boolean;
      fitSquare?: boolean;
      crop?: { x: number; y: number; w: number; h: number } | null;
      onProgress?: (ratio: number) => void;
    }
  ): Promise<WorkerConversionResult | null> {
    if (!this.ready || this.disposed || !this.iframe?.contentWindow) return null;
    const pcm = opts.includeAudio && opts.audioPcm ? opts.audioPcm : null;
    if (this.useBase64Transport) {
      const pcmBytes = pcm
        ? new Uint8Array(pcm.planar.buffer, pcm.planar.byteOffset, pcm.planar.byteLength)
        : null;
      return this.dispatchJob(
        {
          type: 'job',
          kind: 'videoClipWebm',
          base64: bytesToBase64(mp4Bytes),
          startSec: opts.startSec,
          endSec: opts.endSec,
          segments: opts.segments ?? null,
          includeAudio: Boolean(pcm),
          audioPcmBase64: pcmBytes ? bytesToBase64(pcmBytes) : undefined,
          audioChannels: pcm?.numberOfChannels,
          audioFrames: pcm?.numberOfFrames,
          maxShortSide: opts.maxShortSide ?? null,
          allowUpscale: Boolean(opts.allowUpscale),
          fitSquare: Boolean(opts.fitSquare),
          crop: opts.crop ?? null,
        },
        undefined,
        opts.onProgress
      );
    }
    const transferBuf = mp4Bytes.buffer.slice(
      mp4Bytes.byteOffset,
      mp4Bytes.byteOffset + mp4Bytes.byteLength
    ) as ArrayBuffer;
    const pcmTransferBuf = pcm
      ? (pcm.planar.buffer.slice(
          pcm.planar.byteOffset,
          pcm.planar.byteOffset + pcm.planar.byteLength
        ) as ArrayBuffer)
      : undefined;
    return this.dispatchJob(
      {
        type: 'job',
        kind: 'videoClipWebm',
        buffer: transferBuf,
        startSec: opts.startSec,
        endSec: opts.endSec,
        segments: opts.segments ?? null,
        includeAudio: Boolean(pcm),
        audioPcmBuffer: pcmTransferBuf,
        audioChannels: pcm?.numberOfChannels,
        audioFrames: pcm?.numberOfFrames,
        maxShortSide: opts.maxShortSide ?? null,
        allowUpscale: Boolean(opts.allowUpscale),
        fitSquare: Boolean(opts.fitSquare),
        crop: opts.crop ?? null,
      },
      transferBuf,
      opts.onProgress
    );
  }

  private dispatchJob(
    payloadWithoutId: Record<string, unknown>,
    transferBuf?: ArrayBuffer,
    onProgress?: (ratio: number) => void
  ): Promise<WorkerConversionResult | null> {
    const win = this.iframe?.contentWindow;
    if (!win || this.disposed) return Promise.resolve(null);

    const id = this.nextJobId++;
    const msg = { ...payloadWithoutId, id };

    return new Promise<WorkerConversionResult | null>((resolve) => {
      this.pending.set(id, { resolve, onProgress });
      try {
        if (transferBuf) {
          win.postMessage(msg, this.hostOrigin, [transferBuf]);
        } else {
          win.postMessage(msg, this.hostOrigin);
        }
      } catch {
        try {
          win.postMessage(msg, this.hostOrigin);
        } catch {
          this.pending.delete(id);
          resolve(null);
        }
      }
    });
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.ready = false;

    for (const [, entry] of this.pending) {
      entry.resolve(null);
    }
    this.pending.clear();

    if (this.iframe?.contentWindow && this.hostOrigin) {
      try {
        this.iframe.contentWindow.postMessage({ type: 'dispose' }, this.hostOrigin);
      } catch {
        // Ignore cross-origin teardown error
      }
    }
    if (this.onMessageBound) {
      window.removeEventListener('message', this.onMessageBound);
      this.onMessageBound = null;
    }
    if (this.iframe?.parentElement) {
      this.iframe.remove();
    }
    this.iframe = null;
  }
}
