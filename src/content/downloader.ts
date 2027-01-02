import JSZip from 'jszip';
import {
  convertAnimatedStickerToMp4Bytes,
  convertAnimatedWebpToGifBytes,
  convertStaticBlob,
  convertStickerBlob,
  isAnimatedWebpBytes,
  isGifBytes,
  readBlobBytes,
} from './converter';
import {
  getHistoryBlob,
  getHistoryRecordSync,
  hasHistoryBlobSync,
  recordDownloadHistory,
} from './downloadHistory';
import { t } from './i18n';
import { recordDownloadForReviewPrompt } from './reviewPrompt';
import { runtimeState } from './state';
import {
  getCachedSticker,
  putCachedSticker,
  resumeBackgroundCacheQueue,
} from './stickerCache';
import { getDefaultDownloadFormatConfig, getDelay, markAsDownloaded } from './storage';
import type { DownloadAction, DownloadFormatConfig, DownloadHistoryContext } from './types';
import { showProgressModal } from './ui/progressModal';
import { showReviewPromptModal } from './ui/reviewPromptModal';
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

export const detectExtFromHeaderBytes = (bytes: Uint8Array, fallbackExt: string): string => {
  if (!bytes || bytes.length < 4) return fallbackExt;
  // JPEG: FF D8 FF
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'jpg';
  // PNG: 89 50 4E 47
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    return 'png';
  }
  // GIF: 47 49 46 38
  if (bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38) {
    return 'gif';
  }
  // WebP: RIFF....WEBP
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return 'webp';
  }
  return fallbackExt;
};

export const fetchStickerWithCacheFallback = async (stickerUrl: string): Promise<Response> => {
  try {
    const cached = await fetch(stickerUrl, { cache: 'force-cache' });
    assertValidStickerResponse(cached);
    return cached;
  } catch {
    try {
      const fresh = await fetch(stickerUrl);
      assertValidStickerResponse(fresh);
      return fresh;
    } catch (freshErr) {
      // Final safety net if a TikTok media CDN requires credentials for CORS
      if (/tiktok(?:cdn)?|ibyteimg|byteoversea/i.test(stickerUrl)) {
        const withCreds = await fetch(stickerUrl, { credentials: 'include' });
        assertValidStickerResponse(withCreds);
        return withCreds;
      }
      throw freshErr;
    }
  }
};

export interface LoadStickerBlobOptions {
  skipChatCacheWrite?: boolean;
}

/**
 * Loads a media Blob checking independent Download History FIRST (0 ms, offline-safe, works
 * even when Chat Cache is disabled/cleared), then Chat Cache (0 ms), then HTTP fetch.
 */
export const loadStickerBlob = async (
  stickerUrl: string,
  options?: LoadStickerBlobOptions
): Promise<{ blob: Blob; ext: string; fromCache: boolean }> => {
  const fromHistory = await getHistoryBlob(stickerUrl);
  if (fromHistory && fromHistory.blob && fromHistory.blob.size > 0) {
    return { blob: fromHistory.blob, ext: fromHistory.ext, fromCache: true };
  }

  const cached = await getCachedSticker(stickerUrl);
  if (cached && cached.blob && cached.blob.size > 0) {
    return { blob: cached.blob, ext: cached.ext, fromCache: true };
  }

  const res = await fetchStickerWithCacheFallback(stickerUrl);
  const rawCt = (res.headers?.get('content-type') || '').toLowerCase();
  let ext = getExtension(res);
  const blob = await res.blob();
  const headerBytes = await readBlobBytes(blob.slice(0, 32));
  if (isLikelyHtmlOrEmptyBytes(headerBytes)) {
    throw new Error('Invalid non-image sticker payload');
  }
  if (!rawCt || rawCt.includes('octet-stream')) {
    ext = detectExtFromHeaderBytes(headerBytes, ext);
  }

  // Persist into optional local chat cache without blocking the download pipeline
  if (!options?.skipChatCacheWrite) {
    void putCachedSticker(stickerUrl, blob, ext);
  }
  return { blob, ext, fromCache: false };
};

export interface ExecuteDownloadCallbacks {
  onRefreshUI: () => void;
}

