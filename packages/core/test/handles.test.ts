// The handle every engine shares (EngineHandle), and the workbook file (DOCS-BOOK-010) read and
// written by @usual-office/core/io.
import { describe, expect, test } from 'vitest';

import { AssetStore, CoreError, type EngineHandle, type PartContext } from '../src/index.ts';
import { Document, type Op as DocOp } from '../src/docs.ts';
import { Canvas, type LinkValue as CanvasValue, type Op as CanvasOp } from '../src/canvas.ts';
import {
  chooseWorkbookTabs,
  makeWorkbookFile,
  readWorkbookFile,
  workbookFileAssets,
  writeWorkbookFile,
} from '../src/io.ts';
import { type Op as SheetOp, Sheets } from '../src/sheets.ts';
import { Deck, type Op as SlidesOp } from '../src/slides.ts';

type Handle =
  | EngineHandle<DocOp>
  | EngineHandle<SheetOp>
  | EngineHandle<CanvasOp, unknown, CanvasValue>
  | EngineHandle<SlidesOp>;

const GIF = 'R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
const GIF_ID = 'ef1955ae757c8b966c83248350331bd3a30f658ced11f387f8ebf05ab3368629';
const gifBytes = () => Uint8Array.from(atob(GIF), (c) => c.charCodeAt(0));

const ctx: PartContext = {
  author: { id: 'ana', kind: 'person', name: 'Ana' },
  time: { unixMs: Date.UTC(2026, 11, 1, 9), utcOffsetMinutes: 0 },
  changeId: 'c1',
};

/** The code a refusal carries. */
function refusal(fn: () => unknown): string | undefined {
  try {
    fn();
  } catch (error) {
    if (error instanceof CoreError) return error.code;
    throw error;
  }
  return undefined;
}

describe('EngineHandle', () => {
  test('every handle has its kind, its store, and the shared reads', () => {
    const assets = new AssetStore();
    using doc = Document.create({ assets });
    using grids = Sheets.create({ assets });
    using canvas = Canvas.create({ assets });
    using deck = Deck.create(undefined, { assets });
    const handles: Handle[] = [doc, grids, canvas, deck];
    expect(handles.map((h) => h.kind)).toEqual(['document', 'sheets', 'canvas', 'slides']);
    for (const handle of handles) {
      expect(handle.assetStore).toBe(assets);
      expect(() => JSON.parse(handle.toJson()) as unknown).not.toThrow();
      expect(handle.checkpoint().manifest).toBeInstanceOf(Uint8Array);
    }
  });

  test('applyPart applies a part and answers its reverse, for every engine', () => {
    using doc = Document.create();
    doc.apply({ type: 'setDoc', paragraphs: [{ id: 'p1', style: 'Normal', runs: [] }] });
    const before = doc.toJson();
    const { reverse } = doc.applyPart(
      [{ type: 'insertText', paragraph: 'p1', at: 0, text: 'Hello' }],
      ctx,
    );
    expect(doc.toJson()).not.toBe(before);
    doc.applyPart(reverse, { ...ctx, changeId: 'c1:undo' });
    expect(doc.toJson()).toBe(before);

    using grids = Sheets.create();
    const sheet = grids.sheets()[0]?.id ?? '';
    const set = grids.applyPart([{ type: 'setCell', sheet, row: 0, col: 0, input: '=1+2' }], ctx);
    expect(grids.cell(sheet, 0, 0)?.value).toEqual({ type: 'number', value: 3 });
    grids.applyPart(set.reverse, { ...ctx, changeId: 'c1:undo', accepted: true });
    expect(grids.cell(sheet, 0, 0)).toBeUndefined();

    using canvas = Canvas.create();
    const page = canvas.pages()[0]?.id ?? '';
    const added = canvas.applyPart([{ type: 'addFrame', id: 'F1', page, html: '<p>Hi</p>' }], ctx);
    expect(canvas.frames({ page }).map((f) => f.id)).toContain('F1');
    canvas.applyPart(added.reverse, { ...ctx, changeId: 'c1:undo' });
    expect(canvas.frames({ page }).map((f) => f.id)).not.toContain('F1');

    using deck = Deck.create();
    const slides = deck.summary().slides.length;
    const layout = deck.summary().slides[0]?.layout ?? '';
    const slide = deck.applyPart([{ type: 'addSlide', id: 's2', layout }], ctx);
    expect(deck.summary().slides.length).toBe(slides + 1);
    deck.applyPart(slide.reverse, { ...ctx, changeId: 'c1:undo' });
    expect(deck.summary().slides.length).toBe(slides);
  });

  test('linkValue refuses a place that is not there, and a deck as a source', () => {
    using doc = Document.create();
    expect(refusal(() => doc.linkValue(undefined, { range: 'A1' }))).toBe('missingAddress');
    using grids = Sheets.create();
    const sheet = grids.sheets()[0]?.id ?? '';
    grids.apply({ type: 'setCell', sheet, row: 0, col: 0, input: '42' });
    expect(refusal(() => grids.linkValue(undefined, { range: 'A1' }))).toBe('missingAddress');
    expect(grids.linkValue(sheet, { range: 'A1' })).toMatchObject({ type: 'value' });
    using deck = Deck.create();
    expect(refusal(() => deck.linkValue(undefined, { anchor: 'a' }))).toBe('wrongKind');
  });

  test('a handle given no store has its own; toJson leaves the bytes in it', () => {
    using doc = Document.create();
    const asset = doc.addAsset(gifBytes(), 'gif');
    expect(asset).toBe(GIF_ID);
    expect(doc.assetStore.get(GIF_ID)).toEqual(gifBytes());
    using other = Document.create();
    expect(other.assetStore.has(GIF_ID)).toBe(false);
  });
});

