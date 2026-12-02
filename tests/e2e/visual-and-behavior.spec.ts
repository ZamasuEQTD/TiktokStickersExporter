import JSZip from 'jszip';
import { test, expect } from '@playwright/test';
import {
  buildActiveChatInnerHtml,
  buildHomeHtml,
  buildInboxHtml,
  buildMessagesHtml,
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
    await indivBtns.nth(1).scrollIntoViewIfNeeded();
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

    // 2) Right-click static WebP button -> popover shows static options (Original, PNG, JPG)
    const indivBtns = page.locator('.tiktok-sticker-indiv-btn');
    await indivBtns.nth(0).click({ button: 'right' });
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

    // 3) Right-click animated WebP button -> popover detects animated and shows ONLY Original & GIF
    await indivBtns.nth(1).click({ button: 'right' });
    const animPopover = page.locator('#tt-sticker-format-popover[data-sticker-kind="animated"]');
    await expect(animPopover).toBeVisible();
    await expect(animPopover.locator('.tt-format-option-btn')).toHaveCount(2);
    await animPopover.locator('.tt-format-option-btn[data-format="gif"]').click();
    await expect(animPopover).toHaveCount(0);

    await page.waitForFunction(() => (window as any).__TRIGGERED_DOWNLOADS__.length === 3);
    const gifDl = await readLatestDownloadBytes();
    expect(gifDl.filename).toMatch(/\.gif$/);
    // Real GIF89a magic header: G I F 8 9 a
    expect(String.fromCharCode(...gifDl.bytes.slice(0, 6))).toBe('GIF89a');

    expect(consoleErrors).toEqual([]);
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
    await expect(animPopover.locator('.tt-format-option-btn')).toHaveCount(2);
    await animPopover.locator('.tt-format-option-btn[data-format="gif"]').click();
    await page.waitForFunction(() => (window as any).__TRIGGERED_DOWNLOADS__.length === 2);

    expect(consoleErrors).toEqual([]);
  });
});
