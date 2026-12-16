import { getDisplayDateTitle } from '../dates';
import { getLang, t } from '../i18n';
import { ensureModalAnimationsStyle } from '../styles';
import type { SupportedLang } from '../types';
import {
  createSvgElement,
  setElementSvg,
  SVG_CAL_NEXT,
  SVG_CAL_PREV,
  SVG_DAY_CHECK,
  SVG_TRASH_BADGE,
} from './icons';
import { applyFixedViewportOverlay, createDragHandle } from './primitives';

export type DaySelectionState = 'none' | 'partial' | 'all';

export interface CalendarDateEntry {
  dateKey: string;
  timestamp: number;
  count: number;
  allExpired?: boolean;
  allDeleted?: boolean;
}

export interface DateCalendarPopoverHandle {
  mode: 'jump' | 'select';
  close: () => void;
}

const INTL_LOCALE_MAP: Record<SupportedLang, string> = {
  en: 'en-US',
  es: 'es-ES',
  pt_BR: 'pt-BR',
  fr: 'fr-FR',
  de: 'de-DE',
  it: 'it-IT',
  ja: 'ja-JP',
  ko: 'ko-KR',
  zh_CN: 'zh-CN',
};

const POPOVER_ID = 'tt-date-calendar-popover';

const getWeekdayLabels = (locale: string): string[] => {
  const fallback = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];
  try {
    const fmt = new Intl.DateTimeFormat(locale, { weekday: 'narrow' });
    // Jan 5, 2026 is a Monday
    return Array.from({ length: 7 }, (_, i) => fmt.format(new Date(2026, 0, 5 + i)));
  } catch {
    return fallback;
  }
};

const formatMonthYear = (year: number, month: number, locale: string): string => {
  try {
    const raw = new Intl.DateTimeFormat(locale, { month: 'long', year: 'numeric' }).format(
      new Date(year, month, 1)
    );
    return raw.charAt(0).toUpperCase() + raw.slice(1);
  } catch {
    return `${year}-${String(month + 1).padStart(2, '0')}`;
  }
};

const makeDayKey = (year: number, month: number, day: number): string => `${year}-${month}-${day}`;

