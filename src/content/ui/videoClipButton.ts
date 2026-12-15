import { isMobileDevice } from '../device';
import { t } from '../i18n';
import { CSS_CLASSES, STORAGE_KEYS, TIKTOK_SELECTORS } from '../selectors';
import { ensureModalAnimationsStyle } from '../styles';
import { resolveVideoClipContext, type VideoClipContext } from '../videoSource';
import { createSvgElement, SVG_STICKER_SMILE, SVG_STICKER_SMILE_SM } from './icons';

export type OnOpenVideoClipper = (ctx: VideoClipContext) => void;

const ALL_ACTION_ANCHORS_SELECTOR = [
  TIKTOK_SELECTORS.videoActionShareAnchors,
  TIKTOK_SELECTORS.videoActionFallbackAnchors,
].join(', ');

const isClipperNewBadgeSeen = (): boolean => {
  try {
    return localStorage.getItem(STORAGE_KEYS.seenClipperNewBadge) === '1';
  } catch {
    return true;
  }
};

const dismissClipperNewBadges = (): void => {
  try {
    localStorage.setItem(STORAGE_KEYS.seenClipperNewBadge, '1');
  } catch {
    // Ignore storage errors
  }
  const badges = document.querySelectorAll('.tt-clip-new-badge');
  for (const el of Array.from(badges)) {
    el.remove();
  }
};

const createClipperNewBadge = (): HTMLSpanElement => {
  const badge = document.createElement('span');
  badge.className = 'tt-new-feature-badge tt-clip-new-badge';
  badge.textContent = t('badgeNew');
  return badge;
};

const isHiddenElement = (el: HTMLElement): boolean => {
  if (el.hidden) return true;
  try {
    const style = window.getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden') return true;
  } catch {
    // Ignore computed style failures
  }
  return false;
};

const isDarkForegroundColor = (cssColor: string): boolean => {
  const match = cssColor.match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i);
  if (!match) return false;
  const r = Number(match[1]);
  const g = Number(match[2]);
  const b = Number(match[3]);
  const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return luminance < 110;
};

const findActionBarContainer = (
  anchor: HTMLElement
): { container: HTMLElement; referenceItem: HTMLElement } | null => {
  let child: HTMLElement = anchor;
  for (let depth = 0; depth < 5; depth++) {
    const parent = child.parentElement;
    if (
      !parent ||
      parent === document.body ||
      parent === document.documentElement ||
      parent.tagName === 'MAIN' ||
      parent.tagName === 'ARTICLE'
    ) {
      return null;
    }

    // Stop as soon as the parent holds >= 2 distinct TikTok action anchors (like/comment/favorite/share)
    const anchorsInParent = parent.querySelectorAll(ALL_ACTION_ANCHORS_SELECTOR);
    if (anchorsInParent.length >= 2) {
      // Make sure we didn't jump all the way to a container holding a <video>
      if (parent.querySelector('video')) {
        return null;
      }
      return { container: parent, referenceItem: child };
    }
    child = parent;
  }
  return null;
};

