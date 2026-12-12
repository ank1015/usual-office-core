// The filter dropdown's dialogs, as Excel's: Custom AutoFilter (one or two conditions, joined
// by And or Or, each an operator and a value, with the column's values to choose from) and
// Top 10 AutoFilter (the top or bottom items or percent).

import type { Condition, Op } from '@usual-office/core/sheets';
import { useId, useLayoutEffect, useRef, useState } from 'react';

import { useEditor } from '../editor.tsx';
import {
  type ColumnKind,
  customCondition,
  type CustomRule,
  OPERATORS,
  type Operator,
  operatorName,
  type Place,
  topCondition,
  type TopRule,
} from './filterRules.ts';
import { Select } from '../ribbon/Select.tsx';
import { openDialog } from '../ribbon/hosts.tsx';
import { RibbonDialog } from '../ribbon/RibbonDialog.tsx';
import type { InScope } from '../scope.ts';

type Target = {
  applyFilter: (op: Op) => void;
  sheet: string;
  column: number;
  /** The column's name as the dialog shows it: its header's text. */
  name: string;
  kind: ColumnKind;
  place: Place;
  /** The column's values, as its cells show them, to choose from. */
  values: string[];
};

/** Puts the condition on the column, in place of its other criteria, as Excel does. */
function useSetCondition(target: Target, close: () => void) {
  const editor = useEditor();
  return (condition: Condition) => {
    target.applyFilter({
      type: 'setFilterCriteria',
      sheet: target.sheet,
      column: target.column,
      criteria: { condition },
    });
    close();
    editor.focusGrid();
  };
}

export function openCustomFilter(scope: InScope, target: Target, rule: CustomRule) {
  openDialog(scope, (close) => <CustomFilterDialog target={target} start={rule} close={close} />);
}

export function openTopFilter(scope: InScope, target: Target, rule: TopRule) {
  openDialog(scope, (close) => <TopFilterDialog target={target} start={rule} close={close} />);
}

function CustomFilterDialog({
  target,
  start,
  close,
}: {
  target: Target;
  start: CustomRule;
  close: () => void;
}) {
  const set = useSetCondition(target, close);
  const [first, setFirst] = useState(start.first);
  const [second, setSecond] = useState<{ op: Operator | ''; value: string }>(
    start.second ?? { op: '', value: '' },
  );
  const [and, setAnd] = useState(start.and);
  const list = useId();
  const join = useId();
  const rule: CustomRule = {
    first,
    second: second.op === '' ? undefined : { op: second.op, value: second.value },
    and,
  };
  const condition = customCondition(rule, target.place, target.kind);

  const operator = (
    label: string,
    value: Operator | '',
    blank: boolean,
    onPick: (op: Operator | '') => void,
  ) => (
    <Select
      aria-label={label}
      value={value}
      onChange={(e) => onPick(e.currentTarget.value as Operator | '')}
    >
      {blank ? <option value="">None</option> : null}
      {OPERATORS.map((op) => (
        <option key={op} value={op}>
          {operatorName(op, target.kind)}
        </option>
      ))}
    </Select>
  );

  return (
    <RibbonDialog
      title="Custom Filter"
      className="filter-dialog"
      close={close}
      action="OK"
      disabled={condition === undefined}
      submit={() => {
        if (condition !== undefined) set(condition);
      }}
    >
      <p className="filter-dialog-lead">
        Show items where: <strong>{target.name}</strong>
      </p>
      <div className="filter-dialog-row">
        {operator('First condition', first.op, false, (op) => {
          if (op !== '') setFirst({ ...first, op });
        })}
        <input
          aria-label="First value"
          list={list}
          value={first.value}
          onChange={(e) => setFirst({ ...first, value: e.currentTarget.value })}
        />
      </div>
      <div className="filter-dialog-join" role="radiogroup" aria-label="Join">
        <label>
          <input type="radio" name={join} checked={and} onChange={() => setAnd(true)} />
          and
        </label>
        <label>
          <input type="radio" name={join} checked={!and} onChange={() => setAnd(false)} />
          or
        </label>
      </div>
      <div className="filter-dialog-row">
        {operator('Second condition', second.op, true, (op) => setSecond({ ...second, op }))}
        <input
          aria-label="Second value"
          list={list}
          value={second.value}
          disabled={second.op === ''}
          onChange={(e) => setSecond({ ...second, value: e.currentTarget.value })}
        />
      </div>
      <datalist id={list}>
        {target.values.map((value) => (
          <option key={value} value={value} />
        ))}
      </datalist>
    </RibbonDialog>
  );
}

function TopFilterDialog({
  target,
  start,
  close,
}: {
  target: Target;
  start: TopRule;
  close: () => void;
}) {
  const set = useSetCondition(target, close);
  const [top, setTop] = useState(start.top);
  const [count, setCount] = useState(String(start.count));
  const [percent, setPercent] = useState(start.percent);
  const number = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => {
    queueMicrotask(() => {
      number.current?.focus();
      number.current?.select();
    });
  }, []);
  const n = Number(count);
  // Excel's: 1 to 500 items, 0 to 100 percent.
  const valid = Number.isInteger(n) && n >= 1 && n <= (percent ? 100 : 500);
  return (
    <RibbonDialog
      title={`Top 10 Filter - ${target.name}`}
      className="filter-dialog filter-top-dialog"
      close={close}
      action="OK"
      disabled={!valid}
      submit={() => {
        if (valid) set(topCondition({ top, count: n, percent }, target.place));
      }}
    >
      <p className="filter-dialog-lead">Show:</p>
      <div className="filter-dialog-row">
        <Select
          aria-label="Top or bottom"
          value={top ? 'top' : 'bottom'}
          onChange={(e) => setTop(e.currentTarget.value === 'top')}
        >
          <option value="top">Top</option>
          <option value="bottom">Bottom</option>
        </Select>
        <input
          ref={number}
          inputMode="numeric"
          aria-label="Number"
          aria-invalid={!valid}
          value={count}
          onChange={(e) => setCount(e.currentTarget.value)}
        />
        <Select
          aria-label="Items or percent"
          value={percent ? 'percent' : 'items'}
          onChange={(e) => setPercent(e.currentTarget.value === 'percent')}
        >
          <option value="items">Items</option>
          <option value="percent">Percent</option>
        </Select>
      </div>
    </RibbonDialog>
  );
}

export type { Target as FilterTarget };
