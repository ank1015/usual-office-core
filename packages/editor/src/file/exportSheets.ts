// Export › Choose Tabs…: the ticked sheets as one Excel workbook (DOCS-BOOK-009). A formula that
// changes when the sheets left out are removed is saved as its value first.

import type { AssetStore } from '@usual-office/core';
import { type Op, type Value, Sheets } from '@usual-office/core/sheets';

import { readSheetZoom } from '../sheet/bottom/zoom.ts';
import { valueInput } from '../sheet/valueInput.ts';
import { readViewOptions } from '../sheet/viewOptions.ts';

type Place = { sheet: string; row: number; col: number; value: Value };

function same(a: Value, b: Value) {
  return JSON.stringify(a) === JSON.stringify(b);
}

/** A cell's place in a sheet, as one number. */
const key = (row: number, col: number) => row * 16_384 + col;

/** The changes that save these cells' values, each keeping its format. */
function freeze(places: readonly Place[]): Op[] {
  return places.map(({ sheet, row, col, value }) => ({
    type: 'setCell',
    sheet,
    row,
    col,
    input: value.type === 'empty' ? '' : valueInput(value),
  }));
}

/** A formula that reads cells by text or through a name: INDIRECT, OFFSET or a defined name. */
function indirect(input: string, names: readonly string[]) {
  if (/\b(INDIRECT|OFFSET)\s*\(/i.test(input)) return true;
  const text = input.replace(/"[^"]*"/g, '');
  return names.some((name) =>
    new RegExp(`(^|[^A-Za-z0-9_.])${escape(name)}($|[^A-Za-z0-9_.(])`, 'i').test(text),
  );
}
const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** A formula that names one of these sheets in a reference: `Name!A1` or `'Name'!A1`. */
function namesSheet(input: string, sheets: readonly string[]) {
  const text = input.replace(/"([^"]|"")*"/g, '').toLowerCase();
  return sheets.some((name) => {
    const quoted = `'${name.replaceAll("'", "''").toLowerCase()}'!`;
    const bare = name.toLowerCase() + '!';
    if (text.includes(quoted)) return true;
    const at = text.indexOf(bare);
    return at >= 0 && (at === 0 || /[^a-z0-9_.]/.test(text[at - 1] ?? ''));
  });
}

/**
 * The cells of the kept sheets that read a sheet left out (DOCS-BOOK-009), found in rounds so
 * that a formula reading only such a cell keeps its formula: first those that name one, then those reading through INDIRECT, OFFSET or a name that
 * become errors, then any other that still does. A spill's anchor brings its spilled cells.
 */
function readsLeftOut(book: Sheets, keep: ReadonlySet<string>): Place[] {
  const left = book.sheets().filter((s) => !keep.has(s.id));
  if (left.length === 0) return [];
  const kept = book.sheets().filter((s) => keep.has(s.id));
  const names = book.definedNames().map((n) => n.name);
  const leftNames = left.map((s) => s.name);
  const before = new Map(kept.map(({ id }) => [id, book.cells(id)]));
  const places: Place[] = [];
  const done = new Set<string>();
  for (let round = 0; round < 3;) {
    using probe = Sheets.fromJson(book.toJson());
    if (places.length) probe.apply(freeze(places));
    showOne(probe, keep);
    probe.apply(left.map((s): Op => ({ type: 'removeSheet', sheet: s.id })));
    const found: Place[] = [];
    for (const { id } of kept) {
      const cells = before.get(id) ?? [];
      const after = new Map(probe.cells(id).map((c) => [key(c.row, c.col), c]));
      for (const cell of cells) {
        if (!cell.input.startsWith('=') || done.has(`${id}:${key(cell.row, cell.col)}`)) continue;
        const now = after.get(key(cell.row, cell.col));
        const renamed =
          now === undefined || now.input !== cell.input || namesSheet(cell.input, leftNames);
        const broken =
          now !== undefined && now.value.type === 'error' && !same(now.value, cell.value);
        const take =
          round === 0 ? renamed : round === 1 ? broken && indirect(cell.input, names) : broken;
        if (!take) continue;
        const spill = book.spillRange(id, { row: cell.row, col: cell.col });
        const area = spill && !spill.blocked ? spill.range : undefined;
        const within = (c: { row: number; col: number }) =>
          area !== undefined &&
          c.row >= area.startRow &&
          c.row <= area.endRow &&
          c.col >= area.startCol &&
          c.col <= area.endCol;
        const spilled =
          area && area.startRow === cell.row && area.startCol === cell.col
            ? cells.filter(within)
            : [cell];
        for (const c of spilled) {
          const place = `${id}:${key(c.row, c.col)}`;
          if (done.has(place)) continue;
          done.add(place);
          found.push({ sheet: id, row: c.row, col: c.col, value: c.value });
        }
      }
    }
    places.push(...found);
    // A round that found some looks again at the same kind: their readers may follow.
    if (found.length === 0) round++;
  }
  return places;
}

/** When every kept sheet is hidden, the first is shown: a workbook shows one sheet at least. */
function showOne(book: Sheets, keep: ReadonlySet<string>) {
  const kept = book.sheets().filter((s) => keep.has(s.id));
  const first = kept[0];
  if (first && kept.every((s) => s.hidden)) book.apply({ type: 'showSheet', sheet: first.id });
}

/** How many cells of the kept sheets are saved as values, for the dialog's count. */
export function valuesSaved(json: string, keep: ReadonlySet<string>): number {
  using book = Sheets.fromJson(json);
  return readsLeftOut(book, keep).length;
}

/**
 * The kept sheets as an Excel file. `view` gives the operations that carry each sheet's zoom
 * and gridlines as shown here (the editor's exportExcel adds the same).
 */
/** Leaves only the kept sheets, a formula reading one left out saved as its value first. */
function keepOnly(book: Sheets, keep: ReadonlySet<string>) {
  const frozen = readsLeftOut(book, keep);
  if (frozen.length) book.apply(freeze(frozen));
  showOne(book, keep);
  const removed = book.sheets().filter((s) => !keep.has(s.id));
  if (removed.length) book.apply(removed.map((s): Op => ({ type: 'removeSheet', sheet: s.id })));
  return frozen.length;
}

/** The kept sheets as an Excel file; their pictures' bytes are taken from `assets`. */
export function chosenSheetsXlsx(
  json: string,
  keep: ReadonlySet<string>,
  view: Op[] = [],
  assets?: AssetStore,
) {
  using book = Sheets.fromJson(json, assets && { assets });
  if (view.length) book.apply(view);
  const saved = keepOnly(book, keep);
  return { ...book.toXlsx(), valuesSaved: saved };
}

/** The kept sheets as native grids JSON, for a workbook file of chosen tabs (DOCS-BOOK-010). */
export function chosenSheetsJson(json: string, keep: ReadonlySet<string>) {
  using book = Sheets.fromJson(json);
  if (book.sheets().every((s) => keep.has(s.id))) return json;
  keepOnly(book, keep);
  return book.toJson();
}

/** The operations that write each sheet's zoom and gridlines as this browser shows them. */
export function sheetViewOps(book: Sheets, workbookId: string): Op[] {
  return book.sheets().flatMap(({ id }) => {
    const imported = book.layout(id).view ?? { zoom: 100, gridlines: true };
    const zoom = Math.round(readSheetZoom(workbookId, id, imported.zoom / 100) * 100);
    const { gridlines } = readViewOptions(workbookId, id, imported.gridlines);
    return zoom === imported.zoom && gridlines === imported.gridlines
      ? []
      : [{ type: 'setWorksheetView', sheet: id, view: { zoom, gridlines } }];
  });
}
