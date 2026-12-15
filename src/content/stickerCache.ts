import { isAnimatedStickerBlob, readBlobBytes } from './converter';
import { runtimeState } from './state';
import {
  getCacheEnabled,
  getCacheMaxCount,
  getCacheRetentionDays,
  getDownloadedSet,
  getStickerExpiresAtMs,
  getStickerId,
  isStickerUrlExpired,
} from './storage';
import type { StickerCacheStats } from './types';

const DB_NAME = 'StickyStickerCacheDB';
const DB_VERSION = 1;
const STORE_META = 'meta';
const STORE_BLOBS = 'blobs';

const BG_CACHE_CONCURRENCY = 2;
const TOUCH_INTERVAL_MS = 3_600_000; // 1 hour debounce on lastAccessedAt writes
const PRUNE_DEBOUNCE_WRITES = 20;

interface StickerMetaRecord {
  id: string;
  ext: string;
  sizeBytes: number;
  savedAt: number;
  lastAccessedAt: number;
  isAnimated?: boolean;
}

interface StickerBlobRecord {
  id: string;
  blob: Blob;
  ext: string;
}

interface PendingCacheJob {
  id: string;
  url: string;
  expiresAtMs: number;
}

let dbPromise: Promise<IDBDatabase | null> | null = null;
let initPromise: Promise<void> | null = null;
const cachedIdsSet = new Set<string>();
const cachedAnimatedMap = new Map<string, boolean>();
const pendingQueue = new Map<string, PendingCacheJob>();
const inFlightIds = new Set<string>();
const sessionFailedIds = new Set<string>();
const lastTouchedMap = new Map<string, number>();

let activeWorkers = 0;
let writesSincePrune = 0;
let idlePumpScheduled = false;
let pruneTimer: ReturnType<typeof setTimeout> | null = null;

const isOnMessagesRoute = (): boolean => {
  try {
    return typeof window !== 'undefined' && window.location.pathname.startsWith('/messages');
  } catch {
    return false;
  }
};

const getIndexedDbFactory = (): IDBFactory | null => {
  try {
    if (typeof window !== 'undefined' && window.indexedDB) {
      return window.indexedDB;
    }
    if (typeof indexedDB !== 'undefined') {
      return indexedDB;
    }
  } catch {
    // Restricted storage environment
  }
  return null;
};

const openDb = (): Promise<IDBDatabase | null> => {
  if (dbPromise) return dbPromise;
  const factory = getIndexedDbFactory();
  if (!factory) {
    dbPromise = Promise.resolve(null);
    return dbPromise;
  }

  dbPromise = new Promise<IDBDatabase | null>((resolve) => {
    try {
      const req = factory.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_META)) {
          const metaStore = db.createObjectStore(STORE_META, { keyPath: 'id' });
          metaStore.createIndex('savedAt', 'savedAt', { unique: false });
          metaStore.createIndex('lastAccessedAt', 'lastAccessedAt', { unique: false });
        }
        if (!db.objectStoreNames.contains(STORE_BLOBS)) {
          db.createObjectStore(STORE_BLOBS, { keyPath: 'id' });
        }
      };
      req.onsuccess = () => {
        const db = req.result;
        db.onversionchange = () => {
          db.close();
          dbPromise = null;
        };
        resolve(db);
      };
      req.onerror = () => {
        console.warn('[Sticky] Failed to open sticker cache IndexedDB:', req.error);
        dbPromise = null;
        resolve(null);
      };
      req.onblocked = () => {
        resolve(null);
      };
    } catch (err) {
      console.warn('[Sticky] IndexedDB unavailable:', err);
      dbPromise = null;
      resolve(null);
    }
  });

  return dbPromise;
};

const getExtFromContentType = (contentType: string | null): string => {
  if (!contentType) return 'webp';
  const ct = contentType.toLowerCase();
  if (ct.includes('png')) return 'png';
  if (ct.includes('jpeg') || ct.includes('jpg')) return 'jpg';
  if (ct.includes('gif')) return 'gif';
  return 'webp';
};

