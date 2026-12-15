import { isMobileDevice } from '../device';
import { t } from '../i18n';
import { ELEMENT_IDS, STORAGE_KEYS, TIKTOK_SELECTORS } from '../selectors';
import { ensureModalAnimationsStyle } from '../styles';
import { createSvgElement } from './icons';

const SVG_STICKY_GRID_GRADIENT = `<svg xmlns="http://www.w3.org/2000/svg" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="url(#ttStickyNavGrad)" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><defs><linearGradient id="ttStickyNavGrad" x1="0%" y1="0%" x2="100%" y2="100%"><stop offset="0%" stop-color="#25f4ee"/><stop offset="55%" stop-color="#ff4d79"/><stop offset="100%" stop-color="#fe2c55"/></linearGradient></defs><rect x="3" y="3" width="7.5" height="7.5" rx="2"/><rect x="13.5" y="3" width="7.5" height="7.5" rx="2"/><rect x="3" y="13.5" width="7.5" height="7.5" rx="2"/><path d="M15.5 13.5H19a2 2 0 0 1 2 2v2L17.5 21h-2a2 2 0 0 1-2-2v-3.5a2 2 0 0 1 2-2Z"/><path class="tt-sticky-peel" d="M17.5 21v-2.5a1 1 0 0 1 1-1H21"/></svg>`;

interface SideNavSlot {
  listContainer: HTMLElement;
  insertAfterItem: HTMLElement | null;
  referenceItem: HTMLElement;
  isCollapsed: boolean;
  isLightTheme: boolean;
}

const EXCLUDED_ANCESTOR_SELECTOR = [
  '#main-content-messages',
  'div[class*="DivMessageDrawerContainer"]',
  'div[class*="DivConversationList"]',
  '[data-e2e="dm-new-conversation-list"]',
  '#tt-inbox-messages-banner',
  '[data-tt-exporter-modal="true"]',
  `#${ELEMENT_IDS.sidebarHistoryNavItem}`,
].join(', ');

let isHistoryModalActive = false;
let currentClickHandler: (() => void) | null = null;
let isHovered = false;

const isElementHidden = (el: HTMLElement): boolean => {
  if (el.hidden) return true;
  try {
    const style = window.getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden') return true;
  } catch {
    // Ignore computed style errors
  }
  return false;
};

const isInteractiveNavChild = (el: Element): boolean => {
  if (!(el instanceof HTMLElement)) return false;
  if (el.id === ELEMENT_IDS.sidebarHistoryNavItem) return false;
  if (isElementHidden(el)) return false;
  if (el.tagName === 'A' || el.tagName === 'BUTTON') return true;
  return Boolean(el.querySelector('a, button, [role="button"], [role="link"]'));
};

const parseRgbaColor = (
  cssColor: string
): { r: number; g: number; b: number; a: number } | null => {
  const match = cssColor.match(
    /rgba?\(\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)(?:\s*,\s*(\d+(?:\.\d+)?))?\s*\)/i
  );
  if (!match) return null;
  return {
    r: Number(match[1]),
    g: Number(match[2]),
    b: Number(match[3]),
    a: match[4] !== undefined ? Number(match[4]) : 1,
  };
};

const getLuminance = (r: number, g: number, b: number): number =>
  0.2126 * r + 0.7152 * g + 0.0722 * b;

/**
 * Detects whether TikTok's left sidebar uses a light theme:
 * 1. Inspects visible leaf label text inside the sidebar items (white text => dark theme!).
 * 2. Inspects ancestor opaque background colors (dark bg => dark theme, white bg => light theme).
 * Never trusts an outer <button>'s default browser rgb(0,0,0) color.
 */
