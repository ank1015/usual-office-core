import {
  type CellFormat,
  type CellView,
  type ConditionalFormat,
  formatNumber,
  type Range,
  type Workbook,
} from '@usual-office/core/sheets';
import { useMemo } from 'react';

import { cellKey, useEditor } from '../editor.tsx';
import { ConditionalIcon } from './ConditionalIcon.tsx';
import { barFill, borderStroke } from './home/conditionalVisuals.tsx';

const EMPTY_CONDITIONS = new Map<string, ConditionalFormat>();
let rulesCache:
  { workbook: Workbook; sheet: string; rulesVersion: number; hasRules: boolean } | undefined;

function hasConditionalRules(workbook: Workbook, sheet: string, rulesVersion: number): boolean {
  if (
    rulesCache &&
    rulesCache.workbook === workbook &&
    rulesCache.sheet === sheet &&
    rulesCache.rulesVersion === rulesVersion
  ) {
    return rulesCache.hasRules;
  }
  const hasRules = workbook.conditionalRules(sheet).length > 0;
  rulesCache = { workbook, sheet, rulesVersion, hasRules };
  return hasRules;
}

export function useConditionalWindow(window: Range | undefined) {
  const { workbook, sheet, version, parts } = useEditor();
  const hasRules = hasConditionalRules(workbook, sheet, parts.conditionalRules);
  const startRow = window?.startRow,
    endRow = window?.endRow;
  const startCol = window?.startCol,
    endCol = window?.endCol;
  return useMemo(
    () =>
      hasRules
        ? readConditions(workbook, sheet, version, startRow, endRow, startCol, endCol)
        : EMPTY_CONDITIONS,
    [hasRules, workbook, sheet, version, startRow, endRow, startCol, endCol],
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
    return EMPTY_CONDITIONS;
  const entries = workbook.conditionalFormats(sheet, { startRow, startCol, endRow, endCol });
  if (entries.length === 0) return EMPTY_CONDITIONS;
  return new Map(entries.map((entry) => [cellKey(entry.row, entry.col), entry]));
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

/** Give the grid's number fitter the display, color and fill from a matching rule. */
export function withConditionalNumber(
  cell: CellView | undefined,
  condition: ConditionalFormat | undefined,
) {
  const format = condition?.format?.numberFormat;
  if (!cell || cell.value.type !== 'number' || format === undefined) return cell;
  const shown = formatNumber(cell.value.value, format ?? undefined);
  const { color: _color, fill: _fill, ...view } = cell;
  return {
    ...view,
    display: shown.text,
    formattedNumber: (format?.kind ?? 'automatic') !== 'automatic' || format?.pattern !== undefined,
    ...(shown.color === undefined ? {} : { color: shown.color }),
    ...(shown.fill === undefined ? {} : { fill: shown.fill }),
  };
}

export function ConditionMarks({ condition }: { condition: ConditionalFormat | undefined }) {
  if (!condition) return null;
  const { border, dataBar, icon } = condition;
  return (
    <>
      {border ? (
        <span
          className="cell-condition-border"
          aria-hidden="true"
          style={{ border: borderStroke(border) }}
        />
      ) : null}
      {dataBar ? (
        <span
          className="cell-data-bar-track"
          data-legacy={dataBar.legacy ? '' : undefined}
          aria-hidden="true"
        >
          {dataBar.fraction !== 0 ? (
            <span
              className="cell-data-bar"
              style={{
                left: `${(dataBar.axis + Math.min(0, dataBar.fraction)) * 100}%`,
                width: `${Math.abs(dataBar.fraction) * 100}%`,
                background: barFill(dataBar.color, dataBar.gradient === true, dataBar.fraction < 0),
                // Excel 2007's bars fade out with no border.
                border:
                  dataBar.gradient && !dataBar.legacy ? `1px solid ${dataBar.color}` : undefined,
              }}
            />
          ) : null}
          {dataBar.axis > 0 && dataBar.axis < 1 ? (
            <span className="cell-data-bar-axis" style={{ left: `${dataBar.axis * 100}%` }} />
          ) : null}
        </span>
      ) : null}
      {icon ? <ConditionalIcon className="cell-condition-icon" icon={icon} /> : null}
    </>
  );
}
