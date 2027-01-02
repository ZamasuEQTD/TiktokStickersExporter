import { resolveBestCommentImageUrl } from '../commentImageMeta';
import { convertStickerBlob, readBlobBytes } from '../converter';
import { isMobileDevice } from '../device';
import {
  findChatHeader,
  getActiveConversationId,
  getActiveConversationLabel,
  registerStickersFromDOM,
} from '../dom';
import { recordDownloadHistory } from '../downloadHistory';
import {
  isLikelyHtmlOrEmptyBytes,
  loadStickerBlob,
  triggerBlobDownload,
} from '../downloader';
import { t } from '../i18n';
import {
  isChatMediaImage,
  queryChatMediaImages,
  queryChatMediaTargets,
  queryCommentMediaTargets,
  type DetectedMediaKind,
  type DetectedMediaSource,
  type DetectedMediaTarget,
} from '../mediaDetect';
import { recordDownloadForReviewPrompt } from '../reviewPrompt';
import { CSS_CLASSES, ELEMENT_IDS } from '../selectors';
import { runtimeState } from '../state';
import {
  deduplicateStickerUrls,
  getDefaultDownloadFormatConfig,
  isDownloaded,
  markAsDownloaded,
} from '../storage';
import {
  ensureModalAnimationsStyle,
  findMessagesHeading,
  syncHeaderAndConversationCards,
} from '../styles';
import type { DownloadFormatConfig } from '../types';
import { showReviewPromptModal } from './reviewPromptModal';
import {
  getCheckmarkSvg,
  getDownloadIconSvg,
  setElementSvg,
  SVG_CHEVRON_LEFT,
  SVG_STICKY_GRID_SM,
} from './icons';
import { updateSidebarHistoryButtonTranslation } from './sidebarHistoryButton';
import { closeSingleFormatPopover, openSingleFormatPopover } from './singleFormatPopover';
import { showVideoClipperModal } from './videoClipperModal';

const SVG_SPLIT_CHEVRON_DOWN = `<svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"></polyline></svg>`;

const syncDownloadedBadge = (parent: HTMLElement | null, isDone: boolean): void => {
  if (!parent) return;
  let badge = parent.querySelector(':scope > [data-role="downloaded-badge"]') as HTMLDivElement | null;
  if (!isDone) {
    if (badge) badge.remove();
    return;
  }
  const isMobile = isMobileDevice();
  if (!badge) {
    badge = document.createElement('div');
    badge.dataset.role = 'downloaded-badge';
    badge.title = t('alreadyDownloadedTooltip');
    badge.style.position = 'absolute';
    badge.style.top = '6px';
    badge.style.right = '6px';
    badge.style.width = '22px';
    badge.style.height = '22px';
    badge.style.borderRadius = '50%';
    badge.style.backgroundColor = '#fe2c55';
    badge.style.border = 'none';
    badge.style.display = 'flex';
    badge.style.alignItems = 'center';
    badge.style.justifyContent = 'center';
    badge.style.boxShadow = '0 2px 6px rgba(0, 0, 0, 0.35)';
    badge.style.pointerEvents = 'none';
    badge.style.zIndex = '24';
    badge.style.transition = 'opacity 0.15s ease';
    setElementSvg(badge, getCheckmarkSvg(12, 3));
    const checkSvg = badge.querySelector('svg');
    if (checkSvg) {
      checkSvg.setAttribute('stroke', '#ffffff');
    }
    parent.appendChild(badge);
  }
  if (!isMobile) {
    const indivBtn = parent.querySelector(`:scope > .${CSS_CLASSES.indivButton}`) as HTMLElement | null;
    const isVisible = indivBtn ? indivBtn.style.opacity !== '0' : false;
    badge.style.opacity = isVisible ? '1' : '0';
  } else {
    badge.style.opacity = '1';
  }
};

export const updateIndivButtonVisual = (btn: HTMLElement, isDone: boolean): void => {
  const isMobile = isMobileDevice();
  const iconSize = isMobile ? 18 : 15;
  const strokeWidth = isMobile ? 2.8 : 2.5;

  btn.style.backgroundColor = 'rgba(18, 18, 18, 0.76)';
  btn.style.border = '1.5px solid rgba(255, 255, 255, 0.35)';
  btn.title = isDone
    ? t('alreadyDownloadedTooltip')
    : isMobile
      ? t('downloadThis')
      : t('downloadThisHint');

  const downloadHalf = btn.querySelector('[data-role="download-trigger"]') as HTMLElement | null;
  const iconTarget = downloadHalf || btn;
  // Always keep the download icon on the button; downloaded state lives in the top-right badge
  setElementSvg(iconTarget, getDownloadIconSvg(iconSize, strokeWidth));
  syncDownloadedBadge(btn.parentElement, isDone);
};

export const resetAllIndivButtonsVisual = (): void => {
  try {
    const indivBtns = document.querySelectorAll(
      `.${CSS_CLASSES.indivButton}`
    ) as NodeListOf<HTMLElement>;
    indivBtns.forEach((btn) => updateIndivButtonVisual(btn, false));
  } catch (e) {
    console.warn('Error actualizando botones en DOM:', e);
  }
};

