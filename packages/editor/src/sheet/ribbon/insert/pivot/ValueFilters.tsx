// A PivotTable's Value Filters, as Excel's: on a row or column field, its menu (Clear Filter,
// Equals…, Does Not Equal…, Greater Than…, …, Between…, Not Between…, Top 10…) and its two
// dialogs, Value Filter ("Show items for which [Sum of Sales] [is greater than] [20]") and Top 10
// Filter ("Show [Top] [10] [Items] by [Sum of Sales]").

import type {
  PivotTable,
  PivotTopBy,
  PivotValueCondition,
  PivotValueFilter,
} from '@usual-office/core/sheets';
import { useState } from 'react';

import { useEditor } from '../../../editor.tsx';
import type { MenuEntry } from '../../../../editor/ribbon/menu.tsx';
import { Select } from '../../Select.tsx';
import { measureName } from './model.ts';
import { openDialog } from '../../hosts.tsx';
import { RibbonDialog } from '../../RibbonDialog.tsx';
import type { InScope } from '../../../scope.ts';

type Comparing = Exclude<PivotValueCondition['type'], 'top'>;

/** Excel's comparisons, as its menu and its dialog name them. */
const COMPARISONS: { type: Comparing; item: string; name: string }[] = [
  { type: 'equal', item: 'Equals...', name: 'equals' },
  { type: 'notEqual', item: 'Does Not Equal...', name: 'does not equal' },
  { type: 'greater', item: 'Greater Than...', name: 'is greater than' },
  {
    type: 'greaterOrEqual',
    item: 'Greater Than Or Equal To...',
    name: 'is greater than or equal to',
  },
  { type: 'less', item: 'Less Than...', name: 'is less than' },
  { type: 'lessOrEqual', item: 'Less Than Or Equal To...', name: 'is less than or equal to' },
  { type: 'between', item: 'Between...', name: 'is between' },
  { type: 'notBetween', item: 'Not Between...', name: 'is not between' },
];

const TOP_BY: { value: PivotTopBy; label: string }[] = [
  { value: 'items', label: 'Items' },
  { value: 'percent', label: 'Percent' },
  { value: 'sum', label: 'Sum' },
];

const twoEnds = (type: Comparing) => type === 'between' || type === 'notBetween';

/** The pivot with `filter` in place of the field's own (or without one, when undefined). */
export function withValueFilter(
  pivot: PivotTable,
  field: number,
  filter: PivotValueFilter | undefined,
): PivotTable {
  const others = (pivot.valueFilters ?? []).filter((f) => f.field !== field);
  const valueFilters = filter === undefined ? others : [...others, filter];
  const { valueFilters: _before, ...rest } = pivot;
  return valueFilters.length === 0 ? rest : { ...rest, valueFilters };
}

/**
 * The Value Filters menu of a row or column field. Without a value field, there is nothing to
 * filter by: its items are disabled.
 */
export function valueFilterEntries(
  scope: InScope,
  pivot: PivotTable,
  field: number,
  fields: string[],
  update: (next: PivotTable) => boolean,
): MenuEntry[] {
  const own = pivot.valueFilters?.find((f) => f.field === field);
  const none = pivot.measures.length === 0;
  const open = (type: PivotValueCondition['type']) =>
    openDialog(scope, (close) => (
      <ValueFilterDialog
        close={close}
        pivot={pivot}
        field={field}
        fields={fields}
        type={type}
        update={update}
      />
    ));
  return [
    {
      label: `Clear Filter From "${fields[field] ?? ''}"`,
      icon: 'clear-filter',
      disabled: own === undefined,
      run: () => update(withValueFilter(pivot, field, undefined)),
    },
    { type: 'divider' },
    ...COMPARISONS.map(({ type, item }): MenuEntry => ({
      label: item,
      disabled: none,
      checked: own === undefined ? undefined : own.condition.type === type,
      run: () => open(type),
    })),
    { type: 'divider' },
    {
      label: 'Top 10...',
      disabled: none,
      checked: own === undefined ? undefined : own.condition.type === 'top',
      run: () => open('top'),
    },
  ];
}

/** A number typed in a box, or undefined when it is not one. */
function numberOf(text: string): number | undefined {
  const n = Number(text.trim().replaceAll(',', ''));
  return text.trim() === '' || !Number.isFinite(n) ? undefined : n;
}

