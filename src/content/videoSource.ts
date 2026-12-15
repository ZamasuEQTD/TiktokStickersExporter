import browser from 'webextension-polyfill';
import { ArrayBufferTarget, Muxer } from 'webm-muxer';
import {
  bytesToBlob,
  convertAnimatedStickerToMp4Bytes,
  isAnimatedStickerBlob,
  readBlobBytes,
} from './converter';
import { base64ToBytes, getImageDecoderCtor } from './gifEncodeCore';
import { probeMp4Bytes } from './mp4Trimmer';
import { isMp4Bytes } from './mp4Writer';
import {
  extractVideoEntriesFromHtml,
  extractVideoEntriesFromJson,
  extractVideoIdFromString,
  extractVideoIdFromUrl,
  isValidHttpVideoUrl,
  type VideoMediaEntry,
} from './videoMetaExtract';

const MSG_TYPE_META = 'STICKY_VIDEO_META_V1';
const MSG_TYPE_FLUSH = 'STICKY_VIDEO_FLUSH_V1';
const MAX_REGISTRY_SIZE = 250;
const MAX_VIDEO_DOWNLOAD_BYTES = 120 * 1024 * 1024; // 120 MiB safety cap

export interface VideoClipContext {
  actionBar: HTMLElement;
  videoEl: HTMLVideoElement | null;
  videoId: string | null;
  videoPageUrl: string | null;
  directVideoUrl: string | null;
  /** Non-empty when the TikTok post is a photo or photo carousel (Photo Mode). */
  photoUrls?: string[];
  initialPhotoIndex?: number;
  /** Optional local Blob (e.g. from Sticky Hub or local cache) for instant offline editing. */
  localBlob?: Blob;
  localBlobExt?: string;
}

export interface LoadedClipVideo {
  videoId: string;
  author: string;
  desc: string;
  mp4Bytes: Uint8Array | null;
  objectUrl: string | null;
  fallbackVideoEl: HTMLVideoElement | null;
  durationSec: number;
  width: number;
  height: number;
  hasAudio: boolean;
  sourceMode: 'mp4-bytes' | 'live-element' | 'photo';
  mediaType?: 'video' | 'photo';
  photoUrls?: string[];
  initialPhotoIndex?: number;
}

const videoRegistry = new Map<string, VideoMediaEntry>();
let listenerInitialized = false;

export const registerVideoEntries = (entries: VideoMediaEntry[]): void => {
  for (const entry of entries) {
    if (!entry || !entry.id || !Array.isArray(entry.urls) || entry.urls.length === 0) {
      continue;
    }
    const existing = videoRegistry.get(entry.id);
    if (existing) {
      // Merge unique URLs while preferring fresher URLs (fresh x-expires signatures)
      const mergedUrls = Array.from(new Set([...entry.urls, ...existing.urls]));
      const mergedH264 = Array.from(new Set([...entry.h264Urls, ...existing.h264Urls]));
      videoRegistry.set(entry.id, {
        ...existing,
        ...entry,
        urls: mergedUrls,
        h264Urls: mergedH264,
        author: entry.author || existing.author,
        desc: entry.desc || existing.desc,
        coverUrl: entry.coverUrl || existing.coverUrl,
      });
    } else {
      videoRegistry.set(entry.id, entry);
      if (videoRegistry.size > MAX_REGISTRY_SIZE) {
        const oldestKey = videoRegistry.keys().next().value;
        if (oldestKey !== undefined) {
          videoRegistry.delete(oldestKey);
        }
      }
    }
  }
};

export const getRegisteredVideoEntry = (videoId: string): VideoMediaEntry | undefined =>
  videoRegistry.get(videoId);

export const clearVideoRegistryForTests = (): void => {
  videoRegistry.clear();
};

export const scanDomHydrationVideos = (): void => {
  if (typeof document === 'undefined') return;
  const ids = ['__UNIVERSAL_DATA_FOR_REHYDRATION__', 'SIGI_STATE'];
  for (const id of ids) {
    const script = document.getElementById(id);
    if (!script || !script.textContent) continue;
    try {
      const parsed = JSON.parse(script.textContent);
      const entries = extractVideoEntriesFromJson(parsed);
      if (entries.length > 0) {
        registerVideoEntries(entries);
      }
    } catch {
      // Ignore malformed hydration JSON
    }
  }
};

export const requestInterceptorFlush = (): void => {
  if (typeof window === 'undefined') return;
  try {
    window.postMessage({ type: MSG_TYPE_FLUSH }, window.location.origin);
  } catch {
    // Ignore postMessage failure in restricted contexts
  }
};

