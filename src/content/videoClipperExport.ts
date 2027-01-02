import { quantize } from 'gifenc';
import { bytesToBlob } from './converter';
import { FastGifWriter, type GifRgbColor } from './gifWriter';
import { trimMp4Bytes } from './mp4Trimmer';
import type { LoadedClipVideo } from './videoSource';
import {
  computeOutputLayout,
  decodeMp4AudioSegmentAt48kHz,
  normalizeCropRect,
  normalizeTimeSegments,
  resolveCropPixelBox,
  tryExportResizedMp4WebCodecs,
  tryExportVideoRangeToGifWebCodecs,
  tryExportVideoRangeToWebmWebCodecs,
  type NormalizedCropRect,
  type TimeSegment,
} from './webCodecsClipExport';
import { ExtensionWorkerPool } from './workerPool';

export type { NormalizedCropRect };
export type ClipOutputFormat = 'mp4' | 'webm' | 'gif';
export type FrameOutputFormat = 'webp' | 'png' | 'jpg';

export interface FrameExportOptions {
  format: FrameOutputFormat;
  frameTimeSec: number;
  /** Target short-side resolution (e.g. 512, 360). Null/undefined keeps original size & aspect ratio. */
  maxShortSide?: number | null;
  /** When true (platform presets), scales up smaller crops to exact maxShortSide. */
  allowUpscale?: boolean;
  /** When true (1:1 Fit preset), pads the scaled image centered inside a square maxShortSide×maxShortSide canvas. */
  fitSquare?: boolean;
  /** Optional normalized spatial crop rectangle (0..1). Null/undefined keeps full video frame. */
  crop?: NormalizedCropRect | null;
}

export interface FrameExportResult {
  blob: Blob;
  ext: FrameOutputFormat;
  filename: string;
}

export interface ClipExportOptions {
  format: ClipOutputFormat;
  startSec: number;
  endSec: number;
  /** Optional multi-segment list to concatenate into a single sticker (skipping gaps). */
  segments?: TimeSegment[] | null;
  includeAudio: boolean;
  /** Target short-side resolution (e.g. 240, 360, 480, 720). Null/undefined keeps original resolution. */
  maxShortSide?: number | null;
  /** When true (platform presets), scales up smaller crops to exact maxShortSide. */
  allowUpscale?: boolean;
  /** When true (1:1 Fit preset), pads the scaled image centered inside a square maxShortSide×maxShortSide canvas. */
  fitSquare?: boolean;
  /** Optional normalized spatial crop rectangle (0..1). Null/undefined keeps full video frame. */
  crop?: NormalizedCropRect | null;
  /** Target GIF framerate (e.g. 8, 12, 15). */
  fps?: number;
  onProgress?: (ratio: number) => void;
  shouldCancel?: () => boolean;
}

export interface ClipExportResult {
  blob: Blob;
  ext: 'mp4' | 'webm' | 'gif';
  filename: string;
}

const DEFAULT_GIF_FPS = 12;
const GIF_MAX_FRAMES = 240;
const SEEK_TIMEOUT_MS = 4000;
const YIELD_INTERVAL_MS = 32;
const MAX_WORKER_CLIP_BYTES = 40 * 1024 * 1024; // 40 MiB cap for worker IPC

const nowMs = (): number =>
  typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();

const sanitizeFilenameToken = (value: string): string =>
  value
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32);

export const buildClipFilename = (
  videoId: string,
  author: string,
  startSec: number,
  endSec: number,
  format: ClipOutputFormat,
  includeAudio: boolean,
  maxShortSide?: number | null,
  hasCrop?: boolean
): string => {
  const safeAuthor = sanitizeFilenameToken(author);
  const safeId = sanitizeFilenameToken(videoId) || String(Date.now());
  const base = safeAuthor ? `${safeAuthor}-${safeId}` : safeId;
  const startLabel = `${Math.max(0, startSec).toFixed(1).replace(/\.0$/, '')}s`;
  const endLabel = `${Math.max(0, endSec).toFixed(1).replace(/\.0$/, '')}s`;
  const cropSuffix = hasCrop ? '-crop' : '';
  const resSuffix = maxShortSide && maxShortSide > 0 ? `-${maxShortSide}p` : '';
  const muteSuffix = format !== 'gif' && !includeAudio ? '-muted' : '';
  return `tiktok-clip-${base}-${startLabel}-${endLabel}${cropSuffix}${resSuffix}${muteSuffix}.${format}`;
};

export const buildFrameFilename = (
  videoId: string,
  author: string,
  frameTimeSec: number,
  format: FrameOutputFormat,
  maxShortSide?: number | null,
  hasCrop?: boolean
): string => {
  const safeAuthor = sanitizeFilenameToken(author);
  const safeId = sanitizeFilenameToken(videoId) || String(Date.now());
  const base = safeAuthor ? `${safeAuthor}-${safeId}` : safeId;
  const timeLabel = `${Math.max(0, frameTimeSec).toFixed(1).replace(/\.0$/, '')}s`;
  const cropSuffix = hasCrop ? '-crop' : '';
  const resSuffix = maxShortSide && maxShortSide > 0 ? `-${maxShortSide}p` : '';
  return `tiktok-sticker-${base}-${timeLabel}${cropSuffix}${resSuffix}.${format}`;
};

export const formatClipTime = (seconds: number): string => {
  const safe = Number.isFinite(seconds) && seconds > 0 ? seconds : 0;
  const mins = Math.floor(safe / 60);
  const secs = Math.floor(safe % 60);
  const tenths = Math.floor((safe - Math.floor(safe)) * 10);
  const mm = String(mins).padStart(2, '0');
  const ss = String(secs).padStart(2, '0');
  return `${mm}:${ss}.${tenths}`;
};

