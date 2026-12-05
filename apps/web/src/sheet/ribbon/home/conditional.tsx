// Conditional Formatting, as Excel's (38): Highlight Cell Rules ›, Top/Bottom Rules ›, Data
// Bars ›, Color Scales ›, Icon Sets ›; New Rule (Excel's rule editor), Clear Rules ›, Manage
// Rules (a task pane that orders, stops and removes them).

import type {
  ConditionalEffect,
  ConditionalRule,
  DatePeriod,
  FormatPatch,
  IconSet,
  Threshold,
  ValidationOperator,
} from '@usual-office/core/sheets';
import { useState } from 'react';

import { type Editor, useEditor } from '../../editor.tsx';
import { openDialog, openPane, RibbonDialog, RibbonField, Tiles } from '../controls.tsx';
import type { MenuEntry } from '../menu.tsx';
import { Select } from '../Select.tsx';

/** Excel's preset looks for a highlighted cell, and Custom Format. */
const LOOKS: { name: string; format: FormatPatch }[] = [
  {
    name: 'Light Red Fill with Dark Red Text',
    format: { fillColor: '#ffc7ce', textColor: '#9c0006' },
  },
  {
    name: 'Yellow Fill with Dark Yellow Text',
    format: { fillColor: '#ffeb9c', textColor: '#9c5700' },
  },
  {
    name: 'Green Fill with Dark Green Text',
    format: { fillColor: '#c6efce', textColor: '#006100' },
  },
  { name: 'Light Red Fill', format: { fillColor: '#ffc7ce' } },
  { name: 'Red Text', format: { textColor: '#9c0006' } },
  { name: 'Bold Text', format: { bold: true } },
];

/** Picks a look: a preset, or Custom Format's fill, text colour and bold. */
function LookField({ onChange }: { onChange: (format: FormatPatch) => void }) {
  const [look, setLook] = useState(0);
  const [fill, setFill] = useState('#ffc7ce');
  const [text, setText] = useState('#9c0006');
  const [bold, setBold] = useState(false);
  const custom = look === LOOKS.length;
  const emit = (next: { look?: number; fill?: string; text?: string; bold?: boolean }) => {
    const l = next.look ?? look;
    onChange(
      l === LOOKS.length
        ? {
            fillColor: next.fill ?? fill,
            textColor: next.text ?? text,
            ...((next.bold ?? bold) ? { bold: true } : {}),
          }
        : (LOOKS[l]?.format ?? {}),
    );
  };
  return (
    <>
      <RibbonField label="With">
        <Select
          value={look}
          onChange={(e) => {
            const l = Number(e.currentTarget.value);
            setLook(l);
            emit({ look: l });
          }}
        >
          {LOOKS.map((l, i) => (
            <option key={l.name} value={i}>
              {l.name}
            </option>
          ))}
          <option value={LOOKS.length}>Custom Format...</option>
        </Select>
      </RibbonField>
      {custom ? (
        <div className="ribbon-grid-two">
          <RibbonField label="Fill color">
            <input
              type="color"
              value={fill}
              onChange={(e) => {
                setFill(e.currentTarget.value);
                emit({ fill: e.currentTarget.value });
              }}
            />
          </RibbonField>
          <RibbonField label="Font color">
            <input
              type="color"
              value={text}
              onChange={(e) => {
                setText(e.currentTarget.value);
                emit({ text: e.currentTarget.value });
              }}
            />
          </RibbonField>
          <label className="x-pane-check">
            <input
              type="checkbox"
              checked={bold}
              onChange={(e) => {
                setBold(e.currentTarget.checked);
                emit({ bold: e.currentTarget.checked });
              }}
            />
            Bold
          </label>
        </div>
      ) : null}
    </>
  );
}

const PERIODS: [DatePeriod, string][] = [
  ['yesterday', 'Yesterday'],
  ['today', 'Today'],
  ['tomorrow', 'Tomorrow'],
  ['last7Days', 'In the last 7 days'],
  ['lastWeek', 'Last week'],
  ['thisWeek', 'This week'],
  ['nextWeek', 'Next week'],
  ['lastMonth', 'Last month'],
  ['thisMonth', 'This month'],
  ['nextMonth', 'Next month'],
];

const OPERATORS: [ValidationOperator, string][] = [
  ['between', 'between'],
  ['outside', 'not between'],
  ['equal', 'equal to'],
  ['notEqual', 'not equal to'],
  ['greater', 'greater than'],
  ['less', 'less than'],
  ['greaterOrEqual', 'greater than or equal to'],
  ['lessOrEqual', 'less than or equal to'],
];

