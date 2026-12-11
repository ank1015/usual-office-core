import { expect, test } from 'vitest';

import { relinked } from '@usual-office/session/indexeddb';

test('CANVAS-IO-011: a workbook opened or copied keeps its canvases library links on the new tab ids', () => {
  const ids = new Map([
    ['lib', 'lib2'],
    ['use', 'use2'],
  ]);
  const canvas = JSON.stringify({
    components: [
      { id: 'c1', source: { kind: 'library', tab: 'lib', component: 'Card', version: 2 } },
      { id: 'c2', source: { kind: 'copy', workbook: 'book', tab: 'lib', at: 1 } },
      { id: 'c3', source: { kind: 'copy', workbook: 'other', tab: 'lib', at: 1 } },
      { id: 'c4', source: { kind: 'library', tab: 'elsewhere', component: 'X', version: 1 } },
    ],
    publication: { components: [{ id: 'Card', nested: [{ component: 'Btn', library: 'use' }] }] },
  });
  const out = JSON.parse(relinked(canvas, 'book', 'book2', ids)) as {
    components: { source: Record<string, unknown> }[];
    publication: { components: { nested: Record<string, unknown>[] }[] };
  };
  expect(out.components.map((c) => c.source)).toEqual([
    { kind: 'library', tab: 'lib2', component: 'Card', version: 2 },
    { kind: 'copy', workbook: 'book2', tab: 'lib2', at: 1 },
    { kind: 'copy', workbook: 'other', tab: 'lib', at: 1 },
    { kind: 'library', tab: 'elsewhere', component: 'X', version: 1 },
  ]);
  expect(out.publication.components[0]?.nested).toEqual([{ component: 'Btn', library: 'use2' }]);
});
