import { initCommentImageBridge } from './content/commentImageMeta';
import { probeMp4EncodingSupport } from './content/converter';
import { isMobileDevice } from './content/device';
import {
  getActiveConversationId,
  getActiveConversationLabel,
  registerStickersFromDOM,
} from './content/dom';
import { initDownloadHistory } from './content/downloadHistory';
import { executeDownload } from './content/downloader';
import { t } from './content/i18n';
import { queryChatMediaImages } from './content/mediaDetect';
import {
  attachMobileFocusGuards,
  cleanupMobileEnhancements,
  enforceDesktopViewport,
  setupMobileEnhancements,
  syncInboxMobileMessagesBanner,
  updateMobileLayout,
} from './content/mobile';
import { executeChatScan } from './content/scanner';
import { CSS_CLASSES, ELEMENT_IDS } from './content/selectors';
import { runtimeState } from './content/state';
import { enqueueStickersForCache, initStickerCache } from './content/stickerCache';
import { deduplicateStickerUrls, isDownloaded } from './content/storage';
import { ensureGlobalMessagesLayoutStyles, syncHeaderAndConversationCards } from './content/styles';
import {
  addCommentDownloadButtons,
  addDownloadAllButton,
  addIndividualDownloadButtons,
  addSettingsButton,
  resetAllIndivButtonsVisual,
  updateAllUITranslations,
} from './content/ui/buttons';
import { showDownloadHistoryModal } from './content/ui/downloadHistoryModal';
import {
  checkAndShowMessagesRedirectDialog,
  cleanupLegacyRedirectLocks,
} from './content/ui/redirectDialog';
import { showSettingsModal } from './content/ui/settingsModal';
import { syncSidebarHistoryButton } from './content/ui/sidebarHistoryButton';
import { showCustomConfirm } from './content/ui/stickersModal';
import {
  removeAllVideoClipButtons,
  syncVideoClipButtons,
  updateVideoClipButtonsTranslations,
} from './content/ui/videoClipButton';
import { showVideoClipperModal } from './content/ui/videoClipperModal';
import { initVideoSourceBridge } from './content/videoSource';

import type { ChatScanOptions } from './content/types';

export type { SupportedLang } from './content/types';

console.log('Sticky: TikTok Sticker Downloader content script loaded!');

const isMessagesRoute = (): boolean => window.location.pathname.startsWith('/messages');
const isInboxRoute = (): boolean => window.location.pathname.startsWith('/inbox');

const refreshDownloadUI = (): void => {
  if (isMessagesRoute()) {
    addDownloadAllButton(openStickersModal);
    addIndividualDownloadButtons(() => addDownloadAllButton(openStickersModal));
  } else {
    addCommentDownloadButtons();
    addIndividualDownloadButtons();
  }
};

const runChatScan = (options?: ChatScanOptions): Promise<void> =>
  executeChatScan(
    {
      onRefreshUI: refreshDownloadUI,
      onOpenStickersModal: openStickersModal,
    },
    options
  );

const openSettings = async (): Promise<void> => {
  await probeMp4EncodingSupport();
  showSettingsModal({
    onLanguageChanged: () => {
      updateAllUITranslations(openStickersModal);
      updateVideoClipButtonsTranslations();
    },
    onResetIndivButtonsVisual: resetAllIndivButtonsVisual,
    onRefreshUI: refreshDownloadUI,
  });
};

const openDownloadHistoryModal = async (): Promise<void> => {
  if (runtimeState.isProcessingBatch) return;

  await Promise.all([initStickerCache(), initDownloadHistory(), probeMp4EncodingSupport()]);

  const result = await showDownloadHistoryModal({
    onHistoryChanged: refreshDownloadUI,
    onOpenSettings: () => {
      void openSettings();
    },
  });
  if (!result || !result.urls || result.urls.length === 0) return;

  await executeDownload(
    result.action,
    result.urls,
    {
      onRefreshUI: refreshDownloadUI,
    },
    result.formatConfig,
    {
      preserveExistingOrigin: true,
    }
  );
};

const openStickersModal = async (): Promise<void> => {
  if (runtimeState.isProcessingBatch) return;

  await Promise.all([initStickerCache(), probeMp4EncodingSupport()]);

  const curConvId = getActiveConversationId();
  const curConvLabel = getActiveConversationLabel();
  const curState = registerStickersFromDOM(curConvId);
  const currentImages = queryChatMediaImages();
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
    result.formatConfig,
    {
      source: 'chat',
      conversationId: curConvId,
      conversationLabel: curConvLabel,
    }
  );
};

const syncResponsiveMode = (): void => {
  const onMessages = isMessagesRoute();
  const onInbox = isInboxRoute();

  if (onMessages) {
    void initStickerCache();
    void initDownloadHistory();
    void probeMp4EncodingSupport();
    ensureGlobalMessagesLayoutStyles();
    syncHeaderAndConversationCards();
  } else {
    void initDownloadHistory();
    void probeMp4EncodingSupport();
    initCommentImageBridge();
    addCommentDownloadButtons();
    addIndividualDownloadButtons();
  }

  if (isMobileDevice()) {
    removeAllVideoClipButtons();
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
  } else {
    if (
      document.getElementById(ELEMENT_IDS.mobileEnhancementStyles) ||
      document.body.classList.contains(CSS_CLASSES.chatActiveBody) ||
      document.getElementById(ELEMENT_IDS.inboxMessagesBanner) ||
      document.getElementById(ELEMENT_IDS.redirectDialog)
    ) {
      cleanupMobileEnhancements();
    }
    initVideoSourceBridge();
    syncSidebarHistoryButton(openDownloadHistoryModal);
    if (onMessages) {
      removeAllVideoClipButtons();
    } else {
      syncVideoClipButtons(showVideoClipperModal);
    }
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

let commentObserverScheduled = false;

const observer = new MutationObserver(() => {
  if (runtimeState.isChatScanning) return;
  scheduleResponsiveSync();

  if (!isMessagesRoute()) {
    if (commentObserverScheduled) return;
    commentObserverScheduled = true;
    setTimeout(() => {
      commentObserverScheduled = false;
      if (!isMessagesRoute()) {
        addCommentDownloadButtons();
        addIndividualDownloadButtons();
      }
    }, 350);
    return;
  }

  if (runtimeState.isObserverProcessing) return;
  runtimeState.isObserverProcessing = true;

  setTimeout(() => {
    runtimeState.isObserverProcessing = false;
    if (!isMessagesRoute()) return;
    ensureGlobalMessagesLayoutStyles();
    syncHeaderAndConversationCards();
    refreshDownloadUI();
    addSettingsButton(openSettings, openDownloadHistoryModal);
  }, 500);
});

observer.observe(document.body, {
  childList: true,
  subtree: true,
});