function addRule(editor: Editor, effect: ConditionalEffect, stopIfTrue = false) {
  const rule: ConditionalRule = {
    id: crypto.randomUUID(),
    ranges: editor.ranges,
    // Its formulas are written for the selection's top-left cell, as Excel's.
    anchor: { row: editor.selection.last.startRow, col: editor.selection.last.startCol },
    effect,
    ...(stopIfTrue ? { stopIfTrue } : {}),
  };
  const done = editor.apply({ type: 'setConditionalRule', sheet: editor.sheet, rule });
  editor.focusGrid();
  return done;
}

/** A value typed in a rule (a number, a reference, a formula) as the formula the engine takes. */
const operand = (text: string) => `=${text.trim().replace(/^=/, '')}`;

type Quick =
  | 'greater'
  | 'less'
  | 'between'
  | 'equal'
  | 'text'
  | 'date'
  | 'duplicate'
  | 'top'
  | 'topPercent'
  | 'bottom'
  | 'bottomPercent'
  | 'above'
  | 'below';

const TITLES: Record<Quick, [string, string]> = {
  greater: ['Greater Than', 'Format cells that are GREATER THAN:'],
  less: ['Less Than', 'Format cells that are LESS THAN:'],
  between: ['Between', 'Format cells that are BETWEEN:'],
  equal: ['Equal To', 'Format cells that are EQUAL TO:'],
  text: ['Text That Contains', 'Format cells that contain the text:'],
  date: ['A Date Occurring', 'Format cells that contain a date occurring:'],
  duplicate: ['Duplicate Values', 'Format cells that contain:'],
  top: ['Top 10 Items', 'Format cells that rank in the TOP:'],
  topPercent: ['Top 10%', 'Format cells that rank in the TOP:'],
  bottom: ['Bottom 10 Items', 'Format cells that rank in the BOTTOM:'],
  bottomPercent: ['Bottom 10%', 'Format cells that rank in the BOTTOM:'],
  above: ['Above Average', 'Format cells that are ABOVE AVERAGE:'],
  below: ['Below Average', 'Format cells that are BELOW AVERAGE:'],
};

/** A Highlight Cell Rules or Top/Bottom Rules dialog: its value(s), and the look. */
function QuickRule({ kind, close }: { kind: Quick; close: () => void }) {
  const editor = useEditor();
  const [title, prompt] = TITLES[kind];
  const ranked = ['top', 'bottom', 'topPercent', 'bottomPercent'].includes(kind);
  const [value, setValue] = useState(ranked ? '10' : '');
  const [high, setHigh] = useState('');
  const [period, setPeriod] = useState<DatePeriod>('yesterday');
  const [unique, setUnique] = useState(false);
  const [format, setFormat] = useState<FormatPatch>(LOOKS[0]?.format ?? {});

  function effect(): ConditionalEffect | undefined {
    switch (kind) {
      case 'greater':
      case 'less':
      case 'equal':
        return value.trim() === ''
          ? undefined
          : { type: 'cellValue', operator: kind, formulas: [operand(value)], format };
      case 'between':
        return value.trim() === '' || high.trim() === ''
          ? undefined
          : {
              type: 'cellValue',
              operator: 'between',
              formulas: [operand(value), operand(high)],
              format,
            };
      case 'text':
        return value === ''
          ? undefined
          : { type: 'condition', condition: { type: 'textContains', value }, format };
      case 'date':
        return { type: 'dateOccurring', period, format };
      case 'duplicate':
        return { type: 'duplicate', unique, format };
      case 'above':
      case 'below':
        return { type: 'average', below: kind === 'below', format };
      default: {
        const n = Number(value);
        return !Number.isInteger(n) || n < 1
          ? undefined
          : {
              type: 'rank',
              bottom: kind.startsWith('bottom'),
              percent: kind.endsWith('Percent'),
              count: n,
              format,
            };
      }
    }
  }

  const made = effect();
  return (
    <RibbonDialog
      title={title}
      action="OK"
      close={close}
      disabled={made === undefined}
      submit={() => {
        if (made !== undefined && addRule(editor, made)) close();
      }}
    >
      <p className="ribbon-info">{prompt}</p>
      {kind === 'date' ? (
        <RibbonField label="Date">
          <Select value={period} onChange={(e) => setPeriod(e.currentTarget.value as DatePeriod)}>
            {PERIODS.map(([p, name]) => (
              <option key={p} value={p}>
                {name}
              </option>
            ))}
          </Select>
        </RibbonField>
      ) : kind === 'duplicate' ? (
        <RibbonField label="Values">
          <Select
            value={unique ? 'unique' : 'duplicate'}
            onChange={(e) => setUnique(e.currentTarget.value === 'unique')}
          >
            <option value="duplicate">Duplicate</option>
            <option value="unique">Unique</option>
          </Select>
        </RibbonField>
      ) : kind === 'above' || kind === 'below' ? null : (
        <RibbonField label={kind === 'between' ? 'From' : ranked ? 'Rank' : 'Value'}>
          <input autoFocus value={value} onChange={(e) => setValue(e.currentTarget.value)} />
        </RibbonField>
      )}
      {kind === 'between' ? (
        <RibbonField label="To">
          <input value={high} onChange={(e) => setHigh(e.currentTarget.value)} />
        </RibbonField>
      ) : null}
      <LookField onChange={setFormat} />
    </RibbonDialog>
  );
}

