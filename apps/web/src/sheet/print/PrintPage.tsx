// One printed page: its cells as the grid shows them (formats, borders, merges), on paper.

import {
  toA1,
  type Border,
  type CellView,
  type HeaderFooterRun,
  type PrintPage as Plan,
  type Range,
} from '@usual-office/core';
import type { CSSProperties, ReactNode } from 'react';

import { cellLook } from '../cellStyle.ts';
import { dataUrlForImage } from '../component/bridge.ts';
import { columnWidth, mergeAt, type Page, placeKey, rowHeight } from './pages.ts';

/** The runs of consecutive numbers in a list: a page's rows, frozen rows repeated first. */
function runsOf(items: readonly number[]): [number, number][] {
  const runs: [number, number][] = [];
  for (const item of items.toSorted((a, b) => a - b)) {
    const last = runs.at(-1);
    if (last !== undefined && item <= last[1] + 1) last[1] = Math.max(last[1], item);
    else runs.push([item, item]);
  }
  return runs;
}

const STROKES: Record<Border['style'], { width: number; style: string }> = {
  solid: { width: 1, style: 'solid' },
  solidMedium: { width: 2, style: 'solid' },
  solidThick: { width: 3, style: 'solid' },
  dashed: { width: 1, style: 'dashed' },
  dotted: { width: 1, style: 'dotted' },
  double: { width: 3, style: 'double' },
};

const measure = document.createElement('canvas').getContext('2d');

/** How wide a text is drawn, with its cell's padding. */
function textWidth(text: string, style: CSSProperties) {
  if (measure === null) return Infinity;
  const weight = style.fontWeight ?? 400;
  const italic = style.fontStyle ?? 'normal';
  const size = style.fontSize ?? '10pt';
  measure.font = `${italic} ${weight} ${size} ${style.fontFamily ?? "Calibri, Carlito, 'Helvetica Neue', Arial, sans-serif"}`;
  return measure.measureText(text).width + 8;
}

/** Where each row (or column) of the page starts, and its size. */
function offsets(items: number[], sizeOf: (item: number) => number) {
  const at = new Map<number, { start: number; size: number }>();
  let start = 0;
  for (const item of items) {
    const size = sizeOf(item);
    at.set(item, { start, size });
    start += size;
  }
  return { at, total: start };
}

function Content({
  cell,
  look,
  width,
}: {
  cell: CellView | undefined;
  look: ReturnType<typeof cellLook>;
  width: number | undefined;
}) {
  const text = cell === undefined ? '' : cell.display;
  if (text === '') return null;
  return (
    <span
      className={width === undefined ? undefined : 'print-label'}
      style={{ ...look.text, width }}
    >
      {text}
    </span>
  );
}