export const addDownloadAllButton = (onOpenStickersModal: () => void): void => {
  const isMobile = isMobileDevice();
  const composerInputArea = !isMobile
    ? (document.querySelector(
        '[data-e2e="dm-new-chat-bottom"] [data-e2e="message-input-area"], [data-e2e="message-input-area"]'
      ) as HTMLElement | null)
    : null;
  const composerOuterRow =
    composerInputArea && composerInputArea.parentElement && composerInputArea.parentElement !== document.body
      ? composerInputArea.parentElement
      : null;
  const headerContainer = composerOuterRow ? null : findChatHeader();
  const targetParent = composerOuterRow || headerContainer;
  if (!targetParent) return;

  const isComposerMode = Boolean(composerOuterRow);
  const convId = getActiveConversationId();
  const state = registerStickersFromDOM(convId);

  const stickerImages = queryChatMediaImages();
  const domUrls = stickerImages.map((img) => img.src);
  const storedUrls = state.stickers.map((s) => s.url);
  const allStickers = deduplicateStickerUrls([...storedUrls, ...domUrls]);

  const newStickers = allStickers.filter((url) => !isDownloaded(url));
  const newStickerCount = newStickers.length;
  const badgeText = newStickerCount > 99 ? '+99' : String(newStickerCount);

  let btnContainer = document.getElementById(ELEMENT_IDS.headerButtons) as HTMLElement | null;
  const expectedPlacement = isComposerMode ? 'composer' : 'header';
  if (
    btnContainer &&
    (btnContainer.dataset.convId !== convId ||
      btnContainer.dataset.placement !== expectedPlacement ||
      !btnContainer.querySelector(`.${CSS_CLASSES.viewButton}`) ||
      !targetParent.contains(btnContainer))
  ) {
    btnContainer.remove();
    btnContainer = null;
  }

  if (!btnContainer) {
    btnContainer = document.createElement('div');
    btnContainer.id = ELEMENT_IDS.headerButtons;
    btnContainer.dataset.convId = convId;
    btnContainer.dataset.placement = expectedPlacement;
    btnContainer.style.display = 'flex';
    btnContainer.style.alignItems = 'center';
    btnContainer.style.flexShrink = '0';

    if (isComposerMode) {
      // Pink icon button placed OUTSIDE the message input box, cleanly to its right
      if (window.getComputedStyle(targetParent).display !== 'flex') {
        targetParent.style.display = 'flex';
        targetParent.style.alignItems = 'center';
      }
      btnContainer.style.marginLeft = '10px';
      btnContainer.style.marginRight = '0';
      btnContainer.style.alignSelf = 'center';

      const btnView = document.createElement('button');
      btnView.type = 'button';
      btnView.className = CSS_CLASSES.viewButton;
      btnView.title =
        newStickerCount > 0 ? t('viewStickers', { count: newStickerCount }) : t('viewStickersTitle');
      btnView.setAttribute('aria-label', btnView.title);
      btnView.style.position = 'relative';
      btnView.style.width = '36px';
      btnView.style.height = '36px';
      btnView.style.borderRadius = '10px';
      btnView.style.border = 'none';
      btnView.style.backgroundColor = '#fe2c55';
      btnView.style.color = '#ffffff';
      btnView.style.display = 'inline-flex';
      btnView.style.alignItems = 'center';
      btnView.style.justifyContent = 'center';
      btnView.style.cursor = 'pointer';
      btnView.style.padding = '0';
      btnView.style.boxShadow = '0 2px 8px rgba(254, 44, 85, 0.35)';
      btnView.style.transition = 'transform 0.16s ease, filter 0.16s ease';

      const iconWrap = document.createElement('span');
      iconWrap.style.display = 'inline-flex';
      iconWrap.style.alignItems = 'center';
      iconWrap.style.justifyContent = 'center';
      setElementSvg(iconWrap, SVG_STICKY_GRID_SM);
      btnView.appendChild(iconWrap);

      const badge = document.createElement('span');
      badge.className = 'tt-composer-stickers-badge';
      badge.textContent = badgeText;
      badge.style.position = 'absolute';
      badge.style.top = '-6px';
      badge.style.right = '-6px';
      badge.style.minWidth = '17px';
      badge.style.height = '17px';
      badge.style.padding = '0 4px';
      badge.style.borderRadius = '999px';
      badge.style.backgroundColor = '#2f2f2f';
      badge.style.border = 'none';
      badge.style.color = '#ffffff';
      badge.style.fontSize = '10px';
      badge.style.fontWeight = '800';
      badge.style.lineHeight = '1';
      badge.style.display = newStickerCount > 0 ? 'inline-flex' : 'none';
      badge.style.alignItems = 'center';
      badge.style.justifyContent = 'center';
      badge.style.boxSizing = 'border-box';
      badge.style.pointerEvents = 'none';
      btnView.appendChild(badge);

      btnView.addEventListener('mouseenter', () => {
        btnView.style.transform = 'scale(1.07)';
        btnView.style.filter = 'brightness(1.08)';
      });
      btnView.addEventListener('mouseleave', () => {
        btnView.style.transform = 'scale(1)';
        btnView.style.filter = 'none';
      });
      btnView.addEventListener('click', (e) => {
        e.stopPropagation();
        e.preventDefault();
        onOpenStickersModal();
      });

      btnContainer.appendChild(btnView);
      targetParent.appendChild(btnContainer);
    } else {
      btnContainer.style.marginLeft = 'auto';
      btnContainer.style.marginRight = '10px';

      const createTextBtn = (text: string, isPrimary: boolean) => {
        const btn = document.createElement('button');
        btn.innerText = text;
        btn.style.cursor = 'pointer';
        btn.style.padding = '6px 14px';
        btn.style.borderRadius = '8px';
        btn.style.backgroundColor = isPrimary ? '#fe2c55' : 'transparent';
        btn.style.border = '1px solid #fe2c55';
        btn.style.color = isPrimary ? 'white' : '#fe2c55';
        btn.style.fontWeight = 'bold';
        btn.style.fontSize = '13px';
        btn.style.whiteSpace = 'nowrap';
        btn.style.transition = 'transform 0.2s, background-color 0.2s';

        btn.addEventListener('mouseenter', () => {
          btn.style.transform = 'scale(1.05)';
          if (!isPrimary) btn.style.backgroundColor = 'rgba(254, 44, 85, 0.1)';
        });
        btn.addEventListener('mouseleave', () => {
          btn.style.transform = 'scale(1)';
          if (!isPrimary) btn.style.backgroundColor = 'transparent';
        });
        return btn;
      };

      const viewText =
        newStickerCount > 0 ? t('viewStickers', { count: newStickerCount }) : t('viewStickersNoCount');
      const btnView = createTextBtn(viewText, true);
      btnView.className = CSS_CLASSES.viewButton;
      btnView.title = t('viewStickersTitle');
      btnView.addEventListener('click', onOpenStickersModal);

      btnContainer.appendChild(btnView);

      if (window.getComputedStyle(targetParent).display !== 'flex') {
        targetParent.style.display = 'flex';
        targetParent.style.alignItems = 'center';
      }
      targetParent.appendChild(btnContainer);
    }
  } else {
    const btnView = btnContainer.querySelector(`.${CSS_CLASSES.viewButton}`) as HTMLButtonElement | null;
    if (btnView && !runtimeState.isChatScanning) {
      if (isComposerMode) {
        const badge = btnView.querySelector('.tt-composer-stickers-badge') as HTMLElement | null;
        if (badge) {
          badge.textContent = badgeText;
          badge.style.display = newStickerCount > 0 ? 'inline-flex' : 'none';
        }
        btnView.title =
          newStickerCount > 0 ? t('viewStickers', { count: newStickerCount }) : t('viewStickersTitle');
        btnView.setAttribute('aria-label', btnView.title);
      } else {
        const viewText =
          newStickerCount > 0
            ? t('viewStickers', { count: newStickerCount })
            : t('viewStickersNoCount');
        btnView.innerText = viewText;
      }
    }
  }
};