const quick = (kind: Quick) => () => openDialog((close) => <QuickRule kind={kind} close={close} />);

/** Fill Color's "Highlight when...": Highlight Cell Rules' Greater Than. */
export function openHighlightRules(_editor: Editor) {
  quick('greater')();
}

// ─── New Rule: Excel's rule editor ───────────────────────────────────────────────────────────

type RuleType = 'values' | 'contain' | 'rank' | 'average' | 'unique' | 'formula';

const RULE_TYPES: [RuleType, string][] = [
  ['values', 'Format all cells based on their values'],
  ['contain', 'Format only cells that contain'],
  ['rank', 'Format only top or bottom ranked values'],
  ['average', 'Format only values that are above or below average'],
  ['unique', 'Format only unique or duplicate values'],
  ['formula', 'Use a formula to determine which cells to format'],
];

type Style = '2color' | '3color' | 'dataBar' | 'icons';
type Contains = 'value' | 'text' | 'date' | 'blanks' | 'noBlanks' | 'errors' | 'noErrors';

const THRESHOLDS: [Threshold['type'], string][] = [
  ['min', 'Lowest Value'],
  ['max', 'Highest Value'],
  ['number', 'Number'],
  ['percent', 'Percent'],
  ['percentile', 'Percentile'],
  ['formula', 'Formula'],
];

/** A threshold of a type, with the value typed for it. */
function thresholdOf(type: Threshold['type'], text: string): Threshold {
  return type === 'min' || type === 'max'
    ? { type }
    : type === 'formula'
      ? { type, formula: operand(text) }
      : { type, value: Number(text) || 0 };
}

/** A colour field of a rule. */
function ColorField({
  label,
  value,
  set,
}: {
  label: string;
  value: string;
  set: (color: string) => void;
}) {
  return (
    <RibbonField label={label}>
      <input type="color" value={value} onChange={(e) => set(e.currentTarget.value)} />
    </RibbonField>
  );
}

/** One point of a scale or bar: its type (Lowest Value, Percentile…) and value. */
function ThresholdField({
  label,
  value,
  onChange,
}: {
  label: string;
  value: Threshold;
  onChange: (t: Threshold) => void;
}) {
  const typed =
    value.type === 'formula' ? value.formula : 'value' in value ? String(value.value) : '';
  return (
    <div className="ribbon-grid-two">
      <RibbonField label={`${label} type`}>
        <Select
          value={value.type}
          onChange={(e) =>
            onChange(thresholdOf(e.currentTarget.value as Threshold['type'], typed || '50'))
          }
        >
          {THRESHOLDS.map(([t, name]) => (
            <option key={t} value={t}>
              {name}
            </option>
          ))}
        </Select>
      </RibbonField>
      {value.type === 'min' || value.type === 'max' ? null : (
        <RibbonField label={`${label} value`}>
          <input
            value={typed}
            onChange={(e) => onChange(thresholdOf(value.type, e.currentTarget.value))}
          />
        </RibbonField>
      )}
    </div>
  );
}

