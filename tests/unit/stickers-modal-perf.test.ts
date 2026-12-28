import { describe, it, expect, beforeEach, vi } from 'vitest';

vi.mock('webextension-polyfill', () => ({
  default: {
    runtime: {
      getURL: (p: string) => `chrome-extension://mock-id/${p}`,
      sendMessage: vi.fn(),
    },
  },
}));
import { STORAGE_KEYS } from '../../src/content/selectors';
import * as stickerCache from '../../src/content/stickerCache';
import { resetStorageCache, saveConversationScanState } from '../../src/content/storage';
import { showCustomConfirm } from '../../src/content/ui/stickersModal';

describe('stickersModal Option A (expanded by default, progressive batching, optional collapse, no white border)', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
    document.head.innerHTML = '';
    localStorage.clear();
    localStorage.setItem(STORAGE_KEYS.language, 'en');
    resetStorageCache();
  });

  it('keeps days expanded by default, sets alt="" + lazy + async decoding, and supports optional manual collapse', () => {
    const convId = 'big_chat';
    const dates = ['October 20, 2026', 'October 19, 2026', 'October 18, 2026'];
    const urls: string[] = [];
    const stickers = [];

    for (let d = 0; d < dates.length; d++) {
      for (let i = 0; i < 4; i++) {
        const url = `https://cdn.tiktok.com/d${d}_s${i}.webp`;
        urls.push(url);
        stickers.push({
          id: url,
          url,
          dateKey: dates[d],
          discoveredAt: 1000 + d * 100 + i,
        });
      }
    }

    saveConversationScanState({
      conversationId: convId,
      hasReachedBeginning: true,
      lastScanTimestamp: Date.now(),
      newestKnownStickerId: null,
      stickers,
    });

    void showCustomConfirm(urls, [], convId, { onRequestScan: () => {} });

    const triggers = Array.from(
      document.querySelectorAll('.tt-date-accordion-trigger')
    ) as HTMLElement[];
    // Desktop single-day mode mounts only the active day; day pills expose all 3 days
    expect(triggers).toHaveLength(1);
    const dayPills = Array.from(
      document.querySelectorAll('.tt-desktop-day-pills-bar button[data-day-idx]')
    ) as HTMLButtonElement[];
    expect(dayPills).toHaveLength(3);

    const imgs = Array.from(document.querySelectorAll('.tt-sticker-grid-item img')) as HTMLImageElement[];
    expect(imgs).toHaveLength(4);
    for (const img of imgs) {
      expect(img.alt).toBe('');
      // Never uses sluggish native loading="lazy"; relies on aggressive lookahead preloader instead
      expect(img.getAttribute('loading')).toBeNull();
      expect(img.decoding).toBe('async');
      expect(img.src).toBeTruthy();
    }

    // Switching to day 2 mounts day 2's 4 stickers
    dayPills[1].click();
    const day2Imgs = Array.from(document.querySelectorAll('.tt-sticker-grid-item img')) as HTMLImageElement[];
    expect(day2Imgs).toHaveLength(4);
  });

  it('opens calendar popover, skips empty months, enables only days with stickers, and jumps to selected day', () => {
    const convId = 'calendar_chat';
    const dates = ['October 20, 2026', 'July 9, 2026'];
    const urls: string[] = [];
    const stickers = [];

    for (let d = 0; d < dates.length; d++) {
      const url = `https://cdn.tiktok.com/cal_${d}.webp`;
      urls.push(url);
      stickers.push({
        id: url,
        url,
        dateKey: dates[d],
        discoveredAt: 1000 + d,
      });
    }

    saveConversationScanState({
      conversationId: convId,
      hasReachedBeginning: true,
      lastScanTimestamp: Date.now(),
      newestKnownStickerId: null,
      stickers,
    });

    void showCustomConfirm(urls, [], convId, { onRequestScan: () => {} });

    const filtersBtn = document.querySelector('.tt-filters-btn') as HTMLButtonElement;
    expect(filtersBtn).not.toBeNull();
    filtersBtn.click();
    const calBtn = document.querySelector('.tt-calendar-select-btn') as HTMLButtonElement;
    expect(calBtn).not.toBeNull();
    calBtn.click();

    const popover = document.getElementById('tt-date-calendar-popover');
    expect(popover).not.toBeNull();
    // Starts on newest month with stickers (October 2026)
    expect(popover!.textContent).toContain('October 2026');
    expect(popover!.querySelectorAll('.tt-cal-day-active')).toHaveLength(1);

    // Clicking Prev jumps directly to July 2026 (skipping empty August & September!)
    const navButtons = popover!.querySelectorAll('button');
    const prevBtn = navButtons[0] as HTMLButtonElement;
    prevBtn.click();
    expect(popover!.textContent).toContain('July 2026');

    const july9Btn = popover!.querySelector('.tt-cal-day-active') as HTMLButtonElement;
    expect(july9Btn).not.toBeNull();
    expect(july9Btn.dataset.dateKey).toBe('July 9, 2026');

    // Selecting July 9 closes popover and mounts July 9 as the active day
    july9Btn.click();
    expect(document.getElementById('tt-date-calendar-popover')).toBeNull();
    expect(document.querySelector('.tt-date-jump-highlight')).not.toBeNull();
  });

  it('toggles day selection in Select dates calendar with pink state & checkmark while staying open', () => {
    const convId = 'select_dates_chat';
    const dates = ['October 20, 2026', 'October 15, 2026'];
    const urls: string[] = [];
    const stickers = [];

    for (let d = 0; d < dates.length; d++) {
      for (let i = 0; i < 3; i++) {
        const url = `https://cdn.tiktok.com/sd_${d}_${i}.webp`;
        urls.push(url);
        stickers.push({
          id: url,
          url,
          dateKey: dates[d],
          discoveredAt: 1000 + d * 10 + i,
        });
      }
    }

    saveConversationScanState({
      conversationId: convId,
      hasReachedBeginning: true,
      lastScanTimestamp: Date.now(),
      newestKnownStickerId: null,
      stickers,
    });

    void showCustomConfirm(urls, [], convId, { onRequestScan: () => {} });

    const filtersBtn = document.querySelector('.tt-filters-btn') as HTMLButtonElement;
    expect(filtersBtn).not.toBeNull();
    filtersBtn.click();
    const selectDatesBtn = document.querySelector('.tt-calendar-select-btn') as HTMLButtonElement;
    expect(selectDatesBtn).not.toBeNull();
    selectDatesBtn.click();

    const popover = document.getElementById('tt-date-calendar-popover')!;
    expect(popover).not.toBeNull();
    expect(popover.dataset.mode).toBe('select');

    const oct20Btn = popover.querySelector(
      '.tt-cal-day-active[data-date-key="October 20, 2026"]'
    ) as HTMLButtonElement;
    expect(oct20Btn).not.toBeNull();
    // Initially all 6 new stickers are selected -> October 20 is pink ("all") with checkmark below
    expect(oct20Btn.dataset.selected).toBe('all');
    expect(oct20Btn.querySelector('.tt-cal-day-check svg')).not.toBeNull();

    // Clicking October 20 deselects its 3 stickers, turns it neutral ("none"), stays open, and updates total 6 -> 3
    (oct20Btn.querySelector('.tt-cal-day-check') as HTMLElement).click();
    expect(document.getElementById('tt-date-calendar-popover')).not.toBeNull();
    expect(oct20Btn.dataset.selected).toBe('none');
    expect(document.body.innerHTML).toMatch(/Download (?:ZIP|stickers) \(3\)/);

    // Clicking again re-selects all 3 stickers -> pink ("all"), total back to 6
    (oct20Btn.querySelector('.tt-cal-day-check') as HTMLElement).click();
    expect(oct20Btn.dataset.selected).toBe('all');
    expect(document.body.innerHTML).toMatch(/Download (?:ZIP|stickers) \(6\)/);
  });

  it('frames expired stickers, blocks selecting them, and opens renewal dialog for sticker/day/tab actions', () => {
    const convId = 'expired_chat';
    const pastExp = Math.floor(Date.now() / 1000) - 86400 * 10;
    const futureExp = Math.floor(Date.now() / 1000) + 86400 * 25;

    const valid1 = `https://cdn.tiktok.com/m1.webp?x-expires=${futureExp}`;
    const valid2 = `https://cdn.tiktok.com/m2.webp?x-expires=${futureExp}`;
    const expMixed = `https://cdn.tiktok.com/m3.webp?x-expires=${pastExp}`;
    const expDay1 = `https://cdn.tiktok.com/o1.webp?x-expires=${pastExp}`;
    const expDay2 = `https://cdn.tiktok.com/o2.webp?x-expires=${pastExp}`;

    saveConversationScanState({
      conversationId: convId,
      hasReachedBeginning: true,
      lastScanTimestamp: Date.now(),
      newestKnownStickerId: null,
      stickers: [
        { id: 'https://cdn.tiktok.com/m1.webp', url: valid1, dateKey: 'October 20, 2026', discoveredAt: 5 },
        { id: 'https://cdn.tiktok.com/m2.webp', url: valid2, dateKey: 'October 20, 2026', discoveredAt: 4 },
        { id: 'https://cdn.tiktok.com/m3.webp', url: expMixed, dateKey: 'October 20, 2026', discoveredAt: 3 },
        { id: 'https://cdn.tiktok.com/o1.webp', url: expDay1, dateKey: 'October 15, 2026', discoveredAt: 2 },
        { id: 'https://cdn.tiktok.com/o2.webp', url: expDay2, dateKey: 'October 15, 2026', discoveredAt: 1 },
      ],
    });

    const scanCalls: unknown[] = [];
    void showCustomConfirm([valid1, valid2, expMixed, expDay1, expDay2], [], convId, {
      onRequestScan: (opts) => scanCalls.push(opts),
    });

    // Only the 2 valid new stickers are pre-selected (the 3 expired ones are excluded!)
    expect(document.body.innerHTML).toMatch(/Download (?:ZIP|stickers) \(2\)/);

    const expiredCells = Array.from(
      document.querySelectorAll('.tt-sticker-grid-item.tt-sticker-expired')
    ) as HTMLElement[];
    expect(expiredCells).toHaveLength(1);
    expiredCells.forEach((cell) => {
      expect(cell.dataset.expired).toBe('true');
      expect(cell.querySelector('.tt-sticker-expired-badge')).not.toBeNull();
    });

    // Active day header shows expired pill
    expect(document.querySelectorAll('.tt-day-expired-pill')).toHaveLength(1);

    // Clicking an expired sticker opens renewal dialog without changing selection count
    expiredCells[0].click();
    let dialog = document.getElementById('tt-expired-sticker-dialog');
    expect(dialog).not.toBeNull();
    expect(dialog!.dataset.expiredDialogKind).toBe('sticker');
    expect(dialog!.querySelector('[data-action="scan-until-date"]')).not.toBeNull();
    expect(dialog!.querySelector('[data-action="scan-full-chat"]')).not.toBeNull();
    expect(document.body.innerHTML).toMatch(/Download (?:ZIP|stickers) \(2\)/);

    // Dismissing keeps modal open
    (dialog!.querySelector('[data-action="dismiss"]') as HTMLButtonElement).click();
    expect(document.getElementById('tt-expired-sticker-dialog')).toBeNull();

    // Mixed day: click "Deselect day" silently deselects valid stickers without dialog
    const dayGroups = Array.from(document.querySelectorAll('.tt-sticker-date-group'));
    const mixedDayBtn = dayGroups[0].querySelector('button') as HTMLButtonElement;
    mixedDayBtn.click();
    expect(document.getElementById('tt-expired-sticker-dialog')).toBeNull();
    expect(document.body.innerHTML).toMatch(/Download (?:ZIP|stickers) \(0\)/);

    // Mixed day: click "Select day" IMMEDIATELY selects the 2 available stickers and opens compact 2-button dayPartial dialog
    mixedDayBtn.click();
    dialog = document.getElementById('tt-expired-sticker-dialog');
    expect(dialog).not.toBeNull();
    expect(dialog!.dataset.expiredDialogKind).toBe('dayPartial');
    expect(dialog!.querySelector('.tt-expired-preview-strip')).not.toBeNull();
    expect(dialog!.querySelector('[data-action="select-available"]')).toBeNull();
    expect(dialog!.querySelector('[data-action="scan-until-date"]')).not.toBeNull();
    expect(dialog!.querySelector('[data-action="scan-full-chat"]')).toBeNull();
    expect(document.body.innerHTML).toMatch(/Download (?:ZIP|stickers) \(2\)/);

    // Dismissing with "Understood" closes dialog while keeping the 2 available stickers selected
    (dialog!.querySelector('[data-action="dismiss"]') as HTMLButtonElement).click();
    expect(document.getElementById('tt-expired-sticker-dialog')).toBeNull();
    expect(document.body.innerHTML).toMatch(/Download (?:ZIP|stickers) \(2\)/);

    // 100%-expired day: switch to day 2 and click "Select day" -> opens dayAll dialog (1 scan button + ghost Cancel)
    const expDayPills = Array.from(
      document.querySelectorAll('.tt-desktop-day-pills-bar button[data-day-idx]')
    ) as HTMLButtonElement[];
    expDayPills[1].click();
    const allExpiredDayGroup = document.querySelector('.tt-sticker-date-group')!;
    const allExpiredDayBtn = allExpiredDayGroup.querySelector('button') as HTMLButtonElement;
    allExpiredDayBtn.click();
    dialog = document.getElementById('tt-expired-sticker-dialog');
    expect(dialog).not.toBeNull();
    expect(dialog!.dataset.expiredDialogKind).toBe('dayAll');
    expect(dialog!.querySelector('[data-action="scan-full-chat"]')).toBeNull();
    (dialog!.querySelector('[data-action="scan-until-date"]') as HTMLButtonElement).click();

    expect(scanCalls).toHaveLength(1);
    expect(scanCalls[0]).toMatchObject({
      mode: 'untilDate',
      targetDateLabel: expect.any(String),
      targetDateTimestamp: expect.any(Number),
    });
  });

  it('handles Select all on 100%-expired tabs without turning into Cancel selection and triggers full scan', () => {
    const convId = 'all_expired_tab';
    const pastExp = Math.floor(Date.now() / 1000) - 86400 * 5;
    const exp1 = `https://cdn.tiktok.com/ae1.webp?x-expires=${pastExp}`;
    const exp2 = `https://cdn.tiktok.com/ae2.webp?x-expires=${pastExp}`;

    saveConversationScanState({
      conversationId: convId,
      hasReachedBeginning: true,
      lastScanTimestamp: Date.now(),
      newestKnownStickerId: null,
      stickers: [
        { id: 'https://cdn.tiktok.com/ae1.webp', url: exp1, dateKey: 'June 29, 2026', discoveredAt: 2 },
        { id: 'https://cdn.tiktok.com/ae2.webp', url: exp2, dateKey: 'June 29, 2026', discoveredAt: 1 },
      ],
    });

    const scanCalls: unknown[] = [];
    void showCustomConfirm([exp1, exp2], [], convId, {
      onRequestScan: (opts) => scanCalls.push(opts),
    });

    expect(document.body.innerHTML).toMatch(/Download (?:ZIP|stickers) \(0\)/);
    const selectAllBtn = Array.from(document.querySelectorAll('button')).find(
      (b) => b.innerText === 'Select all'
    ) as HTMLButtonElement;
    expect(selectAllBtn).toBeDefined();

    selectAllBtn.click();
    const dialog = document.getElementById('tt-expired-sticker-dialog');
    expect(dialog).not.toBeNull();
    expect(dialog!.dataset.expiredDialogKind).toBe('tabAll');
    (dialog!.querySelector('[data-action="scan-full-chat"]') as HTMLButtonElement).click();

    expect(scanCalls).toEqual([{ mode: 'full' }]);
  });

  it('renders deleted stickers with trash chip/badge, disables 100%-deleted days in modal & Select dates calendar', () => {
    const convId = 'deleted_chat';
    const pastExp = Math.floor(Date.now() / 1000) - 86400 * 10;
    const futureExp = Math.floor(Date.now() / 1000) + 86400 * 25;

    const valid1 = `https://cdn.tiktok.com/dv1.webp?x-expires=${futureExp}`;
    const delMixed = `https://cdn.tiktok.com/dm1.webp?x-expires=${pastExp}`;
    const delDayOnly = `https://cdn.tiktok.com/dd1.webp?x-expires=${pastExp}`;

    saveConversationScanState({
      conversationId: convId,
      hasReachedBeginning: true,
      lastScanTimestamp: Date.now(),
      newestKnownStickerId: null,
      stickers: [
        { id: 'https://cdn.tiktok.com/dv1.webp', url: valid1, dateKey: 'October 20, 2026', discoveredAt: 3 },
        {
          id: 'https://cdn.tiktok.com/dm1.webp',
          url: delMixed,
          dateKey: 'October 20, 2026',
          discoveredAt: 2,
          deletedFromChat: true,
        },
        {
          id: 'https://cdn.tiktok.com/dd1.webp',
          url: delDayOnly,
          dateKey: 'October 15, 2026',
          discoveredAt: 1,
          deletedFromChat: true,
        },
      ],
    });

    void showCustomConfirm([valid1, delMixed, delDayOnly], [], convId, {
      onRequestScan: () => {},
    });

    // Only the 1 valid sticker is pre-selected
    expect(document.body.innerHTML).toMatch(/Download (?:ZIP|stickers) \(1\)/);

    const deletedCells = Array.from(
      document.querySelectorAll('.tt-sticker-grid-item.tt-sticker-deleted')
    ) as HTMLElement[];
    expect(deletedCells).toHaveLength(1);
    deletedCells.forEach((cell) => {
      expect(cell.dataset.deleted).toBe('true');
      expect(cell.querySelector('.tt-sticker-deleted-badge')).not.toBeNull();
    });

    // Active day shows the subtle trash pill
    expect(document.querySelectorAll('.tt-day-deleted-pill')).toHaveLength(1);

    // Switch to the 100%-deleted day ("October 15, 2026") and verify its Select day button is disabled
    const dayPills = Array.from(
      document.querySelectorAll('.tt-desktop-day-pills-bar button[data-day-idx]')
    ) as HTMLButtonElement[];
    dayPills[1].click();
    const deletedDayGroup = document.querySelector('.tt-sticker-date-group')!;
    const deletedDayBtn = deletedDayGroup.querySelector('button') as HTMLButtonElement;
    expect(deletedDayBtn.disabled).toBe(true);

    // Clicking a deleted sticker opens deletedSticker dialog with NO scan buttons
    deletedCells[0].click();
    const dialog = document.getElementById('tt-expired-sticker-dialog');
    expect(dialog).not.toBeNull();
    expect(dialog!.dataset.expiredDialogKind).toBe('deletedSticker');
    expect(dialog!.querySelector('[data-action="scan-until-date"]')).toBeNull();
    expect(dialog!.querySelector('[data-action="scan-full-chat"]')).toBeNull();
    (dialog!.querySelector('[data-action="dismiss"]') as HTMLButtonElement).click();

    // Opening Select dates calendar disables the 100%-deleted day ("October 15, 2026")
    (document.querySelector('.tt-filters-btn') as HTMLButtonElement).click();
    const selectDatesBtn = document.querySelector('.tt-calendar-select-btn') as HTMLButtonElement;
    selectDatesBtn.click();
    const calPopover = document.getElementById('tt-date-calendar-popover')!;
    const oct15Btn = calPopover.querySelector(
      'button[data-date-key="October 15, 2026"]'
    ) as HTMLButtonElement;
    expect(oct15Btn).not.toBeNull();
    expect(oct15Btn.disabled).toBe(true);
    expect(oct15Btn.dataset.disabledReason).toBe('deleted');
  });

  it('keeps a 100%-deleted day ENABLED and selectable (with zero dialog) when rescued by local cache', () => {
    const convId = 'cached_deleted_day_chat';
    const pastExp = Math.floor(Date.now() / 1000) - 86400 * 10;
    const rescuedDeleted = `https://cdn.tiktok.com/cached_del_only.webp?x-expires=${pastExp}`;

    const spy = vi.spyOn(stickerCache, 'isStickerCachedSync').mockImplementation((u) =>
      u.startsWith('https://cdn.tiktok.com/cached_del_only.webp')
    );

    try {
      saveConversationScanState({
        conversationId: convId,
        hasReachedBeginning: true,
        lastScanTimestamp: Date.now(),
        newestKnownStickerId: null,
        stickers: [
          {
            id: 'https://cdn.tiktok.com/cached_del_only.webp',
            url: rescuedDeleted,
            dateKey: 'October 15, 2026',
            discoveredAt: 1,
            deletedFromChat: true,
          },
        ],
      });

      // Open on "On device" tab (0 pre-selected) so we can explicitly click "Select day"
      void showCustomConfirm([], [rescuedDeleted], convId, { onRequestScan: () => {} });

      // Tile shows green cache badge + red trash badge, and is NOT marked unavailable
      const cell = document.querySelector('.tt-sticker-grid-item') as HTMLElement;
      expect(cell).not.toBeNull();
      expect(cell.dataset.cachedRescued).toBe('deleted');
      expect(cell.querySelector('.tt-sticker-cached-badge')).not.toBeNull();
      expect(cell.querySelector('.tt-sticker-deleted-badge')).not.toBeNull();

      // Day's "Select day" button is ENABLED and selects immediately with ZERO dialog
      const dayBtn = document.querySelector('.tt-sticker-date-group button') as HTMLButtonElement;
      expect(dayBtn.disabled).toBe(false);
      dayBtn.click();
      expect(document.getElementById('tt-expired-sticker-dialog')).toBeNull();
      expect(document.body.innerHTML).toMatch(/Download (?:ZIP|stickers) \(1\)/);

      // "Select dates" calendar also keeps October 15, 2026 ENABLED
      (document.querySelector('.tt-filters-btn') as HTMLButtonElement).click();
      const selectDatesBtn = document.querySelector('.tt-calendar-select-btn') as HTMLButtonElement;
      selectDatesBtn.click();
      const calPopover = document.getElementById('tt-date-calendar-popover')!;
      const oct15Btn = calPopover.querySelector(
        'button[data-date-key="October 15, 2026"]'
      ) as HTMLButtonElement;
      expect(oct15Btn).not.toBeNull();
      expect(oct15Btn.disabled).toBe(false);
    } finally {
      spy.mockRestore();
    }
  });
});
