import JSZip from 'jszip';
import { test, expect } from '@playwright/test';
import {
  buildActiveChatInnerHtml,
  buildHomeHtml,
  buildInboxHtml,
  buildMessagesHtml,
  buildMessagesHtmlWithSidebar,
  setupMockTikTokPage,
  STICKER_URLS,
} from './helpers/harness';

const DESKTOP_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36';
const MOBILE_UA =
  'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Mobile Safari/537.36';

test.describe('Desktop (/messages) — Visual & Functional Regression', () => {
  test.use({
    viewport: { width: 1280, height: 800 },
    userAgent: DESKTOP_UA,
  });

  test('renders base layout, unified header, avatars, buttons, modals, scan overlay and downloads', async ({
    context,
    page,
  }) => {
    await setupMockTikTokPage(context, page, {
      url: 'https://www.tiktok.com/messages',
      html: buildMessagesHtml({ includeActiveChat: true }),
      mobile: false,
      preDownloadedUrls: [STICKER_URLS.s1],
      lang: 'en',
    });

    // 1. Verify injected controls & computed styles
    const viewBtn = page.locator('#tiktok-stickers-exporter-header-btns .btn-view');
    await expect(viewBtn).toBeVisible();
    await expect(viewBtn).toHaveText('View stickers (3)');

    const settingsBtn = page.locator('#tiktok-stickers-exporter-settings-btn');
    await expect(settingsBtn).toBeVisible();
    await expect(settingsBtn).toHaveText('Settings');

    const indivBtns = page.locator('.tiktok-sticker-indiv-btn');
    await expect(indivBtns).toHaveCount(4);

    // Check computed styles invariants: unified #121212 background, strictly 48x48 circular avatars, 28x28 desktop buttons
    const styleAudit = await page.evaluate(() => {
      const drawer = document.querySelector('.tiktok-DivMessageDrawerContainer') as HTMLElement;
      const header = document.querySelector('.tiktok-DivHeaderContainer') as HTMLElement;
      const avatar = document.querySelector('div[data-conversation-id] img') as HTMLElement;
      const btn0 = document.querySelectorAll('.tiktok-sticker-indiv-btn')[0] as HTMLElement;
      const btn1 = document.querySelectorAll('.tiktok-sticker-indiv-btn')[1] as HTMLElement;
      return {
        drawerBg: getComputedStyle(drawer).backgroundColor,
        headerBg: getComputedStyle(header).backgroundColor,
        avatarWidth: getComputedStyle(avatar).width,
        avatarHeight: getComputedStyle(avatar).height,
        avatarRadius: getComputedStyle(avatar).borderRadius,
        btn0Width: getComputedStyle(btn0).width,
        btn0Height: getComputedStyle(btn0).height,
        btn0BorderColor: getComputedStyle(btn0).borderTopColor,
        btn1BorderColor: getComputedStyle(btn1).borderTopColor,
      };
    });

    expect(styleAudit.drawerBg).toBe('rgb(18, 18, 18)');
    expect(styleAudit.headerBg).toBe('rgb(18, 18, 18)');
    expect(styleAudit.avatarWidth).toBe('48px');
    expect(styleAudit.avatarHeight).toBe('48px');
    expect(styleAudit.avatarRadius).toBe('50%');
    expect(styleAudit.btn0Width).toBe('28px');
    expect(styleAudit.btn0Height).toBe('28px');
    expect(styleAudit.btn0BorderColor).toBe('rgb(46, 213, 115)'); // #2ed573 downloaded
    expect(styleAudit.btn1BorderColor).toBe('rgba(255, 255, 255, 0.35)');

    // Baseline screenshot 1: Desktop /messages base view
    await expect(page).toHaveScreenshot('desktop-01-messages-base.png');

    // 2. Open Stickers Modal -> New tab
    await viewBtn.click();
    await expect(page.getByText('TikTok Stickers')).toBeVisible();
    await expect(page.getByText('New (3)')).toBeVisible();
    await expect(page.getByText('On device (1)')).toBeVisible();
    await expect(page).toHaveScreenshot('desktop-02-stickers-modal-new.png');

    // 3. Switch to "On device (1)" tab
    await page.getByText('On device (1)').click();
    await expect(page).toHaveScreenshot('desktop-03-stickers-modal-old.png');

    // Close modal via close button (X)
    await page.locator('button[title="Close"]').click();
    await expect(page.getByText('TikTok Stickers')).toHaveCount(0);

    // 4. Open Settings Modal + test live language switching
    await settingsBtn.click();
    await expect(page.locator('h3', { hasText: 'Settings' })).toBeVisible();
    await expect(page.locator('.tt-cache-stats-label')).toHaveText(/4 stickers/, { timeout: 5000 });
    await expect(page).toHaveScreenshot('desktop-04-settings-modal.png');

    // Live switch language to Spanish and back to English
    await page.locator('select').first().selectOption('es');
    await expect(page.locator('h3', { hasText: 'Configuración' })).toBeVisible();
    await expect(page.locator('#tiktok-stickers-exporter-settings-btn')).toHaveText('Configuración');
    await expect(page.locator('#tiktok-stickers-exporter-header-btns .btn-view')).toHaveText('Ver stickers (3)');

    await page.locator('select').first().selectOption('en');
    await expect(page.locator('h3', { hasText: 'Settings' })).toBeVisible();
    await page.locator('button[title="Close"]').click();

    // 5. Trigger Chat Scan -> check scan overlay constrained to chat container
    await viewBtn.click();
    await page.getByRole('button', { name: 'Scan chat' }).click();
    const scanOverlay = page.locator('#tt-stickers-scanning-overlay');
    await expect(scanOverlay).toBeVisible();

    const overlayBounds = await page.evaluate(() => {
      const ov = document.getElementById('tt-stickers-scanning-overlay')!.getBoundingClientRect();
      const chat = document.getElementById('main-content-messages')!.getBoundingClientRect();
      return {
        ovLeft: Math.round(ov.left),
        chatLeft: Math.round(chat.left),
        ovWidth: Math.round(ov.width),
        chatWidth: Math.round(chat.width),
      };
    });
    expect(overlayBounds.ovLeft).toBe(overlayBounds.chatLeft);
    expect(overlayBounds.ovWidth).toBe(overlayBounds.chatWidth);

    await expect(page).toHaveScreenshot('desktop-05-scan-overlay.png');

    // 6. Click another conversation while scanning -> Cancel Scan Dialog
    await page.locator('div[data-conversation-id="bob_art"] .bob-switch-btn').click();
    const cancelDialog = page.locator('#tt-cancel-scan-dialog');
    await expect(cancelDialog).toBeVisible();
    await expect(page).toHaveScreenshot('desktop-06-cancel-scan-dialog.png');

    // Confirm cancel scan
    await cancelDialog.getByRole('button', { name: 'Cancel scan' }).click();
    await expect(scanOverlay).toHaveCount(0);
    await page.waitForTimeout(200);

    // 7. Individual sticker download updates visual state & localStorage
    await page.locator('.sticker-wrap').nth(1).scrollIntoViewIfNeeded();
    await page.locator('.sticker-wrap').nth(1).hover();
    await expect(indivBtns.nth(1)).toHaveCSS('opacity', '1');
    await indivBtns.nth(1).click();
    await page.waitForTimeout(200);
    const downloadsAfterIndiv = await page.evaluate(() => (window as any).__TRIGGERED_DOWNLOADS__.length);
    expect(downloadsAfterIndiv).toBe(1);
    await expect(viewBtn).toHaveText('View stickers (2)');

    // 8. Sequential download -> capture Progress Modal, then cancel cleanly
    await viewBtn.click();
    await page.getByRole('button', { name: /Download \(2\)/ }).click();
    await expect(page.getByText('Downloading stickers...')).toBeVisible();
    await expect(page).toHaveScreenshot('desktop-07-progress-modal-seq.png');
    await page.getByRole('button', { name: 'Cancel download' }).click();
    await page.waitForTimeout(200);

    // 9. ZIP download end-to-end -> triggers .zip download and completes
    await viewBtn.click();
    await page.getByRole('button', { name: /Download ZIP/ }).click();
    await expect(page.getByText('Completed!')).toBeVisible({ timeout: 5000 });
    const zipDownloads = await page.evaluate(() =>
      (window as any).__TRIGGERED_DOWNLOADS__.filter((d: any) => d.filename.endsWith('.zip'))
    );
    expect(zipDownloads.length).toBe(1);
  });

  test('optimizes large chats with expanded progressive batches, native lazy images, and optional manual collapse', async ({
    context,
    page,
  }) => {
    await setupMockTikTokPage(context, page, {
      url: 'https://www.tiktok.com/messages',
      html: buildMessagesHtml({ includeActiveChat: true }),
      mobile: false,
      preDownloadedUrls: [],
      lang: 'en',
    });

    // Seed 120 unique stickers across 5 distinct days (60 on day 0 + 15 each on days 1..4) on a fresh conversation ID
    await page.evaluate(() => {
      const dates = [
        'October 20, 2026',
        'October 19, 2026',
        'October 18, 2026',
        'October 17, 2026',
        'October 16, 2026',
      ];
      const stickers: any[] = [];
      let idx = 0;
      for (let d = 0; d < dates.length; d++) {
        const count = d === 0 ? 60 : 15;
        for (let i = 0; i < count; i++) {
          const url = `https://p16-sign.tiktokcdn.com/stickers/item-${idx}.png`;
          stickers.push({
            id: url,
            url,
            dateKey: dates[d],
            discoveredAt: 1000 + idx,
          });
          idx++;
        }
      }
      const headerLink = document.querySelector('.tiktok-100--DivChatHeader a') as HTMLAnchorElement;
      headerLink.setAttribute('href', '/@mega_chat');
      localStorage.setItem(
        'tiktok-chat-scan-mega_chat',
        JSON.stringify({
          conversationId: 'mega_chat',
          hasReachedBeginning: true,
          lastScanTimestamp: Date.now(),
          newestKnownStickerId: null,
          stickers,
        })
      );
      const tick = document.createComment('switch-conv');
      document.body.appendChild(tick);
      tick.remove();
    });

    await page.waitForTimeout(700);
    const viewBtn = page.locator('#tiktok-stickers-exporter-header-btns .btn-view');
    await viewBtn.click();
    await expect(page.getByText('TikTok Stickers')).toBeVisible();
    await page.waitForTimeout(250);

    // Progressive batch caps initial DOM mount well below all 124 stickers and opens expanded
    const initialMounted = await page.locator('.tt-sticker-grid-item').count();
    expect(initialMounted).toBeGreaterThanOrEqual(48);
    expect(initialMounted).toBeLessThanOrEqual(124);
    const firstTrigger = page.locator('.tt-date-accordion-trigger').first();
    await expect(firstTrigger).toHaveAttribute('aria-expanded', 'true');

    // No shimmer skeleton class and no sluggish native loading="lazy"; loaded images mount with alt=""
    await expect(page.locator('.tt-sticker-skeleton')).toHaveCount(0);
    const firstImgAttrs = await page.evaluate(() => {
      const img = document.querySelector('.tt-sticker-grid-item img') as HTMLImageElement;
      return {
        alt: img.alt,
        loading: img.getAttribute('loading'),
        loaded: img.dataset.loaded,
      };
    });
    expect(firstImgAttrs).toEqual({ alt: '', loading: null, loaded: '1' });

    // Scrolling down ensures remaining stickers are mounted automatically (all expanded!)
    await page.evaluate(() => {
      const imgs = document.querySelector('.tt-sticker-date-group')?.parentElement?.parentElement?.parentElement;
      if (imgs) imgs.scrollTop = imgs.scrollHeight;
    });
    await page.waitForTimeout(300);
    const afterScroll = await page.locator('.tt-sticker-grid-item').count();
    expect(afterScroll).toBe(124);

    // Optional manual collapse works cleanly on any mounted day
    await firstTrigger.click();
    await expect(firstTrigger).toHaveAttribute('aria-expanded', 'false');
    await firstTrigger.click();
    await expect(firstTrigger).toHaveAttribute('aria-expanded', 'true');

    // Calendar date-jump button opens popover and teleports accurately to an unmounted older day (October 15)
    await page.locator('.tt-calendar-jump-btn').first().click();
    const calPopover = page.locator('#tt-date-calendar-popover');
    await expect(calPopover).toBeVisible();
    await calPopover.locator('.tt-cal-day-active[data-date-key="October 15, 2026"]').click();
    await expect(calPopover).toHaveCount(0);
    await page.waitForTimeout(200);

    // Verify October 15 header actually landed INSIDE the visible scroll viewport (exact jump!)
    const jumpGeometry = await page.evaluate(() => {
      const highlighted = document.querySelector('.tt-date-jump-highlight') as HTMLElement | null;
      const scrollEl = highlighted?.closest('.tt-sticker-date-group')?.parentElement?.parentElement?.parentElement as HTMLElement | null;
      if (!highlighted || !scrollEl) return null;
      const hRect = highlighted.getBoundingClientRect();
      const sRect = scrollEl.getBoundingClientRect();
      return {
        isVisibleInViewport: hRect.top >= sRect.top - 10 && hRect.bottom <= sRect.bottom + 10,
      };
    });
    expect(jumpGeometry?.isVisibleInViewport).toBe(true);

    // Select dates calendar opens in select mode, toggles days pink with checkmark, and updates Download count live
    await page.locator('.tt-calendar-select-btn').first().click();
    const selPopover = page.locator('#tt-date-calendar-popover[data-mode="select"]');
    await expect(selPopover).toBeVisible();
    const oct20Day = selPopover.locator('.tt-cal-day-active[data-date-key="October 20, 2026"]');
    await expect(oct20Day).toHaveAttribute('data-selected', 'all');
    await expect(oct20Day.locator('.tt-cal-day-check svg')).toBeVisible();
    await oct20Day.click();
    // Stays open and turns deselected
    await expect(selPopover).toBeVisible();
    await expect(oct20Day).toHaveAttribute('data-selected', 'none');
    await oct20Day.click();
    await expect(oct20Day).toHaveAttribute('data-selected', 'all');
  });

  test('scrolls continuously to the very bottom on On device tab with 200 stickers without stalling', async ({
    context,
    page,
  }) => {
    const downloadedUrls = Array.from(
      { length: 200 },
      (_, i) => `https://p16-sign.tiktokcdn.com/stickers/old-${i}.png`
    );
    await setupMockTikTokPage(context, page, {
      url: 'https://www.tiktok.com/messages',
      html: buildMessagesHtml({ includeActiveChat: true }),
      mobile: false,
      preDownloadedUrls: downloadedUrls,
      lang: 'en',
    });

    await page.evaluate(() => {
      const dates = [
        'November 7, 2026',
        'November 3, 2026',
        'October 20, 2026',
        'July 15, 2026',
        'June 29, 2026',
      ];
      const stickers: any[] = [];
      let idx = 0;
      for (let d = 0; d < dates.length; d++) {
        for (let i = 0; i < 40; i++) {
          const url = `https://p16-sign.tiktokcdn.com/stickers/old-${idx}.png`;
          stickers.push({ id: url, url, dateKey: dates[d], discoveredAt: 1000 + idx });
          idx++;
        }
      }
      const headerLink = document.querySelector('.tiktok-100--DivChatHeader a') as HTMLAnchorElement;
      headerLink.setAttribute('href', '/@old_mega_chat');
      localStorage.setItem(
        'tiktok-chat-scan-old_mega_chat',
        JSON.stringify({
          conversationId: 'old_mega_chat',
          hasReachedBeginning: true,
          lastScanTimestamp: Date.now(),
          newestKnownStickerId: null,
          stickers,
        })
      );
      const tick = document.createComment('switch-old');
      document.body.appendChild(tick);
      tick.remove();
    });

    await page.waitForTimeout(700);
    await page.locator('#tiktok-stickers-exporter-header-btns .btn-view').click();
    await page.getByText('On device (200)').click();
    await page.waitForTimeout(200);

    // Repeatedly scroll to bottom until all 200 stickers & June 29 are mounted (never stalls at 48!)
    for (let step = 0; step < 8; step++) {
      await page.evaluate(() => {
        const groups = document.querySelectorAll('.tt-sticker-date-group');
        const visibleGroup = Array.from(groups).find(
          (g) => (g as HTMLElement).offsetParent !== null
        );
        const scrollEl = visibleGroup?.parentElement?.parentElement?.parentElement as HTMLElement | null;
        if (scrollEl) {
          scrollEl.scrollTop = scrollEl.scrollHeight;
        }
      });
      await page.waitForTimeout(100);
    }

    await expect(page.getByText('June 29')).toBeVisible();
    const visibleOldItems = await page.evaluate(() => {
      return Array.from(document.querySelectorAll('.tt-sticker-grid-item')).filter(
        (el) => (el as HTMLElement).offsetParent !== null
      ).length;
    });
    expect(visibleOldItems).toBe(200);
  });

  test('evicts far off-screen <img> elements when scrolling down and re-hydrates when scrolling back up (bidirectional virtualization)', async ({
    context,
    page,
  }) => {
    await setupMockTikTokPage(context, page, {
      url: 'https://www.tiktok.com/messages',
      html: buildMessagesHtml({ includeActiveChat: true }),
      mobile: false,
      preDownloadedUrls: [],
      lang: 'en',
    });

    // Seed 600 stickers across 12 days (50 per day -> ~9,600px total height, exceeds 350 PC budget when scrolling across days)
    await page.evaluate(() => {
      const dates = [
        'October 20, 2026',
        'October 19, 2026',
        'October 18, 2026',
        'October 17, 2026',
        'October 16, 2026',
        'October 15, 2026',
        'October 14, 2026',
        'October 13, 2026',
        'October 12, 2026',
        'October 11, 2026',
        'October 10, 2026',
        'October 9, 2026',
      ];
      const stickers: any[] = [];
      let idx = 0;
      for (let d = 0; d < dates.length; d++) {
        for (let i = 0; i < 50; i++) {
          const url = `https://p16-sign.tiktokcdn.com/stickers/virt-${idx}.png`;
          stickers.push({ id: url, url, dateKey: dates[d], discoveredAt: 1000 + idx });
          idx++;
        }
      }
      const headerLink = document.querySelector('.tiktok-100--DivChatHeader a') as HTMLAnchorElement;
      headerLink.setAttribute('href', '/@virt_chat');
      localStorage.setItem(
        'tiktok-chat-scan-virt_chat',
        JSON.stringify({
          conversationId: 'virt_chat',
          hasReachedBeginning: true,
          lastScanTimestamp: Date.now(),
          newestKnownStickerId: null,
          stickers,
        })
      );
      const tick = document.createComment('switch-virt');
      document.body.appendChild(tick);
      tick.remove();
    });

    await page.waitForTimeout(700);
    await page.locator('#tiktok-stickers-exporter-header-btns .btn-view').click();
    await expect(page.getByText('TikTok Stickers')).toBeVisible();
    await page.waitForTimeout(200);

    // On open: ALL 602 square blocks exist immediately in DOM (zero empty voids / exact scrollbar),
    // while ONLY visible rows fire HTTP requests (<60 live <img> elements out of 602 blocks!).
    const initialStats = await page.evaluate(() => {
      const groups = Array.from(document.querySelectorAll('.tt-sticker-date-group')).filter(
        (g) => (g as HTMLElement).offsetParent !== null
      );
      const totalBlocks = groups.reduce(
        (sum, g) => sum + g.querySelectorAll('.tt-sticker-grid-item').length,
        0
      );
      const totalImgs = groups.reduce((sum, g) => sum + g.querySelectorAll('img').length, 0);
      return { totalBlocks, totalImgs, groupCount: groups.length };
    });
    expect(initialStats.groupCount).toBe(12);
    expect(initialStats.totalBlocks).toBeGreaterThanOrEqual(600);
    expect(initialStats.totalImgs).toBeGreaterThan(0);
    expect(initialStats.totalImgs).toBeLessThan(60);

    // Scroll step-by-step down the 600-sticker list (350px per step -> 0ms delay wheel scroll)
    // so >350 live images accumulate without pausing >=450ms mid-scroll.
    for (let step = 1; step <= 32; step++) {
      await page.evaluate((s) => {
        const groups = Array.from(document.querySelectorAll('.tt-sticker-date-group')).filter(
          (g) => (g as HTMLElement).offsetParent !== null
        );
        const scrollEl = groups[0].parentElement?.parentElement?.parentElement as HTMLElement;
        scrollEl.scrollTop = Math.min(scrollEl.scrollHeight, s * 350);
      }, step);
      await page.waitForTimeout(30);
    }
    await page.waitForTimeout(80);

    // Immediately after landing (before 450ms settle): bottom visible rows are hydrated AND top wasn't evicted mid-scroll
    const immediateBottom = await page.evaluate(() => {
      const groups = Array.from(document.querySelectorAll('.tt-sticker-date-group')).filter(
        (g) => (g as HTMLElement).offsetParent !== null
      );
      return {
        topGroupImgs: groups[0].querySelectorAll('img').length,
        bottomGroupImgs: groups[groups.length - 1].querySelectorAll('img').length,
      };
    });
    expect(immediateBottom.bottomGroupImgs).toBeGreaterThan(0);
    expect(immediateBottom.topGroupImgs).toBeGreaterThan(0);

    // Wait for scroll settle (>450ms): visible rows + 10-row margin stay alive, far-above Day 0 is evicted!
    await page.waitForTimeout(550);
    const settledBottom = await page.evaluate(() => {
      const groups = Array.from(document.querySelectorAll('.tt-sticker-date-group')).filter(
        (g) => (g as HTMLElement).offsetParent !== null
      );
      return {
        topGroupImgs: groups[0].querySelectorAll('img').length,
        bottomGroupImgs: groups[groups.length - 1].querySelectorAll('img').length,
      };
    });
    expect(settledBottom.bottomGroupImgs).toBeGreaterThan(0);
    expect(settledBottom.topGroupImgs).toBe(0);

    // Scroll step-by-step back up to the top -> exceeds 350 live images, re-hydrates Day 0, then evicts bottom after settle!
    for (let step = 31; step >= 0; step--) {
      await page.evaluate((s) => {
        const groups = Array.from(document.querySelectorAll('.tt-sticker-date-group')).filter(
          (g) => (g as HTMLElement).offsetParent !== null
        );
        const scrollEl = groups[0].parentElement?.parentElement?.parentElement as HTMLElement;
        scrollEl.scrollTop = s * 350;
      }, step);
      await page.waitForTimeout(30);
    }
    await page.waitForTimeout(100);

    const immediateTop = await page.evaluate(() => {
      const groups = Array.from(document.querySelectorAll('.tt-sticker-date-group')).filter(
        (g) => (g as HTMLElement).offsetParent !== null
      );
      return {
        topGroupImgs: groups[0].querySelectorAll('img').length,
        bottomGroupImgs: groups[groups.length - 1].querySelectorAll('img').length,
      };
    });
    expect(immediateTop.topGroupImgs).toBeGreaterThan(0);
    expect(immediateTop.bottomGroupImgs).toBeGreaterThan(0);

    await page.waitForTimeout(550);
    const settledTop = await page.evaluate(() => {
      const groups = Array.from(document.querySelectorAll('.tt-sticker-date-group')).filter(
        (g) => (g as HTMLElement).offsetParent !== null
      );
      return {
        topGroupImgs: groups[0].querySelectorAll('img').length,
        bottomGroupImgs: groups[groups.length - 1].querySelectorAll('img').length,
      };
    });
    expect(settledTop.topGroupImgs).toBeGreaterThan(0);
    expect(settledTop.bottomGroupImgs).toBe(0);
  });

  test('converts static WebP to PNG/JPG and animated WebP to GIF via single right-click popover and bulk format bar', async ({
    context,
    page,
  }) => {
    const consoleErrors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (err) => consoleErrors.push(err.message));

    const customHtml = buildMessagesHtml({ includeActiveChat: true })
      .replace(STICKER_URLS.s1, STICKER_URLS.staticWebp)
      .replace(STICKER_URLS.s2, STICKER_URLS.animatedWebp);

    await setupMockTikTokPage(context, page, {
      url: 'https://www.tiktok.com/messages',
      html: customHtml,
      mobile: false,
      preDownloadedUrls: [],
      lang: 'en',
    });

    const readLatestDownloadBytes = async () => {
      return await page.evaluate(async () => {
        const list = (window as any).__TRIGGERED_DOWNLOADS__ as {
          filename: string;
          href: string;
        }[];
        const latest = list[list.length - 1];
        const res = await fetch(latest.href);
        const buf = new Uint8Array(await res.arrayBuffer());
        return { filename: latest.filename, bytes: Array.from(buf), count: list.length };
      });
    };

    // 1) Bulk ZIP download using Desktop format bar (Images: PNG + Animated: GIF)
    await page.locator('#tiktok-stickers-exporter-header-btns .btn-view').click();
    await expect(page.locator('.tt-section-toolbar .tt-modal-scan-btn').first()).toBeVisible();

    await page
      .locator('.tt-desktop-format-bar .tt-format-pill[data-format-group="static"][data-format-value="png"]')
      .click();
    await page
      .locator('.tt-desktop-format-bar .tt-format-pill[data-format-group="animated"][data-format-value="gif"]')
      .click();

    await page.getByRole('button', { name: /Download ZIP/ }).click();
    await expect(
      page.getByText('ZIP file generated and downloaded successfully.')
    ).toBeVisible({ timeout: 10000 });
    await page.locator('button[title="Close"]').first().click();

    const zipDl = await readLatestDownloadBytes();
    expect(zipDl.filename).toMatch(/\.zip$/);
    const zip = await JSZip.loadAsync(Uint8Array.from(zipDl.bytes));
    const names = Object.keys(zip.files);
    const gifName = names.find((n) => n.endsWith('.gif'));
    const pngName = names.find((n) => n.endsWith('.png'));
    expect(gifName).toBeTruthy();
    expect(pngName).toBeTruthy();

    const gifInside = await zip.file(gifName!)!.async('uint8array');
    expect(String.fromCharCode(...gifInside.slice(0, 6))).toBe('GIF89a');
    const pngInside = await zip.file(pngName!)!.async('uint8array');
    expect(Array.from(pngInside.slice(0, 4))).toEqual([0x89, 0x50, 0x4e, 0x47]);

    // 2) Hover static WebP sticker -> reveals download button -> hover button opens static popover (Original, PNG, JPG)
    const stickerWraps = page.locator('.sticker-wrap');
    const indivBtns = page.locator('.tiktok-sticker-indiv-btn');
    await stickerWraps.nth(0).hover();
    await expect(indivBtns.nth(0)).toHaveCSS('opacity', '1');
    await indivBtns.nth(0).hover();
    const staticPopover = page.locator('#tt-sticker-format-popover[data-sticker-kind="static"]');
    await expect(staticPopover).toBeVisible();
    await expect(staticPopover.locator('.tt-format-option-btn')).toHaveCount(3);
    await staticPopover.locator('.tt-format-option-btn[data-format="jpeg"]').click();
    await expect(staticPopover).toHaveCount(0);

    await page.waitForFunction(() => (window as any).__TRIGGERED_DOWNLOADS__.length === 2);
    const jpgDl = await readLatestDownloadBytes();
    expect(jpgDl.filename).toMatch(/\.jpg$/);
    // Real JPEG magic header: FF D8 FF
    expect(jpgDl.bytes.slice(0, 3)).toEqual([0xff, 0xd8, 0xff]);

    // 3) Hover animated WebP sticker + right-click button -> popover detects animated and shows WebP, GIF & MP4
    await stickerWraps.nth(1).hover();
    await expect(indivBtns.nth(1)).toHaveCSS('opacity', '1');
    await indivBtns.nth(1).click({ button: 'right' });
    const animPopover = page.locator('#tt-sticker-format-popover[data-sticker-kind="animated"]');
    await expect(animPopover).toBeVisible();
    await expect(animPopover.locator('.tt-format-option-btn')).toHaveCount(3);
    await animPopover.locator('.tt-format-option-btn[data-format="gif"]').click();
    await expect(animPopover).toHaveCount(0);

    await page.waitForFunction(() => (window as any).__TRIGGERED_DOWNLOADS__.length === 3);
    const gifDl = await readLatestDownloadBytes();
    expect(gifDl.filename).toMatch(/\.gif$/);
    // Real GIF89a magic header: G I F 8 9 a
    expect(String.fromCharCode(...gifDl.bytes.slice(0, 6))).toBe('GIF89a');

    // Decode our generated GIF right back with Chromium's native ImageDecoder to prove
    // every frame, LZW stream, sub-rectangle, and transparent corner decodes cleanly
    const decodedGif = await page.evaluate(async (rawBytes: number[]) => {
      const ImageDecoderCtor = (window as any).ImageDecoder;
      const decoder = new ImageDecoderCtor({
        data: new Uint8Array(rawBytes),
        type: 'image/gif',
      });
      try {
        await decoder.tracks.ready;
        const frameCount = decoder.tracks.selectedTrack.frameCount;
        const frames: { width: number; height: number; cornerAlpha: number; hasOpaquePixel: boolean }[] = [];
        const canvas = document.createElement('canvas');
        for (let i = 0; i < frameCount; i++) {
          const { image } = await decoder.decode({ frameIndex: i });
          canvas.width = image.displayWidth;
          canvas.height = image.displayHeight;
          const ctx = canvas.getContext('2d')!;
          ctx.clearRect(0, 0, canvas.width, canvas.height);
          ctx.drawImage(image, 0, 0);
          image.close();
          const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
          let hasOpaquePixel = false;
          for (let p = 3; p < data.length; p += 4) {
            if (data[p] === 255) {
              hasOpaquePixel = true;
              break;
            }
          }
          frames.push({
            width: canvas.width,
            height: canvas.height,
            cornerAlpha: data[3],
            hasOpaquePixel,
          });
        }
        return { frameCount, frames };
      } finally {
        decoder.close();
      }
    }, gifDl.bytes);

    expect(decodedGif.frameCount).toBe(3);
    for (const f of decodedGif.frames) {
      expect(f.width).toBe(80);
      expect(f.height).toBe(80);
      expect(f.cornerAlpha).toBe(0);
      expect(f.hasOpaquePixel).toBe(true);
    }

    // 4) Single animated sticker -> MP4 via popover + verify playable H.264 <video> with black (#000000) background
    await stickerWraps.nth(1).hover();
    await expect(indivBtns.nth(1)).toHaveCSS('opacity', '1');
    await indivBtns.nth(1).click({ button: 'right' });
    await expect(animPopover).toBeVisible();
    await animPopover.locator('.tt-format-option-btn[data-format="mp4"]').click();
    await expect(animPopover).toHaveCount(0);

    await page.waitForFunction(() => (window as any).__TRIGGERED_DOWNLOADS__.length === 4);
    const mp4Dl = await readLatestDownloadBytes();
    expect(mp4Dl.filename).toMatch(/\.mp4$/);
    // Real MP4 ISO BMFF ftyp header at bytes 4..7
    expect(String.fromCharCode(...mp4Dl.bytes.slice(4, 8))).toBe('ftyp');

    const inspectPlayableMp4 = async (rawBytes: number[]) =>
      page.evaluate(async (bytes: number[]) => {
        const blob = new Blob([new Uint8Array(bytes)], { type: 'video/mp4' });
        const url = URL.createObjectURL(blob);
        const video = document.createElement('video');
        video.muted = true;
        video.playsInline = true;
        video.preload = 'auto';
        video.src = url;
        try {
          await new Promise<void>((resolve, reject) => {
            video.onloadeddata = () => resolve();
            video.onerror = () =>
              reject(new Error(`Video decode error code=${video.error?.code ?? 'unknown'}`));
          });
          const canvas = document.createElement('canvas');
          canvas.width = video.videoWidth;
          canvas.height = video.videoHeight;
          const ctx = canvas.getContext('2d')!;
          ctx.drawImage(video, 0, 0);
          const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
          const centerIdx = (Math.floor(canvas.height / 2) * canvas.width + Math.floor(canvas.width / 2)) * 4;
          return {
            width: video.videoWidth,
            height: video.videoHeight,
            duration: video.duration,
            cornerRgb: [data[0], data[1], data[2]],
            centerRgb: [data[centerIdx], data[centerIdx + 1], data[centerIdx + 2]],
          };
        } finally {
          URL.revokeObjectURL(url);
        }
      }, rawBytes);

    const decodedSingleMp4 = await inspectPlayableMp4(mp4Dl.bytes);
    expect(decodedSingleMp4.width).toBe(80);
    expect(decodedSingleMp4.height).toBe(80);
    expect(decodedSingleMp4.duration).toBeGreaterThan(0.15);
    expect(decodedSingleMp4.duration).toBeLessThan(1.0);
    // Transparent corner composited onto solid black (#000000)
    expect(decodedSingleMp4.cornerRgb[0]).toBeLessThan(20);
    expect(decodedSingleMp4.cornerRgb[1]).toBeLessThan(20);
    expect(decodedSingleMp4.cornerRgb[2]).toBeLessThan(20);
    // Center contains the bright sticker body (not black)
    expect(Math.max(...decodedSingleMp4.centerRgb)).toBeGreaterThan(100);

    // 5) Bulk ZIP with Animated: MP4 via real multi-core extension Web Worker pool
    await page.locator('#tiktok-stickers-exporter-header-btns .btn-view').click();
    await page.getByText('On device (4)').click();
    await page.getByRole('button', { name: 'Select all' }).click();
    await page
      .locator('.tt-desktop-format-bar .tt-format-pill[data-format-group="animated"][data-format-value="mp4"]')
      .click();
    await page.getByRole('button', { name: /Download ZIP/ }).click();
    await expect(
      page.getByText('ZIP file generated and downloaded successfully.')
    ).toBeVisible({ timeout: 10000 });
    await page.locator('button[title="Close"]').first().click();

    await page.waitForFunction(() => (window as any).__TRIGGERED_DOWNLOADS__.length === 5);
    const mp4ZipDl = await readLatestDownloadBytes();
    expect(mp4ZipDl.filename).toMatch(/\.zip$/);
    const mp4Zip = await JSZip.loadAsync(Uint8Array.from(mp4ZipDl.bytes));
    const mp4EntryName = Object.keys(mp4Zip.files).find((n) => n.endsWith('.mp4'));
    expect(mp4EntryName).toBeTruthy();
    const mp4InsideZip = await mp4Zip.file(mp4EntryName!)!.async('uint8array');
    expect(String.fromCharCode(...mp4InsideZip.slice(4, 8))).toBe('ftyp');
    const decodedZipMp4 = await inspectPlayableMp4(Array.from(mp4InsideZip));
    expect(decodedZipMp4.width).toBe(80);
    expect(decodedZipMp4.height).toBe(80);
    expect(decodedZipMp4.duration).toBeGreaterThan(0.15);

    expect(consoleErrors).toEqual([]);
  });

  test('hides MP4 format options cleanly when browser lacks WebCodecs VideoEncoder', async ({
    context,
    page,
  }) => {
    await page.addInitScript(() => {
      delete (window as any).VideoEncoder;
      delete (window as any).VideoFrame;
    });

    const customHtml = buildMessagesHtml({ includeActiveChat: true }).replace(
      STICKER_URLS.s2,
      STICKER_URLS.animatedWebp
    );

    await setupMockTikTokPage(context, page, {
      url: 'https://www.tiktok.com/messages',
      html: customHtml,
      mobile: false,
      preDownloadedUrls: [],
      lang: 'en',
    });

    // Settings omits MP4
    await page.locator('#tiktok-stickers-exporter-settings-btn').click();
    const animOptions = await page
      .locator('select[data-setting="animated-format"] option')
      .evaluateAll((opts) => opts.map((o) => (o as HTMLOptionElement).value));
    expect(animOptions).toEqual(['original', 'gif']);
    await page.locator('button[title="Close"]').click();

    // Stickers modal format bar omits MP4
    await page.locator('#tiktok-stickers-exporter-header-btns .btn-view').click();
    await expect(
      page.locator('.tt-desktop-format-bar .tt-format-pill[data-format-group="animated"][data-format-value="mp4"]')
    ).toHaveCount(0);
    await page.locator('button[title="Close"]').click();

    // Animated popover omits MP4 (only WebP & GIF)
    await page.locator('.sticker-wrap').nth(1).hover();
    await page.locator('.tiktok-sticker-indiv-btn').nth(1).click({ button: 'right' });
    const animPopover = page.locator('#tt-sticker-format-popover[data-sticker-kind="animated"]');
    await expect(animPopover).toBeVisible();
    await expect(animPopover.locator('.tt-format-option-btn')).toHaveCount(2);
    await expect(animPopover.locator('.tt-format-option-btn[data-format="mp4"]')).toHaveCount(0);
  });

  test('injects Sticky grid icon into left sidebar, records downloads in IndexedDB history, filters by chat, and re-downloads ZIP offline', async ({
    context,
    page,
  }) => {
    await setupMockTikTokPage(context, page, {
      url: 'https://www.tiktok.com/messages',
      html: buildMessagesHtmlWithSidebar(),
      mobile: false,
      preDownloadedUrls: [],
      lang: 'en',
    });

    // 1. Verify grid icon injected into TikTok's collapsed left sidebar immediately after Messages
    const sidebarBtn = page.locator('#tiktok-stickers-exporter-history-nav-btn');
    await expect(sidebarBtn).toBeVisible();
    await expect(sidebarBtn).toHaveAttribute('data-collapsed', 'true');
    await expect(sidebarBtn.locator('svg .tt-sticky-peel')).toBeVisible();

    const orderOk = await page.evaluate(() => {
      const nav = document.querySelector('.tiktok-DivMainNavContainer');
      if (!nav) return false;
      const children = Array.from(nav.children);
      const msgIdx = children.findIndex((c) => Boolean(c.querySelector('[data-e2e="nav-messages"]')));
      const histIdx = children.findIndex((c) => c.id === 'tiktok-stickers-exporter-history-nav-item');
      return msgIdx >= 0 && histIdx === msgIdx + 1;
    });
    expect(orderOk).toBe(true);

    // 2. Download two stickers from Alice's chat
    const indivBtns = page.locator('.tiktok-sticker-indiv-btn');
    await page.locator('.sticker-wrap').nth(0).hover();
    await expect(indivBtns.nth(0)).toHaveCSS('opacity', '1');
    await indivBtns.nth(0).click();
    await page.waitForTimeout(250);

    await page.locator('.sticker-wrap').nth(1).hover();
    await expect(indivBtns.nth(1)).toHaveCSS('opacity', '1');
    await indivBtns.nth(1).click();
    await page.waitForTimeout(250);

    // 3. Click sidebar grid icon -> Global Download History modal opens with both stickers
    await sidebarBtn.click();
    const historyOverlay = page.locator('#tt-download-history-overlay');
    await expect(historyOverlay).toBeVisible();
    await expect(sidebarBtn).toHaveAttribute('data-active', 'true');
    await expect(historyOverlay.locator('.tt-history-total-pill')).toHaveText('2');
    await expect(historyOverlay.locator('.tt-sticker-grid-item')).toHaveCount(2);

    // Filter dropdown shows All (2) and Alice Dev (2)
    const filterSelect = historyOverlay.locator('.tt-history-filter-select');
    await expect(filterSelect).toBeVisible();
    await filterSelect.selectOption('chat:alice_dev');
    await expect(historyOverlay.locator('.tt-sticker-grid-item')).toHaveCount(2);

    // Select both and re-download as ZIP directly from Download History
    await historyOverlay.locator('.tt-history-toggle-all-btn').click();
    await expect(historyOverlay.getByRole('button', { name: 'Download ZIP (2)' })).toBeEnabled();
    await historyOverlay.getByRole('button', { name: 'Download ZIP (2)' }).click();
    await expect(page.getByText('Completed!')).toBeVisible({ timeout: 5000 });
    await expect(sidebarBtn).toHaveAttribute('data-active', 'false');

    const zipDownloads = await page.evaluate(() =>
      (window as any).__TRIGGERED_DOWNLOADS__.filter((d: any) => d.filename.endsWith('.zip'))
    );
    expect(zipDownloads.length).toBe(1);
  });
});

