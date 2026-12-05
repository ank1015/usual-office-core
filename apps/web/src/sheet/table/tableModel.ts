// What tables do, without React: the ops of Convert to table, of a column's type, of growing a
// table and inserting in it, and how a table's cells look and are checked. The engine keeps a
// table's range, names and types; the look and the checks are the app's, from them.

import type {
  CellFormat,
  CellView,
  ColumnType,
  DropdownOption,
  FormatRegion,
  NumberFormat,
  NumberFormatKind,
  Op,
  Range,
  TableView,
  Value,
} from '@usual-office/core/sheets';

/** The colours a table can have, as Table settings offers them; the first is the default. */
export const TABLE_COLORS = [
  '#5b6b7a',
  '#1e6b45',
  '#1a73e8',
  '#0b7f8a',
  '#7a55c7',
  '#b0306a',
  '#c5352b',
  '#d26a00',
  '#9a7b00',
  '#3c4043',
];

/** A dropdown option's chip colours, given to options in turn. */
export const CHIP_COLORS = [
  '#d3e3fd',
  '#c4eed0',
  '#fde293',
  '#ffdcbd',
  '#f6c7c4',
  '#e9d2fd',
  '#c2e7ff',
  '#e8eaed',
];

/** The chip colour given to the `i`th option. */
export function chipColor(i: number): string {
  return CHIP_COLORS[i % CHIP_COLORS.length] ?? '#e8eaed';
}

/** The column types, in the order the column menu lists them, with their names there. */
export const COLUMN_TYPES: { type: ColumnType['type']; label: string }[] = [
  { type: 'auto', label: 'None' },
  { type: 'text', label: 'Text' },
  { type: 'number', label: 'Number' },
  { type: 'percent', label: 'Percent' },
  { type: 'currency', label: 'Currency' },
  { type: 'date', label: 'Date' },
  { type: 'time', label: 'Time' },
  { type: 'dateTime', label: 'Date time' },
  { type: 'duration', label: 'Duration' },
  { type: 'checkbox', label: 'Checkbox' },
  { type: 'dropdown', label: 'Dropdown' },
  { type: 'rating', label: 'Rating' },
];

export const MAX_RATING = 5;

export function tableColor(table: TableView) {
  return table.style.color ?? TABLE_COLORS[0] ?? '#5b6b7a';
}

export function contains(range: Range, row: number, col: number) {
  return (
    range.startRow <= row && row <= range.endRow && range.startCol <= col && col <= range.endCol
  );
}

export function overlaps(a: Range, b: Range) {
  return (
    a.startRow <= b.endRow &&
    b.startRow <= a.endRow &&
    a.startCol <= b.endCol &&
    b.startCol <= a.endCol
  );
}

export function tableAt(tables: TableView[], row: number, col: number) {
  return tables.find((t) => contains(t.range, row, col));
}

/** The first row of a table's data: under the header, when it has one. */
export function dataStart(table: TableView) {
  return table.range.startRow + (table.hasHeader ? 1 : 0);
}

/** The table's data cells of one column (from 0), as a range; `undefined` with no data rows. */
export function columnData(table: TableView, column: number): Range | undefined {
  const start = dataStart(table);
  if (start > table.range.endRow) return;
  const col = table.range.startCol + column;
  return { startRow: start, endRow: table.range.endRow, startCol: col, endCol: col };
}

/** The number format a column type gives its cells; `undefined` for one that gives none. */
export function typeFormat(type: ColumnType): NumberFormatKind | undefined {
  switch (type.type) {
    case 'text':
    case 'number':
    case 'percent':
    case 'currency':
    case 'date':
    case 'time':
    case 'dateTime':
    case 'duration':
      return type.type;
    default:
      return undefined;
  }
}

/** Formats a range for a column's type: the number format its type gives, if any. */
function formatOps(sheet: string, range: Range, type: ColumnType): Op[] {
  const kind = typeFormat(type);
  if (kind === undefined) return [];
  return [{ type: 'setFormat', sheet, range, format: { numberFormat: { kind } } }];
}

