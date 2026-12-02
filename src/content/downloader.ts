import JSZip from 'jszip';
import { convertStickerBlob } from './converter';
import { t } from './i18n';
import { runtimeState } from './state';
import { getDefaultDownloadFormatConfig, getDelay, markAsDownloaded } from './storage';
import type { DownloadAction, DownloadFormatConfig } from './types';
import { showProgressModal } from './ui/progressModal';

export const getExtension = (res: Response): string => {
  const contentType = res.headers.get('content-type');
  if (!contentType) return 'webp';
  if (contentType.includes('png')) return 'png';
  if (contentType.includes('jpeg') || contentType.includes('jpg')) return 'jpg';
  if (contentType.includes('gif')) return 'gif';
  return 'webp';
};

/**
 * Converts a Blob to Base64 via native FileReader (immune to GeckoView/Xray ArrayBuffer instanceof issues in Firefox Android).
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

export const fetchStickerWithCacheFallback = async (stickerUrl: string): Promise<Response> => {
  try {
    return await fetch(stickerUrl, { cache: 'force-cache' });
  } catch {
    return await fetch(stickerUrl);
  }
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
  const progressModal = showProgressModal(
    isZip ? t('compressingTitle') : t('downloadingTitle'),
    selectedUrls.length,
    action
  );

  try {
    if (isZip) {
      const zip = new JSZip();
      let completedCount = 0;
      let successCount = 0;
      let activeIndex = 0;
      // Lower concurrency when encoding animated GIFs to avoid RAM spikes on Firefox Android
      const CONCURRENCY = effectiveFormat.animatedFormat === 'gif' ? 2 : 6;

      const fetchWorker = async () => {
        while (activeIndex < selectedUrls.length) {
          if (progressModal.isCancelled()) return;
          const i = activeIndex++;
          const stickerUrl = selectedUrls[i];
          const itemIndex = i + 1;

          try {
            const res = await fetchStickerWithCacheFallback(stickerUrl);
            if (progressModal.isCancelled()) return;
            const origExt = getExtension(res);
            const rawBlob = await res.blob();
            if (progressModal.isCancelled()) return;

            const { blob, ext } = await convertStickerBlob(rawBlob, origExt, effectiveFormat);
            if (progressModal.isCancelled()) return;

            const base64 = await blobToBase64(blob);
            zip.file(`tiktok-sticker-${itemIndex}.${ext}`, base64, { base64: true });
            markAsDownloaded(stickerUrl);
            successCount++;
          } catch {
            console.error(t('errorDownload'), stickerUrl);
          } finally {
            completedCount++;
            progressModal.update(completedCount, selectedUrls.length);
          }
        }
      };

      const workers = Array.from(
        { length: Math.min(CONCURRENCY, selectedUrls.length) },
        () => fetchWorker()
      );
      await Promise.all(workers);

      if (progressModal.isCancelled()) {
        callbacks.onRefreshUI();
        return;
      }

      if (successCount > 0) {
        try {
          progressModal.setStatus(t('generatingZip'));
          const blob = await zip.generateAsync({
            type: 'blob',
            mimeType: 'application/zip',
            compression: 'STORE',
          });
          if (progressModal.isCancelled()) return;
          triggerBlobDownload(blob, `tiktok-stickers-${Date.now()}.zip`);

          callbacks.onRefreshUI();
          progressModal.complete(t('completedZip'));
        } catch (err: unknown) {
          console.error('Error al generar el ZIP:', err);
          progressModal.close();
          const detail =
            err instanceof Error ? err.message : err ? String(err) : '';
          alert(detail ? `${t('errorZip')}\n(${detail})` : t('errorZip'));
        }
      } else {
        progressModal.close();
      }
    } else {
      let index = 1;
      for (const stickerUrl of selectedUrls) {
        if (progressModal.isCancelled()) {
          break;
        }
        try {
          progressModal.update(index, selectedUrls.length);
          const res = await fetchStickerWithCacheFallback(stickerUrl);
          if (progressModal.isCancelled()) break;
          const origExt = getExtension(res);
          const rawBlob = await res.blob();
          if (progressModal.isCancelled()) break;

          const { blob, ext } = await convertStickerBlob(rawBlob, origExt, effectiveFormat);
          if (progressModal.isCancelled()) break;

          triggerBlobDownload(blob, `tiktok-sticker-${Date.now()}-${index}.${ext}`);
          markAsDownloaded(stickerUrl);

          const delayMs = getDelay() * 1000;
          const startDelay = Date.now();
          while (Date.now() - startDelay < delayMs) {
            if (progressModal.isCancelled()) break;
            await new Promise((r) => setTimeout(r, 100));
          }
        } catch {
          console.error(t('errorDownload'), stickerUrl);
        }
        index++;
      }

      callbacks.onRefreshUI();
      if (progressModal.isCancelled()) {
        return;
      }
      progressModal.complete(t('completedSeq'));
    }
  } finally {
    runtimeState.isProcessingBatch = false;
  }
};
