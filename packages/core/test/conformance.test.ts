// The engines' conformance fixtures, run through the TypeScript handles
// (`@usual-office/core/testing`): the batches the Rust suite runs natively give the same
// reverses, round-trips and determinism through the bindings.

import { expect, test } from 'vitest';

import { AssetStore } from '../src/index.ts';
import { Document } from '../src/docs.ts';
import { Canvas } from '../src/canvas.ts';
import { Sheets } from '../src/sheets.ts';
import { Deck } from '../src/slides.ts';
import { checkEngine, fixtureAssets, fixtures, type OpenEngine } from '../src/testing.ts';

/** Each engine opened with one store holding the fixture's asset bytes, as a workbook's tabs. */
function opener(
  open: (json: string | undefined, assets: AssetStore) => ReturnType<OpenEngine>,
): OpenEngine {
  return (json, bytes) => {
    const assets = new AssetStore();
    for (const [, b] of bytes) assets.put(b);
    return open(json, assets);
  };
}

test('the document handle passes the conformance batches', () => {
  const open = opener((json, assets) =>
    json === undefined ? Document.create({ assets }) : Document.fromJson(json, { assets }),
  );
  expect(checkEngine(fixtures.docs, open)).toEqual([]);
});

test('the sheets handle passes the conformance batches', () => {
  const open = opener((json, assets) =>
    json === undefined ? Sheets.create({ assets }) : Sheets.fromJson(json, { assets }),
  );
  expect(checkEngine(fixtures.sheets, open)).toEqual([]);
});

test('the canvas handle passes the conformance batches', () => {
  const open = opener((json, assets) =>
    json === undefined ? Canvas.create({ assets }) : Canvas.fromJson(json, undefined, { assets }),
  );
  expect(checkEngine(fixtures.canvas, open)).toEqual([]);
});

test('the slides handle passes the conformance batches', () => {
  const open = opener((json, assets) =>
    json === undefined
      ? Deck.create('widescreen', { assets })
      : Deck.fromJson(json, undefined, { assets }),
  );
  expect(checkEngine(fixtures.slides, open)).toEqual([]);
});

test('a fixture gives its asset bytes by their IDs', () => {
  for (const fixture of Object.values(fixtures)) {
    const store = new AssetStore();
    for (const [id, bytes] of fixtureAssets(fixture)) expect(store.put(bytes)).toBe(id);
  }
});

test('an engine whose reverse undoes nothing fails, naming the batch and the check', () => {
  const open = opener((json, assets) => {
    const doc =
      json === undefined ? Document.create({ assets }) : Document.fromJson(json, { assets });
    return {
      applyPart: (ops, ctx) => (doc.applyPart(ops as never, ctx), { reverse: [] }),
      toJson: () => doc.toJson(),
      free: () => doc.free(),
    };
  });
  const failures = checkEngine(fixtures.docs, open);
  expect(failures[0]).toMatch(
    /^\[batch 0 ".+"\] apply then reverse gives back the content before$/,
  );
});
