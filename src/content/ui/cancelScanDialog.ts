import { isMobileDevice } from '../device';
import { t } from '../i18n';
import { ELEMENT_IDS } from '../selectors';
import { ensureModalAnimationsStyle } from '../styles';
import { setElementSvg, SVG_ALERT_CIRCLE } from './icons';
import { applyFixedViewportOverlay, createDragHandle } from './primitives';

export const showCancelScanConfirmationDialog = (
  onConfirmCancel: () => void,
  onContinue: () => void
): void => {
  ensureModalAnimationsStyle();

  if (document.getElementById(ELEMENT_IDS.cancelScanDialog)) return;

  const isMobile = isMobileDevice();
  const overlay = document.createElement('div');
  overlay.id = ELEMENT_IDS.cancelScanDialog;
  applyFixedViewportOverlay(overlay);
  overlay.style.backgroundColor = 'rgba(0, 0, 0, 0.7)';
  overlay.style.zIndex = '100000005';
  overlay.style.display = 'flex';
  overlay.style.alignItems = isMobile ? 'flex-end' : 'center';
  overlay.style.justifyContent = 'center';
  overlay.style.padding = isMobile ? '0' : '20px';
  overlay.style.boxSizing = 'border-box';
  overlay.style.fontFamily =
    "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif";

  const card = document.createElement('div');
  card.style.position = 'relative';
  card.style.backgroundColor = '#252525';
  card.style.borderRadius = isMobile ? '16px 16px 0 0' : '16px';
  card.style.padding = isMobile ? '12px 16px 20px 16px' : '26px 24px 22px 24px';
  if (isMobile) {
    card.style.paddingBottom = 'calc(20px + env(safe-area-inset-bottom, 0px))';
    card.style.maxHeight = '90%';
    card.style.overflowY = 'auto';
  }
  card.style.width = isMobile ? '100%' : '340px';
  card.style.maxWidth = isMobile ? '100%' : '340px';
  card.style.boxSizing = 'border-box';
  card.style.color = 'white';
  card.style.textAlign = 'center';
  card.style.boxShadow = isMobile
    ? '0 -4px 30px rgba(0, 0, 0, 0.8)'
    : '0 10px 40px rgba(0, 0, 0, 0.65)';

  if (isMobile) {
    card.style.animation = 'ttSlideUp 0.24s cubic-bezier(0.16, 1, 0.3, 1)';
    card.appendChild(
      createDragHandle({
        width: '36px',
        backgroundColor: 'rgba(255, 255, 255, 0.25)',
        margin: '0 auto 16px auto',
      })
    );
  }

  const icon = document.createElement('div');
  icon.style.margin = '0 auto 12px auto';
  icon.style.display = 'flex';
  icon.style.alignItems = 'center';
  icon.style.justifyContent = 'center';
  icon.style.width = '46px';
  icon.style.height = '46px';
  icon.style.borderRadius = '50%';
  icon.style.backgroundColor = 'rgba(254, 44, 85, 0.14)';
  icon.style.color = '#fe2c55';
  setElementSvg(icon, SVG_ALERT_CIRCLE);
  card.appendChild(icon);

  const title = document.createElement('h3');
  title.innerText = t('cancelScanTitle');
  title.style.margin = '0 0 6px 0';
  title.style.fontSize = '17px';
  title.style.fontWeight = '700';
  title.style.color = '#ffffff';
  card.appendChild(title);

  const subtitle = document.createElement('p');
  subtitle.innerText = t('cancelScanSubtitle');
  subtitle.style.margin = '0 0 20px 0';
  subtitle.style.fontSize = '13px';
  subtitle.style.lineHeight = '1.45';
  subtitle.style.color = 'rgba(255, 255, 255, 0.6)';
  card.appendChild(subtitle);

  const actionsRow = document.createElement('div');
  actionsRow.style.display = 'flex';
  actionsRow.style.alignItems = 'center';
  actionsRow.style.gap = '10px';
  actionsRow.style.width = '100%';

  const btnContinue = document.createElement('button');
  btnContinue.type = 'button';
  btnContinue.innerText = t('continueScanning');
  btnContinue.style.flex = '1';
  btnContinue.style.height = '40px';
  btnContinue.style.padding = '0 12px';
  btnContinue.style.borderRadius = '8px';
  btnContinue.style.backgroundColor = 'rgba(255, 255, 255, 0.09)';
  btnContinue.style.border = 'none';
  btnContinue.style.color = '#ffffff';
  btnContinue.style.fontWeight = '600';
  btnContinue.style.fontSize = '13.5px';
  btnContinue.style.cursor = 'pointer';
  btnContinue.style.transition = 'background-color 0.15s ease';
  btnContinue.addEventListener('mouseenter', () => {
    btnContinue.style.backgroundColor = 'rgba(255, 255, 255, 0.16)';
  });
  btnContinue.addEventListener('mouseleave', () => {
    btnContinue.style.backgroundColor = 'rgba(255, 255, 255, 0.09)';
  });
  btnContinue.onclick = () => {
    overlay.remove();
    onContinue();
  };

  const btnCancelScan = document.createElement('button');
  btnCancelScan.type = 'button';
  btnCancelScan.innerText = t('cancelScanConfirm');
  btnCancelScan.style.flex = '1';
  btnCancelScan.style.height = '40px';
  btnCancelScan.style.padding = '0 12px';
  btnCancelScan.style.borderRadius = '8px';
  btnCancelScan.style.backgroundColor = '#fe2c55';
  btnCancelScan.style.border = 'none';
  btnCancelScan.style.color = '#ffffff';
  btnCancelScan.style.fontWeight = '600';
  btnCancelScan.style.fontSize = '13.5px';
  btnCancelScan.style.cursor = 'pointer';
  btnCancelScan.style.transition = 'background-color 0.15s ease';
  btnCancelScan.addEventListener('mouseenter', () => {
    btnCancelScan.style.backgroundColor = '#e8254b';
  });
  btnCancelScan.addEventListener('mouseleave', () => {
    btnCancelScan.style.backgroundColor = '#fe2c55';
  });
  btnCancelScan.onclick = () => {
    overlay.remove();
    onConfirmCancel();
  };

  actionsRow.appendChild(btnContinue);
  actionsRow.appendChild(btnCancelScan);
  card.appendChild(actionsRow);

  overlay.appendChild(card);
  document.body.appendChild(overlay);
};
