// The total is an ordinary worksheet row. Insert and remove its cells in the same undo
// batch as the table resize, so the data beneath the table follows it in both directions.
import { type Op, type Range, type TableView, toA1 } from '@usual-office/core/sheets';
import type { Editor } from '../editor.tsx';
import { dataStart } from './tableModel.ts';

type TotalEditor = { sheet: string; view: Pick<Editor['view'], 'formats' | 'cells'> };

export const TOTAL_FUNCTIONS = [
  ['None', 0],
  ['Average', 101],
  ['Count', 103],
  ['Count Numbers', 102],
  ['Max', 104],
  ['Min', 105],
  ['StdDev', 107],
  ['Sum', 109],
  ['Var', 110],
] as const;

export function tableDataRange(table: TableView): Range {
  return { ...table.range, endRow: table.range.endRow - Number(table.style.totalRow === true) };
}

export function totalFormula(table: TableView, col: number, code: number) {
  if (code === 0) return '';
  const start = dataStart(table);
  const end = tableDataRange(table).endRow;
  return start <= end
    ? `=SUBTOTAL(${code},${toA1(start, col)}:${toA1(end, col)})`
    : `=SUBTOTAL(${code},${table.name}[${table.columns[col - table.range.startCol]?.name.replace(/[[\]#'@]/g, "'$&")}])`;
}

function totalInputs(editor: TotalEditor, table: TableView) {
  const inputs = new Map(
    editor.view.cells.filter((c) => c.row === table.range.endRow).map((c) => [c.col, c.input]),
  );
  return table.columns.map((_, i) => inputs.get(table.range.startCol + i) ?? '');
}

/** Only extend the standard column calculation. A user-entered formula can refer elsewhere. */
function copyTotal(input: string | undefined, from: TableView, to: TableView, col: number) {
  const aggregate = input?.match(/^=SUBTOTAL\((\d+),/i);
  if (aggregate) {
    const code = Number(aggregate[1]);
    if (input?.toUpperCase() === totalFormula(from, col, code).toUpperCase())
      return totalFormula(to, col, code);
  }
  return input;
}

function addTotal(editor: TotalEditor, table: TableView, data: Range, inputs?: string[]): Op[] {
  const { sheet } = editor;
  const row = data.endRow + 1;
  const range = { ...data, endRow: row };
  const band = { ...range, startRow: row };
  const style = { ...table.style, totalRow: true };
  delete style.savedTotals;
  const ops: Op[] = [
    { type: 'insertCells', sheet, range: band, shift: 'down' },
    { type: 'resizeTable', table: table.id, range },
    { type: 'setTableStyle', table: table.id, style },
  ];
  for (let col = data.startCol; col <= data.endCol; col++) {
    const saved = inputs?.[col - table.range.startCol];
    const resized = { ...table, range, style };
    const input =
      copyTotal(saved, table, resized, col) ??
      (col === data.endCol
        ? totalFormula(resized, col, 109)
        : col === data.startCol
          ? 'Total'
          : '');
    if (input) ops.push({ type: 'setCell', sheet, row, col, input });
    const format = editor.view.formats.at(data.endRow, col)?.numberFormat;
    if (format && format.kind !== 'text')
      ops.push({
        type: 'setFormat',
        sheet,
        range: { startRow: row, endRow: row, startCol: col, endCol: col },
        format: { numberFormat: format },
      });
  }
  return ops;
}

function removeTotal(editor: TotalEditor, table: TableView): Op[] {
  return [
    {
      type: 'setTableStyle',
      table: table.id,
      style: { ...table.style, totalRow: false, savedTotals: totalInputs(editor, table) },
    },
    { type: 'resizeTable', table: table.id, range: tableDataRange(table) },
    {
      type: 'deleteCells',
      sheet: editor.sheet,
      range: { ...table.range, startRow: table.range.endRow },
      shift: 'up',
    },
  ];
}

export function totalRowOps(editor: TotalEditor, table: TableView) {
  return table.style.totalRow
    ? removeTotal(editor, table)
    : addTotal(editor, table, table.range, table.style.savedTotals);
}

export function resizeTableOps(editor: TotalEditor, table: TableView, range: Range): Op[] {
  if (!table.style.totalRow) {
    const ops: Op[] = [{ type: 'resizeTable', table: table.id, range }];
    const saved = table.style.savedTotals;
    if (saved) {
      const next = { ...table, range };
      const savedTotals = Array.from({ length: range.endCol - range.startCol + 1 }, (_, i) => {
        const col = range.startCol + i;
        return copyTotal(saved[col - table.range.startCol], table, next, col) ?? '';
      });
      ops.push({ type: 'setTableStyle', table: table.id, style: { ...table.style, savedTotals } });
    }
    return ops;
  }
  const data = { ...range, endRow: range.endRow - 1 };
  return withTotalRow(editor, table, data, [{ type: 'resizeTable', table: table.id, range: data }]);
}

/** Keep the same column functions around an operation that changes the data range. */
export function withTotalRow(
  editor: TotalEditor,
  table: TableView,
  data: Range,
  edits: Op[],
): Op[] {
  return [
    ...removeTotal(editor, table),
    ...edits,
    ...addTotal(editor, table, data, totalInputs(editor, table)),
  ];
}
