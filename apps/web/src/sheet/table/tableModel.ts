// What tables do, without React: the ops of Convert to table, of a column's type, of growing a
// table and inserting in it, and how a table's cells look and are checked. The engine keeps a
// table's range, names and types; the look and the checks are the app's, from them.

import { presetColor } from './tableStyles.ts';
import type {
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

export const MAX_RATING = 5;

/** The table's colour: its own, or its style's accent of the theme's `accents`. */
export function tableColor(table: TableView, accents?: readonly string[]) {
  return (
    table.style.color ??
    (table.style.preset ? presetColor(table.style.preset, accents) : undefined) ??
    '#5b6b7a'
  );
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
  const endRow = table.range.endRow - Number(table.style.totalRow === true);
  if (start > endRow) return;
  const col = table.range.startCol + column;
  return { startRow: start, endRow, startCol: col, endCol: col };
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

/** Adds an ordinary sheet table, assigning a visible name to every header. */
export function convertOps(
  sheet: string,
  range: Range,
  id: string,
  name: string,
  cellAt: Lookup,
): Op[] {
  const ops: Op[] = [{ type: 'addTable', sheet, id, range, name, hasHeader: true }];
  const existing = Array.from({ length: range.endCol - range.startCol + 1 }, (_, offset) => {
    const cell = cellAt(range.startRow, range.startCol + offset);
    return cell ? valueText(cell.value).trim() : '';
  });
  const taken = existing.filter(Boolean);
  const seen = new Set<string>();
  existing.forEach((base, offset) => {
    let next = base;
    if (!base) next = freeColumnName(taken);
    else if (seen.has(base.toLowerCase())) {
      const used = new Set(taken.map((header) => header.toLowerCase()));
      let suffix = 2;
      while (used.has(`${base.toLowerCase()}${suffix}`)) suffix++;
      next = `${base}${suffix}`;
    }
    seen.add(next.toLowerCase());
    if (next !== base) {
      taken.push(next);
      ops.push({
        type: 'setCell',
        sheet,
        row: range.startRow,
        col: range.startCol + offset,
        input: next,
      });
    }
  });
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
 * A table grows when something is typed directly below it or to its right: the
 * ops, with the table's resize (and a new column's header name, a new row's formats) before
 * the typing. A batch that changes structure is left as it is.
 */
export function withGrowth(ops: Op[], context: GrowContext): Op[] {
  if (!ops.some((op) => op.type === 'setCell') || ops.some((op) => STRUCTURAL.has(op.type)))
    return ops;
  const ranges = new Map<string, Range>();
  const out: Op[] = [];
  for (const op of ops) {
    if (op.type !== 'setCell' || op.input.trim() === '') {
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
      return !t.style.totalRow && row === r.endRow + 1 && r.startCol <= col && col <= r.endCol;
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
      let occupied = false;
      if (below) {
        for (let column = r.startCol; column <= r.endCol && !occupied; column++)
          occupied = column !== col && filled(context.cellAt(sheet, row, column));
      } else {
        for (let other = r.startRow; other <= r.endRow && !occupied; other++)
          occupied = other !== row && filled(context.cellAt(sheet, other, col));
      }
      const free =
        !occupied &&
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

/** A column's name and position, for a label: `Name`, else `Column N`. */
export function columnLabel(table: TableView, column: number) {
  return table.columns[column]?.name ?? `Column ${column + 1}`;
}
