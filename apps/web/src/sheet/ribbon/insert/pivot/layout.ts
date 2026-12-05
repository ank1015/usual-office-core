// A PivotTable's report laid out in cells as Excel's compact form does: the report filters on
// top (each "Field | (All)"), a blank row, then the headers ("Row Labels", "Column Labels",
// the value fields' captions), the row items with each outer item's subtotal on its own row and
// its inner items indented under it, and the Grand Total row and column.

import type { PivotData, PivotTable, Value } from '@usual-office/core/sheets';

import { measureName } from './model.ts';

export type ReportCell = {
  text: string;
  kind: 'header' | 'label' | 'value' | 'total' | 'filter' | 'blank';
  /** Bold: headers, outer items, totals. */
  strong?: boolean | undefined;
  /** How deep a row item is, for its indent. */
  depth?: number | undefined;
  /** A ⌄ at the cell's right: Row Labels' sort menu, or a report filter's values. */
  menu?: { type: 'rows' | 'columns' } | { type: 'filter'; index: number } | undefined;
  detail?: { row: Value[]; column: Value[]; measure?: number } | undefined;
  group?: Value[] | undefined;
  /** A number, right-aligned. */
  number?: boolean | undefined;
};

export type ReportLayout =
  | { placeholder: true; filters: ReportCell[][] }
  | { placeholder: false; rows: ReportCell[][]; columns: number };

/** A value as a pivot label shows it: "(blank)" when empty. */
export function labelText(value: Value | undefined, display: (value: Value) => string) {
  if (value === undefined) return '(blank)';
  const text = display(value);
  return text === '' ? '(blank)' : text;
}

/** What a report filter's cell says: (All), the one value, or (Multiple Items). */
export function filterText(selected: Value[], display: (value: Value) => string) {
  if (selected.length === 0) return '(All)';
  if (selected.length === 1) return labelText(selected[0], display);
  return '(Multiple Items)';
}

const header = (text: string, strong = true): ReportCell => ({ text, kind: 'header', strong });

export function layoutReport(
  pivot: PivotTable,
  data: PivotData,
  display: (value: Value) => string,
  number: (value: number | undefined, measure: number) => string,
  label: (value: Value, field: number) => string = display,
): ReportLayout {
  const fields = data.fields;
  const filters: ReportCell[][] = pivot.filters.map((filter, index) => [
    { text: fields[filter.field] ?? '', kind: 'filter', strong: true },
    { text: filterText(filter.selected, display), kind: 'filter', menu: { type: 'filter', index } },
  ]);
  if (filters.length > 0) filters.push([]);
  const R = pivot.rows.length;
  const C = pivot.columns.length;
  const M = pivot.measures.length;
  if (R === 0 && C === 0 && M === 0) return { placeholder: true, filters };

  const groups = C === 0 ? [[] as Value[]] : data.columnLabels;
  const captions = pivot.measures.map((m) => measureName(m, fields));
  const value = (
    n: number | undefined,
    i: number,
    row: Value[] = [],
    column: Value[] = groups[Math.floor(i / Math.max(1, M))] ?? [],
  ): ReportCell => ({
    text: number(n, i % Math.max(1, M)),
    kind: 'value',
    number: true,
    detail: { row, column, measure: i % Math.max(1, M) },
  });
  const totalValue = (
    n: number | undefined,
    i: number,
    row: Value[] = [],
    column?: Value[],
  ): ReportCell => ({
    ...value(n, i, row, column),
    kind: 'total',
    strong: true,
  });
  const rowLabels: ReportCell = { ...header('Row Labels'), menu: { type: 'rows' } };
  const labelColumn = R > 0 || C > 0;
  const rows: ReportCell[][] = [];

  // Headers.
  const groupName = (group: Value[]) =>
    group.map((v, i) => labelText(v, (item) => label(item, pivot.columns[i] ?? 0))).join(' - ');
  if (C > 0) {
    rows.push([
      header(M === 1 ? (captions[0] ?? '') : ''),
      { ...header('Column Labels'), menu: { type: 'columns' } },
    ]);
    rows.push([
      R > 0 ? rowLabels : header(''),
      ...groups.flatMap((group) =>
        M <= 1
          ? [header(groupName(group), false)]
          : captions.map((caption) => header(`${groupName(group)} - ${caption}`, false)),
      ),
      ...(M <= 1 ? [header('Grand Total')] : captions.map((caption) => header(`Total ${caption}`))),
    ]);
  } else {
    rows.push([...(labelColumn ? [rowLabels] : []), ...captions.map((c) => header(c))]);
  }

  // Row items, or the one row of totals without row fields.
  if (R > 0) {
    const path: Value[] = [];
    for (const item of data.rowItems) {
      path.splice(item.depth, path.length, item.label);
      const row = [...path];
      rows.push([
        {
          text: labelText(item.label, (itemValue) => label(itemValue, pivot.rows[item.depth] ?? 0)),
          ...(!item.leaf ? { group: row } : {}),
          detail: { row, column: [] },
          kind: 'label',
          strong: !item.leaf,
          depth: item.depth,
        },
        ...(M === 0
          ? []
          : item.values.map((n, i) => (item.leaf ? value(n, i, row) : totalValue(n, i, row)))),
        ...(C > 0 && M > 0
          ? item.totals.map((n, i) =>
              item.leaf ? value(n, i, row, []) : totalValue(n, i, row, []),
            )
          : []),
      ]);
    }
    rows.push([
      { text: 'Grand Total', kind: 'total', strong: true },
      ...(M === 0
        ? []
        : C > 0
          ? data.columnTotals.flat().map((n, i) => totalValue(n, i))
          : data.grandTotals.map((n, i) => totalValue(n, i, [], []))),
      ...(C > 0 && M > 0 ? data.grandTotals.map((n, i) => totalValue(n, i, [], [])) : []),
    ]);
  } else if (M > 0) {
    rows.push([
      ...(labelColumn
        ? [{ text: M === 1 ? (captions[0] ?? '') : 'Values', kind: 'label' } as const]
        : []),
      ...(C > 0
        ? data.columnTotals.flat().map((n, i) => value(n, i))
        : data.grandTotals.map((n, i) => value(n, i, [], []))),
      ...(C > 0 ? data.grandTotals.map((n, i) => totalValue(n, i, [], [])) : []),
    ]);
  }
  const columns = Math.max(2, ...rows.map((r) => r.length), ...filters.map((r) => r.length));
  return { placeholder: false, rows: [...filters, ...rows], columns };
}
