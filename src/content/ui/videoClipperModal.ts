import { recordDownloadHistory } from '../downloadHistory';
import { triggerBlobDownload } from '../downloader';
import { t } from '../i18n';
import { recordDownloadForReviewPrompt } from '../reviewPrompt';
import { ELEMENT_IDS } from '../selectors';
import { ensureModalAnimationsStyle, ensureScannerSpinStyle } from '../styles';
import {
  exportTrimmedVideoClip,
  exportVideoFrameImage,
  formatClipTime,
  isWebmExportSupported,
  type ClipOutputFormat,
  type FrameOutputFormat,
  type NormalizedCropRect,
} from '../videoClipperExport';
import {
  fetchPhotoObjectUrl,
  loadClipVideo,
  type LoadedClipVideo,
  type VideoClipContext,
} from '../videoSource';
import {
  normalizeCropRect,
  probeMp4ResizeSupport,
  resolveCropPixelBox,
} from '../webCodecsClipExport';
import {
  createSvgElement,
  getCheckmarkSvg,
  getDownloadIconSvg,
  setElementSvg,
  SVG_ALERT_CIRCLE,
  SVG_CHEVRON_LEFT,
  SVG_CHEVRON_RIGHT,
  SVG_CLOSE,
  SVG_CROP,
  SVG_CROP_CORNER,
  SVG_PAUSE,
  SVG_PLAY,
  SVG_PRESET_DISCORD,
  SVG_PRESET_TELEGRAM,
  SVG_PRESET_WHATSAPP,
  SVG_SCISSORS,
  SVG_SPINNER,
  SVG_STEP_BACK,
  SVG_STEP_FORWARD,
  SVG_VOLUME_OFF,
  SVG_VOLUME_ON,
} from './icons';
import { applyFixedViewportOverlay } from './primitives';
import { showReviewPromptModal } from './reviewPromptModal';

let activeCloseClipper: (() => void) | null = null;

export const closeVideoClipperModal = (): void => {
  activeCloseClipper?.();
};

export interface ShowVideoClipperModalOptions {
  /** Optional dependency override for deterministic unit tests. */
  loadVideo?: (ctx: VideoClipContext, signal?: AbortSignal) => Promise<LoadedClipVideo>;
  /** Optional dependency override for deterministic unit tests. */
  exportClip?: typeof exportTrimmedVideoClip;
  /** Optional dependency override for deterministic unit tests. */
  exportFrame?: typeof exportVideoFrameImage;
  /** Optional callback invoked after an edited sticker/clip is saved to history. */
  onSaved?: () => void;
}

