import { isMp4EncodingSupportedSync } from '../converter';
import { createResponsiveScaler, isMobileDevice } from '../device';
import { clearDownloadHistoryDb } from '../downloadHistory';
import { SUPPORTED_LANGUAGES, t } from '../i18n';
import { STORAGE_KEYS } from '../selectors';
import {
  clearStickerCache,
  formatCacheBytes,
  getStickerCacheStats,
  pruneStickerCache,
  stopBackgroundCacheQueue,
} from '../stickerCache';
import {
  clearAllAppStorage,
  clearDownloadHistoryStorage,
  getAnimatedFormat,
  getCacheEnabled,
  getCacheMaxCount,
  getCacheRetentionDays,
  getDelay,
  getStaticFormat,
  setAnimatedFormat,
  setCacheEnabled,
  setCacheMaxCount,
  setCacheRetentionDays,
  setStaticFormat,
} from '../storage';
import { ensureModalAnimationsStyle } from '../styles';
import type {
  AnimatedFormat,
  CacheMaxCount,
  CacheRetentionDays,
  StaticFormat,
  StickerCacheStats,
} from '../types';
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
  modal.style.padding = isMobile ? `${s(16)} ${s(20)} ${s(24)} ${s(20)}` : '20px 24px';
  if (isMobile) {
    modal.style.paddingBottom = `calc(${s(24)} + env(safe-area-inset-bottom, 0px))`;
  }
  modal.style.width = isMobile ? '100%' : '85%';
  modal.style.maxWidth = isMobile ? '100%' : '420px';
  modal.style.maxHeight = isMobile ? '88%' : '90%';
  modal.style.overflowY = 'auto';
  modal.style.boxSizing = 'border-box';
  modal.style.display = 'flex';
  modal.style.flexDirection = 'column';
  modal.style.boxShadow = isMobile
    ? '0 -4px 30px rgba(0,0,0,0.8)'
    : '0 10px 40px rgba(0,0,0,0.6)';
  modal.style.color = 'white';
  modal.style.fontFamily = 'sans-serif';
  modal.style.gap = isMobile ? s(14) : '13px';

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

  const mp4Supported = isMp4EncodingSupportedSync();
  const animatedOptions: {
    value: AnimatedFormat;
    labelKey: 'formatWebp' | 'formatGif' | 'formatMp4';
  }[] = [
    { value: 'original', labelKey: 'formatWebp' },
    { value: 'gif', labelKey: 'formatGif' },
    ...(mp4Supported ? [{ value: 'mp4' as const, labelKey: 'formatMp4' as const }] : []),
  ];
  const rawAnimated = getAnimatedFormat();
  const currentAnimated: AnimatedFormat =
    rawAnimated === 'mp4' && !mp4Supported ? 'original' : rawAnimated;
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

  // Local Chat Sticker Cache section (IndexedDB, /messages only)
  const cacheCard = document.createElement('div');
  cacheCard.className = 'tt-settings-cache-card';
  cacheCard.style.display = 'flex';
  cacheCard.style.flexDirection = 'column';
  cacheCard.style.gap = s(10);
  cacheCard.style.padding = s(12);
  cacheCard.style.borderRadius = s(10);
  cacheCard.style.backgroundColor = 'rgba(255, 255, 255, 0.04)';
  cacheCard.style.border = '1px solid rgba(255, 255, 255, 0.08)';

  const cacheHeaderRow = document.createElement('div');
  cacheHeaderRow.style.display = 'flex';
  cacheHeaderRow.style.alignItems = 'center';
  cacheHeaderRow.style.justifyContent = 'space-between';
  cacheHeaderRow.style.gap = s(10);

  const cacheTitleWrap = document.createElement('div');
  cacheTitleWrap.style.display = 'flex';
  cacheTitleWrap.style.flexDirection = 'column';
  cacheTitleWrap.style.gap = '2px';
  cacheTitleWrap.style.minWidth = '0';

  const cacheTitle = document.createElement('span');
  cacheTitle.innerText = t('cacheLocalTitle');
  cacheTitle.style.fontSize = s(13);
  cacheTitle.style.fontWeight = '700';
  cacheTitle.style.color = '#ffffff';

  const cacheHint = document.createElement('span');
  cacheHint.innerText = t('cacheLocalHint');
  cacheHint.style.fontSize = s(11);
  cacheHint.style.color = 'rgba(255, 255, 255, 0.56)';
  cacheHint.style.lineHeight = '1.3';

  cacheTitleWrap.appendChild(cacheTitle);
  cacheTitleWrap.appendChild(cacheHint);

  let cacheEnabled = getCacheEnabled();
  const cacheToggleBtn = document.createElement('button');
  cacheToggleBtn.type = 'button';
  cacheToggleBtn.setAttribute('role', 'switch');
  cacheToggleBtn.dataset.setting = 'cache-enabled';
  cacheToggleBtn.style.position = 'relative';
  cacheToggleBtn.style.width = '40px';
  cacheToggleBtn.style.height = '22px';
  cacheToggleBtn.style.borderRadius = '11px';
  cacheToggleBtn.style.border = 'none';
  cacheToggleBtn.style.padding = '0';
  cacheToggleBtn.style.cursor = 'pointer';
  cacheToggleBtn.style.flexShrink = '0';
  cacheToggleBtn.style.transition = 'background-color 0.18s ease';

  const cacheToggleKnob = document.createElement('span');
  cacheToggleKnob.style.position = 'absolute';
  cacheToggleKnob.style.top = '2px';
  cacheToggleKnob.style.left = '2px';
  cacheToggleKnob.style.width = '18px';
  cacheToggleKnob.style.height = '18px';
  cacheToggleKnob.style.borderRadius = '50%';
  cacheToggleKnob.style.backgroundColor = '#ffffff';
  cacheToggleKnob.style.transition = 'transform 0.18s ease';
  cacheToggleBtn.appendChild(cacheToggleKnob);

  cacheHeaderRow.appendChild(cacheTitleWrap);
  cacheHeaderRow.appendChild(cacheToggleBtn);
  cacheCard.appendChild(cacheHeaderRow);

  const cacheControlsRow = document.createElement('div');
  cacheControlsRow.style.display = 'grid';
  cacheControlsRow.style.gridTemplateColumns = '1fr 1fr';
  cacheControlsRow.style.alignItems = 'end';
  cacheControlsRow.style.gap = s(10);
  cacheControlsRow.style.transition = 'opacity 0.18s ease';

  const maxCountWrap = document.createElement('div');
  maxCountWrap.style.display = 'flex';
  maxCountWrap.style.flexDirection = 'column';
  maxCountWrap.style.gap = s(5);

  const maxCountLabel = document.createElement('label');
  maxCountLabel.innerText = t('cacheMaxCountLabel');
  maxCountLabel.style.fontSize = s(12);
  maxCountLabel.style.color = '#ccc';

  const maxCountSelect = document.createElement('select');
  maxCountSelect.dataset.setting = 'cache-max-count';
  maxCountSelect.style.padding = s(7);
  maxCountSelect.style.borderRadius = s(6);
  maxCountSelect.style.backgroundColor = '#333';
  maxCountSelect.style.color = 'white';
  maxCountSelect.style.border = '1px solid #555';
  maxCountSelect.style.fontSize = s(12);
  maxCountSelect.style.cursor = 'pointer';
  maxCountSelect.style.width = '100%';
  maxCountSelect.style.boxSizing = 'border-box';

  const maxCountOptions: CacheMaxCount[] = [0, 200, 500, 1000, 2000];
  const currentMaxCount = getCacheMaxCount();
  const formatMaxCountOption = (val: CacheMaxCount): string =>
    val === 0 ? t('cacheUnlimited') : String(val);

  maxCountOptions.forEach((val) => {
    const opt = document.createElement('option');
    opt.value = String(val);
    opt.innerText = formatMaxCountOption(val);
    if (val === currentMaxCount) opt.selected = true;
    maxCountSelect.appendChild(opt);
  });

  maxCountWrap.appendChild(maxCountLabel);
  maxCountWrap.appendChild(maxCountSelect);

  const retentionWrap = document.createElement('div');
  retentionWrap.style.display = 'flex';
  retentionWrap.style.flexDirection = 'column';
  retentionWrap.style.gap = s(5);

  const retentionLabel = document.createElement('label');
  retentionLabel.innerText = t('cacheRetentionLabel');
  retentionLabel.style.fontSize = s(12);
  retentionLabel.style.color = '#ccc';

  const retentionSelect = document.createElement('select');
  retentionSelect.dataset.setting = 'cache-retention-days';
  retentionSelect.style.padding = s(7);
  retentionSelect.style.borderRadius = s(6);
  retentionSelect.style.backgroundColor = '#333';
  retentionSelect.style.color = 'white';
  retentionSelect.style.border = '1px solid #555';
  retentionSelect.style.fontSize = s(12);
  retentionSelect.style.cursor = 'pointer';
  retentionSelect.style.width = '100%';
  retentionSelect.style.boxSizing = 'border-box';

  const retentionOptions: CacheRetentionDays[] = [30, 90, 180, 365, 0];
  const currentRetention = getCacheRetentionDays();
  const formatRetentionOption = (days: CacheRetentionDays): string =>
    days === 0 ? t('cacheForever') : t('cacheDays', { days });

  retentionOptions.forEach((days) => {
    const opt = document.createElement('option');
    opt.value = String(days);
    opt.innerText = formatRetentionOption(days);
    if (days === currentRetention) opt.selected = true;
    retentionSelect.appendChild(opt);
  });

  retentionWrap.appendChild(retentionLabel);
  retentionWrap.appendChild(retentionSelect);

  cacheControlsRow.appendChild(maxCountWrap);
  cacheControlsRow.appendChild(retentionWrap);
  cacheCard.appendChild(cacheControlsRow);

  const cacheFooterRow = document.createElement('div');
  cacheFooterRow.style.display = 'flex';
  cacheFooterRow.style.alignItems = 'center';
  cacheFooterRow.style.justifyContent = 'space-between';
  cacheFooterRow.style.gap = s(8);
  cacheFooterRow.style.paddingTop = s(2);

  let latestStats: StickerCacheStats = { count: 0, totalBytes: 0 };
  const cacheStatsEl = document.createElement('span');
  cacheStatsEl.className = 'tt-cache-stats-label';
  cacheStatsEl.style.fontSize = s(11);
  cacheStatsEl.style.color = 'rgba(255, 255, 255, 0.62)';
  cacheStatsEl.innerText = t('cacheEmpty');

  const btnClearCache = document.createElement('button');
  btnClearCache.type = 'button';
  btnClearCache.dataset.action = 'clear-cache';
  btnClearCache.innerText = t('clearCache');
  btnClearCache.style.padding = `${s(5)} ${s(10)}`;
  btnClearCache.style.borderRadius = s(6);
  btnClearCache.style.border = '1px solid rgba(255, 255, 255, 0.22)';
  btnClearCache.style.backgroundColor = 'transparent';
  btnClearCache.style.color = '#e0e0e0';
  btnClearCache.style.fontSize = s(11);
  btnClearCache.style.fontWeight = '600';
  btnClearCache.style.cursor = 'pointer';
  btnClearCache.style.whiteSpace = 'nowrap';
  btnClearCache.style.transition = 'all 0.15s ease';

  const renderCacheStats = (stats: StickerCacheStats) => {
    latestStats = stats;
    if (stats.count === 0) {
      cacheStatsEl.innerText = t('cacheEmpty');
      btnClearCache.disabled = true;
      btnClearCache.style.opacity = '0.35';
      btnClearCache.style.cursor = 'not-allowed';
    } else {
      cacheStatsEl.innerText = t('cacheStatsText', {
        count: stats.count,
        size: formatCacheBytes(stats.totalBytes),
      });
      btnClearCache.disabled = false;
      btnClearCache.style.opacity = '1';
      btnClearCache.style.cursor = 'pointer';
    }
  };

  const refreshCacheStats = () => {
    void getStickerCacheStats().then((stats) => {
      if (overlay.isConnected) {
        renderCacheStats(stats);
      }
    });
  };

  const syncCacheToggleUI = () => {
    cacheToggleBtn.setAttribute('aria-checked', String(cacheEnabled));
    cacheToggleBtn.style.backgroundColor = cacheEnabled ? '#fe2c55' : '#4a4a4a';
    cacheToggleKnob.style.transform = cacheEnabled ? 'translateX(18px)' : 'translateX(0)';
    maxCountSelect.disabled = !cacheEnabled;
    retentionSelect.disabled = !cacheEnabled;
    cacheControlsRow.style.opacity = cacheEnabled ? '1' : '0.45';
  };

  syncCacheToggleUI();
  renderCacheStats(latestStats);

  cacheToggleBtn.onclick = () => {
    cacheEnabled = !cacheEnabled;
    setCacheEnabled(cacheEnabled);
    syncCacheToggleUI();
    if (!cacheEnabled) {
      stopBackgroundCacheQueue();
    }
  };

  maxCountSelect.onchange = () => {
    setCacheMaxCount(Number(maxCountSelect.value) as CacheMaxCount);
    void pruneStickerCache().then(refreshCacheStats);
  };

  retentionSelect.onchange = () => {
    setCacheRetentionDays(Number(retentionSelect.value) as CacheRetentionDays);
    void pruneStickerCache().then(refreshCacheStats);
  };

  btnClearCache.onclick = () => {
    if (btnClearCache.disabled) return;
    if (confirm(t('confirmClearCache'))) {
      void clearStickerCache().then(() => {
        renderCacheStats({ count: 0, totalBytes: 0 });
        callbacks.onRefreshUI();
      });
    }
  };

  cacheFooterRow.appendChild(cacheStatsEl);
  cacheFooterRow.appendChild(btnClearCache);
  cacheCard.appendChild(cacheFooterRow);
  modal.appendChild(cacheCard);

  const btnClear = document.createElement('button');
  btnClear.innerText = t('clearHistory');
  btnClear.style.padding = isMobile ? s(12) : '10px';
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

  btnClear.onclick = async () => {
    if (confirm(t('confirmClear'))) {
      btnClear.disabled = true;
      try {
        clearDownloadHistoryStorage();
        await clearDownloadHistoryDb();
        callbacks.onResetIndivButtonsVisual();
        alert(t('historyCleared'));
        close();
        callbacks.onRefreshUI();
      } finally {
        btnClear.disabled = false;
      }
    }
  };
  modal.appendChild(btnClear);

  const btnClearAll = document.createElement('button');
  btnClearAll.innerText = t('clearAllData');
  btnClearAll.style.padding = isMobile ? s(12) : '10px';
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

  btnClearAll.onclick = async () => {
    if (confirm(t('confirmClearAllData'))) {
      btnClearAll.disabled = true;
      try {
        clearAllAppStorage();
        await Promise.all([clearStickerCache(), clearDownloadHistoryDb()]);
        callbacks.onResetIndivButtonsVisual();
        alert(t('allDataCleared'));
        close();
        callbacks.onRefreshUI();
      } finally {
        btnClearAll.disabled = false;
      }
    }
  };
  modal.appendChild(btnClearAll);

  const btnClose = document.createElement('button');
  btnClose.innerText = t('close');
  btnClose.style.padding = isMobile ? s(12) : '10px';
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
    cacheTitle.innerText = t('cacheLocalTitle');
    cacheHint.innerText = t('cacheLocalHint');
    maxCountLabel.innerText = t('cacheMaxCountLabel');
    retentionLabel.innerText = t('cacheRetentionLabel');
    btnClearCache.innerText = t('clearCache');
    renderCacheStats(latestStats);
    btnClear.innerText = t('clearHistory');
    btnClearAll.innerText = t('clearAllData');
    btnClose.innerText = t('close');

    Array.from(maxCountSelect.options).forEach((opt) => {
      opt.innerText = formatMaxCountOption(Number(opt.value) as CacheMaxCount);
    });
    Array.from(retentionSelect.options).forEach((opt) => {
      opt.innerText = formatRetentionOption(Number(opt.value) as CacheRetentionDays);
    });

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
  refreshCacheStats();
};
