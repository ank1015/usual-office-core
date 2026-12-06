import { expect, test } from 'vitest';

import { hrefOf, parseRoute } from './route.ts';

test('a route goes to its address and back', () => {
  for (const route of [
    { page: 'workspace' },
    { page: 'doc', book: 'b c' },
    { page: 'doc', book: 'book', id: 'a b/c' },
    { page: 'doc', book: 'book', id: 'file', at: 'a b/&' },
    { page: 'doc', book: 'book', id: 'canvas', canvasPage: 'p1', comment: 'c7' },
  ] as const) {
    expect(parseRoute(hrefOf(route))).toEqual(route);
  }
});

test('an address that is no page is the workspace', () => {
  for (const hash of [
    '',
    '#',
    '#/nothing',
    '#/book/',
    '#/book/a/b/c',
    '#/doc/a',
    '#/doc/a/b',
    '#/link/',
    '#/link/a/b',
    '#/render/',
  ]) {
    expect(parseRoute(hash)).toEqual({ page: 'workspace' });
  }
});
