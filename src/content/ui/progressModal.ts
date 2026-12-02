import { createResponsiveScaler, isMobileDevice } from '../device';
import { t } from '../i18n';
import { ensureModalAnimationsStyle } from '../styles';
import type { DownloadAction, ProgressModalController } from '../types';
import { applyFixedViewportOverlay, createCloseButton, createDragHandle } from './primitives';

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
  modal.style.padding = isMobile ? `${s(16)} ${s(24)} ${s(28)} ${s(24)}` : '30px 26px 26px 26px';
  if (isMobile) {
    modal.style.paddingBottom = `calc(${s(28)} + env(safe-area-inset-bottom, 0px))`;
    modal.style.maxHeight = '90%';
    modal.style.overflowY = 'auto';
  }
  modal.style.width = isMobile ? '100%' : '440px';
  modal.style.maxWidth = isMobile ? '100%' : '480px';
  modal.style.display = 'flex';
  modal.style.flexDirection = 'column';
  modal.style.alignItems = 'center';
  modal.style.boxShadow = isMobile
    ? '0 -4px 30px rgba(0,0,0,0.8)'
    : '0 10px 40px rgba(0,0,0,0.6)';
  modal.style.color = 'white';
  modal.style.fontFamily = 'sans-serif';
  modal.style.gap = isMobile ? s(14) : '16px';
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
    size: isMobile ? s(36) : '36px',
    onClick: cancel,
  });
  modal.appendChild(btnX);

  const header = document.createElement('h3');
  header.textContent = title;
  header.style.margin = '0';
  header.style.fontSize = isMobile ? s(18) : '18px';
  header.style.fontWeight = 'bold';
  header.style.textAlign = 'center';

  const isZipMode = mode === 'zip';
  const statusEl = document.createElement('div');
  statusEl.textContent = isZipMode
    ? t('compressingProgress', { current: 1, total })
    : t('downloadingProgress', { current: 1, total });
  statusEl.style.fontSize = isMobile ? s(14) : '14px';
  statusEl.style.color = '#ccc';
  statusEl.style.textAlign = 'center';

  const barContainer = document.createElement('div');
  barContainer.style.width = '100%';
  barContainer.style.height = isMobile ? s(14) : '14px';
  barContainer.style.backgroundColor = '#444';
  barContainer.style.borderRadius = isMobile ? s(7) : '7px';
  barContainer.style.overflow = 'hidden';

  const barFill = document.createElement('div');
  barFill.style.width = '0%';
  barFill.style.height = '100%';
  barFill.style.backgroundColor = '#fe2c55';
  barFill.style.borderRadius = isMobile ? s(7) : '7px';
  barFill.style.transition = 'width 0.2s';
  barContainer.appendChild(barFill);

  const percentEl = document.createElement('div');
  percentEl.textContent = '0%';
  percentEl.style.fontSize = isMobile ? s(13) : '13px';
  percentEl.style.color = '#888';
  percentEl.style.fontWeight = 'bold';

  const btnCancel = document.createElement('button');
  btnCancel.textContent = isZipMode ? t('cancelZip') : t('cancelSeq');
  btnCancel.style.marginTop = isMobile ? s(10) : '10px';
  btnCancel.style.padding = isMobile ? `${s(9)} ${s(22)}` : '9px 22px';
  btnCancel.style.borderRadius = isMobile ? s(8) : '8px';
  btnCancel.style.border = '1.5px solid #fe2c55';
  btnCancel.style.backgroundColor = 'transparent';
  btnCancel.style.color = '#fe2c55';
  btnCancel.style.fontWeight = 'bold';
  btnCancel.style.fontSize = isMobile ? s(13) : '14px';
  btnCancel.style.cursor = 'pointer';
  btnCancel.style.boxShadow = 'none';
  btnCancel.style.transition = 'background-color 0.2s';

  btnCancel.addEventListener('mouseenter', () => {
    btnCancel.style.backgroundColor = 'rgba(254, 44, 85, 0.1)';
  });
  btnCancel.addEventListener('mouseleave', () => {
    btnCancel.style.backgroundColor = 'transparent';
  });
  btnCancel.onclick = cancel;

  const btnClose = document.createElement('button');
  btnClose.textContent = t('close');
  btnClose.style.marginTop = isMobile ? s(10) : '10px';
  btnClose.style.padding = isMobile ? `${s(10)} ${s(24)}` : '10px 24px';
  btnClose.style.borderRadius = isMobile ? s(8) : '8px';
  btnClose.style.border = 'none';
  btnClose.style.backgroundColor = '#fe2c55';
  btnClose.style.color = 'white';
  btnClose.style.fontWeight = 'bold';
  btnClose.style.fontSize = isMobile ? s(14) : '14px';
  btnClose.style.cursor = 'pointer';
  btnClose.style.display = 'none';
  btnClose.style.boxShadow = 'none';
  btnClose.style.transition = 'transform 0.2s, background-color 0.2s';

  btnClose.onclick = close;

  modal.appendChild(header);
  modal.appendChild(statusEl);
  modal.appendChild(barContainer);
  modal.appendChild(percentEl);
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
    complete: (message: string) => {
      if (isClosed) return;
      barFill.style.width = '100%';
      percentEl.textContent = '100%';
      header.textContent = t('completedTitle');
      statusEl.textContent = message;
      statusEl.style.color = '#2ed573';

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
