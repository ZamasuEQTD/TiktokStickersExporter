import { quantize } from 'gifenc';
import { ArrayBufferTarget, Muxer } from 'webm-muxer';
import { bytesToBlob } from './converter';
import { FastGifWriter, type GifRgbColor } from './gifWriter';
import {
  extractMp4VideoDecoderTrack,
  muxReencodedVideoWithSourceAudioMp4,
  type Mp4ReencodedVideoSample,
  type Mp4VideoDecodePlan,
} from './mp4Trimmer';
import type { Mp4ColorSpace } from './mp4Writer';

export type Any2DCanvas = HTMLCanvasElement | OffscreenCanvas;
type Any2DContext = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

/** Normalized crop rectangle in upright displayed-video coordinates (0..1). */
export interface NormalizedCropRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface CropPixelBox {
  sx: number;
  sy: number;
  sw: number;
  sh: number;
  isCropped: boolean;
}

export interface TimeSegment {
  start: number;
  end: number;
}

export const normalizeTimeSegments = (
  startSec: number,
  endSec: number,
  segments?: TimeSegment[] | null
): TimeSegment[] => {
  if (!segments || segments.length === 0) {
    return [{ start: startSec, end: endSec }];
  }
  const valid = segments
    .filter((s) => Number.isFinite(s.start) && Number.isFinite(s.end) && s.end > s.start + 0.05)
    .sort((a, b) => a.start - b.start);
  return valid.length > 0 ? valid : [{ start: startSec, end: endSec }];
};

const mapSourceUsToOutputUs = (srcUs: number, segs: TimeSegment[]): number | null => {
  let accUs = 0;
  for (let i = 0; i < segs.length; i++) {
    const sUs = Math.round(segs[i].start * 1_000_000);
    const eUs = Math.round(segs[i].end * 1_000_000);
    if (srcUs >= sUs - 5_000 && srcUs <= eUs + 5_000) {
      return accUs + Math.max(0, srcUs - sUs);
    }
    accUs += Math.max(0, eUs - sUs);
  }
  return null;
};

export interface FastClipExportOptions {
  startSec: number;
  endSec: number;
  /** Optional multi-segment list to concatenate into a single output sticker (skipping gaps). */
  segments?: TimeSegment[] | null;
  includeAudio: boolean;
  /** Target short-side resolution in pixels (e.g. 240, 360, 480, 720). Null/undefined keeps original size. */
  maxShortSide?: number | null;
  /** When true (platform sticker presets), allows upscaling smaller crops up to exact maxShortSide. */
  allowUpscale?: boolean;
  /** When true (1:1 Fit preset), pads the scaled frame centered inside a square maxShortSide×maxShortSide canvas. */
  fitSquare?: boolean;
  /** Optional normalized spatial crop rectangle (0..1). Null/undefined exports full frame. */
  crop?: NormalizedCropRect | null;
  /** Target GIF framerate (e.g. 8, 12, 15). */
  fps?: number;
  /** Optional custom canvas factory (e.g. OffscreenCanvas inside Dedicated Web Workers). */
  createCanvas?: (width: number, height: number) => Any2DCanvas;
  /** Optional pre-decoded 48kHz f32-planar PCM audio segment (for Web Workers without AudioContext). */
  predecodedAudio?: {
    planar: Float32Array;
    numberOfChannels: number;
    numberOfFrames: number;
  } | null;
  /** Disable main-thread setTimeout yields when running inside a Dedicated Web Worker. */
  yieldToMain?: boolean;
  onProgress?: (ratio: number) => void;
  shouldCancel?: () => boolean;
}

const DEFAULT_GIF_FPS = 12;
const GIF_MAX_FRAMES = 240;
const OPUS_SAMPLE_RATE = 48_000;
const OPUS_CHUNK_FRAMES = 9600; // 200ms per AudioData chunk at 48kHz
const MAX_CODEC_QUEUE = 8;
const YIELD_INTERVAL_MS = 32;

const nowMs = (): number =>
  typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();

/**
 * Scales dimensions proportionally so `min(width, height)` matches `maxShortSide`
 * (downscale-only by default, or exact scaling when `allowUpscale` is true for platform presets),
 * rounding both dimensions to even integers for universal codec compatibility.
 */
export const computeSizeForShortSide = (
  srcWidth: number,
  srcHeight: number,
  maxShortSide: number | null | undefined,
  allowUpscale = false
): { width: number; height: number } => {
  const w = Math.max(16, Math.round(srcWidth || 576));
  const h = Math.max(16, Math.round(srcHeight || 1024));
  const shortSide = Math.min(w, h);
  const shouldScale =
    Boolean(maxShortSide && maxShortSide > 0) &&
    (allowUpscale ? shortSide !== maxShortSide : shortSide > (maxShortSide as number));
  const scale = shouldScale ? (maxShortSide as number) / shortSide : 1;
  const outW = Math.max(16, Math.round((w * scale) / 2) * 2);
  const outH = Math.max(16, Math.round((h * scale) / 2) * 2);
  return { width: outW, height: outH };
};

export interface OutputFrameLayout {
  width: number;
  height: number;
  dx: number;
  dy: number;
  dw: number;
  dh: number;
  isLetterboxed: boolean;
}

/**
 * Computes canvas dimensions and destination draw rect.
 * When `fitSquare` is true with a valid `maxShortSide`, outputs an exact square
 * (`side × side`) with the source contain-fitted and centered inside (transparent padding).
 */
export const computeOutputLayout = (
  srcWidth: number,
  srcHeight: number,
  maxShortSide: number | null | undefined,
  allowUpscale = false,
  fitSquare = false
): OutputFrameLayout => {
  if (fitSquare && maxShortSide && maxShortSide > 0) {
    const w = Math.max(16, Math.round(srcWidth || 576));
    const h = Math.max(16, Math.round(srcHeight || 1024));
    const side = Math.max(16, Math.round(maxShortSide / 2) * 2);
    const scale = side / Math.max(w, h);
    const dw = Math.max(1, Math.min(side, Math.round(w * scale)));
    const dh = Math.max(1, Math.min(side, Math.round(h * scale)));
    const dx = Math.round((side - dw) / 2);
    const dy = Math.round((side - dh) / 2);
    return {
      width: side,
      height: side,
      dx,
      dy,
      dw,
      dh,
      isLetterboxed: dx > 0 || dy > 0 || dw < side || dh < side,
    };
  }

  const { width, height } = computeSizeForShortSide(srcWidth, srcHeight, maxShortSide, allowUpscale);
  return { width, height, dx: 0, dy: 0, dw: width, dh: height, isLetterboxed: false };
};

const defaultCreateCanvas = (width: number, height: number): Any2DCanvas => {
  if (typeof document !== 'undefined') {
    const c = document.createElement('canvas');
    c.width = width;
    c.height = height;
    return c;
  }
  return new OffscreenCanvas(width, height);
};

