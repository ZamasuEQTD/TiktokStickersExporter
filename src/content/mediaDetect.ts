import { TIKTOK_SELECTORS } from './selectors';

export type DetectedMediaSource = 'chat' | 'comment';
export type DetectedMediaKind = 'sticker' | 'image';

export interface DetectedMediaTarget {
  img: HTMLImageElement;
  source: DetectedMediaSource;
  kind: DetectedMediaKind;
}

const CHAT_IMAGE_ALT_SET = new Set([
  'photo',
  'image',
  'picture',
  'media',
  'imagen',
  'foto',
  'chat photo',
  'chat image',
  'media message',
  'dm photo',
  'dm image',
]);

const COMMENT_EXACT_DATA_E2E = new Set([
  'comment-thumbnail',
  'comment-image',
  'comment-photo',
  'comment-sticker',
  'comment-photo-preview',
  'comment-image-preview',
]);

const TIKTOK_MEDIA_CDN_REGEX = /(?:tiktokcdn|ibyteimg|byteoversea|ibytedns|ttwstatic)/i;
const CHAT_IMAGE_CLASS_REGEX =
  /(?:ImageMessage|PhotoMessage|MediaMessage|ImgMessage|DivImage|ImageWrapper|ImageContainer|PhotoWrapper|PhotoContainer|ImagePreview|Lightbox|StickerMessage|DivSticker)/i;
const AVATAR_OR_EMOJI_CLASS_REGEX = /(?:avatar|profilepic|userhead|emoji)/i;
const PICKER_ANCESTOR_SELECTOR =
  '[class*="StickerPicker"], [class*="EmojiPicker"], [class*="PickerContainer"], [data-e2e*="sticker-panel"], [data-e2e*="emoji"]';
const VIDEO_SHARE_ANCESTOR_SELECTOR =
  'a[href*="/video/"], a[href*="/photo/"], a[href*="/@"], [class*="VideoCard"], [class*="VideoCover"], [class*="VideoMessage"], [class*="AwemeCard"], [class*="ShareCard"], [class*="PostCard"], [class*="LinkCard"], [data-e2e*="video-card"], [data-e2e*="message-video"]';
const CHAT_MESSAGE_ITEM_SELECTOR =
  '[data-e2e*="chat-item"], [data-e2e*="message-item"], div[class*="MessageItem"], div[class*="DivItemWrapper"], div[class*="ChatItem"], div[class*="DivChatMessage"], div[class*="MessageContent"]';
const CHAT_ACTIVE_AREA_SELECTOR =
  `${TIKTOK_SELECTORS.chatContainerClosest}, [data-e2e="chat-message-list"], [data-e2e="chat-room-content"], [data-e2e*="dm-chat"], [data-e2e*="message-list"], div[class*="DivMessageList"], div[class*="MessageList"], ${CHAT_MESSAGE_ITEM_SELECTOR}`;
const CHAT_STRICT_EXCLUDED_SELECTOR =
  '[data-e2e="dm-new-conversation-list"], div[class*="DivConversationList"], div[data-conversation-id], div[class*="--DivChatHeader"], div[class*="ChatHeader"], [data-e2e="chat-header"]';
const CHAT_PREVIEW_MODAL_SELECTOR =
  '[role="dialog"], [class*="Preview"], [class*="Lightbox"], [class*="ImageModal"]';

export const isSupportedMediaSrc = (src: string | null | undefined): boolean => {
  if (!src || typeof src !== 'string') return false;
  const trimmed = src.trim();
  if (!trimmed) return false;
  if (trimmed.startsWith('data:image/svg')) return false;
  return (
    trimmed.startsWith('https://') ||
    trimmed.startsWith('http://') ||
    trimmed.startsWith('blob:') ||
    trimmed.startsWith('data:image/')
  );
};

export const isInsideOwnUi = (el: Element): boolean => {
  return Boolean(el.closest(TIKTOK_SELECTORS.ownModalRoot));
};

