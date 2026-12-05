import { describe, expect, it } from 'vitest';

import { clip, said, threadOn } from './elementSaid.ts';

describe('an element said', () => {
  it('is its kind and its text, as the history says it', () => {
    expect(said('h2', 'Revenue')).toBe('the heading “Revenue”');
    expect(said('p', '  Two\n  lines ')).toBe('the paragraph “Two lines”');
    expect(said('strong', 'Bold')).toBe('the text “Bold”');
    expect(said('div', 'Box')).toBe('the box “Box”');
  });

  it('is its alt when it has no text, and its kind alone with neither', () => {
    expect(said('img', '', 'Logo')).toBe('the image “Logo”');
    expect(said('img', '', '')).toBe('the image');
    expect(said('section', ' ')).toBe('the section');
  });

  it('says at most 40 characters of the text', () => {
    expect(clip('a'.repeat(40))).toBe('a'.repeat(40));
    expect(clip('a'.repeat(41))).toBe(`${'a'.repeat(40)}…`);
    expect(said('p', '😀'.repeat(41))).toBe(`the paragraph “${'😀'.repeat(40)}…”`);
  });
});

describe('where a thread is', () => {
  it('is its element, or one taken out', () => {
    expect(threadOn('the heading “Title”')).toBe('On the heading “Title”');
    expect(threadOn(undefined)).toBe('On an element taken out');
  });
});