const detectIsLightSidebar = (listContainer: HTMLElement, referenceItem: HTMLElement): boolean => {
  // 1. Check actual visible leaf label text color inside sibling nav items
  try {
    const leafTexts = Array.from(referenceItem.querySelectorAll('span, p, div')).filter((el) => {
      if (el.children.length > 0) return false;
      return (el.textContent || '').trim().length >= 2;
    }) as HTMLElement[];

    for (const textEl of leafTexts) {
      const parsed = parseRgbaColor(window.getComputedStyle(textEl).color || '');
      if (!parsed || parsed.a < 0.2) continue;
      // Ignore TikTok's active red/pink accent (#fe2c55)
      if (parsed.r > 200 && parsed.g < 90 && parsed.b < 120) continue;
      const lum = getLuminance(parsed.r, parsed.g, parsed.b);
      if (lum >= 140) return false; // Bright white/light text => dark theme
      if (lum <= 70) {
        // Confirm background is actually light before switching to dark text
        let bgCurr: HTMLElement | null = listContainer;
        while (bgCurr) {
          const bgParsed = parseRgbaColor(window.getComputedStyle(bgCurr).backgroundColor || '');
          if (bgParsed && bgParsed.a > 0.2) {
            return getLuminance(bgParsed.r, bgParsed.g, bgParsed.b) >= 165;
          }
          bgCurr = bgCurr.parentElement;
        }
      }
    }
  } catch {
    // Fallback to background inspection
  }

  // 2. Check ancestor opaque background colors
  let curr: HTMLElement | null = listContainer;
  while (curr) {
    try {
      const bg = window.getComputedStyle(curr).backgroundColor;
      const parsed = bg ? parseRgbaColor(bg) : null;
      if (parsed && parsed.a > 0.2) {
        return getLuminance(parsed.r, parsed.g, parsed.b) >= 165;
      }
    } catch {
      // Ignore style read errors
    }
    curr = curr.parentElement;
  }

  return false;
};

const isValidLeftSidebarAnchor = (el: HTMLElement): boolean => {
  if (isElementHidden(el)) return false;
  if (el.closest(EXCLUDED_ANCESTOR_SELECTOR)) return false;

  const rect = el.getBoundingClientRect();
  if (rect.width > 0 || rect.height > 0) {
    if (rect.width === 0 || rect.height === 0) return false;
    // Left vertical sidebar sits near the left viewport edge
    if (rect.left > 200) return false;
  }
  return true;
};

const isVerticalNavList = (container: HTMLElement, siblings: HTMLElement[]): boolean => {
  if (siblings.length < 2) return false;

  const rects = siblings.map((s) => s.getBoundingClientRect());
  const hasRealLayout = rects.some((r) => r.width > 0 && r.height > 0);
  if (hasRealLayout) {
    const visibleRects = rects.filter((r) => r.width > 0 && r.height > 0);
    if (visibleRects.length < 2) return false;
    // Reject horizontal top bars (all items share roughly the same top)
    let minTop = Infinity;
    let maxTop = -Infinity;
    let minLeft = Infinity;
    for (const r of visibleRects) {
      if (r.top < minTop) minTop = r.top;
      if (r.top > maxTop) maxTop = r.top;
      if (r.left < minLeft) minLeft = r.left;
    }
    if (minLeft > 200) return false;
    if (maxTop - minTop < 24) return false;
    return true;
  }

  // Headless / jsdom fallback without layout geometry
  const style = window.getComputedStyle(container);
  if (style.display === 'flex' && style.flexDirection === 'row') {
    return false;
  }
  return true;
};

const findListContainerFromAnchor = (
  anchor: HTMLElement
): { listContainer: HTMLElement; anchorItem: HTMLElement } | null => {
  let item: HTMLElement = anchor;
  for (let depth = 0; depth < 5; depth++) {
    const parent = item.parentElement;
    if (
      !parent ||
      parent === document.body ||
      parent === document.documentElement ||
      parent.tagName === 'MAIN' ||
      parent.matches(EXCLUDED_ANCESTOR_SELECTOR)
    ) {
      return null;
    }

    const interactiveSiblings = Array.from(parent.children).filter(
      isInteractiveNavChild
    ) as HTMLElement[];

    if (interactiveSiblings.length >= 2 && isVerticalNavList(parent, interactiveSiblings)) {
      return { listContainer: parent, anchorItem: item };
    }
    item = parent;
  }
  return null;
};