export const initVideoSourceBridge = (): void => {
  if (listenerInitialized || typeof window === 'undefined') return;
  listenerInitialized = true;

  window.addEventListener('message', (event: MessageEvent) => {
    if (event.source !== window) return;
    const data = event.data as { type?: string; entries?: VideoMediaEntry[] } | null;
    if (data?.type === MSG_TYPE_META && Array.isArray(data.entries)) {
      registerVideoEntries(data.entries);
    }
  });

  scanDomHydrationVideos();
  requestInterceptorFlush();
};

const findMostVisibleVideo = (): HTMLVideoElement | null => {
  const videos = Array.from(document.querySelectorAll('video')) as HTMLVideoElement[];
  if (videos.length === 0) return null;

  const vw = window.innerWidth || 1280;
  const vh = window.innerHeight || 720;
  let best: HTMLVideoElement | null = null;
  let bestScore = -1;

  for (const v of videos) {
    const rect = v.getBoundingClientRect();
    const visW = Math.max(0, Math.min(rect.right, vw) - Math.max(rect.left, 0));
    const visH = Math.max(0, Math.min(rect.bottom, vh) - Math.max(rect.top, 0));
    let score = visW * visH;
    if (!v.paused && v.readyState >= 2) score += 1_000_000;
    if (score > bestScore) {
      bestScore = score;
      best = v;
    }
  }
  return best || videos[0];
};

const isCandidatePhotoImg = (img: HTMLImageElement, actionBar: HTMLElement): boolean => {
  if (actionBar.contains(img)) return false;
  if (
    img.closest(
      '[data-e2e*="avatar"], [class*="Avatar"], [class*="avatar"], [data-e2e*="comment"], [class*="Comment"], [data-e2e*="user-post"], [class*="CreatorVideo"]'
    )
  ) {
    return false;
  }
  const src = (img.currentSrc || img.src || '').trim();
  if (!src || (!src.startsWith('http://') && !src.startsWith('https://') && !src.startsWith('blob:') && !src.startsWith('data:'))) {
    return false;
  }
  const rect = img.getBoundingClientRect();
  const natW = img.naturalWidth || 0;
  const natH = img.naturalHeight || 0;
  const maxRendered = Math.max(rect.width, rect.height);
  const maxNatural = Math.max(natW, natH);
  // Filter out small icons, badges, and avatars (< 120px)
  if (maxRendered > 0 && maxRendered < 120 && maxNatural < 160) return false;
  if (maxRendered === 0 && maxNatural < 160) return false;
  try {
    const st = window.getComputedStyle(img);
    if (st.borderRadius === '50%' && maxRendered <= 110) return false;
  } catch {
    // Ignore computed style failures
  }
  return true;
};

const extractPhotoSlidesFromContainer = (
  container: HTMLElement | null,
  actionBar: HTMLElement
): { photoUrls: string[]; initialPhotoIndex: number } => {
  if (!container) return { photoUrls: [], initialPhotoIndex: 0 };
  const allImgs = Array.from(container.querySelectorAll('img')) as HTMLImageElement[];
  const validImgs = allImgs.filter((img) => isCandidatePhotoImg(img, actionBar));
  if (validImgs.length === 0) return { photoUrls: [], initialPhotoIndex: 0 };

  // Prefer non-duplicate swiper slides when present
  const nonDuplicate = validImgs.filter((img) => !img.closest('.swiper-slide-duplicate'));
  const pool = nonDuplicate.length > 0 ? nonDuplicate : validImgs;

  const vw = typeof window !== 'undefined' ? window.innerWidth || 1280 : 1280;
  const vh = typeof window !== 'undefined' ? window.innerHeight || 800 : 800;

  const photoUrls: string[] = [];
  const seen = new Set<string>();
  let activeIdx = -1;
  let bestVisArea = -1;
  let bestVisIdx = 0;

  for (const img of pool) {
    const url = (img.currentSrc || img.src || '').trim();
    if (!url || seen.has(url)) continue;
    const idx = photoUrls.length;
    seen.add(url);
    photoUrls.push(url);

    if (img.closest('.swiper-slide-active, [aria-current="true"]')) {
      activeIdx = idx;
    }

    const r = img.getBoundingClientRect();
    const visW = Math.max(0, Math.min(r.right, vw) - Math.max(r.left, 0));
    const visH = Math.max(0, Math.min(r.bottom, vh) - Math.max(r.top, 0));
    const area = visW * visH;
    if (area > bestVisArea) {
      bestVisArea = area;
      bestVisIdx = idx;
    }
  }

  return {
    photoUrls,
    initialPhotoIndex: activeIdx >= 0 ? activeIdx : bestVisIdx,
  };
};

