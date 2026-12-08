import {
  extractCommentOriginImagesFromJson,
  MSG_TYPE_COMMENT_IMG_FLUSH,
  MSG_TYPE_COMMENT_IMG_META,
  type CommentOriginImageEntry,
} from './content/commentImageMeta';
import { extractVideoEntriesFromJson, type VideoMediaEntry } from './content/videoMetaExtract';

/**
 * Lightweight MAIN-world passive observer for TikTok Desktop.
 * Clones JSON responses from TikTok's own video/feed/comment APIs and reads hydration script
 * tags to publish video metadata (`playAddr` / H.264 `bitrateInfo`) and full-res comment
 * image URLs (`image_list[].origin_url`) to the content script without modifying any requests.
 */

const MSG_TYPE_META = 'STICKY_VIDEO_META_V1';
const MSG_TYPE_FLUSH = 'STICKY_VIDEO_FLUSH_V1';
const MAX_CACHED_ENTRIES = 200;
const MAX_COMMENT_IMG_ENTRIES = 400;

const VIDEO_API_PATTERNS = [
  '/api/recommend/item_list',
  '/api/explore/item_list',
  '/api/prefetch/explore/item_list',
  '/api/related/item_list',
  '/api/post/item_list',
  '/api/item/detail',
  '/api/search/',
  '/api/favorite/item_list',
  '/api/repost/item_list',
  '/api/follow/feed',
  '/api/friends/',
  '/api/user/detail',
  '/node/share/video',
];

const COMMENT_API_PATTERNS = ['/api/comment/list'];

const isMobileBrowser = (): boolean => {
  const ua = (typeof navigator !== 'undefined' ? navigator.userAgent : '') || '';
  if (/Android|iPhone|iPad|iPod|Mobile/i.test(ua)) return true;
  const hasTouch =
    typeof navigator !== 'undefined' && (navigator.maxTouchPoints > 0 || 'ontouchstart' in window);
  const isPhoneScreen =
    typeof window !== 'undefined' &&
    typeof window.screen !== 'undefined' &&
    Math.min(window.screen.width, window.screen.height) <= 600;
  return hasTouch && isPhoneScreen;
};

const isRelevantApiUrl = (rawUrl: string): boolean => {
  if (!rawUrl) return false;
  const lower = rawUrl.toLowerCase();
  for (const pattern of VIDEO_API_PATTERNS) {
    if (lower.includes(pattern)) return true;
  }
  for (const pattern of COMMENT_API_PATTERNS) {
    if (lower.includes(pattern)) return true;
  }
  return false;
};