const matchesMessagesNavChild = (el: HTMLElement): boolean => {
  if (el.matches(TIKTOK_SELECTORS.sidebarMessagesAnchors)) return true;
  if (el.querySelector(TIKTOK_SELECTORS.sidebarMessagesAnchors)) return true;

  const label = (
    el.getAttribute('aria-label') ||
    el.getAttribute('title') ||
    el.textContent ||
    ''
  )
    .trim()
    .toLowerCase();
  if (
    label === 'messages' ||
    label === 'mensajes' ||
    label === 'mensagens' ||
    label === 'nachrichten' ||
    label === 'messaggi'
  ) {
    return true;
  }
  return false;
};

export const findTikTokSideNavSlot = (): SideNavSlot | null => {
  if (typeof document === 'undefined') return null;

  const messageCandidates = Array.from(
    document.querySelectorAll(TIKTOK_SELECTORS.sidebarMessagesAnchors)
  ) as HTMLElement[];
  const primaryCandidates = Array.from(
    document.querySelectorAll(TIKTOK_SELECTORS.sidebarPrimaryAnchors)
  ) as HTMLElement[];

  const orderedCandidates = [...messageCandidates, ...primaryCandidates];

  for (const candidate of orderedCandidates) {
    if (!isValidLeftSidebarAnchor(candidate)) continue;
    const found = findListContainerFromAnchor(candidate);
    if (!found) continue;

    const { listContainer, anchorItem } = found;
    const children = Array.from(listContainer.children).filter(
      (c): c is HTMLElement => c instanceof HTMLElement && c.id !== ELEMENT_IDS.sidebarHistoryNavItem
    );

    // Prefer placing right after the Messages item in the vertical nav list
    const msgChild = children.find((child) => matchesMessagesNavChild(child));
    const insertAfterItem = msgChild || anchorItem;

    const listRect = listContainer.getBoundingClientRect();
    const itemRect = insertAfterItem.getBoundingClientRect();
    let effectiveWidth = listRect.width > 0 ? listRect.width : itemRect.width;
    // TikTok collapses the outer rail (e.g. 72px on /messages) while keeping the inner list 240px wide
    let anc: HTMLElement | null = listContainer.parentElement;
    for (let d = 0; d < 4 && anc && anc !== document.body; d++) {
      const aw = anc.getBoundingClientRect().width;
      if (aw > 0 && (effectiveWidth === 0 || aw < effectiveWidth)) {
        effectiveWidth = aw;
      }
      anc = anc.parentElement;
    }

    const onMessagesCollapsed =
      typeof window !== 'undefined' && window.location.pathname.startsWith('/messages');

    let isCollapsed: boolean;
    if (onMessagesCollapsed) {
      isCollapsed = true;
    } else if (effectiveWidth > 0) {
      isCollapsed = effectiveWidth <= 124;
    } else {
      const sampleText = (insertAfterItem.textContent || '').trim();
      isCollapsed = sampleText.length <= 1;
    }

    const isLightTheme = detectIsLightSidebar(listContainer, insertAfterItem);

    return {
      listContainer,
      insertAfterItem,
      referenceItem: insertAfterItem,
      isCollapsed,
      isLightTheme,
    };
  }

  return null;
};

const hideSidebarTooltip = (): void => {
  const existing = document.getElementById(ELEMENT_IDS.sidebarHistoryTooltip);
  if (existing) existing.remove();
};

