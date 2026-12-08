import { isMp4EncodingSupportedSync } from '../converter';
import { t } from '../i18n';
import { ELEMENT_IDS } from '../selectors';
import { ensureModalAnimationsStyle } from '../styles';
import type {
  AnimatedFormat,
  DownloadAction,
  DownloadFormatConfig,
  StaticFormat,
} from '../types';
import { setElementSvg, SVG_DOWNLOAD_SHEET, SVG_ZIP_SHEET } from './icons';
import { applyFixedViewportOverlay, createDragHandle } from './primitives';

export const showMobileDownloadOptionsBottomSheet = (
  _selectedCount: number,
  initialFormatConfig: DownloadFormatConfig,
  onSelect: (action: DownloadAction, formatConfig: DownloadFormatConfig) => void
): void => {
  ensureModalAnimationsStyle();

  const mp4Supported = isMp4EncodingSupportedSync();
  const chosenFormat: DownloadFormatConfig = {
    staticFormat: initialFormatConfig.staticFormat,
    animatedFormat:
      initialFormatConfig.animatedFormat === 'mp4' && !mp4Supported
        ? 'original'
        : initialFormatConfig.animatedFormat,
  };

  const overlay = document.createElement('div');
  overlay.id = ELEMENT_IDS.downloadOptionsOverlay;
  applyFixedViewportOverlay(overlay);
  overlay.style.backgroundColor = 'rgba(0, 0, 0, 0.7)';
  overlay.style.zIndex = '10000000';
  overlay.style.display = 'flex';
  overlay.style.alignItems = 'flex-end';
  overlay.style.justifyContent = 'center';
  overlay.style.padding = '0';
  overlay.style.boxSizing = 'border-box';

  const sheet = document.createElement('div');
  sheet.style.position = 'relative';
  sheet.style.backgroundColor = '#1a1a1a';
  sheet.style.borderRadius = '16px 16px 0 0';
  sheet.style.padding = '12px 16px 20px 16px';
  sheet.style.paddingBottom = 'calc(20px + env(safe-area-inset-bottom, 0px))';
  sheet.style.width = '100%';
  sheet.style.maxWidth = '100%';
  sheet.style.maxHeight = '90%';
  sheet.style.overflowY = 'auto';
  sheet.style.boxSizing = 'border-box';
  sheet.style.color = 'white';
  sheet.style.fontFamily =
    "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif";
  sheet.style.animation = 'ttSlideUp 0.24s cubic-bezier(0.16, 1, 0.3, 1)';
  sheet.style.boxShadow = '0 -4px 30px rgba(0, 0, 0, 0.8)';

  sheet.appendChild(
    createDragHandle({
      width: '36px',
      backgroundColor: 'rgba(255, 255, 255, 0.25)',
      margin: '0 auto 14px auto',
    })
  );

  // Format selector card (Images: Original/PNG/JPG + Animated: Original/GIF)
  const formatCard = document.createElement('div');
  formatCard.className = 'tt-mobile-format-card';
  formatCard.style.backgroundColor = 'rgba(255, 255, 255, 0.06)';
  formatCard.style.borderRadius = '14px';
  formatCard.style.padding = '4px 14px';
  formatCard.style.marginBottom = '10px';

  const createPillSelectorRow = <T extends string>(
    labelText: string,
    options: { value: T; label: string }[],
    initialValue: T,
    hasDivider: boolean,
    onChange: (next: T) => void
  ) => {
    const row = document.createElement('div');
    row.style.display = 'flex';
    row.style.alignItems = 'center';
    row.style.justifyContent = 'space-between';
    row.style.gap = '10px';
    row.style.padding = '10px 0';
    if (hasDivider) {
      row.style.borderBottom = '1px solid rgba(255, 255, 255, 0.06)';
    }

    const label = document.createElement('span');
    label.textContent = labelText;
    label.style.fontSize = '13px';
    label.style.fontWeight = '600';
    label.style.color = '#d0d0d0';
    label.style.whiteSpace = 'nowrap';

    const pillsWrap = document.createElement('div');
    pillsWrap.style.display = 'inline-flex';
    pillsWrap.style.alignItems = 'center';
    pillsWrap.style.gap = '4px';
    pillsWrap.style.backgroundColor = 'rgba(0, 0, 0, 0.35)';
    pillsWrap.style.padding = '3px';
    pillsWrap.style.borderRadius = '9px';

    let activeVal = initialValue;
    const buttons: { value: T; btn: HTMLButtonElement }[] = [];

    const refresh = () => {
      for (const item of buttons) {
        const isActive = item.value === activeVal;
        item.btn.dataset.active = String(isActive);
        item.btn.style.backgroundColor = isActive ? '#fe2c55' : 'transparent';
        item.btn.style.color = isActive ? '#ffffff' : '#bbbbbb';
        item.btn.style.fontWeight = isActive ? '700' : '500';
      }
    };

    for (const opt of options) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.textContent = opt.label;
      btn.dataset.formatValue = opt.value;
      btn.style.border = 'none';
      btn.style.borderRadius = '7px';
      btn.style.padding = '7px 11px';
      btn.style.fontSize = '12px';
      btn.style.cursor = 'pointer';
      btn.style.whiteSpace = 'nowrap';
      btn.style.transition = 'background-color 0.14s, color 0.14s';
      btn.onclick = (e) => {
        e.stopPropagation();
        activeVal = opt.value;
        onChange(opt.value);
        refresh();
      };
      buttons.push({ value: opt.value, btn });
      pillsWrap.appendChild(btn);
    }

    refresh();
    row.appendChild(label);
    row.appendChild(pillsWrap);
    return row;
  };

  formatCard.appendChild(
    createPillSelectorRow<StaticFormat>(
      t('formatStaticShort'),
      [
        { value: 'original', label: t('formatWebp') },
        { value: 'png', label: t('formatPng') },
        { value: 'jpeg', label: t('formatJpg') },
      ],
      chosenFormat.staticFormat,
      true,
      (val) => {
        chosenFormat.staticFormat = val;
      }
    )
  );

  const animatedFormatOptions: { value: AnimatedFormat; label: string }[] = [
    { value: 'original', label: t('formatWebp') },
    { value: 'gif', label: t('formatGif') },
    ...(mp4Supported ? [{ value: 'mp4' as const, label: t('formatMp4') }] : []),
  ];

  formatCard.appendChild(
    createPillSelectorRow<AnimatedFormat>(
      t('formatAnimatedShort'),
      animatedFormatOptions,
      chosenFormat.animatedFormat,
      false,
      (val) => {
        chosenFormat.animatedFormat = val;
      }
    )
  );

  sheet.appendChild(formatCard);

  const group = document.createElement('div');
  group.style.backgroundColor = 'rgba(255, 255, 255, 0.06)';
  group.style.borderRadius = '14px';
  group.style.overflow = 'hidden';
  group.style.marginBottom = '10px';

  const createTikTokRow = (
    iconSvg: string,
    label: string,
    hasDivider: boolean,
    onClick: () => void
  ) => {
    const row = document.createElement('div');
    row.style.display = 'flex';
    row.style.alignItems = 'center';
    row.style.padding = '15px 18px';
    row.style.cursor = 'pointer';
    row.style.userSelect = 'none';
    row.style.transition = 'background-color 0.15s';
    if (hasDivider) {
      row.style.borderBottom = '1px solid rgba(255, 255, 255, 0.06)';
    }

    const iconEl = document.createElement('div');
    iconEl.style.display = 'flex';
    iconEl.style.alignItems = 'center';
    iconEl.style.justifyContent = 'center';
    iconEl.style.marginRight = '14px';
    iconEl.style.color = '#ffffff';
    iconEl.style.flexShrink = '0';
    setElementSvg(iconEl, iconSvg);
    row.appendChild(iconEl);

    const labelEl = document.createElement('div');
    labelEl.innerText = label;
    labelEl.style.fontSize = '15px';
    labelEl.style.fontWeight = '500';
    labelEl.style.color = '#ffffff';
    row.appendChild(labelEl);

    row.addEventListener(
      'touchstart',
      () => {
        row.style.backgroundColor = 'rgba(255, 255, 255, 0.1)';
      },
      { passive: true }
    );
    row.addEventListener(
      'touchend',
      () => {
        row.style.backgroundColor = 'transparent';
      },
      { passive: true }
    );

    row.onclick = () => {
      overlay.remove();
      onClick();
    };

    return row;
  };

  const rowZip = createTikTokRow(SVG_ZIP_SHEET, t('downloadZipOption'), true, () =>
    onSelect('zip', { ...chosenFormat })
  );
  const rowSeq = createTikTokRow(SVG_DOWNLOAD_SHEET, t('downloadSeqOption'), false, () =>
    onSelect('seq', { ...chosenFormat })
  );

  group.appendChild(rowZip);
  group.appendChild(rowSeq);
  sheet.appendChild(group);

  const btnCancel = document.createElement('button');
  btnCancel.innerText = t('cancel');
  btnCancel.style.width = '100%';
  btnCancel.style.padding = '14px';
  btnCancel.style.borderRadius = '14px';
  btnCancel.style.backgroundColor = 'rgba(255, 255, 255, 0.06)';
  btnCancel.style.color = '#ffffff';
  btnCancel.style.border = 'none';
  btnCancel.style.fontSize = '15px';
  btnCancel.style.fontWeight = '600';
  btnCancel.style.cursor = 'pointer';
  btnCancel.style.transition = 'background-color 0.15s';
  btnCancel.onclick = () => overlay.remove();

  sheet.appendChild(btnCancel);

  overlay.onclick = (e) => {
    if (e.target === overlay) {
      overlay.remove();
    }
  };

  overlay.appendChild(sheet);
  document.body.appendChild(overlay);
};
