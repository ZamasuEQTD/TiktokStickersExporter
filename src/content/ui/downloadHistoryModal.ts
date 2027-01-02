import { isMp4EncodingSupportedSync } from '../converter';
import {
  formatDateToCalendarString,
  getDisplayDateTitle,
  parseDateToTimestamp,
} from '../dates';
import { createResponsiveScaler, isMobileDevice } from '../device';
import {
  getDownloadHistory,
  getHistoryBlob,
  getHistoryBlobsBatch,
  hasHistoryBlobSync,
  removeDownloadHistoryItems,
} from '../downloadHistory';
import { getLang, t } from '../i18n';
import { openStoreReviewPage } from '../reviewPrompt';
import { ELEMENT_IDS } from '../selectors';
import {
  getCachedSticker,
  getCachedStickerAnimatedSync,
  getCachedStickersBatch,
  isStickerCachedSync,
} from '../stickerCache';
import {
  getDefaultDownloadFormatConfig,
  getStickerId,
  isStickerUrlExpired,
} from '../storage';
import { ensureModalAnimationsStyle } from '../styles';
import type {
  AnimatedFormat,
  CustomConfirmResult,
  DownloadFormatConfig,
  DownloadHistoryRecord,
  StaticFormat,
} from '../types';
import { createDayCarouselBar } from './dayCarouselBar';
import {
  createDesktopDayPillsBar,
  type DesktopDayPillEntry,
} from './desktopDayPillsBar';
import {
  openDateCalendarPopover,
  type CalendarDateEntry,
  type DateCalendarPopoverHandle,
  type DaySelectionState,
} from './dateCalendarPopover';
import { showVideoClipperModal } from './videoClipperModal';
import {
  createSvgElement,
  setButtonIconAndLabel,
  setElementSvg,
  SVG_CALENDAR,
  SVG_EDIT_PENCIL,
  SVG_CALENDAR_CHECK,
  SVG_CHEVRON_ACCORDION,
  SVG_DAY_CHECK,
  SVG_DOWNLOAD_MODAL,
  SVG_EXPIRED_BADGE,
  SVG_FILTER,
  SVG_GEAR,
  SVG_STAR,
  SVG_STICKY_GRID_SM,
  SVG_TRASH_BTN,
  SVG_ZIP_MODAL,
} from './icons';
import { showMobileDownloadOptionsBottomSheet } from './mobileDownloadSheet';
import { applyFixedViewportOverlay, createCloseButton } from './primitives';
import { setSidebarHistoryButtonActive } from './sidebarHistoryButton';

export interface DownloadHistoryModalCallbacks {
  onHistoryChanged?: () => void;
  onOpenSettings?: () => void;
}

interface HistoryCellSlot {
  container: HTMLDivElement;
  record: DownloadHistoryRecord;
  checkBadge: HTMLSpanElement | null;
  media: HTMLImageElement | HTMLVideoElement | null;
  objectUrl: string | null;
  mountGen: number;
}

interface HistoryDayController {
  dateKey: string;
  timestamp: number;
  records: DownloadHistoryRecord[];
  groupBlock: HTMLDivElement;
  dateHeader: HTMLDivElement;
  chevronEl: HTMLSpanElement;
  titleWrapper: HTMLDivElement;
  grid: HTMLDivElement;
  gridWrapper: HTMLDivElement;
  isExpanded: boolean;
  slots: HistoryCellSlot[];
  gridTop: number;
  gridBottom: number;
  cols: number;
  rowPitch: number;
  rowCount: number;
  mountedImgCount: number;
  allUnavailable: boolean;
  toggleSelection: () => void;
  getSelectionState: () => DaySelectionState;
  updateDayToggle: () => void;
}

type HistoryFilterValue = 'all' | 'clip' | 'comment' | 'other' | `chat:${string}`;
type MediaTypeFilter = 'all' | 'static' | 'animated';

let activeCloseHistoryModal: (() => void) | null = null;

export const closeDownloadHistoryModal = (): void => {
  activeCloseHistoryModal?.();
};

const isRecordAnimated = (rec: DownloadHistoryRecord): boolean => {
  if (typeof rec.isAnimated === 'boolean') return rec.isAnimated;
  const fmt = (rec.lastFormat || '').toLowerCase();
  if (rec.mediaKind === 'clip' || fmt === 'mp4' || fmt === 'webm' || fmt === 'gif') {
    return true;
  }
  if (fmt === 'png' || fmt === 'jpg' || fmt === 'jpeg') {
    return false;
  }
  return getCachedStickerAnimatedSync(rec.id) === true;
};

const recordMatchesMediaType = (rec: DownloadHistoryRecord, filter: MediaTypeFilter): boolean => {
  if (filter === 'all') return true;
  const anim = isRecordAnimated(rec);
  return filter === 'animated' ? anim : !anim;
};

const isVideoClipRecord = (rec: DownloadHistoryRecord): boolean => {
  const isClip = rec.mediaKind === 'clip' || rec.id.startsWith('clip:');
  return isClip && (rec.lastFormat === 'mp4' || rec.lastFormat === 'webm');
};

const hasLocalBlobSync = (id: string): boolean => {
  return hasHistoryBlobSync(id) || isStickerCachedSync(id);
};

const getRecordDateKey = (rec: DownloadHistoryRecord): string => {
  if (!rec.downloadedAt || rec.downloadedAt <= 0) {
    return t('otherDates');
  }
  return formatDateToCalendarString(new Date(rec.downloadedAt), getLang());
};

const formatChatDisplayLabel = (convId: string, label?: string): string => {
  if (label && label.trim()) return label.trim();
  return convId.startsWith('@') ? convId : `@${convId}`;
};

const recordMatchesFilter = (rec: DownloadHistoryRecord, filter: HistoryFilterValue): boolean => {
  if (filter === 'all') return true;
  if (filter === 'clip') return rec.source === 'clip' || rec.mediaKind === 'clip';
  if (filter === 'comment') return rec.source === 'comment';
  if (filter === 'other') {
    return (
      rec.source === 'other' ||
      (rec.source === 'chat' && !rec.conversationId && (!rec.conversationIds || rec.conversationIds.length === 0))
    );
  }
  if (filter.startsWith('chat:')) {
    if (rec.source === 'clip' || rec.mediaKind === 'clip') return false;
    const targetConvId = filter.slice(5);
    if (rec.conversationId === targetConvId) return true;
    if (Array.isArray(rec.conversationIds) && rec.conversationIds.includes(targetConvId)) {
      return true;
    }
    return false;
  }
  return true;
};

const buildRecordTooltip = (rec: DownloadHistoryRecord, isUnavailable: boolean): string => {
  if (isUnavailable) return t('historyUnavailableTooltip');
  const parts: string[] = [];
  if (rec.source === 'clip' || rec.mediaKind === 'clip') {
    parts.push(t('historyFilterClips', { count: 1 }).replace(/\s*\(\d+\)\s*$/, ''));
    if (rec.conversationLabel || rec.conversationId) {
      parts.push(formatChatDisplayLabel(rec.conversationId || '', rec.conversationLabel));
    }
  } else if (rec.source === 'comment') {
    parts.push(t('historyFilterComments', { count: 1 }).replace(/\s*\(\d+\)\s*$/, ''));
  } else if (rec.conversationId) {
    parts.push(formatChatDisplayLabel(rec.conversationId, rec.conversationLabel));
  }
  if (rec.lastFormat) {
    parts.push(rec.lastFormat.toUpperCase());
  }
  if (rec.downloadCount > 1) {
    parts.push(`${rec.downloadCount}×`);
  }
  return parts.join(' · ');
};

