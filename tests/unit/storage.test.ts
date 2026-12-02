import { describe, it, expect, beforeEach } from 'vitest';
import { STORAGE_KEYS } from '../../src/content/selectors';
import {
  clearAllAppStorage,
  clearDownloadHistoryStorage,
  deduplicateStickerUrls,
  getCacheEnabled,
  getCacheMaxCount,
  getCacheRetentionDays,
  getDelay,
  getDownloadedSet,
  getStickerCacheConfig,
  getStickerExpiresAtMs,
  getStickerId,
  isDownloaded,
  isNewerStickerUrl,
  isStickerUrlExpired,
  loadConversationScanState,
  markAsDownloaded,
  resetStorageCache,
  saveConversationScanState,
  setCacheEnabled,
  setCacheMaxCount,
  setCacheRetentionDays,
} from '../../src/content/storage';

describe('storage module', () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    resetStorageCache();
  });

  it('strips signed query tokens for stable sticker IDs and deduplicates URLs', () => {
    const u1 = 'https://cdn.tiktok.com/abc.webp?x-expires=111';
    const u2 = 'https://cdn.tiktok.com/abc.webp?x-expires=222';
    const u3 = 'https://cdn.tiktok.com/def.webp?x-expires=333';

    expect(getStickerId(u1)).toBe('https://cdn.tiktok.com/abc.webp');
    expect(deduplicateStickerUrls([u1, u2, u3])).toEqual([u1, u3]);
  });

  it('tracks downloaded stickers in HashSet and persists to localStorage', () => {
    const url = 'https://cdn.tiktok.com/s1.webp?sig=1';
    expect(isDownloaded(url)).toBe(false);

    markAsDownloaded(url);
    expect(isDownloaded('https://cdn.tiktok.com/s1.webp?sig=new')).toBe(true);

    // Reload from localStorage without memory cache
    resetStorageCache();
    expect(isDownloaded('https://cdn.tiktok.com/s1.webp?sig=another')).toBe(true);
  });

  it('automatically migrates legacy tiktok-sticker-downloaded-* keys', () => {
    localStorage.setItem('tiktok-sticker-downloaded-https://cdn.tiktok.com/old.webp', 'true');
    const set = getDownloadedSet();
    expect(set.has('https://cdn.tiktok.com/old.webp')).toBe(true);
    expect(localStorage.getItem('tiktok-sticker-downloaded-https://cdn.tiktok.com/old.webp')).toBeNull();
    expect(localStorage.getItem(STORAGE_KEYS.downloadedIds)).toContain('https://cdn.tiktok.com/old.webp');
  });

  it('caches and persists conversation scan state and clears cleanly', () => {
    const state = loadConversationScanState('alice');
    expect(state.stickers).toEqual([]);

    state.hasReachedBeginning = true;
    state.stickers.push({
      id: 'https://cdn.tiktok.com/s1.webp',
      url: 'https://cdn.tiktok.com/s1.webp?t=1',
      discoveredAt: 1000,
    });
    saveConversationScanState(state);

    // Cached hit
    expect(loadConversationScanState('alice').hasReachedBeginning).toBe(true);

    // Fresh reload from localStorage
    resetStorageCache();
    const reloaded = loadConversationScanState('alice');
    expect(reloaded.hasReachedBeginning).toBe(true);
    expect(reloaded.stickers).toHaveLength(1);

    // Clear history preserves delay/lang while clearing scan & downloaded records
    localStorage.setItem(STORAGE_KEYS.delay, '2.5');
    localStorage.setItem(STORAGE_KEYS.language, 'es');
    markAsDownloaded('https://cdn.tiktok.com/s1.webp');
    clearDownloadHistoryStorage();

    expect(isDownloaded('https://cdn.tiktok.com/s1.webp')).toBe(false);
    expect(loadConversationScanState('alice').stickers).toEqual([]);
    expect(getDelay()).toBe(2.5);
    expect(localStorage.getItem(STORAGE_KEYS.language)).toBe('es');

    // Clear all removes settings too
    clearAllAppStorage();
    expect(getDelay()).toBe(1.5);
    expect(localStorage.getItem(STORAGE_KEYS.language)).toBeNull();
  });

  it('parses x-expires timestamps, detects expired signed URLs, and prevents downgrading fresher URLs', () => {
    const nowMs = 1_796_181_156_000; // 2026-12-02
    const expiredUrl =
      'https://p16-tiktok-dm-sticker-sign-sg.ibyteimg.com/tos/abc~mid.awebp?rk3s=00edd399&x-expires=1795186688&x-signature=aaa';
    const freshUrl =
      'https://p16-tiktok-dm-sticker-sign-sg.ibyteimg.com/tos/abc~mid.awebp?rk3s=00edd399&x-expires=1798762323&x-signature=bbb';
    const almostExpiredUrl =
      'https://p16-tiktok-dm-sticker-sign-sg.ibyteimg.com/tos/abc~mid.awebp?x-expires=1796181186';
    const unsignedUrl = 'https://cdn.tiktok.com/plain.webp';

    expect(getStickerExpiresAtMs(expiredUrl)).toBe(1_795_186_688_000);
    expect(getStickerExpiresAtMs(freshUrl)).toBe(1_798_762_323_000);
    expect(getStickerExpiresAtMs(unsignedUrl)).toBeNull();

    expect(isStickerUrlExpired(expiredUrl, nowMs)).toBe(true);
    expect(isStickerUrlExpired(almostExpiredUrl, nowMs)).toBe(true); // within 60s safety margin
    expect(isStickerUrlExpired(freshUrl, nowMs)).toBe(false);
    expect(isStickerUrlExpired(unsignedUrl, nowMs)).toBe(false);

    expect(isNewerStickerUrl(freshUrl, expiredUrl)).toBe(true);
    expect(isNewerStickerUrl(expiredUrl, freshUrl)).toBe(false);
    expect(isNewerStickerUrl(freshUrl, freshUrl)).toBe(false);
  });

  it('persists local sticker cache preferences with safe defaults (enabled, unlimited, 180 days)', () => {
    expect(getStickerCacheConfig()).toEqual({
      enabled: true,
      maxCount: 0,
      retentionDays: 180,
    });

    setCacheEnabled(false);
    setCacheMaxCount(500);
    setCacheRetentionDays(90);

    expect(getCacheEnabled()).toBe(false);
    expect(getCacheMaxCount()).toBe(500);
    expect(getCacheRetentionDays()).toBe(90);

    clearAllAppStorage();
    expect(getStickerCacheConfig()).toEqual({
      enabled: true,
      maxCount: 0,
      retentionDays: 180,
    });
  });
});
