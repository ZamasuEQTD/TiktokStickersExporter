import { isMp4EncodingSupportedSync } from '../converter';
import { getDisplayDateTitle, normalizeDateKey, parseDateToTimestamp } from '../dates';
import { createResponsiveScaler, isMobileDevice } from '../device';
import { getActiveConversationId } from '../dom';
import { getLang, t } from '../i18n';
import {
  getCachedSticker,
  getCachedStickerAnimatedSync,
  getCachedStickersBatch,
  isStickerCachedSync,
} from '../stickerCache';
import {
  deduplicateStickerUrls,
  getDefaultDownloadFormatConfig,
  getStickerId,
  isStickerUrlExpired,
  loadConversationScanState,
} from '../storage';
import { ensureModalAnimationsStyle } from '../styles';
import type {
  AnimatedFormat,
  ChatScanOptions,
  CustomConfirmResult,
  DownloadFormatConfig,
  ScannedStickerRecord,
  StaticFormat,
} from '../types';
import { createDayCarouselBar } from './dayCarouselBar';
import {
  openDateCalendarPopover,
  type CalendarDateEntry,
  type DateCalendarPopoverHandle,
  type DaySelectionState,
} from './dateCalendarPopover';
import {
  closeExpiredStickerDialog,
  showExpiredStickerDialog,
  type PreviewStickerItem,
} from './expiredStickerDialog';
import { showVideoClipperModal } from './videoClipperModal';
import {
  createSvgElement,
  setButtonIconAndLabel,
  setElementSvg,
  SVG_CACHE_BADGE,
  SVG_CALENDAR,
  SVG_CALENDAR_CHECK,
  SVG_DAY_CHECK,
  SVG_FILTER,
  SVG_CHEVRON_ACCORDION,
  SVG_EDIT_PENCIL,
  SVG_DOWNLOAD_MODAL,
  SVG_EXPIRED_BADGE,
  SVG_SEARCH_MODAL,
  SVG_TRASH_BADGE,
  SVG_ZIP_MODAL,
} from './icons';
import { showMobileDownloadOptionsBottomSheet } from './mobileDownloadSheet';
import { applyFixedViewportOverlay, createCloseButton } from './primitives';

export interface StickersModalCallbacks {
  onRequestScan: (options?: ChatScanOptions) => void;
}

interface CellSlot {
  container: HTMLDivElement;
  url: string;
  img: HTMLImageElement | null;
  canvas?: HTMLCanvasElement | null;
  onHoverEnter?: (() => void) | null;
  onHoverLeave?: (() => void) | null;
  objectUrl: string | null;
  mountGen: number;
}

interface DayGroupController {
  dateKey: string;
  timestamp: number;
  groupUrls: string[];
  groupBlock: HTMLDivElement;
  dateHeader: HTMLDivElement;
  chevronEl: HTMLSpanElement;
  titleWrapper: HTMLDivElement;
  grid: HTMLDivElement;
  gridWrapper: HTMLDivElement;
  isExpanded: boolean;
  slots: CellSlot[];
  gridTop: number;
  gridBottom: number;
  cols: number;
  rowPitch: number;
  rowCount: number;
  mountedImgCount: number;
  allExpired: boolean;
  allDeleted: boolean;
  toggleSelection: () => void;
  getSelectionState: () => DaySelectionState;
}

