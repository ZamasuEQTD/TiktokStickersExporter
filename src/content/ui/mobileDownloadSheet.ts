import { t } from '../i18n';
import { ELEMENT_IDS } from '../selectors';
import { ensureModalAnimationsStyle } from '../styles';
import type { DownloadAction } from '../types';
import { setElementSvg, SVG_DOWNLOAD_SHEET, SVG_ZIP_SHEET } from './icons';
import { createDragHandle } from './primitives';

export const showMobileDownloadOptionsBottomSheet = (
  _selectedCount: number,
  onSelect: (action: DownloadAction) => void
): void => {
  ensureModalAnimationsStyle();

  const overlay = document.createElement('div');
  overlay.id = ELEMENT_IDS.downloadOptionsOverlay;
  overlay.style.position = 'fixed';
  overlay.style.top = '0';
  overlay.style.left = '0';
  overlay.style.width = '100vw';
  overlay.style.height = '100vh';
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
  sheet.style.width = '100%';
  sheet.style.maxWidth = '100%';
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
      margin: '0 auto 16px auto',
    })
  );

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
    onSelect('zip')
  );
  const rowSeq = createTikTokRow(SVG_DOWNLOAD_SHEET, t('downloadSeqOption'), false, () =>
    onSelect('seq')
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
