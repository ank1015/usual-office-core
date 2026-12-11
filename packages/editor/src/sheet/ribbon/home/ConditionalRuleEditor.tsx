import {
  type Border,
  type ConditionalEffect,
  type ConditionalRule,
  type DatePeriod,
  type FormatPatch,
  isValidNumberFormat,
  type NumberFormat,
  type Range,
  type Threshold,
  type ValidationOperator,
} from '@usual-office/core/sheets';
import { type ReactNode, useId, useLayoutEffect, useRef, useState } from 'react';

import { useEditor } from '../../editor.tsx';
import { RibbonField } from '../../../editor/ribbon/controls.tsx';
import { rangeText } from '../data/region.ts';
import { Icon } from '../../../editor/ribbon/Icon.tsx';
import { absolute, parseReference } from '../insert/reference.ts';
import { Select } from '../Select.tsx';
import {
  BARS,
  BAR_FILLS,
  barName,
  BarPreview,
  barPreset,
  FormatPreview,
  ICON_GROUPS,
  IconPreview,
  iconPreset,
  SCALES,
  ScalePreview,
  scalePreset,
} from './conditionalVisuals.tsx';

type Formatted = Extract<ConditionalEffect, { format: FormatPatch }>;
type Visual = Exclude<ConditionalEffect, Formatted>;
type Look = { format: FormatPatch; border?: Border | undefined };

const DEFAULT_FORMAT: FormatPatch = { fillColor: '#ffc7ce', textColor: '#9c0006' };

const LOOKS: { name: string; look: Look }[] = [
  {
    name: 'Light Red Fill with Dark Red Text',
    look: { format: DEFAULT_FORMAT },
  },
  {
    name: 'Yellow Fill with Dark Yellow Text',
    look: { format: { fillColor: '#ffeb9c', textColor: '#9c5700' } },
  },
  {
    name: 'Green Fill with Dark Green Text',
    look: { format: { fillColor: '#c6efce', textColor: '#006100' } },
  },
  { name: 'Light Red Fill', look: { format: { fillColor: '#ffc7ce' } } },
  { name: 'Red Text', look: { format: { textColor: '#9c0006' } } },
  { name: 'Red Border', look: { format: {}, border: { style: 'solid', color: '#9c0006' } } },
];

