import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { expect, test } from '@playwright/test';
import { probeMp4Bytes } from '../../src/content/mp4Trimmer';

const ROOT_DIR = path.resolve(__dirname, '../..');
const BUNDLE_PATH = path.join(ROOT_DIR, 'dist/chrome/content.js');

const DESKTOP_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const MOBILE_UA =
  'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';

const VIDEO_ID = '7714468030234905864';
const VIDEO_CDN_URL = `https://v16-webapp-prime.tiktok.com/video/tos/useast2a/${VIDEO_ID}/?mime_type=video_mp4&tk=tt_chain_token`;

function generateRealTestMp4(): Buffer {
  const tmpFile = path.join(os.tmpdir(), `sticky-clip-test-${Date.now()}.mp4`);
  try {
    execFileSync(
      'ffmpeg',
      [
        '-y',
        '-f',
        'lavfi',
        '-i',
        'testsrc=duration=3:size=540x960:rate=30',
        '-f',
        'lavfi',
        '-i',
        'sine=frequency=440:duration=3',
        '-c:v',
        'libx264',
        '-profile:v',
        'main',
        '-pix_fmt',
        'yuv420p',
        '-g',
        '15',
        '-c:a',
        'aac',
        '-b:a',
        '64k',
        '-movflags',
        '+faststart',
        tmpFile,
      ],
      { stdio: 'pipe' }
    );
    return fs.readFileSync(tmpFile);
  } finally {
    if (fs.existsSync(tmpFile)) {
      fs.unlinkSync(tmpFile);
    }
  }
}

