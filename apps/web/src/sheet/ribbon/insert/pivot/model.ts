// What the PivotTable parts share: a pivot's fields and their captions as Excel writes them
// ("Sum of Sales"), its source's range, and changing which areas its fields are in.

import {
  type PivotAggregate,
  type PivotMeasure,
  type PivotTable,
  type Range,
  type Value,
  formatNumber,
  type Workbook,
} from '@usual-office/core/sheets';

import { display } from '../../../clipboard.ts';
import { isDateFormat } from '../../../filter/filterRules.ts';
import type { Editor } from '../../../editor.tsx';

/** Excel's names for "Summarize value field by", in its order. */
export const AGGREGATES: { value: PivotAggregate; label: string }[] = [
  { value: 'sum', label: 'Sum' },
  { value: 'count', label: 'Count' },
  { value: 'average', label: 'Average' },
  { value: 'max', label: 'Max' },
  { value: 'min', label: 'Min' },
  { value: 'product', label: 'Product' },
  { value: 'countNumbers', label: 'Count Numbers' },
  { value: 'standardDeviation', label: 'StdDev' },
  { value: 'standardDeviationPopulation', label: 'StdDevp' },
  { value: 'variance', label: 'Var' },
  { value: 'variancePopulation', label: 'Varp' },
];

/** How a value field's caption names its summary: "Count Numbers" is "Count" there. */
const CAPTION: Record<PivotAggregate, string> = {
  sum: 'Sum',
  count: 'Count',
  average: 'Average',
  max: 'Max',
  min: 'Min',
  product: 'Product',
  countNumbers: 'Count',
  standardDeviation: 'StdDev',
  standardDeviationPopulation: 'StdDevp',
  variance: 'Var',
  variancePopulation: 'Varp',
};

/** A value field's caption: its custom name, or "Sum of Sales". */
export function measureName(
  measure: Pick<PivotMeasure, 'field' | 'aggregate'> & { name?: string | undefined },
  fields: string[],
) {
  return measure.name ?? `${CAPTION[measure.aggregate]} of ${fields[measure.field] ?? 'Value'}`;
}

export type Area = 'filters' | 'columns' | 'rows' | 'values';

export const AREAS = [
  { area: 'filters', label: 'Filters', icon: 'insert:area-filters', move: 'Move to Filters' },
  { area: 'columns', label: 'Columns', icon: 'insert:area-columns', move: 'Move to Columns' },
  { area: 'rows', label: 'Rows', icon: 'insert:area-rows', move: 'Move to Rows' },
  { area: 'values', label: 'Values', icon: 'insert:area-values', move: 'Move to Values' },
] as const;

/** The fields of an area, in order: field indexes (a value field's index in `measures`). */
export function areaItems(pivot: PivotTable, area: Area): number[] {
  switch (area) {
    case 'filters':
      return pivot.filters.map((f) => f.field);
    case 'columns':
      return pivot.columns;
    case 'rows':
      return pivot.rows;
    case 'values':
      return pivot.measures.map((m) => m.field);
  }
}

/** The pivot without a field in an area (at `index` there). */
function without(pivot: PivotTable, area: Area, index: number): PivotTable {
  const drop = <T>(list: T[]) => list.filter((_, i) => i !== index);
  switch (area) {
    case 'filters':
      return { ...pivot, filters: drop(pivot.filters) };
    case 'columns':
      return { ...pivot, columns: drop(pivot.columns) };
    case 'rows':
      return { ...pivot, rows: drop(pivot.rows) };
    case 'values': {
      const measures = drop(pivot.measures);
      const sort = pivot.sort;
      // A sort by a value field that goes is by the labels then; a later one moves up.
      const next =
        sort?.measure === undefined
          ? sort
          : sort.measure === index
            ? { descending: sort.descending }
            : sort.measure > index
              ? { ...sort, measure: sort.measure - 1 }
              : sort;
      return next === undefined ? { ...pivot, measures } : { ...pivot, measures, sort: next };
    }
  }
}

/**
 * The value filters of `before`, carried to `after`: each follows its value field to its new
 * place, and goes with its value field or with its field from Rows and Columns.
 */
function carryValueFilters(before: PivotTable, after: PivotTable): PivotTable {
  const kept = (before.valueFilters ?? []).flatMap((filter) => {
    const measure = after.measures.indexOf(before.measures[filter.measure] as PivotMeasure);
    const labelled = after.rows.includes(filter.field) || after.columns.includes(filter.field);
    return measure === -1 || !labelled ? [] : [{ ...filter, measure }];
  });
  const { valueFilters: _carried, labelFilters: _labels, ...rest } = after;
  const labelFilters = (after.labelFilters ?? []).filter(
    (filter) => after.rows.includes(filter.field) || after.columns.includes(filter.field),
  );
  return {
    ...rest,
    ...(kept.length ? { valueFilters: kept } : {}),
    ...(labelFilters.length ? { labelFilters } : {}),
  };
}

/** Whether a source column is numbers, as Excel guesses a value field's summary. */
export type FieldKinds = (field: number) => 'number' | 'date' | 'text';

/**
 * Puts a field in an area at `at` (the end when not given), from where it was (`from`), or
 * new. A field is in one of Filters, Columns and Rows at a time; Values may have it as well,
 * as often as wanted.
 */
