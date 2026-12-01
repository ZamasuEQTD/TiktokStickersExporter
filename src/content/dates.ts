import { getLang, t } from './i18n';
import type { SupportedLang } from './types';

export const MONTH_NAMES_MAP: Record<string, number> = {
  // Español completo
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
  // Español abreviado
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
  // Inglés completo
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
  // Inglés abreviado exclusivo
  jan: 0,
  apr: 3,
  aug: 7,
  dec: 11,
};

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

export const formatDateToCalendarString = (date: Date, lang: SupportedLang): string => {
  const day = date.getDate();
  const year = date.getFullYear();
  if (lang === 'es') {
    return `${day} de ${MONTHS_ES[date.getMonth()]} de ${year}`;
  }
  return `${MONTHS_EN[date.getMonth()]} ${day}, ${year}`;
};

export const isPureTime = (str: string): boolean => {
  if (!str) return false;
  return /^(?:at\s+|a las\s+)?\d{1,2}:\d{2}(?::\d{2})?(?:\s*(?:AM|PM|am|pm))?$/i.test(str.trim());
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
  const lower = trimmed.toLowerCase();
  const lang = getLang();
  if (lower === 'hoy' || lower === 'today' || isPureTime(trimmed)) {
    return formatDateToCalendarString(new Date(), lang);
  }
  if (lower === 'ayer' || lower === 'yesterday') {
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

  // 1. Patrón español: '15 de octubre de 2026' o '15 de octubre'
  const esMatch = str.match(/(\d{1,2})\s+de\s+([a-záéíóúñ]+)(?:\s+de\s+(\d{4}))?/i);
  if (esMatch) {
    const day = parseInt(esMatch[1], 10);
    const month = MONTH_NAMES_MAP[esMatch[2].toLowerCase()];
    const year = esMatch[3] ? parseInt(esMatch[3], 10) : now.getFullYear();
    if (month !== undefined) {
      return new Date(year, month, day, 12, 0, 0).getTime();
    }
  }

  // 2. Patrón inglés: 'October 15, 2026' o 'October 15'
  const enMatch = str.match(/([a-z]+)\s+(\d{1,2})(?:,?\s+(\d{4}))?/i);
  if (enMatch && enMatch[1].toLowerCase() !== 'ayer' && enMatch[1].toLowerCase() !== 'hoy') {
    const month = MONTH_NAMES_MAP[enMatch[1].toLowerCase()];
    const day = parseInt(enMatch[2], 10);
    const year = enMatch[3] ? parseInt(enMatch[3], 10) : now.getFullYear();
    if (month !== undefined) {
      return new Date(year, month, day, 12, 0, 0).getTime();
    }
  }

  // 3. Fallback a referencias relativas si no tienen día/mes explícito
  if (str.includes('hoy') || str.includes('today') || isPureTime(str)) {
    return now.getTime();
  }
  if (str.includes('ayer') || str.includes('yesterday')) {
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
  } else {
    const m = MONTHS_EN[d.getMonth()];
    formattedDate = isCurrentYear
      ? `${m} ${d.getDate()}`
      : `${m} ${d.getDate()}, ${d.getFullYear()}`;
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
  const timeRegex = /(?:at\s+|a las\s+)?(\d{1,2}:\d{2}(?::\d{2})?(?:\s*(?:AM|PM|am|pm))?)\s*$/i;
  const match = text.match(timeRegex);

  if (match) {
    const time = match[1].trim();
    let datePart = text.replace(timeRegex, '').trim();
    datePart = datePart.replace(/[,·\-\s]+$/, '').trim();
    if (datePart) {
      const lower = datePart.toLowerCase();
      if (lower === 'hoy' || lower === 'today') {
        return { dateKey: formatDateToCalendarString(new Date(), lang), time };
      }
      if (lower === 'ayer' || lower === 'yesterday') {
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

  const lower = text.toLowerCase();
  if (lower === 'hoy' || lower === 'today') {
    return { dateKey: formatDateToCalendarString(new Date(), lang) };
  }
  if (lower === 'ayer' || lower === 'yesterday') {
    const y = new Date();
    y.setDate(y.getDate() - 1);
    return { dateKey: formatDateToCalendarString(y, lang) };
  }

  return { dateKey: text.charAt(0).toUpperCase() + text.slice(1) };
};
