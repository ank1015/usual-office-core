import type { Op, PivotData, PivotTable, Value } from '@usual-office/core/sheets';

import type { Editor } from '../../../editor.tsx';
import { freeTableName } from '../../../table/tableModel.ts';
import { fieldText, measureName, readKinds, sourceOf } from './model.ts';

function labelKey(value: Value) {
  if (value.type === 'empty' || (value.type === 'text' && value.value === '')) return '';
  if (value.type === 'text') return JSON.stringify({ ...value, value: value.value.toLowerCase() });
  return JSON.stringify(value);
}

export function showDetails(
  editor: Editor,
  pivot: PivotTable,
  data: PivotData,
  detail: { row: Value[]; column: Value[]; measure?: number },
) {
  const source = sourceOf(editor, pivot);
  if (!source) return;
  const cells = editor.workbook.cells(source.sheet);
  const byRow = new Map<number, typeof cells>();
  for (const cell of cells) {
    if (cell.col < source.range.startCol || cell.col > source.range.endCol) continue;
    const present = byRow.get(cell.row);
    if (present) present.push(cell);
    else byRow.set(cell.row, [cell]);
  }
  const want = [
    ...detail.row.map((value, i) => ({ field: pivot.rows[i], value })),
    ...detail.column.map((value, i) => ({ field: pivot.columns[i], value })),
  ];
  const selected = data.sourceRows.filter((row) =>
    want.every(({ field, value }) => {
      if (field === undefined) return true;
      const c = byRow.get(row)?.find((cell) => cell.col === source.range.startCol + field);
      return labelKey(c?.value ?? { type: 'empty' }) === labelKey(value);
    }),
  );
  const names = new Set(editor.sheets.map((sheet) => sheet.name.toLowerCase()));
  let index = 1;
  while (names.has(`detail${index}`)) index++;
  const sheet = crypto.randomUUID();
  const ops: Op[] = [{ type: 'addSheet', id: sheet, name: `Detail${index}` }];
  const measure = pivot.measures[detail.measure ?? 0];
  if (measure === undefined) return;
  const kinds = readKinds(editor.workbook, source, editor.version);
  const byLabel = want
    .filter((item) => item.field !== undefined)
    .map(
      ({ field = 0, value }) =>
        `${data.fields[field]}: ${fieldText(value, kinds(field) === 'date')}`,
    );
  const title = `Details for ${measureName(measure, data.fields)}${byLabel.length ? ` - ${byLabel.join(', ')}` : ''}`;
  ops.push(
    { type: 'setCell', sheet, row: 0, col: 0, input: title },
    {
      type: 'setFormat',
      sheet,
      range: { startRow: 0, endRow: 0, startCol: 0, endCol: 0 },
      format: { bold: true },
    },
  );
  data.fields.forEach((input, col) =>
    ops.push({ type: 'setCell', sheet, row: 2, col, input: `'${input}` }),
  );
  selected.forEach((from, i) => {
    const row = i + 3;
    for (const cell of byRow.get(from) ?? []) {
      const col = cell.col - source.range.startCol;
      const value = cell.value;
      if (value.type === 'empty') continue;
      const input =
        value.type === 'number' || value.type === 'bool'
          ? String(value.value)
          : value.type === 'text'
            ? `'${value.value}`
            : value.value;
      ops.push({ type: 'setCell', sheet, row, col, input });
      const numberFormat = editor.workbook.format(source.sheet, from, cell.col).numberFormat;
      if (numberFormat)
        ops.push({
          type: 'setFormat',
          sheet,
          range: { startRow: row, endRow: row, startCol: col, endCol: col },
          format: { numberFormat },
        });
    }
  });
  if (selected.length) {
    const tableNames = editor.sheets.flatMap((item) =>
      editor.workbook.tables(item.id).map((table) => table.name),
    );
    ops.push({
      type: 'addTable',
      sheet,
      id: crypto.randomUUID(),
      name: freeTableName(tableNames),
      hasHeader: true,
      range: {
        startRow: 2,
        endRow: selected.length + 2,
        startCol: 0,
        endCol: data.fields.length - 1,
      },
    });
  }
  editor.apply(ops);
}
