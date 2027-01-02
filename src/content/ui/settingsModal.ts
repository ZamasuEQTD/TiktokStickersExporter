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
import { createSvgElement, SVG_CLOSE } from './icons';
import { applyFixedViewportOverlay, createDragHandle } from './primitives';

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
  overlay.style.backgroundColor = 'rgba(0, 0, 0, 0.72)';
  overlay.style.zIndex = '999999';
  overlay.style.display = 'flex';
  overlay.style.alignItems = isMobile ? 'flex-end' : 'center';
  overlay.style.justifyContent = 'center';
  overlay.style.padding = isMobile ? '0' : '20px';
  overlay.style.boxSizing = 'border-box';
  overlay.style.fontFamily =
    "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif";

  const close = () => {
    if (overlay.parentElement) overlay.parentElement.removeChild(overlay);
  };

  overlay.onclick = (e) => {
    if (e.target === overlay) close();
  };

  const modal = document.createElement('div');
  modal.style.position = 'relative';
  modal.style.backgroundColor = '#252525';
  modal.style.borderRadius = isMobile ? '16px 16px 0 0' : '16px';
  modal.style.padding = isMobile ? `${s(14)} ${s(18)} ${s(22)} ${s(18)}` : '20px 22px 20px 22px';
  if (isMobile) {
    modal.style.paddingBottom = `calc(${s(22)} + env(safe-area-inset-bottom, 0px))`;
  }
  modal.style.width = isMobile ? '100%' : '372px';
  modal.style.maxWidth = isMobile ? '100%' : '372px';
  modal.style.maxHeight = isMobile ? '88%' : '90%';
  modal.style.overflowY = 'auto';
  modal.style.boxSizing = 'border-box';
  modal.style.display = 'flex';
  modal.style.flexDirection = 'column';
  modal.style.boxShadow = isMobile
    ? '0 -4px 30px rgba(0, 0, 0, 0.8)'
    : '0 10px 40px rgba(0, 0, 0, 0.6)';
  modal.style.color = '#ffffff';
  modal.style.gap = isMobile ? s(12) : '12px';

  if (isMobile) {
    modal.style.animation = 'ttSlideUp 0.28s cubic-bezier(0.16, 1, 0.3, 1)';
    modal.appendChild(
      createDragHandle({
        width: '36px',
        backgroundColor: 'rgba(255, 255, 255, 0.25)',
        margin: '0 auto 8px auto',
      })
    );
  }

  // Header row: left-aligned title + circular 28x28 close button
  const headerRow = document.createElement('div');
  headerRow.style.display = 'flex';
  headerRow.style.alignItems = 'center';
  headerRow.style.justifyContent = 'space-between';
  headerRow.style.marginBottom = '4px';

  const header = document.createElement('h3');
  header.innerText = t('settings');
  header.style.margin = '0';
  header.style.fontSize = isMobile ? s(17) : '17px';
  header.style.fontWeight = '700';
  header.style.color = '#ffffff';

  const btnX = document.createElement('button');
  btnX.type = 'button';
  btnX.title = t('close');
  btnX.setAttribute('aria-label', t('close'));
  btnX.style.width = '28px';
  btnX.style.height = '28px';
  btnX.style.borderRadius = '50%';
  btnX.style.border = 'none';
  btnX.style.backgroundColor = 'rgba(255, 255, 255, 0.08)';
  btnX.style.color = 'rgba(255, 255, 255, 0.65)';
  btnX.style.display = 'inline-flex';
  btnX.style.alignItems = 'center';
  btnX.style.justifyContent = 'center';
  btnX.style.cursor = 'pointer';
  btnX.style.padding = '0';
  btnX.style.transition = 'background-color 0.15s ease, color 0.15s ease';
  const closeSvg = createSvgElement(SVG_CLOSE);
  closeSvg.setAttribute('width', '14');
  closeSvg.setAttribute('height', '14');
  btnX.appendChild(closeSvg);
  btnX.addEventListener('mouseenter', () => {
    btnX.style.backgroundColor = 'rgba(255, 255, 255, 0.15)';
    btnX.style.color = '#ffffff';
  });
  btnX.addEventListener('mouseleave', () => {
    btnX.style.backgroundColor = 'rgba(255, 255, 255, 0.08)';
    btnX.style.color = 'rgba(255, 255, 255, 0.65)';
  });
  btnX.onclick = close;

  headerRow.appendChild(header);
  headerRow.appendChild(btnX);
  modal.appendChild(headerRow);

  const styleLabel = (el: HTMLLabelElement) => {
    el.style.display = 'block';
    el.style.fontSize = '12px';
    el.style.fontWeight = '500';
    el.style.color = 'rgba(255, 255, 255, 0.58)';
    el.style.marginBottom = '6px';
    el.style.whiteSpace = 'nowrap';
    el.style.overflow = 'hidden';
    el.style.textOverflow = 'ellipsis';
  };

  // Row 1: Language + Download delay (2 columns)
  const topRow = document.createElement('div');
  topRow.style.display = 'grid';
  topRow.style.gridTemplateColumns = '1fr 1fr';
  topRow.style.gap = '10px';
  topRow.style.alignItems = 'end';

  const langContainer = document.createElement('div');
  langContainer.style.minWidth = '0';

  const langLabel = document.createElement('label');
  langLabel.innerText = t('languageLabel');
  styleLabel(langLabel);

  const langSelect = document.createElement('select');
  langSelect.className = 'tt-settings-select';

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

  const delayContainer = document.createElement('div');
  delayContainer.style.minWidth = '0';

  const delayLabel = document.createElement('label');
  delayLabel.innerText = t('delayLabel');
  delayLabel.title = t('delayLabel');
  styleLabel(delayLabel);

  const delayInputWrap = document.createElement('div');
  delayInputWrap.style.position = 'relative';

  const delayInput = document.createElement('input');
  delayInput.type = 'number';
  delayInput.className = 'tt-settings-input';
  delayInput.min = '0.5';
  delayInput.max = '10';
  delayInput.step = '0.5';
  delayInput.value = String(getDelay());
  delayInput.onchange = () => {
    localStorage.setItem(STORAGE_KEYS.delay, delayInput.value);
  };

  const delayUnit = document.createElement('span');
  delayUnit.textContent = 's';
  delayUnit.style.position = 'absolute';
  delayUnit.style.right = '10px';
  delayUnit.style.top = '50%';
  delayUnit.style.transform = 'translateY(-50%)';
  delayUnit.style.fontSize = '12px';
  delayUnit.style.color = 'rgba(255, 255, 255, 0.4)';
  delayUnit.style.pointerEvents = 'none';

  delayInputWrap.appendChild(delayInput);
  delayInputWrap.appendChild(delayUnit);
  delayContainer.appendChild(delayLabel);
  delayContainer.appendChild(delayInputWrap);

  topRow.appendChild(langContainer);
  topRow.appendChild(delayContainer);
  modal.appendChild(topRow);

  // Row 2: Static images + Animated stickers (2 columns)
  const formatsRow = document.createElement('div');
  formatsRow.style.display = 'grid';
  formatsRow.style.gridTemplateColumns = '1fr 1fr';
  formatsRow.style.alignItems = 'end';
  formatsRow.style.gap = '10px';

  const staticFormatContainer = document.createElement('div');
  staticFormatContainer.style.minWidth = '0';

  const staticFormatLabel = document.createElement('label');
  staticFormatLabel.innerText = t('formatStaticLabel');
  styleLabel(staticFormatLabel);

  const staticFormatSelect = document.createElement('select');
  staticFormatSelect.className = 'tt-settings-select';
  staticFormatSelect.dataset.setting = 'static-format';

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
  animatedFormatContainer.style.minWidth = '0';

  const animatedFormatLabel = document.createElement('label');
  animatedFormatLabel.innerText = t('formatAnimatedLabel');
  styleLabel(animatedFormatLabel);

  const animatedFormatSelect = document.createElement('select');
  animatedFormatSelect.className = 'tt-settings-select';
  animatedFormatSelect.dataset.setting = 'animated-format';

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

  // Local Chat Sticker Cache section (borderless elevated card)
  const cacheCard = document.createElement('div');
  cacheCard.className = 'tt-settings-cache-card';
  cacheCard.style.display = 'flex';
  cacheCard.style.flexDirection = 'column';
  cacheCard.style.gap = '12px';
  cacheCard.style.padding = '13px 14px';
  cacheCard.style.borderRadius = '12px';
  cacheCard.style.backgroundColor = 'rgba(255, 255, 255, 0.045)';
  cacheCard.style.marginTop = '2px';

  const cacheHeaderRow = document.createElement('div');
  cacheHeaderRow.style.display = 'flex';
  cacheHeaderRow.style.alignItems = 'flex-start';
  cacheHeaderRow.style.justifyContent = 'space-between';
  cacheHeaderRow.style.gap = '12px';

  const cacheTitleWrap = document.createElement('div');
  cacheTitleWrap.style.display = 'flex';
  cacheTitleWrap.style.flexDirection = 'column';
  cacheTitleWrap.style.gap = '2px';
  cacheTitleWrap.style.minWidth = '0';

  const cacheTitle = document.createElement('span');
  cacheTitle.innerText = t('cacheLocalTitle');
  cacheTitle.style.fontSize = '13.5px';
  cacheTitle.style.fontWeight = '600';
  cacheTitle.style.color = '#ffffff';

  const cacheHint = document.createElement('span');
  cacheHint.innerText = t('cacheLocalHint');
  cacheHint.style.fontSize = '11.5px';
  cacheHint.style.color = 'rgba(255, 255, 255, 0.5)';
  cacheHint.style.lineHeight = '1.35';

  cacheTitleWrap.appendChild(cacheTitle);
  cacheTitleWrap.appendChild(cacheHint);

  let cacheEnabled = getCacheEnabled();
  const cacheToggleBtn = document.createElement('button');
  cacheToggleBtn.type = 'button';
  cacheToggleBtn.setAttribute('role', 'switch');
  cacheToggleBtn.dataset.setting = 'cache-enabled';
  cacheToggleBtn.style.position = 'relative';
  cacheToggleBtn.style.width = '36px';
  cacheToggleBtn.style.height = '20px';
  cacheToggleBtn.style.borderRadius = '999px';
  cacheToggleBtn.style.border = 'none';
  cacheToggleBtn.style.padding = '0';
  cacheToggleBtn.style.cursor = 'pointer';
  cacheToggleBtn.style.flexShrink = '0';
  cacheToggleBtn.style.transition = 'background-color 0.15s ease';

  const cacheToggleKnob = document.createElement('span');
  cacheToggleKnob.style.position = 'absolute';
  cacheToggleKnob.style.top = '2px';
  cacheToggleKnob.style.left = '2px';
  cacheToggleKnob.style.width = '16px';
  cacheToggleKnob.style.height = '16px';
  cacheToggleKnob.style.borderRadius = '50%';
  cacheToggleKnob.style.backgroundColor = '#ffffff';
  cacheToggleKnob.style.transition = 'transform 0.15s ease';
  cacheToggleBtn.appendChild(cacheToggleKnob);

  cacheHeaderRow.appendChild(cacheTitleWrap);
  cacheHeaderRow.appendChild(cacheToggleBtn);
  cacheCard.appendChild(cacheHeaderRow);

  const cacheControlsRow = document.createElement('div');
  cacheControlsRow.style.display = 'grid';
  cacheControlsRow.style.gridTemplateColumns = '1fr 1fr';
  cacheControlsRow.style.alignItems = 'end';
  cacheControlsRow.style.gap = '10px';
  cacheControlsRow.style.transition = 'opacity 0.15s ease';

  const maxCountWrap = document.createElement('div');
  maxCountWrap.style.minWidth = '0';

  const maxCountLabel = document.createElement('label');
  maxCountLabel.innerText = t('cacheMaxCountLabel');
  styleLabel(maxCountLabel);

  const maxCountSelect = document.createElement('select');
  maxCountSelect.className = 'tt-settings-select';
  maxCountSelect.dataset.setting = 'cache-max-count';
  maxCountSelect.style.height = '32px';
  maxCountSelect.style.fontSize = '12.5px';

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
  retentionWrap.style.minWidth = '0';

  const retentionLabel = document.createElement('label');
  retentionLabel.innerText = t('cacheRetentionLabel');
  styleLabel(retentionLabel);

  const retentionSelect = document.createElement('select');
  retentionSelect.className = 'tt-settings-select';
  retentionSelect.dataset.setting = 'cache-retention-days';
  retentionSelect.style.height = '32px';
  retentionSelect.style.fontSize = '12.5px';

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
  cacheFooterRow.style.gap = '8px';

  let latestStats: StickerCacheStats = { count: 0, totalBytes: 0 };
  const cacheStatsEl = document.createElement('span');
  cacheStatsEl.className = 'tt-cache-stats-label';
  cacheStatsEl.style.fontSize = '11.5px';
  cacheStatsEl.style.color = 'rgba(255, 255, 255, 0.45)';
  cacheStatsEl.innerText = t('cacheEmpty');

  const btnClearCache = document.createElement('button');
  btnClearCache.type = 'button';
  btnClearCache.dataset.action = 'clear-cache';
  btnClearCache.innerText = t('clearCache');
  btnClearCache.style.height = '28px';
  btnClearCache.style.padding = '0 10px';
  btnClearCache.style.borderRadius = '7px';
  btnClearCache.style.border = 'none';
  btnClearCache.style.backgroundColor = 'rgba(255, 255, 255, 0.09)';
  btnClearCache.style.color = 'rgba(255, 255, 255, 0.85)';
  btnClearCache.style.fontSize = '11.5px';
  btnClearCache.style.fontWeight = '600';
  btnClearCache.style.cursor = 'pointer';
  btnClearCache.style.whiteSpace = 'nowrap';
  btnClearCache.style.transition = 'background-color 0.15s ease, color 0.15s ease';
  btnClearCache.addEventListener('mouseenter', () => {
    if (!btnClearCache.disabled) {
      btnClearCache.style.backgroundColor = 'rgba(255, 255, 255, 0.16)';
      btnClearCache.style.color = '#ffffff';
    }
  });
  btnClearCache.addEventListener('mouseleave', () => {
    btnClearCache.style.backgroundColor = 'rgba(255, 255, 255, 0.09)';
    btnClearCache.style.color = 'rgba(255, 255, 255, 0.85)';
  });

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
    cacheToggleBtn.style.backgroundColor = cacheEnabled ? '#fe2c55' : 'rgba(255, 255, 255, 0.2)';
    cacheToggleKnob.style.transform = cacheEnabled ? 'translateX(16px)' : 'translateX(0)';
    maxCountSelect.disabled = !cacheEnabled;
    retentionSelect.disabled = !cacheEnabled;
    cacheControlsRow.style.opacity = cacheEnabled ? '1' : '0.4';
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

  // Bottom danger actions row (2 side-by-side borderless pink-tinted buttons)
  const dangerRow = document.createElement('div');
  dangerRow.style.display = 'flex';
  dangerRow.style.gap = '8px';
  dangerRow.style.marginTop = '2px';

  const styleDangerBtn = (btn: HTMLButtonElement) => {
    btn.type = 'button';
    btn.style.flex = '1';
    btn.style.height = '36px';
    btn.style.padding = '0 10px';
    btn.style.borderRadius = '8px';
    btn.style.border = 'none';
    btn.style.backgroundColor = 'rgba(254, 44, 85, 0.12)';
    btn.style.color = '#fe2c55';
    btn.style.fontSize = '12px';
    btn.style.fontWeight = '600';
    btn.style.cursor = 'pointer';
    btn.style.whiteSpace = 'nowrap';
    btn.style.overflow = 'hidden';
    btn.style.textOverflow = 'ellipsis';
    btn.style.transition = 'background-color 0.15s ease';
    btn.addEventListener('mouseenter', () => {
      btn.style.backgroundColor = 'rgba(254, 44, 85, 0.22)';
    });
    btn.addEventListener('mouseleave', () => {
      btn.style.backgroundColor = 'rgba(254, 44, 85, 0.12)';
    });
  };

  const btnClear = document.createElement('button');
  btnClear.innerText = t('clearHistory');
  btnClear.title = t('clearHistory');
  styleDangerBtn(btnClear);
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

  const btnClearAll = document.createElement('button');
  btnClearAll.innerText = t('clearAllData');
  btnClearAll.title = t('clearAllData');
  styleDangerBtn(btnClearAll);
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

  dangerRow.appendChild(btnClear);
  dangerRow.appendChild(btnClearAll);
  modal.appendChild(dangerRow);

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
    delayLabel.title = t('delayLabel');
    staticFormatLabel.innerText = t('formatStaticLabel');
    animatedFormatLabel.innerText = t('formatAnimatedLabel');
    cacheTitle.innerText = t('cacheLocalTitle');
    cacheHint.innerText = t('cacheLocalHint');
    maxCountLabel.innerText = t('cacheMaxCountLabel');
    retentionLabel.innerText = t('cacheRetentionLabel');
    btnClearCache.innerText = t('clearCache');
    renderCacheStats(latestStats);
    btnClear.innerText = t('clearHistory');
    btnClear.title = t('clearHistory');
    btnClearAll.innerText = t('clearAllData');
    btnClearAll.title = t('clearAllData');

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