export const PERIODS: [DatePeriod, string][] = [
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

export const OPERATORS: [ValidationOperator, string][] = [
  ['greater', 'Greater than'],
  ['less', 'Less than'],
  ['between', 'Between'],
  ['equal', 'Equal to'],
  ['notEqual', 'Not equal to'],
  ['outside', 'Not between'],
  ['greaterOrEqual', 'Greater than or equal to'],
  ['lessOrEqual', 'Less than or equal to'],
];

const HIGHLIGHT = [
  ['cellValue', 'Cell value'],
  ['text', 'Specific text'],
  ['dateOccurring', 'Date occurring'],
  ['duplicate', 'Duplicate values'],
  ['unique', 'Unique values'],
  ['isEmpty', 'Blanks'],
  ['isNotEmpty', 'No blanks'],
  ['errors', 'Errors'],
  ['noErrors', 'No errors'],
] as const;
type Highlight = (typeof HIGHLIGHT)[number][0] | 'condition';

const RANKS = [
  ['top', 'Top'],
  ['bottom', 'Bottom'],
  ['above', 'Above average'],
  ['below', 'Below average'],
  ['aboveOrEqual', 'Equal or above average'],
  ['belowOrEqual', 'Equal or below average'],
  ['above1', '1 std dev above'],
  ['below1', '1 std dev below'],
  ['above2', '2 std dev above'],
  ['below2', '2 std dev below'],
  ['above3', '3 std dev above'],
  ['below3', '3 std dev below'],
] as const;
type Rank = (typeof RANKS)[number][0];

export const cellValue = (operator: ValidationOperator, format = DEFAULT_FORMAT): Formatted => ({
  type: 'cellValue',
  operator,
  formulas: operator === 'between' || operator === 'outside' ? ['', ''] : [''],
  format,
});

export function highlightEffect(kind: Highlight, format = DEFAULT_FORMAT): Formatted {
  switch (kind) {
    case 'cellValue':
      return cellValue('greater', format);
    case 'text':
      return { type: 'condition', condition: { type: 'textContains', value: '' }, format };
    case 'dateOccurring':
      return { type: 'dateOccurring', period: 'yesterday', format };
    case 'duplicate':
    case 'unique':
      return { type: 'duplicate', unique: kind === 'unique', format };
    case 'isEmpty':
    case 'isNotEmpty':
      return { type: 'condition', condition: { type: kind }, format };
    case 'errors':
    case 'noErrors':
      return { type: 'errors', errors: kind === 'errors', format };
    case 'condition':
      return { type: 'condition', condition: { type: 'isNotEmpty' }, format };
  }
}

function highlightKind(effect: Formatted): Highlight {
  switch (effect.type) {
    case 'rank':
    case 'average':
      return 'cellValue';
    case 'condition':
      if (effect.condition.type === 'textContains') return 'text';
      if (effect.condition.type === 'isEmpty' || effect.condition.type === 'isNotEmpty')
        return effect.condition.type;
      return 'condition';
    case 'duplicate':
      return effect.unique ? 'unique' : 'duplicate';
    case 'errors':
      return effect.errors ? 'errors' : 'noErrors';
    default:
      return effect.type;
  }
}

export function rankEffect(kind: Rank, percent = false, format = DEFAULT_FORMAT): Formatted {
  if (kind === 'top' || kind === 'bottom') {
    return { type: 'rank', bottom: kind === 'bottom', percent, count: 10, format };
  }
  const stdDev = Number(kind.at(-1));
  return {
    type: 'average',
    below: kind.startsWith('below'),
    ...(kind.endsWith('OrEqual') ? { equal: true } : {}),
    ...(stdDev ? { stdDev } : {}),
    format,
  };
}

function rankKind(effect: Extract<Formatted, { type: 'rank' | 'average' }>): Rank {
  if (effect.type === 'rank') return effect.bottom ? 'bottom' : 'top';
  const side = effect.below ? 'below' : 'above';
  if (effect.equal) return `${side}OrEqual`;
  if (effect.stdDev === 1 || effect.stdDev === 2 || effect.stdDev === 3)
    return `${side}${effect.stdDev}`;
  return side;
}

const TABS = [
  ['highlight', 'Highlight', 'cf-highlight'],
  ['rank', 'Top/Bottom', 'cf-top-bottom'],
  ['dataBar', 'Data Bar', 'cf-data-bars'],
  ['colorScale', 'Color Scale', 'cf-color-scales'],
  ['icons', 'Icon Set', 'cf-icon-sets'],
  ['formula', 'Formula', 'formulas:insert-function'],
] as const;
export type RuleTab = (typeof TABS)[number][0];

function tabOf(effect: ConditionalEffect): RuleTab {
  if (effect.type === 'rank' || effect.type === 'average') return 'rank';
  if (!('format' in effect)) return effect.type;
  return effect.type === 'condition' && effect.condition.type === 'customFormula'
    ? 'formula'
    : 'highlight';
}

export function startEffect(tab: RuleTab, format = DEFAULT_FORMAT): ConditionalEffect {
  switch (tab) {
    case 'highlight':
      return cellValue('greater', format);
    case 'rank':
      return rankEffect('top', false, format);
    case 'dataBar':
      return barPreset(BARS[0][1], true);
    case 'colorScale':
      return scalePreset(SCALES[0][1]);
    case 'icons':
      return iconPreset('threeArrows', 3);
    case 'formula':
      return { type: 'condition', condition: { type: 'customFormula', formula: '' }, format };
  }
}

function Choice<T extends string>({
  label,
  value,
  choices,
  set,
}: {
  label: string;
  value: T;
  choices: ReadonlyArray<readonly [T, string]>;
  set: (value: T) => void;
}) {
  return (
    <RibbonField label={label}>
      <Select value={value} onChange={(e) => set(e.currentTarget.value as T)}>
        {choices.map(([id, name]) => (
          <option key={id} value={id}>
            {name}
          </option>
        ))}
      </Select>
    </RibbonField>
  );
}

function Check({
  label,
  checked,
  set,
}: {
  label: string;
  checked: boolean;
  set: (value: boolean) => void;
}) {
  return (
    <label className="x-pane-check">
      <input type="checkbox" checked={checked} onChange={(e) => set(e.currentTarget.checked)} />
      {label}
    </label>
  );
}

function Color({
  label,
  value,
  set,
}: {
  label: string;
  value: string;
  set: (value: string) => void;
}) {
  return (
    <RibbonField label={label}>
      <input type="color" value={value} onChange={(e) => set(e.currentTarget.value)} />
    </RibbonField>
  );
}

const BORDER_STYLES: [Border['style'] | 'none', string][] = [
  ['none', 'None'],
  ['solid', 'Thin'],
  ['solidMedium', 'Medium'],
  ['solidThick', 'Thick'],
  ['dashed', 'Dashed'],
  ['dotted', 'Dotted'],
  ['double', 'Double'],
];

const NUMBER_FORMATS: [NumberFormat['kind'] | 'none', string][] = [
  ['none', 'Current cell format'],
  ['automatic', 'General'],
  ['number', 'Number'],
  ['currency', 'Currency'],
  ['currencyRounded', 'Rounded currency'],
  ['accounting', 'Accounting'],
  ['financial', 'Financial'],
  ['percent', 'Percentage'],
  ['date', 'Date'],
  ['time', 'Time'],
  ['dateTime', 'Date and time'],
  ['duration', 'Duration'],
  ['scientific', 'Scientific'],
  ['text', 'Text'],
  ['custom', 'Custom'],
];

function FormatStyle({ look, set }: { look: Look; set: (look: Look) => void }) {
  const active = LOOKS.findIndex(
    ({ look: preset }) =>
      Object.keys(look.format).length === Object.keys(preset.format).length &&
      Object.entries(preset.format).every(
        ([key, value]) => look.format[key as keyof FormatPatch] === value,
      ) &&
      look.border?.style === preset.border?.style &&
      look.border?.color === preset.border?.color,
  );
  const [custom, setCustom] = useState(active === -1);
  const { format, border } = look;
  const patch = (next: FormatPatch) => set({ ...look, format: { ...format, ...next } });
  const fontStyle = format.bold
    ? format.italic
      ? 'boldItalic'
      : 'bold'
    : format.italic
      ? 'italic'
      : 'regular';
  const number = format.numberFormat;
  return (
    <section className="cf-format-style" aria-label="Format Style">
      <h3>Format Style</h3>
      <div className="cf-presets">
        {LOOKS.map(({ name, look: preset }, index) => (
          <button
            key={name}
            type="button"
            aria-label={name}
            aria-pressed={!custom && index === active}
            title={name}
            onClick={() => {
              if (index !== active) set(preset);
              setCustom(false);
            }}
          >
            <FormatPreview {...preset} />
          </button>
        ))}
        <button
          type="button"
          aria-label="Custom Format"
          title="Custom Format"
          aria-pressed={custom}
          onClick={() => setCustom(!custom)}
        >
          <Icon icon="add" size={16} />
        </button>
      </div>
      {custom ? (
        <div className="cf-custom-format">
          <FormatPreview {...look} sample="AaBbCc" />
          <Choice
            label="Font style"
            value={fontStyle}
            choices={[
              ['regular', 'Regular'],
              ['bold', 'Bold'],
              ['italic', 'Italic'],
              ['boldItalic', 'Bold Italic'],
            ]}
            set={(style) =>
              patch({
                bold: style === 'bold' || style === 'boldItalic',
                italic: style === 'italic' || style === 'boldItalic',
              })
            }
          />
          <div className="cf-inline">
            <Check
              label="Underline"
              checked={format.underline === true}
              set={(underline) =>
                patch({ underline, ...(format.doubleUnderline ? { doubleUnderline: false } : {}) })
              }
            />
            <Check
              label="Strikethrough"
              checked={format.strikethrough === true}
              set={(strikethrough) => patch({ strikethrough })}
            />
          </div>
          <div className="cf-inline">
            <Color
              label="Font color"
              value={format.textColor ?? '#000000'}
              set={(textColor) => patch({ textColor })}
            />
            <Color
              label="Fill color"
              value={format.fillColor ?? '#ffffff'}
              set={(fillColor) => patch({ fillColor })}
            />
          </div>
          <Choice
            label="Border"
            value={border?.style ?? 'none'}
            choices={BORDER_STYLES}
            set={(style) =>
              set({
                format,
                border: style === 'none' ? undefined : { style, color: border?.color ?? '#000000' },
              })
            }
          />
          {border ? (
            <Color
              label="Border color"
              value={border.color}
              set={(color) => set({ format, border: { ...border, color } })}
            />
          ) : null}
          <Choice
            label="Number format"
            value={number?.kind ?? 'none'}
            choices={NUMBER_FORMATS}
            set={(kind) => {
              if (kind === 'none') {
                const { numberFormat: _, ...rest } = format;
                set({ ...look, format: rest });
              } else {
                patch({ numberFormat: kind === 'custom' ? { kind, pattern: '0.00' } : { kind } });
              }
            }}
          />
          {number?.kind === 'custom' ? (
            <RibbonField label="Format code">
              <input
                value={number.pattern ?? ''}
                onChange={(e) =>
                  patch({ numberFormat: { kind: 'custom', pattern: e.currentTarget.value } })
                }
              />
            </RibbonField>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}

type StartPick = (pick: {
  label: string;
  accept: (selection: Range[]) => void;
  returnTo: HTMLInputElement | null;
  restoreSelection: boolean;
}) => void;

function ReferenceField({
  label,
  value,
  set,
  pick,
  read,
  autoFocus,
}: {
  label: string;
  value: string;
  set: (value: string) => void;
  pick: StartPick;
  read: (selection: Range[]) => string;
  autoFocus?: boolean;
}) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  return (
    <div className="ribbon-field cf-reference">
      <label htmlFor={id} className={label === 'Value' ? 'cf-field-label' : undefined}>
        {label}
      </label>
      <div className="cf-input-with-button">
        <input
          id={id}
          ref={input}
          autoFocus={autoFocus}
          placeholder={label === 'Value' ? 'Input value or select a cell' : undefined}
          value={value}
          onChange={(e) => set(e.currentTarget.value)}
        />
        <button
          className="x-pane-button"
          type="button"
          aria-label={`Pick ${label}`}
          title={`Pick ${label}`}
          onClick={() =>
            pick({
              label,
              accept: (selection) => set(read(selection)),
              returnTo: input.current,
              restoreSelection: read === asReference,
            })
          }
        >
          <Icon icon="border-outside" size={16} />
        </button>
      </div>
    </div>
  );
}

const asRangeText = (ranges: Range[]) => ranges.map(rangeText).join(', ');
const asReference = (ranges: Range[]) => {
  const last = ranges.at(-1);
  return last ? `=${absolute(last)}` : '';
};

function HighlightFields({
  effect,
  set,
  pick,
}: {
  effect: Formatted;
  set: (next: Formatted) => void;
  pick: StartPick;
}) {
  const kind = highlightKind(effect);
  const choices =
    kind === 'condition' ? [...HIGHLIGHT, ['condition', 'Condition'] as const] : HIGHLIGHT;
  return (
    <>
      <h3>Highlight cells with</h3>
      <div className="cf-rule-choice-row">
        <Choice
          label="Highlight cells with"
          value={kind}
          choices={choices}
          set={(next) => set(highlightEffect(next, effect.format))}
        />
        {effect.type === 'cellValue' ? (
          <Choice
            label="Comparison"
            value={effect.operator}
            choices={OPERATORS}
            set={(operator) => {
              const first = effect.formulas[0] ?? '';
              const formulas =
                operator === 'between' || operator === 'outside'
                  ? [first, effect.formulas[1] ?? '']
                  : [first];
              set({ ...effect, operator, formulas });
            }}
          />
        ) : effect.type === 'dateOccurring' ? (
          <Choice
            label="Date"
            value={effect.period}
            choices={PERIODS}
            set={(period) => set({ ...effect, period })}
          />
        ) : null}
      </div>
      {effect.type === 'cellValue' ? (
        <>
          <ReferenceField
            label={effect.formulas.length === 2 ? 'From' : 'Value'}
            value={effect.formulas[0] ?? ''}
            set={(value) => set({ ...effect, formulas: [value, ...effect.formulas.slice(1)] })}
            pick={pick}
            read={asReference}
            autoFocus
          />
          {effect.formulas.length === 2 ? (
            <ReferenceField
              label="To"
              value={effect.formulas[1] ?? ''}
              set={(value) => set({ ...effect, formulas: [effect.formulas[0] ?? '', value] })}
              pick={pick}
              read={asReference}
            />
          ) : null}
        </>
      ) : effect.type === 'condition' && effect.condition.type === 'textContains' ? (
        <RibbonField label="Text">
          <input
            autoFocus
            value={effect.condition.value}
            onChange={(e) =>
              set({ ...effect, condition: { type: 'textContains', value: e.currentTarget.value } })
            }
          />
        </RibbonField>
      ) : null}
    </>
  );
}

function RankFields({
  effect,
  set,
}: {
  effect: Extract<Formatted, { type: 'rank' | 'average' }>;
  set: (next: Formatted) => void;
}) {
  return (
    <>
      <Choice
        label="Highlight Top or Bottom values"
        value={rankKind(effect)}
        choices={RANKS}
        set={(kind) => {
          if (effect.type === 'rank' && (kind === 'top' || kind === 'bottom'))
            set({ ...effect, bottom: kind === 'bottom' });
          else set(rankEffect(kind, false, effect.format));
        }}
      />
      {effect.type === 'rank' ? (
        <div className="cf-inline">
          <RibbonField label="Rank">
            <input
              autoFocus
              type="number"
              min="1"
              max={effect.percent ? 100 : 1000}
              step="1"
              value={Number.isFinite(effect.count) ? effect.count : ''}
              onChange={(e) => set({ ...effect, count: e.currentTarget.valueAsNumber })}
            />
          </RibbonField>
          <Choice
            label="Units"
            value={effect.percent ? 'percent' : 'items'}
            choices={[
              ['items', 'Items'],
              ['percent', 'Percent'],
            ]}
            set={(units) => set({ ...effect, percent: units === 'percent' })}
          />
        </div>
      ) : null}
    </>
  );
}

const THRESHOLDS: [Threshold['type'], string][] = [
  ['min', 'Lowest Value'],
  ['max', 'Highest Value'],
  ['number', 'Number'],
  ['percent', 'Percent'],
  ['percentile', 'Percentile'],
  ['formula', 'Formula'],
];

function ThresholdField({
  label,
  value,
  bound,
  set,
  pick,
}: {
  label: string;
  value: Threshold | undefined;
  bound?: 'min' | 'max' | undefined;
  set: (value: Threshold | undefined) => void;
  pick: StartPick;
}) {
  const allowed = THRESHOLDS.filter(
    ([type]) => (type !== 'min' && type !== 'max') || type === bound,
  );
  const choices: [Threshold['type'] | 'auto', string][] = bound
    ? [['auto', 'Automatic'], ...allowed]
    : allowed;
  return (
    <div className="cf-threshold">
      <Choice
        label={`${label} type`}
        value={value?.type ?? 'auto'}
        choices={choices}
        set={(type) => {
          if (type === 'auto') set(undefined);
          else if (type === 'min' || type === 'max') set({ type });
          else if (type === 'formula') set({ type, formula: '' });
          else set({ type, value: value && 'value' in value ? value.value : 0 });
        }}
      />
      {value?.type === 'formula' ? (
        <ReferenceField
          label={`${label} formula`}
          value={value.formula}
          set={(formula) => set({ type: 'formula', formula })}
          pick={pick}
          read={asReference}
        />
      ) : value && 'value' in value ? (
        <RibbonField label={`${label} value`}>
          <input
            type="number"
            step="any"
            value={Number.isFinite(value.value) ? value.value : ''}
            onChange={(e) => set({ ...value, value: e.currentTarget.valueAsNumber })}
          />
        </RibbonField>
      ) : null}
    </div>
  );
}

function Preset({
  name,
  active,
  pick,
  children,
}: {
  name: string;
  active: boolean;
  pick: () => void;
  children: ReactNode;
}) {
  return (
    <button type="button" aria-label={name} title={name} aria-pressed={active} onClick={pick}>
      {children}
    </button>
  );
}

function VisualFields({
  effect,
  set,
  pick,
}: {
  effect: Visual;
  set: (next: Visual) => void;
  pick: StartPick;
}) {
  switch (effect.type) {
    case 'dataBar':
      return (
        <>
          {BAR_FILLS.map(({ label, gradient }) => (
            <section key={label} aria-label={label}>
              <h3>{label}</h3>
              <div className="cf-presets">
                {BARS.map(([name, color]) => (
                  <Preset
                    key={name}
                    name={barName(name, gradient)}
                    active={color === effect.color && gradient === (effect.gradient === true)}
                    pick={() => set({ ...effect, color, gradient })}
                  >
                    <BarPreview color={color} gradient={gradient} />
                  </Preset>
                ))}
              </div>
            </section>
          ))}
          <details>
            <summary>Data bar options</summary>
            <div className="cf-inline">
              <Color
                label="Bar color"
                value={effect.color}
                set={(color) => set({ ...effect, color })}
              />
              <Color
                label="Negative bar color"
                value={effect.negativeColor ?? '#ff0000'}
                set={(negativeColor) => set({ ...effect, negativeColor })}
              />
            </div>
            <ThresholdField
              label="Minimum"
              bound="min"
              value={effect.min}
              set={(min) => {
                const { min: _, ...rest } = effect;
                set(min ? { ...rest, min } : rest);
              }}
              pick={pick}
            />
            <ThresholdField
              label="Maximum"
              bound="max"
              value={effect.max}
              set={(max) => {
                const { max: _, ...rest } = effect;
                set(max ? { ...rest, max } : rest);
              }}
              pick={pick}
            />
            <Check
              label="Show Bar Only"
              checked={effect.barOnly === true}
              set={(barOnly) => set({ ...effect, barOnly })}
            />
          </details>
        </>
      );
    case 'colorScale': {
      const selected = JSON.stringify(effect.stops);
      return (
        <>
          <div className="cf-presets cf-scale-presets">
            {SCALES.map(([name, colors]) => {
              const preset = scalePreset(colors);
              return (
                <Preset
                  key={name}
                  name={name}
                  active={selected === JSON.stringify(preset.stops)}
                  pick={() => set(preset)}
                >
                  <ScalePreview colors={colors} />
                </Preset>
              );
            })}
          </div>
          <details>
            <summary>Color scale options</summary>
            <Check
              label="Include midpoint"
              checked={effect.stops.length === 3}
              set={(include) => {
                const [min, max] = [effect.stops[0], effect.stops.at(-1)];
                if (!min || !max) return;
                set({
                  ...effect,
                  stops: include
                    ? [min, { at: { type: 'percentile', value: 50 }, color: '#ffeb84' }, max]
                    : [min, max],
                });
              }}
            />
            {effect.stops.map((stop, i) => {
              const bound = i === 0 ? 'min' : i === effect.stops.length - 1 ? 'max' : undefined;
              const label = bound === 'min' ? 'Minimum' : bound === 'max' ? 'Maximum' : 'Midpoint';
              const update = (next: typeof stop) =>
                set({ ...effect, stops: effect.stops.with(i, next) });
              return (
                <div key={label} className="cf-threshold">
                  <ThresholdField
                    label={label}
                    bound={bound}
                    value={stop.at}
                    set={(at) => {
                      if (at) update({ ...stop, at });
                      else if (bound) update({ ...stop, at: { type: bound } });
                    }}
                    pick={pick}
                  />
                  <Color
                    label={`${label} color`}
                    value={stop.color}
                    set={(color) => update({ ...stop, color })}
                  />
                </div>
              );
            })}
          </details>
        </>
      );
    }
    case 'icons':
      return (
        <>
          {ICON_GROUPS.map(([name, items]) => (
            <section key={name} aria-label={name}>
              <h3>{name}</h3>
              <div className="cf-presets cf-icon-presets">
                {items.map(([icon, label, count]) => (
                  <Preset
                    key={icon}
                    name={label}
                    active={effect.set === icon}
                    pick={() => {
                      if (effect.set !== icon)
                        set({
                          ...effect,
                          set: icon,
                          thresholds: iconPreset(icon, count).thresholds,
                        });
                    }}
                  >
                    <IconPreview set={icon} count={count} />
                  </Preset>
                ))}
              </div>
            </section>
          ))}
          <details>
            <summary>Icon set options</summary>
            <Check
              label="Reverse Icon Order"
              checked={effect.reverse}
              set={(reverse) => set({ ...effect, reverse })}
            />
            <Check
              label="Show Icon Only"
              checked={effect.iconOnly === true}
              set={(iconOnly) => set({ ...effect, iconOnly })}
            />
            {effect.thresholds.map((threshold, index) => (
              <ThresholdField
                key={index}
                label={`Threshold ${index + 1}`}
                value={threshold}
                pick={pick}
                set={(next) => {
                  if (next) set({ ...effect, thresholds: effect.thresholds.with(index, next) });
                }}
              />
            ))}
          </details>
        </>
      );
  }
}

function operand(value: string) {
  return `=${value.trim().replace(/^=/, '').trim()}`;
}

function normalizedThreshold(point: Threshold) {
  return point.type === 'formula' ? { ...point, formula: operand(point.formula) } : point;
}

function validThreshold(point: Threshold | undefined) {
  switch (point?.type) {
    case 'formula':
      return operand(point.formula) !== '=';
    case 'number':
      return Number.isFinite(point.value);
    case 'percent':
    case 'percentile':
      return point.value >= 0 && point.value <= 100;
    default:
      return true;
  }
}

function checkedEffect(effect: ConditionalEffect): ConditionalEffect | undefined {
  if (
    'format' in effect &&
    effect.format.numberFormat?.kind === 'custom' &&
    !isValidNumberFormat(effect.format.numberFormat.pattern ?? '')
  )
    return;
  switch (effect.type) {
    case 'cellValue': {
      const formulas = effect.formulas.map(operand);
      return formulas.includes('=') ? undefined : { ...effect, formulas };
    }
    case 'condition': {
      const condition = effect.condition;
      if (condition.type === 'textContains' && condition.value === '') return;
      if (condition.type !== 'customFormula') return effect;
      const formula = operand(condition.formula);
      return formula !== '=' ? { ...effect, condition: { ...condition, formula } } : undefined;
    }
    case 'rank':
      return Number.isInteger(effect.count) &&
        effect.count >= 1 &&
        effect.count <= (effect.percent ? 100 : 1000)
        ? effect
        : undefined;
    case 'dataBar':
      if (!validThreshold(effect.min) || !validThreshold(effect.max)) return;
      return {
        ...effect,
        ...(effect.min ? { min: normalizedThreshold(effect.min) } : {}),
        ...(effect.max ? { max: normalizedThreshold(effect.max) } : {}),
      };
    case 'colorScale':
      return effect.stops.every((stop) => validThreshold(stop.at))
        ? {
            ...effect,
            stops: effect.stops.map((stop) => ({ ...stop, at: normalizedThreshold(stop.at) })),
          }
        : undefined;
    case 'icons':
      return effect.thresholds.every(validThreshold)
        ? { ...effect, thresholds: effect.thresholds.map(normalizedThreshold) }
        : undefined;
    default:
      return effect;
  }
}

export type RegisterClose = (handler?: (close: () => void) => void) => void;

export type RuleDraft = { effect: ConditionalEffect; ranges: Range[]; existing?: ConditionalRule };

export function ConditionalRuleEditor({
  draft,
  onFinish,
  onCancel,
  registerClose,
}: {
  draft: RuleDraft;
  onFinish: (tab: RuleTab, ranges: Range[]) => void;
  onCancel: () => void;
  registerClose: RegisterClose;
}) {
  const editor = useEditor();
  const [rangesText, setRangesText] = useState(() => asRangeText(draft.ranges));
  const [effect, setEffect] = useState(draft.effect);
  const [border, setBorder] = useState(draft.existing?.border);
  const [stop, setStop] = useState(draft.existing?.stopIfTrue === true);
  const [picker, setPicker] = useState<Parameters<StartPick>[0]>();
  const selectionBeforePick = useRef(editor.selection);
  const [confirmClose, setConfirmClose] = useState<() => void>();
  const tab = tabOf(effect);
  const ranges: Range[] = [];
  for (const address of rangesText.split(',')) {
    const parsed = parseReference(editor, address, true);
    if (parsed?.sheet !== editor.sheet) break;
    ranges.push(parsed.range);
  }
  const validRanges = ranges.length === rangesText.split(',').length;
  const ready = checkedEffect(effect);
  const dirty =
    rangesText !== asRangeText(draft.ranges) ||
    effect !== draft.effect ||
    border !== draft.existing?.border ||
    stop !== (draft.existing?.stopIfTrue === true);

  function save() {
    const first = ranges[0];
    if (!ready || !validRanges || !first) return false;
    const rule: ConditionalRule = {
      id: draft.existing?.id ?? crypto.randomUUID(),
      ranges,
      anchor: draft.existing?.anchor ?? { row: first.startRow, col: first.startCol },
      effect: ready,
      ...(border && 'format' in ready ? { border } : {}),
      ...(stop ? { stopIfTrue: true } : {}),
    };
    if (!editor.apply({ type: 'setConditionalRule', sheet: editor.sheet, rule })) return false;
    onFinish(tab, ranges);
    return true;
  }

  useLayoutEffect(() => {
    registerClose((close) => {
      if (picker) endPick(false);
      else if (dirty) setConfirmClose(() => close);
      else close();
    });
    return () => registerClose();
  });

  function endPick(accept: boolean) {
    if (accept) picker?.accept(editor.ranges);
    if (!accept || picker?.restoreSelection) editor.setSelection(selectionBeforePick.current);
    const input = picker?.returnTo;
    setPicker(undefined);
    requestAnimationFrame(() => input?.focus());
  }

  const pick: StartPick = (target) => {
    selectionBeforePick.current = editor.selection;
    setPicker(target);
    editor.focusGrid();
  };
  const relation = effect.type === 'condition' ? effect.condition : undefined;
  const format = 'format' in effect ? effect.format : undefined;
  return (
    <div className="cf-editor">
      {confirmClose ? (
        <div role="alertdialog" aria-label="Before you go" className="cf-close-prompt">
          <h3>Before you go…</h3>
          <p>Apply your changes?</p>
          <div className="cf-inline">
            <button
              className="x-pane-primary"
              type="button"
              disabled={!ready || !validRanges}
              onClick={() => {
                if (save()) confirmClose();
              }}
            >
              Apply changes
            </button>
            <button className="cf-button" type="button" onClick={confirmClose}>
              Discard
            </button>
            <button className="cf-button" type="button" onClick={() => setConfirmClose(undefined)}>
              Keep editing
            </button>
          </div>
        </div>
      ) : null}
      {picker ? (
        <div className="cf-pick" role="status">
          <span>
            Select cells for {picker.label}. Current selection {asRangeText(editor.ranges)}
          </span>
          <button className="x-pane-primary" type="button" onClick={() => endPick(true)}>
            Use selection
          </button>
          <button className="cf-button" type="button" onClick={() => endPick(false)}>
            Cancel selection
          </button>
        </div>
      ) : null}
      <form
        hidden={!!picker || !!confirmClose}
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        <button
          className="cf-button cf-back"
          type="button"
          aria-label="Manage Rules"
          title="Manage Rules"
          onClick={onCancel}
        >
          <Icon icon="chevron-left" size={16} />
        </button>
        <div className="cf-editor-card">
          <ReferenceField
            label="Apply to"
            value={rangesText}
            set={setRangesText}
            pick={pick}
            read={asRangeText}
          />
          <div className="cf-tabs" role="group" aria-label="Rule type">
            {TABS.map(([value, label, icon]) => (
              <button
                type="button"
                key={value}
                aria-label={label}
                aria-pressed={tab === value}
                title={label}
                onClick={() => {
                  if (value !== tab) setEffect(startEffect(value, format));
                }}
              >
                <Icon icon={icon} />
              </button>
            ))}
          </div>
          {effect.type === 'rank' || effect.type === 'average' ? (
            <RankFields effect={effect} set={setEffect} />
          ) : !('format' in effect) ? (
            <VisualFields effect={effect} set={setEffect} pick={pick} />
          ) : effect.type === 'condition' && relation?.type === 'customFormula' ? (
            <ReferenceField
              label="Format cells where a formula is true"
              value={relation.formula}
              set={(formula) =>
                setEffect({ ...effect, condition: { type: 'customFormula', formula } })
              }
              pick={pick}
              read={asReference}
              autoFocus
            />
          ) : (
            <HighlightFields effect={effect} set={setEffect} pick={pick} />
          )}
          <div className="cf-stop">
            <Check label="Stop if true" checked={stop} set={setStop} />
          </div>
          {'format' in effect ? (
            <FormatStyle
              look={{ format: effect.format, border }}
              set={(next) => {
                setEffect({ ...effect, format: next.format });
                setBorder(next.border);
              }}
            />
          ) : null}
        </div>
        <div className="cf-editor-actions">
          <button className="x-pane-primary" type="submit" disabled={!ready || !validRanges}>
            Done
          </button>
          <button className="cf-button" type="button" onClick={onCancel}>
            Cancel
          </button>
        </div>
      </form>
    </div>
  );
}
