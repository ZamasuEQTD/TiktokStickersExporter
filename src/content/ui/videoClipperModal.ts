import { triggerBlobDownload } from '../downloader';
import { t } from '../i18n';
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
  SVG_CHEVRON_DOWN_SM,
  SVG_CHEVRON_LEFT,
  SVG_CHEVRON_RIGHT,
  SVG_CLOSE,
  SVG_CROP,
  SVG_CROP_CORNER,
  SVG_PAUSE,
  SVG_PLAY,
  SVG_SPINNER,
  SVG_VOLUME_OFF,
  SVG_VOLUME_ON,
} from './icons';
import { applyFixedViewportOverlay } from './primitives';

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
  overlay.style.zIndex = '999999';
  overlay.style.display = 'flex';
  overlay.style.alignItems = 'center';
  overlay.style.justifyContent = 'center';
  overlay.style.padding = '20px';
  overlay.style.boxSizing = 'border-box';

  const modal = document.createElement('div');
  modal.dataset.ttVideoClipperModal = 'true';
  modal.style.position = 'relative';
  modal.style.backgroundColor = '#0c0c0c';
  modal.style.border = '1px solid rgba(255, 255, 255, 0.1)';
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
  let editorMode: EditorMode = 'animated';
  let isSettingsOpen = false;

  let durationSec = 0;
  let startSec = 0;
  let endSec = 0;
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
  let cropAspectMode: 'free' | '1:1' = 'free';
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
    btn.style.border = '1px solid rgba(255, 255, 255, 0.16)';
    btn.style.backgroundColor = 'rgba(255, 255, 255, 0.14)';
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
  let mutePreviewBtn: HTMLButtonElement | null = null;
  let cropBtn: HTMLButtonElement | null = null;
  let cropPreviewLayerEl: HTMLDivElement | null = null;
  let cropPreviewBoxEl: HTMLDivElement | null = null;
  let cropLayerEl: HTMLDivElement | null = null;
  let cropBoxEl: HTMLDivElement | null = null;
  let cropHudEl: HTMLDivElement | null = null;
  let cropSquareBtn: HTMLButtonElement | null = null;
  let cropDoneBtnEl: HTMLButtonElement | null = null;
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

  const updateStageSizeForDimensions = (w: number, h: number): void => {
    if (!stageEl) return;
    const aspect = w > 0 && h > 0 ? w / h : 9 / 16;
    const vh = typeof window !== 'undefined' && window.innerHeight ? window.innerHeight : 800;
    const vw = typeof window !== 'undefined' && window.innerWidth ? window.innerWidth : 1280;
    const maxStageH = Math.min(Math.round(vh * 0.82), 780);
    const maxStageW = Math.min(Math.round(vw * 0.88), 860);
    let targetW = Math.round(maxStageH * aspect);
    let targetH = maxStageH;
    if (targetW > maxStageW) {
      targetW = maxStageW;
      targetH = Math.round(maxStageW / aspect);
    }
    stageEl.style.width = `${Math.max(400, targetW)}px`;
    stageEl.style.height = `${Math.max(440, targetH)}px`;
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
    const stageW = stageEl?.clientWidth || parseFloat(stageEl?.style.width || '') || 400;
    const stageH = stageEl?.clientHeight || parseFloat(stageEl?.style.height || '') || 440;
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
    return { left, top, width, height, videoW, videoH };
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

  const updateCropAspectButtons = (): void => {
    if (cropSquareBtn) {
      const isSquare = cropAspectMode === '1:1';
      cropSquareBtn.dataset.active = isSquare ? 'true' : 'false';
      cropSquareBtn.setAttribute('aria-pressed', isSquare ? 'true' : 'false');
    }
  };

  const fitSquareInsideCrop = (
    rect: NormalizedCropRect,
    videoW: number,
    videoH: number
  ): NormalizedCropRect => {
    const minDim = Math.min(videoW, videoH);
    const cx = (rect.x + rect.w / 2) * videoW;
    const cy = (rect.y + rect.h / 2) * videoH;
    const side = clampNum(
      Math.min(rect.w * videoW, rect.h * videoH),
      minDim * MIN_CROP_NORM,
      minDim
    );
    const px = clampNum(cx - side / 2, 0, Math.max(0, videoW - side));
    const py = clampNum(cy - side / 2, 0, Math.max(0, videoH - side));
    return {
      x: px / videoW,
      y: py / videoH,
      w: side / videoW,
      h: side / videoH,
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
      if (cropAspectMode === '1:1') {
        const sx = curX >= st.anchorX ? 1 : -1;
        const sy = curY >= st.anchorY ? 1 : -1;
        const maxW = sx > 0 ? layerW - st.anchorX : st.anchorX;
        const maxH = sy > 0 ? layerH - st.anchorY : st.anchorY;
        const maxSide = Math.max(1, Math.min(maxW, maxH));
        const rawSide = Math.max(Math.abs(curX - st.anchorX), Math.abs(curY - st.anchorY));
        const side = clampNum(rawSide, Math.min(minSide, maxSide), maxSide);
        x = sx > 0 ? st.anchorX : st.anchorX - side;
        y = sy > 0 ? st.anchorY : st.anchorY - side;
        w = side;
        h = side;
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
    } else if (cropAspectMode === '1:1') {
      const s = st.startPx;
      const right0 = s.x + s.w;
      const bottom0 = s.y + s.h;

      if (st.mode === 'se') {
        const maxSide = Math.min(layerW - s.x, layerH - s.y);
        const side = clampNum(Math.max(s.w + dx, s.h + dy), Math.min(minSide, maxSide), maxSide);
        x = s.x;
        y = s.y;
        w = side;
        h = side;
      } else if (st.mode === 'nw') {
        const maxSide = Math.min(right0, bottom0);
        const side = clampNum(Math.max(s.w - dx, s.h - dy), Math.min(minSide, maxSide), maxSide);
        x = right0 - side;
        y = bottom0 - side;
        w = side;
        h = side;
      } else if (st.mode === 'ne') {
        const maxSide = Math.min(layerW - s.x, bottom0);
        const side = clampNum(Math.max(s.w + dx, s.h - dy), Math.min(minSide, maxSide), maxSide);
        x = s.x;
        y = bottom0 - side;
        w = side;
        h = side;
      } else if (st.mode === 'sw') {
        const maxSide = Math.min(right0, layerH - s.y);
        const side = clampNum(Math.max(s.w - dx, s.h + dy), Math.min(minSide, maxSide), maxSide);
        x = right0 - side;
        y = s.y;
        w = side;
        h = side;
      } else if (st.mode === 'e') {
        const maxSide = Math.min(layerW - s.x, layerH);
        const side = clampNum(s.w + dx, Math.min(minSide, maxSide), maxSide);
        const cy = s.y + s.h / 2;
        x = s.x;
        y = clampNum(cy - side / 2, 0, Math.max(0, layerH - side));
        w = side;
        h = side;
      } else if (st.mode === 'w') {
        const maxSide = Math.min(right0, layerH);
        const side = clampNum(s.w - dx, Math.min(minSide, maxSide), maxSide);
        const cy = s.y + s.h / 2;
        x = right0 - side;
        y = clampNum(cy - side / 2, 0, Math.max(0, layerH - side));
        w = side;
        h = side;
      } else if (st.mode === 's') {
        const maxSide = Math.min(layerH - s.y, layerW);
        const side = clampNum(s.h + dy, Math.min(minSide, maxSide), maxSide);
        const cx = s.x + s.w / 2;
        x = clampNum(cx - side / 2, 0, Math.max(0, layerW - side));
        y = s.y;
        w = side;
        h = side;
      } else if (st.mode === 'n') {
        const maxSide = Math.min(bottom0, layerW);
        const side = clampNum(s.h - dy, Math.min(minSide, maxSide), maxSide);
        const cx = s.x + s.w / 2;
        x = clampNum(cx - side / 2, 0, Math.max(0, layerW - side));
        y = bottom0 - side;
        w = side;
        h = side;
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
    } else if (commit) {
      activeCrop = normalizeCropRect(draftCrop);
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
  };

  const getMinClipGap = (): number => Math.min(0.5, Math.max(0.1, durationSec * 0.1));

  const updatePlayButtonIcon = (): void => {
    if (!playBtn || !previewVideo) return;
    setElementSvg(playBtn, previewVideo.paused ? SVG_PLAY : SVG_PAUSE);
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

    if (editorMode === 'photo') {
      const photoTiers = [512, 360].filter((p) => shortSide > 0 && p < shortSide - 16);
      return [originalOpt, ...photoTiers.map((p) => ({ value: p, label: `${p}p` }))];
    }

    if (selectedFormat === 'mp4') {
      if (!mp4ResizeSupported || shortSide <= 380) {
        return [originalOpt];
      }
      const tiers = [720, 480, 360].filter((p) => p < shortSide - 16).slice(0, 2);
      return [originalOpt, ...tiers.map((p) => ({ value: p, label: `${p}p` }))];
    }

    if (selectedFormat === 'webm') {
      if (shortSide <= 380) {
        return [originalOpt];
      }
      const tiers = [720, 480, 360].filter((p) => p < shortSide - 16).slice(0, 2);
      return [originalOpt, ...tiers.map((p) => ({ value: p, label: `${p}p` }))];
    }

    // GIF: detected native resolution first (default), followed by lighter presets
    const gifCandidates = shortSide >= 700 ? [480, 360, 240] : [360, 240];
    const gifTiers = gifCandidates.filter((p) => shortSide > 0 && p < shortSide - 16);
    return [originalOpt, ...gifTiers.map((p) => ({ value: p, label: `${p}p` }))];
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
    const hasKnownSize = Boolean(loadedVideo && loadedVideo.width > 0 && loadedVideo.height > 0);
    if (opts.length === 0 || (opts.length < 2 && !hasKnownSize)) {
      if (resolutionSectionEl) resolutionSectionEl.style.display = 'none';
      resolutionPillEl.replaceChildren();
      updateSettingsPillSummary();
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

  const togglePreviewPlay = (): void => {
    if (!previewVideo || isExporting) return;
    if (previewVideo.paused) {
      if (editorMode === 'animated') {
        if (previewVideo.currentTime < startSec || previewVideo.currentTime >= endSec - 0.05) {
          previewVideo.currentTime = startSec;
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
          if (previewVideo.currentTime >= endSec) {
            previewVideo.currentTime = startSec;
          } else if (previewVideo.currentTime < startSec - 0.15) {
            previewVideo.currentTime = startSec;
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
    if (!draggingHandle || isExporting) return;
    applyHandleTime(draggingHandle, clientXToTime(e.clientX));
  };

  const onPointerUp = (): void => {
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
    if (!statusBannerEl) return;
    if (statusFadeTimer) {
      clearTimeout(statusFadeTimer);
      statusFadeTimer = null;
    }

    const icon =
      variant === 'success'
        ? createSvgElement(getCheckmarkSvg(14, 2.8))
        : createSvgElement(SVG_ALERT_CIRCLE);
    if (variant === 'error') {
      icon.setAttribute('width', '14');
      icon.setAttribute('height', '14');
      icon.style.color = '#fe2c55';
    }
    icon.style.flexShrink = '0';

    const label = document.createElement('span');
    label.textContent = message;

    statusBannerEl.replaceChildren(icon, label);
    statusBannerEl.style.display = 'inline-flex';
    statusBannerEl.style.backgroundColor = 'rgba(14, 14, 14, 0.8)';
    statusBannerEl.style.borderColor =
      variant === 'error' ? 'rgba(254, 44, 85, 0.45)' : 'rgba(255, 255, 255, 0.12)';
    statusBannerEl.style.color = 'rgba(255, 255, 255, 0.92)';

    if (variant === 'success') {
      if (saveBtn) {
        if (saveIconResetTimer) clearTimeout(saveIconResetTimer);
        const whiteCheck = createSvgElement(getCheckmarkSvg(18, 2.8));
        whiteCheck.setAttribute('stroke', '#ffffff');
        saveBtn.replaceChildren(whiteCheck);
        saveIconResetTimer = setTimeout(() => {
          saveIconResetTimer = null;
          if (!closed && saveBtn) {
            saveBtn.replaceChildren(createSvgElement(getDownloadIconSvg(18, 2.5)));
          }
        }, 1600);
      }
      statusFadeTimer = setTimeout(() => {
        if (!closed) clearStatusBanner();
      }, 2800);
    }
  };

  const setExportBusyState = (busy: boolean, statusLabel?: string, ratio = 0): void => {
    isExporting = busy;
    if (saveBtn) {
      saveBtn.disabled = busy;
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
        const frameRes = await exportFrameFn(mediaEl, loadedVideo, {
          format: selectedFrameFormat,
          frameTimeSec: isPhotoOnlyPost ? currentPhotoIndex + 1 : frameTimeSec,
          maxShortSide: selectedFrameResolution,
          crop: getEffectiveCrop(),
        });
        if (closed) return;
        triggerBlobDownload(frameRes.blob, frameRes.filename);
        isExporting = false;
        if (saveBtn) saveBtn.disabled = false;
        showStatusBanner(t('clipFrameSavedSuccess'), 'success');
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
      const result = await exportClipFn(loadedVideo, {
        format: selectedFormat,
        startSec,
        endSec,
        includeAudio: selectedFormat !== 'gif' && includeAudio && loadedVideo.hasAudio,
        maxShortSide: selectedResolutionByFormat[selectedFormat],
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
      setExportBusyState(false);
      showStatusBanner(t('clipSavedSuccess'), 'success');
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
    isCropping = false;
    cropAspectMode = 'free';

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

    // Video-first stage: large crisp video with floating top & bottom overlays
    const stage = document.createElement('div');
    stageEl = stage;
    stage.style.position = 'relative';
    stage.style.display = 'flex';
    stage.style.alignItems = 'center';
    stage.style.justifyContent = 'center';
    stage.style.minWidth = '400px';
    stage.style.minHeight = '460px';
    stage.style.maxWidth = 'min(90vw, 880px)';
    stage.style.maxHeight = '84vh';
    stage.style.backgroundColor = '#0a0a0a';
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

    cropSquareBtn = document.createElement('button');
    cropSquareBtn.type = 'button';
    cropSquareBtn.className = 'tt-clip-crop-ratio-btn';
    cropSquareBtn.dataset.cropAspect = '1:1';
    cropSquareBtn.dataset.active = 'false';
    cropSquareBtn.setAttribute('aria-pressed', 'false');
    cropSquareBtn.textContent = '1:1';
    cropSquareBtn.onclick = () => {
      if (cropAspectMode === '1:1') {
        cropAspectMode = 'free';
      } else {
        cropAspectMode = '1:1';
        const b = getRenderedVideoBounds();
        const baseRect = draftCrop ?? { x: 0, y: 0, w: 1, h: 1 };
        draftCrop = fitSquareInsideCrop(baseRect, b.videoW, b.videoH);
        syncCropDraftUI();
      }
      updateCropAspectButtons();
    };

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
    cropHudEl.appendChild(cropSquareBtn);
    cropHudEl.appendChild(cropDoneBtnEl);
    stage.appendChild(cropHudEl);

    // Close settings popover when clicking anywhere outside it inside the stage
    stage.addEventListener('pointerdown', (e: PointerEvent) => {
      if (isSettingsOpen && settingsWrapEl && !settingsWrapEl.contains(e.target as Node)) {
        setSettingsOpen(false);
      }
    });

    // ── Top overlay (Ultra-clean: [×] left | single [Settings pill ▾] right) ──
    const topOverlay = document.createElement('div');
    topOverlayEl = topOverlay;
    topOverlay.dataset.ttClipTopOverlay = 'true';
    topOverlay.style.position = 'absolute';
    topOverlay.style.top = '0';
    topOverlay.style.left = '0';
    topOverlay.style.right = '0';
    topOverlay.style.padding = '12px 14px 28px 14px';
    topOverlay.style.background =
      'linear-gradient(180deg, rgba(0, 0, 0, 0.72) 0%, rgba(0, 0, 0, 0.24) 65%, transparent 100%)';
    topOverlay.style.display = 'flex';
    topOverlay.style.alignItems = 'center';
    topOverlay.style.justifyContent = 'space-between';
    topOverlay.style.gap = '8px';
    topOverlay.style.pointerEvents = 'none';
    topOverlay.style.zIndex = '6';

    const closeBtn = createFloatingCloseBtn();
    closeBtn.style.pointerEvents = 'auto';
    topOverlay.appendChild(closeBtn);

    // Right: ONE compact summary pill + collapsible floating settings popover (includes Animated | Photo mode)
    settingsWrapEl = document.createElement('div');
    settingsWrapEl.style.position = 'relative';
    settingsWrapEl.style.pointerEvents = 'auto';
    settingsWrapEl.style.flexShrink = '0';

    settingsPillBtn = document.createElement('button');
    settingsPillBtn.type = 'button';
    settingsPillBtn.className = 'tt-clip-settings-pill-btn';
    settingsPillBtn.dataset.ttClipSettingsBtn = 'true';
    settingsPillBtn.dataset.open = 'false';
    settingsPillBtn.setAttribute('aria-haspopup', 'true');
    settingsPillBtn.setAttribute('aria-expanded', 'false');

    settingsPillLabelEl = document.createElement('span');
    settingsPillMuteEl = document.createElement('span');
    settingsPillMuteEl.style.display = 'none';
    settingsPillMuteEl.style.alignItems = 'center';
    settingsPillMuteEl.style.opacity = '0.85';
    const miniMuteSvg = createSvgElement(SVG_VOLUME_OFF);
    miniMuteSvg.setAttribute('width', '12');
    miniMuteSvg.setAttribute('height', '12');
    settingsPillMuteEl.appendChild(miniMuteSvg);

    const caretWrap = document.createElement('span');
    caretWrap.className = 'tt-clip-settings-caret';
    caretWrap.appendChild(createSvgElement(SVG_CHEVRON_DOWN_SM));

    settingsPillBtn.appendChild(settingsPillLabelEl);
    settingsPillBtn.appendChild(settingsPillMuteEl);
    settingsPillBtn.appendChild(caretWrap);
    settingsPillBtn.onclick = () => {
      if (isExporting) return;
      setSettingsOpen(!isSettingsOpen);
    };
    settingsWrapEl.appendChild(settingsPillBtn);

    settingsPopoverEl = document.createElement('div');
    settingsPopoverEl.className = 'tt-clip-settings-popover';
    settingsPopoverEl.dataset.ttClipSettingsPopover = 'true';
    settingsPopoverEl.style.display = 'none';

    // Top row inside popover: Animated | Photo mode switch (hidden for photo-only posts)
    const modeSwitch = document.createElement('div');
    modeSwitchEl = modeSwitch;
    modeSwitch.className = 'tt-clip-popover-grid';
    modeSwitch.dataset.ttClipModeSwitch = 'true';

    modeBtns = {};
    const modeDefs: Array<{ id: EditorMode; label: string }> = [
      { id: 'animated', label: t('clipModeAnimated') },
      { id: 'photo', label: t('clipModePhoto') },
    ];
    for (const mDef of modeDefs) {
      const mBtn = document.createElement('button');
      mBtn.type = 'button';
      mBtn.className = 'tt-clip-format-btn';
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
        updateFormatAndAudioUI();
      };
      modeBtns[mDef.id] = mBtn;
      modeSwitch.appendChild(mBtn);
    }
    settingsPopoverEl.appendChild(modeSwitch);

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
    for (const fpsVal of [8, 12, 15]) {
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
    settingsPopoverEl.appendChild(animSettingsWrapEl);

    // Photo-mode popover controls (WebP | PNG | JPG)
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
        clearStatusBanner();
        updateFormatAndAudioUI();
      };
      frameFormatBtns[def.id] = btn;
      photoFmtGrid.appendChild(btn);
    }
    photoSettingsWrapEl.appendChild(photoFmtGrid);
    settingsPopoverEl.appendChild(photoSettingsWrapEl);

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
    settingsPopoverEl.appendChild(resolutionSectionEl);

    settingsWrapEl.appendChild(settingsPopoverEl);
    topOverlay.appendChild(settingsWrapEl);
    stage.appendChild(topOverlay);

    // ── Bottom overlay (Status / Progress + Minimalist Timeline + Compact Controls & Pink Scissors Save) ──
    const bottomOverlay = document.createElement('div');
    bottomOverlayEl = bottomOverlay;
    bottomOverlay.dataset.ttClipBottomOverlay = 'true';
    bottomOverlay.style.position = 'absolute';
    bottomOverlay.style.bottom = '0';
    bottomOverlay.style.left = '0';
    bottomOverlay.style.right = '0';
    bottomOverlay.style.padding = '34px 14px 12px 14px';
    bottomOverlay.style.background =
      'linear-gradient(0deg, rgba(0, 0, 0, 0.88) 0%, rgba(0, 0, 0, 0.52) 62%, transparent 100%)';
    bottomOverlay.style.display = 'flex';
    bottomOverlay.style.flexDirection = 'column';
    bottomOverlay.style.gap = '8px';
    bottomOverlay.style.zIndex = '5';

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
    bottomOverlay.appendChild(statusRow);

    // Inline export progress strip (visible only while exporting)
    progressContainer = document.createElement('div');
    progressContainer.style.display = 'none';
    progressContainer.style.flexDirection = 'column';
    progressContainer.style.gap = '5px';
    progressContainer.style.padding = '7px 10px';
    progressContainer.style.borderRadius = '8px';
    progressContainer.style.backgroundColor = 'rgba(14, 14, 14, 0.78)';
    progressContainer.style.backdropFilter = 'blur(8px)';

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
    bottomOverlay.appendChild(progressContainer);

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

    timelineTrack.appendChild(rail);
    timelineTrack.appendChild(selectionBar);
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

    // Single compact bottom control row: [Play] [Mute] [00:00.0 – 00:10.0 · 10.0s]   [Pink Scissors]
    const bottomControls = document.createElement('div');
    bottomControls.style.display = 'flex';
    bottomControls.style.alignItems = 'center';
    bottomControls.style.justifyContent = 'space-between';
    bottomControls.style.gap = '10px';

    const leftControls = document.createElement('div');
    leftControls.style.display = 'flex';
    leftControls.style.alignItems = 'center';
    leftControls.style.gap = '4px';
    leftControls.style.minWidth = '0';

    playBtn = document.createElement('button');
    playBtn.type = 'button';
    playBtn.className = 'tt-clip-ctrl-icon-btn';
    playBtn.title = t('clipPlayPause');
    playBtn.setAttribute('aria-label', t('clipPlayPause'));
    setElementSvg(playBtn, SVG_PLAY);
    playBtn.onclick = togglePreviewPlay;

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

    leftControls.appendChild(playBtn);
    leftControls.appendChild(mutePreviewBtn);
    leftControls.appendChild(timeWrap);
    leftControls.appendChild(carouselNavEl);

    // Right action cluster: [Crop] + [Pink Scissors Save]
    const rightActions = document.createElement('div');
    rightActions.style.display = 'inline-flex';
    rightActions.style.alignItems = 'center';
    rightActions.style.gap = '8px';
    rightActions.style.flexShrink = '0';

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

    // Save button: white download icon on solid pink (#FE2C55) circle
    saveBtn = document.createElement('button');
    saveBtn.type = 'button';
    saveBtn.className = 'tt-clip-save-icon-btn';
    saveBtn.dataset.ttClipSaveBtn = 'true';
    saveBtn.appendChild(createSvgElement(getDownloadIconSvg(18, 2.5)));
    saveBtn.onclick = () => {
      void runExport();
    };

    rightActions.appendChild(cropBtn);
    rightActions.appendChild(saveBtn);

    bottomControls.appendChild(leftControls);
    bottomControls.appendChild(rightActions);
    bottomOverlay.appendChild(bottomControls);
    stage.appendChild(bottomOverlay);

    body.appendChild(stage);

    window.removeEventListener('resize', syncCropOverlayBounds);
    window.addEventListener('resize', syncCropOverlayBounds);

    updateRangeVisuals();
    updatePlayheadVisual(0);
    updateFormatAndAudioUI();
    updateCropButtonVisual();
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