export const showDownloadHistoryModal = async (
  callbacks: DownloadHistoryModalCallbacks = {}
): Promise<CustomConfirmResult | null> => {
  // Toggle closed if already open
  if (document.getElementById(ELEMENT_IDS.historyModalOverlay)) {
    closeDownloadHistoryModal();
    return null;
  }

  let allRecords = await getDownloadHistory();

  return new Promise((resolve) => {
    const isMobile = isMobileDevice();
    const s = createResponsiveScaler(isMobile);
    const overscanScreens = 0;
    const keepEvictScreens = 2;
    const evictSettleDelayMs = 450;
    const fastScrollHydrateDelayMs = 60;
    ensureModalAnimationsStyle();

    const nowMs = Date.now();
    const unavailableIds = new Set<string>();
    const recomputeUnavailable = (records: DownloadHistoryRecord[]) => {
      unavailableIds.clear();
      for (const rec of records) {
        if (hasLocalBlobSync(rec.id)) continue;
        const isClip = rec.mediaKind === 'clip' || rec.id.startsWith('clip:');
        if (isClip || isStickerUrlExpired(rec.url, nowMs)) {
          unavailableIds.add(rec.id);
        }
      }
    };
    recomputeUnavailable(allRecords);

    let activeFilter: HistoryFilterValue = 'all';
    let mediaTypeFilter: MediaTypeFilter = 'all';
    let multiSourceMode = false;
    const multiSelectedSources = new Set<HistoryFilterValue>();
    const selectedIds = new Set<string>();
    const idSlotMap = new Map<string, HistoryCellSlot>();
    let dayControllers: HistoryDayController[] = [];
    let layoutValid = false;
    let cachedViewHeight = 0;
    let lastScrollTop = 0;
    let isModalClosed = false;
    let activeCalendarPopover: DateCalendarPopoverHandle | null = null;
    let fastScrollTimer: ReturnType<typeof setTimeout> | null = null;
    let evictTimer: ReturnType<typeof setTimeout> | null = null;
    let scrollRafPending = false;
    let resizeObserver: ResizeObserver | null = null;

    const revokeSlotObjectUrl = (slot: HistoryCellSlot) => {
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

    const releaseAllSlots = () => {
      for (const slot of idSlotMap.values()) {
        slot.mountGen++;
        if (slot.media && slot.media.tagName === 'VIDEO') {
          try {
            (slot.media as HTMLVideoElement).pause();
            (slot.media as HTMLVideoElement).src = '';
          } catch {
            // Ignore
          }
        }
        revokeSlotObjectUrl(slot);
      }
      idSlotMap.clear();
      dayControllers = [];
    };

    const closeModal = (result: CustomConfirmResult | null) => {
      if (isModalClosed) return;
      isModalClosed = true;
      activeCloseHistoryModal = null;
      setSidebarHistoryButtonActive(false);
      closeActiveCalendar();
      cancelFastScrollTimer();
      cancelEvictTimer();
      if (resizeObserver) {
        resizeObserver.disconnect();
        resizeObserver = null;
      }
      scrollContainer.removeEventListener('scroll', handleContainerScroll);
      document.removeEventListener('keydown', handleKeyDown);
      releaseAllSlots();
      if (overlay.parentElement) {
        overlay.parentElement.removeChild(overlay);
      }
      resolve(result);
    };

    activeCloseHistoryModal = () => closeModal(null);
    setSidebarHistoryButtonActive(true);

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        closeModal(null);
      }
    };
    document.addEventListener('keydown', handleKeyDown);

    const overlay = document.createElement('div');
    overlay.id = ELEMENT_IDS.historyModalOverlay;
    overlay.dataset.ttExporterModal = 'true';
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
    modal.style.padding = isMobile ? s(18) : '0';
    modal.style.width = isMobile ? '92%' : 'min(960px, 94vw)';
    modal.style.maxWidth = isMobile ? s(460) : '980px';
    modal.style.height = isMobile ? 'auto' : 'min(660px, 86vh)';
    modal.style.height = isMobile ? '85%' : '86vh';
    modal.style.maxHeight = isMobile ? '85%' : '86vh';
    modal.style.boxSizing = 'border-box';
    modal.style.display = isMobile ? 'flex' : 'grid';
    if (isMobile) {
      modal.style.flexDirection = 'column';
    } else {
      modal.style.gridTemplateColumns = '248px minmax(0, 1fr)';
    }
    modal.style.overflow = 'hidden';
    modal.style.boxShadow = '0 10px 40px rgba(0, 0, 0, 0.6)';
    modal.style.color = 'white';
    modal.style.fontFamily = 'sans-serif';

    // Desktop 2-column Sticky Hub left sidebar (NO storage footer — kept in Settings)
    let hubNavList: HTMLDivElement | null = null;
    let multiSelectToggleBtn: HTMLButtonElement | null = null;
    let mainContainer: HTMLElement = modal;

    if (!isMobile) {
      const hubSidebar = document.createElement('aside');
      hubSidebar.dataset.ttHubSidebar = 'true';
      hubSidebar.style.backgroundColor = '#1b1b1b';
      hubSidebar.style.display = 'flex';
      hubSidebar.style.flexDirection = 'column';
      hubSidebar.style.padding = '20px 14px 16px';
      hubSidebar.style.gap = '16px';
      hubSidebar.style.minHeight = '0';
      hubSidebar.style.boxSizing = 'border-box';

      const sideHeader = document.createElement('div');
      sideHeader.style.display = 'flex';
      sideHeader.style.alignItems = 'center';
      sideHeader.style.justifyContent = 'space-between';
      sideHeader.style.gap = '8px';
      sideHeader.style.padding = '0 4px';

      const brandWrap = document.createElement('div');
      brandWrap.style.display = 'inline-flex';
      brandWrap.style.alignItems = 'center';
      brandWrap.style.gap = '8px';
      brandWrap.style.fontSize = '16px';
      brandWrap.style.fontWeight = '700';
      brandWrap.style.color = '#ffffff';
      const brandIcon = document.createElement('span');
      brandIcon.style.display = 'inline-flex';
      brandIcon.style.color = '#fe2c55';
      setElementSvg(brandIcon, SVG_STICKY_GRID_SM);
      const brandText = document.createElement('span');
      brandText.textContent = 'Sticky';
      brandWrap.appendChild(brandIcon);
      brandWrap.appendChild(brandText);

      multiSelectToggleBtn = document.createElement('button');
      multiSelectToggleBtn.type = 'button';
      multiSelectToggleBtn.dataset.role = 'multi-source-toggle';
      multiSelectToggleBtn.textContent = t('hubSelectSources');
      multiSelectToggleBtn.style.height = '28px';
      multiSelectToggleBtn.style.padding = '0 10px';
      multiSelectToggleBtn.style.borderRadius = '8px';
      multiSelectToggleBtn.style.border = 'none';
      multiSelectToggleBtn.style.backgroundColor = 'rgba(255, 255, 255, 0.08)';
      multiSelectToggleBtn.style.color = 'rgba(255, 255, 255, 0.9)';
      multiSelectToggleBtn.style.fontSize = '12px';
      multiSelectToggleBtn.style.fontWeight = '600';
      multiSelectToggleBtn.style.cursor = 'pointer';
      multiSelectToggleBtn.style.userSelect = 'none';
      multiSelectToggleBtn.style.transition = 'background-color 0.15s ease';
      multiSelectToggleBtn.addEventListener('mouseenter', () => {
        if (!multiSourceMode && multiSelectToggleBtn) {
          multiSelectToggleBtn.style.backgroundColor = 'rgba(255, 255, 255, 0.15)';
        }
      });
      multiSelectToggleBtn.addEventListener('mouseleave', () => {
        if (!multiSourceMode && multiSelectToggleBtn) {
          multiSelectToggleBtn.style.backgroundColor = 'rgba(255, 255, 255, 0.08)';
        }
      });
      multiSelectToggleBtn.onclick = () => {
        multiSourceMode = !multiSourceMode;
        if (!multiSourceMode) {
          multiSelectedSources.clear();
        }
        if (multiSelectToggleBtn) {
          multiSelectToggleBtn.style.backgroundColor = multiSourceMode
            ? '#fe2c55'
            : 'rgba(255, 255, 255, 0.08)';
          multiSelectToggleBtn.style.color = '#ffffff';
        }
        rebuildFilterOptions();
        renderFilteredGrid();
      };

      const sideHeaderActions = document.createElement('div');
      sideHeaderActions.style.display = 'inline-flex';
      sideHeaderActions.style.alignItems = 'center';
      sideHeaderActions.style.gap = '6px';

      sideHeaderActions.appendChild(multiSelectToggleBtn);

      sideHeader.appendChild(brandWrap);
      sideHeader.appendChild(sideHeaderActions);
      hubSidebar.appendChild(sideHeader);

      hubNavList = document.createElement('div');
      hubNavList.dataset.ttHubNavList = 'true';
      hubNavList.style.display = 'flex';
      hubNavList.style.flexDirection = 'column';
      hubNavList.style.gap = '3px';
      hubNavList.style.overflowY = 'auto';
      hubNavList.style.flex = '1';
      hubNavList.style.minHeight = '0';
      hubSidebar.appendChild(hubNavList);

      // Pinned bottom sidebar footer: [★ Rate] [⚙ Settings]
      const sideFooter = document.createElement('div');
      sideFooter.style.display = 'flex';
      sideFooter.style.alignItems = 'center';
      sideFooter.style.gap = '6px';
      sideFooter.style.paddingTop = '8px';
      sideFooter.style.flexShrink = '0';

      const createFooterBtn = (
        svgMarkup: string,
        label: string,
        isRate: boolean,
        onClick: () => void
      ): HTMLButtonElement => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.title = label;
        btn.setAttribute('aria-label', label);
        btn.style.flex = '1';
        btn.style.height = '34px';
        btn.style.padding = '0 10px';
        btn.style.borderRadius = '8px';
        btn.style.border = 'none';
        btn.style.backgroundColor = 'rgba(255, 255, 255, 0.06)';
        btn.style.color = 'rgba(255, 255, 255, 0.72)';
        btn.style.fontSize = '12px';
        btn.style.fontWeight = '600';
        btn.style.display = 'inline-flex';
        btn.style.alignItems = 'center';
        btn.style.justifyContent = 'center';
        btn.style.gap = '6px';
        btn.style.cursor = 'pointer';
        btn.style.userSelect = 'none';
        btn.style.whiteSpace = 'nowrap';
        btn.style.transition = 'background-color 0.15s ease, color 0.15s ease';
        const iconSpan = document.createElement('span');
        iconSpan.style.display = 'inline-flex';
        iconSpan.style.alignItems = 'center';
        setElementSvg(iconSpan, svgMarkup);
        const textSpan = document.createElement('span');
        textSpan.textContent = label;
        btn.appendChild(iconSpan);
        btn.appendChild(textSpan);
        btn.addEventListener('mouseenter', () => {
          btn.style.backgroundColor = isRate
            ? 'rgba(254, 44, 85, 0.16)'
            : 'rgba(255, 255, 255, 0.12)';
          btn.style.color = isRate ? '#fe2c55' : '#ffffff';
        });
        btn.addEventListener('mouseleave', () => {
          btn.style.backgroundColor = 'rgba(255, 255, 255, 0.06)';
          btn.style.color = 'rgba(255, 255, 255, 0.72)';
        });
        btn.onclick = onClick;
        return btn;
      };

      const rateFooterBtn = createFooterBtn(SVG_STAR, t('rateBtnShort'), true, () => {
        openStoreReviewPage();
      });
      rateFooterBtn.dataset.ttHubRateBtn = 'true';
      sideFooter.appendChild(rateFooterBtn);

      if (callbacks.onOpenSettings) {
        const settingsFooterBtn = createFooterBtn(SVG_GEAR, t('settings'), false, () => {
          closeModal(null);
          callbacks.onOpenSettings?.();
        });
        settingsFooterBtn.dataset.ttHubSettingsBtn = 'true';
        sideFooter.appendChild(settingsFooterBtn);
      }

      hubSidebar.appendChild(sideFooter);

      const hubMain = document.createElement('div');
      hubMain.style.display = 'flex';
      hubMain.style.flexDirection = 'column';
      hubMain.style.minWidth = '0';
      hubMain.style.minHeight = '0';
      hubMain.style.padding = '18px 22px';
      hubMain.style.boxSizing = 'border-box';

      modal.appendChild(hubSidebar);
      modal.appendChild(hubMain);
      mainContainer = hubMain;
    }

    // Header Row
    const modalHeaderRow = document.createElement('div');
    modalHeaderRow.className = 'tt-modal-header-row';
    modalHeaderRow.style.display = 'grid';
    modalHeaderRow.style.gridTemplateColumns = isMobile ? 'minmax(0, 1fr) auto' : '1fr auto 1fr';
    modalHeaderRow.style.alignItems = 'center';
    modalHeaderRow.style.gap = isMobile ? s(8) : '12px';
    modalHeaderRow.style.marginBottom = isMobile ? s(12) : '14px';

    const headerLeftSpacer = document.createElement('div');
    headerLeftSpacer.style.width = isMobile ? '0' : '34px';

    const headerTitleGroup = document.createElement('div');
    headerTitleGroup.style.display = 'inline-flex';
    headerTitleGroup.style.alignItems = 'center';
    headerTitleGroup.style.justifyContent = isMobile ? 'flex-start' : 'center';
    headerTitleGroup.style.gap = isMobile ? s(6) : '8px';
    headerTitleGroup.style.minWidth = '0';
    headerTitleGroup.style.maxWidth = '100%';
    headerTitleGroup.style.justifySelf = isMobile ? 'start' : 'center';

    const headerIconWrap = document.createElement('span');
    headerIconWrap.style.display = 'inline-flex';
    headerIconWrap.style.alignItems = 'center';
    headerIconWrap.style.justifyContent = 'center';
    headerIconWrap.style.color = '#fe2c55';
    headerIconWrap.style.flexShrink = '0';
    setElementSvg(headerIconWrap, SVG_STICKY_GRID_SM);

    const header = document.createElement('h2');
    header.innerText = t('downloadHistoryTitle');
    header.style.margin = '0';
    header.style.fontSize = isMobile ? s(16) : '20px';
    header.style.whiteSpace = 'nowrap';
    header.style.overflow = 'hidden';
    header.style.textOverflow = 'ellipsis';

    const totalCountPill = document.createElement('span');
    totalCountPill.className = 'tt-history-total-pill';
    totalCountPill.style.fontSize = isMobile ? s(12) : '12px';
    totalCountPill.style.fontWeight = '700';
    totalCountPill.style.color = '#e0e0e0';
    totalCountPill.style.backgroundColor = 'rgba(255, 255, 255, 0.1)';
    totalCountPill.style.padding = '2px 8px';
    totalCountPill.style.borderRadius = '12px';
    totalCountPill.style.flexShrink = '0';

    headerTitleGroup.appendChild(headerIconWrap);
    headerTitleGroup.appendChild(header);
    headerTitleGroup.appendChild(totalCountPill);

    const btnX = createCloseButton({
      title: t('close'),
      top: '0',
      right: '0',
      size: isMobile ? s(34) : '34px',
      onClick: () => closeModal(null),
    });
    btnX.style.position = 'static';
    btnX.style.justifySelf = 'end';

    if (!isMobile) {
      modalHeaderRow.appendChild(headerLeftSpacer);
    }
    modalHeaderRow.appendChild(headerTitleGroup);
    modalHeaderRow.appendChild(btnX);
    mainContainer.appendChild(modalHeaderRow);

    // Toolbar (Filter by chat/source + Calendar + Remove + Select all)
    const toolbar = document.createElement('div');
    toolbar.className = 'tt-history-toolbar';
    toolbar.style.display = 'flex';
    toolbar.style.flexWrap = 'wrap';
    toolbar.style.justifyContent = 'space-between';
    toolbar.style.alignItems = 'center';
    toolbar.style.gap = isMobile ? s(8) : '10px';
    toolbar.style.marginBottom = isMobile ? s(12) : '14px';
    toolbar.style.paddingBottom = isMobile ? s(10) : '10px';

    const leftControls = document.createElement('div');
    leftControls.style.display = 'flex';
    leftControls.style.alignItems = 'center';
    leftControls.style.gap = isMobile ? s(6) : '8px';
    leftControls.style.minWidth = '0';
    leftControls.style.flex = isMobile ? '1 1 auto' : '0 1 auto';

    const filterSelect = document.createElement('select');
    filterSelect.className = 'tt-history-filter-select';
    filterSelect.setAttribute('aria-label', t('downloadHistoryTitle'));
    if (!isMobile) {
      filterSelect.style.display = 'none';
    }
    filterSelect.style.padding = isMobile ? `${s(7)} ${s(10)}` : '6px 10px';
    filterSelect.style.height = isMobile ? s(36) : '32px';
    filterSelect.style.borderRadius = isMobile ? s(8) : '6px';
    filterSelect.style.backgroundColor = '#333333';
    filterSelect.style.color = '#ffffff';
    filterSelect.style.border = '1px solid rgba(255, 255, 255, 0.22)';
    filterSelect.style.fontSize = isMobile ? s(12) : '13px';
    filterSelect.style.fontWeight = '600';
    filterSelect.style.cursor = 'pointer';
    filterSelect.style.maxWidth = isMobile ? '185px' : '220px';
    filterSelect.style.textOverflow = 'ellipsis';
    filterSelect.style.boxSizing = 'border-box';

    const setCompactToolbarIcon = (btn: HTMLButtonElement, svgMarkup: string) => {
      setElementSvg(btn, svgMarkup);
      const svg = btn.querySelector('svg');
      if (svg) {
        svg.setAttribute('width', '16');
        svg.setAttribute('height', '16');
        svg.style.verticalAlign = '0';
        svg.style.display = 'block';
      }
    };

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
      btn.style.padding = iconOnly ? '0' : '6px 11px';
      btn.style.height = isMobile ? s(36) : '32px';
      if (iconOnly) {
        btn.style.width = isMobile ? s(36) : '32px';
        btn.style.flexShrink = '0';
      }
      btn.style.borderRadius = isMobile ? s(8) : '6px';
      btn.style.border = '1px solid rgba(255, 255, 255, 0.22)';
      btn.style.backgroundColor = 'rgba(255, 255, 255, 0.06)';
      btn.style.color = '#e6e6e6';
      btn.style.cursor = 'pointer';
      btn.style.fontSize = isMobile ? s(12) : '13px';
      btn.style.fontWeight = '600';
      btn.style.whiteSpace = 'nowrap';
      btn.style.transition = 'all 0.18s';
      btn.setAttribute('aria-label', label);
      btn.title = label;
      if (iconOnly) {
        setCompactToolbarIcon(btn, iconSvg);
      } else {
        setButtonIconAndLabel(btn, iconSvg, label);
      }
      btn.addEventListener('mouseenter', () => {
        if (btn.disabled) return;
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
      'tt-history-filters-btn',
      SVG_FILTER,
      t('filters') !== 'filters' ? t('filters') : 'Filters',
      isMobile
    );
    const btnDates = createToolbarBtn(
      'tt-history-calendar-select-btn',
      SVG_CALENDAR_CHECK,
      t('selectDates'),
      false
    );
    btnDates.style.width = '100%';

    leftControls.appendChild(filterSelect);
    leftControls.appendChild(btnFilters);

    const mediaFilterGroup = document.createElement('div');
    mediaFilterGroup.className = 'tt-media-type-filter';
    mediaFilterGroup.dataset.ttMediaTypeFilter = 'true';
    const mediaFilterDefs: Array<{ id: MediaTypeFilter; label: string }> = [
      { id: 'all', label: t('historyFilterAll', { count: 0 }).replace(/\s*\(\d+\)\s*$/, '') || 'All' },
      { id: 'static', label: t('filterMediaStatic') },
      { id: 'animated', label: t('clipModeAnimated') },
    ];
    const mediaFilterBtns: Partial<Record<MediaTypeFilter, HTMLButtonElement>> = {};
    const updateMediaFilterUI = () => {
      for (const def of mediaFilterDefs) {
        const b = mediaFilterBtns[def.id];
        if (!b) continue;
        const active = mediaTypeFilter === def.id;
        b.dataset.active = active ? 'true' : 'false';
        b.setAttribute('aria-pressed', active ? 'true' : 'false');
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
        updateMediaFilterUI();
        renderFilteredGrid();
      };
      mediaFilterBtns[def.id] = b;
      mediaFilterGroup.appendChild(b);
    }
    updateMediaFilterUI();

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
      pop.id = 'tt-history-filters-popover';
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

    if (!isMobile) {
      btnFilters.style.display = 'none';
      leftControls.appendChild(mediaFilterGroup);
    }

    const rightControls = document.createElement('div');
    rightControls.style.display = 'flex';
    rightControls.style.alignItems = 'center';
    rightControls.style.gap = isMobile ? s(6) : '8px';
    rightControls.style.marginLeft = 'auto';

    const btnRemoveSelected = createToolbarBtn(
      'tt-history-remove-btn',
      SVG_TRASH_BTN,
      t('historyRemoveSelected', { count: 0 }),
      true
    );
    btnRemoveSelected.style.display = 'none';

    const btnToggleAll = document.createElement('button');
    btnToggleAll.type = 'button';
    btnToggleAll.className = 'tt-history-toggle-all-btn';
    btnToggleAll.style.display = 'inline-flex';
    btnToggleAll.style.alignItems = 'center';
    btnToggleAll.style.justifyContent = 'center';
    btnToggleAll.style.padding = isMobile ? `0 ${s(11)}` : '0 12px';
    btnToggleAll.style.height = isMobile ? s(36) : '32px';
    btnToggleAll.style.borderRadius = isMobile ? s(8) : '6px';
    btnToggleAll.style.cursor = 'pointer';
    btnToggleAll.style.fontSize = isMobile ? s(12) : '13px';
    btnToggleAll.style.fontWeight = 'bold';
    btnToggleAll.style.whiteSpace = 'nowrap';
    btnToggleAll.style.transition = 'all 0.2s';

    rightControls.appendChild(btnRemoveSelected);
    rightControls.appendChild(btnToggleAll);

    toolbar.appendChild(leftControls);
    toolbar.appendChild(rightControls);
    mainContainer.appendChild(toolbar);

    // Scroll Container
    const scrollContainer = document.createElement('div');
    scrollContainer.className = 'tt-history-scroll-container';
    scrollContainer.style.overflowY = 'auto';
    scrollContainer.style.flexGrow = '1';
    scrollContainer.style.marginBottom = isMobile ? s(14) : '14px';
    scrollContainer.style.padding = isMobile ? `0 ${s(4)} 0 0` : '8px 18px 12px 10px';
    scrollContainer.style.scrollbarWidth = 'auto';
    scrollContainer.style.scrollbarColor = '#fe2c55 #333333';
    scrollContainer.style.display = 'flex';
    scrollContainer.style.flexDirection = 'column';
    let activeDayIndex = 0;
    let mountedDayCtrl: HistoryDayController | null = null;
    let activeGroupsContainer: HTMLDivElement | null = null;
    const carouselBar = createDayCarouselBar({
      isMobile,
      onSelectIndex: (idx) => setActiveDay(idx),
    });
    let calendarAnchorEl: HTMLElement = btnFilters;
    const desktopDayPillsBar = !isMobile
      ? createDesktopDayPillsBar({
          onSelectDay: (idx) => setActiveDay(idx),
          calendarTitle: t('calendarJump'),
          onOpenCalendar: (anchorEl) => {
            calendarAnchorEl = anchorEl;
            btnDates.click();
          },
        })
      : null;
    if (isMobile) {
      mainContainer.appendChild(carouselBar.element);
      carouselBar.attachSwipe(scrollContainer);
    } else if (desktopDayPillsBar) {
      mainContainer.appendChild(desktopDayPillsBar.element);
    }
    mainContainer.appendChild(scrollContainer);

    // Format bar & Download Footer
    const selectedFormatConfig: DownloadFormatConfig = getDefaultDownloadFormatConfig();
    const btnSeq = document.createElement('button');
    const btnZip = document.createElement('button');
    let btnDownloadMobile: HTMLButtonElement | null = null;
    const footerWrap = document.createElement('div');
    footerWrap.style.display = 'flex';
    footerWrap.style.flexDirection = 'column';

    const getSelectedRecords = (): DownloadHistoryRecord[] => {
      const result: DownloadHistoryRecord[] = [];
      for (const rec of allRecords) {
        if (selectedIds.has(rec.id) && !unavailableIds.has(rec.id)) {
          result.push(rec);
        }
      }
      return result;
    };

    const updateActionButtons = () => {
      const selectedCount = selectedIds.size;
      const downloadableCount = getSelectedRecords().length;

      if (selectedCount > 0) {
        btnRemoveSelected.style.display = 'inline-flex';
        const removeTitle = t('historyRemoveSelected', { count: selectedCount });
        btnRemoveSelected.title = removeTitle;
        btnRemoveSelected.setAttribute('aria-label', removeTitle);
      } else {
        btnRemoveSelected.style.display = 'none';
      }

      if (isMobile && btnDownloadMobile) {
        setButtonIconAndLabel(
          btnDownloadMobile,
          SVG_DOWNLOAD_MODAL,
          t('downloadSelectedBtn', { count: downloadableCount })
        );
        const isDisabled = downloadableCount === 0;
        btnDownloadMobile.disabled = isDisabled;
        btnDownloadMobile.style.opacity = isDisabled ? '0.4' : '1';
        btnDownloadMobile.style.cursor = isDisabled ? 'not-allowed' : 'pointer';
      } else {
        setButtonIconAndLabel(btnSeq, SVG_DOWNLOAD_MODAL, t('downloadSeqBtn', { count: downloadableCount }));
        setButtonIconAndLabel(btnZip, SVG_ZIP_MODAL, t('downloadZipBtn', { count: downloadableCount }));
        const isDisabled = downloadableCount === 0;
        btnSeq.disabled = isDisabled;
        btnZip.disabled = isDisabled;
        btnSeq.style.opacity = isDisabled ? '0.4' : '1';
        btnZip.style.opacity = isDisabled ? '0.4' : '1';
        btnSeq.style.cursor = isDisabled ? 'not-allowed' : 'pointer';
        btnZip.style.cursor = isDisabled ? 'not-allowed' : 'pointer';
      }
    };

    const applySlotVisualState = (slot: HistoryCellSlot) => {
      const { container, media, record, checkBadge } = slot;
      const isUnavailable = unavailableIds.has(record.id);

      if (isUnavailable) {
        container.style.opacity = '1';
        container.style.backgroundColor = '#1b1b1b';
        container.style.boxShadow = 'none';
        if (checkBadge) checkBadge.style.display = 'none';
        if (media) {
          const isLoaded = media.dataset.loaded === '1';
          media.style.opacity = isLoaded ? '0.32' : '0';
          media.style.transform = 'scale(0.94)';
          media.style.filter = 'grayscale(100%)';
        }
        return;
      }

      const isSelected = selectedIds.has(record.id);

      if (checkBadge) {
        checkBadge.style.display = 'none';
      }

      if (!media) {
        container.style.backgroundColor = '#1b1b1b';
        container.style.boxShadow = 'inset 0 0 0 1px rgba(255, 255, 255, 0.07)';
        container.style.opacity = isSelected ? '1' : '0.45';
        return;
      }

      const isLoaded = media.dataset.loaded === '1';
      container.style.opacity = '1';
      container.style.backgroundColor = isLoaded ? 'transparent' : '#1b1b1b';
      container.style.boxShadow = isLoaded
        ? 'none'
        : 'inset 0 0 0 1px rgba(255, 255, 255, 0.07)';

      // Match stickersModal.ts selection visuals: selected = full vivid color, unselected = dimmed & slightly scaled
      if (!isLoaded) {
        media.style.opacity = '0';
      } else if (isSelected) {
        media.style.opacity = '1';
        media.style.transform = 'scale(1)';
        media.style.filter = 'none';
      } else {
        media.style.opacity = '0.42';
        media.style.transform = 'scale(0.93)';
        media.style.filter = 'grayscale(65%)';
      }
    };

    const refreshAllVisibleSlotVisuals = () => {
      for (const slot of idSlotMap.values()) {
        applySlotVisualState(slot);
      }
    };

    const mountSlotMedia = (
      ctrl: HistoryDayController,
      slot: HistoryCellSlot,
      highPriority = false,
      deferSrcForLocal = false
    ) => {
      if (slot.media) return;
      const gen = ++slot.mountGen;

      if (isVideoClipRecord(slot.record)) {
        const video = document.createElement('video');
        video.muted = true;
        video.loop = true;
        video.playsInline = true;
        video.autoplay = true;
        video.preload = 'metadata';
        video.style.width = '100%';
        video.style.height = '100%';
        video.style.aspectRatio = '1/1';
        video.style.objectFit = 'cover';
        video.style.borderRadius = isMobile ? s(8) : '8px';
        video.style.backgroundColor = 'transparent';
        video.style.display = 'block';
        video.style.transition = 'opacity 0.16s ease, transform 0.2s, filter 0.2s';
        video.dataset.loaded = '0';

        slot.media = video;
        ctrl.mountedImgCount++;
        slot.container.prepend(video);
        applySlotVisualState(slot);

        video.onloadeddata = () => {
          if (slot.media !== video) return;
          video.dataset.loaded = '1';
          applySlotVisualState(slot);
          void video.play().catch(() => undefined);
        };
        return;
      }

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
      img.style.transition = 'transform 0.2s, filter 0.2s';
      img.dataset.loaded = '0';

      slot.media = img;
      ctrl.mountedImgCount++;
      slot.container.prepend(img);
      applySlotVisualState(slot);

      let decodeStarted = false;
      const revealLoaded = () => {
        if (slot.media !== img) return;
        img.dataset.loaded = '1';
        applySlotVisualState(slot);
        if (typeof requestAnimationFrame === 'function') {
          requestAnimationFrame(() => {
            if (slot.media === img) {
              img.style.transition = 'opacity 0.16s ease, transform 0.2s, filter 0.2s';
            }
          });
        }
      };

      const handleImgLoad = () => {
        if (decodeStarted || slot.media !== img) return;
        decodeStarted = true;
        if (typeof img.decode === 'function') {
          img.decode().then(revealLoaded, revealLoaded);
        } else {
          revealLoaded();
        }
      };

      img.onload = handleImgLoad;
      img.onerror = () => {
        if (slot.media !== img) return;
        if (
          !slot.objectUrl &&
          hasLocalBlobSync(slot.record.id) &&
          typeof window.URL?.createObjectURL === 'function'
        ) {
          void (async () => {
            const entry =
              (await getHistoryBlob(slot.record.id)) ?? (await getCachedSticker(slot.record.id));
            if (isModalClosed || slot.media !== img || slot.mountGen !== gen || !entry) return;
            const objUrl = window.URL.createObjectURL(entry.blob);
            slot.objectUrl = objUrl;
            img.src = objUrl;
          })();
          return;
        }
        img.dataset.loaded = '0';
        applySlotVisualState(slot);
      };

      if (!deferSrcForLocal && slot.record.url && !slot.record.url.startsWith('clip:')) {
        img.src = slot.record.url;
        if (img.complete && img.naturalWidth > 0) {
          handleImgLoad();
        }
      }
    };

    const hydrateLocalSlotsBatch = async (
      batch: Array<{ slot: HistoryCellSlot; gen: number }>
    ): Promise<void> => {
      if (batch.length === 0 || isModalClosed) return;
      const ids = batch.map((b) => b.slot.record.id);

      // 1. Check independent Download History blobs FIRST (works even when Chat Cache is OFF/cleared!)
      const historyBlobMap = await getHistoryBlobsBatch(ids);
      if (isModalClosed) return;

      // 2. Fallback to Chat Cache only for legacy entries not yet stored in History blobs
      const missingIds = ids.filter((id) => !historyBlobMap.has(id) && isStickerCachedSync(id));
      const cacheBlobMap =
        missingIds.length > 0 ? await getCachedStickersBatch(missingIds) : new Map();
      if (isModalClosed) return;

      for (const { slot, gen } of batch) {
        if (!slot.media || slot.mountGen !== gen) continue;
        const entry =
          historyBlobMap.get(slot.record.id) ??
          cacheBlobMap.get(getStickerId(slot.record.id));
        if (entry && typeof window.URL?.createObjectURL === 'function') {
          revokeSlotObjectUrl(slot);
          const objUrl = window.URL.createObjectURL(entry.blob);
          slot.objectUrl = objUrl;
          slot.media.src = objUrl;
        } else if (slot.media.tagName === 'IMG' && !slot.record.url.startsWith('clip:')) {
          slot.media.src = slot.record.url;
        }
      }
    };

    const unmountSlotMedia = (ctrl: HistoryDayController, slot: HistoryCellSlot) => {
      if (!slot.media) return;
      slot.mountGen++;
      if (slot.media.tagName === 'VIDEO') {
        const video = slot.media as HTMLVideoElement;
        video.onloadeddata = null;
        try {
          video.pause();
          video.src = '';
        } catch {
          // Ignore
        }
      } else {
        const img = slot.media as HTMLImageElement;
        img.onload = null;
        img.onerror = null;
      }
      slot.media.remove();
      slot.media = null;
      revokeSlotObjectUrl(slot);
      ctrl.mountedImgCount = Math.max(0, ctrl.mountedImgCount - 1);
      applySlotVisualState(slot);
    };

    const hasLayoutMetrics = () => scrollContainer.clientHeight > 0;

    const measureLayout = (): boolean => {
      if (!hasLayoutMetrics() || dayControllers.length === 0) {
        layoutValid = false;
        return false;
      }

      const containerRect = scrollContainer.getBoundingClientRect();
      const baseScrollTop = scrollContainer.scrollTop;
      cachedViewHeight = scrollContainer.clientHeight;
      const gapPx = isMobile ? Math.max(4, Math.round(parseFloat(s(8)) || 8)) : 12;

      let measuredCols = 0;
      let measuredPitch = 0;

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
        if (ctrl !== mountedDayCtrl || !ctrl.isExpanded || ctrl.slots.length === 0) {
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

    const syncVisibleRows = () => {
      if (dayControllers.length === 0) return;

      if (!hasLayoutMetrics()) {
        const headlessBatch: Array<{ slot: HistoryCellSlot; gen: number }> = [];
        const canObjUrl = typeof window.URL?.createObjectURL === 'function';
        for (const ctrl of dayControllers) {
          if (ctrl !== mountedDayCtrl || !ctrl.isExpanded) continue;
          for (const slot of ctrl.slots) {
            if (slot.media) continue;
            const useLocal = canObjUrl && hasLocalBlobSync(slot.record.id);
            mountSlotMedia(ctrl, slot, false, useLocal);
            if (useLocal) headlessBatch.push({ slot, gen: slot.mountGen });
          }
        }
        if (headlessBatch.length > 0) {
          void hydrateLocalSlotsBatch(headlessBatch);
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
      const localBatch: Array<{ slot: HistoryCellSlot; gen: number }> = [];

      for (const ctrl of dayControllers) {
        if (ctrl !== mountedDayCtrl || !ctrl.isExpanded || ctrl.rowCount === 0) continue;
        if (ctrl.gridBottom < hydrateTop) continue;
        if (ctrl.gridTop > hydrateBottom) break;

        const visStartRow = Math.max(0, Math.floor((viewTop - ctrl.gridTop) / ctrl.rowPitch));
        const visEndRow = Math.min(
          ctrl.rowCount - 1,
          Math.floor((viewBottom - ctrl.gridTop) / ctrl.rowPitch)
        );
        const visSlotStart = visStartRow * ctrl.cols;
        const visSlotEnd = Math.min(ctrl.slots.length - 1, (visEndRow + 1) * ctrl.cols - 1);
        for (let idx = visSlotStart; idx <= visSlotEnd; idx++) {
          const slot = ctrl.slots[idx];
          if (!slot.media) {
            const useLocal = canObjUrl && hasLocalBlobSync(slot.record.id);
            mountSlotMedia(ctrl, slot, true, useLocal);
            if (useLocal) localBatch.push({ slot, gen: slot.mountGen });
          }
        }
      }

      if (localBatch.length > 0) {
        void hydrateLocalSlotsBatch(localBatch);
      }
    };

    const evictFarRows = () => {
      if (!hasLayoutMetrics() || dayControllers.length === 0) return;
      if (!layoutValid && !measureLayout()) return;

      const viewTop = scrollContainer.scrollTop;
      const viewBottom = viewTop + cachedViewHeight;
      const keepMarginPx = keepEvictScreens * cachedViewHeight;
      const keepTop = viewTop - keepMarginPx;
      const keepBottom = viewBottom + keepMarginPx;

      for (const ctrl of dayControllers) {
        if (ctrl.mountedImgCount === 0) continue;
        if (!ctrl.isExpanded || ctrl.rowCount === 0) {
          for (const slot of ctrl.slots) unmountSlotMedia(ctrl, slot);
          continue;
        }
        if (ctrl.gridBottom < keepTop || ctrl.gridTop > keepBottom) {
          for (const slot of ctrl.slots) unmountSlotMedia(ctrl, slot);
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
              unmountSlotMedia(ctrl, ctrl.slots[idx]);
            }
          }
        }
      }
    };

    const scheduleSync = () => {
      if (scrollRafPending) return;
      scrollRafPending = true;
      const run = () => {
        scrollRafPending = false;
        syncVisibleRows();
      };
      if (typeof requestAnimationFrame === 'function') {
        requestAnimationFrame(run);
      } else {
        run();
      }
    };

    const scheduleEvictionAfterSettle = () => {
      cancelEvictTimer();
      evictTimer = setTimeout(() => {
        evictTimer = null;
        evictFarRows();
      }, evictSettleDelayMs);
    };

    const handleContainerScroll = () => {
      const currentTop = scrollContainer.scrollTop;
      const delta = currentTop - lastScrollTop;
      lastScrollTop = currentTop;

      scheduleEvictionAfterSettle();

      const fastDragThresholdPx = Math.max(300, Math.round(scrollContainer.clientHeight * 1.5));
      if (Math.abs(delta) >= fastDragThresholdPx) {
        cancelFastScrollTimer();
        fastScrollTimer = setTimeout(() => {
          fastScrollTimer = null;
          scheduleSync();
        }, fastScrollHydrateDelayMs);
      } else {
        cancelFastScrollTimer();
        scheduleSync();
      }
    };
    scrollContainer.addEventListener('scroll', handleContainerScroll, { passive: true });

    if (typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver(() => {
        layoutValid = false;
        scheduleSync();
      });
      resizeObserver.observe(scrollContainer);
    }

    const rebuildFilterOptions = () => {
      const chatStats = new Map<
        string,
        { convId: string; label?: string; count: number; latestAt: number }
      >();
      let clipCount = 0;
      let commentCount = 0;
      let otherCount = 0;

      for (const rec of allRecords) {
        if (rec.source === 'clip' || rec.mediaKind === 'clip') {
          clipCount++;
          continue;
        }
        if (rec.source === 'comment') {
          commentCount++;
          continue;
        }
        const convIds = new Set<string>();
        if (rec.conversationId) convIds.add(rec.conversationId);
        if (Array.isArray(rec.conversationIds)) {
          for (const cid of rec.conversationIds) {
            if (cid) convIds.add(cid);
          }
        }
        if (convIds.size === 0) {
          otherCount++;
          continue;
        }
        for (const cid of convIds) {
          const prev = chatStats.get(cid);
          const candidateLabel = cid === rec.conversationId ? rec.conversationLabel : undefined;
          if (!prev) {
            chatStats.set(cid, {
              convId: cid,
              label: candidateLabel,
              count: 1,
              latestAt: rec.downloadedAt || 0,
            });
          } else {
            prev.count++;
            if (!prev.label && candidateLabel) prev.label = candidateLabel;
            if ((rec.downloadedAt || 0) > prev.latestAt) {
              prev.latestAt = rec.downloadedAt || 0;
              if (candidateLabel) prev.label = candidateLabel;
            }
          }
        }
      }

      const options: Array<{ value: HistoryFilterValue; text: string }> = [
        { value: 'all', text: t('historyFilterAll', { count: allRecords.length }) },
      ];

      if (clipCount > 0) {
        options.push({
          value: 'clip',
          text: t('historyFilterClips', { count: clipCount }),
        });
      }

      if (commentCount > 0) {
        options.push({
          value: 'comment',
          text: t('historyFilterComments', { count: commentCount }),
        });
      }

      const sortedChats = Array.from(chatStats.values()).sort((a, b) => {
        if (b.latestAt !== a.latestAt) return b.latestAt - a.latestAt;
        return formatChatDisplayLabel(a.convId, a.label).localeCompare(
          formatChatDisplayLabel(b.convId, b.label)
        );
      });

      for (const chat of sortedChats) {
        options.push({
          value: `chat:${chat.convId}`,
          text: `${formatChatDisplayLabel(chat.convId, chat.label)} (${chat.count})`,
        });
      }

      if (otherCount > 0) {
        options.push({
          value: 'other',
          text: t('historyFilterOther', { count: otherCount }),
        });
      }

      const hasCurrentFilter = options.some((opt) => opt.value === activeFilter);
      if (!hasCurrentFilter) {
        activeFilter = 'all';
      }

      filterSelect.replaceChildren();
      for (const optData of options) {
        const opt = document.createElement('option');
        opt.value = optData.value;
        opt.textContent = optData.text;
        if (optData.value === activeFilter) opt.selected = true;
        filterSelect.appendChild(opt);
      }
      filterSelect.disabled = allRecords.length === 0;

      if (hubNavList) {
        hubNavList.replaceChildren();
        const addHubItem = (
          value: HistoryFilterValue,
          label: string,
          count: number,
          avatarInitial?: string
        ) => {
          const isChecked = multiSourceMode && multiSelectedSources.has(value);
          const isActive = !multiSourceMode && activeFilter === value;
          const itemBtn = document.createElement('button');
          itemBtn.type = 'button';
          itemBtn.dataset.hubFilter = value;
          itemBtn.style.border = 'none';
          itemBtn.style.borderRadius = '9px';
          itemBtn.style.padding = '8px 10px';
          itemBtn.style.display = 'flex';
          itemBtn.style.alignItems = 'center';
          itemBtn.style.gap = '9px';
          itemBtn.style.cursor = 'pointer';
          itemBtn.style.textAlign = 'left';
          itemBtn.style.width = '100%';
          itemBtn.style.boxSizing = 'border-box';
          itemBtn.style.backgroundColor =
            isActive || isChecked ? 'rgba(254, 44, 85, 0.18)' : 'transparent';
          itemBtn.style.color = isActive || isChecked ? '#ffffff' : 'rgba(255, 255, 255, 0.8)';
          itemBtn.style.transition = 'background-color 0.13s ease, color 0.13s ease';

          if (multiSourceMode && value !== 'all') {
            const box = document.createElement('span');
            box.style.width = '15px';
            box.style.height = '15px';
            box.style.borderRadius = '4px';
            box.style.border = isChecked
              ? '1.5px solid #fe2c55'
              : '1.5px solid rgba(255, 255, 255, 0.35)';
            box.style.backgroundColor = isChecked ? '#fe2c55' : 'transparent';
            box.style.display = 'inline-flex';
            box.style.alignItems = 'center';
            box.style.justifyContent = 'center';
            box.style.fontSize = '10px';
            box.style.fontWeight = '800';
            box.style.color = '#ffffff';
            box.style.flexShrink = '0';
            box.textContent = isChecked ? '✓' : '';
            itemBtn.appendChild(box);
          } else if (avatarInitial) {
            const av = document.createElement('span');
            av.textContent = avatarInitial.toUpperCase();
            av.style.width = '24px';
            av.style.height = '24px';
            av.style.borderRadius = '50%';
            av.style.background = 'linear-gradient(135deg, #25f4ee, #fe2c55)';
            av.style.color = '#ffffff';
            av.style.fontSize = '11px';
            av.style.fontWeight = '700';
            av.style.display = 'inline-flex';
            av.style.alignItems = 'center';
            av.style.justifyContent = 'center';
            av.style.flexShrink = '0';
            itemBtn.appendChild(av);
          }

          const nameEl = document.createElement('span');
          nameEl.textContent = label;
          nameEl.style.fontSize = '13px';
          nameEl.style.fontWeight = '600';
          nameEl.style.flex = '1';
          nameEl.style.minWidth = '0';
          nameEl.style.whiteSpace = 'nowrap';
          nameEl.style.overflow = 'hidden';
          nameEl.style.textOverflow = 'ellipsis';
          itemBtn.appendChild(nameEl);

          const countEl = document.createElement('span');
          countEl.textContent = String(count);
          countEl.style.fontSize = '11px';
          countEl.style.fontWeight = '700';
          countEl.style.padding = '2px 7px';
          countEl.style.borderRadius = '999px';
          countEl.style.backgroundColor =
            isActive || isChecked ? '#fe2c55' : 'rgba(255, 255, 255, 0.09)';
          countEl.style.color = isActive || isChecked ? '#ffffff' : 'rgba(255, 255, 255, 0.72)';
          countEl.style.flexShrink = '0';
          itemBtn.appendChild(countEl);

          itemBtn.onclick = () => {
            if (multiSourceMode && value !== 'all') {
              if (multiSelectedSources.has(value)) {
                multiSelectedSources.delete(value);
              } else {
                multiSelectedSources.add(value);
              }
              selectedIds.clear();
              for (const rec of allRecords) {
                if (unavailableIds.has(rec.id)) continue;
                for (const src of multiSelectedSources) {
                  if (recordMatchesFilter(rec, src)) {
                    selectedIds.add(rec.id);
                    break;
                  }
                }
              }
            } else {
              multiSourceMode = false;
              multiSelectedSources.clear();
              if (multiSelectToggleBtn) {
                multiSelectToggleBtn.style.backgroundColor = 'rgba(255, 255, 255, 0.05)';
                multiSelectToggleBtn.style.borderColor = 'rgba(255, 255, 255, 0.14)';
              }
              activeFilter = value;
              filterSelect.value = value;
            }
            rebuildFilterOptions();
            renderFilteredGrid();
          };
          hubNavList?.appendChild(itemBtn);
        };

        addHubItem(
          'all',
          t('historyFilterAll', { count: allRecords.length }).replace(/\s*\(\d+\)\s*$/, '') || 'All',
          allRecords.length
        );
        addHubItem('clip', t('hubFilterCreated'), clipCount);
        addHubItem('comment', 'Comments', commentCount);
        if (sortedChats.length > 0) {
          const chatsHeading = document.createElement('div');
          chatsHeading.textContent = `Chats (${sortedChats.length})`;
          chatsHeading.style.fontSize = '10.5px';
          chatsHeading.style.fontWeight = '700';
          chatsHeading.style.textTransform = 'uppercase';
          chatsHeading.style.letterSpacing = '0.06em';
          chatsHeading.style.color = 'rgba(255, 255, 255, 0.4)';
          chatsHeading.style.padding = '4px 8px 2px';
          hubNavList.appendChild(chatsHeading);

          for (const chat of sortedChats) {
            const label = formatChatDisplayLabel(chat.convId, chat.label);
            addHubItem(`chat:${chat.convId}`, label, chat.count, label.trim()[0] || 'C');
          }
        }
      }
    };

    let currentValidFilteredIds: string[] = [];

    const updateToggleAllButton = () => {
      if (currentValidFilteredIds.length === 0) {
        btnToggleAll.disabled = true;
        btnToggleAll.innerText = t('selectAll');
        btnToggleAll.style.border = 'none';
        btnToggleAll.style.color = '#777';
        btnToggleAll.style.backgroundColor = 'rgba(255, 255, 255, 0.06)';
        btnToggleAll.style.opacity = '0.35';
        btnToggleAll.style.cursor = 'not-allowed';
        return;
      }
      const allSelected = currentValidFilteredIds.every((id) => selectedIds.has(id));
      btnToggleAll.disabled = false;
      btnToggleAll.style.opacity = '1';
      btnToggleAll.style.cursor = 'pointer';
      btnToggleAll.innerText = allSelected ? t('cancelSelection') : t('selectAll');
      btnToggleAll.style.border = 'none';
      btnToggleAll.style.borderRadius = isMobile ? s(8) : '8px';
      btnToggleAll.style.color = allSelected ? '#fe2c55' : '#ffffff';
      btnToggleAll.style.backgroundColor = allSelected
        ? 'rgba(254, 44, 85, 0.15)'
        : 'rgba(255, 255, 255, 0.08)';
      if (!isMobile && dayControllers.length > 0) {
        desktopDayPillsBar?.update(buildDesktopDayPills(), activeDayIndex);
      }
    };

    const buildDesktopDayPills = (): DesktopDayPillEntry[] =>
      dayControllers.map((c) => {
        const ts = parseDateToTimestamp(c.dateKey);
        const monthLabel =
          ts > 0 ? new Date(ts).toLocaleDateString(getLang(), { month: 'short' }).replace('.', '') : '';
        return {
          dateKey: c.dateKey,
          label: getDisplayDateTitle(c.dateKey, getLang()),
          monthLabel,
          hasSelection: c.getSelectionState() !== 'none',
        };
      });

    const setActiveDay = (nextIdx: number, highlight = false) => {
      if (dayControllers.length === 0) {
        if (mountedDayCtrl) {
          for (const slot of mountedDayCtrl.slots) unmountSlotMedia(mountedDayCtrl, slot);
          mountedDayCtrl = null;
        }
        activeGroupsContainer?.replaceChildren();
        carouselBar.update([], 0);
        desktopDayPillsBar?.update([], 0);
        return;
      }
      const clamped = Math.max(0, Math.min(nextIdx, dayControllers.length - 1));
      const targetCtrl = dayControllers[clamped];
      if (mountedDayCtrl && mountedDayCtrl !== targetCtrl) {
        for (const slot of mountedDayCtrl.slots) unmountSlotMedia(mountedDayCtrl, slot);
      }
      activeDayIndex = clamped;
      mountedDayCtrl = targetCtrl;
      if (!targetCtrl.isExpanded) {
        targetCtrl.isExpanded = true;
        targetCtrl.chevronEl.dataset.expanded = 'true';
        targetCtrl.titleWrapper.setAttribute('aria-expanded', 'true');
        targetCtrl.gridWrapper.style.display = 'block';
      }
      activeGroupsContainer?.replaceChildren(targetCtrl.groupBlock);
      scrollContainer.scrollTop = 0;
      lastScrollTop = 0;
      if (isMobile) {
        carouselBar.update(
          dayControllers.map((c) => ({
            dateKey: c.dateKey,
            label: getDisplayDateTitle(c.dateKey, getLang()),
          })),
          activeDayIndex
        );
      } else {
        desktopDayPillsBar?.update(buildDesktopDayPills(), activeDayIndex);
      }
      if (highlight) {
        targetCtrl.dateHeader.classList.remove('tt-date-jump-highlight');
        void targetCtrl.dateHeader.offsetWidth;
        targetCtrl.dateHeader.classList.add('tt-date-jump-highlight');
      }
      layoutValid = false;
      syncVisibleRows();
      scheduleEvictionAfterSettle();
    };

    const jumpToDate = (targetDateKey: string) => {
      const idx = dayControllers.findIndex((c) => c.dateKey === targetDateKey);
      if (idx === -1) return;
      cancelFastScrollTimer();
      setActiveDay(idx, true);
    };

    const renderFilteredGrid = () => {
      closeActiveCalendar();
      cancelFastScrollTimer();
      cancelEvictTimer();
      releaseAllSlots();
      scrollContainer.replaceChildren();
      scrollContainer.scrollTop = 0;
      lastScrollTop = 0;
      layoutValid = false;

      totalCountPill.textContent = String(allRecords.length);

      const sourceFiltered =
        multiSourceMode && multiSelectedSources.size > 0
          ? allRecords.filter((rec) => {
              for (const srcFilter of multiSelectedSources) {
                if (recordMatchesFilter(rec, srcFilter)) return true;
              }
              return false;
            })
          : allRecords.filter((rec) => recordMatchesFilter(rec, activeFilter));
      const filtered = sourceFiltered.filter((rec) =>
        recordMatchesMediaType(rec, mediaTypeFilter)
      );
      currentValidFilteredIds = filtered
        .filter((rec) => !unavailableIds.has(rec.id))
        .map((rec) => rec.id);

      if (allRecords.length === 0) {
        toolbar.style.display = 'none';
        footerWrap.style.display = 'none';

        const emptyWrap = document.createElement('div');
        emptyWrap.className = 'tt-history-empty-state';
        emptyWrap.style.display = 'flex';
        emptyWrap.style.flexDirection = 'column';
        emptyWrap.style.alignItems = 'center';
        emptyWrap.style.justifyContent = 'center';
        emptyWrap.style.textAlign = 'center';
        emptyWrap.style.minHeight = '100%';
        emptyWrap.style.boxSizing = 'border-box';
        emptyWrap.style.padding = isMobile ? `${s(36)} ${s(16)}` : '24px';
        emptyWrap.style.gap = '12px';

        const emptyIcon = document.createElement('div');
        emptyIcon.style.width = '56px';
        emptyIcon.style.height = '56px';
        emptyIcon.style.borderRadius = '16px';
        emptyIcon.style.backgroundColor = 'rgba(254, 44, 85, 0.12)';
        emptyIcon.style.border = '1px solid rgba(254, 44, 85, 0.25)';
        emptyIcon.style.color = '#fe2c55';
        emptyIcon.style.display = 'flex';
        emptyIcon.style.alignItems = 'center';
        emptyIcon.style.justifyContent = 'center';
        setElementSvg(emptyIcon, SVG_STICKY_GRID_SM);
        const iconSvg = emptyIcon.querySelector('svg');
        if (iconSvg) {
          iconSvg.setAttribute('width', '28');
          iconSvg.setAttribute('height', '28');
        }

        const emptyTitle = document.createElement('div');
        emptyTitle.textContent = t('historyEmptyTitle');
        emptyTitle.style.fontSize = isMobile ? s(16) : '17px';
        emptyTitle.style.fontWeight = '700';
        emptyTitle.style.color = '#ffffff';

        const emptyHint = document.createElement('div');
        emptyHint.textContent = t('historyEmptyHint');
        emptyHint.style.fontSize = isMobile ? s(13) : '13px';
        emptyHint.style.color = 'rgba(255, 255, 255, 0.6)';
        emptyHint.style.maxWidth = '360px';
        emptyHint.style.lineHeight = '1.45';

        emptyWrap.appendChild(emptyIcon);
        emptyWrap.appendChild(emptyTitle);
        emptyWrap.appendChild(emptyHint);

        if (!window.location.pathname.startsWith('/messages')) {
          const goMsgBtn = document.createElement('a');
          goMsgBtn.href = 'https://www.tiktok.com/messages';
          goMsgBtn.textContent = t('goToMessages');
          goMsgBtn.style.marginTop = '6px';
          goMsgBtn.style.padding = '9px 18px';
          goMsgBtn.style.borderRadius = '8px';
          goMsgBtn.style.backgroundColor = '#fe2c55';
          goMsgBtn.style.color = '#ffffff';
          goMsgBtn.style.fontWeight = '700';
          goMsgBtn.style.fontSize = '13px';
          goMsgBtn.style.textDecoration = 'none';
          emptyWrap.appendChild(goMsgBtn);
        }

        scrollContainer.appendChild(emptyWrap);
        updateActionButtons();
        return;
      }

      toolbar.style.display = 'flex';
      footerWrap.style.display = 'flex';

      if (filtered.length === 0) {
        btnDates.style.display = 'none';
        carouselBar.update([], 0);
        activeGroupsContainer = null;
        const emptyFilterEl = document.createElement('div');
        emptyFilterEl.textContent = t('historyEmptyFilter');
        emptyFilterEl.style.textAlign = 'center';
        emptyFilterEl.style.color = '#888';
        emptyFilterEl.style.fontSize = isMobile ? s(14) : '14px';
        emptyFilterEl.style.marginTop = '28px';
        scrollContainer.appendChild(emptyFilterEl);
        updateToggleAllButton();
        updateActionButtons();
        return;
      }

      const dateGroups = new Map<string, DownloadHistoryRecord[]>();
      for (const rec of filtered) {
        const key = getRecordDateKey(rec);
        let arr = dateGroups.get(key);
        if (!arr) {
          arr = [];
          dateGroups.set(key, arr);
        }
        arr.push(rec);
      }

      const sortedDateEntries = Array.from(dateGroups.entries()).sort(([keyA], [keyB]) => {
        const tsA = parseDateToTimestamp(keyA);
        const tsB = parseDateToTimestamp(keyB);
        if (tsA > 0 && tsB > 0) return tsB - tsA;
        if (tsA > 0 && tsB <= 0) return -1;
        if (tsB > 0 && tsA <= 0) return 1;
        return keyA.localeCompare(keyB);
      });

      const groupsContainer = document.createElement('div');
      groupsContainer.style.display = 'flex';
      groupsContainer.style.flexDirection = 'column';
      groupsContainer.style.gap = isMobile ? s(18) : '22px';
      activeGroupsContainer = groupsContainer;

      for (const [dateKey, records] of sortedDateEntries) {
        const validDayIds = records
          .filter((r) => !unavailableIds.has(r.id))
          .map((r) => r.id);
        const timestamp = parseDateToTimestamp(dateKey);
        const displayDateTitle = getDisplayDateTitle(dateKey, getLang());
        const isAllUnavailable = validDayIds.length === 0;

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
        dateHeader.style.padding = '4px 0';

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
        chevronEl.style.display = 'none';
        setElementSvg(chevronEl, SVG_CHEVRON_ACCORDION);

        const dateTitle = document.createElement('span');
        dateTitle.innerText = displayDateTitle;
        dateTitle.style.fontWeight = 'bold';
        dateTitle.style.fontSize = isMobile ? s(16) : '16px';
        dateTitle.style.color = isAllUnavailable ? 'rgba(255, 255, 255, 0.55)' : '#ffffff';
        dateTitle.style.whiteSpace = 'nowrap';
        dateTitle.style.overflow = 'hidden';
        dateTitle.style.textOverflow = 'ellipsis';

        const countBadge = document.createElement('span');
        countBadge.innerText = String(records.length);
        countBadge.style.fontSize = '12px';
        countBadge.style.fontWeight = '600';
        countBadge.style.color = '#aaa';
        countBadge.style.backgroundColor = 'rgba(255, 255, 255, 0.1)';
        countBadge.style.padding = '2px 8px';
        countBadge.style.borderRadius = '12px';
        countBadge.style.flexShrink = '0';

        titleWrapper.appendChild(chevronEl);
        titleWrapper.appendChild(dateTitle);
        titleWrapper.appendChild(countBadge);

        const btnDayToggle = document.createElement('button');
        btnDayToggle.type = 'button';
        btnDayToggle.style.padding = isMobile ? `${s(5)} ${s(10)}` : '3px 10px';
        btnDayToggle.style.borderRadius = isMobile ? s(4) : '4px';
        btnDayToggle.style.cursor = 'pointer';
        btnDayToggle.style.fontSize = isMobile ? s(11) : '12px';
        btnDayToggle.style.fontWeight = '600';
        btnDayToggle.style.whiteSpace = 'nowrap';
        btnDayToggle.style.flexShrink = '0';
        btnDayToggle.style.transition = 'all 0.2s';

        setElementSvg(btnDayToggle, SVG_DAY_CHECK);
        btnDayToggle.style.width = isMobile ? s(24) : '24px';
        btnDayToggle.style.height = isMobile ? s(24) : '24px';
        btnDayToggle.style.padding = '0';
        btnDayToggle.style.display = 'inline-flex';
        btnDayToggle.style.alignItems = 'center';
        btnDayToggle.style.justifyContent = 'center';
        btnDayToggle.style.borderRadius = isMobile ? s(6) : '6px';

        const isDayAllSelected = () =>
          validDayIds.length > 0 && validDayIds.every((id) => selectedIds.has(id));

        const updateDayToggle = () => {
          if (isAllUnavailable) {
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
          const anyDay = validDayIds.some((id) => selectedIds.has(id));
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

        const toggleDaySelection = () => {
          if (isAllUnavailable) return;
          const shouldSelect = !isDayAllSelected();
          for (const id of validDayIds) {
            if (shouldSelect) selectedIds.add(id);
            else selectedIds.delete(id);
          }
          refreshAllVisibleSlotVisuals();
          for (const c of dayControllers) c.updateDayToggle();
          updateToggleAllButton();
          updateActionButtons();
        };

        const getDaySelectionState = (): DaySelectionState => {
          if (validDayIds.length === 0) return 'none';
          let count = 0;
          for (const id of validDayIds) {
            if (selectedIds.has(id)) count++;
          }
          if (count === 0) return 'none';
          if (count === validDayIds.length) return 'all';
          return 'partial';
        };

        updateDayToggle();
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
        grid.style.padding = '4px 6px';
        grid.style.boxSizing = 'border-box';
        gridWrapper.appendChild(grid);
        groupBlock.appendChild(gridWrapper);

        const slots: HistoryCellSlot[] = [];
        const gridFragment = document.createDocumentFragment();

        for (const rec of records) {
          const isUnavailable = unavailableIds.has(rec.id);
          const container = document.createElement('div');
          container.className = isUnavailable
            ? 'tt-sticker-grid-item tt-sticker-expired'
            : 'tt-sticker-grid-item';
          container.dataset.stickerId = rec.id;
          container.style.position = 'relative';
          container.style.cursor = isUnavailable ? 'not-allowed' : 'pointer';
          container.style.borderRadius = isMobile ? s(8) : '10px';
          container.style.boxShadow = 'none';
          container.title = buildRecordTooltip(rec, isUnavailable);

          let checkBadge: HTMLSpanElement | null = null;
          if (isUnavailable) {
            container.dataset.unavailable = 'true';
            const badge = document.createElement('span');
            badge.className = 'tt-sticker-expired-badge';
            badge.setAttribute('aria-hidden', 'true');
            setElementSvg(badge, SVG_EXPIRED_BADGE);
            container.appendChild(badge);
          } else {
            checkBadge = document.createElement('span');
            checkBadge.className = 'tt-history-selected-check';
            checkBadge.setAttribute('aria-hidden', 'true');
            checkBadge.style.position = 'absolute';
            checkBadge.style.top = '5px';
            checkBadge.style.right = '5px';
            checkBadge.style.width = '18px';
            checkBadge.style.height = '18px';
            checkBadge.style.borderRadius = '50%';
            checkBadge.style.backgroundColor = '#fe2c55';
            checkBadge.style.color = '#ffffff';
            checkBadge.style.display = 'none';
            checkBadge.style.alignItems = 'center';
            checkBadge.style.justifyContent = 'center';
            checkBadge.style.pointerEvents = 'none';
            checkBadge.style.zIndex = '5';
            checkBadge.style.boxShadow = 'none';
            checkBadge.appendChild(createSvgElement(SVG_DAY_CHECK));
            container.appendChild(checkBadge);
          }

          if (rec.mediaKind === 'clip' || rec.id.startsWith('clip:')) {
            const fmtPill = document.createElement('span');
            fmtPill.className = 'tt-history-clip-badge';
            fmtPill.textContent = (rec.lastFormat || 'CLIP').toUpperCase();
            fmtPill.style.position = 'absolute';
            fmtPill.style.left = '5px';
            fmtPill.style.bottom = '5px';
            fmtPill.style.padding = '1px 5px';
            fmtPill.style.borderRadius = '4px';
            fmtPill.style.backgroundColor = 'rgba(0, 0, 0, 0.72)';
            fmtPill.style.border = '1px solid rgba(255, 255, 255, 0.16)';
            fmtPill.style.color = '#ffffff';
            fmtPill.style.fontSize = '9px';
            fmtPill.style.fontWeight = '700';
            fmtPill.style.letterSpacing = '0.3px';
            fmtPill.style.pointerEvents = 'none';
            fmtPill.style.zIndex = '4';
            container.appendChild(fmtPill);
          }

          const slot: HistoryCellSlot = {
            container,
            record: rec,
            checkBadge,
            media: null,
            objectUrl: null,
            mountGen: 0,
          };

          if (!isMobile && !isUnavailable) {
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
                const local = (await getHistoryBlob(rec.id)) || (await getCachedSticker(rec.id));
                const isVideo = isVideoClipRecord(rec);
                if (!local && (isVideo || rec.id.startsWith('clip:'))) {
                  return;
                }
                showVideoClipperModal(
                  {
                    actionBar: container,
                    videoEl: isVideo && slot.media instanceof HTMLVideoElement ? slot.media : null,
                    videoId: rec.id,
                    videoPageUrl: window.location.href,
                    directVideoUrl: null,
                    ...(local
                      ? { localBlob: local.blob, localBlobExt: local.ext }
                      : { photoUrls: [rec.url], initialPhotoIndex: 0 }),
                  },
                  {
                    onSaved: () => {
                      if (!document.getElementById(ELEMENT_IDS.historyModalOverlay)) return;
                      void getDownloadHistory().then((updated) => {
                        if (!document.getElementById(ELEMENT_IDS.historyModalOverlay)) return;
                        allRecords = updated;
                        recomputeUnavailable(allRecords);
                        rebuildFilterOptions();
                        renderFilteredGrid();
                        callbacks.onHistoryChanged?.();
                      });
                    },
                  }
                );
              })();
            };
            container.appendChild(editBtn);
          }

          applySlotVisualState(slot);
          slots.push(slot);
          idSlotMap.set(rec.id, slot);

          container.onclick = () => {
            if (isUnavailable) return;
            if (selectedIds.has(rec.id)) {
              selectedIds.delete(rec.id);
            } else {
              selectedIds.add(rec.id);
            }
            refreshAllVisibleSlotVisuals();
            for (const c of dayControllers) c.updateDayToggle();
            updateToggleAllButton();
            updateActionButtons();
          };

          gridFragment.appendChild(container);
        }

        grid.appendChild(gridFragment);

        const ctrl: HistoryDayController = {
          dateKey,
          timestamp,
          records,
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
          allUnavailable: isAllUnavailable,
          toggleSelection: toggleDaySelection,
          getSelectionState: getDaySelectionState,
          updateDayToggle,
        };

        // Single-day mode: clicking the date header does not collapse the only visible day.
        dayControllers.push(ctrl);
      }

      setActiveDay(0);
      scrollContainer.appendChild(groupsContainer);

      // Calendar popover hooks
      const controllerByDateKey = new Map<string, HistoryDayController>();
      for (const ctrl of dayControllers) {
        controllerByDateKey.set(ctrl.dateKey, ctrl);
      }
      const calendarEntries: CalendarDateEntry[] = dayControllers.map((c) => ({
        dateKey: c.dateKey,
        timestamp: c.timestamp,
        count: c.records.length,
        allExpired: c.allUnavailable,
      }));
      const hasValidDates = calendarEntries.some((entry) => entry.timestamp > 0);
      btnDates.style.display = hasValidDates ? 'inline-flex' : 'none';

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
          anchor: calendarAnchorEl,
          entries: calendarEntries,
          isMobile,
          getSelectionState: (dateKey) =>
            controllerByDateKey.get(dateKey)?.getSelectionState() || 'none',
          onSelectDate: (pickedDateKey) => {
            controllerByDateKey.get(pickedDateKey)?.toggleSelection();
          },
          onJumpToDate: (pickedDateKey) => {
            activeCalendarPopover = null;
            jumpToDate(pickedDateKey);
          },
          onClose: () => {
            activeCalendarPopover = null;
          },
        });
      };

      updateToggleAllButton();
      updateActionButtons();
      syncVisibleRows();
      scheduleSync();
    };

    filterSelect.onchange = () => {
      activeFilter = filterSelect.value as HistoryFilterValue;
      renderFilteredGrid();
    };

    btnToggleAll.onclick = () => {
      if (currentValidFilteredIds.length === 0) return;
      const allSelected = currentValidFilteredIds.every((id) => selectedIds.has(id));
      for (const id of currentValidFilteredIds) {
        if (allSelected) selectedIds.delete(id);
        else selectedIds.add(id);
      }
      refreshAllVisibleSlotVisuals();
      for (const c of dayControllers) c.updateDayToggle();
      updateToggleAllButton();
      updateActionButtons();
    };

    btnRemoveSelected.onclick = async () => {
      const idsToRemove = Array.from(selectedIds);
      if (idsToRemove.length === 0) return;
      if (!confirm(t('historyConfirmRemove', { count: idsToRemove.length }))) {
        return;
      }
      await removeDownloadHistoryItems(idsToRemove);
      const removedSet = new Set(idsToRemove);
      allRecords = allRecords.filter((rec) => !removedSet.has(rec.id));
      selectedIds.clear();
      recomputeUnavailable(allRecords);
      rebuildFilterOptions();
      renderFilteredGrid();
      callbacks.onHistoryChanged?.();
    };

    // Build Footer UI (matches stickersModal.ts)
    const downloadBtnsRow = document.createElement('div');
    downloadBtnsRow.style.display = 'flex';
    downloadBtnsRow.style.flexDirection = 'row';
    downloadBtnsRow.style.alignItems = 'center';
    downloadBtnsRow.style.gap = isMobile ? s(10) : '12px';
    downloadBtnsRow.style.marginTop = '10px';
    downloadBtnsRow.style.width = '100%';

    if (isMobile) {
      btnDownloadMobile = document.createElement('button');
      btnDownloadMobile.type = 'button';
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

      btnDownloadMobile.onclick = () => {
        const selectedRecs = getSelectedRecords();
        if (selectedRecs.length === 0) return;
        showMobileDownloadOptionsBottomSheet(
          selectedRecs.length,
          selectedFormatConfig,
          (action, formatConfig) => {
            closeModal({
              action,
              urls: selectedRecs.map((r) => r.url),
              formatConfig,
            });
          }
        );
      };

      downloadBtnsRow.appendChild(btnDownloadMobile);
    } else {
      const formatBar = document.createElement('div');
      formatBar.className = 'tt-desktop-format-bar';
      formatBar.style.display = 'flex';
      formatBar.style.flexWrap = 'wrap';
      formatBar.style.alignItems = 'center';
      formatBar.style.justifyContent = 'space-between';
      formatBar.style.gap = '10px 16px';
      formatBar.style.padding = '4px 0';
      formatBar.style.borderRadius = '0';
      formatBar.style.backgroundColor = 'transparent';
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
        pills.className = 'tt-media-type-filter';

        let activeVal = initialValue;
        const buttons: { value: T; btn: HTMLButtonElement }[] = [];

        const refresh = () => {
          for (const item of buttons) {
            const active = item.value === activeVal;
            item.btn.dataset.active = String(active);
          }
        };

        for (const opt of options) {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'tt-format-pill tt-media-type-filter-btn';
          btn.dataset.formatGroup = groupKind;
          btn.dataset.formatValue = opt.value;
          btn.textContent = opt.label;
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

      footerWrap.appendChild(formatBar);

      btnSeq.type = 'button';
      btnSeq.style.display = 'inline-flex';
      btnSeq.style.alignItems = 'center';
      btnSeq.style.justifyContent = 'center';
      btnSeq.style.padding = '11px 18px';
      btnSeq.style.borderRadius = '8px';
      btnSeq.style.border = 'none';
      btnSeq.style.backgroundColor = 'rgba(255, 255, 255, 0.09)';
      btnSeq.style.color = '#ffffff';
      btnSeq.style.cursor = 'pointer';
      btnSeq.style.fontWeight = '600';
      btnSeq.style.fontSize = '14px';
      btnSeq.style.flex = '1';
      btnSeq.style.transition = 'background-color 0.15s ease';
      btnSeq.title = t('downloadSeqTooltip');

      btnSeq.addEventListener('mouseenter', () => {
        if (!btnSeq.disabled) {
          btnSeq.style.backgroundColor = 'rgba(255, 255, 255, 0.16)';
        }
      });
      btnSeq.addEventListener('mouseleave', () => {
        btnSeq.style.backgroundColor = 'rgba(255, 255, 255, 0.09)';
      });

      btnZip.type = 'button';
      btnZip.style.display = 'inline-flex';
      btnZip.style.alignItems = 'center';
      btnZip.style.justifyContent = 'center';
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

      btnSeq.onclick = () => {
        const selectedRecs = getSelectedRecords();
        if (selectedRecs.length === 0) return;
        closeModal({
          action: 'seq',
          urls: selectedRecs.map((r) => r.url),
          formatConfig: { ...selectedFormatConfig },
        });
      };

      btnZip.onclick = () => {
        const selectedRecs = getSelectedRecords();
        if (selectedRecs.length === 0) return;
        closeModal({
          action: 'zip',
          urls: selectedRecs.map((r) => r.url),
          formatConfig: { ...selectedFormatConfig },
        });
      };

      downloadBtnsRow.appendChild(btnSeq);
      downloadBtnsRow.appendChild(btnZip);
    }

    footerWrap.appendChild(downloadBtnsRow);
    mainContainer.appendChild(footerWrap);

    overlay.appendChild(modal);
    document.body.appendChild(overlay);

    rebuildFilterOptions();
    renderFilteredGrid();
  });
};