const waitForVideoLoadedData = (
  video: HTMLVideoElement,
  shouldCancel?: () => boolean
): Promise<void> => {
  if (video.readyState >= 2) return Promise.resolve();
  return new Promise<void>((resolve, reject) => {
    let settled = false;
    const cleanup = () => {
      clearTimeout(timer);
      video.removeEventListener('loadeddata', onReady);
      video.removeEventListener('canplay', onReady);
      video.removeEventListener('error', onError);
    };
    const onReady = () => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve();
    };
    const onError = () => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error('Failed to load video for clipping'));
    };
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      if (shouldCancel?.()) {
        reject(new Error('CLIP_CANCELLED'));
      } else if (video.readyState >= 1) {
        resolve();
      } else {
        reject(new Error('Timed out waiting for video frame'));
      }
    }, 8000);

    video.addEventListener('loadeddata', onReady);
    video.addEventListener('canplay', onReady);
    video.addEventListener('error', onError);
  });
};

const seekVideoTo = (
  video: HTMLVideoElement,
  targetTime: number,
  shouldCancel?: () => boolean
): Promise<void> => {
  const clamped = Math.max(
    0,
    Number.isFinite(video.duration) && video.duration > 0
      ? Math.min(targetTime, Math.max(0, video.duration - 0.01))
      : targetTime
  );

  if (Math.abs(video.currentTime - clamped) < 0.005 && video.readyState >= 2) {
    return Promise.resolve();
  }

  return new Promise<void>((resolve, reject) => {
    let settled = false;
    const cleanup = () => {
      clearTimeout(timer);
      video.removeEventListener('seeked', onSeeked);
      video.removeEventListener('error', onError);
    };
    const onSeeked = () => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve();
    };
    const onError = () => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error('Video seek failed'));
    };
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      if (shouldCancel?.()) {
        reject(new Error('CLIP_CANCELLED'));
      } else {
        resolve();
      }
    }, SEEK_TIMEOUT_MS);

    video.addEventListener('seeked', onSeeked, { once: true });
    video.addEventListener('error', onError, { once: true });
    video.currentTime = clamped;
  });
};

const createOffscreenVideoFromSource = async (
  loaded: LoadedClipVideo,
  shouldCancel?: () => boolean
): Promise<{ video: HTMLVideoElement; isOwned: boolean; restoreState?: () => void }> => {
  if (loaded.objectUrl) {
    const video = document.createElement('video');
    video.preload = 'auto';
    video.playsInline = true;
    video.muted = true;
    video.crossOrigin = 'anonymous';
    video.src = loaded.objectUrl;
    video.load();
    await waitForVideoLoadedData(video, shouldCancel);
    return { video, isOwned: true };
  }

  if (loaded.fallbackVideoEl) {
    const el = loaded.fallbackVideoEl;
    const prevTime = el.currentTime;
    const prevPaused = el.paused;
    const prevMuted = el.muted;
    const prevVolume = el.volume;
    const prevRate = el.playbackRate;
    el.pause();
    return {
      video: el,
      isOwned: false,
      restoreState: () => {
        try {
          el.pause();
          el.playbackRate = prevRate;
          el.muted = prevMuted;
          el.volume = prevVolume;
          el.currentTime = prevTime;
          if (!prevPaused) {
            void el.play().catch(() => undefined);
          }
        } catch {
          // Ignore restore errors
        }
      },
    };
  }

  throw new Error('No playable video source available');
};

export const pickSupportedWebmMimeType = (includeAudio: boolean): string | null => {
  if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') {
    return null;
  }
  // Prefer VP8 over VP9 in MediaRecorder fallback for much lower real-time CPU load
  const candidates = includeAudio
    ? [
        'video/webm;codecs=vp8,opus',
        'video/webm;codecs=vp9,opus',
        'video/webm;codecs=vp8',
        'video/webm;codecs=vp9',
        'video/webm',
      ]
    : ['video/webm;codecs=vp8', 'video/webm;codecs=vp9', 'video/webm'];

  for (const mime of candidates) {
    try {
      if (MediaRecorder.isTypeSupported(mime)) {
        return mime;
      }
    } catch {
      // Try next MIME
    }
  }
  return null;
};

export const isWebmExportSupported = (): boolean => {
  if (pickSupportedWebmMimeType(false) !== null) return true;
  return typeof VideoDecoder === 'function' && typeof VideoEncoder === 'function';
};

