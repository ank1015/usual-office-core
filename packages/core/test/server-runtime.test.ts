import { beforeAll, describe, expect, test } from 'vitest';
import { Document, isIoLoaded } from '../src/index.ts';
import { Canvas } from '../src/canvas.ts';
import { loadServerNode } from '../src/node.ts';
import { Sheets } from '../src/sheets.ts';
import { Deck } from '../src/slides.ts';
import { WorkbookRuntime, type CheckpointDelta } from '../src/server.ts';

beforeAll(() => {
  loadServerNode();
});

const BOOK_JSON = JSON.stringify({
  id: 'w-do-1',
  name: 'DO Workbook',
  timezone: 'UTC',
  tabs: [
    { id: 'd1', kind: 'document', name: 'Spec' },
    { id: 's1', kind: 'sheet', name: 'Sheet1', part: 'sheet-1' },
    { id: 'c1', kind: 'canvas', name: 'Design' },
    { id: 'sl1', kind: 'slides', name: 'Deck' },
  ],
});

function applyDeltaToStore(
  manifests: Map<string, Uint8Array>,
  chunks: Map<string, Map<string, Uint8Array>>,
  target: string,
  delta: CheckpointDelta,
) {
  manifests.set(target, delta.manifest);
  let table = chunks.get(target);
  if (!table) {
    table = new Map();
    chunks.set(target, table);
  }
  for (const key of delta.deleted) table.delete(key);
  for (const [key, bytes] of delta.dirty) table.set(key, bytes);
}

function must<T>(value: T | undefined, label: string): T {
  if (value === undefined) throw new Error(`missing ${label}`);
  return value;
}

