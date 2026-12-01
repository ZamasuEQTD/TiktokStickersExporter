import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  formatDateToCalendarString,
  getDisplayDateTitle,
  isPureTime,
  isTodayLabel,
  isYesterdayLabel,
  normalizeDateKey,
  parseDateToTimestamp,
  parseSeparatorDate,
} from '../../src/content/dates';
import { STORAGE_KEYS } from '../../src/content/selectors';

describe('dates module', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 9, 20, 15, 0, 0)); // Oct 20, 2026 local noon+3h
    localStorage.clear();
    localStorage.setItem(STORAGE_KEYS.language, 'en');
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('detects pure time strings across languages', () => {
    expect(isPureTime('23:04')).toBe(true);
    expect(isPureTime('11:04 PM')).toBe(true);
    expect(isPureTime('at 09:30')).toBe(true);
    expect(isPureTime('a las 14:15')).toBe(true);
    expect(isPureTime('à 14:15')).toBe(true);
    expect(isPureTime('October 15, 2026 12:26')).toBe(false);
    expect(isPureTime('')).toBe(false);
  });

  it('recognizes today and yesterday labels across all 9 supported languages', () => {
    for (const tok of ['Today', 'Hoy', 'Hoje', "Aujourd'hui", 'Heute', 'Oggi', '今日', '오늘', '今天']) {
      expect(isTodayLabel(tok)).toBe(true);
      expect(isTodayLabel(`${tok} 14:00`)).toBe(true);
    }
    for (const tok of ['Yesterday', 'Ayer', 'Ontem', 'Hier', 'Gestern', 'Ieri', '昨日', '어제', '昨天']) {
      expect(isYesterdayLabel(tok)).toBe(true);
    }
  });

  it('parses dates across ES, EN, PT, FR, DE, IT, JA, KO, ZH', () => {
    const expected = new Date(2026, 9, 15, 12, 0, 0).getTime();
    expect(parseDateToTimestamp('15 de octubre de 2026')).toBe(expected);
    expect(parseDateToTimestamp('October 15, 2026')).toBe(expected);
    expect(parseDateToTimestamp('15 de outubro de 2026')).toBe(expected);
    expect(parseDateToTimestamp('15 octobre 2026')).toBe(expected);
    expect(parseDateToTimestamp('15. Oktober 2026')).toBe(expected);
    expect(parseDateToTimestamp('15 ottobre 2026')).toBe(expected);
    expect(parseDateToTimestamp('2026年10月15日')).toBe(expected);
    expect(parseDateToTimestamp('2026년 10월 15일')).toBe(expected);
  });

  it('formats EN and ES calendar strings and display titles consistently', () => {
    const oct20 = new Date(2026, 9, 20, 12, 0, 0);
    expect(formatDateToCalendarString(oct20, 'en')).toBe('October 20, 2026');
    expect(formatDateToCalendarString(oct20, 'es')).toBe('20 de octubre de 2026');

    expect(getDisplayDateTitle('October 20, 2026', 'en')).toBe('Today (October 20)');
    expect(getDisplayDateTitle('October 15, 2026', 'en')).toBe('October 15');
    expect(getDisplayDateTitle('October 15, 2025', 'en')).toBe('October 15, 2025');

    localStorage.setItem(STORAGE_KEYS.language, 'es');
    expect(getDisplayDateTitle('20 de octubre de 2026', 'es')).toBe('Hoy (20 de octubre)');
    expect(getDisplayDateTitle('15 de octubre de 2026', 'es')).toBe('15 de octubre');
  });

  it('normalizes relative keys and pure times to concrete calendar dates', () => {
    expect(normalizeDateKey('Today')).toBe('October 20, 2026');
    expect(normalizeDateKey('23:04')).toBe('October 20, 2026');
    expect(normalizeDateKey('Yesterday')).toBe('October 19, 2026');
    expect(normalizeDateKey(undefined)).toBe('Other dates');
  });

  it('parses TikTok separator text into dateKey and time', () => {
    expect(parseSeparatorDate('October 15, 2026 12:26')).toEqual({
      dateKey: 'October 15, 2026',
      time: '12:26',
    });
    expect(parseSeparatorDate('Today 14:10')).toEqual({
      dateKey: 'October 20, 2026',
      time: '14:10',
    });
    expect(parseSeparatorDate('23:04')).toEqual({
      dateKey: 'October 20, 2026',
      time: '23:04',
    });
  });
});
