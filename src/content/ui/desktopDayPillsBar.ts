import { setElementSvg, SVG_CALENDAR } from './icons';

export interface DesktopDayPillEntry {
  dateKey: string;
  label: string;
  monthLabel: string;
  hasSelection: boolean;
}

export interface DesktopDayPillsBarHandle {
  element: HTMLDivElement;
  update: (entries: DesktopDayPillEntry[], activeIndex: number) => void;
  setActiveIndex: (index: number) => void;
}

export interface DesktopDayPillsBarOptions {
  onSelectDay: (index: number) => void;
  onOpenCalendar?: (anchorEl: HTMLElement) => void;
  calendarTitle?: string;
}

const makeNavButton = (text: string, title: string): HTMLButtonElement => {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.textContent = text;
  btn.title = title;
  btn.style.width = '32px';
  btn.style.height = '32px';
  btn.style.borderRadius = '50%';
  btn.style.border = 'none';
  btn.style.backgroundColor = 'rgba(255, 255, 255, 0.1)';
  btn.style.color = '#ffffff';
  btn.style.fontSize = '18px';
  btn.style.lineHeight = '1';
  btn.style.display = 'inline-flex';
  btn.style.alignItems = 'center';
  btn.style.justifyContent = 'center';
  btn.style.cursor = 'pointer';
  btn.style.flexShrink = '0';
  btn.style.userSelect = 'none';
  btn.style.transition = 'background-color 0.15s ease, opacity 0.15s ease';
  btn.addEventListener('mouseenter', () => {
    if (!btn.disabled) btn.style.backgroundColor = 'rgba(255, 255, 255, 0.2)';
  });
  btn.addEventListener('mouseleave', () => {
    btn.style.backgroundColor = 'rgba(255, 255, 255, 0.1)';
  });
  return btn;
};

