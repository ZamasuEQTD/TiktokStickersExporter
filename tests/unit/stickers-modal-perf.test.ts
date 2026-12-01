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
});
