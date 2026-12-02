import { STORAGE_KEYS } from './selectors';
import type {
  AnimatedFormat,
  ConversationScanState,
  DownloadFormatConfig,
  StaticFormat,
} from './types';

let downloadedIdsSet: Set<string> | null = null;
const scanStateCache = new Map<string, ConversationScanState>();

export const resetStorageCache = (): void => {
  downloadedIdsSet = null;
  scanStateCache.clear();
};

export const getStickerId = (url: string): string => {
  try {
    return url.split('?')[0];
  } catch {
    return url;
  }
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
  if (stored === 'gif' || stored === 'original') {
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