const getDirectIndivButton = (parent: HTMLElement): HTMLElement | null => {
  for (const child of Array.from(parent.children)) {
    if (child instanceof HTMLElement && child.classList.contains(CSS_CLASSES.indivButton)) {
      return child;
    }
  }
  return parent.querySelector(`.${CSS_CLASSES.indivButton}`) as HTMLElement | null;
};

const isParentTightWrapper = (parent: HTMLElement, img: HTMLImageElement): boolean => {
  if (parent.clientWidth === 0 || img.offsetWidth === 0 || img.offsetHeight === 0) {
    return true;
  }
  return parent.clientWidth <= img.offsetWidth + 16;
};

const syncIndivButtonPosition = (
  btn: HTMLElement,
  parent: HTMLElement,
  img: HTMLImageElement,
  isMobile: boolean
): void => {
  const btnHeight = isMobile ? 38 : 32;
  const btnWidth = isMobile ? 38 : 60;
  const margin = isMobile ? 8 : 6;
  const widthPx = `${btnWidth}px`;
  const heightPx = `${btnHeight}px`;
  if (btn.style.width !== widthPx || btn.style.height !== heightPx) {
    btn.style.width = widthPx;
    btn.style.height = heightPx;
  }

  if (!isParentTightWrapper(parent, img)) {
    const left = Math.max(margin, img.offsetLeft + img.offsetWidth - btnWidth - margin);
    const top = Math.max(margin, img.offsetTop + img.offsetHeight - btnHeight - margin);
    btn.style.left = `${Math.round(left)}px`;
    btn.style.top = `${Math.round(top)}px`;
    btn.style.right = 'auto';
    btn.style.bottom = 'auto';
  } else {
    btn.style.bottom = `${margin}px`;
    btn.style.right = `${margin}px`;
    btn.style.left = 'auto';
    btn.style.top = 'auto';
  }
};

const buildSingleDownloadFilename = (
  source: DetectedMediaSource,
  kind: DetectedMediaKind,
  ext: string
): string => {
  const ts = Date.now();
  if (source === 'comment') {
    return kind === 'sticker'
      ? `tiktok-comment-sticker-${ts}.${ext}`
      : `tiktok-comment-image-${ts}.${ext}`;
  }
  return kind === 'sticker' ? `tiktok-sticker-${ts}.${ext}` : `tiktok-chat-image-${ts}.${ext}`;
};

