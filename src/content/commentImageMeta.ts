import { isNewerStickerUrl, isStickerUrlExpired } from './storage';

export interface CommentOriginImageEntry {
  assetKey: string;
  originUrl: string;
}

export const MSG_TYPE_COMMENT_IMG_META = 'STICKY_COMMENT_IMG_META_V1';
export const MSG_TYPE_COMMENT_IMG_FLUSH = 'STICKY_COMMENT_IMG_FLUSH_V1';

const MAX_COMMENT_IMAGE_REGISTRY = 400;
const ASSET_KEY_PATTERN = /^[A-Za-z0-9_-]{12,128}$/;

const commentOriginMap = new Map<string, string>();
let commentBridgeInitialized = false;

/**
 * Extracts the stable TikTok Object Storage asset hash from a CDN URL or TOS URI.
 * Example:
 *   "https://p19-comment-sign-sg.tiktokcdn.com/tos-alisg-i-zt8igodiya-sg/df1b792349ca40868e52c6156922427f~tplv-jj85edgx6n-image-medium.jpeg?..."
 *   -> "df1b792349ca40868e52c6156922427f"
 */
export const extractImageAssetKey = (rawUrlOrUri: string | null | undefined): string | null => {
  if (!rawUrlOrUri || typeof rawUrlOrUri !== 'string') return null;
  const trimmed = rawUrlOrUri.trim();
  if (!trimmed) return null;

  let pathPart = trimmed;
  try {
    if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
      pathPart = new URL(trimmed).pathname;
    } else {
      pathPart = trimmed.split(/[?#]/)[0];
    }
  } catch {
    pathPart = trimmed.split(/[?#]/)[0];
  }

  const segments = pathPart.split('/').filter(Boolean);
  if (segments.length === 0) return null;
  const lastSeg = segments[segments.length - 1];
  if (!lastSeg) return null;

  const tildeIdx = lastSeg.indexOf('~');
  let base = tildeIdx !== -1 ? lastSeg.slice(0, tildeIdx) : lastSeg;
  base = base.replace(/\.(?:jpe?g|png|webp|gif|heic|heif|avif)$/i, '');

  if (!ASSET_KEY_PATTERN.test(base)) return null;
  return base;
};

const isBrowserDecodableImageUrl = (rawUrl: string): number => {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return 0;
    const lowerPath = parsed.pathname.toLowerCase();
    // Avoid HEIC/HEIF/AVIF since desktop browsers/canvas cannot reliably decode or export them
    if (/\.(?:heic|heif|avif)$/.test(lowerPath)) return 0;
    if (/\.(?:jpe?g|png|webp|gif)$/.test(lowerPath)) {
      if (/image-origin|~noop/.test(lowerPath)) return 4;
      if (!/image-medium|thumb|crop/.test(lowerPath)) return 3;
      return 2;
    }
    return 1;
  } catch {
    return 0;
  }
};

const pickBestDecodableUrl = (urlList: unknown): string | null => {
  if (!Array.isArray(urlList)) return null;
  let bestUrl: string | null = null;
  let bestScore = 0;

  for (const item of urlList) {
    if (typeof item !== 'string' || !item) continue;
    const score = isBrowserDecodableImageUrl(item);
    if (score > bestScore) {
      bestScore = score;
      bestUrl = item;
    }
  }
  return bestUrl;
};

const extractUrlHolder = (
  holder: unknown
): { uri?: string; url: string | null } | null => {
  if (!holder || typeof holder !== 'object') return null;
  const obj = holder as Record<string, unknown>;
  const urlList = obj.url_list ?? obj.urlList;
  const url = pickBestDecodableUrl(urlList);
  const uri = typeof obj.uri === 'string' ? obj.uri : undefined;
  if (!url && !uri) return null;
  return { uri, url };
};

/**
 * Extracts `{ assetKey, originUrl }` entries from TikTok `/api/comment/list` or hydration JSON.
 * Pure, cycle-safe, bounded DFS suitable for both MAIN-world pageInterceptor and content script.
 */
export const extractCommentOriginImagesFromJson = (data: unknown): CommentOriginImageEntry[] => {
  if (!data || typeof data !== 'object') return [];

  const found = new Map<string, string>();
  const visited = new Set<object>();
  const MAX_DEPTH = 16;
  const MAX_ENTRIES = 200;

  const recordCandidate = (originUrl: string | null, ...keyHints: Array<string | undefined>) => {
    if (!originUrl || found.size >= MAX_ENTRIES) return;
    let key = extractImageAssetKey(originUrl);
    if (!key) {
      for (const hint of keyHints) {
        key = extractImageAssetKey(hint);
        if (key) break;
      }
    }
    if (!key) return;
    const existing = found.get(key);
    if (!existing || isNewerStickerUrl(originUrl, existing)) {
      found.set(key, originUrl);
    }
  };

  const inspectImageItem = (item: unknown) => {
    if (!item || typeof item !== 'object') return;
    const rec = item as Record<string, unknown>;

    const originHolder = extractUrlHolder(rec.origin_url ?? rec.originUrl);
    const cropHolder = extractUrlHolder(rec.crop_url ?? rec.cropUrl);
    const mediumHolder = extractUrlHolder(rec.medium_url ?? rec.mediumUrl);

    if (originHolder?.url) {
      recordCandidate(
        originHolder.url,
        originHolder.uri,
        cropHolder?.uri,
        cropHolder?.url ?? undefined,
        mediumHolder?.uri,
        mediumHolder?.url ?? undefined
      );
    }
  };

  const inspectStickerItem = (item: unknown) => {
    if (!item || typeof item !== 'object') return;
    const rec = item as Record<string, unknown>;
    const animateHolder = extractUrlHolder(rec.animate_url ?? rec.animateUrl);
    const staticHolder = extractUrlHolder(rec.static_url ?? rec.staticUrl);
    if (animateHolder?.url) {
      recordCandidate(animateHolder.url, animateHolder.uri, staticHolder?.uri);
    } else if (staticHolder?.url) {
      recordCandidate(staticHolder.url, staticHolder.uri);
    }
  };

  const walk = (node: unknown, depth: number) => {
    if (depth > MAX_DEPTH || !node || typeof node !== 'object' || found.size >= MAX_ENTRIES) {
      return;
    }
    if (visited.has(node as object)) return;
    visited.add(node as object);

    if (Array.isArray(node)) {
      for (const item of node) {
        walk(item, depth + 1);
      }
      return;
    }

    const obj = node as Record<string, unknown>;
    const imageList = obj.image_list ?? obj.imageList;
    if (Array.isArray(imageList)) {
      for (const imgItem of imageList) {
        inspectImageItem(imgItem);
      }
    }

    const sticker = obj.sticker ?? obj.sticker_info ?? obj.stickerInfo;
    if (sticker && typeof sticker === 'object') {
      inspectStickerItem(sticker);
    }

    // Direct origin_url object on a comment media node
    if (obj.origin_url || obj.originUrl) {
      inspectImageItem(obj);
    }

    for (const key of Object.keys(obj)) {
      const val = obj[key];
      if (val && typeof val === 'object') {
        walk(val, depth + 1);
      }
    }
  };

  walk(data, 0);
  return Array.from(found.entries()).map(([assetKey, originUrl]) => ({ assetKey, originUrl }));
};

export const registerCommentOriginImages = (entries: CommentOriginImageEntry[]): void => {
  for (const entry of entries) {
    if (!entry || !entry.assetKey || !entry.originUrl) continue;
    if (isBrowserDecodableImageUrl(entry.originUrl) <= 0) continue;

    const existing = commentOriginMap.get(entry.assetKey);
    if (!existing || isNewerStickerUrl(entry.originUrl, existing)) {
      commentOriginMap.set(entry.assetKey, entry.originUrl);
      if (commentOriginMap.size > MAX_COMMENT_IMAGE_REGISTRY) {
        const oldestKey = commentOriginMap.keys().next().value;
        if (oldestKey !== undefined) {
          commentOriginMap.delete(oldestKey);
        }
      }
    }
  }
};

/**
 * Resolves a DOM comment image URL (typically `~tplv-...-image-medium.jpeg`) to its full-res
 * signed `origin_url` when intercepted from TikTok's comment API, falling back seamlessly to
 * `domUrl` otherwise.
 */
export const resolveBestCommentImageUrl = (domUrl: string): string => {
  if (!domUrl) return domUrl;
  if (/image-origin|~noop/i.test(domUrl)) {
    return domUrl;
  }

  const assetKey = extractImageAssetKey(domUrl);
  if (!assetKey) return domUrl;

  const originUrl = commentOriginMap.get(assetKey);
  if (!originUrl || isStickerUrlExpired(originUrl)) {
    return domUrl;
  }
  return originUrl;
};

const scanHydrationCommentImages = (): void => {
  if (typeof document === 'undefined') return;
  const ids = ['__UNIVERSAL_DATA_FOR_REHYDRATION__', 'SIGI_STATE'];
  for (const id of ids) {
    const script = document.getElementById(id);
    if (!script?.textContent || !script.textContent.includes('image_list')) continue;
    try {
      const parsed = JSON.parse(script.textContent);
      const entries = extractCommentOriginImagesFromJson(parsed);
      if (entries.length > 0) {
        registerCommentOriginImages(entries);
      }
    } catch {
      // Ignore malformed hydration payloads
    }
  }
};

export const initCommentImageBridge = (): void => {
  if (commentBridgeInitialized || typeof window === 'undefined') return;
  commentBridgeInitialized = true;

  window.addEventListener('message', (event: MessageEvent) => {
    if (event.source !== window) return;
    const data = event.data as { type?: string; entries?: CommentOriginImageEntry[] } | null;
    if (data?.type === MSG_TYPE_COMMENT_IMG_META && Array.isArray(data.entries)) {
      registerCommentOriginImages(data.entries);
    }
  });

  scanHydrationCommentImages();
  try {
    window.postMessage({ type: MSG_TYPE_COMMENT_IMG_FLUSH }, window.location.origin);
  } catch {
    // Ignore postMessage failure in restricted contexts
  }
};

export const clearCommentImageRegistryForTests = (): void => {
  commentOriginMap.clear();
  commentBridgeInitialized = false;
};
