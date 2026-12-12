import { expect, test } from 'vitest';

import type { EditorHost } from '../host.tsx';
import { alignsToSlide, setAlignToSlide } from './shapeCommands.ts';
import { SlidesView } from './view.ts';

/** A view shown in an editor of its own. */
function shown(): SlidesView {
  const view = new SlidesView();
  view.setHost({ root: { current: null }, instances: new Map() } as unknown as EditorHost);
  return view;
}

test('Align Selected Objects is chosen in one editor alone', () => {
  const one = shown();
  const two = shown();
  setAlignToSlide(one, false);
  setAlignToSlide(two, true);
  expect(alignsToSlide(one, 2)).toBe(false);
  expect(alignsToSlide(two, 2)).toBe(true);
  // One object aligns to the slide, whatever is chosen.
  expect(alignsToSlide(one, 1)).toBe(true);
});
