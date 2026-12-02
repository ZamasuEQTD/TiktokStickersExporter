import browser from 'webextension-polyfill';
import { isMobileDevice } from '../device';
import { isTikTokUserLoggedIn } from '../dom';
import { t } from '../i18n';
import { ELEMENT_IDS, STORAGE_KEYS } from '../selectors';
import { runtimeState } from '../state';
import { ensureModalAnimationsStyle } from '../styles';
import { setButtonIconAndLabel, SVG_ARROW_RIGHT } from './icons';
import { applyFixedViewportOverlay, createCloseButton, createDragHandle } from './primitives';

export const cleanupLegacyRedirectLocks = (): void => {
  try {
    localStorage.removeItem(STORAGE_KEYS.legacyRedirectDismissedAt);
    sessionStorage.removeItem(STORAGE_KEYS.legacyRedirectShown);
  } catch {
    // Ignore storage restriction errors
  }
};

export const checkAndShowMessagesRedirectDialog = (): void => {
  if (runtimeState.redirectDialogShownThisPage || runtimeState.userDismissedRedirectDialog) return;
  if (!isMobileDevice()) return;
  if (
    window.location.pathname.startsWith('/messages') ||
    window.location.pathname.startsWith('/inbox')
  ) {
    return;
  }
  if (!isTikTokUserLoggedIn()) return;
  if (document.getElementById(ELEMENT_IDS.redirectDialog)) return;
  if (!document.body) return;

  runtimeState.redirectDialogShownThisPage = true;

  const isMobile = isMobileDevice();
  ensureModalAnimationsStyle();

  const dismissDialog = () => {
    runtimeState.userDismissedRedirectDialog = true;
    runtimeState.redirectDialogShownThisPage = true;
    const dialog = document.getElementById(ELEMENT_IDS.redirectDialog);
    if (dialog) {
      dialog.remove();
    }
  };

  const overlay = document.createElement('div');
  overlay.id = ELEMENT_IDS.redirectDialog;
  applyFixedViewportOverlay(overlay);
  overlay.style.backgroundColor = 'rgba(0, 0, 0, 0.85)';
  overlay.style.zIndex = '9999999';
  overlay.style.display = 'flex';
  overlay.style.alignItems = isMobile ? 'flex-end' : 'center';
  overlay.style.justifyContent = 'center';
  overlay.style.padding = isMobile ? '0' : '20px';
  overlay.style.boxSizing = 'border-box';
  overlay.style.fontFamily = 'sans-serif';

  overlay.onclick = (e) => {
    if (e.target === overlay) {
      dismissDialog();
    }
  };

  const card = document.createElement('div');
  card.style.position = 'relative';
  card.style.backgroundColor = '#252525';
  card.style.borderRadius = isMobile ? '20px 20px 0 0' : '16px';
  card.style.padding = isMobile ? '16px 20px 28px 20px' : '30px 24px 22px 24px';
  if (isMobile) {
    card.style.paddingBottom = 'calc(28px + env(safe-area-inset-bottom, 0px))';
    card.style.maxHeight = '90%';
    card.style.overflowY = 'auto';
  }
  card.style.maxWidth = isMobile ? '100%' : '380px';
  card.style.width = isMobile ? '100%' : '90%';
  card.style.textAlign = 'center';
  card.style.boxShadow = isMobile
    ? '0 -4px 30px rgba(0, 0, 0, 0.8)'
    : '0 10px 40px rgba(0, 0, 0, 0.6)';
  card.style.boxSizing = 'border-box';
  card.style.display = 'flex';
  card.style.flexDirection = 'column';
  card.style.alignItems = 'center';
  card.style.color = 'white';

  if (isMobile) {
    card.style.animation = 'ttSlideUp 0.28s cubic-bezier(0.16, 1, 0.3, 1)';
    card.appendChild(
      createDragHandle({
        width: '40px',
        backgroundColor: 'rgba(255, 255, 255, 0.28)',
        margin: '0 auto 12px auto',
      })
    );
  }

  const btnClose = createCloseButton({
    top: '12px',
    right: '12px',
    size: '36px',
    zIndex: '10',
    onClick: dismissDialog,
  });
  card.appendChild(btnClose);

  const iconImg = document.createElement('img');
  iconImg.src = browser.runtime.getURL('icons/icon-128.png');
  iconImg.style.width = '64px';
  iconImg.style.height = '64px';
  iconImg.style.borderRadius = '16px';
  iconImg.style.marginBottom = '16px';
  iconImg.style.boxShadow = '0 6px 20px rgba(0, 0, 0, 0.4)';
  iconImg.style.objectFit = 'contain';
  card.appendChild(iconImg);

  const title = document.createElement('h3');
  title.innerText = t('redirectQuestion');
  title.style.color = '#ffffff';
  title.style.fontSize = '19px';
  title.style.fontWeight = '700';
  title.style.margin = '0 0 8px 0';
  card.appendChild(title);

  const desc = document.createElement('p');
  desc.innerText = t('redirectSubtitle');
  desc.style.color = 'rgba(255, 255, 255, 0.7)';
  desc.style.fontSize = '14px';
  desc.style.lineHeight = '1.45';
  desc.style.margin = '0 0 20px 0';
  card.appendChild(desc);

  const btnGo = document.createElement('a');
  btnGo.href = 'https://www.tiktok.com/messages';
  btnGo.target = '_blank';
  btnGo.rel = 'noopener noreferrer';
  btnGo.setAttribute('role', 'button');
  btnGo.style.width = '100%';
  btnGo.style.boxSizing = 'border-box';
  btnGo.style.setProperty('background-color', '#FE004F', 'important');
  btnGo.style.setProperty('background', '#FE004F', 'important');
  btnGo.style.setProperty('color', '#ffffff', 'important');
  btnGo.style.border = 'none';
  btnGo.style.borderRadius = '10px';
  btnGo.style.padding = '12px 20px';
  btnGo.style.fontSize = '15px';
  btnGo.style.fontWeight = 'bold';
  btnGo.style.cursor = 'pointer';
  btnGo.style.display = 'flex';
  btnGo.style.alignItems = 'center';
  btnGo.style.justifyContent = 'center';
  btnGo.style.gap = '8px';
  btnGo.style.boxShadow = 'none';
  btnGo.style.textDecoration = 'none';
  btnGo.style.transition = 'transform 0.15s, background-color 0.15s';
  btnGo.addEventListener('mouseenter', () => {
    btnGo.style.setProperty('background-color', '#ff1a63', 'important');
    btnGo.style.setProperty('background', '#ff1a63', 'important');
    btnGo.style.transform = 'scale(1.02)';
  });
  btnGo.addEventListener('mouseleave', () => {
    btnGo.style.setProperty('background-color', '#FE004F', 'important');
    btnGo.style.setProperty('background', '#FE004F', 'important');
    btnGo.style.transform = 'scale(1)';
  });
  setButtonIconAndLabel(btnGo, SVG_ARROW_RIGHT, t('goToMessages'), 'right');
  btnGo.onclick = (e) => {
    dismissDialog();
    try {
      if (typeof browser !== 'undefined' && browser.runtime?.sendMessage) {
        e.preventDefault();
        void browser.runtime.sendMessage({ action: 'openMessagesTab' });
      }
    } catch {
      // Fallback to native link navigation
    }
  };
  card.appendChild(btnGo);

  const btnDismiss = document.createElement('button');
  btnDismiss.innerText = t('notNow');
  btnDismiss.style.width = '100%';
  btnDismiss.style.backgroundColor = 'transparent';
  btnDismiss.style.color = 'rgba(255, 255, 255, 0.55)';
  btnDismiss.style.border = 'none';
  btnDismiss.style.borderRadius = '8px';
  btnDismiss.style.padding = '10px 14px';
  btnDismiss.style.fontSize = '13px';
  btnDismiss.style.fontWeight = '500';
  btnDismiss.style.cursor = 'pointer';
  btnDismiss.style.marginTop = '6px';
  btnDismiss.onclick = () => {
    dismissDialog();
  };
  card.appendChild(btnDismiss);

  overlay.appendChild(card);
  document.body.appendChild(overlay);
};