const attachIndividualDownloadButton = (
  target: DetectedMediaTarget,
  onAfterDownload?: () => void
): void => {
  const { img: htmlImg, source, kind } = target;
  const parent = htmlImg.parentElement;
  if (!parent) return;

  const resolveTargetUrls = (): { domUrl: string; primaryUrl: string } => {
    const domUrl = htmlImg.src;
    const primaryUrl = source === 'comment' ? resolveBestCommentImageUrl(domUrl) : domUrl;
    return { domUrl, primaryUrl };
  };

  const isTargetDownloaded = (): boolean => {
    const { domUrl, primaryUrl } = resolveTargetUrls();
    return isDownloaded(primaryUrl) || (primaryUrl !== domUrl && isDownloaded(domUrl));
  };

  if (htmlImg.dataset.exporterAdded === 'true') {
    const existingBtn = getDirectIndivButton(parent);
    if (existingBtn) {
      updateIndivButtonVisual(existingBtn, isTargetDownloaded());
      syncIndivButtonPosition(existingBtn, parent, htmlImg, isMobileDevice());
      return;
    }
    delete htmlImg.dataset.exporterAdded;
  }
  htmlImg.dataset.exporterAdded = 'true';

  const parentStyle = window.getComputedStyle(parent);
  if (parentStyle.position === 'static') {
    parent.style.position = 'relative';
  }

  const isMobile = isMobileDevice();
  const iconSize = isMobile ? 18 : 14;
  const strokeWidth = isMobile ? 2.8 : 2.5;

  const btn = document.createElement('div');
  btn.role = 'button';
  btn.tabIndex = 0;
  btn.className = CSS_CLASSES.indivButton;
  btn.dataset.mediaSource = source;
  btn.dataset.mediaKind = kind;
  btn.style.position = 'absolute';
  btn.style.cursor = 'pointer';
  btn.style.borderRadius = isMobile ? '50%' : '999px';
  btn.style.display = 'flex';
  btn.style.alignItems = 'center';
  btn.style.justifyContent = 'center';
  btn.style.overflow = 'hidden';
  btn.style.backdropFilter = 'blur(4px)';
  btn.style.boxShadow = '0 2px 6px rgba(0,0,0,0.5)';
  btn.style.zIndex = '25';
  btn.style.transition =
    'opacity 0.16s ease, transform 0.2s, background-color 0.2s, border-color 0.2s';
  btn.style.touchAction = 'manipulation';
  (btn.style as CSSStyleDeclaration & { webkitTapHighlightColor?: string }).webkitTapHighlightColor =
    'transparent';

  let downloadHalfEl: HTMLDivElement | null = null;
  let formatHalfEl: HTMLDivElement | null = null;

  if (!isMobile) {
    downloadHalfEl = document.createElement('div');
    downloadHalfEl.dataset.role = 'download-trigger';
    downloadHalfEl.style.width = '34px';
    downloadHalfEl.style.height = '100%';
    downloadHalfEl.style.display = 'flex';
    downloadHalfEl.style.alignItems = 'center';
    downloadHalfEl.style.justifyContent = 'center';
    downloadHalfEl.style.color = '#ffffff';
    downloadHalfEl.style.transition = 'background-color 0.15s ease';

    const divider = document.createElement('div');
    divider.style.width = '1px';
    divider.style.height = '16px';
    divider.style.backgroundColor = 'rgba(255, 255, 255, 0.22)';
    divider.style.flexShrink = '0';

    formatHalfEl = document.createElement('div');
    formatHalfEl.dataset.role = 'format-trigger';
    formatHalfEl.title = t('downloadFormatTitle');
    formatHalfEl.style.width = '25px';
    formatHalfEl.style.height = '100%';
    formatHalfEl.style.display = 'flex';
    formatHalfEl.style.alignItems = 'center';
    formatHalfEl.style.justifyContent = 'center';
    formatHalfEl.style.color = 'rgba(255, 255, 255, 0.85)';
    formatHalfEl.style.transition = 'background-color 0.15s ease, color 0.15s ease';
    setElementSvg(formatHalfEl, SVG_SPLIT_CHEVRON_DOWN);

    btn.appendChild(downloadHalfEl);
    btn.appendChild(divider);
    btn.appendChild(formatHalfEl);
  }

  syncIndivButtonPosition(btn, parent, htmlImg, isMobile);

  if (!isMobile) {
    btn.style.opacity = '0';
    btn.style.pointerEvents = 'none';
  }

  updateIndivButtonVisual(btn, isTargetDownloaded());

  htmlImg.addEventListener('load', () => {
    syncIndivButtonPosition(btn, parent, htmlImg, isMobileDevice());
  });

  let isBusy = false;
  let isMediaHovered = false;
  let isBtnHovered = false;
  let isPopoverOpenForBtn = false;
  let hoverOpenTimer: ReturnType<typeof setTimeout> | null = null;
  let hoverCloseTimer: ReturnType<typeof setTimeout> | null = null;

  const clearHoverTimers = () => {
    if (hoverOpenTimer !== null) {
      clearTimeout(hoverOpenTimer);
      hoverOpenTimer = null;
    }
    if (hoverCloseTimer !== null) {
      clearTimeout(hoverCloseTimer);
      hoverCloseTimer = null;
    }
  };

  const syncDesktopBtnVisibility = () => {
    if (isMobile) return;
    const visible = isMediaHovered || isBtnHovered || isPopoverOpenForBtn || isBusy;
    if (visible) {
      btn.style.opacity = isBusy ? '0.55' : '1';
      btn.style.pointerEvents = 'auto';
    } else {
      btn.style.opacity = '0';
      btn.style.pointerEvents = 'none';
    }
    const badge = parent.querySelector(':scope > [data-role="downloaded-badge"]') as HTMLElement | null;
    if (badge) {
      badge.style.opacity = visible ? '1' : '0';
    }
  };

  const downloadSingleMedia = async (
    formatConfig: DownloadFormatConfig,
    prefetched?: { blob: Blob; ext: string; url?: string }
  ) => {
    if (isBusy) return;
    isBusy = true;
    btn.style.opacity = '0.55';
    const { domUrl, primaryUrl } = resolveTargetUrls();
    const skipChatCacheWrite = source === 'comment';
    let usedUrl = prefetched?.url || primaryUrl;

    try {
      let rawBlob: Blob;
      let origExt: string;
      if (prefetched) {
        rawBlob = prefetched.blob;
        origExt = prefetched.ext;
      } else {
        const loadOpts = skipChatCacheWrite ? { skipChatCacheWrite: true } : undefined;
        try {
          const loaded = await loadStickerBlob(primaryUrl, loadOpts);
          rawBlob = loaded.blob;
          origExt = loaded.ext;
          usedUrl = primaryUrl;
        } catch (primaryErr) {
          if (primaryUrl !== domUrl) {
            const fallbackLoaded = await loadStickerBlob(domUrl, loadOpts);
            rawBlob = fallbackLoaded.blob;
            origExt = fallbackLoaded.ext;
            usedUrl = domUrl;
          } else {
            throw primaryErr;
          }
        }
      }

      const headerBytes = await readBlobBytes(rawBlob.slice(0, 32));
      if (isLikelyHtmlOrEmptyBytes(headerBytes)) {
        throw new Error('Invalid non-image sticker payload');
      }
      const { blob, ext } = await convertStickerBlob(rawBlob, origExt, formatConfig);
      triggerBlobDownload(blob, buildSingleDownloadFilename(source, kind, ext));

      markAsDownloaded(usedUrl);
      void recordDownloadHistory([
        source === 'comment'
          ? {
              url: usedUrl,
              source: 'comment',
              action: 'single',
              format: ext,
              blob: rawBlob,
              blobExt: origExt,
            }
          : {
              url: usedUrl,
              source: 'chat',
              conversationId: getActiveConversationId(),
              conversationLabel: getActiveConversationLabel(),
              action: 'single',
              format: ext,
              blob: rawBlob,
              blobExt: origExt,
            },
      ]);
      updateIndivButtonVisual(btn, true);
      onAfterDownload?.();
      if (recordDownloadForReviewPrompt('single')) {
        showReviewPromptModal();
      }
    } catch {
      console.error('Error al descargar el elemento:', usedUrl);
      alert(t('expiredDownloadFailed'));
    } finally {
      isBusy = false;
      if (isMobile) {
        btn.style.opacity = '1';
      } else {
        syncDesktopBtnVisibility();
      }
    }
  };

  const openPopoverForBtn = () => {
    clearHoverTimers();
    isPopoverOpenForBtn = true;
    if (formatHalfEl) {
      formatHalfEl.style.backgroundColor = 'rgba(254, 44, 85, 0.85)';
      formatHalfEl.style.color = '#ffffff';
    }
    syncDesktopBtnVisibility();
    const { domUrl, primaryUrl } = resolveTargetUrls();
    openSingleFormatPopover({
      anchor: btn,
      stickerUrl: primaryUrl,
      fallbackUrl: primaryUrl !== domUrl ? domUrl : undefined,
      isMobile: isMobileDevice(),
      mediaKind: kind,
      skipChatCacheWrite: source === 'comment',
      onSelect: (cfg, prefetched) => {
        void downloadSingleMedia(cfg, prefetched);
      },
      onEdit: () => {
        showVideoClipperModal({
          actionBar: parent,
          videoEl: null,
          videoId: null,
          videoPageUrl: window.location.href,
          directVideoUrl: null,
          photoUrls: [primaryUrl],
          initialPhotoIndex: 0,
        });
      },
      onClose: () => {
        isPopoverOpenForBtn = false;
        if (formatHalfEl) {
          formatHalfEl.style.backgroundColor = 'transparent';
          formatHalfEl.style.color = 'rgba(255, 255, 255, 0.85)';
        }
        syncDesktopBtnVisibility();
      },
    });
  };

  if (!isMobile) {
    parent.addEventListener('mouseenter', () => {
      if (isParentTightWrapper(parent, htmlImg)) {
        isMediaHovered = true;
        syncIndivButtonPosition(btn, parent, htmlImg, false);
        syncDesktopBtnVisibility();
      }
    });
    parent.addEventListener('mouseleave', () => {
      isMediaHovered = false;
      syncDesktopBtnVisibility();
    });
    htmlImg.addEventListener('mouseenter', () => {
      isMediaHovered = true;
      syncIndivButtonPosition(btn, parent, htmlImg, false);
      syncDesktopBtnVisibility();
    });
    htmlImg.addEventListener('mouseleave', () => {
      if (!isParentTightWrapper(parent, htmlImg)) {
        isMediaHovered = false;
        syncDesktopBtnVisibility();
      }
    });
  }

  if (downloadHalfEl) {
    downloadHalfEl.addEventListener('mouseenter', () => {
      if (downloadHalfEl) {
        downloadHalfEl.style.backgroundColor = '#fe2c55';
        setElementSvg(downloadHalfEl, getDownloadIconSvg(iconSize, strokeWidth));
      }
    });
    downloadHalfEl.addEventListener('mouseleave', () => {
      if (downloadHalfEl) {
        downloadHalfEl.style.backgroundColor = 'transparent';
        updateIndivButtonVisual(btn, isTargetDownloaded());
      }
    });
  }

  if (formatHalfEl) {
    formatHalfEl.addEventListener('mouseenter', () => {
      if (formatHalfEl) {
        formatHalfEl.style.backgroundColor = 'rgba(255, 255, 255, 0.16)';
        formatHalfEl.style.color = '#ffffff';
      }
    });
    formatHalfEl.addEventListener('mouseleave', () => {
      if (formatHalfEl) {
        formatHalfEl.style.backgroundColor = isPopoverOpenForBtn
          ? 'rgba(254, 44, 85, 0.85)'
          : 'transparent';
        formatHalfEl.style.color = 'rgba(255, 255, 255, 0.85)';
      }
    });
    formatHalfEl.addEventListener('click', (e) => {
      e.stopPropagation();
      e.preventDefault();
      clearHoverTimers();
      if (isPopoverOpenForBtn) {
        closeSingleFormatPopover();
      } else {
        openPopoverForBtn();
      }
    });
  }

  btn.addEventListener('mouseenter', () => {
    isBtnHovered = true;
    btn.style.transform = isMobile ? 'scale(1.15)' : 'scale(1.06)';
    if (isMobile) {
      btn.style.backgroundColor = '#fe2c55';
      btn.style.borderColor = '#fe2c55';
      setElementSvg(btn, getDownloadIconSvg(iconSize, strokeWidth));
    } else {
      syncDesktopBtnVisibility();
      if (hoverCloseTimer !== null) {
        clearTimeout(hoverCloseTimer);
        hoverCloseTimer = null;
      }
    }
  });
  btn.addEventListener('mouseleave', () => {
    isBtnHovered = false;
    btn.style.transform = 'scale(1)';
    updateIndivButtonVisual(btn, isTargetDownloaded());
    if (!isMobile) {
      syncDesktopBtnVisibility();
    }
  });

  let longPressTimer: ReturnType<typeof setTimeout> | null = null;
  let longPressTriggered = false;
  let touchStartX = 0;
  let touchStartY = 0;

  const clearLongPress = () => {
    if (longPressTimer !== null) {
      clearTimeout(longPressTimer);
      longPressTimer = null;
    }
  };

  btn.addEventListener(
    'touchstart',
    (e: TouchEvent) => {
      e.stopPropagation();
      btn.style.transform = 'scale(0.92)';
      longPressTriggered = false;
      const touch = e.touches[0];
      if (touch) {
        touchStartX = touch.clientX;
        touchStartY = touch.clientY;
      }
      clearLongPress();
      longPressTimer = setTimeout(() => {
        longPressTimer = null;
        longPressTriggered = true;
        btn.style.transform = 'scale(1)';
        const { domUrl, primaryUrl } = resolveTargetUrls();
        openSingleFormatPopover({
          anchor: btn,
          stickerUrl: primaryUrl,
          fallbackUrl: primaryUrl !== domUrl ? domUrl : undefined,
          isMobile: true,
          mediaKind: kind,
          skipChatCacheWrite: source === 'comment',
          onSelect: (cfg, prefetched) => {
            void downloadSingleMedia(cfg, prefetched);
          },
        });
      }, 400);
    },
    { passive: true }
  );
  btn.addEventListener(
    'touchmove',
    (e: TouchEvent) => {
      if (longPressTimer === null) return;
      const touch = e.touches[0];
      if (
        touch &&
        (Math.abs(touch.clientX - touchStartX) > 10 || Math.abs(touch.clientY - touchStartY) > 10)
      ) {
        clearLongPress();
      }
    },
    { passive: true }
  );
  btn.addEventListener(
    'touchend',
    () => {
      clearLongPress();
      btn.style.transform = 'scale(1)';
    },
    { passive: true }
  );
  btn.addEventListener(
    'touchcancel',
    () => {
      clearLongPress();
      btn.style.transform = 'scale(1)';
    },
    { passive: true }
  );

  // Stop pointer/mouse down so TikTok's parent lightbox trigger (e.g. comment thumbnail div) does not fire
  btn.addEventListener('pointerdown', (e) => {
    e.stopPropagation();
  });
  btn.addEventListener('mousedown', (e) => {
    e.stopPropagation();
  });

  btn.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    e.stopPropagation();
    openPopoverForBtn();
  });

  btn.addEventListener('keydown', (e: KeyboardEvent) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      e.stopPropagation();
      clearHoverTimers();
      if (isPopoverOpenForBtn) {
        closeSingleFormatPopover();
      }
      void downloadSingleMedia(getDefaultDownloadFormatConfig());
    }
  });

  btn.addEventListener('click', (e) => {
    e.stopPropagation();
    e.preventDefault();
    if (longPressTriggered) {
      longPressTriggered = false;
      return;
    }
    clearHoverTimers();
    if (isPopoverOpenForBtn) {
      closeSingleFormatPopover();
    }
    void downloadSingleMedia(getDefaultDownloadFormatConfig());
  });

  parent.appendChild(btn);
  syncDownloadedBadge(parent, isTargetDownloaded());
  if (!isMobile) {
    try {
      if (htmlImg.matches(':hover') || parent.matches(':hover')) {
        isMediaHovered = true;
        syncIndivButtonPosition(btn, parent, htmlImg, false);
        syncDesktopBtnVisibility();
      }
    } catch {
      // Ignore :hover pseudo-selector errors in non-browser DOMs
    }
  }
};

