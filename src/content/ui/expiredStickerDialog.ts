import { isMobileDevice } from '../device';
import { t } from '../i18n';
import { ELEMENT_IDS } from '../selectors';
import { ensureModalAnimationsStyle } from '../styles';
import {
  createSvgElement,
  setElementSvg,
  SVG_EXPIRED_BADGE,
  SVG_TRASH_BADGE,
} from './icons';
import { applyFixedViewportOverlay, createDragHandle } from './primitives';

export type ExpiredStickerDialogKind =
  | 'sticker'
  | 'dayAll'
  | 'dayPartial'
  | 'tabAll'
  | 'tabPartial'
  | 'deletedSticker'
  | 'dayPartialDeleted'
  | 'tabPartialDeleted';

export interface PreviewStickerItem {
  url: string;
  kind: 'expired' | 'deleted';
}

export interface ExpiredStickerDialogOptions {
  kind: ExpiredStickerDialogKind;
  dateLabel?: string;
  dateTimestamp?: number;
  expiredCount: number;
  deletedCount?: number;
  validCount?: number;
  previewItems?: PreviewStickerItem[];
  onScanUntilDate?: () => void;
  onScanFullChat?: () => void;
  onDismiss?: () => void;
}

let activeCloseFn: (() => void) | null = null;

export const closeExpiredStickerDialog = (): void => {
  if (activeCloseFn) {
    activeCloseFn();
    activeCloseFn = null;
  }
  const existing = document.getElementById(ELEMENT_IDS.expiredStickerDialog);
  if (existing) {
    existing.remove();
  }
};

const createCountSquare = (
  countText: string,
  kind: 'expired' | 'deleted',
  compact = false
): HTMLDivElement => {
  const tile = document.createElement('div');
  tile.className =
    kind === 'deleted'
      ? `tt-expired-preview-count-tile tt-preview-deleted${compact ? ' tt-preview-compact' : ''}`
      : `tt-expired-preview-count-tile${compact ? ' tt-preview-compact' : ''}`;
  tile.dataset.previewKind = kind;

  const color = kind === 'deleted' ? '#ff5c77' : '#f5a623';
  const icon = createSvgElement(kind === 'deleted' ? SVG_TRASH_BADGE : SVG_EXPIRED_BADGE);
  icon.setAttribute('width', compact ? '13' : '15');
  icon.setAttribute('height', compact ? '13' : '15');
  icon.style.color = color;

  const num = document.createElement('span');
  num.className = 'tt-expired-preview-count-num';
  num.style.color = color;
  num.textContent = countText;

  tile.appendChild(icon);
  tile.appendChild(num);
  return tile;
};

