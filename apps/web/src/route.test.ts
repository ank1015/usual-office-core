import { expect, test } from 'vitest';

import { hrefOf, parseRoute } from './route.ts';

test('a route goes to its address and back', () => {
  for (const route of [
    { page: 'workspace' },
    { page: 'sheet', id: 'a b/c' },
    { page: 'file', id: 'x #/y' },
    { page: 'link', token: 'Ab-c_9' },
    { page: 'render', key: 'Xy_-0' },
  ] as const) {
    expect(parseRoute(hrefOf(route))).toEqual(route);
  }
});

test('an address that is no page is the workspace', () => {
  for (const hash of [
    '',
    '#',
    '#/nothing',
    '#/sheet/',
    '#/sheet/a/b',
    '#/link/',
    '#/link/a/b',
    '#/render/',
  ]) {
    expect(parseRoute(hash)).toEqual({ page: 'workspace' });
  }
});
