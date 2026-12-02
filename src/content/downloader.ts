import JSZip from 'jszip';
import {
  convertAnimatedWebpToGifBytes,
  convertStaticBlob,
  convertStickerBlob,
  isAnimatedWebpBytes,
  isGifBytes,
  readBlobBytes,
} from './converter';
import { t } from './i18n';
import { runtimeState } from './state';
import {
  getCachedSticker,
  putCachedSticker,
  resumeBackgroundCacheQueue,
} from './stickerCache';
import { getDefaultDownloadFormatConfig, getDelay, markAsDownloaded } from './storage';
import type { DownloadAction, DownloadFormatConfig } from './types';
import { showProgressModal } from './ui/progressModal';
import { ExtensionWorkerPool } from './workerPool';

export const getExtension = (res: Response): string => {
  const contentType = res.headers.get('content-type');
  if (!contentType) return 'webp';
  if (contentType.includes('png')) return 'png';
  if (contentType.includes('jpeg') || contentType.includes('jpg')) return 'jpg';
  if (contentType.includes('gif')) return 'gif';
  return 'webp';
};

/**
 * Converts a Blob to Base64 via native FileReader.
 */
export const blobToBase64 = (blob: Blob): Promise<string> => {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const res = reader.result as string;
      if (!res) {
        resolve('');
        return;
      }
      const commaIdx = res.indexOf(',');
      resolve(commaIdx !== -1 ? res.slice(commaIdx + 1) : res);
    };
    reader.onerror = () => {
      reject(reader.error || new Error('Failed to convert blob to base64'));
    };
    reader.readAsDataURL(blob);
  });
};

export const triggerBlobDownload = (blob: Blob, filename: string): void => {
  const url = window.URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  // Delay revoke so async Android download managers don't fail
  setTimeout(() => window.URL.revokeObjectURL(url), 60000);
};

