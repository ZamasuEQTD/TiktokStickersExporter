import { isPureTime, isTodayLabel, parseDateToTimestamp } from './dates';
import { isMobileDevice } from './device';
import {
  findChatScrollable,
  getActiveConversationId,
  registerStickersFromDOM,
  triggerScrollToTop,
} from './dom';
import { getDisplayDateTitle } from './dates';
import { getLang, t } from './i18n';
import { queryChatMediaImages } from './mediaDetect';
import { ELEMENT_IDS, TIKTOK_SELECTORS } from './selectors';
import { runtimeState } from './state';
import { getStickerId, saveConversationScanState } from './storage';
import { ensureScannerSpinStyle } from './styles';
import type { ChatScanOptions } from './types';
import { showCancelScanConfirmationDialog } from './ui/cancelScanDialog';
import { setElementSvg, SVG_SPINNER } from './ui/icons';
import { applyFixedViewportOverlay } from './ui/primitives';

export interface ChatScanCallbacks {
  onRefreshUI: () => void;
  onOpenStickersModal: () => void;
}

const KEEP_VISIBLE_AFTER_SCAN = 35;
const REVEAL_BATCH_SIZE = 30;
const attachedRevealContainers = new WeakSet<HTMLElement>();

const getChatMessageItems = (container: HTMLElement): HTMLElement[] => {
  const chatItems = Array.from(container.querySelectorAll<HTMLElement>('[data-e2e="chat-item"]'));
  if (chatItems.length > KEEP_VISIBLE_AFTER_SCAN) return chatItems;
  let listRoot: HTMLElement = container;
  while (listRoot.children.length === 1 && listRoot.firstElementChild instanceof HTMLElement) {
    listRoot = listRoot.firstElementChild;
  }
  return Array.from(listRoot.children).filter((el): el is HTMLElement => el instanceof HTMLElement);
};

const unhideCollapsedChatItems = (container: HTMLElement): void => {
  const hidden = container.querySelectorAll<HTMLElement>('[data-tt-scan-hidden="1"]');
  for (const el of hidden) {
    el.style.display = '';
    delete el.dataset.ttScanHidden;
  }
};

const collapseOldChatItemsAfterScan = (container: HTMLElement): void => {
  const items = getChatMessageItems(container);
  if (items.length <= KEEP_VISIBLE_AFTER_SCAN) return;

  const hideCount = items.length - KEEP_VISIBLE_AFTER_SCAN;
  for (let i = 0; i < hideCount; i++) {
    const el = items[i];
    el.style.display = 'none';
    el.dataset.ttScanHidden = '1';
  }

  if (attachedRevealContainers.has(container)) return;
  attachedRevealContainers.add(container);

  const onScrollReveal = () => {
    if (runtimeState.isChatScanning) return;
    if (container.scrollTop > 260) return;

    const hidden = container.querySelectorAll<HTMLElement>('[data-tt-scan-hidden="1"]');
    if (hidden.length === 0) return;

    const prevScrollHeight = container.scrollHeight;
    const startIdx = Math.max(0, hidden.length - REVEAL_BATCH_SIZE);
    for (let i = hidden.length - 1; i >= startIdx; i--) {
      const el = hidden[i];
      el.style.display = '';
      delete el.dataset.ttScanHidden;
    }
    const delta = container.scrollHeight - prevScrollHeight;
    if (delta > 0) {
      container.scrollTop += delta;
    }
  };

  container.addEventListener('scroll', onScrollReveal, { passive: true });
};

