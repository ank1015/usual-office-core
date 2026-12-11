import { beforeAll, describe, expect, test } from 'vitest';
import { addAsset, assetBytes, clearPageAssets, Document, evictPageAssets } from '../src/index.ts';
import { Canvas } from '../src/canvas.ts';
import { unpackCheckpoint, unpackCheckpointBatch } from '../src/checkpoint.ts';
import { docToDocx, importDocxSnapshotWithAssets, importXlsxWithAssets } from '../src/io.ts';
import { loadCoreNode, loadServerNode } from '../src/node.ts';
import { formatNumber, Sheets, type NumberFormat } from '../src/sheets.ts';
import { Deck, type Font, type Measured } from '../src/slides.ts';
import { WorkbookRuntime } from '../src/server.ts';

beforeAll(() => {
  loadCoreNode();
  loadServerNode();
});

const AUTHOR = { id: 'u1', kind: 'person' as const, name: 'Ada' };
const CLOCK = { unixMs: 1_700_000_000_000, utcOffsetMinutes: 0 };

const BOOK_JSON = JSON.stringify({
  id: 'w-p3-1',
  name: 'Phase 3 Book',
  timezone: 'UTC',
  tabs: [
    { id: 'd1', kind: 'document', name: 'Spec' },
    { id: 's1', kind: 'sheet', name: 'Sheet1', part: 'sheet-1' },
    { id: 'c1', kind: 'canvas', name: 'Design' },
    { id: 'sl1', kind: 'slides', name: 'Deck' },
  ],
});

function fakeMeasure(text: string, font: Font): Measured {
  const clusters: [number, number][] = [];
  for (const ch of text) {
    clusters.push([ch.length, font.size * 0.55 + font.spacing]);
  }
  return { clusters, ascent: font.size * 0.8, descent: font.size * 0.2 };
}

describe('Phase 3 Step 1 — WorkbookRuntime & Multi-Engine Boundary', () => {
  test('applyChangeJson embeds non-double-escaped reverse, supports noReverse, and batches replay', () => {
    using rt = WorkbookRuntime.fromBookJson(BOOK_JSON);
    rt.mountNew('document', 'd1');
    rt.mountNew('sheets');
    rt.mountNew('canvas', 'c1');
    rt.mountNew('slides', 'sl1');

    // Initial dirty flush persists book + all 4 engines, then subsequent flush is completely empty.
    const initial = rt.checkpointAllDirty();
    expect(initial.map((d) => d.target).toSorted()).toEqual(['book', 'c1', 'd1', 'sheets', 'sl1']);
    expect(rt.checkpointAllDirty()).toEqual([]);
    expect(unpackCheckpointBatch(rt.checkpointAllDirtyPacked())).toEqual([]);

    // 1. applyChangeJson embeds `reverse` directly as a structured object (no `\"` double-escaping).
    const change1 = JSON.stringify({
      id: 'chg-embed',
      author: AUTHOR,
      time: CLOCK,
      parts: [
        {
          kind: 'document',
          tab: 'd1',
          ops: [{ type: 'insertText', paragraph: 'p1', at: 0, text: 'Hello "quoted" world' }],
        },
      ],
    });
    const applied1 = rt.applyChangeJson(change1);
    expect(applied1.reverseId).toBe('chg-embed:undo');
    expect(applied1.touched).toEqual(['d1']);
    expect(applied1.reverse).toBeDefined();
    expect((applied1.reverse as { id?: string }).id).toBe('chg-embed:undo');

    // Only dirty tab (`d1`) is returned by checkpointAllDirty / checkpointAllDirtyPacked.
    const dirty1 = unpackCheckpointBatch(rt.checkpointAllDirtyPacked());
    expect(dirty1.map((d) => d.target)).toEqual(['d1']);
    expect(rt.checkpointAllDirty()).toEqual([]);

    // 2. `noReverse: true` omits `reverse` from wire response.
    const change2 = JSON.stringify({
      id: 'chg-norev',
      author: AUTHOR,
      time: CLOCK,
      parts: [
        {
          kind: 'sheets',
          ops: [{ type: 'setCell', sheet: 'sheet-1', row: 0, col: 0, input: '42' }],
        },
      ],
    });
    const applied2 = rt.applyChangeJson(change2, { noReverse: true });
    expect(applied2.reverseId).toBe('chg-norev:undo');
    expect(applied2.reverse).toBeUndefined();
    expect(applied2.touched).toEqual(['sheets']);

    // Single-call checkpointDirtyPacked roundtrips cleanly.
    const packedSheets = rt.checkpointDirtyPacked('sheets');
    const unpackedSheets = unpackCheckpoint(packedSheets);
    expect(unpackedSheets.dirty.size).toBeGreaterThan(0);
    expect(rt.checkpointAllDirty()).toEqual([]);

    // 3. applyChangesBatchJson replays N accepted changes in 1 WASM crossing.
    const batch = JSON.stringify([
      {
        id: 'b-1',
        author: AUTHOR,
        time: CLOCK,
        parts: [
          {
            kind: 'sheets',
            ops: [{ type: 'setCell', sheet: 'sheet-1', row: 0, col: 1, input: '=A1*10' }],
          },
        ],
      },
      {
        id: 'b-2',
        author: AUTHOR,
        time: CLOCK,
        parts: [
          {
            kind: 'document',
            tab: 'd1',
            ops: [{ type: 'insertText', paragraph: 'p1', at: 0, text: 'Prefix: ' }],
          },
        ],
      },
    ]);
    const res = rt.applyChangesBatchJson(batch, { accepted: true });
    expect(res).toEqual({ applied: 2, touched: ['sheets', 'd1'] });

    const dirtyBatch = rt.checkpointAllDirty();
    expect(dirtyBatch.map((d) => d.target).toSorted()).toEqual(['d1', 'sheets']);
  });
});