function NewRule({ close }: { close: () => void }) {
  const editor = useEditor();
  const [type, setType] = useState<RuleType>('values');
  const [style, setStyle] = useState<Style>('2color');
  const [min, setMin] = useState<Threshold>({ type: 'min' });
  const [mid, setMid] = useState<Threshold>({ type: 'percentile', value: 50 });
  const [max, setMax] = useState<Threshold>({ type: 'max' });
  const [minColor, setMinColor] = useState('#f8696b');
  const [midColor, setMidColor] = useState('#ffeb84');
  const [maxColor, setMaxColor] = useState('#63be7b');
  const [barColor, setBarColor] = useState('#638ec6');
  const [negativeColor, setNegativeColor] = useState('#ff0000');
  const [barOnly, setBarOnly] = useState(false);
  const [iconSet, setIconSet] = useState<IconSet>('threeArrows');
  const [reverse, setReverse] = useState(false);
  const [iconOnly, setIconOnly] = useState(false);
  const [contains, setContains] = useState<Contains>('value');
  const [operator, setOperator] = useState<ValidationOperator>('between');
  const [first, setFirst] = useState('');
  const [second, setSecond] = useState('');
  const [period, setPeriod] = useState<DatePeriod>('today');
  const [bottom, setBottom] = useState(false);
  const [percent, setPercent] = useState(false);
  const [count, setCount] = useState('10');
  const [averageKind, setAverageKind] = useState('above');
  const [unique, setUnique] = useState(false);
  const [formula, setFormula] = useState('');
  const [format, setFormat] = useState<FormatPatch>(LOOKS[0]?.format ?? {});
  const [stopIfTrue, setStopIfTrue] = useState(false);

  function make(): ConditionalEffect | undefined {
    switch (type) {
      case 'values': {
        if (style === '2color')
          return {
            type: 'colorScale',
            stops: [
              { at: min, color: minColor },
              { at: max, color: maxColor },
            ],
          };
        if (style === '3color')
          return {
            type: 'colorScale',
            stops: [
              { at: min, color: minColor },
              { at: mid, color: midColor },
              { at: max, color: maxColor },
            ],
          };
        if (style === 'dataBar')
          return { type: 'dataBar', color: barColor, negativeColor, min, max, barOnly };
        const n = ICON_SETS.find(([s]) => s === iconSet)?.[2] ?? 3;
        return { type: 'icons', set: iconSet, thresholds: thresholds(n), reverse, iconOnly };
      }
      case 'contain':
        switch (contains) {
          case 'value': {
            const two = operator === 'between' || operator === 'outside';
            if (first.trim() === '' || (two && second.trim() === '')) return undefined;
            return {
              type: 'cellValue',
              operator,
              formulas: two ? [operand(first), operand(second)] : [operand(first)],
              format,
            };
          }
          case 'text':
            return first === ''
              ? undefined
              : { type: 'condition', condition: { type: 'textContains', value: first }, format };
          case 'date':
            return { type: 'dateOccurring', period, format };
          case 'blanks':
            return { type: 'condition', condition: { type: 'isEmpty' }, format };
          case 'noBlanks':
            return { type: 'condition', condition: { type: 'isNotEmpty' }, format };
          case 'errors':
          case 'noErrors':
            return { type: 'errors', errors: contains === 'errors', format };
        }
        return undefined;
      case 'rank': {
        const n = Number(count);
        return Number.isInteger(n) && n >= 1
          ? { type: 'rank', bottom, percent, count: n, format }
          : undefined;
      }
      case 'average': {
        const below = averageKind.startsWith('below');
        const equal = averageKind.endsWith('OrEqual');
        const deviations = /(\d)$/.exec(averageKind)?.[1];
        return {
          type: 'average',
          below,
          ...(equal ? { equal } : {}),
          ...(deviations === undefined ? {} : { stdDev: Number(deviations) }),
          format,
        };
      }
      case 'unique':
        return { type: 'duplicate', unique, format };
      case 'formula':
        return formula.trim() === ''
          ? undefined
          : {
              type: 'condition',
              condition: {
                type: 'customFormula',
                formula: formula.startsWith('=') ? formula : `=${formula}`,
              },
              format,
            };
    }
  }

  const made = make();
  const two = operator === 'between' || operator === 'outside';
  return (
    <RibbonDialog
      title="New Formatting Rule"
      action="OK"
      close={close}
      disabled={made === undefined}
      submit={() => {
        if (made !== undefined && addRule(editor, made, stopIfTrue)) close();
      }}
    >
      <RibbonField label="Select a Rule Type">
        <Select value={type} onChange={(e) => setType(e.currentTarget.value as RuleType)}>
          {RULE_TYPES.map(([t, name]) => (
            <option key={t} value={t}>
              {name}
            </option>
          ))}
        </Select>
      </RibbonField>
      {type === 'values' ? (
        <>
          <RibbonField label="Format Style">
            <Select value={style} onChange={(e) => setStyle(e.currentTarget.value as Style)}>
              <option value="2color">2-Color Scale</option>
              <option value="3color">3-Color Scale</option>
              <option value="dataBar">Data Bar</option>
              <option value="icons">Icon Sets</option>
            </Select>
          </RibbonField>
          {style === 'icons' ? (
            <>
              <RibbonField label="Icon Style">
                <Select
                  value={iconSet}
                  onChange={(e) => setIconSet(e.currentTarget.value as IconSet)}
                >
                  {ICON_SETS.map(([s, name]) => (
                    <option key={s} value={s}>
                      {name}
                    </option>
                  ))}
                </Select>
              </RibbonField>
              <div className="ribbon-checks">
                <label>
                  <input
                    type="checkbox"
                    checked={reverse}
                    onChange={(e) => setReverse(e.currentTarget.checked)}
                  />
                  Reverse Icon Order
                </label>
                <label>
                  <input
                    type="checkbox"
                    checked={iconOnly}
                    onChange={(e) => setIconOnly(e.currentTarget.checked)}
                  />
                  Show Icon Only
                </label>
              </div>
            </>
          ) : (
            <>
              <ThresholdField label="Minimum" value={min} onChange={setMin} />
              {style === '3color' ? (
                <ThresholdField label="Midpoint" value={mid} onChange={setMid} />
              ) : null}
              <ThresholdField label="Maximum" value={max} onChange={setMax} />
              {style === 'dataBar' ? (
                <div className="ribbon-grid-two">
                  <ColorField label="Bar color" value={barColor} set={setBarColor} />
                  <ColorField
                    label="Negative bar color"
                    value={negativeColor}
                    set={setNegativeColor}
                  />
                  <label className="x-pane-check">
                    <input
                      type="checkbox"
                      checked={barOnly}
                      onChange={(e) => setBarOnly(e.currentTarget.checked)}
                    />
                    Show Bar Only
                  </label>
                </div>
              ) : (
                <div className="ribbon-grid-two">
                  <ColorField label="Minimum color" value={minColor} set={setMinColor} />
                  {style === '3color' ? (
                    <ColorField label="Midpoint color" value={midColor} set={setMidColor} />
                  ) : null}
                  <ColorField label="Maximum color" value={maxColor} set={setMaxColor} />
                </div>
              )}
            </>
          )}
        </>
      ) : null}
      {type === 'contain' ? (
        <>
          <RibbonField label="Format only cells with">
            <Select
              value={contains}
              onChange={(e) => setContains(e.currentTarget.value as Contains)}
            >
              <option value="value">Cell Value</option>
              <option value="text">Specific Text</option>
              <option value="date">Dates Occurring</option>
              <option value="blanks">Blanks</option>
              <option value="noBlanks">No Blanks</option>
              <option value="errors">Errors</option>
              <option value="noErrors">No Errors</option>
            </Select>
          </RibbonField>
          {contains === 'value' ? (
            <>
              <RibbonField label="Operator">
                <Select
                  value={operator}
                  onChange={(e) => setOperator(e.currentTarget.value as ValidationOperator)}
                >
                  {OPERATORS.map(([o, name]) => (
                    <option key={o} value={o}>
                      {name}
                    </option>
                  ))}
                </Select>
              </RibbonField>
              <RibbonField label={two ? 'From' : 'Value'}>
                <input value={first} onChange={(e) => setFirst(e.currentTarget.value)} />
              </RibbonField>
              {two ? (
                <RibbonField label="To">
                  <input value={second} onChange={(e) => setSecond(e.currentTarget.value)} />
                </RibbonField>
              ) : null}
            </>
          ) : contains === 'text' ? (
            <RibbonField label="Containing">
              <input value={first} onChange={(e) => setFirst(e.currentTarget.value)} />
            </RibbonField>
          ) : contains === 'date' ? (
            <RibbonField label="Date">
              <Select
                value={period}
                onChange={(e) => setPeriod(e.currentTarget.value as DatePeriod)}
              >
                {PERIODS.map(([p, name]) => (
                  <option key={p} value={p}>
                    {name}
                  </option>
                ))}
              </Select>
            </RibbonField>
          ) : null}
        </>
      ) : null}
      {type === 'rank' ? (
        <div className="ribbon-grid-two">
          <RibbonField label="Rank">
            <Select
              value={bottom ? 'bottom' : 'top'}
              onChange={(e) => setBottom(e.currentTarget.value === 'bottom')}
            >
              <option value="top">Top</option>
              <option value="bottom">Bottom</option>
            </Select>
          </RibbonField>
          <RibbonField label="Count">
            <input value={count} onChange={(e) => setCount(e.currentTarget.value)} />
          </RibbonField>
          <label className="x-pane-check">
            <input
              type="checkbox"
              checked={percent}
              onChange={(e) => setPercent(e.currentTarget.checked)}
            />
            % of the selected range
          </label>
        </div>
      ) : null}
      {type === 'average' ? (
        <RibbonField label="Format values that are">
          <Select value={averageKind} onChange={(e) => setAverageKind(e.currentTarget.value)}>
            <option value="above">above</option>
            <option value="below">below</option>
            <option value="aboveOrEqual">equal or above</option>
            <option value="belowOrEqual">equal or below</option>
            <option value="above1">1 std dev above</option>
            <option value="below1">1 std dev below</option>
            <option value="above2">2 std dev above</option>
            <option value="below2">2 std dev below</option>
            <option value="above3">3 std dev above</option>
            <option value="below3">3 std dev below</option>
          </Select>
        </RibbonField>
      ) : null}
      {type === 'unique' ? (
        <RibbonField label="Format all">
          <Select
            value={unique ? 'unique' : 'duplicate'}
            onChange={(e) => setUnique(e.currentTarget.value === 'unique')}
          >
            <option value="duplicate">duplicate</option>
            <option value="unique">unique</option>
          </Select>
        </RibbonField>
      ) : null}
      {type === 'formula' ? (
        <RibbonField label="Format values where this formula is true">
          <input value={formula} onChange={(e) => setFormula(e.currentTarget.value)} />
        </RibbonField>
      ) : null}
      {type === 'values' ? null : <LookField onChange={setFormat} />}
      <label className="x-pane-check">
        <input
          type="checkbox"
          checked={stopIfTrue}
          onChange={(e) => setStopIfTrue(e.currentTarget.checked)}
        />
        Stop If True
      </label>
    </RibbonDialog>
  );
}