const initPageInterceptor = (): void => {
  if (typeof window === 'undefined' || isMobileBrowser()) return;

  const win = window as unknown as Record<string, unknown>;
  if (win.__stickyPageInterceptorLoaded) return;
  win.__stickyPageInterceptorLoaded = true;

  const entryMap = new Map<string, VideoMediaEntry>();
  const commentImgMap = new Map<string, CommentOriginImageEntry>();

  const emitEntries = (entries: VideoMediaEntry[]): void => {
    if (entries.length === 0) return;

    for (const entry of entries) {
      entryMap.set(entry.id, entry);
      if (entryMap.size > MAX_CACHED_ENTRIES) {
        const oldestKey = entryMap.keys().next().value;
        if (oldestKey !== undefined) {
          entryMap.delete(oldestKey);
        }
      }
    }

    try {
      window.postMessage(
        {
          type: MSG_TYPE_META,
          entries,
        },
        window.location.origin
      );
    } catch {
      // Ignore cross-origin postMessage errors
    }
  };

  const emitCommentImageEntries = (entries: CommentOriginImageEntry[]): void => {
    if (entries.length === 0) return;

    for (const entry of entries) {
      commentImgMap.set(entry.assetKey, entry);
      if (commentImgMap.size > MAX_COMMENT_IMG_ENTRIES) {
        const oldestKey = commentImgMap.keys().next().value;
        if (oldestKey !== undefined) {
          commentImgMap.delete(oldestKey);
        }
      }
    }

    try {
      window.postMessage(
        {
          type: MSG_TYPE_COMMENT_IMG_META,
          entries,
        },
        window.location.origin
      );
    } catch {
      // Ignore cross-origin postMessage errors
    }
  };

  const inspectParsedJson = (parsed: unknown, hasVideoHint: boolean, hasCommentHint: boolean): void => {
    if (hasVideoHint) {
      emitEntries(extractVideoEntriesFromJson(parsed));
    }
    if (hasCommentHint) {
      emitCommentImageEntries(extractCommentOriginImagesFromJson(parsed));
    }
  };

  const inspectJsonText = (text: string): void => {
    if (!text || text.length < 40) return;
    const hasVideoHint =
      text.includes('playAddr') || text.includes('bitrateInfo') || text.includes('play_addr');
    const hasCommentHint =
      text.includes('image_list') ||
      text.includes('imageList') ||
      text.includes('origin_url') ||
      text.includes('originUrl');
    if (!hasVideoHint && !hasCommentHint) {
      return;
    }
    try {
      const parsed = JSON.parse(text);
      inspectParsedJson(parsed, hasVideoHint, hasCommentHint);
    } catch {
      // Non-JSON or truncated payload
    }
  };

  const scanHydrationScripts = (): void => {
    try {
      const ids = ['__UNIVERSAL_DATA_FOR_REHYDRATION__', 'SIGI_STATE'];
      for (const id of ids) {
        const script = document.getElementById(id);
        if (script && script.textContent) {
          inspectJsonText(script.textContent);
        }
      }
    } catch {
      // Ignore DOM read errors
    }
  };

  // 1. Passive fetch wrapper
  const origFetch = window.fetch;
  if (typeof origFetch === 'function') {
    window.fetch = function (input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
      let urlStr = '';
      try {
        if (typeof input === 'string') {
          urlStr = input;
        } else if (input instanceof URL) {
          urlStr = input.href;
        } else if (input && typeof (input as Request).url === 'string') {
          urlStr = (input as Request).url;
        }
      } catch {
        urlStr = '';
      }

      const promise = origFetch.call(this, input, init);
      if (isRelevantApiUrl(urlStr)) {
        promise
          .then((res) => {
            if (!res || !res.ok) return;
            const ct = (res.headers?.get('content-type') || '').toLowerCase();
            if (ct && !ct.includes('json') && !ct.includes('text/plain')) return;
            return res
              .clone()
              .text()
              .then(inspectJsonText)
              .catch(() => undefined);
          })
          .catch(() => undefined);
      }
      return promise;
    };
  }

  // 2. Passive XHR wrapper
  const origOpen = XMLHttpRequest.prototype.open;
  const origSend = XMLHttpRequest.prototype.send;
  const xhrUrlMap = new WeakMap<XMLHttpRequest, string>();

  XMLHttpRequest.prototype.open = function (
    method: string,
    url: string | URL,
    async?: boolean,
    username?: string | null,
    password?: string | null
  ): void {
    try {
      xhrUrlMap.set(this, typeof url === 'string' ? url : url.href);
    } catch {
      // Ignore
    }
    if (async === undefined) {
      origOpen.call(this, method, url, true);
    } else {
      origOpen.call(this, method, url, async, username ?? null, password ?? null);
    }
  };

  XMLHttpRequest.prototype.send = function (
    body?: Document | XMLHttpRequestBodyInit | null
  ): void {
    const urlStr = xhrUrlMap.get(this) || '';
    if (isRelevantApiUrl(urlStr)) {
      this.addEventListener(
        'load',
        () => {
          try {
            if (this.status >= 200 && this.status < 300) {
              if (this.responseType === '' || this.responseType === 'text') {
                inspectJsonText(this.responseText);
              } else if (this.responseType === 'json' && this.response) {
                inspectParsedJson(this.response, true, true);
              }
            }
          } catch {
            // Ignore XHR read errors
          }
        },
        { once: true }
      );
    }
    origSend.call(this, body);
  };

  // 3. Respond to flush/rescan requests from content script
  window.addEventListener('message', (event: MessageEvent) => {
    if (event.source !== window) return;
    const data = event.data as { type?: string } | null;
    if (data?.type !== MSG_TYPE_FLUSH && data?.type !== MSG_TYPE_COMMENT_IMG_FLUSH) return;

    scanHydrationScripts();
    if (data.type === MSG_TYPE_FLUSH && entryMap.size > 0) {
      try {
        window.postMessage(
          {
            type: MSG_TYPE_META,
            entries: Array.from(entryMap.values()),
          },
          window.location.origin
        );
      } catch {
        // Ignore
      }
    }
    if (data.type === MSG_TYPE_COMMENT_IMG_FLUSH && commentImgMap.size > 0) {
      try {
        window.postMessage(
          {
            type: MSG_TYPE_COMMENT_IMG_META,
            entries: Array.from(commentImgMap.values()),
          },
          window.location.origin
        );
      } catch {
        // Ignore
      }
    }
  });

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', scanHydrationScripts, { once: true });
  } else {
    scanHydrationScripts();
  }
};

initPageInterceptor();
