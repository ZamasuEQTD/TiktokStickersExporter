import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

vi.mock('webextension-polyfill', () => ({
  default: {
    runtime: {
      getURL: (p: string) => `chrome-extension://mock-id/${p}`,
      sendMessage: vi.fn(),
    },
  },
}));
import {
  base64ToBytes,
  convertAnimatedStickerToMp4,
  convertAnimatedStickerToMp4Bytes,
  convertAnimatedWebpToGif,
  convertAnimatedWebpToGifBytes,
  convertStickerBlob,
  isAnimatedStickerBlob,
  isAnimatedWebpBytes,
  isGifBytes,
  isMp4Bytes,
  isMp4EncodingSupportedSync,
  probeMp4EncodingSupport,
  readBlobBytes,
  resetMp4SupportCache,
} from '../../src/content/converter';
import { bytesToBase64 } from '../../src/content/gifEncodeCore';
import { FastGifWriter } from '../../src/content/gifWriter';
import {
  buildAvcCFromSpsPps,
  FastMp4Writer,
  splitAnnexBNalus,
} from '../../src/content/mp4Writer';
import { STORAGE_KEYS } from '../../src/content/selectors';
import {
  clearAllAppStorage,
  getAnimatedFormat,
  getDefaultDownloadFormatConfig,
  getStaticFormat,
  resetStorageCache,
  saveConversationScanState,
  setAnimatedFormat,
  setStaticFormat,
} from '../../src/content/storage';
import { showMobileDownloadOptionsBottomSheet } from '../../src/content/ui/mobileDownloadSheet';
import { showSettingsModal } from '../../src/content/ui/settingsModal';
import { showCustomConfirm } from '../../src/content/ui/stickersModal';

const STATIC_WEBP_B64 =
  'UklGRpwAAABXRUJQVlA4TJAAAAAvT8ATEBcgEEjyJxh0GIFAksz+VHsIBJL8IUacYf4D7h0wjm0rDcOSUugHIiVQBU1k71om8n5cNxH9Z+S2jSNO23ZdPYJd4rAzGCI2w8HBueAYjQKjm6N7jajw1roTHiKQY0Wg1JiSwZeUOaAI03KG0vH/yGb//rJuLOvLsg4t69Wyri3q37JOLuvpsu5ezWA=';
const ANIMATED_WEBP_B64 =
  'UklGRiQCAABXRUJQVlA4WAoAAAASAAAATwAATwAAQU5JTQYAAAAAAAAAAABBTk1GpgAAAAQAAAQAADgAADgAAGQAAANWUDhMjgAAAC84AA4QFyAQSALaX2Q5AUli/z+HQCBJcskp5z+gewPb2LaivCGkFPsB1BKsgibM9+116fafhmYR/Vfktm2jdI+b9QkgkyRJegAA+WwOt9metiaEEEIIYea1j+HZ6JDP2Zg8cm3RenTH3moFthPrAlsw2TXnT/Oj+/t8jKjMs0y7dEGaIj1SlkkHXxiq/AVBTk1GnAAAAAYAAAQAADgAADgAAGQAAAFWUDhMgwAAAC84AA4QFyAQSALbfsn5n//5D7gJbGPbivKGkFLsB1BLsAqaMN+316XbfxqaRfRfkdu2jdI9btYngEySJOkBAOSzOdxme9qaEEIIIYSZ1z6GZ6NDPmdj8si1RevRHXurFdhOrAtswWTXnD/Nj+7v8zGiMs8y7dIFaYr0SFkmHXxhqPIXAEFOTUamAAAACAAABAAAOAAAOAAAZAAAAFZQOEyOAAAALzgADhAXIBBIAt1uaYFAkvQSUwsJEqr/v5rnP6B/AdvYtqK8IaQU+wHUEqyCJsz37XXp9p+GZhH9V+S2baN0j5v1CSCTJEl6AAD5bA632Z62JoQQQghh5rWP4dnokM/ZmDxybdF6dMfeagW2E+sCWzDZNedP86P7+3yMqMyzTLt0QZoiPVKWSQdfGKr8BQ==';

