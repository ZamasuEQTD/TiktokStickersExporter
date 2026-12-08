import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('webextension-polyfill', () => ({
  default: {
    runtime: {
      getURL: (p: string) => `chrome-extension://mock-id/${p}`,
    },
  },
}));

import {
  clearCommentImageRegistryForTests,
  extractCommentOriginImagesFromJson,
  extractImageAssetKey,
  registerCommentOriginImages,
  resolveBestCommentImageUrl,
} from '../../src/content/commentImageMeta';
import { registerStickersFromDOM } from '../../src/content/dom';
import {
  getDownloadHistory,
  resetDownloadHistoryState,
} from '../../src/content/downloadHistory';
import * as downloader from '../../src/content/downloader';
import {
  isChatMediaImage,
  isCommentMediaImage,
  queryChatMediaTargets,
  queryCommentMediaTargets,
} from '../../src/content/mediaDetect';
import { CSS_CLASSES, ELEMENT_IDS } from '../../src/content/selectors';
import { resetStickerCacheState } from '../../src/content/stickerCache';
import { isDownloaded, resetStorageCache } from '../../src/content/storage';
import {
  addCommentDownloadButtons,
  addIndividualDownloadButtons,
} from '../../src/content/ui/buttons';
import { closeSingleFormatPopover } from '../../src/content/ui/singleFormatPopover';

const REAL_COMMENT_THUMB_URL =
  'https://p19-comment-sign-sg.tiktokcdn.com/tos-alisg-i-zt8igodiya-sg/df1b792349ca40868e52c6156922427f~tplv-jj85edgx6n-image-medium.jpeg?dr=8569&refresh_token=abc5b177&x-expires=1893456000&x-signature=test&idc=my';
const REAL_COMMENT_ORIGIN_URL =
  'https://p19-comment-sign-sg.tiktokcdn.com/tos-alisg-i-zt8igodiya-sg/df1b792349ca40868e52c6156922427f~tplv-jj85edgx6n-image-origin.jpeg?dr=8569&refresh_token=abc5b177&x-expires=1893456000&x-signature=orig&idc=my';
const REAL_COMMENT_HEIC_URL =
  'https://p19-comment-sign-sg.tiktokcdn.com/tos-alisg-i-zt8igodiya-sg/df1b792349ca40868e52c6156922427f~tplv-jj85edgx6n-image-origin.heic?x-expires=1893456000';

const makeJpegBlob = (): Blob =>
  new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46])], {
    type: 'image/jpeg',
  });

const makePngBlob = (): Blob =>
  new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00])], {
    type: 'image/png',
  });

