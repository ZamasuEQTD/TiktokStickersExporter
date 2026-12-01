import fs from 'fs';
import path from 'path';
import { describe, it, expect, beforeEach } from 'vitest';
import { getLang, t } from '../../src/content/i18n';
import { STORAGE_KEYS } from '../../src/content/selectors';
import { translations } from '../../src/translations';

const LOCALES_DIR = path.resolve(__dirname, '../../src/_locales');

describe('i18n module and locale parity', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('maintains 100% key and value parity between src/_locales/*/messages.json and src/translations.ts', () => {
    const locales = fs
      .readdirSync(LOCALES_DIR)
      .filter((d) => fs.statSync(path.join(LOCALES_DIR, d)).isDirectory())
      .sort();

    expect(locales.length).toBe(9);

    const enMessages = JSON.parse(
      fs.readFileSync(path.join(LOCALES_DIR, 'en', 'messages.json'), 'utf8')
    );
    const expectedKeys = Object.keys(enMessages).sort();

    for (const locale of locales) {
      const fileMessages = JSON.parse(
        fs.readFileSync(path.join(LOCALES_DIR, locale, 'messages.json'), 'utf8')
      );
      expect(Object.keys(fileMessages).sort()).toEqual(expectedKeys);
      expect(translations[locale]).toBeDefined();

      for (const key of expectedKeys) {
        expect(translations[locale][key]).toBe(fileMessages[key].message);
      }
    }
  });

  it('interpolates parameters and respects forced language override', () => {
    localStorage.setItem(STORAGE_KEYS.language, 'es');
    expect(getLang()).toBe('es');
    expect(t('viewStickers', { count: 7 })).toBe('Ver stickers (7)');
    expect(t('compressingProgress', { current: 2, total: 5 })).toBe('Procesando sticker 2 de 5...');

    localStorage.setItem(STORAGE_KEYS.language, 'en');
    expect(t('viewStickers', { count: 3 })).toBe('View stickers (3)');
    expect(t('backToTikTok')).toBe('Back to TikTok');
    expect(t('backToChats')).toBe('Back to chats');
  });
});