const fromB64 = (b64: string): Uint8Array => Uint8Array.from(Buffer.from(b64, 'base64'));
const toArrayBuffer = (bytes: Uint8Array): ArrayBuffer =>
  bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;

describe('converter & format selection', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
    document.head.innerHTML = '';
    localStorage.clear();
    localStorage.setItem(STORAGE_KEYS.language, 'en');
    resetStorageCache();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    resetMp4SupportCache();
    delete (globalThis as unknown as { ImageDecoder?: unknown }).ImageDecoder;
    delete (globalThis as unknown as { VideoEncoder?: unknown }).VideoEncoder;
    delete (globalThis as unknown as { VideoFrame?: unknown }).VideoFrame;
  });

  it('detects static vs animated WebP and GIF89a headers accurately without decoding', async () => {
    const staticBytes = fromB64(STATIC_WEBP_B64);
    const animBytes = fromB64(ANIMATED_WEBP_B64);
    const gifBytes = new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0x01, 0x00]);
    const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

    expect(isAnimatedWebpBytes(staticBytes)).toBe(false);
    expect(isAnimatedWebpBytes(animBytes)).toBe(true);
    expect(isGifBytes(gifBytes)).toBe(true);
    expect(isGifBytes(pngBytes)).toBe(false);

    expect(await isAnimatedStickerBlob(new Blob([toArrayBuffer(staticBytes)], { type: 'image/webp' }))).toBe(
      false
    );
    expect(await isAnimatedStickerBlob(new Blob([toArrayBuffer(animBytes)], { type: 'image/webp' }))).toBe(
      true
    );
    expect(await isAnimatedStickerBlob(new Blob([toArrayBuffer(gifBytes)], { type: 'image/gif' }))).toBe(
      true
    );
    expect(await isAnimatedStickerBlob(new Blob([toArrayBuffer(pngBytes)], { type: 'image/png' }))).toBe(
      false
    );
  });

  it('persists static and animated format preferences and resets them on clearAllAppStorage', () => {
    expect(getStaticFormat()).toBe('original');
    expect(getAnimatedFormat()).toBe('original');
    expect(getDefaultDownloadFormatConfig()).toEqual({
      staticFormat: 'original',
      animatedFormat: 'original',
    });

    setStaticFormat('png');
    setAnimatedFormat('gif');
    expect(getStaticFormat()).toBe('png');
    expect(getAnimatedFormat()).toBe('gif');
    expect(getDefaultDownloadFormatConfig()).toEqual({
      staticFormat: 'png',
      animatedFormat: 'gif',
    });

    setStaticFormat('jpeg');
    expect(getStaticFormat()).toBe('jpeg');

    setAnimatedFormat('mp4');
    expect(getAnimatedFormat()).toBe('mp4');
    expect(getDefaultDownloadFormatConfig()).toEqual({
      staticFormat: 'jpeg',
      animatedFormat: 'mp4',
    });

    clearAllAppStorage();
    expect(getStaticFormat()).toBe('original');
    expect(getAnimatedFormat()).toBe('original');
  });

  it('fast-paths original/original conversion and falls back safely when ImageDecoder is unavailable', async () => {
    const animBlob = new Blob([toArrayBuffer(fromB64(ANIMATED_WEBP_B64))], { type: 'image/webp' });
    const fast = await convertStickerBlob(animBlob, 'webp', {
      staticFormat: 'original',
      animatedFormat: 'original',
    });
    expect(fast.blob).toBe(animBlob);
    expect(fast.ext).toBe('webp');

    // Without ImageDecoder in jsdom, animated -> gif gracefully returns original webp
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const fallback = await convertStickerBlob(animBlob, 'webp', {
      staticFormat: 'original',
      animatedFormat: 'gif',
    });
    expect(fallback.blob).toBe(animBlob);
    expect(fallback.ext).toBe('webp');
    expect(warnSpy).toHaveBeenCalled();
  });

  it('encodes multi-frame transparent animated WebP to valid binary GIF89a with gifenc', async () => {
    let decodedFrames = 0;
    let closedFrames = 0;
    let decoderClosed = false;

    class MockImageDecoder {
      tracks = {
        ready: Promise.resolve(),
        selectedTrack: { frameCount: 2 },
      };
      async decode({ frameIndex = 0 }: { frameIndex?: number } = {}) {
        decodedFrames++;
        return {
          image: {
            displayWidth: 4,
            displayHeight: 4,
            duration: frameIndex === 0 ? 100_000 : 120_000,
            close() {
              closedFrames++;
            },
          },
        };
      }
      close() {
        decoderClosed = true;
      }
    }

    (globalThis as unknown as { ImageDecoder?: unknown }).ImageDecoder = MockImageDecoder;

    // Mock 2D canvas context in jsdom returning 4x4 RGBA with transparent corner pixel
    const rgba = new Uint8ClampedArray(4 * 4 * 4);
    for (let p = 0; p < 16; p++) {
      rgba[p * 4] = p === 0 ? 0 : 254;
      rgba[p * 4 + 1] = p === 0 ? 0 : 44;
      rgba[p * 4 + 2] = p === 0 ? 0 : 85;
      rgba[p * 4 + 3] = p === 0 ? 0 : 255;
    }

    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
      clearRect: vi.fn(),
      drawImage: vi.fn(),
      getImageData: () => ({ data: rgba }),
    } as unknown as CanvasRenderingContext2D);

    const animBlob = new Blob([toArrayBuffer(fromB64(ANIMATED_WEBP_B64))], { type: 'image/webp' });
    const gifBlob = await convertAnimatedWebpToGif(animBlob);

    expect(gifBlob.type).toBe('image/gif');
    const outBytes = await readBlobBytes(gifBlob);
    expect(isGifBytes(outBytes)).toBe(true);
    // Strictly single-pass sequential decode (never seeks/rewinds ImageDecoder)
    expect(decodedFrames).toBe(2);
    expect(closedFrames).toBe(2);
    expect(decoderClosed).toBe(true);
  });

  it('exposes format selectors in Settings and top-left Scan + Desktop format bar in Stickers Modal', async () => {
    Object.defineProperty(window, 'innerWidth', { value: 1280, configurable: true });
    Object.defineProperty(window.screen, 'width', { value: 1280, configurable: true });
    Object.defineProperty(window.screen, 'height', { value: 800, configurable: true });
    Object.defineProperty(navigator, 'maxTouchPoints', { value: 0, configurable: true });

    showSettingsModal({
      onLanguageChanged: () => {},
      onResetIndivButtonsVisual: () => {},
      onRefreshUI: () => {},
    });

    const staticSel = document.querySelector(
      'select[data-setting="static-format"]'
    ) as HTMLSelectElement;
    const animSel = document.querySelector(
      'select[data-setting="animated-format"]'
    ) as HTMLSelectElement;
    expect(staticSel).not.toBeNull();
    expect(animSel).not.toBeNull();

    staticSel.value = 'png';
    staticSel.dispatchEvent(new Event('change'));
    animSel.value = 'gif';
    animSel.dispatchEvent(new Event('change'));

    expect(getStaticFormat()).toBe('png');
    expect(getAnimatedFormat()).toBe('gif');

    document.body.innerHTML = '';

    const convId = 'fmt_chat';
    saveConversationScanState({
      conversationId: convId,
      hasReachedBeginning: false,
      lastScanTimestamp: Date.now(),
      newestKnownStickerId: null,
      stickers: [
        {
          id: 'https://cdn.tiktok.com/s1.webp',
          url: 'https://cdn.tiktok.com/s1.webp',
          dateKey: 'October 20, 2026',
          discoveredAt: 1000,
        },
      ],
    });

    const modalPromise = showCustomConfirm(
      ['https://cdn.tiktok.com/s1.webp'],
      [],
      convId,
      { onRequestScan: () => {} }
    );

    // Scan button sits in the section toolbar right next to Go to date
    const toolbar = document.querySelector('.tt-section-toolbar')!;
    expect(toolbar).not.toBeNull();
    expect(toolbar.querySelector('.tt-modal-scan-btn')).not.toBeNull();

    // Format bar starts pre-filled with Settings defaults (PNG + GIF)
    const pngPill = document.querySelector(
      '.tt-format-pill[data-format-group="static"][data-format-value="png"]'
    ) as HTMLButtonElement;
    const jpgPill = document.querySelector(
      '.tt-format-pill[data-format-group="static"][data-format-value="jpeg"]'
    ) as HTMLButtonElement;
    const gifPill = document.querySelector(
      '.tt-format-pill[data-format-group="animated"][data-format-value="gif"]'
    ) as HTMLButtonElement;
    expect(pngPill.dataset.active).toBe('true');
    expect(gifPill.dataset.active).toBe('true');

    // Override static format to JPG right inside the modal and click Download ZIP
    jpgPill.click();
    expect(jpgPill.dataset.active).toBe('true');

    const zipBtn = Array.from(document.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Download ZIP')
    ) as HTMLButtonElement;
    zipBtn.click();

    const result = await modalPromise;
    expect(result).toEqual({
      action: 'zip',
      urls: ['https://cdn.tiktok.com/s1.webp'],
      formatConfig: {
        staticFormat: 'jpeg',
        animatedFormat: 'gif',
      },
    });
  });

  it('encodes valid GIF89a with sub-rectangle Image Descriptor and handles LZW clear-code reset', () => {
    const palette: Array<readonly [number, number, number]> = [];
    for (let i = 0; i < 255; i++) {
      palette.push([i, (i * 3) & 255, (i * 7) & 255]);
    }
    palette.push([0, 0, 0]); // transparent index 255

    const writer = new FastGifWriter(64, 64, palette, 0);
    // Frame 0: noisy 64x64 pattern to force LZW table beyond 4096 entries (ClearCode reset)
    const fullPixels = new Uint8Array(64 * 64);
    for (let i = 0; i < fullPixels.length; i++) {
      fullPixels[i] = (i * 37 + (i >> 3) * 19) % 255;
    }
    writer.writeFrame({
      pixels: fullPixels,
      left: 0,
      top: 0,
      width: 64,
      height: 64,
      delayMs: 60,
      transparent: false,
      transparentIndex: 255,
      dispose: 1,
    });

    // Frame 1: dirty sub-rectangle at (12, 16) size 20x18 with delta transparency
    const subPixels = new Uint8Array(20 * 18).fill(255);
    subPixels[0] = 42;
    writer.writeFrame({
      pixels: subPixels,
      left: 12,
      top: 16,
      width: 20,
      height: 18,
      delayMs: 80,
      transparent: true,
      transparentIndex: 255,
      dispose: 1,
    });

    const bytes = writer.finish();
    expect(isGifBytes(bytes)).toBe(true);
    expect(bytes[bytes.length - 1]).toBe(0x3b); // GIF trailer
    // Logical Screen Descriptor width=64, height=64
    expect(bytes[6] | (bytes[7] << 8)).toBe(64);
    expect(bytes[8] | (bytes[9] << 8)).toBe(64);
    // Verify NETSCAPE2.0 extension is present
    const ascii = String.fromCharCode(...bytes.slice(0, 820));
    expect(ascii).toContain('NETSCAPE2.0');
  });

  it('aborts convertAnimatedWebpToGifBytes immediately when shouldCancel returns true', async () => {
    const animBlob = new Blob([toArrayBuffer(fromB64(ANIMATED_WEBP_B64))], {
      type: 'image/webp',
    });
    const fakeCtor = vi.fn();
    (globalThis as unknown as { ImageDecoder?: unknown }).ImageDecoder = fakeCtor;
    try {
      const cancelled = await convertAnimatedWebpToGifBytes(animBlob, {
        shouldCancel: () => true,
      });
      expect(cancelled).toBeNull();
      expect(fakeCtor).not.toHaveBeenCalled();
    } finally {
      delete (globalThis as unknown as { ImageDecoder?: unknown }).ImageDecoder;
    }
  });

  it('round-trips large binary payloads (>16 KiB) cleanly via chunked bytesToBase64/base64ToBytes', () => {
    const sample = new Uint8Array(20000);
    for (let i = 0; i < sample.length; i++) {
      sample[i] = (i * 131 + 17) & 0xff;
    }
    const b64 = bytesToBase64(sample);
    const decoded = base64ToBytes(b64);
    expect(decoded.length).toBe(sample.length);
    expect(decoded[0]).toBe(sample[0]);
    expect(decoded[12345]).toBe(sample[12345]);
    expect(decoded[sample.length - 1]).toBe(sample[sample.length - 1]);
  });

  it('muxes faststart MP4 (ftyp -> moov -> mdat) with exact stco offset and Annex-B auto-conversion', () => {
    const sps = new Uint8Array([0x67, 0x42, 0x00, 0x1f, 0x96, 0x54, 0x05, 0x01]);
    const pps = new Uint8Array([0x68, 0xce, 0x38, 0x80]);
    const idr = new Uint8Array([0x65, 0x88, 0x84, 0x21, 0xaa, 0xbb]);
    const nonIdr = new Uint8Array([0x41, 0x9a, 0x11, 0x22]);

    const annexBFrame0 = new Uint8Array([
      0, 0, 0, 1, ...sps,
      0, 0, 0, 1, ...pps,
      0, 0, 0, 1, ...idr,
    ]);
    const annexBFrame1 = new Uint8Array([0, 0, 1, ...nonIdr]);

    expect(splitAnnexBNalus(annexBFrame0).length).toBe(3);
    const avcC = buildAvcCFromSpsPps([sps], [pps]);
    expect(avcC[0]).toBe(1); // version
    expect(avcC[1]).toBe(0x42); // Baseline profile
    expect(avcC[3]).toBe(0x1f); // Level 3.1

    const writer = new FastMp4Writer(80, 80);
    writer.setColorSpace({
      primaries: 'bt709',
      transfer: 'iec61966-2-1',
      matrix: 'bt709',
      fullRange: false,
    });
    writer.addSample({ data: annexBFrame0, durationUs: 100_000, isKeyFrame: true, isAnnexB: true });
    writer.addSample({ data: annexBFrame1, durationUs: 120_000, isKeyFrame: false, isAnnexB: true });

    const mp4 = writer.finish();
    expect(isMp4Bytes(mp4)).toBe(true);

    // Parse top-level ISO BMFF boxes and verify faststart order: ftyp -> moov -> mdat
    const view = new DataView(mp4.buffer, mp4.byteOffset, mp4.byteLength);
    const boxes: { type: string; offset: number; size: number }[] = [];
    let off = 0;
    while (off + 8 <= mp4.byteLength) {
      const size = view.getUint32(off, false);
      const type = String.fromCharCode(mp4[off + 4], mp4[off + 5], mp4[off + 6], mp4[off + 7]);
      boxes.push({ type, offset: off, size });
      off += size;
    }
    expect(off).toBe(mp4.byteLength);
    expect(boxes.map((b) => b.type)).toEqual(['ftyp', 'moov', 'mdat']);

    // Verify stco chunk offset points strictly to mdat payload (mdat.offset + 8)
    const moovBox = boxes[1];
    const mdatBox = boxes[2];
    const stcoOffset = view.getUint32(moovBox.offset + moovBox.size - 4, false);
    expect(stcoOffset).toBe(mdatBox.offset + 8);

    // Verify mdat payload contains length-prefixed IDR + non-IDR NALUs
    const firstNalLen = view.getUint32(stcoOffset, false);
    expect(firstNalLen).toBe(idr.byteLength);
    expect(mp4[stcoOffset + 4]).toBe(0x65);
  });

  it('encodes animated WebP to MP4 with black (#000000) background, even dimensions, and null chunk duration fallback', async () => {
    let decodedFrames = 0;
    let closedFrames = 0;
    let closedVideoFrames = 0;
    let encoderClosed = false;
    let configuredWidth = 0;
    let configuredHeight = 0;

    class MockImageDecoder {
      tracks = {
        ready: Promise.resolve(),
        selectedTrack: { frameCount: 2 },
      };
      async decode({ frameIndex = 0 }: { frameIndex?: number } = {}) {
        decodedFrames++;
        return {
          image: {
            displayWidth: 41, // Odd width -> must pad to 42
            displayHeight: 37, // Odd height -> must pad to 38
            duration: frameIndex === 0 ? 100_000 : 120_000,
            close() {
              closedFrames++;
            },
          },
        };
      }
      close() {}
    }

    class MockVideoFrame {
      timestamp: number;
      duration: number;
      constructor(_source: unknown, init: { timestamp: number; duration?: number }) {
        this.timestamp = init.timestamp;
        this.duration = init.duration ?? 0;
      }
      close() {
        closedVideoFrames++;
      }
    }

    const fakeAvcC = new Uint8Array([
      0x01, 0x42, 0x00, 0x1f, 0xff, 0xe1, 0x00, 0x04, 0x67, 0x42, 0x00, 0x1f, 0x01, 0x00, 0x02,
      0x68, 0xce,
    ]);

    class MockVideoEncoder {
      static async isConfigSupported(cfg: { codec: string }) {
        return { supported: cfg.codec.startsWith('avc1.') };
      }
      state = 'unconfigured';
      encodeQueueSize = 0;
      ondequeue: (() => void) | null = null;
      private onOutput: (chunk: unknown, meta?: unknown) => void;
      private encodedTimestamps: number[] = [];

      constructor(init: { output: (chunk: unknown, meta?: unknown) => void }) {
        this.onOutput = init.output;
      }
      configure(cfg: { width: number; height: number }) {
        this.state = 'configured';
        configuredWidth = cfg.width;
        configuredHeight = cfg.height;
      }
      encode(frame: MockVideoFrame) {
        this.encodedTimestamps.push(frame.timestamp);
      }
      async flush() {
        this.encodedTimestamps.forEach((ts, idx) => {
          const payload = new Uint8Array([0, 0, 0, 2, idx === 0 ? 0x65 : 0x41, 0x99]);
          this.onOutput(
            {
              type: idx === 0 ? 'key' : 'delta',
              timestamp: ts,
              duration: null, // Simulate Chrome OpenH264 null chunk.duration
              byteLength: payload.byteLength,
              copyTo(dest: Uint8Array) {
                dest.set(payload);
              },
            },
            idx === 0 ? { decoderConfig: { description: fakeAvcC.buffer } } : undefined
          );
        });
      }
      close() {
        this.state = 'closed';
        encoderClosed = true;
      }
    }

    (globalThis as unknown as { ImageDecoder?: unknown }).ImageDecoder = MockImageDecoder;
    (globalThis as unknown as { VideoEncoder?: unknown }).VideoEncoder = MockVideoEncoder;
    (globalThis as unknown as { VideoFrame?: unknown }).VideoFrame = MockVideoFrame;

    const fillRectCalls: Array<[number, number, number, number]> = [];
    const fillStylesSeen: string[] = [];
    const mockCtx = {
      _fillStyle: '',
      set fillStyle(val: string) {
        this._fillStyle = val;
        fillStylesSeen.push(val);
      },
      get fillStyle() {
        return this._fillStyle;
      },
      fillRect: vi.fn((x: number, y: number, w: number, h: number) => {
        fillRectCalls.push([x, y, w, h]);
      }),
      drawImage: vi.fn(),
    };
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
      mockCtx as unknown as CanvasRenderingContext2D
    );

    expect(await probeMp4EncodingSupport()).toBe(true);
    expect(isMp4EncodingSupportedSync()).toBe(true);

    const animBlob = new Blob([toArrayBuffer(fromB64(ANIMATED_WEBP_B64))], { type: 'image/webp' });
    const mp4Blob = await convertAnimatedStickerToMp4(animBlob);
    expect(mp4Blob.type).toBe('video/mp4');
    const outBytes = await readBlobBytes(mp4Blob);
    expect(isMp4Bytes(outBytes)).toBe(true);

    // Dimensions rounded up to even H.264 size and black background painted on every frame
    expect(configuredWidth).toBe(42);
    expect(configuredHeight).toBe(38);
    expect(fillStylesSeen).toEqual(['#000000', '#000000']);
    expect(fillRectCalls).toEqual([
      [0, 0, 42, 38],
      [0, 0, 42, 38],
    ]);
    expect(decodedFrames).toBe(2);
    expect(closedFrames).toBe(2);
    expect(closedVideoFrames).toBe(2);
    expect(encoderClosed).toBe(true);

    // Cancellation aborts immediately
    const cancelled = await convertAnimatedStickerToMp4Bytes(animBlob, {
      shouldCancel: () => true,
    });
    expect(cancelled).toBeNull();
  });

  it('hides MP4 UI options and falls back cleanly when VideoEncoder is unavailable (e.g. Firefox Android)', async () => {
    resetMp4SupportCache();
    delete (globalThis as unknown as { VideoEncoder?: unknown }).VideoEncoder;
    delete (globalThis as unknown as { VideoFrame?: unknown }).VideoFrame;

    expect(await probeMp4EncodingSupport()).toBe(false);
    expect(isMp4EncodingSupportedSync()).toBe(false);

    // Even if 'mp4' was stored previously, converter gracefully keeps original WebP
    setAnimatedFormat('mp4');
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const animBlob = new Blob([toArrayBuffer(fromB64(ANIMATED_WEBP_B64))], { type: 'image/webp' });
    const fallback = await convertStickerBlob(animBlob, 'webp', {
      staticFormat: 'original',
      animatedFormat: 'mp4',
    });
    expect(fallback.blob).toBe(animBlob);
    expect(fallback.ext).toBe('webp');
    expect(warnSpy).toHaveBeenCalled();

    // Settings modal omits MP4 option when unsupported
    showSettingsModal({
      onLanguageChanged: () => {},
      onResetIndivButtonsVisual: () => {},
      onRefreshUI: () => {},
    });
    const animSelect = document.querySelector(
      'select[data-setting="animated-format"]'
    ) as HTMLSelectElement;
    const optionValues = Array.from(animSelect.options).map((o) => o.value);
    expect(optionValues).toEqual(['original', 'gif']);
    expect(animSelect.value).toBe('original');

    // Mobile bottom sheet omits MP4 pill and clamps stored 'mp4' selection to 'original'
    document.body.innerHTML = '';
    showMobileDownloadOptionsBottomSheet(
      2,
      { staticFormat: 'original', animatedFormat: 'mp4' },
      () => {}
    );
    const mp4MobilePill = document.querySelector(
      '.tt-mobile-format-card button[data-format-value="mp4"]'
    );
    expect(mp4MobilePill).toBeNull();
  });
});
