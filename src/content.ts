import { isMobileDevice } from './content/device';
import { getActiveConversationId, registerStickersFromDOM } from './content/dom';
import { executeDownload } from './content/downloader';
import { t } from './content/i18n';
import {
  attachMobileFocusGuards,
  cleanupMobileEnhancements,
  enforceDesktopViewport,
  setupMobileEnhancements,
  syncInboxMobileMessagesBanner,
  updateMobileLayout,
} from './content/mobile';
import { executeChatScan } from './content/scanner';
import { CSS_CLASSES, ELEMENT_IDS, TIKTOK_SELECTORS } from './content/selectors';
import { runtimeState } from './content/state';
import { enqueueStickersForCache, initStickerCache } from './content/stickerCache';
import { deduplicateStickerUrls, isDownloaded } from './content/storage';
import { ensureGlobalMessagesLayoutStyles, syncHeaderAndConversationCards } from './content/styles';
import {
  addDownloadAllButton,
  addIndividualDownloadButtons,
  addSettingsButton,
  resetAllIndivButtonsVisual,
  updateAllUITranslations,
} from './content/ui/buttons';
import {
  checkAndShowMessagesRedirectDialog,
  cleanupLegacyRedirectLocks,
} from './content/ui/redirectDialog';
import { showSettingsModal } from './content/ui/settingsModal';
import { showCustomConfirm } from './content/ui/stickersModal';

import type { ChatScanOptions } from './content/types';

export type { SupportedLang } from './content/types';

console.log('Sticky: TikTok Stickers Exporter content script loaded!');

const isMessagesRoute = (): boolean => window.location.pathname.startsWith('/messages');
const isInboxRoute = (): boolean => window.location.pathname.startsWith('/inbox');

const refreshDownloadUI = (): void => {
  if (!isMessagesRoute()) return;
  addDownloadAllButton(openStickersModal);
  addIndividualDownloadButtons(() => addDownloadAllButton(openStickersModal));
};

const runChatScan = (options?: ChatScanOptions): Promise<void> =>
  executeChatScan(
    {
      onRefreshUI: refreshDownloadUI,
      onOpenStickersModal: openStickersModal,
    },
    options
  );

const openSettings = (): void => {
  showSettingsModal({
    onLanguageChanged: () => updateAllUITranslations(openStickersModal),
    onResetIndivButtonsVisual: resetAllIndivButtonsVisual,
    onRefreshUI: refreshDownloadUI,
  });
};

const openStickersModal = async (): Promise<void> => {
  if (runtimeState.isProcessingBatch) return;

  await initStickerCache();

  const curConvId = getActiveConversationId();
  const curState = registerStickersFromDOM(curConvId);
  const currentImages = Array.from(
    document.querySelectorAll(TIKTOK_SELECTORS.stickerImg)
  ) as HTMLImageElement[];
  const domUrls = currentImages.map((img) => img.src);
  const storedUrls = curState.stickers.map((s) => s.url);
  const allUrls = deduplicateStickerUrls([...storedUrls, ...domUrls]);

  if (allUrls.length > 0) {
    enqueueStickersForCache(allUrls);
  }

  const freshNew = allUrls.filter((url) => !isDownloaded(url));
  const freshOld = allUrls.filter((url) => isDownloaded(url));

  if (freshNew.length === 0 && freshOld.length === 0) {
    alert(t('noStickersOnScreen'));
    return;
  }

  const result = await showCustomConfirm(freshNew, freshOld, curConvId, {
    onRequestScan: (scanOptions) => {
      void runChatScan(scanOptions);
    },
  });
  if (!result || !result.urls || result.urls.length === 0) return;

  await executeDownload(
    result.action,
    result.urls,
    {
      onRefreshUI: refreshDownloadUI,
    },
    result.formatConfig
  );
};

const syncResponsiveMode = (): void => {
  const onMessages = isMessagesRoute();
  const onInbox = isInboxRoute();

  if (onMessages) {
    void initStickerCache();
    ensureGlobalMessagesLayoutStyles();
    syncHeaderAndConversationCards();
  }

  if (isMobileDevice()) {
    if (onMessages) {
      enforceDesktopViewport();
      setupMobileEnhancements();
      updateMobileLayout();
    } else {
      setupMobileEnhancements();
      updateMobileLayout();
      if (onInbox) {
        syncInboxMobileMessagesBanner();
      } else {
        syncInboxMobileMessagesBanner();
        checkAndShowMessagesRedirectDialog();
      }
    }
  } else if (
    document.getElementById(ELEMENT_IDS.mobileEnhancementStyles) ||
    document.body.classList.contains(CSS_CLASSES.chatActiveBody) ||
    document.getElementById(ELEMENT_IDS.inboxMessagesBanner) ||
    document.getElementById(ELEMENT_IDS.redirectDialog)
  ) {
    cleanupMobileEnhancements();
  }
};

cleanupLegacyRedirectLocks();
attachMobileFocusGuards();

syncResponsiveMode();
setTimeout(syncResponsiveMode, 300);
setTimeout(syncResponsiveMode, 800);
setTimeout(syncResponsiveMode, 1800);

if (typeof window !== 'undefined') {
  window.addEventListener('resize', syncResponsiveMode);
}

let rafScheduled = false;

const scheduleResponsiveSync = (): void => {
  if (rafScheduled) return;
  rafScheduled = true;
  const run = () => {
    rafScheduled = false;
    syncResponsiveMode();
  };
  if (typeof requestAnimationFrame === 'function') {
    requestAnimationFrame(run);
  } else {
    setTimeout(run, 16);
  }
};

const observer = new MutationObserver(() => {
  scheduleResponsiveSync();

  if (!isMessagesRoute() || runtimeState.isObserverProcessing) return;
  runtimeState.isObserverProcessing = true;

  setTimeout(() => {
    runtimeState.isObserverProcessing = false;
    if (!isMessagesRoute()) return;
    ensureGlobalMessagesLayoutStyles();
    syncHeaderAndConversationCards();
    refreshDownloadUI();
    addSettingsButton(openSettings);
  }, 500);
});

observer.observe(document.body, {
  childList: true,
  subtree: true,
});
