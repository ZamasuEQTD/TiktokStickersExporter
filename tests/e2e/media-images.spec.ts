import fs from 'fs';
import path from 'path';
import { expect, test } from '@playwright/test';
import {
  buildMessagesHtml,
  makeTestPng,
  STICKER_PNGS,
  STICKER_URLS,
  STICKER_WEBPS,
} from './helpers/fixtures';
import { setupMockTikTokPage } from './helpers/harness';

const ROOT_DIR = path.resolve(__dirname, '../..');
const BUNDLE_PATH = path.join(ROOT_DIR, 'dist/chrome/content.js');
const INTERCEPTOR_PATH = path.join(ROOT_DIR, 'dist/chrome/pageInterceptor.js');

const DESKTOP_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const COMMENT_ASSET_HASH = 'df1b792349ca40868e52c6156922427f';
const COMMENT_THUMB_URL = `https://p19-comment-sign-sg.tiktokcdn.com/tos-alisg-i-zt8igodiya-sg/${COMMENT_ASSET_HASH}~tplv-jj85edgx6n-image-medium.jpeg?x-expires=1893456000&x-signature=thumb`;
const COMMENT_ORIGIN_URL = `https://p19-comment-sign-sg.tiktokcdn.com/tos-alisg-i-zt8igodiya-sg/${COMMENT_ASSET_HASH}~tplv-jj85edgx6n-image-origin.jpeg?x-expires=1893456000&x-signature=origin`;
const CHAT_PHOTO_URL =
  'https://p16-im-sign.tiktokcdn.com/chat-photos/beach-photo.png?x-expires=1893456000';

// Minimal valid 1x1 JPEG bytes
const TINY_JPEG_BUFFER = Buffer.from(
  '/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=',
  'base64'
);