let chatMediaObserver: IntersectionObserver | null = null;
const observedChatTargets = new WeakMap<Element, DetectedMediaTarget>();
let latestOnAfterDownload: (() => void) | undefined;
let desktopHoverDelegationAttached = false;

const ensureDesktopHoverDelegation = (): void => {
  if (desktopHoverDelegationAttached || typeof document === 'undefined') return;
  desktopHoverDelegationAttached = true;

  document.addEventListener(
    'mouseover',
    (e) => {
      if (isMobileDevice() || runtimeState.isChatScanning) return;
      const raw = e.target;
      if (!(raw instanceof Element)) return;
      const img =
        raw instanceof HTMLImageElement
          ? raw
          : raw.querySelector<HTMLImageElement>('img');
      if (!img || !isChatMediaImage(img)) return;
      if (img.parentElement?.querySelector(`.${CSS_CLASSES.indivButton}`)) return;

      const matched = queryChatMediaTargets().find((t) => t.img === img);
      attachIndividualDownloadButton(
        matched ?? { img, source: 'chat', kind: 'sticker' },
        latestOnAfterDownload
      );
    },
    { passive: true }
  );
};

const ensureChatMediaObserver = (): IntersectionObserver | null => {
  if (typeof IntersectionObserver === 'undefined') return null;
  if (chatMediaObserver) return chatMediaObserver;
  chatMediaObserver = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        const target = observedChatTargets.get(entry.target);
        chatMediaObserver?.unobserve(entry.target);
        if (target) {
          attachIndividualDownloadButton(target, latestOnAfterDownload);
        }
      }
    },
    { rootMargin: '400px 0px' }
  );
  return chatMediaObserver;
};

