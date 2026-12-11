import { Workbook, type CellView, type Range, type SheetLayout } from '@usual-office/core/sheets';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { getFileStatus, publishFileStatus } from '../editor/fileInfo.ts';
import type { PartVersions } from './editor.tsx';
import { EditorStore } from './editorContext.ts';
import { sheetFilter } from './filter/sheetFilter.ts';
import { indexCells } from './gridSelection.ts';
import { stabilizeRanges } from './GridWindow.tsx';
import { needsCellFit, rowRuns } from './rowFit.ts';
import { CellFormats } from './sheetData.ts';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const baseLayout = (overrides: Partial<SheetLayout> = {}): SheetLayout => ({
  rowCount: 1000,
  columnCount: 50,
  rows: [],
  columns: [],
  frozenRows: 0,
  frozenColumns: 0,
  ...overrides,
});

const zeroParts = (overrides: Partial<PartVersions> = {}): PartVersions => ({
  sheets: 0,
  cells: 0,
  formats: 0,
  borders: 0,
  merges: 0,
  layout: 0,
  pageLayout: 0,
  protection: 0,
  tables: 0,
  charts: 0,
  drawings: 0,
  filter: 0,
  comments: 0,
  notes: 0,
  links: 0,
  outlines: 0,
  conditionalRules: 0,
  pivots: 0,
  slicers: 0,
  validation: 0,
  ...overrides,
});

describe('shownMerges reference stability (GridWindow)', () => {
  it('reuses canonical empty array and preserves identical range list references', () => {
    const emptyA = stabilizeRanges([], []);
    const emptyB = stabilizeRanges([{ startRow: 0, endRow: 1, startCol: 0, endCol: 1 }], []);
    expect(emptyA).toHaveLength(0);
    expect(emptyB).toBe(emptyA);

    const initial: Range[] = [
      { startRow: 1, endRow: 2, startCol: 0, endCol: 1 },
      { startRow: 5, endRow: 6, startCol: 3, endCol: 4 },
    ];
    const first = stabilizeRanges(emptyA, initial);
    expect(first).toBe(initial);

    // Identical coordinates in fresh objects reuse the exact previous array reference.
    const sameCoords: Range[] = [
      { startRow: 1, endRow: 2, startCol: 0, endCol: 1 },
      { startRow: 5, endRow: 6, startCol: 3, endCol: 4 },
    ];
    expect(stabilizeRanges(first, sameCoords)).toBe(first);

    // Any coordinate change returns the new list.
    const moved: Range[] = [
      { startRow: 1, endRow: 2, startCol: 0, endCol: 2 },
      { startRow: 5, endRow: 6, startCol: 3, endCol: 4 },
    ];
    const updated = stabilizeRanges(first, moved);
    expect(updated).toBe(moved);
    expect(updated).not.toBe(first);
  });
});

describe('rowFit fast-path and bounded wrapped-row window', () => {
  it('computes ownsLine-only font height bands with zero cell reads', () => {
    const layout = baseLayout({ rowCount: 100_000 });
    const formats = new CellFormats([
      {
        range: { startRow: 0, endRow: 99_999, startCol: 0, endCol: 0 },
        format: { fontSize: 24 },
      },
    ]);
    expect(formats.regions.some(({ format }) => needsCellFit(format))).toBe(false);

    const index = indexCells([]);
    const eachInRowsSpy = vi.spyOn(index, 'eachInRows');
    const getSpy = vi.spyOn(index, 'get');

    const runs = rowRuns(layout, formats, index, []);
    expect(eachInRowsSpy).not.toHaveBeenCalled();
    expect(getSpy).not.toHaveBeenCalled();
    expect(runs).toHaveLength(1);
    expect(runs[0]?.start).toBe(0);
    expect(runs[0]?.end).toBe(99_999);
    expect(runs[0]?.size).toBeGreaterThan(21);
  });

  it('bounds wrapped-row scanning to the active window + frozen rows and preserves cached rows', () => {
    vi.stubGlobal('document', {
      createElement: () => ({
        getContext: () => ({
          font: '',
          measureText: (s: string) => ({ width: s.length * 8 }),
        }),
      }),
    });
    const layout = baseLayout({ rowCount: 500, frozenRows: 1 });
    const formats = new CellFormats([
      {
        range: { startRow: 0, endRow: 499, startCol: 0, endCol: 0 },
        format: { wrap: 'wrap' },
      },
    ]);
    const longText = 'This is a long wrapped sentence that spans multiple lines in a narrow column';
    const cells: CellView[] = [
      {
        row: 0,
        col: 0,
        input: longText,
        value: { type: 'text', value: longText },
        display: longText,
      },
      {
        row: 10,
        col: 0,
        input: longText,
        value: { type: 'text', value: longText },
        display: longText,
      },
      {
        row: 400,
        col: 0,
        input: longText,
        value: { type: 'text', value: longText },
        display: longText,
      },
    ];
    const index = indexCells(cells);
    const cache = new Map<number, number>();

    // Window 0..50 measures frozen row 0 and row 10, NOT row 400.
    const firstRuns = rowRuns(layout, formats, index, [], [], {
      startRow: 0,
      endRow: 50,
      frozenRows: 1,
      cache,
    });
    expect(firstRuns.some((r) => r.start === 0 && (r.size ?? 0) > 21)).toBe(true);
    expect(firstRuns.some((r) => r.start === 10 && (r.size ?? 0) > 21)).toBe(true);
    expect(firstRuns.some((r) => r.start === 400)).toBe(false);
    expect(cache.has(10)).toBe(true);
    expect(cache.has(400)).toBe(false);

    // Scrolling to window 350..450 measures row 400 while retaining cached height for row 10.
    const secondRuns = rowRuns(layout, formats, index, [], [], {
      startRow: 350,
      endRow: 450,
      frozenRows: 1,
      cache,
    });
    expect(secondRuns.some((r) => r.start === 10 && (r.size ?? 0) > 21)).toBe(true);
    expect(secondRuns.some((r) => r.start === 400 && (r.size ?? 0) > 21)).toBe(true);
  });
});

