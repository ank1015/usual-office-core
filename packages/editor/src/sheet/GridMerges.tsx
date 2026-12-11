// Merged cells, drawn over the grid: each as one cell with its top-left's content and format,
// and no lines inside. The grid leaves out the cells a merge covers.

import {
  type CellFormat,
  type CellRef,
  type CellView,
  type ConditionalFormat,
  type Range,
  toA1,
} from '@usual-office/core/sheets';

import { memo } from 'react';
import { useEditor } from './editor.tsx';
import { FormulaErrorMark } from './FormulaErrorMark.tsx';
import { CellFill } from './CellFill.tsx';
import { fitNumber } from './numberDisplay.ts';
import { isFormula } from './formula/tokens.ts';
import { CellEditor } from './CellEditor.tsx';
import { CellDiagonals } from './GridBorders.tsx';
import { FillHandleMark } from './fill/FillMarks.tsx';
import type { FillHandle } from './fill/useFillHandle.ts';
import { cellLook, TEXT_PADDING } from './cellStyle.ts';
import type { GridAxis } from './gridGeometry.ts';
import { contains, mergesIn, sheetEdges } from './gridSelection.ts';
import { useLinks } from './links/links.ts';
import {
  ConditionMarks,
  effectiveCellFormat,
  withConditionalNumber,
} from './ribbon/CellDecorations.tsx';
import './cellFormat.css';

/**
 * Where a part of the grid is drawn: the rows and columns rendered (`window`), and where on the
 * grid's stage the sheet's top-left corner would be (`left`, `top`), scrolled.
 */
export type GridPlacement = {
  rows: GridAxis;
  cols: GridAxis;
  window: Range;
  left: number;
  top: number;
};

/** A range's box on the stage. */
export function rangeBox({ rows, cols, left, top }: GridPlacement, range: Range) {
  const x = cols.offset(range.startCol);
  const y = rows.offset(range.startRow);
  return {
    left: left + x,
    top: top + y,
    width: cols.offset(range.endCol + 1) - x,
    height: rows.offset(range.endRow + 1) - y,
  };
}

type Props = GridPlacement & {
  merges: Range[];
  ranges: Range[];
  active: CellRef;
  editing: string | undefined;
  /** Where the view ends on the right: the cell editor grows up to it. */
  viewRight: number;
  /** The cells of this pane: a merged cell whose top-left is in another is that pane's, and is
   * only drawn here, as the part of it this pane shows. */
  own: Range;
  fill: FillHandle;
  cellAt: (row: number, col: number) => CellView | undefined;
  formatAt: (row: number, col: number) => CellFormat | undefined;
  conditionAt: (row: number, col: number) => ConditionalFormat | undefined;
};

export const GridMerges = memo(function GridMerges({
  merges,
  ranges,
  active,
  editing,
  viewRight,
  own,
  fill,
  cellAt,
  formatAt,
  conditionAt,
  ...at
}: Props) {
  const links = useLinks();
  const { showFormulas } = useEditor();
  return mergesIn(merges, at.window).map((merge) => {
    const { startRow: row, startCol: col } = merge;
    const cell = cellAt(row, col);
    const input = cell?.input;
    const asFormula = showFormulas && isFormula(input);
    const value =
      asFormula && input !== undefined ? { type: 'text' as const, value: input } : cell?.value;
    const isActive = row === active.row && col === active.col;
    const shown = isActive && editing !== undefined;
    const box = rangeBox(at, merge);
    const condition = conditionAt(row, col);
    const renderedCell = withConditionalNumber(cell, condition);
    const format = effectiveCellFormat(formatAt(row, col), condition);
    const text = shown
      ? editing
      : asFormula
        ? input
        : condition?.hideValue
          ? undefined
          : format?.wrap === 'shrink'
            ? renderedCell?.display
            : fitNumber(renderedCell, format, box.width);
    const look = cellLook(format, value, text, shown ? undefined : box.width);
    const label =
      !asFormula && renderedCell?.fill !== undefined && text === renderedCell.display ? (
        <CellFill fill={renderedCell.fill} />
      ) : (
        (look.shown ?? text)
      );
    const textStyle = {
      ...look.text,
      paddingInline: Math.min(TEXT_PADDING, (box.width - 1) / 2),
      ...(!asFormula && renderedCell?.color ? { color: renderedCell.color } : {}),
    };
    const kind = value?.type === 'error' ? 'formula-error' : (value?.type ?? '');
    let selected = false;
    let edges = '';
    for (const range of ranges) {
      if (range.startRow > merge.endRow || range.endRow < merge.startRow) continue;
      if (range.startCol > merge.endCol || range.endCol < merge.startCol) continue;
      selected = true;
      if (merge.startRow === range.startRow) edges += ' edge-top';
      if (merge.endRow === range.endRow) edges += ' edge-bottom';
      if (merge.startCol === range.startCol) edges += ' edge-left';
      if (merge.endCol === range.endCol) edges += ' edge-right';
    }
    edges += sheetEdges(at.rows, at.cols, row, col);
    const className = `grid-cell grid-merged ${shown ? 'editing' : kind}${isActive ? ' active-cell' : ''}${edges}${links.has(`${row}:${col}`) ? ' linked' : ''}`;
    if (!contains(own, row, col)) {
      // Crossing the frozen rows or columns: the part in this pane, drawn, not a cell again.
      return (
        <div
          key={`${row}:${col}`}
          aria-hidden="true"
          aria-selected={selected}
          className={`${className} grid-merge-part`}
          style={{ ...look.box, ...box }}
        >
          <ConditionMarks condition={condition} />
          <CellDiagonals format={format} />
          {text && !shown ? <span style={textStyle}>{label}</span> : null}
        </div>
      );
    }
    return (
      <div key={`${row}:${col}`} role="row" aria-rowindex={row + 2} className="grid-merge-row">
        <div
          role="gridcell"
          aria-colindex={col + 2}
          aria-label={toA1(row, col)}
          aria-selected={selected}
          aria-rowspan={merge.endRow - row + 1}
          aria-colspan={merge.endCol - col + 1}
          className={className}
          style={{ ...look.box, ...box }}
        >
          <ConditionMarks condition={condition} />
          <CellDiagonals format={format} />
          {shown ? (
            <CellEditor
              text={editing}
              look={look}
              width={box.width}
              height={box.height}
              room={viewRight - box.left}
            />
          ) : text ? (
            <span style={textStyle}>{label}</span>
          ) : null}
          {isActive && !shown && value?.type === 'error' && text ? (
            <FormulaErrorMark message={text} />
          ) : null}
          <FillHandleMark fill={fill} row={merge.endRow} col={merge.endCol} />
        </div>
      </div>
    );
  });
});