const showSidebarTooltip = (anchor: HTMLElement): void => {
  hideSidebarTooltip();
  const rect = anchor.getBoundingClientRect();
  if (rect.width === 0 && rect.height === 0) return;

  const tip = document.createElement('div');
  tip.id = ELEMENT_IDS.sidebarHistoryTooltip;
  tip.className = 'tt-sidebar-history-tooltip';
  tip.textContent = 'Sticky';
  tip.style.setProperty('position', 'fixed', 'important');
  tip.style.setProperty('left', `${Math.round(rect.right + 10)}px`, 'important');
  tip.style.setProperty('top', `${Math.round(rect.top + rect.height / 2)}px`, 'important');
  tip.style.setProperty('transform', 'translateY(-50%)', 'important');
  tip.style.setProperty('z-index', '999990', 'important');
  tip.style.setProperty('pointer-events', 'none', 'important');
  tip.style.setProperty('background-color', '#252525', 'important');
  tip.style.setProperty('color', '#ffffff', 'important');
  tip.style.setProperty('border', '1px solid rgba(255, 255, 255, 0.14)', 'important');
  tip.style.setProperty('border-radius', '8px', 'important');
  tip.style.setProperty('padding', '6px 10px', 'important');
  tip.style.setProperty('font-family', 'sans-serif', 'important');
  tip.style.setProperty('font-size', '12px', 'important');
  tip.style.setProperty('font-weight', '600', 'important');
  tip.style.setProperty('white-space', 'nowrap', 'important');
  tip.style.setProperty('box-shadow', 'none', 'important');
  document.body.appendChild(tip);
};

/**
 * Applies all visual colors & SVG strokes directly inline with `!important`
 * so the button stays 100% visible even under strict TikTok CSP or high-specificity resets.
 */
const applySidebarButtonVisualState = (btn: HTMLButtonElement): void => {
  const isLight = btn.dataset.theme === 'light';
  const isActive = btn.dataset.active === 'true';

  const fgColor = isActive
    ? '#fe2c55'
    : isLight
      ? isHovered
        ? '#161823'
        : 'rgba(22, 24, 35, 0.9)'
      : isHovered
        ? '#ffffff'
        : 'rgba(255, 255, 255, 0.92)';

  const bgColor = isHovered
    ? isLight
      ? 'rgba(22, 24, 35, 0.06)'
      : 'rgba(255, 255, 255, 0.08)'
    : 'transparent';

  btn.style.setProperty('color', fgColor, 'important');
  btn.style.setProperty('background-color', bgColor, 'important');
  btn.style.setProperty('background', bgColor, 'important');

  const iconWrap = btn.querySelector('.tt-sidebar-history-icon') as HTMLElement | null;
  if (iconWrap) {
    iconWrap.style.setProperty('color', fgColor, 'important');
  }

  const svg = btn.querySelector('svg') as SVGElement | null;
  if (svg) {
    svg.style.setProperty('display', 'block', 'important');
    svg.style.setProperty('width', '24px', 'important');
    svg.style.setProperty('height', '24px', 'important');
    svg.style.setProperty('stroke', fgColor, 'important');
    svg.style.setProperty('fill', 'none', 'important');
    svg.style.setProperty('opacity', '1', 'important');
    svg.style.setProperty('visibility', 'visible', 'important');
  }

  const peel = btn.querySelector('.tt-sticky-peel') as SVGElement | null;
  if (peel) {
    const peelColor = isActive ? '#25f4ee' : isHovered ? '#fe2c55' : fgColor;
    peel.style.setProperty('stroke', peelColor, 'important');
  }

  const labelSpan = btn.querySelector('.tt-sidebar-history-label') as HTMLElement | null;
  if (labelSpan) {
    labelSpan.style.setProperty('color', fgColor, 'important');
  }
};

