import { readFileSync } from 'node:fs';
import { describe, expect, test, vi } from 'vitest';

import { AssetStore, Document } from '../src/index.ts';
import { Canvas } from '../src/canvas.ts';
import { Sheets } from '../src/sheets.ts';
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

describe('Phase 3 Step 3: per-engine split WASM modules & asset stores', () => {
  test('each split WASM module (book, docs, sheets, canvas, slides) loads on its own', async () => {
    const others = ['book', 'docs', 'sheets', 'canvas', 'slides'] as const;
    // 1. wasm-book alone, from the bytes given.
    vi.resetModules();
    {
      const core = await import('../src/index.ts');
      const book = await import('../src/book.ts');
      expect(core.isLoaded('book')).toBe(false);
      await core.load({ engines: ['book'], wasm: { book: wasmBytes('book') } });
      expect(core.isLoaded('book')).toBe(true);
      for (const engine of others.filter((e) => e !== 'book'))
        expect(core.isLoaded(engine)).toBe(false);

      using model = book.Book.from({
        id: 'b1',
        name: 'Standalone Book',
        timezone: 'UTC',
        tabs: [{ id: 't1', kind: 'document', name: 'Doc' }],
      });
      expect(model.value.name).toBe('Standalone Book');
      const store = new core.AssetStore();
      expect(store.put(GIF_BYTES, 'gif')).toBe(GIF_SHA);
      expect(store.get(GIF_SHA)).toEqual(GIF_BYTES);
    }

    // 2. wasm-docs alone, from a compiled module.
    vi.resetModules();
    {
      const core = await import('../src/index.ts');
      await core.load({
        engines: ['docs'],
        wasm: { docs: new WebAssembly.Module(wasmBytes('docs')) },
      });
      expect(core.isLoaded('docs')).toBe(true);
      expect(core.isLoaded('book')).toBe(false);
      const assets = new core.AssetStore();
      using doc = core.Document.create({ assets });
      const id = assets.put(GIF_BYTES, 'gif');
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

    // 3–5. wasm-sheets, wasm-canvas and wasm-slides alone, each read from its file.
    for (const engine of ['sheets', 'canvas', 'slides'] as const) {
      vi.resetModules();
      const core = await import('../src/index.ts');
      await core.load({ engines: [engine] });
      expect(core.isLoaded(engine)).toBe(true);
      expect(core.isLoaded('book')).toBe(false);
      if (engine === 'sheets') {
        const sheets = await import('../src/sheets.ts');
        using wb = sheets.Sheets.create();
        const sheet = wb.sheets()[0]?.id ?? '';
        wb.apply({ type: 'setCell', sheet, row: 0, col: 0, input: '=2+2' });
        expect(wb.cell(sheet, 0, 0)?.value).toEqual({ type: 'number', value: 4 });
      } else if (engine === 'canvas') {
        const canvasModule = await import('../src/canvas.ts');
        using canvas = canvasModule.Canvas.create();
        expect(canvas.pages().length).toBe(1);
      } else {
        const slides = await import('../src/slides.ts');
        using deck = slides.Deck.create();
        expect(deck.summary().slides.length).toBe(1);
      }
      expect(new core.AssetStore().put(GIF_BYTES, 'gif')).toBe(GIF_SHA);
    }

    // Reset modules back so subsequent tests in this file use the shared setup state.
    vi.resetModules();
  });

  test('loading is once per engine, and an asset store refuses bytes before any engine', async () => {
    vi.resetModules();
    const core = await import('../src/index.ts');
    expect(() => new core.AssetStore().put(GIF_BYTES, 'gif')).toThrow(/load/);
    await Promise.all([core.load({ engines: ['docs'] }), core.load({ engines: ['docs'] })]);
    // Loaded already: the bytes given are not instantiated again.
    await core.load({ engines: ['docs'], wasm: { docs: new Uint8Array([0]) } });
    expect(core.isLoaded('docs')).toBe(true);
    vi.resetModules();
  });

  test("one workbook's asset store is shared by its Document, Sheets, Canvas and Deck", () => {
    const assets = new AssetStore();
    const png1 = freshPng();
    const png2 = freshPng();
    const id1 = assets.put(png1, 'png');
    const id2 = assets.put(png2, 'png');

    // Invalid format / bytes are refused via Rust validation.
    expect(() => assets.put(png1, 'gif')).toThrow();
    expect(assets.get(id1)).toEqual(png1);
    expect(assets.get(id2)).toEqual(png2);
    expect(assets.ids().toSorted()).toEqual([id1, id2].toSorted());

    // 1. Document uses the store's asset across separate WASM linear memory.
    using doc = Document.create({ assets });
    expect(doc.assetStore).toBe(assets);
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
    expect(assets.entries(doc.toJson())).toEqual([[id1, png1]]);

    // 2. Sheets (separate wasm-sheets memory) uses the same asset.
    using wb = Sheets.create({ assets });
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

    // 3. Canvas (separate wasm-canvas memory) resolves `{ asset: id1 }` from the store.
    using canvas = Canvas.create({ assets });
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

    // 4. Slides (separate wasm-slides memory) resolves `{ asset: id1 }` AND opens its file
    // without bytes from the store.
    using deck = Deck.create(undefined, { assets });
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
    const deckJsonNoBytes = deck.toJson();
    using deckReopened = Deck.fromJson(deckJsonNoBytes, undefined, { assets });
    expect(deckReopened.assetBytes('sa1')).toEqual(png1);

    // 5. Retaining & clearing, then the bytes kept again from `toJsonWithAssets()`.
    expect(assets.retain([id1])).toBe(1);
    expect(assets.get(id1)).toEqual(png1);
    expect(assets.get(id2)).toBeUndefined();
    expect(assets.clear()).toBe(1);
    expect(assets.get(id1)).toBeUndefined();

    using docHydrated = Document.fromJson(docWithAssets, { assets });
    expect(docHydrated.assetIds()).toEqual([id1]);
    expect(assets.get(id1)).toEqual(png1);
  });

  test("a workbook's asset bytes are not another's", () => {
    const one = new AssetStore();
    const other = new AssetStore();
    const png = freshPng();
    const id = one.put(png, 'png');
    using doc = Document.create({ assets: one });
    using alone = Document.create();
    expect(alone.assetStore).not.toBe(one);
    expect(other.has(id)).toBe(false);
    expect(alone.assetStore.has(id)).toBe(false);
    expect(doc.assetStore.has(id)).toBe(true);
  });

  test('app startup, resolver worker, and PWA config keep content engines lazy', () => {
    const mainSrc = readFileSync(
      new URL('../../../apps/web/src/start.tsx', import.meta.url),
      'utf8',
    );
    expect(mainSrc).toContain("load({ engines: ['book'] })");
    expect(mainSrc).not.toMatch(/load\((\{\s*\})?\)/);
    expect(mainSrc).not.toMatch(/'(docs|sheets|canvas|slides|io)'/);

    const resolverSrc = readFileSync(
      new URL('../../../apps/web/src/dataLinks/resolver.worker.ts', import.meta.url),
      'utf8',
    );
    expect(resolverSrc).not.toMatch(/\bload\((\{\s*\})?\)/);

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
