import { convertStickerBlob, readBlobBytes } from '../converter';
import { isMobileDevice } from '../device';
import { getActiveConversationId, registerStickersFromDOM } from '../dom';
import {
  isLikelyHtmlOrEmptyBytes,
  loadStickerBlob,
  triggerBlobDownload,
} from '../downloader';
import { t } from '../i18n';
import { CSS_CLASSES, ELEMENT_IDS, TIKTOK_SELECTORS } from '../selectors';
import { runtimeState } from '../state';
import {
  deduplicateStickerUrls,
  getDefaultDownloadFormatConfig,
  isDownloaded,
  markAsDownloaded,
} from '../storage';
import { findMessagesHeading, syncHeaderAndConversationCards } from '../styles';
import type { DownloadFormatConfig } from '../types';
import { getCheckmarkSvg, getDownloadIconSvg, setElementSvg, SVG_CHEVRON_LEFT } from './icons';
import { closeSingleFormatPopover, openSingleFormatPopover } from './singleFormatPopover';

export const updateIndivButtonVisual = (btn: HTMLElement, isDone: boolean): void => {
  const isMobile = isMobileDevice();
  const iconSize = isMobile ? 18 : 14;
  const strokeWidth = isMobile ? 2.8 : 2.5;

  btn.style.backgroundColor = isDone ? 'rgba(18, 18, 18, 0.78)' : 'rgba(18, 18, 18, 0.72)';
  btn.style.border = isDone ? '1.5px solid #2ed573' : '1.5px solid rgba(255, 255, 255, 0.35)';
  btn.title = isDone
    ? t('alreadyDownloadedTooltip')
    : isMobile
      ? t('downloadThis')
      : t('downloadThisHint');

  if (isDone) {
    setElementSvg(btn, getCheckmarkSvg(iconSize, strokeWidth));
  } else {
    setElementSvg(btn, getDownloadIconSvg(iconSize, strokeWidth));
  }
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
  const headerContainer = document.querySelector(TIKTOK_SELECTORS.chatHeader) as HTMLElement | null;
  if (!headerContainer) return;

  const convId = getActiveConversationId();
  const state = registerStickersFromDOM(convId);

  const stickerImages = Array.from(
    document.querySelectorAll(TIKTOK_SELECTORS.stickerImg)
  ) as HTMLImageElement[];
  const domUrls = stickerImages.map((img) => img.src);
  const storedUrls = state.stickers.map((s) => s.url);
  const allStickers = deduplicateStickerUrls([...storedUrls, ...domUrls]);

  const newStickers = allStickers.filter((url) => !isDownloaded(url));
  const newStickerCount = newStickers.length;

  let btnContainer = document.getElementById(ELEMENT_IDS.headerButtons) as HTMLElement | null;
  if (
    btnContainer &&
    (btnContainer.dataset.convId !== convId || !btnContainer.querySelector(`.${CSS_CLASSES.viewButton}`))
  ) {
    btnContainer.remove();
    btnContainer = null;
  }

  if (!btnContainer) {
    btnContainer = document.createElement('div');
    btnContainer.id = ELEMENT_IDS.headerButtons;
    btnContainer.dataset.convId = convId;
    btnContainer.style.display = 'flex';
    btnContainer.style.marginLeft = 'auto';
    btnContainer.style.marginRight = '10px';
    btnContainer.style.alignItems = 'center';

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

    if (window.getComputedStyle(headerContainer).display !== 'flex') {
      headerContainer.style.display = 'flex';
      headerContainer.style.alignItems = 'center';
    }
    headerContainer.appendChild(btnContainer);
  } else {
    const btnView = btnContainer.querySelector(`.${CSS_CLASSES.viewButton}`) as HTMLButtonElement | null;
    if (btnView && !runtimeState.isChatScanning) {
      const viewText =
        newStickerCount > 0
          ? t('viewStickers', { count: newStickerCount })
          : t('viewStickersNoCount');
      btnView.innerText = viewText;
    }
  }
};