const exportVideoRangeToWebm = async (
  loaded: LoadedClipVideo,
  options: ClipExportOptions
): Promise<Blob> => {
  const { startSec, endSec, onProgress, shouldCancel } = options;
  const wantAudio = options.includeAudio && loaded.hasAudio;
  const mimeType = pickSupportedWebmMimeType(wantAudio);
  if (!mimeType) {
    throw new Error('WEBM_NOT_SUPPORTED');
  }

  const { video, isOwned, restoreState } = await createOffscreenVideoFromSource(
    loaded,
    shouldCancel
  );

  const srcW = video.videoWidth || loaded.width;
  const srcH = video.videoHeight || loaded.height;
  const cropBox = resolveCropPixelBox(srcW, srcH, options.crop);
  const layout = computeOutputLayout(
    cropBox.sw,
    cropBox.sh,
    options.maxShortSide,
    Boolean(options.allowUpscale),
    Boolean(options.fitSquare)
  );
  const { width, height, dx, dy, dw, dh, isLetterboxed } = layout;

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    if (isOwned) {
      video.src = '';
    } else {
      restoreState?.();
    }
    throw new Error('Failed to initialize 2D canvas for WebM export');
  }
  const drawCroppedVideo = () => {
    if (isLetterboxed) {
      ctx.clearRect(0, 0, width, height);
    }
    if (cropBox.isCropped) {
      ctx.drawImage(video, cropBox.sx, cropBox.sy, cropBox.sw, cropBox.sh, dx, dy, dw, dh);
    } else {
      ctx.drawImage(video, dx, dy, dw, dh);
    }
  };

  let audioCtx: AudioContext | null = null;
  let stream: MediaStream | null = null;
  let recorder: MediaRecorder | null = null;
  let rafId = 0;
  let safetyTimer: ReturnType<typeof setTimeout> | null = null;

  try {
    if (shouldCancel?.()) throw new Error('CLIP_CANCELLED');

    video.pause();
    await seekVideoTo(video, startSec, shouldCancel);
    if (shouldCancel?.()) throw new Error('CLIP_CANCELLED');

    drawCroppedVideo();

    const canvasWithCapture = canvas as HTMLCanvasElement & {
      captureStream?: (fps?: number) => MediaStream;
      mozCaptureStream?: (fps?: number) => MediaStream;
    };
    const captureFn = canvasWithCapture.captureStream || canvasWithCapture.mozCaptureStream;
    if (typeof captureFn !== 'function') {
      throw new Error('WEBM_NOT_SUPPORTED');
    }

    const canvasStream = captureFn.call(canvas, 30);
    const combinedTracks: MediaStreamTrack[] = [...canvasStream.getVideoTracks()];

    if (wantAudio && isOwned) {
      // Mount offscreen video invisibly so Firefox decodes and routes its audio graph reliably
      video.style.position = 'fixed';
      video.style.left = '-9999px';
      video.style.top = '-9999px';
      video.style.width = '1px';
      video.style.height = '1px';
      video.style.opacity = '0';
      video.style.pointerEvents = 'none';
      if (!video.isConnected && document.body) {
        document.body.appendChild(video);
      }

      video.muted = false;
      video.volume = 1;

      // In Firefox, mozCaptureStream() only exposes audio tracks once playback starts
      // (and automatically mutes speaker output). On Chrome, AudioContext captures audio silently.
      const videoWithMoz = video as HTMLVideoElement & {
        mozCaptureStream?: () => MediaStream;
      };
      let capturedAudioTracks: MediaStreamTrack[] = [];
      if (typeof videoWithMoz.mozCaptureStream === 'function') {
        try {
          await video.play();
          const mediaStream = videoWithMoz.mozCaptureStream();
          capturedAudioTracks = mediaStream.getAudioTracks();
          video.pause();
          await seekVideoTo(video, startSec, shouldCancel);
        } catch {
          capturedAudioTracks = [];
        }
      }

      if (capturedAudioTracks.length > 0) {
        for (const track of capturedAudioTracks) {
          combinedTracks.push(track);
        }
      } else {
        const AudioCtxCtor =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (AudioCtxCtor) {
          audioCtx = new AudioCtxCtor();
          if (audioCtx.state === 'suspended') {
            await audioCtx.resume().catch(() => undefined);
          }
          const sourceNode = audioCtx.createMediaElementSource(video);
          const destNode = audioCtx.createMediaStreamDestination();
          sourceNode.connect(destNode);
          for (const track of destNode.stream.getAudioTracks()) {
            combinedTracks.push(track);
          }
        }
      }
    } else {
      video.muted = true;
    }

    stream = new MediaStream(combinedTracks);
    const chunks: Blob[] = [];
    const videoBitrate = Math.max(900_000, Math.min(5_000_000, width * height * 4));

    recorder = new MediaRecorder(stream, {
      mimeType,
      videoBitsPerSecond: videoBitrate,
    });

    const recordedBlob = await new Promise<Blob>((resolve, reject) => {
      if (!recorder) {
        reject(new Error('MediaRecorder unavailable'));
        return;
      }

      let finished = false;
      const finishRecording = (cancelled: boolean) => {
        if (finished) return;
        finished = true;
        if (rafId) cancelAnimationFrame(rafId);
        if (safetyTimer) clearTimeout(safetyTimer);
        video.pause();
        if (recorder && recorder.state !== 'inactive') {
          try {
            recorder.stop();
          } catch {
            // Ignore stop error
          }
        }
        if (cancelled) {
          reject(new Error('CLIP_CANCELLED'));
        }
      };

      recorder.ondataavailable = (ev: BlobEvent) => {
        if (ev.data && ev.data.size > 0) {
          chunks.push(ev.data);
        }
      };

      recorder.onerror = () => {
        finishRecording(false);
        reject(new Error('WebM MediaRecorder error'));
      };

      recorder.onstop = () => {
        if (shouldCancel?.()) {
          reject(new Error('CLIP_CANCELLED'));
          return;
        }
        if (chunks.length === 0) {
          reject(new Error('WebM recording produced no data'));
          return;
        }
        resolve(new Blob(chunks, { type: mimeType.split(';')[0] || 'video/webm' }));
      };

      const segs = normalizeTimeSegments(startSec, endSec, options.segments);
      const totalSegDur = Math.max(
        0.1,
        segs.reduce((acc, s) => acc + Math.max(0, s.end - s.start), 0)
      );
      let segIdx = 0;
      let completedSegDur = 0;
      let jumpingSegment = false;
      const startedWallMs = nowMs();
      const renderTick = () => {
        if (finished) return;
        if (shouldCancel?.()) {
          finishRecording(true);
          return;
        }
        if (jumpingSegment) {
          rafId = requestAnimationFrame(renderTick);
          return;
        }

        const curSeg = segs[segIdx];
        drawCroppedVideo();
        const inSegElapsed = Math.max(0, video.currentTime - curSeg.start);
        const ratio = Math.min(0.99, (completedSegDur + inSegElapsed) / totalSegDur);
        onProgress?.(ratio);

        if (video.currentTime >= curSeg.end - 0.02 || video.ended) {
          if (segIdx + 1 < segs.length && !video.ended) {
            completedSegDur += Math.max(0, curSeg.end - curSeg.start);
            segIdx++;
            jumpingSegment = true;
            video.pause();
            if (recorder && recorder.state === 'recording') {
              try {
                recorder.pause();
              } catch {
                // Ignore pause unsupported
              }
            }
            void seekVideoTo(video, segs[segIdx].start, shouldCancel)
              .then(() => {
                if (finished) return;
                if (recorder && recorder.state === 'paused') {
                  try {
                    recorder.resume();
                  } catch {
                    // Ignore resume unsupported
                  }
                }
                jumpingSegment = false;
                return video.play();
              })
              .catch(() => {
                finishRecording(false);
              });
            rafId = requestAnimationFrame(renderTick);
            return;
          }
          onProgress?.(1);
          finishRecording(false);
          return;
        }

        if (nowMs() - startedWallMs > (totalSegDur + 12) * 1000) {
          finishRecording(false);
          return;
        }

        rafId = requestAnimationFrame(renderTick);
      };

      safetyTimer = setTimeout(
        () => finishRecording(false),
        Math.ceil((totalSegDur + 10) * 1000)
      );

      recorder.start(250);
      video
        .play()
        .then(() => {
          rafId = requestAnimationFrame(renderTick);
        })
        .catch((err) => {
          finishRecording(false);
          reject(err instanceof Error ? err : new Error(String(err)));
        });
    });

    return recordedBlob;
  } finally {
    if (rafId) cancelAnimationFrame(rafId);
    if (safetyTimer) clearTimeout(safetyTimer);
    if (recorder && recorder.state !== 'inactive') {
      try {
        recorder.stop();
      } catch {
        // Ignore
      }
    }
    if (stream) {
      for (const track of stream.getTracks()) {
        track.stop();
      }
    }
    if (audioCtx) {
      await audioCtx.close().catch(() => undefined);
    }
    canvas.width = 0;
    canvas.height = 0;
    if (isOwned) {
      video.pause();
      video.src = '';
      video.load();
      if (video.parentElement) {
        video.remove();
      }
    } else {
      restoreState?.();
    }
  }
};

