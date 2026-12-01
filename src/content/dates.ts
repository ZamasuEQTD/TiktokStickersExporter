import { getLang, t } from './i18n';
import type { SupportedLang } from './types';

export const MONTH_NAMES_MAP: Record<string, number> = {
  // Spanish
  enero: 0,
  febrero: 1,
  marzo: 2,
  abril: 3,
  mayo: 4,
  junio: 5,
  julio: 6,
  agosto: 7,
  septiembre: 8,
  setiembre: 8,
  octubre: 9,
  noviembre: 10,
  diciembre: 11,
  ene: 0,
  feb: 1,
  mar: 2,
  abr: 3,
  may: 4,
  jun: 5,
  jul: 6,
  ago: 7,
  sep: 8,
  oct: 9,
  nov: 10,
  dic: 11,
  // English
  january: 0,
  february: 1,
  march: 2,
  april: 3,
  june: 5,
  july: 6,
  august: 7,
  september: 8,
  october: 9,
  november: 10,
  december: 11,
  jan: 0,
  apr: 3,
  aug: 7,
  dec: 11,
  // Portuguese
  janeiro: 0,
  fevereiro: 1,
  março: 2,
  marco: 2,
  maio: 4,
  junho: 5,
  julho: 6,
  setembro: 8,
  outubro: 9,
  novembro: 10,
  dezembro: 11,
  fev: 1,
  mai: 4,
  set: 8,
  out: 9,
  dez: 11,
  // French
  janvier: 0,
  février: 1,
  fevrier: 1,
  mars: 2,
  avril: 3,
  juin: 5,
  juillet: 6,
  août: 7,
  aout: 7,
  septembre: 8,
  octobre: 9,
  novembre: 10,
  décembre: 11,
  decembre: 11,
  janv: 0,
  févr: 1,
  fevr: 1,
  avr: 3,
  juil: 6,
  sept: 8,
  déc: 11,
  // German
  januar: 0,
  februar: 1,
  märz: 2,
  marz: 2,
  juni: 5,
  juli: 6,
  oktober: 9,
  dezember: 11,
  mär: 2,
  okt: 9,
  // Italian
  gennaio: 0,
  febbraio: 1,
  aprile: 3,
  maggio: 4,
  giugno: 5,
  luglio: 6,
  settembre: 8,
  ottobre: 9,
  dicembre: 11,
  gen: 0,
  mag: 4,
  giu: 5,
  lug: 6,
  ott: 9,
};

const TODAY_TOKENS = new Set([
  'hoy',
  'today',
  'hoje',
  "aujourd'hui",
  'heute',
  'oggi',
  '今日',
  '오늘',
  '今天',
]);

const YESTERDAY_TOKENS = new Set([
  'ayer',
  'yesterday',
  'ontem',
  'hier',
  'gestern',
  'ieri',
  '昨日',
  '어제',
  '昨天',
]);

const MONTHS_ES = [
  'enero',
  'febrero',
  'marzo',
  'abril',
  'mayo',
  'junio',
  'julio',
  'agosto',
  'septiembre',
  'octubre',
  'noviembre',
  'diciembre',
];

const MONTHS_EN = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

const INTL_LOCALE_MAP: Record<SupportedLang, string> = {
  en: 'en-US',
  es: 'es-ES',
  pt_BR: 'pt-BR',
  fr: 'fr-FR',
  de: 'de-DE',
  it: 'it-IT',
  ja: 'ja-JP',
  ko: 'ko-KR',
  zh_CN: 'zh-CN',
};

export const isTodayLabel = (str: string): boolean => {
  const lower = str.trim().toLowerCase();
  if (TODAY_TOKENS.has(lower)) return true;
  for (const token of TODAY_TOKENS) {
    if (lower.startsWith(`${token} `) || lower.startsWith(`${token},`)) {
      return true;
    }
  }
  return false;
};

export const isYesterdayLabel = (str: string): boolean => {
  const lower = str.trim().toLowerCase();
  if (YESTERDAY_TOKENS.has(lower)) return true;
  for (const token of YESTERDAY_TOKENS) {
    if (lower.startsWith(`${token} `) || lower.startsWith(`${token},`)) {
      return true;
    }
  }
  return false;
};

