import { describe, it, expect, beforeEach } from 'vitest';
import { STORAGE_KEYS } from '../../src/content/selectors';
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
    expect(triggers).toHaveLength(3);
    triggers.forEach((tr) => expect(tr.getAttribute('aria-expanded')).toBe('true'));

    const imgs = Array.from(document.querySelectorAll('.tt-sticker-grid-item img')) as HTMLImageElement[];
    expect(imgs).toHaveLength(12);
    for (const img of imgs) {
      expect(img.alt).toBe('');
      expect(img.getAttribute('loading')).toBe('lazy');
      expect(img.decoding).toBe('async');
      // Hidden until onload to avoid Firefox empty-image border box
      expect(img.style.visibility).toBe('hidden');
      expect(img.src).toBeTruthy();
    }

    // Optional manual collapse hides day 1 grid while preserving selection
    triggers[0].click();
    expect(triggers[0].getAttribute('aria-expanded')).toBe('false');
    const day0Group = triggers[0].closest('.tt-sticker-date-group')!;
    const gridWrapper = day0Group.children[1] as HTMLElement;
    expect(gridWrapper.style.display).toBe('none');

    // Re-expand shows it immediately without clearing src
    triggers[0].click();
    expect(triggers[0].getAttribute('aria-expanded')).toBe('true');
    expect(gridWrapper.style.display).toBe('block');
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

    const calBtn = document.querySelector('.tt-calendar-jump-btn') as HTMLButtonElement;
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

    // Collapse July 9 first to prove jumpToDate re-expands it automatically
    const triggers = document.querySelectorAll('.tt-date-accordion-trigger');
    (triggers[1] as HTMLElement).click();
    expect(triggers[1].getAttribute('aria-expanded')).toBe('false');

    // Selecting July 9 closes popover and expands target day
    july9Btn.click();
    expect(document.getElementById('tt-date-calendar-popover')).toBeNull();
    expect(triggers[1].getAttribute('aria-expanded')).toBe('true');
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
    oct20Btn.click();
    expect(document.getElementById('tt-date-calendar-popover')).not.toBeNull();
    expect(oct20Btn.dataset.selected).toBe('none');
    expect(document.body.innerHTML).toMatch(/Download (?:ZIP|stickers) \(3\)/);

    // Clicking again re-selects all 3 stickers -> pink ("all"), total back to 6
    oct20Btn.click();
    expect(oct20Btn.dataset.selected).toBe('all');
    expect(document.body.innerHTML).toMatch(/Download (?:ZIP|stickers) \(6\)/);
  });
});