describe('Phase 3 Step 1 — Slides Boundary Overhaul', () => {
  test('surgical reverse size, persistent text::Cache + clearMeasureCache, nextId, cached summary/sections', () => {
    using deck = Deck.create('widescreen');
    const summary1 = deck.summary();
    const summary2 = deck.summary();
    expect(summary2).toBe(summary1); // Revision-cached identical reference!

    const sections1 = deck.sections();
    const sections2 = deck.sections();
    expect(sections2).toBe(sections1); // Revision-cached identical reference!

    const firstSlide = summary1.slides[0];
    if (!firstSlide) throw new Error('expected first slide');
    const slideId = firstSlide.id;
    expect(deck.nextId('s')).toBe('s2');
    expect(deck.nextId(`${slideId}-`)).toMatch(new RegExp(`^${slideId}-\\d+$`));

    // Add 25 shapes to the slide.
    const addOps = Array.from({ length: 25 }, (_, i) => ({
      type: 'addShape' as const,
      id: `sh-${i + 1}`,
      on: slideId,
      kind: 'shape',
      geometry: 'rect',
      x: (i % 5) * 140,
      y: Math.floor(i / 5) * 80,
      width: 120,
      height: 60,
      text: `Box ${i + 1} content`,
    }));
    deck.apply(addOps, { author: AUTHOR, at: CLOCK.unixMs });
    expect(deck.summary()).not.toBe(summary1); // Invalidated after apply!

    const fullDeckJsonLen = deck.toJson({ assetData: false }).length;

    // 1. Surgical text reverse must be tiny (< 1 KB vs multi-KB slide) and undo cleanly.
    const textApplied = deck.apply(
      { type: 'insertText', target: 'sh-5', at: 0, text: '!' },
      { author: AUTHOR, at: CLOCK.unixMs + 1 },
    );
    const textReverseBytes = JSON.stringify(textApplied.reverse).length;
    expect(textReverseBytes).toBeLessThan(1500);
    expect(textReverseBytes * 10).toBeLessThan(fullDeckJsonLen);
    expect(deck.plainText('sh-5')).toBe('!Box 5 content');

    deck.apply(textApplied.reverse, { author: AUTHOR, at: CLOCK.unixMs + 2 });
    expect(deck.plainText('sh-5')).toBe('Box 5 content');

    // 2. Persistent text::Cache across displayList calls + scalar JsMeasurer + clearMeasureCache.
    let measureCalls = 0;
    const countingMeasurer = (text: string, font: Font): Measured => {
      measureCalls += 1;
      return fakeMeasure(text, font);
    };

    deck.displayList(slideId, countingMeasurer);
    const initialCalls = measureCalls;
    expect(initialCalls).toBeGreaterThanOrEqual(25);

    measureCalls = 0;
    deck.displayList(slideId, countingMeasurer);
    expect(measureCalls).toBe(0); // 100% cache hit!

    // Edit 1 shape -> only ~1 run re-measured!
    deck.apply(
      { type: 'insertText', target: 'sh-3', at: 0, text: 'Updated ' },
      { author: AUTHOR, at: CLOCK.unixMs + 3 },
    );
    measureCalls = 0;
    deck.displayList(slideId, countingMeasurer);
    expect(measureCalls).toBeGreaterThanOrEqual(1);
    expect(measureCalls).toBeLessThanOrEqual(2);

    // clearMeasureCache() forces full re-measure (e.g. when web fonts load).
    deck.clearMeasureCache();
    measureCalls = 0;
    deck.displayList(slideId, countingMeasurer);
    expect(measureCalls).toBeGreaterThanOrEqual(25);
  });
});

