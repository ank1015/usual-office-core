import { describe, expect, it } from 'vitest';

import { hrefOf, placeOf, typedLink } from './linkUrl.ts';

describe('typedLink', () => {
  it('takes a whole web or mail address as a link', () => {
    for (const text of [
      'https://example.com',
      'http://example.com/a?b=1#c',
      'ftp://files.example.org/x',
      'www.example.com',
      'example.com',
      'docs.example.co.uk/path',
      'localhost.dev:8080/x',
      'mailto:someone@example.com',
      '  https://example.com  ',
    ]) {
      expect(typedLink(text), text).toBe(text.trim());
    }
  });

  it('leaves other text as text', () => {
    for (const text of [
      '',
      'hello',
      'see https://example.com',
      'https://example.com and more',
      'notes.txt',
      'v1.2',
      '3.14',
      '=HYPERLINK("https://example.com")',
      'javascript:alert(1)',
      'someone@example.com',
    ]) {
      expect(typedLink(text), text).toBeUndefined();
    }
  });
});

describe('placeOf', () => {
  it('reads the sheet and range of a link into the workbook', () => {
    expect(placeOf('#gid=sheet-2&range=B3:C4')).toEqual({ sheet: 'sheet-2', range: 'B3:C4' });
    expect(placeOf('#gid=sheet-2')).toEqual({ sheet: 'sheet-2', range: undefined });
    expect(placeOf('#range=A1')).toEqual({ sheet: undefined, range: 'A1' });
    expect(placeOf('https://example.com/#gid=1')).toBeUndefined();
  });
});

describe('hrefOf', () => {
  it('opens an address without a scheme as https', () => {
    expect(hrefOf('example.com')).toBe('https://example.com');
    expect(hrefOf('localhost:8080/x')).toBe('https://localhost:8080/x');
    expect(hrefOf('http://example.com')).toBe('http://example.com');
    expect(hrefOf('mailto:a@example.com')).toBe('mailto:a@example.com');
  });
});
