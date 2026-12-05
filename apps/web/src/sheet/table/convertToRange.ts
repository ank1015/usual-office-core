// Leave the visible table style on the range as ordinary cell formatting. Apply bands
// across whole rows/columns, then put explicit cell formatting and borders back on top.
import type {
  Border,
  BorderPatch,
  CellFormat,
  Op,
  Range,
  TableView,
} from '@usual-office/core/sheets';
import type { Editor } from '../editor.tsx';
import { sameRange } from '../gridSelection.ts';
import { setLinesOp } from '../sheetData.ts';
import { dataStart, tableColor } from './tableModel.ts';
import { tablePalette } from './tableStyles.ts';
import { tableDataRange } from './tableTotals.ts';

function line(rule: string): Border {
  const [width, style, color] = rule.split(' ');
  return {
    style:
      style === 'double'
        ? 'double'
        : width === '3px'
          ? 'solidThick'
          : width === '2px'
            ? 'solidMedium'
            : 'solid',
    color: (color ?? width ?? '#000000')
      .replace(/^white$/, '#ffffff')
      .replace(/^black$/, '#000000'),
  };
}

export function convertToRange(editor: Editor, table: TableView) {
  const { sheet, view } = editor;
  const { style, range } = table;
  const p = tablePalette(style.preset, tableColor(table), style.cleared);
  const ops: Op[] = [];
  const format = (area: Range, patch: CellFormat) =>
    ops.push({ type: 'setFormat', sheet, range: area, format: patch });
  const border = (area: Range, rule: string, ...sides: (keyof BorderPatch)[]) => {
    if (rule)
      ops.push({
        type: 'setBorders',
        sheet,
        range: area,
        borders: Object.fromEntries(sides.map((side) => [side, line(rule)])),
      });
  };
  const data = { ...tableDataRange(table), startRow: dataStart(table) };
  if (data.startRow <= data.endRow) {
    format(data, { fillColor: p.body, textColor: p.text });
    if (p.body !== p.band) {
      if (style.showRowStripes !== false)
        for (let row = data.startRow + (style.preset ? 0 : 1); row <= data.endRow; row += 2)
          format({ ...data, startRow: row, endRow: row }, { fillColor: p.band });
      if (style.showColumnStripes)
        for (let col = data.startCol; col <= data.endCol; col += 2)
          format({ ...data, startCol: col, endCol: col }, { fillColor: p.band });
    }
    for (const [on, col] of [
      [style.showFirstColumn, data.startCol],
      [style.showLastColumn, data.endCol],
    ] as const) {
      if (on)
        format(
          { ...data, startCol: col, endCol: col },
          {
            bold: true,
            ...(p.column ? { fillColor: p.column, textColor: p.columnText } : {}),
          },
        );
    }
    border(
      data,
      p.grid || p.horizontal || (style.showRowStripes !== false ? p.stripeRule : ''),
      'innerHorizontal',
    );
    border(data, p.grid || (style.showColumnStripes ? p.stripeRule : ''), 'innerVertical');
    if (p.outlineSides) border(data, p.outline, 'left', 'right');
    border(data, p.outline, 'bottom');
  }
  if (table.hasHeader) {
    const header = { ...range, endRow: range.startRow };
    format(header, { fillColor: p.header, textColor: p.headerText, bold: p.headerBold });
    border(header, p.headerRule, 'bottom');
  }
  if (style.totalRow) {
    const total = { ...range, startRow: range.endRow };
    format(total, { fillColor: p.total, textColor: p.totalText, bold: true });
    border(total, p.totalRule, 'top');
  }
  for (const region of view.formats.within(range)) format(region.range, region.format);
  for (const vertical of [false, true]) {
    const area = vertical
      ? { ...range, endCol: range.endCol + 1 }
      : { ...range, endRow: range.endRow + 1 };
    for (const region of view.borders.within(area, vertical)) {
      const r = region.range;
      const rows: [number, number] = [r.startRow, r.endRow];
      const cols: [number, number] = [r.startCol, r.endCol];
      ops.push(
        setLinesOp(sheet, vertical, vertical ? cols : rows, vertical ? rows : cols, region.border),
      );
    }
  }
  const filter = editor.workbook.filter(sheet);
  if (filter && sameRange(filter.range, tableDataRange(table)))
    ops.push({ type: 'setFilter', sheet, range: null });
  ops.push({ type: 'removeTable', table: table.id });
  return editor.apply(ops);
}