/**
 * Sets a column's type, and formats its cells for it as Sheets does: a type with a number
 * format gives it to the column's cells; changing to one without takes the old one's off.
 */
export function setTypeOps(
  sheet: string,
  table: TableView,
  column: number,
  type: ColumnType,
): Op[] {
  const ops: Op[] = [{ type: 'setTableColumn', table: table.id, column, columnType: type }];
  const range = columnData(table, column);
  if (range === undefined) return ops;
  const old = table.columns[column]?.columnType;
  if (typeFormat(type) !== undefined) ops.push(...formatOps(sheet, range, type));
  else if (old !== undefined && typeFormat(old) !== undefined)
    ops.push({ type: 'setFormat', sheet, range, format: { numberFormat: null } });
  return ops;
}

type Lookup = (row: number, col: number) => CellView | undefined;

const filled = (cell: CellView | undefined) => cell !== undefined && cell.input !== '';

/**
 * The data region around a cell, as Sheets finds it for Convert to table: grown while a row or
 * column next to it (corners included) has something in it.
 */
export function dataRegion(
  cellAt: Lookup,
  at: { row: number; col: number },
  rowCount: number,
  columnCount: number,
): Range {
  const r: Range = { startRow: at.row, endRow: at.row, startCol: at.col, endCol: at.col };
  const rowHas = (row: number, from: number, to: number) => {
    for (let col = Math.max(0, from); col <= Math.min(columnCount - 1, to); col++)
      if (filled(cellAt(row, col))) return true;
    return false;
  };
  const colHas = (col: number, from: number, to: number) => {
    for (let row = Math.max(0, from); row <= Math.min(rowCount - 1, to); row++)
      if (filled(cellAt(row, col))) return true;
    return false;
  };
  for (let grew = true; grew;) {
    grew = false;
    if (r.startRow > 0 && rowHas(r.startRow - 1, r.startCol - 1, r.endCol + 1)) {
      r.startRow--;
      grew = true;
    }
    if (r.endRow < rowCount - 1 && rowHas(r.endRow + 1, r.startCol - 1, r.endCol + 1)) {
      r.endRow++;
      grew = true;
    }
    if (r.startCol > 0 && colHas(r.startCol - 1, r.startRow - 1, r.endRow + 1)) {
      r.startCol--;
      grew = true;
    }
    if (r.endCol < columnCount - 1 && colHas(r.endCol + 1, r.startRow - 1, r.endRow + 1)) {
      r.endCol++;
      grew = true;
    }
  }
  return r;
}

const CURRENCY: NumberFormatKind[] = ['currency', 'currencyRounded', 'accounting', 'financial'];

/** A column's type guessed from its data, as Convert to table guesses it. */
export function guessType(cells: { value: Value; format: CellFormat | undefined }[]): ColumnType {
  const values = cells.filter((c) => c.value.type !== 'empty');
  if (values.length === 0) return { type: 'auto' };
  if (values.every((c) => c.value.type === 'bool')) return { type: 'checkbox' };
  if (values.every((c) => c.value.type === 'number')) {
    const kinds = values.map((c) => c.format?.numberFormat?.kind ?? 'automatic');
    const all = (pick: (kind: NumberFormatKind) => boolean) => kinds.every(pick);
    if (all((k) => k === 'percent')) return { type: 'percent' };
    if (all((k) => CURRENCY.includes(k))) return { type: 'currency' };
    if (all((k) => k === 'date')) return { type: 'date' };
    if (all((k) => k === 'time')) return { type: 'time' };
    if (all((k) => k === 'dateTime')) return { type: 'dateTime' };
    if (all((k) => k === 'duration')) return { type: 'duration' };
    return { type: 'number' };
  }
  if (values.every((c) => c.value.type === 'text')) {
    const texts = values.map((c) => (c.value.type === 'text' ? c.value.value.trim() : ''));
    const distinct = [...new Set(texts)].filter((t) => t !== '');
    // Few values, repeated: a category, picked from a list.
    if (
      distinct.length <= 10 &&
      distinct.length < texts.length &&
      distinct.length <= Math.ceil((texts.length * 2) / 3)
    ) {
      return {
        type: 'dropdown',
        options: distinct.map((value, i) => ({
          value,
          color: chipColor(i),
        })),
      };
    }
    return { type: 'text' };
  }
  return { type: 'auto' };
}