export const formatDateToCalendarString = (date: Date, lang: SupportedLang): string => {
  const day = date.getDate();
  const year = date.getFullYear();
  if (lang === 'es') {
    return `${day} de ${MONTHS_ES[date.getMonth()]} de ${year}`;
  }
  if (lang === 'en') {
    return `${MONTHS_EN[date.getMonth()]} ${day}, ${year}`;
  }
  try {
    return new Intl.DateTimeFormat(INTL_LOCALE_MAP[lang] || 'en-US', {
      year: 'numeric',
      month: 'long',
      day: 'numeric',
    }).format(date);
  } catch {
    return `${MONTHS_EN[date.getMonth()]} ${day}, ${year}`;
  }
};

export const isPureTime = (str: string): boolean => {
  if (!str) return false;
  return /^(?:at\s+|a las\s+|à\s+|um\s+|alle\s+)?\d{1,2}:\d{2}(?::\d{2})?(?:\s*(?:AM|PM|am|pm))?$/i.test(
    str.trim()
  );
};

export const normalizeDateKey = (rawKey?: string): string => {
  if (!rawKey) return t('otherDates');
  const trimmed = rawKey.trim();
  if (
    !trimmed ||
    trimmed === t('otherDates') ||
    trimmed.toLowerCase() === 'other dates' ||
    trimmed.toLowerCase() === 'otras fechas'
  ) {
    return t('otherDates');
  }
  const lang = getLang();
  if (isTodayLabel(trimmed) || isPureTime(trimmed)) {
    return formatDateToCalendarString(new Date(), lang);
  }
  if (isYesterdayLabel(trimmed)) {
    const y = new Date();
    y.setDate(y.getDate() - 1);
    return formatDateToCalendarString(y, lang);
  }
  return trimmed.charAt(0).toUpperCase() + trimmed.slice(1);
};

export const parseDateToTimestamp = (dateStr: string): number => {
  if (!dateStr) return -1;
  const str = dateStr.toLowerCase().trim();
  const now = new Date();

  // 1. CJK formats: '2026年10月15日', '10月15日', '2026년 10월 15일', '10월 15일'
  const cjkMatch = str.match(/(?:(\d{4})\s*[년年]\s*)?(\d{1,2})\s*[월月]\s*(\d{1,2})\s*[일日]?/);
  if (cjkMatch) {
    const year = cjkMatch[1] ? parseInt(cjkMatch[1], 10) : now.getFullYear();
    const month = parseInt(cjkMatch[2], 10) - 1;
    const day = parseInt(cjkMatch[3], 10);
    if (month >= 0 && month <= 11 && day >= 1 && day <= 31) {
      return new Date(year, month, day, 12, 0, 0).getTime();
    }
  }

  // 2. Day-first European formats:
  //    '15 de octubre de 2026', '15 de outubro de 2026', '15 octobre 2026', '15. Oktober 2026', '15 ottobre 2026'
  const dayFirstMatch = str.match(
    /(\d{1,2})\.?\s+(?:de\s+)?([\p{L}]+)\.?(?:(?:\s+de)?\s+(\d{4}))?/u
  );
  if (dayFirstMatch) {
    const day = parseInt(dayFirstMatch[1], 10);
    const month = MONTH_NAMES_MAP[dayFirstMatch[2].toLowerCase()];
    const year = dayFirstMatch[3] ? parseInt(dayFirstMatch[3], 10) : now.getFullYear();
    if (month !== undefined) {
      return new Date(year, month, day, 12, 0, 0).getTime();
    }
  }

  // 3. Month-first format (English): 'October 15, 2026' or 'October 15'
  const monthFirstMatch = str.match(/([\p{L}]+)\.?\s+(\d{1,2})(?:,?\s+(\d{4}))?/u);
  if (
    monthFirstMatch &&
    !TODAY_TOKENS.has(monthFirstMatch[1].toLowerCase()) &&
    !YESTERDAY_TOKENS.has(monthFirstMatch[1].toLowerCase())
  ) {
    const month = MONTH_NAMES_MAP[monthFirstMatch[1].toLowerCase()];
    const day = parseInt(monthFirstMatch[2], 10);
    const year = monthFirstMatch[3] ? parseInt(monthFirstMatch[3], 10) : now.getFullYear();
    if (month !== undefined) {
      return new Date(year, month, day, 12, 0, 0).getTime();
    }
  }

  // 4. Relative day labels across all supported languages
  if (isTodayLabel(str) || isPureTime(str)) {
    return now.getTime();
  }
  if (isYesterdayLabel(str)) {
    return now.getTime() - 24 * 60 * 60 * 1000;
  }

  const parsed = Date.parse(dateStr);
  if (!isNaN(parsed)) return parsed;

  return -1;
};

