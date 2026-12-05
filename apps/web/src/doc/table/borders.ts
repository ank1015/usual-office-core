import type { Border, BorderLines, DocCell, DocTableStyle } from '@usual-office/core';
import type { CSSProperties } from 'react';
import { cellSettings } from './commands.ts';

export const borders = ['All Borders', 'Outside Borders', 'Inside Borders', 'No Border'] as const;
export function setBorders(mode: (typeof borders)[number]) {
  const edge = (outside: boolean) =>
    mode === 'All Borders' || (outside ? mode === 'Outside Borders' : mode === 'Inside Borders');
  return cellSettings((p, bounds) => {
    const lines: BorderLines = { horizontal: [], vertical: [] };
    const border: Border = { color: '#000000', style: 'solid' };
    if (edge(p.row === bounds.top)) lines.horizontal.push({ row: 0, col: 0, border });
    if (edge(p.bottom === bounds.bottom)) lines.horizontal.push({ row: 1, col: 0, border });
    if (edge(p.col === bounds.left)) lines.vertical.push({ row: 0, col: 0, border });
    if (edge(p.right === bounds.right)) lines.vertical.push({ row: 0, col: 1, border });
    return { borders: lines };
  });
}
function stroke(border: Border | undefined) {
  if (!border) return 'hidden';
  const { color, style } = border;
  if (style === 'solidMedium') return '2px solid ' + color;
  if (style === 'solidThick') return '3px solid ' + color;
  return (style === 'double' ? '3px ' : '1px ') + style + ' ' + color;
}
export function cellLook(
  cell: DocCell,
  row: number,
  style: DocTableStyle | undefined,
): CSSProperties {
  const lines = cell.borders;
  const defaultLine = style?.borderColor ? '1px solid ' + style.borderColor : 'none';
  return {
    borderTop: lines ? stroke(lines.horizontal.find((e) => e.row === 0)?.border) : defaultLine,
    borderBottom: lines ? stroke(lines.horizontal.find((e) => e.row === 1)?.border) : defaultLine,
    borderLeft: lines ? stroke(lines.vertical.find((e) => e.col === 0)?.border) : defaultLine,
    borderRight: lines ? stroke(lines.vertical.find((e) => e.col === 1)?.border) : defaultLine,
    backgroundColor:
      cell.shading ?? (row === 0 ? style?.headerFill : row % 2 === 1 ? style?.bandFill : undefined),
    verticalAlign: cell.vAlign ?? 'top',
  };
}
