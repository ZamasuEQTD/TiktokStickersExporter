import { createResponsiveScaler, isMobileDevice } from '../device';
import { t } from '../i18n';
import { ensureModalAnimationsStyle } from '../styles';
import type { DownloadAction, ProgressModalController } from '../types';
import { applyFixedViewportOverlay, createCloseButton, createDragHandle } from './primitives';

const createCheckIconSvg = (size: string): SVGSVGElement => {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('width', size);
  svg.setAttribute('height', size);
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2.6');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  const poly = document.createElementNS(ns, 'polyline');
  poly.setAttribute('points', '20 6 9 17 4 12');
  svg.appendChild(poly);
  return svg;
};

export const showProgressModal = (
  title: string,
  total: number,
  mode: DownloadAction,
  onCancel?: () => void
): ProgressModalController => {
  const isMobile = isMobileDevice();
  const s = createResponsiveScaler(isMobile);

  ensureModalAnimationsStyle();

  const overlay = document.createElement('div');
  applyFixedViewportOverlay(overlay);
  overlay.style.backgroundColor = 'rgba(0, 0, 0, 0.85)';
  overlay.style.zIndex = '9999999';
  overlay.style.display = 'flex';
  overlay.style.alignItems = isMobile ? 'flex-end' : 'center';
  overlay.style.justifyContent = 'center';
  overlay.style.padding = isMobile ? '0' : '20px';
  overlay.style.boxSizing = 'border-box';

  let wasCancelled = false;
  let isClosed = false;
  let countdownTimer: ReturnType<typeof setInterval> | null = null;
  let onCompleteClosed: (() => void) | null = null;

  const close = () => {
    if (isClosed) return;
    isClosed = true;
    if (countdownTimer) {
      clearInterval(countdownTimer);
      countdownTimer = null;
    }
    if (overlay.parentElement) {
      overlay.parentElement.removeChild(overlay);
    }
    const cb = onCompleteClosed;
    onCompleteClosed = null;
    cb?.();
  };

  const cancel = () => {
    if (wasCancelled || isClosed) return;
    wasCancelled = true;
    close();
    if (onCancel) onCancel();
  };

  overlay.onclick = (e) => {
    if (e.target === overlay) cancel();
  };

  const modal = document.createElement('div');
  modal.style.position = 'relative';
  modal.style.backgroundColor = '#252525';
  modal.style.borderRadius = isMobile ? '20px 20px 0 0' : '16px';
  modal.style.padding = isMobile ? `${s(16)} ${s(24)} ${s(28)} ${s(24)}` : '28px 24px 24px 24px';
  if (isMobile) {
    modal.style.paddingBottom = `calc(${s(28)} + env(safe-area-inset-bottom, 0px))`;
    modal.style.maxHeight = '90%';
    modal.style.overflowY = 'auto';
  }
  modal.style.width = isMobile ? '100%' : '380px';
  modal.style.maxWidth = isMobile ? '100%' : '420px';
  modal.style.display = 'flex';
  modal.style.flexDirection = 'column';
  modal.style.alignItems = 'center';
  modal.style.boxShadow = isMobile
    ? '0 -4px 30px rgba(0,0,0,0.8)'
    : '0 10px 40px rgba(0,0,0,0.6)';
  modal.style.color = 'white';
  modal.style.fontFamily =
    'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
  modal.style.boxSizing = 'border-box';
  if (isMobile) {
    modal.style.animation = 'ttSlideUp 0.28s cubic-bezier(0.16, 1, 0.3, 1)';
    modal.appendChild(
      createDragHandle({
        width: '40px',
        backgroundColor: 'rgba(255, 255, 255, 0.28)',
        margin: '0 auto 12px auto',
      })
    );
  }

  const btnX = createCloseButton({
    title: t('close'),
    top: isMobile ? s(12) : '12px',
    right: isMobile ? s(12) : '12px',
    size: isMobile ? s(32) : '32px',
    onClick: cancel,
  });
  modal.appendChild(btnX);

  const doneIcon = document.createElement('div');
  doneIcon.style.width = isMobile ? s(48) : '48px';
  doneIcon.style.height = isMobile ? s(48) : '48px';
  doneIcon.style.borderRadius = '50%';
  doneIcon.style.backgroundColor = 'rgba(254, 44, 85, 0.14)';
  doneIcon.style.color = '#fe2c55';
  doneIcon.style.display = 'none';
  doneIcon.style.alignItems = 'center';
  doneIcon.style.justifyContent = 'center';
  doneIcon.style.marginBottom = isMobile ? s(12) : '12px';
  doneIcon.appendChild(createCheckIconSvg(isMobile ? s(24) : '24'));

  const header = document.createElement('h3');
  header.textContent = title;
  header.style.margin = '0';
  header.style.fontSize = isMobile ? s(17) : '17px';
  header.style.fontWeight = '700';
  header.style.textAlign = 'center';
  header.style.color = '#ffffff';

  const completedSubtitle = document.createElement('div');
  completedSubtitle.style.display = 'none';
  completedSubtitle.style.marginTop = isMobile ? s(6) : '6px';
  completedSubtitle.style.fontSize = isMobile ? s(13) : '13px';
  completedSubtitle.style.color = 'rgba(255, 255, 255, 0.62)';
  completedSubtitle.style.textAlign = 'center';

  const isZipMode = mode === 'zip';
  const progressWrap = document.createElement('div');
  progressWrap.style.width = '100%';
  progressWrap.style.marginTop = isMobile ? s(18) : '18px';

  const progressMetaRow = document.createElement('div');
  progressMetaRow.style.display = 'flex';
  progressMetaRow.style.justifyContent = 'space-between';
  progressMetaRow.style.alignItems = 'center';
  progressMetaRow.style.marginBottom = isMobile ? s(8) : '8px';
  progressMetaRow.style.fontSize = isMobile ? s(12) : '12px';

  const statusEl = document.createElement('span');
  statusEl.textContent = isZipMode
    ? t('compressingProgress', { current: 1, total })
    : t('downloadingProgress', { current: 1, total });
  statusEl.style.color = 'rgba(255, 255, 255, 0.65)';

  const percentEl = document.createElement('span');
  percentEl.textContent = '0%';
  percentEl.style.color = '#ffffff';
  percentEl.style.fontWeight = '600';
  percentEl.style.fontVariantNumeric = 'tabular-nums';

  progressMetaRow.appendChild(statusEl);
  progressMetaRow.appendChild(percentEl);

  const barContainer = document.createElement('div');
  barContainer.style.width = '100%';
  barContainer.style.height = isMobile ? s(4) : '4px';
  barContainer.style.backgroundColor = 'rgba(255, 255, 255, 0.12)';
  barContainer.style.borderRadius = '999px';
  barContainer.style.overflow = 'hidden';

  const barFill = document.createElement('div');
  barFill.style.width = '0%';
  barFill.style.height = '100%';
  barFill.style.backgroundColor = '#fe2c55';
  barFill.style.borderRadius = '999px';
  barFill.style.transition = 'width 0.2s ease';
  barContainer.appendChild(barFill);

  progressWrap.appendChild(progressMetaRow);
  progressWrap.appendChild(barContainer);

  const btnCancel = document.createElement('button');
  btnCancel.textContent = isZipMode ? t('cancelZip') : t('cancelSeq');
  btnCancel.style.marginTop = isMobile ? s(20) : '20px';
  btnCancel.style.width = '100%';
  btnCancel.style.padding = isMobile ? `${s(10)} ${s(20)}` : '10px 20px';
  btnCancel.style.borderRadius = isMobile ? s(8) : '8px';
  btnCancel.style.border = 'none';
  btnCancel.style.backgroundColor = 'rgba(255, 255, 255, 0.08)';
  btnCancel.style.color = '#ffffff';
  btnCancel.style.fontWeight = '600';
  btnCancel.style.fontSize = isMobile ? s(13) : '14px';
  btnCancel.style.cursor = 'pointer';
  btnCancel.style.boxShadow = 'none';
  btnCancel.style.transition = 'background-color 0.15s ease';

  btnCancel.addEventListener('mouseenter', () => {
    btnCancel.style.backgroundColor = 'rgba(255, 255, 255, 0.14)';
  });
  btnCancel.addEventListener('mouseleave', () => {
    btnCancel.style.backgroundColor = 'rgba(255, 255, 255, 0.08)';
  });
  btnCancel.onclick = cancel;

  const btnClose = document.createElement('button');
  btnClose.textContent = t('close');
  btnClose.style.marginTop = isMobile ? s(20) : '20px';
  btnClose.style.width = '100%';
  btnClose.style.padding = isMobile ? `${s(10)} ${s(20)}` : '10px 20px';
  btnClose.style.borderRadius = isMobile ? s(8) : '8px';
  btnClose.style.border = 'none';
  btnClose.style.backgroundColor = '#fe2c55';
  btnClose.style.color = 'white';
  btnClose.style.fontWeight = '600';
  btnClose.style.fontSize = isMobile ? s(14) : '14px';
  btnClose.style.cursor = 'pointer';
  btnClose.style.display = 'none';
  btnClose.style.boxShadow = 'none';
  btnClose.style.transition = 'background-color 0.15s ease';

  btnClose.addEventListener('mouseenter', () => {
    btnClose.style.backgroundColor = '#e8254b';
  });
  btnClose.addEventListener('mouseleave', () => {
    btnClose.style.backgroundColor = '#fe2c55';
  });
  btnClose.onclick = close;

  modal.appendChild(doneIcon);
  modal.appendChild(header);
  modal.appendChild(completedSubtitle);
  modal.appendChild(progressWrap);
  modal.appendChild(btnCancel);
  modal.appendChild(btnClose);
  overlay.appendChild(modal);
  document.body.appendChild(overlay);

  return {
    update: (current: number, totalCount: number) => {
      if (isClosed) return;
      const pct = Math.round((current / totalCount) * 100);
      barFill.style.width = `${pct}%`;
      percentEl.textContent = `${pct}%`;
      statusEl.textContent = isZipMode
        ? t('compressingProgress', { current, total: totalCount })
        : t('downloadingProgress', { current, total: totalCount });
    },
    setStatus: (statusText: string) => {
      if (isClosed) return;
      statusEl.textContent = statusText;
    },
    complete: (message: string, onClosed?: () => void) => {
      if (isClosed) return;
      onCompleteClosed = onClosed ?? null;
      barFill.style.width = '100%';
      percentEl.textContent = '100%';
      progressWrap.style.display = 'none';
      doneIcon.style.display = 'flex';
      header.textContent = t('completedTitle');
      completedSubtitle.textContent = message;
      completedSubtitle.style.display = 'block';

      btnCancel.style.display = 'none';
      let secondsLeft = 5;
      btnClose.style.display = 'block';
      btnClose.textContent = `${t('close')} (${secondsLeft}s)`;

      countdownTimer = setInterval(() => {
        secondsLeft--;
        if (secondsLeft > 0) {
          btnClose.textContent = `${t('close')} (${secondsLeft}s)`;
        } else {
          close();
        }
      }, 1000);
    },
    close,
    isCancelled: () => wasCancelled,
  };
};