export const getDisplayDateTitle = (dateKey: string, lang: SupportedLang): string => {
  if (!dateKey || dateKey === t('otherDates')) return t('otherDates');
  const ts = parseDateToTimestamp(dateKey);
  if (ts <= 0) return dateKey;

  const d = new Date(ts);
  const now = new Date();
  const isCurrentYear = d.getFullYear() === now.getFullYear();

  let formattedDate = '';
  if (lang === 'es') {
    const m = MONTHS_ES[d.getMonth()];
    formattedDate = isCurrentYear
      ? `${d.getDate()} de ${m}`
      : `${d.getDate()} de ${m} de ${d.getFullYear()}`;
  } else if (lang === 'en') {
    const m = MONTHS_EN[d.getMonth()];
    formattedDate = isCurrentYear
      ? `${m} ${d.getDate()}`
      : `${m} ${d.getDate()}, ${d.getFullYear()}`;
  } else {
    try {
      formattedDate = new Intl.DateTimeFormat(INTL_LOCALE_MAP[lang] || 'en-US', {
        month: 'long',
        day: 'numeric',
        ...(isCurrentYear ? {} : { year: 'numeric' }),
      }).format(d);
    } catch {
      const m = MONTHS_EN[d.getMonth()];
      formattedDate = isCurrentYear
        ? `${m} ${d.getDate()}`
        : `${m} ${d.getDate()}, ${d.getFullYear()}`;
    }
  }

  if (
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate()
  ) {
    return `${t('today')} (${formattedDate})`;
  }

  return formattedDate;
};

export const parseSeparatorDate = (rawText: string): { dateKey: string; time?: string } => {
  const text = rawText.replace(/\s+/g, ' ').trim();
  if (!text) return { dateKey: t('otherDates') };

  const lang = getLang();
  const timeRegex =
    /(?:at\s+|a las\s+|à\s+|um\s+|alle\s+)?(\d{1,2}:\d{2}(?::\d{2})?(?:\s*(?:AM|PM|am|pm))?)\s*$/i;
  const match = text.match(timeRegex);

  if (match) {
    const time = match[1].trim();
    let datePart = text.replace(timeRegex, '').trim();
    datePart = datePart.replace(/[,·\-\s]+$/, '').trim();
    if (datePart) {
      if (isTodayLabel(datePart)) {
        return { dateKey: formatDateToCalendarString(new Date(), lang), time };
      }
      if (isYesterdayLabel(datePart)) {
        const y = new Date();
        y.setDate(y.getDate() - 1);
        return { dateKey: formatDateToCalendarString(y, lang), time };
      }
      datePart = datePart.charAt(0).toUpperCase() + datePart.slice(1);
      return { dateKey: datePart, time };
    }
    return { dateKey: formatDateToCalendarString(new Date(), lang), time };
  }

  if (isPureTime(text)) {
    return { dateKey: formatDateToCalendarString(new Date(), lang), time: text };
  }

  if (isTodayLabel(text)) {
    return { dateKey: formatDateToCalendarString(new Date(), lang) };
  }
  if (isYesterdayLabel(text)) {
    const y = new Date();
    y.setDate(y.getDate() - 1);
    return { dateKey: formatDateToCalendarString(y, lang) };
  }

  return { dateKey: text.charAt(0).toUpperCase() + text.slice(1) };
};