export const executeChatScan = async (
  callbacks: ChatScanCallbacks,
  options?: ChatScanOptions
): Promise<void> => {
  if (runtimeState.isChatScanning) {
    runtimeState.isChatScanning = false;
    return;
  }

  const container = findChatScrollable();
  if (!container) {
    alert(t('noStickersOnScreen'));
    return;
  }

  const initialDistanceFromBottom = container.scrollHeight - container.scrollTop;
  const wasAtOrNearBottom = initialDistanceFromBottom - container.clientHeight <= 250;

  let initialVisibleElement: HTMLElement | null = null;
  try {
    const cRect = container.getBoundingClientRect();
    const candidates = Array.from(container.querySelectorAll(TIKTOK_SELECTORS.chatScrollCandidates));
    for (const el of candidates) {
      const r = el.getBoundingClientRect();
      if (r.top >= cRect.top && r.bottom <= cRect.bottom) {
        initialVisibleElement = el as HTMLElement;
        break;
      }
    }
  } catch {
    // Ignore measurement errors
  }

  const parentScrollMap = new Map<HTMLElement, number>();
  let pScroll = container.parentElement;
  while (pScroll && pScroll !== document.body) {
    const style = window.getComputedStyle(pScroll);
    if (
      (style.overflowY === 'auto' || style.overflowY === 'scroll') &&
      pScroll.scrollHeight > pScroll.clientHeight
    ) {
      parentScrollMap.set(pScroll, pScroll.scrollTop);
    }
    pScroll = pScroll.parentElement;
  }

  const scanConvId = getActiveConversationId();
  const seenIdsDuringScan = new Set<string>();
  let scanState = registerStickersFromDOM(scanConvId, seenIdsDuringScan);

  const initialImgs = queryChatMediaImages();
  if (initialImgs.length > 0) {
    scanState.newestKnownStickerId = getStickerId(initialImgs[initialImgs.length - 1].src);
    saveConversationScanState(scanState);
  }

  let wasScanAbortedByUser = false;

  const handleScanIntercept = (e: MouseEvent) => {
    if (!runtimeState.isChatScanning) return;
    const target = e.target as HTMLElement | null;
    if (!target) return;

    if (
      target.closest(`#${ELEMENT_IDS.scanningOverlay}`) ||
      target.closest(`#${ELEMENT_IDS.cancelScanDialog}`)
    ) {
      return;
    }

    const pendingClickable = target.closest(
      'a, button, [role="button"], [data-conversation-id]'
    ) as HTMLElement | null;
    if (!pendingClickable) {
      return;
    }

    const convRow = target.closest('[data-conversation-id]') as HTMLElement | null;
    if (convRow) {
      const convIdAttr = convRow.getAttribute('data-conversation-id');
      if (convIdAttr && scanConvId && convIdAttr === scanConvId) {
        return;
      }
    }
    if (pendingClickable.tagName === 'A') {
      const href = (pendingClickable as HTMLAnchorElement).href || '';
      if (href && scanConvId && href.includes(scanConvId)) {
        return;
      }
    }

    if (document.getElementById(ELEMENT_IDS.cancelScanDialog)) {
      e.preventDefault();
      e.stopPropagation();
      return;
    }

    e.preventDefault();
    e.stopPropagation();

    showCancelScanConfirmationDialog(
      () => {
        wasScanAbortedByUser = true;
        runtimeState.isChatScanning = false;
        if (pendingClickable) {
          setTimeout(() => {
            pendingClickable.click();
          }, 100);
        }
      },
      () => {
        // Keep scanning
      }
    );
  };

  document.addEventListener('click', handleScanIntercept, true);

  const handlePopState = () => {
    if (!runtimeState.isChatScanning) return;
    showCancelScanConfirmationDialog(
      () => {
        wasScanAbortedByUser = true;
        runtimeState.isChatScanning = false;
      },
      () => {
        window.history.forward();
      }
    );
  };
  window.addEventListener('popstate', handlePopState);

  const handleBeforeUnload = (e: BeforeUnloadEvent) => {
    if (runtimeState.isChatScanning) {
      e.preventDefault();
      e.returnValue = '';
    }
  };
  window.addEventListener('beforeunload', handleBeforeUnload);

  runtimeState.isChatScanning = true;

  const chatArea =
    (container
      ? (container.closest(TIKTOK_SELECTORS.chatContainerClosest) as HTMLElement | null)
      : null) || container;

  const scanOverlay = document.createElement('div');
  scanOverlay.id = ELEMENT_IDS.scanningOverlay;
  scanOverlay.style.backgroundColor = '#121212';
  scanOverlay.style.zIndex = '99999999';
  scanOverlay.style.display = 'flex';
  scanOverlay.style.flexDirection = 'column';
  scanOverlay.style.alignItems = 'center';
  scanOverlay.style.justifyContent = 'center';
  scanOverlay.style.padding = '24px';
  scanOverlay.style.boxSizing = 'border-box';
  scanOverlay.style.touchAction = 'none';
  scanOverlay.style.color = 'white';
  scanOverlay.style.fontFamily = 'sans-serif';

  const updateScanOverlayBounds = () => {
    if (chatArea && chatArea !== document.body) {
      const rect = chatArea.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        scanOverlay.style.position = 'fixed';
        scanOverlay.style.top = `${rect.top}px`;
        scanOverlay.style.left = `${rect.left}px`;
        scanOverlay.style.right = '';
        scanOverlay.style.bottom = '';
        scanOverlay.style.width = `${rect.width}px`;
        scanOverlay.style.height = `${rect.height}px`;
        scanOverlay.style.borderLeft = isMobileDevice()
          ? 'none'
          : '1px solid rgba(255, 255, 255, 0.08)';
        return;
      }
    }
    applyFixedViewportOverlay(scanOverlay);
  };

  updateScanOverlayBounds();
  window.addEventListener('resize', updateScanOverlayBounds);

  const scanCard = document.createElement('div');
  scanCard.style.backgroundColor = '#252525';
  scanCard.style.borderRadius = '16px';
  scanCard.style.padding = '26px 24px 22px';
  scanCard.style.width = '340px';
  scanCard.style.maxWidth = '100%';
  scanCard.style.display = 'flex';
  scanCard.style.flexDirection = 'column';
  scanCard.style.alignItems = 'center';
  scanCard.style.boxShadow = '0 10px 40px rgba(0, 0, 0, 0.55)';
  scanCard.style.boxSizing = 'border-box';
  scanOverlay.appendChild(scanCard);

  if (!document.getElementById('tt-scan-shimmer-style')) {
    const shimmerStyle = document.createElement('style');
    shimmerStyle.id = 'tt-scan-shimmer-style';
    shimmerStyle.textContent = `
      @keyframes tt-scan-shimmer { 0% { background-position: -200% 0; } 100% { background-position: 200% 0; } }
      @keyframes tt-orbit-l { 0%, 100% { transform: translateX(0) scale(1); } 50% { transform: translateX(15px) scale(0.85); } }
      @keyframes tt-orbit-r { 0%, 100% { transform: translateX(0) scale(1); } 50% { transform: translateX(-15px) scale(0.85); } }
    `;
    document.head.appendChild(shimmerStyle);
  }

  const dotsWrap = document.createElement('div');
  dotsWrap.style.position = 'relative';
  dotsWrap.style.width = '34px';
  dotsWrap.style.height = '14px';
  dotsWrap.style.marginBottom = '14px';

  const dotCyan = document.createElement('span');
  dotCyan.style.position = 'absolute';
  dotCyan.style.top = '1px';
  dotCyan.style.left = '4px';
  dotCyan.style.width = '11px';
  dotCyan.style.height = '11px';
  dotCyan.style.borderRadius = '50%';
  dotCyan.style.backgroundColor = '#25f4ee';
  dotCyan.style.mixBlendMode = 'lighten';
  dotCyan.style.animation = 'tt-orbit-l 1.1s infinite ease-in-out';

  const dotPink = document.createElement('span');
  dotPink.style.position = 'absolute';
  dotPink.style.top = '1px';
  dotPink.style.right = '4px';
  dotPink.style.width = '11px';
  dotPink.style.height = '11px';
  dotPink.style.borderRadius = '50%';
  dotPink.style.backgroundColor = '#fe2c55';
  dotPink.style.mixBlendMode = 'lighten';
  dotPink.style.animation = 'tt-orbit-r 1.1s infinite ease-in-out';

  dotsWrap.appendChild(dotCyan);
  dotsWrap.appendChild(dotPink);
  scanCard.appendChild(dotsWrap);

  const counterRow = document.createElement('div');
  counterRow.style.display = 'flex';
  counterRow.style.alignItems = 'center';
  counterRow.style.justifyContent = 'center';
  counterRow.style.gap = '8px';

  const counterEl = document.createElement('span');
  counterEl.innerText = t('stickersFound', { count: scanState.stickers.length });
  counterEl.style.fontSize = '17px';
  counterEl.style.color = '#ffffff';
  counterEl.style.fontWeight = '700';
  counterEl.style.fontVariantNumeric = 'tabular-nums';
  counterRow.appendChild(counterEl);

  const dayLabelEl = document.createElement('span');
  dayLabelEl.style.fontSize = '11px';
  dayLabelEl.style.fontWeight = '600';
  dayLabelEl.style.padding = '2px 8px';
  dayLabelEl.style.borderRadius = '999px';
  dayLabelEl.style.backgroundColor = 'rgba(255, 255, 255, 0.1)';
  dayLabelEl.style.color = 'rgba(255, 255, 255, 0.78)';
  dayLabelEl.style.display = 'none';
  counterRow.appendChild(dayLabelEl);
  scanCard.appendChild(counterRow);

  const scanMode = options?.mode ?? 'default';
  const targetDayTs =
    scanMode === 'untilDate' && options?.targetDateTimestamp && options.targetDateTimestamp > 0
      ? (() => {
          const d = new Date(options.targetDateTimestamp);
          d.setHours(0, 0, 0, 0);
          return d.getTime();
        })()
      : 0;

  const scanDesc = document.createElement('p');
  scanDesc.innerText =
    scanMode === 'untilDate' && options?.targetDateLabel
      ? t('scanningUntilDateSubtitle', { date: options.targetDateLabel })
      : scanMode === 'full'
        ? t('scanningFullSubtitle')
        : t('scanningSubtitle');
  scanDesc.style.color = 'rgba(255, 255, 255, 0.55)';
  scanDesc.style.fontSize = '12.5px';
  scanDesc.style.margin = '4px 0 16px 0';
  scanDesc.style.textAlign = 'center';
  scanCard.appendChild(scanDesc);

  const carouselRow = document.createElement('div');
  carouselRow.style.display = 'flex';
  carouselRow.style.alignItems = 'center';
  carouselRow.style.justifyContent = 'center';
  carouselRow.style.gap = '12px';
  carouselRow.style.marginBottom = '18px';

  const makeSlotBox = (size: number, radius: number) => {
    const box = document.createElement('div');
    box.style.width = `${size}px`;
    box.style.height = `${size}px`;
    box.style.borderRadius = `${radius}px`;
    box.style.overflow = 'hidden';
    box.style.display = 'flex';
    box.style.alignItems = 'center';
    box.style.justifyContent = 'center';
    box.style.backgroundColor = '#1b1b1b';
    box.style.flexShrink = '0';
    return box;
  };

  const prevSlot = makeSlotBox(54, 10);
  prevSlot.style.opacity = '0.4';
  prevSlot.style.filter = 'grayscale(0.45) brightness(0.8)';
  prevSlot.style.transform = 'scale(0.92)';
  prevSlot.style.visibility = 'hidden';
  const prevImg = document.createElement('img');
  prevImg.style.width = '100%';
  prevImg.style.height = '100%';
  prevImg.style.objectFit = 'contain';
  prevSlot.appendChild(prevImg);

  const centerSlot = makeSlotBox(82, 14);
  const centerImg = document.createElement('img');
  centerImg.style.width = '100%';
  centerImg.style.height = '100%';
  centerImg.style.objectFit = 'contain';
  centerImg.style.display = 'none';
  centerSlot.appendChild(centerImg);

  const nextShimmerSlot = makeSlotBox(54, 10);
  nextShimmerSlot.style.opacity = '0.75';
  nextShimmerSlot.style.background =
    'linear-gradient(90deg, rgba(255,255,255,0.04) 25%, rgba(255,255,255,0.11) 50%, rgba(255,255,255,0.04) 75%)';
  nextShimmerSlot.style.backgroundSize = '200% 100%';
  nextShimmerSlot.style.animation = 'tt-scan-shimmer 1.4s infinite linear';

  carouselRow.appendChild(prevSlot);
  carouselRow.appendChild(centerSlot);
  carouselRow.appendChild(nextShimmerSlot);
  scanCard.appendChild(carouselRow);

  let activeCarouselDayKey = '';
  let activeCarouselUrl = '';
  let prevCarouselUrl = '';
  let lastCarouselSwapAt = 0;

  const updateScanCarousel = (forceSwap = false) => {
    const recs = scanState.stickers;
    if (recs.length === 0) return;
    const latest = recs[recs.length - 1];
    const dayKey = latest.dateKey || '';
    const dayChanged = dayKey !== activeCarouselDayKey;
    const now = Date.now();
    if (!dayChanged && !forceSwap && now - lastCarouselSwapAt < 5000) return;

    activeCarouselDayKey = dayKey;
    const displayDay = dayKey ? getDisplayDateTitle(dayKey, getLang()) : '';
    dayLabelEl.innerText = displayDay;
    dayLabelEl.style.display = displayDay ? 'inline-block' : 'none';

    const dayRecs = dayKey ? recs.filter((r) => r.dateKey === dayKey) : recs;
    const candidates =
      dayRecs.length > 1 ? dayRecs.filter((r) => r.url !== activeCarouselUrl) : dayRecs;
    const picked = candidates[Math.floor(Math.random() * candidates.length)] || latest;
    if (!picked || picked.url === activeCarouselUrl) return;

    if (activeCarouselUrl) {
      prevCarouselUrl = activeCarouselUrl;
      prevImg.src = prevCarouselUrl;
      prevSlot.style.visibility = 'visible';
    }
    activeCarouselUrl = picked.url;
    centerImg.src = activeCarouselUrl;
    centerImg.style.display = 'block';
    lastCarouselSwapAt = now;
  };
  updateScanCarousel(true);
  const carouselTimer = window.setInterval(() => updateScanCarousel(false), 1000);

  const btnStop = document.createElement('button');
  btnStop.innerText = t('stopScan');
  btnStop.style.width = '100%';
  btnStop.style.padding = '10px 18px';
  btnStop.style.borderRadius = '8px';
  btnStop.style.border = 'none';
  btnStop.style.backgroundColor = 'rgba(255, 255, 255, 0.08)';
  btnStop.style.color = '#ffffff';
  btnStop.style.fontSize = '14px';
  btnStop.style.fontWeight = '600';
  btnStop.style.cursor = 'pointer';
  btnStop.style.transition = 'background-color 0.15s ease';
  btnStop.addEventListener('mouseenter', () => {
    btnStop.style.backgroundColor = 'rgba(255, 255, 255, 0.15)';
  });
  btnStop.addEventListener('mouseleave', () => {
    btnStop.style.backgroundColor = 'rgba(255, 255, 255, 0.08)';
  });
  btnStop.onclick = () => {
    runtimeState.isChatScanning = false;
  };
  scanCard.appendChild(btnStop);

  document.body.appendChild(scanOverlay);

  unhideCollapsedChatItems(container);
  const prevContainerVisibility = container.style.visibility;
  container.style.visibility = 'hidden';

  const startOfToday = new Date();
  startOfToday.setHours(0, 0, 0, 0);

  let guaranteedBoundaryTs = scanState.guaranteedUntilTimestamp;
  if (!guaranteedBoundaryTs && scanState.hasReachedBeginning && scanState.lastScanTimestamp > 0) {
    const d = new Date(scanState.lastScanTimestamp);
    d.setHours(0, 0, 0, 0);
    guaranteedBoundaryTs = d.getTime();
  }

  let lastScrollHeight = container.scrollHeight;
  let lastChildCount = container.childElementCount;
  let lastFirstChildText = container.firstElementChild?.textContent || '';
  let unchangedTries = 0;
  const maxUnchanged = 16;
  let reachedRealBeginning = false;
  let reachedUntilDate = false;
  let sweptFromBottom = wasAtOrNearBottom;

  const scanExistingMap = new Map(scanState.stickers.map((s) => [s.id, s]));
  const scanRegisterOpts = {
    root: container,
    state: scanState,
    existingMap: scanExistingMap,
    skipSave: true,
  };

  try {
    // Always start from the newest messages at the bottom if the user was scrolled up,
    // so every sticker from today up to the guaranteed boundary / beginning is guaranteed to be seen.
    if (!wasAtOrNearBottom) {
      container.scrollTop = container.scrollHeight;
      await new Promise((r) => setTimeout(r, 180));
      scanState = registerStickersFromDOM(scanConvId, seenIdsDuringScan, scanRegisterOpts);
      sweptFromBottom = true;
      lastScrollHeight = container.scrollHeight;
      lastChildCount = container.childElementCount;
      lastFirstChildText = container.firstElementChild?.textContent || '';
    }

    while (runtimeState.isChatScanning) {
      if (getActiveConversationId() !== scanConvId) {
        break;
      }

      scanState = registerStickersFromDOM(scanConvId, seenIdsDuringScan, scanRegisterOpts);
      const totalDiscovered = scanState.stickers.length;
      counterEl.innerText = t('stickersFound', { count: totalDiscovered });
      updateScanCarousel();

      if (scanMode === 'untilDate' && targetDayTs > 0) {
        const separators = Array.from(container.querySelectorAll(TIKTOK_SELECTORS.timeSeparator));
        let passedTargetDate = false;
        let matchedDateLabel = '';

        for (const sep of separators) {
          const rawText = sep.textContent?.trim() || '';
          if (!rawText || isPureTime(rawText) || isTodayLabel(rawText)) continue;

          const sepTs = parseDateToTimestamp(rawText);
          if (sepTs > 0) {
            const sepDay = new Date(sepTs);
            sepDay.setHours(0, 0, 0, 0);

            if (sepDay.getTime() < targetDayTs) {
              passedTargetDate = true;
              matchedDateLabel = rawText;
              break;
            }
          }
        }

        if (passedTargetDate) {
          console.log(
            `[TiktokStickersExporter] Fecha objetivo superada ("${matchedDateLabel}"). Renovación completada hasta la fecha solicitada.`
          );
          reachedUntilDate = true;
          scanState.lastScanTimestamp = Date.now();
          saveConversationScanState(scanState);
          break;
        }
      } else if (scanMode === 'default' && guaranteedBoundaryTs && guaranteedBoundaryTs > 0) {
        const separators = Array.from(container.querySelectorAll(TIKTOK_SELECTORS.timeSeparator));
        let reachedGuaranteedBoundary = false;
        let matchedDateLabel = '';

        for (const sep of separators) {
          const rawText = sep.textContent?.trim() || '';
          if (!rawText || isPureTime(rawText)) continue;

          if (isTodayLabel(rawText)) continue;

          const sepTs = parseDateToTimestamp(rawText);
          if (sepTs > 0) {
            const sepDay = new Date(sepTs);
            sepDay.setHours(0, 0, 0, 0);

            if (sepDay.getTime() < startOfToday.getTime() && sepDay.getTime() <= guaranteedBoundaryTs) {
              reachedGuaranteedBoundary = true;
              matchedDateLabel = rawText;
              break;
            }
          }
        }

        if (reachedGuaranteedBoundary) {
          console.log(
            `[TiktokStickersExporter] Frontera garantizada alcanzada ("${matchedDateLabel}"). Historial previo ya cubierto. Deteniendo escaneo optimizado.`
          );
          scanState.hasReachedBeginning = true;
          scanState.guaranteedUntilTimestamp = startOfToday.getTime();
          scanState.lastScanTimestamp = Date.now();
          saveConversationScanState(scanState);
          break;
        }
      }

      triggerScrollToTop(container);

      const currentScrollHeight = container.scrollHeight;
      const currentChildCount = container.childElementCount;
      const currentFirstChildText = container.firstElementChild?.textContent || '';
      const isAtTop = container.scrollTop <= 5;

      const hasChanged =
        currentScrollHeight !== lastScrollHeight ||
        currentChildCount !== lastChildCount ||
        currentFirstChildText !== lastFirstChildText;

      if (isAtTop && !hasChanged) {
        unchangedTries++;
        if (unchangedTries >= maxUnchanged) {
          reachedRealBeginning = true;
          scanState.hasReachedBeginning = true;
          if (sweptFromBottom) {
            scanState.guaranteedUntilTimestamp = startOfToday.getTime();
          }
          scanState.lastScanTimestamp = Date.now();
          saveConversationScanState(scanState);
          console.log('[TiktokStickersExporter] Se alcanzó el inicio real de la conversación.');
          break;
        }
      } else {
        unchangedTries = 0;
        lastScrollHeight = currentScrollHeight;
        lastChildCount = currentChildCount;
        lastFirstChildText = currentFirstChildText;
      }

      await new Promise((r) => setTimeout(r, 350));
    }
  } finally {
    document.removeEventListener('click', handleScanIntercept, true);
    window.removeEventListener('popstate', handlePopState);
    window.removeEventListener('beforeunload', handleBeforeUnload);

    const existingConfirm = document.getElementById(ELEMENT_IDS.cancelScanDialog);
    if (existingConfirm) existingConfirm.remove();

    runtimeState.isChatScanning = false;
    container.style.visibility = prevContainerVisibility;
    window.removeEventListener('resize', updateScanOverlayBounds);
    clearInterval(carouselTimer);
    scanOverlay.remove();

    scanState = registerStickersFromDOM(scanConvId, seenIdsDuringScan, scanRegisterOpts);

    // Mark stickers that were NOT present anywhere in a complete sweep as deleted from the chat
    if (!wasScanAbortedByUser && sweptFromBottom && seenIdsDuringScan.size > 0) {
      if (reachedRealBeginning) {
        for (const rec of scanState.stickers) {
          if (seenIdsDuringScan.has(rec.id)) {
            delete rec.deletedFromChat;
          } else {
            rec.deletedFromChat = true;
          }
        }
      } else if (scanMode === 'untilDate' && reachedUntilDate && targetDayTs > 0) {
        for (const rec of scanState.stickers) {
          if (seenIdsDuringScan.has(rec.id)) {
            delete rec.deletedFromChat;
          } else if (rec.dateKey) {
            const recTs = parseDateToTimestamp(rec.dateKey);
            if (recTs > 0) {
              const recDay = new Date(recTs);
              recDay.setHours(0, 0, 0, 0);
              if (recDay.getTime() >= targetDayTs) {
                rec.deletedFromChat = true;
              }
            }
          }
        }
      }
    }

    scanState.lastScanTimestamp = Date.now();
    if (scanState.hasReachedBeginning) {
      scanState.guaranteedUntilTimestamp = startOfToday.getTime();
    }
    saveConversationScanState(scanState);

    callbacks.onRefreshUI();

    const restoreScroll = () => {
      try {
        if (wasAtOrNearBottom) {
          container.scrollTop = container.scrollHeight;
          try {
            container.scrollTo({ top: container.scrollHeight, behavior: 'instant' });
          } catch {
            // Ignore unsupported instant option
          }
        } else if (initialVisibleElement && container.contains(initialVisibleElement)) {
          initialVisibleElement.scrollIntoView({ block: 'center', behavior: 'instant' });
        } else {
          container.scrollTop = Math.max(0, container.scrollHeight - initialDistanceFromBottom);
        }

        parentScrollMap.forEach((savedTop, parentEl) => {
          if (parentEl && parentEl.isConnected) {
            parentEl.scrollTop = savedTop;
          }
        });

        container.dispatchEvent(new Event('scroll', { bubbles: true }));
        container.dispatchEvent(new UIEvent('scroll', { bubbles: true }));
      } catch (e) {
        console.warn('[TiktokStickersExporter] Error al restaurar posición de scroll:', e);
      }
    };

    if (wasAtOrNearBottom) {
      collapseOldChatItemsAfterScan(container);
    }

    restoreScroll();
    setTimeout(restoreScroll, 50);

    if (!wasScanAbortedByUser) {
      if (scanState.stickers.length > 0) {
        callbacks.onOpenStickersModal();
      } else {
        alert(t('noStickersOnScreen'));
      }
    }
  }
};
