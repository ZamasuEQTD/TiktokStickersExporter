import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

vi.mock('webextension-polyfill', () => ({
  default: {
    runtime: {
      getURL: (p: string) => `chrome-extension://mock-id/${p}`,
    },
  },
}));

import * as downloader from '../../src/content/downloader';
import { executeDownload } from '../../src/content/downloader';
import { STORAGE_KEYS } from '../../src/content/selectors';
import {
  formatCacheBytes,
  getCachedStickerAnimatedSync,
  resetStickerCacheState,
  setCachedStickerAnimated,
} from '../../src/content/stickerCache';
import {
  getCacheEnabled,
  getCacheMaxCount,
  getCacheRetentionDays,
  isDownloaded,
  resetStorageCache,
} from '../../src/content/storage';
import { ensureGlobalMessagesLayoutStyles } from '../../src/content/styles';
import { showProgressModal } from '../../src/content/ui/progressModal';
import { showSettingsModal } from '../../src/content/ui/settingsModal';
import { closeSingleFormatPopover, openSingleFormatPopover } from '../../src/content/ui/singleFormatPopover';
import { translations } from '../../src/translations';

describe('UI modals & bug regression tests', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
    document.head.innerHTML = '';
    localStorage.clear();
    resetStorageCache();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('shows ZIP progress & cancel text accurately in ALL 9 languages (fixes broken substring heuristic)', () => {
    const locales = ['en', 'es', 'pt_BR', 'fr', 'de', 'it', 'ja', 'ko', 'zh_CN'] as const;

    for (const lang of locales) {
      document.body.innerHTML = '';
      localStorage.setItem(STORAGE_KEYS.language, lang);

      const modal = showProgressModal(translations[lang].compressingTitle, 5, 'zip');
      const bodyText = document.body.textContent || '';

      expect(bodyText).toContain(translations[lang].cancelZip);
      expect(bodyText).not.toContain(translations[lang].cancelSeq);

      modal.update(2, 5);
      const expectedProgress = translations[lang].compressingProgress
        .replace('{current}', '2')
        .replace('{total}', '5');
      expect(document.body.textContent).toContain(expectedProgress);

      modal.close();
    }
  });

  it('marks Settings modal with data-tt-exporter-modal so mobile focus guard never blocks its inputs', () => {
    localStorage.setItem(STORAGE_KEYS.language, 'en');
    showSettingsModal({
      onLanguageChanged: () => {},
      onResetIndivButtonsVisual: () => {},
      onRefreshUI: () => {},
    });

    const modalOverlay = document.querySelector('[data-tt-exporter-modal="true"]');
    expect(modalOverlay).not.toBeNull();
    expect(modalOverlay?.querySelector('input[type="number"]')).not.toBeNull();
    expect(modalOverlay?.querySelector('select')).not.toBeNull();
  });

  it('injects global #121212 header and 48px circular avatar rules once without duplicates', () => {
    ensureGlobalMessagesLayoutStyles();
    ensureGlobalMessagesLayoutStyles();

    const styles = document.querySelectorAll('#tt-messages-layout-styles');
    expect(styles).toHaveLength(1);
    expect(styles[0].textContent).toContain('#121212 !important');
    expect(styles[0].textContent).toContain('width: 48px !important');
    expect(styles[0].textContent).toContain('border-radius: 50% !important');
  });

  it('does NOT mark stickers as downloaded when a ZIP batch is cancelled mid-way, and marks them only after ZIP delivery', async () => {
    localStorage.setItem(STORAGE_KEYS.language, 'en');
    const url1 = 'https://cdn.tiktok.com/sticker_cancel_1.webp';
    const url2 = 'https://cdn.tiktok.com/sticker_cancel_2.webp';
    const fakeBytes = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0x00, 0x00]);

    const makeMockResponse = () =>
      ({
        ok: true,
        status: 200,
        headers: new Headers({ 'content-type': 'image/webp' }),
        blob: async () => new Blob([fakeBytes], { type: 'image/webp' }),
      }) as unknown as Response;

    let resolveSecondFetch!: (res: Response) => void;
    let fetchCount = 0;

    vi.spyOn(globalThis, 'fetch').mockImplementation((input) => {
      fetchCount++;
      const url = String(input);
      if (url === url1) {
        return Promise.resolve(makeMockResponse());
      }
      return new Promise<Response>((resolve) => {
        resolveSecondFetch = resolve;
      });
    });

    const createObjSpy = vi
      .spyOn(window.URL, 'createObjectURL')
      .mockReturnValue('blob:mock-zip');
    vi.spyOn(window.URL, 'revokeObjectURL').mockImplementation(() => {});

    // 1) Start ZIP download -> sticker 1 finishes processing & packs into JSZip, then user cancels
    const cancelledRun = executeDownload(
      'zip',
      [url1, url2],
      { onRefreshUI: () => {} },
      { staticFormat: 'original', animatedFormat: 'original' }
    );

    // Wait until sticker 1 is fetched & processed and cancel button is visible
    await vi.waitFor(() => {
      expect(fetchCount).toBe(2);
      expect(document.body.textContent).toContain('Cancel compression');
      expect(document.body.textContent).toContain('Processing sticker 1 of 2');
    });
    // Sticker 1 was processed already — must NOT be marked downloaded yet!
    expect(isDownloaded(url1)).toBe(false);

    // Click Cancel compression before sticker 2 resolves
    const cancelBtn = Array.from(document.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Cancel compression')
    ) as HTMLButtonElement;
    cancelBtn.click();
    resolveSecondFetch(makeMockResponse());
    await cancelledRun;

    // Neither sticker should be marked as downloaded after cancellation
    expect(isDownloaded(url1)).toBe(false);
    expect(isDownloaded(url2)).toBe(false);
    expect(createObjSpy).not.toHaveBeenCalled();

    // 2) Now run a full uncancelled ZIP download -> BOTH get marked ONLY after ZIP blob triggers download
    vi.spyOn(globalThis, 'fetch').mockImplementation(() => Promise.resolve(makeMockResponse()));

    await executeDownload(
      'zip',
      [url1, url2],
      { onRefreshUI: () => {} },
      { staticFormat: 'original', animatedFormat: 'original' }
    );

    expect(createObjSpy).toHaveBeenCalledTimes(1);
    expect(isDownloaded(url1)).toBe(true);
    expect(isDownloaded(url2)).toBe(true);
  });

  it('rejects HTTP 403 / text/html Access Denied responses in ZIP mode without packing or marking them downloaded', async () => {
    localStorage.setItem(STORAGE_KEYS.language, 'en');
    const expiredUrl = 'https://cdn.tiktok.com/expired_403.webp?x-expires=1000';
    const validUrl = 'https://cdn.tiktok.com/valid_200.webp?x-expires=9999999999';
    const html403 = '<HTML><HEAD><TITLE>Access Denied</TITLE></HEAD></HTML>';
    const validWebpBytes = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0x10, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50]);

    vi.spyOn(globalThis, 'fetch').mockImplementation((input) => {
      const url = String(input);
      if (url === expiredUrl) {
        return Promise.resolve({
          ok: false,
          status: 403,
          headers: new Headers({ 'content-type': 'text/html' }),
          blob: async () => new Blob([html403], { type: 'text/html' }),
        } as unknown as Response);
      }
      return Promise.resolve({
        ok: true,
        status: 200,
        headers: new Headers({ 'content-type': 'image/webp' }),
        blob: async () => new Blob([validWebpBytes], { type: 'image/webp' }),
      } as unknown as Response);
    });

    const createObjSpy = vi
      .spyOn(window.URL, 'createObjectURL')
      .mockReturnValue('blob:mock-zip-partial');
    vi.spyOn(window.URL, 'revokeObjectURL').mockImplementation(() => {});
    const alertSpy = vi.spyOn(window, 'alert').mockImplementation(() => {});

    // 1) Mixed batch: only valid sticker packed & marked downloaded; 403 skipped
    await executeDownload(
      'zip',
      [expiredUrl, validUrl],
      { onRefreshUI: () => {} },
      { staticFormat: 'original', animatedFormat: 'original' }
    );

    expect(createObjSpy).toHaveBeenCalledTimes(1);
    expect(isDownloaded(expiredUrl)).toBe(false);
    expect(isDownloaded(validUrl)).toBe(true);
    expect(document.body.textContent).toContain('1 expired or failed');
    expect(alertSpy).not.toHaveBeenCalled();

    // 2) All-403 batch: no ZIP created, 0 marked downloaded, alerts user clearly
    createObjSpy.mockClear();
    await executeDownload(
      'zip',
      [expiredUrl],
      { onRefreshUI: () => {} },
      { staticFormat: 'original', animatedFormat: 'original' }
    );

    expect(createObjSpy).not.toHaveBeenCalled();
    expect(isDownloaded(expiredUrl)).toBe(false);
    expect(alertSpy).toHaveBeenCalledTimes(1);
    expect(alertSpy.mock.calls[0][0]).toContain('expired');
  });

  it('exposes local chat cache controls in Settings modal and formats byte sizes cleanly', () => {
    localStorage.setItem(STORAGE_KEYS.language, 'en');
    expect(formatCacheBytes(0)).toBe('0 KB');
    expect(formatCacheBytes(512 * 1024)).toBe('512 KB');
    expect(formatCacheBytes(48.2 * 1024 * 1024)).toBe('48.2 MB');

    showSettingsModal({
      onLanguageChanged: () => {},
      onResetIndivButtonsVisual: () => {},
      onRefreshUI: () => {},
    });

    const toggle = document.querySelector('button[data-setting="cache-enabled"]') as HTMLButtonElement;
    const maxSelect = document.querySelector('select[data-setting="cache-max-count"]') as HTMLSelectElement;
    const retSelect = document.querySelector('select[data-setting="cache-retention-days"]') as HTMLSelectElement;
    expect(toggle).not.toBeNull();
    expect(toggle.getAttribute('aria-checked')).toBe('true');
    expect(maxSelect.value).toBe('0');
    expect(retSelect.value).toBe('180');

    maxSelect.value = '500';
    maxSelect.dispatchEvent(new Event('change'));
    retSelect.value = '90';
    retSelect.dispatchEvent(new Event('change'));
    expect(getCacheMaxCount()).toBe(500);
    expect(getCacheRetentionDays()).toBe(90);

    toggle.click();
    expect(getCacheEnabled()).toBe(false);
    expect(toggle.getAttribute('aria-checked')).toBe('false');
    expect(maxSelect.disabled).toBe(true);
    expect(retSelect.disabled).toBe(true);
  });

  it('singleFormatPopover handles both legacy missing isAnimated (backfill, zero flash) and pre-cached isAnimated (0ms instant)', async () => {
    resetStickerCacheState();
    const anchor = document.createElement('button');
    document.body.appendChild(anchor);

    // Minimal valid animated WebP header (RIFF....WEBPVP8X with animation flag 0x02 at byte 20)
    const animWebpHeader = new Uint8Array(32);
    animWebpHeader.set([0x52, 0x49, 0x46, 0x46], 0); // RIFF
    animWebpHeader.set([0x57, 0x45, 0x42, 0x50], 8); // WEBP
    animWebpHeader.set([0x56, 0x50, 0x38, 0x58], 12); // VP8X
    animWebpHeader[20] = 0x02; // ANIM bit
    const animBlob = new Blob([animWebpHeader], { type: 'image/webp' });

    const legacyUrl = 'https://cdn.tiktok.com/legacy-anim.webp?x-expires=1893456000';
    let resolveLoad!: (val: { blob: Blob; ext: string }) => void;
    const loadSpy = vi.spyOn(downloader, 'loadStickerBlob').mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveLoad = resolve;
        })
    );

    try {
      // Case 1: Legacy cache entry where isAnimated is undefined
      expect(getCachedStickerAnimatedSync(legacyUrl)).toBeUndefined();
      openSingleFormatPopover({
        anchor,
        stickerUrl: legacyUrl,
        isMobile: false,
        onSelect: () => {},
      });

      const popover = document.getElementById('tt-sticker-format-popover') as HTMLElement;
      expect(popover).not.toBeNull();
      // Hidden until 32-byte header confirms animated vs static (zero size jump!)
      expect(popover.style.visibility).toBe('hidden');
      expect(popover.querySelectorAll('.tt-format-option-btn')).toHaveLength(0);

      // Resolve blob load -> detects animated, backfills cache, reveals exact 2 animated options
      resolveLoad({ blob: animBlob, ext: 'webp' });
      await vi.waitFor(() => {
        expect(popover.style.visibility).toBe('visible');
      });
      expect(popover.dataset.stickerKind).toBe('animated');
      expect(popover.querySelectorAll('.tt-format-option-btn')).toHaveLength(2);
      expect(getCachedStickerAnimatedSync(legacyUrl)).toBe(true);
      closeSingleFormatPopover();

      // Case 2: Already known in cache (isAnimated = true or false) -> visible immediately on frame 0
      const staticUrl = 'https://cdn.tiktok.com/known-static.webp?x-expires=1893456000';
      setCachedStickerAnimated(staticUrl, false);
      expect(getCachedStickerAnimatedSync(staticUrl)).toBe(false);

      openSingleFormatPopover({
        anchor,
        stickerUrl: staticUrl,
        isMobile: false,
        onSelect: () => {},
      });
      const instantPopover = document.getElementById('tt-sticker-format-popover') as HTMLElement;
      expect(instantPopover.style.visibility).not.toBe('hidden');
      expect(instantPopover.dataset.stickerKind).toBe('static');
      expect(instantPopover.querySelectorAll('.tt-format-option-btn')).toHaveLength(3);
      closeSingleFormatPopover();
    } finally {
      loadSpy.mockRestore();
      resetStickerCacheState();
    }
  });
});
