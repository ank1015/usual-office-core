import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import { showHighlight } from './highlights.ts';

const registry = new Map<string, Set<unknown>>();

beforeEach(() => {
  vi.stubGlobal('CSS', { highlights: registry });
  vi.stubGlobal('Highlight', Set);
});

afterEach(() => {
  vi.unstubAllGlobals();
  registry.clear();
});

const range = () => ({}) as AbstractRange;

test("one editor's highlight leaves another's ranges", () => {
  const one = {};
  const two = {};
  const [a, b, c] = [range(), range(), range()];
  showHighlight('doc-spelling', one, [a, b]);
  showHighlight('doc-spelling', two, [c]);
  expect([...(registry.get('doc-spelling') ?? [])]).toEqual([a, b, c]);
  showHighlight('doc-spelling', one, []);
  expect([...(registry.get('doc-spelling') ?? [])]).toEqual([c]);
  showHighlight('doc-spelling', two, undefined);
  showHighlight('doc-spelling', one, undefined);
  expect(registry.has('doc-spelling')).toBe(false);
});