/** A document's native file whose one paragraph is a picture of this asset. */
const picture = (asset: string) =>
  JSON.stringify({
    version: 1,
    doc: {
      page: { width: 612, height: 792, margins: { top: 72, right: 72, bottom: 72, left: 72 } },
      blocks: [
        {
          kind: 'paragraph',
          id: 'p1',
          style: 'Normal',
          runs: [
            {
              text: '￼',
              object: { kind: 'picture', format: 'gif', asset, width: 12, height: 12 },
            },
          ],
        },
      ],
    },
  });

describe('workbook file (DOCS-BOOK-010)', () => {
  test('written and read back, it carries the pictures its documents name', () => {
    const assets = new AssetStore();
    assets.put(gifBytes(), 'gif');
    const other = assets.put(Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10, 1]));
    const file = makeWorkbookFile({
      id: 'w1',
      name: 'Plans',
      tabs: [{ kind: 'document', id: 'd1', name: 'Notes', content: picture(GIF_ID) }],
      sheets: null,
      assets,
    });
    expect(Object.keys(file.assets ?? {})).toEqual([GIF_ID]);
    expect(file.assets?.[other]).toBeUndefined();

    const text = writeWorkbookFile(file);
    const read = readWorkbookFile(new TextEncoder().encode(text));
    expect(read).toEqual(file);

    const into = new AssetStore();
    expect(workbookFileAssets(read, into)).toEqual([GIF_ID]);
    expect(into.get(GIF_ID)).toEqual(gifBytes());
    using doc = Document.fromJson(read.tabs[0]?.content ?? '', { assets: into });
    expect(doc.assetIds()).toEqual([GIF_ID]);
  });

  test('another file, or a picture that is not its bytes, is refused', () => {
    expect(refusal(() => readWorkbookFile('{}'))).toBe('invalid_file');
    expect(refusal(() => readWorkbookFile('not json'))).toBe('invalid_file');
    const file = makeWorkbookFile({
      id: 'w1',
      name: 'Plans',
      tabs: [{ kind: 'sheet', id: 's1', name: 'Sheet1', part: 'sheet-1' }],
      sheets: null,
    });
    // A sheet tab without grids.
    expect(refusal(() => readWorkbookFile(writeWorkbookFile(file)))).toBe('invalid_file');
    const lying = { ...file, sheets: '{}', assets: { [GIF_ID]: btoa('other bytes') } };
    const read = readWorkbookFile(writeWorkbookFile(lying));
    const store = new AssetStore();
    expect(refusal(() => workbookFileAssets(read, store))).toBe('invalid_file');
    expect(store.size).toBe(0);
  });

  test('choosing tabs keeps those, in order, and only their pictures', () => {
    const assets = new AssetStore();
    assets.put(gifBytes(), 'gif');
    const file = makeWorkbookFile({
      id: 'w1',
      name: 'Plans',
      tabs: [
        { kind: 'document', id: 'd1', name: 'Notes', content: picture(GIF_ID) },
        { kind: 'document', id: 'd2', name: 'Plain', content: picture('0'.repeat(64)) },
        { kind: 'sheet', id: 's1', name: 'Sheet1', part: 'sheet-1' },
        { kind: 'sheet', id: 's2', name: 'Sheet2', part: 'sheet-2' },
      ],
      sheets: '{"sheets":[]}',
      assets,
    });
    const plain = chooseWorkbookTabs(file, new Set(['d2']), {
      name: 'Plain',
      keepSheets: () => '',
    });
    expect(plain.name).toBe('Plain');
    expect(plain.tabs.map((t) => t.id)).toEqual(['d2']);
    expect(plain.sheets).toBeNull();
    expect(plain.assets).toBeUndefined();
    // A sheet left out needs the grids without it.
    expect(refusal(() => chooseWorkbookTabs(file, new Set(['d1', 's1'])))).toBe('invalid_value');
    const notes = chooseWorkbookTabs(file, new Set(['s1', 'd1']), {
      keepSheets: (_sheets, keep) => JSON.stringify({ sheets: [...keep] }),
    });
    expect(notes.tabs.map((t) => t.id)).toEqual(['d1', 's1']);
    expect(notes.sheets).toBe('{"sheets":["sheet-1"]}');
    expect(Object.keys(notes.assets ?? {})).toEqual([GIF_ID]);
  });
});