export const normalizeCropRect = (
  crop: NormalizedCropRect | null | undefined
): NormalizedCropRect | null => {
  if (!crop) return null;
  const x = Math.max(0, Math.min(0.95, Number(crop.x) || 0));
  const y = Math.max(0, Math.min(0.95, Number(crop.y) || 0));
  const w = Math.max(0.05, Math.min(1 - x, Number(crop.w) || 0));
  const h = Math.max(0.05, Math.min(1 - y, Number(crop.h) || 0));
  if (x <= 0.002 && y <= 0.002 && w >= 0.996 && h >= 0.996) {
    return null;
  }
  return { x, y, w, h };
};

export const resolveCropPixelBox = (
  srcWidth: number,
  srcHeight: number,
  crop: NormalizedCropRect | null | undefined
): CropPixelBox => {
  const fullW = Math.max(16, Math.round(srcWidth || 576));
  const fullH = Math.max(16, Math.round(srcHeight || 1024));
  const norm = normalizeCropRect(crop);
  if (!norm) {
    return { sx: 0, sy: 0, sw: fullW, sh: fullH, isCropped: false };
  }
  const sx = Math.max(0, Math.min(fullW - 16, Math.round(norm.x * fullW)));
  const sy = Math.max(0, Math.min(fullH - 16, Math.round(norm.y * fullH)));
  const sw = Math.max(16, Math.min(fullW - sx, Math.round(norm.w * fullW)));
  const sh = Math.max(16, Math.min(fullH - sy, Math.round(norm.h * fullH)));
  return { sx, sy, sw, sh, isCropped: true };
};

const drawFrameWithRotation = (
  ctx: Any2DContext,
  frame: VideoFrame,
  outWidth: number,
  outHeight: number,
  rotationDeg: 0 | 90 | 180 | 270
): void => {
  if (rotationDeg === 0) {
    ctx.drawImage(frame as unknown as CanvasImageSource, 0, 0, outWidth, outHeight);
    return;
  }

  ctx.save();
  if (rotationDeg === 90) {
    ctx.translate(outWidth, 0);
    ctx.rotate(Math.PI / 2);
    ctx.drawImage(frame as unknown as CanvasImageSource, 0, 0, outHeight, outWidth);
  } else if (rotationDeg === 180) {
    ctx.translate(outWidth, outHeight);
    ctx.rotate(Math.PI);
    ctx.drawImage(frame as unknown as CanvasImageSource, 0, 0, outWidth, outHeight);
  } else {
    ctx.translate(0, outHeight);
    ctx.rotate(-Math.PI / 2);
    ctx.drawImage(frame as unknown as CanvasImageSource, 0, 0, outHeight, outWidth);
  }
  ctx.restore();
};

const createFrameDrawer = (
  plan: Mp4VideoDecodePlan,
  cropBox: CropPixelBox,
  layout: OutputFrameLayout,
  createCanvas: (w: number, h: number) => Any2DCanvas
): {
  drawTo: (ctx: Any2DContext, frame: VideoFrame) => void;
  dispose: () => void;
} => {
  const { width, height, dx, dy, dw, dh, isLetterboxed } = layout;

  if (!cropBox.isCropped) {
    return {
      drawTo: (ctx, frame) => {
        if (isLetterboxed) {
          ctx.clearRect(0, 0, width, height);
          ctx.save();
          ctx.translate(dx, dy);
          drawFrameWithRotation(ctx, frame, dw, dh, plan.rotationDeg);
          ctx.restore();
          return;
        }
        drawFrameWithRotation(ctx, frame, dw, dh, plan.rotationDeg);
      },
      dispose: () => undefined,
    };
  }

  if (plan.rotationDeg === 0) {
    return {
      drawTo: (ctx, frame) => {
        if (isLetterboxed) {
          ctx.clearRect(0, 0, width, height);
        }
        ctx.drawImage(
          frame as unknown as CanvasImageSource,
          cropBox.sx,
          cropBox.sy,
          cropBox.sw,
          cropBox.sh,
          dx,
          dy,
          dw,
          dh
        );
      },
      dispose: () => undefined,
    };
  }

  // Rotated + cropped: rotate upright into a reusable scratch canvas, then crop cleanly
  const rotCanvas = createCanvas(plan.displayWidth, plan.displayHeight);
  const rotCtx = rotCanvas.getContext('2d') as Any2DContext | null;
  return {
    drawTo: (ctx, frame) => {
      if (isLetterboxed) {
        ctx.clearRect(0, 0, width, height);
      }
      if (!rotCtx) {
        if (isLetterboxed) {
          ctx.save();
          ctx.translate(dx, dy);
          drawFrameWithRotation(ctx, frame, dw, dh, plan.rotationDeg);
          ctx.restore();
        } else {
          drawFrameWithRotation(ctx, frame, dw, dh, plan.rotationDeg);
        }
        return;
      }
      drawFrameWithRotation(rotCtx, frame, plan.displayWidth, plan.displayHeight, plan.rotationDeg);
      ctx.drawImage(
        rotCanvas as unknown as CanvasImageSource,
        cropBox.sx,
        cropBox.sy,
        cropBox.sw,
        cropBox.sh,
        dx,
        dy,
        dw,
        dh
      );
    },
    dispose: () => {
      rotCanvas.width = 0;
      rotCanvas.height = 0;
    },
  };
};

const waitForQueue = async (
  getSize: () => number,
  maxSize: number,
  shouldStop: () => boolean
): Promise<void> => {
  while (getSize() >= maxSize && !shouldStop()) {
    await new Promise((r) => setTimeout(r, 4));
  }
};

const probeVideoDecoderConfig = async (
  plan: Mp4VideoDecodePlan
): Promise<VideoDecoderConfig | null> => {
  if (
    typeof VideoDecoder !== 'function' ||
    typeof EncodedVideoChunk !== 'function' ||
    typeof VideoDecoder.isConfigSupported !== 'function'
  ) {
    return null;
  }

  const config: VideoDecoderConfig = {
    codec: plan.codec,
    codedWidth: plan.codedWidth,
    codedHeight: plan.codedHeight,
    ...(plan.description ? { description: plan.description } : {}),
  };

  try {
    const support = await VideoDecoder.isConfigSupported(config);
    if (support?.supported) {
      return config;
    }
  } catch {
    // Unsupported codec configuration
  }
  return null;
};

const pickAvcLevelHex = (width: number, height: number): string => {
  const macroblocks = Math.ceil(width / 16) * Math.ceil(height / 16);
  if (macroblocks <= 3600) return '1f';
  if (macroblocks <= 8192) return '28';
  return '33';
};

interface VerifiedAvcProfile {
  profilePrefix: string;
  avcFormat: 'avc' | 'annexb';
  hw: HardwareAcceleration;
  latencyMode?: LatencyMode;
}

let cachedVerifiedAvcProfilePromise: Promise<VerifiedAvcProfile | null> | null = null;

const AVC_PROFILES: Array<{ profilePrefix: string; latencyMode?: LatencyMode }> = [
  { profilePrefix: 'avc1.4200' },
  { profilePrefix: 'avc1.42e0' },
  { profilePrefix: 'avc1.4d00', latencyMode: 'realtime' },
  { profilePrefix: 'avc1.6400', latencyMode: 'realtime' },
];
const AVC_FORMATS: Array<'avc' | 'annexb'> = ['avc', 'annexb'];
const AVC_HW_MODES: HardwareAcceleration[] = ['no-preference', 'prefer-software'];