export const executeDownload = async (
  action: DownloadAction,
  selectedUrls: string[],
  callbacks: ExecuteDownloadCallbacks,
  formatConfig?: DownloadFormatConfig,
  historyContext?: DownloadHistoryContext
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
      const packedEntries: Array<{
        url: string;
        ext: string;
        origExt: string;
        rawBlob?: Blob;
        isClip: boolean;
      }> = [];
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
            const historyRec = getHistoryRecordSync(stickerUrl);
            const isClip =
              stickerUrl.startsWith('clip:') ||
              historyRec?.mediaKind === 'clip' ||
              origExt === 'mp4' ||
              origExt === 'webm';

            if (needsConversion && !isClip) {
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
                } else if (effectiveFormat.animatedFormat === 'mp4' && origExt !== 'mp4') {
                  let converted =
                    poolReady && workerPool ? await workerPool.convertMp4(rawBytes) : null;

                  if (!converted && !progressModal.isCancelled()) {
                    try {
                      const fallbackBytes = await runSerializedMainGif(() =>
                        convertAnimatedStickerToMp4Bytes(rawBlob, {
                          shouldCancel: progressModal.isCancelled,
                        })
                      );
                      if (fallbackBytes) {
                        converted = { bytes: fallbackBytes, ext: 'mp4' };
                      }
                    } catch (err) {
                      console.warn(
                        '[Sticky] Animated -> MP4 conversion failed, keeping original:',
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
            const zipEntryName = isClip
              ? historyRec?.filename || `tiktok-clip-${itemIndex}.${outExt}`
              : `tiktok-sticker-${itemIndex}.${outExt}`;
            zip.file(zipEntryName, outBytes);
            packedEntries.push({
              url: stickerUrl,
              ext: outExt,
              origExt,
              rawBlob: hasHistoryBlobSync(stickerUrl) ? undefined : rawBlob,
              isClip,
            });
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

      if (packedEntries.length > 0) {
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
          for (const entry of packedEntries) {
            if (!entry.isClip) {
              markAsDownloaded(entry.url);
            }
          }
          void recordDownloadHistory(
            packedEntries.map((entry) => ({
              url: entry.url,
              source: historyContext?.source,
              conversationId: historyContext?.conversationId,
              conversationLabel: historyContext?.conversationLabel,
              preserveExistingOrigin: historyContext?.preserveExistingOrigin,
              action: 'zip',
              format: entry.ext,
              blob: entry.rawBlob,
              blobExt: entry.origExt,
            }))
          );

          callbacks.onRefreshUI();
          const shouldAskReview = recordDownloadForReviewPrompt('pack');
          progressModal.complete(
            failedCount > 0
              ? t('completedZipPartial', { skipped: failedCount })
              : t('completedZip'),
            shouldAskReview ? () => showReviewPromptModal() : undefined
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

          const historyRec = getHistoryRecordSync(stickerUrl);
          const isClip =
            stickerUrl.startsWith('clip:') ||
            historyRec?.mediaKind === 'clip' ||
            origExt === 'mp4' ||
            origExt === 'webm';

          let blob = rawBlob;
          let ext = origExt;
          if (!isClip) {
            const converted = await convertStickerBlob(rawBlob, origExt, effectiveFormat, {
              shouldCancel: progressModal.isCancelled,
            });
            if (progressModal.isCancelled()) break;
            blob = converted.blob;
            ext = converted.ext;
          }

          const filename = isClip
            ? historyRec?.filename || `tiktok-clip-${Date.now()}-${index}.${ext}`
            : `tiktok-sticker-${Date.now()}-${index}.${ext}`;
          triggerBlobDownload(blob, filename);
          if (!isClip) {
            markAsDownloaded(stickerUrl);
          }
          void recordDownloadHistory([
            {
              url: stickerUrl,
              source: historyContext?.source,
              conversationId: historyContext?.conversationId,
              conversationLabel: historyContext?.conversationLabel,
              preserveExistingOrigin: historyContext?.preserveExistingOrigin,
              action: 'seq',
              format: ext,
              blob: hasHistoryBlobSync(stickerUrl) ? undefined : rawBlob,
              blobExt: origExt,
            },
          ]);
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
        const shouldAskReview = downloadedCount > 0 && recordDownloadForReviewPrompt('pack');
        progressModal.complete(
          failedCount > 0
            ? t('completedSeqPartial', { skipped: failedCount })
            : t('completedSeq'),
          shouldAskReview ? () => showReviewPromptModal() : undefined
        );
      }
    }
  } finally {
    workerPool?.dispose();
    runtimeState.isProcessingBatch = false;
    resumeBackgroundCacheQueue();
  }
};
