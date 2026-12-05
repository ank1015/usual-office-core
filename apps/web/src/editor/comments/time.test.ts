import { describe, expect, test } from 'vitest';

import { commentTime } from './time.ts';

const now = Date.parse('2026-11-28T16:30:00Z');
const en = { now, locale: 'en-US', timeZone: 'UTC' };

describe('commentTime', () => {
  test('today is the time', () => {
    expect(commentTime(Date.parse('2026-11-28T16:21:00Z'), en)).toBe('Today 4:21 PM');
    expect(commentTime(Date.parse('2026-11-28T00:05:00Z'), en)).toBe('Today 12:05 AM');
  });

  test('the day before is Yesterday, in the language', () => {
    expect(commentTime(Date.parse('2026-11-27T23:59:00Z'), en)).toBe('Yesterday 11:59 PM');
    expect(commentTime(Date.parse('2026-11-27T10:00:00Z'), { ...en, locale: 'fr-FR' })).toBe(
      'Hier 10:00',
    );
  });

  test('earlier this year is the day; before it, the date', () => {
    expect(commentTime(Date.parse('2026-11-26T10:00:00Z'), en)).toBe('Nov 26 10:00 AM');
    expect(commentTime(Date.parse('2025-12-31T10:00:00Z'), en)).toBe('Dec 31, 2025 10:00 AM');
  });

  test('days are the zone’s', () => {
    // 01:00 UTC on the 28th is still the 27th in New York.
    const ny = { ...en, timeZone: 'America/New_York' };
    expect(commentTime(Date.parse('2026-11-28T01:00:00Z'), ny)).toBe('Yesterday 8:00 PM');
    expect(commentTime(Date.parse('2026-11-28T06:00:00Z'), ny)).toBe('Today 1:00 AM');
  });
});