const newRule = () => openDialog((close) => <NewRule close={close} />);

/** What a rule is, as Manage Rules lists it. */
function describe(rule: ConditionalRule): string {
  const e = rule.effect;
  switch (e.type) {
    case 'cellValue':
      return `Cell Value ${OPERATORS.find(([o]) => o === e.operator)?.[1] ?? e.operator} ${e.formulas.map((f) => f.replace(/^=/, '')).join(' and ')}`;
    case 'condition':
      return e.condition.type === 'customFormula'
        ? `Formula: ${e.condition.formula}`
        : e.condition.type === 'textContains'
          ? `Cell Value contains "${e.condition.value}"`
          : 'Condition';
    case 'dateOccurring':
      return `Dates: ${PERIODS.find(([p]) => p === e.period)?.[1] ?? e.period}`;
    case 'errors':
      return e.errors ? 'Errors' : 'No Errors';
    case 'duplicate':
      return e.unique ? 'Unique Values' : 'Duplicate Values';
    case 'rank':
      return `${e.bottom ? 'Bottom' : 'Top'} ${e.count}${e.percent ? '%' : ''}`;
    case 'average':
      return `${e.below ? 'Below' : 'Above'} Average`;
    case 'dataBar':
      return 'Data Bar';
    case 'colorScale':
      return `${e.stops.length}-Color Scale`;
    case 'icons':
      return 'Icon Set';
  }
}

