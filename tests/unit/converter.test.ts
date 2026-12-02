import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  convertAnimatedWebpToGif,
  convertStickerBlob,
  isAnimatedStickerBlob,
  isAnimatedWebpBytes,
  isGifBytes,
  readBlobBytes,
} from '../../src/content/converter';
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
    delete (globalThis as unknown as { ImageDecoder?: unknown }).ImageDecoder;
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
    let closedFrames = 0;
    let decoderClosed = false;

    class MockImageDecoder {
      tracks = {
        ready: Promise.resolve(),
        selectedTrack: { frameCount: 2 },
      };
      async decode({ frameIndex = 0 }: { frameIndex?: number } = {}) {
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
});
