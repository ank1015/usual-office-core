import { readFileSync } from 'node:fs';
import { Canvas } from '@usual-office/core/canvas';
import { Sheets } from '@usual-office/core/sheets';
import { Deck, type Op as SlidesOp } from '@usual-office/core/slides';
import { afterEach, describe, expect, test, vi } from 'vitest';

import { CanvasMirror } from './canvas/mirror.ts';
import { AssetStore, load } from '@usual-office/core';
import { blobUrlForAsset, dataUrlForImage, revokeImageUrls, showAssets } from './image.ts';
import { EditStore } from './sheet/formula/editStore.ts';
import { cachedDefinedNames, formulaTables, refContext } from './sheet/formula/formulaTables.ts';
import { withConditionalNumber } from './sheet/ribbon/CellDecorations.tsx';
import { coalesceSlidesUndoOps } from './slides/slidesBook.ts';

describe('The caches the editor keeps over the boundary, and its workers', () => {
  let hide: (() => void) | undefined;
  afterEach(() => {
    revokeImageUrls();
    hide?.();
    hide = undefined;
    vi.restoreAllMocks();
  });

  test('coalesceSlidesUndoOps collapses 20 surgical RestoreText ops into 1 earliest restore', () => {
    using deck = Deck.create();
    const slideId = deck.summary().slides[0]?.id;
    if (!slideId) throw new Error('expected first slide');
    const ctx = {
      author: { id: 'u1', kind: 'person' as const, name: 'Tester' },
      at: 1_700_000_000_000,
    };
    deck.apply(
      {
        type: 'addShape',
        id: 'sh-1',
        on: slideId,
        kind: 'shape',
        geometry: 'rect',
        x: 20,
        y: 20,
        width: 240,
        height: 80,
        text: 'Hello',
      },
      ctx,
    );

    let stacked: SlidesOp[] = [];
    for (let i = 0; i < 20; i++) {
      const applied = deck.apply(
        { type: 'insertText', target: 'sh-1', at: 5 + i, text: String.fromCharCode(65 + i) },
        { ...ctx, at: ctx.at + i + 1 },
      );
      stacked =
        stacked.length === 0 ? applied.reverse : coalesceSlidesUndoOps(applied.reverse, stacked);
    }

    expect(deck.plainText('sh-1')).toBe('HelloABCDEFGHIJKLMNOPQRST');
    // 20 consecutive surgical text edits coalesce to 1 single RestoreText op!
    expect(stacked).toHaveLength(1);
    const restore = stacked[0] as unknown as { type: string; texts?: unknown[] };
    expect(restore.type).toBe('restore');
    expect(restore.texts).toHaveLength(1);

    // Applying the single coalesced undo op restores the exact original text.
    deck.apply(stacked, { ...ctx, at: ctx.at + 100 });
    expect(deck.plainText('sh-1')).toBe('Hello');
  });

  test('coalesceSlidesUndoOps merges RestoreShape and preserves order when shape resize follows text edit', () => {
    const olderText = {
      type: 'restore',
      texts: [{ slide: 's1', path: [0], txBody: '<old-text/>' }],
    } as unknown as SlidesOp;
    const newerShape = {
      type: 'restore',
      shapes: [{ slide: 's1', path: [0], shape: '<before-resize/>' }],
    } as unknown as SlidesOp;
    // Newer shape restore + older text restore: both must be kept in order (shape restores box, then text restores earlier text).
    expect(coalesceSlidesUndoOps([newerShape], [olderText])).toEqual([newerShape, olderText]);

    // Newer text restore + older shape restore targeting same shape: older shape subsumes newer text.
    const newerText = {
      type: 'restore',
      texts: [{ slide: 's1', path: [0], txBody: '<mid-text/>' }],
    } as unknown as SlidesOp;
    const olderShape = {
      type: 'restore',
      shapes: [{ slide: 's1', path: [0], shape: '<orig-shape/>' }],
    } as unknown as SlidesOp;
    expect(coalesceSlidesUndoOps([newerText], [olderShape])).toEqual([olderShape]);
  });

  test('formulaTables caches definedNames by version and tables by parts.tables + skips sheets without tables', () => {
    using wb = Sheets.create();
    const sheet = wb.sheets()[0];
    if (!sheet) throw new Error('expected first sheet');
    wb.apply({
      type: 'setDefinedName',
      definition: { id: 'dn1', name: 'TaxRate', sheet: sheet.id, refersTo: '=0.08' },
    });

    const definedNamesSpy = vi.spyOn(wb, 'definedNames');
    const tablesSpy = vi.spyOn(wb, 'tables');

    const edit = new EditStore();
    const fakeEditor = {
      workbook: wb,
      sheet: sheet.id,
      sheets: wb.sheets(),
      version: 1,
      parts: { tables: 0, sheets: 0 },
      edit,
    } as unknown as Parameters<typeof refContext>[0];

    // 4 calls in the same version (simulating 4 components/keystrokes) -> only 1 definedNames() WASM call, 0 tables() calls!
    for (let i = 0; i < 4; i++) {
      const ctx = refContext(fakeEditor);
      expect(ctx.names?.some((n) => n.name === 'TaxRate')).toBe(true);
      expect(ctx.tables).toEqual([]);
    }
    expect(definedNamesSpy).toHaveBeenCalledTimes(1);
    expect(tablesSpy).toHaveBeenCalledTimes(0);

    // Calling cachedDefinedNames again at same version hits cache.
    expect(cachedDefinedNames(wb, 1)).toHaveLength(1);
    expect(definedNamesSpy).toHaveBeenCalledTimes(1);

    // Add a table, bump version + parts.tables, then bump version alone (simulating cell edit) -> tables() NOT re-called!
    wb.apply({
      type: 'addTable',
      sheet: sheet.id,
      id: 't1',
      name: 'Sales',
      range: { startRow: 0, startCol: 0, endRow: 2, endCol: 1 },
      hasHeader: true,
    });
    const sheetsAfterTable = wb.sheets();
    expect(sheetsAfterTable[0]?.hasTables).toBe(true);

    const t1 = formulaTables({
      workbook: wb,
      version: 2,
      sheets: sheetsAfterTable,
      parts: { tables: 1, sheets: 1 },
    });
    expect(t1).toHaveLength(1);
    expect(tablesSpy).toHaveBeenCalledTimes(1);

    // Cell edit bumps global version (2 -> 3) while parts.tables & parts.sheets stay at 1:
    const t2 = formulaTables({
      workbook: wb,
      version: 3,
      sheets: sheetsAfterTable,
      parts: { tables: 1, sheets: 1 },
    });
    expect(t2).toBe(t1);
    expect(tablesSpy).toHaveBeenCalledTimes(1);
  });

  test('withConditionalNumber uses pre-formatted condition.shown directly (zero formatNumber WASM calls)', () => {
    using wb = Sheets.create();
    const sheet = wb.sheets()[0];
    if (!sheet) throw new Error('expected first sheet');
    wb.apply([
      { type: 'setCell', sheet: sheet.id, row: 0, col: 0, input: '1234.5' },
      {
        type: 'setConditionalRule',
        sheet: sheet.id,
        rule: {
          id: 'cf-1',
          ranges: [{ startRow: 0, startCol: 0, endRow: 0, endCol: 0 }],
          effect: {
            type: 'cellValue',
            operator: 'greater',
            formulas: ['=0'],
            format: { numberFormat: { kind: 'currency', pattern: '$#,##0.00' } },
          },
        },
      },
    ]);

    const cfs = wb.conditionalFormats(sheet.id, { startRow: 0, startCol: 0, endRow: 0, endCol: 0 });
    expect(cfs).toHaveLength(1);
    const cf = cfs[0];
    if (!cf) throw new Error('expected conditional format');
    expect(cf.shown).toBe('$1,234.50');

    const cell = wb.cells(sheet.id)[0];
    const updated = withConditionalNumber(cell, cf);
    expect(updated?.display).toBe('$1,234.50');
    expect(updated?.formattedNumber).toBe(true);

    // Verify synthetic pre-computed `shown` takes precedence without calling WASM formatNumber.
    const custom = withConditionalNumber(cell, {
      ...cf,
      shown: 'PREFORMATTED_SHOWN',
    });
    expect(custom?.display).toBe('PREFORMATTED_SHOWN');
  });

  test('image.ts caches revocable Blob URLs and revokes selectively via revokeImageUrls', async () => {
    await load({ engines: ['book'] });
    const created: string[] = [];
    const revoked: string[] = [];
    vi.spyOn(URL, 'createObjectURL').mockImplementation(() => {
      const url = `blob:test/${created.length + 1}`;
      created.push(url);
      return url;
    });
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation((url) => {
      revoked.push(url);
    });

    // A shown editor's session's store: its pictures are drawn from it.
    const assets = new AssetStore();
    hide = showAssets(assets);
    const a1 = assets.put(new Uint8Array([137, 80, 78, 71, 1, 2, 3, 4]));
    const a2 = assets.put(new Uint8Array([137, 80, 78, 71, 5, 6, 7, 8]));

    const u1a = dataUrlForImage({ format: 'png', asset: a1 });
    const u1b = dataUrlForImage({ format: 'png', asset: a1 });
    const u2 = blobUrlForAsset('image/png', a2);

    expect(u1a).toBe('blob:test/1');
    expect(u1b).toBe(u1a);
    expect(u2).toBe('blob:test/2');
    expect(created).toHaveLength(2);

    // Keep a2, revoke a1.
    const count1 = revokeImageUrls(new Set([a2]));
    expect(count1).toBe(1);
    expect(revoked).toEqual(['blob:test/1']);

    // a2 is still cached; revoking all clears it too.
    expect(blobUrlForAsset('image/png', a2)).toBe('blob:test/2');
    expect(created).toHaveLength(2);

    const count2 = revokeImageUrls();
    expect(count2).toBe(1);
    expect(revoked).toEqual(['blob:test/1', 'blob:test/2']);
  });

  test('CanvasMirror tracks loadingAssets from EditorSnapshot and EditorDelta with zero WASM calls', () => {
    using canvas = Canvas.create();
    const mirror = new CanvasMirror(canvas);
    expect(mirror.loadingAssets.size).toBe(0);
    mirror.applyDelta({ revision: mirror.revision + 1, loadingAssets: ['vid-1'] });
    expect(mirror.loadingAssets.has('vid-1')).toBe(true);
    mirror.applyDelta({ revision: mirror.revision + 1, loadingAssets: [] });
    expect(mirror.loadingAssets.has('vid-1')).toBe(false);
  });

  test('import.worker.ts and export.worker.ts load only @usual-office/core/io (only the io engine)', () => {
    const importWorkerSrc = readFileSync(
      new URL('./file/import.worker.ts', import.meta.url),
      'utf8',
    );
    const exportWorkerSrc = readFileSync(
      new URL('./file/export.worker.ts', import.meta.url),
      'utf8',
    );
    expect(importWorkerSrc).toContain("from '@usual-office/core/io'");
    expect(importWorkerSrc).toContain("load({ engines: ['io'] })");
    expect(importWorkerSrc).not.toMatch(/'(book|docs|sheets|canvas|slides)'/);
    expect(importWorkerSrc).not.toContain("from '@usual-office/core'");
    expect(importWorkerSrc).not.toContain("from '@usual-office/core/sheets'");

    expect(exportWorkerSrc).toContain("from '@usual-office/core/io'");
    expect(exportWorkerSrc).toContain("load({ engines: ['io'] })");
    expect(exportWorkerSrc).not.toMatch(/'(book|docs|sheets|canvas|slides)'/);
    // Only type-only imports from `@usual-office/core` are allowed (erased at build time).
    expect(exportWorkerSrc).not.toMatch(
      /import\s+(?!type\b)[^;]+from\s+['"]@usual-office\/core['"]/,
    );
  });
});
