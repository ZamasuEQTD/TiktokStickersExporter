import { isAnimatedStickerBlob } from './converter';
import {
  getAllStoredChatScanStates,
  getDownloadedSet,
  getStickerId,
  isNewerStickerUrl,
  markAsDownloaded,
  unmarkAsDownloaded,
} from './storage';
import type {
  DownloadHistoryMediaKind,
  DownloadHistoryRecord,
  DownloadHistorySource,
  RecordDownloadInput,
} from './types';

const DB_NAME = 'StickyDownloadHistoryDB';
const DB_VERSION = 2;
const STORE_ENTRIES = 'entries';
const STORE_BLOBS = 'blobs';
const MAX_HISTORY_BLOB_BYTES = 4 * 1024 * 1024; // 4 MiB cap per cached history item

const compressStaticImageBlobForCache = async (
  blob: Blob,
  ext: string
): Promise<{ blob: Blob; ext: string }> => {
  const lower = ext.toLowerCase();
  if (lower !== 'png' && lower !== 'jpg' && lower !== 'jpeg') {
    return { blob, ext };
  }
  if (typeof document === 'undefined' || typeof createImageBitmap !== 'function') {
    return { blob, ext };
  }
  try {
    const bmp = await createImageBitmap(blob);
    const canvas = document.createElement('canvas');
    canvas.width = bmp.width;
    canvas.height = bmp.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      bmp.close();
      return { blob, ext };
    }
    ctx.drawImage(bmp, 0, 0);
    bmp.close();
    const webpBlob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((b) => resolve(b), 'image/webp', 0.88)
    );
    canvas.width = 0;
    canvas.height = 0;
    if (webpBlob && webpBlob.size > 0 && webpBlob.size < blob.size) {
      return { blob: webpBlob, ext: 'webp' };
    }
  } catch {
    // Keep original blob on any decode/canvas error
  }
  return { blob, ext };
};

interface HistoryBlobRecord {
  id: string;
  blob: Blob;
  ext: string;
}

let dbPromise: Promise<IDBDatabase | null> | null = null;
let initPromise: Promise<void> | null = null;
const historyMap = new Map<string, DownloadHistoryRecord>();
const historyBlobIdsSet = new Set<string>();
// Used strictly as fallback when IndexedDB is unavailable (e.g., jsdom tests)
const memoryBlobFallbackMap = new Map<string, { blob: Blob; ext: string }>();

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
        if (!db.objectStoreNames.contains(STORE_ENTRIES)) {
          const store = db.createObjectStore(STORE_ENTRIES, { keyPath: 'id' });
          store.createIndex('downloadedAt', 'downloadedAt', { unique: false });
          store.createIndex('source', 'source', { unique: false });
          store.createIndex('conversationId', 'conversationId', { unique: false });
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
        console.warn('[Sticky] Failed to open download history IndexedDB:', req.error);
        dbPromise = null;
        resolve(null);
      };
      req.onblocked = () => {
        resolve(null);
      };
    } catch (err) {
      console.warn('[Sticky] Download history IndexedDB unavailable:', err);
      dbPromise = null;
      resolve(null);
    }
  });

  return dbPromise;
};

const normalizeHistoryKey = (idOrUrl: string): string => {
  if (!idOrUrl) return '';
  if (idOrUrl.startsWith('clip:')) return idOrUrl;
  return getStickerId(idOrUrl);
};

const writeRecordsToDb = async (
  db: IDBDatabase | null,
  records: DownloadHistoryRecord[],
  blobs: HistoryBlobRecord[] = []
): Promise<boolean> => {
  if (!db) {
    for (const b of blobs) {
      memoryBlobFallbackMap.set(b.id, { blob: b.blob, ext: b.ext });
      historyBlobIdsSet.add(b.id);
    }
    return true;
  }
  if (records.length === 0 && blobs.length === 0) return true;

  const storeNames = blobs.length > 0 ? [STORE_ENTRIES, STORE_BLOBS] : [STORE_ENTRIES];
  const ok = await new Promise<boolean>((resolve) => {
    try {
      const tx = db.transaction(storeNames, 'readwrite');
      const entryStore = tx.objectStore(STORE_ENTRIES);
      for (const rec of records) {
        entryStore.put(rec);
      }
      if (blobs.length > 0) {
        const blobStore = tx.objectStore(STORE_BLOBS);
        for (const b of blobs) {
          blobStore.put(b);
        }
      }
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
      tx.onabort = () => resolve(false);
    } catch {
      resolve(false);
    }
  });

  if (ok) {
    for (const b of blobs) {
      historyBlobIdsSet.add(b.id);
    }
    return true;
  }

  // If blob write failed (e.g. QuotaExceededError), still persist lightweight metadata
  if (records.length > 0 && blobs.length > 0) {
    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(STORE_ENTRIES, 'readwrite');
        const entryStore = tx.objectStore(STORE_ENTRIES);
        for (const rec of records) {
          entryStore.put(rec);
        }
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
        tx.onabort = () => resolve();
      } catch {
        resolve();
      }
    });
  }
  return false;
};

