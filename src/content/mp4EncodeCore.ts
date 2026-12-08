import {
  cloneToOwnUint8Array,
  getImageDecoderCtor,
  isGifBytes,
  type GifEncodeOptions,
} from './gifEncodeCore';
import { FastMp4Writer, isMp4Bytes, type Mp4ColorSpace } from './mp4Writer';

export { isMp4Bytes };

export type Mp4EncodeOptions = GifEncodeOptions;

interface EncodedVideoChunkLike {
  readonly type: 'key' | 'delta';
  readonly timestamp: number;
  readonly duration: number | null;
  readonly byteLength: number;
  copyTo(destination: AllowSharedBufferSource): void;
}

interface VideoDecoderConfigLike {
  codec?: string;
  description?: AllowSharedBufferSource;
  colorSpace?: Mp4ColorSpace;
}

interface EncodedVideoChunkMetadataLike {
  decoderConfig?: VideoDecoderConfigLike;
}

interface VideoEncoderConfigLike {
  codec: string;
  width: number;
  height: number;
  bitrate?: number;
  framerate?: number;
  hardwareAcceleration?: 'no-preference' | 'prefer-hardware' | 'prefer-software';
  latencyMode?: 'quality' | 'realtime';
  bitrateMode?: 'constant' | 'variable' | 'quantizer';
  avc?: { format: 'avc' | 'annexb' };
}

interface VideoEncoderInstance {
  readonly state: 'unconfigured' | 'configured' | 'closed';
  readonly encodeQueueSize: number;
  ondequeue: (() => void) | null;
  configure(config: VideoEncoderConfigLike): void;
  encode(frame: VideoFrameInstance, options?: { keyFrame?: boolean }): void;
  flush(): Promise<void>;
  close(): void;
}

interface VideoEncoderConstructor {
  new (init: {
    output: (chunk: EncodedVideoChunkLike, metadata?: EncodedVideoChunkMetadataLike) => void;
    error: (err: Error) => void;
  }): VideoEncoderInstance;
  isConfigSupported(
    config: VideoEncoderConfigLike
  ): Promise<{ supported?: boolean; config?: VideoEncoderConfigLike }>;
}

interface VideoFrameInstance {
  close(): void;
}

interface VideoFrameConstructor {
  new (
    image: CanvasImageSource,
    init: { timestamp: number; duration?: number }
  ): VideoFrameInstance;
}

type Any2DCanvas = HTMLCanvasElement | OffscreenCanvas;
type Any2DContext = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

const YIELD_INTERVAL_MS = 32;
const MIN_FRAME_DURATION_US = 10_000;
const DEFAULT_FRAME_DURATION_US = 100_000;
const KEYFRAME_INTERVAL_FRAMES = 30;
const MAX_ENCODE_QUEUE_SIZE = 6;
const MP4_BACKGROUND_COLOR = '#000000';

const nowMs = (): number =>
  typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();

const getVideoEncoderCtor = (): VideoEncoderConstructor | undefined =>
  (globalThis as unknown as { VideoEncoder?: VideoEncoderConstructor }).VideoEncoder;

const getVideoFrameCtor = (): VideoFrameConstructor | undefined =>
  (globalThis as unknown as { VideoFrame?: VideoFrameConstructor }).VideoFrame;

const extractBufferSourceBytes = (src: AllowSharedBufferSource): Uint8Array => {
  if (ArrayBuffer.isView(src)) {
    const out = new Uint8Array(src.byteLength);
    const view = new Uint8Array(src.buffer, src.byteOffset, src.byteLength);
    for (let i = 0; i < src.byteLength; i++) {
      out[i] = view[i];
    }
    return out;
  }
  return cloneToOwnUint8Array(src as ArrayBuffer);
};

const toEvenDimension = (size: number): number => {
  const safe = Math.max(16, Math.round(size));
  return safe % 2 === 0 ? safe : safe + 1;
};

const pickAvcLevelHex = (width: number, height: number): string => {
  const macroblocks = Math.ceil(width / 16) * Math.ceil(height / 16);
  if (macroblocks <= 3600) return '1f'; // Level 3.1 (up to 1280x720)
  if (macroblocks <= 8192) return '28'; // Level 4.0 (up to 1920x1080)
  return '33'; // Level 5.1 (up to 4K)
};