export const addIndividualDownloadButtons = (onAfterDownload?: () => void): void => {
  latestOnAfterDownload = onAfterDownload;
  if (!isMobileDevice() && typeof IntersectionObserver !== 'undefined') {
    // On desktop browsers, buttons are hover-only: attach strictly on mouseover (0 DOM writes after scan).
    ensureDesktopHoverDelegation();
    return;
  }
  const targets = queryChatMediaTargets();
  const io = ensureChatMediaObserver();
  if (!io) {
    for (const target of targets) {
      attachIndividualDownloadButton(target, onAfterDownload);
    }
    return;
  }
  for (const target of targets) {
    if (observedChatTargets.has(target.img)) continue;
    observedChatTargets.set(target.img, target);
    io.observe(target.img);
  }
};

export const addCommentDownloadButtons = (): void => {
  const targets = queryCommentMediaTargets();
  for (const target of targets) {
    attachIndividualDownloadButton(target);
  }
};

export const addSettingsButton = (
  onOpenSettings: () => void,
  onOpenHistory?: () => void
): void => {
  const messagesH2 = findMessagesHeading();
  if (!messagesH2) return;
  const targetContainer = messagesH2.parentElement;
  if (!targetContainer) return;

  const isMobile = isMobileDevice();

  if (isMobile) {
    if (!document.getElementById(ELEMENT_IDS.backHomeButton)) {
      const btnHome = document.createElement('button');
      btnHome.id = ELEMENT_IDS.backHomeButton;
      btnHome.setAttribute('aria-label', t('backToTikTok'));
      btnHome.title = t('backToTikTok');
      setElementSvg(btnHome, SVG_CHEVRON_LEFT);
      btnHome.style.background = 'none';
      btnHome.style.border = 'none';
      btnHome.style.color = '#ffffff';
      btnHome.style.cursor = 'pointer';
      btnHome.style.padding = '6px';
      btnHome.style.marginRight = '6px';
      btnHome.style.display = 'inline-flex';
      btnHome.style.alignItems = 'center';
      btnHome.style.justifyContent = 'center';
      btnHome.style.borderRadius = '50%';
      btnHome.onclick = (e) => {
        e.stopPropagation();
        window.location.href = 'https://www.tiktok.com/';
      };
      targetContainer.insertBefore(btnHome, messagesH2);
    }
  } else {
    const existingHome = document.getElementById(ELEMENT_IDS.backHomeButton);
    if (existingHome) existingHome.remove();
    const existingMobileHist = document.getElementById(ELEMENT_IDS.mobileHistoryButton);
    if (existingMobileHist) existingMobileHist.remove();
    const existingActions = document.getElementById(ELEMENT_IDS.mobileHeaderActions);
    const existingSettings = document.getElementById(ELEMENT_IDS.settingsButton);
    if (existingActions && existingSettings && existingSettings.parentElement === existingActions) {
      existingSettings.style.marginLeft = '12px';
      targetContainer.appendChild(existingSettings);
      existingActions.remove();
    }
  }

  let btn = document.getElementById(ELEMENT_IDS.settingsButton) as HTMLButtonElement | null;
  if (!btn) {
    btn = document.createElement('button');
    btn.id = ELEMENT_IDS.settingsButton;
    btn.innerText = t('settings');
    btn.style.cursor = 'pointer';
    btn.style.marginLeft = isMobile ? '0' : '12px';
    btn.style.display = 'inline-flex';
    btn.style.alignItems = 'center';
    btn.style.justifyContent = 'center';
    btn.style.backgroundColor = '#fe2c55';
    btn.style.border = '1px solid #fe2c55';
    btn.style.color = 'white';
    btn.style.padding = '6px 12px';
    btn.style.borderRadius = '8px';
    btn.style.fontWeight = 'bold';
    btn.style.fontSize = '13px';
    btn.style.transition = 'transform 0.2s, background-color 0.2s';
    btn.style.zIndex = '50';

    btn.addEventListener('mouseenter', () => {
      if (btn) btn.style.transform = 'scale(1.05)';
    });
    btn.addEventListener('mouseleave', () => {
      if (btn) btn.style.transform = 'scale(1)';
    });
    btn.onclick = onOpenSettings;

    let headerParent: HTMLElement | null = targetContainer;
    for (let i = 0; i < 6 && headerParent; i++) {
      if (headerParent === document.body || headerParent.id === 'main-content-messages') break;
      headerParent.style.setProperty('background-color', '#121212', 'important');
      headerParent.style.setProperty('background', '#121212', 'important');
      headerParent.style.setProperty('box-shadow', 'none', 'important');
      headerParent.style.setProperty('border', 'none', 'important');
      headerParent.style.setProperty('border-bottom', 'none', 'important');
      headerParent = headerParent.parentElement;
    }

    btn.style.setProperty('background-color', '#FE004F', 'important');
    btn.style.setProperty('border', '1px solid #FE004F', 'important');

    targetContainer.style.display = 'flex';
    targetContainer.style.alignItems = 'center';
    targetContainer.style.justifyContent = 'space-between';

    if (!isMobile || !onOpenHistory) {
      targetContainer.appendChild(btn);
    }
  }

  if (isMobile && onOpenHistory) {
    let actionsGroup = document.getElementById(
      ELEMENT_IDS.mobileHeaderActions
    ) as HTMLDivElement | null;
    if (!actionsGroup) {
      actionsGroup = document.createElement('div');
      actionsGroup.id = ELEMENT_IDS.mobileHeaderActions;
      actionsGroup.style.display = 'inline-flex';
      actionsGroup.style.alignItems = 'center';
      actionsGroup.style.gap = '8px';
      actionsGroup.style.flexShrink = '0';
      targetContainer.appendChild(actionsGroup);
    }

    let mobileHistBtn = document.getElementById(
      ELEMENT_IDS.mobileHistoryButton
    ) as HTMLButtonElement | null;
    if (!mobileHistBtn) {
      ensureModalAnimationsStyle();
      mobileHistBtn = document.createElement('button');
      mobileHistBtn.type = 'button';
      mobileHistBtn.id = ELEMENT_IDS.mobileHistoryButton;
      mobileHistBtn.className = 'tt-mobile-history-btn';
      mobileHistBtn.title = t('downloadHistoryTitle');
      mobileHistBtn.setAttribute('aria-label', t('downloadHistoryTitle'));
      mobileHistBtn.style.display = 'inline-flex';
      mobileHistBtn.style.alignItems = 'center';
      mobileHistBtn.style.justifyContent = 'center';
      mobileHistBtn.style.width = '36px';
      mobileHistBtn.style.height = '31px';
      mobileHistBtn.style.borderRadius = '16px';
      mobileHistBtn.style.border = '1px solid rgba(255, 255, 255, 0.2)';
      mobileHistBtn.style.backgroundColor = 'rgba(255, 255, 255, 0.08)';
      mobileHistBtn.style.color = '#ffffff';
      mobileHistBtn.style.padding = '0';
      mobileHistBtn.style.cursor = 'pointer';
      setElementSvg(mobileHistBtn, SVG_STICKY_GRID_SM);
      mobileHistBtn.onclick = (e) => {
        e.stopPropagation();
        onOpenHistory();
      };
      actionsGroup.appendChild(mobileHistBtn);
    }

    btn.style.marginLeft = '0';
    if (btn.parentElement !== actionsGroup) {
      actionsGroup.appendChild(btn);
    }
  }

  syncHeaderAndConversationCards();
};