const deleteIdsFromDb = async (db: IDBDatabase | null, ids: string[]): Promise<void> => {
  for (const id of ids) {
    historyBlobIdsSet.delete(id);
    memoryBlobFallbackMap.delete(id);
  }
  if (!db || ids.length === 0) return;
  await new Promise<void>((resolve) => {
    try {
      const stores = db.objectStoreNames.contains(STORE_BLOBS)
        ? [STORE_ENTRIES, STORE_BLOBS]
        : [STORE_ENTRIES];
      const tx = db.transaction(stores, 'readwrite');
      const entryStore = tx.objectStore(STORE_ENTRIES);
      const blobStore = stores.includes(STORE_BLOBS) ? tx.objectStore(STORE_BLOBS) : null;
      for (const id of ids) {
        entryStore.delete(id);
        blobStore?.delete(id);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
};

const isMeaningfulConvId = (convId?: string): convId is string => {
  return Boolean(convId && convId.trim() && convId !== 'current_chat');
};

const normalizeConvIds = (
  existingIds: string[] | undefined,
  existingPrimary: string | undefined,
  nextConvId: string | undefined
): string[] | undefined => {
  const set = new Set<string>();
  if (Array.isArray(existingIds)) {
    for (const c of existingIds) {
      if (isMeaningfulConvId(c)) set.add(c);
    }
  }
  if (isMeaningfulConvId(existingPrimary)) {
    set.add(existingPrimary);
  }
  if (isMeaningfulConvId(nextConvId)) {
    set.add(nextConvId);
  }
  return set.size > 0 ? Array.from(set) : undefined;
};

/**
 * Loads lightweight download history metadata and blob key IDs into memory (zero Blobs in RAM).
 */
export const initDownloadHistory = (): Promise<void> => {
  if (initPromise) return initPromise;

  initPromise = (async () => {
    const db = await openDb();
    if (!db) return;

    await new Promise<void>((resolve) => {
      try {
        const stores = db.objectStoreNames.contains(STORE_BLOBS)
          ? [STORE_ENTRIES, STORE_BLOBS]
          : [STORE_ENTRIES];
        const tx = db.transaction(stores, 'readonly');

        const metaReq = tx.objectStore(STORE_ENTRIES).getAll();
        metaReq.onsuccess = () => {
          const rows = metaReq.result as DownloadHistoryRecord[] | undefined;
          if (Array.isArray(rows)) {
            for (const row of rows) {
              if (row && typeof row.id === 'string' && row.id) {
                historyMap.set(row.id, row);
              }
            }
          }
        };

        if (stores.includes(STORE_BLOBS)) {
          const keysReq = tx.objectStore(STORE_BLOBS).getAllKeys();
          keysReq.onsuccess = () => {
            const keys = keysReq.result;
            if (Array.isArray(keys)) {
              for (const k of keys) {
                if (typeof k === 'string' && k) {
                  historyBlobIdsSet.add(k);
                }
              }
            }
          };
        }

        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
        tx.onabort = () => resolve();
      } catch {
        resolve();
      }
    });
  })();

  return initPromise;
};

/**
 * O(1) synchronous check of whether a downloaded item has its own independent Blob
 * stored in StickyDownloadHistoryDB (independent of local chat cache settings).
 */
export const hasHistoryBlobSync = (idOrUrl: string): boolean => {
  const id = normalizeHistoryKey(idOrUrl);
  if (!id) return false;
  return historyBlobIdsSet.has(id);
};

/**
 * O(1) synchronous lookup of a history record in memory.
 */
export const getHistoryRecordSync = (idOrUrl: string): DownloadHistoryRecord | undefined => {
  const id = normalizeHistoryKey(idOrUrl);
  if (!id) return undefined;
  return historyMap.get(id);
};

/**
 * Reads a single independent Blob from StickyDownloadHistoryDB.
 */
export const getHistoryBlob = async (
  idOrUrl: string
): Promise<{ blob: Blob; ext: string } | null> => {
  const id = normalizeHistoryKey(idOrUrl);
  if (!id) return null;
  await initDownloadHistory();
  if (!historyBlobIdsSet.has(id)) return null;

  const db = await openDb();
  if (!db) {
    return memoryBlobFallbackMap.get(id) ?? null;
  }
  if (!db.objectStoreNames.contains(STORE_BLOBS)) return null;

  return new Promise<{ blob: Blob; ext: string } | null>((resolve) => {
    try {
      const tx = db.transaction(STORE_BLOBS, 'readonly');
      const req = tx.objectStore(STORE_BLOBS).get(id);
      req.onsuccess = () => {
        const rec = req.result as HistoryBlobRecord | undefined;
        if (rec && rec.blob && rec.blob.size > 0) {
          resolve({ blob: rec.blob, ext: rec.ext || 'webp' });
        } else {
          historyBlobIdsSet.delete(id);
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
 * Reads a batch of independent Blobs from StickyDownloadHistoryDB in ONE readonly transaction.
 */
export const getHistoryBlobsBatch = async (
  idsOrUrls: string[]
): Promise<Map<string, { blob: Blob; ext: string }>> => {
  const result = new Map<string, { blob: Blob; ext: string }>();
  if (idsOrUrls.length === 0) return result;
  await initDownloadHistory();

  const uniqueIds: string[] = [];
  const seen = new Set<string>();
  for (const item of idsOrUrls) {
    const id = normalizeHistoryKey(item);
    if (id && !seen.has(id) && historyBlobIdsSet.has(id)) {
      seen.add(id);
      uniqueIds.push(id);
    }
  }
  if (uniqueIds.length === 0) return result;

  const db = await openDb();
  if (!db) {
    for (const id of uniqueIds) {
      const found = memoryBlobFallbackMap.get(id);
      if (found) result.set(id, found);
    }
    return result;
  }
  if (!db.objectStoreNames.contains(STORE_BLOBS)) return result;

  return new Promise<Map<string, { blob: Blob; ext: string }>>((resolve) => {
    try {
      const tx = db.transaction(STORE_BLOBS, 'readonly');
      const store = tx.objectStore(STORE_BLOBS);
      for (const id of uniqueIds) {
        const req = store.get(id);
        req.onsuccess = () => {
          const rec = req.result as HistoryBlobRecord | undefined;
          if (rec && rec.blob && rec.blob.size > 0) {
            result.set(id, { blob: rec.blob, ext: rec.ext || 'webp' });
          } else {
            historyBlobIdsSet.delete(id);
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

/**
 * Persists one or more confirmed downloads (from chats, comments, video clipper, etc.)
 * into StickyDownloadHistoryDB along with their independent Blobs — completely independent
 * of the local chat cache toggle, retention limits, or route.
 */
export const recordDownloadHistory = async (inputs: RecordDownloadInput[]): Promise<void> => {
  if (inputs.length === 0) return;
  await initDownloadHistory();

  const now = Date.now();
  const dirtyRecords = new Map<string, DownloadHistoryRecord>();
  const dirtyBlobs = new Map<string, HistoryBlobRecord>();

  for (const input of inputs) {
    if (!input || (!input.url && !input.id)) continue;
    const id = input.id ? input.id : normalizeHistoryKey(input.url);
    if (!id) continue;

    const existing = dirtyRecords.get(id) ?? historyMap.get(id);
    const isClipItem = input.source === 'clip' || id.startsWith('clip:');
    const mediaKind: DownloadHistoryMediaKind =
      input.mediaKind ?? existing?.mediaKind ?? (id.startsWith('clip:') ? 'clip' : 'sticker');

    // Created clips/stickers live strictly in IndexedDB (no remote URL to re-fetch from),
    // so skip recording metadata when the exported blob is missing or exceeds the 4 MiB cap
    // to avoid leaving broken/unavailable ghost cards in "Created".
    if (isClipItem && (!input.blob || input.blob.size === 0 || input.blob.size > MAX_HISTORY_BLOB_BYTES)) {
      continue;
    }

    if (mediaKind !== 'clip' && !isClipItem && input.url) {
      markAsDownloaded(input.url);
    }

    const hasNextConv = isMeaningfulConvId(input.conversationId);
    const incomingSource: DownloadHistorySource =
      input.source ?? (mediaKind === 'clip' ? 'clip' : hasNextConv ? 'chat' : 'other');

    const keepOrigin = Boolean(input.preserveExistingOrigin && existing);

    let nextSource: DownloadHistorySource;
    let nextConvId: string | undefined;
    let nextConvLabel: string | undefined;
    let nextConvIds: string[] | undefined;

    if (keepOrigin && existing) {
      nextSource = existing.source;
      nextConvId = existing.conversationId;
      nextConvLabel = existing.conversationLabel;
      nextConvIds = existing.conversationIds;
    } else {
      nextConvId = hasNextConv ? input.conversationId : existing?.conversationId;
      nextConvLabel =
        hasNextConv && input.conversationLabel?.trim()
          ? input.conversationLabel.trim()
          : hasNextConv && input.conversationId !== existing?.conversationId
            ? undefined
            : input.conversationLabel?.trim() || existing?.conversationLabel;
      nextConvIds =
        mediaKind === 'clip'
          ? existing?.conversationIds
          : normalizeConvIds(
              existing?.conversationIds,
              existing?.conversationId,
              hasNextConv ? input.conversationId : undefined
            );

      if (incomingSource === 'clip') {
        nextSource = 'clip';
      } else if (incomingSource === 'comment') {
        nextSource = 'comment';
      } else if (incomingSource === 'chat' || nextConvId) {
        nextSource = 'chat';
      } else {
        nextSource = existing?.source ?? 'other';
      }
    }

    const rawUrl = input.url || existing?.url || id;
    const bestUrl = existing
      ? isNewerStickerUrl(rawUrl, existing.url)
        ? rawUrl
        : existing.url || rawUrl
      : rawUrl;

    const sizeBytes =
      input.blob && input.blob.size > 0 ? input.blob.size : existing?.sizeBytes;

    let isAnimated: boolean | undefined = existing?.isAnimated;
    const fmtLower = (input.blobExt || input.format || existing?.lastFormat || '').toLowerCase();
    if (mediaKind === 'clip' || fmtLower === 'mp4' || fmtLower === 'webm' || fmtLower === 'gif') {
      isAnimated = true;
    } else if (fmtLower === 'png' || fmtLower === 'jpg' || fmtLower === 'jpeg') {
      isAnimated = false;
    } else if (input.blob && input.blob.size > 0) {
      try {
        isAnimated = await isAnimatedStickerBlob(input.blob, fmtLower || 'webp');
      } catch {
        // Keep existing classification on decode failure
      }
    }

    const record: DownloadHistoryRecord = {
      id,
      url: bestUrl,
      downloadedAt: input.downloadedAt ?? now,
      downloadCount: (existing?.downloadCount || 0) + 1,
      source: nextSource,
      mediaKind,
      ...(typeof isAnimated === 'boolean' ? { isAnimated } : {}),
      ...(nextConvId ? { conversationId: nextConvId } : {}),
      ...(nextConvLabel ? { conversationLabel: nextConvLabel } : {}),
      ...(nextConvIds ? { conversationIds: nextConvIds } : {}),
      ...(input.filename
        ? { filename: input.filename }
        : existing?.filename
          ? { filename: existing.filename }
          : {}),
      ...(typeof sizeBytes === 'number' && sizeBytes > 0 ? { sizeBytes } : {}),
      ...(input.action
        ? { lastAction: input.action }
        : existing?.lastAction
          ? { lastAction: existing.lastAction }
          : {}),
      ...(input.format
        ? { lastFormat: input.format }
        : existing?.lastFormat
          ? { lastFormat: existing.lastFormat }
          : {}),
    };

    historyMap.set(id, record);
    dirtyRecords.set(id, record);

    if (input.blob && input.blob.size > 0 && input.blob.size <= MAX_HISTORY_BLOB_BYTES) {
      const rawExt = input.blobExt || input.format || 'webp';
      const compressed = await compressStaticImageBlobForCache(input.blob, rawExt);
      dirtyBlobs.set(id, {
        id,
        blob: compressed.blob,
        ext: compressed.ext,
      });
    }
  }

  if (dirtyRecords.size > 0 || dirtyBlobs.size > 0) {
    const db = await openDb();
    await writeRecordsToDb(
      db,
      Array.from(dirtyRecords.values()),
      Array.from(dirtyBlobs.values())
    );
  }
};

/**
 * Returns all download history records sorted newest-first, automatically backfilling
 * any legacy downloaded sticker IDs found in localStorage & chat scan records.
 */
export const getDownloadHistory = async (): Promise<DownloadHistoryRecord[]> => {
  await initDownloadHistory();

  const downloadedSet = getDownloadedSet();
  const missingIds: string[] = [];
  for (const id of downloadedSet) {
    if (id && !historyMap.has(id)) {
      missingIds.push(id);
    }
  }

  if (missingIds.length > 0) {
    const scanLookup = new Map<string, { url: string; convIds: string[] }>();
    const scanStates = getAllStoredChatScanStates();
    for (const state of scanStates) {
      const convId = state.conversationId;
      for (const sticker of state.stickers) {
        if (!sticker?.id) continue;
        const entry = scanLookup.get(sticker.id);
        if (!entry) {
          scanLookup.set(sticker.id, {
            url: sticker.url || sticker.id,
            convIds: isMeaningfulConvId(convId) ? [convId] : [],
          });
        } else {
          if (sticker.url && isNewerStickerUrl(sticker.url, entry.url)) {
            entry.url = sticker.url;
          }
          if (isMeaningfulConvId(convId) && !entry.convIds.includes(convId)) {
            entry.convIds.push(convId);
          }
        }
      }
    }

    const migrated: DownloadHistoryRecord[] = [];
    for (const id of missingIds) {
      const found = scanLookup.get(id);
      const convIds = found?.convIds ?? [];
      const rec: DownloadHistoryRecord = {
        id,
        url: found?.url || id,
        downloadedAt: 0,
        downloadCount: 1,
        source: convIds.length > 0 ? 'chat' : 'other',
        mediaKind: 'sticker',
        ...(convIds.length > 0 ? { conversationId: convIds[0], conversationIds: convIds } : {}),
      };
      historyMap.set(id, rec);
      migrated.push(rec);
    }

    if (migrated.length > 0) {
      const db = await openDb();
      await writeRecordsToDb(db, migrated);
    }
  }

  return Array.from(historyMap.values()).sort((a, b) => {
    if (b.downloadedAt !== a.downloadedAt) {
      return b.downloadedAt - a.downloadedAt;
    }
    return a.id.localeCompare(b.id);
  });
};

/**
 * Removes specific item IDs/URLs from StickyDownloadHistoryDB (entries + independent blobs)
 * and unmarks sticker IDs from localStorage downloadedIds.
 */
export const removeDownloadHistoryItems = async (urlsOrIds: string[]): Promise<void> => {
  if (urlsOrIds.length === 0) return;
  await initDownloadHistory();

  const allIds: string[] = [];
  const stickerIdsToUnmark: string[] = [];
  for (const item of urlsOrIds) {
    const id = normalizeHistoryKey(item);
    if (!id) continue;
    const existing = historyMap.get(id);
    allIds.push(id);
    if (existing?.mediaKind !== 'clip' && !id.startsWith('clip:')) {
      stickerIdsToUnmark.push(id);
    }
    historyMap.delete(id);
  }

  if (allIds.length === 0) return;
  if (stickerIdsToUnmark.length > 0) {
    unmarkAsDownloaded(stickerIdsToUnmark);
  }

  const db = await openDb();
  await deleteIdsFromDb(db, allIds);
};

/**
 * Empties the entire StickyDownloadHistoryDB (metadata + independent blobs).
 * Never touches StickyStickerCacheDB.
 */
export const clearDownloadHistoryDb = async (): Promise<void> => {
  historyMap.clear();
  historyBlobIdsSet.clear();
  memoryBlobFallbackMap.clear();

  const db = await openDb();
  if (!db) return;

  await new Promise<void>((resolve) => {
    try {
      const stores = db.objectStoreNames.contains(STORE_BLOBS)
        ? [STORE_ENTRIES, STORE_BLOBS]
        : [STORE_ENTRIES];
      const tx = db.transaction(stores, 'readwrite');
      tx.objectStore(STORE_ENTRIES).clear();
      if (stores.includes(STORE_BLOBS)) {
        tx.objectStore(STORE_BLOBS).clear();
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
};

export const getDownloadHistoryCountSync = (): number => {
  return Math.max(historyMap.size, getDownloadedSet().size);
};

/**
 * Resets module state for unit tests.
 */
export const resetDownloadHistoryState = (): void => {
  dbPromise = null;
  initPromise = null;
  historyMap.clear();
  historyBlobIdsSet.clear();
  memoryBlobFallbackMap.clear();
};
