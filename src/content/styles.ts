import { ELEMENT_IDS, TIKTOK_SELECTORS } from './selectors';

export const ensureModalAnimationsStyle = (): void => {
  if (typeof document === 'undefined') return;
  if (!document.getElementById(ELEMENT_IDS.modalAnimationsStyle)) {
    const animStyle = document.createElement('style');
    animStyle.id = ELEMENT_IDS.modalAnimationsStyle;
    animStyle.textContent = `
      @keyframes ttSlideUp {
        from { transform: translateY(100%); }
        to { transform: translateY(0); }
      }
      @keyframes ttDateFlash {
        0% { background-color: rgba(254, 44, 85, 0.28); }
        100% { background-color: transparent; }
      }
      .tt-date-jump-highlight {
        border-radius: 8px;
        animation: ttDateFlash 1.2s ease-out;
      }
      .tt-cal-day-active {
        transition: background-color 0.14s, border-color 0.14s, transform 0.12s;
      }
      @media (hover: hover) and (pointer: fine) {
        .tt-cal-day-active:not([data-selected="all"]):hover {
          background-color: rgba(254, 44, 85, 0.22) !important;
          border-color: #fe2c55 !important;
          transform: scale(1.06);
        }
        .tt-cal-day-active[data-selected="all"]:hover {
          filter: brightness(1.1);
          transform: scale(1.06);
        }
      }
      .tt-date-accordion-trigger {
        cursor: pointer;
        user-select: none;
        border-radius: 8px;
        padding: 4px 6px;
        margin-left: -6px;
        transition: background-color 0.15s;
      }
      @media (hover: hover) and (pointer: fine) {
        .tt-date-accordion-trigger:hover {
          background-color: rgba(255, 255, 255, 0.06);
        }
      }
      .tt-accordion-chevron {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        color: rgba(255, 255, 255, 0.65);
        transition: transform 0.18s ease, color 0.15s ease;
        flex-shrink: 0;
      }
      .tt-accordion-chevron[data-expanded="true"] {
        transform: rotate(90deg);
        color: #ffffff;
      }
      .tt-sticker-grid-item {
        aspect-ratio: 1 / 1;
        border-radius: 8px;
        background-color: transparent;
        transition: transform 0.16s cubic-bezier(0.22, 1, 0.36, 1);
      }
      .tt-sticker-grid-item.tt-sticker-expired {
        overflow: hidden;
        background-color: #1b1b1b;
      }
      .tt-sticker-grid-item.tt-sticker-expired::after {
        content: '';
        position: absolute;
        inset: 0;
        border: 1px dashed rgba(255, 255, 255, 0.26);
        border-radius: inherit;
        pointer-events: none;
        z-index: 3;
        box-sizing: border-box;
        transition: border-color 0.16s ease;
      }
      .tt-sticker-grid-item.tt-sticker-deleted {
        overflow: hidden;
        background-color: #181818;
      }
      .tt-sticker-grid-item.tt-sticker-cached-rescued {
        overflow: hidden;
      }
      .tt-sticker-grid-item.tt-sticker-deleted::after {
        content: '';
        position: absolute;
        inset: 0;
        border: 1px solid rgba(255, 255, 255, 0.10);
        border-radius: inherit;
        pointer-events: none;
        z-index: 3;
        box-sizing: border-box;
        transition: border-color 0.16s ease;
      }
      .tt-sticker-expired-badge,
      .tt-sticker-deleted-badge,
      .tt-sticker-cached-badge {
        position: absolute;
        top: 4px;
        width: 19px;
        height: 19px;
        border-radius: 50%;
        background-color: rgba(18, 18, 18, 0.8);
        border: 1px solid rgba(255, 255, 255, 0.14);
        display: flex;
        align-items: center;
        justify-content: center;
        pointer-events: none;
        z-index: 4;
        box-sizing: border-box;
        backdrop-filter: blur(4px);
      }
      .tt-sticker-expired-badge,
      .tt-sticker-deleted-badge {
        right: 4px;
      }
      .tt-sticker-cached-badge {
        left: 4px;
        color: #2ed573;
      }
      .tt-sticker-expired-badge {
        color: #f5a623;
      }
      .tt-sticker-deleted-badge {
        color: #ff5c77;
      }
      .tt-day-expired-pill,
      .tt-day-deleted-pill {
        display: inline-flex;
        align-items: center;
        gap: 3px;
        font-size: 11px;
        font-weight: 600;
        padding: 2px 7px;
        border-radius: 12px;
        line-height: 1.25;
        flex-shrink: 0;
        background-color: rgba(255, 255, 255, 0.07);
        border: 1px solid rgba(255, 255, 255, 0.1);
      }
      .tt-day-expired-pill {
        color: #f5a623;
      }
      .tt-day-deleted-pill {
        color: #ff5c77;
      }
      .tt-expired-preview-strip {
        display: flex;
        align-items: center;
        justify-content: center;
        flex-wrap: wrap;
        gap: 8px;
        margin: 0 auto 14px auto;
      }
      .tt-expired-preview-tile {
        position: relative;
        width: 54px;
        height: 54px;
        border-radius: 9px;
        overflow: hidden;
        background-color: #242424;
        border: 1px dashed rgba(255, 255, 255, 0.24);
        box-sizing: border-box;
        flex-shrink: 0;
        display: flex;
        align-items: center;
        justify-content: center;
      }
      .tt-expired-preview-tile.tt-preview-single {
        width: 64px;
        height: 64px;
        border-radius: 11px;
      }
      .tt-expired-preview-tile.tt-preview-deleted {
        border-style: solid;
        border-color: rgba(255, 255, 255, 0.12);
      }
      .tt-expired-preview-tile img {
        width: 100%;
        height: 100%;
        object-fit: cover;
        display: block;
        filter: grayscale(100%);
        opacity: 0.72;
      }
      .tt-expired-preview-count-tile {
        position: relative;
        width: 58px;
        height: 58px;
        border-radius: 10px;
        background-color: rgba(255, 255, 255, 0.05);
        border: 1px dashed rgba(255, 255, 255, 0.24);
        box-sizing: border-box;
        flex-shrink: 0;
        display: flex;
        flex-direction: column;
        align-items: center;
        justify-content: center;
        gap: 3px;
      }
      .tt-expired-preview-count-tile.tt-preview-deleted {
        border-style: solid;
        border-color: rgba(255, 255, 255, 0.12);
      }
      .tt-expired-preview-count-tile.tt-preview-compact {
        width: 54px;
        height: 54px;
        border-radius: 9px;
      }
      .tt-expired-preview-count-num {
        font-size: 15px;
        font-weight: 700;
        line-height: 1;
      }
      .tt-expired-preview-mini-badge {
        position: absolute;
        top: 3px;
        right: 3px;
        width: 16px;
        height: 16px;
        border-radius: 50%;
        background-color: rgba(18, 18, 18, 0.84);
        border: 1px solid rgba(255, 255, 255, 0.14);
        display: flex;
        align-items: center;
        justify-content: center;
        pointer-events: none;
      }
      @media (hover: hover) and (pointer: fine) {
        .tt-sticker-grid-item:hover {
          transform: scale(1.18);
          z-index: 20;
        }
        .tt-sticker-grid-item:hover img {
          box-shadow: 0 8px 22px rgba(0, 0, 0, 0.65);
        }
        .tt-sticker-grid-item.tt-sticker-expired:hover {
          transform: scale(1.05);
        }
        .tt-sticker-grid-item.tt-sticker-expired:hover::after {
          border-color: rgba(255, 255, 255, 0.46);
        }
        .tt-sticker-grid-item.tt-sticker-deleted:hover {
          transform: scale(1.03);
        }
        .tt-sticker-grid-item.tt-sticker-deleted:hover::after {
          border-color: rgba(255, 255, 255, 0.22);
        }
      }
    `;
    document.head.appendChild(animStyle);
  }
};

