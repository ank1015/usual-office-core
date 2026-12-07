import { describe, expect, it } from 'vitest';
import { followTarget } from './links.ts';

describe('CANVAS-EDIT-006 following links', () => {
  it('opens web and mail addresses outside the app', () => {
    expect(followTarget('https://example.com/a')).toEqual({
      kind: 'external',
      url: 'https://example.com/a',
    });
    expect(followTarget('mailto:a@b.c')).toEqual({ kind: 'external', url: 'mailto:a@b.c' });
  });

  it('scrolls to anchors and shows canvas addresses', () => {
    expect(followTarget('#pricing')).toEqual({ kind: 'anchor', anchor: '#pricing' });
    expect(followTarget('#/book/x?at=f1', (h) => h.startsWith('#/'))).toEqual({
      kind: 'canvas',
      href: '#/book/x?at=f1',
    });
    expect(followTarget('https://app/#/book/x', (h) => h.includes('#/book/'))).toEqual({
      kind: 'canvas',
      href: 'https://app/#/book/x',
    });
  });

  it('never follows other schemes', () => {
    for (const href of [
      'javascript:alert(1)',
      'data:text/html,x',
      'blob:x',
      'file:///etc',
      'relative/page',
      ' JavaScript:x',
    ])
      expect(followTarget(href)).toBeNull();
  });
});