export const showCustomConfirm = async (
  rawNewStickers: string[],
  rawOldStickers: string[],
  convId: string | undefined,
  callbacks: StickersModalCallbacks
): Promise<CustomConfirmResult | null> => {
  const newStickers = deduplicateStickerUrls(rawNewStickers);
  const oldStickers = deduplicateStickerUrls(rawOldStickers);

  const effectiveConvId = convId || getActiveConversationId();
  const scanState = effectiveConvId ? loadConversationScanState(effectiveConvId) : null;
  const stickerRecordMap = new Map<string, ScannedStickerRecord>();
  if (scanState && Array.isArray(scanState.stickers)) {
    for (const rec of scanState.stickers) {
      stickerRecordMap.set(rec.id, rec);
      stickerRecordMap.set(rec.url, rec);
    }
  }

  return new Promise((resolve) => {
    const isMobile = isMobileDevice();
    const s = createResponsiveScaler(isMobile);
    // 100% viewport-proportional (no hardcoded image count caps — adapts automatically to
    // mobile/tablet/desktop/resizes and sparse vs dense days):
    // overscanScreens = 0 -> strictly what is currently on screen triggers HTTP requests.
    // keepEvictScreens = 2 -> keeps 2 full screens above & below intact after scroll settles.
    const overscanScreens = 0;
    const keepEvictScreens = 2;
    const evictSettleDelayMs = 450;
    const fastScrollHydrateDelayMs = 60;
    ensureModalAnimationsStyle();

    const nowMs = Date.now();
    const expiredUrlSet = new Set<string>();
    const deletedUrlSet = new Set<string>();
    const cachedRescuedMap = new Map<string, 'expired' | 'deleted'>();
    const classifyUrl = (url: string) => {
      const isExpired = isStickerUrlExpired(url, nowMs);
      const rec = stickerRecordMap.get(getStickerId(url)) || stickerRecordMap.get(url);
      const isDeletedInChat = Boolean(rec?.deletedFromChat);

      // Stickers backed up in local IndexedDB remain 100% available even if TikTok's URL
      // expired or the message was deleted from the chat — show a left-side green cache badge!
      if (isStickerCachedSync(url)) {
        if (isDeletedInChat) {
          cachedRescuedMap.set(url, 'deleted');
        } else if (isExpired) {
          cachedRescuedMap.set(url, 'expired');
        }
        return;
      }

      if (!isExpired) return;
      if (isDeletedInChat) {
        deletedUrlSet.add(url);
      } else {
        expiredUrlSet.add(url);
      }
    };
    for (const url of newStickers) classifyUrl(url);
    for (const url of oldStickers) classifyUrl(url);
    const isUnavailableUrl = (url: string) => expiredUrlSet.has(url) || deletedUrlSet.has(url);

    const selectedUrls = new Set<string>(newStickers.filter((url) => !isUnavailableUrl(url)));
    const urlSlotsMap = new Map<string, CellSlot[]>();
    const cleanupCallbacks: (() => void)[] = [];
    let activeCalendarPopover: DateCalendarPopoverHandle | null = null;
    let lastScrollTop = 0;
    let isModalClosed = false;

    const revokeSlotObjectUrl = (slot: CellSlot) => {
      if (slot.objectUrl) {
        try {
          window.URL.revokeObjectURL(slot.objectUrl);
        } catch {
          // Ignore environments without revokeObjectURL
        }
        slot.objectUrl = null;
      }
    };

    const closeActiveCalendar = () => {
      if (activeCalendarPopover) {
        activeCalendarPopover.close();
        activeCalendarPopover = null;
      }
    };

    const closeModal = (result: CustomConfirmResult | null) => {
      isModalClosed = true;
      closeActiveCalendar();
      closeExpiredStickerDialog();
      for (const cleanup of cleanupCallbacks) {
        cleanup();
      }
      cleanupCallbacks.length = 0;
      for (const slots of urlSlotsMap.values()) {
        for (const slot of slots) {
          slot.mountGen++;
          revokeSlotObjectUrl(slot);
        }
      }
      urlSlotsMap.clear();
      if (overlay.parentElement) {
        overlay.parentElement.removeChild(overlay);
      }
      resolve(result);
    };

    const triggerScanFromDialog = (scanOptions: ChatScanOptions) => {
      closeModal(null);
      callbacks.onRequestScan(scanOptions);
    };

    const overlay = document.createElement('div');
    overlay.onclick = (e) => {
      if (e.target === overlay) {
        closeModal(null);
      }
    };
    applyFixedViewportOverlay(overlay);
    overlay.style.backgroundColor = 'rgba(0, 0, 0, 0.85)';
    overlay.style.zIndex = '999999';
    overlay.style.display = 'flex';
    overlay.style.alignItems = 'center';
    overlay.style.justifyContent = 'center';

    const modal = document.createElement('div');
    modal.style.position = 'relative';
    modal.style.backgroundColor = '#252525';
    modal.style.borderRadius = isMobile ? s(16) : '16px';
    modal.style.padding = isMobile ? s(18) : '22px 26px';
    modal.style.width = isMobile ? '92%' : 'min(820px, 94vw)';
    modal.style.maxWidth = isMobile ? s(460) : '920px';
    modal.style.height = isMobile ? '85%' : '84%';
    modal.style.maxHeight = isMobile ? '85%' : '84%';
    modal.style.boxSizing = 'border-box';
    modal.style.display = 'flex';
    modal.style.flexDirection = 'column';
    modal.style.boxShadow = `0 ${s(10)} ${s(40)} rgba(0,0,0,0.6)`;
    modal.style.color = 'white';
    modal.style.fontFamily = 'sans-serif';

    const setCompactToolbarIcon = (btn: HTMLButtonElement, svgMarkup: string) => {
      setElementSvg(btn, svgMarkup);
      const svg = btn.querySelector('svg');
      if (svg) {
        svg.setAttribute('width', '17');
        svg.setAttribute('height', '17');
        svg.style.verticalAlign = '0';
        svg.style.display = 'block';
      }
    };

    const createScanButton = (iconOnly = false) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'tt-modal-scan-btn';
      btn.style.display = 'inline-flex';
      btn.style.alignItems = 'center';
      btn.style.justifyContent = 'center';
      btn.style.gap = iconOnly ? '0' : '6px';
      btn.style.padding = iconOnly ? '0' : isMobile ? `0 ${s(12)}` : '6px 12px';
      if (iconOnly) {
        btn.style.width = s(36);
        btn.style.height = s(36);
        btn.style.flexShrink = '0';
      } else if (isMobile) {
        btn.style.height = s(36);
      }
      btn.style.borderRadius = isMobile ? s(8) : '6px';
      btn.style.outline = 'none';
      btn.style.fontWeight = '600';
      btn.style.fontSize = isMobile ? s(12) : '13px';
      btn.style.whiteSpace = 'nowrap';
      btn.style.cursor = 'pointer';
      btn.style.transition = 'all 0.18s';
      btn.style.backgroundColor = 'rgba(255, 255, 255, 0.06)';
      btn.style.border = '1px solid rgba(255, 255, 255, 0.22)';
      btn.style.color = '#e6e6e6';

      if (iconOnly) {
        setCompactToolbarIcon(btn, SVG_SEARCH_MODAL);
      } else {
        setButtonIconAndLabel(btn, SVG_SEARCH_MODAL, t('scanChat'));
      }
      btn.setAttribute('aria-label', t('scanChat'));
      btn.title = t('scanChat');
      btn.addEventListener('mouseenter', () => {
        btn.style.borderColor = '#fe2c55';
        btn.style.color = '#ffffff';
        btn.style.backgroundColor = 'rgba(254, 44, 85, 0.12)';
      });
      btn.addEventListener('mouseleave', () => {
        btn.style.borderColor = 'rgba(255, 255, 255, 0.22)';
        btn.style.color = '#e6e6e6';
        btn.style.backgroundColor = 'rgba(255, 255, 255, 0.06)';
      });

      btn.onclick = () => {
        closeModal(null);
        callbacks.onRequestScan(expiredUrlSet.size > 0 ? { mode: 'full' } : undefined);
      };
      return btn;
    };

    const modalHeaderRow = document.createElement('div');
    modalHeaderRow.className = 'tt-modal-header-row';
    modalHeaderRow.style.display = 'grid';
    modalHeaderRow.style.gridTemplateColumns = '1fr auto 1fr';
    modalHeaderRow.style.alignItems = 'center';
    modalHeaderRow.style.gap = isMobile ? s(6) : '12px';
    modalHeaderRow.style.marginBottom = isMobile ? s(12) : '14px';

    const headerLeftSpacer = document.createElement('div');
    headerLeftSpacer.style.width = isMobile ? s(34) : '34px';

    const header = document.createElement('h2');
    header.innerText = t('viewStickersTitle');
    header.style.margin = '0';
    header.style.textAlign = 'center';
    header.style.fontSize = isMobile ? s(18) : '20px';
    header.style.whiteSpace = 'nowrap';
    header.style.minWidth = '0';
    header.style.overflow = 'hidden';
    header.style.textOverflow = 'ellipsis';
    header.style.justifySelf = 'center';

    const btnX = createCloseButton({
      title: t('close'),
      top: '0',
      right: '0',
      size: isMobile ? s(34) : '34px',
      onClick: () => closeModal(null),
    });
    btnX.style.position = 'static';
    btnX.style.justifySelf = 'end';

    modalHeaderRow.appendChild(headerLeftSpacer);
    modalHeaderRow.appendChild(header);
    modalHeaderRow.appendChild(btnX);
    modal.appendChild(modalHeaderRow);

    const tabsContainer = document.createElement('div');
    tabsContainer.style.display = 'flex';
    tabsContainer.style.borderBottom = '1px solid #444';
    tabsContainer.style.marginBottom = isMobile ? s(12) : '16px';

    const tabNew = document.createElement('div');
    tabNew.innerText = t('newStickers', { count: newStickers.length });
    tabNew.style.flex = '1';
    tabNew.style.textAlign = 'center';
    tabNew.style.padding = isMobile ? `${s(9)} ${s(4)}` : '10px';
    tabNew.style.cursor = 'pointer';
    tabNew.style.fontWeight = 'bold';
    tabNew.style.fontSize = isMobile ? s(13) : '15px';
    tabNew.style.whiteSpace = 'nowrap';
    tabNew.style.transition = 'color 0.2s, border-bottom 0.2s';

    const tabOld = document.createElement('div');
    tabOld.innerText = t('oldStickers', { count: oldStickers.length });
    tabOld.style.flex = '1';
    tabOld.style.textAlign = 'center';
    tabOld.style.padding = isMobile ? `${s(9)} ${s(4)}` : '10px';
    tabOld.style.cursor = 'pointer';
    tabOld.style.fontWeight = 'bold';
    tabOld.style.fontSize = isMobile ? s(13) : '15px';
    tabOld.style.whiteSpace = 'nowrap';
    tabOld.style.transition = 'color 0.2s, border-bottom 0.2s';

    tabsContainer.appendChild(tabNew);
    tabsContainer.appendChild(tabOld);
    modal.appendChild(tabsContainer);

    const scrollContainer = document.createElement('div');
    scrollContainer.style.overflowY = 'auto';
    scrollContainer.style.flexGrow = '1';
    scrollContainer.style.marginBottom = isMobile ? s(15) : '16px';
    scrollContainer.style.padding = isMobile ? `0 ${s(4)} 0 0` : '8px 12px 10px 8px';
    scrollContainer.style.scrollbarWidth = 'auto';
    scrollContainer.style.scrollbarColor = '#fe2c55 #333333';
    scrollContainer.style.display = 'flex';
    scrollContainer.style.flexDirection = 'column';

    const applySlotVisualState = (slot: CellSlot, isSelected: boolean) => {
      const { container, img } = slot;
      if (deletedUrlSet.has(slot.url)) {
        container.style.opacity = '1';
        container.style.backgroundColor = '#181818';
        container.style.boxShadow = 'none';
        if (img) {
          const isLoaded = img.dataset.loaded === '1';
          img.style.opacity = isLoaded ? '0.22' : '0';
          img.style.transform = 'scale(0.92)';
          img.style.filter = 'grayscale(100%)';
        }
        return;
      }

      if (expiredUrlSet.has(slot.url)) {
        container.style.opacity = '1';
        container.style.backgroundColor = '#1b1b1b';
        container.style.boxShadow = 'none';
        if (img) {
          const isLoaded = img.dataset.loaded === '1';
          img.style.opacity = isLoaded ? '0.36' : '0';
          img.style.transform = 'scale(0.94)';
          img.style.filter = 'grayscale(100%)';
        }
        return;
      }

      if (!img) {
        // Always keep unloaded sticker blocks visibly rendered (even unselected on "On device")
        // so rapid scrolling never looks like an empty container.
        container.style.backgroundColor = '#1b1b1b';
        container.style.boxShadow = 'inset 0 0 0 1px rgba(255, 255, 255, 0.07)';
        container.style.opacity = '1';
        return;
      }

      const isLoaded = img.dataset.loaded === '1';
      container.style.opacity = '1';
      container.style.backgroundColor = isLoaded ? 'transparent' : '#1b1b1b';
      container.style.boxShadow = isLoaded ? 'none' : 'inset 0 0 0 1px rgba(255, 255, 255, 0.07)';
      const opacity = isLoaded ? (isSelected ? '1' : '0.3') : '0';
      const transform = isSelected ? 'scale(1)' : 'scale(0.9)';
      const filter = isSelected ? 'none' : 'grayscale(100%)';
      img.style.opacity = opacity;
      img.style.transform = transform;
      img.style.filter = filter;
      if (slot.canvas) {
        slot.canvas.style.opacity = opacity;
        slot.canvas.style.transform = transform;
        slot.canvas.style.filter = filter;
      }
    };

    const setUrlVisualState = (url: string, isSelected: boolean) => {
      const slots = urlSlotsMap.get(url);
      if (!slots) return;
      for (const slot of slots) {
        applySlotVisualState(slot, isSelected);
      }
    };

    const mountSlotImage = (
      ctrl: DayGroupController,
      slot: CellSlot,
      highPriority = false,
      deferSrcForCache = false
    ) => {
      if (slot.img) return;

      const gen = ++slot.mountGen;
      const img = document.createElement('img');
      img.alt = '';
      img.decoding = 'async';
      if (highPriority) {
        img.setAttribute('fetchpriority', 'high');
      }
      img.style.width = '100%';
      img.style.height = '100%';
      img.style.aspectRatio = '1/1';
      img.style.objectFit = 'cover';
      img.style.borderRadius = isMobile ? s(8) : '8px';
      img.style.backgroundColor = 'transparent';
      img.style.display = 'block';
      // Keep opacity swap instant on initial reveal so the block NEVER vanishes before decoded pixels paint.
      img.style.transition = 'transform 0.2s, filter 0.2s';
      img.dataset.loaded = '0';

      slot.img = img;
      ctrl.mountedImgCount++;
      slot.container.prepend(img);
      applySlotVisualState(slot, selectedUrls.has(slot.url));

      let decodeStarted = false;
      const revealLoaded = () => {
        if (slot.img !== img) return;
        img.dataset.loaded = '1';

        // On desktop, freeze frame 0 onto a lightweight canvas and only animate the real <img> on hover.
        if (!isMobile && !slot.canvas && img.naturalWidth > 0 && img.naturalHeight > 0) {
          try {
            const canvas = document.createElement('canvas');
            const size = 160;
            canvas.width = size;
            canvas.height = size;
            const ctx = canvas.getContext('2d');
            if (ctx) {
              const nw = img.naturalWidth;
              const nh = img.naturalHeight;
              const scale = Math.max(size / nw, size / nh);
              const dw = nw * scale;
              const dh = nh * scale;
              ctx.drawImage(img, (size - dw) / 2, (size - dh) / 2, dw, dh);
              canvas.style.width = '100%';
              canvas.style.height = '100%';
              canvas.style.aspectRatio = '1/1';
              canvas.style.borderRadius = '8px';
              canvas.style.display = 'block';
              canvas.style.transition = 'opacity 0.16s ease, transform 0.2s, filter 0.2s';

              slot.canvas = canvas;
              slot.container.prepend(canvas);
              img.style.display = 'none';

              const onEnter = () => {
                if (slot.img !== img || slot.canvas !== canvas) return;
                canvas.style.display = 'none';
                img.style.display = 'block';
              };
              const onLeave = () => {
                if (slot.img !== img || slot.canvas !== canvas) return;
                img.style.display = 'none';
                canvas.style.display = 'block';
              };
              slot.onHoverEnter = onEnter;
              slot.onHoverLeave = onLeave;
              slot.container.addEventListener('mouseenter', onEnter);
              slot.container.addEventListener('mouseleave', onLeave);
            }
          } catch {
            // Fallback to normal <img> if canvas draw fails
          }
        }

        applySlotVisualState(slot, selectedUrls.has(slot.url));
        // Enable smooth opacity transitions only AFTER the decoded image is already visible.
        if (typeof requestAnimationFrame === 'function') {
          requestAnimationFrame(() => {
            if (slot.img === img) {
              img.style.transition = 'opacity 0.16s ease, transform 0.2s, filter 0.2s';
            }
          });
        }
      };

      const handleImgLoad = () => {
        if (decodeStarted || slot.img !== img) return;
        decodeStarted = true;
        // Wait for img.decode() so Firefox has frame 0 decoded before hiding the placeholder block.
        if (typeof img.decode === 'function') {
          img.decode().then(revealLoaded, revealLoaded);
        } else {
          revealLoaded();
        }
      };

      img.onload = handleImgLoad;
      img.onerror = () => {
        if (slot.img !== img) return;
        // Fallback to local IndexedDB if network URL failed after background caching completed
        if (!slot.objectUrl && isStickerCachedSync(slot.url) && typeof window.URL?.createObjectURL === 'function') {
          void getCachedSticker(slot.url).then((entry) => {
            if (isModalClosed || slot.img !== img || slot.mountGen !== gen || !entry) return;
            const objUrl = window.URL.createObjectURL(entry.blob);
            slot.objectUrl = objUrl;
            img.src = objUrl;
          });
          return;
        }
        // Keep the subtle placeholder block on failed/expired URLs instead of leaving an invisible hole.
        img.dataset.loaded = '0';
        applySlotVisualState(slot, selectedUrls.has(slot.url));
      };

      if (!deferSrcForCache) {
        img.src = slot.url;
        if (img.complete && img.naturalWidth > 0) {
          handleImgLoad();
        }
      }
    };

    const hydrateCachedSlotsBatch = async (
      batch: Array<{ slot: CellSlot; gen: number }>
    ): Promise<void> => {
      if (batch.length === 0 || isModalClosed) return;
      const blobMap = await getCachedStickersBatch(batch.map((b) => b.slot.url));
      if (isModalClosed) return;

      for (const { slot, gen } of batch) {
        if (!slot.img || slot.mountGen !== gen) continue;
        const entry = blobMap.get(getStickerId(slot.url));
        if (entry && typeof window.URL?.createObjectURL === 'function') {
          revokeSlotObjectUrl(slot);
          const objUrl = window.URL.createObjectURL(entry.blob);
          slot.objectUrl = objUrl;
          slot.img.src = objUrl;
        } else {
          slot.img.src = slot.url;
        }
      }
    };

    // Cleanly removes the <img> node from far off-screen cells to release animated WebP GPU/RAM
    // and revokes any IndexedDB ObjectURL immediately (zero Firefox white border, exact CSS cell height kept).
    const unmountSlotImage = (ctrl: DayGroupController, slot: CellSlot) => {
      if (!slot.img) return;
      slot.mountGen++;
      if (slot.onHoverEnter) {
        slot.container.removeEventListener('mouseenter', slot.onHoverEnter);
        slot.onHoverEnter = null;
      }
      if (slot.onHoverLeave) {
        slot.container.removeEventListener('mouseleave', slot.onHoverLeave);
        slot.onHoverLeave = null;
      }
      if (slot.canvas) {
        slot.canvas.remove();
        slot.canvas = null;
      }
      slot.img.onload = null;
      slot.img.onerror = null;
      slot.img.remove();
      slot.img = null;
      revokeSlotObjectUrl(slot);
      ctrl.mountedImgCount = Math.max(0, ctrl.mountedImgCount - 1);
      applySlotVisualState(slot, selectedUrls.has(slot.url));
    };

    const sectionSyncCallbacks: (() => void)[] = [];
    const sectionEvictCallbacks: (() => void)[] = [];
    const sectionInvalidateLayoutCallbacks: (() => void)[] = [];

    let scrollRafPending = false;
    const scheduleSectionSync = () => {
      if (scrollRafPending) return;
      scrollRafPending = true;
      const run = () => {
        scrollRafPending = false;
        for (const fn of sectionSyncCallbacks) {
          fn();
        }
      };
      if (typeof requestAnimationFrame === 'function') {
        requestAnimationFrame(run);
      } else {
        run();
      }
    };

    let fastScrollTimer: ReturnType<typeof setTimeout> | null = null;
    let evictTimer: ReturnType<typeof setTimeout> | null = null;

    const cancelFastScrollTimer = () => {
      if (fastScrollTimer !== null) {
        clearTimeout(fastScrollTimer);
        fastScrollTimer = null;
      }
    };

    const cancelEvictTimer = () => {
      if (evictTimer !== null) {
        clearTimeout(evictTimer);
        evictTimer = null;
      }
    };

    const scheduleEvictionAfterSettle = () => {
      cancelEvictTimer();
      evictTimer = setTimeout(() => {
        evictTimer = null;
        for (const fn of sectionEvictCallbacks) {
          fn();
        }
      }, evictSettleDelayMs);
    };

    const handleContainerScroll = () => {
      const currentTop = scrollContainer.scrollTop;
      const delta = currentTop - lastScrollTop;
      lastScrollTop = currentTop;

      // Never evict mid-scroll while user is moving/playing with the scrollbar; wait until settled.
      scheduleEvictionAfterSettle();

      const fastDragThresholdPx = Math.max(300, Math.round(scrollContainer.clientHeight * 1.5));
      if (Math.abs(delta) >= fastDragThresholdPx) {
        // Ultra-fast scrollbar drag: skip wasted HTTP requests on flew-past months while
        // all empty square blocks & day headers keep scrolling smoothly at 60 FPS.
        cancelFastScrollTimer();
        fastScrollTimer = setTimeout(() => {
          fastScrollTimer = null;
          scheduleSectionSync();
        }, fastScrollHydrateDelayMs);
      } else {
        cancelFastScrollTimer();
        scheduleSectionSync();
      }
    };
    scrollContainer.addEventListener('scroll', handleContainerScroll, { passive: true });

    let resizeObserver: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver(() => {
        for (const fn of sectionInvalidateLayoutCallbacks) {
          fn();
        }
        scheduleSectionSync();
      });
      resizeObserver.observe(scrollContainer);
    }

    cleanupCallbacks.push(() => {
      cancelFastScrollTimer();
      cancelEvictTimer();
      if (resizeObserver) {
        resizeObserver.disconnect();
        resizeObserver = null;
      }
      scrollContainer.removeEventListener('scroll', handleContainerScroll);
    });

    const btnSeq = document.createElement('button');
    const btnZip = document.createElement('button');
    btnSeq.style.display = 'inline-flex';
    btnSeq.style.alignItems = 'center';
    btnSeq.style.justifyContent = 'center';
    btnZip.style.display = 'inline-flex';
    btnZip.style.alignItems = 'center';
    btnZip.style.justifyContent = 'center';

    let updateActionButtons = () => {
      const count = selectedUrls.size;
      setButtonIconAndLabel(btnSeq, SVG_DOWNLOAD_MODAL, t('downloadSeqBtn', { count }));
      setButtonIconAndLabel(btnZip, SVG_ZIP_MODAL, t('downloadZipBtn', { count }));
      const isDisabled = count === 0;
      btnSeq.disabled = isDisabled;
      btnZip.disabled = isDisabled;
      btnSeq.style.opacity = isDisabled ? '0.4' : '1';
      btnZip.style.opacity = isDisabled ? '0.4' : '1';
      btnSeq.style.cursor = isDisabled ? 'not-allowed' : 'pointer';
      btnZip.style.cursor = isDisabled ? 'not-allowed' : 'pointer';
    };

    const createSectionWithGrid = (urls: string[], emptyText: string) => {
      const section = document.createElement('div');
      section.style.display = 'flex';
      section.style.flexDirection = 'column';

      const sectionHeader = document.createElement('div');
      sectionHeader.className = 'tt-section-toolbar';
      sectionHeader.style.display = 'flex';
      sectionHeader.style.flexWrap = isMobile ? 'nowrap' : 'wrap';
      sectionHeader.style.justifyContent = 'space-between';
      sectionHeader.style.alignItems = 'center';
      sectionHeader.style.gap = isMobile ? s(8) : '10px';
      sectionHeader.style.marginBottom = isMobile ? s(12) : '14px';
      sectionHeader.style.paddingBottom = isMobile ? s(10) : '10px';
      sectionHeader.style.borderBottom = '1px solid rgba(255, 255, 255, 0.08)';

      const leftControls = document.createElement('div');
      leftControls.style.display = 'flex';
      leftControls.style.alignItems = 'center';
      leftControls.style.gap = isMobile ? s(8) : '8px';
      leftControls.style.flexShrink = '0';

      if (urls.length === 0) {
        leftControls.appendChild(createScanButton(false));
        sectionHeader.appendChild(leftControls);
        section.appendChild(sectionHeader);

        const emptyEl = document.createElement('div');
        emptyEl.innerText = emptyText;
        emptyEl.style.textAlign = 'center';
        emptyEl.style.color = '#888';
        emptyEl.style.fontSize = isMobile ? s(14) : '14px';
        emptyEl.style.marginTop = isMobile ? s(20) : '24px';
        section.appendChild(emptyEl);
        return section;
      }

      leftControls.appendChild(createScanButton(isMobile));

      const dateGroups = new Map<string, string[]>();
      for (const url of urls) {
        const id = getStickerId(url);
        const rec = stickerRecordMap.get(id);
        const key = normalizeDateKey(rec?.dateKey);
        if (!dateGroups.has(key)) dateGroups.set(key, []);
        dateGroups.get(key)!.push(url);
      }

      const createToolbarBtn = (
        className: string,
        iconSvg: string,
        label: string,
        iconOnly = false
      ) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = className;
        btn.style.display = 'inline-flex';
        btn.style.alignItems = 'center';
        btn.style.justifyContent = 'center';
        btn.style.gap = iconOnly ? '0' : '6px';
        btn.style.padding = iconOnly ? '0' : '6px 12px';
        if (iconOnly) {
          btn.style.width = s(36);
          btn.style.height = s(36);
          btn.style.flexShrink = '0';
        }
        btn.style.borderRadius = isMobile ? s(8) : '6px';
        btn.style.border = '1px solid rgba(255, 255, 255, 0.22)';
        btn.style.backgroundColor = 'rgba(255, 255, 255, 0.06)';
        btn.style.color = '#e6e6e6';
        btn.style.cursor = 'pointer';
        btn.style.fontSize = isMobile ? s(12) : '13px';
        btn.style.fontWeight = '600';
        btn.style.transition = 'all 0.18s';
        btn.setAttribute('aria-label', label);
        btn.title = label;
        if (iconOnly) {
          setCompactToolbarIcon(btn, iconSvg);
        } else {
          setButtonIconAndLabel(btn, iconSvg, label);
        }
        btn.addEventListener('mouseenter', () => {
          btn.style.borderColor = '#fe2c55';
          btn.style.color = '#ffffff';
          btn.style.backgroundColor = 'rgba(254, 44, 85, 0.12)';
        });
        btn.addEventListener('mouseleave', () => {
          btn.style.borderColor = 'rgba(255, 255, 255, 0.22)';
          btn.style.color = '#e6e6e6';
          btn.style.backgroundColor = 'rgba(255, 255, 255, 0.06)';
        });
        return btn;
      };

      const btnFilters = createToolbarBtn(
        'tt-filters-btn',
        SVG_FILTER,
        t('filters') !== 'filters' ? t('filters') : 'Filters',
        isMobile
      );
      const btnDates = createToolbarBtn(
        'tt-calendar-select-btn',
        SVG_CALENDAR_CHECK,
        t('selectDates'),
        false
      );
      btnDates.style.width = '100%';

      const rightControls = document.createElement('div');
      rightControls.style.display = 'flex';
      rightControls.style.alignItems = 'center';
      rightControls.style.gap = isMobile ? s(6) : '8px';
      rightControls.style.marginLeft = 'auto';
      rightControls.style.minWidth = '0';

      const btnToggleGlobal = document.createElement('button');
      btnToggleGlobal.type = 'button';
      btnToggleGlobal.style.display = 'inline-flex';
      btnToggleGlobal.style.alignItems = 'center';
      btnToggleGlobal.style.justifyContent = 'center';
      btnToggleGlobal.style.padding = isMobile ? `0 ${s(12)}` : '6px 14px';
      if (isMobile) {
        btnToggleGlobal.style.height = s(36);
      }
      btnToggleGlobal.style.borderRadius = isMobile ? s(8) : '6px';
      btnToggleGlobal.style.cursor = 'pointer';
      btnToggleGlobal.style.fontSize = isMobile ? s(12) : '13px';
      btnToggleGlobal.style.fontWeight = 'bold';
      btnToggleGlobal.style.whiteSpace = 'nowrap';
      btnToggleGlobal.style.transition = 'all 0.2s';

      const validSectionUrls = urls.filter((u) => !isUnavailableUrl(u));
      const expiredSectionUrls = urls.filter((u) => expiredUrlSet.has(u));
      const deletedSectionUrls = urls.filter((u) => deletedUrlSet.has(u));
      const expiredSectionCount = expiredSectionUrls.length;
      const deletedSectionCount = deletedSectionUrls.length;
      const sectionPreviewItems: PreviewStickerItem[] = [
        ...expiredSectionUrls.map((url) => ({ url, kind: 'expired' as const })),
        ...deletedSectionUrls.map((url) => ({ url, kind: 'deleted' as const })),
      ];
      const isSectionAllDeleted =
        validSectionUrls.length === 0 && expiredSectionCount === 0 && deletedSectionCount > 0;

      const isAllSelected = () =>
        validSectionUrls.length > 0 && validSectionUrls.every((u) => selectedUrls.has(u));

      const updateGlobalToggleBtn = () => {
        if (isSectionAllDeleted) {
          btnToggleGlobal.disabled = true;
          btnToggleGlobal.innerText = t('selectAll');
          btnToggleGlobal.style.border = '1px solid rgba(255, 255, 255, 0.14)';
          btnToggleGlobal.style.color = '#777';
          btnToggleGlobal.style.backgroundColor = 'transparent';
          btnToggleGlobal.style.opacity = '0.35';
          btnToggleGlobal.style.cursor = 'not-allowed';
          return;
        }
        const allSel = isAllSelected();
        btnToggleGlobal.disabled = false;
        btnToggleGlobal.style.opacity = '1';
        btnToggleGlobal.style.cursor = 'pointer';
        btnToggleGlobal.innerText = allSel ? t('cancelSelection') : t('selectAll');
        btnToggleGlobal.style.border = allSel ? '1px solid #fe2c55' : '1px solid #888';
        btnToggleGlobal.style.color = allSel ? '#fe2c55' : '#ccc';
        btnToggleGlobal.style.backgroundColor = allSel ? 'rgba(254, 44, 85, 0.1)' : 'transparent';
      };

      updateGlobalToggleBtn();

      const dayUpdateCallbacks: (() => void)[] = [];

      const applySectionSelection = (shouldSelect: boolean) => {
        validSectionUrls.forEach((url) => {
          if (shouldSelect) {
            selectedUrls.add(url);
          } else {
            selectedUrls.delete(url);
          }
          setUrlVisualState(url, shouldSelect);
        });
        updateGlobalToggleBtn();
        dayUpdateCallbacks.forEach((cb) => cb());
        updateActionButtons();
      };

      btnToggleGlobal.onclick = () => {
        if (isSectionAllDeleted) return;
        if (validSectionUrls.length === 0 && expiredSectionCount > 0) {
          closeActiveCalendar();
          showExpiredStickerDialog({
            kind: 'tabAll',
            expiredCount: expiredSectionCount,
            deletedCount: deletedSectionCount,
            previewItems: sectionPreviewItems,
            onScanFullChat: () => triggerScanFromDialog({ mode: 'full' }),
          });
          return;
        }

        const shouldSelectAll = !isAllSelected();
        if (!shouldSelectAll) {
          applySectionSelection(false);
          return;
        }

        applySectionSelection(true);
        if (expiredSectionCount > 0) {
          closeActiveCalendar();
          showExpiredStickerDialog({
            kind: 'tabPartial',
            expiredCount: expiredSectionCount,
            deletedCount: deletedSectionCount,
            validCount: validSectionUrls.length,
            previewItems: sectionPreviewItems,
            onScanFullChat: () => triggerScanFromDialog({ mode: 'full' }),
          });
        } else if (deletedSectionCount > 0) {
          closeActiveCalendar();
          showExpiredStickerDialog({
            kind: 'tabPartialDeleted',
            expiredCount: deletedSectionCount,
            deletedCount: deletedSectionCount,
            validCount: validSectionUrls.length,
            previewItems: sectionPreviewItems,
          });
        }
      };

      leftControls.appendChild(btnFilters);

      type MediaTypeFilter = 'all' | 'static' | 'animated';
      let mediaTypeFilter: MediaTypeFilter = 'all';
      const mediaFilterGroup = document.createElement('div');
      mediaFilterGroup.className = 'tt-media-type-filter';
      mediaFilterGroup.dataset.ttMediaTypeFilter = 'true';
      const mediaFilterDefs: Array<{ id: MediaTypeFilter; label: string }> = [
        { id: 'all', label: t('historyFilterAll', { count: 0 }).replace(/\s*\(\d+\)\s*$/, '') || 'All' },
        { id: 'static', label: t('filterMediaStatic') },
        { id: 'animated', label: t('clipModeAnimated') },
      ];
      const mediaFilterBtns: Partial<Record<MediaTypeFilter, HTMLButtonElement>> = {};
      const applyMediaTypeFilter = () => {
        for (const def of mediaFilterDefs) {
          const b = mediaFilterBtns[def.id];
          if (!b) continue;
          const active = mediaTypeFilter === def.id;
          b.dataset.active = active ? 'true' : 'false';
          b.setAttribute('aria-pressed', active ? 'true' : 'false');
        }
        const prevKey = visibleDayControllers[activeDayIndex]?.dateKey;
        const nextVisible: DayGroupController[] = [];
        for (const ctrl of dayControllers) {
          let visibleCount = 0;
          for (const slot of ctrl.slots) {
            let show = true;
            if (mediaTypeFilter !== 'all') {
              const anim = getCachedStickerAnimatedSync(slot.url);
              const isAnim = typeof anim === 'boolean' ? anim : /\.gif(\?|$)/i.test(slot.url);
              show = mediaTypeFilter === 'animated' ? isAnim : !isAnim;
            }
            slot.container.style.display = show ? '' : 'none';
            if (show) visibleCount++;
          }
          ctrl.groupBlock.style.display = visibleCount > 0 ? '' : 'none';
          if (visibleCount > 0) nextVisible.push(ctrl);
        }
        visibleDayControllers = nextVisible;
        if (isMobile) {
          const keepIdx = prevKey
            ? visibleDayControllers.findIndex((c) => c.dateKey === prevKey)
            : 0;
          setActiveDay(keepIdx >= 0 ? keepIdx : 0);
        } else {
          invalidateLayout();
          syncVisibleRows();
          scheduleEvictionAfterSettle();
        }
      };
      for (const def of mediaFilterDefs) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'tt-media-type-filter-btn';
        b.dataset.mediaType = def.id;
        b.textContent = def.label;
        b.onclick = () => {
          if (mediaTypeFilter === def.id) return;
          mediaTypeFilter = def.id;
          applyMediaTypeFilter();
        };
        mediaFilterBtns[def.id] = b;
        mediaFilterGroup.appendChild(b);
      }
      if (mediaFilterBtns.all) {
        mediaFilterBtns.all.dataset.active = 'true';
        mediaFilterBtns.all.setAttribute('aria-pressed', 'true');
      }

      let filtersPopoverEl: HTMLElement | null = null;
      const closeFiltersPopover = () => {
        if (filtersPopoverEl) {
          filtersPopoverEl.remove();
          filtersPopoverEl = null;
        }
      };

      btnFilters.onclick = (e) => {
        e.stopPropagation();
        if (filtersPopoverEl) {
          closeFiltersPopover();
          return;
        }
        const pop = document.createElement('div');
        pop.id = 'tt-filters-popover';
        pop.style.position = 'fixed';
        pop.style.zIndex = '2147483647';
        pop.style.backgroundColor = '#1e1e1e';
        pop.style.border = '1px solid rgba(255, 255, 255, 0.16)';
        pop.style.borderRadius = '10px';
        pop.style.padding = '10px';
        pop.style.boxShadow = '0 10px 30px rgba(0, 0, 0, 0.55)';
        pop.style.display = 'flex';
        pop.style.flexDirection = 'column';
        pop.style.gap = '8px';
        pop.style.minWidth = '210px';

        pop.appendChild(mediaFilterGroup);
        if (btnDates.style.display !== 'none') {
          pop.appendChild(btnDates);
        }

        const rect = btnFilters.getBoundingClientRect();
        pop.style.top = `${Math.round(rect.bottom + 6)}px`;
        pop.style.left = `${Math.max(8, Math.round(rect.left))}px`;
        pop.onclick = (ev) => ev.stopPropagation();

        document.body.appendChild(pop);
        filtersPopoverEl = pop;

        const onDocClick = (ev: MouseEvent) => {
          if (
            filtersPopoverEl &&
            !filtersPopoverEl.contains(ev.target as Node) &&
            !btnFilters.contains(ev.target as Node)
          ) {
            closeFiltersPopover();
            document.removeEventListener('click', onDocClick, true);
          }
        };
        setTimeout(() => document.addEventListener('click', onDocClick, true), 0);
      };

      rightControls.appendChild(btnToggleGlobal);
      sectionHeader.appendChild(leftControls);
      sectionHeader.appendChild(rightControls);
      section.appendChild(sectionHeader);

      let visibleDayControllers: DayGroupController[] = [];
      let activeDayIndex = 0;
      let mountedDayCtrl: DayGroupController | null = null;
      const carouselBar = createDayCarouselBar({
        isMobile,
        onSelectIndex: (idx) => setActiveDay(idx),
      });
      if (isMobile) {
        section.appendChild(carouselBar.element);
        carouselBar.attachSwipe(section);
      }

      const groupsContainer = document.createElement('div');
      groupsContainer.style.display = 'flex';
      groupsContainer.style.flexDirection = 'column';
      groupsContainer.style.gap = isMobile ? s(18) : '22px';

      const sortedDateEntries = Array.from(dateGroups.entries()).sort(([dateKeyA], [dateKeyB]) => {
        const tsA = parseDateToTimestamp(dateKeyA);
        const tsB = parseDateToTimestamp(dateKeyB);
        if (tsA > 0 && tsB > 0) return tsB - tsA;
        if (tsA > 0 && tsB <= 0) return -1;
        if (tsB > 0 && tsA <= 0) return 1;
        return dateKeyA.localeCompare(dateKeyB);
      });

      const dayControllers: DayGroupController[] = [];
      let layoutValid = false;
      let cachedViewHeight = 0;

      const hasLayoutMetrics = () => scrollContainer.clientHeight > 0;

      const invalidateLayout = () => {
        layoutValid = false;
      };

      // Pure read-only measurement pass (runs ONLY on open, tab switch, resize, or manual day collapse —
      // NEVER during scrolling). Eliminates 100% of scroll-time layout thrashing and Firefox checkerboarding.
      const measureLayout = (): boolean => {
        if (section.style.display === 'none' || !hasLayoutMetrics()) {
          layoutValid = false;
          return false;
        }

        const containerRect = scrollContainer.getBoundingClientRect();
        const baseScrollTop = scrollContainer.scrollTop;
        cachedViewHeight = scrollContainer.clientHeight;

        const gapPx = isMobile ? Math.max(4, Math.round(parseFloat(s(8)) || 8)) : 12;
        let measuredCols = 0;
        let measuredPitch = 0;

        // Find exact CSS Grid column count & row pitch from the first expanded day wrapping onto 2+ rows
        for (const ctrl of dayControllers) {
          if (!ctrl.isExpanded || ctrl.slots.length < 2) continue;
          const r0 = ctrl.slots[0].container.getBoundingClientRect();
          if (r0.height <= 0) continue;
          const limit = Math.min(ctrl.slots.length, 24);
          for (let k = 1; k < limit; k++) {
            const rk = ctrl.slots[k].container.getBoundingClientRect();
            if (rk.top > r0.top + 2) {
              measuredCols = k;
              measuredPitch = rk.top - r0.top;
              break;
            }
          }
          if (measuredCols > 0) break;
        }

        // Fallback when every day fits in a single row
        if (measuredCols === 0) {
          for (const ctrl of dayControllers) {
            if (!ctrl.isExpanded || ctrl.slots.length === 0) continue;
            const r0 = ctrl.slots[0].container.getBoundingClientRect();
            const gRect = ctrl.grid.getBoundingClientRect();
            if (r0.width > 0 && r0.height > 0) {
              measuredCols = Math.max(1, Math.floor((gRect.width + gapPx) / (r0.width + gapPx)));
              measuredPitch = r0.height + gapPx;
              break;
            }
          }
        }

        if (measuredCols <= 0 || measuredPitch <= 0) {
          layoutValid = false;
          return false;
        }

        for (const ctrl of dayControllers) {
          if (!ctrl.isExpanded || ctrl.slots.length === 0) {
            ctrl.gridTop = 0;
            ctrl.gridBottom = 0;
            ctrl.cols = measuredCols;
            ctrl.rowPitch = measuredPitch;
            ctrl.rowCount = 0;
            continue;
          }
          const gRect = ctrl.grid.getBoundingClientRect();
          ctrl.gridTop = baseScrollTop + (gRect.top - containerRect.top);
          ctrl.gridBottom = ctrl.gridTop + gRect.height;
          ctrl.cols = measuredCols;
          ctrl.rowPitch = measuredPitch;
          ctrl.rowCount = Math.ceil(ctrl.slots.length / measuredCols);
        }

        layoutValid = true;
        return true;
      };

      // Pure-math viewport hydrator (ZERO getBoundingClientRect() during scroll):
      // 1) Releases hidden-tab images immediately so inactive tabs use zero animated WebP RAM.
      // 2) Computes exact visible viewport items from scrollTop + cached metrics in <0.05ms.
      // 3) Hydrates strictly what fits on screen (+ optional viewport-proportional overscan) with fetchpriority="high".
      const syncVisibleRows = () => {
        if (section.style.display === 'none') {
          if (hasLayoutMetrics()) {
            for (const ctrl of dayControllers) {
              if (ctrl.mountedImgCount === 0) continue;
              for (const slot of ctrl.slots) {
                unmountSlotImage(ctrl, slot);
              }
            }
          }
          return;
        }

        // Headless / jsdom fallback without layout geometry: hydrate all expanded slots
        if (!hasLayoutMetrics()) {
          const headlessBatch: Array<{ slot: CellSlot; gen: number }> = [];
          const canObjUrl = typeof window.URL?.createObjectURL === 'function';
          for (const ctrl of dayControllers) {
            if (!ctrl.isExpanded) continue;
            for (const slot of ctrl.slots) {
              if (slot.img) continue;
              const useCache = canObjUrl && isStickerCachedSync(slot.url);
              mountSlotImage(ctrl, slot, false, useCache);
              if (useCache) headlessBatch.push({ slot, gen: slot.mountGen });
            }
          }
          if (headlessBatch.length > 0) {
            void hydrateCachedSlotsBatch(headlessBatch);
          }
          return;
        }

        if (!layoutValid && !measureLayout()) return;

        const viewTop = scrollContainer.scrollTop;
        const viewBottom = viewTop + cachedViewHeight;
        const marginPx = overscanScreens * cachedViewHeight;
        const hydrateTop = viewTop - marginPx;
        const hydrateBottom = viewBottom + marginPx;

        const canObjUrl = typeof window.URL?.createObjectURL === 'function';
        const cacheBatch: Array<{ slot: CellSlot; gen: number }> = [];

        for (const ctrl of dayControllers) {
          if (!ctrl.isExpanded || ctrl.rowCount === 0) continue;
          if (ctrl.gridBottom < hydrateTop) continue;
          if (ctrl.gridTop > hydrateBottom) break;

          const startRow = Math.max(0, Math.floor((hydrateTop - ctrl.gridTop) / ctrl.rowPitch));
          const endRow = Math.min(
            ctrl.rowCount - 1,
            Math.floor((hydrateBottom - ctrl.gridTop) / ctrl.rowPitch)
          );
          const visStartRow = Math.max(0, Math.floor((viewTop - ctrl.gridTop) / ctrl.rowPitch));
          const visEndRow = Math.min(
            ctrl.rowCount - 1,
            Math.floor((viewBottom - ctrl.gridTop) / ctrl.rowPitch)
          );

          // Mount strictly visible viewport items FIRST with fetchpriority="high"
          const visSlotStart = visStartRow * ctrl.cols;
          const visSlotEnd = Math.min(ctrl.slots.length - 1, (visEndRow + 1) * ctrl.cols - 1);
          for (let idx = visSlotStart; idx <= visSlotEnd; idx++) {
            const slot = ctrl.slots[idx];
            if (!slot.img) {
              const useCache = canObjUrl && isStickerCachedSync(slot.url);
              mountSlotImage(ctrl, slot, true, useCache);
              if (useCache) cacheBatch.push({ slot, gen: slot.mountGen });
            }
          }

          // Mount optional viewport-proportional overscan (if overscanScreens > 0)
          if (overscanScreens > 0) {
            const startSlotIdx = startRow * ctrl.cols;
            const endSlotIdx = Math.min(ctrl.slots.length - 1, (endRow + 1) * ctrl.cols - 1);
            for (let idx = startSlotIdx; idx <= endSlotIdx; idx++) {
              const slot = ctrl.slots[idx];
              if (!slot.img) {
                const useCache = canObjUrl && isStickerCachedSync(slot.url);
                mountSlotImage(ctrl, slot, false, useCache);
                if (useCache) cacheBatch.push({ slot, gen: slot.mountGen });
              }
            }
          }
        }

        if (cacheBatch.length > 0) {
          void hydrateCachedSlotsBatch(cacheBatch);
        }
      };

      // Pure viewport-proportional deferred eviction (runs ONLY after scroll settles ~450ms, ZERO reflows):
      // Keeps current viewport + keepEvictScreens full screens above & below intact across any device
      // and any day density (whether 2 stickers/day or 100 stickers/day), with O(1) skip of empty days.
      const evictFarRows = () => {
        if (section.style.display === 'none' || !hasLayoutMetrics()) return;
        if (!layoutValid && !measureLayout()) return;

        const viewTop = scrollContainer.scrollTop;
        const viewBottom = viewTop + cachedViewHeight;
        const keepMarginPx = keepEvictScreens * cachedViewHeight;
        const keepTop = viewTop - keepMarginPx;
        const keepBottom = viewBottom + keepMarginPx;

        for (const ctrl of dayControllers) {
          if (ctrl.mountedImgCount === 0) continue;

          if (!ctrl.isExpanded || ctrl.rowCount === 0) {
            for (const slot of ctrl.slots) {
              unmountSlotImage(ctrl, slot);
            }
            continue;
          }

          if (ctrl.gridBottom < keepTop || ctrl.gridTop > keepBottom) {
            for (const slot of ctrl.slots) {
              unmountSlotImage(ctrl, slot);
            }
          } else if (ctrl.gridTop < keepTop || ctrl.gridBottom > keepBottom) {
            const keepStartRow = Math.max(0, Math.floor((keepTop - ctrl.gridTop) / ctrl.rowPitch));
            const keepEndRow = Math.min(
              ctrl.rowCount - 1,
              Math.floor((keepBottom - ctrl.gridTop) / ctrl.rowPitch)
            );
            const keepSlotStart = keepStartRow * ctrl.cols;
            const keepSlotEnd = Math.min(ctrl.slots.length - 1, (keepEndRow + 1) * ctrl.cols - 1);
            for (let idx = 0; idx < ctrl.slots.length; idx++) {
              if (idx < keepSlotStart || idx > keepSlotEnd) {
                unmountSlotImage(ctrl, ctrl.slots[idx]);
              }
            }
          }
        }
      };

      // Zero-queue instant calendar jump: all day blocks already exist in DOM, so we teleport
      // scrollTop directly to the target day header and hydrate only the visible rows immediately.
      const setActiveDay = (nextIdx: number, highlight = false) => {
        if (visibleDayControllers.length === 0) {
          if (mountedDayCtrl) {
            for (const slot of mountedDayCtrl.slots) unmountSlotImage(mountedDayCtrl, slot);
            mountedDayCtrl = null;
          }
          groupsContainer.replaceChildren();
          carouselBar.update([], 0);
          return;
        }
        const clamped = Math.max(0, Math.min(nextIdx, visibleDayControllers.length - 1));
        const targetCtrl = visibleDayControllers[clamped];
        if (mountedDayCtrl && mountedDayCtrl !== targetCtrl) {
          for (const slot of mountedDayCtrl.slots) unmountSlotImage(mountedDayCtrl, slot);
        }
        activeDayIndex = clamped;
        mountedDayCtrl = targetCtrl;
        if (highlight && !targetCtrl.isExpanded) {
          targetCtrl.isExpanded = true;
          targetCtrl.chevronEl.dataset.expanded = 'true';
          targetCtrl.titleWrapper.setAttribute('aria-expanded', 'true');
          targetCtrl.gridWrapper.style.display = 'block';
        }
        groupsContainer.replaceChildren(targetCtrl.groupBlock);
        scrollContainer.scrollTop = 0;
        lastScrollTop = 0;
        carouselBar.update(
          visibleDayControllers.map((c) => ({
            dateKey: c.dateKey,
            label: getDisplayDateTitle(c.dateKey, getLang()),
          })),
          activeDayIndex
        );
        if (highlight) {
          targetCtrl.dateHeader.classList.remove('tt-date-jump-highlight');
          void targetCtrl.dateHeader.offsetWidth;
          targetCtrl.dateHeader.classList.add('tt-date-jump-highlight');
        }
        invalidateLayout();
        syncVisibleRows();
        scheduleEvictionAfterSettle();
      };

      const jumpToDate = (targetDateKey: string) => {
        if (isMobile) {
          const idx = visibleDayControllers.findIndex((c) => c.dateKey === targetDateKey);
          if (idx === -1) return;
          cancelFastScrollTimer();
          setActiveDay(idx, true);
          return;
        }
        const targetCtrl = dayControllers.find((c) => c.dateKey === targetDateKey);
        if (!targetCtrl) return;
        cancelFastScrollTimer();
        if (!targetCtrl.isExpanded) {
          targetCtrl.isExpanded = true;
          targetCtrl.chevronEl.dataset.expanded = 'true';
          targetCtrl.titleWrapper.setAttribute('aria-expanded', 'true');
          targetCtrl.gridWrapper.style.display = 'block';
          invalidateLayout();
        }
        const scrollToTarget = () => {
          const containerRect = scrollContainer.getBoundingClientRect();
          const targetRect = targetCtrl.groupBlock.getBoundingClientRect();
          const targetTop = scrollContainer.scrollTop + (targetRect.top - containerRect.top) - 6;
          const nextTop = Math.max(0, targetTop);
          scrollContainer.scrollTop = nextTop;
          lastScrollTop = nextTop;
          targetCtrl.dateHeader.classList.remove('tt-date-jump-highlight');
          void targetCtrl.dateHeader.offsetWidth;
          targetCtrl.dateHeader.classList.add('tt-date-jump-highlight');
        };
        scrollToTarget();
        syncVisibleRows();
        scheduleEvictionAfterSettle();
        if (typeof requestAnimationFrame === 'function') {
          requestAnimationFrame(() => {
            scrollToTarget();
            syncVisibleRows();
            scheduleEvictionAfterSettle();
          });
        }
      };

      sortedDateEntries.forEach(([dateKey, rawGroupUrls]) => {
        const groupUrls = rawGroupUrls.slice().reverse();
        const validDayUrls = groupUrls.filter((u) => !isUnavailableUrl(u));
        const expiredDayUrls = groupUrls.filter((u) => expiredUrlSet.has(u));
        const deletedDayUrls = groupUrls.filter((u) => deletedUrlSet.has(u));
        const expiredDayCount = expiredDayUrls.length;
        const deletedDayCount = deletedDayUrls.length;
        const dayPreviewItems: PreviewStickerItem[] = [
          ...expiredDayUrls.map((url) => ({ url, kind: 'expired' as const })),
          ...deletedDayUrls.map((url) => ({ url, kind: 'deleted' as const })),
        ];
        const isAllDayDeleted =
          validDayUrls.length === 0 && expiredDayCount === 0 && deletedDayCount > 0;
        const timestamp = parseDateToTimestamp(dateKey);
        const displayDateTitle = getDisplayDateTitle(dateKey, getLang());
        const groupBlock = document.createElement('div');
        groupBlock.className = 'tt-sticker-date-group';
        groupBlock.style.display = 'flex';
        groupBlock.style.flexDirection = 'column';
        groupBlock.style.gap = isMobile ? s(8) : '10px';

        const dateHeader = document.createElement('div');
        dateHeader.style.display = 'flex';
        dateHeader.style.justifyContent = 'space-between';
        dateHeader.style.alignItems = 'center';
        dateHeader.style.gap = isMobile ? s(6) : '8px';
        dateHeader.style.padding = isMobile ? `${s(4)} 0` : '4px 0';

        const titleWrapper = document.createElement('div');
        titleWrapper.className = 'tt-date-accordion-trigger';
        titleWrapper.setAttribute('role', 'button');
        titleWrapper.setAttribute('aria-expanded', 'true');
        titleWrapper.style.display = 'flex';
        titleWrapper.style.alignItems = 'center';
        titleWrapper.style.gap = isMobile ? s(8) : '10px';
        titleWrapper.style.minWidth = '0';

        const chevronEl = document.createElement('span');
        chevronEl.className = 'tt-accordion-chevron';
        chevronEl.dataset.expanded = 'true';
        setElementSvg(chevronEl, SVG_CHEVRON_ACCORDION);

        const dateTitle = document.createElement('span');
        dateTitle.innerText = displayDateTitle;
        dateTitle.style.fontWeight = 'bold';
        dateTitle.style.fontSize = isMobile ? s(16) : '16px';
        dateTitle.style.color = isAllDayDeleted ? 'rgba(255, 255, 255, 0.55)' : '#ffffff';
        dateTitle.style.whiteSpace = 'nowrap';
        dateTitle.style.overflow = 'hidden';
        dateTitle.style.textOverflow = 'ellipsis';

        const countBadge = document.createElement('span');
        countBadge.innerText = String(groupUrls.length);
        countBadge.style.fontSize = isMobile ? s(12) : '12px';
        countBadge.style.fontWeight = '600';
        countBadge.style.color = '#aaa';
        countBadge.style.backgroundColor = 'rgba(255, 255, 255, 0.1)';
        countBadge.style.padding = isMobile ? `${s(2)} ${s(8)}` : '2px 8px';
        countBadge.style.borderRadius = '12px';
        countBadge.style.flexShrink = '0';

        titleWrapper.appendChild(chevronEl);
        titleWrapper.appendChild(dateTitle);
        titleWrapper.appendChild(countBadge);

        if (expiredDayCount > 0) {
          const expiredPill = document.createElement('span');
          expiredPill.className = 'tt-day-expired-pill';
          expiredPill.title = t('expiredCountBadgeTitle', { count: expiredDayCount });
          const pillIcon = createSvgElement(SVG_EXPIRED_BADGE);
          pillIcon.setAttribute('width', '10');
          pillIcon.setAttribute('height', '10');
          const pillCount = document.createElement('span');
          pillCount.textContent = String(expiredDayCount);
          expiredPill.appendChild(pillIcon);
          expiredPill.appendChild(pillCount);
          titleWrapper.appendChild(expiredPill);
        }

        if (deletedDayCount > 0) {
          const deletedPill = document.createElement('span');
          deletedPill.className = 'tt-day-deleted-pill';
          deletedPill.title = t('deletedCountBadgeTitle', { count: deletedDayCount });
          const pillIcon = createSvgElement(SVG_TRASH_BADGE);
          pillIcon.setAttribute('width', '10');
          pillIcon.setAttribute('height', '10');
          const pillCount = document.createElement('span');
          pillCount.textContent = String(deletedDayCount);
          deletedPill.appendChild(pillIcon);
          deletedPill.appendChild(pillCount);
          titleWrapper.appendChild(deletedPill);
        }

        const btnDayToggle = document.createElement('button');
        btnDayToggle.style.padding = isMobile ? `${s(5)} ${s(10)}` : '3px 10px';
        btnDayToggle.style.width = isMobile ? s(24) : '24px';
        btnDayToggle.style.height = isMobile ? s(24) : '24px';
        btnDayToggle.style.padding = '0';
        btnDayToggle.style.display = 'inline-flex';
        btnDayToggle.style.alignItems = 'center';
        btnDayToggle.style.justifyContent = 'center';
        btnDayToggle.style.borderRadius = isMobile ? s(6) : '6px';
        btnDayToggle.style.cursor = 'pointer';
        btnDayToggle.style.flexShrink = '0';
        btnDayToggle.style.transition = 'all 0.2s';
        setElementSvg(btnDayToggle, SVG_DAY_CHECK);

        const isDayAllSelected = () =>
          validDayUrls.length > 0 && validDayUrls.every((u) => selectedUrls.has(u));

        const updateDayToggle = () => {
          if (isAllDayDeleted) {
            btnDayToggle.disabled = true;
            btnDayToggle.style.border = '1px solid rgba(255, 255, 255, 0.14)';
            btnDayToggle.style.color = '#777';
            btnDayToggle.style.backgroundColor = 'transparent';
            btnDayToggle.style.opacity = '0.35';
            btnDayToggle.style.cursor = 'not-allowed';
            btnDayToggle.title = t('deletedDayTooltip');
            btnDayToggle.setAttribute('aria-label', t('deletedDayTooltip'));
            return;
          }
          const allDay = isDayAllSelected();
          const anyDay = validDayUrls.some((u) => selectedUrls.has(u));
          countBadge.style.color = anyDay ? '#ffffff' : '#aaa';
          countBadge.style.fontWeight = anyDay ? '700' : '600';
          btnDayToggle.disabled = false;
          btnDayToggle.style.opacity = '1';
          btnDayToggle.style.cursor = 'pointer';
          btnDayToggle.title = allDay ? t('deselectDay') : t('selectDay');
          btnDayToggle.setAttribute('aria-label', allDay ? t('deselectDay') : t('selectDay'));
          btnDayToggle.style.border = allDay
            ? '1px solid #fe2c55'
            : '1px solid rgba(255, 255, 255, 0.28)';
          btnDayToggle.style.color = allDay ? '#ffffff' : 'rgba(255, 255, 255, 0.45)';
          btnDayToggle.style.backgroundColor = allDay ? '#fe2c55' : 'transparent';
        };

        updateDayToggle();
        dayUpdateCallbacks.push(updateDayToggle);

        const openDayScanUntilHandler =
          timestamp > 0
            ? () =>
                triggerScanFromDialog({
                  mode: 'untilDate',
                  targetDateTimestamp: timestamp,
                  targetDateLabel: displayDateTitle,
                })
            : undefined;

        const applyDaySelection = (shouldSelect: boolean) => {
          validDayUrls.forEach((url) => {
            if (shouldSelect) {
              selectedUrls.add(url);
            } else {
              selectedUrls.delete(url);
            }
            setUrlVisualState(url, shouldSelect);
          });
          updateDayToggle();
          updateGlobalToggleBtn();
          updateActionButtons();
        };

        const toggleDaySelection = () => {
          if (isAllDayDeleted) return;

          if (validDayUrls.length === 0) {
            closeActiveCalendar();
            showExpiredStickerDialog({
              kind: 'dayAll',
              dateLabel: displayDateTitle,
              dateTimestamp: timestamp,
              expiredCount: expiredDayCount,
              deletedCount: deletedDayCount,
              previewItems: dayPreviewItems,
              onScanUntilDate: openDayScanUntilHandler,
              onScanFullChat: () => triggerScanFromDialog({ mode: 'full' }),
            });
            return;
          }

          const shouldSelect = !isDayAllSelected();
          if (!shouldSelect) {
            applyDaySelection(false);
            return;
          }

          applyDaySelection(true);
          if (expiredDayCount > 0) {
            closeActiveCalendar();
            showExpiredStickerDialog({
              kind: 'dayPartial',
              dateLabel: displayDateTitle,
              dateTimestamp: timestamp,
              expiredCount: expiredDayCount,
              deletedCount: deletedDayCount,
              validCount: validDayUrls.length,
              previewItems: dayPreviewItems,
              onScanUntilDate: openDayScanUntilHandler,
              onScanFullChat: () => triggerScanFromDialog({ mode: 'full' }),
            });
          } else if (deletedDayCount > 0) {
            closeActiveCalendar();
            showExpiredStickerDialog({
              kind: 'dayPartialDeleted',
              dateLabel: displayDateTitle,
              dateTimestamp: timestamp,
              expiredCount: deletedDayCount,
              deletedCount: deletedDayCount,
              validCount: validDayUrls.length,
              previewItems: dayPreviewItems,
            });
          }
        };

        const getDaySelectionState = (): DaySelectionState => {
          if (validDayUrls.length === 0) return 'none';
          let selectedCount = 0;
          for (const url of validDayUrls) {
            if (selectedUrls.has(url)) selectedCount++;
          }
          if (selectedCount === 0) return 'none';
          if (selectedCount === validDayUrls.length) return 'all';
          return 'partial';
        };

        btnDayToggle.onclick = (e) => {
          e.stopPropagation();
          toggleDaySelection();
        };

        dateHeader.appendChild(titleWrapper);
        dateHeader.appendChild(btnDayToggle);
        groupBlock.appendChild(dateHeader);

        const gridWrapper = document.createElement('div');
        gridWrapper.style.display = 'block';

        const grid = document.createElement('div');
        grid.style.display = 'grid';
        grid.style.gridTemplateColumns = isMobile
          ? `repeat(auto-fill, minmax(${s(70)}, 1fr))`
          : 'repeat(6, minmax(0, 1fr))';
        grid.style.gap = isMobile ? s(8) : '12px';
        gridWrapper.appendChild(grid);
        groupBlock.appendChild(gridWrapper);

        const slots: CellSlot[] = [];
        const gridFragment = document.createDocumentFragment();
        for (let i = 0; i < groupUrls.length; i++) {
          const url = groupUrls[i];
          const isDeleted = deletedUrlSet.has(url);
          const isExpired = expiredUrlSet.has(url);
          const cachedRescuedKind = cachedRescuedMap.get(url);
          const container = document.createElement('div');
          container.className = isDeleted
            ? 'tt-sticker-grid-item tt-sticker-deleted'
            : isExpired
              ? 'tt-sticker-grid-item tt-sticker-expired'
              : cachedRescuedKind
                ? 'tt-sticker-grid-item tt-sticker-cached-rescued'
                : 'tt-sticker-grid-item';
          container.style.position = 'relative';
          container.style.cursor = 'pointer';
          container.style.borderRadius = isMobile ? s(8) : '8px';

          if (isDeleted) {
            container.dataset.deleted = 'true';
            container.title = t('deletedStickerTooltip');
            const badge = document.createElement('span');
            badge.className = 'tt-sticker-deleted-badge';
            badge.setAttribute('aria-hidden', 'true');
            setElementSvg(badge, SVG_TRASH_BADGE);
            container.appendChild(badge);
          } else if (isExpired) {
            container.dataset.expired = 'true';
            container.title = t('expiredStickerTooltip');
            const badge = document.createElement('span');
            badge.className = 'tt-sticker-expired-badge';
            badge.setAttribute('aria-hidden', 'true');
            setElementSvg(badge, SVG_EXPIRED_BADGE);
            container.appendChild(badge);
          } else if (cachedRescuedKind) {
            container.dataset.cachedRescued = cachedRescuedKind;
            container.title =
              cachedRescuedKind === 'deleted'
                ? t('cachedDeletedTooltip')
                : t('cachedExpiredTooltip');

            const cacheBadge = document.createElement('span');
            cacheBadge.className = 'tt-sticker-cached-badge';
            cacheBadge.setAttribute('aria-hidden', 'true');
            setElementSvg(cacheBadge, SVG_CACHE_BADGE);
            container.appendChild(cacheBadge);

            const statusBadge = document.createElement('span');
            statusBadge.className =
              cachedRescuedKind === 'deleted'
                ? 'tt-sticker-deleted-badge'
                : 'tt-sticker-expired-badge';
            statusBadge.setAttribute('aria-hidden', 'true');
            setElementSvg(
              statusBadge,
              cachedRescuedKind === 'deleted' ? SVG_TRASH_BADGE : SVG_EXPIRED_BADGE
            );
            container.appendChild(statusBadge);
          }

          const slot: CellSlot = { container, url, img: null, objectUrl: null, mountGen: 0 };

          if (!isMobile && !isDeleted && !isExpired) {
            const editBtn = document.createElement('button');
            editBtn.type = 'button';
            editBtn.className = 'tt-grid-edit-btn';
            editBtn.dataset.ttGridEditBtn = 'true';
            editBtn.title = t('editSticker');
            editBtn.setAttribute('aria-label', t('editSticker'));
            const editSvg = createSvgElement(SVG_EDIT_PENCIL);
            editSvg.setAttribute('width', '12');
            editSvg.setAttribute('height', '12');
            editBtn.appendChild(editSvg);
            editBtn.onclick = (e: MouseEvent) => {
              e.preventDefault();
              e.stopPropagation();
              void (async () => {
                const cached = await getCachedSticker(url);
                showVideoClipperModal({
                  actionBar: container,
                  videoEl: null,
                  videoId: null,
                  videoPageUrl: window.location.href,
                  directVideoUrl: null,
                  ...(cached
                    ? { localBlob: cached.blob, localBlobExt: cached.ext }
                    : { photoUrls: [url], initialPhotoIndex: 0 }),
                });
              })();
            };
            container.appendChild(editBtn);
          }

          applySlotVisualState(slot, selectedUrls.has(url));
          slots.push(slot);

          const existing = urlSlotsMap.get(url) || [];
          existing.push(slot);
          urlSlotsMap.set(url, existing);

          container.onclick = () => {
            if (isDeleted) {
              closeActiveCalendar();
              showExpiredStickerDialog({
                kind: 'deletedSticker',
                dateLabel: displayDateTitle,
                dateTimestamp: timestamp,
                expiredCount: 1,
                deletedCount: 1,
                previewItems: [{ url, kind: 'deleted' }],
              });
              return;
            }
            if (isExpired) {
              closeActiveCalendar();
              showExpiredStickerDialog({
                kind: 'sticker',
                dateLabel: displayDateTitle,
                dateTimestamp: timestamp,
                expiredCount: 1,
                previewItems: [{ url, kind: 'expired' }],
                onScanUntilDate: openDayScanUntilHandler,
                onScanFullChat: () => triggerScanFromDialog({ mode: 'full' }),
              });
              return;
            }
            const nextSelected = !selectedUrls.has(url);
            if (nextSelected) {
              selectedUrls.add(url);
            } else {
              selectedUrls.delete(url);
            }
            setUrlVisualState(url, nextSelected);
            updateDayToggle();
            updateGlobalToggleBtn();
            updateActionButtons();
          };

          gridFragment.appendChild(container);
        }
        grid.appendChild(gridFragment);

        const ctrl: DayGroupController = {
          dateKey,
          timestamp,
          groupUrls,
          groupBlock,
          dateHeader,
          chevronEl,
          titleWrapper,
          grid,
          gridWrapper,
          isExpanded: true,
          slots,
          gridTop: 0,
          gridBottom: 0,
          cols: 1,
          rowPitch: 0,
          rowCount: 0,
          mountedImgCount: 0,
          allExpired: validDayUrls.length === 0 && expiredDayCount > 0,
          allDeleted: isAllDayDeleted,
          toggleSelection: toggleDaySelection,
          getSelectionState: getDaySelectionState,
        };

        titleWrapper.onclick = () => {
          ctrl.isExpanded = !ctrl.isExpanded;
          chevronEl.dataset.expanded = String(ctrl.isExpanded);
          titleWrapper.setAttribute('aria-expanded', String(ctrl.isExpanded));
          gridWrapper.style.display = ctrl.isExpanded ? 'block' : 'none';

          if (!ctrl.isExpanded) {
            for (const slot of ctrl.slots) {
              unmountSlotImage(ctrl, slot);
            }
          }

          invalidateLayout();
          syncVisibleRows();
          scheduleEvictionAfterSettle();
        };

        dayControllers.push(ctrl);
      });

      visibleDayControllers = [...dayControllers];
      if (isMobile) {
        setActiveDay(0);
      } else {
        const allGroupsFragment = document.createDocumentFragment();
        for (const ctrl of dayControllers) {
          allGroupsFragment.appendChild(ctrl.groupBlock);
        }
        groupsContainer.appendChild(allGroupsFragment);
      }

      const controllerByDateKey = new Map<string, DayGroupController>();
      for (const ctrl of dayControllers) {
        controllerByDateKey.set(ctrl.dateKey, ctrl);
      }

      const calendarEntries: CalendarDateEntry[] = dayControllers.map((c) => ({
        dateKey: c.dateKey,
        timestamp: c.timestamp,
        count: c.groupUrls.length,
        allExpired: c.allExpired,
        allDeleted: c.allDeleted,
      }));
      const hasValidCalendarDates = calendarEntries.some((entry) => entry.timestamp > 0);
      if (!hasValidCalendarDates) {
        btnDates.style.display = 'none';
      } else {
        btnDates.onclick = (e) => {
          e.stopPropagation();
          closeFiltersPopover();
          if (activeCalendarPopover?.mode === 'select') {
            closeActiveCalendar();
            return;
          }
          closeActiveCalendar();
          activeCalendarPopover = openDateCalendarPopover({
            mode: 'select',
            anchor: btnFilters,
            entries: calendarEntries,
            isMobile,
            onJumpToDate: (pickedDateKey) => {
              activeCalendarPopover = null;
              jumpToDate(pickedDateKey);
            },
            getSelectionState: (dateKey) =>
              controllerByDateKey.get(dateKey)?.getSelectionState() || 'none',
            onSelectDate: (pickedDateKey) => {
              controllerByDateKey.get(pickedDateKey)?.toggleSelection();
            },
            onClose: () => {
              activeCalendarPopover = null;
            },
          });
        };
      }

      sectionSyncCallbacks.push(syncVisibleRows);
      sectionEvictCallbacks.push(evictFarRows);
      sectionInvalidateLayoutCallbacks.push(invalidateLayout);

      section.appendChild(groupsContainer);
      return section;
    };

    const contentNew = createSectionWithGrid(newStickers, t('noNewStickers'));
    const contentOld = createSectionWithGrid(oldStickers, t('noOldStickers'));
    contentOld.style.display = 'none';

    const setActiveTab = (isNew: boolean) => {
      closeActiveCalendar();
      cancelFastScrollTimer();
      cancelEvictTimer();
      tabNew.style.color = isNew ? '#fe2c55' : '#888';
      tabNew.style.borderBottom = isNew ? '2px solid #fe2c55' : '2px solid transparent';

      tabOld.style.color = !isNew ? '#fe2c55' : '#888';
      tabOld.style.borderBottom = !isNew ? '2px solid #fe2c55' : '2px solid transparent';

      contentNew.style.display = isNew ? 'flex' : 'none';
      contentOld.style.display = !isNew ? 'flex' : 'none';
      scrollContainer.scrollTop = 0;
      lastScrollTop = 0;
      for (const fn of sectionInvalidateLayoutCallbacks) {
        fn();
      }
      scheduleSectionSync();
    };

    tabNew.onclick = () => setActiveTab(true);
    tabOld.onclick = () => setActiveTab(false);

    setActiveTab(true);

    scrollContainer.appendChild(contentNew);
    scrollContainer.appendChild(contentOld);
    modal.appendChild(scrollContainer);

    const selectedFormatConfig: DownloadFormatConfig = getDefaultDownloadFormatConfig();

    const downloadBtnsRow = document.createElement('div');
    downloadBtnsRow.style.display = 'flex';
    downloadBtnsRow.style.flexDirection = 'row';
    downloadBtnsRow.style.alignItems = 'center';
    downloadBtnsRow.style.gap = isMobile ? s(10) : '12px';
    downloadBtnsRow.style.marginTop = isMobile ? s(10) : '10px';
    downloadBtnsRow.style.width = '100%';

    if (isMobile) {
      const btnDownloadMobile = document.createElement('button');
      btnDownloadMobile.style.width = '100%';
      btnDownloadMobile.style.padding = s(12);
      btnDownloadMobile.style.borderRadius = s(10);
      btnDownloadMobile.style.setProperty('background-color', '#FE004F', 'important');
      btnDownloadMobile.style.setProperty('background', '#FE004F', 'important');
      btnDownloadMobile.style.setProperty('color', '#ffffff', 'important');
      btnDownloadMobile.style.border = 'none';
      btnDownloadMobile.style.fontWeight = 'bold';
      btnDownloadMobile.style.fontSize = s(15);
      btnDownloadMobile.style.cursor = 'pointer';
      btnDownloadMobile.style.display = 'flex';
      btnDownloadMobile.style.alignItems = 'center';
      btnDownloadMobile.style.justifyContent = 'center';
      btnDownloadMobile.style.gap = '8px';
      btnDownloadMobile.style.boxShadow = 'none';
      btnDownloadMobile.style.transition = 'background-color 0.2s, transform 0.15s';

      const updateMobileDownloadBtn = () => {
        const count = selectedUrls.size;
        setButtonIconAndLabel(
          btnDownloadMobile,
          SVG_DOWNLOAD_MODAL,
          t('downloadSelectedBtn', { count })
        );
        const isDisabled = count === 0;
        btnDownloadMobile.disabled = isDisabled;
        btnDownloadMobile.style.opacity = isDisabled ? '0.4' : '1';
        btnDownloadMobile.style.cursor = isDisabled ? 'not-allowed' : 'pointer';
      };

      updateMobileDownloadBtn();

      btnDownloadMobile.onclick = () => {
        if (selectedUrls.size === 0) return;
        showMobileDownloadOptionsBottomSheet(
          selectedUrls.size,
          selectedFormatConfig,
          (action, formatConfig) => {
            closeModal({ action, urls: Array.from(selectedUrls), formatConfig });
          }
        );
      };

      const origUpdateActionButtons = updateActionButtons;
      updateActionButtons = () => {
        origUpdateActionButtons();
        updateMobileDownloadBtn();
      };

      downloadBtnsRow.appendChild(btnDownloadMobile);
    } else {
      // Compact 1-row format bar on Desktop (Images: Original/PNG/JPG · Animated: Original/GIF)
      const formatBar = document.createElement('div');
      formatBar.className = 'tt-desktop-format-bar';
      formatBar.style.display = 'flex';
      formatBar.style.flexWrap = 'wrap';
      formatBar.style.alignItems = 'center';
      formatBar.style.justifyContent = 'space-between';
      formatBar.style.gap = '10px 16px';
      formatBar.style.padding = '8px 12px';
      formatBar.style.borderRadius = '8px';
      formatBar.style.backgroundColor = 'rgba(255, 255, 255, 0.04)';
      formatBar.style.border = '1px solid rgba(255, 255, 255, 0.08)';
      formatBar.style.marginTop = '4px';

      const createSegmentedGroup = <T extends string>(
        groupKind: 'static' | 'animated',
        labelText: string,
        options: { value: T; label: string }[],
        initialValue: T,
        onChange: (next: T) => void
      ) => {
        const wrap = document.createElement('div');
        wrap.style.display = 'inline-flex';
        wrap.style.alignItems = 'center';
        wrap.style.gap = '8px';

        const label = document.createElement('span');
        label.textContent = `${labelText}:`;
        label.style.fontSize = '12px';
        label.style.fontWeight = '600';
        label.style.color = '#bbbbbb';
        label.style.whiteSpace = 'nowrap';

        const pills = document.createElement('div');
        pills.style.display = 'inline-flex';
        pills.style.alignItems = 'center';
        pills.style.gap = '3px';
        pills.style.backgroundColor = 'rgba(0, 0, 0, 0.35)';
        pills.style.padding = '3px';
        pills.style.borderRadius = '7px';

        let activeVal = initialValue;
        const buttons: { value: T; btn: HTMLButtonElement }[] = [];

        const refresh = () => {
          for (const item of buttons) {
            const active = item.value === activeVal;
            item.btn.dataset.active = String(active);
            item.btn.style.backgroundColor = active ? '#fe2c55' : 'transparent';
            item.btn.style.color = active ? '#ffffff' : '#bbbbbb';
            item.btn.style.fontWeight = active ? '700' : '500';
          }
        };

        for (const opt of options) {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'tt-format-pill';
          btn.dataset.formatGroup = groupKind;
          btn.dataset.formatValue = opt.value;
          btn.textContent = opt.label;
          btn.style.border = 'none';
          btn.style.borderRadius = '5px';
          btn.style.padding = '4px 10px';
          btn.style.fontSize = '12px';
          btn.style.cursor = 'pointer';
          btn.style.whiteSpace = 'nowrap';
          btn.style.transition = 'background-color 0.14s, color 0.14s';
          btn.onclick = () => {
            activeVal = opt.value;
            onChange(opt.value);
            refresh();
          };
          buttons.push({ value: opt.value, btn });
          pills.appendChild(btn);
        }

        refresh();
        wrap.appendChild(label);
        wrap.appendChild(pills);
        return wrap;
      };

      formatBar.appendChild(
        createSegmentedGroup<StaticFormat>(
          'static',
          t('formatStaticShort'),
          [
            { value: 'original', label: t('formatWebp') },
            { value: 'png', label: t('formatPng') },
            { value: 'jpeg', label: t('formatJpg') },
          ],
          selectedFormatConfig.staticFormat,
          (val) => {
            selectedFormatConfig.staticFormat = val;
          }
        )
      );

      const mp4Supported = isMp4EncodingSupportedSync();
      if (!mp4Supported && selectedFormatConfig.animatedFormat === 'mp4') {
        selectedFormatConfig.animatedFormat = 'original';
      }
      const animatedFormatOptions: { value: AnimatedFormat; label: string }[] = [
        { value: 'original', label: t('formatWebp') },
        { value: 'gif', label: t('formatGif') },
        ...(mp4Supported ? [{ value: 'mp4' as const, label: t('formatMp4') }] : []),
      ];

      formatBar.appendChild(
        createSegmentedGroup<AnimatedFormat>(
          'animated',
          t('formatAnimatedShort'),
          animatedFormatOptions,
          selectedFormatConfig.animatedFormat,
          (val) => {
            selectedFormatConfig.animatedFormat = val;
          }
        )
      );

      modal.appendChild(formatBar);

      btnSeq.style.padding = '11px 18px';
      btnSeq.style.borderRadius = '8px';
      btnSeq.style.border = '1.5px solid #fe2c55';
      btnSeq.style.backgroundColor = 'transparent';
      btnSeq.style.color = '#fe2c55';
      btnSeq.style.cursor = 'pointer';
      btnSeq.style.fontWeight = 'bold';
      btnSeq.style.fontSize = '14px';
      btnSeq.style.flex = '1';
      btnSeq.style.transition = 'background-color 0.2s, transform 0.2s';
      btnSeq.title = t('downloadSeqTooltip');

      btnSeq.addEventListener('mouseenter', () => {
        if (!btnSeq.disabled) {
          btnSeq.style.backgroundColor = 'rgba(254, 44, 85, 0.12)';
          btnSeq.style.transform = 'scale(1.02)';
        }
      });
      btnSeq.addEventListener('mouseleave', () => {
        btnSeq.style.backgroundColor = 'transparent';
        btnSeq.style.transform = 'scale(1)';
      });

      btnZip.style.padding = '11px 18px';
      btnZip.style.borderRadius = '8px';
      btnZip.style.border = '1.5px solid #fe2c55';
      btnZip.style.backgroundColor = '#fe2c55';
      btnZip.style.color = '#ffffff';
      btnZip.style.cursor = 'pointer';
      btnZip.style.fontWeight = 'bold';
      btnZip.style.fontSize = '14px';
      btnZip.style.flex = '1';
      btnZip.style.transition = 'filter 0.2s, transform 0.2s';
      btnZip.title = t('downloadZipTooltip');

      btnZip.addEventListener('mouseenter', () => {
        if (!btnZip.disabled) {
          btnZip.style.filter = 'brightness(1.1)';
          btnZip.style.transform = 'scale(1.02)';
        }
      });
      btnZip.addEventListener('mouseleave', () => {
        btnZip.style.filter = 'none';
        btnZip.style.transform = 'scale(1)';
      });

      updateActionButtons();

      btnSeq.onclick = () => {
        if (selectedUrls.size === 0) return;
        closeModal({
          action: 'seq',
          urls: Array.from(selectedUrls),
          formatConfig: { ...selectedFormatConfig },
        });
      };

      btnZip.onclick = () => {
        if (selectedUrls.size === 0) return;
        closeModal({
          action: 'zip',
          urls: Array.from(selectedUrls),
          formatConfig: { ...selectedFormatConfig },
        });
      };

      downloadBtnsRow.appendChild(btnSeq);
      downloadBtnsRow.appendChild(btnZip);
    }

    modal.appendChild(downloadBtnsRow);

    overlay.appendChild(modal);
    document.body.appendChild(overlay);
    // Run initial window sync synchronously so visible stickers mount immediately on open
    for (const fn of sectionSyncCallbacks) {
      fn();
    }
    scheduleSectionSync();
  });
};