/**
 * Smoke-tests encoding a single 64x64 frame with `VideoEncoder` to catch browsers
 * (notably Firefox on Linux without full system libavcodec/x264) where
 * `VideoEncoder.isConfigSupported()` returns true but `configure()` / `encode()` fails.
 */
const testSingleAvcEncode = async (config: VideoEncoderConfig): Promise<boolean> => {
  const testCanvas = defaultCreateCanvas(config.width, config.height);
  const testCtx = testCanvas.getContext('2d') as Any2DContext | null;
  if (testCtx) {
    testCtx.fillStyle = '#000000';
    testCtx.fillRect(0, 0, config.width, config.height);
  }

  let encoder: VideoEncoder | null = null;
  let frame: VideoFrame | null = null;
  let emitted = 0;
  let errored = false;

  try {
    encoder = new VideoEncoder({
      output: () => {
        emitted++;
      },
      error: () => {
        errored = true;
      },
    });
    encoder.configure(config);
    frame = new VideoFrame(testCanvas as unknown as CanvasImageSource, {
      timestamp: 0,
      duration: 33_333,
    });
    encoder.encode(frame, { keyFrame: true });
    frame.close();
    frame = null;

    await Promise.race([
      encoder.flush(),
      new Promise<void>((resolve) => setTimeout(resolve, 1500)),
    ]);
    return !errored && emitted > 0;
  } catch {
    return false;
  } finally {
    if (frame) {
      try {
        frame.close();
      } catch {
        // Ignore
      }
    }
    if (encoder) {
      try {
        if (encoder.state !== 'closed') encoder.close();
      } catch {
        // Ignore
      }
    }
    testCanvas.width = 0;
    testCanvas.height = 0;
  }
};

const getVerifiedAvcProfile = (): Promise<VerifiedAvcProfile | null> => {
  if (cachedVerifiedAvcProfilePromise) {
    return cachedVerifiedAvcProfilePromise;
  }
  cachedVerifiedAvcProfilePromise = (async (): Promise<VerifiedAvcProfile | null> => {
    if (
      typeof VideoEncoder !== 'function' ||
      typeof VideoFrame !== 'function' ||
      typeof VideoEncoder.isConfigSupported !== 'function'
    ) {
      return null;
    }

    for (const avcFormat of AVC_FORMATS) {
      for (const hw of AVC_HW_MODES) {
        for (const p of AVC_PROFILES) {
          const testConfig: VideoEncoderConfig = {
            codec: `${p.profilePrefix}1f`,
            width: 64,
            height: 64,
            bitrate: 300_000,
            framerate: 30,
            hardwareAcceleration: hw,
            avc: { format: avcFormat },
            ...(p.latencyMode ? { latencyMode: p.latencyMode } : {}),
          };
          try {
            const sup = await VideoEncoder.isConfigSupported(testConfig);
            if (!sup?.supported) continue;
            if (await testSingleAvcEncode(testConfig)) {
              return {
                profilePrefix: p.profilePrefix,
                avcFormat,
                hw,
                latencyMode: p.latencyMode,
              };
            }
          } catch {
            // Try next H.264 profile
          }
        }
      }
    }
    return null;
  })();

  return cachedVerifiedAvcProfilePromise;
};

const probeAvcVideoEncoderConfig = async (
  width: number,
  height: number,
  bitrate: number
): Promise<VideoEncoderConfig | null> => {
  if (
    typeof VideoEncoder !== 'function' ||
    typeof VideoFrame !== 'function' ||
    typeof VideoEncoder.isConfigSupported !== 'function'
  ) {
    return null;
  }

  const level = pickAvcLevelHex(width, height);
  const verified = await getVerifiedAvcProfile();
  if (verified) {
    const preferred: VideoEncoderConfig = {
      codec: `${verified.profilePrefix}${level}`,
      width,
      height,
      bitrate,
      framerate: 30,
      hardwareAcceleration: verified.hw,
      avc: { format: verified.avcFormat },
      ...(verified.latencyMode ? { latencyMode: verified.latencyMode } : {}),
    };
    try {
      const res = await VideoEncoder.isConfigSupported(preferred);
      if (res?.supported) return preferred;
    } catch {
      // Fall through to full scan
    }
  }

  for (const avcFormat of AVC_FORMATS) {
    for (const hw of AVC_HW_MODES) {
      for (const p of AVC_PROFILES) {
        const config: VideoEncoderConfig = {
          codec: `${p.profilePrefix}${level}`,
          width,
          height,
          bitrate,
          framerate: 30,
          hardwareAcceleration: hw,
          avc: { format: avcFormat },
          ...(p.latencyMode ? { latencyMode: p.latencyMode } : {}),
        };
        try {
          const res = await VideoEncoder.isConfigSupported(config);
          if (res?.supported) {
            return config;
          }
        } catch {
          // Try next H.264 profile
        }
      }
    }
  }
  return null;
};

const probeWebmVideoEncoderConfig = async (
  width: number,
  height: number,
  bitrate: number
): Promise<{ config: VideoEncoderConfig; muxCodec: 'V_VP8' | 'V_VP9' } | null> => {
  if (
    typeof VideoEncoder !== 'function' ||
    typeof VideoFrame !== 'function' ||
    typeof VideoEncoder.isConfigSupported !== 'function'
  ) {
    return null;
  }

  // Prefer VP8 first: 3x-5x faster than VP9 in software and universally supported in Chrome & Firefox
  const candidates: Array<{ codec: string; muxCodec: 'V_VP8' | 'V_VP9' }> = [
    { codec: 'vp8', muxCodec: 'V_VP8' },
    { codec: 'vp09.00.10.08', muxCodec: 'V_VP9' },
  ];

  const hwModes: HardwareAcceleration[] = ['no-preference', 'prefer-software'];

  for (const cand of candidates) {
    for (const hw of hwModes) {
      const config: VideoEncoderConfig = {
        codec: cand.codec,
        width,
        height,
        bitrate,
        framerate: 30,
        hardwareAcceleration: hw,
      };
      try {
        const res = await VideoEncoder.isConfigSupported(config);
        if (res?.supported) {
          return { config, muxCodec: cand.muxCodec };
        }
      } catch {
        // Try next candidate
      }
    }
  }

  return null;
};

/**
 * Checks whether the current browser can decode `mp4Bytes` AND re-encode H.264 MP4
 * (required only when the user picks a downscaled resolution like 720p/480p for MP4).
 */
export const probeMp4ResizeSupport = async (mp4Bytes: Uint8Array): Promise<boolean> => {
  try {
    const plan = extractMp4VideoDecoderTrack(mp4Bytes, 0, 1);
    if (!plan) return false;
    const dec = await probeVideoDecoderConfig(plan);
    if (!dec) return false;
    const verified = await getVerifiedAvcProfile();
    return verified !== null;
  } catch {
    return false;
  }
};

