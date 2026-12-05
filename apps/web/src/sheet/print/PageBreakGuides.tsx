import { useMemo } from 'react';

import { useEditor } from '../editor.tsx';
import { type FrozenArea, type GridAxis } from '../gridGeometry.ts';
import type { useGridViewport } from '../useGridViewport.ts';
import { useViewOptions } from '../viewOptions.ts';

type Line = { index: number; manual: boolean };

function placed(manual: number[], starts: number[]): Line[] {
  const automatic = [...new Set(starts)].toSorted((a, b) => a - b).slice(1);
  return [
    ...manual.map((index) => ({ index, manual: true })),
    ...automatic
      .filter((index) => !manual.includes(index))
      .map((index) => ({ index, manual: false })),
  ];
}

function positions(
  lines: Line[],
  axis: GridAxis,
  frozenCount: number,
  frozenSize: number,
  scroll: number,
  size: number,
  header: number,
) {
  return lines.flatMap(({ index, manual }) => {
    const fixed = index < frozenCount;
    const at = header + axis.offset(index) - (fixed ? 0 : scroll);
    return at < header + (fixed ? 0 : frozenSize) || at > size ? [] : [{ index, at, manual }];
  });
}

export function PageBreakGuides({
  rows,
  cols,
  view,
  frozen,
  rowHeader,
  columnHeader,
}: {
  rows: GridAxis;
  cols: GridAxis;
  view: ReturnType<typeof useGridViewport>['view'];
  frozen: FrozenArea;
  rowHeader: number;
  columnHeader: number;
}) {
  const editor = useEditor();
  const { workbook, sheet } = editor;
  const { pageBreaks } = useViewOptions();
  const layout = editor.view.pageLayout;
  const breaks = useMemo(() => {
    const rowStarts: number[] = [];
    const colStarts: number[] = [];
    if (pageBreaks) {
      try {
        for (const page of workbook.printPlan({ sheet, scope: 'sheet' })) {
          const row = page.rows.find(
            (index) =>
              !layout.printTitles?.rows ||
              index < layout.printTitles.rows.start ||
              index > layout.printTitles.rows.end,
          );
          const col = page.columns.find(
            (index) =>
              !layout.printTitles?.columns ||
              index < layout.printTitles.columns.start ||
              index > layout.printTitles.columns.end,
          );
          if (row !== undefined) rowStarts.push(row);
          if (col !== undefined) colStarts.push(col);
        }
      } catch {
        // A print plan can exceed the engine's page limit. Manual breaks still show.
      }
    }
    return {
      rows: placed(layout.rowBreaks, rowStarts),
      cols: placed(layout.columnBreaks, colStarts),
    };
  }, [workbook, sheet, layout, pageBreaks]);
  if (breaks.rows.length === 0 && breaks.cols.length === 0) return null;
  const { x, y } = view;
  return (
    <div className="sheet-page-breaks" aria-hidden="true">
      {positions(
        breaks.rows,
        rows,
        frozen.rows,
        frozen.height,
        y.logical,
        y.size,
        columnHeader,
      ).map(({ index, at, manual }) => (
        <span
          key={index}
          className="sheet-page-break-row"
          data-manual={manual}
          style={{ top: at, insetInlineStart: rowHeader, width: x.size - rowHeader }}
        />
      ))}
      {positions(breaks.cols, cols, frozen.columns, frozen.width, x.logical, x.size, rowHeader).map(
        ({ index, at, manual }) => (
          <span
            key={index}
            className="sheet-page-break-column"
            data-manual={manual}
            style={{ insetInlineStart: at, top: columnHeader, height: y.size - columnHeader }}
          />
        ),
      )}
    </div>
  );
}
