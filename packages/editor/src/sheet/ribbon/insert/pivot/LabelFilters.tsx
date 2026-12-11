import type { PivotTable, Value } from '@usual-office/core/sheets';
import { useState } from 'react';

import { IN_PERIOD, PERIODS, parseDate } from '../../../filter/filterRules.ts';
import { RibbonField } from '../../../../editor/ribbon/controls.tsx';
import type { MenuEntry } from '../../../../editor/ribbon/menu.tsx';
import { Select } from '../../Select.tsx';
import { fieldText } from './model.ts';
import { openDialog } from '../../hosts.tsx';
import { RibbonDialog } from '../../RibbonDialog.tsx';
import type { InScope } from '../../../scope.ts';

type Operator =
  | 'equals'
  | 'notEquals'
  | 'begins'
  | 'notBegins'
  | 'ends'
  | 'notEnds'
  | 'contains'
  | 'notContains'
  | 'greater'
  | 'greaterOrEqual'
  | 'less'
  | 'lessOrEqual'
  | 'between'
  | 'outside';
const TEXT: [Operator, string][] = [
  ['equals', 'Equals'],
  ['notEquals', 'Does Not Equal'],
  ['begins', 'Begins With'],
  ['notBegins', 'Does Not Begin With'],
  ['ends', 'Ends With'],
  ['notEnds', 'Does Not End With'],
  ['contains', 'Contains'],
  ['notContains', 'Does Not Contain'],
  ['greater', 'Greater Than'],
  ['greaterOrEqual', 'Greater Than Or Equal To'],
  ['less', 'Less Than'],
  ['lessOrEqual', 'Less Than Or Equal To'],
  ['between', 'Between'],
  ['outside', 'Not Between'],
];
const DATES: [Operator, string][] = [
  ['equals', 'Equals'],
  ['less', 'Before'],
  ['greater', 'After'],
  ['between', 'Between'],
];

const DAY = 86_400_000;
const EPOCH = Date.UTC(1899, 11, 30);
const monthStart = (y: number, m: number) => Date.UTC(y, m);

function periodMatcher(period: string, now: Date) {
  const year = now.getFullYear();
  const month = now.getMonth();
  const today = Date.UTC(year, month, now.getDate());
  const offset = period.startsWith('next') ? 1 : period.startsWith('last') ? -1 : 0;
  if (period.startsWith('q') || /^m[0-9]/.test(period)) {
    const item = Number(period.slice(1)) - 1;
    return (day: number) => {
      const m = new Date(day).getUTCMonth();
      return period.startsWith('q') ? Math.floor(m / 3) === item : m === item;
    };
  }

  let start = today;
  let end = today + DAY;
  if (period.endsWith('Week')) {
    start = today + (offset * 7 - now.getDay()) * DAY;
    end = start + 7 * DAY;
  } else if (period.endsWith('Month')) {
    start = monthStart(year, month + offset);
    end = monthStart(year, month + offset + 1);
  } else if (period.endsWith('Quarter')) {
    const first = Math.floor(month / 3) * 3 + offset * 3;
    start = monthStart(year, first);
    end = monthStart(year, first + 3);
  } else if (period.endsWith('Year')) {
    start = monthStart(year + offset, 0);
    end = monthStart(year + offset + 1, 0);
  } else if (period === 'yearToDate') {
    start = monthStart(year, 0);
  } else if (period === 'yesterday' || period === 'tomorrow') {
    const days = period === 'yesterday' ? -1 : 1;
    start += days * DAY;
    end += days * DAY;
  }
  return (day: number) => day >= start && day < end;
}

