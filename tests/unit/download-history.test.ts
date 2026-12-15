import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

vi.mock('webextension-polyfill', () => ({
  default: {
    runtime: {
      getURL: (p: string) => `chrome-extension://mock-id/${p}`,
    },
  },
}));

import {
  clearDownloadHistoryDb,
  getDownloadHistory,
  getHistoryBlob,
  hasHistoryBlobSync,
  recordDownloadHistory,
  removeDownloadHistoryItems,
  resetDownloadHistoryState,
} from '../../src/content/downloadHistory';
import { loadStickerBlob } from '../../src/content/downloader';
import { ELEMENT_IDS, STORAGE_KEYS } from '../../src/content/selectors';
import { clearStickerCache, resetStickerCacheState } from '../../src/content/stickerCache';
import {
  isDownloaded,
  markAsDownloaded,
  resetStorageCache,
  saveConversationScanState,
  setCacheEnabled,
} from '../../src/content/storage';
import {
  closeDownloadHistoryModal,
  showDownloadHistoryModal,
} from '../../src/content/ui/downloadHistoryModal';
import {
  removeSidebarHistoryButton,
  syncSidebarHistoryButton,
} from '../../src/content/ui/sidebarHistoryButton';

describe('download history & sidebar grid button', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
    document.head.innerHTML = '';
    localStorage.clear();
    sessionStorage.clear();
    resetStorageCache();
    resetStickerCacheState();
    resetDownloadHistoryState();
    localStorage.setItem(STORAGE_KEYS.language, 'en');
  });

  afterEach(() => {
    closeDownloadHistoryModal();
    removeSidebarHistoryButton();
    vi.restoreAllMocks();
  });

  it('records downloads with chat/comment provenance, merges multi-chat duplicates, and preserves origin on re-download', async () => {
    const s1v1 = 'https://cdn.tiktok.com/s1.webp?x-expires=1890000000';
    const s1v2 = 'https://cdn.tiktok.com/s1.webp?x-expires=1895000000';
    const s2 = 'https://cdn.tiktok.com/s2.webp?x-expires=1890000000';

    await recordDownloadHistory([
      {
        url: s1v1,
        source: 'chat',
        conversationId: 'alice_dev',
        conversationLabel: 'Alice Dev',
        action: 'single',
        format: 'webp',
        downloadedAt: 1000,
      },
      {
        url: s2,
        source: 'comment',
        action: 'single',
        format: 'gif',
        downloadedAt: 2000,
      },
    ]);

    // Same sticker downloaded later from Bob's chat -> merges into single entry with both conversationIds
    await recordDownloadHistory([
      {
        url: s1v2,
        source: 'chat',
        conversationId: 'bob_art',
        conversationLabel: 'Bob Art',
        action: 'zip',
        format: 'png',
        downloadedAt: 3000,
      },
    ]);

    // Re-downloaded from Global History modal -> must preserve Bob/Alice origin and not turn into 'other'
    await recordDownloadHistory([
      {
        url: s1v2,
        preserveExistingOrigin: true,
        action: 'zip',
        format: 'jpg',
        downloadedAt: 4000,
      },
    ]);

    const history = await getDownloadHistory();
    expect(history).toHaveLength(2);

    // Sorted newest-first: s1 (4000) before s2 (2000)
    expect(history[0].id).toBe('https://cdn.tiktok.com/s1.webp');
    expect(history[0].url).toBe(s1v2);
    expect(history[0].downloadCount).toBe(3);
    expect(history[0].source).toBe('chat');
    expect(history[0].conversationId).toBe('bob_art');
    expect(history[0].conversationLabel).toBe('Bob Art');
    expect(history[0].conversationIds).toEqual(['alice_dev', 'bob_art']);
    expect(history[0].lastFormat).toBe('jpg');

    expect(history[1].id).toBe('https://cdn.tiktok.com/s2.webp');
    expect(history[1].source).toBe('comment');
    expect(history[1].lastFormat).toBe('gif');
    expect(isDownloaded(s1v1)).toBe(true);
    expect(isDownloaded(s2)).toBe(true);
  });

  it('backfills legacy localStorage downloadedIds using stored chat scan records and removes cleanly', async () => {
    const legacyChatUrl = 'https://cdn.tiktok.com/legacy-chat.webp?x-expires=1890000000';
    const legacyUnknownUrl = 'https://cdn.tiktok.com/legacy-orphan.webp';

    markAsDownloaded(legacyChatUrl);
    markAsDownloaded(legacyUnknownUrl);

    saveConversationScanState({
      conversationId: 'alice_dev',
      hasReachedBeginning: true,
      lastScanTimestamp: 5000,
      newestKnownStickerId: null,
      stickers: [
        {
          id: 'https://cdn.tiktok.com/legacy-chat.webp',
          url: legacyChatUrl,
          discoveredAt: 4500,
        },
      ],
    });

    const history = await getDownloadHistory();
    expect(history).toHaveLength(2);

    const chatItem = history.find((r) => r.id === 'https://cdn.tiktok.com/legacy-chat.webp');
    const orphanItem = history.find((r) => r.id === 'https://cdn.tiktok.com/legacy-orphan.webp');

    expect(chatItem?.source).toBe('chat');
    expect(chatItem?.conversationId).toBe('alice_dev');
    expect(chatItem?.url).toBe(legacyChatUrl);
    expect(chatItem?.downloadedAt).toBe(0);

    expect(orphanItem?.source).toBe('other');
    expect(orphanItem?.conversationId).toBeUndefined();

    // Removing one entry unmarks it in localStorage too
    await removeDownloadHistoryItems([legacyChatUrl]);
    expect(isDownloaded(legacyChatUrl)).toBe(false);
    expect(isDownloaded(legacyUnknownUrl)).toBe(true);

    const remaining = await getDownloadHistory();
    expect(remaining).toHaveLength(1);
    expect(remaining[0].id).toBe('https://cdn.tiktok.com/legacy-orphan.webp');

    await clearDownloadHistoryDb();
    resetDownloadHistoryState();
  });

  it('injects the custom grid icon into TikTok left sidebar right after Messages (collapsed & expanded)', () => {
    Object.defineProperty(window, 'innerWidth', { value: 1280, configurable: true });
    Object.defineProperty(window, 'screen', {
      value: { width: 1280, height: 800 },
      configurable: true,
    });
    Object.defineProperty(navigator, 'maxTouchPoints', { value: 0, configurable: true });

    // Build a collapsed icon-only TikTok left sidebar (like /messages)
    document.body.innerHTML = `
      <aside class="DivSideNavContainer">
        <nav class="DivMainNavContainer" style="display:flex;flex-direction:column;width:72px;">
          <div class="nav-item"><a href="/explore" data-e2e="nav-explore" aria-label="Explore"></a></div>
          <div class="nav-item"><a href="/messages" data-e2e="nav-messages" aria-label="Messages"></a></div>
          <div class="nav-item"><button type="button" aria-label="Activity"></button></div>
        </nav>
      </aside>
    `;

    const onOpen = vi.fn();
    syncSidebarHistoryButton(onOpen);
    // Calling twice must never duplicate
    syncSidebarHistoryButton(onOpen);

    const nav = document.querySelector('.DivMainNavContainer')!;
    const injectedItems = nav.querySelectorAll(`#${ELEMENT_IDS.sidebarHistoryNavItem}`);
    expect(injectedItems).toHaveLength(1);

    // Must be inserted immediately after the Messages nav item
    const children = Array.from(nav.children);
    expect(children[1].querySelector('[data-e2e="nav-messages"]')).not.toBeNull();
    expect(children[2].id).toBe(ELEMENT_IDS.sidebarHistoryNavItem);

    const btn = document.getElementById(ELEMENT_IDS.sidebarHistoryButton) as HTMLButtonElement;
    expect(btn).not.toBeNull();
    expect(btn.dataset.collapsed).toBe('true');
    expect(btn.querySelector('svg .tt-sticky-peel')).not.toBeNull();

    btn.click();
    expect(onOpen).toHaveBeenCalledTimes(1);

    // Expanded dark sidebar where outer <button>/<a> inherits default rgb(0,0,0) while inner spans are white
    document.body.innerHTML = `
      <aside class="DivSideNavContainer" style="background-color: rgb(0, 0, 0);">
        <nav class="DivMainNavContainer" style="display:flex;flex-direction:column;width:240px;">
          <div class="nav-item"><a href="/explore" data-e2e="nav-explore" style="color: rgb(0, 0, 0);"><span style="color: #fff;">Explore</span></a></div>
          <div class="nav-item"><a href="/messages" data-e2e="nav-messages" style="color: rgb(0, 0, 0);"><span style="color: #fff;">Messages</span></a></div>
          <div class="nav-item"><button type="button" style="color: rgb(0, 0, 0);"><span style="color: #fff;">Profile</span></button></div>
        </nav>
      </aside>
    `;
    syncSidebarHistoryButton(onOpen);

    const expandedBtn = document.getElementById(
      ELEMENT_IDS.sidebarHistoryButton
    ) as HTMLButtonElement;
    expect(expandedBtn).not.toBeNull();
    expect(expandedBtn.dataset.collapsed).toBe('false');
    expect(expandedBtn.dataset.theme).toBe('dark');
    expect(expandedBtn.querySelector('.tt-sidebar-history-label')?.textContent).toBe('Stickers');
  });

  it('opens Download History modal, filters by chat & comments, removes selected, and returns re-download selection', async () => {
    Object.defineProperty(window, 'innerWidth', { value: 1280, configurable: true });
    Object.defineProperty(window, 'screen', {
      value: { width: 1280, height: 800 },
      configurable: true,
    });
    Object.defineProperty(navigator, 'maxTouchPoints', { value: 0, configurable: true });

    const sAlice = 'https://cdn.tiktok.com/h-alice.webp?x-expires=1890000000';
    const sBob = 'https://cdn.tiktok.com/h-bob.webp?x-expires=1890000000';
    const sComment = 'https://cdn.tiktok.com/h-comment.webp?x-expires=1890000000';

    await recordDownloadHistory([
      {
        url: sAlice,
        source: 'chat',
        conversationId: 'alice_dev',
        conversationLabel: 'Alice Dev',
        action: 'single',
        format: 'webp',
        downloadedAt: Date.now() - 1000,
      },
      {
        url: sBob,
        source: 'chat',
        conversationId: 'bob_art',
        conversationLabel: 'Bob Art',
        action: 'zip',
        format: 'png',
        downloadedAt: Date.now() - 2000,
      },
      {
        url: sComment,
        source: 'comment',
        action: 'single',
        format: 'gif',
        downloadedAt: Date.now() - 3000,
      },
    ]);

    const onHistoryChanged = vi.fn();
    const modalPromise = showDownloadHistoryModal({ onHistoryChanged });

    await vi.waitFor(() => {
      expect(document.getElementById(ELEMENT_IDS.historyModalOverlay)).not.toBeNull();
    });

    const filterSelect = document.querySelector('.tt-history-filter-select') as HTMLSelectElement;
    expect(filterSelect).not.toBeNull();
    const optValues = Array.from(filterSelect.options).map((o) => o.value);
    expect(optValues).toEqual(['all', 'comment', 'chat:alice_dev', 'chat:bob_art']);

    // Initially all 3 stickers are displayed
    expect(document.querySelectorAll('.tt-sticker-grid-item')).toHaveLength(3);

    // Filter by Alice Dev
    filterSelect.value = 'chat:alice_dev';
    filterSelect.dispatchEvent(new Event('change'));
    expect(document.querySelectorAll('.tt-sticker-grid-item')).toHaveLength(1);

    // Filter by Comments and remove the comment sticker
    filterSelect.value = 'comment';
    filterSelect.dispatchEvent(new Event('change'));
    expect(document.querySelectorAll('.tt-sticker-grid-item')).toHaveLength(1);

    vi.spyOn(window, 'confirm').mockReturnValue(true);
    (document.querySelector('.tt-sticker-grid-item') as HTMLElement).click();
    const removeBtn = document.querySelector('.tt-history-remove-btn') as HTMLButtonElement;
    expect(removeBtn.style.display).toBe('inline-flex');
    removeBtn.click();

    await vi.waitFor(() => {
      expect(onHistoryChanged).toHaveBeenCalledTimes(1);
    });
    expect(isDownloaded(sComment)).toBe(false);

    // Switch back to All (2 remaining), select Alice's sticker, and click Download ZIP
    expect(document.querySelectorAll('.tt-sticker-grid-item')).toHaveLength(2);
    const aliceTile = document.querySelector(
      '.tt-sticker-grid-item[data-sticker-id="https://cdn.tiktok.com/h-alice.webp"]'
    ) as HTMLElement;
    aliceTile.click();

    const zipBtn = Array.from(document.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Download ZIP (1)')
    ) as HTMLButtonElement;
    expect(zipBtn).not.toBeNull();
    zipBtn.click();

    const result = await modalPromise;
    expect(result).not.toBeNull();
    expect(result?.action).toBe('zip');
    expect(result?.urls).toEqual([sAlice]);
  });

  it('stores and serves downloaded blobs independently of Chat Cache (works when cache is OFF or cleared, and supports video clips)', async () => {
    // Disable local chat cache completely
    setCacheEnabled(false);
    await clearStickerCache();

    const expiredStickerUrl = 'https://cdn.tiktok.com/independent.webp?x-expires=1000';
    const stickerBlob = new Blob([new Uint8Array([0x52, 0x49, 0x46, 0x46, 1, 2, 3, 4])], {
      type: 'image/webp',
    });
    const clipBlob = new Blob([new Uint8Array([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70])], {
      type: 'video/mp4',
    });
    const clipId = 'clip:7123456:1.0-4.5:mp4';

    await recordDownloadHistory([
      {
        url: expiredStickerUrl,
        source: 'chat',
        conversationId: 'alice_dev',
        conversationLabel: 'Alice Dev',
        action: 'single',
        format: 'webp',
        blob: stickerBlob,
        blobExt: 'webp',
        downloadedAt: 5000,
      },
      {
        id: clipId,
        url: clipId,
        mediaKind: 'clip',
        source: 'clip',
        conversationId: 'creator_x',
        conversationLabel: '@creator_x',
        filename: 'tiktok-clip-creator_x-1s-4.5s.mp4',
        action: 'single',
        format: 'mp4',
        blob: clipBlob,
        blobExt: 'mp4',
        downloadedAt: 6000,
      },
    ]);

    // Clearing Chat Cache must NOT affect independent Download History blobs
    await clearStickerCache();

    expect(hasHistoryBlobSync(expiredStickerUrl)).toBe(true);
    expect(hasHistoryBlobSync(clipId)).toBe(true);
    expect(isDownloaded(expiredStickerUrl)).toBe(true);
    // Clips must not pollute sticker downloadedIds set
    expect(isDownloaded(clipId)).toBe(false);

    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const loadedSticker = await loadStickerBlob(expiredStickerUrl);
    expect(loadedSticker.fromCache).toBe(true);
    expect(loadedSticker.blob.size).toBe(stickerBlob.size);

    const loadedClip = await getHistoryBlob(clipId);
    expect(loadedClip?.ext).toBe('mp4');
    expect(loadedClip?.blob.size).toBe(clipBlob.size);
    expect(fetchSpy).not.toHaveBeenCalled();

    // Open modal -> Clips filter shows the clip & expired sticker is STILL available offline!
    Object.defineProperty(window, 'innerWidth', { value: 1280, configurable: true });
    Object.defineProperty(window, 'screen', {
      value: { width: 1280, height: 800 },
      configurable: true,
    });
    Object.defineProperty(navigator, 'maxTouchPoints', { value: 0, configurable: true });

    const modalPromise = showDownloadHistoryModal();
    await vi.waitFor(() => {
      expect(document.getElementById(ELEMENT_IDS.historyModalOverlay)).not.toBeNull();
    });

    const filterSelect = document.querySelector('.tt-history-filter-select') as HTMLSelectElement;
    const optValues = Array.from(filterSelect.options).map((o) => o.value);
    expect(optValues).toEqual(['all', 'clip', 'chat:alice_dev']);
    expect(document.querySelectorAll('.tt-sticker-grid-item.tt-sticker-expired')).toHaveLength(0);

    filterSelect.value = 'clip';
    filterSelect.dispatchEvent(new Event('change'));
    expect(document.querySelectorAll('.tt-sticker-grid-item')).toHaveLength(1);
    expect(document.querySelector('.tt-history-clip-badge')?.textContent).toBe('MP4');

    closeDownloadHistoryModal();
    await modalPromise;
  });

  it('keeps both versions when editing twice, skips >4 MiB created clips without ghost cards, and keeps clip IDs out of downloadedIds', async () => {
    const smallBlob1 = new Blob([new Uint8Array(128)], { type: 'image/webp' });
    const smallBlob2 = new Blob([new Uint8Array(256)], { type: 'image/webp' });
    const hugeClipBlob = new Blob([new Uint8Array(4 * 1024 * 1024 + 64)], { type: 'video/mp4' });

    const clipId1 = 'clip:1700000000001-a1';
    const clipId2 = 'clip:1700000000002-b2';
    const hugeClipId = 'clip:1700000000003-c3';

    await recordDownloadHistory([
      {
        id: clipId1,
        url: clipId1,
        source: 'clip',
        mediaKind: 'sticker',
        action: 'single',
        format: 'webp',
        blob: smallBlob1,
        blobExt: 'webp',
      },
      {
        id: clipId2,
        url: clipId2,
        source: 'clip',
        mediaKind: 'sticker',
        action: 'single',
        format: 'webp',
        blob: smallBlob2,
        blobExt: 'webp',
      },
      {
        id: hugeClipId,
        url: hugeClipId,
        source: 'clip',
        mediaKind: 'clip',
        action: 'single',
        format: 'mp4',
        blob: hugeClipBlob,
        blobExt: 'mp4',
      },
    ]);

    const records = await getDownloadHistory();
    expect(records.map((r) => r.id).sort()).toEqual([clipId1, clipId2]);
    expect(hasHistoryBlobSync(clipId1)).toBe(true);
    expect(hasHistoryBlobSync(clipId2)).toBe(true);
    expect(hasHistoryBlobSync(hugeClipId)).toBe(false);
    // Created clip IDs must never pollute localStorage downloadedIds
    expect(isDownloaded(clipId1)).toBe(false);
    expect(isDownloaded(clipId2)).toBe(false);
  });
});