/**
 * Shared streaming delta-rect GIF89a frame pusher used by both the fast playback-rate
 * capture and the seek fallback.
 */
const createStreamingGifEncoder = (
  width: number,
  height: number,
  palette: GifRgbColor[],
  transparentIndex: number
) => {
  const pixelCount = width * height;
  const palLen = transparentIndex;
  const palR = new Int32Array(palLen);
  const palG = new Int32Array(palLen);
  const palB = new Int32Array(palLen);
  for (let i = 0; i < palLen; i++) {
    palR[i] = palette[i][0];
    palG[i] = palette[i][1];
    palB[i] = palette[i][2];
  }

  const lut = new Int16Array(4096).fill(-1);
  let prevIdx = new Uint8Array(pixelCount);
  let currIdx = new Uint8Array(pixelCount);
  const diffBuf = new Uint8Array(pixelCount);
  const writer = new FastGifWriter(width, height, palette, 0);
  let frameCount = 0;

  return {
    getFrameCount: () => frameCount,
    pushRgba: (rgba: Uint8ClampedArray, delayMs: number): void => {
      const src32 = new Uint32Array(rgba.buffer, rgba.byteOffset, pixelCount);
      let diffMinX = width;
      let diffMinY = height;
      let diffMaxX = -1;
      let diffMaxY = -1;

      let p = 0;
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++, p++) {
          const c = src32[p];
          const r = c & 0xff;
          const g = (c >>> 8) & 0xff;
          const b = (c >>> 16) & 0xff;
          const key = ((r >> 4) << 8) | (g & 0xf0) | (b >> 4);
          let idx = lut[key];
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
          currIdx[p] = idx;
          if (frameCount > 0 && idx !== prevIdx[p]) {
            if (x < diffMinX) diffMinX = x;
            if (x > diffMaxX) diffMaxX = x;
            if (y < diffMinY) diffMinY = y;
            if (y > diffMaxY) diffMaxY = y;
          }
        }
      }

      if (frameCount === 0) {
        writer.writeFrame({
          pixels: currIdx,
          left: 0,
          top: 0,
          width,
          height,
          delayMs,
          transparent: false,
          transparentIndex,
          dispose: 1,
        });
      } else if (diffMaxX < 0) {
        diffBuf[0] = transparentIndex;
        writer.writeFrame({
          pixels: diffBuf,
          left: 0,
          top: 0,
          width: 1,
          height: 1,
          delayMs,
          transparent: true,
          transparentIndex,
          dispose: 1,
        });
      } else {
        const subW = diffMaxX - diffMinX + 1;
        const subH = diffMaxY - diffMinY + 1;
        let sp = 0;
        for (let y = diffMinY; y <= diffMaxY; y++) {
          const rowOff = y * width + diffMinX;
          for (let dx = 0; dx < subW; dx++) {
            const v = currIdx[rowOff + dx];
            diffBuf[sp++] = v === prevIdx[rowOff + dx] ? transparentIndex : v;
          }
        }
        writer.writeFrame({
          pixels: diffBuf,
          left: diffMinX,
          top: diffMinY,
          width: subW,
          height: subH,
          delayMs,
          transparent: true,
          transparentIndex,
          dispose: 1,
        });
      }

      const tmp = prevIdx;
      prevIdx = currIdx;
      currIdx = tmp;
      frameCount++;
    },
    finish: (): Uint8Array => writer.finish(),
  };
};

const sampleVideoPalette = async (
  video: HTMLVideoElement,
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  startSec: number,
  endSec: number,
  sampleCount: number,
  drawFrame: () => void,
  shouldCancel?: () => boolean,
  onProgress?: (ratio: number) => void
): Promise<{ palette: GifRgbColor[]; transparentIndex: number }> => {
  const pixelCount = width * height;
  const clipDurationSec = Math.max(0.1, endSec - startSec);
  const samplePerFrame = Math.max(1200, Math.floor(20_000 / Math.max(1, sampleCount)));
  const sampleBuf = new Uint8Array(sampleCount * samplePerFrame * 4);
  let samplePos = 0;

  for (let s = 0; s < sampleCount; s++) {
    if (shouldCancel?.()) throw new Error('CLIP_CANCELLED');
    const frac = sampleCount === 1 ? 0 : s / (sampleCount - 1);
    const t = startSec + frac * Math.max(0, clipDurationSec - 0.05);
    await seekVideoTo(video, t, shouldCancel);
    drawFrame();
    const rgba = ctx.getImageData(0, 0, width, height).data;
    const stride = Math.max(1, Math.floor(pixelCount / samplePerFrame));
    for (let p = 0; p < pixelCount && samplePos + 4 <= sampleBuf.length; p += stride) {
      const off = p * 4;
      sampleBuf[samplePos++] = rgba[off];
      sampleBuf[samplePos++] = rgba[off + 1];
      sampleBuf[samplePos++] = rgba[off + 2];
      sampleBuf[samplePos++] = 255;
    }
    onProgress?.(0.08 * ((s + 1) / sampleCount));
  }

  const quantized =
    samplePos > 0
      ? quantize(sampleBuf.slice(0, samplePos), 255, { format: 'rgb444' })
      : [[0, 0, 0]];
  const palette: GifRgbColor[] = quantized.map((c) => [c[0], c[1], c[2]] as const);
  const transparentIndex = palette.length;
  palette.push([0, 0, 0]);
  return { palette, transparentIndex };
};