const applySidebarButtonLayout = (
  wrapper: HTMLElement,
  btn: HTMLButtonElement,
  iconWrap: HTMLSpanElement,
  labelSpan: HTMLSpanElement,
  slot: SideNavSlot
): void => {
  const refRect = slot.referenceItem.getBoundingClientRect();
  const targetHeight =
    refRect.height >= 36 && refRect.height <= 56 ? `${Math.round(refRect.height)}px` : '44px';

  // Match the exact horizontal icon inset & label gap of TikTok's adjacent sidebar item
  let expandedPadLeft = 8;
  let expandedGap = 12;
  let matchedFontSize = '16px';
  let matchedFontWeight = '600';
  if (!slot.isCollapsed && refRect.width > 0) {
    const refIcon = slot.referenceItem.querySelector('svg');
    const refIconRect = refIcon?.getBoundingClientRect();
    if (refIconRect && refIconRect.width > 0) {
      // Align our 24px iconWrap to the exact horizontal center of TikTok's reference icon
      const refCenterX = refIconRect.left + refIconRect.width / 2 - refRect.left;
      const computedInset = Math.round(refCenterX - 12);
      if (computedInset >= 0 && computedInset <= 32) {
        expandedPadLeft = computedInset;
      }
      const refTextEl = Array.from(slot.referenceItem.querySelectorAll('span, p, div')).find(
        (el) => {
          if (el.children.length > 0) return false;
          const txt = (el.textContent || '').trim();
          if (txt.length < 2) return false;
          const r = el.getBoundingClientRect();
          return r.width > 0 && r.left >= refIconRect.right - 2;
        }
      );
      if (refTextEl) {
        const textRect = refTextEl.getBoundingClientRect();
        // Match the exact left edge of TikTok's sibling label text
        const measuredGap = Math.round(textRect.left - (refRect.left + expandedPadLeft + 24));
        if (measuredGap >= 6 && measuredGap <= 28) {
          expandedGap = measuredGap;
        }
        try {
          const textStyle = window.getComputedStyle(refTextEl);
          if (textStyle.fontSize) matchedFontSize = textStyle.fontSize;
          if (textStyle.fontWeight) matchedFontWeight = textStyle.fontWeight;
        } catch {
          // Keep defaults
        }
      }
    }
  }

  wrapper.style.setProperty('width', '100%', 'important');
  wrapper.style.setProperty('display', 'flex', 'important');
  wrapper.style.setProperty('align-items', 'center', 'important');
  wrapper.style.setProperty('justify-content', slot.isCollapsed ? 'center' : 'stretch', 'important');
  wrapper.style.setProperty('box-sizing', 'border-box', 'important');
  wrapper.style.setProperty('list-style', 'none', 'important');
  wrapper.style.setProperty('margin', '0', 'important');
  wrapper.style.setProperty('padding', '0', 'important');
  wrapper.style.setProperty('opacity', '1', 'important');
  wrapper.style.setProperty('visibility', 'visible', 'important');

  btn.dataset.collapsed = String(slot.isCollapsed);
  btn.dataset.theme = slot.isLightTheme ? 'light' : 'dark';
  btn.dataset.active = String(isHistoryModalActive);

  btn.style.setProperty('display', 'inline-flex', 'important');
  btn.style.setProperty('align-items', 'center', 'important');
  btn.style.setProperty('justify-content', slot.isCollapsed ? 'center' : 'flex-start', 'important');
  btn.style.setProperty('height', targetHeight, 'important');
  btn.style.setProperty('width', slot.isCollapsed ? '40px' : '100%', 'important');
  btn.style.setProperty('min-width', slot.isCollapsed ? '40px' : '0', 'important');
  btn.style.setProperty('padding', slot.isCollapsed ? '0' : `0 12px 0 ${expandedPadLeft}px`, 'important');
  btn.style.setProperty('gap', slot.isCollapsed ? '0' : `${expandedGap}px`, 'important');
  btn.style.setProperty('border', 'none', 'important');
  btn.style.setProperty('border-radius', '8px', 'important');
  btn.style.setProperty('outline', 'none', 'important');
  btn.style.setProperty('box-shadow', 'none', 'important');
  btn.style.setProperty('cursor', 'pointer', 'important');
  btn.style.setProperty('box-sizing', 'border-box', 'important');
  btn.style.setProperty('font-family', 'inherit', 'important');
  btn.style.setProperty('font-size', matchedFontSize, 'important');
  btn.style.setProperty('font-weight', matchedFontWeight, 'important');
  btn.style.setProperty('line-height', '1.2', 'important');
  btn.style.setProperty('opacity', '1', 'important');
  btn.style.setProperty('visibility', 'visible', 'important');
  btn.style.setProperty('overflow', 'visible', 'important');
  btn.style.setProperty('position', 'relative', 'important');
  btn.style.setProperty('z-index', '2', 'important');

  iconWrap.style.setProperty('display', 'inline-flex', 'important');
  iconWrap.style.setProperty('align-items', 'center', 'important');
  iconWrap.style.setProperty('justify-content', 'center', 'important');
  iconWrap.style.setProperty('width', '24px', 'important');
  iconWrap.style.setProperty('height', '24px', 'important');
  iconWrap.style.setProperty('flex-shrink', '0', 'important');
  iconWrap.style.setProperty('opacity', '1', 'important');
  iconWrap.style.setProperty('visibility', 'visible', 'important');

  labelSpan.style.setProperty('display', slot.isCollapsed ? 'none' : 'inline-block', 'important');
  labelSpan.style.setProperty('font-size', matchedFontSize, 'important');
  labelSpan.style.setProperty('font-weight', matchedFontWeight, 'important');
  labelSpan.style.setProperty('white-space', 'nowrap', 'important');
  labelSpan.style.setProperty('overflow', 'hidden', 'important');
  labelSpan.style.setProperty('text-overflow', 'ellipsis', 'important');
  labelSpan.style.setProperty('opacity', '1', 'important');
  labelSpan.style.setProperty('visibility', 'visible', 'important');
  labelSpan.textContent = t('downloadHistoryNavLabel');

  const badgeEl = btn.querySelector('.tt-sidebar-history-badge') as HTMLSpanElement | null;
  if (badgeEl) {
    let seenHubBadge = false;
    try {
      seenHubBadge = localStorage.getItem(STORAGE_KEYS.seenHubNewBadge) === '1';
    } catch {
      seenHubBadge = false;
    }
    badgeEl.style.setProperty(
      'display',
      slot.isCollapsed || seenHubBadge ? 'none' : 'inline-flex',
      'important'
    );
  }

  btn.title = 'Sticky';
  btn.setAttribute('aria-label', 'Sticky');
  applySidebarButtonVisualState(btn);
};