const isVisualVideo = (v: HTMLVideoElement): boolean => {
  // Audio-only <video> elements (used by TikTok Photo Mode for background music) have 0x0 video frames
  if (v.readyState >= 1 && v.videoWidth === 0 && v.videoHeight === 0) return false;
  try {
    const st = window.getComputedStyle(v);
    if (st.display === 'none' || st.visibility === 'hidden' || st.opacity === '0') return false;
  } catch {
    // Ignore computed style failures
  }
  const r = v.getBoundingClientRect();
  // In JSDOM unit tests, layout rects are 0x0; only filter by rect when the page actually has layout.
  const bodyW = document.body ? document.body.getBoundingClientRect().width : 0;
  if (bodyW > 0 && (r.width < 60 || r.height < 60)) return false;
  return true;
};

const isExplicitPhotoPost = (node: HTMLElement): boolean => {
  if (typeof window !== 'undefined' && window.location.pathname.includes('/photo/')) {
    return true;
  }
  if (node.querySelector('a[href*="/photo/"]')) return true;
  if (node.querySelector('.swiper, [class*="PhotoMode"], [class*="Swiper"]')) return true;
  return false;
};

const findEnclosingVideoAndContainer = (
  actionBar: HTMLElement
): {
  container: HTMLElement | null;
  videoEl: HTMLVideoElement | null;
  photoUrls: string[];
  initialPhotoIndex: number;
} => {
  const enclosingDialog = actionBar.closest('[role="dialog"]') as HTMLElement | null;
  const isExplicitVideoRoute =
    typeof window !== 'undefined' && window.location.pathname.includes('/video/');
  let node: HTMLElement | null = actionBar;

  for (let depth = 0; depth < 12 && node && node !== document.body; depth++) {
    const allVideos = Array.from(node.querySelectorAll('video')) as HTMLVideoElement[];
    const visualVideos = allVideos.filter(isVisualVideo);

    // In TikTok's Browse / Video Detail Modal (role="dialog"), the action bar lives in
    // the right-side comments panel while the <video> / carousel lives in the left sibling
    // pane. Never stop early on comment/creator thumbnails before reaching the dialog root!
    const insideRightPanelBeforeDialog =
      Boolean(enclosingDialog) && node !== enclosingDialog && enclosingDialog!.contains(node);

    // If this container is explicitly a Photo Mode / carousel post, prefer its photos
    // even if TikTok mounted a hidden/audio-only <video> for background music.
    if (
      node !== actionBar &&
      !insideRightPanelBeforeDialog &&
      !isExplicitVideoRoute &&
      (visualVideos.length === 0 || isExplicitPhotoPost(node))
    ) {
      const photos = extractPhotoSlidesFromContainer(node, actionBar);
      if (photos.photoUrls.length > 0 && (visualVideos.length === 0 || isExplicitPhotoPost(node))) {
        return {
          container: node,
          videoEl: null,
          photoUrls: photos.photoUrls,
          initialPhotoIndex: photos.initialPhotoIndex,
        };
      }
    }

    if (visualVideos.length === 1) {
      return {
        container: node,
        videoEl: visualVideos[0],
        photoUrls: [],
        initialPhotoIndex: 0,
      };
    }
    if (visualVideos.length > 1) {
      // Pick the video closest vertically to the action bar
      const barRect = actionBar.getBoundingClientRect();
      const barMidY = barRect.top + barRect.height / 2;
      let closest: HTMLVideoElement = visualVideos[0];
      let minDist = Infinity;
      for (const v of visualVideos) {
        const r = v.getBoundingClientRect();
        const dist = Math.abs(r.top + r.height / 2 - barMidY);
        if (dist < minDist) {
          minDist = dist;
          closest = v;
        }
      }
      return { container: node, videoEl: closest, photoUrls: [], initialPhotoIndex: 0 };
    }

    node = node.parentElement;
  }

  return {
    container: actionBar.parentElement,
    videoEl: findMostVisibleVideo(),
    photoUrls: [],
    initialPhotoIndex: 0,
  };
};

