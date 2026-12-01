import { createResponsiveScaler, isMobileDevice } from '../device';
import { SUPPORTED_LANGUAGES, t } from '../i18n';
import { STORAGE_KEYS } from '../selectors';
import { clearAllAppStorage, clearDownloadHistoryStorage, getDelay } from '../storage';
import { ensureModalAnimationsStyle } from '../styles';
import { createCloseButton, createDragHandle } from './primitives';

export interface SettingsModalCallbacks {
  onLanguageChanged: () => void;
  onResetIndivButtonsVisual: () => void;
  onRefreshUI: () => void;
}

export const showSettingsModal = (callbacks: SettingsModalCallbacks): void => {
  const isMobile = isMobileDevice();
  ensureModalAnimationsStyle();
  const s = createResponsiveScaler(isMobile);

  const overlay = document.createElement('div');
  overlay.dataset.ttExporterModal = 'true';
  overlay.style.position = 'fixed';
  overlay.style.top = '0';
  overlay.style.left = '0';
  overlay.style.width = '100vw';
  overlay.style.height = '100vh';
  overlay.style.backgroundColor = 'rgba(0, 0, 0, 0.85)';
  overlay.style.zIndex = '999999';
  overlay.style.display = 'flex';
  overlay.style.alignItems = isMobile ? 'flex-end' : 'center';
  overlay.style.justifyContent = 'center';
  overlay.style.padding = isMobile ? '0' : '20px';
  overlay.style.boxSizing = 'border-box';

  const close = () => {
    if (overlay.parentElement) overlay.parentElement.removeChild(overlay);
  };

  overlay.onclick = (e) => {
    if (e.target === overlay) close();
  };

  const modal = document.createElement('div');
  modal.style.position = 'relative';
  modal.style.backgroundColor = '#252525';
  modal.style.borderRadius = isMobile ? '20px 20px 0 0' : '16px';
  modal.style.padding = isMobile ? `${s(16)} ${s(20)} ${s(24)} ${s(20)}` : '24px 28px';
  modal.style.width = isMobile ? '100%' : '85%';
  modal.style.maxWidth = isMobile ? '100%' : '400px';
  modal.style.maxHeight = isMobile ? '85vh' : '80vh';
  modal.style.overflowY = 'auto';
  modal.style.boxSizing = 'border-box';
  modal.style.display = 'flex';
  modal.style.flexDirection = 'column';
  modal.style.boxShadow = isMobile
    ? '0 -4px 30px rgba(0,0,0,0.8)'
    : '0 10px 40px rgba(0,0,0,0.6)';
  modal.style.color = 'white';
  modal.style.fontFamily = 'sans-serif';
  modal.style.gap = isMobile ? s(14) : '16px';

  if (isMobile) {
    modal.style.animation = 'ttSlideUp 0.28s cubic-bezier(0.16, 1, 0.3, 1)';
    modal.appendChild(
      createDragHandle({
        width: '40px',
        backgroundColor: 'rgba(255, 255, 255, 0.28)',
        margin: '0 auto 10px auto',
      })
    );
  }

  const btnX = createCloseButton({
    title: t('close'),
    top: s(12),
    right: s(12),
    size: s(36),
    onClick: close,
  });
  modal.appendChild(btnX);

  const header = document.createElement('h3');
  header.innerText = t('settings');
  header.style.margin = '0';
  header.style.fontSize = s(18);
  header.style.fontWeight = 'bold';
  header.style.textAlign = 'center';
  modal.appendChild(header);

  const langContainer = document.createElement('div');
  langContainer.style.display = 'flex';
  langContainer.style.flexDirection = 'column';
  langContainer.style.gap = s(6);

  const langLabel = document.createElement('label');
  langLabel.innerText = t('languageLabel');
  langLabel.style.fontSize = s(13);
  langLabel.style.color = '#ccc';

  const langSelect = document.createElement('select');
  langSelect.style.padding = s(8);
  langSelect.style.borderRadius = s(6);
  langSelect.style.backgroundColor = '#333';
  langSelect.style.color = 'white';
  langSelect.style.border = '1px solid #555';
  langSelect.style.fontSize = s(14);
  langSelect.style.cursor = 'pointer';

  const currentForced = localStorage.getItem(STORAGE_KEYS.language) || 'auto';

  SUPPORTED_LANGUAGES.forEach(({ code, labelKey }) => {
    const opt = document.createElement('option');
    opt.value = code;
    opt.innerText = t(labelKey);
    if (code === currentForced) opt.selected = true;
    langSelect.appendChild(opt);
  });

  langContainer.appendChild(langLabel);
  langContainer.appendChild(langSelect);
  modal.appendChild(langContainer);

  const delayContainer = document.createElement('div');
  delayContainer.style.display = 'flex';
  delayContainer.style.flexDirection = 'column';
  delayContainer.style.gap = s(6);

  const delayLabel = document.createElement('label');
  delayLabel.innerText = t('delayLabel');
  delayLabel.style.fontSize = s(13);
  delayLabel.style.color = '#ccc';

  const delayInput = document.createElement('input');
  delayInput.type = 'number';
  delayInput.min = '0.5';
  delayInput.max = '10';
  delayInput.step = '0.5';
  delayInput.value = String(getDelay());
  delayInput.style.padding = s(8);
  delayInput.style.borderRadius = s(6);
  delayInput.style.border = '1px solid #555';
  delayInput.style.backgroundColor = '#333';
  delayInput.style.color = 'white';
  delayInput.style.fontSize = s(14);

  delayInput.onchange = () => {
    localStorage.setItem(STORAGE_KEYS.delay, delayInput.value);
  };

  delayContainer.appendChild(delayLabel);
  delayContainer.appendChild(delayInput);
  modal.appendChild(delayContainer);

  const btnClear = document.createElement('button');
  btnClear.innerText = t('clearHistory');
  btnClear.style.padding = s(12);
  btnClear.style.borderRadius = s(8);
  btnClear.style.border = '1.5px solid #fe2c55';
  btnClear.style.backgroundColor = 'transparent';
  btnClear.style.color = '#fe2c55';
  btnClear.style.cursor = 'pointer';
  btnClear.style.fontWeight = 'bold';
  btnClear.style.fontSize = s(14);
  btnClear.style.transition = 'background-color 0.2s, color 0.2s';

  btnClear.addEventListener('mouseenter', () => {
    btnClear.style.backgroundColor = 'rgba(254, 44, 85, 0.12)';
  });
  btnClear.addEventListener('mouseleave', () => {
    btnClear.style.backgroundColor = 'transparent';
  });

  btnClear.onclick = () => {
    if (confirm(t('confirmClear'))) {
      clearDownloadHistoryStorage();
      callbacks.onResetIndivButtonsVisual();
      alert(t('historyCleared'));
      close();
      callbacks.onRefreshUI();
    }
  };
  modal.appendChild(btnClear);

  const btnClearAll = document.createElement('button');
  btnClearAll.innerText = t('clearAllData');
  btnClearAll.style.padding = s(12);
  btnClearAll.style.borderRadius = s(8);
  btnClearAll.style.border = '1.5px solid #FE004F';
  btnClearAll.style.backgroundColor = 'transparent';
  btnClearAll.style.color = '#FE004F';
  btnClearAll.style.cursor = 'pointer';
  btnClearAll.style.fontWeight = 'bold';
  btnClearAll.style.fontSize = s(14);
  btnClearAll.style.transition = 'background-color 0.2s, color 0.2s';

  btnClearAll.addEventListener('mouseenter', () => {
    btnClearAll.style.backgroundColor = 'rgba(254, 0, 79, 0.12)';
  });
  btnClearAll.addEventListener('mouseleave', () => {
    btnClearAll.style.backgroundColor = 'transparent';
  });

  btnClearAll.onclick = () => {
    if (confirm(t('confirmClearAllData'))) {
      clearAllAppStorage();
      callbacks.onResetIndivButtonsVisual();
      alert(t('allDataCleared'));
      close();
      callbacks.onRefreshUI();
    }
  };
  modal.appendChild(btnClearAll);

  const btnClose = document.createElement('button');
  btnClose.innerText = t('close');
  btnClose.style.padding = s(12);
  btnClose.style.borderRadius = s(8);
  btnClose.style.border = 'none';
  btnClose.style.backgroundColor = '#444';
  btnClose.style.color = 'white';
  btnClose.style.cursor = 'pointer';
  btnClose.style.fontWeight = 'bold';
  btnClose.style.fontSize = s(14);
  btnClose.onclick = close;
  modal.appendChild(btnClose);

  langSelect.onchange = () => {
    if (langSelect.value === 'auto') {
      localStorage.removeItem(STORAGE_KEYS.language);
    } else {
      localStorage.setItem(STORAGE_KEYS.language, langSelect.value);
    }
    callbacks.onLanguageChanged();

    header.innerText = t('settings');
    btnX.title = t('close');
    langLabel.innerText = t('languageLabel');
    delayLabel.innerText = t('delayLabel');
    btnClear.innerText = t('clearHistory');
    btnClearAll.innerText = t('clearAllData');
    btnClose.innerText = t('close');

    Array.from(langSelect.options).forEach((opt) => {
      const match = SUPPORTED_LANGUAGES.find((l) => l.code === opt.value);
      if (match) {
        opt.innerText = t(match.labelKey);
      }
    });
  };

  overlay.appendChild(modal);
  document.body.appendChild(overlay);
};