const hasVisibleBackgroundColor = (cssBg: string): boolean => {
  if (!cssBg || cssBg === 'transparent' || cssBg === 'none') return false;
  const rgbaMatch = cssBg.match(/rgba\(\s*\d+\s*,\s*\d+\s*,\s*\d+\s*,\s*([\d.]+)\s*\)/i);
  if (rgbaMatch) {
    return parseFloat(rgbaMatch[1]) > 0.01;
  }
  return /^rgb\(/i.test(cssBg);
};

const detectActionBarLayout = (
  container: HTMLElement,
  referenceItem: HTMLElement
): {
  isHorizontal: boolean;
  isBareIcon: boolean;
  circleSize: number;
  iconPx: number;
  isLightTheme: boolean;
} => {
  let isHorizontal = false;
  try {
    const style = window.getComputedStyle(container);
    if (style.display.includes('flex') && style.flexDirection.startsWith('row')) {
      isHorizontal = true;
    } else if (style.display.includes('flex') && style.flexDirection.startsWith('column')) {
      isHorizontal = false;
    } else {
      const children = Array.from(container.children).filter(
        (c): c is HTMLElement =>
          c instanceof HTMLElement && !c.classList.contains(CSS_CLASSES.videoClipActionBtn)
      );
      if (children.length >= 2) {
        const r1 = children[0].getBoundingClientRect();
        const r2 = children[1].getBoundingClientRect();
        if (r1.width > 0 && r2.width > 0) {
          const dx = Math.abs(r2.left - r1.left);
          const dy = Math.abs(r2.top - r1.top);
          isHorizontal = dx > dy;
        }
      }
    }
  } catch {
    isHorizontal = false;
  }

  // Detect whether neighboring TikTok action icons sit inside a visible grey circle
  // or are bare icons with no circle background (current TikTok theater/feed player)
  let hasCircleBg = false;
  let circleSize = isHorizontal ? 32 : 48;
  let iconPx = 22;

  try {
    const svgEl = referenceItem.querySelector('svg');
    if (svgEl) {
      const svgRect = svgEl.getBoundingClientRect();
      if (svgRect.width >= 16 && svgRect.width <= 32) {
        iconPx = Math.round(svgRect.width);
      }
    }

    const candidates: HTMLElement[] = [];
    const anchorEl = referenceItem.querySelector('[data-e2e]') as HTMLElement | null;
    let cur: HTMLElement | null = anchorEl || (svgEl?.parentElement as HTMLElement | null) || referenceItem;
    while (cur && cur !== container) {
      candidates.push(cur);
      if (cur === referenceItem) break;
      cur = cur.parentElement;
    }

    for (const el of candidates) {
      const st = window.getComputedStyle(el);
      const rect = el.getBoundingClientRect();
      if (
        hasVisibleBackgroundColor(st.backgroundColor) &&
        rect.width >= 26 &&
        rect.width <= 56 &&
        Math.abs(rect.width - rect.height) <= 8
      ) {
        hasCircleBg = true;
        circleSize = Math.round(rect.width);
        break;
      }
    }
  } catch {
    hasCircleBg = false;
  }

  let isLightTheme = false;
  try {
    const colorTarget =
      (referenceItem.querySelector('strong, span, button') as HTMLElement | null) || referenceItem;
    const computedColor = window.getComputedStyle(colorTarget).color;
    if (computedColor) {
      isLightTheme = isDarkForegroundColor(computedColor);
    }
  } catch {
    isLightTheme = false;
  }

  return {
    isHorizontal,
    isBareIcon: !hasCircleBg,
    circleSize: hasCircleBg ? circleSize : Math.max(24, iconPx + 4),
    iconPx,
    isLightTheme,
  };
};

export const removeAllVideoClipButtons = (): void => {
  if (typeof document === 'undefined') return;
  const existing = document.querySelectorAll(`.${CSS_CLASSES.videoClipActionBtn}`);
  for (const el of Array.from(existing)) {
    el.remove();
  }
};

export const updateVideoClipButtonsTranslations = (): void => {
  if (typeof document === 'undefined') return;
  const labelText = t('clipVideoShort');
  const tooltipText = t('clipVideoTooltip');
  const buttons = document.querySelectorAll(
    `.${CSS_CLASSES.videoClipActionBtn}`
  ) as NodeListOf<HTMLButtonElement>;
  for (const btn of Array.from(buttons)) {
    btn.title = tooltipText;
    btn.setAttribute('aria-label', tooltipText);
    const labelEl = btn.querySelector('.tt-video-clip-label') as HTMLElement | null;
    if (labelEl) {
      labelEl.textContent = labelText;
    }
  }
};

/**
 * Injects a native-styled desktop Clip button into TikTok's right-side video action bars
 * (feed, standalone video page, and Explore detail modal). Never runs on mobile or `/messages`.
 */
export const syncVideoClipButtons = (onOpenClipper: OnOpenVideoClipper): void => {
  if (typeof document === 'undefined') return;

  if (isMobileDevice() || window.location.pathname.startsWith('/messages')) {
    removeAllVideoClipButtons();
    return;
  }

  ensureModalAnimationsStyle();

  const shareAnchors = Array.from(
    document.querySelectorAll(TIKTOK_SELECTORS.videoActionShareAnchors)
  ) as HTMLElement[];
  const fallbackAnchors = Array.from(
    document.querySelectorAll(TIKTOK_SELECTORS.videoActionFallbackAnchors)
  ) as HTMLElement[];

  const orderedAnchors = [...shareAnchors, ...fallbackAnchors];
  const processedBars = new Set<HTMLElement>();

  for (const anchor of orderedAnchors) {
    if (isHiddenElement(anchor)) continue;
    if (anchor.closest('[data-tt-exporter-modal="true"]')) continue;

    const found = findActionBarContainer(anchor);
    if (!found) continue;

    const { container, referenceItem } = found;
    let alreadyCovered = false;
    for (const bar of processedBars) {
      if (bar === container || bar.contains(container) || container.contains(bar)) {
        alreadyCovered = true;
        break;
      }
    }
    if (alreadyCovered) continue;
    processedBars.add(container);

    const existingBtn = container.querySelector(
      `:scope > .${CSS_CLASSES.videoClipActionBtn}`
    ) as HTMLButtonElement | null;

    const { isHorizontal, isBareIcon, circleSize, iconPx, isLightTheme } = detectActionBarLayout(
      container,
      referenceItem
    );

    // In TikTok's Browse / Video Detail Modal, the horizontal action bar (like, comment,
    // favorite + 6 share icons) fills 100% of the right panel width, so appending a 10th
    // icon there gets clipped off-screen. Place a clean inline Sticker button right next
    // to the sibling "Copy link" button instead (where the URL text truncates cleanly).
    let browseCopyBtn: HTMLElement | null = null;
    if (isHorizontal) {
      let ancestor: HTMLElement | null = container.parentElement;
      for (let depth = 0; depth < 2 && ancestor && ancestor !== document.body; depth++) {
        if (ancestor.querySelector('video')) break;
        const candidate = ancestor.querySelector('[data-e2e="browse-copy"]') as HTMLElement | null;
        if (candidate) {
          browseCopyBtn = candidate;
          break;
        }
        ancestor = ancestor.parentElement;
      }
    }
    const useBrowseInline =
      Boolean(browseCopyBtn) &&
      !isHiddenElement(browseCopyBtn as HTMLElement) &&
      Boolean(browseCopyBtn?.parentElement);

    if (useBrowseInline && browseCopyBtn?.parentElement) {
      if (existingBtn) {
        existingBtn.remove();
      }
      if (browseCopyBtn.parentElement.querySelector(`:scope > .${CSS_CLASSES.videoClipActionBtn}`)) {
        continue;
      }

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = CSS_CLASSES.videoClipActionBtn;
      btn.dataset.ttVideoClipBtn = 'true';
      btn.dataset.theme = isLightTheme ? 'light' : 'dark';
      btn.dataset.layout = 'browse-inline';
      btn.dataset.bare = 'true';
      const tooltipText = t('clipVideoTooltip');
      btn.title = tooltipText;
      btn.setAttribute('aria-label', tooltipText);

      const svgEl = createSvgElement(SVG_STICKER_SMILE_SM);
      svgEl.setAttribute('width', '16');
      svgEl.setAttribute('height', '16');
      btn.appendChild(svgEl);

      const label = document.createElement('span');
      label.className = 'tt-video-clip-label';
      label.textContent = t('clipVideoShort');
      btn.appendChild(label);

      if (!isClipperNewBadgeSeen()) {
        btn.appendChild(createClipperNewBadge());
      }

      btn.addEventListener('click', (e: MouseEvent) => {
        e.preventDefault();
        e.stopPropagation();
        dismissClipperNewBadges();
        const ctx = resolveVideoClipContext(container);
        onOpenClipper(ctx);
      });

      browseCopyBtn.insertAdjacentElement('afterend', btn);
      continue;
    }

    if (existingBtn) {
      continue;
    }

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = CSS_CLASSES.videoClipActionBtn;
    btn.dataset.ttVideoClipBtn = 'true';
    btn.dataset.theme = isLightTheme ? 'light' : 'dark';
    btn.dataset.layout = isHorizontal ? 'horizontal' : 'vertical';
    btn.dataset.bare = isBareIcon ? 'true' : 'false';
    const tooltipText = t('clipVideoTooltip');
    btn.title = tooltipText;
    btn.setAttribute('aria-label', tooltipText);

    const circle = document.createElement('span');
    circle.className = 'tt-video-clip-circle';
    circle.style.width = `${circleSize}px`;
    circle.style.height = `${circleSize}px`;
    const svgEl = createSvgElement(
      isBareIcon || circleSize > 36 ? SVG_STICKER_SMILE : SVG_STICKER_SMILE_SM
    );
    if (isBareIcon) {
      svgEl.setAttribute('width', String(iconPx));
      svgEl.setAttribute('height', String(iconPx));
    }
    circle.appendChild(svgEl);
    btn.appendChild(circle);

    if (!isHorizontal) {
      const label = document.createElement('strong');
      label.className = 'tt-video-clip-label';
      label.textContent = t('clipVideoShort');
      btn.appendChild(label);
    }

    if (!isClipperNewBadgeSeen()) {
      btn.appendChild(createClipperNewBadge());
    }

    btn.addEventListener('click', (e: MouseEvent) => {
      e.preventDefault();
      e.stopPropagation();
      dismissClipperNewBadges();
      const ctx = resolveVideoClipContext(container);
      onOpenClipper(ctx);
    });

    // Place cleanly right after the share/reference button in the action rail
    if (referenceItem.parentElement === container) {
      referenceItem.insertAdjacentElement('afterend', btn);
    } else {
      container.appendChild(btn);
    }
  }
};