const buildCandidateConfigs = (
  width: number,
  height: number,
  bitrate: number,
  framerate: number,
  forceSoftware: boolean
): VideoEncoderConfigLike[] => {
  const level = pickAvcLevelHex(width, height);
  // Prefer Baseline / Constrained Baseline first: zero B-frames & broadest device/app compatibility.
  // Use `latencyMode: 'realtime'` on Main/High profiles to prevent B-frame timestamp reordering.
  const profiles: Array<{ codec: string; latencyMode?: 'realtime' }> = [
    { codec: `avc1.4200${level}` },
    { codec: `avc1.42e0${level}` },
    { codec: `avc1.4d00${level}`, latencyMode: 'realtime' },
    { codec: `avc1.6400${level}`, latencyMode: 'realtime' },
  ];

  const hwModes: Array<'no-preference' | 'prefer-software'> = forceSoftware
    ? ['prefer-software']
    : ['no-preference', 'prefer-software'];
  const avcFormats: Array<'avc' | 'annexb'> = ['avc', 'annexb'];

  const candidates: VideoEncoderConfigLike[] = [];
  for (const avcFormat of avcFormats) {
    for (const hw of hwModes) {
      for (const p of profiles) {
        const base: VideoEncoderConfigLike = {
          codec: p.codec,
          width,
          height,
          bitrate,
          framerate,
          hardwareAcceleration: hw,
          avc: { format: avcFormat },
          ...(p.latencyMode ? { latencyMode: p.latencyMode } : {}),
        };
        candidates.push({ ...base, bitrateMode: 'variable' });
        candidates.push(base);
      }
    }
  }
  return candidates;
};

const selectSupportedAvcConfig = async (
  VideoEncoderCtor: VideoEncoderConstructor,
  width: number,
  height: number,
  bitrate: number,
  framerate: number,
  forceSoftware: boolean
): Promise<VideoEncoderConfigLike | null> => {
  const candidates = buildCandidateConfigs(width, height, bitrate, framerate, forceSoftware);
  for (const candidate of candidates) {
    try {
      const result = await VideoEncoderCtor.isConfigSupported(candidate);
      if (result && result.supported) {
        return candidate;
      }
    } catch {
      // Try next candidate
    }
  }
  return null;
};

let cachedMp4Support: boolean | null = null;
let pendingMp4SupportProbe: Promise<boolean> | null = null;

/**
 * Synchronous API presence check for WebCodecs animated-to-MP4 encoding.
 * Immediately returns `false` on environments without WebCodecs (e.g. Firefox for Android).
 */
export const hasWebCodecsMp4Apis = (): boolean => {
  const VideoEncoderCtor = getVideoEncoderCtor();
  return Boolean(
    getImageDecoderCtor() &&
      VideoEncoderCtor &&
      typeof VideoEncoderCtor.isConfigSupported === 'function' &&
      getVideoFrameCtor()
  );
};

/**
 * Probes actual H.264 `VideoEncoder` support asynchronously and caches the result.
 */
export const probeMp4EncodingSupport = (): Promise<boolean> => {
  if (cachedMp4Support !== null) {
    return Promise.resolve(cachedMp4Support);
  }
  if (pendingMp4SupportProbe) {
    return pendingMp4SupportProbe;
  }

  pendingMp4SupportProbe = (async () => {
    if (!hasWebCodecsMp4Apis()) {
      cachedMp4Support = false;
      return false;
    }
    const VideoEncoderCtor = getVideoEncoderCtor()!;
    try {
      const supported = await selectSupportedAvcConfig(
        VideoEncoderCtor,
        256,
        256,
        600_000,
        30,
        false
      );
      cachedMp4Support = supported !== null;
    } catch {
      cachedMp4Support = false;
    }
    return cachedMp4Support;
  })().finally(() => {
    pendingMp4SupportProbe = null;
  });

  return pendingMp4SupportProbe;
};

/**
 * Returns the cached MP4 support result if already probed, otherwise falls back
 * to the synchronous WebCodecs API presence check (`hasWebCodecsMp4Apis()`).
 */
export const isMp4EncodingSupportedSync = (): boolean => {
  if (cachedMp4Support !== null) {
    return cachedMp4Support;
  }
  return hasWebCodecsMp4Apis();
};

/**
 * Resets cached MP4 support probe state (intended for unit tests).
 */
export const resetMp4SupportCache = (): void => {
  cachedMp4Support = null;
  pendingMp4SupportProbe = null;
};