/** The first `Table<n>` no table of the workbook has, without case. */
export function freeTableName(taken: string[]) {
  const names = new Set(taken.map((n) => n.toLowerCase()));
  for (let n = 1; ; n++) if (!names.has(`table${n}`)) return `Table${n}`;
}

/** The first `Column <n>` none of the names is, without case. */
export function freeColumnName(taken: string[]) {
  const names = new Set(taken.map((n) => n.toLowerCase()));
  for (let n = 1; ; n++) if (!names.has(`column ${n}`)) return `Column ${n}`;
}

/**
 * Convert to table: a table over the range, its first row the header (empty header cells
 * named "Column N" there), each column typed by its data and formatted for its type.
 */
export function convertOps(
  sheet: string,
  range: Range,
  id: string,
  name: string,
  cellAt: Lookup,
  formatAt: (row: number, col: number) => CellFormat | undefined,
  /** The last row with anything in it: the rows after it are empty, and are not read. A table
   * over whole columns has a million rows. */
  lastRow = range.endRow,
): Op[] {
  const ops: Op[] = [{ type: 'addTable', sheet, id, range, name, hasHeader: true }];
  const taken: string[] = [];
  for (let col = range.startCol; col <= range.endCol; col++) {
    const text = cellAt(range.startRow, col)?.input.trim() ?? '';
    if (text !== '') taken.push(text);
  }
  for (let col = range.startCol; col <= range.endCol; col++) {
    const column = col - range.startCol;
    if ((cellAt(range.startRow, col)?.input.trim() ?? '') === '') {
      const free = freeColumnName(taken);
      taken.push(free);
      ops.push({ type: 'setCell', sheet, row: range.startRow, col, input: free });
    }
    const cells = [];
    for (let row = range.startRow + 1; row <= Math.min(range.endRow, lastRow); row++) {
      cells.push({
        value: cellAt(row, col)?.value ?? ({ type: 'empty' } as Value),
        format: formatAt(row, col),
      });
    }
    // Guessed from the cells as they are, formats included: they are left as they are.
    const type = guessType(cells);
    if (type.type !== 'auto')
      ops.push({ type: 'setTableColumn', table: id, column, columnType: type });
  }
  return ops;
}

/** Why a cell's value does not fit its column's type, as the cell's warning says; or nothing. */
export function invalidReason(type: ColumnType, value: Value | undefined): string | undefined {
  if (value === undefined || value.type === 'empty' || value.type === 'error') return;
  switch (type.type) {
    case 'number':
    case 'percent':
    case 'currency':
      return value.type === 'number' ? undefined : 'Enter a number';
    case 'date':
      return value.type === 'number' ? undefined : 'Enter a date';
    case 'time':
      return value.type === 'number' ? undefined : 'Enter a time';
    case 'dateTime':
      return value.type === 'number' ? undefined : 'Enter a date and time';
    case 'duration':
      return value.type === 'number' ? undefined : 'Enter a duration';
    case 'checkbox':
      return value.type === 'bool' ? undefined : 'Enter TRUE or FALSE';
    case 'rating':
      return value.type === 'number' &&
        Number.isInteger(value.value) &&
        value.value >= 0 &&
        value.value <= MAX_RATING
        ? undefined
        : `Enter a whole number from 0 to ${MAX_RATING}`;
    case 'dropdown': {
      const text = valueText(value);
      return type.options.some((o) => o.value === text) ? undefined : 'Enter an item of the list';
    }
    default:
      return undefined;
  }
}