const isLikelyHtmlBytes = (bytes: Uint8Array): boolean => {
  if (!bytes || bytes.length === 0) return true;
  let idx = 0;
  while (
    idx < bytes.length &&
    (bytes[idx] === 0x20 || bytes[idx] === 0x09 || bytes[idx] === 0x0a || bytes[idx] === 0x0d)
  ) {
    idx++;
  }
  return idx >= bytes.length || bytes[idx] === 0x3c;
};

const isQuotaError = (err: unknown): boolean => {
  if (!err || typeof err !== 'object') return false;
  const name = (err as { name?: string }).name || '';
  return name === 'QuotaExceededError' || name === 'NS_ERROR_DOM_QUOTA_REACHED';
};

const scheduleIdle = (fn: () => void, delayMs = 60): void => {
  if (typeof window !== 'undefined' && typeof window.requestIdleCallback === 'function') {
    window.requestIdleCallback(() => fn(), { timeout: Math.max(delayMs, 250) });
  } else {
    setTimeout(fn, delayMs);
  }
};

const deleteIdsFromDb = async (db: IDBDatabase, ids: string[]): Promise<void> => {
  if (ids.length === 0) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction([STORE_META, STORE_BLOBS], 'readwrite');
      const metaStore = tx.objectStore(STORE_META);
      const blobStore = tx.objectStore(STORE_BLOBS);
      for (const id of ids) {
        metaStore.delete(id);
        blobStore.delete(id);
      }
      tx.oncomplete = () => {
        for (const id of ids) {
          cachedIdsSet.delete(id);
          lastTouchedMap.delete(id);
        }
        resolve();
      };
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
};

const readAllMeta = async (db: IDBDatabase): Promise<StickerMetaRecord[]> => {
  return new Promise<StickerMetaRecord[]>((resolve) => {
    try {
      const tx = db.transaction(STORE_META, 'readonly');
      const req = tx.objectStore(STORE_META).getAll();
      req.onsuccess = () => {
        resolve(Array.isArray(req.result) ? (req.result as StickerMetaRecord[]) : []);
      };
      req.onerror = () => resolve([]);
    } catch {
      resolve([]);
    }
  });
};

const compareMetaForEviction = (
  a: StickerMetaRecord,
  b: StickerMetaRecord,
  downloadedSet: Set<string>
): number => {
  // Prioritize keeping downloaded stickers cached so Download History stays available offline
  const aDl = downloadedSet.has(a.id) ? 1 : 0;
  const bDl = downloadedSet.has(b.id) ? 1 : 0;
  if (aDl !== bDl) return aDl - bDl;
  return (a.lastAccessedAt || a.savedAt) - (b.lastAccessedAt || b.savedAt);
};

const evictOldestEntries = async (db: IDBDatabase, countToEvict: number): Promise<void> => {
  if (countToEvict <= 0) return;
  const metas = await readAllMeta(db);
  if (metas.length === 0) return;
  const downloadedSet = getDownloadedSet();
  metas.sort((a, b) => compareMetaForEviction(a, b, downloadedSet));
  const ids = metas.slice(0, Math.min(countToEvict, metas.length)).map((m) => m.id);
  await deleteIdsFromDb(db, ids);
};

/**
 * Removes expired entries (beyond retentionDays) and trims oldest LRU entries if over maxCount.
 * Reads ONLY lightweight metadata (~80 bytes/entry), never deserializing any sticker Blob.
 */
export const pruneStickerCache = async (): Promise<void> => {
  const db = await openDb();
  if (!db) return;

  const retentionDays = getCacheRetentionDays();
  const maxCount = getCacheMaxCount();
  const metas = await readAllMeta(db);
  if (metas.length === 0) return;

  const now = Date.now();
  const toDelete = new Set<string>();

  if (retentionDays > 0) {
    const cutoff = now - retentionDays * 86_400_000;
    for (const m of metas) {
      if (m.savedAt < cutoff) {
        toDelete.add(m.id);
      }
    }
  }

  if (maxCount > 0) {
    const survivors = metas.filter((m) => !toDelete.has(m.id));
    if (survivors.length > maxCount) {
      const downloadedSet = getDownloadedSet();
      survivors.sort((a, b) => compareMetaForEviction(a, b, downloadedSet));
      const excess = survivors.length - maxCount;
      for (let i = 0; i < excess; i++) {
        toDelete.add(survivors[i].id);
      }
    }
  }

  if (toDelete.size > 0) {
    await deleteIdsFromDb(db, Array.from(toDelete));
  }
};