export function PrintPage({
  page,
  plan,
  label,
  pageName,
  sides,
}: {
  page: Page;
  plan: Plan;
  label?: string;
  pageName?: string;
  /** The left and right margins, in inches: the header and footer are drawn between them. */
  sides: [number, number];
}) {
  const { sheet, rows, scale } = page;
  const cols = plan.rightToLeft ? page.cols.toReversed() : page.cols;
  const { layout, cells, formats, merges, borders, components } = sheet;
  const y = offsets(rows, (r) => rowHeight(layout, r));
  const x = offsets(cols, (c) => columnWidth(layout, c));
  const onPage = (m: Range) => {
    const pageRows = rows.filter((r) => r >= m.startRow && r <= m.endRow);
    const pageCols = cols.filter((c) => c >= m.startCol && c <= m.endCol);
    return pageRows.length > 0 && pageCols.length > 0 ? { pageRows, pageCols } : undefined;
  };
  const shownMerges = merges.flatMap((m) => {
    const part = onPage(m);
    return part === undefined ? [] : [{ m, ...part }];
  });
  const merged = (row: number, col: number) => mergeAt(sheet, row, col) !== undefined;
  const lines = plan.setup.gridlines ? ' print-gridlines' : '';
  const drawn: ReactNode[] = [];

  for (const row of rows) {
    const top = y.at.get(row);
    if (top === undefined) continue;
    // The cells text runs across: no gridline between them.
    const open = new Set<number>();
    for (const [i, col] of cols.entries()) {
      if (merged(row, col)) continue;
      const left = x.at.get(col);
      if (left === undefined) continue;
      const cell = cells.get(placeKey(row, col));
      const look = cellLook(formats.at(row, col), cell?.value);
      // Text runs on into the empty cells to its right, as in the grid.
      let overflow: number | undefined;
      if (cell?.value.type === 'text' && look.wrap === 'overflow' && look.align === 'left') {
        const needed = textWidth(cell.value.value, look.text);
        let width = left.size;
        let from = col;
        for (const next of cols.slice(i + 1)) {
          if (width >= needed) break;
          const neighbour = cells.get(placeKey(row, next));
          const filled =
            neighbour !== undefined && (neighbour.input !== '' || neighbour.value.type !== 'empty');
          if (filled || merged(row, next)) break;
          open.add(from);
          from = next;
          width += x.at.get(next)?.size ?? 0;
        }
        if (from !== col) overflow = width - 1;
      }
      const error = cell?.value.type === 'error' ? ' print-error' : '';
      drawn.push(
        <div
          key={`${row}:${col}`}
          className={`print-cell${lines}${error}${open.has(col) ? ' print-open' : ''}`}
          style={{
            ...look.box,
            left: left.start,
            top: top.start,
            width: left.size,
            height: top.size,
          }}
        >
          <Content cell={cell} look={look} width={overflow} />
        </div>,
      );
    }
  }

  for (const { m, pageRows, pageCols } of shownMerges) {
    const first = { row: pageRows[0] ?? 0, col: pageCols[0] ?? 0 };
    const last = { row: pageRows.at(-1) ?? 0, col: pageCols.at(-1) ?? 0 };
    const top = y.at.get(first.row)?.start ?? 0;
    const left = x.at.get(first.col)?.start ?? 0;
    const bottom = (y.at.get(last.row)?.start ?? 0) + rowHeight(layout, last.row);
    const right = (x.at.get(last.col)?.start ?? 0) + columnWidth(layout, last.col);
    const cell = cells.get(placeKey(m.startRow, m.startCol));
    const look = cellLook(formats.at(m.startRow, m.startCol), cell?.value);
    drawn.push(
      <div
        key={`merge ${m.startRow}:${m.startCol}`}
        className={`print-cell${lines}`}
        style={{ ...look.box, left, top, width: right - left, height: bottom - top }}
      >
        <Content cell={cell} look={look} width={undefined} />
      </div>,
    );
  }

  const line = (key: string, border: Border, style: CSSProperties, horizontal: boolean) => {
    const stroke = STROKES[border.style];
    const css = `${stroke.width}px ${stroke.style} ${border.color}`;
    drawn.push(
      <div
        key={key}
        className="print-border"
        style={{
          ...style,
          ...(horizontal
            ? { borderTop: css, marginTop: -Math.ceil(stroke.width / 2) }
            : { borderLeft: css, marginLeft: -Math.ceil(stroke.width / 2) }),
        }}
      />,
    );
  };
  // An edge is the top (or left) of its cell, and the bottom (or right) of the one before.
  const edgeAt = (axis: typeof y, index: number) => {
    const before = axis.at.get(index - 1);
    if (before !== undefined) return before.start + before.size;
    return axis.at.get(index)?.start;
  };
  // The lines are read for each run of the page's rows side by side, over its columns: an area
  // as large as the page, whatever the lines' rectangles span (a whole column's, a million rows).
  const firstCol = Math.min(...page.cols);
  const lastCol = Math.max(...page.cols);
  const areas = runsOf(rows).map(([startRow, endRow]) => ({
    startRow,
    endRow,
    startCol: firstCol,
    endCol: lastCol,
  }));
  const horizontal = areas.flatMap((area) =>
    borders.horizontalIn({ ...area, endRow: area.endRow + 1 }),
  );
  const vertical = areas.flatMap((area) =>
    borders.verticalIn({ ...area, endCol: area.endCol + 1 }),
  );
  for (const { row, col, border } of horizontal) {
    const left = x.at.get(col);
    const top = edgeAt(y, row);
    if (left === undefined || top === undefined) continue;
    line(`h ${row}:${col}`, border, { left: left.start, top, width: left.size }, true);
  }
  for (const { row, col, border } of vertical) {
    const top = y.at.get(row);
    const here = x.at.get(col);
    const left = plan.rightToLeft
      ? here
        ? here.start + here.size
        : x.at.get(col - 1)?.start
      : edgeAt(x, col);
    if (top === undefined || left === undefined) continue;
    line(`v ${row}:${col}`, border, { left, top: top.start, height: top.size }, false);
  }

  for (const comp of components) {
    const part = onPage(comp.placement.range);
    if (part === undefined) continue;
    const first = { row: part.pageRows[0] ?? 0, col: part.pageCols[0] ?? 0 };
    const last = { row: part.pageRows.at(-1) ?? 0, col: part.pageCols.at(-1) ?? 0 };
    const top = y.at.get(first.row)?.start ?? 0;
    const left = x.at.get(first.col)?.start ?? 0;
    const bottom = (y.at.get(last.row)?.start ?? 0) + rowHeight(layout, last.row);
    const right = (x.at.get(last.col)?.start ?? 0) + columnWidth(layout, last.col);
    const alt = comp.fallback?.altText || comp.title;
    const image = comp.fallback?.image;
    drawn.push(
      <div
        key={`component ${comp.id}`}
        className="print-component"
        style={{ left, top, width: right - left, height: bottom - top }}
      >
        {image !== undefined ? <img src={dataUrlForImage(image)} alt={alt} /> : <span>{alt}</span>}
      </div>,
    );
  }

  const headWidth = plan.setup.headings ? 36 : 0;
  const headHeight = plan.setup.headings ? 21 : 0;
  return (
    <div
      className="print-page"
      aria-label={label}
      style={{ width: plan.paperWidth, height: plan.paperHeight, page: pageName }}
    >
      <div
        className="planned-page"
        style={{
          left: plan.offsetX,
          top: plan.offsetY,
          filter: plan.setup.color === 'blackAndWhite' ? 'grayscale(1)' : undefined,
        }}
      >
        <div
          className={`print-cells${lines}`}
          style={{
            width: x.total,
            height: y.total,
            left: headWidth * scale,
            top: headHeight * scale,
            transform: `scale(${scale})`,
          }}
        >
          {drawn}
        </div>
        {plan.setup.headings ? (
          <div className="print-headings" style={{ transform: `scale(${scale})` }}>
            {cols.map((col) => (
              <span
                key={`c${col}`}
                style={{
                  left: headWidth + (x.at.get(col)?.start ?? 0),
                  width: x.at.get(col)?.size,
                  height: headHeight,
                }}
              >
                {toA1(0, col).slice(0, -1)}
              </span>
            ))}
            {rows.map((row) => (
              <span
                key={`r${row}`}
                style={{
                  left: 0,
                  top: headHeight + (y.at.get(row)?.start ?? 0),
                  width: headWidth,
                  height: y.at.get(row)?.size,
                }}
              >
                {row + 1}
              </span>
            ))}
          </div>
        ) : null}
      </div>
      {(
        [
          ['header', plan.headerRuns, { top: plan.headerMargin }],
          ['footer', plan.footerRuns, { bottom: plan.footerMargin }],
        ] as const
      ).map(([band, runs, place]) =>
        runs.left.length === 0 && runs.center.length === 0 && runs.right.length === 0 ? null : (
          <div
            key={band}
            className={`print-band print-${band}`}
            style={{ ...place, left: sides[0] * 96, right: sides[1] * 96 }}
          >
            {(['left', 'center', 'right'] as const).map((section) => (
              <div key={section} className="print-section">
                {runs[section].map((run, i) => (
                  <span key={i} style={runStyle(run)}>
                    {run.text}
                  </span>
                ))}
              </div>
            ))}
          </div>
        ),
      )}
    </div>
  );
}

/** A header's or footer's run as its codes format it: bold, italic, lines, script, font, size. */
function runStyle(run: HeaderFooterRun): CSSProperties {
  const lines = [
    run.underline === undefined ? '' : 'underline',
    run.strikethrough ? 'line-through' : '',
  ]
    .filter(Boolean)
    .join(' ');
  const script = run.script !== undefined;
  return {
    fontWeight: run.bold ? 700 : undefined,
    fontStyle: run.italic ? 'italic' : undefined,
    textDecorationLine: lines === '' ? undefined : lines,
    textDecorationStyle: run.underline === 'double' ? 'double' : undefined,
    verticalAlign:
      run.script === 'superscript' ? 'super' : run.script === 'subscript' ? 'sub' : undefined,
    fontFamily: run.font === undefined ? undefined : `"${run.font}", var(--x-cell-font)`,
    // A script's text is smaller, as Excel draws it.
    fontSize:
      run.size === undefined
        ? script
          ? '0.7em'
          : undefined
        : `${run.size * (script ? 0.7 : 1)}pt`,
    color: run.color,
  };
}
