import fs from 'fs';
import path from 'path';
import type { Page, BrowserContext } from '@playwright/test';
import {
  buildActiveChatInnerHtml,
  buildHomeHtml,
  buildInboxHtml,
  buildMessagesHtml,
  buildMessagesHtmlWithSidebar,
  STICKER_PNGS,
  STICKER_URLS,
  STICKER_WEBPS,
} from './fixtures';

const ROOT_DIR = path.resolve(__dirname, '../../..');
const BUNDLE_PATH = path.join(ROOT_DIR, 'dist/chrome/content.js');
const WORKER_HOST_HTML_PATH = path.join(ROOT_DIR, 'dist/chrome/workerHost.html');
const WORKER_HOST_JS_PATH = path.join(ROOT_DIR, 'dist/chrome/workerHost.js');
const GIF_WORKER_JS_PATH = path.join(ROOT_DIR, 'dist/chrome/gifWorker.js');
const ICON_128_PATH = path.join(ROOT_DIR, 'src/icons/icon-128.png');

export interface SetupPageOptions {
  url: string;
  html: string;
  mobile?: boolean;
  preDownloadedUrls?: string[];
  preScanState?: {
    conversationId: string;
    hasReachedBeginning: boolean;
    lastScanTimestamp: number;
    newestKnownStickerId: string | null;
    guaranteedUntilTimestamp?: number;
    stickers: Array<{
      id: string;
      url: string;
      dateKey?: string;
      discoveredAt: number;
      deletedFromChat?: boolean;
    }>;
  };
  lang?: string;
}

