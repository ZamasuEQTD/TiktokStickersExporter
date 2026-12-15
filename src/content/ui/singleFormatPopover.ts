import { isAnimatedStickerBlob, isMp4EncodingSupportedSync } from '../converter';
import { loadStickerBlob } from '../downloader';
import { t } from '../i18n';
import { ELEMENT_IDS } from '../selectors';
import { getCachedStickerAnimatedSync, setCachedStickerAnimated } from '../stickerCache';
import { getDefaultDownloadFormatConfig } from '../storage';
import type { DownloadFormatConfig } from '../types';
import { createSvgElement, SVG_EDIT_PENCIL } from './icons';

export interface SingleFormatPopoverOptions {
  anchor: HTMLElement;
  stickerUrl: string;
  fallbackUrl?: string;
  isMobile: boolean;
  mediaKind?: 'sticker' | 'image';
  skipChatCacheWrite?: boolean;
  onSelect: (
    formatConfig: DownloadFormatConfig,
    prefetched?: { blob: Blob; ext: string; url?: string }
  ) => void;
  onEdit?: () => void;
  onMouseEnter?: () => void;
  onMouseLeave?: () => void;
  onClose?: () => void;
}

let activeCloseFn: (() => void) | null = null;

export const closeSingleFormatPopover = (): void => {
  if (activeCloseFn) {
    activeCloseFn();
    activeCloseFn = null;
  }
};

