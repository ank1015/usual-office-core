// Excel's Data Validation dialog (spec/reference/excel, 54): tabs Settings, Input Message and
// Error Alert; Allow (Any value, Whole number, Decimal, List, Date, Time, Text length, Custom),
// Data (the comparison) and its bounds, Ignore blank, In-cell dropdown and a list's Source
// (values, a range picked on the sheet, a name or a formula); the message shown when a cell is
// selected; the alert (Stop, Warning, Information) shown on bad input. Clear All empties the
// form; Apply sets the rule on the selection, or clears it there.

import {
  type DataValidation,
  type Range,
  type ValidationAlertStyle,
  type ValidationBound,
  type ValidationCriteria,
  type ValidationOperator,
} from '@usual-office/core/sheets';
import { useId, useRef, useState } from 'react';

import { type Editor, useEditor } from '../../editor.tsx';
import { Icon, openDialog, RibbonDialog } from '../controls.tsx';
import { absoluteText } from './region.ts';
import { Select } from '../Select.tsx';

type Allow = ValidationCriteria['type'];

const ALLOW: [Allow, string][] = [
  ['any', 'Any value'],
  ['wholeNumber', 'Whole number'],
  ['decimal', 'Decimal'],
  ['list', 'List'],
  ['date', 'Date'],
  ['time', 'Time'],
  ['textLength', 'Text length'],
  ['custom', 'Custom'],
];

const OPERATORS: [ValidationOperator, string][] = [
  ['between', 'Between'],
  ['outside', 'Not between'],
  ['equal', 'Equals'],
  ['notEqual', 'Not equals'],
  ['greater', 'Greater than'],
  ['less', 'Less than'],
  ['greaterOrEqual', 'Greater than or equal'],
  ['lessOrEqual', 'Less than or equal'],
];

const STYLES: [ValidationAlertStyle, string, string][] = [
  ['blocking', 'Stop', 'data:alert-stop'],
  ['warning', 'Warning', 'data:alert-warning'],
  ['information', 'Information', 'data:alert-information'],
];

/** The bounds' labels, as Excel's: by what is allowed and the comparison. */
function boundLabels(allow: Allow, operator: ValidationOperator): [string, string?] {
  const two = operator === 'between' || operator === 'outside';
  const single = operator === 'equal' || operator === 'notEqual';
  const low = operator === 'greater' || operator === 'greaterOrEqual';
  if (allow === 'date' || allow === 'time') {
    const unit = allow === 'date' ? 'date' : 'time';
    if (two) return [`Start ${unit}`, `End ${unit}`];
    if (single) return [allow === 'date' ? 'Date' : 'Time'];
    return [low ? `Start ${unit}` : `End ${unit}`];
  }
  if (two) return ['Minimum', 'Maximum'];
  if (single) return [allow === 'textLength' ? 'Length' : 'Value'];
  return [low ? 'Minimum' : 'Maximum'];
}

/** A bound as typed: a number, a formula, or (for dates and times) a date or time. */
function parseBound(text: string, allow: Allow): ValidationBound | undefined {
  const trimmed = text.trim();
  if (trimmed === '') return undefined;
  if (trimmed.startsWith('='))
    return trimmed.length > 1 ? { type: 'formula', formula: trimmed } : undefined;
  if (Number.isFinite(Number(trimmed))) return { type: 'value', value: Number(trimmed) };
  if (allow === 'date')
    return { type: 'formula', formula: `=DATEVALUE("${trimmed.replaceAll('"', '')}")` };
  if (allow === 'time')
    return { type: 'formula', formula: `=TIMEVALUE("${trimmed.replaceAll('"', '')}")` };
  return undefined;
}

function boundText(bound: ValidationBound | undefined): string {
  if (bound === undefined) return '';
  if (bound.type === 'value') return String(bound.value);
  const typed = /^=(?:DATEVALUE|TIMEVALUE)\("([^"]*)"\)$/.exec(bound.formula);
  return typed?.[1] ?? bound.formula;
}

type Form = {
  allow: Allow;
  operator: ValidationOperator;
  first: string;
  second: string;
  source: string;
  formula: string;
  ignoreBlank: boolean;
  dropdown: boolean;
  showMessage: boolean;
  messageTitle: string;
  message: string;
  showAlert: boolean;
  style: ValidationAlertStyle;
  alertTitle: string;
  alertText: string;
};

const EMPTY: Form = {
  allow: 'any',
  operator: 'between',
  first: '',
  second: '',
  source: '',
  formula: '',
  ignoreBlank: true,
  dropdown: true,
  showMessage: true,
  messageTitle: '',
  message: '',
  showAlert: true,
  style: 'blocking',
  alertTitle: '',
  alertText: '',
};

