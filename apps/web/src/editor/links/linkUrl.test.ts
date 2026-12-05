import { describe, expect, it } from 'vitest';

import { typedLink } from './linkUrl.ts';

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