export const openSingleFormatPopover = (options: SingleFormatPopoverOptions): void => {
  closeSingleFormatPopover();

  const {
    anchor,
    stickerUrl,
    fallbackUrl,
    isMobile,
    mediaKind = 'sticker',
    skipChatCacheWrite = false,
    onSelect,
    onEdit,
    onMouseEnter,
    onMouseLeave,
    onClose,
  } = options;
  const defaults = getDefaultDownloadFormatConfig();

  const popover = document.createElement('div');
  popover.id = ELEMENT_IDS.formatPopover;
  popover.dataset.ttExporterModal = 'true';
  popover.style.position = 'fixed';
  popover.style.zIndex = '10000010';
  popover.style.backgroundColor = '#1e1e1e';
  popover.style.border = '1px solid rgba(255, 255, 255, 0.16)';
  popover.style.borderRadius = '10px';
  popover.style.padding = isMobile ? '8px' : '6px';
  popover.style.minWidth = isMobile ? '176px' : '156px';
  popover.style.boxShadow = '0 10px 30px rgba(0, 0, 0, 0.78)';
  popover.style.color = '#ffffff';
  popover.style.fontFamily =
    "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif";
  popover.style.display = 'flex';
  popover.style.flexDirection = 'column';
  popover.style.gap = '3px';
  popover.style.boxSizing = 'border-box';
  popover.addEventListener('pointerdown', (e) => e.stopPropagation());
  popover.addEventListener('mousedown', (e) => e.stopPropagation());
  popover.onclick = (e) => e.stopPropagation();
  popover.oncontextmenu = (e) => e.preventDefault();
  if (onMouseEnter) {
    popover.addEventListener('mouseenter', onMouseEnter);
  }
  if (onMouseLeave) {
    popover.addEventListener('mouseleave', onMouseLeave);
  }

  const titleEl = document.createElement('div');
  titleEl.textContent = t('downloadFormatTitle');
  titleEl.style.fontSize = isMobile ? '12px' : '11px';
  titleEl.style.fontWeight = '700';
  titleEl.style.color = '#aaa';
  titleEl.style.padding = isMobile ? '4px 8px 6px' : '3px 8px 5px';
  titleEl.style.borderBottom = '1px solid rgba(255, 255, 255, 0.08)';
  titleEl.style.marginBottom = '2px';
  popover.appendChild(titleEl);

  const listEl = document.createElement('div');
  listEl.style.display = 'flex';
  listEl.style.flexDirection = 'column';
  listEl.style.gap = '2px';
  popover.appendChild(listEl);

  let closed = false;

  const close = () => {
    if (closed) return;
    closed = true;
    document.removeEventListener('pointerdown', onOutsidePointer, true);
    document.removeEventListener('keydown', onKeyDown, true);
    window.removeEventListener('resize', close);
    if (popover.parentElement) {
      popover.remove();
    }
    if (activeCloseFn === close) {
      activeCloseFn = null;
    }
    onClose?.();
  };

  const onOutsidePointer = (e: Event) => {
    const target = e.target as Node | null;
    if (target && !popover.contains(target) && !anchor.contains(target)) {
      close();
    }
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.stopPropagation();
      close();
    }
  };

  activeCloseFn = close;

  const positionPopover = () => {
    const aRect = anchor.getBoundingClientRect();
    const pRect = popover.getBoundingClientRect();
    const pad = 8;

    let left = aRect.right - pRect.width;
    if (left < pad) left = Math.max(pad, aRect.left);
    if (left + pRect.width > window.innerWidth - pad) {
      left = Math.max(pad, window.innerWidth - pRect.width - pad);
    }

    let top = aRect.top - pRect.height - 6;
    if (top < pad) {
      top = aRect.bottom + 6;
    }
    if (top + pRect.height > window.innerHeight - pad) {
      top = Math.max(pad, window.innerHeight - pRect.height - pad);
    }

    popover.style.left = `${Math.round(left)}px`;
    popover.style.top = `${Math.round(top)}px`;
  };

  const inferExtFromUrl = (url: string): string | undefined => {
    const clean = url.split('?')[0].toLowerCase();
    if (clean.endsWith('.jpg') || clean.endsWith('.jpeg')) return 'jpg';
    if (clean.endsWith('.png')) return 'png';
    if (clean.endsWith('.gif')) return 'gif';
    if (clean.endsWith('.webp')) return 'webp';
    return undefined;
  };

  const renderOptions = (
    isAnimated: boolean,
    prefetched?: { blob: Blob; ext: string; url?: string }
  ) => {
    if (closed) return;
    listEl.textContent = '';

    const mp4Supported = isMp4EncodingSupportedSync();
    const effectiveDefaultAnimated =
      defaults.animatedFormat === 'mp4' && !mp4Supported ? 'original' : defaults.animatedFormat;

    const nativeExt = prefetched?.ext || inferExtFromUrl(stickerUrl);

    const buildStaticItems = (): {
      label: string;
      badge?: string;
      isDefault: boolean;
      config: DownloadFormatConfig;
    }[] => {
      if (mediaKind === 'image' && nativeExt === 'jpg') {
        return [
          {
            label: t('formatJpg'),
            isDefault: defaults.staticFormat === 'original' || defaults.staticFormat === 'jpeg',
            config: { staticFormat: 'original', animatedFormat: 'original' },
          },
          {
            label: t('formatPng'),
            isDefault: defaults.staticFormat === 'png',
            config: { staticFormat: 'png', animatedFormat: 'original' },
          },
        ];
      }
      if (mediaKind === 'image' && nativeExt === 'png') {
        return [
          {
            label: t('formatPng'),
            isDefault: defaults.staticFormat === 'original' || defaults.staticFormat === 'png',
            config: { staticFormat: 'original', animatedFormat: 'original' },
          },
          {
            label: t('formatJpg'),
            isDefault: defaults.staticFormat === 'jpeg',
            config: { staticFormat: 'jpeg', animatedFormat: 'original' },
          },
        ];
      }
      return [
        {
          label: t('formatWebp'),
          isDefault: defaults.staticFormat === 'original',
          config: { staticFormat: 'original', animatedFormat: 'original' },
        },
        {
          label: t('formatPng'),
          isDefault: defaults.staticFormat === 'png',
          config: { staticFormat: 'png', animatedFormat: 'original' },
        },
        {
          label: t('formatJpg'),
          isDefault: defaults.staticFormat === 'jpeg',
          config: { staticFormat: 'jpeg', animatedFormat: 'original' },
        },
      ];
    };

    const items: { label: string; badge?: string; isDefault: boolean; config: DownloadFormatConfig }[] =
      isAnimated
        ? [
            {
              label: t('formatWebp'),
              isDefault: effectiveDefaultAnimated === 'original',
              config: { staticFormat: 'original', animatedFormat: 'original' },
            },
            {
              label: t('formatGif'),
              isDefault: effectiveDefaultAnimated === 'gif',
              config: { staticFormat: 'original', animatedFormat: 'gif' },
            },
            ...(mp4Supported
              ? [
                  {
                    label: t('formatMp4'),
                    isDefault: effectiveDefaultAnimated === 'mp4',
                    config: {
                      staticFormat: 'original' as const,
                      animatedFormat: 'mp4' as const,
                    },
                  },
                ]
              : []),
          ]
        : buildStaticItems();

    popover.dataset.stickerKind = isAnimated ? 'animated' : 'static';

    for (const item of items) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'tt-format-option-btn';
      btn.dataset.format = isAnimated ? item.config.animatedFormat : item.config.staticFormat;
      btn.style.display = 'flex';
      btn.style.alignItems = 'center';
      btn.style.justifyContent = 'space-between';
      btn.style.gap = '10px';
      btn.style.width = '100%';
      btn.style.padding = isMobile ? '10px 12px' : '7px 10px';
      btn.style.borderRadius = '7px';
      btn.style.border = 'none';
      btn.style.backgroundColor = item.isDefault ? 'rgba(254, 44, 85, 0.14)' : 'transparent';
      btn.style.color = item.isDefault ? '#ff6b86' : '#f1f1f1';
      btn.style.fontSize = isMobile ? '14px' : '13px';
      btn.style.fontWeight = item.isDefault ? '700' : '500';
      btn.style.cursor = 'pointer';
      btn.style.textAlign = 'left';
      btn.style.transition = 'background-color 0.14s, color 0.14s';

      const textSpan = document.createElement('span');
      textSpan.textContent = item.label;
      btn.appendChild(textSpan);

      if (item.isDefault) {
        const dot = document.createElement('span');
        dot.style.width = '6px';
        dot.style.height = '6px';
        dot.style.borderRadius = '50%';
        dot.style.backgroundColor = '#fe2c55';
        dot.style.flexShrink = '0';
        btn.appendChild(dot);
      }

      btn.addEventListener('mouseenter', () => {
        btn.style.backgroundColor = 'rgba(254, 44, 85, 0.24)';
        btn.style.color = '#ffffff';
      });
      btn.addEventListener('mouseleave', () => {
        btn.style.backgroundColor = item.isDefault ? 'rgba(254, 44, 85, 0.14)' : 'transparent';
        btn.style.color = item.isDefault ? '#ff6b86' : '#f1f1f1';
      });

      btn.onclick = (e) => {
        e.stopPropagation();
        close();
        onSelect(item.config, prefetched);
      };

      listEl.appendChild(btn);
    }

    if (onEdit) {
      const sep = document.createElement('div');
      sep.style.height = '1px';
      sep.style.backgroundColor = 'rgba(255, 255, 255, 0.09)';
      sep.style.margin = '4px 2px';
      listEl.appendChild(sep);

      const editBtn = document.createElement('button');
      editBtn.type = 'button';
      editBtn.dataset.role = 'edit-sticker';
      editBtn.style.display = 'flex';
      editBtn.style.alignItems = 'center';
      editBtn.style.gap = '7px';
      editBtn.appendChild(createSvgElement(SVG_EDIT_PENCIL));
      const editLabel = document.createElement('span');
      editLabel.textContent = 'Edit Sticker';
      editBtn.appendChild(editLabel);
      editBtn.style.width = '100%';
      editBtn.style.padding = isMobile ? '10px 10px' : '7px 9px';
      editBtn.style.borderRadius = '7px';
      editBtn.style.border = 'none';
      editBtn.style.backgroundColor = 'transparent';
      editBtn.style.color = '#f1f1f1';
      editBtn.style.fontSize = isMobile ? '14px' : '13px';
      editBtn.style.fontWeight = '600';
      editBtn.style.cursor = 'pointer';
      editBtn.style.textAlign = 'left';
      editBtn.style.transition = 'background-color 0.14s, color 0.14s';
      editBtn.addEventListener('mouseenter', () => {
        editBtn.style.backgroundColor = 'rgba(254, 44, 85, 0.24)';
        editBtn.style.color = '#ffffff';
      });
      editBtn.addEventListener('mouseleave', () => {
        editBtn.style.backgroundColor = 'transparent';
        editBtn.style.color = '#f1f1f1';
      });
      editBtn.onclick = (e) => {
        e.stopPropagation();
        close();
        onEdit();
      };
      listEl.appendChild(editBtn);
    }

    positionPopover();
  };

  const cachedAnimated = getCachedStickerAnimatedSync(stickerUrl);
  const revealPopover = () => {
    popover.style.visibility = 'visible';
  };

  if (cachedAnimated !== undefined) {
    document.body.appendChild(popover);
    renderOptions(cachedAnimated);
  } else {
    // Keep hidden until the 32-byte header inspection confirms static vs animated (zero size jump)
    popover.style.visibility = 'hidden';
    document.body.appendChild(popover);
  }

  // Attach outside listeners after current event turn so opening tap doesn't dismiss immediately
  setTimeout(() => {
    if (closed) return;
    document.addEventListener('pointerdown', onOutsidePointer, true);
    document.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('resize', close);
  }, 0);

  void (async () => {
    const loadOpts = skipChatCacheWrite ? { skipChatCacheWrite: true } : undefined;
    try {
      let loaded: { blob: Blob; ext: string };
      let usedUrl = stickerUrl;
      try {
        loaded = await loadStickerBlob(stickerUrl, loadOpts);
      } catch (primaryErr) {
        if (fallbackUrl && fallbackUrl !== stickerUrl) {
          usedUrl = fallbackUrl;
          loaded = await loadStickerBlob(fallbackUrl, loadOpts);
        } else {
          throw primaryErr;
        }
      }
      if (closed) return;
      const animated = await isAnimatedStickerBlob(loaded.blob, loaded.ext);
      setCachedStickerAnimated(usedUrl, animated);
      renderOptions(animated, { blob: loaded.blob, ext: loaded.ext, url: usedUrl });
      revealPopover();
    } catch {
      if (closed) return;
      if (cachedAnimated === undefined) {
        renderOptions(false);
        revealPopover();
      }
    }
  })();
};
