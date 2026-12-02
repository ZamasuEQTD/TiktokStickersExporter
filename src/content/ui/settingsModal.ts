import { createResponsiveScaler, isMobileDevice } from '../device';
import { SUPPORTED_LANGUAGES, t } from '../i18n';
import { STORAGE_KEYS } from '../selectors';
import {
  clearAllAppStorage,
  clearDownloadHistoryStorage,
  getAnimatedFormat,
  getDelay,
  getStaticFormat,
  setAnimatedFormat,
  setStaticFormat,
} from '../storage';
import { ensureModalAnimationsStyle } from '../styles';
import type { AnimatedFormat, StaticFormat } from '../types';
import { applyFixedViewportOverlay, createCloseButton, createDragHandle } from './primitives';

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
  applyFixedViewportOverlay(overlay);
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
  if (isMobile) {
    modal.style.paddingBottom = `calc(${s(24)} + env(safe-area-inset-bottom, 0px))`;
  }
  modal.style.width = isMobile ? '100%' : '85%';
  modal.style.maxWidth = isMobile ? '100%' : '400px';
  modal.style.maxHeight = isMobile ? '85%' : '80%';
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

  const formatsRow = document.createElement('div');
  formatsRow.style.display = 'grid';
  formatsRow.style.gridTemplateColumns = '1fr 1fr';
  formatsRow.style.alignItems = 'end';
  formatsRow.style.gap = s(10);

  const staticFormatContainer = document.createElement('div');
  staticFormatContainer.style.display = 'flex';
  staticFormatContainer.style.flexDirection = 'column';
  staticFormatContainer.style.gap = s(6);

  const staticFormatLabel = document.createElement('label');
  staticFormatLabel.innerText = t('formatStaticLabel');
  staticFormatLabel.style.fontSize = s(12);
  staticFormatLabel.style.color = '#ccc';

  const staticFormatSelect = document.createElement('select');
  staticFormatSelect.dataset.setting = 'static-format';
  staticFormatSelect.style.padding = s(8);
  staticFormatSelect.style.borderRadius = s(6);
  staticFormatSelect.style.backgroundColor = '#333';
  staticFormatSelect.style.color = 'white';
  staticFormatSelect.style.border = '1px solid #555';
  staticFormatSelect.style.fontSize = s(13);
  staticFormatSelect.style.cursor = 'pointer';
  staticFormatSelect.style.width = '100%';
  staticFormatSelect.style.boxSizing = 'border-box';

  const staticOptions: { value: StaticFormat; labelKey: 'formatWebp' | 'formatPng' | 'formatJpg' }[] = [
    { value: 'original', labelKey: 'formatWebp' },
    { value: 'png', labelKey: 'formatPng' },
    { value: 'jpeg', labelKey: 'formatJpg' },
  ];
  const currentStatic = getStaticFormat();
  staticOptions.forEach(({ value, labelKey }) => {
    const opt = document.createElement('option');
    opt.value = value;
    opt.innerText = t(labelKey);
    if (value === currentStatic) opt.selected = true;
    staticFormatSelect.appendChild(opt);
  });
  staticFormatSelect.onchange = () => {
    setStaticFormat(staticFormatSelect.value as StaticFormat);
  };

  staticFormatContainer.appendChild(staticFormatLabel);
  staticFormatContainer.appendChild(staticFormatSelect);

  const animatedFormatContainer = document.createElement('div');
  animatedFormatContainer.style.display = 'flex';
  animatedFormatContainer.style.flexDirection = 'column';
  animatedFormatContainer.style.gap = s(6);

  const animatedFormatLabel = document.createElement('label');
  animatedFormatLabel.innerText = t('formatAnimatedLabel');
  animatedFormatLabel.style.fontSize = s(12);
  animatedFormatLabel.style.color = '#ccc';

  const animatedFormatSelect = document.createElement('select');
  animatedFormatSelect.dataset.setting = 'animated-format';
  animatedFormatSelect.style.padding = s(8);
  animatedFormatSelect.style.borderRadius = s(6);
  animatedFormatSelect.style.backgroundColor = '#333';
  animatedFormatSelect.style.color = 'white';
  animatedFormatSelect.style.border = '1px solid #555';
  animatedFormatSelect.style.fontSize = s(13);
  animatedFormatSelect.style.cursor = 'pointer';
  animatedFormatSelect.style.width = '100%';
  animatedFormatSelect.style.boxSizing = 'border-box';

  const animatedOptions: { value: AnimatedFormat; labelKey: 'formatWebp' | 'formatGif' }[] = [
    { value: 'original', labelKey: 'formatWebp' },
    { value: 'gif', labelKey: 'formatGif' },
  ];
  const currentAnimated = getAnimatedFormat();
  animatedOptions.forEach(({ value, labelKey }) => {
    const opt = document.createElement('option');
    opt.value = value;
    opt.innerText = t(labelKey);
    if (value === currentAnimated) opt.selected = true;
    animatedFormatSelect.appendChild(opt);
  });
  animatedFormatSelect.onchange = () => {
    setAnimatedFormat(animatedFormatSelect.value as AnimatedFormat);
  };

  animatedFormatContainer.appendChild(animatedFormatLabel);
  animatedFormatContainer.appendChild(animatedFormatSelect);

  formatsRow.appendChild(staticFormatContainer);
  formatsRow.appendChild(animatedFormatContainer);
  modal.appendChild(formatsRow);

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
    staticFormatLabel.innerText = t('formatStaticLabel');
    animatedFormatLabel.innerText = t('formatAnimatedLabel');
    btnClear.innerText = t('clearHistory');
    btnClearAll.innerText = t('clearAllData');
    btnClose.innerText = t('close');

    Array.from(staticFormatSelect.options).forEach((opt) => {
      const match = staticOptions.find((item) => item.value === opt.value);
      if (match) opt.innerText = t(match.labelKey);
    });
    Array.from(animatedFormatSelect.options).forEach((opt) => {
      const match = animatedOptions.find((item) => item.value === opt.value);
      if (match) opt.innerText = t(match.labelKey);
    });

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