export async function setupMockTikTokPage(
  context: BrowserContext,
  page: Page,
  options: SetupPageOptions
): Promise<void> {
  const { url, html, mobile = false, preDownloadedUrls = [], preScanState, lang = 'en' } = options;

  const iconBuffer = fs.readFileSync(ICON_128_PATH);

  // Intercept all TikTok & mock-extension requests deterministically (zero real network)
  await page.route('https://www.tiktok.com/**', async (route) => {
    const reqUrl = new URL(route.request().url());
    if (reqUrl.pathname === '/messages' || reqUrl.pathname === '/inbox' || reqUrl.pathname === '/') {
      await route.fulfill({
        status: 200,
        contentType: 'text/html; charset=utf-8',
        body: html,
      });
      return;
    }
    await route.fulfill({ status: 200, contentType: 'text/plain', body: 'ok' });
  });

  await page.route('https://p16-sign.tiktokcdn.com/**', async (route) => {
    const reqUrl = new URL(route.request().url());
    if (STICKER_WEBPS[reqUrl.pathname]) {
      await route.fulfill({
        status: 200,
        contentType: 'image/webp',
        body: STICKER_WEBPS[reqUrl.pathname],
      });
      return;
    }
    const buf = STICKER_PNGS[reqUrl.pathname] || STICKER_PNGS['/stickers/sticker-1.png'];
    await route.fulfill({
      status: 200,
      contentType: 'image/png',
      body: buf,
    });
  });

  await context.route('https://mock-extension.local/**', async (route) => {
    const reqUrl = new URL(route.request().url());
    if (reqUrl.pathname.endsWith('icon-128.png')) {
      await route.fulfill({
        status: 200,
        contentType: 'image/png',
        body: iconBuffer,
      });
      return;
    }
    if (reqUrl.pathname.endsWith('workerHost.html') && fs.existsSync(WORKER_HOST_HTML_PATH)) {
      await route.fulfill({
        status: 200,
        contentType: 'text/html; charset=utf-8',
        body: fs.readFileSync(WORKER_HOST_HTML_PATH),
      });
      return;
    }
    if (reqUrl.pathname.endsWith('workerHost.js') && fs.existsSync(WORKER_HOST_JS_PATH)) {
      await route.fulfill({
        status: 200,
        contentType: 'application/javascript; charset=utf-8',
        body: fs.readFileSync(WORKER_HOST_JS_PATH),
      });
      return;
    }
    if (reqUrl.pathname.endsWith('gifWorker.js') && fs.existsSync(GIF_WORKER_JS_PATH)) {
      await route.fulfill({
        status: 200,
        contentType: 'application/javascript; charset=utf-8',
        body: fs.readFileSync(GIF_WORKER_JS_PATH),
      });
      return;
    }
    await route.fulfill({ status: 404, body: 'not found' });
  });

  // Freeze Date (without freezing setTimeout) to Oct 20, 2026 15:00:00 UTC for 100% deterministic date labels
  await page.addInitScript(
    ({ isMobile, preDownloaded, forcedLang }) => {
      const FIXED_BASE = new Date('2026-10-20T15:00:00.000Z').getTime();
      const OriginalDate = Date;
      const REAL_START = OriginalDate.now();
      const getCurrentFakeMs = () => FIXED_BASE + (OriginalDate.now() - REAL_START);

      class FixedDate extends OriginalDate {
        constructor(...args: any[]) {
          if (args.length === 0) {
            super(getCurrentFakeMs());
          } else {
            super(...(args as [any]));
          }
        }
        static now() {
          return getCurrentFakeMs();
        }
      }
      (window as any).Date = FixedDate;

      if (isMobile) {
        Object.defineProperty(navigator, 'maxTouchPoints', { value: 5, configurable: true });
        Object.defineProperty(window.screen, 'width', { value: 390, configurable: true });
        Object.defineProperty(window.screen, 'height', { value: 844, configurable: true });
      } else {
        Object.defineProperty(navigator, 'maxTouchPoints', { value: 0, configurable: true });
        Object.defineProperty(window.screen, 'width', { value: 1280, configurable: true });
        Object.defineProperty(window.screen, 'height', { value: 800, configurable: true });
      }

      // Mock chrome runtime for webextension-polyfill
      const sentMessages: any[] = [];
      (window as any).__EXT_SENT_MESSAGES__ = sentMessages;

      (window as any).chrome = {
        runtime: {
          id: 'sticky-test-extension-id',
          getURL: (relPath: string) => `https://mock-extension.local/${relPath.replace(/^\//, '')}`,
          sendMessage: (msg: any, cb?: (resp: any) => void) => {
            sentMessages.push(msg);
            if (typeof cb === 'function') cb({ ok: true });
            return Promise.resolve({ ok: true });
          },
          onMessage: { addListener: () => {} },
        },
        i18n: {
          getMessage: () => '',
        },
      };

      // Track anchor downloads triggered by content script
      const downloads: { filename: string; href: string }[] = [];
      (window as any).__TRIGGERED_DOWNLOADS__ = downloads;
      const origClick = HTMLAnchorElement.prototype.click;
      HTMLAnchorElement.prototype.click = function (this: HTMLAnchorElement) {
        if (this.download) {
          downloads.push({ filename: this.download, href: this.href });
          return;
        }
        return origClick.call(this);
      };

      // Seed localStorage once page origin is ready
      try {
        localStorage.clear();
        if (forcedLang) {
          localStorage.setItem('tiktok-stickers-exporter-lang', forcedLang);
        }
        if (preDownloaded.length > 0) {
          const ids = preDownloaded.map((u: string) => u.split('?')[0]);
          localStorage.setItem('tiktok-stickers-downloaded-ids', JSON.stringify(ids));
        }
      } catch {
        // Ignore on about:blank before navigation
      }
    },
    { isMobile: mobile, preDownloaded: preDownloadedUrls, forcedLang: lang }
  );

  await page.goto(url, { waitUntil: 'domcontentloaded' });

  // Ensure seeded localStorage is set on tiktok.com origin before injecting content script
  await page.evaluate(
    ({ preDownloaded, scanState, forcedLang }) => {
      localStorage.clear();
      if (forcedLang) {
        localStorage.setItem('tiktok-stickers-exporter-lang', forcedLang);
      }
      if (preDownloaded.length > 0) {
        const ids = preDownloaded.map((u: string) => u.split('?')[0]);
        localStorage.setItem('tiktok-stickers-downloaded-ids', JSON.stringify(ids));
      }
      if (scanState) {
        localStorage.setItem(
          `tiktok-chat-scan-${scanState.conversationId}`,
          JSON.stringify(scanState)
        );
      }
    },
    { preDownloaded: preDownloadedUrls, scanState: preScanState ?? null, forcedLang: lang }
  );

  // Inject the REAL compiled webpack bundle
  const bundleContent = fs.readFileSync(BUNDLE_PATH, 'utf8');
  await page.addScriptTag({ content: bundleContent });

  // Trigger a harmless body mutation just like TikTok's React hydration so MutationObserver runs
  await page.evaluate(() => {
    const marker = document.createComment('hydration-tick');
    document.body.appendChild(marker);
    marker.remove();
  });

  // Wait for initial MutationObserver throttle (500ms + safety buffer)
  await page.waitForTimeout(750);
}

export {
  buildActiveChatInnerHtml,
  buildHomeHtml,
  buildInboxHtml,
  buildMessagesHtml,
  buildMessagesHtmlWithSidebar,
  STICKER_URLS,
};