type VideoWithFrameCallback = {
  requestVideoFrameCallback?: (
    cb: (now: number, metadata: { mediaTime: number }) => void
  ) => number;
  cancelVideoFrameCallback?: (handle: number) => void;
};

/**
 * Tier 1: Off-main-thread WebCodecs GIF encoding inside the extension's Dedicated Web Worker
 * (`workerHost.html` + `gifWorker.js`), completely bypassing Firefox content-script Xray wrappers.
 */
const tryExportGifInExtensionWorker = async (
  mp4Bytes: Uint8Array,
  options: ClipExportOptions
): Promise<Blob | null> => {
  let trimmed: ReturnType<typeof trimMp4Bytes>;
  try {
    trimmed = trimMp4Bytes(mp4Bytes, {
      startSec: options.startSec,
      endSec: options.endSec,
      includeAudio: false,
    });
  } catch {
    return null;
  }

  if (trimmed.bytes.byteLength === 0 || trimmed.bytes.byteLength > MAX_WORKER_CLIP_BYTES) {
    return null;
  }

  const pool = new ExtensionWorkerPool();
  let cancelPoll: ReturnType<typeof setInterval> | null = null;
  try {
    const ready = await pool.init();
    if (!ready) return null;
    if (options.shouldCancel?.()) throw new Error('CLIP_CANCELLED');

    cancelPoll = setInterval(() => {
      if (options.shouldCancel?.()) {
        pool.dispose();
      }
    }, 100);

    const res = await pool.convertVideoClipGif(trimmed.bytes, {
      startSec: trimmed.keyframePreRollSec,
      endSec: trimmed.keyframePreRollSec + trimmed.clipDurationSec,
      segments: options.segments
        ? options.segments.map((s) => ({
            start: trimmed.keyframePreRollSec + Math.max(0, s.start - options.startSec),
            end: trimmed.keyframePreRollSec + Math.max(0, s.end - options.startSec),
          }))
        : null,
      fps: options.fps,
      maxShortSide: options.maxShortSide ?? null,
      allowUpscale: Boolean(options.allowUpscale),
      fitSquare: Boolean(options.fitSquare),
      crop: options.crop ?? null,
      onProgress: options.onProgress,
    });

    if (options.shouldCancel?.()) throw new Error('CLIP_CANCELLED');
    if (!res || res.bytes.byteLength === 0) return null;
    options.onProgress?.(1);
    return bytesToBlob(res.bytes, 'image/gif');
  } catch (err) {
    if (err instanceof Error && err.message === 'CLIP_CANCELLED') {
      throw err;
    }
    return null;
  } finally {
    if (cancelPoll) clearInterval(cancelPoll);
    pool.dispose();
  }
};

/**
 * Tier 3 (Fast Fallback when WebCodecs VideoDecoder is unavailable, e.g. HEVC on Firefox Linux):
 * Single seek to `startSec` + continuous high-speed playback (`playbackRate = 4x`) capturing frames
 * via `requestVideoFrameCallback` / `requestAnimationFrame` without resetting the decoder per frame.
 */