describe('comment & chat image detection, origin resolution, and download buttons', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
    localStorage.clear();
    sessionStorage.clear();
    resetStorageCache();
    resetStickerCacheState();
    resetDownloadHistoryState();
    clearCommentImageRegistryForTests();
    closeSingleFormatPopover();
    vi.restoreAllMocks();
  });

  afterEach(() => {
    closeSingleFormatPopover();
    vi.restoreAllMocks();
  });

  it('extracts stable asset keys and prefers browser-decodable origin_url over HEIC from comment API JSON', () => {
    expect(extractImageAssetKey(REAL_COMMENT_THUMB_URL)).toBe('df1b792349ca40868e52c6156922427f');
    expect(extractImageAssetKey(REAL_COMMENT_ORIGIN_URL)).toBe('df1b792349ca40868e52c6156922427f');
    expect(
      extractImageAssetKey('tos-alisg-i-zt8igodiya-sg/df1b792349ca40868e52c6156922427f')
    ).toBe('df1b792349ca40868e52c6156922427f');
    expect(extractImageAssetKey('https://example.com/short.jpg')).toBeNull();

    const apiPayload = {
      comments: [
        {
          cid: '123',
          text: 'Que pedo rosa como que 9x9=1',
          image_list: [
            {
              origin_url: {
                uri: 'tos-alisg-i-zt8igodiya-sg/df1b792349ca40868e52c6156922427f',
                url_list: [REAL_COMMENT_HEIC_URL, REAL_COMMENT_ORIGIN_URL],
              },
              crop_url: {
                uri: 'tos-alisg-i-zt8igodiya-sg/df1b792349ca40868e52c6156922427f',
                url_list: [REAL_COMMENT_THUMB_URL],
              },
            },
          ],
        },
      ],
    };

    const extracted = extractCommentOriginImagesFromJson(apiPayload);
    expect(extracted).toHaveLength(1);
    expect(extracted[0]).toEqual({
      assetKey: 'df1b792349ca40868e52c6156922427f',
      originUrl: REAL_COMMENT_ORIGIN_URL,
    });

    // Before registration, resolves to DOM thumbnail URL
    expect(resolveBestCommentImageUrl(REAL_COMMENT_THUMB_URL)).toBe(REAL_COMMENT_THUMB_URL);

    // After registration, upgrades automatically to full-res JPEG origin URL
    registerCommentOriginImages(extracted);
    expect(resolveBestCommentImageUrl(REAL_COMMENT_THUMB_URL)).toBe(REAL_COMMENT_ORIGIN_URL);
  });

  it('detects comment thumbnails, enlarged comment previews, and comment stickers while ignoring avatars, pickers, and own UI', () => {
    document.body.innerHTML = `
      <div data-e2e="comment-list">
        <div class="CommentItem">
          <img data-e2e="comment-avatar" class="ImgAvatar" src="https://p16-sign.tiktokcdn.com/tos-useast2a-avt-0068/avatar123.jpeg" alt="Avatar" />
          <a href="/@sta.nuts"><span data-e2e="comment-username-1">Stacey</span></a>
          <p data-e2e="comment-level-1"><span>Que pedo rosa como que 9x9=1</span></p>
          <div tabindex="0" class="css-uv6zfo">
            <img data-e2e="comment-thumbnail" src="${REAL_COMMENT_THUMB_URL}" alt="Photo" loading="lazy" draggable="false" />
          </div>
          <div class="comment-sticker-wrap">
            <img alt="sticker" src="https://p16-sign.tiktokcdn.com/stickers/comment-s1.webp?x-expires=1893456000" />
          </div>
        </div>
        <div class="EmojiPickerContainer">
          <img alt="sticker" src="https://p16-sign.tiktokcdn.com/stickers/picker-only.webp" />
        </div>
      </div>
      <div role="dialog" class="PhotoLightbox">
        <img src="${REAL_COMMENT_ORIGIN_URL}" alt="Photo" />
      </div>
      <div id="${ELEMENT_IDS.historyModalOverlay}" data-tt-exporter-modal="true">
        <img src="${REAL_COMMENT_THUMB_URL}" alt="Photo" />
      </div>
    `;

    const targets = queryCommentMediaTargets();
    expect(targets).toHaveLength(3);
    expect(targets.map((t) => ({ kind: t.kind, src: t.img.src }))).toEqual([
      { kind: 'image', src: REAL_COMMENT_THUMB_URL },
      { kind: 'sticker', src: 'https://p16-sign.tiktokcdn.com/stickers/comment-s1.webp?x-expires=1893456000' },
      { kind: 'image', src: REAL_COMMENT_ORIGIN_URL },
    ]);

    const avatar = document.querySelector('[data-e2e="comment-avatar"]') as HTMLImageElement;
    expect(isCommentMediaImage(avatar)).toBe(false);
    const modalImg = document.querySelector(`#${ELEMENT_IDS.historyModalOverlay} img`) as HTMLImageElement;
    expect(isCommentMediaImage(modalImg)).toBe(false);
  });

  it('detects both chat stickers and chat photos on /messages while excluding avatars and shared video links', () => {
    document.body.innerHTML = `
      <div data-e2e="dm-new-conversation-list">
        <img class="Avatar" src="https://p16-sign.tiktokcdn.com/avatars/alice.png" alt="Alice" />
      </div>
      <div id="main-content-messages" class="DivChatContainer">
        <div class="tiktok-100--DivChatHeader">
          <a href="/@alice_dev">Alice Dev</a>
          <img class="HeaderAvatar" src="https://p16-sign.tiktokcdn.com/tos-avt-123/alice.png" alt="Alice" />
        </div>
        <div class="tiktok-DivMessageList" data-e2e="chat-message-list">
          <div data-e2e="dm-new-time-separator">October 15, 2026 12:26</div>
          <div class="tiktok-DivMessageItem">
            <div class="sticker-wrap">
              <img alt="sticker" src="https://p16-sign.tiktokcdn.com/stickers/s1.webp?x-expires=1893456000" />
            </div>
          </div>
          <div class="tiktok-DivMessageItem">
            <div class="DivImageMessage">
              <img alt="Photo" src="https://p16-im-sign.tiktokcdn.com/tos-alisg-i-im/chatphoto1.jpeg?x-expires=1893456000" />
            </div>
          </div>
          <div class="tiktok-DivMessageItem">
            <a href="https://www.tiktok.com/@creator/video/771234567890">
              <img alt="Photo" src="https://p16-sign.tiktokcdn.com/tos-cover/video-thumb.jpeg" />
            </a>
          </div>
        </div>
      </div>
    `;

    const targets = queryChatMediaTargets();
    expect(targets).toHaveLength(2);
    expect(targets.map((t) => ({ kind: t.kind, src: t.img.src }))).toEqual([
      { kind: 'sticker', src: 'https://p16-sign.tiktokcdn.com/stickers/s1.webp?x-expires=1893456000' },
      { kind: 'image', src: 'https://p16-im-sign.tiktokcdn.com/tos-alisg-i-im/chatphoto1.jpeg?x-expires=1893456000' },
    ]);

    const sharedVideoThumb = document.querySelector('a[href*="/video/"] img') as HTMLImageElement;
    expect(isChatMediaImage(sharedVideoThumb)).toBe(false);

    const scanState = registerStickersFromDOM('alice_dev');
    expect(scanState.stickers).toHaveLength(2);
    expect(scanState.stickers[1].url).toBe(
      'https://p16-im-sign.tiktokcdn.com/tos-alisg-i-im/chatphoto1.jpeg?x-expires=1893456000'
    );
    expect(scanState.stickers[1].dateKey).toBe('October 15, 2026');
  });

  it('attaches comment download button, stops parent lightbox click, upgrades to origin_url with fallback, and records comment history', async () => {
    registerCommentOriginImages([
      { assetKey: 'df1b792349ca40868e52c6156922427f', originUrl: REAL_COMMENT_ORIGIN_URL },
    ]);

    document.body.innerHTML = `
      <div tabindex="0" class="css-uv6zfo" id="comment-photo-box">
        <img data-e2e="comment-thumbnail" src="${REAL_COMMENT_THUMB_URL}" alt="Photo" loading="lazy" draggable="false" />
      </div>
    `;

    const parentBox = document.getElementById('comment-photo-box') as HTMLDivElement;
    const parentClicks = vi.fn();
    const parentPointerDowns = vi.fn();
    parentBox.addEventListener('click', parentClicks);
    parentBox.addEventListener('pointerdown', parentPointerDowns);

    const jpegBlob = makeJpegBlob();
    const loadSpy = vi
      .spyOn(downloader, 'loadStickerBlob')
      .mockImplementation(async (url: string) => {
        if (url === REAL_COMMENT_ORIGIN_URL) {
          return { blob: jpegBlob, ext: 'jpg', fromCache: false };
        }
        throw new Error('Unexpected URL');
      });
    const dlSpy = vi.spyOn(downloader, 'triggerBlobDownload').mockImplementation(() => undefined);

    addCommentDownloadButtons();

    const btn = parentBox.querySelector(`.${CSS_CLASSES.indivButton}`) as HTMLElement | null;
    expect(btn).not.toBeNull();
    expect(btn?.dataset.mediaSource).toBe('comment');
    expect(btn?.dataset.mediaKind).toBe('image');

    // Verify popover on a JPEG comment image shows clean JPG + PNG options (no misleading WebP)
    btn!.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    await vi.waitFor(() => {
      const pop = document.getElementById(ELEMENT_IDS.formatPopover);
      expect(pop).not.toBeNull();
      expect(pop!.style.visibility).not.toBe('hidden');
      const labels = Array.from(pop!.querySelectorAll('.tt-format-option-btn')).map(
        (el) => el.textContent
      );
      expect(labels).toEqual(['JPG', 'PNG']);
    });

    // Click download button -> must NOT bubble to TikTok's parent lightbox trigger
    btn!.dispatchEvent(new Event('pointerdown', { bubbles: true, cancelable: true }));
    btn!.click();

    await vi.waitFor(() => {
      expect(dlSpy).toHaveBeenCalledTimes(1);
    });

    expect(parentClicks).not.toHaveBeenCalled();
    expect(parentPointerDowns).not.toHaveBeenCalled();
    expect(loadSpy).toHaveBeenCalledWith(REAL_COMMENT_ORIGIN_URL, { skipChatCacheWrite: true });
    expect(dlSpy.mock.calls[0][1]).toMatch(/^tiktok-comment-image-\d+\.jpg$/);
    expect(isDownloaded(REAL_COMMENT_ORIGIN_URL)).toBe(true);

    const history = await getDownloadHistory();
    expect(history).toHaveLength(1);
    expect(history[0].source).toBe('comment');
    expect(history[0].conversationId).toBeUndefined();
    expect(history[0].lastFormat).toBe('jpg');
  });

  it('falls back to DOM thumbnail URL if intercepted origin_url fails, and uses chat-image filename on /messages', async () => {
    registerCommentOriginImages([
      { assetKey: 'df1b792349ca40868e52c6156922427f', originUrl: REAL_COMMENT_ORIGIN_URL },
    ]);

    document.body.innerHTML = `
      <div id="comment-wrap">
        <img data-e2e="comment-thumbnail" src="${REAL_COMMENT_THUMB_URL}" alt="Photo" />
      </div>
      <div id="main-content-messages">
        <div class="tiktok-100--DivChatHeader"><a href="/@bob_art">Bob Art</a></div>
        <div class="tiktok-DivMessageItem">
          <div class="DivImageMessage" id="chat-photo-wrap">
            <img alt="Photo" src="https://p16-im-sign.tiktokcdn.com/tos-alisg-i-im/chat2.png?x-expires=1893456000" />
          </div>
        </div>
      </div>
    `;

    const jpegBlob = makeJpegBlob();
    const pngBlob = makePngBlob();
    vi.spyOn(downloader, 'loadStickerBlob').mockImplementation(async (url: string) => {
      if (url === REAL_COMMENT_ORIGIN_URL) {
        throw new Error('HTTP 403');
      }
      if (url === REAL_COMMENT_THUMB_URL) {
        return { blob: jpegBlob, ext: 'jpg', fromCache: false };
      }
      return { blob: pngBlob, ext: 'png', fromCache: false };
    });
    const dlSpy = vi.spyOn(downloader, 'triggerBlobDownload').mockImplementation(() => undefined);

    addCommentDownloadButtons();
    const commentBtn = document.querySelector(
      `#comment-wrap .${CSS_CLASSES.indivButton}`
    ) as HTMLElement;
    commentBtn.click();

    await vi.waitFor(() => {
      expect(dlSpy).toHaveBeenCalledTimes(1);
    });
    expect(isDownloaded(REAL_COMMENT_THUMB_URL)).toBe(true);

    const onAfter = vi.fn();
    addIndividualDownloadButtons(onAfter);
    const chatBtn = document.querySelector(
      `#chat-photo-wrap .${CSS_CLASSES.indivButton}`
    ) as HTMLElement;
    expect(chatBtn.dataset.mediaSource).toBe('chat');
    expect(chatBtn.dataset.mediaKind).toBe('image');
    chatBtn.click();

    await vi.waitFor(() => {
      expect(dlSpy).toHaveBeenCalledTimes(2);
    });
    expect(dlSpy.mock.calls[1][1]).toMatch(/^tiktok-chat-image-\d+\.png$/);
    expect(onAfter).toHaveBeenCalledTimes(1);
  });

  it('sniffs image extension from magic bytes when content-type is octet-stream', () => {
    expect(
      downloader.detectExtFromHeaderBytes(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]), 'webp')
    ).toBe('jpg');
    expect(
      downloader.detectExtFromHeaderBytes(new Uint8Array([0x89, 0x50, 0x4e, 0x47]), 'webp')
    ).toBe('png');
    expect(
      downloader.detectExtFromHeaderBytes(new Uint8Array([0x47, 0x49, 0x46, 0x38]), 'webp')
    ).toBe('gif');
    expect(
      downloader.detectExtFromHeaderBytes(
        new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50]),
        'jpg'
      )
    ).toBe('webp');
  });

  it('detects stickers and photos inside a floating chat drawer on non-/messages pages without colliding with comments or pickers', () => {
    document.body.innerHTML = `
      <aside class="tiktok-DivMessageDrawerContainer">
        <div class="ChatHeader">
          <span>FranBriel</span>
          <img class="ImgAvatar" src="https://p16-sign.tiktokcdn.com/avatars/fran.png" alt="FranBriel" />
        </div>
        <div data-e2e="chat-message-list" class="DivMessageList">
          <div class="DivChatMessage">
            <div class="sticker-wrap" id="drawer-sticker">
              <img alt="sticker" src="https://p16-sign.tiktokcdn.com/stickers/jett.webp?x-expires=1893456000" />
            </div>
          </div>
          <div class="DivChatMessage">
            <div class="DivImageMessage" id="drawer-photo">
              <img alt="Photo" src="https://p16-im-sign.tiktokcdn.com/tos-im/drawer-pic.png?x-expires=1893456000" />
            </div>
          </div>
          <div class="DivChatMessage">
            <div class="VideoCard">
              <img alt="Photo" src="https://p16-sign.tiktokcdn.com/tos-cover/shared-video.jpeg" />
            </div>
          </div>
        </div>
        <div class="StickerPicker">
          <img alt="sticker" src="https://p16-sign.tiktokcdn.com/stickers/picker-item.webp" />
        </div>
      </aside>
      <div data-e2e="comment-list">
        <div class="CommentItem" id="comment-sticker-box">
          <img alt="sticker" src="https://p16-sign.tiktokcdn.com/stickers/comment-only.webp?x-expires=1893456000" />
        </div>
        <div class="CommentItem" id="comment-photo-box">
          <img data-e2e="comment-thumbnail" src="${REAL_COMMENT_THUMB_URL}" alt="Photo" />
        </div>
      </div>
      <div role="dialog" class="PhotoLightbox">
        <img src="${REAL_COMMENT_ORIGIN_URL}" alt="Photo" />
      </div>
    `;

    const chatTargets = queryChatMediaTargets();
    expect(chatTargets.map((t) => ({ kind: t.kind, src: t.img.src }))).toEqual([
      { kind: 'sticker', src: 'https://p16-sign.tiktokcdn.com/stickers/jett.webp?x-expires=1893456000' },
      { kind: 'image', src: 'https://p16-im-sign.tiktokcdn.com/tos-im/drawer-pic.png?x-expires=1893456000' },
    ]);

    const commentTargets = queryCommentMediaTargets();
    expect(commentTargets.map((t) => ({ kind: t.kind, src: t.img.src }))).toEqual([
      { kind: 'sticker', src: 'https://p16-sign.tiktokcdn.com/stickers/comment-only.webp?x-expires=1893456000' },
      { kind: 'image', src: REAL_COMMENT_THUMB_URL },
      { kind: 'image', src: REAL_COMMENT_ORIGIN_URL },
    ]);

    addCommentDownloadButtons();
    addIndividualDownloadButtons();

    expect(
      document.querySelector(`#drawer-sticker .${CSS_CLASSES.indivButton}`)?.getAttribute('data-media-source')
    ).toBe('chat');
    expect(
      document.querySelector(`#drawer-photo .${CSS_CLASSES.indivButton}`)?.getAttribute('data-media-source')
    ).toBe('chat');
    expect(
      document.querySelector(`#comment-sticker-box .${CSS_CLASSES.indivButton}`)?.getAttribute('data-media-source')
    ).toBe('comment');
    expect(
      document.querySelector(`#comment-photo-box .${CSS_CLASSES.indivButton}`)?.getAttribute('data-media-source')
    ).toBe('comment');
    expect(document.querySelectorAll(`.${CSS_CLASSES.indivButton}`)).toHaveLength(5);
  });
});