/** Manage Rules: the sheet's rules in order, each to move, stop or remove; New Rule. */
function ManageRules() {
  const editor = useEditor();
  const { sheet } = editor;
  const rules = editor.workbook.conditionalRules(sheet);
  return (
    <div className="x-pane-list">
      <button type="button" className="x-pane-primary" onClick={newRule}>
        New Rule
      </button>
      {rules.length === 0 ? <p className="x-pane-empty">No rules on this sheet.</p> : null}
      <ol className="x-rules" aria-label="Rules on this sheet">
        {rules.map((rule, i) => (
          <li key={rule.id} aria-label={describe(rule)}>
            <span>{describe(rule)}</span>
            <div className="x-pane-buttons">
              <button
                type="button"
                disabled={i === 0}
                onClick={() =>
                  editor.apply({ type: 'moveConditionalRule', sheet, id: rule.id, to: i - 1 })
                }
              >
                Move Up
              </button>
              <button
                type="button"
                disabled={i === rules.length - 1}
                onClick={() =>
                  editor.apply({ type: 'moveConditionalRule', sheet, id: rule.id, to: i + 1 })
                }
              >
                Move Down
              </button>
              <button
                type="button"
                onClick={() => editor.apply({ type: 'removeConditionalRule', sheet, id: rule.id })}
              >
                Delete Rule
              </button>
            </div>
            <label className="x-pane-check">
              <input
                type="checkbox"
                checked={rule.stopIfTrue === true}
                onChange={(e) => {
                  const { stopIfTrue: _, ...rest } = rule;
                  editor.apply({
                    type: 'setConditionalRule',
                    sheet,
                    rule: e.currentTarget.checked ? { ...rest, stopIfTrue: true } : rest,
                  });
                }}
              />
              Stop If True
            </label>
          </li>
        ))}
      </ol>
    </div>
  );
}

