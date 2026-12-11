import type {
  Border,
  BorderLines,
  DocCell,
  DocTable,
  DocTableStyle,
} from '@usual-office/core/docs';
import type { CSSProperties } from 'react';
import { cellSettings } from './commands.ts';

export const borders = [
  'All Borders',
  'Outside Borders',
  'Inside Borders',
  'No Border',
  'Top Border',
  'Bottom Border',
  'Left Border',
  'Right Border',
  'Inside Horizontal Border',
  'Inside Vertical Border',
] as const;
export function setBorders(
  mode: (typeof borders)[number],
  border: Border = { color: '#000000', style: 'solid' },
  defaultColor?: string,
) {
  return cellSettings((p, bounds) => {
    const lines: BorderLines = { horizontal: [], vertical: [] };
    const positional = borders.indexOf(mode) >= 4;
    const outside = [
      p.row === bounds.top,
      p.bottom === bounds.bottom,
      p.col === bounds.left,
      p.right === bounds.right,
    ];
    for (const [i, side] of [
      'Top Border',
      'Bottom Border',
      'Left Border',
      'Right Border',
    ].entries()) {
      const horizontal = i < 2,
        edge = i % 2;
      const axis = horizontal ? 'horizontal' : 'vertical';
      const here = horizontal ? 'row' : 'col';
      let pen: Border | undefined;
      if (positional)
        pen = p.cell.borders
          ? p.cell.borders[axis].find((e) => e[here] === edge)?.border
          : defaultColor
            ? { style: 'solid', color: defaultColor }
            : undefined;
      if (
        mode === 'All Borders' ||
        (outside[i] && (mode === 'Outside Borders' || mode === side)) ||
        (!outside[i] &&
          (mode === 'Inside Borders' ||
            mode === (horizontal ? 'Inside Horizontal Border' : 'Inside Vertical Border')))
      )
        pen = border;
      if (pen)
        lines[axis].push({ row: horizontal ? edge : 0, col: horizontal ? 0 : edge, border: pen });
    }
    return { borders: lines };
  });
}

export const styleOptions = [
  ['Header Row', 32],
  ['Total Row', 64],
  ['First Column', 128],
  ['Last Column', 256],
  ['Banded Rows', 512],
  ['Banded Columns', 1024],
] as const;
export function condition(
  table: Pick<DocTable, 'look' | 'wordStyle'> & {
    columns: { length: number };
    rows: { length: number };
  },
  row: number,
  col: number,
  style: DocTableStyle | undefined,
) {
  const flags = table.look ?? 0x420;
  const conditions = table.wordStyle?.conditions;
  const keys = ['wholeTable'];
  if (!(flags & 1024))
    keys.push((col - Number(!!(flags & 128))) % 2 === 0 ? 'band1Vert' : 'band2Vert');
  if (!(flags & 512))
    keys.push((row - Number(!!(flags & 32))) % 2 === 0 ? 'band1Horz' : 'band2Horz');
  if (flags & 128 && col === 0) keys.push('firstCol');
  if (flags & 256 && col === table.columns.length - 1) keys.push('lastCol');
  if (flags & 64 && row === table.rows.length - 1) keys.push('lastRow');
  if (flags & 32 && row === 0) keys.push('firstRow');
  let result: NonNullable<DocTable['wordStyle']>['conditions'][string] = {};
  for (const key of keys) {
    if (conditions) {
      result = { ...result, ...conditions[key] };
      continue;
    }
    if (key === 'band1Horz' || key === 'band1Vert') {
      if (style?.bandFill) result.fill = style.bandFill;
    }
    if (['firstRow', 'lastRow', 'firstCol', 'lastCol'].includes(key)) {
      if (style?.headerFill) result.fill = style.headerFill;
      if (style?.headerColor) result.color = style.headerColor;
      if (style?.headerFill || style?.bandFill) result.bold = true;
    }
  }
  return result;
}
function stroke(border: Border | undefined) {
  if (!border) return 'hidden';
  const { color, style } = border;
  if (border.weight)
    return border.weight / 8 + 'pt ' + (style.startsWith('solid') ? 'solid' : style) + ' ' + color;
  if (style === 'solidMedium') return '2px solid ' + color;
  if (style === 'solidThick') return '3px solid ' + color;
  return (style === 'double' ? '3px ' : '1px ') + style + ' ' + color;
}
export function cellLook(
  cell: DocCell,
  format: ReturnType<typeof condition>,
  style: DocTableStyle | undefined,
): CSSProperties {
  const lines = cell.borders ?? format.borders;
  const defaultLine = style?.borderColor ? '1px solid ' + style.borderColor : 'none';
  return {
    borderTop: lines ? stroke(lines.horizontal.find((e) => e.row === 0)?.border) : defaultLine,
    borderBottom: lines ? stroke(lines.horizontal.find((e) => e.row === 1)?.border) : defaultLine,
    borderLeft: lines ? stroke(lines.vertical.find((e) => e.col === 0)?.border) : defaultLine,
    borderRight: lines ? stroke(lines.vertical.find((e) => e.col === 1)?.border) : defaultLine,
    backgroundColor: cell.shading ?? format.fill,
    verticalAlign: cell.vAlign ?? 'top',
  };
}
