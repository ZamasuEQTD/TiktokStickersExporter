import { getDisplayDateTitle } from '../dates';
import { getLang, t } from '../i18n';
import type { SupportedLang } from '../types';
import { createSvgElement, setElementSvg, SVG_CAL_NEXT, SVG_CAL_PREV, SVG_DAY_CHECK } from './icons';

export type DaySelectionState = 'none' | 'partial' | 'all';

export interface CalendarDateEntry {
  dateKey: string;
  timestamp: number;
  count: number;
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
  getSelectionState?: (dateKey: string) => DaySelectionState;
  onClose?: () => void;
}): DateCalendarPopoverHandle | null => {
  const existing = document.getElementById(POPOVER_ID);
  if (existing) {
    existing.remove();
  }

  const { mode, anchor, entries, isMobile, onSelectDate, getSelectionState, onClose } = options;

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
        dayMap.get(dKey)!.count += entry.count;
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

  const popoverWidth = isMobile ? Math.min(300, Math.max(260, window.innerWidth - 36)) : 284;
  popover.style.width = `${popoverWidth}px`;

  const rect = anchor.getBoundingClientRect();
  const approxHeight = mode === 'select' ? 340 : 310;
  const preferredTop = rect.bottom + 8;
  const clampedTop =
    preferredTop + approxHeight > window.innerHeight
      ? Math.max(12, rect.top - approxHeight - 8)
      : preferredTop;

  popover.style.top = `${clampedTop}px`;
  if (isMobile) {
    popover.style.left = '50%';
    popover.style.transform = 'translateX(-50%)';
  } else {
    const preferredLeft = mode === 'select' ? rect.right - popoverWidth : rect.left;
    const clampedLeft = Math.max(
      12,
      Math.min(preferredLeft, window.innerWidth - popoverWidth - 12)
    );
    popover.style.left = `${clampedLeft}px`;
  }

  // Header row: prev month | Month Year | next month
  const navRow = document.createElement('div');
  navRow.style.display = 'flex';
  navRow.style.alignItems = 'center';
  navRow.style.justifyContent = 'space-between';
  navRow.style.marginBottom = '10px';

  const createNavBtn = (svg: string) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    setElementSvg(btn, svg);
    btn.style.width = '28px';
    btn.style.height = '28px';
    btn.style.borderRadius = '8px';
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
  monthLabel.style.fontSize = '14px';
  monthLabel.style.color = '#ffffff';
  monthLabel.style.textAlign = 'center';

  navRow.appendChild(btnPrev);
  navRow.appendChild(monthLabel);
  navRow.appendChild(btnNext);
  popover.appendChild(navRow);

  // Weekday headers (Mon..Sun)
  const weekdaysRow = document.createElement('div');
  weekdaysRow.style.display = 'grid';
  weekdaysRow.style.gridTemplateColumns = 'repeat(7, 1fr)';
  weekdaysRow.style.gap = '2px';
  weekdaysRow.style.marginBottom = '6px';

  for (const wd of getWeekdayLabels(intlLocale)) {
    const cell = document.createElement('div');
    cell.textContent = wd;
    cell.style.textAlign = 'center';
    cell.style.fontSize = '11px';
    cell.style.fontWeight = '600';
    cell.style.color = 'rgba(255, 255, 255, 0.45)';
    cell.style.padding = '2px 0';
    weekdaysRow.appendChild(cell);
  }
  popover.appendChild(weekdaysRow);

  // Calendar day grid
  const daysGrid = document.createElement('div');
  daysGrid.style.display = 'grid';
  daysGrid.style.gridTemplateColumns = 'repeat(7, 1fr)';
  daysGrid.style.gap = '4px';
  popover.appendChild(daysGrid);

  let isClosed = false;

  const handleOutsideClick = (e: MouseEvent) => {
    const target = e.target as Node | null;
    if (!target) return;
    if (popover.contains(target) || anchor.contains(target)) return;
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
    if (popover.parentElement) {
      popover.remove();
    }
    if (onClose) onClose();
  };

  const applySelectDayStyle = (
    cellBtn: HTMLButtonElement,
    checkWrap: HTMLSpanElement,
    selState: DaySelectionState
  ) => {
    cellBtn.dataset.selected = selState;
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
      cellBtn.style.color = '#e0e0e0';
      checkWrap.style.color = 'rgba(255, 255, 255, 0.32)';
      checkWrap.style.opacity = '0.65';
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
      cellBtn.style.height = mode === 'select' ? '38px' : '34px';
      cellBtn.style.borderRadius = '8px';
      cellBtn.style.display = 'flex';
      cellBtn.style.flexDirection = 'column';
      cellBtn.style.alignItems = 'center';
      cellBtn.style.justifyContent = 'center';
      cellBtn.style.gap = mode === 'select' ? '2px' : '3px';
      cellBtn.style.padding = '0';
      cellBtn.style.fontSize = '12px';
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
          const checkWrap = document.createElement('span');
          checkWrap.className = 'tt-cal-day-check';
          checkWrap.style.display = 'inline-flex';
          checkWrap.style.alignItems = 'center';
          checkWrap.style.justifyContent = 'center';
          checkWrap.style.lineHeight = '1';
          checkWrap.appendChild(createSvgElement(SVG_DAY_CHECK));
          cellBtn.appendChild(checkWrap);

          const initialState = getSelectionState ? getSelectionState(entry.dateKey) : 'none';
          applySelectDayStyle(cellBtn, checkWrap, initialState);

          cellBtn.onclick = () => {
            onSelectDate(entry.dateKey);
            const updatedState = getSelectionState ? getSelectionState(entry.dateKey) : 'none';
            applySelectDayStyle(cellBtn, checkWrap, updatedState);
          };
        } else {
          cellBtn.style.backgroundColor = isToday
            ? 'rgba(254, 44, 85, 0.16)'
            : 'rgba(255, 255, 255, 0.08)';
          cellBtn.style.border = isToday
            ? '1px solid rgba(254, 44, 85, 0.7)'
            : '1px solid transparent';
          cellBtn.style.color = '#ffffff';

          const dot = document.createElement('span');
          dot.style.width = '4px';
          dot.style.height = '4px';
          dot.style.borderRadius = '50%';
          dot.style.backgroundColor = '#fe2c55';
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
    btnOther.style.padding = '7px 10px';
    btnOther.style.borderRadius = '8px';
    btnOther.style.fontSize = '12px';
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
      btnOther.onclick = () => {
        onSelectDate(targetOther.dateKey);
        syncOtherStyle();
      };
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
    popover.appendChild(footer);
  }

  document.body.appendChild(popover);
  document.addEventListener('mousedown', handleOutsideClick, true);
  document.addEventListener('keydown', handleKeyDown, true);

  return { mode, close };
};