function buildMockTikTokFeedHtml(): string {
  const universalData = {
    __DEFAULT_SCOPE__: {
      'webapp.video-detail': {
        itemInfo: {
          itemStruct: {
            id: VIDEO_ID,
            desc: 'Desktop video clipper E2E test',
            author: { uniqueId: 'test_creator' },
            video: {
              duration: 3,
              width: 540,
              height: 960,
              codecType: 'h264',
              playAddr: VIDEO_CDN_URL,
              bitrateInfo: [
                {
                  CodecType: 'h264',
                  Format: 'mp4',
                  Bitrate: 500000,
                  PlayAddr: { UrlList: [VIDEO_CDN_URL] },
                },
              ],
            },
          },
        },
      },
    },
  };

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>TikTok Explore</title>
  <script id="__UNIVERSAL_DATA_FOR_REHYDRATION__" type="application/json">${JSON.stringify(universalData)}</script>
  <style>
    body { margin: 0; background: #121212; color: #fff; font-family: sans-serif; display: flex; justify-content: center; align-items: center; height: 100vh; }
    article { display: flex; align-items: flex-end; gap: 16px; }
    .video-box { width: 280px; height: 480px; background: #000; border-radius: 12px; overflow: hidden; display: flex; align-items: center; justify-content: center; }
    .video-box video { width: 100%; height: 100%; object-fit: cover; }
    .action-rail { display: flex; flex-direction: column; align-items: center; gap: 14px; }
    .action-rail button.native-btn { display: flex; flex-direction: column; align-items: center; gap: 4px; background: transparent; border: none; color: #fff; cursor: pointer; }
    .action-rail .circle { width: 48px; height: 48px; border-radius: 50%; background: rgba(255,255,255,0.12); display: flex; align-items: center; justify-content: center; }
  </style>
</head>
<body>
  <article>
    <div class="video-box" id="xgwrapper-0-${VIDEO_ID}">
      <video muted playsinline></video>
    </div>
    <section class="action-rail">
      <button class="native-btn"><span class="circle" data-e2e="like-icon">♥</span><strong>95.8K</strong></button>
      <button class="native-btn"><span class="circle" data-e2e="comment-icon">💬</span><strong>315</strong></button>
      <button class="native-btn"><span class="circle" data-e2e="favorite-icon">🔖</span><strong>5530</strong></button>
      <button class="native-btn" id="native-share"><span class="circle" data-e2e="share-icon">↗</span><strong>31K</strong></button>
    </section>
  </article>
</body>
</html>`;
}

test.describe('Desktop TikTok Video Clipper E2E (MP4, WebM, GIF)', () => {
  test.use({
    viewport: { width: 1280, height: 800 },
    userAgent: DESKTOP_UA,
  });

  test('injects Clip button on desktop, trims MP4 (with & without audio), WebM, and GIF cleanly', async ({
    page,
  }) => {
    test.setTimeout(60_000);
    const sampleMp4 = generateRealTestMp4();
    const consoleErrors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (err) => consoleErrors.push(err.message));

    await page.route('https://www.tiktok.com/**', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'text/html; charset=utf-8',
        body: buildMockTikTokFeedHtml(),
      });
    });

    await page.route('https://v16-webapp-prime.tiktok.com/**', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'video/mp4',
        headers: {
          'Access-Control-Allow-Origin': 'https://www.tiktok.com',
          'Access-Control-Allow-Credentials': 'true',
        },
        body: sampleMp4,
      });
    });

    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'maxTouchPoints', { value: 0, configurable: true });
      Object.defineProperty(window.screen, 'width', { value: 1280, configurable: true });
      Object.defineProperty(window.screen, 'height', { value: 800, configurable: true });

      (window as any).chrome = {
        runtime: {
          id: 'sticky-test-extension-id',
          getURL: (p: string) => `https://mock-extension.local/${p.replace(/^\//, '')}`,
          sendMessage: () => Promise.resolve({ ok: false }),
          onMessage: { addListener: () => {} },
        },
        i18n: { getMessage: () => '' },
      };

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
    });

    await page.goto('https://www.tiktok.com/explore', { waitUntil: 'domcontentloaded' });
    await page.evaluate(() => localStorage.setItem('tiktok-stickers-exporter-lang', 'en'));
    await page.addScriptTag({ content: fs.readFileSync(BUNDLE_PATH, 'utf8') });
    await page.waitForTimeout(450);

    // 1. Native-looking Sticker button appears right below Share
    const clipBtn = page.locator('[data-tt-video-clip-btn="true"]');
    await expect(clipBtn).toBeVisible();
    await expect(clipBtn).toContainText('Sticker');

    // 2. Open modal and verify video preview loads real MP4 metadata
    await clipBtn.click();
    const modal = page.locator('[data-tt-video-clipper-modal="true"]');
    await expect(modal).toBeVisible();
    await expect(modal.locator('[data-tt-clip-save-btn="true"]')).toBeVisible({ timeout: 8000 });

    const settingsBtn = modal.locator('[data-tt-clip-settings-btn="true"]');
    const settingsPopover = modal.locator('[data-tt-clip-settings-popover="true"]');
    const openSettings = async () => {
      if (!(await settingsPopover.isVisible())) {
        await settingsBtn.click();
        await expect(settingsPopover).toBeVisible();
      }
    };

    const previewDuration = await page.waitForFunction(() => {
      const v = document.querySelector('[data-tt-video-clipper-modal="true"] video') as HTMLVideoElement | null;
      return v && Number.isFinite(v.duration) && v.duration >= 2.5 ? v.duration : null;
    });
    expect(await previewDuration.jsonValue()).toBeGreaterThanOrEqual(2.8);

    // 3. Adjust start handle to 0.5s (5x ArrowRight) and end handle to 2.0s (10x ArrowLeft)
    const startHandle = modal.locator('[data-handle="start"]');
    const endHandle = modal.locator('[data-handle="end"]');
    await startHandle.focus();
    for (let i = 0; i < 5; i++) {
      await page.keyboard.press('ArrowRight');
    }
    await endHandle.focus();
    for (let i = 0; i < 10; i++) {
      await page.keyboard.press('ArrowLeft');
    }

    const fetchLastDownloadBytes = async (): Promise<{ filename: string; bytes: Uint8Array }> => {
      const data = await page.evaluate(async () => {
        const list = (window as any).__TRIGGERED_DOWNLOADS__ as { filename: string; href: string }[];
        const latest = list[list.length - 1];
        const res = await fetch(latest.href);
        const bytes = Array.from(new Uint8Array(await res.arrayBuffer()));
        return { filename: latest.filename, bytes };
      });
      return { filename: data.filename, bytes: Uint8Array.from(data.bytes) };
    };

    // 4. Export MP4 WITH audio -> verify valid MP4 with audio AND real Chromium playback!
    await modal.locator('[data-tt-clip-save-btn="true"]').click();
    await expect(modal.getByText('Clip saved successfully!')).toBeVisible({ timeout: 8000 });
    const mp4WithAudio = await fetchLastDownloadBytes();
    expect(mp4WithAudio.filename).toMatch(/\.mp4$/);
    expect(mp4WithAudio.filename).not.toContain('-muted');
    const mp4AudioProbe = probeMp4Bytes(mp4WithAudio.bytes);
    expect(mp4AudioProbe.hasVideo).toBe(true);
    expect(mp4AudioProbe.hasAudio).toBe(true);

    // Verify Chromium itself decodes our trimmed MP4 cleanly!
    const decodedInChromium = await page.evaluate(async () => {
      const list = (window as any).__TRIGGERED_DOWNLOADS__ as { filename: string; href: string }[];
      const latest = list[list.length - 1];
      return new Promise<{ width: number; height: number; duration: number }>((resolve, reject) => {
        const v = document.createElement('video');
        v.muted = true;
        v.preload = 'auto';
        v.onloadeddata = () =>
          resolve({ width: v.videoWidth, height: v.videoHeight, duration: v.duration });
        v.onerror = () => reject(new Error('Trimmed MP4 failed to decode in Chromium'));
        v.src = latest.href;
      });
    });
    expect(decodedInChromium.width).toBe(540);
    expect(decodedInChromium.height).toBe(960);
    expect(decodedInChromium.duration).toBeGreaterThan(1.0);
    expect(decodedInChromium.duration).toBeLessThan(2.2);

    // 4b. If MP4 resize presets appeared (browser supports H.264 VideoEncoder), test 360p MP4 resize + audio copy!
    await openSettings();
    const mp4Res360 = modal.locator('[data-resolution="360"]');
    const mp4H264Supported = (await mp4Res360.count()) > 0;
    if (mp4H264Supported) {
      await mp4Res360.click();
      await modal.locator('[data-tt-clip-save-btn="true"]').click();
      await expect(modal.getByText('Clip saved successfully!')).toBeVisible({ timeout: 15000 });
      const mp4Resized = await fetchLastDownloadBytes();
      expect(mp4Resized.filename).toContain('-360p.mp4');
      const resizedProbe = probeMp4Bytes(mp4Resized.bytes);
      expect(resizedProbe.hasVideo).toBe(true);
      expect(resizedProbe.hasAudio).toBe(true);
      expect(resizedProbe.width).toBe(360);
      expect(resizedProbe.height).toBe(640);
      // Reset back to Original for muted lossless test
      await openSettings();
      await modal.locator('[data-resolution="original"]').click();
    }

    // 5. Export MP4 WITHOUT audio (toggle switch off)
    await openSettings();
    await modal.locator('[role="switch"]').click();
    await expect(modal.locator('[role="switch"]')).toHaveAttribute('aria-checked', 'false');
    await modal.locator('[data-tt-clip-save-btn="true"]').click();
    await expect(modal.getByText('Clip saved successfully!')).toBeVisible({ timeout: 8000 });
    const mp4Muted = await fetchLastDownloadBytes();
    expect(mp4Muted.filename).toContain('-muted.mp4');
    const mp4MutedProbe = probeMp4Bytes(mp4Muted.bytes);
    expect(mp4MutedProbe.hasVideo).toBe(true);
    expect(mp4MutedProbe.hasAudio).toBe(false);

    // 6. Export GIF: Detected native resolution (540p) is selected by default; switch to 8 FPS & 240p resolution
    await openSettings();
    await modal.locator('[data-format="gif"]').click();
    await expect(modal.locator('[role="switch"]')).toBeDisabled();
    await expect(modal.locator('[data-resolution="original"]')).toHaveAttribute('data-selected', 'true');
    await expect(modal.locator('[data-resolution="original"]')).toHaveText('540p');
    await modal.locator('[data-gif-fps="8"]').click();
    await modal.locator('[data-resolution="240"]').click();
    await expect(settingsBtn).toContainText('GIF · 8fps · 240p');
    await modal.locator('[data-tt-clip-save-btn="true"]').click();
    await expect(modal.getByText('Clip saved successfully!')).toBeVisible({ timeout: 15000 });
    const gifOut = await fetchLastDownloadBytes();
    expect(gifOut.filename).toMatch(/-240p\.gif$/);
    expect(String.fromCharCode(...gifOut.bytes.slice(0, 6))).toBe('GIF89a');
    expect(gifOut.bytes.byteLength).toBeGreaterThan(500);

    // 7. Export WebM WITH audio at 360p -> verify valid EBML WebM header AND real Chromium finite-duration decode!
    await openSettings();
    await modal.locator('[data-format="webm"]').click();
    await expect(modal.locator('[role="switch"]')).toBeEnabled();
    await modal.locator('[role="switch"]').click(); // re-enable audio
    await expect(modal.locator('[role="switch"]')).toHaveAttribute('aria-checked', 'true');
    await modal.locator('[data-resolution="360"]').click();
    const webmStartMs = Date.now();
    await modal.locator('[data-tt-clip-save-btn="true"]').click();
    await expect(modal.getByText('Clip saved successfully!')).toBeVisible({ timeout: 15000 });
    const webmElapsedMs = Date.now() - webmStartMs;
    const webmOut = await fetchLastDownloadBytes();
    expect(webmOut.filename).toMatch(/-360p\.webm$/);
    expect(webmOut.filename).not.toContain('-muted');
    expect(Array.from(webmOut.bytes.slice(0, 4))).toEqual([0x1a, 0x45, 0xdf, 0xa3]);
    expect(webmOut.bytes.byteLength).toBeGreaterThan(500);
    // Verify Chromium decodes our fast WebCodecs+webm-muxer 360p WebM with finite duration!
    const decodedWebm = await page.evaluate(async () => {
      const list = (window as any).__TRIGGERED_DOWNLOADS__ as { filename: string; href: string }[];
      const latest = list[list.length - 1];
      return new Promise<{ width: number; height: number; duration: number }>((resolve, reject) => {
        const v = document.createElement('video');
        v.muted = true;
        v.preload = 'auto';
        v.onloadeddata = () =>
          resolve({ width: v.videoWidth, height: v.videoHeight, duration: v.duration });
        v.onerror = () => reject(new Error('Exported WebM failed to decode in Chromium'));
        v.src = latest.href;
      });
    });
    expect(decodedWebm.width).toBe(360);
    expect(decodedWebm.height).toBe(640);
    expect(Number.isFinite(decodedWebm.duration)).toBe(true);
    expect(decodedWebm.duration).toBeGreaterThan(1.0);
    expect(decodedWebm.duration).toBeLessThan(2.5);
    expect(webmElapsedMs).toBeLessThan(8000);

    // 8. Export WebM WITHOUT audio -> verify muted WebM filename & valid EBML WebM header
    await openSettings();
    await modal.locator('[role="switch"]').click();
    await expect(modal.locator('[role="switch"]')).toHaveAttribute('aria-checked', 'false');
    await modal.locator('[data-tt-clip-save-btn="true"]').click();
    await expect(modal.getByText('Clip saved successfully!')).toBeVisible({ timeout: 15000 });
    const webmMutedOut = await fetchLastDownloadBytes();
    expect(webmMutedOut.filename).toContain('-muted.webm');
    expect(Array.from(webmMutedOut.bytes.slice(0, 4))).toEqual([0x1a, 0x45, 0xdf, 0xa3]);
    expect(webmMutedOut.bytes.byteLength).toBeGreaterThan(500);

    // 8b. Spatial Crop Mode: hides normal UI with no default crop, top-left chevron cancel, top-right 1:1 toggle,
    //     HUD hides while dragging/resizing, restores UI, and crops GIF/WebM/MP4/Photo
    const cropBtn = modal.locator('[data-tt-clip-crop-btn="true"]');
    const topOverlay = modal.locator('[data-tt-clip-top-overlay="true"]');
    const bottomOverlay = modal.locator('[data-tt-clip-bottom-overlay="true"]');
    const cropLayer = modal.locator('[data-tt-clip-crop-layer="true"]');
    const cropBox = modal.locator('[data-tt-clip-crop-box="true"]');
    const cropHud = modal.locator('[data-tt-clip-crop-hud="true"]');
    const squareToggle = modal.locator('[data-crop-aspect="1:1"]');

    await cropBtn.click();
    await expect(topOverlay).toBeHidden();
    await expect(bottomOverlay).toBeHidden();
    await expect(cropBox).toBeHidden();
    await expect(modal.locator('[data-tt-clip-crop-cancel="true"]')).toBeVisible();
    await expect(modal.locator('[data-tt-clip-crop-done="true"]')).toBeVisible();
    await expect(squareToggle).toHaveAttribute('data-active', 'false');

    // Clicking 1:1 immediately activates and shows centered 1:1 square
    await squareToggle.click();
    await expect(squareToggle).toHaveAttribute('data-active', 'true');
    await expect(cropBox).toBeVisible();

    // Drag a corner handle to resize 1:1 square; verify HUD fades out mid-drag and returns on mouseup
    const layerBox = await cropLayer.boundingBox();
    expect(layerBox).not.toBeNull();
    const seHandle = modal.locator('[data-crop-handle="se"]');
    const seBox = await seHandle.boundingBox();
    expect(seBox).not.toBeNull();
    await page.mouse.move(seBox!.x + seBox!.width / 2, seBox!.y + seBox!.height / 2);
    await page.mouse.down();
    await page.mouse.move(seBox!.x - 40, seBox!.y - 40, { steps: 6 });
    await expect(cropHud).toHaveAttribute('data-hidden', 'true');
    await page.mouse.up();
    await expect(cropHud).toHaveAttribute('data-hidden', 'false');

    await modal.locator('[data-tt-clip-crop-done="true"]').click();
    await expect(topOverlay).toBeVisible();
    await expect(bottomOverlay).toBeVisible();
    await expect(cropBtn).toHaveAttribute('data-active', 'true');
    await expect(modal.locator('[data-tt-clip-crop-preview="true"]')).toBeVisible();

    // Cropped 1:1 GIF -> verify GIF89a header logical screen width === height!
    await openSettings();
    await modal.locator('[data-format="gif"]').click();
    await modal.locator('[data-resolution="original"]').click();
    await modal.locator('[data-tt-clip-save-btn="true"]').click();
    await expect(modal.getByText('Clip saved successfully!')).toBeVisible({ timeout: 15000 });
    const croppedGif = await fetchLastDownloadBytes();
    expect(croppedGif.filename).toContain('-crop');
    expect(String.fromCharCode(...croppedGif.bytes.slice(0, 6))).toBe('GIF89a');
    const gifW = croppedGif.bytes[6] | (croppedGif.bytes[7] << 8);
    const gifH = croppedGif.bytes[8] | (croppedGif.bytes[9] << 8);
    expect(gifW).toBeGreaterThan(100);
    expect(gifW).toBeLessThanOrEqual(540);
    expect(gifH).toBeLessThan(960);
    expect(Math.abs(gifW - gifH)).toBeLessThanOrEqual(2);

    // Cropped 1:1 WebM -> verify decoded square video dimensions in Chromium!
    await openSettings();
    await modal.locator('[data-format="webm"]').click();
    await modal.locator('[data-resolution="original"]').click();
    await modal.locator('[data-tt-clip-save-btn="true"]').click();
    await expect(modal.getByText('Clip saved successfully!')).toBeVisible({ timeout: 15000 });
    const croppedWebm = await fetchLastDownloadBytes();
    expect(croppedWebm.filename).toContain('-crop');
    expect(Array.from(croppedWebm.bytes.slice(0, 4))).toEqual([0x1a, 0x45, 0xdf, 0xa3]);
    const decodedCroppedWebm = await page.evaluate(async () => {
      const list = (window as any).__TRIGGERED_DOWNLOADS__ as { filename: string; href: string }[];
      const latest = list[list.length - 1];
      return new Promise<{ width: number; height: number; duration: number }>((resolve, reject) => {
        const v = document.createElement('video');
        v.muted = true;
        v.preload = 'auto';
        v.onloadeddata = () =>
          resolve({ width: v.videoWidth, height: v.videoHeight, duration: v.duration });
        v.onerror = () => reject(new Error('Cropped WebM failed to decode in Chromium'));
        v.src = latest.href;
      });
    });
    expect(decodedCroppedWebm.width).toBeGreaterThan(100);
    expect(decodedCroppedWebm.width).toBeLessThanOrEqual(540);
    expect(decodedCroppedWebm.height).toBeLessThan(960);
    expect(Math.abs(decodedCroppedWebm.width - decodedCroppedWebm.height)).toBeLessThanOrEqual(2);

    // Cropped 1:1 MP4 (when H.264 WebCodecs VideoEncoder is available) -> verify square MP4 with audio preserved!
    if (mp4H264Supported) {
      await openSettings();
      await modal.locator('[data-format="mp4"]').click();
      await modal.locator('[role="switch"]').click(); // re-enable audio
      await modal.locator('[data-tt-clip-save-btn="true"]').click();
      await expect(modal.getByText('Clip saved successfully!')).toBeVisible({ timeout: 15000 });
      const croppedMp4 = await fetchLastDownloadBytes();
      expect(croppedMp4.filename).toContain('-crop');
      expect(croppedMp4.filename).toMatch(/\.mp4$/);
      const croppedMp4Probe = probeMp4Bytes(croppedMp4.bytes);
      expect(croppedMp4Probe.hasVideo).toBe(true);
      expect(croppedMp4Probe.hasAudio).toBe(true);
      expect(croppedMp4Probe.width).toBeGreaterThan(100);
      expect(croppedMp4Probe.width).toBeLessThanOrEqual(540);
      expect(croppedMp4Probe.height).toBeLessThan(960);
      expect(Math.abs(croppedMp4Probe.width - croppedMp4Probe.height)).toBeLessThanOrEqual(2);
    }

    // 8c. Photo mode (Single-Frame capture): switch to Photo inside popover, export cropped 1:1 WebP & PNG, decode in Chromium!
    await openSettings();
    await modal.locator('[data-editor-mode="photo"]').click();
    await expect(modal.locator('[data-tt-clip-frame-track="true"]')).toBeVisible();
    await expect(settingsBtn).toContainText('WebP');
    await modal.locator('[data-tt-clip-save-btn="true"]').click();
    await expect(modal.getByText('Image saved successfully!')).toBeVisible({ timeout: 8000 });
    const croppedWebpFrame = await fetchLastDownloadBytes();
    expect(croppedWebpFrame.filename).toContain('-crop');
    expect(croppedWebpFrame.filename).toMatch(/\.webp$/);
    expect(String.fromCharCode(...croppedWebpFrame.bytes.slice(0, 4))).toBe('RIFF');
    expect(String.fromCharCode(...croppedWebpFrame.bytes.slice(8, 12))).toBe('WEBP');

    await openSettings();
    await modal.locator('[data-frame-format="png"]').click();
    await modal.locator('[data-tt-clip-save-btn="true"]').click();
    await expect(modal.getByText('Image saved successfully!')).toBeVisible({ timeout: 8000 });
    const croppedPngFrame = await fetchLastDownloadBytes();
    expect(croppedPngFrame.filename).toContain('-crop');
    expect(croppedPngFrame.filename).toMatch(/\.png$/);
    expect(Array.from(croppedPngFrame.bytes.slice(0, 4))).toEqual([0x89, 0x50, 0x4e, 0x47]);
    const decodedPng = await page.evaluate(async () => {
      const list = (window as any).__TRIGGERED_DOWNLOADS__ as { filename: string; href: string }[];
      const latest = list[list.length - 1];
      return new Promise<{ width: number; height: number }>((resolve, reject) => {
        const img = new Image();
        img.onload = () => resolve({ width: img.naturalWidth, height: img.naturalHeight });
        img.onerror = () => reject(new Error('Cropped PNG frame failed to decode in Chromium'));
        img.src = latest.href;
      });
    });
    expect(decodedPng.width).toBeGreaterThan(100);
    expect(Math.abs(decodedPng.width - decodedPng.height)).toBeLessThanOrEqual(2);

    // Switch back to Animated mode & clear crop back to full frame before fallback test
    await openSettings();
    await modal.locator('[data-editor-mode="animated"]').click();
    await modal.locator('[data-format="webm"]').click();
    await cropBtn.click();
    await page.mouse.click(layerBox!.x + 6, layerBox!.y + 6);
    await expect(cropBox).toBeHidden();
    await modal.locator('[data-tt-clip-crop-done="true"]').click();
    await expect(cropBtn).toHaveAttribute('data-active', 'false');

    // 9. Verify automatic fallback when WebCodecs VideoDecoder is unavailable (GIF + WebM still work!)
    await page.evaluate(() => {
      (window as any).__ORIG_VD__ = (window as any).VideoDecoder;
      (window as any).VideoDecoder = undefined;
    });
    await openSettings();
    await modal.locator('[data-format="gif"]').click();
    await modal.locator('[data-tt-clip-save-btn="true"]').click();
    await expect(modal.getByText('Clip saved successfully!')).toBeVisible({ timeout: 15000 });
    const fallbackGif = await fetchLastDownloadBytes();
    expect(String.fromCharCode(...fallbackGif.bytes.slice(0, 6))).toBe('GIF89a');

    await openSettings();
    await modal.locator('[data-format="webm"]').click();
    await modal.locator('[data-tt-clip-save-btn="true"]').click();
    await expect(modal.getByText('Clip saved successfully!')).toBeVisible({ timeout: 15000 });
    const fallbackWebm = await fetchLastDownloadBytes();
    expect(Array.from(fallbackWebm.bytes.slice(0, 4))).toEqual([0x1a, 0x45, 0xdf, 0xa3]);

    expect(consoleErrors).toEqual([]);
  });
});