export const isAvatarOrUiIcon = (img: HTMLImageElement): boolean => {
  const src = img.getAttribute('src') || img.src || '';
  if (/(?:\/avatars\/|-avt-|\/emoji\/|twemoji)/i.test(src)) {
    return true;
  }

  const alt = (img.alt || '').trim().toLowerCase();
  if (alt === 'avatar' || alt === 'profile' || alt === 'emoji' || alt.includes('avatar')) {
    return true;
  }

  let cur: Element | null = img;
  for (let depth = 0; depth < 4 && cur && cur !== document.body; depth++) {
    const e2e = (cur.getAttribute('data-e2e') || '').toLowerCase();
    if (e2e.includes('avatar') || e2e === 'profile-icon') {
      return true;
    }
    const cls = typeof cur.className === 'string' ? cur.className : '';
    if (cls && AVATAR_OR_EMOJI_CLASS_REGEX.test(cls)) {
      return true;
    }
    cur = cur.parentElement;
  }

  return false;
};

const passesMinSizeIfLaidOut = (img: HTMLImageElement, minPx: number): boolean => {
  const rect = typeof img.getBoundingClientRect === 'function' ? img.getBoundingClientRect() : null;
  const maxW = Math.max(rect?.width ?? 0, img.naturalWidth || 0);
  const maxH = Math.max(rect?.height ?? 0, img.naturalHeight || 0);
  // In jsdom / before layout or lazy-load completes, both may be 0 -> allow
  if (maxW === 0 && maxH === 0) return true;
  return maxW >= minPx && maxH >= minPx;
};

const hasMatchingAncestorClass = (img: HTMLImageElement, regex: RegExp, maxDepth = 3): boolean => {
  let cur: Element | null = img;
  for (let depth = 0; depth <= maxDepth && cur && cur !== document.body; depth++) {
    const cls = typeof cur.className === 'string' ? cur.className : '';
    if (cls && regex.test(cls)) return true;
    cur = cur.parentElement;
  }
  return false;
};

/**
 * Returns true if `img` is a downloadable chat sticker OR chat photo/image
 * (works both on `/messages` and inside TikTok's floating DM chat drawer on video/feed pages).
 * Excludes conversation list avatars, chat header avatars, shared video cards, comment media, pickers, and Sticky's own UI.
 */
export const isChatMediaImage = (img: HTMLImageElement): boolean => {
  if (!isSupportedMediaSrc(img.src)) return false;
  if (isInsideOwnUi(img)) return false;
  if (img.closest(PICKER_ANCESTOR_SELECTOR)) return false;
  if (img.closest(TIKTOK_SELECTORS.commentContainer)) return false;
  if (isCommentMediaImage(img)) return false;

  // Classic chat stickers are always accepted (both on /messages and in floating DM chat drawers)
  if (img.alt === 'sticker') {
    return true;
  }

  if (img.closest(CHAT_STRICT_EXCLUDED_SELECTOR)) return false;
  if (img.closest('nav')) return false;

  const inChatArea = Boolean(img.closest(CHAT_ACTIVE_AREA_SELECTOR));

  // Only exclude generic drawer/aside wrappers when NOT inside an active chat message area
  if (!inChatArea && img.closest('div[class*="DivMessageDrawerContainer"], aside')) {
    return false;
  }
  if (isAvatarOrUiIcon(img)) return false;
  if (img.closest(VIDEO_SHARE_ANCESTOR_SELECTOR)) return false;
  if (!passesMinSizeIfLaidOut(img, 48)) return false;

  const onMessagesRoute =
    typeof window !== 'undefined' && window.location.pathname.startsWith('/messages');
  const inPreviewDialog = onMessagesRoute && Boolean(img.closest(CHAT_PREVIEW_MODAL_SELECTOR));
  if (!inChatArea && !inPreviewDialog) return false;

  const altLower = (img.alt || '').trim().toLowerCase();
  if (CHAT_IMAGE_ALT_SET.has(altLower)) {
    return true;
  }

  const e2e = (img.getAttribute('data-e2e') || '').toLowerCase();
  if (
    e2e &&
    /(?:image|photo|thumbnail|media|picture|sticker)/i.test(e2e) &&
    !/(?:avatar|video|cover)/i.test(e2e)
  ) {
    return true;
  }

  if (hasMatchingAncestorClass(img, CHAT_IMAGE_CLASS_REGEX, 3)) {
    return true;
  }

  if (
    inChatArea &&
    TIKTOK_MEDIA_CDN_REGEX.test(img.src) &&
    Boolean(img.closest(CHAT_MESSAGE_ITEM_SELECTOR))
  ) {
    return true;
  }

  return false;
};