export function valueText(value: Value): string {
  switch (value.type) {
    case 'text':
      return value.value;
    case 'number':
      return String(value.value);
    case 'bool':
      return value.value ? 'TRUE' : 'FALSE';
    default:
      return '';
  }
}

export function optionOf(type: ColumnType, value: Value | undefined): DropdownOption | undefined {
  if (type.type !== 'dropdown' || value === undefined) return;
  const text = valueText(value);
  return type.options.find((o) => o.value === text);
}

/** Ops that change a table's structure or tables themselves: a batch with one is not grown. */
const STRUCTURAL = new Set<Op['type']>([
  'addTable',
  'removeTable',
  'resizeTable',
  'setTableColumn',
  'insertRows',
  'insertColumns',
  'deleteRows',
  'deleteColumns',
  'insertCells',
  'deleteCells',
  'sortRange',
  'sortFilter',
  'setSheetSize',
  'merge',
  'removeSheet',
  'duplicateSheet',
]);

type GrowContext = {
  /** The tables of the sheet the ops are on. */
  tables: (sheet: string) => TableView[];
  merges: (sheet: string) => Range[];
  formats: (sheet: string) => FormatRegion[];
  cellAt: (sheet: string, row: number, col: number) => CellView | undefined;
};

/** An extended table row takes a number format shared by the original data column. */
function columnFormat(
  table: TableView,
  col: number,
  formats: FormatRegion[],
): NumberFormat | undefined {
  const start = dataStart(table);
  const end = table.range.endRow;
  let covered = 0;
  let shared: NumberFormat | undefined;
  for (const { range, format } of formats) {
    if (col < range.startCol || col > range.endCol) continue;
    const rows = Math.min(end, range.endRow) - Math.max(start, range.startRow) + 1;
    if (rows <= 0) continue;
    const number = format.numberFormat;
    if (!number || number.kind === 'automatic') continue;
    if (shared && (shared.kind !== number.kind || shared.pattern !== number.pattern)) return;
    shared = number;
    covered += rows;
  }
  return covered === end - start + 1 ? shared : undefined;
}

/**
 * A table grows when something is typed directly below it or right of it, as in Sheets: the
 * ops, with the table's resize (and a new column's header name, a new row's formats) before
 * the typing. A batch that changes structure is left as it is.
 */
export function withGrowth(ops: Op[], context: GrowContext): Op[] {
  if (!ops.some((op) => op.type === 'setCell') || ops.some((op) => STRUCTURAL.has(op.type)))
    return ops;
  const ranges = new Map<string, Range>();
  const out: Op[] = [];
  for (const op of ops) {
    if (op.type !== 'setCell' || op.input === '') {
      out.push(op);
      continue;
    }
    const { sheet, row, col } = op;
    const tables = context.tables(sheet);
    const rangeOf = (t: TableView) => ranges.get(t.id) ?? t.range;
    if (tables.some((t) => contains(rangeOf(t), row, col))) {
      out.push(op);
      continue;
    }
    const below = tables.find((t) => {
      const r = rangeOf(t);
      return row === r.endRow + 1 && r.startCol <= col && col <= r.endCol;
    });
    const right = tables.find((t) => {
      const r = rangeOf(t);
      return col === r.endCol + 1 && r.startRow <= row && row <= r.endRow;
    });
    const table = below ?? right;
    if (table !== undefined && !filled(context.cellAt(sheet, row, col))) {
      const r = rangeOf(table);
      const next = below ? { ...r, endRow: row } : { ...r, endCol: col };
      const added: Range = below
        ? { ...r, startRow: row, endRow: row }
        : { ...r, startCol: col, endCol: col };
      const free =
        !tables.some((t) => t.id !== table.id && overlaps(rangeOf(t), next)) &&
        !context.merges(sheet).some((m) => overlaps(m, added));
      if (free) {
        ranges.set(table.id, next);
        out.push({ type: 'resizeTable', table: table.id, range: next });
        if (below) {
          const formats = context.formats(sheet);
          for (let c = r.startCol; c <= r.endCol; c++) {
            if (formats.some(({ range, format }) => format.numberFormat && contains(range, row, c)))
              continue;
            const numberFormat = columnFormat(table, c, formats);
            if (numberFormat) {
              out.push({
                type: 'setFormat',
                sheet,
                range: { ...added, startCol: c, endCol: c },
                format: { numberFormat },
              });
            }
          }
        } else if (table.hasHeader && row !== r.startRow) {
          const name = freeColumnName(table.columns.map((c) => c.name));
          out.push({ type: 'setCell', sheet, row: r.startRow, col, input: name });
        }
      }
    }
    out.push(op);
  }
  return out;
}

