import { expect, test } from 'vitest';
import { LETTER } from './pages.ts';
import { formattedNumber, pageNumber, variantOf } from './sections.ts';

test('[DOCS-SECTION-002] Word page formats and numbering across section boundaries', () => {
  expect(formattedNumber(14, 'decimal')).toBe('14');
  expect(formattedNumber(14, 'lowerRoman')).toBe('xiv');
  expect(formattedNumber(49, 'upperRoman')).toBe('XLIX');
  expect(formattedNumber(26, 'lowerLetter')).toBe('z');
  expect(formattedNumber(28, 'upperLetter')).toBe('BB');
  const sections = [
    { page: LETTER },
    { page: { ...LETTER, section: { numberStart: 1 } } },
    { page: LETTER },
  ];
  expect(pageNumber(sections, [0, 4, 7], 0, 3)).toBe(4);
  expect(pageNumber(sections, [0, 4, 7], 1, 4)).toBe(1);
  expect(pageNumber(sections, [0, 4, 7], 2, 8)).toBe(5);
});

test('[DOCS-SECTION-002] first-page headers take precedence over even-page headers', () => {
  const page = { ...LETTER, section: { differentEven: true, differentFirst: true } };
  expect(variantOf(page, true, 2)).toBe('first');
  expect(variantOf(page, false, 2)).toBe('even');
  expect(variantOf(page, false, 3)).toBe('default');
});