const extractDirectHttpSrc = (videoEl: HTMLVideoElement | null): string | null => {
  if (!videoEl) return null;
  const candidates: string[] = [];
  if (videoEl.currentSrc) candidates.push(videoEl.currentSrc);
  if (videoEl.src) candidates.push(videoEl.src);
  const sources = videoEl.querySelectorAll('source');
  for (const s of Array.from(sources)) {
    const src = s.getAttribute('src');
    if (src) candidates.push(src);
  }
  for (const url of candidates) {
    if (isValidHttpVideoUrl(url)) return url.trim();
  }
  return null;
};

const findVideoIdAndPageUrl = (
  container: HTMLElement | null,
  videoEl: HTMLVideoElement | null
): { videoId: string | null; videoPageUrl: string | null } => {
  // 1. Check <a href=".../video/<id>"> or <a href=".../photo/<id>"> inside the media container
  if (container) {
    const links = Array.from(
      container.querySelectorAll('a[href*="/video/"], a[href*="/photo/"]')
    ) as HTMLAnchorElement[];
    for (const link of links) {
      const id = extractVideoIdFromUrl(link.href || link.getAttribute('href'));
      if (id) {
        return { videoId: id, videoPageUrl: link.href };
      }
    }
  }

  // 2. Check current page URL (standalone video page or Explore modal URL)
  const locId = extractVideoIdFromUrl(window.location.href);
  if (locId) {
    return { videoId: locId, videoPageUrl: window.location.href };
  }

  // 3. Check video element & ancestors for xgplayer wrapper ID (`xgwrapper-0-<videoId>`) or data attributes
  const inspectNode = (el: HTMLElement | null): string | null => {
    let cur = el;
    for (let depth = 0; depth < 7 && cur && cur !== document.body; depth++) {
      const attrs = [
        cur.id,
        cur.getAttribute('data-video-id'),
        cur.getAttribute('data-item-id'),
        cur.getAttribute('data-aweme-id'),
        cur.getAttribute('data-xg-id'),
      ];
      for (const attr of attrs) {
        const id = extractVideoIdFromString(attr);
        if (id) return id;
      }
      cur = cur.parentElement;
    }
    return null;
  };

  const domId = inspectNode(videoEl) || inspectNode(container);
  if (domId) {
    return { videoId: domId, videoPageUrl: `https://www.tiktok.com/@_/video/${domId}` };
  }

  // 4. Check container descendants with `id^="xgwrapper-"`
  if (container) {
    const xgEl = container.querySelector('[id*="xgwrapper-"]') as HTMLElement | null;
    const xgId = extractVideoIdFromString(xgEl?.id);
    if (xgId) {
      return { videoId: xgId, videoPageUrl: `https://www.tiktok.com/@_/video/${xgId}` };
    }
  }

  return { videoId: null, videoPageUrl: null };
};

export const resolveVideoClipContext = (actionBar: HTMLElement): VideoClipContext => {
  const { container, videoEl, photoUrls, initialPhotoIndex } =
    findEnclosingVideoAndContainer(actionBar);
  const { videoId, videoPageUrl } = findVideoIdAndPageUrl(container, videoEl);
  const directVideoUrl = extractDirectHttpSrc(videoEl);
  return {
    actionBar,
    videoEl,
    videoId,
    videoPageUrl,
    directVideoUrl,
    ...(photoUrls.length > 0 ? { photoUrls, initialPhotoIndex } : {}),
  };
};

/**
 * Fetches a TikTok photo URL into a local CORS-free `blob:` object URL so `<canvas>`
 * can crop and export it cleanly in both Chrome and Firefox.
 */
export const fetchPhotoObjectUrl = async (
  url: string,
  signal?: AbortSignal
): Promise<string | null> => {
  const trimmed = (url || '').trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('blob:') || trimmed.startsWith('data:')) {
    return trimmed;
  }

  try {
    const res = await fetch(trimmed, { credentials: 'include', signal });
    if (res.ok) {
      const blob = await res.blob();
      if (blob.size > 0 && (!blob.type || blob.type.startsWith('image/'))) {
        return URL.createObjectURL(blob);
      }
    }
  } catch (err) {
    if (signal?.aborted) throw err;
  }

  if (signal?.aborted) return null;

  try {
    if (typeof browser !== 'undefined' && browser.runtime?.sendMessage) {
      const response = (await browser.runtime.sendMessage({
        action: 'fetchImageAsBase64',
        url: trimmed,
      })) as { ok?: boolean; base64?: string; mimeType?: string } | null;
      if (response?.ok && response.base64) {
        const bytes = base64ToBytes(response.base64);
        const blob = bytesToBlob(bytes, response.mimeType || 'image/jpeg');
        return URL.createObjectURL(blob);
      }
    }
  } catch {
    // Ignore background relay errors
  }

  return null;
};

