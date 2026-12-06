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

const blank = (): ReportCell => ({ text: '', kind: 'blank' });

export function layoutReport(
  pivot: PivotTable,
  data: PivotData,
  display: (value: Value) => string,
  number: (value: number | undefined, measure: number) => string,
  label: (value: Value, field: number) => string = display,
  collapsed?: (path: Value[]) => boolean,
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

  const design = pivot.design;
  const separate = design?.layout === 'tabular' || design?.layout === 'outline';
  const labelWidth = separate ? Math.max(1, R) : 1;
  const padding = () => Array.from({ length: labelWidth - 1 }, blank);
  const across = design?.grandRows !== false && C > 0;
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
    ...(n == null ? {} : { detail: { row, column, measure: i % Math.max(1, M) } }),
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
  const headings =
    separate && R > 0
      ? pivot.rows.map((field) => ({
          ...header(fields[field] ?? ''),
          menu: { type: 'rows' as const },
        }))
      : [rowLabels];
  const labelColumn = R > 0 || C > 0;
  const rows: ReportCell[][] = [];

  // Headers.
  const groupName = (group: Value[]) =>
    group.map((v, i) => labelText(v, (item) => label(item, pivot.columns[i] ?? 0))).join(' - ');
  if (C > 0) {
    rows.push([
      header(M === 1 ? (captions[0] ?? '') : ''),
      ...padding(),
      { ...header('Column Labels'), menu: { type: 'columns' } },
    ]);
    rows.push([
      ...(R > 0 ? headings : [header('')]),
      ...groups.flatMap((group) =>
        M <= 1
          ? [header(groupName(group), false)]
          : captions.map((caption) => header(`${groupName(group)} - ${caption}`, false)),
      ),
      ...(across
        ? M <= 1
          ? [header('Grand Total')]
          : captions.map((caption) => header(`Total ${caption}`))
        : []),
    ]);
  } else {
    rows.push([...(labelColumn ? headings : []), ...captions.map((c) => header(c))]);
  }

  // Row items, or the one row of totals without row fields.
  if (R > 0) {
    const path: Value[] = [];
    const pending = new Map<number, ReportCell[]>();
    const pendingLabel = new Set<number>();
    const subtotal = design?.subtotals ?? 'top';
    const flush = (depth: number) => {
      for (const level of [...pending.keys()].toReversed()) {
        if (level < depth) continue;
        const total = pending.get(level);
        if (total?.length) rows.push(total);
        if (level === 0 && design?.blankRows) rows.push([]);
        pending.delete(level);
      }
    };
    let hiddenBelow = Infinity;
    for (const item of data.rowItems) {
      if (item.depth > hiddenBelow) continue;
      hiddenBelow = Infinity;
      flush(item.depth);
      path.splice(item.depth, path.length, item.label);
      const row = [...path];
      const labels = row.map((v, i) => labelText(v, (x) => label(x, pivot.rows[i] ?? 0)));
      const at = item.depth;
      const group: ReportCell = {
        text: labels[at] ?? '',
        kind: 'label',
        strong: !item.leaf,
        depth: separate ? 0 : at,
        detail: { row, column: [] },
        ...(!item.leaf ? { group: row } : {}),
      };
      const folded = !item.leaf && collapsed?.(row);
      const tabularDetail =
        design?.layout === 'tabular' && subtotal !== 'top' && !item.leaf && !folded;
      const cells = separate
        ? Array.from({ length: labelWidth }, (_, i): ReportCell => {
            if (i === at) return group;
            if (i < at && (pendingLabel.has(i) || design?.repeatLabels)) {
              const first = !tabularDetail && pendingLabel.delete(i);
              return {
                text: labels[i] ?? '',
                kind: 'label',
                ...(first ? { group: row.slice(0, i + 1) } : {}),
              };
            }
            return blank();
          })
        : [group];
      const make = item.leaf ? value : totalValue;
      const values =
        M === 0
          ? []
          : [
              ...item.values.map((n, i) => make(n, i, row)),
              ...(across ? item.totals.map((n, i) => make(n, i, row, [])) : []),
            ];
      if (item.leaf || folded) {
        if (folded) hiddenBelow = item.depth;
        rows.push([...cells, ...values]);
        if (design?.blankRows && at === 0) rows.push([]);
        continue;
      }
      const tabular = design?.layout === 'tabular';
      if (subtotal === 'top' || !tabular)
        rows.push([...cells, ...(subtotal === 'top' ? values : [])]);
      else pendingLabel.add(at);
      const totals = cells.map((cell, i) =>
        i === (separate ? at : 0)
          ? { ...cell, text: group.text + ' Total', group: undefined }
          : blank(),
      );
      pending.set(at, subtotal === 'bottom' ? [...totals, ...values] : []);
    }
    flush(0);
    if (design?.grandColumns !== false)
      rows.push([
        { text: 'Grand Total', kind: 'total', strong: true },
        ...padding(),
        ...(M === 0
          ? []
          : C > 0
            ? data.columnTotals.flat().map((n, i) => totalValue(n, i))
            : data.grandTotals.map((n, i) => totalValue(n, i, [], []))),
        ...(across && M > 0 ? data.grandTotals.map((n, i) => totalValue(n, i, [], [])) : []),
      ]);
  } else if (M > 0) {
    rows.push([
      ...(labelColumn
        ? [{ text: M === 1 ? (captions[0] ?? '') : 'Values', kind: 'label' } as const]
        : []),
      ...(C > 0
        ? data.columnTotals.flat().map((n, i) => value(n, i))
        : data.grandTotals.map((n, i) => value(n, i, [], []))),
      ...(across ? data.grandTotals.map((n, i) => totalValue(n, i, [], [])) : []),
    ]);
  }
  if (design?.fieldHeaders === false) {
    for (const row of rows)
      for (const cell of row)
        if (cell.menu) {
          cell.text = '';
          delete cell.menu;
        }
  }
  const columns = Math.max(2, ...rows.map((r) => r.length), ...filters.map((r) => r.length));
  return { placeholder: false, rows: [...filters, ...rows], columns };
}