function ValueFilterDialog({
  close,
  pivot,
  field,
  fields,
  type,
  update,
}: {
  close: () => void;
  pivot: PivotTable;
  field: number;
  fields: string[];
  type: PivotValueCondition['type'];
  update: (next: PivotTable) => boolean;
}) {
  const editor = useEditor();
  const own = pivot.valueFilters?.find((f) => f.field === field);
  const was = own?.condition.type === type ? own.condition : undefined;
  const [measure, setMeasure] = useState(own?.measure ?? 0);
  const [comparing, setComparing] = useState<Comparing>(type === 'top' ? 'equal' : type);
  const numbers =
    was === undefined
      ? ['', '']
      : was.type === 'top'
        ? [String(was.count), '']
        : 'value' in was
          ? [String(was.value), '']
          : [String(was.from), String(was.to)];
  const [first, setFirst] = useState(type === 'top' && was === undefined ? '10' : numbers[0]);
  const [second, setSecond] = useState(numbers[1] ?? '');
  const [bottom, setBottom] = useState(was?.type === 'top' ? was.bottom : false);
  const [by, setBy] = useState<PivotTopBy>(was?.type === 'top' ? was.by : 'items');
  const name = fields[field] ?? '';

  const from = numberOf(first ?? '');
  const to = numberOf(second);
  let condition: PivotValueCondition | undefined;
  if (type === 'top') {
    if (from !== undefined && from > 0 && (by !== 'percent' || from <= 100))
      condition = { type: 'top', count: from, by, bottom };
  } else if (twoEnds(comparing)) {
    if (from !== undefined && to !== undefined)
      condition = { type: comparing as 'between' | 'notBetween', from, to };
  } else if (from !== undefined) {
    condition = { type: comparing as Exclude<Comparing, 'between' | 'notBetween'>, value: from };
  }

  function submit() {
    if (condition === undefined) return;
    if (update(withValueFilter(pivot, field, { field, measure, condition }))) {
      close();
      editor.focusGrid();
    }
  }

  const measures = (
    <Select
      aria-label="Value field"
      value={measure}
      onChange={(e) => setMeasure(Number(e.currentTarget.value))}
    >
      {pivot.measures.map((m, i) => (
        <option key={i} value={i}>
          {measureName(m, fields)}
        </option>
      ))}
    </Select>
  );
  return type === 'top' ? (
    <RibbonDialog
      title={`Top 10 Filter (${name})`}
      className="pivot-value-filter"
      close={close}
      action="OK"
      submit={submit}
      disabled={condition === undefined}
    >
      <p className="insert-dialog-line">Show</p>
      <div className="pivot-value-filter-row">
        <Select
          aria-label="Top or bottom"
          value={bottom ? 'bottom' : 'top'}
          onChange={(e) => setBottom(e.currentTarget.value === 'bottom')}
        >
          <option value="top">Top</option>
          <option value="bottom">Bottom</option>
        </Select>
        <input
          type="number"
          aria-label="Number"
          min={by === 'percent' ? 0 : 1}
          max={by === 'percent' ? 100 : undefined}
          value={first}
          onChange={(e) => setFirst(e.currentTarget.value)}
        />
        <Select
          aria-label="Items, percent or sum"
          value={by}
          onChange={(e) => setBy(e.currentTarget.value as PivotTopBy)}
        >
          {TOP_BY.map(({ value, label }) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </Select>
        <span>by</span>
        {measures}
      </div>
    </RibbonDialog>
  ) : (
    <RibbonDialog
      title="Custom Filter"
      className="pivot-value-filter"
      close={close}
      action="OK"
      submit={submit}
      disabled={condition === undefined}
    >
      <p className="insert-dialog-line">Show items where: {name}</p>
      <div className="pivot-value-filter-row">
        {measures}
        <Select
          aria-label="Comparison"
          value={comparing}
          onChange={(e) => setComparing(e.currentTarget.value as Comparing)}
        >
          {COMPARISONS.map(({ type: value, name: label }) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </Select>
        <input
          aria-label={twoEnds(comparing) ? 'From' : 'Value'}
          placeholder="Input value"
          inputMode="decimal"
          value={first}
          onChange={(e) => setFirst(e.currentTarget.value)}
        />
        {twoEnds(comparing) ? (
          <>
            <span>and</span>
            <input
              aria-label="To"
              inputMode="decimal"
              value={second}
              onChange={(e) => setSecond(e.currentTarget.value)}
            />
          </>
        ) : null}
      </div>
    </RibbonDialog>
  );
}
