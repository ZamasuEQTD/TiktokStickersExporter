import { describe, it, expect, vi } from 'vitest';

vi.mock('webextension-polyfill', () => ({
  default: {
    runtime: {
      onInstalled: { addListener: vi.fn() },
      onMessage: { addListener: vi.fn() },
    },
    tabs: {
      create: vi.fn(),
    },
  },
}));

import { shouldApplyDesktopUA } from '../../src/background';

describe('background desktop UA matching', () => {
  it('applies desktop UA on /messages URLs and /messages referers only', () => {
    expect(shouldApplyDesktopUA({ url: 'https://www.tiktok.com/messages' })).toBe(true);
    expect(
      shouldApplyDesktopUA({
        url: 'https://www.tiktok.com/api/im/poll',
        requestHeaders: [{ name: 'Referer', value: 'https://www.tiktok.com/messages' }],
      })
    ).toBe(true);
    expect(shouldApplyDesktopUA({ url: 'https://www.tiktok.com/inbox' })).toBe(false);
    expect(shouldApplyDesktopUA({ url: 'https://www.tiktok.com/@someone' })).toBe(false);
  });
});