export const setSidebarHistoryButtonActive = (active: boolean): void => {
  isHistoryModalActive = active;
  if (active) {
    hideSidebarTooltip();
    try {
      localStorage.setItem(STORAGE_KEYS.seenHubNewBadge, '1');
    } catch {
      // Ignore storage errors
    }
    const badgeEl = document.querySelector(
      `#${ELEMENT_IDS.sidebarHistoryButton} .tt-sidebar-history-badge`
    ) as HTMLElement | null;
    if (badgeEl) {
      badgeEl.style.setProperty('display', 'none', 'important');
    }
  }
  const btn = document.getElementById(ELEMENT_IDS.sidebarHistoryButton) as HTMLButtonElement | null;
  if (btn) {
    btn.dataset.active = String(active);
    applySidebarButtonVisualState(btn);
  }
  const mobileBtn = document.getElementById(ELEMENT_IDS.mobileHistoryButton);
  if (mobileBtn) {
    mobileBtn.dataset.active = String(active);
  }
};

export const updateSidebarHistoryButtonTranslation = (): void => {
  const btn = document.getElementById(ELEMENT_IDS.sidebarHistoryButton) as HTMLButtonElement | null;
  if (btn) {
    btn.title = t('downloadHistoryTitle');
    btn.setAttribute('aria-label', t('downloadHistoryTitle'));
    const labelSpan = btn.querySelector('.tt-sidebar-history-label');
    if (labelSpan) {
      labelSpan.textContent = t('downloadHistoryNavLabel');
    }
  }
  const mobileBtn = document.getElementById(
    ELEMENT_IDS.mobileHistoryButton
  ) as HTMLButtonElement | null;
  if (mobileBtn) {
    mobileBtn.title = t('downloadHistoryTitle');
    mobileBtn.setAttribute('aria-label', t('downloadHistoryTitle'));
  }
};

