/**
 * Pure, zero-DOM TikTok video metadata & MP4 URL extraction utilities.
 * Shared between the MAIN-world page interceptor and the content script.
 */

export interface VideoMediaEntry {
  id: string;
  urls: string[];
  h264Urls: string[];
  durationSec: number;
  width: number;
  height: number;
  author: string;
  desc: string;
  coverUrl: string;
  discoveredAt: number;
}

interface CandidateUrlScore {
  url: string;
  isH264: boolean;
  isSameSiteTikTok: boolean;
  isPlayAddr: boolean;
  isDownloadAddr: boolean;
  isElementaryStream: boolean;
  resolutionShortSide: number;
  bitrate: number;
}

const VIDEO_ID_IN_URL_RE = /\/(?:video|photo|v)\/(\d{15,22})(?:[/?#]|$)/i;
const XG_WRAPPER_ID_RE = /xgwrapper-\d+-(\d{15,22})/i;
const RAW_VIDEO_ID_RE = /^\d{15,22}$/;

export const extractVideoIdFromUrl = (url: string | null | undefined): string | null => {
  if (!url) return null;
  const match = url.match(VIDEO_ID_IN_URL_RE);
  return match ? match[1] : null;
};

export const extractVideoIdFromString = (text: string | null | undefined): string | null => {
  if (!text) return null;
  const trimmed = text.trim();
  if (RAW_VIDEO_ID_RE.test(trimmed)) return trimmed;
  const urlMatch = trimmed.match(VIDEO_ID_IN_URL_RE);
  if (urlMatch) return urlMatch[1];
  const xgMatch = trimmed.match(XG_WRAPPER_ID_RE);
  if (xgMatch) return xgMatch[1];
  return null;
};

export const isSameSiteTikTokMediaUrl = (rawUrl: string): boolean => {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
    const host = parsed.hostname.toLowerCase();
    return host === 'tiktok.com' || host.endsWith('.tiktok.com');
  } catch {
    return false;
  }
};

export const isValidHttpVideoUrl = (rawUrl: unknown): rawUrl is string => {
  if (typeof rawUrl !== 'string') return false;
  const trimmed = rawUrl.trim();
  if (!trimmed.startsWith('https://') && !trimmed.startsWith('http://')) return false;
  if (trimmed.includes('.m3u8') || trimmed.includes('.mpd')) return false;
  return true;
};

const isElementaryDashStreamUrl = (url: string): boolean => {
  const lower = url.toLowerCase();
  return (
    lower.includes('/media-video-') ||
    lower.includes('/media-audio-') ||
    lower.includes('mime_type=audio_')
  );
};

const normalizeCodecIsH264 = (codec: unknown): boolean => {
  if (typeof codec !== 'string') return false;
  const lower = codec.toLowerCase();
  return lower.includes('h264') || lower.includes('avc');
};

const collectUrlsFromAddrField = (field: unknown): string[] => {
  const out: string[] = [];
  if (typeof field === 'string') {
    if (isValidHttpVideoUrl(field)) out.push(field.trim());
    return out;
  }
  if (Array.isArray(field)) {
    for (const item of field) {
      if (isValidHttpVideoUrl(item)) out.push(item.trim());
    }
    return out;
  }
  if (field && typeof field === 'object') {
    const rec = field as Record<string, unknown>;
    const list = rec.UrlList ?? rec.urlList ?? rec.url_list;
    if (Array.isArray(list)) {
      for (const item of list) {
        if (isValidHttpVideoUrl(item)) out.push(item.trim());
      }
    }
  }
  return out;
};

const GEAR_RESOLUTION_RE = /(?:^|[_-])(360|480|540|576|720|1080|1440|2160)(?:[_-]|$)/;

const extractResolutionShortSide = (
  variant?: Record<string, unknown>,
  addrObj?: unknown,
  fallbackW = 0,
  fallbackH = 0
): number => {
  const readDims = (obj: unknown): number => {
    if (!obj || typeof obj !== 'object') return 0;
    const rec = obj as Record<string, unknown>;
    const w = Number(rec.Width ?? rec.width ?? 0);
    const h = Number(rec.Height ?? rec.height ?? 0);
    if (Number.isFinite(w) && Number.isFinite(h) && w > 0 && h > 0) {
      return Math.min(w, h);
    }
    return 0;
  };

  const fromAddr = readDims(addrObj);
  if (fromAddr > 0) return fromAddr;

  const fromVariant = readDims(variant);
  if (fromVariant > 0) return fromVariant;

  const gear = String(variant?.GearName ?? variant?.gear_name ?? '');
  const gearMatch = gear.match(GEAR_RESOLUTION_RE);
  if (gearMatch) {
    return Number(gearMatch[1]) || 0;
  }

  if (fallbackW > 0 && fallbackH > 0) {
    return Math.min(fallbackW, fallbackH);
  }
  return 0;
};

const scoreCandidate = (c: CandidateUrlScore): number => {
  let score = 0;
  // Strongly avoid DASH elementary streams (audio-only or video-only) when muxed MP4 exists
  if (!c.isElementaryStream) score += 100_000;
  // Strongly prefer H.264 / AVC for universal Chrome + Firefox compatibility
  if (c.isH264) score += 20_000;
  // Strongly prefer *.tiktok.com hosts (already covered by same-site cookies & host_permissions)
  if (c.isSameSiteTikTok) score += 10_000;
  // Prefer playAddr over downloadAddr (usually unwatermarked)
  if (c.isPlayAddr) score += 2_000;
  if (c.isDownloadAddr) score -= 5_000;
  // Prefer highest real resolution available within compatible variants (e.g. 1080p > 720p > 540p)
  if (c.resolutionShortSide > 0) {
    score += Math.min(2_160, Math.round(c.resolutionShortSide)) * 4;
  }
  // Use bitrate as tie-breaker within the same resolution tier
  if (c.bitrate > 0) {
    score += Math.min(1_000, Math.round(c.bitrate / 4_000));
  }
  return score;
};

export const sortCandidateVideoUrls = (
  candidates: CandidateUrlScore[]
): { urls: string[]; h264Urls: string[] } => {
  const bestByUrl = new Map<string, CandidateUrlScore>();

  for (const cand of candidates) {
    const existing = bestByUrl.get(cand.url);
    if (!existing || scoreCandidate(cand) > scoreCandidate(existing)) {
      bestByUrl.set(cand.url, cand);
    }
  }

  const sorted = Array.from(bestByUrl.values()).sort(
    (a, b) => scoreCandidate(b) - scoreCandidate(a)
  );

  // Filter out pure audio elementary streams altogether
  const filtered = sorted.filter(
    (c) => !c.url.toLowerCase().includes('/media-audio-') && !c.url.toLowerCase().includes('mime_type=audio_')
  );

  const urls = filtered.map((c) => c.url);
  const h264Urls = filtered
    .filter((c) => c.isH264 && !c.isElementaryStream)
    .map((c) => c.url);

  return { urls, h264Urls };
};

const extractAuthorName = (item: Record<string, unknown>): string => {
  const author = item.author;
  if (typeof author === 'string' && author.trim()) {
    return author.trim();
  }
  if (author && typeof author === 'object') {
    const rec = author as Record<string, unknown>;
    const uniqueId = rec.uniqueId ?? rec.unique_id ?? rec.nickname;
    if (typeof uniqueId === 'string' && uniqueId.trim()) {
      return uniqueId.trim();
    }
  }
  return '';
};

const extractCoverUrl = (video: Record<string, unknown>): string => {
  const candidates = [
    video.originCover,
    video.cover,
    video.dynamicCover,
    video.origin_cover,
  ];
  for (const field of candidates) {
    const list = collectUrlsFromAddrField(field);
    if (list.length > 0) return list[0];
  }
  return '';
};

const extractEntryFromItemObject = (
  item: Record<string, unknown>,
  now: number
): VideoMediaEntry | null => {
  const rawId = item.id ?? item.aweme_id ?? item.itemId;
  const id =
    typeof rawId === 'string'
      ? rawId.trim()
      : typeof rawId === 'number' && Number.isFinite(rawId)
        ? String(rawId)
        : '';

  if (!RAW_VIDEO_ID_RE.test(id)) return null;

  const videoObj = item.video;
  if (!videoObj || typeof videoObj !== 'object') return null;
  const video = videoObj as Record<string, unknown>;

  const candidates: CandidateUrlScore[] = [];
  const topCodecIsH264 = normalizeCodecIsH264(video.codecType ?? video.codec_type);
  const topBitrate = typeof video.bitrate === 'number' ? video.bitrate : 0;
  const topWidth = Number(video.width ?? 0) || 0;
  const topHeight = Number(video.height ?? 0) || 0;
  const topShortSide = topWidth > 0 && topHeight > 0 ? Math.min(topWidth, topHeight) : 0;

  // 1. bitrateInfo variants (preferred because CodecType & resolution are explicit!)
  const bitrateInfo = video.bitrateInfo ?? video.bit_rate;
  if (Array.isArray(bitrateInfo)) {
    for (const rawVariant of bitrateInfo) {
      if (!rawVariant || typeof rawVariant !== 'object') continue;
      const variant = rawVariant as Record<string, unknown>;
      const format = String(variant.Format ?? variant.format ?? 'mp4').toLowerCase();
      if (format && format !== 'mp4' && !format.includes('mp4')) continue;

      const codec = variant.CodecType ?? variant.codec_type ?? variant.GearName ?? '';
      const isH264 = normalizeCodecIsH264(codec);
      const bitrate = typeof variant.Bitrate === 'number'
        ? variant.Bitrate
        : typeof variant.bit_rate === 'number'
          ? variant.bit_rate
          : 0;
      const addrObj = variant.PlayAddr ?? variant.play_addr ?? variant.playAddr;
      const resolutionShortSide = extractResolutionShortSide(variant, addrObj, topWidth, topHeight);
      const urls = collectUrlsFromAddrField(addrObj);
      for (const url of urls) {
        candidates.push({
          url,
          isH264,
          isSameSiteTikTok: isSameSiteTikTokMediaUrl(url),
          isPlayAddr: true,
          isDownloadAddr: false,
          isElementaryStream: isElementaryDashStreamUrl(url),
          resolutionShortSide,
          bitrate,
        });
      }
    }
  }

  // 2. Direct playAddr / play_addr
  for (const url of collectUrlsFromAddrField(video.playAddr ?? video.play_addr)) {
    candidates.push({
      url,
      isH264: topCodecIsH264 || !String(video.codecType ?? '').toLowerCase().includes('h265'),
      isSameSiteTikTok: isSameSiteTikTokMediaUrl(url),
      isPlayAddr: true,
      isDownloadAddr: false,
      isElementaryStream: isElementaryDashStreamUrl(url),
      resolutionShortSide: topShortSide,
      bitrate: topBitrate,
    });
  }

  // 3. Fallback downloadAddr / download_addr
  for (const url of collectUrlsFromAddrField(video.downloadAddr ?? video.download_addr)) {
    candidates.push({
      url,
      isH264: topCodecIsH264,
      isSameSiteTikTok: isSameSiteTikTokMediaUrl(url),
      isPlayAddr: false,
      isDownloadAddr: true,
      isElementaryStream: isElementaryDashStreamUrl(url),
      resolutionShortSide: topShortSide,
      bitrate: topBitrate,
    });
  }

  if (candidates.length === 0) return null;

  const { urls, h264Urls } = sortCandidateVideoUrls(candidates);
  if (urls.length === 0) return null;

  const rawDuration = Number(video.duration ?? 0);
  // Some mobile APIs report duration in milliseconds (> 3600)
  const durationSec =
    Number.isFinite(rawDuration) && rawDuration > 0
      ? rawDuration > 3600
        ? rawDuration / 1000
        : rawDuration
      : 0;

  const width = Number(video.width ?? 0) || 0;
  const height = Number(video.height ?? 0) || 0;
  const desc = typeof item.desc === 'string' ? item.desc.trim() : '';

  return {
    id,
    urls,
    h264Urls,
    durationSec,
    width,
    height,
    author: extractAuthorName(item),
    desc,
    coverUrl: extractCoverUrl(video),
    discoveredAt: now,
  };
};

/**
 * Recursively extracts all TikTok video entries from any parsed JSON payload
 * (feed API response, item detail API, or `__UNIVERSAL_DATA_FOR_REHYDRATION__`).
 */
export const extractVideoEntriesFromJson = (
  root: unknown,
  now = Date.now()
): VideoMediaEntry[] => {
  const byId = new Map<string, VideoMediaEntry>();
  const visited = new WeakSet<object>();

  const walk = (node: unknown, depth: number): void => {
    if (!node || typeof node !== 'object' || depth > 14) return;
    if (visited.has(node)) return;
    visited.add(node);

    if (Array.isArray(node)) {
      for (let i = 0; i < node.length; i++) {
        walk(node[i], depth + 1);
      }
      return;
    }

    const rec = node as Record<string, unknown>;
    if ('video' in rec && ('id' in rec || 'aweme_id' in rec || 'itemId' in rec)) {
      const entry = extractEntryFromItemObject(rec, now);
      if (entry) {
        const existing = byId.get(entry.id);
        if (!existing || entry.urls.length > existing.urls.length) {
          byId.set(entry.id, entry);
        }
      }
    }

    for (const value of Object.values(rec)) {
      if (value && typeof value === 'object') {
        walk(value, depth + 1);
      }
    }
  };

  walk(root, 0);
  return Array.from(byId.values());
};

const extractScriptJsonById = (html: string, scriptId: string): unknown | null => {
  const idToken = `id="${scriptId}"`;
  let idx = html.indexOf(idToken);
  if (idx === -1) {
    idx = html.indexOf(`id='${scriptId}'`);
  }
  if (idx === -1) return null;

  const openEnd = html.indexOf('>', idx);
  if (openEnd === -1) return null;
  const closeStart = html.indexOf('</script>', openEnd + 1);
  if (closeStart === -1) return null;

  const rawJson = html.slice(openEnd + 1, closeStart).trim();
  if (!rawJson) return null;
  try {
    return JSON.parse(rawJson);
  } catch {
    return null;
  }
};

/**
 * Extracts video entries from raw TikTok HTML (`__UNIVERSAL_DATA_FOR_REHYDRATION__` or `SIGI_STATE`).
 */
export const extractVideoEntriesFromHtml = (html: string, now = Date.now()): VideoMediaEntry[] => {
  if (!html) return [];
  const universal = extractScriptJsonById(html, '__UNIVERSAL_DATA_FOR_REHYDRATION__');
  if (universal) {
    const entries = extractVideoEntriesFromJson(universal, now);
    if (entries.length > 0) return entries;
  }
  const sigi = extractScriptJsonById(html, 'SIGI_STATE');
  if (sigi) {
    return extractVideoEntriesFromJson(sigi, now);
  }
  return [];
};