export const showVideoClipperModal = (
  ctx: VideoClipContext,
  options?: ShowVideoClipperModalOptions
): void => {
  if (typeof document === 'undefined') return;

  // Ensure only one clipper modal exists at a time
  closeVideoClipperModal();

  // Pause background TikTok video so audio doesn't overlap and Auto Scroll doesn't advance
  try {
    ctx.videoEl?.pause();
  } catch {
    // Ignore pause errors
  }

  ensureModalAnimationsStyle();
  ensureScannerSpinStyle();

  const loadVideoFn = options?.loadVideo ?? loadClipVideo;
  const exportClipFn = options?.exportClip ?? exportTrimmedVideoClip;
  const exportFrameFn = options?.exportFrame ?? exportVideoFrameImage;

  const overlay = document.createElement('div');
  overlay.id = ELEMENT_IDS.videoClipperOverlay;
  overlay.dataset.ttExporterModal = 'true';
  applyFixedViewportOverlay(overlay);
  overlay.style.backgroundColor = 'rgba(0, 0, 0, 0.86)';
  overlay.style.backdropFilter = 'blur(6px)';
  overlay.style.zIndex = '1000001';
  overlay.style.display = 'flex';
  overlay.style.alignItems = 'center';
  overlay.style.justifyContent = 'center';
  overlay.style.padding = '20px';
  overlay.style.boxSizing = 'border-box';

  const modal = document.createElement('div');
  modal.dataset.ttVideoClipperModal = 'true';
  modal.style.position = 'relative';
  modal.style.backgroundColor = '#1b1b1b';
  modal.style.border = 'none';
  modal.style.borderRadius = '16px';
  modal.style.minWidth = '400px';
  modal.style.maxWidth = 'min(90vw, 880px)';
  modal.style.maxHeight = '86vh';
  modal.style.overflow = 'hidden';
  modal.style.boxSizing = 'border-box';
  modal.style.display = 'flex';
  modal.style.flexDirection = 'column';
  modal.style.alignItems = 'center';
  modal.style.justifyContent = 'center';
  modal.style.boxShadow = '0 18px 56px rgba(0, 0, 0, 0.8)';
  modal.style.color = '#ffffff';
  modal.style.fontFamily = 'sans-serif';

  let closed = false;
  let loadAbort: AbortController | null = null;
  let loadedVideo: LoadedClipVideo | null = null;
  let previewVideo: HTMLVideoElement | null = null;
  let previewImg: HTMLImageElement | null = null;
  let ownedPhotoBlobUrl: string | null = null;
  let isPhotoOnlyPost = false;
  let photoUrls: string[] = [];
  let currentPhotoIndex = 0;
  let playheadRafId = 0;
  let isExporting = false;
  let exportCancelled = false;
  let draggingHandle: 'start' | 'end' | 'frame' | null = null;
  let statusFadeTimer: ReturnType<typeof setTimeout> | null = null;
  let saveIconResetTimer: ReturnType<typeof setTimeout> | null = null;

  type EditorMode = 'animated' | 'photo';
  type StickerPreset = 'none' | 'whatsapp' | 'telegram' | 'discord';
  type CropAspectMode = 'free' | '1:1' | '4:5' | '9:16';
  let editorMode: EditorMode = 'animated';
  let activePreset: StickerPreset = 'none';
  let presetFraming: 'fill' | 'fit' = 'fill';
  let framingSectionEl: HTMLDivElement | null = null;
  let framingBtns: Partial<Record<'fill' | 'fit', HTMLButtonElement>> = {};
  let isSettingsOpen = false;

  let durationSec = 0;
  let startSec = 0;
  let endSec = 0;
  interface ClipSegment {
    start: number;
    end: number;
  }
  let segments: ClipSegment[] = [];
  let selectedSegmentIndex: number | null = null;
  let draggingSegmentEdge: { index: number; edge: 'start' | 'end' } | null = null;
  let frameTimeSec = 0;
  let selectedFormat: ClipOutputFormat = 'mp4';
  let selectedFrameFormat: FrameOutputFormat = 'webp';
  let selectedFrameResolution: number | null = null;
  let includeAudio = true;
  let selectedGifFps = 12;
  let mp4ResizeSupported = false;
  const selectedResolutionByFormat: Record<ClipOutputFormat, number | null> = {
    mp4: null,
    webm: null,
    gif: null,
  };

  type CropDragMode = 'move' | 'draw' | 'n' | 's' | 'e' | 'w' | 'nw' | 'ne' | 'sw' | 'se';
  interface CropDragState {
    mode: CropDragMode;
    startClientX: number;
    startClientY: number;
    startPx: { x: number; y: number; w: number; h: number };
    anchorX: number;
    anchorY: number;
    layerRect: { left: number; top: number; width: number; height: number };
    didMove: boolean;
  }

  const MIN_CROP_NORM = 0.08;

  let activeCrop: NormalizedCropRect | null = null;
  let draftCrop: NormalizedCropRect | null = null;
  let isCropping = false;
  let cropAspectMode: CropAspectMode = 'free';
  let cropDragState: CropDragState | null = null;

  const stopPlayheadLoop = (): void => {
    if (playheadRafId) {
      cancelAnimationFrame(playheadRafId);
      playheadRafId = 0;
    }
  };

  const cleanupLoadedResources = (): void => {
    stopPlayheadLoop();
    if (statusFadeTimer) {
      clearTimeout(statusFadeTimer);
      statusFadeTimer = null;
    }
    if (saveIconResetTimer) {
      clearTimeout(saveIconResetTimer);
      saveIconResetTimer = null;
    }
    if (previewVideo) {
      try {
        previewVideo.pause();
        previewVideo.removeAttribute('src');
        previewVideo.load();
      } catch {
        // Ignore cleanup errors
      }
      previewVideo = null;
    }
    previewImg = null;
    if (ownedPhotoBlobUrl) {
      try {
        URL.revokeObjectURL(ownedPhotoBlobUrl);
      } catch {
        // Ignore revoke errors
      }
      ownedPhotoBlobUrl = null;
    }
    if (loadedVideo?.objectUrl) {
      try {
        URL.revokeObjectURL(loadedVideo.objectUrl);
      } catch {
        // Ignore revoke errors
      }
    }
    loadedVideo = null;
  };

  const handleGlobalKeyDown = (e: KeyboardEvent): void => {
    if (closed) return;
    if (isCropping) {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        exitCropMode(false);
        return;
      }
      if (e.key === 'Enter') {
        e.preventDefault();
        e.stopPropagation();
        exitCropMode(true);
        return;
      }
      if (
        e.code === 'Space' ||
        e.key === ' ' ||
        e.key === 'ArrowUp' ||
        e.key === 'ArrowDown' ||
        e.key === 'm' ||
        e.key === 'M'
      ) {
        e.preventDefault();
        e.stopPropagation();
      }
      return;
    }

    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      if (isSettingsOpen) {
        setSettingsOpen(false);
      } else if (isExporting) {
        exportCancelled = true;
      } else {
        close();
      }
      return;
    }

    if (e.code === 'Space' || e.key === ' ') {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'BUTTON' || target.tagName === 'INPUT')) {
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      togglePreviewPlay();
      return;
    }

    // Prevent TikTok feed keyboard shortcuts from scrolling behind the open modal
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown' || e.key === 'm' || e.key === 'M') {
      e.stopPropagation();
    }
    if (isPhotoOnlyPost && photoUrls.length > 1 && !isExporting) {
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        e.stopPropagation();
        void switchCarouselPhoto(currentPhotoIndex - 1);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        e.stopPropagation();
        void switchCarouselPhoto(currentPhotoIndex + 1);
      }
    } else if (!isPhotoOnlyPost && !isExporting && previewVideo && durationSec > 0) {
      const target = e.target as HTMLElement | null;
      const isSliderTarget =
        target && (target.getAttribute('role') === 'slider' || target.tagName === 'INPUT');
      if (!isSliderTarget) {
        if (e.key === 'ArrowLeft') {
          e.preventDefault();
          e.stopPropagation();
          stepFrame(e.shiftKey ? -5 : -1);
        } else if (e.key === 'ArrowRight') {
          e.preventDefault();
          e.stopPropagation();
          stepFrame(e.shiftKey ? 5 : 1);
        }
      }
    }
  };

  const close = (): void => {
    if (closed) return;
    closed = true;
    exportCancelled = true;
    isCropping = false;
    cropDragState = null;
    loadAbort?.abort();
    loadAbort = null;
    window.removeEventListener('keydown', handleGlobalKeyDown, true);
    window.removeEventListener('pointermove', onPointerMove);
    window.removeEventListener('pointerup', onPointerUp);
    window.removeEventListener('pointermove', onCropPointerMove);
    window.removeEventListener('pointerup', onCropPointerUp);
    window.removeEventListener('resize', syncCropOverlayBounds);
    cleanupLoadedResources();
    if (overlay.parentElement) {
      overlay.parentElement.removeChild(overlay);
    }
    if (activeCloseClipper === close) {
      activeCloseClipper = null;
    }
  };

  activeCloseClipper = close;

  overlay.addEventListener('click', (e: MouseEvent) => {
    if (e.target === overlay && !isExporting && !isCropping) {
      close();
    }
  });

  // Floating close button (top-left so top-right belongs cleanly to format + audio pills)
  const createFloatingCloseBtn = (): HTMLButtonElement => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.title = t('close');
    btn.setAttribute('aria-label', t('close'));
    setElementSvg(btn, SVG_CLOSE);
    btn.style.display = 'inline-flex';
    btn.style.alignItems = 'center';
    btn.style.justifyContent = 'center';
    btn.style.width = '34px';
    btn.style.height = '34px';
    btn.style.borderRadius = '50%';
    btn.style.border = 'none';
    btn.style.backgroundColor = 'rgba(255, 255, 255, 0.1)';
    btn.style.backdropFilter = 'blur(8px)';
    btn.style.color = '#ffffff';
    btn.style.cursor = 'pointer';
    btn.style.flexShrink = '0';
    btn.style.transition = 'background-color 0.15s ease, transform 0.14s ease';
    btn.addEventListener('mouseenter', () => {
      btn.style.backgroundColor = '#fe2c55';
    });
    btn.addEventListener('mouseleave', () => {
      btn.style.backgroundColor = 'rgba(255, 255, 255, 0.14)';
    });
    btn.onclick = () => {
      if (isExporting) {
        exportCancelled = true;
      } else {
        close();
      }
    };
    return btn;
  };

  const body = document.createElement('div');
  body.style.position = 'relative';
  body.style.width = '100%';
  body.style.display = 'flex';
  body.style.alignItems = 'center';
  body.style.justifyContent = 'center';
  modal.appendChild(body);

  overlay.appendChild(modal);
  document.body.appendChild(overlay);
  window.addEventListener('keydown', handleGlobalKeyDown, true);

  // References populated when Editor renders
  let stageEl: HTMLDivElement | null = null;
  let topOverlayEl: HTMLDivElement | null = null;
  let bottomOverlayEl: HTMLDivElement | null = null;
  let timelineTrack: HTMLDivElement | null = null;
  let selectionBar: HTMLDivElement | null = null;
  let segmentsLayerEl: HTMLDivElement | null = null;
  let segmentsBarEl: HTMLDivElement | null = null;
  let splitAtPlayheadBtn: HTMLButtonElement | null = null;
  let playheadEl: HTMLDivElement | null = null;
  let startHandle: HTMLDivElement | null = null;
  let endHandle: HTMLDivElement | null = null;
  let frameTrack: HTMLDivElement | null = null;
  let frameFillEl: HTMLDivElement | null = null;
  let frameHandle: HTMLDivElement | null = null;
  let rangeReadoutEl: HTMLSpanElement | null = null;
  let durationReadoutEl: HTMLSpanElement | null = null;
  let timeWrapEl: HTMLDivElement | null = null;
  let carouselNavEl: HTMLDivElement | null = null;
  let carouselCounterEl: HTMLSpanElement | null = null;
  let carouselPrevBtn: HTMLButtonElement | null = null;
  let carouselNextBtn: HTMLButtonElement | null = null;
  let playBtn: HTMLButtonElement | null = null;
  let prevFrameBtn: HTMLButtonElement | null = null;
  let nextFrameBtn: HTMLButtonElement | null = null;
  let mutePreviewBtn: HTMLButtonElement | null = null;
  let cropBtn: HTMLButtonElement | null = null;
  let cropPreviewLayerEl: HTMLDivElement | null = null;
  let cropPreviewBoxEl: HTMLDivElement | null = null;
  let cropLayerEl: HTMLDivElement | null = null;
  let cropBoxEl: HTMLDivElement | null = null;
  let cropHudEl: HTMLDivElement | null = null;
  let cropSquareBtn: HTMLButtonElement | null = null;
  let cropClearBtn: HTMLButtonElement | null = null;
  let cropDoneBtnEl: HTMLButtonElement | null = null;
  let presetBtns: Partial<Record<Exclude<StickerPreset, 'none'>, HTMLButtonElement>> = {};
  let presetDimsEl: HTMLSpanElement | null = null;
  let modeSwitchEl: HTMLDivElement | null = null;
  let modeBtns: Partial<Record<EditorMode, HTMLButtonElement>> = {};
  let settingsWrapEl: HTMLDivElement | null = null;
  let settingsPillBtn: HTMLButtonElement | null = null;
  let settingsPillLabelEl: HTMLSpanElement | null = null;
  let settingsPillMuteEl: HTMLSpanElement | null = null;
  let settingsPopoverEl: HTMLDivElement | null = null;
  let animSettingsWrapEl: HTMLDivElement | null = null;
  let photoSettingsWrapEl: HTMLDivElement | null = null;
  let formatBtns: Partial<Record<ClipOutputFormat, HTMLButtonElement>> = {};
  let frameFormatBtns: Partial<Record<FrameOutputFormat, HTMLButtonElement>> = {};
  let audioPillEl: HTMLDivElement | null = null;
  let audioSwitch: HTMLButtonElement | null = null;
  let fpsPillEl: HTMLDivElement | null = null;
  let fpsBtns: Map<number, HTMLButtonElement> = new Map();
  let resolutionSectionEl: HTMLDivElement | null = null;
  let resolutionPillEl: HTMLDivElement | null = null;
  let progressContainer: HTMLDivElement | null = null;
  let progressBarFill: HTMLDivElement | null = null;
  let progressTextEl: HTMLSpanElement | null = null;
  let statusBannerEl: HTMLDivElement | null = null;
  let saveBtn: HTMLButtonElement | null = null;
  let saveBtnIconWrapEl: HTMLSpanElement | null = null;
  let saveBtnLabelEl: HTMLSpanElement | null = null;
  let metaHintEl: HTMLDivElement | null = null;

  const setSettingsOpen = (open: boolean): void => {
    isSettingsOpen = open;
    if (settingsPopoverEl) {
      settingsPopoverEl.style.display = open ? 'flex' : 'none';
    }
    if (settingsPillBtn) {
      settingsPillBtn.dataset.open = open ? 'true' : 'false';
      settingsPillBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
    }
  };

  const clampNum = (v: number, min: number, max: number): number =>
    Math.max(min, Math.min(max, v));

  const updateStageSizeForDimensions = (_w: number, _h: number): void => {
    // Fixed 2-column Studio layout keeps modal size stable across mixed-ratio carousel photos
    void _w;
    void _h;
  };

  const updateCarouselNavUI = (): void => {
    if (!carouselNavEl) return;
    const show = isPhotoOnlyPost && photoUrls.length > 1;
    carouselNavEl.style.display = show ? 'inline-flex' : 'none';
    if (!show) return;
    if (carouselCounterEl) {
      carouselCounterEl.textContent = `${currentPhotoIndex + 1} / ${photoUrls.length}`;
    }
    if (carouselPrevBtn) {
      carouselPrevBtn.disabled = isExporting || currentPhotoIndex <= 0;
    }
    if (carouselNextBtn) {
      carouselNextBtn.disabled = isExporting || currentPhotoIndex >= photoUrls.length - 1;
    }
  };

  const switchCarouselPhoto = async (nextIdx: number): Promise<void> => {
    if (!isPhotoOnlyPost || !previewImg || photoUrls.length <= 1) return;
    const clamped = Math.max(0, Math.min(photoUrls.length - 1, nextIdx));
    if (clamped === currentPhotoIndex) return;

    // Reset crop & per-photo settings so each slide starts clean
    if (isCropping) {
      exitCropMode(false, true);
    } else {
      activeCrop = null;
      draftCrop = null;
      cropAspectMode = 'free';
    }
    selectedFrameFormat = 'webp';
    selectedFrameResolution = null;
    activePreset = 'none';
    setSettingsOpen(false);

    currentPhotoIndex = clamped;
    updateFormatAndAudioUI();
    clearStatusBanner();

    const targetUrl = photoUrls[clamped];
    const resolvedUrl = (await fetchPhotoObjectUrl(targetUrl)) || targetUrl;
    if (closed || !previewImg || currentPhotoIndex !== clamped) {
      if (resolvedUrl.startsWith('blob:') && resolvedUrl !== targetUrl) {
        URL.revokeObjectURL(resolvedUrl);
      }
      return;
    }
    if (ownedPhotoBlobUrl && ownedPhotoBlobUrl !== resolvedUrl) {
      try {
        URL.revokeObjectURL(ownedPhotoBlobUrl);
      } catch {
        // Ignore
      }
      ownedPhotoBlobUrl = null;
    }
    if (resolvedUrl.startsWith('blob:') && resolvedUrl !== loadedVideo?.objectUrl) {
      ownedPhotoBlobUrl = resolvedUrl;
    }
    previewImg.src = resolvedUrl;
  };

  const getRenderedVideoBounds = (): {
    left: number;
    top: number;
    width: number;
    height: number;
    videoW: number;
    videoH: number;
  } => {
    const rawStageW = stageEl?.clientWidth || parseFloat(stageEl?.style.width || '') || 400;
    const rawStageH = stageEl?.clientHeight || parseFloat(stageEl?.style.height || '') || 440;
    let padL = 0;
    let padR = 0;
    let padT = 0;
    let padB = 0;
    if (stageEl) {
      const cs = window.getComputedStyle(stageEl);
      padL = parseFloat(cs.paddingLeft) || 0;
      padR = parseFloat(cs.paddingRight) || 0;
      padT = parseFloat(cs.paddingTop) || 0;
      padB = parseFloat(cs.paddingBottom) || 0;
    }
    const stageW = Math.max(1, rawStageW - padL - padR);
    const stageH = Math.max(1, rawStageH - padT - padB);
    const videoW =
      previewImg && previewImg.naturalWidth > 0
        ? previewImg.naturalWidth
        : previewVideo && previewVideo.videoWidth > 0
          ? previewVideo.videoWidth
          : loadedVideo && loadedVideo.width > 0
            ? loadedVideo.width
            : 540;
    const videoH =
      previewImg && previewImg.naturalHeight > 0
        ? previewImg.naturalHeight
        : previewVideo && previewVideo.videoHeight > 0
          ? previewVideo.videoHeight
          : loadedVideo && loadedVideo.height > 0
            ? loadedVideo.height
            : 960;

    const videoAspect = videoW / videoH;
    const stageAspect = stageW / stageH;
    let width = stageW;
    let height = stageH;
    let left = 0;
    let top = 0;
    if (videoAspect > stageAspect) {
      width = stageW;
      height = stageW / videoAspect;
      top = (stageH - height) / 2;
    } else {
      height = stageH;
      width = stageH * videoAspect;
      left = (stageW - width) / 2;
    }
    return { left: left + padL, top: top + padT, width, height, videoW, videoH };
  };

  const applyCropBoxElementStyle = (el: HTMLDivElement | null, rect: NormalizedCropRect): void => {
    if (!el) return;
    el.style.left = `${(rect.x * 100).toFixed(3)}%`;
    el.style.top = `${(rect.y * 100).toFixed(3)}%`;
    el.style.width = `${(rect.w * 100).toFixed(3)}%`;
    el.style.height = `${(rect.h * 100).toFixed(3)}%`;
  };

  const isCropSupportedForFormat = (fmt: ClipOutputFormat): boolean =>
    fmt !== 'mp4' || mp4ResizeSupported;

  const isCropSupportedInCurrentMode = (): boolean =>
    editorMode === 'photo' || isCropSupportedForFormat(selectedFormat);

  const getEffectiveCrop = (): NormalizedCropRect | null =>
    isCropSupportedInCurrentMode() ? activeCrop : null;

  const updateCropButtonVisual = (): void => {
    if (!cropBtn) return;
    const supported = isCropSupportedInCurrentMode();
    const effective = getEffectiveCrop();
    cropBtn.dataset.active = effective ? 'true' : 'false';
    cropBtn.disabled = isExporting || !supported;
    const tip = supported ? t('clipCropTooltip') : t('clipMp4CropUnsupported');
    cropBtn.title = tip;
    cropBtn.setAttribute('aria-label', tip);
  };

  const renderCropPreviewMask = (): void => {
    if (!cropPreviewLayerEl || !cropPreviewBoxEl) return;
    const effective = getEffectiveCrop();
    if (isCropping || !effective) {
      cropPreviewLayerEl.style.display = 'none';
      return;
    }
    cropPreviewLayerEl.style.display = 'block';
    applyCropBoxElementStyle(cropPreviewBoxEl, effective);
  };

  const setCropHudHidden = (hidden: boolean): void => {
    if (!cropHudEl) return;
    cropHudEl.dataset.hidden = hidden ? 'true' : 'false';
  };

  const syncCropDraftUI = (): void => {
    if (draftCrop) {
      if (cropBoxEl) {
        cropBoxEl.style.display = 'block';
        applyCropBoxElementStyle(cropBoxEl, draftCrop);
      }
    } else if (cropBoxEl) {
      cropBoxEl.style.display = 'none';
    }
    if (cropClearBtn) {
      cropClearBtn.disabled = !draftCrop && !activeCrop;
    }
  };

  const syncCropOverlayBounds = (): void => {
    const b = getRenderedVideoBounds();
    const layers = [cropPreviewLayerEl, cropLayerEl];
    for (const layer of layers) {
      if (!layer) continue;
      layer.style.left = `${b.left}px`;
      layer.style.top = `${b.top}px`;
      layer.style.width = `${b.width}px`;
      layer.style.height = `${b.height}px`;
    }
    renderCropPreviewMask();
    syncCropDraftUI();
  };

  const getAspectRatioValue = (mode: CropAspectMode): number | null => {
    if (mode === '1:1') return 1;
    if (mode === '4:5') return 4 / 5;
    if (mode === '9:16') return 9 / 16;
    return null;
  };

  const updateCropAspectButtons = (): void => {
    if (cropSquareBtn) {
      const active = cropAspectMode === '1:1';
      cropSquareBtn.dataset.active = active ? 'true' : 'false';
      cropSquareBtn.setAttribute('aria-pressed', active ? 'true' : 'false');
    }
    if (cropClearBtn) {
      cropClearBtn.disabled = !draftCrop && !activeCrop;
    }
  };

  const fitAspectInsideVideo = (
    ar: number,
    videoW: number,
    videoH: number
  ): NormalizedCropRect => {
    let cropW = videoW;
    let cropH = cropW / ar;
    if (cropH > videoH) {
      cropH = videoH;
      cropW = cropH * ar;
    }
    const normW = cropW / videoW;
    const normH = cropH / videoH;
    return {
      x: (1 - normW) / 2,
      y: (1 - normH) / 2,
      w: normW,
      h: normH,
    };
  };

  const onCropPointerMove = (e: PointerEvent): void => {
    if (!cropDragState || !isCropping) return;
    const st = cropDragState;
    const layerW = Math.max(1, st.layerRect.width);
    const layerH = Math.max(1, st.layerRect.height);
    const minW = Math.min(layerW, Math.max(24, layerW * MIN_CROP_NORM));
    const minH = Math.min(layerH, Math.max(24, layerH * MIN_CROP_NORM));
    const minSide = Math.min(layerW, layerH, Math.max(24, Math.min(layerW, layerH) * MIN_CROP_NORM));

    const dx = e.clientX - st.startClientX;
    const dy = e.clientY - st.startClientY;
    let { x, y, w, h } = st.startPx;

    if (st.mode === 'move') {
      st.didMove = true;
      x = clampNum(st.startPx.x + dx, 0, Math.max(0, layerW - st.startPx.w));
      y = clampNum(st.startPx.y + dy, 0, Math.max(0, layerH - st.startPx.h));
    } else if (st.mode === 'draw') {
      if (Math.hypot(dx, dy) < 4) return;
      st.didMove = true;
      setCropHudHidden(true);
      const curX = clampNum(e.clientX - st.layerRect.left, 0, layerW);
      const curY = clampNum(e.clientY - st.layerRect.top, 0, layerH);
      const lockedAr = getAspectRatioValue(cropAspectMode);
      if (lockedAr !== null) {
        const sx = curX >= st.anchorX ? 1 : -1;
        const sy = curY >= st.anchorY ? 1 : -1;
        const maxW = sx > 0 ? layerW - st.anchorX : st.anchorX;
        const maxH = sy > 0 ? layerH - st.anchorY : st.anchorY;
        const maxHForAr = Math.max(1, Math.min(maxH, maxW / lockedAr));
        const desiredH = Math.max(
          Math.abs(curY - st.anchorY),
          Math.abs(curX - st.anchorX) / lockedAr
        );
        const nextH = clampNum(desiredH, Math.min(minSide, maxHForAr), maxHForAr);
        const nextW = nextH * lockedAr;
        x = sx > 0 ? st.anchorX : st.anchorX - nextW;
        y = sy > 0 ? st.anchorY : st.anchorY - nextH;
        w = nextW;
        h = nextH;
      } else {
        const x1 = Math.min(st.anchorX, curX);
        const y1 = Math.min(st.anchorY, curY);
        const x2 = Math.max(st.anchorX, curX);
        const y2 = Math.max(st.anchorY, curY);
        w = Math.max(minW, x2 - x1);
        h = Math.max(minH, y2 - y1);
        x = clampNum(x1, 0, Math.max(0, layerW - w));
        y = clampNum(y1, 0, Math.max(0, layerH - h));
      }
    } else if (getAspectRatioValue(cropAspectMode) !== null) {
      const ar = getAspectRatioValue(cropAspectMode) as number;
      const s = st.startPx;
      const right0 = s.x + s.w;
      const bottom0 = s.y + s.h;

      if (st.mode === 'se') {
        const maxH = Math.min(layerH - s.y, (layerW - s.x) / ar);
        const nextH = clampNum(
          Math.max(s.h + dy, (s.w + dx) / ar),
          Math.min(minSide, maxH),
          maxH
        );
        x = s.x;
        y = s.y;
        w = nextH * ar;
        h = nextH;
      } else if (st.mode === 'nw') {
        const maxH = Math.min(bottom0, right0 / ar);
        const nextH = clampNum(
          Math.max(s.h - dy, (s.w - dx) / ar),
          Math.min(minSide, maxH),
          maxH
        );
        w = nextH * ar;
        h = nextH;
        x = right0 - w;
        y = bottom0 - h;
      } else if (st.mode === 'ne') {
        const maxH = Math.min(bottom0, (layerW - s.x) / ar);
        const nextH = clampNum(
          Math.max(s.h - dy, (s.w + dx) / ar),
          Math.min(minSide, maxH),
          maxH
        );
        w = nextH * ar;
        h = nextH;
        x = s.x;
        y = bottom0 - h;
      } else if (st.mode === 'sw') {
        const maxH = Math.min(layerH - s.y, right0 / ar);
        const nextH = clampNum(
          Math.max(s.h + dy, (s.w - dx) / ar),
          Math.min(minSide, maxH),
          maxH
        );
        w = nextH * ar;
        h = nextH;
        x = right0 - w;
        y = s.y;
      }
    } else {
      let left = st.startPx.x;
      let top = st.startPx.y;
      let right = st.startPx.x + st.startPx.w;
      let bottom = st.startPx.y + st.startPx.h;

      if (st.mode.includes('w')) {
        left = clampNum(left + dx, 0, right - minW);
      }
      if (st.mode.includes('e')) {
        right = clampNum(right + dx, left + minW, layerW);
      }
      if (st.mode.includes('n')) {
        top = clampNum(top + dy, 0, bottom - minH);
      }
      if (st.mode.includes('s')) {
        bottom = clampNum(bottom + dy, top + minH, layerH);
      }
      x = left;
      y = top;
      w = right - left;
      h = bottom - top;
    }

    draftCrop = {
      x: clampNum(x / layerW, 0, 1),
      y: clampNum(y / layerH, 0, 1),
      w: clampNum(w / layerW, 0.01, 1),
      h: clampNum(h / layerH, 0.01, 1),
    };
    syncCropDraftUI();
  };

  const onCropPointerUp = (): void => {
    if (!cropDragState) return;
    const finished = cropDragState;
    cropDragState = null;
    if (cropBoxEl) cropBoxEl.dataset.dragging = 'false';
    if (finished.mode === 'draw' && !finished.didMove && draftCrop !== null) {
      draftCrop = null;
      syncCropDraftUI();
    }
    setCropHudHidden(false);
    window.removeEventListener('pointermove', onCropPointerMove);
    window.removeEventListener('pointerup', onCropPointerUp);
  };

  const startCropDrag = (mode: CropDragMode, e: PointerEvent): void => {
    if (!cropLayerEl || !isCropping) return;
    if (mode !== 'draw' && !draftCrop) return;
    e.preventDefault();
    e.stopPropagation();

    // Dragging a single side edge (top/bottom/left/right) unlocks locked aspect ratio so you can freely expand
    if ((mode === 'n' || mode === 's' || mode === 'e' || mode === 'w') && cropAspectMode !== 'free') {
      cropAspectMode = 'free';
      updateCropAspectButtons();
    }

    const domRect = cropLayerEl.getBoundingClientRect();
    const b = getRenderedVideoBounds();
    const layerW = domRect.width > 0 ? domRect.width : b.width;
    const layerH = domRect.height > 0 ? domRect.height : b.height;
    const layerRect = {
      left: domRect.left,
      top: domRect.top,
      width: layerW,
      height: layerH,
    };

    const anchorX = clampNum(e.clientX - layerRect.left, 0, layerW);
    const anchorY = clampNum(e.clientY - layerRect.top, 0, layerH);
    const startPx = draftCrop
      ? {
          x: draftCrop.x * layerW,
          y: draftCrop.y * layerH,
          w: draftCrop.w * layerW,
          h: draftCrop.h * layerH,
        }
      : { x: anchorX, y: anchorY, w: 0, h: 0 };

    cropDragState = {
      mode,
      startClientX: e.clientX,
      startClientY: e.clientY,
      startPx,
      anchorX,
      anchorY,
      layerRect,
      didMove: false,
    };

    if (cropBoxEl) cropBoxEl.dataset.dragging = 'true';
    if (mode !== 'draw') {
      setCropHudHidden(true);
    }
    window.addEventListener('pointermove', onCropPointerMove);
    window.addEventListener('pointerup', onCropPointerUp);
  };

  const enterCropMode = (): void => {
    if (isExporting || isCropping || !loadedVideo || !isCropSupportedInCurrentMode()) return;
    setSettingsOpen(false);
    clearStatusBanner();
    if (previewVideo && !previewVideo.paused) {
      previewVideo.pause();
      updatePlayButtonIcon();
    }

    isCropping = true;
    if (!activeCrop) {
      cropAspectMode = 'free';
    }
    draftCrop = activeCrop ? { ...activeCrop } : null;

    if (topOverlayEl) topOverlayEl.style.display = 'none';
    if (bottomOverlayEl) bottomOverlayEl.style.display = 'none';
    if (cropPreviewLayerEl) cropPreviewLayerEl.style.display = 'none';
    if (cropLayerEl) cropLayerEl.style.display = 'block';
    if (cropHudEl) {
      cropHudEl.style.display = 'block';
      setCropHudHidden(false);
    }
    modal.dataset.ttCropping = 'true';

    syncCropOverlayBounds();
    updateCropAspectButtons();
  };

  const exitCropMode = (commit: boolean, resetCrop = false): void => {
    if (!isCropping) return;
    onCropPointerUp();
    isCropping = false;

    if (resetCrop) {
      activeCrop = null;
      draftCrop = null;
      cropAspectMode = 'free';
      activePreset = 'none';
    } else if (commit) {
      activeCrop = normalizeCropRect(draftCrop);
      if (!activeCrop || cropAspectMode !== '1:1') {
        activePreset = 'none';
      }
    }

    if (cropLayerEl) cropLayerEl.style.display = 'none';
    if (cropHudEl) {
      cropHudEl.style.display = 'none';
      setCropHudHidden(false);
    }
    if (topOverlayEl) topOverlayEl.style.display = 'flex';
    if (bottomOverlayEl) bottomOverlayEl.style.display = 'flex';
    delete modal.dataset.ttCropping;

    syncCropOverlayBounds();
    updateCropButtonVisual();
    renderResolutionPill();
    updateSettingsPillSummary();
    updatePresetAndMetaUI();
  };

  const getMinClipGap = (): number => Math.min(0.5, Math.max(0.1, durationSec * 0.1));

  const updatePlayButtonIcon = (): void => {
    if (!playBtn || !previewVideo) return;
    setElementSvg(playBtn, previewVideo.paused ? SVG_PLAY : SVG_PAUSE);
  };

  const FRAME_STEP_SEC = 1 / 30;
  const stepFrame = (deltaFrames: number): void => {
    if (isExporting || isPhotoOnlyPost || !previewVideo || durationSec <= 0) return;
    if (!previewVideo.paused) {
      previewVideo.pause();
      updatePlayButtonIcon();
    }
    const baseTime =
      editorMode === 'photo' ? frameTimeSec : previewVideo.currentTime || startSec;
    const nextTime = clampNum(baseTime + deltaFrames * FRAME_STEP_SEC, 0, durationSec);
    if (editorMode === 'photo') {
      frameTimeSec = nextTime;
      previewVideo.currentTime = nextTime;
      updateFrameVisuals();
    } else {
      previewVideo.currentTime = nextTime;
      updatePlayheadVisual(nextTime);
    }
  };

  const updateMutePreviewIcon = (): void => {
    if (!mutePreviewBtn || !previewVideo) return;
    setElementSvg(mutePreviewBtn, previewVideo.muted ? SVG_VOLUME_OFF : SVG_VOLUME_ON);
  };

  const updatePlayheadVisual = (currentSec: number): void => {
    if (durationSec <= 0) return;
    const clamped = Math.max(0, Math.min(durationSec, currentSec));
    const pct = (clamped / durationSec) * 100;
    if (playheadEl) {
      playheadEl.style.left = `${pct}%`;
    }
    if (editorMode === 'photo') {
      frameTimeSec = Math.round(clamped * 10) / 10;
      if (frameFillEl) {
        frameFillEl.style.width = `${pct}%`;
      }
      if (frameHandle) {
        frameHandle.style.left = `${pct}%`;
        frameHandle.setAttribute('aria-valuenow', frameTimeSec.toFixed(1));
      }
      if (rangeReadoutEl) {
        rangeReadoutEl.textContent = formatClipTime(frameTimeSec);
        rangeReadoutEl.title = formatClipTime(frameTimeSec);
      }
      if (durationReadoutEl) {
        durationReadoutEl.textContent = '';
      }
    }
  };

  const formatCompactTime = (seconds: number): string => {
    const rounded = Math.max(0, Math.round(Number.isFinite(seconds) ? seconds : 0));
    const mins = Math.floor(rounded / 60);
    const secs = rounded % 60;
    return `${mins}:${String(secs).padStart(2, '0')}`;
  };

  const updateFrameVisuals = (): void => {
    if (durationSec <= 0) return;
    const clamped = Math.max(0, Math.min(durationSec, frameTimeSec));
    frameTimeSec = Math.round(clamped * 10) / 10;
    const pct = (frameTimeSec / durationSec) * 100;
    if (frameFillEl) {
      frameFillEl.style.width = `${pct}%`;
    }
    if (frameHandle) {
      frameHandle.style.left = `${pct}%`;
      frameHandle.setAttribute('aria-valuenow', frameTimeSec.toFixed(1));
      frameHandle.setAttribute('aria-valuemax', durationSec.toFixed(1));
    }
    if (editorMode === 'photo') {
      if (rangeReadoutEl) {
        rangeReadoutEl.textContent = formatClipTime(frameTimeSec);
        rangeReadoutEl.title = formatClipTime(frameTimeSec);
      }
      if (durationReadoutEl) {
        durationReadoutEl.textContent = '';
      }
    }
  };

  const MIN_SEGMENT_SEC = 0.4;

  const getActiveSegments = (): ClipSegment[] => {
    if (segments.length <= 1) {
      return [{ start: startSec, end: endSec }];
    }
    return segments;
  };

  const syncSaveButtonLabel = (): void => {
    if (!saveBtnLabelEl) return;
    saveBtnLabelEl.textContent = t('clipDownloadSticker');
  };

  const deleteSegmentAt = (idx: number): void => {
    if (isExporting || segments.length <= 1 || idx < 0 || idx >= segments.length) return;
    segments.splice(idx, 1);
    if (segments.length === 1) {
      startSec = segments[0].start;
      endSec = segments[0].end;
      segments = [];
      selectedSegmentIndex = null;
    } else if (selectedSegmentIndex !== null) {
      selectedSegmentIndex = Math.min(selectedSegmentIndex, segments.length - 1);
    }
    updateRangeVisuals();
  };

  const renderSegmentsUI = (): void => {
    const segs = getActiveSegments();
    const hasSegments = editorMode === 'animated' && !isPhotoOnlyPost && segments.length > 1;
    if (selectedSegmentIndex !== null && selectedSegmentIndex >= segs.length) {
      selectedSegmentIndex = null;
    }

    if (splitAtPlayheadBtn) {
      splitAtPlayheadBtn.style.display =
        editorMode === 'animated' && !isPhotoOnlyPost && durationSec >= 1 ? 'inline-flex' : 'none';
      splitAtPlayheadBtn.disabled =
        isExporting || !segs.some((s) => s.end - s.start >= MIN_SEGMENT_SEC * 2);
      splitAtPlayheadBtn.dataset.active = hasSegments ? 'true' : 'false';
    }

    if (selectionBar) {
      selectionBar.style.display = hasSegments ? 'none' : 'block';
    }
    if (startHandle) {
      startHandle.style.display = hasSegments ? 'none' : 'block';
    }
    if (endHandle) {
      endHandle.style.display = hasSegments ? 'none' : 'block';
    }

    if (segmentsLayerEl) {
      segmentsLayerEl.replaceChildren();
      if (hasSegments && durationSec > 0) {
        segments.forEach((seg, idx) => {
          const leftPct = (seg.start / durationSec) * 100;
          const widthPct = Math.max(0.8, ((seg.end - seg.start) / durationSec) * 100);
          const block = document.createElement('div');
          block.className = 'tt-clip-segment-block';
          block.dataset.segmentIndex = String(idx);
          block.dataset.selected = selectedSegmentIndex === idx ? 'true' : 'false';
          block.style.left = `calc(${leftPct}% + 1px)`;
          block.style.width = `calc(${widthPct}% - 2px)`;
          block.title = `#${idx + 1}: ${formatClipTime(seg.start)} – ${formatClipTime(seg.end)}`;

          const labelSpan = document.createElement('span');
          labelSpan.style.pointerEvents = 'none';
          if (widthPct >= 6) {
            labelSpan.textContent = String(idx + 1);
          }
          block.appendChild(labelSpan);

          const leftEdge = document.createElement('div');
          leftEdge.className = 'tt-clip-seg-edge tt-clip-seg-edge-l';
          leftEdge.title = 'Drag to trim start';
          leftEdge.addEventListener('pointerdown', (e: PointerEvent) => {
            if (isExporting) return;
            e.preventDefault();
            e.stopPropagation();
            selectedSegmentIndex = idx;
            draggingSegmentEdge = { index: idx, edge: 'start' };
            if (previewVideo && !previewVideo.paused) {
              previewVideo.pause();
              updatePlayButtonIcon();
            }
            window.addEventListener('pointermove', onPointerMove);
            window.addEventListener('pointerup', onPointerUp);
          });

          const rightEdge = document.createElement('div');
          rightEdge.className = 'tt-clip-seg-edge tt-clip-seg-edge-r';
          rightEdge.title = 'Drag to trim end';
          rightEdge.addEventListener('pointerdown', (e: PointerEvent) => {
            if (isExporting) return;
            e.preventDefault();
            e.stopPropagation();
            selectedSegmentIndex = idx;
            draggingSegmentEdge = { index: idx, edge: 'end' };
            if (previewVideo && !previewVideo.paused) {
              previewVideo.pause();
              updatePlayButtonIcon();
            }
            window.addEventListener('pointermove', onPointerMove);
            window.addEventListener('pointerup', onPointerUp);
          });

          block.appendChild(leftEdge);
          block.appendChild(rightEdge);

          block.addEventListener('pointerdown', (e: PointerEvent) => {
            if (isExporting) return;
            e.stopPropagation();
            selectedSegmentIndex = idx;
            const clickedSec = clampNum(clientXToTime(e.clientX), seg.start, seg.end);
            if (previewVideo) {
              previewVideo.currentTime = clickedSec;
              updatePlayheadVisual(clickedSec);
            }
            renderSegmentsUI();
          });
          segmentsLayerEl!.appendChild(block);
        });
      }
    }

    if (segmentsBarEl) {
      segmentsBarEl.replaceChildren();
      if (hasSegments) {
        segmentsBarEl.style.display = 'flex';
        segments.forEach((seg, idx) => {
          const chip = document.createElement('div');
          chip.className = 'tt-clip-segment-chip';
          chip.dataset.selected = selectedSegmentIndex === idx ? 'true' : 'false';
          const dur = Math.max(0.1, Math.round((seg.end - seg.start) * 10) / 10);
          const chipText = document.createElement('span');
          chipText.textContent = `#${idx + 1} · ${dur}s`;
          chip.title = `${formatClipTime(seg.start)} – ${formatClipTime(seg.end)}`;
          chip.onclick = () => {
            selectedSegmentIndex = idx;
            if (previewVideo) {
              previewVideo.currentTime = seg.start;
              updatePlayheadVisual(seg.start);
            }
            renderSegmentsUI();
          };
          chip.appendChild(chipText);

          const delBtn = document.createElement('button');
          delBtn.type = 'button';
          delBtn.className = 'tt-clip-segment-chip-del';
          delBtn.dataset.ttClipDeleteSegment = String(idx);
          delBtn.title = `Remove segment #${idx + 1}`;
          delBtn.setAttribute('aria-label', `Remove segment #${idx + 1}`);
          delBtn.textContent = '×';
          delBtn.onclick = (e: MouseEvent) => {
            e.stopPropagation();
            deleteSegmentAt(idx);
          };
          chip.appendChild(delBtn);

          segmentsBarEl!.appendChild(chip);
        });

        const clearBtn = document.createElement('button');
        clearBtn.type = 'button';
        clearBtn.className = 'tt-clip-segment-clear';
        clearBtn.dataset.ttClipClearSplits = 'true';
        clearBtn.textContent = `× ${t('clipResetSegments')}`;
        clearBtn.title = t('clipResetSegments');
        clearBtn.onclick = () => {
          if (isExporting) return;
          segments = [];
          selectedSegmentIndex = null;
          updateRangeVisuals();
        };
        segmentsBarEl.appendChild(clearBtn);
      } else {
        segmentsBarEl.style.display = 'none';
      }
    }

    syncSaveButtonLabel();
  };

  const addSplitAtPlayhead = (): void => {
    if (isExporting || editorMode !== 'animated' || isPhotoOnlyPost) return;
    if (segments.length === 0) {
      segments = [{ start: startSec, end: endSec }];
    }
    const playTime = previewVideo ? previewVideo.currentTime : startSec;

    // Cut strictly at the current playhead position inside a segment (like CapCut / Premiere)
    const targetIdx = segments.findIndex(
      (s) => playTime > s.start + MIN_SEGMENT_SEC && playTime < s.end - MIN_SEGMENT_SEC
    );
    if (targetIdx < 0) {
      if (segments.length <= 1) segments = [];
      return;
    }

    const splitAt = Math.round(playTime * 10) / 10;
    const orig = segments[targetIdx];
    segments.splice(targetIdx, 1, { start: orig.start, end: splitAt }, { start: splitAt, end: orig.end });
    selectedSegmentIndex = targetIdx + 1;
    updateRangeVisuals();
  };

  const updateRangeVisuals = (): void => {
    if (durationSec <= 0) return;
    const startPct = (startSec / durationSec) * 100;
    const endPct = (endSec / durationSec) * 100;

    if (selectionBar) {
      selectionBar.style.left = `${startPct}%`;
      selectionBar.style.width = `${Math.max(0, endPct - startPct)}%`;
    }
    if (startHandle) {
      startHandle.style.left = `${startPct}%`;
      startHandle.setAttribute('aria-valuenow', startSec.toFixed(1));
      startHandle.setAttribute('aria-valuemax', endSec.toFixed(1));
    }
    if (endHandle) {
      endHandle.style.left = `${endPct}%`;
      endHandle.setAttribute('aria-valuenow', endSec.toFixed(1));
      endHandle.setAttribute('aria-valuemin', startSec.toFixed(1));
    }
    if (editorMode === 'animated') {
      const startRounded = Math.max(0, Math.round(startSec));
      const endRounded = Math.max(startRounded, Math.round(endSec));
      const durRounded = Math.max(1, endRounded - startRounded);
      if (rangeReadoutEl) {
        rangeReadoutEl.textContent = `${formatCompactTime(startRounded)} – ${formatCompactTime(endRounded)}`;
        rangeReadoutEl.title = `${formatClipTime(startSec)} – ${formatClipTime(endSec)}`;
      }
      if (durationReadoutEl) {
        durationReadoutEl.textContent = `· ${durRounded}s`;
      }
    }
    renderSegmentsUI();
  };

  const getCurrentResolutionOptions = (): Array<{
    value: number | null;
    label: string;
    title?: string;
  }> => {
    let shortSide = 0;
    let outW = 0;
    let outH = 0;
    if (loadedVideo && loadedVideo.width > 0 && loadedVideo.height > 0) {
      const box = resolveCropPixelBox(loadedVideo.width, loadedVideo.height, getEffectiveCrop());
      outW = box.sw;
      outH = box.sh;
      shortSide = Math.min(box.sw, box.sh);
    }

    const originalLabel = shortSide > 0 ? `${shortSide}p` : t('clipQualityOriginal');
    const originalTitle =
      outW > 0 && outH > 0
        ? `${t('clipQualityOriginal')} · ${outW}×${outH}`
        : t('clipQualityOriginal');
    const originalOpt = { value: null as number | null, label: originalLabel, title: originalTitle };

    const withActivePresetTier = (
      tiers: number[],
      selectedVal: number | null
    ): Array<{ value: number | null; label: string; title?: string }> => {
      const merged = [...tiers];
      if (
        selectedVal !== null &&
        shortSide > 0 &&
        selectedVal < shortSide &&
        !merged.includes(selectedVal)
      ) {
        merged.push(selectedVal);
        merged.sort((a, b) => b - a);
      }
      return [originalOpt, ...merged.slice(0, 2).map((p) => ({ value: p, label: `${p}p` }))];
    };

    if (editorMode === 'photo') {
      const photoTiers = [512, 320].filter((p) => shortSide > 0 && p < shortSide - 16);
      return withActivePresetTier(photoTiers, selectedFrameResolution);
    }

    if (selectedFormat === 'mp4') {
      if (!mp4ResizeSupported || shortSide <= 340) {
        return [originalOpt];
      }
      const tiers = [720, 512, 320].filter((p) => p < shortSide - 16).slice(0, 2);
      return withActivePresetTier(tiers, selectedResolutionByFormat.mp4);
    }

    if (selectedFormat === 'webm') {
      if (shortSide <= 340) {
        return [originalOpt];
      }
      const tiers = [720, 512, 320].filter((p) => p < shortSide - 16).slice(0, 2);
      return withActivePresetTier(tiers, selectedResolutionByFormat.webm);
    }

    // GIF: detected native resolution first (default), followed by lighter presets
    const gifCandidates = shortSide >= 700 ? [512, 320] : [360, 240];
    const gifTiers = gifCandidates.filter((p) => shortSide > 0 && p < shortSide - 16);
    return withActivePresetTier(gifTiers, selectedResolutionByFormat.gif);
  };

  const updatePresetAndMetaUI = (): void => {
    for (const key of ['whatsapp', 'telegram', 'discord'] as const) {
      const btn = presetBtns[key];
      if (!btn) continue;
      const isActive = activePreset === key;
      btn.dataset.active = isActive ? 'true' : 'false';
      btn.setAttribute('aria-pressed', isActive ? 'true' : 'false');
    }

    if (framingSectionEl) {
      const showFraming = activePreset === 'whatsapp' || activePreset === 'discord';
      framingSectionEl.style.display = showFraming ? 'flex' : 'none';
      for (const fKey of ['fill', 'fit'] as const) {
        const fb = framingBtns[fKey];
        if (fb) fb.dataset.selected = presetFraming === fKey ? 'true' : 'false';
      }
    }

    if (!loadedVideo || loadedVideo.width <= 0 || loadedVideo.height <= 0) {
      if (presetDimsEl) presetDimsEl.textContent = '';
      if (metaHintEl) metaHintEl.textContent = '';
      return;
    }
    const cropForDims = isCropping ? normalizeCropRect(draftCrop) : getEffectiveCrop();
    const box = resolveCropPixelBox(loadedVideo.width, loadedVideo.height, cropForDims);
    const presetTarget =
      activePreset === 'whatsapp' || activePreset === 'telegram'
        ? 512
        : activePreset === 'discord'
          ? 320
          : null;
    const targetShort =
      presetTarget !== null
        ? presetTarget
        : editorMode === 'photo'
          ? selectedFrameResolution
          : selectedResolutionByFormat[selectedFormat];
    const isFitSquare =
      (activePreset === 'whatsapp' || activePreset === 'discord') && presetFraming === 'fit';
    let outW = box.sw;
    let outH = box.sh;
    if (isFitSquare && presetTarget !== null) {
      outW = presetTarget;
      outH = presetTarget;
    } else {
      const minSide = Math.min(box.sw, box.sh);
      if (
        targetShort !== null &&
        (presetTarget !== null ? minSide !== targetShort : minSide > targetShort)
      ) {
        const scale = targetShort / minSide;
        outW = Math.max(2, Math.round((box.sw * scale) / 2) * 2);
        outH = Math.max(2, Math.round((box.sh * scale) / 2) * 2);
      }
    }
    if (presetDimsEl) {
      presetDimsEl.textContent = `${outW}×${outH}`;
    }
    if (metaHintEl) {
      metaHintEl.textContent = `${outW}×${outH}`;
    }
  };

  const getSelectedResolutionLabel = (): string => {
    const opts = getCurrentResolutionOptions();
    const selectedVal =
      editorMode === 'photo'
        ? selectedFrameResolution
        : selectedResolutionByFormat[selectedFormat];
    const match = opts.find((o) => o.value === selectedVal) ?? opts[0];
    return match?.label || t('clipQualityOriginal');
  };

  const updateSettingsPillSummary = (): void => {
    if (!settingsPillLabelEl) return;
    const resLabel = getSelectedResolutionLabel();
    if (editorMode === 'photo') {
      const fmtLabel =
        selectedFrameFormat === 'webp'
          ? t('formatWebp')
          : selectedFrameFormat === 'png'
            ? t('formatPng')
            : t('formatJpg');
      settingsPillLabelEl.textContent = `${fmtLabel} · ${resLabel}`;
      if (settingsPillMuteEl) settingsPillMuteEl.style.display = 'none';
      return;
    }

    if (selectedFormat === 'gif') {
      settingsPillLabelEl.textContent = `${t('formatGif')} · ${selectedGifFps}fps · ${resLabel}`;
      if (settingsPillMuteEl) settingsPillMuteEl.style.display = 'none';
      return;
    }

    const fmtLabel = selectedFormat === 'mp4' ? t('formatMp4') : t('formatWebm');
    settingsPillLabelEl.textContent = `${fmtLabel} · ${resLabel}`;
    const showMutedBadge = Boolean(loadedVideo?.hasAudio) && !includeAudio;
    if (settingsPillMuteEl) {
      settingsPillMuteEl.style.display = showMutedBadge ? 'inline-flex' : 'none';
    }
  };

  const renderResolutionPill = (): void => {
    if (!resolutionPillEl) return;
    const opts = getCurrentResolutionOptions();
    if (opts.length < 2) {
      if (editorMode === 'photo') {
        selectedFrameResolution = opts[0]?.value ?? null;
      } else {
        selectedResolutionByFormat[selectedFormat] = opts[0]?.value ?? null;
      }
      if (resolutionSectionEl) resolutionSectionEl.style.display = 'none';
      resolutionPillEl.replaceChildren();
      updateSettingsPillSummary();
      updatePresetAndMetaUI();
      return;
    }

    // Ensure current choice is valid for active mode/format
    const current =
      editorMode === 'photo'
        ? selectedFrameResolution
        : selectedResolutionByFormat[selectedFormat];
    if (!opts.some((o) => o.value === current)) {
      if (editorMode === 'photo') {
        selectedFrameResolution = opts[0].value;
      } else {
        selectedResolutionByFormat[selectedFormat] = opts[0].value;
      }
    }

    const activeVal =
      editorMode === 'photo'
        ? selectedFrameResolution
        : selectedResolutionByFormat[selectedFormat];
    const isReadonlyBadge = opts.length === 1;
    if (resolutionSectionEl) resolutionSectionEl.style.display = 'flex';
    resolutionPillEl.replaceChildren();

    for (const opt of opts) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'tt-clip-sub-pill-btn';
      btn.dataset.resolution = opt.value === null ? 'original' : String(opt.value);
      btn.dataset.selected = activeVal === opt.value ? 'true' : 'false';
      btn.disabled = isExporting;
      btn.textContent = opt.label;
      if (opt.title) {
        btn.title = opt.title;
      }
      if (isReadonlyBadge) {
        btn.style.cursor = 'default';
      }
      btn.onclick = () => {
        if (isExporting || isReadonlyBadge) return;
        activePreset = 'none';
        if (editorMode === 'photo') {
          selectedFrameResolution = opt.value;
        } else {
          selectedResolutionByFormat[selectedFormat] = opt.value;
        }
        clearStatusBanner();
        renderResolutionPill();
      };
      resolutionPillEl.appendChild(btn);
    }

    updateSettingsPillSummary();
    updatePresetAndMetaUI();
  };

  const updateFormatAndAudioUI = (): void => {
    const isPhoto = editorMode === 'photo';

    for (const mode of ['animated', 'photo'] as EditorMode[]) {
      const btn = modeBtns[mode];
      if (btn) {
        btn.dataset.selected = editorMode === mode ? 'true' : 'false';
        btn.disabled = isExporting;
      }
    }

    if (modeSwitchEl) {
      modeSwitchEl.style.display = isPhotoOnlyPost ? 'none' : 'grid';
    }
    if (settingsPillBtn) {
      settingsPillBtn.disabled = isExporting;
    }
    if (animSettingsWrapEl) {
      animSettingsWrapEl.style.display = isPhoto ? 'none' : 'flex';
    }
    if (photoSettingsWrapEl) {
      photoSettingsWrapEl.style.display = isPhoto ? 'flex' : 'none';
    }

    if (timelineTrack) {
      timelineTrack.style.display = isPhoto ? 'none' : 'block';
    }
    if (frameTrack) {
      frameTrack.style.display = isPhoto && !isPhotoOnlyPost ? 'block' : 'none';
    }
    if (playBtn) {
      playBtn.style.display = isPhotoOnlyPost ? 'none' : 'inline-flex';
    }
    if (prevFrameBtn) {
      prevFrameBtn.style.display = isPhotoOnlyPost ? 'none' : 'inline-flex';
    }
    if (nextFrameBtn) {
      nextFrameBtn.style.display = isPhotoOnlyPost ? 'none' : 'inline-flex';
    }
    if (mutePreviewBtn) {
      mutePreviewBtn.style.display = isPhoto ? 'none' : 'inline-flex';
    }
    if (timeWrapEl) {
      timeWrapEl.style.display = isPhotoOnlyPost ? 'none' : 'inline-flex';
    }
    updateCarouselNavUI();

    const formats: ClipOutputFormat[] = ['mp4', 'webm', 'gif'];
    for (const fmt of formats) {
      const btn = formatBtns[fmt];
      if (btn) {
        btn.dataset.selected = selectedFormat === fmt ? 'true' : 'false';
      }
    }

    const frameFormats: FrameOutputFormat[] = ['webp', 'png', 'jpg'];
    for (const fmt of frameFormats) {
      const btn = frameFormatBtns[fmt];
      if (btn) {
        btn.dataset.selected = selectedFrameFormat === fmt ? 'true' : 'false';
        btn.disabled = isExporting;
      }
    }

    const canHaveAudio = !isPhoto && Boolean(loadedVideo?.hasAudio) && selectedFormat !== 'gif';
    if (audioPillEl) {
      audioPillEl.style.display = canHaveAudio ? 'flex' : 'none';
    }
    if (audioSwitch) {
      audioSwitch.disabled = !canHaveAudio || isExporting;
      const checked = canHaveAudio && includeAudio;
      audioSwitch.dataset.checked = checked ? 'true' : 'false';
      audioSwitch.setAttribute('aria-checked', checked ? 'true' : 'false');
    }

    if (fpsPillEl) {
      fpsPillEl.style.display = !isPhoto && selectedFormat === 'gif' ? 'flex' : 'none';
    }
    for (const [fpsVal, btn] of fpsBtns.entries()) {
      btn.dataset.selected = selectedGifFps === fpsVal ? 'true' : 'false';
      btn.disabled = isExporting;
    }

    renderResolutionPill();
    updateCropButtonVisual();
    renderCropPreviewMask();
    renderSegmentsUI();
    if (isPhoto) {
      updateFrameVisuals();
    } else {
      updateRangeVisuals();
    }

    if (saveBtn) {
      const tooltip = isPhoto
        ? t('clipSaveFrameBtn', { format: `.${selectedFrameFormat.toUpperCase()}` })
        : t('clipSaveBtn', { format: `.${selectedFormat.toUpperCase()}` });
      saveBtn.title = tooltip;
      saveBtn.setAttribute('aria-label', tooltip);
    }
  };

  const resolveNextPlayableTime = (cur: number): number | null => {
    if (segments.length <= 1) {
      if (cur >= endSec - 0.03 || cur < startSec - 0.15) return startSec;
      return null;
    }
    for (let i = 0; i < segments.length; i++) {
      const seg = segments[i];
      if (cur < seg.start - 0.03) {
        return seg.start;
      }
      if (cur >= seg.start - 0.03 && cur < seg.end - 0.03) {
        return null; // currently inside a valid segment
      }
    }
    return segments[0].start; // past last segment -> loop to first segment
  };

  const togglePreviewPlay = (): void => {
    if (!previewVideo || isExporting) return;
    if (previewVideo.paused) {
      if (editorMode === 'animated') {
        const jumpTo = resolveNextPlayableTime(previewVideo.currentTime);
        if (jumpTo !== null) {
          previewVideo.currentTime = jumpTo;
          updatePlayheadVisual(jumpTo);
        }
      } else if (durationSec > 0 && previewVideo.currentTime >= durationSec - 0.05) {
        previewVideo.currentTime = 0;
      }
      void previewVideo.play().catch(() => undefined);
    } else {
      previewVideo.pause();
    }
    updatePlayButtonIcon();
  };

  const startPlayheadLoop = (): void => {
    stopPlayheadLoop();
    const tick = () => {
      if (closed || !previewVideo) return;
      if (!previewVideo.paused) {
        if (editorMode === 'animated') {
          const jumpTo = resolveNextPlayableTime(previewVideo.currentTime);
          if (jumpTo !== null) {
            previewVideo.currentTime = jumpTo;
          }
        }
        updatePlayheadVisual(previewVideo.currentTime);
        playheadRafId = requestAnimationFrame(tick);
      } else {
        playheadRafId = 0;
      }
    };
    playheadRafId = requestAnimationFrame(tick);
  };

  const clientXToTime = (clientX: number): number => {
    const activeTrack = editorMode === 'photo' ? frameTrack : timelineTrack;
    if (!activeTrack || durationSec <= 0) return 0;
    const rect = activeTrack.getBoundingClientRect();
    if (rect.width <= 0) return 0;
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    return Math.round(ratio * durationSec * 10) / 10;
  };

  const applyHandleTime = (handle: 'start' | 'end' | 'frame', nextTime: number): void => {
    if (handle === 'frame') {
      frameTimeSec = Math.max(0, Math.min(durationSec, nextTime));
      if (previewVideo) {
        previewVideo.currentTime = frameTimeSec;
      }
      updateFrameVisuals();
      return;
    }

    const minGap = getMinClipGap();
    if (handle === 'start') {
      startSec = Math.max(0, Math.min(nextTime, Math.max(0, endSec - minGap)));
      if (previewVideo) {
        previewVideo.currentTime = startSec;
        updatePlayheadVisual(startSec);
      }
    } else {
      endSec = Math.min(durationSec, Math.max(nextTime, Math.min(durationSec, startSec + minGap)));
      if (previewVideo) {
        previewVideo.currentTime = endSec;
        updatePlayheadVisual(endSec);
      }
    }
    updateRangeVisuals();
  };

  const onPointerMove = (e: PointerEvent): void => {
    if (isExporting) return;
    if (draggingSegmentEdge !== null) {
      const { index, edge } = draggingSegmentEdge;
      const seg = segments[index];
      if (!seg) return;
      const prevEnd = index > 0 ? segments[index - 1].end : 0;
      const nextStart = index < segments.length - 1 ? segments[index + 1].start : durationSec;
      const raw = clientXToTime(e.clientX);
      if (edge === 'start') {
        seg.start = Math.round(clampNum(raw, prevEnd, seg.end - MIN_SEGMENT_SEC) * 10) / 10;
        if (previewVideo) {
          previewVideo.currentTime = seg.start;
          updatePlayheadVisual(seg.start);
        }
      } else {
        seg.end = Math.round(clampNum(raw, seg.start + MIN_SEGMENT_SEC, nextStart) * 10) / 10;
        if (previewVideo) {
          previewVideo.currentTime = seg.end;
          updatePlayheadVisual(seg.end);
        }
      }
      renderSegmentsUI();
      return;
    }
    if (!draggingHandle) return;
    applyHandleTime(draggingHandle, clientXToTime(e.clientX));
  };

  const onPointerUp = (): void => {
    if (draggingSegmentEdge !== null) {
      draggingSegmentEdge = null;
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      return;
    }
    if (!draggingHandle) return;
    if (startHandle) startHandle.dataset.dragging = 'false';
    if (endHandle) endHandle.dataset.dragging = 'false';
    if (frameHandle) frameHandle.dataset.dragging = 'false';
    draggingHandle = null;
    window.removeEventListener('pointermove', onPointerMove);
    window.removeEventListener('pointerup', onPointerUp);
  };

  const clearStatusBanner = (): void => {
    if (statusFadeTimer) {
      clearTimeout(statusFadeTimer);
      statusFadeTimer = null;
    }
    if (!statusBannerEl) return;
    statusBannerEl.style.display = 'none';
    statusBannerEl.replaceChildren();
  };

  const showStatusBanner = (message: string, variant: 'success' | 'error'): void => {
    if (statusFadeTimer) {
      clearTimeout(statusFadeTimer);
      statusFadeTimer = null;
    }

    if (variant === 'success') {
      if (saveBtn) {
        if (saveIconResetTimer) clearTimeout(saveIconResetTimer);
        const iconTarget = saveBtnIconWrapEl || saveBtn;
        const whiteCheck = createSvgElement(getCheckmarkSvg(18, 2.8));
        whiteCheck.setAttribute('stroke', '#ffffff');
        iconTarget.replaceChildren(whiteCheck);
        saveIconResetTimer = setTimeout(() => {
          saveIconResetTimer = null;
          if (!closed && saveBtn) {
            const target = saveBtnIconWrapEl || saveBtn;
            target.replaceChildren(createSvgElement(getDownloadIconSvg(16, 2.5)));
          }
        }, 1600);
      }
      return;
    }

    if (!statusBannerEl) return;
    const icon = createSvgElement(SVG_ALERT_CIRCLE);
    icon.setAttribute('width', '14');
    icon.setAttribute('height', '14');
    icon.style.color = '#fe2c55';
    icon.style.flexShrink = '0';

    const label = document.createElement('span');
    label.textContent = message;

    statusBannerEl.replaceChildren(icon, label);
    statusBannerEl.style.display = 'inline-flex';
    statusBannerEl.style.backgroundColor = 'rgba(14, 14, 14, 0.8)';
    statusBannerEl.style.borderColor = 'rgba(254, 44, 85, 0.45)';
    statusBannerEl.style.color = 'rgba(255, 255, 255, 0.92)';
  };

  const setExportBusyState = (busy: boolean, statusLabel?: string, ratio = 0): void => {
    isExporting = busy;
    if (saveBtn) {
      saveBtn.disabled = busy;
      saveBtn.style.display = busy ? 'none' : 'flex';
    }
    updateCropButtonVisual();
    for (const btn of Object.values(formatBtns)) {
      if (btn) {
        const permanentlyDisabled = btn.dataset.unavailable === 'true';
        btn.disabled = busy || permanentlyDisabled;
      }
    }
    updateFormatAndAudioUI();

    if (progressContainer) {
      progressContainer.style.display = busy ? 'flex' : 'none';
    }
    if (progressBarFill) {
      progressBarFill.style.width = `${Math.max(2, Math.min(100, Math.round(ratio * 100)))}%`;
    }
    if (progressTextEl && statusLabel) {
      progressTextEl.textContent = statusLabel;
    }
  };

  const runExport = async (): Promise<void> => {
    if (!loadedVideo || isExporting) return;
    setSettingsOpen(false);
    clearStatusBanner();
    exportCancelled = false;

    if (previewVideo && !previewVideo.paused) {
      previewVideo.pause();
      updatePlayButtonIcon();
    }

    if (editorMode === 'photo') {
      const mediaEl = previewImg || previewVideo;
      if (!mediaEl) return;
      isExporting = true;
      if (saveBtn) saveBtn.disabled = true;
      try {
        const presetTarget =
          activePreset === 'whatsapp' || activePreset === 'telegram'
            ? 512
            : activePreset === 'discord'
              ? 320
              : null;
        const isFitSquare =
          (activePreset === 'whatsapp' || activePreset === 'discord') && presetFraming === 'fit';
        const frameRes = await exportFrameFn(mediaEl, loadedVideo, {
          format: selectedFrameFormat,
          frameTimeSec: isPhotoOnlyPost ? currentPhotoIndex + 1 : frameTimeSec,
          maxShortSide: presetTarget ?? selectedFrameResolution,
          allowUpscale: presetTarget !== null,
          fitSquare: isFitSquare,
          crop: getEffectiveCrop(),
        });
        if (closed) return;
        triggerBlobDownload(frameRes.blob, frameRes.filename);
        const clipId = `clip:${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
        void recordDownloadHistory([
          {
            id: clipId,
            url: clipId,
            source: 'clip',
            mediaKind: 'sticker',
            action: 'single',
            format: frameRes.ext,
            filename: frameRes.filename,
            blob: frameRes.blob,
            blobExt: frameRes.ext,
          },
        ]).then(() => {
          options?.onSaved?.();
        });
        isExporting = false;
        if (saveBtn) saveBtn.disabled = false;
        showStatusBanner(t('clipFrameSavedSuccess'), 'success');
        if (recordDownloadForReviewPrompt('single')) {
          showReviewPromptModal();
        }
      } catch {
        if (closed) return;
        isExporting = false;
        if (saveBtn) saveBtn.disabled = false;
        showStatusBanner(t('clipExportError'), 'error');
      }
      return;
    }

    const formatName = selectedFormat.toUpperCase();
    setExportBusyState(true, t('clipExportingStatus', { format: formatName, percent: 0 }), 0.02);

    try {
      const presetTarget =
        activePreset === 'whatsapp' || activePreset === 'telegram'
          ? 512
          : activePreset === 'discord'
            ? 320
            : null;
      const activeSegments = getActiveSegments();
      const hasMultiSegments = activeSegments.length > 1;
      const effectiveFormat: ClipOutputFormat =
        hasMultiSegments && selectedFormat === 'mp4' && !mp4ResizeSupported
          ? isWebmExportSupported()
            ? 'webm'
            : 'gif'
          : selectedFormat;
      const effectiveStart = hasMultiSegments ? activeSegments[0].start : startSec;
      const effectiveEnd = hasMultiSegments
        ? activeSegments[activeSegments.length - 1].end
        : endSec;

      const isFitSquare =
        (activePreset === 'whatsapp' || activePreset === 'discord') && presetFraming === 'fit';
      const result = await exportClipFn(loadedVideo, {
        format: effectiveFormat,
        startSec: effectiveStart,
        endSec: effectiveEnd,
        segments: hasMultiSegments ? activeSegments : undefined,
        includeAudio: effectiveFormat !== 'gif' && includeAudio && loadedVideo.hasAudio,
        maxShortSide: presetTarget ?? selectedResolutionByFormat[selectedFormat],
        allowUpscale: presetTarget !== null,
        fitSquare: isFitSquare,
        crop: getEffectiveCrop(),
        fps: selectedFormat === 'gif' ? selectedGifFps : undefined,
        shouldCancel: () => exportCancelled || closed,
        onProgress: (ratio: number) => {
          if (closed || exportCancelled) return;
          const pct = Math.min(100, Math.round(ratio * 100));
          setExportBusyState(
            true,
            t('clipExportingStatus', { format: formatName, percent: pct }),
            ratio
          );
        },
      });

      if (closed || exportCancelled) return;
      triggerBlobDownload(result.blob, result.filename);
      const clipId = `clip:${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      void recordDownloadHistory([
        {
          id: clipId,
          url: clipId,
          source: 'clip',
          mediaKind: result.ext === 'gif' ? 'sticker' : 'clip',
          action: 'single',
          format: result.ext,
          filename: result.filename,
          blob: result.blob,
          blobExt: result.ext,
        },
      ]).then(() => {
        options?.onSaved?.();
      });
      setExportBusyState(false);
      showStatusBanner(t('clipSavedSuccess'), 'success');
      if (recordDownloadForReviewPrompt('single')) {
        showReviewPromptModal();
      }
    } catch (err: unknown) {
      if (closed) return;
      setExportBusyState(false);
      const msg = err instanceof Error ? err.message : String(err);
      if (msg === 'CLIP_CANCELLED') {
        return;
      }
      if (msg === 'MP4_CROP_UNSUPPORTED') {
        showStatusBanner(t('clipMp4CropUnsupported'), 'error');
        return;
      }
      showStatusBanner(t('clipExportError'), 'error');
    }
  };

  const renderLoadingState = (): void => {
    body.replaceChildren();
    const wrap = document.createElement('div');
    wrap.style.position = 'relative';
    wrap.style.width = '400px';
    wrap.style.height = '320px';
    wrap.style.display = 'flex';
    wrap.style.flexDirection = 'column';
    wrap.style.alignItems = 'center';
    wrap.style.justifyContent = 'center';
    wrap.style.gap = '14px';
    wrap.style.padding = '24px';
    wrap.style.boxSizing = 'border-box';

    const closeBtn = createFloatingCloseBtn();
    closeBtn.style.position = 'absolute';
    closeBtn.style.top = '12px';
    closeBtn.style.left = '12px';
    wrap.appendChild(closeBtn);

    wrap.appendChild(createSvgElement(SVG_SPINNER));
    const text = document.createElement('div');
    text.textContent = t('clipLoadingVideo');
    text.style.fontSize = '14px';
    text.style.color = 'rgba(255, 255, 255, 0.8)';
    wrap.appendChild(text);
    body.appendChild(wrap);
  };

  const renderErrorState = (): void => {
    body.replaceChildren();
    const wrap = document.createElement('div');
    wrap.style.position = 'relative';
    wrap.style.width = '400px';
    wrap.style.padding = '52px 24px 24px 24px';
    wrap.style.boxSizing = 'border-box';
    wrap.style.display = 'flex';
    wrap.style.flexDirection = 'column';
    wrap.style.alignItems = 'center';
    wrap.style.textAlign = 'center';
    wrap.style.gap = '14px';

    const closeBtn = createFloatingCloseBtn();
    closeBtn.style.position = 'absolute';
    closeBtn.style.top = '12px';
    closeBtn.style.left = '12px';
    wrap.appendChild(closeBtn);

    const msg = document.createElement('div');
    msg.textContent = t('clipLoadError');
    msg.style.fontSize = '14px';
    msg.style.lineHeight = '1.45';
    msg.style.color = 'rgba(255, 255, 255, 0.86)';
    wrap.appendChild(msg);

    const retryBtn = document.createElement('button');
    retryBtn.type = 'button';
    retryBtn.textContent = t('clipRetry');
    retryBtn.style.padding = '9px 18px';
    retryBtn.style.borderRadius = '8px';
    retryBtn.style.border = 'none';
    retryBtn.style.backgroundColor = '#fe2c55';
    retryBtn.style.color = '#ffffff';
    retryBtn.style.fontWeight = '700';
    retryBtn.style.fontSize = '13px';
    retryBtn.style.cursor = 'pointer';
    retryBtn.onclick = () => {
      void startLoad();
    };
    wrap.appendChild(retryBtn);
    body.appendChild(wrap);
  };

  const renderEditor = (loaded: LoadedClipVideo): void => {
    body.replaceChildren();
    loadedVideo = loaded;
    isPhotoOnlyPost = loaded.mediaType === 'photo' || loaded.sourceMode === 'photo';
    photoUrls = isPhotoOnlyPost ? [...(loaded.photoUrls ?? [])] : [];
    currentPhotoIndex = isPhotoOnlyPost
      ? Math.max(0, Math.min(Math.max(0, photoUrls.length - 1), loaded.initialPhotoIndex ?? 0))
      : 0;
    durationSec = loaded.durationSec > 0 ? loaded.durationSec : 10;
    startSec = 0;
    endSec = Math.round(durationSec * 10) / 10;
    frameTimeSec = 0;
    editorMode = isPhotoOnlyPost ? 'photo' : 'animated';
    isSettingsOpen = false;

    const mp4Available = Boolean(loaded.mp4Bytes);
    const webmAvailable = isWebmExportSupported();
    selectedFormat = mp4Available ? 'mp4' : webmAvailable ? 'webm' : 'gif';
    selectedFrameFormat = 'webp';
    selectedFrameResolution = null;
    includeAudio = loaded.hasAudio;
    selectedGifFps = 12;
    mp4ResizeSupported = false;
    activeCrop = null;
    draftCrop = null;
    segments = [];
    selectedSegmentIndex = null;
    isCropping = false;
    cropAspectMode = 'free';
    activePreset = 'none';

    selectedResolutionByFormat.mp4 = null;
    selectedResolutionByFormat.webm = null;
    selectedResolutionByFormat.gif = null;

    if (loaded.mp4Bytes) {
      void probeMp4ResizeSupport(loaded.mp4Bytes).then((supported) => {
        if (!closed && loadedVideo === loaded && supported) {
          mp4ResizeSupported = true;
          renderResolutionPill();
          updateCropButtonVisual();
          renderCropPreviewMask();
        }
      });
    }

    // 2-Column Desktop Studio container (fixed size — zero jumping on mixed-ratio carousels)
    const studio = document.createElement('div');
    studio.className = 'tt-clip-studio';

    const leftCol = document.createElement('div');
    leftCol.className = 'tt-clip-left-col';

    // Fixed-size media stage (object-fit: contain, never overlaps bottom controls)
    const stage = document.createElement('div');
    stageEl = stage;
    stage.style.position = 'relative';
    stage.style.flex = '1';
    stage.style.minHeight = '0';
    stage.style.width = '100%';
    stage.style.display = 'flex';
    stage.style.alignItems = 'center';
    stage.style.justifyContent = 'center';
    stage.style.padding = '16px';
    stage.style.boxSizing = 'border-box';
    stage.style.backgroundColor = '#1b1b1b';
    stage.style.overflow = 'hidden';

    // Match aspect ratio smoothly so portrait TikToks fill ~80vh tall with minimal black margins
    updateStageSizeForDimensions(loaded.width, loaded.height);

    if (isPhotoOnlyPost) {
      previewVideo = null;
      const imgEl = document.createElement('img');
      imgEl.alt = '';
      imgEl.draggable = false;
      imgEl.style.display = 'block';
      imgEl.style.width = '100%';
      imgEl.style.height = '100%';
      imgEl.style.objectFit = 'contain';
      imgEl.style.userSelect = 'none';
      imgEl.addEventListener('load', () => {
        if (closed || !loadedVideo) return;
        if (imgEl.naturalWidth > 0 && imgEl.naturalHeight > 0) {
          loadedVideo.width = imgEl.naturalWidth;
          loadedVideo.height = imgEl.naturalHeight;
          updateStageSizeForDimensions(imgEl.naturalWidth, imgEl.naturalHeight);
          renderResolutionPill();
          syncCropOverlayBounds();
        }
      });
      imgEl.addEventListener('click', () => {
        if (isSettingsOpen) {
          setSettingsOpen(false);
        }
      });
      if (loaded.objectUrl) {
        imgEl.src = loaded.objectUrl;
      } else if (photoUrls[currentPhotoIndex]) {
        imgEl.src = photoUrls[currentPhotoIndex];
      }
      previewImg = imgEl;
      stage.appendChild(imgEl);
    } else {
      previewImg = null;
      const videoEl = document.createElement('video');
      videoEl.playsInline = true;
      videoEl.preload = 'auto';
      videoEl.muted = false;
      videoEl.disablePictureInPicture = true;
      videoEl.setAttribute('disablepictureinpicture', '');
      videoEl.style.display = 'block';
      videoEl.style.width = '100%';
      videoEl.style.height = '100%';
      videoEl.style.objectFit = 'contain';
      videoEl.style.cursor = 'pointer';

      if (loaded.objectUrl) {
        videoEl.src = loaded.objectUrl;
      } else if (loaded.fallbackVideoEl?.currentSrc) {
        videoEl.src = loaded.fallbackVideoEl.currentSrc;
      }

      videoEl.addEventListener('loadedmetadata', () => {
        if (closed) return;
        if (loadedVideo && videoEl.videoWidth > 0 && videoEl.videoHeight > 0) {
          if (loadedVideo.width !== videoEl.videoWidth || loadedVideo.height !== videoEl.videoHeight) {
            loadedVideo.width = videoEl.videoWidth;
            loadedVideo.height = videoEl.videoHeight;
            renderResolutionPill();
            syncCropOverlayBounds();
          }
        }
        if (Number.isFinite(videoEl.duration) && videoEl.duration > 0) {
          const wasAtEnd = Math.abs(endSec - durationSec) < 0.25;
          durationSec = videoEl.duration;
          if (wasAtEnd || endSec > durationSec) {
            endSec = Math.round(durationSec * 10) / 10;
          }
          startSec = Math.min(startSec, Math.max(0, endSec - getMinClipGap()));
          updateRangeVisuals();
          updatePlayheadVisual(videoEl.currentTime);
        }
      });
      videoEl.addEventListener('play', () => {
        updatePlayButtonIcon();
        startPlayheadLoop();
      });
      videoEl.addEventListener('pause', () => {
        updatePlayButtonIcon();
        stopPlayheadLoop();
      });
      videoEl.addEventListener('timeupdate', () => {
        if (editorMode === 'animated' && videoEl.currentTime >= endSec && !videoEl.paused) {
          videoEl.currentTime = startSec;
        }
        updatePlayheadVisual(videoEl.currentTime);
      });
      videoEl.addEventListener('click', () => {
        if (isSettingsOpen) {
          setSettingsOpen(false);
          return;
        }
        if (!isCropping) {
          togglePreviewPlay();
        }
      });
      previewVideo = videoEl;
      stage.appendChild(videoEl);
    }

    // ── Passive crop preview mask (visible in normal mode only when a crop is applied) ──
    cropPreviewLayerEl = document.createElement('div');
    cropPreviewLayerEl.className = 'tt-clip-crop-preview-layer';
    cropPreviewLayerEl.dataset.ttClipCropPreview = 'true';
    cropPreviewLayerEl.style.display = 'none';
    cropPreviewBoxEl = document.createElement('div');
    cropPreviewBoxEl.className = 'tt-clip-crop-preview-box';
    cropPreviewLayerEl.appendChild(cropPreviewBoxEl);
    stage.appendChild(cropPreviewLayerEl);

    // ── Interactive spatial crop overlay (shown while UI is hidden in Crop Mode) ──
    cropLayerEl = document.createElement('div');
    cropLayerEl.className = 'tt-clip-crop-layer';
    cropLayerEl.dataset.ttClipCropLayer = 'true';
    cropLayerEl.style.display = 'none';
    cropLayerEl.addEventListener('pointerdown', (e: PointerEvent) => {
      if (e.target === cropLayerEl) {
        startCropDrag('draw', e);
      }
    });

    cropBoxEl = document.createElement('div');
    cropBoxEl.className = 'tt-clip-crop-box';
    cropBoxEl.dataset.ttClipCropBox = 'true';
    cropBoxEl.dataset.dragging = 'false';
    cropBoxEl.addEventListener('pointerdown', (e: PointerEvent) => {
      if (e.target === cropBoxEl) {
        startCropDrag('move', e);
      }
    });

    // Subtle 3x3 rule-of-thirds grid inside the crop rectangle
    const cropGrid = document.createElement('div');
    cropGrid.className = 'tt-clip-crop-grid';
    for (const pos of ['33.333%', '66.666%']) {
      const vLine = document.createElement('div');
      vLine.className = 'tt-clip-crop-grid-line';
      vLine.style.left = pos;
      vLine.style.top = '0';
      vLine.style.bottom = '0';
      vLine.style.width = '1px';
      cropGrid.appendChild(vLine);

      const hLine = document.createElement('div');
      hLine.className = 'tt-clip-crop-grid-line';
      hLine.style.top = pos;
      hLine.style.left = '0';
      hLine.style.right = '0';
      hLine.style.height = '1px';
      cropGrid.appendChild(hLine);
    }
    cropBoxEl.appendChild(cropGrid);

    const cropHandles: Array<{ dir: CropDragMode; corner: boolean }> = [
      { dir: 'nw', corner: true },
      { dir: 'ne', corner: true },
      { dir: 'sw', corner: true },
      { dir: 'se', corner: true },
      { dir: 'n', corner: false },
      { dir: 's', corner: false },
      { dir: 'w', corner: false },
      { dir: 'e', corner: false },
    ];
    for (const hDef of cropHandles) {
      const handleEl = document.createElement('div');
      handleEl.className = hDef.corner
        ? 'tt-clip-crop-handle tt-clip-crop-handle-corner'
        : 'tt-clip-crop-handle';
      handleEl.dataset.cropHandle = hDef.dir;
      if (hDef.corner) {
        handleEl.appendChild(createSvgElement(SVG_CROP_CORNER));
      }
      handleEl.addEventListener('pointerdown', (e: PointerEvent) => {
        startCropDrag(hDef.dir, e);
      });
      cropBoxEl.appendChild(handleEl);
    }

    cropLayerEl.appendChild(cropBoxEl);
    stage.appendChild(cropLayerEl);

    // ── Minimalist Crop Mode HUD (fades out while drawing/resizing):
    //    Top-left: Chevron-left cancel | Top-right: circular [1:1] | Bottom-right: circular [✓] ──
    cropHudEl = document.createElement('div');
    cropHudEl.className = 'tt-clip-crop-hud';
    cropHudEl.dataset.ttClipCropHud = 'true';
    cropHudEl.dataset.hidden = 'false';
    cropHudEl.style.display = 'none';

    const cropCancelBtn = document.createElement('button');
    cropCancelBtn.type = 'button';
    cropCancelBtn.className = 'tt-clip-crop-back-btn';
    cropCancelBtn.dataset.ttClipCropCancel = 'true';
    cropCancelBtn.title = t('cancel');
    cropCancelBtn.setAttribute('aria-label', t('cancel'));
    const backChevronSvg = createSvgElement(SVG_CHEVRON_LEFT);
    backChevronSvg.setAttribute('width', '20');
    backChevronSvg.setAttribute('height', '20');
    backChevronSvg.style.marginLeft = '-1px';
    cropCancelBtn.appendChild(backChevronSvg);
    cropCancelBtn.onclick = () => {
      exitCropMode(false);
    };

    const createCropAspectBtn = (mode: Exclude<CropAspectMode, 'free'>): HTMLButtonElement => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'tt-clip-crop-ratio-btn';
      btn.dataset.cropAspect = mode;
      btn.dataset.active = 'false';
      btn.setAttribute('aria-pressed', 'false');
      btn.title = mode;
      btn.textContent = mode;
      btn.onclick = () => {
        if (cropAspectMode === mode && draftCrop) {
          cropAspectMode = 'free';
        } else {
          cropAspectMode = mode;
          const ar = getAspectRatioValue(mode);
          if (ar !== null) {
            const b = getRenderedVideoBounds();
            draftCrop = fitAspectInsideVideo(ar, b.videoW, b.videoH);
            syncCropDraftUI();
          }
        }
        if (cropAspectMode !== '1:1') {
          activePreset = 'none';
        }
        updateCropAspectButtons();
        updatePresetAndMetaUI();
      };
      return btn;
    };

    cropSquareBtn = createCropAspectBtn('1:1');

    cropClearBtn = document.createElement('button');
    cropClearBtn.type = 'button';
    cropClearBtn.className = 'tt-clip-crop-ratio-btn';
    cropClearBtn.dataset.ttClipCropClear = 'true';
    cropClearBtn.title = t('clipResetSegments');
    cropClearBtn.setAttribute('aria-label', t('clipResetSegments'));
    setElementSvg(
      cropClearBtn,
      `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/></svg>`
    );
    cropClearBtn.onclick = () => {
      exitCropMode(false, true);
    };

    const cropTopRight = document.createElement('div');
    cropTopRight.className = 'tt-clip-crop-top-right';
    cropTopRight.appendChild(cropSquareBtn);
    cropTopRight.appendChild(cropClearBtn);

    cropDoneBtnEl = document.createElement('button');
    cropDoneBtnEl.type = 'button';
    cropDoneBtnEl.className = 'tt-clip-crop-done-btn';
    cropDoneBtnEl.dataset.ttClipCropDone = 'true';
    cropDoneBtnEl.title = t('clipCropDone');
    cropDoneBtnEl.setAttribute('aria-label', t('clipCropDone'));
    const doneCheckSvg = createSvgElement(getCheckmarkSvg(18, 2.8));
    doneCheckSvg.setAttribute('stroke', '#ffffff');
    cropDoneBtnEl.appendChild(doneCheckSvg);
    cropDoneBtnEl.onclick = () => {
      exitCropMode(true);
    };

    cropHudEl.appendChild(cropCancelBtn);
    cropHudEl.appendChild(cropTopRight);
    cropHudEl.appendChild(cropDoneBtnEl);
    stage.appendChild(cropHudEl);

    // Close settings popover when clicking anywhere outside it inside the stage
    stage.addEventListener('pointerdown', (e: PointerEvent) => {
      if (isSettingsOpen && settingsWrapEl && !settingsWrapEl.contains(e.target as Node)) {
        setSettingsOpen(false);
      }
    });

    // ── Right Sidebar Panel (2-Column Studio) ──
    topOverlayEl = null;
    settingsWrapEl = null;
    settingsPillBtn = null;
    settingsPillLabelEl = null;
    settingsPillMuteEl = null;
    settingsPopoverEl = null;

    const rightCol = document.createElement('div');
    rightCol.className = 'tt-clip-right-col';
    rightCol.dataset.ttClipSidebar = 'true';

    const sidebarHeader = document.createElement('div');
    sidebarHeader.className = 'tt-clip-sidebar-header';
    const sidebarTitle = document.createElement('span');
    sidebarTitle.className = 'tt-clip-sidebar-title';
    sidebarTitle.textContent = 'Sticker';
    const closeBtn = createFloatingCloseBtn();
    sidebarHeader.appendChild(sidebarTitle);
    sidebarHeader.appendChild(closeBtn);
    rightCol.appendChild(sidebarHeader);

    // Animated | Photo mode switch (hidden for photo-only posts)
    const modeSwitch = document.createElement('div');
    modeSwitchEl = modeSwitch;
    modeSwitch.className = 'tt-clip-mode-tabs';
    modeSwitch.dataset.ttClipModeSwitch = 'true';

    modeBtns = {};
    const modeDefs: Array<{ id: EditorMode; label: string }> = [
      { id: 'animated', label: t('clipModeAnimated') },
      { id: 'photo', label: t('clipModePhoto') },
    ];
    for (const mDef of modeDefs) {
      const mBtn = document.createElement('button');
      mBtn.type = 'button';
      mBtn.className = 'tt-clip-mode-tab';
      mBtn.dataset.editorMode = mDef.id;
      mBtn.textContent = mDef.label;
      mBtn.onclick = () => {
        if (isExporting || editorMode === mDef.id) return;
        clearStatusBanner();
        editorMode = mDef.id;
        if (editorMode === 'photo') {
          if (previewVideo && !previewVideo.paused) {
            previewVideo.pause();
            updatePlayButtonIcon();
          }
          frameTimeSec = clampNum(previewVideo?.currentTime ?? startSec, 0, durationSec);
        }
        if (activePreset !== 'none') {
          const srcW = loadedVideo?.width ?? 0;
          const srcH = loadedVideo?.height ?? 0;
          const minDim = Math.min(srcW, srcH);
          const sizePx = activePreset === 'discord' ? 320 : 512;
          const targetRes = minDim > sizePx ? sizePx : null;
          if (editorMode === 'photo') {
            selectedFrameFormat = activePreset === 'discord' ? 'png' : 'webp';
            selectedFrameResolution = targetRes;
          } else {
            selectedFormat =
              activePreset === 'discord' ? 'gif' : webmAvailable ? 'webm' : 'gif';
            selectedResolutionByFormat[selectedFormat] = targetRes;
          }
        }
        updateFormatAndAudioUI();
      };
      modeBtns[mDef.id] = mBtn;
      modeSwitch.appendChild(mBtn);
    }
    rightCol.appendChild(modeSwitch);

    // 1-click Platform Sticker Presets (WhatsApp / Telegram / Discord)
    const presetSection = document.createElement('div');
    presetSection.style.display = 'flex';
    presetSection.style.flexDirection = 'column';
    presetSection.style.gap = '6px';
    const presetHeader = document.createElement('div');
    presetHeader.className = 'tt-clip-preset-header';
    const presetLabel = document.createElement('span');
    presetLabel.className = 'tt-clip-popover-label';
    presetLabel.textContent = t('clipSettingsPreset');
    presetDimsEl = document.createElement('span');
    presetDimsEl.className = 'tt-clip-preset-dims';
    presetHeader.appendChild(presetLabel);
    presetHeader.appendChild(presetDimsEl);
    presetSection.appendChild(presetHeader);

    const presetGrid = document.createElement('div');
    presetGrid.className = 'tt-clip-preset-grid';
    presetBtns = {};
    const presetDefs: Array<{
      id: Exclude<StickerPreset, 'none'>;
      title: string;
      svg: string;
      sizePx: 512 | 320;
      photoFmt: FrameOutputFormat;
      animFmt: ClipOutputFormat;
    }> = [
      {
        id: 'whatsapp',
        title: 'WhatsApp (512×512)',
        svg: SVG_PRESET_WHATSAPP,
        sizePx: 512,
        photoFmt: 'webp',
        animFmt: webmAvailable ? 'webm' : 'gif',
      },
      {
        id: 'telegram',
        title: 'Telegram (512×512)',
        svg: SVG_PRESET_TELEGRAM,
        sizePx: 512,
        photoFmt: 'webp',
        animFmt: webmAvailable ? 'webm' : 'gif',
      },
      {
        id: 'discord',
        title: 'Discord (320×320)',
        svg: SVG_PRESET_DISCORD,
        sizePx: 320,
        photoFmt: 'png',
        animFmt: 'gif',
      },
    ];

    for (const pDef of presetDefs) {
      const pBtn = document.createElement('button');
      pBtn.type = 'button';
      pBtn.className = 'tt-clip-preset-btn';
      pBtn.dataset.preset = pDef.id;
      pBtn.dataset.active = 'false';
      pBtn.title = pDef.title;
      pBtn.setAttribute('aria-label', pDef.title);
      pBtn.setAttribute('aria-pressed', 'false');
      pBtn.appendChild(createSvgElement(pDef.svg));
      pBtn.onclick = () => {
        if (isExporting) return;
        clearStatusBanner();
        if (activePreset === pDef.id) {
          activePreset = 'none';
          activeCrop = null;
          draftCrop = null;
          cropAspectMode = 'free';
          if (editorMode === 'photo') {
            selectedFrameResolution = null;
          } else {
            selectedResolutionByFormat[selectedFormat] = null;
          }
        } else {
          activePreset = pDef.id;
          cropAspectMode = '1:1';
          const b = getRenderedVideoBounds();
          const squareCrop = normalizeCropRect(fitAspectInsideVideo(1, b.videoW, b.videoH));
          activeCrop = squareCrop;
          draftCrop = squareCrop ? { ...squareCrop } : null;
          const minDim = Math.min(b.videoW, b.videoH);
          const targetRes = minDim > pDef.sizePx ? pDef.sizePx : null;
          if (editorMode === 'photo') {
            selectedFrameFormat = pDef.photoFmt;
            selectedFrameResolution = targetRes;
          } else {
            selectedFormat = pDef.animFmt;
            selectedResolutionByFormat[selectedFormat] = targetRes;
          }
        }
        if (isCropping) {
          syncCropDraftUI();
          updateCropAspectButtons();
        }
        updateFormatAndAudioUI();
        renderCropPreviewMask();
      };
      presetBtns[pDef.id] = pBtn;
      presetGrid.appendChild(pBtn);
    }
    presetSection.appendChild(presetGrid);
    rightCol.appendChild(presetSection);

    // Framing selector (Fill vs Fit) for 1:1 presets (WhatsApp / Discord)
    const framingSection = document.createElement('div');
    framingSection.className = 'tt-clip-popover-section';
    framingSection.style.display = 'none';
    framingSectionEl = framingSection;
    const framingLabel = document.createElement('span');
    framingLabel.className = 'tt-clip-popover-label';
    framingLabel.textContent = 'Framing';
    framingSection.appendChild(framingLabel);

    const framingGrid = document.createElement('div');
    framingGrid.className = 'tt-clip-popover-grid';
    framingBtns = {};
    for (const fDef of [
      { id: 'fill' as const, label: 'Fill' },
      { id: 'fit' as const, label: 'Fit' },
    ]) {
      const fBtn = document.createElement('button');
      fBtn.type = 'button';
      fBtn.className = 'tt-clip-format-btn';
      fBtn.textContent = fDef.label;
      fBtn.dataset.selected = presetFraming === fDef.id ? 'true' : 'false';
      fBtn.onclick = () => {
        if (isExporting || presetFraming === fDef.id) return;
        presetFraming = fDef.id;
        if (fDef.id === 'fill') {
          cropAspectMode = '1:1';
          const b = getRenderedVideoBounds();
          const squareCrop = normalizeCropRect(fitAspectInsideVideo(1, b.videoW, b.videoH));
          activeCrop = squareCrop;
          draftCrop = squareCrop ? { ...squareCrop } : null;
        } else {
          cropAspectMode = 'free';
          activeCrop = null;
          draftCrop = null;
        }
        if (isCropping) {
          syncCropDraftUI();
          updateCropAspectButtons();
        }
        updateFormatAndAudioUI();
        renderCropPreviewMask();
      };
      framingBtns[fDef.id] = fBtn;
      framingGrid.appendChild(fBtn);
    }
    framingSection.appendChild(framingGrid);
    rightCol.appendChild(framingSection);

    // Animated-mode popover controls (Format + Audio/FPS)
    animSettingsWrapEl = document.createElement('div');
    animSettingsWrapEl.style.display = 'flex';
    animSettingsWrapEl.style.flexDirection = 'column';
    animSettingsWrapEl.style.gap = '9px';

    const animFmtSection = document.createElement('div');
    animFmtSection.className = 'tt-clip-popover-section';
    const animFmtLabel = document.createElement('span');
    animFmtLabel.className = 'tt-clip-popover-label';
    animFmtLabel.textContent = t('clipSettingsFormat');
    animFmtSection.appendChild(animFmtLabel);

    const formatGroup = document.createElement('div');
    formatGroup.className = 'tt-clip-popover-grid';

    formatBtns = {};
    const formatDefs: Array<{ id: ClipOutputFormat; label: string; available: boolean }> = [
      { id: 'mp4', label: t('formatMp4'), available: mp4Available },
      { id: 'webm', label: t('formatWebm'), available: webmAvailable },
      { id: 'gif', label: t('formatGif'), available: true },
    ];

    for (const def of formatDefs) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'tt-clip-format-btn';
      btn.dataset.format = def.id;
      btn.textContent = def.label;
      if (!def.available) {
        btn.disabled = true;
        btn.dataset.unavailable = 'true';
        btn.title = t('clipFormatUnavailable');
      }
      btn.onclick = () => {
        if (isExporting || !def.available) return;
        selectedFormat = def.id;
        activePreset = 'none';
        clearStatusBanner();
        updateFormatAndAudioUI();
      };
      formatBtns[def.id] = btn;
      formatGroup.appendChild(btn);
    }
    animFmtSection.appendChild(formatGroup);
    animSettingsWrapEl.appendChild(animFmtSection);

    // Audio toggle row (only shown for MP4/WebM when video has audio)
    audioPillEl = document.createElement('div');
    audioPillEl.className = 'tt-clip-popover-row';

    const audioLabel = document.createElement('span');
    audioLabel.textContent = t('clipIncludeAudio');
    audioLabel.style.fontSize = '12px';
    audioLabel.style.fontWeight = '600';
    audioLabel.style.color = 'rgba(255, 255, 255, 0.86)';
    audioLabel.style.whiteSpace = 'nowrap';

    audioSwitch = document.createElement('button');
    audioSwitch.type = 'button';
    audioSwitch.className = 'tt-clip-switch';
    audioSwitch.setAttribute('role', 'switch');
    audioSwitch.setAttribute('aria-label', t('clipIncludeAudio'));
    const knob = document.createElement('span');
    knob.className = 'tt-clip-switch-knob';
    audioSwitch.appendChild(knob);
    audioSwitch.onclick = () => {
      if (isExporting || audioSwitch?.disabled) return;
      includeAudio = !includeAudio;
      clearStatusBanner();
      updateFormatAndAudioUI();
    };

    audioPillEl.appendChild(audioLabel);
    audioPillEl.appendChild(audioSwitch);
    animSettingsWrapEl.appendChild(audioPillEl);

    // FPS selector section (shown when GIF is selected)
    fpsPillEl = document.createElement('div');
    fpsPillEl.className = 'tt-clip-popover-section';
    fpsPillEl.style.display = 'none';

    const fpsLabel = document.createElement('span');
    fpsLabel.className = 'tt-clip-popover-label';
    fpsLabel.textContent = t('clipFpsLabel');
    fpsPillEl.appendChild(fpsLabel);

    const fpsGrid = document.createElement('div');
    fpsGrid.className = 'tt-clip-popover-grid';

    fpsBtns = new Map();
    for (const fpsVal of [15, 12, 8]) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'tt-clip-sub-pill-btn';
      btn.dataset.gifFps = String(fpsVal);
      btn.textContent = String(fpsVal);
      btn.onclick = () => {
        if (isExporting) return;
        selectedGifFps = fpsVal;
        clearStatusBanner();
        updateFormatAndAudioUI();
      };
      fpsBtns.set(fpsVal, btn);
      fpsGrid.appendChild(btn);
    }
    fpsPillEl.appendChild(fpsGrid);
    animSettingsWrapEl.appendChild(fpsPillEl);
    rightCol.appendChild(animSettingsWrapEl);

    // Photo-mode controls (WebP | PNG | JPG)
    photoSettingsWrapEl = document.createElement('div');
    photoSettingsWrapEl.className = 'tt-clip-popover-section';
    photoSettingsWrapEl.style.display = 'none';

    const photoFmtLabel = document.createElement('span');
    photoFmtLabel.className = 'tt-clip-popover-label';
    photoFmtLabel.textContent = t('clipSettingsFormat');
    photoSettingsWrapEl.appendChild(photoFmtLabel);

    const photoFmtGrid = document.createElement('div');
    photoFmtGrid.className = 'tt-clip-popover-grid';

    frameFormatBtns = {};
    const frameFmtDefs: Array<{ id: FrameOutputFormat; label: string }> = [
      { id: 'webp', label: t('formatWebp') },
      { id: 'png', label: t('formatPng') },
      { id: 'jpg', label: t('formatJpg') },
    ];
    for (const def of frameFmtDefs) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'tt-clip-format-btn';
      btn.dataset.frameFormat = def.id;
      btn.textContent = def.label;
      btn.onclick = () => {
        if (isExporting) return;
        selectedFrameFormat = def.id;
        activePreset = 'none';
        clearStatusBanner();
        updateFormatAndAudioUI();
      };
      frameFormatBtns[def.id] = btn;
      photoFmtGrid.appendChild(btn);
    }
    photoSettingsWrapEl.appendChild(photoFmtGrid);
    rightCol.appendChild(photoSettingsWrapEl);

    // Shared Resolution section (adapts dynamically to active mode, format & crop)
    resolutionSectionEl = document.createElement('div');
    resolutionSectionEl.className = 'tt-clip-popover-section';
    const resLabel = document.createElement('span');
    resLabel.className = 'tt-clip-popover-label';
    resLabel.textContent = t('clipSettingsResolution');
    resolutionSectionEl.appendChild(resLabel);

    resolutionPillEl = document.createElement('div');
    resolutionPillEl.className = 'tt-clip-popover-grid';
    resolutionPillEl.dataset.ttClipResolutionGroup = 'true';
    resolutionSectionEl.appendChild(resolutionPillEl);
    rightCol.appendChild(resolutionSectionEl);

    // ── Bottom Transport Bar (sits cleanly below stage in leftCol — never covers media) ──
    const bottomOverlay = document.createElement('div');
    bottomOverlayEl = bottomOverlay;
    bottomOverlay.dataset.ttClipBottomOverlay = 'true';
    bottomOverlay.style.position = 'relative';
    bottomOverlay.style.padding = '10px 16px 12px 16px';
    bottomOverlay.style.backgroundColor = '#111114';
    bottomOverlay.style.borderTop = 'none';
    bottomOverlay.style.backgroundColor = '#1b1b1b';
    bottomOverlay.style.display = 'flex';
    bottomOverlay.style.flexDirection = 'column';
    bottomOverlay.style.gap = '8px';
    bottomOverlay.style.flexShrink = '0';

    // Floating status toast pill (success / error)
    const statusRow = document.createElement('div');
    statusRow.style.display = 'flex';
    statusRow.style.justifyContent = 'center';

    statusBannerEl = document.createElement('div');
    statusBannerEl.style.display = 'none';
    statusBannerEl.style.alignItems = 'center';
    statusBannerEl.style.gap = '6px';
    statusBannerEl.style.padding = '5px 11px';
    statusBannerEl.style.borderRadius = '8px';
    statusBannerEl.style.border = '1px solid rgba(255, 255, 255, 0.12)';
    statusBannerEl.style.fontSize = '12px';
    statusBannerEl.style.fontWeight = '600';
    statusBannerEl.style.backdropFilter = 'blur(10px)';
    statusBannerEl.style.pointerEvents = 'none';
    statusRow.appendChild(statusBannerEl);

    // Inline export progress strip (replaces Save button in right sidebar while exporting)
    progressContainer = document.createElement('div');
    progressContainer.style.display = 'none';
    progressContainer.style.flexDirection = 'column';
    progressContainer.style.justifyContent = 'center';
    progressContainer.style.gap = '6px';
    progressContainer.style.minHeight = '46px';
    progressContainer.style.padding = '8px 11px';
    progressContainer.style.boxSizing = 'border-box';
    progressContainer.style.borderRadius = '11px';
    progressContainer.style.backgroundColor = 'rgba(255, 255, 255, 0.06)';
    progressContainer.style.border = '1px solid rgba(255, 255, 255, 0.1)';

    const progressHeader = document.createElement('div');
    progressHeader.style.display = 'flex';
    progressHeader.style.alignItems = 'center';
    progressHeader.style.justifyContent = 'space-between';
    progressHeader.style.gap = '8px';

    progressTextEl = document.createElement('span');
    progressTextEl.style.fontSize = '12px';
    progressTextEl.style.color = 'rgba(255, 255, 255, 0.9)';

    const cancelExportBtn = document.createElement('button');
    cancelExportBtn.type = 'button';
    cancelExportBtn.textContent = t('cancel');
    cancelExportBtn.style.background = 'transparent';
    cancelExportBtn.style.border = 'none';
    cancelExportBtn.style.color = '#fe2c55';
    cancelExportBtn.style.fontSize = '12px';
    cancelExportBtn.style.fontWeight = '700';
    cancelExportBtn.style.cursor = 'pointer';
    cancelExportBtn.style.padding = '0';
    cancelExportBtn.onclick = () => {
      exportCancelled = true;
    };

    progressHeader.appendChild(progressTextEl);
    progressHeader.appendChild(cancelExportBtn);

    const progressTrack = document.createElement('div');
    progressTrack.style.height = '4px';
    progressTrack.style.borderRadius = '999px';
    progressTrack.style.backgroundColor = 'rgba(255, 255, 255, 0.16)';
    progressTrack.style.overflow = 'hidden';

    progressBarFill = document.createElement('div');
    progressBarFill.style.height = '100%';
    progressBarFill.style.width = '0%';
    progressBarFill.style.backgroundColor = '#fe2c55';
    progressBarFill.style.borderRadius = '999px';
    progressBarFill.style.transition = 'width 0.12s ease';

    progressTrack.appendChild(progressBarFill);
    progressContainer.appendChild(progressHeader);
    progressContainer.appendChild(progressTrack);

    // Minimalist flat timeline scrubber
    timelineTrack = document.createElement('div');
    timelineTrack.className = 'tt-clip-timeline-track';

    const rail = document.createElement('div');
    rail.className = 'tt-clip-timeline-rail';
    selectionBar = document.createElement('div');
    selectionBar.className = 'tt-clip-timeline-selection';
    playheadEl = document.createElement('div');
    playheadEl.className = 'tt-clip-timeline-playhead';

    const createHandle = (which: 'start' | 'end'): HTMLDivElement => {
      const h = document.createElement('div');
      h.className = 'tt-clip-timeline-handle';
      h.dataset.handle = which;
      h.setAttribute('role', 'slider');
      h.setAttribute('tabindex', '0');
      h.setAttribute('aria-label', which === 'start' ? t('clipStartLabel') : t('clipEndLabel'));
      h.setAttribute('aria-valuemin', '0');
      h.setAttribute('aria-valuemax', durationSec.toFixed(1));

      h.addEventListener('pointerdown', (e: PointerEvent) => {
        if (isExporting) return;
        e.preventDefault();
        e.stopPropagation();
        draggingHandle = which;
        h.dataset.dragging = 'true';
        if (previewVideo && !previewVideo.paused) {
          previewVideo.pause();
          updatePlayButtonIcon();
        }
        window.addEventListener('pointermove', onPointerMove);
        window.addEventListener('pointerup', onPointerUp);
      });

      h.addEventListener('keydown', (e: KeyboardEvent) => {
        if (isExporting) return;
        const step = e.shiftKey ? 1 : 0.1;
        if (e.key === 'ArrowLeft') {
          e.preventDefault();
          e.stopPropagation();
          applyHandleTime(which, (which === 'start' ? startSec : endSec) - step);
        } else if (e.key === 'ArrowRight') {
          e.preventDefault();
          e.stopPropagation();
          applyHandleTime(which, (which === 'start' ? startSec : endSec) + step);
        }
      });

      return h;
    };

    startHandle = createHandle('start');
    endHandle = createHandle('end');

    timelineTrack.addEventListener('pointerdown', (e: PointerEvent) => {
      if (isExporting || e.target === startHandle || e.target === endHandle) return;
      const clickedSec = clientXToTime(e.clientX);
      if (clickedSec < startSec) {
        applyHandleTime('start', clickedSec);
      } else if (clickedSec > endSec) {
        applyHandleTime('end', clickedSec);
      } else if (previewVideo) {
        previewVideo.currentTime = clickedSec;
        updatePlayheadVisual(clickedSec);
      }
    });

    segmentsBarEl = document.createElement('div');
    segmentsBarEl.className = 'tt-clip-segments-bar';
    segmentsBarEl.dataset.ttClipSegmentsBar = 'true';
    bottomOverlay.appendChild(segmentsBarEl);

    segmentsLayerEl = document.createElement('div');
    segmentsLayerEl.className = 'tt-clip-segments-layer';

    timelineTrack.appendChild(rail);
    timelineTrack.appendChild(selectionBar);
    timelineTrack.appendChild(segmentsLayerEl);
    timelineTrack.appendChild(playheadEl);
    timelineTrack.appendChild(startHandle);
    timelineTrack.appendChild(endHandle);
    bottomOverlay.appendChild(timelineTrack);

    // Single-frame scrubber (shown in Photo mode)
    frameTrack = document.createElement('div');
    frameTrack.className = 'tt-clip-timeline-track';
    frameTrack.dataset.ttClipFrameTrack = 'true';
    frameTrack.style.display = 'none';

    const frameRail = document.createElement('div');
    frameRail.className = 'tt-clip-timeline-rail';

    frameFillEl = document.createElement('div');
    frameFillEl.className = 'tt-clip-timeline-selection';
    frameFillEl.style.left = '0%';
    frameFillEl.style.width = '0%';

    frameHandle = document.createElement('div');
    frameHandle.className = 'tt-clip-frame-handle';
    frameHandle.dataset.handle = 'frame';
    frameHandle.setAttribute('role', 'slider');
    frameHandle.setAttribute('tabindex', '0');
    frameHandle.setAttribute('aria-label', t('clipModePhoto'));
    frameHandle.setAttribute('aria-valuemin', '0');
    frameHandle.setAttribute('aria-valuemax', durationSec.toFixed(1));

    frameHandle.addEventListener('pointerdown', (e: PointerEvent) => {
      if (isExporting) return;
      e.preventDefault();
      e.stopPropagation();
      draggingHandle = 'frame';
      frameHandle!.dataset.dragging = 'true';
      if (previewVideo && !previewVideo.paused) {
        previewVideo.pause();
        updatePlayButtonIcon();
      }
      window.addEventListener('pointermove', onPointerMove);
      window.addEventListener('pointerup', onPointerUp);
    });

    frameHandle.addEventListener('keydown', (e: KeyboardEvent) => {
      if (isExporting) return;
      const step = e.shiftKey ? 1 : 0.1;
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        e.stopPropagation();
        applyHandleTime('frame', frameTimeSec - step);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        e.stopPropagation();
        applyHandleTime('frame', frameTimeSec + step);
      }
    });

    frameTrack.addEventListener('pointerdown', (e: PointerEvent) => {
      if (isExporting || e.target === frameHandle) return;
      if (previewVideo && !previewVideo.paused) {
        previewVideo.pause();
        updatePlayButtonIcon();
      }
      applyHandleTime('frame', clientXToTime(e.clientX));
      draggingHandle = 'frame';
      if (frameHandle) frameHandle.dataset.dragging = 'true';
      window.addEventListener('pointermove', onPointerMove);
      window.addEventListener('pointerup', onPointerUp);
    });

    frameTrack.appendChild(frameRail);
    frameTrack.appendChild(frameFillEl);
    frameTrack.appendChild(frameHandle);
    bottomOverlay.appendChild(frameTrack);

    // Single inline transport bar: [Play] [Mute] [Timeline / Frame Scrubber] [0:02] [Carousel]
    const bottomControls = document.createElement('div');
    bottomControls.style.display = 'flex';
    bottomControls.style.alignItems = 'center';
    bottomControls.style.gap = '8px';
    bottomControls.style.width = '100%';

    const leftControls = document.createElement('div');
    leftControls.style.display = 'inline-flex';
    leftControls.style.alignItems = 'center';
    leftControls.style.gap = '2px';
    leftControls.style.flexShrink = '0';

    prevFrameBtn = document.createElement('button');
    prevFrameBtn.type = 'button';
    prevFrameBtn.className = 'tt-clip-ctrl-icon-btn';
    prevFrameBtn.dataset.ttClipPrevFrame = 'true';
    prevFrameBtn.title = 'Previous frame (←)';
    prevFrameBtn.setAttribute('aria-label', 'Previous frame');
    setElementSvg(prevFrameBtn, SVG_STEP_BACK);
    prevFrameBtn.onclick = () => stepFrame(-1);

    playBtn = document.createElement('button');
    playBtn.type = 'button';
    playBtn.className = 'tt-clip-ctrl-icon-btn';
    playBtn.title = t('clipPlayPause');
    playBtn.setAttribute('aria-label', t('clipPlayPause'));
    setElementSvg(playBtn, SVG_PLAY);
    playBtn.onclick = togglePreviewPlay;

    nextFrameBtn = document.createElement('button');
    nextFrameBtn.type = 'button';
    nextFrameBtn.className = 'tt-clip-ctrl-icon-btn';
    nextFrameBtn.dataset.ttClipNextFrame = 'true';
    nextFrameBtn.title = 'Next frame (→)';
    nextFrameBtn.setAttribute('aria-label', 'Next frame');
    setElementSvg(nextFrameBtn, SVG_STEP_FORWARD);
    nextFrameBtn.onclick = () => stepFrame(1);

    mutePreviewBtn = document.createElement('button');
    mutePreviewBtn.type = 'button';
    mutePreviewBtn.className = 'tt-clip-ctrl-icon-btn';
    mutePreviewBtn.title = t('clipMutePreview');
    mutePreviewBtn.setAttribute('aria-label', t('clipMutePreview'));
    setElementSvg(mutePreviewBtn, SVG_VOLUME_ON);
    mutePreviewBtn.onclick = () => {
      if (!previewVideo) return;
      previewVideo.muted = !previewVideo.muted;
      updateMutePreviewIcon();
    };

    const timeWrap = document.createElement('div');
    timeWrapEl = timeWrap;
    timeWrap.style.display = 'inline-flex';
    timeWrap.style.alignItems = 'center';
    timeWrap.style.gap = '5px';
    timeWrap.style.marginLeft = '4px';
    timeWrap.style.fontVariantNumeric = 'tabular-nums';
    timeWrap.style.whiteSpace = 'nowrap';

    rangeReadoutEl = document.createElement('span');
    rangeReadoutEl.style.fontSize = '12px';
    rangeReadoutEl.style.fontWeight = '500';
    rangeReadoutEl.style.color = 'rgba(255, 255, 255, 0.82)';

    durationReadoutEl = document.createElement('span');
    durationReadoutEl.style.fontSize = '12px';
    durationReadoutEl.style.fontWeight = '500';
    durationReadoutEl.style.color = 'rgba(255, 255, 255, 0.48)';

    timeWrap.appendChild(rangeReadoutEl);
    timeWrap.appendChild(durationReadoutEl);

    // Compact carousel navigator (only visible for multi-photo TikTok carousel posts)
    carouselNavEl = document.createElement('div');
    carouselNavEl.dataset.ttClipCarouselNav = 'true';
    carouselNavEl.style.display = 'none';
    carouselNavEl.style.alignItems = 'center';
    carouselNavEl.style.gap = '4px';

    carouselPrevBtn = document.createElement('button');
    carouselPrevBtn.type = 'button';
    carouselPrevBtn.className = 'tt-clip-ctrl-icon-btn';
    carouselPrevBtn.dataset.ttClipCarouselPrev = 'true';
    const prevSvg = createSvgElement(SVG_CHEVRON_LEFT);
    prevSvg.setAttribute('width', '16');
    prevSvg.setAttribute('height', '16');
    carouselPrevBtn.appendChild(prevSvg);
    carouselPrevBtn.onclick = () => {
      void switchCarouselPhoto(currentPhotoIndex - 1);
    };

    carouselCounterEl = document.createElement('span');
    carouselCounterEl.style.fontSize = '12px';
    carouselCounterEl.style.fontWeight = '600';
    carouselCounterEl.style.fontVariantNumeric = 'tabular-nums';
    carouselCounterEl.style.color = 'rgba(255, 255, 255, 0.86)';
    carouselCounterEl.style.minWidth = '34px';
    carouselCounterEl.style.textAlign = 'center';

    carouselNextBtn = document.createElement('button');
    carouselNextBtn.type = 'button';
    carouselNextBtn.className = 'tt-clip-ctrl-icon-btn';
    carouselNextBtn.dataset.ttClipCarouselNext = 'true';
    const nextSvg = createSvgElement(SVG_CHEVRON_RIGHT);
    nextSvg.setAttribute('width', '16');
    nextSvg.setAttribute('height', '16');
    carouselNextBtn.appendChild(nextSvg);
    carouselNextBtn.onclick = () => {
      void switchCarouselPhoto(currentPhotoIndex + 1);
    };

    carouselNavEl.appendChild(carouselPrevBtn);
    carouselNavEl.appendChild(carouselCounterEl);
    carouselNavEl.appendChild(carouselNextBtn);

    leftControls.appendChild(prevFrameBtn);
    leftControls.appendChild(playBtn);
    leftControls.appendChild(nextFrameBtn);
    leftControls.appendChild(mutePreviewBtn);

    // Floating top-right action cluster inside stage: [Scissors] + [Crop]
    const rightActions = document.createElement('div');
    rightActions.className = 'tt-clip-stage-tools';
    rightActions.style.position = 'absolute';
    rightActions.style.top = '14px';
    rightActions.style.right = '14px';
    rightActions.style.display = 'flex';
    rightActions.style.flexDirection = 'column';
    rightActions.style.alignItems = 'center';
    rightActions.style.gap = '8px';
    rightActions.style.zIndex = '15';

    splitAtPlayheadBtn = document.createElement('button');
    splitAtPlayheadBtn.type = 'button';
    splitAtPlayheadBtn.className = 'tt-clip-crop-action-btn';
    splitAtPlayheadBtn.dataset.ttClipSplitBtn = 'true';
    splitAtPlayheadBtn.dataset.active = 'false';
    splitAtPlayheadBtn.title = t('clipSplitAtPlayhead');
    splitAtPlayheadBtn.setAttribute('aria-label', t('clipSplitAtPlayhead'));
    splitAtPlayheadBtn.style.display = 'none';
    const scissorsSvg = createSvgElement(SVG_SCISSORS);
    scissorsSvg.setAttribute('width', '15');
    scissorsSvg.setAttribute('height', '15');
    splitAtPlayheadBtn.appendChild(scissorsSvg);
    splitAtPlayheadBtn.onclick = () => {
      addSplitAtPlayhead();
    };

    cropBtn = document.createElement('button');
    cropBtn.type = 'button';
    cropBtn.className = 'tt-clip-crop-action-btn';
    cropBtn.dataset.ttClipCropBtn = 'true';
    cropBtn.dataset.active = 'false';
    cropBtn.title = t('clipCropTooltip');
    cropBtn.setAttribute('aria-label', t('clipCropTooltip'));
    setElementSvg(cropBtn, SVG_CROP);
    cropBtn.onclick = () => {
      enterCropMode();
    };

    // Flat pink Save button in the right sidebar (no pink glow)
    saveBtn = document.createElement('button');
    saveBtn.type = 'button';
    saveBtn.className = 'tt-clip-studio-save-btn';
    saveBtn.dataset.ttClipSaveBtn = 'true';
    saveBtnIconWrapEl = document.createElement('span');
    saveBtnIconWrapEl.style.display = 'inline-flex';
    saveBtnIconWrapEl.style.alignItems = 'center';
    saveBtnIconWrapEl.appendChild(createSvgElement(getDownloadIconSvg(18, 2.5)));
    saveBtnLabelEl = document.createElement('span');
    saveBtnLabelEl.textContent = t('clipDownloadSticker');
    saveBtn.appendChild(saveBtnIconWrapEl);
    saveBtn.appendChild(saveBtnLabelEl);
    saveBtn.onclick = () => {
      void runExport();
    };

    rightActions.appendChild(splitAtPlayheadBtn);
    rightActions.appendChild(cropBtn);
    stage.appendChild(rightActions);

    timelineTrack.style.flex = '1';
    timelineTrack.style.minWidth = '0';
    frameTrack.style.flex = '1';
    frameTrack.style.minWidth = '0';

    bottomControls.appendChild(leftControls);
    bottomControls.appendChild(timelineTrack);
    bottomControls.appendChild(frameTrack);
    bottomControls.appendChild(timeWrap);
    bottomControls.appendChild(carouselNavEl);
    bottomOverlay.appendChild(bottomControls);

    leftCol.appendChild(stage);
    leftCol.appendChild(bottomOverlay);

    const sidebarSpacer = document.createElement('div');
    sidebarSpacer.style.flex = '1';
    rightCol.appendChild(sidebarSpacer);

    const saveWrap = document.createElement('div');
    saveWrap.style.display = 'flex';
    saveWrap.style.flexDirection = 'column';
    saveWrap.style.gap = '6px';
    saveWrap.appendChild(statusRow);
    saveWrap.appendChild(progressContainer);
    saveWrap.appendChild(saveBtn);
    metaHintEl = null;
    rightCol.appendChild(saveWrap);

    studio.appendChild(leftCol);
    studio.appendChild(rightCol);
    body.appendChild(studio);

    window.removeEventListener('resize', syncCropOverlayBounds);
    window.addEventListener('resize', syncCropOverlayBounds);

    updateRangeVisuals();
    updatePlayheadVisual(0);
    updateFormatAndAudioUI();
    updateCropButtonVisual();
    updatePresetAndMetaUI();
    syncCropOverlayBounds();
  };

  const startLoad = async (): Promise<void> => {
    loadAbort?.abort();
    loadAbort = new AbortController();
    cleanupLoadedResources();
    renderLoadingState();

    try {
      const loaded = await loadVideoFn(ctx, loadAbort.signal);
      if (closed) {
        if (loaded.objectUrl) URL.revokeObjectURL(loaded.objectUrl);
        return;
      }
      renderEditor(loaded);
    } catch (err: unknown) {
      if (closed) return;
      if (err instanceof DOMException && err.name === 'AbortError') return;
      renderErrorState();
    }
  };

  void startLoad();
};