export const createDesktopDayPillsBar = (
  options: DesktopDayPillsBarOptions
): DesktopDayPillsBarHandle => {
  const root = document.createElement('div');
  root.className = 'tt-desktop-day-pills-bar';
  root.style.display = 'none';
  root.style.alignItems = 'center';
  root.style.gap = '6px';
  root.style.marginBottom = '10px';
  root.style.minWidth = '0';
  root.style.flexShrink = '0';

  const btnLeft = makeNavButton('‹', 'Previous');
  const btnRight = makeNavButton('›', 'Next');

  const track = document.createElement('div');
  track.style.display = 'flex';
  track.style.alignItems = 'center';
  track.style.gap = '6px';
  track.style.overflowX = 'auto';
  track.style.scrollBehavior = 'smooth';
  track.style.flex = '1 1 auto';
  track.style.minWidth = '0';
  track.style.scrollbarWidth = 'none';

  const updateArrowStates = () => {
    const canLeft = track.scrollLeft > 2;
    const canRight = track.scrollLeft + track.clientWidth < track.scrollWidth - 2;
    btnLeft.disabled = !canLeft;
    btnLeft.style.opacity = canLeft ? '1' : '0.28';
    btnLeft.style.cursor = canLeft ? 'pointer' : 'default';
    btnRight.disabled = !canRight;
    btnRight.style.opacity = canRight ? '1' : '0.28';
    btnRight.style.cursor = canRight ? 'pointer' : 'default';
  };

  btnLeft.onclick = () => {
    track.scrollLeft -= 240;
  };
  btnRight.onclick = () => {
    track.scrollLeft += 240;
  };
  track.addEventListener('scroll', updateArrowStates, { passive: true });
  track.addEventListener(
    'wheel',
    (e) => {
      if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
        e.preventDefault();
        track.scrollLeft += e.deltaY;
      }
    },
    { passive: false }
  );

  root.appendChild(btnLeft);
  root.appendChild(track);
  root.appendChild(btnRight);

  if (options.onOpenCalendar) {
    const calBtn = makeNavButton('', options.calendarTitle || 'Calendar');
    calBtn.style.marginLeft = '2px';
    setElementSvg(calBtn, SVG_CALENDAR);
    const svg = calBtn.querySelector('svg');
    if (svg) {
      svg.setAttribute('width', '16');
      svg.setAttribute('height', '16');
    }
    calBtn.onclick = () => {
      options.onOpenCalendar?.(calBtn);
    };
    root.appendChild(calBtn);
  }

  let currentEntries: DesktopDayPillEntry[] = [];
  let currentActiveIdx = 0;

  const renderPills = (scrollActiveIntoView = false) => {
    if (currentEntries.length === 0) {
      root.style.display = 'none';
      track.replaceChildren();
      return;
    }

    root.style.display = 'flex';
    track.replaceChildren();

    let lastMonth = '';
    currentEntries.forEach((entry, idx) => {
      if (entry.monthLabel && entry.monthLabel !== lastMonth) {
        lastMonth = entry.monthLabel;
        const mLabel = document.createElement('span');
        mLabel.textContent = entry.monthLabel;
        mLabel.style.fontSize = '10px';
        mLabel.style.fontWeight = '700';
        mLabel.style.textTransform = 'uppercase';
        mLabel.style.letterSpacing = '0.06em';
        mLabel.style.color = 'rgba(255, 255, 255, 0.36)';
        mLabel.style.padding = '0 4px';
        mLabel.style.flexShrink = '0';
        mLabel.style.userSelect = 'none';
        track.appendChild(mLabel);
      }

      const isActive = idx === currentActiveIdx;
      const pill = document.createElement('button');
      pill.type = 'button';
      pill.dataset.dayIdx = String(idx);
      pill.style.display = 'inline-flex';
      pill.style.alignItems = 'center';
      pill.style.gap = '5px';
      pill.style.padding = '5px 12px';
      pill.style.borderRadius = '999px';
      pill.style.border = 'none';
      pill.style.fontSize = '12px';
      pill.style.fontWeight = '600';
      pill.style.whiteSpace = 'nowrap';
      pill.style.flexShrink = '0';
      pill.style.cursor = 'pointer';
      pill.style.userSelect = 'none';
      pill.style.transition = 'background-color 0.15s ease, color 0.15s ease';
      pill.style.backgroundColor = isActive ? '#ffffff' : 'rgba(255, 255, 255, 0.08)';
      pill.style.color = isActive ? '#121212' : 'rgba(255, 255, 255, 0.8)';

      if (entry.hasSelection) {
        const dot = document.createElement('span');
        dot.style.width = '6px';
        dot.style.height = '6px';
        dot.style.borderRadius = '50%';
        dot.style.backgroundColor = '#fe2c55';
        dot.style.flexShrink = '0';
        pill.appendChild(dot);
      }

      const textSpan = document.createElement('span');
      textSpan.textContent = entry.label;
      pill.appendChild(textSpan);

      pill.addEventListener('mouseenter', () => {
        if (idx !== currentActiveIdx) {
          pill.style.backgroundColor = 'rgba(255, 255, 255, 0.16)';
          pill.style.color = '#ffffff';
        }
      });
      pill.addEventListener('mouseleave', () => {
        if (idx !== currentActiveIdx) {
          pill.style.backgroundColor = 'rgba(255, 255, 255, 0.08)';
          pill.style.color = 'rgba(255, 255, 255, 0.8)';
        }
      });
      pill.onclick = () => {
        if (idx === currentActiveIdx) return;
        currentActiveIdx = idx;
        options.onSelectDay(idx);
        renderPills(true);
      };

      track.appendChild(pill);
    });

    if (scrollActiveIntoView) {
      const activePill = track.querySelector<HTMLElement>(`[data-day-idx="${currentActiveIdx}"]`);
      if (activePill && typeof activePill.scrollIntoView === 'function') {
        activePill.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
      }
    }

    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(updateArrowStates);
    } else {
      updateArrowStates();
    }
  };

  return {
    element: root,
    update: (entries, activeIndex) => {
      currentEntries = entries;
      currentActiveIdx = Math.max(0, Math.min(entries.length - 1, activeIndex));
      renderPills(false);
    },
    setActiveIndex: (index) => {
      currentActiveIdx = Math.max(0, Math.min(currentEntries.length - 1, index));
      renderPills(true);
    },
  };
};