export function placeField(
  pivot: PivotTable,
  field: number,
  to: Area,
  at: number | undefined,
  kinds: FieldKinds,
  from?: { area: Area; index: number },
): PivotTable {
  let next = from === undefined ? pivot : without(pivot, from.area, from.index);
  let position = at;
  if (from !== undefined && from.area === to && position !== undefined && position > from.index)
    position -= 1;
  if (to !== 'values') {
    // Out of the other labelled areas, as Excel moves it.
    for (const area of ['filters', 'columns', 'rows'] as const) {
      const index = areaItems(next, area).indexOf(field);
      if (index !== -1) {
        if (area === to && position !== undefined && index < position) position -= 1;
        next = without(next, area, index);
      }
    }
  }
  const insert = <T>(list: T[], item: T) => {
    const copy = [...list];
    copy.splice(position ?? copy.length, 0, item);
    return copy;
  };
  switch (to) {
    case 'filters':
      return carryValueFilters(pivot, {
        ...next,
        filters: insert(next.filters, { field, selected: [] }),
      });
    case 'columns':
      return carryValueFilters(pivot, { ...next, columns: insert(next.columns, field) });
    case 'rows':
      return carryValueFilters(pivot, { ...next, rows: insert(next.rows, field) });
    case 'values': {
      const moved = from?.area === 'values' ? pivot.measures[from.index] : undefined;
      const measure: PivotMeasure = moved ?? {
        field,
        aggregate: kinds(field) === 'number' ? 'sum' : 'count',
      };
      return carryValueFilters(pivot, { ...next, measures: insert(next.measures, measure) });
    }
  }
}

/** Takes a field out of an area. */
export function removeField(pivot: PivotTable, area: Area, index: number) {
  return carryValueFilters(pivot, without(pivot, area, index));
}

/** Takes a field out of every area: unchecking it in the field list. */
export function removeEverywhere(pivot: PivotTable, field: number): PivotTable {
  let next = pivot;
  for (const { area } of AREAS) {
    for (let i = areaItems(next, area).length - 1; i >= 0; i--) {
      if (areaItems(next, area)[i] === field) next = without(next, area, i);
    }
  }
  return carryValueFilters(pivot, next);
}

/** Whether a field is in any area. */
export function fieldUsed(pivot: PivotTable, field: number) {
  return AREAS.some(({ area }) => areaItems(pivot, area).includes(field));
}

/** The pivot's source: its sheet, its range (header row first) and whether it has a header. */
export function sourceOf(
  editor: Pick<Editor, 'sheets' | 'workbook'>,
  pivot: PivotTable,
): { sheet: string; range: Range } | undefined {
  const source = pivot.source;
  if (source.type === 'range') return { sheet: source.sheet, range: source.range };
  if (source.type === 'table') {
    for (const sheet of editor.sheets) {
      const table = editor.workbook.tables(sheet.id).find((t) => t.id === source.table);
      if (table !== undefined) return { sheet: sheet.id, range: table.range };
    }
  }
  return undefined;
}

// Workbook reads depend on its edit version because apply mutates it in place.
export function readKinds(
  workbook: Workbook,
  source: { sheet: string; range: Range } | undefined,
  _version: number,
): FieldKinds {
  if (source === undefined) return () => 'text';
  const { range } = source;
  const numbers = new Map<number, { numbers: number; dates: number; others: number }>();
  for (const cell of workbook.cells(source.sheet)) {
    if (
      cell.row <= range.startRow ||
      cell.row > range.endRow ||
      cell.col < range.startCol ||
      cell.col > range.endCol
    )
      continue;
    const field = cell.col - range.startCol;
    const count = numbers.get(field) ?? { numbers: 0, dates: 0, others: 0 };
    if (cell.value.type === 'number') {
      count.numbers++;
      if (isDateFormat(workbook.format(source.sheet, cell.row, cell.col).numberFormat))
        count.dates++;
    } else if (cell.value.type !== 'empty') count.others++;
    numbers.set(field, count);
  }
  return (field) => {
    const count = numbers.get(field);
    if (count === undefined || count.numbers === 0 || count.others > 0) return 'text';
    return count.dates === count.numbers ? 'date' : 'number';
  };
}

/** The name Excel gives a sheet's PivotTable: PivotTable1, PivotTable2… by its place. */
export function pivotName(pivots: PivotTable[], id: string) {
  return (
    pivots.find((p) => p.id === id)?.name ??
    `PivotTable${
      Math.max(
        0,
        pivots.findIndex((p) => p.id === id),
      ) + 1
    }`
  );
}

export function fieldValues(
  editor: Pick<Editor, 'sheets' | 'workbook'>,
  pivot: PivotTable,
  field: number,
): Value[] {
  const source = sourceOf(editor, pivot);
  if (!source) return [];
  const { range } = source;
  const values = new Map<string, Value>();
  let filled = 0;
  for (const cell of editor.workbook.cells(source.sheet)) {
    if (
      cell.col !== range.startCol + field ||
      cell.row <= range.startRow ||
      cell.row > range.endRow ||
      cell.value.type === 'empty'
    )
      continue;
    filled++;
    values.set(JSON.stringify(cell.value), cell.value);
  }
  const ordered = [...values.values()].toSorted((a, b) =>
    a.type === 'number' && b.type === 'number'
      ? a.value - b.value
      : display(a).localeCompare(display(b)),
  );
  return filled < range.endRow - range.startRow ? [...ordered, { type: 'empty' }] : ordered;
}

export function fieldText(value: Value, date: boolean) {
  if (value.type === 'empty') return '(blank)';
  if (date && value.type === 'number')
    return formatNumber(value.value, { kind: 'date', pattern: 'm/d/yyyy' }).text;
  return display(value);
}