const BARS: [string, string][] = [
  ['Blue Data Bar', '#638ec6'],
  ['Green Data Bar', '#63be7b'],
  ['Red Data Bar', '#f8696b'],
  ['Orange Data Bar', '#ffb628'],
  ['Light Blue Data Bar', '#008aef'],
  ['Purple Data Bar', '#d6007b'],
];

const SCALES: [string, string[]][] = [
  ['Green - Yellow - Red Color Scale', ['#63be7b', '#ffeb84', '#f8696b']],
  ['Red - Yellow - Green Color Scale', ['#f8696b', '#ffeb84', '#63be7b']],
  ['Green - White - Red Color Scale', ['#63be7b', '#fcfcff', '#f8696b']],
  ['Red - White - Green Color Scale', ['#f8696b', '#fcfcff', '#63be7b']],
  ['Blue - White - Red Color Scale', ['#5a8ac6', '#fcfcff', '#f8696b']],
  ['Red - White - Blue Color Scale', ['#f8696b', '#fcfcff', '#5a8ac6']],
  ['White - Red Color Scale', ['#fcfcff', '#f8696b']],
  ['Red - White Color Scale', ['#f8696b', '#fcfcff']],
  ['Green - White Color Scale', ['#63be7b', '#fcfcff']],
  ['White - Green Color Scale', ['#fcfcff', '#63be7b']],
  ['Green - Yellow Color Scale', ['#63be7b', '#ffef9c']],
  ['Yellow - Green Color Scale', ['#ffef9c', '#63be7b']],
];

const ICON_SETS: [IconSet, string, number][] = [
  ['threeArrows', '3 Arrows (Colored)', 3],
  ['threeArrowsGray', '3 Arrows (Gray)', 3],
  ['threeTriangles', '3 Triangles', 3],
  ['fourArrows', '4 Arrows (Colored)', 4],
  ['fourArrowsGray', '4 Arrows (Gray)', 4],
  ['fiveArrows', '5 Arrows (Colored)', 5],
  ['fiveArrowsGray', '5 Arrows (Gray)', 5],
  ['threeTrafficLights', '3 Traffic Lights (Unrimmed)', 3],
  ['threeTrafficLightsRimmed', '3 Traffic Lights (Rimmed)', 3],
  ['threeSigns', '3 Signs', 3],
  ['fourTrafficLights', '4 Traffic Lights', 4],
  ['fourRedToBlack', 'Red To Black', 4],
  ['threeSymbolsCircled', '3 Symbols (Circled)', 3],
  ['threeSymbols', '3 Symbols (Uncircled)', 3],
  ['threeFlags', '3 Flags', 3],
  ['threeStars', '3 Stars', 3],
  ['fourRatings', '4 Ratings', 4],
  ['fiveQuarters', '5 Quarters', 5],
  ['fiveRatings', '5 Ratings', 5],
  ['fiveBoxes', '5 Boxes', 5],
];

/** An icon set's thresholds, as Excel's defaults: even percents. */
const thresholds = (n: number): Threshold[] =>
  Array.from({ length: n - 1 }, (_, i) => ({
    type: 'percent',
    value: Math.round(((i + 1) * 100) / n),
  }));