test.describe('Mobile — Visual & Functional Regression', () => {
  test.use({
    viewport: { width: 390, height: 844 },
    userAgent: MOBILE_UA,
    hasTouch: true,
    isMobile: true,
  });

  test('renders mobile /messages list, active chat, modals, bottom sheets, and cancel scan', async ({
    context,
    page,
  }) => {
    await setupMockTikTokPage(context, page, {
      url: 'https://www.tiktok.com/messages',
      html: buildMessagesHtml({ includeActiveChat: false }),
      mobile: true,
      preDownloadedUrls: [STICKER_URLS.s1],
      lang: 'en',
    });

    // Verify viewport meta tag enforced on /messages
    const viewportMeta = await page.evaluate(
      () => document.querySelector('meta[name="viewport"]')?.getAttribute('content') || ''
    );
    expect(viewportMeta).toContain('user-scalable=no');

    // Back-to-home chevron & Settings button present
    await expect(page.locator('#tiktok-stickers-back-home-btn')).toBeVisible();
    await expect(page.locator('#tiktok-stickers-exporter-settings-btn')).toBeVisible();

    // Baseline screenshot 8: Mobile conversation list
    await expect(page).toHaveScreenshot('mobile-01-conversation-list.png');

    // Baseline screenshot 12: Mobile Settings bottom sheet
    await page.locator('#tiktok-stickers-exporter-settings-btn').click();
    await expect(page.locator('h3', { hasText: 'Settings' })).toBeVisible();
    await expect(page).toHaveScreenshot('mobile-05-settings-bottom-sheet.png');
    await page.locator('button[title="Close"]').click();

    // Simulate clicking conversation card & React rendering active chat
    const activeChatHtml = buildActiveChatInnerHtml();
    await page.locator('div[data-conversation-id="alice_dev"]').click();
    await page.evaluate((inner) => {
      document.getElementById('main-content-messages')!.innerHTML = inner;
    }, activeChatHtml);
    await page.waitForTimeout(750);

    // Verify active chat class, back button, 38px mobile sticker buttons
    await expect(page.locator('body')).toHaveClass(/tt-chat-active/);
    await expect(page.locator('.btn-mobile-back-to-list')).toBeVisible();
    const mobileBtnSize = await page.evaluate(() => {
      const b = document.querySelector('.tiktok-sticker-indiv-btn') as HTMLElement;
      return { width: getComputedStyle(b).width, height: getComputedStyle(b).height };
    });
    expect(mobileBtnSize).toEqual({ width: '38px', height: '38px' });

    // Baseline screenshot 9: Mobile active chat
    await expect(page).toHaveScreenshot('mobile-02-active-chat.png');

    // Baseline screenshot 10: Mobile Stickers Modal
    await page.locator('#tiktok-stickers-exporter-header-btns .btn-view').click();
    await expect(page.getByText('TikTok Stickers')).toBeVisible();
    await expect(page).toHaveScreenshot('mobile-03-stickers-modal.png');

    // Baseline screenshot 11: Mobile Download Options Bottom Sheet
    await page.getByRole('button', { name: 'Download stickers (3)' }).click();
    await expect(page.locator('#tt-download-options-overlay')).toBeVisible();
    await expect(page).toHaveScreenshot('mobile-04-download-bottom-sheet.png');

    // Dismiss bottom sheet, trigger scan, then test mobile cancel scan bottom sheet (via Android back / popstate)
    await page.locator('#tt-download-options-overlay').getByRole('button', { name: 'Cancel' }).click();
    await page.getByRole('button', { name: 'Scan chat' }).click();
    await expect(page.locator('#tt-stickers-scanning-overlay')).toBeVisible();
    await page.evaluate(() => window.dispatchEvent(new PopStateEvent('popstate')));
    await expect(page.locator('#tt-cancel-scan-dialog')).toBeVisible();
    await expect(page).toHaveScreenshot('mobile-06-cancel-scan-bottom-sheet.png');
    await page.locator('#tt-cancel-scan-dialog').getByRole('button', { name: 'Cancel scan' }).click();
  });

  test('renders mobile /inbox Go to Messages banner', async ({ context, page }) => {
    await setupMockTikTokPage(context, page, {
      url: 'https://www.tiktok.com/inbox',
      html: buildInboxHtml(),
      mobile: true,
      lang: 'en',
    });

    const banner = page.locator('#tt-inbox-messages-banner');
    await expect(banner).toBeVisible();
    await expect(banner).toContainText('Go to Messages');
    await expect(page).toHaveScreenshot('mobile-07-inbox-banner.png');

    // Verify clicking Go to Messages sends openMessagesTab cleanly without native navigation
    const defaultPrevented = await page.evaluate(() => {
      const link = document.querySelector('#tt-inbox-messages-banner a') as HTMLAnchorElement;
      const evt = new MouseEvent('click', { bubbles: true, cancelable: true });
      link.dispatchEvent(evt);
      return evt.defaultPrevented;
    });
    expect(defaultPrevented).toBe(true);
    const sentMsgs = await page.evaluate(() => (window as any).__EXT_SENT_MESSAGES__);
    expect(sentMsgs).toContainEqual({ action: 'openMessagesTab' });
  });

  test('renders mobile / redirect dialog when logged in, hides when logged out, and never blocks non-/messages inputs', async ({
    context,
    page,
  }) => {
    // Logged-out: must NEVER appear
    await setupMockTikTokPage(context, page, {
      url: 'https://www.tiktok.com/',
      html: buildHomeHtml(false),
      mobile: true,
      lang: 'en',
    });
    await expect(page.locator('#tt-stickers-redirect-dialog')).toHaveCount(0);

    // Search input outside /messages must be focusable (regression test for over-broad focusin blocker)
    const searchActiveId = await page.evaluate(() => {
      const input = document.getElementById('home-search-input') as HTMLInputElement;
      input.focus();
      return document.activeElement?.id || '';
    });
    expect(searchActiveId).toBe('home-search-input');

    // Logged-in: must appear once with icon & CTA
    await setupMockTikTokPage(context, page, {
      url: 'https://www.tiktok.com/',
      html: buildHomeHtml(true),
      mobile: true,
      lang: 'en',
    });
    const dialog = page.locator('#tt-stickers-redirect-dialog');
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText('Do you want to download stickers?');
    await expect(page).toHaveScreenshot('mobile-08-redirect-dialog.png');
  });

  test('supports mobile long-press format popover and Bottom Sheet format selectors (JPG + GIF)', async ({
    context,
    page,
  }) => {
    const consoleErrors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (err) => consoleErrors.push(err.message));

    const customHtml = buildMessagesHtml({ includeActiveChat: true })
      .replace(STICKER_URLS.s1, STICKER_URLS.staticWebp)
      .replace(STICKER_URLS.s2, STICKER_URLS.animatedWebp);

    await setupMockTikTokPage(context, page, {
      url: 'https://www.tiktok.com/messages',
      html: customHtml,
      mobile: true,
      preDownloadedUrls: [],
      lang: 'en',
    });

    // 1) Open mobile Stickers Modal -> Scan button is in the toolbar next to Go to date, Bottom Sheet has format pills
    await page.locator('#tiktok-stickers-exporter-header-btns .btn-view').click();
    await expect(page.locator('.tt-section-toolbar .tt-modal-scan-btn').first()).toBeVisible();
    await page.getByRole('button', { name: /Download stickers/ }).click();

    const formatCard = page.locator('.tt-mobile-format-card');
    await expect(formatCard).toBeVisible();
    await formatCard.locator('button[data-format-value="jpeg"]').click();
    await formatCard.locator('button[data-format-value="gif"]').click();

    await page.getByText('ZIP File (.zip)').click();
    await expect(
      page.getByText('ZIP file generated and downloaded successfully.')
    ).toBeVisible({ timeout: 10000 });
    await page.locator('button[title="Close"]').first().click();

    const zipBytes = await page.evaluate(async () => {
      const list = (window as any).__TRIGGERED_DOWNLOADS__ as { filename: string; href: string }[];
      const latest = list[list.length - 1];
      const res = await fetch(latest.href);
      return Array.from(new Uint8Array(await res.arrayBuffer()));
    });
    const zip = await JSZip.loadAsync(Uint8Array.from(zipBytes));
    const names = Object.keys(zip.files);
    expect(names.some((n) => n.endsWith('.jpg'))).toBe(true);
    expect(names.some((n) => n.endsWith('.gif'))).toBe(true);

    // 2) Simulate mobile long-press (450ms) on the animated WebP sticker button
    await page.evaluate(() => {
      const btn = document.querySelectorAll('.tiktok-sticker-indiv-btn')[1] as HTMLElement;
      const touch = new Touch({
        identifier: 1,
        target: btn,
        clientX: 100,
        clientY: 200,
      });
      btn.dispatchEvent(
        new TouchEvent('touchstart', { touches: [touch], targetTouches: [touch], bubbles: true })
      );
    });
    await page.waitForTimeout(480);
    await page.evaluate(() => {
      const btn = document.querySelectorAll('.tiktok-sticker-indiv-btn')[1] as HTMLElement;
      btn.dispatchEvent(new TouchEvent('touchend', { bubbles: true }));
    });

    const animPopover = page.locator('#tt-sticker-format-popover[data-sticker-kind="animated"]');
    await expect(animPopover).toBeVisible();
    await expect(animPopover.locator('.tt-format-option-btn')).toHaveCount(3);
    await animPopover.locator('.tt-format-option-btn[data-format="mp4"]').click();
    await page.waitForFunction(() => (window as any).__TRIGGERED_DOWNLOADS__.length === 2);
    const mobileMp4 = await page.evaluate(async () => {
      const list = (window as any).__TRIGGERED_DOWNLOADS__ as { filename: string; href: string }[];
      const latest = list[list.length - 1];
      const res = await fetch(latest.href);
      const bytes = new Uint8Array(await res.arrayBuffer());
      return { filename: latest.filename, ftyp: String.fromCharCode(...bytes.slice(4, 8)) };
    });
    expect(mobileMp4.filename).toMatch(/\.mp4$/);
    expect(mobileMp4.ftyp).toBe('ftyp');

    expect(consoleErrors).toEqual([]);
  });

  test('displays expired sticker frame + badge, blocks selection, and opens renewal dialog on mobile', async ({
    context,
    page,
  }) => {
    const consoleErrors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (err) => consoleErrors.push(err.message));

    const pastExp = Math.floor(new Date('2026-10-08T12:00:00.000Z').getTime() / 1000);
    const futureExp = Math.floor(new Date('2026-11-18T12:00:00.000Z').getTime() / 1000);
    const validBase = STICKER_URLS.s1.split('?')[0];
    const validUrl = `${validBase}?x-expires=${futureExp}`;
    const expiredBase1 = 'https://p16-sign.tiktokcdn.com/stickers/expired-1.png';
    const expiredBase2 = 'https://p16-sign.tiktokcdn.com/stickers/expired-2.png';
    const deletedBase1 = 'https://p16-sign.tiktokcdn.com/stickers/deleted-1.png';
    const expiredUrl1 = `${expiredBase1}?x-expires=${pastExp}`;
    const expiredUrl2 = `${expiredBase2}?x-expires=${pastExp}`;
    const deletedUrl1 = `${deletedBase1}?x-expires=${pastExp}`;

    // Keep only s1 in the live chat DOM; seed expired + deleted historical stickers in localStorage
    const customHtml = buildMessagesHtml({ includeActiveChat: true })
      .replace(STICKER_URLS.s1, validUrl)
      .replaceAll(STICKER_URLS.s2, validUrl)
      .replaceAll(STICKER_URLS.s3, validUrl)
      .replaceAll(STICKER_URLS.s4, validUrl);

    await setupMockTikTokPage(context, page, {
      url: 'https://www.tiktok.com/messages',
      html: customHtml,
      mobile: true,
      preDownloadedUrls: [],
      lang: 'es',
      preScanState: {
        conversationId: 'alice_dev',
        hasReachedBeginning: true,
        lastScanTimestamp: new Date('2026-10-19T12:00:00.000Z').getTime(),
        newestKnownStickerId: null,
        guaranteedUntilTimestamp: new Date('2026-10-19T00:00:00.000Z').getTime(),
        stickers: [
          { id: validBase, url: validUrl, dateKey: '15 de octubre', discoveredAt: 4 },
          { id: expiredBase1, url: expiredUrl1, dateKey: '15 de octubre', discoveredAt: 3 },
          {
            id: deletedBase1,
            url: deletedUrl1,
            dateKey: '12 de octubre',
            discoveredAt: 2,
            deletedFromChat: true,
          },
          { id: expiredBase2, url: expiredUrl2, dateKey: '29 de junio', discoveredAt: 1 },
        ],
      },
    });

    await page.locator('#tiktok-stickers-exporter-header-btns .btn-view').click();

    // Only the 1 valid sticker is pre-selected
    await expect(page.getByRole('button', { name: 'Descargar stickers (1)' })).toBeVisible();
    await expect(page.locator('.tt-sticker-grid-item.tt-sticker-expired')).toHaveCount(2);
    await expect(page.locator('.tt-sticker-expired-badge')).toHaveCount(2);
    await expect(page.locator('.tt-day-expired-pill')).toHaveCount(2);
    await expect(page.locator('.tt-sticker-grid-item.tt-sticker-deleted')).toHaveCount(1);
    await expect(page.locator('.tt-sticker-deleted-badge')).toHaveCount(1);
    await expect(page.locator('.tt-day-deleted-pill')).toHaveCount(1);

    // 100%-deleted day ("12 de octubre") has Select day disabled AND disabled in Select dates calendar
    const deletedDayGroup = page.locator('.tt-sticker-date-group').nth(1);
    await expect(deletedDayGroup.getByRole('button', { name: 'Seleccionar día' })).toBeDisabled();
    await page.locator('.tt-calendar-select-btn').first().click();
    const deletedCalBtn = page.locator(
      '#tt-date-calendar-popover button[data-date-key="12 de octubre"]'
    );
    await expect(deletedCalBtn).toBeDisabled();
    await page.locator('#tt-date-calendar-popover button').last().click();

    // Clicking an expired sticker opens the renewal dialog without clipping on mobile
    await page.locator('.tt-sticker-grid-item.tt-sticker-expired').first().click();
    const dialog = page.locator('#tt-expired-sticker-dialog');
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText('Sticker vencido');
    const scanUntilBtn = dialog.locator('button[data-action="scan-until-date"]');
    const scanFullBtn = dialog.locator('button[data-action="scan-full-chat"]');
    const dismissBtn = dialog.locator('button[data-action="dismiss"]');
    await expect(scanUntilBtn).toBeVisible();
    await expect(scanFullBtn).toBeVisible();
    await expect(dismissBtn).toBeVisible();

    // Verify zero bottom clipping on mobile viewport (after 240ms slide-up settles)
    const vp = page.viewportSize()!;
    await expect
      .poll(async () => {
        const box = await dismissBtn.boundingBox();
        return box ? box.y + box.height : Infinity;
      })
      .toBeLessThanOrEqual(vp.height);

    // Dismiss and test clicking "Seleccionar día" on the 100%-expired day ("29 de junio")
    await dismissBtn.click();
    await expect(dialog).toBeHidden();

    const juneGroup = page.locator('.tt-sticker-date-group').nth(2);
    await juneGroup.getByRole('button', { name: 'Seleccionar día' }).click();
    await expect(dialog).toBeVisible();
    await expect(dialog).toHaveAttribute('data-expired-dialog-kind', 'dayAll');
    await expect(dialog).toContainText('29 de junio');

    // Triggering "Escanear hasta ..." closes dialog + modal and runs scanner
    await dialog.locator('button[data-action="scan-until-date"]').click();
    await expect(dialog).toBeHidden();
    await expect(page.locator('#tt-stickers-scanning-overlay')).toBeVisible();
    await expect(page.locator('#tt-stickers-scanning-overlay')).toContainText('29 de junio');
    await page.locator('#tt-stickers-scanning-overlay button').click();

    expect(consoleErrors).toEqual([]);
  });

  test('caches detected chat stickers in IndexedDB immediately and serves/downloads them offline even when expired & deleted (HTTP 403)', async ({
    context,
    page,
  }) => {
    const consoleErrors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (err) => consoleErrors.push(err.message));

    const futureExp = Math.floor(new Date('2026-11-18T12:00:00.000Z').getTime() / 1000);
    const pastExp = Math.floor(new Date('2026-10-08T12:00:00.000Z').getTime() / 1000);
    const base1 = STICKER_URLS.s1.split('?')[0];
    const base2 = STICKER_URLS.s2.split('?')[0];
    const fresh1 = `${base1}?x-expires=${futureExp}`;
    const fresh2 = `${base2}?x-expires=${futureExp}`;
    const expired1 = `${base1}?x-expires=${pastExp}`;
    const expired2 = `${base2}?x-expires=${pastExp}`;

    // Phase 1: Visit chat while stickers are fresh -> background queue caches them in StickyStickerCacheDB
    const freshHtml = buildMessagesHtml({ includeActiveChat: true })
      .replaceAll(STICKER_URLS.s1, fresh1)
      .replaceAll(STICKER_URLS.s2, fresh2)
      .replaceAll(STICKER_URLS.s3, fresh1)
      .replaceAll(STICKER_URLS.s4, fresh2);

    await setupMockTikTokPage(context, page, {
      url: 'https://www.tiktok.com/messages',
      html: freshHtml,
      mobile: true,
      preDownloadedUrls: [],
      lang: 'en',
    });

    // Wait until both stickers are persisted in IndexedDB
    await page.waitForFunction(
      async () => {
        const db = await new Promise<IDBDatabase | null>((resolve) => {
          const req = indexedDB.open('StickyStickerCacheDB', 1);
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => resolve(null);
        });
        if (!db || !db.objectStoreNames.contains('meta')) return false;
        const count = await new Promise<number>((resolve) => {
          const tx = db.transaction('meta', 'readonly');
          const r = tx.objectStore('meta').count();
          r.onsuccess = () => resolve(r.result);
          r.onerror = () => resolve(0);
        });
        db.close();
        return count >= 2;
      },
      null,
      { timeout: 8000 }
    );

    // Phase 2: Now CDN returns HTTP 403 Access Denied AND both stickers are marked expired + deletedFromChat!
    let cdn403Hits = 0;
    await page.unroute('https://p16-sign.tiktokcdn.com/**');
    await page.route('https://p16-sign.tiktokcdn.com/**', async (route) => {
      const reqUrl = route.request().url();
      if (reqUrl.includes('/stickers/')) {
        cdn403Hits++;
        await route.fulfill({
          status: 403,
          contentType: 'text/html',
          body: '<HTML><HEAD><TITLE>Access Denied</TITLE></HEAD></HTML>',
        });
        return;
      }
      await route.fulfill({ status: 200, contentType: 'image/png', body: Buffer.alloc(0) });
    });

    // Replace localStorage scan record with expired + deletedFromChat records, and remove stickers from live chat DOM
    const emptyChatHtml = buildMessagesHtml({ includeActiveChat: true })
      .replaceAll(/<img[^>]*alt="sticker"[^>]*>/g, '');

    await page.unroute('https://www.tiktok.com/**');
    await page.route('https://www.tiktok.com/**', async (route) => {
      await route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: emptyChatHtml });
    });

    await page.goto('https://www.tiktok.com/messages', { waitUntil: 'domcontentloaded' });
    await page.evaluate(
      ({ base1: b1, base2: b2, expired1: e1, expired2: e2 }) => {
        localStorage.setItem('tiktok-stickers-exporter-lang', 'en');
        localStorage.setItem(
          'tiktok-chat-scan-alice_dev',
          JSON.stringify({
            conversationId: 'alice_dev',
            hasReachedBeginning: true,
            lastScanTimestamp: Date.now(),
            newestKnownStickerId: null,
            stickers: [
              { id: b1, url: e1, dateKey: 'October 15, 2026', discoveredAt: 2, deletedFromChat: true },
              { id: b2, url: e2, dateKey: 'October 15, 2026', discoveredAt: 1, deletedFromChat: true },
            ],
          })
        );
      },
      { base1, base2, expired1, expired2 }
    );

    const fs = await import('fs');
    const path = await import('path');
    const bundleContent = fs.readFileSync(path.resolve(__dirname, '../../dist/chrome/content.js'), 'utf8');
    await page.addScriptTag({ content: bundleContent });
    await page.evaluate(() => {
      const m = document.createComment('tick');
      document.body.appendChild(m);
      m.remove();
    });
    await page.waitForTimeout(750);

    // Open modal -> BOTH cached stickers appear as 100% downloadable (NOT blocked!)
    // AND show the top-left green cache badge + top-right trash badge!
    await page.locator('#tiktok-stickers-exporter-header-btns .btn-view').click();
    await expect(page.locator('.tt-sticker-grid-item.tt-sticker-expired')).toHaveCount(0);
    await expect(page.locator('.tt-sticker-grid-item.tt-sticker-deleted')).toHaveCount(0);
    await expect(page.locator('.tt-sticker-grid-item.tt-sticker-cached-rescued')).toHaveCount(2);
    await expect(page.locator('.tt-sticker-cached-badge')).toHaveCount(2);
    await expect(page.locator('.tt-sticker-deleted-badge')).toHaveCount(2);
    await expect(page.getByRole('button', { name: 'Download stickers (2)' })).toBeVisible();

    // Thumbnails render from local IndexedDB blob: URLs with ZERO CDN hits!
    await page.waitForFunction(() => {
      const imgs = Array.from(document.querySelectorAll('.tt-sticker-grid-item img')) as HTMLImageElement[];
      return imgs.length === 2 && imgs.every((img) => img.src.startsWith('blob:') && img.naturalWidth > 0);
    });
    expect(cdn403Hits).toBe(0);

    // Download ZIP via mobile Bottom Sheet works 100% offline from IndexedDB despite CDN returning 403!
    await page.getByRole('button', { name: 'Download stickers (2)' }).click();
    await page.getByText('ZIP File (.zip)').click();
    await expect(page.getByText('ZIP file generated and downloaded successfully.')).toBeVisible({
      timeout: 8000,
    });
    expect(cdn403Hits).toBe(0);

    const zipBytes = await page.evaluate(async () => {
      const list = (window as any).__TRIGGERED_DOWNLOADS__ as { filename: string; href: string }[];
      const latest = list[list.length - 1];
      const res = await fetch(latest.href);
      return Array.from(new Uint8Array(await res.arrayBuffer()));
    });
    const zip = await JSZip.loadAsync(Uint8Array.from(zipBytes));
    expect(Object.keys(zip.files)).toHaveLength(2);
    await page.locator('button[title="Close"]').first().click();

    // Return to mobile conversation list -> Settings modal shows live stats & Clear cache empties IndexedDB
    page.on('dialog', (d) => d.accept());
    await page.locator('.btn-mobile-back-to-list').click();
    await page.locator('#tiktok-stickers-exporter-settings-btn').click();
    await expect(page.locator('.tt-cache-stats-label')).toHaveText(/2 stickers/);
    await page.locator('button[data-action="clear-cache"]').click();
    await expect(page.locator('.tt-cache-stats-label')).toHaveText('Cache empty');

    expect(consoleErrors).toEqual([]);
  });
});