export const assertValidStickerResponse = (res: Response): void => {
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}`);
  }
  const ct = (res.headers?.get('content-type') || '').toLowerCase();
  if (ct && !ct.startsWith('image/') && !ct.includes('octet-stream')) {
    throw new Error(`Invalid sticker content-type: ${ct}`);
  }
};

export const isLikelyHtmlOrEmptyBytes = (bytes: Uint8Array): boolean => {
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

export const fetchStickerWithCacheFallback = async (stickerUrl: string): Promise<Response> => {
  try {
    const cached = await fetch(stickerUrl, { cache: 'force-cache' });
    assertValidStickerResponse(cached);
    return cached;
  } catch {
    const fresh = await fetch(stickerUrl);
    assertValidStickerResponse(fresh);
    return fresh;
  }
};

/**
 * Loads a sticker Blob checking local IndexedDB cache FIRST (0 ms, offline-safe),
 * falling back to HTTP fetch and persisting newly fetched stickers into IndexedDB.
 */
export const loadStickerBlob = async (
  stickerUrl: string
): Promise<{ blob: Blob; ext: string; fromCache: boolean }> => {
  const cached = await getCachedSticker(stickerUrl);
  if (cached && cached.blob && cached.blob.size > 0) {
    return { blob: cached.blob, ext: cached.ext, fromCache: true };
  }

  const res = await fetchStickerWithCacheFallback(stickerUrl);
  const ext = getExtension(res);
  const blob = await res.blob();
  const headerBytes = await readBlobBytes(blob.slice(0, 32));
  if (isLikelyHtmlOrEmptyBytes(headerBytes)) {
    throw new Error('Invalid non-image sticker payload');
  }

  // Persist into local IndexedDB without blocking the download pipeline
  void putCachedSticker(stickerUrl, blob, ext);
  return { blob, ext, fromCache: false };
};

export interface ExecuteDownloadCallbacks {
  onRefreshUI: () => void;
}

export const executeDownload = async (
  action: DownloadAction,
  selectedUrls: string[],
  callbacks: ExecuteDownloadCallbacks,
  formatConfig?: DownloadFormatConfig
): Promise<void> => {
  if (runtimeState.isProcessingBatch || selectedUrls.length === 0) return;
  runtimeState.isProcessingBatch = true;

  const effectiveFormat = formatConfig ?? getDefaultDownloadFormatConfig();
  const isZip = action === 'zip';
  const needsConversion =
    effectiveFormat.staticFormat !== 'original' || effectiveFormat.animatedFormat !== 'original';

  let workerPool: ExtensionWorkerPool | null = null;
  const progressModal = showProgressModal(
    isZip ? t('compressingTitle') : t('downloadingTitle'),
    selectedUrls.length,
    action,
    () => {
      workerPool?.dispose();
    }
  );

  try {
    if (isZip) {
      const zip = new JSZip();
      const packedUrls: string[] = [];
      let failedCount = 0;
      let completedCount = 0;
      let activeIndex = 0;

      // Spin up multi-core extension Web Worker pool whenever format conversion is requested.
      // Network fetch ALWAYS runs 6x in parallel (decoupled from conversion!), so static JPG/PNG
      // and pass-through WebP fly at full 6x concurrency while animated GIFs encode across
      // multiple real CPU cores on Desktop (and safely 1 off-main-thread worker on Mobile).
      let poolReady = false;
      if (needsConversion) {
        workerPool = new ExtensionWorkerPool();
        poolReady = await workerPool.init();
      }

      // Main-thread fallback mutex: ensures at most 1 main-thread ImageDecoder runs if worker pool is unavailable
      let mainGifChain: Promise<void> = Promise.resolve();
      const runSerializedMainGif = <T>(fn: () => Promise<T>): Promise<T> => {
        const next = mainGifChain.then(fn, fn);
        mainGifChain = next.then(
          () => undefined,
          () => undefined
        );
        return next;
      };

      const FETCH_CONCURRENCY = 6;

      const fetchWorker = async () => {
        while (activeIndex < selectedUrls.length) {
          if (progressModal.isCancelled()) return;
          const i = activeIndex++;
          const stickerUrl = selectedUrls[i];
          const itemIndex = i + 1;

          try {
            const { blob: rawBlob, ext: origExt } = await loadStickerBlob(stickerUrl);
            if (progressModal.isCancelled()) return;

            // Single own-realm byte read per sticker (eliminates duplicate FileReaders + Base64)
            const rawBytes = await readBlobBytes(rawBlob);
            if (progressModal.isCancelled()) return;
            if (isLikelyHtmlOrEmptyBytes(rawBytes)) {
              throw new Error('Invalid non-image sticker payload');
            }

            let outBytes: Uint8Array = rawBytes;
            let outExt = origExt;

            if (needsConversion) {
              const isAnimated =
                origExt === 'gif' || isAnimatedWebpBytes(rawBytes) || isGifBytes(rawBytes);

              if (isAnimated) {
                if (effectiveFormat.animatedFormat === 'gif' && origExt !== 'gif') {
                  let converted =
                    poolReady && workerPool ? await workerPool.convertGif(rawBytes) : null;

                  if (!converted && !progressModal.isCancelled()) {
                    try {
                      const fallbackBytes = await runSerializedMainGif(() =>
                        convertAnimatedWebpToGifBytes(rawBlob, {
                          shouldCancel: progressModal.isCancelled,
                        })
                      );
                      if (fallbackBytes) {
                        converted = { bytes: fallbackBytes, ext: 'gif' };
                      }
                    } catch (err) {
                      console.warn(
                        '[Sticky] Animated WebP -> GIF conversion failed, keeping original:',
                        err
                      );
                    }
                  }

                  if (converted) {
                    outBytes = converted.bytes;
                    outExt = converted.ext;
                  }
                }
              } else if (
                (effectiveFormat.staticFormat === 'png' && origExt !== 'png') ||
                (effectiveFormat.staticFormat === 'jpeg' && origExt !== 'jpg')
              ) {
                const targetFmt = effectiveFormat.staticFormat;
                let converted =
                  poolReady && workerPool
                    ? await workerPool.convertStatic(rawBytes, origExt, targetFmt)
                    : null;

                if (!converted && !progressModal.isCancelled()) {
                  try {
                    const outBlob = await convertStaticBlob(rawBlob, targetFmt);
                    const fallbackBytes = await readBlobBytes(outBlob);
                    converted = {
                      bytes: fallbackBytes,
                      ext: targetFmt === 'jpeg' ? 'jpg' : 'png',
                    };
                  } catch (err) {
                    console.warn(
                      `[Sticky] Static -> ${targetFmt} conversion failed, keeping original:`,
                      err
                    );
                  }
                }

                if (converted) {
                  outBytes = converted.bytes;
                  outExt = converted.ext;
                }
              }
            }

            if (progressModal.isCancelled()) return;

            // Pass own-realm Uint8Array directly to JSZip (zero Base64, GeckoView/Xray-safe).
            // Do NOT mark as downloaded yet — only mark once the ZIP is actually built & triggered!
            zip.file(`tiktok-sticker-${itemIndex}.${outExt}`, outBytes);
            packedUrls.push(stickerUrl);
          } catch {
            failedCount++;
            console.error(t('errorDownload'), stickerUrl);
          } finally {
            completedCount++;
            progressModal.update(completedCount, selectedUrls.length);
          }
        }
      };

      try {
        const workers = Array.from(
          { length: Math.min(FETCH_CONCURRENCY, selectedUrls.length) },
          () => fetchWorker()
        );
        await Promise.all(workers);
      } finally {
        workerPool?.dispose();
        workerPool = null;
      }

      if (progressModal.isCancelled()) {
        callbacks.onRefreshUI();
        return;
      }

      if (packedUrls.length > 0) {
        try {
          progressModal.setStatus(t('generatingZip'));
          const blob = await zip.generateAsync({
            type: 'blob',
            mimeType: 'application/zip',
            compression: 'STORE',
          });
          if (progressModal.isCancelled()) return;
          triggerBlobDownload(blob, `tiktok-stickers-${Date.now()}.zip`);

          // Mark packed stickers as downloaded ONLY after the ZIP has been delivered to the browser
          for (const url of packedUrls) {
            markAsDownloaded(url);
          }

          callbacks.onRefreshUI();
          progressModal.complete(
            failedCount > 0
              ? t('completedZipPartial', { skipped: failedCount })
              : t('completedZip')
          );
        } catch (err: unknown) {
          console.error('Error al generar el ZIP:', err);
          progressModal.close();
          const detail = err instanceof Error ? err.message : err ? String(err) : '';
          alert(detail ? `${t('errorZip')}\n(${detail})` : t('errorZip'));
        }
      } else {
        progressModal.close();
        if (failedCount > 0) {
          alert(t('expiredDownloadFailed'));
        }
      }
    } else {
      let index = 1;
      let downloadedCount = 0;
      let failedCount = 0;
      for (const stickerUrl of selectedUrls) {
        if (progressModal.isCancelled()) {
          break;
        }
        try {
          progressModal.update(index, selectedUrls.length);
          const { blob: rawBlob, ext: origExt } = await loadStickerBlob(stickerUrl);
          if (progressModal.isCancelled()) break;

          const { blob, ext } = await convertStickerBlob(rawBlob, origExt, effectiveFormat, {
            shouldCancel: progressModal.isCancelled,
          });
          if (progressModal.isCancelled()) break;

          triggerBlobDownload(blob, `tiktok-sticker-${Date.now()}-${index}.${ext}`);
          markAsDownloaded(stickerUrl);
          downloadedCount++;

          const delayMs = getDelay() * 1000;
          const startDelay = Date.now();
          while (Date.now() - startDelay < delayMs) {
            if (progressModal.isCancelled()) break;
            await new Promise((r) => setTimeout(r, 100));
          }
        } catch {
          failedCount++;
          console.error(t('errorDownload'), stickerUrl);
        }
        index++;
      }

      callbacks.onRefreshUI();
      if (progressModal.isCancelled()) {
        return;
      }
      if (downloadedCount === 0 && failedCount > 0) {
        progressModal.close();
        alert(t('expiredDownloadFailed'));
      } else {
        progressModal.complete(
          failedCount > 0
            ? t('completedSeqPartial', { skipped: failedCount })
            : t('completedSeq')
        );
      }
    }
  } finally {
    workerPool?.dispose();
    runtimeState.isProcessingBatch = false;
    resumeBackgroundCacheQueue();
  }
};
