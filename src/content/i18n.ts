import { translations } from '../translations';
import { STORAGE_KEYS } from './selectors';
import type { SupportedLang } from './types';

declare const chrome: {
  i18n?: {
    getMessage?: (key: string) => string;
  };
};

export const SUPPORTED_LANGUAGES: ReadonlyArray<{ code: string; labelKey: string }> = [
  { code: 'auto', labelKey: 'langAuto' },
  { code: 'en', labelKey: 'langEn' },
  { code: 'es', labelKey: 'langEs' },
  { code: 'pt_BR', labelKey: 'langPt' },
  { code: 'fr', labelKey: 'langFr' },
  { code: 'de', labelKey: 'langDe' },
  { code: 'it', labelKey: 'langIt' },
  { code: 'ja', labelKey: 'langJa' },
  { code: 'ko', labelKey: 'langKo' },
  { code: 'zh_CN', labelKey: 'langZh' },
];

export const getLang = (): SupportedLang => {
  const forced = localStorage.getItem(STORAGE_KEYS.language) as SupportedLang | null;
  if (forced && translations[forced]) return forced;

  const nav = (navigator.language || navigator.languages?.[0] || 'en').toLowerCase();
  if (nav.startsWith('es')) return 'es';
  if (nav.startsWith('pt')) return 'pt_BR';
  if (nav.startsWith('fr')) return 'fr';
  if (nav.startsWith('de')) return 'de';
  if (nav.startsWith('it')) return 'it';
  if (nav.startsWith('ja')) return 'ja';
  if (nav.startsWith('ko')) return 'ko';
  if (nav.startsWith('zh')) return 'zh_CN';
  return 'en';
};

export const t = (key: string, params?: Record<string, string | number>): string => {
  let text = '';
  try {
    if (typeof chrome !== 'undefined' && chrome.i18n && chrome.i18n.getMessage) {
      const msg = chrome.i18n.getMessage(key);
      if (msg) text = msg;
    }
  } catch {
    // Ignore and fallback to bundled dictionary
  }

  const lang = getLang();
  if (!text || localStorage.getItem(STORAGE_KEYS.language)) {
    text = translations[lang]?.[key] || translations['en']?.[key] || text || key;
  }

  if (params) {
    for (const [k, v] of Object.entries(params)) {
      text = text.replace(new RegExp(`\\{${k}\\}`, 'g'), String(v));
    }
  }
  return text;
};