export type InsertWhere = 'above' | 'below' | 'left' | 'right';

/**
 * Inserts a row or a column in a table, by the cell `at` (in the table): the table's cells
 * after it move down (or right), the rest of the sheet stays. The table takes it in; a new
 * column is named in the header, and a new row formatted for its columns' types.
 */
export function insertOps(
  sheet: string,
  table: TableView,
  at: { row: number; col: number },
  where: InsertWhere,
): Op[] {
  const r = table.range;
  if (where === 'above' || where === 'below') {
    const row = Math.max(where === 'above' ? at.row : at.row + 1, dataStart(table));
    const band: Range = { ...r, startRow: row, endRow: row };
    const ops: Op[] = [{ type: 'insertCells', sheet, range: band, shift: 'down' }];
    // Inserted at the table's first row or after its last, the table does not take it in by
    // itself (it moves down, or stays): it is grown to.
    if (row === r.startRow || row > r.endRow)
      ops.push({ type: 'resizeTable', table: table.id, range: { ...r, endRow: r.endRow + 1 } });
    table.columns.forEach((column, i) =>
      ops.push(
        ...formatOps(
          sheet,
          { ...band, startCol: r.startCol + i, endCol: r.startCol + i },
          column.columnType,
        ),
      ),
    );
    return ops;
  }
  const col = where === 'left' ? at.col : at.col + 1;
  const band: Range = { ...r, startCol: col, endCol: col };
  const ops: Op[] = [{ type: 'insertCells', sheet, range: band, shift: 'right' }];
  if (col === r.startCol || col > r.endCol)
    ops.push({ type: 'resizeTable', table: table.id, range: { ...r, endCol: r.endCol + 1 } });
  if (table.hasHeader) {
    ops.push({
      type: 'setCell',
      sheet,
      row: r.startRow,
      col,
      input: freeColumnName(table.columns.map((c) => c.name)),
    });
  }
  return ops;
}

/**
 * Turns a table's header on or off: the engine fixes it when a table is made, so the table is
 * made again over the same range, keeping its name, colour and column types. Without a header
 * the columns keep their names.
 */
export function headerOps(sheet: string, table: TableView, hasHeader: boolean): Op[] {
  if (table.hasHeader === hasHeader) return [];
  const ops: Op[] = [
    { type: 'removeTable', table: table.id },
    { type: 'addTable', sheet, id: table.id, range: table.range, name: table.name, hasHeader },
    { type: 'setTableStyle', table: table.id, style: table.style },
  ];
  const names = new Set<string>();
  table.columns.forEach((column, i) => {
    const unique = !names.has(column.name.toLowerCase());
    names.add(column.name.toLowerCase());
    ops.push({
      type: 'setTableColumn',
      table: table.id,
      column: i,
      columnType: column.columnType,
      ...(hasHeader || !unique ? {} : { name: column.name }),
    });
  });
  return ops;
}

/** A column's name and position, for a label: `Name`, else `Column N`. */
export function columnLabel(table: TableView, column: number) {
  return table.columns[column]?.name ?? `Column ${column + 1}`;
}