const fetchEntryFromVideoPage = async (
  videoPageUrl: string,
  expectedId: string | null,
  signal?: AbortSignal
): Promise<VideoMediaEntry | null> => {
  try {
    const res = await fetch(videoPageUrl, {
      credentials: 'include',
      signal,
    });
    if (!res.ok) return null;
    const html = await res.text();
    const entries = extractVideoEntriesFromHtml(html);
    if (entries.length === 0) return null;
    registerVideoEntries(entries);
    if (expectedId) {
      const match = entries.find((e) => e.id === expectedId);
      if (match) return match;
    }
    return entries[0];
  } catch {
    return null;
  }
};

const fetchMp4BytesViaBackground = async (url: string): Promise<Uint8Array | null> => {
  try {
    if (typeof browser === 'undefined' || !browser.runtime?.sendMessage) {
      return null;
    }
    const response = (await browser.runtime.sendMessage({
      action: 'fetchVideoBytes',
      url,
    })) as { ok?: boolean; base64?: string } | null;

    if (!response?.ok || !response.base64) return null;
    const bytes = base64ToBytes(response.base64);
    if (bytes.byteLength > MAX_VIDEO_DOWNLOAD_BYTES) return null;
    return isMp4Bytes(bytes) ? bytes : null;
  } catch {
    return null;
  }
};

const fetchValidMp4Bytes = async (
  url: string,
  signal?: AbortSignal
): Promise<Uint8Array | null> => {
  // 1. Direct page-context fetch (carries guest/session cookies + Referer automatically)
  try {
    const res = await fetch(url, {
      credentials: 'include',
      signal,
    });
    if (res.ok) {
      const contentLen = Number(res.headers.get('content-length') || '0');
      if (contentLen > MAX_VIDEO_DOWNLOAD_BYTES) {
        return null;
      }
      const blob = await res.blob();
      if (blob.size > 0 && blob.size <= MAX_VIDEO_DOWNLOAD_BYTES) {
        const bytes = await readBlobBytes(blob);
        if (isMp4Bytes(bytes)) {
          return bytes;
        }
      }
    }
  } catch (err) {
    if (signal?.aborted) throw err;
  }

  if (signal?.aborted) return null;

  // 2. Fallback via background script relay (for hosts covered by host_permissions)
  return fetchMp4BytesViaBackground(url);
};

const waitMs = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

