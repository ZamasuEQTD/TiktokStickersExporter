import { STORAGE_KEYS } from './selectors';
import type {
  AnimatedFormat,
  CacheMaxCount,
  CacheRetentionDays,
  ConversationScanState,
  DownloadFormatConfig,
  StaticFormat,
  StickerCacheConfig,
} from './types';

let downloadedIdsSet: Set<string> | null = null;
const scanStateCache = new Map<string, ConversationScanState>();

export const resetStorageCache = (): void => {
  downloadedIdsSet = null;
  scanStateCache.clear();
};

export const EXPIRATION_SAFETY_MARGIN_MS = 60_000;

const X_EXPIRES_REGEX = /[?&]x-expires=(\d+)/i;

export const getStickerId = (url: string): string => {
  try {
    return url.split('?')[0];
  } catch {
    return url;
  }
};

/**
 * Extracts TikTok CDN `x-expires` Unix timestamp (in ms) from a signed sticker URL.
 * Returns null if the URL does not carry an `x-expires` query parameter.
 */
export const getStickerExpiresAtMs = (url: string): number | null => {
  if (!url) return null;
  const match = X_EXPIRES_REGEX.exec(url);
  if (!match) return null;
  const seconds = Number(match[1]);
  if (!Number.isFinite(seconds) || seconds <= 0) return null;
  return seconds * 1000;
};

/**
 * Returns true if the sticker URL has a signed `x-expires` timestamp that has already
 * expired (or will expire within EXPIRATION_SAFETY_MARGIN_MS).
 */
export const isStickerUrlExpired = (url: string, nowMs: number = Date.now()): boolean => {
  const expiresAtMs = getStickerExpiresAtMs(url);
  if (expiresAtMs === null) return false;
  return expiresAtMs <= nowMs + EXPIRATION_SAFETY_MARGIN_MS;
};

/**
 * Returns true when `candidateUrl` should replace `existingUrl` for the same sticker ID.
 * Prevents overwriting a freshly signed URL with an older/expired copy found earlier in the chat.
 */
export const isNewerStickerUrl = (candidateUrl: string, existingUrl: string): boolean => {
  if (!candidateUrl || candidateUrl === existingUrl) return false;
  const candExp = getStickerExpiresAtMs(candidateUrl);
  const existExp = getStickerExpiresAtMs(existingUrl);
  if (candExp !== null && existExp !== null) {
    return candExp > existExp;
  }
  return true;
};

export const saveDownloadedSet = (): void => {
  if (!downloadedIdsSet) return;
  try {
    localStorage.setItem(STORAGE_KEYS.downloadedIds, JSON.stringify(Array.from(downloadedIdsSet)));
  } catch (e) {
    console.warn('Error saving downloaded stickers set to localStorage', e);
  }
};

export const getDownloadedSet = (): Set<string> => {
  if (downloadedIdsSet !== null) {
    return downloadedIdsSet;
  }
  downloadedIdsSet = new Set<string>();

  try {
    const raw = localStorage.getItem(STORAGE_KEYS.downloadedIds);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        for (const id of parsed) {
          if (typeof id === 'string' && id) {
            downloadedIdsSet.add(id);
          }
        }
      }
    }
  } catch (e) {
    console.warn('Error reading downloaded stickers set from localStorage', e);
  }

  // Automatic migration of legacy keys: "tiktok-sticker-downloaded-*"
  try {
    let migrated = false;
    const keysToRemove: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key && key.startsWith(STORAGE_KEYS.legacyDownloadedPrefix)) {
        const id = key.substring(STORAGE_KEYS.legacyDownloadedPrefix.length);
        if (id) {
          downloadedIdsSet.add(id);
          migrated = true;
          keysToRemove.push(key);
        }
      }
    }
    if (migrated) {
      for (const k of keysToRemove) {
        localStorage.removeItem(k);
      }
      saveDownloadedSet();
    }
  } catch (e) {
    console.warn('Error migrating legacy sticker download keys', e);
  }

  return downloadedIdsSet;
};

export const isDownloaded = (url: string): boolean => {
  return getDownloadedSet().has(getStickerId(url));
};

export const markAsDownloaded = (url: string): void => {
  const set = getDownloadedSet();
  const id = getStickerId(url);
  if (!set.has(id)) {
    set.add(id);
    saveDownloadedSet();
  }
};