export const updateAllUITranslations = (onOpenStickersModal: () => void): void => {
  const settingsBtn = document.getElementById(ELEMENT_IDS.settingsButton);
  if (settingsBtn) {
    settingsBtn.innerText = t('settings');
  }

  updateSidebarHistoryButtonTranslation();

  const backHomeBtn = document.getElementById(ELEMENT_IDS.backHomeButton);
  if (backHomeBtn) {
    backHomeBtn.setAttribute('aria-label', t('backToTikTok'));
    backHomeBtn.title = t('backToTikTok');
  }

  const backChatsBtn = document.querySelector(`.${CSS_CLASSES.mobileBackToList}`) as HTMLElement | null;
  if (backChatsBtn) {
    backChatsBtn.title = t('backToChats');
  }

  const headerBtns = document.getElementById(ELEMENT_IDS.headerButtons);
  if (headerBtns) {
    headerBtns.remove();
  }
  addDownloadAllButton(onOpenStickersModal);

  const indivBtns = document.querySelectorAll(
    `.${CSS_CLASSES.indivButton}`
  ) as NodeListOf<HTMLElement>;
  const isMobile = isMobileDevice();
  indivBtns.forEach((btn) => {
    const isDone = btn.style.border.includes('2ed573');
    btn.title = isDone
      ? t('alreadyDownloadedTooltip')
      : isMobile
        ? t('downloadThis')
        : t('downloadThisHint');
  });
};