export function labelFilterEntries(
  scope: InScope,
  name: string,
  date: boolean,
  values: Value[],
  active: boolean,
  set: (values?: Value[]) => void,
): MenuEntry[] {
  const choosePeriod = ([period, label]: readonly [string, string]): MenuEntry => ({
    label,
    run: () => {
      const matches = periodMatcher(period, new Date());
      set(values.filter((value) => value.type === 'number' && matches(EPOCH + value.value * DAY)));
    },
  });
  return [
    {
      label: `Clear Filter From "${name}"`,
      icon: 'clear-filter',
      disabled: !active,
      run: () => set(),
    },
    { type: 'divider' },
    ...(date ? DATES : TEXT).map(([operator, label]) => ({
      label,
      run: () =>
        openDialog(scope, (close) => (
          <LabelRule
            name={name}
            date={date}
            operator={operator}
            values={values}
            close={close}
            apply={set}
          />
        )),
    })),
    ...(date
      ? [
          { type: 'divider' as const },
          ...PERIODS.map(choosePeriod),
          {
            label: 'All Dates in the Period',
            submenu: () => IN_PERIOD.map(choosePeriod),
          },
        ]
      : []),
  ];
}

function LabelRule({
  name,
  date,
  operator,
  values,
  close,
  apply,
}: {
  name: string;
  date: boolean;
  operator: Operator;
  values: Value[];
  close: () => void;
  apply: (values: Value[]) => void;
}) {
  const [mode, setMode] = useState(operator);
  const [first, setFirst] = useState('');
  const [second, setSecond] = useState('');
  const a = date ? parseDate(first) : first.toLowerCase();
  const b = date ? parseDate(second) : second.toLowerCase();
  const two = mode === 'between' || mode === 'outside';
  const valid =
    first.trim() !== '' && a !== undefined && (!two || (second.trim() !== '' && b !== undefined));
  function matches(value: Value) {
    const text = fieldText(value, date).toLowerCase();
    const input = date && value.type === 'number' ? Math.floor(value.value) : text;
    if (a === undefined || (date && value.type !== 'number')) return false;
    switch (mode) {
      case 'equals':
        return input === a;
      case 'notEquals':
        return input !== a;
      case 'begins':
        return text.startsWith(first.toLowerCase());
      case 'notBegins':
        return !text.startsWith(first.toLowerCase());
      case 'ends':
        return text.endsWith(first.toLowerCase());
      case 'notEnds':
        return !text.endsWith(first.toLowerCase());
      case 'contains':
        return text.includes(first.toLowerCase());
      case 'notContains':
        return !text.includes(first.toLowerCase());
      case 'greater':
        return input > a;
      case 'greaterOrEqual':
        return input >= a;
      case 'less':
        return input < a;
      case 'lessOrEqual':
        return input <= a;
      case 'between':
        return b !== undefined && input >= a && input <= b;
      case 'outside':
        return b !== undefined && (input < a || input > b);
    }
  }
  return (
    <RibbonDialog
      title="Custom Filter"
      action="OK"
      close={close}
      disabled={!valid}
      submit={() => {
        if (valid) {
          apply(values.filter(matches));
          close();
        }
      }}
    >
      <p>Show items where: {name}</p>
      <RibbonField label="Comparison">
        <Select value={mode} onChange={(event) => setMode(event.currentTarget.value as Operator)}>
          {(date ? DATES : TEXT).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </Select>
      </RibbonField>
      <RibbonField label="Value">
        <input
          placeholder={date ? 'Enter a date' : 'Input value'}
          value={first}
          onChange={(event) => setFirst(event.target.value)}
        />
      </RibbonField>
      {two ? (
        <RibbonField label="And">
          <input value={second} onChange={(event) => setSecond(event.target.value)} />
        </RibbonField>
      ) : null}
    </RibbonDialog>
  );
}

export function labelSelection(pivot: PivotTable, field: number, selected?: Value[]): PivotTable {
  const { labelFilters: before, ...base } = pivot;
  const filters = (before ?? []).filter((filter) => filter.field !== field);
  if (selected !== undefined) filters.push({ field, selected });
  return filters.length ? { ...base, labelFilters: filters } : base;
}