const scheduleDebouncedPrune = (): void => {
  writesSincePrune++;
  if (writesSincePrune >= PRUNE_DEBOUNCE_WRITES) {
    writesSincePrune = 0;
    if (pruneTimer !== null) {
      clearTimeout(pruneTimer);
      pruneTimer = null;
    }
    void pruneStickerCache();
    return;
  }
  if (pruneTimer === null) {
    pruneTimer = setTimeout(() => {
      pruneTimer = null;
      writesSincePrune = 0;
      void pruneStickerCache();
    }, 3500);
  }
};

/**
 * Loads ONLY the cached sticker ID keys into the in-memory HashSet (zero Blobs in RAM)
 * and kicks off non-blocking TTL/LRU pruning.
 */
export const initStickerCache = (): Promise<void> => {
  if (initPromise) return initPromise;

  initPromise = (async () => {
    const db = await openDb();
    if (!db) return;

    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(STORE_META, 'readonly');
        const req = tx.objectStore(STORE_META).getAll();
        req.onsuccess = () => {
          const metas = req.result as StickerMetaRecord[] | undefined;
          if (Array.isArray(metas)) {
            for (const rec of metas) {
              if (rec && typeof rec.id === 'string') {
                cachedIdsSet.add(rec.id);
                if (typeof rec.isAnimated === 'boolean') {
                  cachedAnimatedMap.set(rec.id, rec.isAnimated);
                }
              }
            }
          }
          resolve();
        };
        req.onerror = () => resolve();
      } catch {
        resolve();
      }
    });

    // Run retention / max-count cleanup asynchronously without blocking modal open
    scheduleIdle(() => {
      void pruneStickerCache();
    }, 300);
  })();

  return initPromise;
};

/**
 * O(1) synchronous check against the in-memory cached key set.
 */
export const isStickerCachedSync = (urlOrId: string): boolean => {
  if (!urlOrId) return false;
  return cachedIdsSet.has(getStickerId(urlOrId));
};

/**
 * O(1) synchronous lookup of whether a sticker is animated (from cached meta or session memory).
 */
export const getCachedStickerAnimatedSync = (urlOrId: string): boolean | undefined => {
  if (!urlOrId) return undefined;
  return cachedAnimatedMap.get(getStickerId(urlOrId));
};

/**
 * Records a sticker's animated flag in memory and lazily backfills IndexedDB meta for older cached entries.
 */
export const setCachedStickerAnimated = (urlOrId: string, isAnimated: boolean): void => {
  const id = getStickerId(urlOrId);
  if (!id) return;
  const prev = cachedAnimatedMap.get(id);
  cachedAnimatedMap.set(id, isAnimated);
  if (prev === isAnimated || !cachedIdsSet.has(id)) return;

  void openDb().then((db) => {
    if (!db) return;
    try {
      const tx = db.transaction(STORE_META, 'readwrite');
      const store = tx.objectStore(STORE_META);
      const req = store.get(id);
      req.onsuccess = () => {
        const rec = req.result as StickerMetaRecord | undefined;
        if (rec && rec.isAnimated !== isAnimated) {
          rec.isAnimated = isAnimated;
          store.put(rec);
        }
      };
    } catch {
      // Non-fatal metadata backfill
    }
  });
};

const touchLastAccessed = (db: IDBDatabase, id: string): void => {
  const now = Date.now();
  const prev = lastTouchedMap.get(id) || 0;
  if (now - prev < TOUCH_INTERVAL_MS) return;
  lastTouchedMap.set(id, now);

  try {
    const tx = db.transaction(STORE_META, 'readwrite');
    const store = tx.objectStore(STORE_META);
    const req = store.get(id);
    req.onsuccess = () => {
      const rec = req.result as StickerMetaRecord | undefined;
      if (rec) {
        rec.lastAccessedAt = now;
        store.put(rec);
      }
    };
  } catch {
    // Non-fatal metadata touch failure
  }
};