export const addIndividualDownloadButtons = (onAfterDownload: () => void): void => {
  const stickerImages = document.querySelectorAll(TIKTOK_SELECTORS.stickerImg);

  stickerImages.forEach((img) => {
    const htmlImg = img as HTMLImageElement;
    const parent = htmlImg.parentElement;
    if (!parent) return;

    if (htmlImg.dataset.exporterAdded === 'true') {
      const existingBtn = parent.querySelector(`.${CSS_CLASSES.indivButton}`) as HTMLElement | null;
      if (existingBtn) {
        updateIndivButtonVisual(existingBtn, isDownloaded(htmlImg.src));
        const isMob = isMobileDevice();
        const curSize = `${isMob ? 38 : 28}px`;
        if (existingBtn.style.width !== curSize) {
          existingBtn.style.width = curSize;
          existingBtn.style.height = curSize;
          existingBtn.style.bottom = isMob ? '8px' : '6px';
          existingBtn.style.right = isMob ? '8px' : '6px';
        }
      }
      return;
    }
    htmlImg.dataset.exporterAdded = 'true';

    const parentStyle = window.getComputedStyle(parent);
    if (parentStyle.position === 'static') {
      parent.style.position = 'relative';
    }

    const isMobile = isMobileDevice();
    const btnSize = isMobile ? 38 : 28;
    const iconSize = isMobile ? 18 : 14;
    const strokeWidth = isMobile ? 2.8 : 2.5;

    const btn = document.createElement('div');
    btn.role = 'button';
    btn.className = CSS_CLASSES.indivButton;
    btn.style.position = 'absolute';
    btn.style.bottom = isMobile ? '8px' : '6px';
    btn.style.right = isMobile ? '8px' : '6px';
    btn.style.cursor = 'pointer';
    btn.style.width = `${btnSize}px`;
    btn.style.height = `${btnSize}px`;
    btn.style.borderRadius = '50%';
    btn.style.display = 'flex';
    btn.style.alignItems = 'center';
    btn.style.justifyContent = 'center';
    btn.style.backdropFilter = 'blur(4px)';
    btn.style.boxShadow = '0 2px 6px rgba(0,0,0,0.5)';
    btn.style.zIndex = '25';
    btn.style.transition =
      'opacity 0.16s ease, transform 0.2s, background-color 0.2s, border-color 0.2s';
    btn.style.touchAction = 'manipulation';
    (btn.style as CSSStyleDeclaration & { webkitTapHighlightColor?: string }).webkitTapHighlightColor =
      'transparent';

    if (!isMobile) {
      btn.style.opacity = '0';
      btn.style.pointerEvents = 'none';
    }

    const alreadyDownloaded = isDownloaded(htmlImg.src);
    updateIndivButtonVisual(btn, alreadyDownloaded);

    let isBusy = false;
    let isStickerHovered = false;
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
      if (isStickerHovered || isPopoverOpenForBtn || isBusy) {
        btn.style.opacity = isBusy ? '0.55' : '1';
        btn.style.pointerEvents = 'auto';
      } else {
        btn.style.opacity = '0';
        btn.style.pointerEvents = 'none';
      }
    };

    const scheduleHoverClose = () => {
      if (isMobile) return;
      if (hoverCloseTimer !== null) clearTimeout(hoverCloseTimer);
      hoverCloseTimer = setTimeout(() => {
        hoverCloseTimer = null;
        if (isPopoverOpenForBtn) {
          closeSingleFormatPopover();
        }
      }, 200);
    };

    const openPopoverForBtn = () => {
      clearHoverTimers();
      isPopoverOpenForBtn = true;
      syncDesktopBtnVisibility();
      openSingleFormatPopover({
        anchor: btn,
        stickerUrl: htmlImg.src,
        isMobile: isMobileDevice(),
        onSelect: (cfg, prefetched) => {
          void downloadSingleSticker(cfg, prefetched);
        },
        onMouseEnter: () => {
          if (hoverCloseTimer !== null) {
            clearTimeout(hoverCloseTimer);
            hoverCloseTimer = null;
          }
        },
        onMouseLeave: () => {
          scheduleHoverClose();
        },
        onClose: () => {
          isPopoverOpenForBtn = false;
          syncDesktopBtnVisibility();
        },
      });
    };

    if (!isMobile) {
      parent.addEventListener('mouseenter', () => {
        isStickerHovered = true;
        syncDesktopBtnVisibility();
      });
      parent.addEventListener('mouseleave', () => {
        isStickerHovered = false;
        syncDesktopBtnVisibility();
      });
    }

    btn.addEventListener('mouseenter', () => {
      btn.style.transform = 'scale(1.15)';
      btn.style.backgroundColor = '#fe2c55';
      btn.style.borderColor = '#fe2c55';
      setElementSvg(btn, getDownloadIconSvg(iconSize, strokeWidth));
      if (!isMobile && !isBusy) {
        if (hoverCloseTimer !== null) {
          clearTimeout(hoverCloseTimer);
          hoverCloseTimer = null;
        }
        if (!isPopoverOpenForBtn) {
          if (hoverOpenTimer !== null) clearTimeout(hoverOpenTimer);
          hoverOpenTimer = setTimeout(() => {
            hoverOpenTimer = null;
            openPopoverForBtn();
          }, 130);
        }
      }
    });
    btn.addEventListener('mouseleave', () => {
      btn.style.transform = 'scale(1)';
      updateIndivButtonVisual(btn, isDownloaded(htmlImg.src));
      if (!isMobile) {
        if (hoverOpenTimer !== null) {
          clearTimeout(hoverOpenTimer);
          hoverOpenTimer = null;
        }
        if (isPopoverOpenForBtn) {
          scheduleHoverClose();
        }
      }
    });

    const downloadSingleSticker = async (
      formatConfig: DownloadFormatConfig,
      prefetched?: { blob: Blob; ext: string }
    ) => {
      if (isBusy) return;
      isBusy = true;
      btn.style.opacity = '0.55';
      const stickerUrl = htmlImg.src;
      try {
        let rawBlob: Blob;
        let origExt: string;
        if (prefetched) {
          rawBlob = prefetched.blob;
          origExt = prefetched.ext;
        } else {
          const loaded = await loadStickerBlob(stickerUrl);
          rawBlob = loaded.blob;
          origExt = loaded.ext;
        }
        const headerBytes = await readBlobBytes(rawBlob.slice(0, 32));
        if (isLikelyHtmlOrEmptyBytes(headerBytes)) {
          throw new Error('Invalid non-image sticker payload');
        }
        const { blob, ext } = await convertStickerBlob(rawBlob, origExt, formatConfig);
        triggerBlobDownload(blob, `tiktok-sticker-${Date.now()}.${ext}`);

        markAsDownloaded(stickerUrl);
        updateIndivButtonVisual(btn, true);
        onAfterDownload();
      } catch {
        console.error('Error al descargar el sticker:', stickerUrl);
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
          openSingleFormatPopover({
            anchor: btn,
            stickerUrl: htmlImg.src,
            isMobile: true,
            onSelect: (cfg, prefetched) => {
              void downloadSingleSticker(cfg, prefetched);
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
          (Math.abs(touch.clientX - touchStartX) > 10 ||
            Math.abs(touch.clientY - touchStartY) > 10)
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

    btn.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      e.stopPropagation();
      openPopoverForBtn();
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
      void downloadSingleSticker(getDefaultDownloadFormatConfig());
    });

    parent.appendChild(btn);
  });
};

export const addSettingsButton = (onOpenSettings: () => void): void => {
  const messagesH2 = findMessagesHeading();
  if (!messagesH2) return;
  const targetContainer = messagesH2.parentElement;
  if (!targetContainer) return;

  if (isMobileDevice()) {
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
  }

  if (document.getElementById(ELEMENT_IDS.settingsButton)) return;

  const btn = document.createElement('button');
  btn.id = ELEMENT_IDS.settingsButton;
  btn.innerText = t('settings');
  btn.style.cursor = 'pointer';
  btn.style.marginLeft = '12px';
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
    btn.style.transform = 'scale(1.05)';
  });
  btn.addEventListener('mouseleave', () => {
    btn.style.transform = 'scale(1)';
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
  targetContainer.appendChild(btn);

  syncHeaderAndConversationCards();
};

export const updateAllUITranslations = (onOpenStickersModal: () => void): void => {
  const settingsBtn = document.getElementById(ELEMENT_IDS.settingsButton);
  if (settingsBtn) {
    settingsBtn.innerText = t('settings');
  }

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
