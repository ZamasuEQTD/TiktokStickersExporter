import { isMobileDevice } from './device';
import { isPureTime, parseSeparatorDate } from './dates';
import { t } from './i18n';
import { isChatMediaImage, queryChatMediaImages } from './mediaDetect';
import { TIKTOK_SELECTORS } from './selectors';
import { getStickerId, isNewerStickerUrl, loadConversationScanState, saveConversationScanState } from './storage';
import type { ConversationScanState, ScannedStickerRecord } from './types';

const isInsideSidebarOrNav = (el: HTMLElement): boolean =>
  Boolean(
    el.closest(
      `${TIKTOK_SELECTORS.conversationList}, nav, [role="navigation"], [data-e2e="nav-sidebar"]`
    )
  );

const isValidChatHeaderBar = (el: HTMLElement): boolean => {
  if (el === document.body || el === document.documentElement) return false;
  if (isInsideSidebarOrNav(el)) return false;
  if (
    el.querySelector(
      `${TIKTOK_SELECTORS.stickerImg}, ${TIKTOK_SELECTORS.timeSeparator}, [contenteditable="true"], textarea`
    )
  ) {
    return false;
  }
  const rect = el.getBoundingClientRect();
  if (rect.width === 0 && rect.height === 0) return false;
  return (
    rect.top >= -4 &&
    rect.top < 160 &&
    rect.height >= 40 &&
    rect.height <= 125 &&
    rect.width >= 240
  );
};

/**
 * Resilient chat header lookup that works even when TikTok renames obfuscated CSS classes.
 */
export const findChatHeader = (): HTMLElement | null => {
  // 1. Fast path: known TikTok selectors
  const direct = document.querySelector(TIKTOK_SELECTORS.chatHeader) as HTMLElement | null;
  if (direct) return direct;

  // 2. Stable data-e2e markers inside the chat header (survives Emotion CSS hash renames)
  const e2eMarker = document.querySelector(
    '[data-e2e="top-chat-avatar"], [data-e2e="dm-new-chat-nickname"], [data-e2e="chat-uniqueid"]'
  ) as HTMLElement | null;
  if (e2eMarker) {
    const profileWrap = (e2eMarker.closest('[role="link"]') ||
      e2eMarker.closest('a[href*="/@"]')) as HTMLElement | null;
    if (profileWrap && profileWrap.parentElement && profileWrap.parentElement !== document.body) {
      return profileWrap.parentElement;
    }
    let cur: HTMLElement | null = e2eMarker.parentElement;
    for (
      let depth = 0;
      cur && cur !== document.body && depth < 5;
      depth++, cur = cur.parentElement
    ) {
      if (isValidChatHeaderBar(cur)) return cur;
    }
  }

  // 3. Semantic fallback: locate the active chat contact link (a[href*="/@"]) outside sidebar/nav
  const profileLinks = Array.from(document.querySelectorAll('a[href*="/@"]')) as HTMLAnchorElement[];
  for (const link of profileLinks) {
    if (isInsideSidebarOrNav(link)) continue;
    const linkRect = link.getBoundingClientRect();
    if (linkRect.width > 0 && (linkRect.top < -4 || linkRect.top > 150)) continue;

    let cur: HTMLElement | null = link.parentElement;
    let best: HTMLElement | null = null;
    for (
      let depth = 0;
      cur && cur !== document.body && depth < 6;
      depth++, cur = cur.parentElement
    ) {
      if (isValidChatHeaderBar(cur)) {
        best = cur;
      }
    }
    if (best) return best;
  }

  return null;
};