function formOf(editor: Editor, rule: DataValidation | null): Form {
  if (rule === null) return EMPTY;
  const { criteria } = rule;
  const comparison = 'comparison' in criteria ? criteria.comparison : undefined;
  let source = '';
  if (criteria.type === 'list') {
    const list = criteria.source;
    if (list.type === 'values') source = list.values.join(',');
    else if (list.type === 'formula') source = list.formula;
    else if (list.type === 'range') {
      const sheet = list.source.sheet;
      const name = editor.sheets.find((s) => s.id === sheet)?.name;
      const prefix = sheet === editor.sheet || name === undefined ? '' : `'${name}'!`;
      source = `=${prefix}${absoluteText(list.source.range)}`;
    }
  }
  return {
    allow: criteria.type,
    operator: comparison?.operator ?? 'between',
    first: boundText(comparison?.first),
    second: boundText(comparison?.second),
    source,
    formula: criteria.type === 'custom' ? criteria.formula : '',
    ignoreBlank: rule.ignoreBlank,
    dropdown: rule.inCellDropdown ?? true,
    showMessage: rule.inputMessage !== undefined,
    messageTitle: rule.inputMessage?.title ?? '',
    message: rule.inputMessage?.text ?? '',
    showAlert: rule.errorAlert !== undefined,
    style: rule.errorAlert?.style ?? 'blocking',
    alertTitle: rule.errorAlert?.message?.title ?? '',
    alertText: rule.errorAlert?.message?.text ?? '',
  };
}

/** Whole numbers and lengths: Excel refuses a decimal bound for them. */
function criteriaOf(form: Form): ValidationCriteria | string {
  switch (form.allow) {
    case 'any':
      return { type: 'any' };
    case 'custom':
      return form.formula.trim().length > 1
        ? {
            type: 'custom',
            formula: form.formula.trim().startsWith('=')
              ? form.formula.trim()
              : `=${form.formula.trim()}`,
          }
        : 'Enter a formula.';
    case 'list': {
      const text = form.source.trim();
      if (text === '')
        return 'The Source must be a delimited list, or a reference to a single row or column.';
      if (text.startsWith('=')) return { type: 'list', source: { type: 'formula', formula: text } };
      const values = text
        .split(',')
        .map((v) => v.trim())
        .filter((v) => v !== '');
      return { type: 'list', source: { type: 'values', values } };
    }
    default: {
      const two = form.operator === 'between' || form.operator === 'outside';
      const first = parseBound(form.first, form.allow);
      const second = two ? parseBound(form.second, form.allow) : undefined;
      if (first === undefined || (two && second === undefined))
        return 'The value you entered is not valid.';
      const whole = form.allow === 'wholeNumber' || form.allow === 'textLength';
      if (whole && [first, second].some((b) => b?.type === 'value' && !Number.isInteger(b.value)))
        return 'The value you entered is not valid. A whole number is required.';
      if (two && first.type === 'value' && second?.type === 'value' && second.value < first.value)
        return 'The Maximum must be greater than or equal to the Minimum.';
      const comparison = { operator: form.operator, first, ...(second ? { second } : {}) };
      return { type: form.allow, comparison } as ValidationCriteria;
    }
  }
}

export function ruleOf(form: Form): DataValidation | undefined | string {
  const criteria = criteriaOf(form);
  if (typeof criteria === 'string') return criteria;
  const message =
    form.showMessage && (form.messageTitle !== '' || form.message !== '')
      ? {
          ...(form.messageTitle ? { title: form.messageTitle } : {}),
          ...(form.message ? { text: form.message } : {}),
        }
      : undefined;
  if (criteria.type === 'any' && message === undefined) return undefined;
  const alertMessage =
    form.alertTitle !== '' || form.alertText !== ''
      ? {
          ...(form.alertTitle ? { title: form.alertTitle } : {}),
          ...(form.alertText ? { text: form.alertText } : {}),
        }
      : undefined;
  return {
    criteria,
    ignoreBlank: form.ignoreBlank,
    ...(criteria.type === 'list' && !form.dropdown ? { inCellDropdown: false } : {}),
    ...(message ? { inputMessage: message } : {}),
    ...(form.showAlert
      ? { errorAlert: { style: form.style, ...(alertMessage ? { message: alertMessage } : {}) } }
      : {}),
  };
}

export function openDataValidation(editor: Editor) {
  const ranges = editor.ranges;
  openDialog((close) => <DataValidationDialog ranges={ranges} close={close} />);
}