test.describe('Mobile TikTok Feed — Clip button MUST NOT appear', () => {
  test.use({
    viewport: { width: 390, height: 844 },
    userAgent: MOBILE_UA,
  });

  test('does not inject desktop Clip button on mobile viewport/UA', async ({ page }) => {
    await page.route('https://www.tiktok.com/**', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'text/html; charset=utf-8',
        body: buildMockTikTokFeedHtml(),
      });
    });

    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'maxTouchPoints', { value: 5, configurable: true });
      Object.defineProperty(window.screen, 'width', { value: 390, configurable: true });
      Object.defineProperty(window.screen, 'height', { value: 844, configurable: true });
      (window as any).chrome = {
        runtime: {
          id: 'sticky-test-extension-id',
          getURL: (p: string) => `https://mock-extension.local/${p.replace(/^\//, '')}`,
          sendMessage: () => Promise.resolve({ ok: false }),
          onMessage: { addListener: () => {} },
        },
        i18n: { getMessage: () => '' },
      };
    });

    await page.goto('https://www.tiktok.com/explore', { waitUntil: 'domcontentloaded' });
    await page.addScriptTag({ content: fs.readFileSync(BUNDLE_PATH, 'utf8') });
    await page.waitForTimeout(450);

    await expect(page.locator('[data-tt-video-clip-btn="true"]')).toHaveCount(0);
  });
});
