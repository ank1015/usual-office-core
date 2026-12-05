import type { CellFormat, ConditionalFormat, Range, Workbook } from '@usual-office/core/sheets';
import { useMemo } from 'react';

import { cellKey, useEditor } from '../editor.tsx';

export function useConditionalWindow(window: Range | undefined) {
  const { workbook, sheet, version } = useEditor();
  const startRow = window?.startRow,
    endRow = window?.endRow;
  const startCol = window?.startCol,
    endCol = window?.endCol;
  return useMemo(
    () => readConditions(workbook, sheet, version, startRow, endRow, startCol, endCol),
    [workbook, sheet, version, startRow, endRow, startCol, endCol],
  );
}

function readConditions(
  workbook: Workbook,
  sheet: string,
  _version: number,
  startRow: number | undefined,
  endRow: number | undefined,
  startCol: number | undefined,
  endCol: number | undefined,
) {
  if (
    startRow === undefined ||
    endRow === undefined ||
    startCol === undefined ||
    endCol === undefined ||
    (endRow - startRow + 1) * (endCol - startCol + 1) > 1_000_000
  )
    return new Map<string, ConditionalFormat>();
  return new Map(
    workbook
      .conditionalFormats(sheet, { startRow, startCol, endRow, endCol })
      .map((entry) => [cellKey(entry.row, entry.col), entry]),
  );
}

export function effectiveCellFormat(
  style: CellFormat | undefined,
  condition: ConditionalFormat | undefined,
): CellFormat | undefined {
  if (!condition?.format) return style;
  return Object.fromEntries(
    Object.entries({ ...style, ...condition.format }).filter(([, value]) => value !== null),
  ) as CellFormat;
}

export function ConditionMarks({ condition }: { condition: ConditionalFormat | undefined }) {
  if (!condition) return null;
  const { dataBar, icon } = condition;
  const marker = icon
    ? icon.set.toLowerCase().includes('arrow')
      ? ['↓', '→', '↑', '↑', '↑'][icon.index]
      : '●'
    : '';
  return (
    <>
      {dataBar ? (
        <span
          className="cell-data-bar"
          aria-hidden="true"
          style={{
            left: `${(dataBar.axis + Math.min(0, dataBar.fraction)) * 100}%`,
            width: `${Math.abs(dataBar.fraction) * 100}%`,
            background: dataBar.color,
          }}
        />
      ) : null}
      {icon ? (
        <span className="cell-condition-icon" data-index={icon.index} aria-hidden="true">
          {marker}
        </span>
      ) : null}
    </>
  );
}
