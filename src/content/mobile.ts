import browser from 'webextension-polyfill';
import { isMobileDevice } from './device';
import { t } from './i18n';
import { CSS_CLASSES, ELEMENT_IDS, TIKTOK_SELECTORS } from './selectors';
import { runtimeState } from './state';
import {
  createSvgElement,
  setElementSvg,
  SVG_ARROW_LEFT,
  SVG_CHAT_BUBBLE,
  SVG_CHEVRON_RIGHT,
} from './ui/icons';

export const enforceDesktopViewport = (): void => {
  if (!isMobileDevice() || !window.location.pathname.startsWith('/messages')) return;
  try {
    let meta = document.querySelector('meta[name="viewport"]') as HTMLMetaElement | null;
    if (!meta) {
      meta = document.createElement('meta');
      meta.name = 'viewport';
      document.head.appendChild(meta);
    }
    meta.setAttribute('data-forced-desktop', 'true');
    meta.content = 'width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no';
  } catch (e) {
    console.error('Error ajustando viewport:', e);
  }
};

export const setupMobileEnhancements = (): void => {
  if (!isMobileDevice()) return;

  if (!window.location.pathname.startsWith('/messages')) {
    const styleEl = document.getElementById(ELEMENT_IDS.mobileEnhancementStyles);
    if (styleEl) {
      styleEl.remove();
    }
    return;
  }

  if (!runtimeState.mobileTouchEventsAttached) {
    runtimeState.mobileTouchEventsAttached = true;
    document.addEventListener(
      'touchstart',
      (e) => {
        if (window.location.pathname.startsWith('/messages') && e.touches && e.touches.length > 1) {
          e.preventDefault();
        }
      },
      { passive: false }
    );

    document.addEventListener('gesturestart', (e) => {
      if (window.location.pathname.startsWith('/messages')) {
        e.preventDefault();
      }
    });

    let lastTouchEnd = 0;
    document.addEventListener(
      'touchend',
      (e) => {
        if (window.location.pathname.startsWith('/messages')) {
          const now = Date.now();
          if (now - lastTouchEnd <= 300) {
            e.preventDefault();
          }
          lastTouchEnd = now;
        }
      },
      { passive: false }
    );
  }

  if (!document.getElementById(ELEMENT_IDS.mobileEnhancementStyles)) {
    const style = document.createElement('style');
    style.id = ELEMENT_IDS.mobileEnhancementStyles;
    style.textContent = `
      html, body {
        touch-action: pan-x pan-y !important;
      }
      /* Ocultar barra superior de escritorio para ganar espacio vertical */
      #app-header {
        display: none !important;
      }
      /* Quitar la barra lateral izquierda por completo y alinear al borde izquierdo (0px) */
      div[class*="DivAnimationCover"],
      div[class*="DivFixedContentContainer"],
      div[class*="DivScrollingContentContainer"] {
        display: none !important;
        width: 0 !important;
        min-width: 0 !important;
        max-width: 0 !important;
      }
      div[class*="BaseBodyContainer"] {
        padding: 0 !important;
        margin: 0 !important;
      }
      div[class*="DivSideNavPlaceholderContainer"],
      div[class*="DivSideNavContainer"] {
        width: 100vw !important;
        max-width: 100vw !important;
        min-width: 100vw !important;
        left: 0 !important;
        margin: 0 !important;
        padding: 0 !important;
      }
      div[class*="DivDrawerContainer"],
      div[class*="DivMessageDrawerContainer"] {
        left: 0 !important;
        margin-left: 0 !important;
        transform: none !important;
      }

      /* VISTA 1: Lista de conversaciones (cuando NO hay chat individual abierto) */
      body:not(.tt-chat-active) div[class*="DivSideNavPlaceholderContainer"],
      body:not(.tt-chat-active) div[class*="DivSideNavContainer"],
      body:not(.tt-chat-active) div[class*="DivDrawerContainer"],
      body:not(.tt-chat-active) div[class*="DivMessageDrawerContainer"],
      body:not(.tt-chat-active) div[class*="DivConversationListContainer"],
      body:not(.tt-chat-active) div[data-e2e="dm-new-conversation-list"],
      body:not(.tt-chat-active) div[class*="DivV3AnimRoot"],
      body:not(.tt-chat-active) div[class*="DivV3AnimLeftColumn"],
      body:not(.tt-chat-active) div[class*="DivV3AnimLeftContentArea"] {
        width: 100vw !important;
        max-width: 100vw !important;
        min-width: 100vw !important;
        box-sizing: border-box !important;
      }
      body:not(.tt-chat-active) div[data-e2e="dm-new-conversation-list"] > div {
        width: 100% !important;
        box-sizing: border-box !important;
      }
      body:not(.tt-chat-active) #main-content-messages {
        display: none !important;
      }

      /* VISTA 2: Chat activo (al abrir una conversación) */
      body.tt-chat-active div[class*="DivSideNavPlaceholderContainer"],
      body.tt-chat-active div[class*="DivSideNavContainer"],
      body.tt-chat-active div[class*="DivDrawerContainer"],
      body.tt-chat-active div[class*="DivMessageDrawerContainer"],
      body.tt-chat-active div[class*="DivConversationListContainer"],
      body.tt-chat-active div[data-e2e="dm-new-conversation-list"],
      body.tt-chat-active div[class*="DivV3AnimRoot"],
      body.tt-chat-active div[class*="DivV3AnimLeftColumn"],
      body.tt-chat-active div[class*="DivV3AnimLeftContentArea"] {
        display: none !important;
      }
      body.tt-chat-active #main-content-messages,
      body.tt-chat-active div[class*="DivFullSideNavLayout"],
      body.tt-chat-active div[class*="DivChatBox"],
      body.tt-chat-active div[class*="DivMessagesContainer"],
      body.tt-chat-active div[class*="DivChatRoom"],
      body.tt-chat-active div[class*="DivChatContainer"] {
        display: flex !important;
        width: 100vw !important;
        max-width: 100vw !important;
        min-width: 100vw !important;
        margin: 0 !important;
        padding: 0 !important;
        flex: 1 1 auto !important;
        box-sizing: border-box !important;
      }

      /* UNIFICACIÓN DE COLOR DE FONDO ENTRE HEADER Y LISTA (#121212) SOLO EN MENSAJES */
      body:not(.tt-chat-active) div[class*="DivMessageDrawerContainer"],
      body:not(.tt-chat-active) div[class*="DivConversationListContainer"],
      body:not(.tt-chat-active) div[data-e2e="dm-new-conversation-list"],
      body:not(.tt-chat-active) div[class*="DivConversationListHeader"],
      body:not(.tt-chat-active) div[class*="DivChatRoomListHeader"],
      body:not(.tt-chat-active) div[class*="DivDrawerHeader"] {
        background-color: #121212 !important;
      }

      /* ESTILOS PERSONALIZADOS DE LA LISTA DE CHATS EN MÓVIL */
      body:not(.tt-chat-active) div[data-e2e="dm-new-conversation-list"] {
        padding: 8px 12px !important;
        background-color: #121212 !important;
        box-sizing: border-box !important;
        width: 100vw !important;
        max-width: 100vw !important;
      }
      /* Items de conversación: EXPANDIR AL 100% DEL ANCHO */
      body:not(.tt-chat-active) div[class*="DivConversationWrap"],
      body:not(.tt-chat-active) div[class*="DivConversationList"],
      body:not(.tt-chat-active) div[class*="DivItemContainer"],
      body:not(.tt-chat-active) div[data-e2e="dm-new-conversation-list"] > div,
      body:not(.tt-chat-active) div[data-e2e="dm-new-conversation-list"] a,
      body:not(.tt-chat-active) div[data-e2e="dm-new-conversation-list"] [role="listitem"],
      body:not(.tt-chat-active) [class*="ConversationItem"],
      body:not(.tt-chat-active) [data-e2e="conversation-item"] {
        width: 100% !important;
        max-width: 100% !important;
        min-width: 0 !important;
        box-sizing: border-box !important;
      }
      body:not(.tt-chat-active) div[data-e2e="dm-new-conversation-list"] a,
      body:not(.tt-chat-active) div[data-e2e="dm-new-conversation-list"] [role="listitem"],
      body:not(.tt-chat-active) [class*="ConversationItem"] {
        padding: 12px 14px !important;
        margin-bottom: 8px !important;
        border-radius: 14px !important;
        background-color: rgba(255, 255, 255, 0.04) !important;
        border: 1px solid rgba(255, 255, 255, 0.08) !important;
        transition: background-color 0.15s, transform 0.1s !important;
        display: flex !important;
        align-items: center !important;
        cursor: pointer !important;
        box-shadow: 0 2px 8px rgba(0, 0, 0, 0.3) !important;
      }
      /* Contenido textual interno de la tarjeta expandido */
      body:not(.tt-chat-active) [class*="ConversationItem"] > div,
      body:not(.tt-chat-active) div[data-e2e="dm-new-conversation-list"] a > div,
      body:not(.tt-chat-active) div[data-e2e="dm-new-conversation-list"] [role="listitem"] > div {
        flex: 1 1 auto !important;
        min-width: 0 !important;
        width: auto !important;
      }
      body:not(.tt-chat-active) div[data-e2e="dm-new-conversation-list"] a:active,
      body:not(.tt-chat-active) [class*="ConversationItem"]:active {
        background-color: rgba(254, 44, 85, 0.15) !important;
        border-color: rgba(254, 44, 85, 0.4) !important;
        transform: scale(0.985) !important;
      }
      /* Avatares grandes y nítidos */
      body:not(.tt-chat-active) div[data-e2e="dm-new-conversation-list"] img,
      body:not(.tt-chat-active) [class*="ConversationItem"] img {
        width: 46px !important;
        height: 46px !important;
        border-radius: 50% !important;
        margin-right: 12px !important;
        border: 1.5px solid rgba(255, 255, 255, 0.15) !important;
      }

      /* Botón de acción del header (View stickers) */
      #tiktok-stickers-exporter-header-btns {
        display: flex !important;
        align-items: center !important;
        margin-left: auto !important;
      }
      #tiktok-stickers-exporter-header-btns button {
        padding: 7px 14px !important;
        font-size: 13px !important;
        border-radius: 10px !important;
        white-space: nowrap !important;
        box-shadow: none !important;
      }
      #tiktok-stickers-exporter-settings-btn {
        background-color: #fe2c55 !important;
        color: white !important;
        border: none !important;
        padding: 6px 14px !important;
        font-size: 13px !important;
        font-weight: 600 !important;
        border-radius: 16px !important;
        box-shadow: none !important;
      }
    `;
    document.head.appendChild(style);
  }
};