/**
 * Returns true if `img` is a downloadable comment photo, enlarged comment preview, or comment sticker.
 */
export const isCommentMediaImage = (img: HTMLImageElement): boolean => {
  if (!isSupportedMediaSrc(img.src)) return false;
  if (isInsideOwnUi(img)) return false;
  if (isAvatarOrUiIcon(img)) return false;
  if (img.closest(PICKER_ANCESTOR_SELECTOR)) return false;

  const e2e = (img.getAttribute('data-e2e') || '').toLowerCase();
  if (
    COMMENT_EXACT_DATA_E2E.has(e2e) ||
    (e2e.startsWith('comment-') && /(?:thumbnail|image|photo|sticker)/i.test(e2e))
  ) {
    return true;
  }

  // TikTok comment image CDN host (covers both inline thumbnail AND clicked lightbox preview)
  if (/comment-sign/i.test(img.src) && passesMinSizeIfLaidOut(img, 40)) {
    return true;
  }

  // Enlarged comment photo preview modal even when CDN host does not contain "comment-sign"
  if (
    /(?:image-origin|image-medium)/i.test(img.src) &&
    Boolean(img.closest(CHAT_PREVIEW_MODAL_SELECTOR)) &&
    passesMinSizeIfLaidOut(img, 60)
  ) {
    return true;
  }

  // Stickers rendered inside comment threads
  if (img.alt === 'sticker' && Boolean(img.closest(TIKTOK_SELECTORS.commentContainer))) {
    return true;
  }

  return false;
};

/**
 * Returns all downloadable chat stickers and chat images in DOM order.
 */
export const queryChatMediaTargets = (root: ParentNode = document): DetectedMediaTarget[] => {
  const imgs = Array.from(root.querySelectorAll('img')) as HTMLImageElement[];
  const results: DetectedMediaTarget[] = [];
  for (const img of imgs) {
    if (!isChatMediaImage(img)) continue;
    results.push({
      img,
      source: 'chat',
      kind:
        img.alt === 'sticker' || hasMatchingAncestorClass(img, /Sticker/i, 2)
          ? 'sticker'
          : 'image',
    });
  }
  return results;
};

export const queryChatMediaImages = (root: ParentNode = document): HTMLImageElement[] => {
  return queryChatMediaTargets(root).map((target) => target.img);
};

/**
 * Returns all downloadable comment images, enlarged comment previews, and comment stickers in DOM order.
 */
export const queryCommentMediaTargets = (root: ParentNode = document): DetectedMediaTarget[] => {
  const candidates = Array.from(
    root.querySelectorAll(
      `${TIKTOK_SELECTORS.commentMediaImg}, ${TIKTOK_SELECTORS.stickerImg}, img[src*="image-origin"], img[src*="image-medium"]`
    )
  ) as HTMLImageElement[];

  const seen = new Set<HTMLImageElement>();
  const results: DetectedMediaTarget[] = [];

  for (const img of candidates) {
    if (seen.has(img)) continue;
    seen.add(img);
    if (!isCommentMediaImage(img)) continue;

    const e2e = (img.getAttribute('data-e2e') || '').toLowerCase();
    const kind: DetectedMediaKind =
      img.alt === 'sticker' || e2e.includes('sticker') ? 'sticker' : 'image';

    results.push({
      img,
      source: 'comment',
      kind,
    });
  }

  return results;
};