export const openDateCalendarPopover = (options: {
  mode: 'jump' | 'select';
  anchor: HTMLElement;
  entries: CalendarDateEntry[];
  isMobile: boolean;
  onSelectDate: (dateKey: string) => void;
  onJumpToDate?: (dateKey: string) => void;
  getSelectionState?: (dateKey: string) => DaySelectionState;
  onClose?: () => void;
}): DateCalendarPopoverHandle | null => {
  const existing = document.getElementById(POPOVER_ID);
  if (existing) {
    existing.remove();
  }

  const { mode, anchor, entries, isMobile, onSelectDate, onJumpToDate, getSelectionState, onClose } =
    options;

  const dayMap = new Map<string, CalendarDateEntry>();
  const monthKeySet = new Set<string>();
  const availableMonths: Array<{ year: number; month: number }> = [];
  let otherDatesEntry: CalendarDateEntry | null = null;

  for (const entry of entries) {
    if (entry.timestamp > 0) {
      const d = new Date(entry.timestamp);
      const y = d.getFullYear();
      const m = d.getMonth();
      const day = d.getDate();
      const dKey = makeDayKey(y, m, day);
      if (!dayMap.has(dKey)) {
        dayMap.set(dKey, { ...entry });
      } else {
        const existingEntry = dayMap.get(dKey)!;
        existingEntry.count += entry.count;
        existingEntry.allExpired = Boolean(existingEntry.allExpired && entry.allExpired);
        existingEntry.allDeleted = Boolean(existingEntry.allDeleted && entry.allDeleted);
      }

      const mKey = `${y}-${m}`;
      if (!monthKeySet.has(mKey)) {
        monthKeySet.add(mKey);
        availableMonths.push({ year: y, month: m });
      }
    } else if (!otherDatesEntry) {
      otherDatesEntry = entry;
    }
  }

  if (availableMonths.length === 0) {
    return null;
  }

  // Sort chronologically ascending so index 0 is oldest month and last index is newest month
  availableMonths.sort((a, b) => (a.year !== b.year ? a.year - b.year : a.month - b.month));

  let currentMonthIdx = availableMonths.length - 1;
  const lang = getLang();
  const intlLocale = INTL_LOCALE_MAP[lang] || 'en-US';
  const now = new Date();
  const todayKey = makeDayKey(now.getFullYear(), now.getMonth(), now.getDate());

  let rootEl: HTMLDivElement;
  let contentContainer: HTMLDivElement;
  let mobileSheet: HTMLDivElement | null = null;

  if (isMobile) {
    ensureModalAnimationsStyle();

    const overlay = document.createElement('div');
    overlay.id = POPOVER_ID;
    overlay.dataset.mode = mode;
    overlay.dataset.ttExporterModal = 'true';
    overlay.dataset.layout = 'bottom-sheet';
    applyFixedViewportOverlay(overlay);
    overlay.style.backgroundColor = 'rgba(0, 0, 0, 0.7)';
    overlay.style.zIndex = '10000010';
    overlay.style.display = 'flex';
    overlay.style.alignItems = 'flex-end';
    overlay.style.justifyContent = 'center';
    overlay.style.padding = '0';
    overlay.style.boxSizing = 'border-box';

    const sheet = document.createElement('div');
    sheet.className = 'tt-calendar-bottom-sheet';
    sheet.style.position = 'relative';
    sheet.style.backgroundColor = '#1a1a1a';
    sheet.style.borderRadius = '20px 20px 0 0';
    sheet.style.padding = '12px 16px 20px 16px';
    sheet.style.paddingBottom = 'calc(20px + env(safe-area-inset-bottom, 0px))';
    sheet.style.width = '100%';
    sheet.style.maxWidth = '100%';
    sheet.style.maxHeight = '88%';
    sheet.style.overflowY = 'auto';
    sheet.style.boxSizing = 'border-box';
    sheet.style.color = '#ffffff';
    sheet.style.fontFamily =
      "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif";
    sheet.style.animation = 'ttSlideUp 0.24s cubic-bezier(0.16, 1, 0.3, 1)';
    sheet.style.boxShadow = '0 -4px 30px rgba(0, 0, 0, 0.8)';

    sheet.appendChild(
      createDragHandle({
        width: '36px',
        backgroundColor: 'rgba(255, 255, 255, 0.25)',
        margin: '0 auto 12px auto',
      })
    );

    const sheetTitle = document.createElement('div');
    sheetTitle.textContent = mode === 'select' ? t('selectDates') : t('goToDate');
    sheetTitle.style.textAlign = 'center';
    sheetTitle.style.fontSize = '16px';
    sheetTitle.style.fontWeight = '700';
    sheetTitle.style.color = '#ffffff';
    sheetTitle.style.marginBottom = '12px';
    sheet.appendChild(sheetTitle);

    const calendarCard = document.createElement('div');
    calendarCard.style.backgroundColor = 'rgba(255, 255, 255, 0.06)';
    calendarCard.style.borderRadius = '14px';
    calendarCard.style.padding = '14px 12px';
    calendarCard.style.marginBottom = '10px';
    sheet.appendChild(calendarCard);

    overlay.appendChild(sheet);
    rootEl = overlay;
    mobileSheet = sheet;
    contentContainer = calendarCard;
  } else {
    const popover = document.createElement('div');
    popover.id = POPOVER_ID;
    popover.dataset.mode = mode;
    popover.dataset.ttExporterModal = 'true';
    popover.style.position = 'fixed';
    popover.style.zIndex = '10000010';
    popover.style.backgroundColor = '#1c1c1c';
    popover.style.border = '1px solid rgba(255, 255, 255, 0.14)';
    popover.style.borderRadius = '12px';
    popover.style.padding = '12px';
    popover.style.boxShadow = '0 12px 36px rgba(0, 0, 0, 0.75)';
    popover.style.color = '#ffffff';
    popover.style.fontFamily = 'sans-serif';
    popover.style.boxSizing = 'border-box';

    const popoverWidth = 284;
    popover.style.width = `${popoverWidth}px`;

    const rect = anchor.getBoundingClientRect();
    const approxHeight = mode === 'select' ? 340 : 310;
    const preferredTop = rect.bottom + 8;
    const clampedTop =
      preferredTop + approxHeight > window.innerHeight
        ? Math.max(12, rect.top - approxHeight - 8)
        : preferredTop;

    popover.style.top = `${clampedTop}px`;
    const preferredLeft = mode === 'select' ? rect.right - popoverWidth : rect.left;
    const clampedLeft = Math.max(
      12,
      Math.min(preferredLeft, window.innerWidth - popoverWidth - 12)
    );
    popover.style.left = `${clampedLeft}px`;

    rootEl = popover;
    contentContainer = popover;
  }

  // Header row: prev month | Month Year | next month
  const navRow = document.createElement('div');
  navRow.style.display = 'flex';
  navRow.style.alignItems = 'center';
  navRow.style.justifyContent = 'space-between';
  navRow.style.marginBottom = isMobile ? '12px' : '10px';

  const createNavBtn = (svg: string) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    setElementSvg(btn, svg);
    btn.style.width = isMobile ? '36px' : '28px';
    btn.style.height = isMobile ? '36px' : '28px';
    btn.style.borderRadius = isMobile ? '10px' : '8px';
    btn.style.border = 'none';
    btn.style.backgroundColor = 'rgba(255, 255, 255, 0.08)';
    btn.style.color = '#ffffff';
    btn.style.display = 'inline-flex';
    btn.style.alignItems = 'center';
    btn.style.justifyContent = 'center';
    btn.style.cursor = 'pointer';
    btn.style.transition = 'background-color 0.15s, opacity 0.15s';
    return btn;
  };

  const btnPrev = createNavBtn(SVG_CAL_PREV);
  const btnNext = createNavBtn(SVG_CAL_NEXT);

  const monthLabel = document.createElement('div');
  monthLabel.style.fontWeight = '700';
  monthLabel.style.fontSize = isMobile ? '15px' : '14px';
  monthLabel.style.color = '#ffffff';
  monthLabel.style.textAlign = 'center';

  navRow.appendChild(btnPrev);
  navRow.appendChild(monthLabel);
  navRow.appendChild(btnNext);
  contentContainer.appendChild(navRow);

  // Weekday headers (Mon..Sun)
  const weekdaysRow = document.createElement('div');
  weekdaysRow.style.display = 'grid';
  weekdaysRow.style.gridTemplateColumns = 'repeat(7, 1fr)';
  weekdaysRow.style.gap = isMobile ? '6px' : '2px';
  weekdaysRow.style.marginBottom = isMobile ? '8px' : '6px';

  for (const wd of getWeekdayLabels(intlLocale)) {
    const cell = document.createElement('div');
    cell.textContent = wd;
    cell.style.textAlign = 'center';
    cell.style.fontSize = isMobile ? '12px' : '11px';
    cell.style.fontWeight = '600';
    cell.style.color = 'rgba(255, 255, 255, 0.45)';
    cell.style.padding = '2px 0';
    weekdaysRow.appendChild(cell);
  }
  contentContainer.appendChild(weekdaysRow);

  // Calendar day grid
  const daysGrid = document.createElement('div');
  daysGrid.style.display = 'grid';
  daysGrid.style.gridTemplateColumns = 'repeat(7, 1fr)';
  daysGrid.style.gap = isMobile ? '6px' : '4px';
  contentContainer.appendChild(daysGrid);

  let isClosed = false;

  const handleOutsideClick = (e: MouseEvent) => {
    const target = e.target as Node | null;
    if (!target) return;
    if (rootEl.contains(target) || anchor.contains(target)) return;
    close();
  };

  const handleKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.stopPropagation();
      close();
    }
  };

  const close = () => {
    if (isClosed) return;
    isClosed = true;
    document.removeEventListener('mousedown', handleOutsideClick, true);
    document.removeEventListener('keydown', handleKeyDown, true);
    if (rootEl.parentElement) {
      rootEl.remove();
    }
    if (onClose) onClose();
  };

  if (isMobile) {
    rootEl.onclick = (e) => {
      if (e.target === rootEl) {
        close();
      }
    };
  }

  const applySelectDayStyle = (
    cellBtn: HTMLButtonElement,
    checkWrap: HTMLSpanElement,
    selState: DaySelectionState,
    allExpired = false
  ) => {
    cellBtn.dataset.selected = selState;
    if (allExpired) {
      cellBtn.style.backgroundColor = 'rgba(255, 255, 255, 0.04)';
      cellBtn.style.border = '1px dashed rgba(255, 255, 255, 0.28)';
      cellBtn.style.color = 'rgba(255, 255, 255, 0.72)';
      checkWrap.style.color = 'rgba(255, 255, 255, 0.32)';
      checkWrap.style.opacity = '0.6';
      return;
    }
    if (selState === 'all') {
      cellBtn.style.backgroundColor = '#fe2c55';
      cellBtn.style.border = '1.5px solid #fe2c55';
      cellBtn.style.color = '#ffffff';
      checkWrap.style.color = '#ffffff';
      checkWrap.style.opacity = '1';
    } else if (selState === 'partial') {
      cellBtn.style.backgroundColor = 'rgba(254, 44, 85, 0.24)';
      cellBtn.style.border = '1.5px solid #fe2c55';
      cellBtn.style.color = '#ffffff';
      checkWrap.style.color = '#fe2c55';
      checkWrap.style.opacity = '0.9';
    } else {
      cellBtn.style.backgroundColor = 'rgba(255, 255, 255, 0.08)';
      cellBtn.style.border = '1.5px solid transparent';
      cellBtn.style.color = 'rgba(255, 255, 255, 0.65)';
      checkWrap.style.color = 'rgba(255, 255, 255, 0.35)';
      checkWrap.style.opacity = '0.7';
    }
  };

  const renderMonth = () => {
    const { year, month } = availableMonths[currentMonthIdx];
    monthLabel.textContent = formatMonthYear(year, month, intlLocale);

    const hasPrev = currentMonthIdx > 0;
    const hasNext = currentMonthIdx < availableMonths.length - 1;
    btnPrev.disabled = !hasPrev;
    btnNext.disabled = !hasNext;
    btnPrev.style.opacity = hasPrev ? '1' : '0.28';
    btnNext.style.opacity = hasNext ? '1' : '0.28';
    btnPrev.style.cursor = hasPrev ? 'pointer' : 'not-allowed';
    btnNext.style.cursor = hasNext ? 'pointer' : 'not-allowed';

    daysGrid.replaceChildren();

    // Monday-based offset: JS getDay() is 0=Sun..6=Sat -> (day + 6) % 7 gives 0=Mon..6=Sun
    const firstWeekday = (new Date(year, month, 1).getDay() + 6) % 7;
    const daysInMonth = new Date(year, month + 1, 0).getDate();

    for (let blank = 0; blank < firstWeekday; blank++) {
      const spacer = document.createElement('div');
      daysGrid.appendChild(spacer);
    }

    for (let day = 1; day <= daysInMonth; day++) {
      const key = makeDayKey(year, month, day);
      const entry = dayMap.get(key);
      const isToday = key === todayKey;

      const cellBtn = document.createElement('button');
      cellBtn.type = 'button';
      cellBtn.style.height = isMobile
        ? mode === 'select'
          ? '44px'
          : '42px'
        : mode === 'select'
          ? '38px'
          : '34px';
      cellBtn.style.borderRadius = isMobile ? '10px' : '8px';
      cellBtn.style.display = 'flex';
      cellBtn.style.flexDirection = 'column';
      cellBtn.style.alignItems = 'center';
      cellBtn.style.justifyContent = 'center';
      cellBtn.style.gap = mode === 'select' ? '2px' : '3px';
      cellBtn.style.padding = '0';
      cellBtn.style.fontSize = isMobile ? '14px' : '12px';
      cellBtn.style.boxSizing = 'border-box';

      const numSpan = document.createElement('span');
      numSpan.textContent = String(day);
      numSpan.style.lineHeight = '1';
      cellBtn.appendChild(numSpan);

      if (entry) {
        cellBtn.className = 'tt-cal-day-active';
        cellBtn.dataset.dateKey = entry.dateKey;
        cellBtn.style.fontWeight = '700';
        cellBtn.style.cursor = 'pointer';
        cellBtn.title = `${getDisplayDateTitle(entry.dateKey, lang)} (${entry.count})`;

        if (mode === 'select') {
          if (entry.allDeleted) {
            cellBtn.className = 'tt-cal-day-disabled-deleted';
            cellBtn.disabled = true;
            cellBtn.dataset.selected = 'none';
            cellBtn.dataset.disabledReason = 'deleted';
            cellBtn.style.backgroundColor = 'rgba(255, 255, 255, 0.02)';
            cellBtn.style.border = '1px solid rgba(255, 255, 255, 0.09)';
            cellBtn.style.color = 'rgba(255, 255, 255, 0.28)';
            cellBtn.style.fontWeight = '500';
            cellBtn.style.cursor = 'not-allowed';
            cellBtn.style.pointerEvents = 'none';
            cellBtn.title = t('deletedDayTooltip');

            const trashWrap = document.createElement('span');
            trashWrap.style.display = 'inline-flex';
            trashWrap.style.alignItems = 'center';
            trashWrap.style.justifyContent = 'center';
            trashWrap.style.lineHeight = '1';
            trashWrap.style.color = 'rgba(255, 92, 119, 0.72)';
            const trashSvg = createSvgElement(SVG_TRASH_BADGE);
            trashSvg.setAttribute('width', '9');
            trashSvg.setAttribute('height', '9');
            trashWrap.appendChild(trashSvg);
            cellBtn.appendChild(trashWrap);
          } else {
            const checkWrap = document.createElement('span');
            checkWrap.className = 'tt-cal-day-check';
            checkWrap.style.display = 'inline-flex';
            checkWrap.style.alignItems = 'center';
            checkWrap.style.justifyContent = 'center';
            checkWrap.style.lineHeight = '1';
            checkWrap.appendChild(createSvgElement(SVG_DAY_CHECK));
            cellBtn.appendChild(checkWrap);

            const initialState = getSelectionState ? getSelectionState(entry.dateKey) : 'none';
            applySelectDayStyle(cellBtn, checkWrap, initialState, Boolean(entry.allExpired));

            if (onJumpToDate) {
              checkWrap.style.cursor = 'pointer';
              checkWrap.style.padding = '2px 6px';
              checkWrap.style.borderRadius = '4px';
              checkWrap.title = t('selectDay');
              checkWrap.onclick = (e) => {
                e.stopPropagation();
                onSelectDate(entry.dateKey);
                const updatedState = getSelectionState ? getSelectionState(entry.dateKey) : 'none';
                applySelectDayStyle(cellBtn, checkWrap, updatedState, Boolean(entry.allExpired));
              };
              cellBtn.onclick = () => {
                close();
                onJumpToDate(entry.dateKey);
              };
            } else {
              cellBtn.onclick = () => {
                onSelectDate(entry.dateKey);
                const updatedState = getSelectionState ? getSelectionState(entry.dateKey) : 'none';
                applySelectDayStyle(cellBtn, checkWrap, updatedState, Boolean(entry.allExpired));
              };
            }
          }
        } else {
          cellBtn.style.backgroundColor = entry.allDeleted
            ? 'rgba(255, 255, 255, 0.04)'
            : isToday
              ? 'rgba(254, 44, 85, 0.16)'
              : 'rgba(255, 255, 255, 0.08)';
          cellBtn.style.border = entry.allDeleted
            ? '1px solid rgba(255, 255, 255, 0.10)'
            : isToday
              ? '1px solid rgba(254, 44, 85, 0.7)'
              : '1px solid transparent';
          cellBtn.style.color = entry.allDeleted ? 'rgba(255, 255, 255, 0.45)' : '#ffffff';

          const dot = document.createElement('span');
          dot.style.width = '4px';
          dot.style.height = '4px';
          dot.style.borderRadius = '50%';
          dot.style.backgroundColor = entry.allDeleted
            ? 'rgba(255, 255, 255, 0.28)'
            : entry.allExpired
              ? 'rgba(255, 255, 255, 0.55)'
              : '#fe2c55';
          cellBtn.appendChild(dot);

          cellBtn.onclick = () => {
            close();
            onSelectDate(entry.dateKey);
          };
        }
      } else {
        cellBtn.disabled = true;
        cellBtn.style.backgroundColor = 'transparent';
        cellBtn.style.border = '1px solid transparent';
        cellBtn.style.color = 'rgba(255, 255, 255, 0.22)';
        cellBtn.style.fontWeight = '400';
        cellBtn.style.cursor = 'default';
        cellBtn.style.pointerEvents = 'none';
      }

      daysGrid.appendChild(cellBtn);
    }
  };

  btnPrev.onclick = () => {
    if (currentMonthIdx > 0) {
      currentMonthIdx--;
      renderMonth();
    }
  };

  btnNext.onclick = () => {
    if (currentMonthIdx < availableMonths.length - 1) {
      currentMonthIdx++;
      renderMonth();
    }
  };

  renderMonth();

  if (otherDatesEntry) {
    const targetOther = otherDatesEntry;
    const footer = document.createElement('div');
    footer.style.marginTop = '10px';
    footer.style.paddingTop = '8px';
    footer.style.borderTop = '1px solid rgba(255, 255, 255, 0.08)';

    const btnOther = document.createElement('button');
    btnOther.type = 'button';
    btnOther.style.width = '100%';
    btnOther.style.padding = isMobile ? '11px 12px' : '7px 10px';
    btnOther.style.borderRadius = isMobile ? '10px' : '8px';
    btnOther.style.fontSize = isMobile ? '13px' : '12px';
    btnOther.style.fontWeight = '600';
    btnOther.style.cursor = 'pointer';
    btnOther.style.display = 'flex';
    btnOther.style.alignItems = 'center';
    btnOther.style.justifyContent = 'center';
    btnOther.style.gap = '6px';

    if (mode === 'select') {
      const checkWrap = document.createElement('span');
      checkWrap.style.display = 'inline-flex';
      checkWrap.appendChild(createSvgElement(SVG_DAY_CHECK));
      const label = document.createElement('span');
      label.textContent = `${t('otherDates')} (${targetOther.count})`;
      btnOther.replaceChildren(label, checkWrap);

      const syncOtherStyle = () => {
        const st = getSelectionState ? getSelectionState(targetOther.dateKey) : 'none';
        applySelectDayStyle(btnOther, checkWrap, st);
      };
      syncOtherStyle();
      if (onJumpToDate) {
        checkWrap.style.cursor = 'pointer';
        checkWrap.style.padding = '2px 4px';
        checkWrap.onclick = (e) => {
          e.stopPropagation();
          onSelectDate(targetOther.dateKey);
          syncOtherStyle();
        };
        btnOther.onclick = () => {
          close();
          onJumpToDate(targetOther.dateKey);
        };
      } else {
        btnOther.onclick = () => {
          onSelectDate(targetOther.dateKey);
          syncOtherStyle();
        };
      }
    } else {
      btnOther.textContent = `${t('otherDates')} (${targetOther.count})`;
      btnOther.style.border = '1px solid rgba(255, 255, 255, 0.14)';
      btnOther.style.backgroundColor = 'rgba(255, 255, 255, 0.06)';
      btnOther.style.color = '#ddd';
      btnOther.onclick = () => {
        close();
        onSelectDate(targetOther.dateKey);
      };
    }

    footer.appendChild(btnOther);
    contentContainer.appendChild(footer);
  }

  if (mobileSheet) {
    const btnCloseSheet = document.createElement('button');
    btnCloseSheet.type = 'button';
    btnCloseSheet.textContent = mode === 'select' ? t('close') : t('cancel');
    btnCloseSheet.style.width = '100%';
    btnCloseSheet.style.padding = '14px';
    btnCloseSheet.style.borderRadius = '14px';
    btnCloseSheet.style.backgroundColor = 'rgba(255, 255, 255, 0.06)';
    btnCloseSheet.style.color = '#ffffff';
    btnCloseSheet.style.border = 'none';
    btnCloseSheet.style.fontSize = '15px';
    btnCloseSheet.style.fontWeight = '600';
    btnCloseSheet.style.cursor = 'pointer';
    btnCloseSheet.style.transition = 'background-color 0.15s';
    btnCloseSheet.onclick = () => close();
    mobileSheet.appendChild(btnCloseSheet);
  }

  document.body.appendChild(rootEl);
  if (!isMobile) {
    document.addEventListener('mousedown', handleOutsideClick, true);
  }
  document.addEventListener('keydown', handleKeyDown, true);

  return { mode, close };
};