export function conditionalEntries(editor: Editor): MenuEntry[] {
  const { sheet } = editor;
  return [
    { type: 'heading', label: 'Conditional Formatting' },
    {
      label: 'Highlight Cell Rules',
      icon: 'cf-highlight',
      submenu: () => [
        { label: 'Greater Than...', icon: 'cf-greater', run: quick('greater') },
        { label: 'Less Than...', icon: 'cf-less', run: quick('less') },
        { label: 'Between...', icon: 'cf-between', run: quick('between') },
        { label: 'Equal To...', icon: 'cf-equal', run: quick('equal') },
        { label: 'Text that Contains...', icon: 'cf-text', run: quick('text') },
        { label: 'A Date Occurring...', icon: 'cf-date', run: quick('date') },
        { label: 'Duplicate Values...', icon: 'cf-duplicate', run: quick('duplicate') },
        { type: 'divider' },
        { label: 'More Rules...', run: newRule },
      ],
    },
    {
      label: 'Top/Bottom Rules',
      icon: 'cf-top-bottom',
      submenu: () => [
        { label: 'Top 10 Items...', icon: 'cf-top', run: quick('top') },
        { label: 'Top 10%...', icon: 'cf-top-percent', run: quick('topPercent') },
        { label: 'Bottom 10 Items...', icon: 'cf-bottom', run: quick('bottom') },
        { label: 'Bottom 10%...', icon: 'cf-bottom-percent', run: quick('bottomPercent') },
        { label: 'Above Average...', icon: 'cf-above', run: quick('above') },
        { label: 'Below Average...', icon: 'cf-below', run: quick('below') },
        { type: 'divider' },
        { label: 'More Rules...', run: newRule },
      ],
    },
    { type: 'divider' },
    {
      label: 'Data Bars',
      icon: 'cf-data-bars',
      submenu: () => [
        { type: 'heading', label: 'Gradient Fill' },
        {
          type: 'custom',
          label: 'Data Bars',
          render: () => (
            <Tiles
              label="Gradient Fill"
              items={BARS}
              columns={3}
              name={([name]) => name}
              onPick={([, color]) =>
                addRule(editor, {
                  type: 'dataBar',
                  color,
                  negativeColor: '#ff0000',
                  min: { type: 'min' },
                  max: { type: 'max' },
                })
              }
              render={([, color]) => (
                <span className="x-bar-tile">
                  {[90, 60, 30].map((w) => (
                    <span
                      key={w}
                      style={{
                        width: `${w}%`,
                        background: `linear-gradient(90deg, ${color}, #fff)`,
                      }}
                    />
                  ))}
                </span>
              )}
            />
          ),
        },
        { type: 'divider' },
        { label: 'More Rules...', run: newRule },
      ],
    },
    {
      label: 'Color Scales',
      icon: 'cf-color-scales',
      submenu: () => [
        {
          type: 'custom',
          label: 'Color Scales',
          render: () => (
            <Tiles
              label="Color Scales"
              items={SCALES}
              columns={4}
              name={([name]) => name}
              onPick={([, colors]) =>
                addRule(editor, {
                  type: 'colorScale',
                  stops: colors.map((color, i) => ({
                    at:
                      i === 0
                        ? { type: 'min' }
                        : i === colors.length - 1
                          ? { type: 'max' }
                          : { type: 'percentile', value: 50 },
                    color,
                  })),
                })
              }
              render={([, colors]) => (
                <span
                  className="x-scale-tile"
                  style={{ background: `linear-gradient(180deg, ${colors.join(', ')})` }}
                />
              )}
            />
          ),
        },
        { type: 'divider' },
        { label: 'More Rules...', run: newRule },
      ],
    },
    {
      label: 'Icon Sets',
      icon: 'cf-icon-sets',
      submenu: () => [
        ...ICON_SETS.map(([set, name, n]): MenuEntry => ({
          label: name,
          run: () =>
            addRule(editor, { type: 'icons', set, thresholds: thresholds(n), reverse: false }),
        })),
        { type: 'divider' },
        { label: 'More Rules...', run: newRule },
      ],
    },
    { type: 'divider' },
    { label: 'New Rule', icon: 'cf-new-rule', run: newRule },
    {
      label: 'Clear Rules',
      icon: 'cf-clear',
      submenu: () => [
        {
          label: 'Clear Rules from Selected Cells',
          run: () => {
            editor.apply({ type: 'clearConditionalRules', sheet, ranges: editor.ranges });
            editor.focusGrid();
          },
        },
        {
          label: 'Clear Rules from Entire Sheet',
          run: () => {
            editor.apply({ type: 'clearConditionalRules', sheet });
            editor.focusGrid();
          },
        },
      ],
    },
    {
      label: 'Manage Rules',
      icon: 'cf-manage',
      run: () =>
        openPane({
          id: 'conditional-formatting',
          title: 'Conditional Formatting',
          render: () => <ManageRules />,
        }),
    },
  ];
}