describe('Phase 3 Step 1 — Sheets Boundary Overhaul', () => {
  test('applySetCellSummarized, conditionalFormats.shown, SheetInfo flags, formatNumber WeakMap cache', () => {
    using wb = Sheets.create();

    // Empty-feature flags start false on a fresh sheet.
    const emptyInfo = wb.sheets()[0];
    expect(emptyInfo?.hasValidations).toBe(false);
    expect(emptyInfo?.hasTables).toBe(false);
    expect(emptyInfo?.hasConditionalRules).toBe(false);
    expect(emptyInfo?.hasSpills).toBe(false);

    // 1. Zero-JSON applySetCellSummarized returns reverse, changed, summary, previousChange.
    const r1 = wb.applySetCellSummarized('sheet-1', 0, 0, '1234.5', false, CLOCK, 'chg-1');
    expect(r1.previousChange).toBeUndefined();
    expect(r1.reverse.length).toBeGreaterThan(0);
    expect(r1.summary.items.length).toBeGreaterThan(0);

    const r2 = wb.applySetCellSummarized('sheet-1', 0, 1, '=A1*2', false, CLOCK, 'chg-2');
    expect(r2.previousChange).toBe('chg-1');
    expect(wb.cell('sheet-1', 0, 1)?.display).toBe('2469');

    // 2. Conditional rule with numberFormat pre-computes `shown` in conditionalFormats()!
    wb.apply(
      {
        type: 'setConditionalRule',
        sheet: 'sheet-1',
        rule: {
          id: 'cf-1',
          ranges: [{ startRow: 0, startCol: 0, endRow: 0, endCol: 1 }],
          effect: {
            type: 'cellValue',
            operator: 'greater',
            formulas: ['=100'],
            format: {
              numberFormat: { kind: 'currency', pattern: '$#,##0.00' },
            },
          },
        },
      },
      CLOCK,
    );
    expect(wb.sheets()[0]?.hasConditionalRules).toBe(true);

    const cfs = wb.conditionalFormats('sheet-1', {
      startRow: 0,
      startCol: 0,
      endRow: 0,
      endCol: 1,
    });
    expect(cfs.length).toBe(2);
    expect(cfs[0]?.shown).toBe('$1,234.50');
    expect(cfs[1]?.shown).toBe('$2,469.00');

    // 3. Spills flag flips true when an array formula spills.
    wb.apply({ type: 'setCell', sheet: 'sheet-1', row: 2, col: 0, input: '=SEQUENCE(3,1)' }, CLOCK);
    expect(wb.sheets()[0]?.hasSpills).toBe(true);

    // 4. formatNumber WeakMap cache returns identical Shown object.
    const fmt: NumberFormat = { kind: 'currency', pattern: '$#,##0.00' };
    const s1 = formatNumber(9876.5, fmt);
    const s2 = formatNumber(9876.5, fmt);
    expect(s1).toBe(s2);
    expect(s1.text).toBe('$9,876.50');
  });
});