const buildPreviewStrip = (
  previewItems: PreviewStickerItem[],
  expiredOnlyCount: number,
  deletedCount: number,
  isDeletedOnly: boolean
): HTMLDivElement => {
  const strip = document.createElement('div');
  strip.className = 'tt-expired-preview-strip';

  const totalCount = previewItems.length || expiredOnlyCount + deletedCount;
  const maxThumbs = totalCount > 5 ? 4 : Math.min(5, previewItems.length);
  const candidates = previewItems.slice(0, maxThumbs);
  const isSingle = totalCount === 1;

  // Fallback count square(s) displayed immediately when images are not cached in browser memory
  const fallbackWrap = document.createElement('div');
  fallbackWrap.className = 'tt-expired-preview-fallback';
  fallbackWrap.style.display = 'flex';
  fallbackWrap.style.alignItems = 'center';
  fallbackWrap.style.justifyContent = 'center';
  fallbackWrap.style.gap = '8px';

  if (expiredOnlyCount > 0) {
    fallbackWrap.appendChild(createCountSquare(String(expiredOnlyCount), 'expired', false));
  }
  if (deletedCount > 0) {
    fallbackWrap.appendChild(createCountSquare(String(deletedCount), 'deleted', false));
  }
  if (fallbackWrap.childElementCount === 0) {
    fallbackWrap.appendChild(
      createCountSquare(String(Math.max(1, totalCount)), isDeletedOnly ? 'deleted' : 'expired', false)
    );
  }
  strip.appendChild(fallbackWrap);

  if (candidates.length === 0) {
    return strip;
  }

  // Thumbnail strip populated smoothly if any candidate image hits browser HTTP/image cache
  const thumbsWrap = document.createElement('div');
  thumbsWrap.className = 'tt-expired-preview-thumbs';
  thumbsWrap.style.display = 'none';
  thumbsWrap.style.alignItems = 'center';
  thumbsWrap.style.justifyContent = 'center';
  thumbsWrap.style.flexWrap = 'wrap';
  thumbsWrap.style.gap = '8px';

  const overflowSlot = document.createElement('div');
  overflowSlot.style.display = 'none';

  let loadedCount = 0;

  const syncStripState = () => {
    if (loadedCount === 0) {
      fallbackWrap.style.display = 'flex';
      thumbsWrap.style.display = 'none';
      return;
    }

    fallbackWrap.style.display = 'none';
    thumbsWrap.style.display = 'flex';

    const unshownCount = Math.max(0, totalCount - loadedCount);
    if (unshownCount > 0) {
      overflowSlot.replaceChildren(
        createCountSquare(`+${unshownCount}`, isDeletedOnly ? 'deleted' : 'expired', true)
      );
      overflowSlot.style.display = 'flex';
    } else {
      overflowSlot.style.display = 'none';
    }
  };

  for (const item of candidates) {
    const tile = document.createElement('div');
    tile.className =
      item.kind === 'deleted'
        ? `tt-expired-preview-tile tt-preview-deleted${isSingle ? ' tt-preview-single' : ''}`
        : `tt-expired-preview-tile${isSingle ? ' tt-preview-single' : ''}`;
    tile.style.display = 'none';

    const img = document.createElement('img');
    img.alt = '';
    img.decoding = 'async';

    const badge = document.createElement('span');
    badge.className = 'tt-expired-preview-mini-badge';
    badge.style.color = item.kind === 'deleted' ? '#ff5c77' : '#f5a623';
    setElementSvg(badge, item.kind === 'deleted' ? SVG_TRASH_BADGE : SVG_EXPIRED_BADGE);
    const badgeSvg = badge.querySelector('svg');
    if (badgeSvg) {
      badgeSvg.setAttribute('width', '9');
      badgeSvg.setAttribute('height', '9');
    }

    tile.appendChild(img);
    tile.appendChild(badge);
    thumbsWrap.appendChild(tile);

    let resolved = false;
    const handleLoaded = () => {
      if (resolved) return;
      if (img.naturalWidth <= 0) {
        handleError();
        return;
      }
      resolved = true;
      loadedCount++;
      tile.style.display = 'flex';
      syncStripState();
    };
    const handleError = () => {
      if (resolved) return;
      resolved = true;
      tile.style.display = 'none';
      syncStripState();
    };

    img.onload = handleLoaded;
    img.onerror = handleError;
    img.src = item.url;
    if (img.complete && img.naturalWidth > 0) {
      handleLoaded();
    }
  }

  thumbsWrap.appendChild(overflowSlot);
  strip.appendChild(thumbsWrap);
  return strip;
};

