export interface DayCarouselItem {
  dateKey: string;
  label: string;
}

export interface DayCarouselBarHandle {
  element: HTMLDivElement;
  update: (items: DayCarouselItem[], activeIndex: number) => void;
  attachSwipe: (target: HTMLElement) => () => void;
}

export const createDayCarouselBar = (options: {
  isMobile: boolean;
  onSelectIndex: (index: number) => void;
}): DayCarouselBarHandle => {
  const { isMobile, onSelectIndex } = options;

  const bar = document.createElement('div');
  bar.className = 'tt-day-carousel-bar';
  bar.style.display = 'none';
  bar.style.alignItems = 'center';
  bar.style.justifyContent = 'center';
  bar.style.gap = isMobile ? '8px' : '7px';
  bar.style.padding = isMobile ? '7px 14px' : '6px 12px';
  bar.style.margin = isMobile ? '6px auto 4px auto' : '4px auto 6px auto';
  bar.style.borderRadius = '999px';
  bar.style.backgroundColor = 'rgba(255, 255, 255, 0.04)';
  bar.style.border = '1px solid rgba(255, 255, 255, 0.08)';
  bar.style.width = 'fit-content';
  bar.style.maxWidth = '100%';
  bar.style.flexShrink = '0';
  bar.style.userSelect = 'none';

  let currentItems: DayCarouselItem[] = [];
  let currentActive = 0;

  const makeDot = (
    sizeW: number,
    sizeH: number,
    color: string,
    title: string,
    disabled: boolean,
    onClick?: () => void,
    className = 'tt-day-carousel-dot'
  ) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = className;
    btn.disabled = disabled;
    btn.title = title;
    btn.setAttribute('aria-label', title);
    btn.style.width = `${sizeW}px`;
    btn.style.height = `${sizeH}px`;
    btn.style.padding = '0';
    btn.style.border = 'none';
    btn.style.borderRadius = '999px';
    btn.style.backgroundColor = color;
    btn.style.cursor = disabled ? 'default' : 'pointer';
    btn.style.transition = 'all 0.2s ease';
    btn.style.flexShrink = '0';
    if (!disabled && onClick) {
      btn.onclick = (e) => {
        e.stopPropagation();
        onClick();
      };
      btn.addEventListener('mouseenter', () => {
        btn.style.transform = 'scale(1.25)';
        btn.style.backgroundColor = '#fe2c55';
      });
      btn.addEventListener('mouseleave', () => {
        btn.style.transform = 'scale(1)';
        btn.style.backgroundColor = color;
      });
    }
    return btn;
  };

  const render = () => {
    const total = currentItems.length;
    if (total <= 1) {
      bar.style.display = 'none';
      bar.replaceChildren();
      return;
    }

    bar.style.display = 'flex';
    bar.replaceChildren();

    const canPrev = currentActive > 0;
    const canNext = currentActive < total - 1;

    // Far-left indicator if more than 1 step away
    if (currentActive > 1) {
      const farLeftIdx = currentActive - 2;
      bar.appendChild(
        makeDot(
          5,
          5,
          'rgba(254, 44, 85, 0.32)',
          currentItems[farLeftIdx].label,
          false,
          () => onSelectIndex(farLeftIdx)
        )
      );
    }

    // Immediate left dot (pink if can move left, gray if at left boundary)
    const prevDot = makeDot(
      8,
      8,
      canPrev ? 'rgba(254, 44, 85, 0.62)' : 'rgba(255, 255, 255, 0.16)',
      canPrev ? currentItems[currentActive - 1].label : currentItems[currentActive].label,
      !canPrev,
      canPrev ? () => onSelectIndex(currentActive - 1) : undefined,
      'tt-day-carousel-prev'
    );
    bar.appendChild(prevDot);

    // Active center pill dot (bright pink)
    const activeDot = makeDot(
      22,
      8,
      '#fe2c55',
      currentItems[currentActive].label,
      true,
      undefined,
      'tt-day-carousel-active'
    );
    activeDot.style.boxShadow = '0 0 8px rgba(254, 44, 85, 0.45)';
    bar.appendChild(activeDot);

    // Immediate right dot (pink if can move right, gray if at right boundary)
    const nextDot = makeDot(
      8,
      8,
      canNext ? 'rgba(254, 44, 85, 0.62)' : 'rgba(255, 255, 255, 0.16)',
      canNext ? currentItems[currentActive + 1].label : currentItems[currentActive].label,
      !canNext,
      canNext ? () => onSelectIndex(currentActive + 1) : undefined,
      'tt-day-carousel-next'
    );
    bar.appendChild(nextDot);

    // Far-right indicator if more than 1 step away
    if (currentActive < total - 2) {
      const farRightIdx = currentActive + 2;
      bar.appendChild(
        makeDot(
          5,
          5,
          'rgba(254, 44, 85, 0.32)',
          currentItems[farRightIdx].label,
          false,
          () => onSelectIndex(farRightIdx)
        )
      );
    }
  };

  const update = (items: DayCarouselItem[], activeIndex: number) => {
    currentItems = items;
    currentActive = Math.max(0, Math.min(activeIndex, Math.max(0, items.length - 1)));
    render();
  };

  const attachSwipe = (target: HTMLElement) => {
    let startX = 0;
    let startY = 0;
    let tracking = false;

    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length !== 1 || currentItems.length <= 1) return;
      startX = e.touches[0].clientX;
      startY = e.touches[0].clientY;
      tracking = true;
    };

    const onTouchEnd = (e: TouchEvent) => {
      if (!tracking || e.changedTouches.length === 0) return;
      tracking = false;
      const dx = e.changedTouches[0].clientX - startX;
      const dy = e.changedTouches[0].clientY - startY;
      if (Math.abs(dx) < 48 || Math.abs(dx) < Math.abs(dy) * 1.35) return;
      if (dx < 0 && currentActive < currentItems.length - 1) {
        onSelectIndex(currentActive + 1);
      } else if (dx > 0 && currentActive > 0) {
        onSelectIndex(currentActive - 1);
      }
    };

    target.addEventListener('touchstart', onTouchStart, { passive: true });
    target.addEventListener('touchend', onTouchEnd, { passive: true });
    return () => {
      target.removeEventListener('touchstart', onTouchStart);
      target.removeEventListener('touchend', onTouchEnd);
    };
  };

  return { element: bar, update, attachSwipe };
};