export const attachMobileFocusGuards = (): void => {
  if (typeof document === 'undefined') return;

  document.addEventListener(
    'click',
    (e) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.closest('[data-e2e="dm-new-conversation-list"]') ||
          target.closest('[class*="ConversationItem"]'))
      ) {
        runtimeState.userClosedChatMobile = false;
        runtimeState.userIntentionallyFocusedInput = false;
        runtimeState.suppressAutofocusUntil = Date.now() + 2500;
        document.body.classList.add(CSS_CLASSES.chatActiveBody);
      }
    },
    true
  );

  document.addEventListener(
    'pointerdown',
    (e) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.getAttribute('contenteditable') === 'true' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'INPUT')
      ) {
        runtimeState.userIntentionallyFocusedInput = true;
        runtimeState.suppressAutofocusUntil = 0;
        setTimeout(() => {
          runtimeState.userIntentionallyFocusedInput = false;
        }, 1500);
      }
    },
    true
  );

  document.addEventListener(
    'focusin',
    (e) => {
      if (!isMobileDevice()) return;
      if (!window.location.pathname.startsWith('/messages')) return;
      const target = e.target as HTMLElement | null;
      if (!target) return;
      if (target.closest('[data-tt-exporter-modal="true"]')) return;

      const isEditor =
        target.getAttribute('contenteditable') === 'true' ||
        target.tagName === 'TEXTAREA' ||
        target.tagName === 'INPUT';
      if (isEditor) {
        const now = Date.now();
        if (
          now < runtimeState.suppressAutofocusUntil ||
          !runtimeState.userIntentionallyFocusedInput
        ) {
          e.preventDefault();
          e.stopPropagation();
          target.blur();
          if (document.activeElement === target) {
            (document.activeElement as HTMLElement).blur();
          }
        }
      }
    },
    true
  );
};

