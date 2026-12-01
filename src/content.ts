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

export type { SupportedLang } from './content/types';

console.log('Sticky: TikTok Stickers Exporter content script loaded!');

const refreshDownloadUI = (): void => {
  addDownloadAllButton(openStickersModal);
  addIndividualDownloadButtons(() => addDownloadAllButton(openStickersModal));
};

const runChatScan = (): Promise<void> =>
  executeChatScan({
    onRefreshUI: refreshDownloadUI,
    onOpenStickersModal: openStickersModal,
  });

const openSettings = (): void => {
  showSettingsModal({
    onLanguageChanged: () => updateAllUITranslations(openStickersModal),
    onResetIndivButtonsVisual: resetAllIndivButtonsVisual,
    onRefreshUI: refreshDownloadUI,
  });
};

const openStickersModal = async (): Promise<void> => {
  if (runtimeState.isProcessingBatch) return;

  const curConvId = getActiveConversationId();
  const curState = registerStickersFromDOM(curConvId);
  const currentImages = Array.from(
    document.querySelectorAll(TIKTOK_SELECTORS.stickerImg)
  ) as HTMLImageElement[];
  const domUrls = currentImages.map((img) => img.src);
  const storedUrls = curState.stickers.map((s) => s.url);
  const allUrls = deduplicateStickerUrls([...storedUrls, ...domUrls]);

  const freshNew = allUrls.filter((url) => !isDownloaded(url));
  const freshOld = allUrls.filter((url) => isDownloaded(url));

  if (freshNew.length === 0 && freshOld.length === 0) {
    alert(t('noStickersOnScreen'));
    return;
  }

  const result = await showCustomConfirm(freshNew, freshOld, curConvId, {
    onRequestScan: () => {
      void runChatScan();
    },
  });
  if (!result || !result.urls || result.urls.length === 0) return;

  await executeDownload(result.action, result.urls, {
    onRefreshUI: refreshDownloadUI,
  });
};

const syncResponsiveMode = (): void => {
  ensureGlobalMessagesLayoutStyles();
  syncHeaderAndConversationCards();
  if (isMobileDevice()) {
    enforceDesktopViewport();
    setupMobileEnhancements();
    checkAndShowMessagesRedirectDialog();
    syncInboxMobileMessagesBanner();
    updateMobileLayout();
  } else {
    cleanupMobileEnhancements();
  }
};

cleanupLegacyRedirectLocks();
attachMobileFocusGuards();

ensureGlobalMessagesLayoutStyles();
syncHeaderAndConversationCards();
syncResponsiveMode();
setTimeout(syncResponsiveMode, 300);
setTimeout(syncResponsiveMode, 800);
setTimeout(syncResponsiveMode, 1800);

if (typeof window !== 'undefined') {
  window.addEventListener('resize', syncResponsiveMode);
}

const observer = new MutationObserver(() => {
  ensureGlobalMessagesLayoutStyles();
  syncHeaderAndConversationCards();
  if (isMobileDevice()) {
    enforceDesktopViewport();
    setupMobileEnhancements();
    checkAndShowMessagesRedirectDialog();
    syncInboxMobileMessagesBanner();
    updateMobileLayout();
  } else {
    if (
      document.getElementById(ELEMENT_IDS.mobileEnhancementStyles) ||
      document.body.classList.contains(CSS_CLASSES.chatActiveBody)
    ) {
      cleanupMobileEnhancements();
    }
  }

  if (runtimeState.isObserverProcessing) return;
  runtimeState.isObserverProcessing = true;

  setTimeout(() => {
    ensureGlobalMessagesLayoutStyles();
    syncHeaderAndConversationCards();
    refreshDownloadUI();
    addSettingsButton(openSettings);
    runtimeState.isObserverProcessing = false;
  }, 500);
});

observer.observe(document.body, {
  childList: true,
  subtree: true,
});