export const unmarkAsDownloaded = (urlsOrIds: string[]): void => {
  if (urlsOrIds.length === 0) return;
  const set = getDownloadedSet();
  let changed = false;
  for (const item of urlsOrIds) {
    const id = getStickerId(item);
    if (id && set.delete(id)) {
      changed = true;
    }
  }
  if (changed) {
    saveDownloadedSet();
  }
};

export const deduplicateStickerUrls = (urls: string[]): string[] => {
  const seen = new Set<string>();
  const unique: string[] = [];
  for (const url of urls) {
    const id = getStickerId(url);
    if (!seen.has(id)) {
      seen.add(id);
      unique.push(url);
    }
  }
  return unique;
};

export const getDelay = (): number => {
  const stored = localStorage.getItem(STORAGE_KEYS.delay);
  return stored ? parseFloat(stored) : 1.5;
};

export const getStaticFormat = (): StaticFormat => {
  const stored = localStorage.getItem(STORAGE_KEYS.staticFormat);
  if (stored === 'png' || stored === 'jpeg' || stored === 'original') {
    return stored;
  }
  return 'original';
};

export const setStaticFormat = (format: StaticFormat): void => {
  try {
    localStorage.setItem(STORAGE_KEYS.staticFormat, format);
  } catch (e) {
    console.warn('Error saving static format preference', e);
  }
};

export const getAnimatedFormat = (): AnimatedFormat => {
  const stored = localStorage.getItem(STORAGE_KEYS.animatedFormat);
  if (stored === 'gif' || stored === 'mp4' || stored === 'original') {
    return stored;
  }
  return 'original';
};

export const setAnimatedFormat = (format: AnimatedFormat): void => {
  try {
    localStorage.setItem(STORAGE_KEYS.animatedFormat, format);
  } catch (e) {
    console.warn('Error saving animated format preference', e);
  }
};

export const getDefaultDownloadFormatConfig = (): DownloadFormatConfig => ({
  staticFormat: getStaticFormat(),
  animatedFormat: getAnimatedFormat(),
});

const VALID_CACHE_MAX_COUNTS = new Set<number>([0, 200, 500, 1000, 2000]);
const VALID_CACHE_RETENTION_DAYS = new Set<number>([0, 30, 90, 180, 365]);

export const getCacheEnabled = (): boolean => {
  try {
    const stored = localStorage.getItem(STORAGE_KEYS.cacheEnabled);
    if (stored === 'false') return false;
    return true;
  } catch {
    return true;
  }
};

export const setCacheEnabled = (enabled: boolean): void => {
  try {
    localStorage.setItem(STORAGE_KEYS.cacheEnabled, enabled ? 'true' : 'false');
  } catch (e) {
    console.warn('Error saving cache enabled preference', e);
  }
};

export const getCacheMaxCount = (): CacheMaxCount => {
  try {
    const stored = localStorage.getItem(STORAGE_KEYS.cacheMaxCount);
    if (stored !== null) {
      const parsed = Number(stored);
      if (VALID_CACHE_MAX_COUNTS.has(parsed)) {
        return parsed as CacheMaxCount;
      }
    }
  } catch {
    // Fallback to default
  }
  return 0; // Unlimited by default
};

export const setCacheMaxCount = (maxCount: CacheMaxCount): void => {
  try {
    localStorage.setItem(STORAGE_KEYS.cacheMaxCount, String(maxCount));
  } catch (e) {
    console.warn('Error saving cache max count preference', e);
  }
};

export const getCacheRetentionDays = (): CacheRetentionDays => {
  try {
    const stored = localStorage.getItem(STORAGE_KEYS.cacheRetentionDays);
    if (stored !== null) {
      const parsed = Number(stored);
      if (VALID_CACHE_RETENTION_DAYS.has(parsed)) {
        return parsed as CacheRetentionDays;
      }
    }
  } catch {
    // Fallback to default
  }
  return 180; // 180 days by default
};

export const setCacheRetentionDays = (days: CacheRetentionDays): void => {
  try {
    localStorage.setItem(STORAGE_KEYS.cacheRetentionDays, String(days));
  } catch (e) {
    console.warn('Error saving cache retention days preference', e);
  }
};