type Tab = 'settings' | 'message' | 'alert';

function DataValidationDialog({ ranges, close }: { ranges: Range[]; close: () => void }) {
  const editor = useEditor();
  const first = ranges.at(-1);
  const [form, setForm] = useState(() =>
    formOf(
      editor,
      first === undefined
        ? null
        : editor.workbook.dataValidation(editor.sheet, {
            row: first.startRow,
            col: first.startCol,
          }),
    ),
  );
  const [tab, setTab] = useState<Tab>('settings');
  const [problem, setProblem] = useState<string>();
  const [picking, setPicking] = useState<'source' | 'first' | 'second' | 'formula'>();
  const previousSelection = useRef(editor.selection);
  const body = useRef<HTMLDivElement>(null);
  const id = useId();
  const set = (change: Partial<Form>) => {
    setProblem(undefined);
    setForm({ ...form, ...change });
  };
  const comparing = !['any', 'list', 'custom'].includes(form.allow);
  const [firstLabel, secondLabel] = boundLabels(form.allow, form.operator);

  function apply() {
    const rule = ruleOf(form);
    if (typeof rule === 'string') {
      setTab('settings');
      setProblem(rule);
      return;
    }
    const applied = editor.apply(
      ranges.map((range) => ({
        type: 'setDataValidation' as const,
        sheet: editor.sheet,
        range,
        ...(rule ? { rule } : {}),
      })),
    );
    if (applied) {
      close();
      editor.focusGrid();
    }
  }

  /** Excel's collapse button: the dialog steps aside while a range is picked on the sheet. */
  function pick(field: NonNullable<typeof picking>) {
    const dialog = body.current?.closest('dialog');
    if (!dialog) return;
    previousSelection.current = editor.selection;
    dialog.close();
    setPicking(field);
    editor.focusGrid();
  }

  function finishPick() {
    if (!picking) return;
    const chosen = editor.selection.last;
    const single = picking === 'first' || picking === 'second';
    const range = single ? { ...chosen, endRow: chosen.startRow, endCol: chosen.startCol } : chosen;
    set({ [picking]: `=${absoluteText(range)}` });
    setPicking(undefined);
    editor.setSelection(previousSelection.current);
    body.current?.closest('dialog')?.showModal();
  }

  function reference(
    field: NonNullable<typeof picking>,
    label: string,
    placeholder: string,
    hint?: string,
  ) {
    return (
      <label className="x-field">
        <span>{label}</span>
        <span className="x-range-input">
          <input
            aria-label={label}
            aria-describedby={hint ? `${id}-source-hint` : undefined}
            placeholder={placeholder}
            value={form[field]}
            onChange={(event) => set({ [field]: event.currentTarget.value })}
          />
          <button
            type="button"
            className="x-range-pick"
            aria-label={`Select a range for ${label}`}
            onClick={() => pick(field)}
          >
            <Icon icon="data:pick-range" size={16} />
          </button>
        </span>
        {hint ? (
          <small className="x-validation-hint" id={`${id}-source-hint`}>
            {hint}
          </small>
        ) : null}
      </label>
    );
  }

  const tabs: [Tab, string][] = [
    ['settings', 'Settings'],
    ['message', 'Input Message'],
    ['alert', 'Error Alert'],
  ];
  const style = STYLES.find(([value]) => value === form.style);

  return (
    <>
      <RibbonDialog
        title="Data Validation"
        close={close}
        action="Apply"
        submit={apply}
        className="x-validation-dialog"
        buttons={
          <button
            type="button"
            className="x-clear-all"
            onClick={() => {
              setProblem(undefined);
              setForm(EMPTY);
            }}
          >
            Clear All
          </button>
        }
      >
        <div ref={body} className="x-tablist" role="tablist" aria-label="Data Validation">
          {tabs.map(([value, label]) => (
            <button
              key={value}
              type="button"
              role="tab"
              id={`${id}-${value}`}
              aria-selected={tab === value}
              aria-controls={`${id}-${value}-panel`}
              onClick={() => setTab(value)}
            >
              {label}
            </button>
          ))}
        </div>
        <div
          className="x-tabpanel"
          role="tabpanel"
          id={`${id}-${tab}-panel`}
          aria-labelledby={`${id}-${tab}`}
        >
          {tab === 'settings' ? (
            <>
              <label className="x-field">
                <span>Allow</span>
                <Select
                  value={form.allow}
                  onChange={(e) => set({ allow: e.currentTarget.value as Allow })}
                >
                  {ALLOW.map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </Select>
              </label>
              <label className="x-field">
                <span>Data</span>
                <Select
                  value={form.operator}
                  disabled={!comparing}
                  onChange={(e) => set({ operator: e.currentTarget.value as ValidationOperator })}
                >
                  {OPERATORS.map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </Select>
              </label>
              {comparing ? (
                <>
                  {reference('first', firstLabel, 'Insert a single value or cell')}
                  {secondLabel === undefined
                    ? null
                    : reference('second', secondLabel, 'Insert a single value or cell')}
                </>
              ) : null}
              {form.allow === 'list'
                ? reference(
                    'source',
                    'Source',
                    'Insert value',
                    'Select from range or enter items separated by commas (example: cat,dog,bird)',
                  )
                : null}
              {form.allow === 'custom' ? reference('formula', 'Formula', 'Insert value') : null}
              <label className="x-check">
                <input
                  type="checkbox"
                  checked={form.ignoreBlank}
                  disabled={form.allow === 'any'}
                  onChange={(e) => set({ ignoreBlank: e.currentTarget.checked })}
                />
                Ignore blank
              </label>
              {form.allow === 'list' ? (
                <label className="x-check">
                  <input
                    type="checkbox"
                    checked={form.dropdown}
                    onChange={(e) => set({ dropdown: e.currentTarget.checked })}
                  />
                  In-cell drop-down
                </label>
              ) : null}
              {problem === undefined ? null : (
                <p className="ribbon-error" role="alert">
                  {problem}
                </p>
              )}
            </>
          ) : null}
          {tab === 'message' ? (
            <>
              <label className="x-check">
                <input
                  type="checkbox"
                  checked={form.showMessage}
                  onChange={(e) => set({ showMessage: e.currentTarget.checked })}
                />
                Show Message
              </label>
              <label className="x-field">
                <span>Title</span>
                <input
                  maxLength={32}
                  value={form.messageTitle}
                  disabled={!form.showMessage}
                  onChange={(e) => set({ messageTitle: e.currentTarget.value })}
                />
              </label>
              <label className="x-field">
                <span>Input message</span>
                <textarea
                  maxLength={255}
                  value={form.message}
                  disabled={!form.showMessage}
                  onChange={(e) => set({ message: e.currentTarget.value })}
                />
              </label>
            </>
          ) : null}
          {tab === 'alert' ? (
            <>
              <label className="x-check">
                <input
                  type="checkbox"
                  checked={form.showAlert}
                  onChange={(e) => set({ showAlert: e.currentTarget.checked })}
                />
                Show Alert
              </label>
              <label className="x-field">
                <span>Style</span>
                <span className="x-style-input">
                  {style === undefined ? null : <Icon icon={style[2]} size={20} />}
                  <Select
                    value={form.style}
                    disabled={!form.showAlert}
                    onChange={(e) => set({ style: e.currentTarget.value as ValidationAlertStyle })}
                  >
                    {STYLES.map(([value, label]) => (
                      <option key={value} value={value}>
                        {label}
                      </option>
                    ))}
                  </Select>
                </span>
              </label>
              <label className="x-field">
                <span>Title</span>
                <input
                  maxLength={32}
                  value={form.alertTitle}
                  disabled={!form.showAlert}
                  onChange={(e) => set({ alertTitle: e.currentTarget.value })}
                />
              </label>
              <label className="x-field">
                <span>Error message</span>
                <textarea
                  maxLength={225}
                  value={form.alertText}
                  disabled={!form.showAlert}
                  onChange={(e) => set({ alertText: e.currentTarget.value })}
                />
              </label>
            </>
          ) : null}
        </div>
      </RibbonDialog>
      {picking ? (
        <RangePicker
          label={
            picking === 'first'
              ? firstLabel
              : picking === 'second'
                ? (secondLabel ?? 'Maximum')
                : picking === 'formula'
                  ? 'Formula'
                  : 'Source'
          }
          done={finishPick}
        />
      ) : null}
    </>
  );
}

/** While the dialog is aside: the range being picked, and the button that brings it back. */
function RangePicker({ label, done }: { label: string; done: () => void }) {
  const editor = useEditor();
  return (
    <div className="x-range-picker" role="dialog" aria-label={`Data Validation: ${label}`}>
      <span className="x-range-picker-title">Data Validation</span>
      <span className="x-range-picker-ref" aria-label="Picked range">
        {`=${absoluteText(editor.selection.last)}`}
      </span>
      <button
        type="button"
        className="x-range-pick"
        aria-label="Return to the dialog"
        data-tip="Expand dialog"
        onPointerDown={(e) => e.preventDefault()}
        onClick={done}
      >
        <Icon icon="data:pick-range" size={16} />
      </button>
    </div>
  );
}