export const showExpiredStickerDialog = (options: ExpiredStickerDialogOptions): void => {
  ensureModalAnimationsStyle();
  closeExpiredStickerDialog();

  const {
    kind,
    dateLabel,
    dateTimestamp,
    expiredCount,
    deletedCount = 0,
    validCount = 0,
    previewItems = [],
    onScanUntilDate,
    onScanFullChat,
    onDismiss,
  } = options;

  const isDeletedOnly =
    kind === 'deletedSticker' || kind === 'dayPartialDeleted' || kind === 'tabPartialDeleted';
  const isAutoSelectedPartial = kind === 'dayPartial' || kind === 'tabPartial';

  // Renewable dialogs focus strictly on expired-without-cache items (deleted items are never restorable by scanning)
  const expiredOnlyCount = isDeletedOnly ? 0 : Math.max(0, expiredCount);
  const previewDeletedCount = isDeletedOnly ? Math.max(deletedCount, expiredCount) : 0;
  const filteredPreviewItems = isDeletedOnly
    ? previewItems.filter((item) => item.kind === 'deleted')
    : previewItems.filter((item) => item.kind === 'expired');

  const isMobile = isMobileDevice();
  const overlay = document.createElement('div');
  overlay.id = ELEMENT_IDS.expiredStickerDialog;
  overlay.dataset.ttExporterModal = 'true';
  overlay.dataset.expiredDialogKind = kind;
  applyFixedViewportOverlay(overlay);
  overlay.style.backgroundColor = 'rgba(0, 0, 0, 0.72)';
  overlay.style.zIndex = '100000006';
  overlay.style.display = 'flex';
  overlay.style.alignItems = isMobile ? 'flex-end' : 'center';
  overlay.style.justifyContent = 'center';
  overlay.style.padding = isMobile ? '0' : '20px';
  overlay.style.boxSizing = 'border-box';
  overlay.style.fontFamily =
    "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif";

  let closed = false;
  const cleanupAndClose = (invokeDismiss: boolean) => {
    if (closed) return;
    closed = true;
    document.removeEventListener('keydown', onKeyDown, true);
    if (overlay.parentElement) {
      overlay.remove();
    }
    if (activeCloseFn === closeSilently) {
      activeCloseFn = null;
    }
    if (invokeDismiss) {
      onDismiss?.();
    }
  };
  const closeSilently = () => cleanupAndClose(false);
  activeCloseFn = closeSilently;

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      cleanupAndClose(true);
    }
  };
  document.addEventListener('keydown', onKeyDown, true);

  overlay.onclick = (e) => {
    if (e.target === overlay) {
      cleanupAndClose(true);
    }
  };

  // Partial dialogs already auto-selected the available stickers behind the sheet,
  // so dismissing uses a solid "Understood" button rather than a subtle "Cancel" text link.
  const isUnderstoodDismiss = isDeletedOnly || isAutoSelectedPartial;
  const isGhostDismiss = !isUnderstoodDismiss;
  const card = document.createElement('div');
  card.style.position = 'relative';
  card.style.backgroundColor = '#1a1a1a';
  card.style.borderRadius = isMobile ? '16px 16px 0 0' : '16px';
  card.style.padding = isMobile
    ? `12px 18px ${isGhostDismiss ? '14px' : '20px'} 18px`
    : `22px 24px ${isGhostDismiss ? '14px' : '20px'} 24px`;
  if (isMobile) {
    card.style.paddingBottom = `calc(${isGhostDismiss ? '14px' : '20px'} + env(safe-area-inset-bottom, 0px))`;
    card.style.maxHeight = '90%';
    card.style.overflowY = 'auto';
  }
  card.style.width = isMobile ? '100%' : '400px';
  card.style.maxWidth = isMobile ? '100%' : '400px';
  card.style.boxSizing = 'border-box';
  card.style.color = '#ffffff';
  card.style.textAlign = 'center';
  card.style.border = isMobile ? 'none' : '1px solid rgba(255, 255, 255, 0.09)';
  card.style.boxShadow = isMobile
    ? '0 -4px 30px rgba(0, 0, 0, 0.85)'
    : '0 12px 42px rgba(0, 0, 0, 0.85)';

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

  card.appendChild(
    buildPreviewStrip(
      filteredPreviewItems.length > 0 ? filteredPreviewItems : previewItems,
      expiredOnlyCount,
      previewDeletedCount,
      isDeletedOnly
    )
  );

  let titleText = t('expiredStickerTitle');
  let subtitleText = t('expiredStickerSubtitle');

  if (kind === 'dayAll') {
    titleText = t('expiredDayTitle');
    subtitleText = t('expiredDayAllSubtitle', {
      date: dateLabel || t('otherDates'),
      count: expiredOnlyCount,
    });
  } else if (kind === 'dayPartial') {
    titleText = t('expiredSomeTitle');
    subtitleText = t('expiredDayPartialSubtitle', {
      date: dateLabel || t('otherDates'),
      validCount,
      expiredCount: expiredOnlyCount,
    });
  } else if (kind === 'tabAll') {
    titleText = t('expiredDayTitle');
    subtitleText = t('expiredTabAllSubtitle', { count: expiredOnlyCount });
  } else if (kind === 'tabPartial') {
    titleText = t('expiredSomeTitle');
    subtitleText = t('expiredTabPartialSubtitle', {
      validCount,
      expiredCount: expiredOnlyCount,
    });
  } else if (kind === 'deletedSticker') {
    titleText = t('deletedStickerTitle');
    subtitleText = t('deletedStickerSubtitle');
  } else if (kind === 'dayPartialDeleted') {
    titleText = t('deletedSomeTitle');
    subtitleText = t('deletedDayPartialSubtitle', {
      date: dateLabel || t('otherDates'),
      validCount,
      deletedCount: previewDeletedCount,
    });
  } else if (kind === 'tabPartialDeleted') {
    titleText = t('deletedSomeTitle');
    subtitleText = t('deletedTabPartialSubtitle', {
      validCount,
      deletedCount: previewDeletedCount,
    });
  }

  if (!isDeletedOnly && deletedCount > 0) {
    subtitleText += t('deletedExcludedNote', { deletedCount });
  }

  const title = document.createElement('h3');
  title.innerText = titleText;
  title.style.margin = '0 0 8px 0';
  title.style.fontSize = '17px';
  title.style.fontWeight = '700';
  title.style.color = '#ffffff';
  card.appendChild(title);

  const subtitle = document.createElement('p');
  subtitle.innerText = subtitleText;
  subtitle.style.margin = '0 0 16px 0';
  subtitle.style.fontSize = '13px';
  subtitle.style.lineHeight = '1.42';
  subtitle.style.color = 'rgba(255, 255, 255, 0.68)';
  card.appendChild(subtitle);

  const createActionBtn = (
    label: string,
    variant: 'primary' | 'secondary' | 'neutral' | 'ghost',
    actionName: string,
    onClick: () => void,
    withBottomMargin: boolean
  ) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.dataset.action = actionName;
    btn.innerText = label;
    btn.style.width = '100%';
    btn.style.padding = variant === 'ghost' ? '9px 14px' : '11px 14px';
    btn.style.borderRadius = '10px';
    btn.style.fontWeight = variant === 'ghost' ? '500' : '600';
    btn.style.fontSize = variant === 'ghost' ? '13.5px' : '14px';
    btn.style.cursor = 'pointer';
    btn.style.transition = 'background-color 0.15s, color 0.15s, filter 0.15s, transform 0.1s';
    btn.style.boxSizing = 'border-box';
    if (withBottomMargin) {
      btn.style.marginBottom = '8px';
    }

    if (variant === 'primary') {
      btn.style.setProperty('background-color', '#FE004F', 'important');
      btn.style.border = 'none';
      btn.style.color = '#ffffff';
      btn.addEventListener('mouseenter', () => {
        btn.style.filter = 'brightness(1.08)';
      });
      btn.addEventListener('mouseleave', () => {
        btn.style.filter = 'none';
      });
    } else if (variant === 'secondary') {
      btn.style.backgroundColor = 'rgba(255, 255, 255, 0.08)';
      btn.style.border = '1px solid rgba(255, 255, 255, 0.09)';
      btn.style.color = '#ffffff';
      btn.addEventListener('mouseenter', () => {
        btn.style.backgroundColor = 'rgba(255, 255, 255, 0.14)';
      });
      btn.addEventListener('mouseleave', () => {
        btn.style.backgroundColor = 'rgba(255, 255, 255, 0.08)';
      });
    } else if (variant === 'ghost') {
      btn.style.backgroundColor = 'transparent';
      btn.style.border = 'none';
      btn.style.color = 'rgba(255, 255, 255, 0.56)';
      btn.style.marginTop = '2px';
      btn.addEventListener('mouseenter', () => {
        btn.style.color = 'rgba(255, 255, 255, 0.9)';
        btn.style.backgroundColor = 'rgba(255, 255, 255, 0.05)';
      });
      btn.addEventListener('mouseleave', () => {
        btn.style.color = 'rgba(255, 255, 255, 0.56)';
        btn.style.backgroundColor = 'transparent';
      });
    } else {
      btn.style.backgroundColor = 'rgba(255, 255, 255, 0.09)';
      btn.style.border = '1px solid rgba(255, 255, 255, 0.09)';
      btn.style.color = '#ffffff';
      btn.addEventListener('mouseenter', () => {
        btn.style.backgroundColor = 'rgba(255, 255, 255, 0.15)';
      });
      btn.addEventListener('mouseleave', () => {
        btn.style.backgroundColor = 'rgba(255, 255, 255, 0.09)';
      });
    }

    btn.onclick = onClick;
    return btn;
  };

  if (!isDeletedOnly && onScanFullChat) {
    const canScanUntilDate =
      Boolean(onScanUntilDate) &&
      Boolean(dateLabel) &&
      typeof dateTimestamp === 'number' &&
      dateTimestamp > 0;

    if (canScanUntilDate && onScanUntilDate && dateLabel) {
      card.appendChild(
        createActionBtn(
          t('scanUntilDate', { date: dateLabel }),
          'primary',
          'scan-until-date',
          () => {
            cleanupAndClose(false);
            onScanUntilDate();
          },
          true
        )
      );
      // Offer "Scan full chat" as secondary only on individual expired sticker taps (keeps day sheets minimal)
      if (kind === 'sticker') {
        card.appendChild(
          createActionBtn(
            t('scanFullChat'),
            'secondary',
            'scan-full-chat',
            () => {
              cleanupAndClose(false);
              onScanFullChat();
            },
            true
          )
        );
      }
    } else {
      card.appendChild(
        createActionBtn(
          t('scanFullChat'),
          'primary',
          'scan-full-chat',
          () => {
            cleanupAndClose(false);
            onScanFullChat();
          },
          true
        )
      );
    }
  }

  card.appendChild(
    createActionBtn(
      isUnderstoodDismiss ? t('understood') : t('cancel'),
      isUnderstoodDismiss ? 'neutral' : 'ghost',
      'dismiss',
      () => cleanupAndClose(true),
      false
    )
  );

  overlay.appendChild(card);
  document.body.appendChild(overlay);
};