function buildCommentPageHtml(): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>TikTok Video Comments</title>
  <style>
    * { box-sizing: border-box; }
    body { margin: 0; background: #121212; color: #fff; font-family: Arial, sans-serif; display: flex; min-height: 100vh; }
    nav.sidebar { width: 200px; padding: 16px; border-right: 1px solid #2a2a2a; display: flex; flex-direction: column; gap: 10px; }
    nav.sidebar a { color: #fff; text-decoration: none; height: 42px; display: flex; align-items: center; }
    main { flex: 1; padding: 24px; max-width: 520px; }
    .comment-block { display: flex; gap: 12px; align-items: flex-start; }
    .comment-body { flex: 1; }
    .css-uv6zfo { display: block; width: 100%; margin: 8px 0; cursor: pointer; }
    .css-uv6zfo img { width: 140px; height: 140px; display: block; border-radius: 8px; }
  </style>
</head>
<body>
  <nav class="sidebar">
    <a data-e2e="nav-for-you" href="/">For You</a>
    <a data-e2e="nav-messages" href="/messages">Messages</a>
  </nav>
  <main data-e2e="comment-list">
    <div class="comment-block">
      <img data-e2e="comment-avatar" class="ImgAvatar" width="40" height="40" src="${STICKER_URLS.avatarAlice}" alt="Avatar" />
      <div class="comment-body">
        <a class="css-1kgcsu8-7937d88b--StyledUserLinkName" href="/@sta.nuts">
          <span data-e2e="comment-username-1">Stacey</span>
        </a>
        <p data-e2e="comment-level-1"><span dir="">Que pedo rosa como que 9x9=1</span></p>
        <div tabindex="0" class="css-uv6zfo" id="tiktok-comment-photo-trigger">
          <img data-e2e="comment-thumbnail" src="${COMMENT_THUMB_URL}" alt="Photo" loading="lazy" draggable="false" />
        </div>
        <p class="css-5a945k-7937d88b--PCommentSubContent">
          <span data-e2e="comment-time-1">10-23</span>
          <span aria-label="Reply" role="button" data-e2e="comment-reply-1" tabindex="0">Reply</span>
        </p>
      </div>
    </div>
  </main>
  <script>
    window.__lightboxOpenedCount = 0;
    document.getElementById('tiktok-comment-photo-trigger').addEventListener('click', () => {
      window.__lightboxOpenedCount++;
    });
  </script>
</body>
</html>`;
}

test.describe('Comment & Chat Image Downloads E2E', () => {
  test('Desktop comment photo: positions over thumbnail, upgrades to origin_url, blocks lightbox click, and saves to Comments history', async ({
    browser,
  }) => {
    const context = await browser.newContext({
      viewport: { width: 1280, height: 800 },
      userAgent: DESKTOP_UA,
    });
    const page = await context.newPage();

    const fetchedImageUrls: string[] = [];

    await page.route('https://www.tiktok.com/**', async (route) => {
      const reqUrl = new URL(route.request().url());
      if (reqUrl.pathname === '/@sta.nuts/video/771234567890') {
        await route.fulfill({
          status: 200,
          contentType: 'text/html; charset=utf-8',
          body: buildCommentPageHtml(),
        });
        return;
      }
      if (reqUrl.pathname.startsWith('/api/comment/list')) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            comments: [
              {
                cid: '1',
                image_list: [
                  {
                    origin_url: {
                      uri: `tos-alisg-i-zt8igodiya-sg/${COMMENT_ASSET_HASH}`,
                      url_list: [COMMENT_ORIGIN_URL],
                    },
                    crop_url: {
                      uri: `tos-alisg-i-zt8igodiya-sg/${COMMENT_ASSET_HASH}`,
                      url_list: [COMMENT_THUMB_URL],
                    },
                  },
                ],
              },
            ],
          }),
        });
        return;
      }
      await route.fulfill({ status: 200, contentType: 'text/plain', body: 'ok' });
    });

    await page.route('https://p19-comment-sign-sg.tiktokcdn.com/**', async (route) => {
      fetchedImageUrls.push(route.request().url());
      await route.fulfill({
        status: 200,
        headers: { 'access-control-allow-origin': '*' },
        contentType: 'image/jpeg',
        body: TINY_JPEG_BUFFER,
      });
    });

    await page.route('https://p16-sign.tiktokcdn.com/**', async (route) => {
      await route.fulfill({
        status: 200,
        headers: { 'access-control-allow-origin': '*' },
        contentType: 'image/png',
        body: STICKER_PNGS['/avatars/alice.png'],
      });
    });

    await page.addInitScript(() => {
      const w = window as unknown as Record<string, unknown>;
      w.__triggeredDownloads = [] as Array<{ filename: string }>;
      const origClick = HTMLAnchorElement.prototype.click;
      HTMLAnchorElement.prototype.click = function () {
        if (this.download) {
          (w.__triggeredDownloads as Array<{ filename: string }>).push({
            filename: this.download,
          });
          return;
        }
        return origClick.call(this);
      };
      w.chrome = {
        runtime: {
          id: 'mock-extension-id',
          getURL: (p: string) => `https://mock-extension.local/${p.replace(/^\//, '')}`,
          sendMessage: () => Promise.resolve(undefined),
          onMessage: { addListener: () => undefined, removeListener: () => undefined },
        },
        i18n: { getMessage: () => '' },
      };
    });

    await page.goto('https://www.tiktok.com/@sta.nuts/video/771234567890', {
      waitUntil: 'domcontentloaded',
    });
    // Inject pageInterceptor first (MAIN world) then content bundle
    await page.addScriptTag({ content: fs.readFileSync(INTERCEPTOR_PATH, 'utf8') });
    await page.addScriptTag({ content: fs.readFileSync(BUNDLE_PATH, 'utf8') });

    // Trigger a TikTok comment API fetch so pageInterceptor captures origin_url
    await page.evaluate(async () => {
      await fetch('/api/comment/list/?aweme_id=771234567890');
    });

    const btn = page.locator('#tiktok-comment-photo-trigger .tiktok-sticker-indiv-btn');
    await expect(btn).toHaveCount(1);
    // Avatar must NOT receive a button
    await expect(page.locator('.tiktok-sticker-indiv-btn')).toHaveCount(1);

    // Button should sit over the 140x140 thumbnail (not floating at far right of wide block wrapper)
    const imgBox = await page.locator('img[data-e2e="comment-thumbnail"]').boundingBox();
    const btnBox = await btn.boundingBox();
    expect(imgBox).not.toBeNull();
    expect(btnBox).not.toBeNull();
    expect(btnBox!.x + btnBox!.width).toBeLessThanOrEqual(imgBox!.x + imgBox!.width + 2);
    expect(btnBox!.x).toBeGreaterThanOrEqual(imgBox!.x);

    // Hover thumbnail -> button reveals -> click downloads origin_url without triggering lightbox
    await page.locator('img[data-e2e="comment-thumbnail"]').hover();
    await expect(btn).toHaveCSS('opacity', '1');

    await btn.click();
    await expect
      .poll(async () =>
        page.evaluate(
          () =>
            ((window as unknown as Record<string, unknown>).__triggeredDownloads as unknown[])
              .length
        )
      )
      .toBe(1);

    const downloads = await page.evaluate(
      () =>
        (window as unknown as Record<string, unknown>).__triggeredDownloads as Array<{
          filename: string;
        }>
    );
    expect(downloads[0].filename).toMatch(/^tiktok-comment-image-\d+\.jpg$/);
    expect(fetchedImageUrls.some((u) => u.includes('image-origin.jpeg'))).toBe(true);

    const lightboxCount = await page.evaluate(
      () => (window as unknown as Record<string, unknown>).__lightboxOpenedCount
    );
    expect(lightboxCount).toBe(0);

    // Open Download History modal from sidebar and confirm Comments (1) filter shows the saved image
    await page.locator('#tiktok-stickers-exporter-history-nav-btn').click();
    const historyOverlay = page.locator('#tt-download-history-overlay');
    await expect(historyOverlay).toBeVisible();
    await expect(historyOverlay).toContainText('Comments (1)');

    await context.close();
  });

  test('Desktop /messages chat: injects download buttons on chat photos alongside stickers and includes them in View stickers modal', async ({
    browser,
  }) => {
    const context = await browser.newContext({
      viewport: { width: 1280, height: 800 },
      userAgent: DESKTOP_UA,
    });
    const page = await context.newPage();

    const chatPhotoBuf = makeTestPng(160, 120, [34, 197, 94]);
    await page.route('https://p16-im-sign.tiktokcdn.com/**', async (route) => {
      await route.fulfill({
        status: 200,
        headers: { 'access-control-allow-origin': '*' },
        contentType: 'image/png',
        body: chatPhotoBuf,
      });
    });

    const balancedHtml = buildMessagesHtml().replace(
      '      </div>\n      <div class="chat-composer">',
      `        <div class="tiktok-DivMessageItem">
          <div class="DivImageMessage" id="chat-photo-msg" style="width:160px;height:120px;">
            <img alt="Photo" src="${CHAT_PHOTO_URL}" style="width:160px;height:120px;display:block;" />
          </div>
        </div>
        <div class="tiktok-DivMessageItem">
          <a href="https://www.tiktok.com/@someone/video/999888777">
            <img alt="Photo" src="${STICKER_URLS.s1}" style="width:100px;height:140px;display:block;" />
          </a>
        </div>
      </div>
      <div class="chat-composer">`
    );

    await setupMockTikTokPage(context, page, {
      url: 'https://www.tiktok.com/messages',
      html: balancedHtml,
    });

    // Wait for 4 stickers + 1 chat photo = 5 individual buttons (shared video thumb & avatars excluded!)
    await expect(page.locator('.tiktok-sticker-indiv-btn')).toHaveCount(5);
    const chatPhotoBtn = page.locator('#chat-photo-msg .tiktok-sticker-indiv-btn');
    await expect(chatPhotoBtn).toHaveCount(1);
    await expect(chatPhotoBtn).toHaveAttribute('data-media-kind', 'image');

    // View stickers header button should count all 5 items (4 stickers + 1 chat photo)
    await expect(page.locator('.btn-view')).toContainText('(5)');

    // Hover and download the chat photo
    await page.locator('#chat-photo-msg').hover();
    await expect(chatPhotoBtn).toHaveCSS('opacity', '1');
    await chatPhotoBtn.click();

    await expect
      .poll(async () =>
        page.evaluate(
          () =>
            ((window as unknown as Record<string, unknown>).__TRIGGERED_DOWNLOADS__ as unknown[])
              .length
        )
      )
      .toBe(1);

    const downloads = await page.evaluate(
      () =>
        (window as unknown as Record<string, unknown>).__TRIGGERED_DOWNLOADS__ as Array<{
          filename: string;
        }>
    );
    expect(downloads[0].filename).toMatch(/^tiktok-chat-image-\d+\.png$/);

    await context.close();
  });

  test('Desktop video page floating chat drawer: shows hover download button & MP4 format popover on stickers alongside comments', async ({
    browser,
  }) => {
    const context = await browser.newContext({
      viewport: { width: 1280, height: 800 },
      userAgent: DESKTOP_UA,
    });
    const page = await context.newPage();

    const drawerHtml = buildCommentPageHtml().replace(
      '  <main data-e2e="comment-list">',
      `  <aside class="tiktok-DivMessageDrawerContainer" style="width:260px;padding:12px;border-right:1px solid #222;">
    <div class="ChatHeader"><span>FranBriel</span></div>
    <div data-e2e="chat-message-list" class="DivMessageList">
      <div class="DivChatMessage">
        <div id="floating-drawer-sticker" style="width:120px;height:120px;position:relative;">
          <img alt="sticker" src="${STICKER_URLS.animatedWebp}" style="width:120px;height:120px;display:block;border-radius:10px;" />
        </div>
      </div>
      <div class="DivChatMessage">
        <div class="VideoCard" id="floating-shared-video" style="width:120px;height:180px;">
          <img alt="Photo" src="${STICKER_URLS.s1}" style="width:120px;height:180px;display:block;" />
        </div>
      </div>
    </div>
  </aside>
  <main data-e2e="comment-list">`
    );

    await page.route('https://www.tiktok.com/**', async (route) => {
      const reqUrl = new URL(route.request().url());
      if (reqUrl.pathname === '/@sta.nuts/video/771234567890') {
        await route.fulfill({
          status: 200,
          contentType: 'text/html; charset=utf-8',
          body: drawerHtml,
        });
        return;
      }
      await route.fulfill({ status: 200, contentType: 'text/plain', body: 'ok' });
    });

    await page.route('https://p19-comment-sign-sg.tiktokcdn.com/**', async (route) => {
      await route.fulfill({
        status: 200,
        headers: { 'access-control-allow-origin': '*' },
        contentType: 'image/jpeg',
        body: TINY_JPEG_BUFFER,
      });
    });

    await page.route('https://p16-sign.tiktokcdn.com/**', async (route) => {
      const reqUrl = new URL(route.request().url());
      if (STICKER_WEBPS[reqUrl.pathname]) {
        await route.fulfill({
          status: 200,
          headers: { 'access-control-allow-origin': '*' },
          contentType: 'image/webp',
          body: STICKER_WEBPS[reqUrl.pathname],
        });
        return;
      }
      await route.fulfill({
        status: 200,
        headers: { 'access-control-allow-origin': '*' },
        contentType: 'image/png',
        body: STICKER_PNGS['/avatars/alice.png'],
      });
    });

    await page.addInitScript(() => {
      const w = window as unknown as Record<string, unknown>;
      w.__triggeredDownloads = [] as Array<{ filename: string; href: string }>;
      const origClick = HTMLAnchorElement.prototype.click;
      HTMLAnchorElement.prototype.click = function () {
        if (this.download) {
          (w.__triggeredDownloads as Array<{ filename: string; href: string }>).push({
            filename: this.download,
            href: this.href,
          });
          return;
        }
        return origClick.call(this);
      };
      w.chrome = {
        runtime: {
          id: 'sticky-test-extension-id',
          getURL: (relPath: string) => `https://mock-extension.local/${relPath.replace(/^\//, '')}`,
          sendMessage: () => Promise.resolve({}),
        },
        i18n: {
          getUILanguage: () => 'en',
        },
      };
    });

    await page.goto('https://www.tiktok.com/@sta.nuts/video/771234567890', {
      waitUntil: 'domcontentloaded',
    });
    await page.addScriptTag({ content: fs.readFileSync(BUNDLE_PATH, 'utf8') });

    // 1 comment photo button + 1 floating drawer sticker button (shared video card gets 0 buttons)
    const drawerBtn = page.locator('#floating-drawer-sticker .tiktok-sticker-indiv-btn');
    const commentBtn = page.locator('#tiktok-comment-photo-trigger .tiktok-sticker-indiv-btn');
    await expect(drawerBtn).toHaveCount(1);
    await expect(drawerBtn).toHaveAttribute('data-media-source', 'chat');
    await expect(drawerBtn).toHaveAttribute('data-media-kind', 'sticker');
    await expect(commentBtn).toHaveCount(1);
    await expect(commentBtn).toHaveAttribute('data-media-source', 'comment');
    await expect(page.locator('#floating-shared-video .tiktok-sticker-indiv-btn')).toHaveCount(0);

    // Hover floating drawer sticker -> button appears -> hover/right-click shows WebP, GIF, MP4 and downloads MP4
    await page.locator('#floating-drawer-sticker').hover();
    await expect(drawerBtn).toHaveCSS('opacity', '1');
    await drawerBtn.click({ button: 'right' });

    const popover = page.locator('#tt-sticker-format-popover[data-sticker-kind="animated"]');
    await expect(popover).toBeVisible();
    await expect(popover.locator('.tt-format-option-btn')).toHaveCount(3);
    await popover.locator('.tt-format-option-btn[data-format="mp4"]').click();

    await expect
      .poll(async () =>
        page.evaluate(
          () =>
            ((window as unknown as Record<string, unknown>).__triggeredDownloads as unknown[])
              .length
        )
      )
      .toBe(1);

    const dl = await page.evaluate(async () => {
      const list = (window as unknown as Record<string, unknown>).__triggeredDownloads as Array<{
        filename: string;
        href: string;
      }>;
      const res = await fetch(list[0].href);
      const bytes = new Uint8Array(await res.arrayBuffer());
      return { filename: list[0].filename, ftyp: String.fromCharCode(...bytes.slice(4, 8)) };
    });
    expect(dl.filename).toMatch(/^tiktok-sticker-\d+\.mp4$/);
    expect(dl.ftyp).toBe('ftyp');

    await context.close();
  });
});
