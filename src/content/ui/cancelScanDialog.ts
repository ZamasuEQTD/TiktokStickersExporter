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
  card.style.backgroundColor = '#1a1a1a';
  card.style.borderRadius = isMobile ? '16px 16px 0 0' : '16px';
  card.style.padding = isMobile ? '12px 16px 20px 16px' : '24px 22px 20px 22px';
  if (isMobile) {
    card.style.paddingBottom = 'calc(20px + env(safe-area-inset-bottom, 0px))';
    card.style.maxHeight = '90%';
    card.style.overflowY = 'auto';
  }
  card.style.width = isMobile ? '100%' : '380px';
  card.style.maxWidth = isMobile ? '100%' : '380px';
  card.style.boxSizing = 'border-box';
  card.style.color = 'white';
  card.style.textAlign = 'center';
  card.style.boxShadow = isMobile
    ? '0 -4px 30px rgba(0, 0, 0, 0.8)'
    : '0 10px 40px rgba(0, 0, 0, 0.8)';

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
  icon.style.margin = '0 auto 14px auto';
  icon.style.display = 'flex';
  icon.style.alignItems = 'center';
  icon.style.justifyContent = 'center';
  icon.style.width = '48px';
  icon.style.height = '48px';
  icon.style.borderRadius = '50%';
  icon.style.backgroundColor = 'rgba(254, 0, 79, 0.12)';
  icon.style.color = '#FE004F';
  setElementSvg(icon, SVG_ALERT_CIRCLE);
  card.appendChild(icon);

  const title = document.createElement('h3');
  title.innerText = t('cancelScanTitle');
  title.style.margin = '0 0 8px 0';
  title.style.fontSize = '17px';
  title.style.fontWeight = '700';
  title.style.color = '#ffffff';
  card.appendChild(title);

  const subtitle = document.createElement('p');
  subtitle.innerText = t('cancelScanSubtitle');
  subtitle.style.margin = '0 0 20px 0';
  subtitle.style.fontSize = '14px';
  subtitle.style.lineHeight = '1.45';
  subtitle.style.color = 'rgba(255, 255, 255, 0.7)';
  card.appendChild(subtitle);

  const btnCancelScan = document.createElement('button');
  btnCancelScan.innerText = t('cancelScanConfirm');
  btnCancelScan.style.width = '100%';
  btnCancelScan.style.padding = '12px';
  btnCancelScan.style.borderRadius = '10px';
  btnCancelScan.style.backgroundColor = 'transparent';
  btnCancelScan.style.border = '1.5px solid #FE004F';
  btnCancelScan.style.color = '#FE004F';
  btnCancelScan.style.fontWeight = '600';
  btnCancelScan.style.fontSize = '15px';
  btnCancelScan.style.cursor = 'pointer';
  btnCancelScan.style.marginBottom = '10px';
  btnCancelScan.style.transition = 'background-color 0.15s, transform 0.1s';
  btnCancelScan.addEventListener('mouseenter', () => {
    btnCancelScan.style.backgroundColor = 'rgba(254, 0, 79, 0.08)';
  });
  btnCancelScan.addEventListener('mouseleave', () => {
    btnCancelScan.style.backgroundColor = 'transparent';
  });
  btnCancelScan.onclick = () => {
    overlay.remove();
    onConfirmCancel();
  };
  card.appendChild(btnCancelScan);

  const btnContinue = document.createElement('button');
  btnContinue.innerText = t('continueScanning');
  btnContinue.style.width = '100%';
  btnContinue.style.padding = '12px';
  btnContinue.style.borderRadius = '10px';
  btnContinue.style.backgroundColor = 'rgba(255, 255, 255, 0.08)';
  btnContinue.style.border = 'none';
  btnContinue.style.color = '#ffffff';
  btnContinue.style.fontWeight = '600';
  btnContinue.style.fontSize = '15px';
  btnContinue.style.cursor = 'pointer';
  btnContinue.style.transition = 'background-color 0.15s, transform 0.1s';
  btnContinue.addEventListener('mouseenter', () => {
    btnContinue.style.backgroundColor = 'rgba(255, 255, 255, 0.14)';
  });
  btnContinue.addEventListener('mouseleave', () => {
    btnContinue.style.backgroundColor = 'rgba(255, 255, 255, 0.08)';
  });
  btnContinue.onclick = () => {
    overlay.remove();
    onContinue();
  };
  card.appendChild(btnContinue);

  overlay.appendChild(card);
  document.body.appendChild(overlay);
};