export const removeSidebarHistoryButton = (): void => {
  isHovered = false;
  hideSidebarTooltip();
  const existing = document.getElementById(ELEMENT_IDS.sidebarHistoryNavItem);
  if (existing) existing.remove();
};

/**
 * Ensures the Sticky grid history icon is cleanly injected into TikTok's desktop left sidebar
 * (adapting automatically to collapsed icon-only vs expanded icon+label layouts).
 */
export const syncSidebarHistoryButton = (onOpenHistory: () => void): void => {
  currentClickHandler = onOpenHistory;

  if (isMobileDevice()) {
    removeSidebarHistoryButton();
    return;
  }

  ensureModalAnimationsStyle();

  const slot = findTikTokSideNavSlot();
  if (!slot) {
    return;
  }

  let wrapper = document.getElementById(ELEMENT_IDS.sidebarHistoryNavItem) as HTMLElement | null;
  let btn = document.getElementById(ELEMENT_IDS.sidebarHistoryButton) as HTMLButtonElement | null;
  let iconWrap = btn?.querySelector('.tt-sidebar-history-icon') as HTMLSpanElement | null;
  let labelSpan = btn?.querySelector('.tt-sidebar-history-label') as HTMLSpanElement | null;

  // Recreate cleanly if React swapped the container or tag structure
  if (wrapper && wrapper.parentElement !== slot.listContainer) {
    wrapper.remove();
    wrapper = null;
    btn = null;
    iconWrap = null;
    labelSpan = null;
  }

  if (!wrapper || !btn || !iconWrap || !labelSpan) {
    const wrapperTag = slot.referenceItem.tagName === 'LI' ? 'li' : 'div';
    wrapper = document.createElement(wrapperTag);
    wrapper.id = ELEMENT_IDS.sidebarHistoryNavItem;
    wrapper.className = 'tt-sidebar-history-nav-item';

    btn = document.createElement('button');
    btn.type = 'button';
    btn.id = ELEMENT_IDS.sidebarHistoryButton;
    btn.className = 'tt-sidebar-history-btn';

    iconWrap = document.createElement('span');
    iconWrap.className = 'tt-sidebar-history-icon';
    iconWrap.appendChild(createSvgElement(SVG_STICKY_GRID_GRADIENT));

    labelSpan = document.createElement('span');
    labelSpan.className = 'tt-sidebar-history-label';

    const badgeSpan = document.createElement('span');
    badgeSpan.className = 'tt-sidebar-history-badge tt-new-feature-badge';
    badgeSpan.textContent = t('badgeNew');
    badgeSpan.style.setProperty('margin-left', 'auto', 'important');

    btn.appendChild(iconWrap);
    btn.appendChild(labelSpan);
    btn.appendChild(badgeSpan);

    const capturedBtn = btn;
    btn.addEventListener('mouseenter', () => {
      isHovered = true;
      applySidebarButtonVisualState(capturedBtn);
      if (capturedBtn.dataset.collapsed === 'true' && !isHistoryModalActive) {
        showSidebarTooltip(capturedBtn);
      }
    });
    btn.addEventListener('mouseleave', () => {
      isHovered = false;
      applySidebarButtonVisualState(capturedBtn);
      hideSidebarTooltip();
    });
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      hideSidebarTooltip();
      currentClickHandler?.();
    });

    wrapper.appendChild(btn);

    if (slot.insertAfterItem && slot.insertAfterItem.parentElement === slot.listContainer) {
      slot.listContainer.insertBefore(wrapper, slot.insertAfterItem.nextSibling);
    } else {
      slot.listContainer.appendChild(wrapper);
    }
  }

  applySidebarButtonLayout(wrapper, btn, iconWrap, labelSpan, slot);
};
