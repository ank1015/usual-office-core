import { expect, test } from 'vitest';

import { commentTime } from './time.ts';

test('[SHEETS-REVIEW-002] the full comment timestamp uses the local date and time', () => {
  const at = Date.parse('2026-11-28T01:05:00Z');
  expect(commentTime(at, { locale: 'en-US', timeZone: 'UTC' })).toBe(
    'November 28, 2026 at 1:05 AM',
  );
  expect(commentTime(at, { locale: 'en-US', timeZone: 'America/New_York' })).toBe(
    'November 27, 2026 at 8:05 PM',
  );
});