describe('Phase 3 Step 1 — Canvas, Docs, Shared Assets & Standalone I/O', () => {
  test('Canvas narrow FrameHtml EditorDelta omits untouched components/links/anchors and exposes loadingAssets', () => {
    using canvas = Canvas.create();
    const cx = { author: AUTHOR, at: CLOCK.unixMs };
    canvas.apply(
      [
        {
          type: 'addFrame',
          id: 'f1',
          page: 'p1',
          name: 'Main',
          x: 0,
          y: 0,
          width: 400,
          height: 300,
          html: '<div>Hello</div><div>Anchored</div>',
        },
        {
          type: 'createComponent',
          id: 'comp-1',
          name: 'Button',
          from: { html: '<button>Click</button>', frame: 'f-comp', page: 'p-comp' },
        },
      ],
      cx,
    );
    const divs = canvas.select('f1', 'div');
    const e1 = divs.elements[0];
    const e2 = divs.elements[1];
    if (!e1 || !e2) throw new Error('expected two divs');
    canvas.apply(
      {
        type: 'addAnchor',
        id: 'anc-1',
        name: 'Target',
        frame: 'f1',
        element: e2,
      },
      cx,
    );

    const snap = canvas.editorSnapshot();
    expect(snap.loadingAssets).toEqual([]);
    expect(snap.components.length).toBe(1);
    expect(snap.anchors.length).toBe(1);

    // Unrelated text edit in f1 must NOT re-serialize components, links, or anchors!
    canvas.apply({ type: 'setText', frame: 'f1', element: e1, index: 0, text: 'Updated' }, cx);
    const narrowDelta = canvas.consumeEditorDelta();
    expect(narrowDelta).toBeDefined();
    expect(narrowDelta?.framesPatch?.length).toBe(1);
    expect(narrowDelta?.components).toBeUndefined();
    expect(narrowDelta?.deletedComponents).toBeUndefined();
    expect(narrowDelta?.links).toBeUndefined();
    expect(narrowDelta?.anchors).toBeUndefined();

    // Explicit anchor removal DOES emit updated anchors, while untouched components stay omitted.
    canvas.apply({ type: 'removeAnchor', anchor: 'anc-1' }, cx);
    const afterRemove = canvas.consumeEditorDelta();
    expect(afterRemove?.anchors).toEqual([]);
    expect(afterRemove?.components).toBeUndefined();
  });

  test('Docs cached docTableStyles/docStyles, binary workerSnapshot, page asset eviction, standalone wasm-io', () => {
    using doc = Document.create();
    doc.openEditorView();
    const ts1 = doc.docTableStyles();
    const ts2 = doc.docTableStyles();
    expect(ts2).toBe(ts1); // Cached at module level!

    const ds1 = doc.docStyles();
    const ds2 = doc.docStyles();
    expect(ds2).toBe(ds1); // Cached on Document!

    // Text edit keeps styles reference unchanged -> docStyles stays cached!
    doc.apply({ type: 'insertText', paragraph: 'p1', at: 0, text: 'Hello binary snapshot' });
    expect(doc.docStyles()).toBe(ds1);

    // workerSnapshot returns compact binary checkpoint (no pendingJson) + exports via standalone docToDocx.
    const snap = doc.workerSnapshot();
    expect(snap.checkpoint).toBeInstanceOf(Uint8Array);
    expect(snap.checkpoint.slice(0, 4)).toEqual(new Uint8Array([0x55, 0x4f, 0x43, 0x4b]));
    const docxBytes = docToDocx(snap.checkpoint, snap.assets, 'Phase3');
    expect(docxBytes[0]).toBe(0x50);
    expect(docxBytes[1]).toBe(0x4b);

    // Standalone direct-asset-returning import helpers work without touching page asset store.
    clearPageAssets();
    const importedDocx = importDocxSnapshotWithAssets(docxBytes);
    expect(importedDocx.content).toContain('Hello binary snapshot');
    expect(typeof importedDocx.assets).toBe('object');

    using wb = Sheets.create();
    wb.apply({ type: 'setCell', sheet: 'sheet-1', row: 0, col: 0, input: '777' }, CLOCK);
    const { bytes: xlsxBytes } = wb.toXlsx();
    const importedXlsx = importXlsxWithAssets(xlsxBytes);
    expect(importedXlsx.content).toContain('777');
    expect(typeof importedXlsx.assets).toBe('object');

    // Page asset eviction & clearPageAssets.
    const a1 = addAsset(new Uint8Array([1, 2, 3, 4]));
    const a2 = addAsset(new Uint8Array([5, 6, 7, 8]));
    expect(assetBytes(a1)).toEqual(new Uint8Array([1, 2, 3, 4]));
    expect(evictPageAssets([a1])).toBe(1);
    expect(assetBytes(a1)).toEqual(new Uint8Array([1, 2, 3, 4]));
    expect(assetBytes(a2)).toBeUndefined();
    expect(clearPageAssets()).toBe(1);
    expect(assetBytes(a1)).toBeUndefined();
  });
});