const runMp4EncodePass = async (
  bytes: Uint8Array,
  createCanvas: (width: number, height: number) => Any2DCanvas,
  options: Mp4EncodeOptions | undefined,
  forceSoftware: boolean,
  onHardwarePreferenceUsed?: () => void
): Promise<Uint8Array | null> => {
  const ImageDecoderCtor = getImageDecoderCtor();
  const VideoEncoderCtor = getVideoEncoderCtor();
  const VideoFrameCtor = getVideoFrameCtor();

  if (!ImageDecoderCtor || !VideoEncoderCtor || !VideoFrameCtor) {
    throw new Error('WebCodecs ImageDecoder/VideoEncoder is not supported in this browser');
  }

  const shouldCancel = options?.shouldCancel;
  const yieldToMain = options?.yieldToMain ?? true;
  if (shouldCancel?.()) return null;

  const inputMime = isGifBytes(bytes) ? 'image/gif' : 'image/webp';
  const decoder = new ImageDecoderCtor({ data: bytes, type: inputMime });
  let canvas: Any2DCanvas | null = null;
  let encoder: VideoEncoderInstance | null = null;

  try {
    await decoder.tracks.ready;
    if (shouldCancel?.()) return null;

    const track = decoder.tracks.selectedTrack;
    const frameCount = Math.max(1, track?.frameCount ?? 1);

    let srcWidth = 0;
    let srcHeight = 0;
    let encWidth = 0;
    let encHeight = 0;
    let ctx: Any2DContext | null = null;
    let writer: FastMp4Writer | null = null;
    let isAnnexB = false;
    let encoderError: Error | null = null;
    let timestampUs = 0;
    let encodedFrameIndex = 0;
    let lastYieldTime = nowMs();

    const durationByTimestampUs = new Map<number, number>();
    const pendingDurationsUs: number[] = [];

    const waitForEncoderQueue = async (enc: VideoEncoderInstance): Promise<void> => {
      if (enc.encodeQueueSize < MAX_ENCODE_QUEUE_SIZE || encoderError || shouldCancel?.()) {
        return;
      }
      await new Promise<void>((resolve) => {
        let settled = false;
        const done = () => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          if (enc.ondequeue === onDequeue) {
            enc.ondequeue = null;
          }
          resolve();
        };
        const onDequeue = () => {
          if (enc.encodeQueueSize < MAX_ENCODE_QUEUE_SIZE) {
            done();
          }
        };
        const timer = setTimeout(done, 12);
        enc.ondequeue = onDequeue;
      });
    };

    for (let frameIndex = 0; frameIndex < frameCount; frameIndex++) {
      if (shouldCancel?.()) return null;
      if (encoderError) throw encoderError;

      const { image: frame } = await decoder.decode({ frameIndex });
      try {
        const fw = frame.displayWidth || frame.codedWidth || 0;
        const fh = frame.displayHeight || frame.codedHeight || 0;
        if (fw <= 0 || fh <= 0) continue;

        const rawDurationUs =
          frame.duration && frame.duration > 0 ? frame.duration : DEFAULT_FRAME_DURATION_US;
        const durationUs = Math.max(MIN_FRAME_DURATION_US, Math.round(rawDurationUs));

        if (!ctx || !encoder || !writer) {
          srcWidth = fw;
          srcHeight = fh;
          encWidth = toEvenDimension(fw);
          encHeight = toEvenDimension(fh);

          const bitrate = Math.max(400_000, Math.min(8_000_000, Math.round(encWidth * encHeight * 8)));
          const framerate = Math.max(1, Math.min(60, Math.round(1_000_000 / durationUs)));

          const config = await selectSupportedAvcConfig(
            VideoEncoderCtor,
            encWidth,
            encHeight,
            bitrate,
            framerate,
            forceSoftware
          );
          if (!config) {
            throw new Error('No supported H.264 VideoEncoder configuration available');
          }
          if (config.hardwareAcceleration !== 'prefer-software') {
            onHardwarePreferenceUsed?.();
          }
          if (shouldCancel?.()) return null;

          isAnnexB = config.avc?.format === 'annexb';
          canvas = createCanvas(encWidth, encHeight);
          ctx = canvas.getContext('2d') as Any2DContext | null;
          if (!ctx) {
            throw new Error('Failed to initialize 2D canvas context for MP4 encoding');
          }

          const mp4Writer = new FastMp4Writer(encWidth, encHeight);
          writer = mp4Writer;

          encoder = new VideoEncoderCtor({
            output: (chunk, metadata) => {
              try {
                if (metadata?.decoderConfig?.description) {
                  mp4Writer.setAvcConfig(
                    extractBufferSourceBytes(metadata.decoderConfig.description)
                  );
                }
                if (metadata?.decoderConfig?.colorSpace) {
                  mp4Writer.setColorSpace(metadata.decoderConfig.colorSpace);
                }

                const chunkBytes = new Uint8Array(chunk.byteLength);
                chunk.copyTo(chunkBytes);

                const mappedDuration = durationByTimestampUs.get(chunk.timestamp);
                if (mappedDuration !== undefined) {
                  durationByTimestampUs.delete(chunk.timestamp);
                }
                const fallbackQueued = pendingDurationsUs.shift();
                const chunkDurationUs =
                  chunk.duration && chunk.duration > 0
                    ? chunk.duration
                    : (mappedDuration ?? fallbackQueued ?? DEFAULT_FRAME_DURATION_US);

                mp4Writer.addSample({
                  data: chunkBytes,
                  durationUs: chunkDurationUs,
                  isKeyFrame: chunk.type === 'key',
                  isAnnexB,
                });
              } catch (err) {
                encoderError = err instanceof Error ? err : new Error(String(err));
              }
            },
            error: (err) => {
              encoderError = err instanceof Error ? err : new Error(String(err));
            },
          });

          encoder.configure(config);
        }

        // Composite onto opaque black (#000000) background so transparent pixels render cleanly in H.264
        ctx.fillStyle = MP4_BACKGROUND_COLOR;
        ctx.fillRect(0, 0, encWidth, encHeight);
        ctx.drawImage(frame as unknown as CanvasImageSource, 0, 0, srcWidth, srcHeight);

        await waitForEncoderQueue(encoder);
        if (shouldCancel?.()) return null;
        if (encoderError) throw encoderError;

        durationByTimestampUs.set(timestampUs, durationUs);
        pendingDurationsUs.push(durationUs);

        const videoFrame = new VideoFrameCtor(canvas as unknown as CanvasImageSource, {
          timestamp: timestampUs,
          duration: durationUs,
        });
        try {
          encoder.encode(videoFrame, {
            keyFrame: encodedFrameIndex === 0 || encodedFrameIndex % KEYFRAME_INTERVAL_FRAMES === 0,
          });
        } finally {
          videoFrame.close();
        }

        timestampUs += durationUs;
        encodedFrameIndex++;
      } finally {
        frame.close();
      }

      if (yieldToMain) {
        const now = nowMs();
        if (now - lastYieldTime >= YIELD_INTERVAL_MS) {
          await new Promise((r) => setTimeout(r, 0));
          lastYieldTime = nowMs();
        }
      }
    }

    if (shouldCancel?.() || !encoder || !writer || encodedFrameIndex === 0) {
      return null;
    }

    await encoder.flush();
    if (shouldCancel?.()) return null;
    if (encoderError) throw encoderError;

    return writer.finish();
  } finally {
    if (encoder) {
      try {
        if (encoder.state !== 'closed') {
          encoder.close();
        }
      } catch {
        // Ignore close errors after encoder failure
      }
    }
    decoder.close();
    if (canvas) {
      canvas.width = 0;
      canvas.height = 0;
    }
  }
};

/**
 * High-performance animated WebP / GIF -> H.264 MP4 encoder using WebCodecs (`ImageDecoder` + `VideoEncoder`)
 * and zero-dependency faststart `FastMp4Writer`.
 * Composites transparent stickers onto a solid `#000000` black background and automatically falls back
 * to software H.264 encoding if hardware encoding fails at runtime.
 */
export const encodeAnimatedStickerBytesToMp4 = async (
  bytes: Uint8Array,
  createCanvas: (width: number, height: number) => Any2DCanvas,
  options?: Mp4EncodeOptions
): Promise<Uint8Array | null> => {
  let usedHardwarePreference = false;
  try {
    return await runMp4EncodePass(bytes, createCanvas, options, false, () => {
      usedHardwarePreference = true;
    });
  } catch (err) {
    if (!usedHardwarePreference || options?.shouldCancel?.()) {
      throw err;
    }
    // Retry once forcing software H.264 in case a GPU encoder failed during configure/flush
    try {
      return await runMp4EncodePass(bytes, createCanvas, options, true);
    } catch {
      throw err;
    }
  }
};