export const ensureScannerSpinStyle = (): void => {
  if (typeof document === 'undefined') return;
  if (!document.getElementById(ELEMENT_IDS.scannerSpinStyle)) {
    const spinStyle = document.createElement('style');
    spinStyle.id = ELEMENT_IDS.scannerSpinStyle;
    spinStyle.textContent = `@keyframes ttSpin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }`;
    document.head.appendChild(spinStyle);
  }
};

export const ensureGlobalMessagesLayoutStyles = (): void => {
  if (typeof document === 'undefined') return;
  if (!document.getElementById(ELEMENT_IDS.messagesLayoutStyles)) {
    const style = document.createElement('style');
    style.id = ELEMENT_IDS.messagesLayoutStyles;
    style.textContent = `
      /* ========================================================================== */
      /* 1. UNIFICACIÓN DE COLOR DE FONDO ENTRE HEADER Y LISTA (#121212)             */
      /* Exclusivamente dentro del contenedor de mensajes / lista de chats           */
      /* ========================================================================== */
      div[class*="DivMessageDrawerContainer"],
      div[class*="DivConversationListContainer"],
      div[data-e2e="dm-new-conversation-list"],
      div[class*="DivConversationListHeader"],
      div[class*="DivChatRoomListHeader"],
      div[class*="DivDrawerHeader"],
      div[class*="DivMessageDrawerContainer"] div[class*="DivHeaderContainer"],
      div[class*="DivMessageDrawerContainer"] div[class*="DivTitleContainer"],
      div[class*="DivConversationListContainer"] div[class*="DivHeaderContainer"],
      div[class*="DivConversationListContainer"] div[class*="DivTitleContainer"],
      div[class*="DivDrawerContainer"] header,
      div[class*="DivMessageDrawerContainer"] header {
        background-color: #121212 !important;
        background: #121212 !important;
        border-color: transparent !important;
        border-bottom: none !important;
        box-shadow: none !important;
      }

      /* Eliminar pseudo-elementos de sombra o gradiente bajo el header de mensajes */
      div[class*="DivMessageDrawerContainer"] div[class*="DivHeaderContainer"]::after,
      div[class*="DivMessageDrawerContainer"] div[class*="DivHeaderContainer"]::before,
      div[class*="DivConversationListContainer"] div[class*="DivHeaderContainer"]::after,
      div[class*="DivConversationListContainer"] div[class*="DivHeaderContainer"]::before,
      div[class*="DivDrawerHeader"]::after,
      div[class*="DivDrawerHeader"]::before {
        display: none !important;
        box-shadow: none !important;
        background: none !important;
      }

      /* ========================================================================== */
      /* 2. EXPANSIÓN DE TARJETAS DE CONVERSACIÓN AL 100% DEL ANCHO DE LA COLUMNA   */
      /* ========================================================================== */
      div[data-e2e="dm-new-conversation-list"],
      div[data-e2e="dm-new-conversation-list"] [class*="DivListContent"],
      div[data-conversation-id] {
        width: 100% !important;
        max-width: 100% !important;
        box-sizing: border-box !important;
      }

      /* La tarjeta de conversación dentro de cada fila */
      div[data-conversation-id] > * {
        width: 100% !important;
        max-width: 100% !important;
        box-sizing: border-box !important;
        display: flex !important;
        align-items: center !important;
      }

      /* Avatares: tamaño fijo estrictamente circular (nunca deformar ni estirar) */
      div[data-conversation-id] [class*="Avatar"],
      div[data-conversation-id] [class*="avatar"],
      div[data-conversation-id] [role="img"] {
        width: 48px !important;
        height: 48px !important;
        min-width: 48px !important;
        min-height: 48px !important;
        max-width: 48px !important;
        max-height: 48px !important;
        border-radius: 50% !important;
        flex: 0 0 48px !important;
        flex-shrink: 0 !important;
        flex-grow: 0 !important;
      }

      div[data-conversation-id] img {
        width: 48px !important;
        height: 48px !important;
        min-width: 48px !important;
        min-height: 48px !important;
        max-width: 48px !important;
        max-height: 48px !important;
        border-radius: 50% !important;
        object-fit: cover !important;
        flex-shrink: 0 !important;
      }

      div[data-conversation-id] svg {
        flex-shrink: 0 !important;
      }
    `;
    document.head.appendChild(style);
  }
};