export const getStickerCacheConfig = (): StickerCacheConfig => ({
  enabled: getCacheEnabled(),
  maxCount: getCacheMaxCount(),
  retentionDays: getCacheRetentionDays(),
});

export const getChatScanStorageKey = (convId: string): string =>
  `${STORAGE_KEYS.chatScanPrefix}${convId}`;

export const loadConversationScanState = (convId: string): ConversationScanState => {
  const cached = scanStateCache.get(convId);
  if (cached) {
    return cached;
  }

  try {
    const raw = localStorage.getItem(getChatScanStorageKey(convId));
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && Array.isArray(parsed.stickers)) {
        scanStateCache.set(convId, parsed);
        return parsed;
      }
    }
  } catch (e) {
    console.error('Error al cargar estado del escaneo del chat:', e);
  }
  const initial: ConversationScanState = {
    conversationId: convId,
    hasReachedBeginning: false,
    lastScanTimestamp: 0,
    newestKnownStickerId: null,
    stickers: [],
  };
  scanStateCache.set(convId, initial);
  return initial;
};

export const saveConversationScanState = (state: ConversationScanState): void => {
  scanStateCache.set(state.conversationId, state);
  try {
    localStorage.setItem(getChatScanStorageKey(state.conversationId), JSON.stringify(state));
  } catch (e) {
    console.error('Error al guardar estado del escaneo del chat:', e);
  }
};

export const getAllStoredChatScanStates = (): ConversationScanState[] => {
  const results: ConversationScanState[] = [];
  const seen = new Set<string>();
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!key || !key.startsWith(STORAGE_KEYS.chatScanPrefix)) continue;
      const convId = key.slice(STORAGE_KEYS.chatScanPrefix.length);
      if (!convId || seen.has(convId)) continue;
      seen.add(convId);
      const state = loadConversationScanState(convId);
      if (state && Array.isArray(state.stickers)) {
        results.push(state);
      }
    }
  } catch {
    // Restricted storage environment
  }
  return results;
};

export const clearDownloadHistoryStorage = (): void => {
  if (downloadedIdsSet) {
    downloadedIdsSet.clear();
  }
  downloadedIdsSet = new Set<string>();
  scanStateCache.clear();
  localStorage.removeItem(STORAGE_KEYS.downloadedIds);

  try {
    const allKeys = Object.keys(localStorage);
    for (const key of allKeys) {
      const lower = key.toLowerCase();
      if (
        lower.startsWith(STORAGE_KEYS.legacyDownloadedPrefix) ||
        lower.startsWith(STORAGE_KEYS.chatScanPrefix)
      ) {
        localStorage.removeItem(key);
      }
    }
  } catch (e) {
    console.error('Error al limpiar historial en localStorage:', e);
  }
};

export const clearAllAppStorage = (): void => {
  if (downloadedIdsSet) {
    downloadedIdsSet.clear();
  }
  downloadedIdsSet = new Set<string>();
  scanStateCache.clear();

  localStorage.removeItem(STORAGE_KEYS.downloadedIds);
  localStorage.removeItem(STORAGE_KEYS.delay);
  localStorage.removeItem(STORAGE_KEYS.language);
  localStorage.removeItem(STORAGE_KEYS.staticFormat);
  localStorage.removeItem(STORAGE_KEYS.animatedFormat);
  localStorage.removeItem(STORAGE_KEYS.cacheEnabled);
  localStorage.removeItem(STORAGE_KEYS.cacheMaxCount);
  localStorage.removeItem(STORAGE_KEYS.cacheRetentionDays);

  const shouldRemoveKey = (key: string): boolean => {
    const lower = key.toLowerCase();
    return (
      lower.startsWith('tiktok-sticker') ||
      lower.startsWith('tiktok-chat-scan') ||
      lower.includes('stickers-exporter') ||
      lower.includes('tiktok-chat-scan') ||
      lower.includes('tiktok-sticker')
    );
  };

  try {
    for (const key of Object.keys(localStorage)) {
      if (shouldRemoveKey(key)) {
        localStorage.removeItem(key);
      }
    }
  } catch (e) {
    console.error('Error al limpiar localStorage:', e);
  }

  try {
    for (const key of Object.keys(sessionStorage)) {
      if (shouldRemoveKey(key)) {
        sessionStorage.removeItem(key);
      }
    }
  } catch (e) {
    console.error('Error al limpiar sessionStorage:', e);
  }
};
