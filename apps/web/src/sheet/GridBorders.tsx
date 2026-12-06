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
  hairline: 1,
  solid: 1,
  solidMedium: 2,
  solidThick: 3,
  dashed: 1,
  dotted: 1,
  dashDot: 1,
  dashDotDot: 1,
  mediumDashed: 2,
  mediumDashDot: 2,
  mediumDashDotDot: 2,
  slantDashDot: 2,
  double: 3,
};

/** Each dashed style's run of dashes and gaps along its line, in pixels, as Excel draws them. */
export const DASHES: Partial<Record<Border['style'], number[]>> = {
  hairline: [1, 1],
  dotted: [1, 1],
  dashed: [3, 1],
  mediumDashed: [5, 1],
  dashDot: [5, 1, 2, 1],
  mediumDashDot: [5, 1, 2, 1],
  dashDotDot: [5, 1, 2, 1, 2, 1],
  mediumDashDotDot: [5, 1, 2, 1, 2, 1],
};

/** A repeating gradient that draws `dashes` (on, off, on, off…) along a line. */
function dashed(color: string, along: string, dashes: number[]) {
  const stops: string[] = [];
  let at = 0;
  dashes.forEach((length, i) => {
    stops.push(`${i % 2 === 0 ? color : 'transparent'} ${at}px ${at + length}px`);
    at += length;
  });
  return `repeating-linear-gradient(${along}, ${stops.join(', ')})`;
}

function stroke({ style, color }: Border, horizontal: boolean): CSSProperties {
  const along = horizontal ? 'to right' : 'to bottom';
  const dashes = DASHES[style];
  if (dashes !== undefined) {
    // Excel's hair line is a fine dotted line: lighter than its dotted one.
    return { background: dashed(color, along, dashes), opacity: style === 'hairline' ? 0.6 : 1 };
  }
  switch (style) {
    case 'slantDashDot': {
      // Two rows offset to slant the dashes: a long dash over a short one.
      const half = horizontal ? '100% 1px' : '1px 100%';
      return {
        backgroundImage: `${dashed(color, along, [7, 1])}, ${dashed(color, along, [3, 1])}`,
        backgroundSize: `${half}, ${half}`,
        backgroundPosition: horizontal ? 'top, bottom' : 'left, right',
        backgroundRepeat: 'no-repeat',
      };
    }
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
        const dash = DASHES[border.style]?.join(' ');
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