const tryExportVideoRangeToGifPlaybackCapture = async (
  loaded: LoadedClipVideo,
  options: ClipExportOptions
): Promise<Blob | null> => {
  const { startSec, endSec, onProgress, shouldCancel } = options;
  const segs = normalizeTimeSegments(startSec, endSec, options.segments);
  const clipDurationSec = Math.max(
    0.1,
    segs.reduce((acc, s) => acc + Math.max(0, s.end - s.start), 0)
  );
  // Very short clips (< 0.8s) are faster & more accurate with direct seeks
  if (clipDurationSec < 0.8) return null;

  const { video, isOwned, restoreState } = await createOffscreenVideoFromSource(
    loaded,
    shouldCancel
  );
  const srcW = video.videoWidth || loaded.width;
  const srcH = video.videoHeight || loaded.height;
  const cropBox = resolveCropPixelBox(srcW, srcH, options.crop);
  const layout = computeOutputLayout(
    cropBox.sw,
    cropBox.sh,
    options.maxShortSide,
    Boolean(options.allowUpscale),
    Boolean(options.fitSquare)
  );
  const { width, height, dx, dy, dw, dh, isLetterboxed } = layout;

  const targetFps = Math.max(5, Math.min(30, Math.round(options.fps || DEFAULT_GIF_FPS)));
  const targetFrames = Math.max(
    2,
    Math.min(GIF_MAX_FRAMES, Math.round(clipDurationSec * targetFps))
  );
  const stepSec = clipDurationSec / targetFrames;
  const baseDelayMs = Math.max(20, Math.round(stepSec * 1000));

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) {
    if (isOwned) video.src = '';
    else restoreState?.();
    return null;
  }
  const drawCroppedVideo = () => {
    if (isLetterboxed) {
      ctx.clearRect(0, 0, width, height);
    }
    if (cropBox.isCropped) {
      ctx.drawImage(video, cropBox.sx, cropBox.sy, cropBox.sw, cropBox.sh, dx, dy, dw, dh);
    } else {
      ctx.drawImage(video, dx, dy, dw, dh);
    }
  };

  let rvfcHandle = 0;
  let rafId = 0;
  let safetyTimer: ReturnType<typeof setTimeout> | null = null;
  const vcb = video as VideoWithFrameCallback;

  try {
    video.pause();
    video.muted = true;

    // Sample only 3 frames across the clip for a solid palette (instead of 8 seeks)
    const { palette, transparentIndex } = await sampleVideoPalette(
      video,
      ctx,
      width,
      height,
      startSec,
      endSec,
      3,
      drawCroppedVideo,
      shouldCancel,
      onProgress
    );

    if (shouldCancel?.()) throw new Error('CLIP_CANCELLED');
    await seekVideoTo(video, startSec, shouldCancel);
    if (shouldCancel?.()) throw new Error('CLIP_CANCELLED');

    const encoder = createStreamingGifEncoder(width, height, palette, transparentIndex);
    // Use 4x continuous playback (or 2x if high FPS) so the decoder never resets
    const playbackRate = targetFps <= 12 ? 4 : 3;
    try {
      video.playbackRate = playbackRate;
    } catch {
      video.playbackRate = 2;
    }

    let nextTargetSec = startSec;
    let lastCapturedMediaTime = startSec;

    await new Promise<void>((resolve, reject) => {
      let done = false;
      const finish = (err?: Error) => {
        if (done) return;
        done = true;
        if (rvfcHandle && vcb.cancelVideoFrameCallback) {
          vcb.cancelVideoFrameCallback(rvfcHandle);
        }
        if (rafId) cancelAnimationFrame(rafId);
        if (safetyTimer) clearTimeout(safetyTimer);
        video.pause();
        if (err) reject(err);
        else resolve();
      };

      const onFrame = (mediaTime: number) => {
        if (done) return;
        if (shouldCancel?.()) {
          finish(new Error('CLIP_CANCELLED'));
          return;
        }

        if (mediaTime >= nextTargetSec - 0.01 && encoder.getFrameCount() < targetFrames) {
          drawCroppedVideo();
          const rgba = ctx.getImageData(0, 0, width, height).data;
          const actualDeltaMs =
            encoder.getFrameCount() === 0
              ? baseDelayMs
              : Math.max(20, Math.round((mediaTime - lastCapturedMediaTime) * 1000));
          encoder.pushRgba(rgba, Math.min(actualDeltaMs, baseDelayMs * 3));
          lastCapturedMediaTime = mediaTime;
          nextTargetSec = Math.max(nextTargetSec + stepSec, mediaTime + stepSec * 0.5);
        }

        const progress = Math.min(0.98, Math.max(0, (mediaTime - startSec) / clipDurationSec));
        onProgress?.(0.08 + 0.9 * progress);

        if (mediaTime >= endSec - 0.02 || video.ended || encoder.getFrameCount() >= targetFrames) {
          finish();
          return;
        }

        scheduleNext();
      };

      const scheduleNext = () => {
        if (typeof vcb.requestVideoFrameCallback === 'function') {
          rvfcHandle = vcb.requestVideoFrameCallback((_now, meta) => {
            onFrame(Number.isFinite(meta?.mediaTime) ? meta.mediaTime : video.currentTime);
          });
        } else {
          rafId = requestAnimationFrame(() => onFrame(video.currentTime));
        }
      };

      safetyTimer = setTimeout(
        () => finish(),
        Math.ceil(((clipDurationSec / Math.max(1, video.playbackRate)) + 6) * 1000)
      );

      video
        .play()
        .then(() => {
          scheduleNext();
        })
        .catch(() => finish(new Error('PLAYBACK_FALLBACK_FAILED')));
    });

    if (shouldCancel?.()) throw new Error('CLIP_CANCELLED');
    if (encoder.getFrameCount() < 2) {
      return null;
    }

    const gifBytes = encoder.finish();
    onProgress?.(1);
    return bytesToBlob(gifBytes, 'image/gif');
  } catch (err) {
    if (err instanceof Error && err.message === 'CLIP_CANCELLED') {
      throw err;
    }
    return null;
  } finally {
    if (rvfcHandle && vcb.cancelVideoFrameCallback) {
      vcb.cancelVideoFrameCallback(rvfcHandle);
    }
    if (rafId) cancelAnimationFrame(rafId);
    if (safetyTimer) clearTimeout(safetyTimer);
    canvas.width = 0;
    canvas.height = 0;
    if (isOwned) {
      video.pause();
      video.playbackRate = 1;
      video.src = '';
      video.load();
    } else {
      restoreState?.();
    }
  }
};

/**
 * Tier 4 (Last-resort universal fallback): deterministic frame-by-frame `<video>` seeking.
 */
const exportVideoRangeToGifSeekFallback = async (
  loaded: LoadedClipVideo,
  options: ClipExportOptions
): Promise<Blob> => {
  const { startSec, endSec, onProgress, shouldCancel } = options;
  const segs = normalizeTimeSegments(startSec, endSec, options.segments);
  const clipDurationSec = Math.max(
    0.1,
    segs.reduce((acc, s) => acc + Math.max(0, s.end - s.start), 0)
  );
  const { video, isOwned, restoreState } = await createOffscreenVideoFromSource(
    loaded,
    shouldCancel
  );

  const srcW = video.videoWidth || loaded.width;
  const srcH = video.videoHeight || loaded.height;
  const cropBox = resolveCropPixelBox(srcW, srcH, options.crop);
  const layout = computeOutputLayout(
    cropBox.sw,
    cropBox.sh,
    options.maxShortSide,
    Boolean(options.allowUpscale),
    Boolean(options.fitSquare)
  );
  const { width, height, dx, dy, dw, dh, isLetterboxed } = layout;

  const targetFps = Math.max(5, Math.min(30, Math.round(options.fps || DEFAULT_GIF_FPS)));
  const targetFrames = Math.max(
    2,
    Math.min(GIF_MAX_FRAMES, Math.round(clipDurationSec * targetFps))
  );
  const stepSec = clipDurationSec / targetFrames;
  const delayMs = Math.max(20, Math.round(stepSec * 1000));

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) {
    if (isOwned) video.src = '';
    else restoreState?.();
    throw new Error('Failed to initialize 2D canvas for GIF export');
  }
  const drawCroppedVideo = () => {
    if (isLetterboxed) {
      ctx.clearRect(0, 0, width, height);
    }
    if (cropBox.isCropped) {
      ctx.drawImage(video, cropBox.sx, cropBox.sy, cropBox.sw, cropBox.sh, dx, dy, dw, dh);
    } else {
      ctx.drawImage(video, dx, dy, dw, dh);
    }
  };

  try {
    video.pause();
    video.muted = true;

    const { palette, transparentIndex } = await sampleVideoPalette(
      video,
      ctx,
      width,
      height,
      startSec,
      endSec,
      Math.min(5, targetFrames),
      drawCroppedVideo,
      shouldCancel,
      onProgress
    );

    const encoder = createStreamingGifEncoder(width, height, palette, transparentIndex);
    let lastYield = nowMs();

    const mapOutTimeToSrc = (outT: number): number => {
      let rem = outT;
      for (const seg of segs) {
        const dur = Math.max(0, seg.end - seg.start);
        if (rem <= dur || seg === segs[segs.length - 1]) {
          return Math.min(seg.end, seg.start + rem);
        }
        rem -= dur;
      }
      return segs[segs.length - 1].end;
    };

    for (let f = 0; f < targetFrames; f++) {
      if (shouldCancel?.()) throw new Error('CLIP_CANCELLED');

      const frameTime = mapOutTimeToSrc(f * stepSec);
      await seekVideoTo(video, frameTime, shouldCancel);
      drawCroppedVideo();
      const rgba = ctx.getImageData(0, 0, width, height).data;
      encoder.pushRgba(rgba, delayMs);

      onProgress?.(0.1 + 0.88 * ((f + 1) / targetFrames));

      if (nowMs() - lastYield >= YIELD_INTERVAL_MS) {
        await new Promise((r) => setTimeout(r, 0));
        lastYield = nowMs();
      }
    }

    if (shouldCancel?.()) throw new Error('CLIP_CANCELLED');
    const gifBytes = encoder.finish();
    onProgress?.(1);
    return bytesToBlob(gifBytes, 'image/gif');
  } finally {
    canvas.width = 0;
    canvas.height = 0;
    if (isOwned) {
      video.pause();
      video.src = '';
      video.load();
      if (video.parentElement) {
        video.remove();
      }
    } else {
      restoreState?.();
    }
  }
};

