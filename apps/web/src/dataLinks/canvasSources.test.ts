import { Canvas, type Op } from '@usual-office/core/canvas';
import { expect, test, vi } from 'vitest';

import type { StoredDocument } from '../storage.ts';
import { resolveBatch, shown } from './sources.ts';

const at = { author: { kind: 'person' as const, id: 'u', name: 'U' }, at: 1 };
/** A 2 × 2 PNG. */
const PNG = Uint8Array.from(
  atob(
    'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAEklEQVR4nGP4z8AARAwM/xkYAAA6AgX/8Yb+hQAAAABJRU5ErkJggg==',
  ),
  (c) => c.charCodeAt(0),
);

/** A stored canvas tab with a picture asset and an anchor on a heading reading `text`. */
function canvasRecord(text: string, updatedAt: number): StoredDocument {
  using canvas = Canvas.create();
  canvas.apply(
    [
      { type: 'addAsset', id: 'a1', name: 'p.png', mime: 'image/png', bytes: PNG },
      {
        type: 'addFrame',
        id: 'f1',
        page: canvas.pages()[0]?.id ?? '',
        html: `<main><img src="asset:a1" alt=""><h1>${text}</h1></main>`,
      },
    ] as Op[],
    at,
  );
  const heading = canvas.elementTree('f1').find((e) => e.tag === 'h1')?.id ?? '';
  canvas.apply({ type: 'addAnchor', id: 'k1', frame: 'f1', element: heading } as Op, at);
  return {
    kind: 'canvas',
    book: 'workbook',
    bookName: 'Test',
    tab: 1,
    id: 'C',
    name: 'Canvas',
    // As the tab record holds it: assets without their bytes (CANVAS-IO-001).
    content: canvas.toJson({ assetData: false }),
    createdAt: 1,
    updatedAt,
    lastOpenedAt: 1,
  } as StoredDocument;
}

const query = {
  book: 'workbook',
  ref: { file: 'workbook', part: 'C', at: { anchor: 'k1' }, shown: shown('Canvas', 'k1') },
};

test('CANVAS-LINK-004: a canvas source is read once per save, without its assets bytes, for its text', async () => {
  const opened = vi.spyOn(Canvas, 'fromJson');
  let stored = canvasRecord('Pricing', 2);
  const read = vi.fn(async () => stored);
  const first = await resolveBatch([query, query], read);
  expect(first[0]).toMatchObject({ value: { type: 'text', paragraphs: [{ text: 'Pricing' }] } });
  expect(first[1]).toEqual(first[0]);
  await resolveBatch([query], read);
  // One open for the two queries and the next batch; no asset bytes were read (no IndexedDB).
  expect(opened).toHaveBeenCalledTimes(1);
  stored = canvasRecord('Plans', 3);
  const again = await resolveBatch([query], read);
  expect(again[0]).toMatchObject({ value: { type: 'text', paragraphs: [{ text: 'Plans' }] } });
  expect(opened).toHaveBeenCalledTimes(2);
  opened.mockRestore();
});
