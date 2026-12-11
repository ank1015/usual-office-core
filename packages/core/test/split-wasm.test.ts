import { readFileSync } from 'node:fs';
import { describe, expect, test, vi } from 'vitest';

import {
  addAsset,
  assetBytes,
  clearPageAssets,
  Document,
  evictPageAssets,
  pageAssets,
} from '../src/index.ts';
import { Canvas } from '../src/canvas.ts';
import { Workbook } from '../src/sheets.ts';
import { Deck } from '../src/slides.ts';

const GIF_BASE64 = 'R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
const GIF_BYTES = Uint8Array.from(atob(GIF_BASE64), (c) => c.charCodeAt(0));
const GIF_SHA = 'ef1955ae757c8b966c83248350331bd3a30f658ced11f387f8ebf05ab3368629';

function freshPng(): Uint8Array {
  const bytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 0, 0, 0, 0, 0]);
  crypto.getRandomValues(bytes.subarray(8));
  return bytes;
}

const wasmBytes = (slug: string) =>
  readFileSync(new URL(`../wasm-${slug}/usual_wasm_${slug}_bg.wasm`, import.meta.url));

describe('Phase 3 Step 3: per-engine split WASM modules & JS asset registry', () => {
  test('each split WASM module (book, docs, sheets, canvas, slides) initializes independently', async () => {
    // 1. wasm-book alone
    vi.resetModules();
    {
      const book = await import('../src/book.ts');
      const docs = await import('../src/index.ts');
      const sheets = await import('../src/sheets.ts');
      const canvas = await import('../src/canvas.ts');
      const slides = await import('../src/slides.ts');
      expect(book.isBookLoaded()).toBe(false);
      book.loadBookSync(wasmBytes('book'));
      expect(book.isBookLoaded()).toBe(true);
      expect(docs.isDocsLoaded()).toBe(false);
      expect(sheets.isSheetsLoaded()).toBe(false);
      expect(canvas.isCanvasLoaded()).toBe(false);
      expect(slides.isSlidesLoaded()).toBe(false);

      using model = book.Book.from({
        id: 'b1',
        name: 'Standalone Book',
        timezone: 'UTC',
        tabs: [{ id: 't1', kind: 'document', name: 'Doc' }],
      });
      expect(model.value.name).toBe('Standalone Book');
      expect(docs.addAsset(GIF_BYTES, 'gif')).toBe(GIF_SHA);
      expect(docs.assetBytes(GIF_SHA)).toEqual(GIF_BYTES);
    }

    // 2. wasm-docs alone
    vi.resetModules();
    {
      const book = await import('../src/book.ts');
      const docs = await import('../src/index.ts');
      docs.loadDocsSync(wasmBytes('docs'));
      expect(docs.isDocsLoaded()).toBe(true);
      expect(book.isBookLoaded()).toBe(false);
      using doc = docs.Document.create();
      const id = docs.addAsset(GIF_BYTES, 'gif');
      expect(id).toBe(GIF_SHA);
      doc.apply({ type: 'setDoc', paragraphs: [{ id: 'p1', style: 'Normal', runs: [] }] });
      doc.apply({
        type: 'insertText',
        paragraph: 'p1',
        at: 0,
        text: '\uFFFC',
        marks: { object: { kind: 'picture', format: 'gif', asset: id, width: 10, height: 10 } },
      });
      expect(doc.assetIds()).toEqual([GIF_SHA]);
    }

    // 3. wasm-sheets alone
    vi.resetModules();
    {
      const book = await import('../src/book.ts');
      const sheets = await import('../src/sheets.ts');
      const assets = await import('../src/assets.ts');
      sheets.loadSheetsSync(wasmBytes('sheets'));
      expect(sheets.isSheetsLoaded()).toBe(true);
      expect(book.isBookLoaded()).toBe(false);
      using wb = sheets.Workbook.create();
      const sheet = wb.sheets()[0]?.id ?? '';
      wb.apply({ type: 'setCell', sheet, row: 0, col: 0, input: '=2+2' });
      expect(wb.cell(sheet, 0, 0)?.value).toEqual({ type: 'number', value: 4 });
      expect(assets.addAsset(GIF_BYTES, 'gif')).toBe(GIF_SHA);
    }

    // 4. wasm-canvas alone
    vi.resetModules();
    {
      const book = await import('../src/book.ts');
      const canvasMod = await import('../src/canvas.ts');
      const assets = await import('../src/assets.ts');
      canvasMod.loadCanvasSync(wasmBytes('canvas'));
      expect(canvasMod.isCanvasLoaded()).toBe(true);
      expect(book.isBookLoaded()).toBe(false);
      using canvas = canvasMod.Canvas.create();
      expect(canvas.pages().length).toBe(1);
      expect(assets.addAsset(GIF_BYTES, 'gif')).toBe(GIF_SHA);
    }

    // 5. wasm-slides alone
    vi.resetModules();
    {
      const book = await import('../src/book.ts');
      const slides = await import('../src/slides.ts');
      const assets = await import('../src/assets.ts');
      slides.loadSlidesSync(wasmBytes('slides'));
      expect(slides.isSlidesLoaded()).toBe(true);
      expect(book.isBookLoaded()).toBe(false);
      using deck = slides.Deck.create();
      expect(deck.summary().slides.length).toBe(1);
      expect(assets.addAsset(GIF_BYTES, 'gif')).toBe(GIF_SHA);
    }

    // Reset modules back so subsequent tests in this file use the shared setup state.
    vi.resetModules();
  });

  test('JS asset registry shares assets across Document, Workbook, Canvas, and Slides with eviction', () => {
    clearPageAssets();
    const png1 = freshPng();
    const png2 = freshPng();
    const id1 = addAsset(png1, 'png');
    const id2 = addAsset(png2, 'png');

    // Invalid format / bytes are refused via Rust validation.
    expect(() => addAsset(png1, 'gif')).toThrow();
    expect(assetBytes(id1)).toEqual(png1);
    expect(assetBytes(id2)).toEqual(png2);

    // 1. Document uses JS-registered asset across separate WASM linear memory.
    using doc = Document.create();
    doc.apply({ type: 'setDoc', paragraphs: [{ id: 'p1', style: 'Normal', runs: [] }] });
    doc.apply({
      type: 'insertText',
      paragraph: 'p1',
      at: 0,
      text: '\uFFFC',
      marks: { object: { kind: 'picture', format: 'png', asset: id1, width: 16, height: 16 } },
    });
    expect(doc.assetIds()).toEqual([id1]);
    const docWithAssets = doc.toJsonWithAssets();
    expect(pageAssets(doc.toJson())).toEqual([[id1, png1]]);

    // 2. Workbook (separate wasm-sheets memory) uses the exact same JS-registered asset.
    using wb = Workbook.create();
    const sheet = wb.sheets()[0]?.id ?? '';
    wb.apply({
      type: 'setDrawing',
      sheet,
      drawing: {
        id: 'pic1',
        placement: { type: 'inCell', cell: { row: 0, col: 0 } },
        content: { type: 'picture', format: 'png', asset: id1 },
      },
    });
    expect(wb.assetIds()).toEqual([id1]);

    // 3. Canvas (separate wasm-canvas memory) resolves `{ asset: id1 }` from JS registry.
    using canvas = Canvas.create();
    canvas.apply(
      {
        type: 'addAsset',
        id: 'a1',
        name: 'shared.png',
        mime: 'image/png',
        bytes: { asset: id1 } as unknown as Uint8Array,
      },
      { author: { id: 'u1', kind: 'person', name: 'Test' }, at: 1 },
    );
    expect(canvas.assetBytes('a1')).toEqual(png1);

    // 4. Slides (separate wasm-slides memory) resolves `{ asset: id1 }` AND hydrates `fromJson`.
    using deck = Deck.create();
    deck.apply(
      {
        type: 'addAsset',
        id: 'sa1',
        mime: 'image/png',
        bytes: { asset: id1 },
      },
      { author: { id: 'u1', kind: 'person', name: 'Test' }, at: 1 },
    );
    expect(deck.assetBytes('sa1')).toEqual(png1);
    const deckJsonNoBytes = deck.toJson({ assetData: false });
    using deckReopened = Deck.fromJson(deckJsonNoBytes);
    expect(deckReopened.assetBytes('sa1')).toEqual(png1);

    // 5. Eviction & clearing + mirroring back from `toJsonWithAssets()`.
    expect(evictPageAssets([id1])).toBe(1);
    expect(assetBytes(id1)).toEqual(png1);
    expect(assetBytes(id2)).toBeUndefined();
    expect(clearPageAssets()).toBe(1);
    expect(assetBytes(id1)).toBeUndefined();

    using docHydrated = Document.fromJson(docWithAssets);
    expect(docHydrated.assetIds()).toEqual([id1]);
    expect(assetBytes(id1)).toEqual(png1);
  });

  test('app startup, resolver worker, and PWA config keep content engines lazy', () => {
    const mainSrc = readFileSync(
      new URL('../../../apps/web/src/main.tsx', import.meta.url),
      'utf8',
    );
    expect(mainSrc).toContain('loadBook');
    expect(mainSrc).not.toContain('loadCore');
    expect(mainSrc).not.toContain('loadDocs');
    expect(mainSrc).not.toContain('loadSheets');

    const resolverSrc = readFileSync(
      new URL('../../../apps/web/src/dataLinks/resolver.worker.ts', import.meta.url),
      'utf8',
    );
    expect(resolverSrc).not.toContain('loadCore');

    const viteSrc = readFileSync(
      new URL('../../../apps/web/vite.config.ts', import.meta.url),
      'utf8',
    );
    for (const slug of ['docs', 'sheets', 'canvas', 'slides', 'io']) {
      expect(viteSrc).toContain(`usual_wasm_${slug}_bg`);
    }
    expect(viteSrc).not.toContain('usual_wasm_book_bg');
  });
});
