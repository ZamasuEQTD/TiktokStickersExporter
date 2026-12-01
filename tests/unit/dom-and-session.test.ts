import { describe, it, expect, beforeEach } from 'vitest';
import {
  getActiveConversationId,
  isTikTokUserLoggedIn,
  registerStickersFromDOM,
  resetSessionDetectionCache,
} from '../../src/content/dom';
import { STORAGE_KEYS } from '../../src/content/selectors';
import { resetStorageCache } from '../../src/content/storage';

describe('dom and session detection module', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
    document.head.innerHTML = '';
    localStorage.clear();
    localStorage.setItem(STORAGE_KEYS.language, 'en');
    resetStorageCache();
    resetSessionDetectionCache();
    // Clear cookies
    for (const c of document.cookie.split(';')) {
      const name = c.split('=')[0].trim();
      if (name) {
        document.cookie = `${name}=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/`;
      }
    }
  });

  it('extracts conversation ID from chat header profile link', () => {
    document.body.innerHTML = `
      <div class="tiktok-123--DivChatHeader">
        <a href="/@alice_dev?lang=en">Alice Dev</a>
      </div>
    `;
    expect(getActiveConversationId()).toBe('alice_dev');
  });

  it('registers stickers in DOM order paired with preceding date separators and updates signed URLs', () => {
    document.body.innerHTML = `
      <div data-e2e="dm-new-time-separator">October 15, 2026 12:26</div>
      <div><img alt="sticker" src="https://cdn.tiktok.com/s1.webp?sig=v1" /></div>
      <div data-e2e="dm-new-time-separator">October 18, 2026 09:00</div>
      <div><img alt="sticker" src="https://cdn.tiktok.com/s2.webp?sig=v1" /></div>
    `;

    const first = registerStickersFromDOM('alice_dev');
    expect(first.stickers).toHaveLength(2);
    expect(first.stickers[0].dateKey).toBe('October 15, 2026');
    expect(first.stickers[1].dateKey).toBe('October 18, 2026');

    // Signed URL token refresh updates existing record instead of duplicating
    const img1 = document.querySelector('img[alt="sticker"]') as HTMLImageElement;
    img1.src = 'https://cdn.tiktok.com/s1.webp?sig=v2';
    const second = registerStickersFromDOM('alice_dev');
    expect(second.stickers).toHaveLength(2);
    expect(second.stickers[0].url).toBe('https://cdn.tiktok.com/s1.webp?sig=v2');
  });

  it('detects authenticated cookies properly (regression test for broken trailing-space regex)', () => {
    // Non-auth tracking cookie must NOT report logged in
    document.cookie = 'uid_tt=123456';
    expect(isTikTokUserLoggedIn()).toBe(false);

    // Real session cookie MUST report logged in
    document.cookie = 'sessionid=abcdef123456';
    expect(isTikTokUserLoggedIn()).toBe(true);
  });

  it('caches SSR __UNIVERSAL_DATA_FOR_REHYDRATION__ parsing without re-parsing on every call', () => {
    const script = document.createElement('script');
    script.id = '__UNIVERSAL_DATA_FOR_REHYDRATION__';
    script.type = 'application/json';
    script.textContent = JSON.stringify({
      __DEFAULT_SCOPE__: {
        'webapp.user-info': { uniqueId: 'test_user' },
      },
    });
    document.body.appendChild(script);

    expect(isTikTokUserLoggedIn()).toBe(true);
    // Even if we mutate textContent on the same cached node, cached result avoids redundant JSON.parse
    script.textContent = '{invalid-json';
    expect(isTikTokUserLoggedIn()).toBe(true);
  });
});
