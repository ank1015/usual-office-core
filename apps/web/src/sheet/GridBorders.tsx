// Cell borders, drawn over the cells and their gridlines, on the lines between cells: each
// with its colour, width and style. Lines inside a merged cell are not drawn.

import type { Border, CellFormat, Range } from '@usual-office/core/sheets';
import { type CSSProperties, memo } from 'react';

import type { GridPlacement } from './GridMerges.tsx';
import { mergesIn, sameRange } from './gridSelection.ts';
import type { CellBorders } from './sheetData.ts';
import './cellFormat.css';

/** How thick each style is drawn, in pixels. */
const WIDTH: Record<Border['style'], number> = {
  hairline: 0.5,
  solid: 1,
  solidMedium: 2,
  solidThick: 3,
  dashed: 1,
  dotted: 1,
  double: 3,
};

function stroke({ style, color }: Border, horizontal: boolean): CSSProperties {
  const along = horizontal ? 'to right' : 'to bottom';
  switch (style) {
    case 'dashed':
      return {
        background: `repeating-linear-gradient(${along}, ${color} 0 4px, transparent 4px 7px)`,
      };
    case 'dotted':
      return {
        background: `repeating-linear-gradient(${along}, ${color} 0 1px, transparent 1px 2px)`,
      };
    case 'double':
      return horizontal
        ? { borderBlock: `1px solid ${color}`, background: 'white' }
        : { borderInline: `1px solid ${color}`, background: 'white' };
    default:
      return { background: color };
  }
}

type Props = GridPlacement & { borders: CellBorders; merges: Range[] };

/** Drawn again only when the borders or where they are drawn change: not for a key typed. */
export const GridBorders = memo(
  function GridBorders({ borders, merges, ...at }: Props) {
    const { rows, cols, window, left, top } = at;
    const inside = mergesIn(merges, window);
    const lines: { key: string; style: CSSProperties }[] = [];

    // The lines above the window's rows and the one under its last; the window is a screenful,
    // so a line on a whole column is only its edges in view.
    const horizontal = borders.horizontalIn({ ...window, endRow: window.endRow + 1 });
    for (const edge of horizontal) {
      const { row, col, border } = edge;
      if (
        inside.some(
          (m) => m.startRow < row && row <= m.endRow && m.startCol <= col && col <= m.endCol,
        )
      )
        continue;
      const width = WIDTH[border.style];
      // The gridline above a row is the last pixel of the row before it.
      const y = Math.max(
        top + rows.offset(row) - 1 - Math.floor(width / 2),
        row === 0 ? top : -Infinity,
      );
      const x = left + cols.offset(col) - 1;
      lines.push({
        key: `h${row}:${col}`,
        style: {
          top: y,
          left: Math.max(x, col === 0 ? left : -Infinity),
          width: left + cols.offset(col + 1) - Math.max(x, col === 0 ? left : -Infinity),
          height: width,
          ...stroke(border, true),
        },
      });
    }

    const vertical = borders.verticalIn({ ...window, endCol: window.endCol + 1 });
    for (const edge of vertical) {
      const { row, col, border } = edge;
      if (
        inside.some(
          (m) => m.startCol < col && col <= m.endCol && m.startRow <= row && row <= m.endRow,
        )
      )
        continue;
      const width = WIDTH[border.style];
      const x = Math.max(
        left + cols.offset(col) - 1 - Math.floor(width / 2),
        col === 0 ? left : -Infinity,
      );
      const y = Math.max(top + rows.offset(row) - 1, row === 0 ? top : -Infinity);
      lines.push({
        key: `v${row}:${col}`,
        style: {
          left: x,
          top: y,
          width,
          height: top + rows.offset(row + 1) - y,
          ...stroke(border, false),
        },
      });
    }

    if (lines.length === 0) return null;
    return (
      <div className="grid-borders" aria-hidden="true">
        {lines.map(({ key, style }) => (
          <div key={key} style={style} />
        ))}
      </div>
    );
  },
  (a, b) =>
    a.borders === b.borders &&
    a.merges === b.merges &&
    a.rows === b.rows &&
    a.cols === b.cols &&
    a.left === b.left &&
    a.top === b.top &&
    sameRange(a.window, b.window),
);

/** The two diagonals are direct formats on the cell and never cross its neighbours. */
export function CellDiagonals({ format }: { format: CellFormat | undefined }) {
  const edges = [format?.diagonalUp, format?.diagonalDown];
  if (edges.every((edge) => edge === undefined)) return null;
  return (
    <svg
      className="grid-cell-diagonals"
      viewBox="0 0 100 100"
      preserveAspectRatio="none"
      aria-hidden="true"
    >
      {edges.map((border, side) => {
        if (border === undefined) return null;
        const ascending = side === 0;
        const double = border.style === 'double';
        const dash =
          border.style === 'dotted' ? '1 1' : border.style === 'dashed' ? '4 3' : undefined;
        const y1 = ascending ? 100 : 0;
        const dy = ascending ? -100 : 100;
        return (
          <path
            key={side}
            d={double ? `M0 ${y1 - 5}l100 ${dy}M0 ${y1 + 5}l100 ${dy}` : `M0 ${y1}l100 ${dy}`}
            fill="none"
            stroke={border.color}
            strokeWidth={double ? 1 : WIDTH[border.style]}
            strokeDasharray={dash}
            vectorEffect="non-scaling-stroke"
          />
        );
      })}
    </svg>
  );
}