const tryEncodeAnimatedStickerBlobToWebm = async (
  blob: Blob,
  ext: string,
  signal?: AbortSignal
): Promise<{ blob: Blob; durationSec: number; width: number; height: number } | null> => {
  const ImageDecoderCtor = getImageDecoderCtor();
  if (!ImageDecoderCtor || typeof VideoEncoder !== 'function' || typeof VideoFrame !== 'function') {
    return null;
  }
  const mime =
    blob.type && blob.type.startsWith('image/')
      ? blob.type
      : ext === 'gif'
        ? 'image/gif'
        : 'image/webp';
  if (typeof ImageDecoderCtor.isTypeSupported === 'function') {
    const ok = await ImageDecoderCtor.isTypeSupported(mime).catch(() => false);
    if (!ok) return null;
  }

  let decoder: InstanceType<NonNullable<typeof ImageDecoderCtor>> | null = null;
  let encoder: VideoEncoder | null = null;
  try {
    const bytes = await readBlobBytes(blob);
    if (signal?.aborted) return null;
    decoder = new ImageDecoderCtor({ data: bytes, type: mime });
    await decoder.tracks.ready;
    const track = decoder.tracks.selectedTrack;
    const frameCount = track?.frameCount ?? 0;
    if (frameCount < 2) return null;

    const firstRes = await decoder.decode({ frameIndex: 0 });
    const firstFrame = firstRes.image;
    const rawW = firstFrame.displayWidth || firstFrame.codedWidth || 320;
    const rawH = firstFrame.displayHeight || firstFrame.codedHeight || 320;
    const width = Math.max(16, Math.round(rawW / 2) * 2);
    const height = Math.max(16, Math.round(rawH / 2) * 2);

    const encConfig: VideoEncoderConfig = {
      codec: 'vp8',
      width,
      height,
      bitrate: Math.max(600_000, Math.min(3_000_000, width * height * 4)),
      framerate: 30,
    };
    const sup = await VideoEncoder.isConfigSupported(encConfig).catch(() => null);
    if (!sup?.supported) {
      firstFrame.close();
      return null;
    }

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      firstFrame.close();
      return null;
    }

    const target = new ArrayBufferTarget();
    const muxer = new Muxer({
      target,
      video: { codec: 'V_VP8', width, height },
      firstTimestampBehavior: 'offset',
    });

    let encErr: Error | null = null;
    encoder = new VideoEncoder({
      output: (chunk, meta) => {
        try {
          muxer.addVideoChunk(chunk, meta);
        } catch (err) {
          encErr = err instanceof Error ? err : new Error(String(err));
        }
      },
      error: (err) => {
        encErr = err instanceof Error ? err : new Error(String(err));
      },
    });
    encoder.configure(encConfig);

    let tsUs = 0;
    const maxFrames = Math.min(frameCount, 300);
    for (let i = 0; i < maxFrames; i++) {
      if (signal?.aborted || encErr) {
        if (i === 0) firstFrame.close();
        return null;
      }
      const img = i === 0 ? firstFrame : (await decoder.decode({ frameIndex: i })).image;
      const durUs = Math.max(20_000, img.duration && img.duration > 0 ? img.duration : 80_000);
      ctx.fillStyle = '#000000';
      ctx.fillRect(0, 0, width, height);
      ctx.drawImage(img as unknown as CanvasImageSource, 0, 0, width, height);
      img.close();

      const vf = new VideoFrame(canvas, { timestamp: tsUs, duration: durUs });
      try {
        encoder.encode(vf, { keyFrame: i === 0 || i % 30 === 0 });
      } finally {
        vf.close();
      }
      tsUs += durUs;
    }

    await encoder.flush();
    muxer.finalize();
    canvas.width = 0;
    canvas.height = 0;
    if (encErr || target.buffer.byteLength === 0) return null;

    return {
      blob: new Blob([target.buffer], { type: 'video/webm' }),
      durationSec: Math.max(0.1, tsUs / 1_000_000),
      width,
      height,
    };
  } catch {
    return null;
  } finally {
    try {
      decoder?.close();
    } catch {
      // Ignore
    }
    try {
      if (encoder && encoder.state !== 'closed') encoder.close();
    } catch {
      // Ignore
    }
  }
};

const tryLoadAnimatedStickerAsVideo = async (
  blob: Blob,
  ext: string,
  videoId: string | null,
  signal?: AbortSignal
): Promise<LoadedClipVideo | null> => {
  const isAnim = await isAnimatedStickerBlob(blob, ext).catch(() => false);
  if (!isAnim || signal?.aborted) return null;

  // 1) Try H.264 MP4 conversion (Chrome) -> full mp4-bytes pipeline
  try {
    const mp4Bytes = await convertAnimatedStickerToMp4Bytes(blob, {
      shouldCancel: () => Boolean(signal?.aborted),
    });
    if (mp4Bytes && mp4Bytes.byteLength > 0 && !signal?.aborted) {
      let durationSec = 0;
      let width = 0;
      let height = 0;
      try {
        const probe = probeMp4Bytes(mp4Bytes);
        durationSec = probe.durationSec;
        width = probe.width;
        height = probe.height;
      } catch {
        // Fallback to video element metadata
      }
      const mp4Blob = bytesToBlob(mp4Bytes, 'video/mp4');
      return {
        videoId: videoId || String(Date.now()),
        author: '',
        desc: '',
        mp4Bytes,
        objectUrl: URL.createObjectURL(mp4Blob),
        fallbackVideoEl: null,
        durationSec,
        width,
        height,
        hasAudio: false,
        sourceMode: 'mp4-bytes',
      };
    }
  } catch {
    // Fall through to VP8 WebM (Firefox)
  }

  // 2) Fallback: VP8 WebM via WebCodecs + webm-muxer (Firefox 130+)
  const webmRes = await tryEncodeAnimatedStickerBlobToWebm(blob, ext, signal);
  if (webmRes && !signal?.aborted) {
    return {
      videoId: videoId || String(Date.now()),
      author: '',
      desc: '',
      mp4Bytes: null,
      objectUrl: URL.createObjectURL(webmRes.blob),
      fallbackVideoEl: null,
      durationSec: webmRes.durationSec,
      width: webmRes.width,
      height: webmRes.height,
      hasAudio: false,
      sourceMode: 'live-element',
    };
  }

  return null;
};