/**
 * Reads a single cached sticker Blob from IndexedDB.
 */
export const getCachedSticker = async (
  urlOrId: string
): Promise<{ blob: Blob; ext: string } | null> => {
  const id = getStickerId(urlOrId);
  if (!id) return null;
  if (!initPromise) {
    await initStickerCache();
  } else {
    await initPromise;
  }
  if (!cachedIdsSet.has(id)) return null;

  const db = await openDb();
  if (!db) return null;

  return new Promise<{ blob: Blob; ext: string } | null>((resolve) => {
    try {
      const tx = db.transaction(STORE_BLOBS, 'readonly');
      const req = tx.objectStore(STORE_BLOBS).get(id);
      req.onsuccess = () => {
        const rec = req.result as StickerBlobRecord | undefined;
        if (rec && rec.blob && rec.blob.size > 0) {
          touchLastAccessed(db, id);
          resolve({ blob: rec.blob, ext: rec.ext || 'webp' });
        } else {
          cachedIdsSet.delete(id);
          resolve(null);
        }
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
};

/**
 * Reads a batch of visible viewport stickers in ONE single IndexedDB readonly transaction
 * (~2-5ms total for an entire screen, zero network usage, zero persistent RAM bloat).
 */
export const getCachedStickersBatch = async (
  urlsOrIds: string[]
): Promise<Map<string, { blob: Blob; ext: string }>> => {
  const result = new Map<string, { blob: Blob; ext: string }>();
  if (urlsOrIds.length === 0) return result;

  if (!initPromise) {
    await initStickerCache();
  } else {
    await initPromise;
  }

  const uniqueIds: string[] = [];
  const seen = new Set<string>();
  for (const item of urlsOrIds) {
    const id = getStickerId(item);
    if (id && !seen.has(id) && cachedIdsSet.has(id)) {
      seen.add(id);
      uniqueIds.push(id);
    }
  }
  if (uniqueIds.length === 0) return result;

  const db = await openDb();
  if (!db) return result;

  return new Promise<Map<string, { blob: Blob; ext: string }>>((resolve) => {
    try {
      const tx = db.transaction(STORE_BLOBS, 'readonly');
      const store = tx.objectStore(STORE_BLOBS);

      for (const id of uniqueIds) {
        const req = store.get(id);
        req.onsuccess = () => {
          const rec = req.result as StickerBlobRecord | undefined;
          if (rec && rec.blob && rec.blob.size > 0) {
            result.set(id, { blob: rec.blob, ext: rec.ext || 'webp' });
          } else {
            cachedIdsSet.delete(id);
          }
        };
      }

      tx.oncomplete = () => resolve(result);
      tx.onerror = () => resolve(result);
      tx.onabort = () => resolve(result);
    } catch {
      resolve(result);
    }
  });
};

const writeEntryToDb = (
  db: IDBDatabase,
  meta: StickerMetaRecord,
  blobRec: StickerBlobRecord
): Promise<{ ok: boolean; quotaExceeded: boolean }> => {
  return new Promise((resolve) => {
    try {
      const tx = db.transaction([STORE_META, STORE_BLOBS], 'readwrite');
      tx.objectStore(STORE_META).put(meta);
      tx.objectStore(STORE_BLOBS).put(blobRec);
      tx.oncomplete = () => resolve({ ok: true, quotaExceeded: false });
      tx.onerror = () => resolve({ ok: false, quotaExceeded: isQuotaError(tx.error) });
      tx.onabort = () => resolve({ ok: false, quotaExceeded: isQuotaError(tx.error) });
    } catch (err) {
      resolve({ ok: false, quotaExceeded: isQuotaError(err) });
    }
  });
};

/**
 * Persists a validated sticker Blob into IndexedDB, automatically recovering from
 * QuotaExceededError via LRU eviction of oldest cached items.
 */
export const putCachedSticker = async (
  urlOrId: string,
  blob: Blob,
  ext: string
): Promise<boolean> => {
  if (!getCacheEnabled()) return false;
  if (!blob || blob.size === 0) return false;

  const id = getStickerId(urlOrId);
  if (!id) return false;

  const db = await openDb();
  if (!db) return false;

  const now = Date.now();
  const safeExt = ext || 'webp';
  let isAnimated: boolean | undefined;
  try {
    isAnimated = await isAnimatedStickerBlob(blob, safeExt);
  } catch {
    isAnimated = undefined;
  }
  const meta: StickerMetaRecord = {
    id,
    ext: safeExt,
    sizeBytes: blob.size,
    savedAt: now,
    lastAccessedAt: now,
    ...(typeof isAnimated === 'boolean' ? { isAnimated } : {}),
  };
  const blobRec: StickerBlobRecord = {
    id,
    blob,
    ext: safeExt,
  };

  let res = await writeEntryToDb(db, meta, blobRec);
  if (!res.ok && res.quotaExceeded) {
    const evictCount = Math.max(10, Math.ceil(cachedIdsSet.size * 0.1));
    await evictOldestEntries(db, evictCount);
    res = await writeEntryToDb(db, meta, blobRec);
  }

  if (res.ok) {
    cachedIdsSet.add(id);
    if (typeof isAnimated === 'boolean') {
      cachedAnimatedMap.set(id, isAnimated);
    }
    lastTouchedMap.set(id, now);
    pendingQueue.delete(id);
    scheduleDebouncedPrune();
    return true;
  }
  return false;
};

/**
 * Returns cached sticker count & total bytes by reading ONLY lightweight metadata records.
 */
export const getStickerCacheStats = async (): Promise<StickerCacheStats> => {
  if (!initPromise) {
    await initStickerCache();
  } else {
    await initPromise;
  }

  const db = await openDb();
  if (!db) return { count: 0, totalBytes: 0 };

  const metas = await readAllMeta(db);
  let totalBytes = 0;
  for (const m of metas) {
    if (typeof m.sizeBytes === 'number' && m.sizeBytes > 0) {
      totalBytes += m.sizeBytes;
    }
  }
  return { count: metas.length, totalBytes };
};

/**
 * Formats byte sizes cleanly for the Settings modal (e.g., "48.2 MB", "820 KB").
 */
export const formatCacheBytes = (bytes: number): string => {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  if (bytes < 1024 * 1024) {
    return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  }
  const mb = bytes / (1024 * 1024);
  if (mb < 1024) {
    return `${mb >= 100 ? mb.toFixed(0) : mb.toFixed(1)} MB`;
  }
  return `${(mb / 1024).toFixed(2)} GB`;
};

/**
 * Empties the entire local IndexedDB sticker cache and cancels pending background jobs.
 */
export const clearStickerCache = async (): Promise<void> => {
  pendingQueue.clear();
  sessionFailedIds.clear();
  lastTouchedMap.clear();
  cachedIdsSet.clear();
  cachedAnimatedMap.clear();

  const db = await openDb();
  if (!db) return;

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction([STORE_META, STORE_BLOBS], 'readwrite');
      tx.objectStore(STORE_META).clear();
      tx.objectStore(STORE_BLOBS).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
};

export const stopBackgroundCacheQueue = (): void => {
  pendingQueue.clear();
};

const pickMostUrgentJob = (): PendingCacheJob | null => {
  let best: PendingCacheJob | null = null;
  for (const job of pendingQueue.values()) {
    if (cachedIdsSet.has(job.id) || inFlightIds.has(job.id)) {
      pendingQueue.delete(job.id);
      continue;
    }
    if (!best || job.expiresAtMs < best.expiresAtMs) {
      best = job;
    }
  }
  if (best) {
    pendingQueue.delete(best.id);
  }
  return best;
};

const fetchAndStoreJob = async (job: PendingCacheJob): Promise<void> => {
  if (!getCacheEnabled() || !isOnMessagesRoute()) return;
  if (cachedIdsSet.has(job.id) || isStickerUrlExpired(job.url)) return;

  try {
    let res = await fetch(job.url, { cache: 'force-cache' }).catch(() => null);
    if (!res || !res.ok) {
      res = await fetch(job.url);
    }
    if (!res.ok) {
      sessionFailedIds.add(job.id);
      return;
    }
    const ct = (res.headers?.get('content-type') || '').toLowerCase();
    if (ct && !ct.startsWith('image/') && !ct.includes('octet-stream')) {
      sessionFailedIds.add(job.id);
      return;
    }
    const blob = await res.blob();
    if (!blob || blob.size === 0) {
      sessionFailedIds.add(job.id);
      return;
    }
    const headBytes = await readBlobBytes(blob.slice(0, 32));
    if (isLikelyHtmlBytes(headBytes)) {
      sessionFailedIds.add(job.id);
      return;
    }
    const ext = getExtFromContentType(ct || blob.type || null);
    await putCachedSticker(job.id, blob, ext);
  } catch {
    sessionFailedIds.add(job.id);
  }
};

const pumpBackgroundQueue = (): void => {
  idlePumpScheduled = false;
  if (!getCacheEnabled() || !isOnMessagesRoute()) {
    if (!getCacheEnabled()) pendingQueue.clear();
    return;
  }

  // Pause gently while a user-initiated batch download is running so ZIPs get 100% bandwidth
  if (runtimeState.isProcessingBatch) {
    return;
  }

  while (activeWorkers < BG_CACHE_CONCURRENCY && pendingQueue.size > 0) {
    const job = pickMostUrgentJob();
    if (!job) break;

    activeWorkers++;
    inFlightIds.add(job.id);

    void fetchAndStoreJob(job).finally(() => {
      activeWorkers = Math.max(0, activeWorkers - 1);
      inFlightIds.delete(job.id);
      if (pendingQueue.size > 0 && !idlePumpScheduled) {
        idlePumpScheduled = true;
        scheduleIdle(pumpBackgroundQueue, 80);
      }
    });
  }
};

export const resumeBackgroundCacheQueue = (): void => {
  if (pendingQueue.size === 0 || idlePumpScheduled) return;
  if (!getCacheEnabled() || !isOnMessagesRoute() || runtimeState.isProcessingBatch) return;
  idlePumpScheduled = true;
  scheduleIdle(pumpBackgroundQueue, 120);
};

/**
 * Immediately enqueues detected chat stickers (ONLY on `/messages`) for non-blocking
 * background persistence into IndexedDB, prioritized by soonest `x-expires` first.
 */
export const enqueueStickersForCache = (urls: string[]): void => {
  if (urls.length === 0) return;
  if (!getCacheEnabled() || !isOnMessagesRoute() || !getIndexedDbFactory()) return;

  const startQueue = () => {
    if (!getCacheEnabled() || !isOnMessagesRoute()) return;
    const nowMs = Date.now();
    let added = false;

    for (const url of urls) {
      if (!url || isStickerUrlExpired(url, nowMs)) continue;
      const id = getStickerId(url);
      if (!id || cachedIdsSet.has(id) || inFlightIds.has(id) || sessionFailedIds.has(id)) {
        continue;
      }
      const expiresAtMs = getStickerExpiresAtMs(url) ?? Number.MAX_SAFE_INTEGER;
      const existing = pendingQueue.get(id);
      if (!existing || expiresAtMs > existing.expiresAtMs) {
        pendingQueue.set(id, { id, url, expiresAtMs });
        added = true;
      }
    }

    if (added && !idlePumpScheduled && !runtimeState.isProcessingBatch) {
      idlePumpScheduled = true;
      scheduleIdle(pumpBackgroundQueue, 60);
    }
  };

  if (!initPromise) {
    void initStickerCache().then(startQueue);
  } else {
    void initPromise.then(startQueue);
  }
};

/**
 * Resets module state for unit tests.
 */
export const resetStickerCacheState = (): void => {
  if (pruneTimer !== null) {
    clearTimeout(pruneTimer);
    pruneTimer = null;
  }
  dbPromise = null;
  initPromise = null;
  cachedIdsSet.clear();
  cachedAnimatedMap.clear();
  pendingQueue.clear();
  inFlightIds.clear();
  sessionFailedIds.clear();
  lastTouchedMap.clear();
  activeWorkers = 0;
  writesSincePrune = 0;
  idlePumpScheduled = false;
};