const decodeMp4AudioAt48kHz = async (
  mp4Bytes: Uint8Array
): Promise<AudioBuffer | null> => {
  const AudioCtxCtor =
    typeof window !== 'undefined'
      ? window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
      : undefined;
  const OfflineCtxCtor =
    typeof window !== 'undefined'
      ? window.OfflineAudioContext ||
        (window as unknown as { webkitOfflineAudioContext?: typeof OfflineAudioContext })
          .webkitOfflineAudioContext
      : undefined;

  if (!AudioCtxCtor) return null;

  let audioCtx: AudioContext | null = null;
  try {
    try {
      audioCtx = new AudioCtxCtor({ sampleRate: OPUS_SAMPLE_RATE });
    } catch {
      audioCtx = new AudioCtxCtor();
    }

    // decodeAudioData detaches the passed ArrayBuffer, so pass an isolated copy
    const copy = new Uint8Array(mp4Bytes.byteLength);
    copy.set(mp4Bytes);
    const decoded = await audioCtx.decodeAudioData(copy.buffer);

    if (decoded.sampleRate === OPUS_SAMPLE_RATE) {
      return decoded;
    }

    if (!OfflineCtxCtor) {
      return null;
    }

    // Resample cleanly (e.g. 44.1kHz TikTok AAC -> 48kHz Opus) via native OfflineAudioContext
    const channels = Math.max(1, Math.min(2, decoded.numberOfChannels));
    const targetLength = Math.max(1, Math.ceil(decoded.duration * OPUS_SAMPLE_RATE));
    const offline = new OfflineCtxCtor(channels, targetLength, OPUS_SAMPLE_RATE);
    const src = offline.createBufferSource();
    src.buffer = decoded;
    src.connect(offline.destination);
    src.start(0);
    return await offline.startRendering();
  } catch {
    return null;
  } finally {
    if (audioCtx) {
      await audioCtx.close().catch(() => undefined);
    }
  }
};

/**
 * Fast WebCodecs (`VideoDecoder`) streaming GIF89a encoder returning raw GIF bytes.
 * Works identically inside a Dedicated Web Worker (`OffscreenCanvas`, bypassing Firefox
 * content-script Xray sandboxes) and on the main thread (`HTMLCanvasElement`).
 */