/**
 * Resolves metadata and downloads the source MP4 for the clicked TikTok video.
 * Falls back gracefully to the live `<video>` element if MP4 bytes cannot be fetched directly.
 */
export const loadClipVideo = async (
  ctx: VideoClipContext,
  signal?: AbortSignal
): Promise<LoadedClipVideo> => {
  // Fast path: local Blob (from Sticky Hub or local sticker cache) — instant offline editing
  if (ctx.localBlob && ctx.localBlob.size > 0) {
    const ext = (ctx.localBlobExt || '').toLowerCase();
    const isVideoBlob =
      ctx.localBlob.type.startsWith('video/') || ext === 'mp4' || ext === 'webm';
    if (isVideoBlob) {
      const bytes = await readBlobBytes(ctx.localBlob);
      if (signal?.aborted) {
        throw new DOMException('Aborted', 'AbortError');
      }
      const objectUrl = URL.createObjectURL(ctx.localBlob);
      if (isMp4Bytes(bytes)) {
        let durationSec = 0;
        let width = ctx.videoEl?.videoWidth || 0;
        let height = ctx.videoEl?.videoHeight || 0;
        let hasAudio = true;
        try {
          const probe = probeMp4Bytes(bytes);
          if (probe.durationSec > 0) durationSec = probe.durationSec;
          if (probe.width > 0) width = probe.width;
          if (probe.height > 0) height = probe.height;
          hasAudio = probe.hasAudio;
        } catch {
          // Fallback to preview <video> metadata
        }
        return {
          videoId: ctx.videoId || String(Date.now()),
          author: '',
          desc: '',
          mp4Bytes: bytes,
          objectUrl,
          fallbackVideoEl: ctx.videoEl,
          durationSec,
          width,
          height,
          hasAudio,
          sourceMode: 'mp4-bytes',
        };
      }
      return {
        videoId: ctx.videoId || String(Date.now()),
        author: '',
        desc: '',
        mp4Bytes: null,
        objectUrl,
        fallbackVideoEl: ctx.videoEl,
        durationSec:
          ctx.videoEl && Number.isFinite(ctx.videoEl.duration) ? ctx.videoEl.duration : 0,
        width: ctx.videoEl?.videoWidth || 0,
        height: ctx.videoEl?.videoHeight || 0,
        hasAudio: true,
        sourceMode: 'live-element',
      };
    }

    const animLoaded = await tryLoadAnimatedStickerAsVideo(
      ctx.localBlob,
      ext || 'webp',
      ctx.videoId,
      signal
    );
    if (animLoaded) {
      return animLoaded;
    }

    const objectUrl = URL.createObjectURL(ctx.localBlob);
    return {
      videoId: ctx.videoId || String(Date.now()),
      author: '',
      desc: '',
      mp4Bytes: null,
      objectUrl,
      fallbackVideoEl: null,
      durationSec: 0,
      width: 0,
      height: 0,
      hasAudio: false,
      sourceMode: 'photo',
      mediaType: 'photo',
      photoUrls: [objectUrl],
      initialPhotoIndex: 0,
    };
  }

  // Fast path: TikTok Photo / Photo Carousel post (no <video> stream)
  if (!ctx.videoEl && ctx.photoUrls && ctx.photoUrls.length > 0) {
    const initialIdx = Math.max(
      0,
      Math.min(ctx.photoUrls.length - 1, ctx.initialPhotoIndex ?? 0)
    );
    const activeUrl = ctx.photoUrls[initialIdx];
    const objectUrl = (await fetchPhotoObjectUrl(activeUrl, signal)) || activeUrl;
    if (signal?.aborted) {
      if (objectUrl.startsWith('blob:') && objectUrl !== activeUrl) {
        URL.revokeObjectURL(objectUrl);
      }
      throw new DOMException('Aborted', 'AbortError');
    }
    // If editing a single animated WebP/GIF sticker (e.g. from Chat/Comments), open it in Animated mode with timeline!
    if (ctx.photoUrls.length === 1 && objectUrl.startsWith('blob:')) {
      try {
        const fetchedBlob = await fetch(objectUrl).then((r) => r.blob());
        const animLoaded = await tryLoadAnimatedStickerAsVideo(
          fetchedBlob,
          /\.gif(\?|$)/i.test(activeUrl) ? 'gif' : 'webp',
          ctx.videoId,
          signal
        );
        if (animLoaded) {
          if (objectUrl !== activeUrl) URL.revokeObjectURL(objectUrl);
          return animLoaded;
        }
      } catch {
        // Fall back to static photo mode
      }
    }
    return {
      videoId: ctx.videoId || String(Date.now()),
      author: '',
      desc: '',
      mp4Bytes: null,
      objectUrl,
      fallbackVideoEl: null,
      durationSec: 0,
      width: 0,
      height: 0,
      hasAudio: false,
      sourceMode: 'photo',
      mediaType: 'photo',
      photoUrls: ctx.photoUrls,
      initialPhotoIndex: initialIdx,
    };
  }

  scanDomHydrationVideos();
  requestInterceptorFlush();
  // Give MAIN-world interceptor a brief tick to post any buffered items
  await waitMs(40);
  if (signal?.aborted) {
    throw new DOMException('Aborted', 'AbortError');
  }

  let entry: VideoMediaEntry | undefined = ctx.videoId
    ? videoRegistry.get(ctx.videoId)
    : undefined;

  // If still missing and we have a page URL, fetch page hydration data as guest/user
  if (!entry && ctx.videoPageUrl) {
    const fetched = await fetchEntryFromVideoPage(ctx.videoPageUrl, ctx.videoId, signal);
    if (fetched) {
      entry = fetched;
    }
  }

  // Last resort: if there's only 1 known video on a detail page, match it
  if (!entry && !ctx.videoId && videoRegistry.size === 1) {
    entry = Array.from(videoRegistry.values())[0];
  }

  const candidateUrls: string[] = [];
  if (entry) {
    // Prefer H.264 MP4 URLs first, then remaining sorted URLs
    for (const u of entry.h264Urls) {
      if (!candidateUrls.includes(u)) candidateUrls.push(u);
    }
    for (const u of entry.urls) {
      if (!candidateUrls.includes(u)) candidateUrls.push(u);
    }
  }
  if (ctx.directVideoUrl && !candidateUrls.includes(ctx.directVideoUrl)) {
    candidateUrls.push(ctx.directVideoUrl);
  }

  // Try up to 4 top candidate mirrors to fetch valid MP4 bytes
  const maxAttempts = Math.min(candidateUrls.length, 4);
  for (let i = 0; i < maxAttempts; i++) {
    if (signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }
    const bytes = await fetchValidMp4Bytes(candidateUrls[i], signal);
    if (bytes) {
      let durationSec = entry?.durationSec || 0;
      let width = entry?.width || ctx.videoEl?.videoWidth || 0;
      let height = entry?.height || ctx.videoEl?.videoHeight || 0;
      let hasAudio = true;

      try {
        const probe = probeMp4Bytes(bytes);
        if (probe.durationSec > 0) durationSec = probe.durationSec;
        if (probe.width > 0) width = probe.width;
        if (probe.height > 0) height = probe.height;
        hasAudio = probe.hasAudio;
      } catch {
        // Fallback to video element metadata once loaded in preview
      }

      if (durationSec <= 0 && ctx.videoEl && Number.isFinite(ctx.videoEl.duration)) {
        durationSec = ctx.videoEl.duration;
      }

      const blob = bytesToBlob(bytes, 'video/mp4');
      const objectUrl = URL.createObjectURL(blob);

      return {
        videoId: entry?.id || ctx.videoId || String(Date.now()),
        author: entry?.author || '',
        desc: entry?.desc || '',
        mp4Bytes: bytes,
        objectUrl,
        fallbackVideoEl: ctx.videoEl,
        durationSec,
        width,
        height,
        hasAudio,
        sourceMode: 'mp4-bytes',
      };
    }
  }

  // Fallback: if the live <video> element on page is playable (same-origin MSE blob),
  // still allow preview + GIF / WebM clipping!
  if (
    ctx.videoEl &&
    ctx.videoEl.readyState >= 1 &&
    Number.isFinite(ctx.videoEl.duration) &&
    ctx.videoEl.duration > 0
  ) {
    return {
      videoId: entry?.id || ctx.videoId || String(Date.now()),
      author: entry?.author || '',
      desc: entry?.desc || '',
      mp4Bytes: null,
      objectUrl: null,
      fallbackVideoEl: ctx.videoEl,
      durationSec: ctx.videoEl.duration,
      width: ctx.videoEl.videoWidth || entry?.width || 576,
      height: ctx.videoEl.videoHeight || entry?.height || 1024,
      hasAudio: true,
      sourceMode: 'live-element',
    };
  }

  throw new Error('VIDEO_SOURCE_UNAVAILABLE');
};