export const findMessagesHeading = (): HTMLHeadingElement | undefined => {
  const h2s = Array.from(document.querySelectorAll('h2'));
  return h2s.find(
    (h2) =>
      h2.innerText.includes('Messages') ||
      h2.innerText.includes('Mensajes') ||
      (h2.className && h2.className.includes('H2Semibold'))
  );
};

export const syncHeaderAndConversationCards = (): void => {
  ensureGlobalMessagesLayoutStyles();

  // 1. Unificar fondo del header de mensajes a #121212
  const messagesH2 = findMessagesHeading();
  if (messagesH2 && messagesH2.parentElement) {
    let curr: HTMLElement | null = messagesH2.parentElement;
    for (let i = 0; i < 4 && curr; i++) {
      if (
        curr === document.body ||
        curr.id === 'main-content-messages' ||
        curr.matches('[class*="SideNav"], [class*="BaseBody"], [class*="Navigation"]')
      ) {
        break;
      }
      curr.style.setProperty('background-color', '#121212', 'important');
      curr.style.setProperty('background', '#121212', 'important');
      curr.style.setProperty('box-shadow', 'none', 'important');
      curr.style.setProperty('border', 'none', 'important');
      curr.style.setProperty('border-bottom', 'none', 'important');
      curr = curr.parentElement;
    }
  }

  // 2. Expandir el contenedor de la lista y asegurar fondo uniforme #121212
  const convList = document.querySelector(TIKTOK_SELECTORS.conversationList) as HTMLElement | null;
  if (convList) {
    convList.style.setProperty('background-color', '#121212', 'important');
    convList.style.setProperty('background', '#121212', 'important');
    convList.style.setProperty('width', '100%', 'important');
    convList.style.setProperty('box-sizing', 'border-box', 'important');
  }

  // 3. Expandir las tarjetas de conversación usando data-conversation-id
  const rows = document.querySelectorAll(TIKTOK_SELECTORS.conversationRow);
  rows.forEach((row) => {
    const rowEl = row as HTMLElement;
    rowEl.style.setProperty('width', '100%', 'important');
    rowEl.style.setProperty('max-width', '100%', 'important');
    rowEl.style.setProperty('box-sizing', 'border-box', 'important');

    const card = rowEl.firstElementChild as HTMLElement | null;
    if (card) {
      card.style.setProperty('width', '100%', 'important');
      card.style.setProperty('max-width', '100%', 'important');
      card.style.setProperty('box-sizing', 'border-box', 'important');
      card.style.setProperty('display', 'flex', 'important');
      card.style.setProperty('align-items', 'center', 'important');

      const avatarEl = card.querySelector(
        'img, [class*="Avatar"], [class*="avatar"]'
      ) as HTMLElement | null;
      if (avatarEl) {
        avatarEl.style.setProperty('width', '48px', 'important');
        avatarEl.style.setProperty('height', '48px', 'important');
        avatarEl.style.setProperty('min-width', '48px', 'important');
        avatarEl.style.setProperty('min-height', '48px', 'important');
        avatarEl.style.setProperty('max-width', '48px', 'important');
        avatarEl.style.setProperty('max-height', '48px', 'important');
        avatarEl.style.setProperty('border-radius', '50%', 'important');
        avatarEl.style.setProperty('flex', '0 0 48px', 'important');
        avatarEl.style.setProperty('flex-shrink', '0', 'important');
      }
    }
  });
};