/**
 * Exports a trimmed TikTok video clip to:
 * - MP4 (instant lossless stream-copy at Original resolution, or WebCodecs H.264 resize + copied AAC audio)
 * - WebM (fast WebCodecs VP8/VP9 + Opus 48kHz with MediaRecorder fallback)
 * - GIF (Dedicated Web Worker WebCodecs -> main-thread WebCodecs -> 4x playback capture -> seek fallback)
 */
export const exportTrimmedVideoClip = async (
  loaded: LoadedClipVideo,
  options: ClipExportOptions
): Promise<ClipExportResult> => {
  const normCrop = normalizeCropRect(options.crop);
  const effectiveOptions: ClipExportOptions = { ...options, crop: normCrop };
  const filename = buildClipFilename(
    loaded.videoId,
    loaded.author,
    options.startSec,
    options.endSec,
    options.format,
    options.includeAudio && loaded.hasAudio,
    options.maxShortSide,
    Boolean(normCrop)
  );

  if (options.format === 'mp4') {
    if (!loaded.mp4Bytes) {
      throw new Error('MP4_STREAM_UNAVAILABLE');
    }
    const hasMultiSegments = Boolean(options.segments && options.segments.length > 1);
    if (
      hasMultiSegments ||
      normCrop ||
      options.fitSquare ||
      (options.maxShortSide && options.maxShortSide > 0)
    ) {
      const transcodedBlob = await tryExportResizedMp4WebCodecs(loaded.mp4Bytes, {
        startSec: options.startSec,
        endSec: options.endSec,
        segments: options.segments ?? null,
        includeAudio: !hasMultiSegments && options.includeAudio && loaded.hasAudio,
        maxShortSide: options.maxShortSide,
        allowUpscale: Boolean(options.allowUpscale),
        fitSquare: Boolean(options.fitSquare),
        crop: normCrop,
        onProgress: options.onProgress,
        shouldCancel: options.shouldCancel,
      });
      if (transcodedBlob) {
        return { blob: transcodedBlob, ext: 'mp4', filename };
      }
      if (options.shouldCancel?.()) {
        throw new Error('CLIP_CANCELLED');
      }
      if (normCrop) {
        throw new Error('MP4_CROP_UNSUPPORTED');
      }
    }

    options.onProgress?.(0.2);
    if (options.shouldCancel?.()) {
      throw new Error('CLIP_CANCELLED');
    }
    const trimmed = trimMp4Bytes(loaded.mp4Bytes, {
      startSec: options.startSec,
      endSec: options.endSec,
      includeAudio: options.includeAudio,
    });
    options.onProgress?.(1);
    return {
      blob: bytesToBlob(trimmed.bytes, 'video/mp4'),
      ext: 'mp4',
      filename,
    };
  }

  if (options.format === 'webm') {
    if (loaded.mp4Bytes) {
      const wantAudio = options.includeAudio && loaded.hasAudio;
      // 1) Extension Web Worker WebCodecs (zero Xray overhead on Firefox, off main thread)
      const webmPool = new ExtensionWorkerPool();
      try {
        const poolReady = await webmPool.init();
        if (poolReady) {
          const audioPcm = wantAudio
            ? await decodeMp4AudioSegmentAt48kHz(
                loaded.mp4Bytes,
                options.startSec,
                options.endSec,
                options.segments
              )
            : null;
          if (options.shouldCancel?.()) {
            throw new Error('CLIP_CANCELLED');
          }
          if (!wantAudio || audioPcm) {
            const workerRes = await webmPool.encodeVideoClipToWebm(loaded.mp4Bytes, {
              startSec: options.startSec,
              endSec: options.endSec,
              segments: options.segments ?? null,
              includeAudio: Boolean(wantAudio && audioPcm),
              audioPcm,
              maxShortSide: options.maxShortSide ?? null,
              allowUpscale: Boolean(options.allowUpscale),
              fitSquare: Boolean(options.fitSquare),
              crop: normCrop,
              onProgress: options.onProgress,
            });
            if (options.shouldCancel?.()) {
              throw new Error('CLIP_CANCELLED');
            }
            if (workerRes && workerRes.bytes.byteLength > 0) {
              options.onProgress?.(1);
              return {
                blob: bytesToBlob(workerRes.bytes, 'video/webm'),
                ext: 'webm',
                filename,
              };
            }
          }
        }
      } catch (err) {
        if (err instanceof Error && err.message === 'CLIP_CANCELLED') {
          throw err;
        }
      } finally {
        webmPool.dispose();
      }

      // 2) Main-thread WebCodecs fallback
      const fastWebm = await tryExportVideoRangeToWebmWebCodecs(loaded.mp4Bytes, {
        startSec: options.startSec,
        endSec: options.endSec,
        segments: options.segments ?? null,
        includeAudio: wantAudio,
        maxShortSide: options.maxShortSide ?? null,
        allowUpscale: Boolean(options.allowUpscale),
        fitSquare: Boolean(options.fitSquare),
        crop: normCrop,
        onProgress: options.onProgress,
        shouldCancel: options.shouldCancel,
      });
      if (fastWebm) {
        return { blob: fastWebm, ext: 'webm', filename };
      }
      if (options.shouldCancel?.()) {
        throw new Error('CLIP_CANCELLED');
      }
    }
    const blob = await exportVideoRangeToWebm(loaded, effectiveOptions);
    return { blob, ext: 'webm', filename };
  }

  // GIF 4-tier speed cascade:
  // 1) Extension Web Worker WebCodecs (zero Xray overhead, off main thread)
  // 2) Main-thread WebCodecs VideoDecoder (zero seeks)
  // 3) Fast 4x continuous playback capture via requestVideoFrameCallback (zero per-frame seeks!)
  // 4) Deterministic seek fallback
  if (loaded.mp4Bytes) {
    const workerGif = await tryExportGifInExtensionWorker(loaded.mp4Bytes, effectiveOptions);
    if (workerGif) {
      return { blob: workerGif, ext: 'gif', filename };
    }
    if (options.shouldCancel?.()) {
      throw new Error('CLIP_CANCELLED');
    }

    const fastMainGif = await tryExportVideoRangeToGifWebCodecs(loaded.mp4Bytes, {
      startSec: options.startSec,
      endSec: options.endSec,
      segments: options.segments ?? null,
      includeAudio: false,
      fps: options.fps,
      maxShortSide: options.maxShortSide ?? null,
      allowUpscale: Boolean(options.allowUpscale),
      fitSquare: Boolean(options.fitSquare),
      crop: normCrop,
      onProgress: options.onProgress,
      shouldCancel: options.shouldCancel,
    });
    if (fastMainGif) {
      return { blob: fastMainGif, ext: 'gif', filename };
    }
    if (options.shouldCancel?.()) {
      throw new Error('CLIP_CANCELLED');
    }
  }

  const hasMultiSegments = Boolean(options.segments && options.segments.length > 1);
  if (!hasMultiSegments) {
    const playbackGif = await tryExportVideoRangeToGifPlaybackCapture(loaded, effectiveOptions);
    if (playbackGif) {
      return { blob: playbackGif, ext: 'gif', filename };
    }
  }
  if (options.shouldCancel?.()) {
    throw new Error('CLIP_CANCELLED');
  }

  const blob = await exportVideoRangeToGifSeekFallback(loaded, effectiveOptions);
  return { blob, ext: 'gif', filename };
};