export const updateMobileLayout = (): void => {
  if (!isMobileDevice()) return;
  const isMessages = window.location.pathname.startsWith('/messages');
  if (!isMessages) {
    document.body.classList.remove(CSS_CLASSES.chatActiveBody);
    runtimeState.userClosedChatMobile = false;
    return;
  }

  const header = document.querySelector(TIKTOK_SELECTORS.chatHeader) as HTMLElement | null;
  if (header) {
    if (header !== runtimeState.lastActiveHeader) {
      runtimeState.lastActiveHeader = header;
      runtimeState.userClosedChatMobile = false;
    }

    if (!runtimeState.userClosedChatMobile) {
      document.body.classList.add(CSS_CLASSES.chatActiveBody);
    }

    if (!header.querySelector(`.${CSS_CLASSES.mobileBackToList}`)) {
      const btnBack = document.createElement('button');
      btnBack.className = CSS_CLASSES.mobileBackToList;
      setElementSvg(btnBack, SVG_ARROW_LEFT);
      btnBack.style.background = 'none';
      btnBack.style.border = 'none';
      btnBack.style.color = '#ffffff';
      btnBack.style.cursor = 'pointer';
      btnBack.style.padding = '8px';
      btnBack.style.marginRight = '8px';
      btnBack.style.display = 'inline-flex';
      btnBack.style.alignItems = 'center';
      btnBack.style.justifyContent = 'center';
      btnBack.title = t('backToChats');
      btnBack.onclick = (e) => {
        e.stopPropagation();
        runtimeState.userClosedChatMobile = true;
        document.body.classList.remove(CSS_CLASSES.chatActiveBody);
      };
      header.prepend(btnBack);
    }
  } else {
    document.body.classList.remove(CSS_CLASSES.chatActiveBody);
    runtimeState.userClosedChatMobile = false;
  }
};

