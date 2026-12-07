import { Canvas, type Op } from '@usual-office/core/canvas';
import { expect, test } from 'vitest';

import { storybookSources } from './write.ts';

const at = (n: number) => ({ author: { kind: 'person' as const, id: 'u', name: 'U' }, at: n });

test('CANVAS-IO-018: the Storybook sources are read once per change of the canvas, not per render', () => {
  using canvas = Canvas.create();
  const first = storybookSources(canvas);
  expect(first).toEqual([]);
  expect(storybookSources(canvas)).toBe(first);
  canvas.apply(
    {
      type: 'setStorybookSource',
      id: 'sb1',
      folder: 'storybook-static',
      importedAt: 1,
      components: [],
      tokens: [],
    } satisfies Op,
    at(1),
  );
  const second = storybookSources(canvas);
  expect(second.map((s) => s.folder)).toEqual(['storybook-static']);
  expect(storybookSources(canvas)).toBe(second);
});