describe('WorkbookRuntime (usual-wasm-server) + chunked binary checkpoints', () => {
  test('cold start -> multi-engine applyChangeJson -> dirty chunk save -> eviction -> reload', () => {
    const manifests = new Map<string, Uint8Array>();
    const chunks = new Map<string, Map<string, Uint8Array>>();

    let firstSlideId: string;
    {
      using deck = Deck.create('widescreen');
      firstSlideId = must(deck.summary().slides[0]?.id, 'first slide id');
    }

    let expectedBookJson: string;
    let expectedFull: Record<string, CheckpointDelta>;
    {
      using rt = WorkbookRuntime.fromBookJson(BOOK_JSON);
      rt.mountNew('document', 'd1');
      rt.mountNew('sheets');
      rt.mountNew('canvas', 'c1');
      rt.mountNew('slides', 'sl1');
      expect(rt.mountedTabs().toSorted()).toEqual(['book', 'c1', 'd1', 'sheets', 'sl1']);

      // Explicit evictable asset store.
      const usedAsset = rt.addAsset(new Uint8Array([1, 2, 3, 4]));
      const unusedAsset = rt.addAsset(new Uint8Array([9, 9, 9]));
      expect(rt.totalAssetBytes()).toBe(7);
      expect(rt.assetBytes(usedAsset)).toEqual(new Uint8Array([1, 2, 3, 4]));
      expect(rt.evictUnusedAssets()).toBe(2);
      expect(rt.totalAssetBytes()).toBe(0);
      expect(rt.assetBytes(unusedAsset)).toBeUndefined();

      // Atomic multi-engine change across book + all 4 engines.
      const change1 = JSON.stringify({
        id: 'chg-1',
        author: { id: 'u1', kind: 'person', name: 'Ada' },
        time: { unixMs: 1_700_000_000_000, utcOffsetMinutes: 0 },
        parts: [
          { kind: 'book', ops: [{ type: 'renameBook', name: 'Cloudflare DO Book' }] },
          {
            kind: 'document',
            tab: 'd1',
            ops: [{ type: 'insertText', paragraph: 'p1', at: 0, text: 'Hello DO' }],
          },
          {
            kind: 'sheets',
            ops: [
              { type: 'setCell', sheet: 'sheet-1', row: 0, col: 0, input: '123' },
              { type: 'setCell', sheet: 'sheet-1', row: 0, col: 1, input: '=A1*2' },
              { type: 'setCell', sheet: 'sheet-1', row: 200, col: 0, input: '500' },
            ],
          },
          {
            kind: 'canvas',
            tab: 'c1',
            ops: [
              {
                type: 'addFrame',
                id: 'f1',
                page: 'p1',
                name: 'Hero',
                x: 0,
                y: 0,
                width: 800,
                height: 600,
                html: '<div>Card</div>',
              },
            ],
          },
          {
            kind: 'slides',
            tab: 'sl1',
            ops: [{ type: 'updateSlide', slide: firstSlideId, set: { hidden: true } }],
          },
        ],
      });

      const applied1 = rt.applyChangeJson(change1);
      expect(applied1.reverseId).toBe('chg-1:undo');
      expect(applied1.touched).toEqual(['book', 'd1', 'sheets', 'c1', 'sl1']);

      // Persist all dirty chunks to simulated DO SQLite/KV store.
      for (const delta of rt.checkpointAllDirty()) {
        applyDeltaToStore(manifests, chunks, delta.target, delta);
      }

      // Edit 1 cell in row 200 (block 3): must dirty ONLY 1 RowBlock chunk (`s:sheet-1:b:3`).
      const change2 = JSON.stringify({
        id: 'chg-2',
        author: { id: 'u1', kind: 'person', name: 'Ada' },
        time: { unixMs: 1_700_000_001_000, utcOffsetMinutes: 0 },
        parts: [
          {
            kind: 'sheets',
            ops: [{ type: 'setCell', sheet: 'sheet-1', row: 200, col: 0, input: '999' }],
          },
        ],
      });
      const applied2 = rt.applyChangeJson(change2);
      expect(applied2.touched).toEqual(['sheets']);

      const sheetsDelta = rt.checkpointDirty('sheets');
      expect([...sheetsDelta.dirty.keys()]).toEqual(['s:sheet-1:b:3']);
      expect(sheetsDelta.deleted).toEqual([]);
      applyDeltaToStore(manifests, chunks, 'sheets', sheetsDelta);

      // Evict a tab and verify unmount + evictUnlistedTabs.
      rt.mountNew('document', 'orphan-tab');
      expect(rt.evictUnlistedTabs()).toBe(1);
      expect(rt.isMounted('orphan-tab')).toBe(false);

      expectedBookJson = rt.bookJson();
      expectedFull = {
        d1: rt.checkpointFull('d1'),
        sheets: rt.checkpointFull('sheets'),
        c1: rt.checkpointFull('c1'),
        sl1: rt.checkpointFull('sl1'),
      };

      expect(rt.unmountTab('d1')).toBe(true);
      expect(rt.isMounted('d1')).toBe(false);
    }

    // Cold-boot a brand new WorkbookRuntime strictly from the binary chunk store!
    using cold = WorkbookRuntime.fromBookCheckpoint(must(manifests.get('book'), 'book manifest'));
    cold.mountCheckpoint(
      'document',
      'd1',
      must(manifests.get('d1'), 'd1 manifest'),
      must(chunks.get('d1'), 'd1 chunks'),
    );
    cold.mountCheckpoint(
      'sheets',
      undefined,
      must(manifests.get('sheets'), 'sheets manifest'),
      must(chunks.get('sheets'), 'sheets chunks'),
    );
    cold.mountCheckpoint(
      'canvas',
      'c1',
      must(manifests.get('c1'), 'c1 manifest'),
      must(chunks.get('c1'), 'c1 chunks'),
    );
    cold.mountCheckpoint(
      'slides',
      'sl1',
      must(manifests.get('sl1'), 'sl1 manifest'),
      must(chunks.get('sl1'), 'sl1 chunks'),
    );

    expect(cold.bookJson()).toBe(expectedBookJson);
    expect(cold.checkpointFull('d1')).toEqual(expectedFull.d1);
    expect(cold.checkpointFull('sheets')).toEqual(expectedFull.sheets);
    expect(cold.checkpointFull('c1')).toEqual(expectedFull.c1);
    expect(cold.checkpointFull('sl1')).toEqual(expectedFull.sl1);

    // Cross-WASM binary checkpoint interop: open WorkbookRuntime's chunks in browser WASM!
    {
      using doc = Document.fromCheckpoint(
        must(manifests.get('d1'), 'd1 manifest'),
        must(chunks.get('d1'), 'd1 chunks'),
      );
      expect(doc.toJson()).toContain('Hello DO');

      using wb = Sheets.fromCheckpoint(
        must(manifests.get('sheets'), 'sheets manifest'),
        must(chunks.get('sheets'), 'sheets chunks'),
      );
      expect(wb.cell('sheet-1', 0, 1)?.display).toBe('246');
      expect(wb.cell('sheet-1', 200, 0)?.display).toBe('999');

      using canvas = Canvas.fromCheckpoint(
        must(manifests.get('c1'), 'c1 manifest'),
        must(chunks.get('c1'), 'c1 chunks'),
      );
      expect(canvas.toJson({ assetData: false })).toContain('Hero');

      using deck = Deck.fromCheckpoint(
        must(manifests.get('sl1'), 'sl1 manifest'),
        must(chunks.get('sl1'), 'sl1 chunks'),
      );
      expect(deck.summary().slides[0]?.hidden).toBe(true);
    }
  });

  test('browser engines (usual-wasm) binary checkpoints + lazy Office I/O (usual-wasm-io) handoff', () => {
    expect(isIoLoaded()).toBe(true);

    // Document checkpoint + .docx handoff.
    {
      using doc = Document.create();
      doc.apply({ type: 'insertText', paragraph: 'p1', at: 0, text: 'Checkpoint docx test' });
      const delta = doc.checkpointDirty();
      using restored = Document.fromCheckpoint(delta.manifest, delta.dirty);
      expect(restored.toJson()).toBe(doc.toJson());
      const docxBytes = restored.docx('Test');
      expect(docxBytes[0]).toBe(0x50); // 'P'
      expect(docxBytes[1]).toBe(0x4b); // 'K'
    }

    // Workbook checkpoint + .xlsx handoff.
    {
      using wb = Sheets.create();
      wb.apply([
        { type: 'setCell', sheet: 'sheet-1', row: 0, col: 0, input: '42' },
        { type: 'setCell', sheet: 'sheet-1', row: 0, col: 1, input: '=A1*3' },
      ]);
      const delta = wb.checkpointDirty();
      using restored = Sheets.fromCheckpoint(delta.manifest, delta.dirty);
      expect(restored.toJson()).toBe(wb.toJson());
      const { bytes } = restored.toXlsx();
      const reopened = Sheets.readXlsx(bytes);
      using wb2 = Sheets.fromJson(reopened.content);
      expect(wb2.cell('sheet-1', 0, 1)?.display).toBe('126');
    }

    // Canvas checkpoint + lazy parse preservation.
    {
      using canvas = Canvas.create();
      canvas.apply(
        {
          type: 'addFrame',
          id: 'f1',
          page: 'p1',
          name: 'Main',
          x: 0,
          y: 0,
          width: 400,
          height: 300,
          html: '<p>Hello</p>',
        },
        { author: { id: 'u1', kind: 'person', name: 'Ada' }, at: 1_700_000_000_000 },
      );
      const delta = canvas.checkpointDirty();
      using restored = Canvas.fromCheckpoint(delta.manifest, delta.dirty);
      expect(restored.toJson({ assetData: false })).toBe(canvas.toJson({ assetData: false }));
    }

    // Slides checkpoint + .pptx handoff.
    {
      using deck = Deck.create('widescreen');
      const delta = deck.checkpointDirty();
      using restored = Deck.fromCheckpoint(delta.manifest, delta.dirty);
      expect(restored.toJson({ assetData: false })).toBe(deck.toJson({ assetData: false }));
      const pptxBytes = restored.toPptx();
      using reopened = Deck.fromPptx(pptxBytes);
      expect(reopened.summary().slideCount).toBe(deck.summary().slideCount);
    }
  });
});