export const syncInboxMobileMessagesBanner = (): void => {
  if (!isMobileDevice()) {
    const existing = document.getElementById(ELEMENT_IDS.inboxMessagesBanner);
    if (existing) existing.remove();
    return;
  }

  if (!window.location.pathname.startsWith('/inbox')) {
    const existing = document.getElementById(ELEMENT_IDS.inboxMessagesBanner);
    if (existing) existing.remove();
    return;
  }

  if (document.getElementById(ELEMENT_IDS.inboxMessagesBanner)) return;

  const tabChips = document.querySelector(TIKTOK_SELECTORS.inboxTab);
  const contentContainer = document.querySelector(TIKTOK_SELECTORS.inboxContent);
  const parent = tabChips
    ? tabChips.parentElement
    : contentContainer
      ? contentContainer.parentElement
      : null;

  if (!parent) return;

  const wrapper = document.createElement('div');
  wrapper.id = ELEMENT_IDS.inboxMessagesBanner;
  wrapper.style.width = '100%';
  wrapper.style.padding = '8px 16px 12px 16px';
  wrapper.style.boxSizing = 'border-box';

  const btn = document.createElement('a');
  btn.href = 'https://www.tiktok.com/messages';
  btn.target = '_blank';
  btn.rel = 'noopener noreferrer';
  btn.setAttribute('role', 'button');
  btn.style.width = '100%';
  btn.style.height = '42px';
  btn.style.boxSizing = 'border-box';
  btn.style.backgroundColor = '#FE2C55';
  btn.style.color = '#ffffff';
  btn.style.borderRadius = '8px';
  btn.style.display = 'flex';
  btn.style.alignItems = 'center';
  btn.style.justifyContent = 'center';
  btn.style.gap = '8px';
  btn.style.textDecoration = 'none';
  btn.style.fontSize = '14px';
  btn.style.fontWeight = '700';
  btn.style.boxShadow = 'none';
  btn.style.border = 'none';
  btn.style.outline = 'none';
  btn.style.transition = 'opacity 0.15s';
  btn.style.cursor = 'pointer';

  const labelSpan = document.createElement('span');
  labelSpan.textContent = t('goToMessages');
  btn.replaceChildren(
    createSvgElement(SVG_CHAT_BUBBLE),
    labelSpan,
    createSvgElement(SVG_CHEVRON_RIGHT)
  );

  btn.onclick = (e) => {
    try {
      if (typeof browser !== 'undefined' && browser.runtime?.sendMessage) {
        e.preventDefault();
        void browser.runtime.sendMessage({ action: 'openMessagesTab' });
      }
    } catch {
      // Fallback to native link navigation
    }
  };

  wrapper.appendChild(btn);

  if (contentContainer) {
    parent.insertBefore(wrapper, contentContainer);
  } else if (tabChips && tabChips.nextSibling) {
    parent.insertBefore(wrapper, tabChips.nextSibling);
  } else {
    parent.appendChild(wrapper);
  }
};

export const cleanupMobileEnhancements = (): void => {
  const dialog = document.getElementById(ELEMENT_IDS.redirectDialog);
  if (dialog) dialog.remove();

  const styleEl = document.getElementById(ELEMENT_IDS.mobileEnhancementStyles);
  if (styleEl) styleEl.remove();

  document.body.classList.remove(CSS_CLASSES.chatActiveBody);
  runtimeState.userClosedChatMobile = false;

  const btnBackChat = document.querySelector(`.${CSS_CLASSES.mobileBackToList}`);
  if (btnBackChat) btnBackChat.remove();

  const btnHome = document.getElementById(ELEMENT_IDS.backHomeButton);
  if (btnHome) btnHome.remove();

  const btnMobileHistory = document.getElementById(ELEMENT_IDS.mobileHistoryButton);
  if (btnMobileHistory) btnMobileHistory.remove();

  const mobileActions = document.getElementById(ELEMENT_IDS.mobileHeaderActions);
  if (mobileActions) {
    const settingsBtn = document.getElementById(ELEMENT_IDS.settingsButton);
    if (settingsBtn && settingsBtn.parentElement === mobileActions && mobileActions.parentElement) {
      settingsBtn.style.marginLeft = '12px';
      mobileActions.parentElement.appendChild(settingsBtn);
    }
    mobileActions.remove();
  }

  const meta = document.querySelector('meta[data-forced-desktop="true"]');
  if (meta) meta.remove();

  const inboxBanner = document.getElementById(ELEMENT_IDS.inboxMessagesBanner);
  if (inboxBanner) inboxBanner.remove();
};