export function getActiveConversationId(): string {
  const headerContainer = findChatHeader();
  if (headerContainer) {
    const profileLink = headerContainer.querySelector('a[href*="/@"]') as HTMLAnchorElement | null;
    if (profileLink && profileLink.getAttribute('href')) {
      const match = profileLink.getAttribute('href')!.match(/@([^/?#]+)/);
      if (match && match[1]) return match[1];
    }
    const anyLink = headerContainer.querySelector('a') as HTMLAnchorElement | null;
    if (anyLink && anyLink.getAttribute('href')) {
      const href = anyLink.getAttribute('href')!;
      if (href.includes('@')) {
        const match = href.match(/@([^/?#]+)/);
        if (match && match[1]) return match[1];
      }
    }
    const titleEl = headerContainer.querySelector(
      'h1, h2, h3, h4, span[class*="Title"], span[class*="Name"], p[class*="Name"]'
    );
    if (titleEl && titleEl.textContent && titleEl.textContent.trim()) {
      return titleEl.textContent.trim().replace(/\s+/g, '_');
    }
  }

  const urlParams = new URLSearchParams(window.location.search);
  const cid = urlParams.get('conversation_id') || urlParams.get('cid');
  if (cid) return cid;

  const activeItem = document.querySelector(TIKTOK_SELECTORS.activeConversationItem);
  if (activeItem) {
    const link = activeItem.querySelector('a[href*="/@"]') as HTMLAnchorElement | null;
    if (link && link.getAttribute('href')) {
      const m = link.getAttribute('href')!.match(/@([^/?#]+)/);
      if (m && m[1]) return m[1];
    }
    if (activeItem.textContent && activeItem.textContent.trim()) {
      return activeItem.textContent.trim().slice(0, 30).replace(/\s+/g, '_');
    }
  }

  return 'current_chat';
}

export function getActiveConversationLabel(): string | undefined {
  const headerContainer = findChatHeader();
  if (headerContainer) {
    const profileLink = headerContainer.querySelector('a[href*="/@"]') as HTMLAnchorElement | null;
    const linkText = profileLink?.textContent?.trim();
    if (linkText) return linkText;

    const titleEl = headerContainer.querySelector(
      'h1, h2, h3, h4, span[class*="Title"], span[class*="Name"], p[class*="Name"], a'
    );
    const titleText = titleEl?.textContent?.trim();
    if (titleText) return titleText;
  }

  const activeItem = document.querySelector(TIKTOK_SELECTORS.activeConversationItem);
  if (activeItem) {
    const nameEl = activeItem.querySelector(
      '[class*="Name"], [class*="name"], [class*="Title"], [class*="title"], a'
    );
    const nameText = nameEl?.textContent?.trim();
    if (nameText) return nameText;
  }

  return undefined;
}

export const getStickerMessageContext = (
  img: HTMLImageElement
): { text?: string; time?: string } => {
  const context: { text?: string; time?: string } = {};
  let el = img.parentElement;
  let depth = 0;
  while (el && el !== document.body && depth < 5) {
    if (!context.time) {
      const timeEl = el.querySelector('time, [class*="Time"], [class*="Date"]');
      if (timeEl && timeEl.textContent) {
        context.time = timeEl.textContent.trim();
      }
    }
    if (!context.text) {
      const textEl = el.querySelector('p, span[class*="Text"], div[class*="Text"]');
      if (textEl && textEl.textContent && textEl.textContent.trim()) {
        context.text = textEl.textContent.trim().slice(0, 100);
      }
    }
    el = el.parentElement;
    depth++;
  }
  return context;
};

export interface RegisterStickersOptions {
  root?: ParentNode;
  state?: ConversationScanState;
  existingMap?: Map<string, ScannedStickerRecord>;
  skipSave?: boolean;
}

export const registerStickersFromDOM = (
  convId: string,
  seenIdsOut?: Set<string>,
  options?: RegisterStickersOptions
): ConversationScanState => {
  const state = options?.state ?? loadConversationScanState(convId);
  let existingMap = options?.existingMap;
  if (!existingMap) {
    existingMap = new Map<string, ScannedStickerRecord>();
    for (const s of state.stickers) {
      existingMap.set(s.id, s);
    }
  }

  const queryRoot: ParentNode = options?.root ?? document;
  const items = Array.from(
    queryRoot.querySelectorAll(`${TIKTOK_SELECTORS.timeSeparator}, img`)
  );
  let currentDateKey: string | undefined = undefined;
  let currentRawTime: string | undefined = undefined;
  let changed = false;

  for (const item of items) {
    if (
      item.matches(TIKTOK_SELECTORS.timeSeparator) ||
      item.closest(TIKTOK_SELECTORS.timeSeparator)
    ) {
      const sepEl = item.matches(TIKTOK_SELECTORS.timeSeparator)
        ? item
        : item.closest(TIKTOK_SELECTORS.timeSeparator);
      const text = sepEl?.textContent?.trim() || '';
      if (text) {
        const parsed = parseSeparatorDate(text);
        currentDateKey = parsed.dateKey;
        currentRawTime = parsed.time;
      }
      continue;
    }

    if (item.tagName === 'IMG' && isChatMediaImage(item as HTMLImageElement)) {
      const img = item as HTMLImageElement;
      const id = getStickerId(img.src);
      if (seenIdsOut) {
        seenIdsOut.add(id);
      }
      const existing = existingMap.get(id);
      if (existing) {
        let recChanged = false;
        if (existing.deletedFromChat) {
          delete existing.deletedFromChat;
          recChanged = true;
        }
        if (isNewerStickerUrl(img.src, existing.url)) {
          existing.url = img.src;
          recChanged = true;
        }
        if (
          (!existing.dateKey ||
            existing.dateKey === t('otherDates') ||
            isPureTime(existing.dateKey)) &&
          currentDateKey
        ) {
          existing.dateKey = currentDateKey;
          if (currentRawTime && !existing.time) existing.time = currentRawTime;
          recChanged = true;
        }
        if (recChanged) changed = true;
      } else {
        const ctx = getStickerMessageContext(img);
        const record: ScannedStickerRecord = {
          id,
          url: img.src,
          text: ctx.text,
          time: ctx.time || currentRawTime,
          dateKey: currentDateKey,
          discoveredAt: Date.now(),
        };
        state.stickers.push(record);
        existingMap.set(id, record);
        changed = true;
      }
    }
  }

  if (changed && !options?.skipSave) {
    saveConversationScanState(state);
  }
  return state;
};

export const findChatScrollable = (): HTMLElement | null => {
  const stickers = queryChatMediaImages();
  for (const sticker of stickers) {
    let p = sticker.parentElement;
    while (p && p !== document.body) {
      const style = window.getComputedStyle(p);
      if (
        (style.overflowY === 'auto' || style.overflowY === 'scroll') &&
        p.scrollHeight > p.clientHeight
      ) {
        return p;
      }
      p = p.parentElement;
    }
  }

  const chatElements = document.querySelectorAll(TIKTOK_SELECTORS.chatMessageElements);
  for (const el of Array.from(chatElements)) {
    let p: HTMLElement | null = el as HTMLElement;
    while (p && p !== document.body) {
      const style = window.getComputedStyle(p);
      if (
        (style.overflowY === 'auto' || style.overflowY === 'scroll') &&
        p.scrollHeight > p.clientHeight
      ) {
        return p;
      }
      p = p.parentElement;
    }
  }

  const header = findChatHeader();
  if (header && header.parentElement) {
    const scrollables = Array.from(header.parentElement.querySelectorAll('div')).filter((el) => {
      const style = window.getComputedStyle(el);
      return (
        (style.overflowY === 'auto' || style.overflowY === 'scroll') &&
        el.scrollHeight > el.clientHeight
      );
    });
    if (scrollables.length > 0) return scrollables[0];
  }

  return null;
};

export const triggerScrollToTop = (container: HTMLElement): void => {
  container.scrollTop = 0;
  try {
    container.scrollBy({ top: -1000, behavior: 'instant' });
  } catch {
    // Ignore unsupported scrollBy options
  }

  let parent = container.parentElement;
  while (parent && parent !== document.body) {
    const style = window.getComputedStyle(parent);
    if (
      (style.overflowY === 'auto' || style.overflowY === 'scroll') &&
      parent.scrollHeight > parent.clientHeight
    ) {
      parent.scrollTop = 0;
    }
    parent = parent.parentElement;
  }

  const firstChild = container.firstElementChild as HTMLElement | null;
  if (firstChild && typeof firstChild.scrollIntoView === 'function') {
    try {
      firstChild.scrollIntoView({ block: 'start', behavior: 'instant' });
    } catch {
      // Ignore
    }
  }

  container.dispatchEvent(new Event('scroll', { bubbles: true, cancelable: true }));
  container.dispatchEvent(new UIEvent('scroll', { bubbles: true }));

  try {
    container.dispatchEvent(
      new WheelEvent('wheel', { deltaY: -600, deltaMode: 0, bubbles: true, cancelable: true })
    );
  } catch {
    // Ignore
  }
};

let cachedUniversalEl: Element | null = null;
let cachedUniversalResult: boolean | null = null;
let cachedSigiEl: Element | null = null;
let cachedSigiResult: boolean | null = null;

export const resetSessionDetectionCache = (): void => {
  cachedUniversalEl = null;
  cachedUniversalResult = null;
  cachedSigiEl = null;
  cachedSigiResult = null;
};

const evaluateUniversalHydrationLogin = (): boolean | null => {
  const universalScript = document.getElementById('__UNIVERSAL_DATA_FOR_REHYDRATION__');
  if (!universalScript) {
    cachedUniversalEl = null;
    cachedUniversalResult = null;
    return null;
  }
  if (universalScript === cachedUniversalEl) {
    return cachedUniversalResult;
  }

  cachedUniversalEl = universalScript;
  cachedUniversalResult = null;
  try {
    if (universalScript.textContent) {
      const data = JSON.parse(universalScript.textContent);
      const scope = data?.['__DEFAULT_SCOPE__'] || {};
      const userObj = scope['webapp.user-info'] || scope['webapp.app-context']?.user;
      if (userObj && (userObj.id || userObj.secUid || userObj.uniqueId || userObj.uid)) {
        cachedUniversalResult = true;
      } else {
        const appCtx = scope['webapp.app-context'];
        if (appCtx && !userObj && appCtx.isLoggedIn === false) {
          cachedUniversalResult = false;
        }
      }
    }
  } catch {
    // Ignore malformed SSR payload
  }
  return cachedUniversalResult;
};

const evaluateSigiStateLogin = (): boolean | null => {
  const sigiScript = document.getElementById('SIGI_STATE');
  if (!sigiScript) {
    cachedSigiEl = null;
    cachedSigiResult = null;
    return null;
  }
  if (sigiScript === cachedSigiEl) {
    return cachedSigiResult;
  }

  cachedSigiEl = sigiScript;
  cachedSigiResult = null;
  try {
    if (sigiScript.textContent) {
      const data = JSON.parse(sigiScript.textContent);
      const user = data?.AppContext?.user || data?.UserModule?.currentUser;
      if (user && (user.secUid || user.id || user.uid || user.uniqueId)) {
        cachedSigiResult = true;
      }
    }
  } catch {
    // Ignore malformed SIGI payload
  }
  return cachedSigiResult;
};

export const isTikTokUserLoggedIn = (): boolean => {
  if (isMobileDevice()) {
    const mobileProfileTab = document.querySelector(TIKTOK_SELECTORS.mobileProfileTab);
    if (mobileProfileTab) {
      const hasAvatarImg = !!mobileProfileTab.querySelector('img');
      const href = mobileProfileTab.getAttribute('href') || '';
      const isPersonalProfileLink = href.startsWith('/@');
      if (hasAvatarImg || isPersonalProfileLink) {
        return true;
      }
    }

    const hasLoginPrompt = Array.from(
      document.querySelectorAll('button, a, div[role="button"]')
    ).some((el) => {
      const txt = (el.textContent || '').trim().toLowerCase();
      return txt === 'iniciar sesión' || txt === 'log in' || txt === 'inicia sesión';
    });
    if (hasLoginPrompt) {
      return false;
    }
  } else {
    const loginIndicator = document.querySelector(TIKTOK_SELECTORS.desktopLoginIndicator);
    if (loginIndicator) {
      return false;
    }

    const desktopProfile = document.querySelector(TIKTOK_SELECTORS.desktopProfile);
    if (desktopProfile) {
      return true;
    }
  }

  const universalLogin = evaluateUniversalHydrationLogin();
  if (universalLogin !== null) {
    return universalLogin;
  }

  const sigiLogin = evaluateSigiStateLogin();
  if (sigiLogin !== null) {
    return sigiLogin;
  }

  if (typeof document !== 'undefined' && document.cookie) {
    if (/(?:^|;\s*)(?:sessionid=|sid_tt=|login_status=1(?:;|$))/.test(document.cookie)) {
      return true;
    }
  }

  return false;
};
