import {
  type CellFormat,
  type CellView,
  type ConditionalFormat,
  type ConditionalRule,
  formatNumber,
  type Range,
  type Sheets,
} from '@usual-office/core/sheets';
import { useMemo, useState } from 'react';

import { cellKey, rangesTouchedSince, useEditor, workbookEpoch } from '../editor.tsx';
import { ConditionalIcon } from './ConditionalIcon.tsx';
import { barFill, borderStroke } from './home/conditionalVisuals.tsx';

const EMPTY_CONDITIONS = new Map<string, ConditionalFormat>();
const EMPTY_RULES: ConditionalRule[] = [];

type CachedRules = {
  workbook: Sheets;
  sheet: string;
  rulesVersion: number;
  rules: ConditionalRule[];
  readsOutside: boolean;
  targets: { sheet: string; range: Range }[];
};

// Shared by every editor on the page: kept by workbook and versions, read again for another.
let rulesCache: CachedRules | undefined;

function ruleMayReadOutside(rule: ConditionalRule): boolean {
  const { effect } = rule;
  if (effect.type === 'cellValue') return true;
  if (effect.type === 'condition') return effect.condition.type === 'customFormula';
  if (effect.type === 'dataBar') {
    return effect.min?.type === 'formula' || effect.max?.type === 'formula';
  }
  if (effect.type === 'colorScale') {
    return effect.stops.some((s) => s.at.type === 'formula');
  }
  if (effect.type === 'icons') {
    return effect.thresholds.some((t) => t.type === 'formula');
  }
  return false;
}

function cachedRules(workbook: Sheets, sheet: string, rulesVersion: number): CachedRules {
  if (
    rulesCache &&
    rulesCache.workbook === workbook &&
    rulesCache.sheet === sheet &&
    rulesCache.rulesVersion === rulesVersion
  ) {
    return rulesCache;
  }
  const read = workbook.conditionalRules(sheet);
  const rules = read.length === 0 ? EMPTY_RULES : read;
  const readsOutside = rules.some(ruleMayReadOutside);
  const targets = readsOutside
    ? []
    : rules.flatMap((rule) => rule.ranges.map((range) => ({ sheet, range })));
  rulesCache = { workbook, sheet, rulesVersion, rules, readsOutside, targets };
  return rulesCache;
}

type WindowCache = {
  workbook: Sheets;
  sheet: string;
  rulesVersion: number;
  cellsVersion: number;
  formatsVersion: number;
  epoch: number;
  startRow: number | undefined;
  endRow: number | undefined;
  startCol: number | undefined;
  endCol: number | undefined;
  map: Map<string, ConditionalFormat>;
};

function createConditionalWindowReader() {
  let prev: WindowCache | undefined;
  return (
    hasRules: boolean,
    rulesInfo: ReturnType<typeof cachedRules>,
    workbook: Sheets,
    sheet: string,
    rulesVersion: number,
    cellsVersion: number,
    formatsVersion: number,
    startRow: number | undefined,
    endRow: number | undefined,
    startCol: number | undefined,
    endCol: number | undefined,
  ): Map<string, ConditionalFormat> => {
    if (!hasRules) {
      prev = undefined;
      return EMPTY_CONDITIONS;
    }
    const epoch = workbookEpoch(workbook);
    if (
      prev &&
      prev.workbook === workbook &&
      prev.sheet === sheet &&
      prev.rulesVersion === rulesVersion &&
      prev.startRow === startRow &&
      prev.endRow === endRow &&
      prev.startCol === startCol &&
      prev.endCol === endCol
    ) {
      if (prev.cellsVersion === cellsVersion && prev.formatsVersion === formatsVersion) {
        return prev.map;
      }
      if (
        !rulesInfo.readsOutside &&
        !rangesTouchedSince(
          workbook,
          sheet,
          prev.epoch,
          epoch,
          prev.cellsVersion,
          cellsVersion,
          rulesInfo.targets,
        )
      ) {
        prev.cellsVersion = cellsVersion;
        prev.formatsVersion = formatsVersion;
        prev.epoch = epoch;
        return prev.map;
      }
    }
    const map = readConditions(workbook, sheet, startRow, endRow, startCol, endCol);
    prev = {
      workbook,
      sheet,
      rulesVersion,
      cellsVersion,
      formatsVersion,
      epoch,
      startRow,
      endRow,
      startCol,
      endCol,
      map,
    };
    return map;
  };
}

const EMPTY_RULES_INFO: CachedRules = {
  workbook: undefined as unknown as Sheets,
  sheet: '',
  rulesVersion: -1,
  rules: EMPTY_RULES,
  readsOutside: false,
  targets: [],
};

export function useConditionalWindow(window: Range | undefined) {
  const { workbook, sheet, sheets, parts } = useEditor();
  const sheetHasRules = sheets.find((s) => s.id === sheet)?.hasConditionalRules ?? true;
  const rulesVersion = parts.conditionalRules;
  const cellsVersion = parts.cells;
  const formatsVersion = parts.formats;
  const rulesInfo = sheetHasRules ? cachedRules(workbook, sheet, rulesVersion) : EMPTY_RULES_INFO;
  const hasRules = sheetHasRules && rulesInfo.rules.length > 0;
  const startRow = window?.startRow;
  const endRow = window?.endRow;
  const startCol = window?.startCol;
  const endCol = window?.endCol;
  const [readWindow] = useState(createConditionalWindowReader);

  return useMemo(
    () =>
      readWindow(
        hasRules,
        rulesInfo,
        workbook,
        sheet,
        rulesVersion,
        cellsVersion,
        formatsVersion,
        startRow,
        endRow,
        startCol,
        endCol,
      ),
    [
      readWindow,
      hasRules,
      rulesInfo,
      workbook,
      sheet,
      rulesVersion,
      cellsVersion,
      formatsVersion,
      startRow,
      endRow,
      startCol,
      endCol,
    ],
  );
}

function readConditions(
  workbook: Sheets,
  sheet: string,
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
  const { color: _color, fill: _fill, ...view } = cell;
  const formattedNumber =
    (format?.kind ?? 'automatic') !== 'automatic' || format?.pattern !== undefined;
  if (condition?.shown !== undefined) {
    return {
      ...view,
      display: condition.shown,
      formattedNumber,
    };
  }
  const shown = formatNumber(cell.value.value, format ?? undefined);
  return {
    ...view,
    display: shown.text,
    formattedNumber,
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