export const tryEncodeVideoRangeToGifBytesWebCodecs = async (
  mp4Bytes: Uint8Array,
  options: FastClipExportOptions
): Promise<Uint8Array | null> => {
  const { startSec, endSec, onProgress, shouldCancel } = options;
  const yieldToMain = options.yieldToMain ?? true;
  const createCanvas = options.createCanvas ?? defaultCreateCanvas;

  const segs = normalizeTimeSegments(startSec, endSec, options.segments);
  const decodeStart = segs[0].start;
  const decodeEnd = segs[segs.length - 1].end;

  let plan: Mp4VideoDecodePlan | null = null;
  try {
    plan = extractMp4VideoDecoderTrack(mp4Bytes, decodeStart, decodeEnd);
  } catch {
    return null;
  }
  if (!plan || plan.samples.length === 0) return null;

  const decoderConfig = await probeVideoDecoderConfig(plan);
  if (!decoderConfig) return null;

  const clipDurationSec = Math.max(
    0.1,
    segs.reduce((acc, s) => acc + Math.max(0, s.end - s.start), 0)
  );
  const cropBox = resolveCropPixelBox(plan.displayWidth, plan.displayHeight, options.crop);
  const layout = computeOutputLayout(
    cropBox.sw,
    cropBox.sh,
    options.maxShortSide,
    Boolean(options.allowUpscale),
    Boolean(options.fitSquare)
  );
  const { width, height } = layout;
  const pixelCount = width * height;
  const targetFps = Math.max(5, Math.min(30, Math.round(options.fps || DEFAULT_GIF_FPS)));
  const targetFrames = Math.max(
    2,
    Math.min(GIF_MAX_FRAMES, Math.round(clipDurationSec * targetFps))
  );
  const stepSec = clipDurationSec / targetFrames;
  const stepUs = Math.round(stepSec * 1_000_000);
  const delayMs = Math.max(20, Math.round(stepSec * 1000));

  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext('2d', { willReadFrequently: true }) as Any2DContext | null;
  if (!ctx) return null;

  const activePlan = plan;
  const frameDrawer = createFrameDrawer(activePlan, cropBox, layout, createCanvas);
  let sampleDecoder: VideoDecoder | null = null;
  let streamDecoder: VideoDecoder | null = null;

  try {
    if (shouldCancel?.()) throw new Error('CLIP_CANCELLED');

    // ── Pass 1: Decode <= 6 keyframes only (~15-30ms) to build a multi-scene 255-color palette ──
    const kfIndices = activePlan.keyframeIndices.length > 0 ? activePlan.keyframeIndices : [0];
    const maxSampleKf = Math.min(6, kfIndices.length);
    const chosenKfIndices: number[] = [];
    for (let i = 0; i < maxSampleKf; i++) {
      const idx =
        maxSampleKf === 1
          ? kfIndices[0]
          : kfIndices[Math.round((i * (kfIndices.length - 1)) / (maxSampleKf - 1))];
      if (!chosenKfIndices.includes(idx)) {
        chosenKfIndices.push(idx);
      }
    }

    const samplePerFrame = Math.max(1200, Math.floor(24_000 / Math.max(1, chosenKfIndices.length)));
    const sampleBuf = new Uint8Array(chosenKfIndices.length * samplePerFrame * 4);
    let samplePos = 0;
    let pass1Error: Error | null = null;

    sampleDecoder = new VideoDecoder({
      output: (frame: VideoFrame) => {
        try {
          if (shouldCancel?.() || pass1Error) return;
          frameDrawer.drawTo(ctx, frame);
          const rgba = ctx.getImageData(0, 0, width, height).data;
          const stride = Math.max(1, Math.floor(pixelCount / samplePerFrame));
          for (let p = 0; p < pixelCount && samplePos + 4 <= sampleBuf.length; p += stride) {
            const off = p * 4;
            if (layout.isLetterboxed && rgba[off + 3] < 128) continue;
            sampleBuf[samplePos++] = rgba[off];
            sampleBuf[samplePos++] = rgba[off + 1];
            sampleBuf[samplePos++] = rgba[off + 2];
            sampleBuf[samplePos++] = 255;
          }
        } catch (err) {
          pass1Error = err instanceof Error ? err : new Error(String(err));
        } finally {
          frame.close();
        }
      },
      error: (err: DOMException) => {
        pass1Error = err instanceof Error ? err : new Error(String(err));
      },
    });
    sampleDecoder.configure(decoderConfig);

    for (const kfIdx of chosenKfIndices) {
      if (shouldCancel?.()) throw new Error('CLIP_CANCELLED');
      if (pass1Error) throw pass1Error;
      const s = activePlan.samples[kfIdx];
      sampleDecoder.decode(
        new EncodedVideoChunk({
          type: 'key',
          timestamp: s.timestampUs,
          duration: s.durationUs,
          data: s.data,
        })
      );
    }

    await sampleDecoder.flush();
    sampleDecoder.close();
    sampleDecoder = null;
    if (shouldCancel?.()) throw new Error('CLIP_CANCELLED');
    if (pass1Error) throw pass1Error;

    const quantized =
      samplePos > 0
        ? quantize(sampleBuf.slice(0, samplePos), 255, { format: 'rgb444' })
        : [[0, 0, 0]];
    const palette: GifRgbColor[] = quantized.map((c) => [c[0], c[1], c[2]] as const);
    const transparentIndex = palette.length;
    palette.push([0, 0, 0]);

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

    onProgress?.(0.08);

    // ── Pass 2: Single linear streaming decode pass (zero seeks!) ──
    let streamError: Error | null = null;
    let emittedFrames = 0;
    let nextTargetUs = 0;

    streamDecoder = new VideoDecoder({
      output: (frame: VideoFrame) => {
        try {
          if (shouldCancel?.() || streamError) return;
          const outUs = mapSourceUsToOutputUs(frame.timestamp, segs);
          if (outUs === null) {
            return;
          }
          if (emittedFrames >= targetFrames) {
            return;
          }
          if (emittedFrames > 0 && outUs < nextTargetUs - 8_000) {
            return;
          }

          frameDrawer.drawTo(ctx, frame);
          const rgba = ctx.getImageData(0, 0, width, height).data;
          const src32 = new Uint32Array(rgba.buffer, rgba.byteOffset, pixelCount);

          let diffMinX = width;
          let diffMinY = height;
          let diffMaxX = -1;
          let diffMaxY = -1;

          let p = 0;
          for (let y = 0; y < height; y++) {
            for (let x = 0; x < width; x++, p++) {
              const c = src32[p];
              let idx: number;
              if (layout.isLetterboxed && (c >>> 24) < 128) {
                idx = transparentIndex;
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
              }
              currIdx[p] = idx;
              if (emittedFrames > 0 && idx !== prevIdx[p]) {
                if (x < diffMinX) diffMinX = x;
                if (x > diffMaxX) diffMaxX = x;
                if (y < diffMinY) diffMinY = y;
                if (y > diffMaxY) diffMaxY = y;
              }
            }
          }

          if (emittedFrames === 0) {
            writer.writeFrame({
              pixels: currIdx,
              left: 0,
              top: 0,
              width,
              height,
              delayMs,
              transparent: layout.isLetterboxed,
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
          emittedFrames++;
          nextTargetUs = Math.max(nextTargetUs + stepUs, outUs + Math.round(stepUs * 0.5));
        } catch (err) {
          streamError = err instanceof Error ? err : new Error(String(err));
        } finally {
          frame.close();
        }
      },
      error: (err: DOMException) => {
        streamError = err instanceof Error ? err : new Error(String(err));
      },
    });
    streamDecoder.configure(decoderConfig);

    const totalSamples = activePlan.samples.length;
    let lastYield = nowMs();

    for (let i = 0; i < totalSamples; i++) {
      if (shouldCancel?.()) throw new Error('CLIP_CANCELLED');
      if (streamError) throw streamError;

      const s = activePlan.samples[i];
      await waitForQueue(
        () => streamDecoder?.decodeQueueSize ?? 0,
        MAX_CODEC_QUEUE,
        () => Boolean(shouldCancel?.() || streamError)
      );
      if (shouldCancel?.()) throw new Error('CLIP_CANCELLED');
      if (streamError) throw streamError;

      streamDecoder.decode(
        new EncodedVideoChunk({
          type: s.isKey ? 'key' : 'delta',
          timestamp: s.timestampUs,
          duration: s.durationUs,
          data: s.data,
        })
      );

      if (i % 4 === 0 || i === totalSamples - 1) {
        onProgress?.(0.08 + 0.9 * ((i + 1) / totalSamples));
      }

      if (yieldToMain && nowMs() - lastYield >= YIELD_INTERVAL_MS) {
        await new Promise((r) => setTimeout(r, 0));
        lastYield = nowMs();
      }
    }

    await streamDecoder.flush();
    if (shouldCancel?.()) throw new Error('CLIP_CANCELLED');
    if (streamError) throw streamError;
    if (emittedFrames === 0) return null;

    const gifBytes = writer.finish();
    onProgress?.(1);
    return gifBytes;
  } catch (err) {
    if (err instanceof Error && err.message === 'CLIP_CANCELLED') {
      throw err;
    }
    console.warn('[Sticky] Fast WebCodecs GIF path failed, falling back:', err);
    return null;
  } finally {
    if (sampleDecoder) {
      try {
        if (sampleDecoder.state !== 'closed') sampleDecoder.close();
      } catch {
        // Ignore close error
      }
    }
    if (streamDecoder) {
      try {
        if (streamDecoder.state !== 'closed') streamDecoder.close();
      } catch {
        // Ignore close error
      }
    }
    frameDrawer.dispose();
    canvas.width = 0;
    canvas.height = 0;
  }
};

export const tryExportVideoRangeToGifWebCodecs = async (
  mp4Bytes: Uint8Array,
  options: FastClipExportOptions
): Promise<Blob | null> => {
  const bytes = await tryEncodeVideoRangeToGifBytesWebCodecs(mp4Bytes, options);
  return bytes ? bytesToBlob(bytes, 'image/gif') : null;
};

/**
 * Transcodes a downscaled MP4 clip (e.g. 720p / 480p / 360p) via WebCodecs H.264
 * while stream-copying the original AAC audio track untouched for fast, crisp output.
 * Returns `null` if H.264 WebCodecs re-encoding is unavailable so caller can fall back to lossless trim.
 */
export const tryExportResizedMp4WebCodecs = async (
  mp4Bytes: Uint8Array,
  options: FastClipExportOptions
): Promise<Blob | null> => {
  const { startSec, endSec, includeAudio, maxShortSide, crop, onProgress, shouldCancel } = options;
  const segs = normalizeTimeSegments(startSec, endSec, options.segments);
  const normCrop = normalizeCropRect(crop);
  if (segs.length <= 1 && !normCrop && (!maxShortSide || maxShortSide <= 0)) return null;

  let plan: Mp4VideoDecodePlan | null = null;
  try {
    plan = extractMp4VideoDecoderTrack(mp4Bytes, segs[0].start, segs[segs.length - 1].end);
  } catch {
    return null;
  }
  if (!plan || plan.samples.length === 0) return null;

  const cropBox = resolveCropPixelBox(plan.displayWidth, plan.displayHeight, normCrop);
  const layout = computeOutputLayout(
    cropBox.sw,
    cropBox.sh,
    maxShortSide,
    Boolean(options.allowUpscale),
    Boolean(options.fitSquare)
  );
  const { width: outW, height: outH } = layout;
  // If neither cropping, letterboxing, nor downscaling, caller can use instant lossless trim instead
  if (
    !cropBox.isCropped &&
    !layout.isLetterboxed &&
    outW >= plan.displayWidth &&
    outH >= plan.displayHeight
  ) {
    return null;
  }

  const decoderConfig = await probeVideoDecoderConfig(plan);
  if (!decoderConfig) return null;

  const bitrate = Math.max(800_000, Math.min(5_000_000, Math.round(outW * outH * 4.5)));
  const encoderConfig = await probeAvcVideoEncoderConfig(outW, outH, bitrate);
  if (!encoderConfig) return null;

  const activePlan = plan;
  const isAnnexB = encoderConfig.avc?.format === 'annexb';
  const canvas = defaultCreateCanvas(outW, outH);
  const ctx = canvas.getContext('2d') as Any2DContext | null;
  if (!ctx) return null;
  const frameDrawer = createFrameDrawer(activePlan, cropBox, layout, defaultCreateCanvas);

  let videoDecoder: VideoDecoder | null = null;
  let videoEncoder: VideoEncoder | null = null;
  let pipelineError: Error | null = null;

  const encodedSamples: Mp4ReencodedVideoSample[] = [];
  let avcC: Uint8Array | null = null;
  let colorSpace: Mp4ColorSpace | null = null;

  try {
    if (shouldCancel?.()) throw new Error('CLIP_CANCELLED');

    videoEncoder = new VideoEncoder({
      output: (chunk: EncodedVideoChunk, meta?: EncodedVideoChunkMetadata) => {
        try {
          if (meta?.decoderConfig?.description && !avcC) {
            const desc = meta.decoderConfig.description;
            avcC = ArrayBuffer.isView(desc)
              ? new Uint8Array(desc.buffer.slice(desc.byteOffset, desc.byteOffset + desc.byteLength))
              : new Uint8Array(desc.slice(0));
          }
          if (meta?.decoderConfig?.colorSpace && !colorSpace) {
            colorSpace = meta.decoderConfig.colorSpace;
          }
          const data = new Uint8Array(chunk.byteLength);
          chunk.copyTo(data);
          encodedSamples.push({
            data,
            durationUs: chunk.duration && chunk.duration > 0 ? chunk.duration : 33_333,
            isKeyFrame: chunk.type === 'key',
            isAnnexB,
          });
        } catch (err) {
          pipelineError = err instanceof Error ? err : new Error(String(err));
        }
      },
      error: (err: DOMException) => {
        pipelineError = err instanceof Error ? err : new Error(String(err));
      },
    });
    videoEncoder.configure(encoderConfig);

    let lastEncodedTsUs = -1;
    let encodedFrameCount = 0;

    videoDecoder = new VideoDecoder({
      output: (frame: VideoFrame) => {
        try {
          if (shouldCancel?.() || pipelineError || !videoEncoder) return;
          const mappedUs = mapSourceUsToOutputUs(frame.timestamp, segs);
          if (mappedUs === null) {
            return;
          }
          let relUs = mappedUs;
          if (relUs <= lastEncodedTsUs) relUs = lastEncodedTsUs + 1_000;
          lastEncodedTsUs = relUs;

          const durUs = frame.duration && frame.duration > 0 ? frame.duration : 33_333;
          frameDrawer.drawTo(ctx, frame);
          const outFrame = new VideoFrame(canvas as unknown as CanvasImageSource, {
            timestamp: relUs,
            duration: durUs,
          });
          try {
            videoEncoder.encode(outFrame, {
              keyFrame: encodedFrameCount === 0 || encodedFrameCount % 60 === 0,
            });
            encodedFrameCount++;
          } finally {
            outFrame.close();
          }
        } catch (err) {
          pipelineError = err instanceof Error ? err : new Error(String(err));
        } finally {
          frame.close();
        }
      },
      error: (err: DOMException) => {
        pipelineError = err instanceof Error ? err : new Error(String(err));
      },
    });
    videoDecoder.configure(decoderConfig);

    const totalSamples = activePlan.samples.length;
    let lastYield = nowMs();

    for (let i = 0; i < totalSamples; i++) {
      if (shouldCancel?.()) throw new Error('CLIP_CANCELLED');
      if (pipelineError) throw pipelineError;

      await waitForQueue(
        () => Math.max(videoDecoder?.decodeQueueSize ?? 0, videoEncoder?.encodeQueueSize ?? 0),
        MAX_CODEC_QUEUE,
        () => Boolean(shouldCancel?.() || pipelineError)
      );
      if (shouldCancel?.()) throw new Error('CLIP_CANCELLED');
      if (pipelineError) throw pipelineError;

      const s = activePlan.samples[i];
      videoDecoder.decode(
        new EncodedVideoChunk({
          type: s.isKey ? 'key' : 'delta',
          timestamp: s.timestampUs,
          duration: s.durationUs,
          data: s.data,
        })
      );

      if (i % 4 === 0 || i === totalSamples - 1) {
        onProgress?.(0.05 + 0.9 * ((i + 1) / totalSamples));
      }
      if (nowMs() - lastYield >= YIELD_INTERVAL_MS) {
        await new Promise((r) => setTimeout(r, 0));
        lastYield = nowMs();
      }
    }

    await videoDecoder.flush();
    if (shouldCancel?.()) throw new Error('CLIP_CANCELLED');
    if (pipelineError) throw pipelineError;

    await videoEncoder.flush();
    if (shouldCancel?.()) throw new Error('CLIP_CANCELLED');
    if (pipelineError) throw pipelineError;
    if (encodedSamples.length === 0) return null;

    const muxedBytes = muxReencodedVideoWithSourceAudioMp4(mp4Bytes, {
      width: outW,
      height: outH,
      avcC,
      colorSpace,
      videoSamples: encodedSamples,
      startSec,
      endSec,
      includeAudio,
    });
    onProgress?.(1);
    return bytesToBlob(muxedBytes, 'video/mp4');
  } catch (err) {
    if (err instanceof Error && err.message === 'CLIP_CANCELLED') {
      throw err;
    }
    console.warn('[Sticky] Fast WebCodecs MP4 resize failed, falling back to lossless trim:', err);
    return null;
  } finally {
    if (videoDecoder) {
      try {
        if (videoDecoder.state !== 'closed') videoDecoder.close();
      } catch {
        // Ignore
      }
    }
    if (videoEncoder) {
      try {
        if (videoEncoder.state !== 'closed') videoEncoder.close();
      } catch {
        // Ignore
      }
    }
    frameDrawer.dispose();
    canvas.width = 0;
    canvas.height = 0;
  }
};

export const decodeMp4AudioSegmentAt48kHz = async (
  mp4Bytes: Uint8Array,
  startSec: number,
  endSec: number,
  segments?: TimeSegment[] | null
): Promise<{ planar: Float32Array; numberOfChannels: number; numberOfFrames: number } | null> => {
  const decoded = await decodeMp4AudioAt48kHz(mp4Bytes);
  if (!decoded || decoded.length === 0) return null;
  const segs = normalizeTimeSegments(startSec, endSec, segments);
  const numberOfChannels = Math.max(1, Math.min(2, decoded.numberOfChannels));
  const ranges: Array<{ s: number; e: number }> = [];
  let numberOfFrames = 0;
  for (const seg of segs) {
    const s = Math.max(0, Math.floor(seg.start * OPUS_SAMPLE_RATE));
    const e = Math.min(decoded.length, Math.max(s + 1, Math.ceil(seg.end * OPUS_SAMPLE_RATE)));
    if (e > s) {
      ranges.push({ s, e });
      numberOfFrames += e - s;
    }
  }
  if (numberOfFrames <= 0) return null;

  const planar = new Float32Array(numberOfFrames * numberOfChannels);
  for (let ch = 0; ch < numberOfChannels; ch++) {
    const channelData = decoded.getChannelData(ch);
    let dstOff = ch * numberOfFrames;
    for (const r of ranges) {
      planar.set(channelData.subarray(r.s, r.e), dstOff);
      dstOff += r.e - r.s;
    }
  }
  return { planar, numberOfChannels, numberOfFrames };
};

/**
 * Fast WebCodecs (`VideoDecoder` -> `VideoEncoder` VP8/VP9 + optional `AudioEncoder` Opus)
 * WebM exporter powered by `webm-muxer` (~5x-15x faster than real-time MediaRecorder, with
 * accurate Duration, seekable Cues, and optional target resolution).
 * Returns `null` if any required WebCodecs API/codec is unsupported so caller falls back to MediaRecorder.
 */
export const tryEncodeVideoRangeToWebmBytesWebCodecs = async (
  mp4Bytes: Uint8Array,
  options: FastClipExportOptions
): Promise<Uint8Array | null> => {
  const {
    startSec,
    endSec,
    includeAudio,
    maxShortSide,
    crop,
    createCanvas = defaultCreateCanvas,
    predecodedAudio,
    yieldToMain = true,
    onProgress,
    shouldCancel,
  } = options;
  const segs = normalizeTimeSegments(startSec, endSec, options.segments);
  let plan: Mp4VideoDecodePlan | null = null;
  try {
    plan = extractMp4VideoDecoderTrack(mp4Bytes, segs[0].start, segs[segs.length - 1].end);
  } catch {
    return null;
  }
  if (!plan || plan.samples.length === 0) return null;

  const decoderConfig = await probeVideoDecoderConfig(plan);
  if (!decoderConfig) return null;

  const cropBox = resolveCropPixelBox(plan.displayWidth, plan.displayHeight, crop);
  const layout = computeOutputLayout(
    cropBox.sw,
    cropBox.sh,
    maxShortSide,
    Boolean(options.allowUpscale),
    Boolean(options.fitSquare)
  );
  const { width: outW, height: outH } = layout;
  const videoBitrate = Math.max(900_000, Math.min(5_000_000, outW * outH * 4));
  const videoEncChoice = await probeWebmVideoEncoderConfig(outW, outH, videoBitrate);
  if (!videoEncChoice) return null;

  // Prepare optional 48kHz Opus audio track up front so we can fall back cleanly BEFORE encoding video
  let decodedAudio: AudioBuffer | null = null;
  let audioChannels = 0;
  let audioEncoderConfig: AudioEncoderConfig | null = null;

  if (includeAudio) {
    if (
      typeof AudioEncoder !== 'function' ||
      typeof AudioData !== 'function' ||
      typeof AudioEncoder.isConfigSupported !== 'function'
    ) {
      return null;
    }

    if (predecodedAudio && predecodedAudio.numberOfFrames > 0) {
      audioChannels = Math.max(1, Math.min(2, predecodedAudio.numberOfChannels));
    } else {
      decodedAudio = await decodeMp4AudioAt48kHz(mp4Bytes);
      if (shouldCancel?.()) throw new Error('CLIP_CANCELLED');
      if (decodedAudio && decodedAudio.length > 0) {
        audioChannels = Math.max(1, Math.min(2, decodedAudio.numberOfChannels));
      }
    }

    if (audioChannels > 0) {
      const candidateAudio: AudioEncoderConfig = {
        codec: 'opus',
        sampleRate: OPUS_SAMPLE_RATE,
        numberOfChannels: audioChannels,
        bitrate: 128_000,
      };
      try {
        const support = await AudioEncoder.isConfigSupported(candidateAudio);
        if (!support?.supported) {
          return null; // Fall back cleanly to MediaRecorder with audio
        }
        audioEncoderConfig = candidateAudio;
      } catch {
        return null;
      }
    }
  }

  const activePlan = plan;
  const needsCanvasTransform =
    cropBox.isCropped ||
    layout.isLetterboxed ||
    activePlan.rotationDeg !== 0 ||
    outW !== activePlan.codedWidth ||
    outH !== activePlan.codedHeight;

  let canvas: Any2DCanvas | null = null;
  let ctx: Any2DContext | null = null;
  const frameDrawer = needsCanvasTransform
    ? createFrameDrawer(activePlan, cropBox, layout, createCanvas)
    : null;
  if (needsCanvasTransform) {
    canvas = createCanvas(outW, outH);
    ctx = canvas.getContext('2d') as Any2DContext | null;
    if (!ctx) {
      frameDrawer?.dispose();
      return null;
    }
  }

  const target = new ArrayBufferTarget();
  const muxer = new Muxer({
    target,
    video: {
      codec: videoEncChoice.muxCodec,
      width: outW,
      height: outH,
    },
    ...(audioEncoderConfig
      ? {
          audio: {
            codec: 'A_OPUS',
            numberOfChannels: audioChannels,
            sampleRate: OPUS_SAMPLE_RATE,
          },
        }
      : {}),
    firstTimestampBehavior: 'offset',
  });

  let audioEncoder: AudioEncoder | null = null;
  let videoEncoder: VideoEncoder | null = null;
  let videoDecoder: VideoDecoder | null = null;
  let pipelineError: Error | null = null;

  try {
    if (shouldCancel?.()) throw new Error('CLIP_CANCELLED');

    // ── Step A: Encode trimmed 48kHz PCM audio -> Opus (~50-100ms) ──
    if ((predecodedAudio || decodedAudio) && audioEncoderConfig) {
      let totalAudioFrames = 0;
      let startSample = 0;
      const channelDatas: Float32Array[] = [];

      if (predecodedAudio && predecodedAudio.numberOfFrames > 0) {
        totalAudioFrames = predecodedAudio.numberOfFrames;
        for (let ch = 0; ch < audioChannels; ch++) {
          const chOff = ch * totalAudioFrames;
          channelDatas.push(predecodedAudio.planar.subarray(chOff, chOff + totalAudioFrames));
        }
      } else if (decodedAudio) {
        const ranges: Array<{ s: number; e: number }> = [];
        for (const seg of segs) {
          const s = Math.max(0, Math.floor(seg.start * OPUS_SAMPLE_RATE));
          const e = Math.min(
            decodedAudio.length,
            Math.max(s + 1, Math.ceil(seg.end * OPUS_SAMPLE_RATE))
          );
          if (e > s) {
            ranges.push({ s, e });
            totalAudioFrames += e - s;
          }
        }
        startSample = 0;
        for (let ch = 0; ch < audioChannels; ch++) {
          const src = decodedAudio.getChannelData(ch);
          const merged = new Float32Array(totalAudioFrames);
          let off = 0;
          for (const r of ranges) {
            merged.set(src.subarray(r.s, r.e), off);
            off += r.e - r.s;
          }
          channelDatas.push(merged);
        }
      }

      if (totalAudioFrames > 0) {
        audioEncoder = new AudioEncoder({
          output: (chunk: EncodedAudioChunk, meta?: EncodedAudioChunkMetadata) => {
            try {
              muxer.addAudioChunk(chunk, meta);
            } catch (err) {
              pipelineError = err instanceof Error ? err : new Error(String(err));
            }
          },
          error: (err: DOMException) => {
            pipelineError = err instanceof Error ? err : new Error(String(err));
          },
        });
        audioEncoder.configure(audioEncoderConfig);

        for (let offset = 0; offset < totalAudioFrames; offset += OPUS_CHUNK_FRAMES) {
          if (shouldCancel?.()) throw new Error('CLIP_CANCELLED');
          if (pipelineError) throw pipelineError;

          const count = Math.min(OPUS_CHUNK_FRAMES, totalAudioFrames - offset);
          const planar = new Float32Array(count * audioChannels);
          for (let ch = 0; ch < audioChannels; ch++) {
            const srcStart = predecodedAudio ? offset : startSample + offset;
            planar.set(
              channelDatas[ch].subarray(srcStart, srcStart + count),
              ch * count
            );
          }

          await waitForQueue(
            () => audioEncoder?.encodeQueueSize ?? 0,
            MAX_CODEC_QUEUE,
            () => Boolean(shouldCancel?.() || pipelineError)
          );
          if (shouldCancel?.()) throw new Error('CLIP_CANCELLED');
          if (pipelineError) throw pipelineError;

          const audioData = new AudioData({
            format: 'f32-planar',
            sampleRate: OPUS_SAMPLE_RATE,
            numberOfFrames: count,
            numberOfChannels: audioChannels,
            timestamp: Math.round((offset / OPUS_SAMPLE_RATE) * 1_000_000),
            data: planar,
          });
          try {
            audioEncoder.encode(audioData);
          } finally {
            audioData.close();
          }
        }

        await audioEncoder.flush();
        audioEncoder.close();
        audioEncoder = null;
        if (pipelineError) throw pipelineError;
      }
    }

    onProgress?.(audioEncoderConfig ? 0.12 : 0.04);

    // ── Step B: Stream decode MP4 video -> encode VP8/VP9 -> muxer ──
    videoEncoder = new VideoEncoder({
      output: (chunk: EncodedVideoChunk, meta?: EncodedVideoChunkMetadata) => {
        try {
          muxer.addVideoChunk(chunk, meta);
        } catch (err) {
          pipelineError = err instanceof Error ? err : new Error(String(err));
        }
      },
      error: (err: DOMException) => {
        pipelineError = err instanceof Error ? err : new Error(String(err));
      },
    });
    videoEncoder.configure(videoEncChoice.config);

    let lastEncodedTsUs = -1;
    let encodedFrameCount = 0;

    videoDecoder = new VideoDecoder({
      output: (frame: VideoFrame) => {
        try {
          if (shouldCancel?.() || pipelineError || !videoEncoder) return;
          const mappedUs = mapSourceUsToOutputUs(frame.timestamp, segs);
          if (mappedUs === null) {
            return;
          }
          let relUs = mappedUs;
          if (relUs <= lastEncodedTsUs) {
            relUs = lastEncodedTsUs + 1_000;
          }
          lastEncodedTsUs = relUs;

          const durUs = frame.duration && frame.duration > 0 ? frame.duration : 33_333;
          let encodeFrame: VideoFrame;
          if (needsCanvasTransform && ctx && canvas && frameDrawer) {
            frameDrawer.drawTo(ctx, frame);
            encodeFrame = new VideoFrame(canvas as unknown as CanvasImageSource, {
              timestamp: relUs,
              duration: durUs,
            });
          } else {
            // Zero-copy GPU-to-GPU frame wrap with rebased clip timestamp
            encodeFrame = new VideoFrame(frame, {
              timestamp: relUs,
              duration: durUs,
            });
          }

          try {
            videoEncoder.encode(encodeFrame, {
              keyFrame: encodedFrameCount === 0 || encodedFrameCount % 60 === 0,
            });
            encodedFrameCount++;
          } finally {
            encodeFrame.close();
          }
        } catch (err) {
          pipelineError = err instanceof Error ? err : new Error(String(err));
        } finally {
          frame.close();
        }
      },
      error: (err: DOMException) => {
        pipelineError = err instanceof Error ? err : new Error(String(err));
      },
    });
    videoDecoder.configure(decoderConfig);

    const totalSamples = activePlan.samples.length;
    const baseProgress = audioEncoderConfig ? 0.12 : 0.04;
    const progressSpan = 0.96 - baseProgress;
    let lastYield = nowMs();

    for (let i = 0; i < totalSamples; i++) {
      if (shouldCancel?.()) throw new Error('CLIP_CANCELLED');
      if (pipelineError) throw pipelineError;

      await waitForQueue(
        () =>
          Math.max(
            videoDecoder?.decodeQueueSize ?? 0,
            videoEncoder?.encodeQueueSize ?? 0
          ),
        MAX_CODEC_QUEUE,
        () => Boolean(shouldCancel?.() || pipelineError)
      );
      if (shouldCancel?.()) throw new Error('CLIP_CANCELLED');
      if (pipelineError) throw pipelineError;

      const s = activePlan.samples[i];
      videoDecoder.decode(
        new EncodedVideoChunk({
          type: s.isKey ? 'key' : 'delta',
          timestamp: s.timestampUs,
          duration: s.durationUs,
          data: s.data,
        })
      );

      if (i % 4 === 0 || i === totalSamples - 1) {
        onProgress?.(baseProgress + progressSpan * ((i + 1) / totalSamples));
      }

      if (yieldToMain && nowMs() - lastYield >= YIELD_INTERVAL_MS) {
        await new Promise((r) => setTimeout(r, 0));
        lastYield = nowMs();
      }
    }

    await videoDecoder.flush();
    if (shouldCancel?.()) throw new Error('CLIP_CANCELLED');
    if (pipelineError) throw pipelineError;
    if (encodedFrameCount === 0) return null;

    await videoEncoder.flush();
    if (shouldCancel?.()) throw new Error('CLIP_CANCELLED');
    if (pipelineError) throw pipelineError;

    muxer.finalize();
    onProgress?.(1);
    return new Uint8Array(target.buffer);
  } catch (err) {
    if (err instanceof Error && err.message === 'CLIP_CANCELLED') {
      throw err;
    }
    console.warn('[Sticky] Fast WebCodecs WebM path failed, falling back to MediaRecorder:', err);
    return null;
  } finally {
    if (videoDecoder) {
      try {
        if (videoDecoder.state !== 'closed') videoDecoder.close();
      } catch {
        // Ignore
      }
    }
    if (videoEncoder) {
      try {
        if (videoEncoder.state !== 'closed') videoEncoder.close();
      } catch {
        // Ignore
      }
    }
    if (audioEncoder) {
      try {
        if (audioEncoder.state !== 'closed') audioEncoder.close();
      } catch {
        // Ignore
      }
    }
    frameDrawer?.dispose();
    if (canvas) {
      canvas.width = 0;
      canvas.height = 0;
    }
  }
};

export const tryExportVideoRangeToWebmWebCodecs = async (
  mp4Bytes: Uint8Array,
  options: FastClipExportOptions
): Promise<Blob | null> => {
  const bytes = await tryEncodeVideoRangeToWebmBytesWebCodecs(mp4Bytes, options);
  return bytes ? bytesToBlob(bytes, 'video/webm') : null;
};