const canvasToBlobAsync = (
  canvas: HTMLCanvasElement,
  mimeType: string,
  quality?: number
): Promise<Blob | null> =>
  new Promise<Blob | null>((resolve) => {
    try {
      canvas.toBlob((blob) => resolve(blob), mimeType, quality);
    } catch {
      resolve(null);
    }
  });

/**
 * Captures the exact paused video frame or still photo element into a single WebP, PNG, or JPG image (< 30 ms),
 * honoring spatial crop and optional short-side downscaling while preserving exact aspect ratio.
 */
export const exportVideoFrameImage = async (
  sourceEl: HTMLVideoElement | HTMLImageElement,
  loaded: LoadedClipVideo,
  options: FrameExportOptions
): Promise<FrameExportResult> => {
  const normCrop = normalizeCropRect(options.crop);
  const isImage = typeof HTMLImageElement !== 'undefined' && sourceEl instanceof HTMLImageElement;

  let srcW = loaded.width || 576;
  let srcH = loaded.height || 1024;
  if (isImage) {
    srcW = sourceEl.naturalWidth || loaded.width || 576;
    srcH = sourceEl.naturalHeight || loaded.height || 1024;
  } else {
    const videoEl = sourceEl as HTMLVideoElement;
    if (videoEl.readyState < 2) {
      await waitForVideoLoadedData(videoEl);
    }
    if (Math.abs(videoEl.currentTime - options.frameTimeSec) > 0.05) {
      await seekVideoTo(videoEl, options.frameTimeSec);
    }
    srcW = videoEl.videoWidth || loaded.width || 576;
    srcH = videoEl.videoHeight || loaded.height || 1024;
  }

  const cropBox = resolveCropPixelBox(srcW, srcH, normCrop);
  const layout = computeOutputLayout(
    cropBox.sw,
    cropBox.sh,
    options.maxShortSide,
    Boolean(options.allowUpscale),
    Boolean(options.fitSquare)
  );
  const { width, height, dx, dy, dw, dh, isLetterboxed } = layout;

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Failed to initialize 2D canvas for frame capture');
  }

  try {
    if (isLetterboxed) {
      if (options.format === 'jpg') {
        ctx.fillStyle = '#000000';
        ctx.fillRect(0, 0, width, height);
      } else {
        ctx.clearRect(0, 0, width, height);
      }
    }
    if (cropBox.isCropped) {
      ctx.drawImage(sourceEl, cropBox.sx, cropBox.sy, cropBox.sw, cropBox.sh, dx, dy, dw, dh);
    } else {
      ctx.drawImage(sourceEl, dx, dy, dw, dh);
    }

    let finalExt: FrameOutputFormat = options.format;
    let blob: Blob | null = null;
    if (options.format === 'webp') {
      blob = await canvasToBlobAsync(canvas, 'image/webp', 0.92);
      // Fallback cleanly to PNG if a browser environment cannot encode WebP via canvas.toBlob
      if (!blob || blob.type !== 'image/webp') {
        blob = await canvasToBlobAsync(canvas, 'image/png');
        finalExt = 'png';
      }
    } else if (options.format === 'jpg') {
      blob = await canvasToBlobAsync(canvas, 'image/jpeg', 0.92);
    } else {
      blob = await canvasToBlobAsync(canvas, 'image/png');
    }

    if (!blob || blob.size === 0) {
      throw new Error('Frame capture produced an empty image');
    }

    const filename = buildFrameFilename(
      loaded.videoId,
      loaded.author,
      options.frameTimeSec,
      finalExt,
      options.maxShortSide,
      Boolean(normCrop)
    );
    return { blob, ext: finalExt, filename };
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
};