describe('sheetFilter reference stability', () => {
  it('returns canonical NONE reference with zero filteredRows calls when no filter or slicer exists', () => {
    using workbook = Workbook.create();
    const sheet = workbook.sheets()[0]?.id ?? 'Sheet1';
    const filteredSpy = vi.spyOn(workbook, 'filteredRows');

    const parts = zeroParts({ cells: 1 });

    const first = sheetFilter({ workbook, sheet, version: 1, parts });
    expect(first.filter).toBeNull();
    expect(first.filtered).toHaveLength(0);
    expect(filteredSpy).not.toHaveBeenCalled();

    // Unrelated cell edits bump version + parts.cells, keeping filter/slicers identical -> exact same reference!
    const second = sheetFilter({
      workbook,
      sheet,
      version: 2,
      parts: { ...parts, cells: 2 },
    });
    expect(second).toBe(first);
    expect(filteredSpy).not.toHaveBeenCalled();
  });

  it('preserves SheetFilter and filtered array identity when hidden rows are unchanged', () => {
    using workbook = Workbook.create();
    const sheet = workbook.sheets()[0]?.id ?? 'Sheet1';
    workbook.apply([
      { type: 'setCell', sheet, row: 0, col: 0, input: 'Item' },
      { type: 'setCell', sheet, row: 1, col: 0, input: 'Apple' },
      { type: 'setCell', sheet, row: 2, col: 0, input: 'Banana' },
      { type: 'setFilter', sheet, range: { startRow: 0, endRow: 2, startCol: 0, endCol: 0 } },
      {
        type: 'setFilterCriteria',
        sheet,
        column: 0,
        criteria: { hiddenValues: ['Banana'] },
      },
    ]);

    const parts = zeroParts({ cells: 1, filter: 1 });

    const first = sheetFilter({ workbook, sheet, version: 10, parts });
    expect(first.filter).not.toBeNull();
    expect(first.filtered).toEqual([2]);

    // Unrelated edit bumps version without changing hidden rows -> same object & array identity!
    const second = sheetFilter({
      workbook,
      sheet,
      version: 11,
      parts: { ...parts, cells: 2 },
    });
    expect(second.filtered).toBe(first.filtered);
    expect(second).toBe(first);
  });
});

describe('EditorStore and volatile fileStatus isolation', () => {
  it('isolates saving/saved fileStatus transitions from EditorStore subscribers', () => {
    const initial = { sheet: 'Sheet1', version: 1 } as never;
    const store = new EditorStore(initial);
    const listener = vi.fn();
    const stop = store.subscribe(listener);

    // Setting the same reference is a no-op.
    store.set(initial);
    expect(listener).not.toHaveBeenCalled();

    // Volatile save status flips do not notify EditorStore listeners.
    publishFileStatus('sheet-perf-1', {
      state: 'saving',
      status: 'Saving…',
      nameFailed: false,
      updatedAt: 1000,
      history: [],
    });
    publishFileStatus('sheet-perf-1', {
      state: 'saved',
      status: 'Saved to this device',
      nameFailed: false,
      updatedAt: 2000,
      history: [],
    });
    expect(getFileStatus('sheet-perf-1')?.state).toBe('saved');
    expect(listener).not.toHaveBeenCalled();

    // Updating the Editor reference notifies exactly once.
    const next = { sheet: 'Sheet1', version: 2 } as never;
    store.set(next);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(store.get()).toBe(next);
    stop();
  });
});
