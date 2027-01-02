import { isMobileDevice } from '../device';
import { t } from '../i18n';
import { markReviewDismissed, openStoreReviewPage } from '../reviewPrompt';
import { ELEMENT_IDS } from '../selectors';
import { ensureModalAnimationsStyle } from '../styles';
import { createSvgElement, setElementSvg, SVG_CLOSE, SVG_STAR } from './icons';
import { applyFixedViewportOverlay, createDragHandle } from './primitives';

export const showReviewPromptModal = (): void => {
  ensureModalAnimationsStyle();

  if (document.getElementById(ELEMENT_IDS.reviewPromptOverlay)) return;

  const isMobile = isMobileDevice();
  const overlay = document.createElement('div');
  overlay.id = ELEMENT_IDS.reviewPromptOverlay;
  overlay.dataset.ttExporterModal = 'true';
  applyFixedViewportOverlay(overlay);
  overlay.style.backgroundColor = 'rgba(0, 0, 0, 0.7)';
  overlay.style.zIndex = '100000006';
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
  card.style.padding = isMobile ? '12px 20px 22px 20px' : '26px 24px 20px 24px';
  if (isMobile) {
    card.style.paddingBottom = 'calc(22px + env(safe-area-inset-bottom, 0px))';
    card.style.maxHeight = '90%';
    card.style.overflowY = 'auto';
  }
  card.style.width = isMobile ? '100%' : '340px';
  card.style.maxWidth = isMobile ? '100%' : '340px';
  card.style.boxSizing = 'border-box';
  card.style.color = '#ffffff';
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
        margin: '0 auto 14px auto',
      })
    );
  }

  const checkbox = document.createElement('input');
  checkbox.type = 'checkbox';
  checkbox.className = 'tt-review-checkbox';
  checkbox.dataset.ttReviewDontShow = 'true';

  const dismiss = () => {
    markReviewDismissed(checkbox.checked);
    overlay.remove();
  };

  // Top-right circular close button (28x28)
  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.title = t('close');
  closeBtn.setAttribute('aria-label', t('close'));
  closeBtn.style.position = 'absolute';
  closeBtn.style.top = '14px';
  closeBtn.style.right = '14px';
  closeBtn.style.width = '28px';
  closeBtn.style.height = '28px';
  closeBtn.style.borderRadius = '50%';
  closeBtn.style.border = 'none';
  closeBtn.style.backgroundColor = 'rgba(255, 255, 255, 0.08)';
  closeBtn.style.color = 'rgba(255, 255, 255, 0.65)';
  closeBtn.style.display = 'inline-flex';
  closeBtn.style.alignItems = 'center';
  closeBtn.style.justifyContent = 'center';
  closeBtn.style.cursor = 'pointer';
  closeBtn.style.padding = '0';
  closeBtn.style.transition = 'background-color 0.15s ease, color 0.15s ease';
  const closeSvg = createSvgElement(SVG_CLOSE);
  closeSvg.setAttribute('width', '14');
  closeSvg.setAttribute('height', '14');
  closeBtn.appendChild(closeSvg);
  closeBtn.addEventListener('mouseenter', () => {
    closeBtn.style.backgroundColor = 'rgba(255, 255, 255, 0.15)';
    closeBtn.style.color = '#ffffff';
  });
  closeBtn.addEventListener('mouseleave', () => {
    closeBtn.style.backgroundColor = 'rgba(255, 255, 255, 0.08)';
    closeBtn.style.color = 'rgba(255, 255, 255, 0.65)';
  });
  closeBtn.onclick = dismiss;
  card.appendChild(closeBtn);

  // Pink circular star badge (46x46)
  const badge = document.createElement('div');
  badge.style.margin = '0 auto 14px auto';
  badge.style.width = '46px';
  badge.style.height = '46px';
  badge.style.borderRadius = '50%';
  badge.style.backgroundColor = 'rgba(254, 44, 85, 0.14)';
  badge.style.color = '#fe2c55';
  badge.style.display = 'flex';
  badge.style.alignItems = 'center';
  badge.style.justifyContent = 'center';
  setElementSvg(badge, SVG_STAR);
  const badgeSvg = badge.querySelector('svg');
  if (badgeSvg) {
    badgeSvg.setAttribute('width', '22');
    badgeSvg.setAttribute('height', '22');
  }
  card.appendChild(badge);

  // Title & subtitle
  const title = document.createElement('h3');
  title.textContent = t('reviewPromptTitle');
  title.style.margin = '0 0 6px 0';
  title.style.fontSize = '17px';
  title.style.fontWeight = '700';
  title.style.color = '#ffffff';
  card.appendChild(title);

  const subtitle = document.createElement('p');
  subtitle.textContent = t('reviewPromptSubtitle');
  subtitle.style.margin = '0 0 20px 0';
  subtitle.style.fontSize = '13px';
  subtitle.style.lineHeight = '1.45';
  subtitle.style.color = 'rgba(255, 255, 255, 0.6)';
  card.appendChild(subtitle);

  // Action buttons stack
  const actionsStack = document.createElement('div');
  actionsStack.style.display = 'flex';
  actionsStack.style.flexDirection = 'column';
  actionsStack.style.gap = '8px';

  const rateBtn = document.createElement('button');
  rateBtn.type = 'button';
  rateBtn.dataset.ttReviewRateBtn = 'true';
  rateBtn.style.width = '100%';
  rateBtn.style.height = '40px';
  rateBtn.style.borderRadius = '8px';
  rateBtn.style.border = 'none';
  rateBtn.style.backgroundColor = '#fe2c55';
  rateBtn.style.color = '#ffffff';
  rateBtn.style.fontSize = '13.5px';
  rateBtn.style.fontWeight = '700';
  rateBtn.style.cursor = 'pointer';
  rateBtn.style.display = 'inline-flex';
  rateBtn.style.alignItems = 'center';
  rateBtn.style.justifyContent = 'center';
  rateBtn.style.gap = '7px';
  rateBtn.style.transition = 'background-color 0.15s ease';
  const rateStarSvg = createSvgElement(SVG_STAR);
  rateStarSvg.setAttribute('width', '15');
  rateStarSvg.setAttribute('height', '15');
  const rateText = document.createElement('span');
  rateText.textContent = t('reviewPromptRateBtn');
  rateBtn.appendChild(rateStarSvg);
  rateBtn.appendChild(rateText);
  rateBtn.addEventListener('mouseenter', () => {
    rateBtn.style.backgroundColor = '#ea284e';
  });
  rateBtn.addEventListener('mouseleave', () => {
    rateBtn.style.backgroundColor = '#fe2c55';
  });
  rateBtn.onclick = () => {
    openStoreReviewPage();
    overlay.remove();
  };

  const laterBtn = document.createElement('button');
  laterBtn.type = 'button';
  laterBtn.dataset.ttReviewLaterBtn = 'true';
  laterBtn.textContent = t('reviewPromptLaterBtn');
  laterBtn.style.width = '100%';
  laterBtn.style.height = '38px';
  laterBtn.style.borderRadius = '8px';
  laterBtn.style.border = 'none';
  laterBtn.style.backgroundColor = 'rgba(255, 255, 255, 0.09)';
  laterBtn.style.color = 'rgba(255, 255, 255, 0.85)';
  laterBtn.style.fontSize = '13px';
  laterBtn.style.fontWeight = '600';
  laterBtn.style.cursor = 'pointer';
  laterBtn.style.transition = 'background-color 0.15s ease, color 0.15s ease';
  laterBtn.addEventListener('mouseenter', () => {
    laterBtn.style.backgroundColor = 'rgba(255, 255, 255, 0.15)';
    laterBtn.style.color = '#ffffff';
  });
  laterBtn.addEventListener('mouseleave', () => {
    laterBtn.style.backgroundColor = 'rgba(255, 255, 255, 0.09)';
    laterBtn.style.color = 'rgba(255, 255, 255, 0.85)';
  });
  laterBtn.onclick = dismiss;

  actionsStack.appendChild(rateBtn);
  actionsStack.appendChild(laterBtn);
  card.appendChild(actionsStack);

  // "Don't show this again" checkbox
  const checkLabel = document.createElement('label');
  checkLabel.style.display = 'inline-flex';
  checkLabel.style.alignItems = 'center';
  checkLabel.style.gap = '8px';
  checkLabel.style.marginTop = '14px';
  checkLabel.style.fontSize = '12px';
  checkLabel.style.color = 'rgba(255, 255, 255, 0.55)';
  checkLabel.style.cursor = 'pointer';
  checkLabel.style.userSelect = 'none';
  checkLabel.addEventListener('mouseenter', () => {
    checkLabel.style.color = 'rgba(255, 255, 255, 0.78)';
  });
  checkLabel.addEventListener('mouseleave', () => {
    checkLabel.style.color = 'rgba(255, 255, 255, 0.55)';
  });

  const checkText = document.createElement('span');
  checkText.textContent = t('reviewPromptDontShow');
  checkLabel.appendChild(checkbox);
  checkLabel.appendChild(checkText);
  card.appendChild(checkLabel);

  overlay.onclick = (e) => {
    if (e.target === overlay) dismiss();
  };

  overlay.appendChild(card);
  document.body.appendChild(overlay);
};
