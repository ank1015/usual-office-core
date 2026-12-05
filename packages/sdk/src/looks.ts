// How a script says a cell looks (api.d.ts's Format, styles, borders, conditional formats,
// validation) as the engine says it (FormatPatch, CellStyle, BorderPreset, ConditionalEffect,
// DataValidation), and back.

import {
  type Border,
  type BorderPreset,
  type BorderStyle,
  type CellFormat,
  type CellStyle,
  type ConditionalEffect,
  type DataValidation,
  type FormatPatch,
  homeNumberFormat,
  type HorizontalAlign,
  type IconSet,
  isValidNumberFormat,
  type NumberFormat,
  type NumberFormatKind,
  numberFormatPattern,
  type TableStylePreset,
  tableStyleCatalog,
  type Threshold,
  type ValidationBound,
  type ValidationComparison,
  type ValidationOperator,
  type VerticalAlign,
} from '@usual-office/core';

import { fail } from './fail.ts';

/** api.d.ts's Format. */
export type Format = {
  bold?: boolean | null;
  italic?: boolean | null;
  underline?: boolean | null;
  strikethrough?: boolean | null;
  font?: string | null;
  size?: number | null;
  color?: string | null;
  fill?: string | null;
  align?: 'left' | 'center' | 'right' | null;
  verticalAlign?: 'top' | 'middle' | 'bottom' | null;
  wrap?: boolean | null;
  indent?: number | null;
  numberFormat?: string | null;
};

const FORMAT_KEYS = [
  'bold',
  'italic',
  'underline',
  'strikethrough',
  'font',
  'size',
  'color',
  'fill',
  'align',
  'verticalAlign',
  'wrap',
  'indent',
  'numberFormat',
] as const;

/** Kinds whose own pattern a number format string may be. */
const KINDS: NumberFormatKind[] = [
  'number',
  'percent',
  'scientific',
  'currency',
  'currencyRounded',
  'accounting',
  'financial',
  'date',
  'time',
  'dateTime',
  'duration',
];

/** A number format as a script writes it ("0.0%", "$#,##0.00"): one of the engine's kinds when its pattern is one, else custom. */
export function numberFormatOf(pattern: string): NumberFormat | null {
  const text = pattern.trim();
  if (text === '' || text.toLowerCase() === 'general') return null;
  if (text === '@') return { kind: 'text' };
  for (const kind of KINDS) {
    if (numberFormatPattern({ kind }) === text) return { kind };
  }
  for (const preset of ['shortDate', 'longDate', 'comma', 'fraction'] as const) {
    const format = homeNumberFormat(preset);
    if (numberFormatPattern(format) === text) return format;
  }
  if (!isValidNumberFormat(text)) {
    fail(
      `"${pattern}" is not a number format. Some that are: "#,##0.00", "0.0%", "$#,##0", "yyyy-mm-dd", "#,##0;(#,##0)".`,
    );
  }
  return { kind: 'custom', pattern: text };
}

/** A number format as a script reads it: its pattern, or "General". */
export function numberFormatText(format: NumberFormat | undefined): string {
  if (format === undefined) return 'General';
  if (format.kind === 'text') return '@';
  return numberFormatPattern(format) ?? 'General';
}

function check<T>(value: unknown, ok: (v: unknown) => boolean, key: string, want: string): T {
  if (!ok(value))
    fail(`Format's ${key} is ${want}, or null to take it out; it was ${JSON.stringify(value)}.`);
  return value as T;
}
const isBool = (v: unknown) => typeof v === 'boolean';
const isString = (v: unknown) => typeof v === 'string';
const isNumber = (v: unknown) => typeof v === 'number' && Number.isFinite(v);

/** A Format as the engine's patch: only what is given; null takes a part out. */
export function formatPatch(format: Format): FormatPatch {
  if (typeof format !== 'object' || format === null || Array.isArray(format)) {
    fail('setFormat takes an object, as { bold: true, fill: "#FFF2CC", numberFormat: "0.0%" }.');
  }
  const patch: FormatPatch = {};
  for (const key of Object.keys(format)) {
    if (!(FORMAT_KEYS as readonly string[]).includes(key)) {
      fail(`Format has no ${key}. It has: ${FORMAT_KEYS.join(', ')}.`);
    }
  }
  const f = format as Record<string, unknown>;
  const put = <K extends keyof FormatPatch>(
    key: keyof Format,
    to: K,
    ok: (v: unknown) => boolean,
    want: string,
    map: (v: never) => FormatPatch[K] = (v) => v,
  ) => {
    if (!(key in f) || f[key] === undefined) return;
    const value = f[key];
    patch[to] = value === null ? (null as FormatPatch[K]) : map(check<never>(value, ok, key, want));
  };
  put('bold', 'bold', isBool, 'true or false');
  put('italic', 'italic', isBool, 'true or false');
  put('underline', 'underline', isBool, 'true or false');
  put('strikethrough', 'strikethrough', isBool, 'true or false');
  put('font', 'fontFamily', isString, 'a font family');
  put('size', 'fontSize', (v) => isNumber(v) && (v as number) > 0, 'a size in points');
  put('color', 'textColor', isString, 'a hex colour');
  put('fill', 'fillColor', isString, 'a hex colour');
  put(
    'align',
    'horizontalAlign',
    (v) => v === 'left' || v === 'center' || v === 'right',
    '"left", "center" or "right"',
    (v: HorizontalAlign) => v,
  );
  put(
    'verticalAlign',
    'verticalAlign',
    (v) => v === 'top' || v === 'middle' || v === 'bottom',
    '"top", "middle" or "bottom"',
    (v: VerticalAlign) => v,
  );
  put('wrap', 'wrap', isBool, 'true or false', (v: boolean) => (v ? 'wrap' : 'overflow'));
  put('indent', 'indent', (v) => isNumber(v) && (v as number) >= 0, 'a number of steps');
  if ('numberFormat' in f && f['numberFormat'] !== undefined) {
    const value = f['numberFormat'];
    if (value !== null && typeof value !== 'string') {
      fail('Format\'s numberFormat is a string, as "0.0%", or null to take it out.');
    }
    patch.numberFormat = value === null ? null : numberFormatOf(value);
  }
  return patch;
}

/** A cell's format as a script reads it: only what is set. */
export function formatOf(format: CellFormat | undefined): Format {
  const out: Format = {};
  if (format === undefined) return out;
  if (format.bold !== undefined) out.bold = format.bold;
  if (format.italic !== undefined) out.italic = format.italic;
  if (format.underline !== undefined) out.underline = format.underline;
  if (format.strikethrough !== undefined) out.strikethrough = format.strikethrough;
  if (format.fontFamily !== undefined) out.font = format.fontFamily;
  if (format.fontSize !== undefined) out.size = format.fontSize;
  if (format.textColor !== undefined) out.color = format.textColor;
  if (format.fillColor !== undefined) out.fill = format.fillColor;
  if (format.horizontalAlign !== undefined) out.align = format.horizontalAlign;
  if (format.verticalAlign !== undefined) out.verticalAlign = format.verticalAlign;
  if (format.wrap !== undefined) out.wrap = format.wrap === 'wrap';
  if (format.indent !== undefined) out.indent = format.indent;
  if (format.numberFormat !== undefined && format.numberFormat.kind !== 'automatic') {
    out.numberFormat = numberFormatText(format.numberFormat);
  }
  return out;
}

const fold = (name: string) => name.toLowerCase().replaceAll(/[\s_-]/g, '');

const CELL_STYLES: Record<string, CellStyle> = {
  normal: { type: 'normal' },
  title: { type: 'title' },
  heading1: { type: 'heading1' },
  heading2: { type: 'heading2' },
  heading3: { type: 'heading3' },
  heading4: { type: 'heading4' },
  total: { type: 'total' },
  input: { type: 'input' },
  output: { type: 'output' },
  calculation: { type: 'calculation' },
  checkcell: { type: 'checkCell' },
  note: { type: 'note' },
  good: { type: 'good' },
  bad: { type: 'bad' },
  neutral: { type: 'neutral' },
  explanatorytext: { type: 'explanatoryText' },
  linkedcell: { type: 'linkedCell' },
  warningtext: { type: 'warningText' },
  currency: { type: 'currency' },
  currency0: { type: 'currencyZero' },
  currencyzero: { type: 'currencyZero' },
  percent: { type: 'percent' },
  comma: { type: 'comma' },
  comma0: { type: 'commaZero' },
  commazero: { type: 'commaZero' },
};

/** A cell style by its name as Excel's gallery writes it ("Heading 1"), in any case. */
export function cellStyleOf(name: string): CellStyle {
  if (typeof name !== 'string') fail('setStyle takes a style\'s name, as "Heading 1".');
  const style = CELL_STYLES[fold(name)];
  if (style !== undefined) return style;
  const accent = /^accent([1-6])(?:(20|40|60)%?)?$/.exec(fold(name));
  if (accent !== null) {
    const tint = accent[2] === undefined ? 0 : Number(accent[2]);
    return { type: 'accent', accent: Number(accent[1]), tint };
  }
  return fail(
    `There is no cell style "${name}". The styles are: "Title", "Heading 1"–"Heading 4", "Total", "Input", "Output", "Calculation", "Check Cell", "Note", "Good", "Bad", "Neutral", "Explanatory Text", "Linked Cell", "Warning Text", "Currency", "Currency [0]", "Percent", "Comma", "Comma [0]", "Normal".`,
  );
}

const FAMILIES = { light: 'Light', medium: 'Medium', dark: 'Dark' } as const;

/** A table style by its name ("Medium 2"). */
export function tableStyleOf(name: string): TableStylePreset {
  const match = /^\s*(light|medium|dark)\s*(\d+)\s*$/i.exec(String(name));
  const preset =
    match === null
      ? undefined
      : tableStyleCatalog().find(
          (p) => p.family === match[1]?.toLowerCase() && p.index === Number(match[2]),
        );
  if (preset === undefined) {
    fail(
      `There is no table style "${name}". The styles are "Light 1"–"Light 21", "Medium 1"–"Medium 28" and "Dark 1"–"Dark 11".`,
    );
  }
  return preset;
}

export function tableStyleName(preset: TableStylePreset | undefined): string {
  return preset === undefined ? 'Medium 2' : `${FAMILIES[preset.family]} ${preset.index}`;
}

const PRESETS: readonly string[] = [
  'all',
  'outside',
  'inside',
  'top',
  'bottom',
  'left',
  'right',
  'thickOutside',
  'thickBottom',
  'doubleBottom',
  'topAndBottom',
  'none',
];
const LINES: Record<string, BorderStyle> = {
  thin: 'solid',
  medium: 'solidMedium',
  thick: 'solidThick',
  dashed: 'dashed',
  dotted: 'dotted',
  double: 'double',
};

/** Where borders go and the line they are drawn with: the app's pen, thin black, unless given. */
export function borderOf(
  where: string,
  line: { color?: string; style?: string } | undefined,
): { preset: BorderPreset; pen: Border } {
  if (!PRESETS.includes(where)) {
    fail(`setBorders takes where the lines go: ${PRESETS.map((p) => `"${p}"`).join(', ')}.`);
  }
  const style = line?.style ?? 'thin';
  const pen = LINES[style];
  if (pen === undefined) {
    fail(`A line's style is one of: ${Object.keys(LINES).join(', ')}.`);
  }
  return { preset: where as BorderPreset, pen: { style: pen, color: line?.color ?? '#000000' } };
}

type Value = number | string | boolean | null;

/** A value a rule compares with, as the engine's operand formula ("=100", "=\"Done\""). */
function operand(value: Value | string | undefined): string {
  if (value === undefined || value === null) return '=0';
  if (typeof value === 'number') return `=${value}`;
  if (typeof value === 'boolean') return value ? '=TRUE' : '=FALSE';
  if (value.startsWith('=')) return value;
  const n = Number(value);
  if (value.trim() !== '' && Number.isFinite(n)) return `=${n}`;
  return `="${value.replaceAll('"', '""')}"`;
}

const OPERATORS: Record<string, ValidationOperator> = {
  '>': 'greater',
  '>=': 'greaterOrEqual',
  '<': 'less',
  '<=': 'lessOrEqual',
  '=': 'equal',
  '<>': 'notEqual',
  between: 'between',
  notBetween: 'outside',
};

const iconCount = (set: string) => (set.startsWith('five') ? 5 : set.startsWith('four') ? 4 : 3);

const ICON_SETS: IconSet[] = [
  'threeArrows',
  'threeArrowsGray',
  'threeTriangles',
  'threeTrafficLights',
  'threeTrafficLightsRimmed',
  'threeSigns',
  'threeSymbolsCircled',
  'threeSymbols',
  'threeFlags',
  'threeStars',
  'fourArrows',
  'fourArrowsGray',
  'fourTrafficLights',
  'fourRatings',
  'fourRedToBlack',
  'fiveArrows',
  'fiveArrowsGray',
  'fiveRatings',
  'fiveQuarters',
  'fiveBoxes',
];

/** A conditional format's rule (api.d.ts's ConditionalFormatRule) as the engine's effect. */
export function conditionalEffect(rule: Record<string, unknown>): ConditionalEffect {
  const format = () => {
    if (rule['format'] === undefined) fail(`A "${String(rule['type'])}" rule needs a format.`);
    return formatPatch(rule['format'] as Format);
  };
  switch (rule['type']) {
    case 'colorScale': {
      const colors = (rule['colors'] as string[] | undefined) ?? ['#F8696B', '#FFEB84', '#63BE7B'];
      if (!Array.isArray(colors) || colors.length < 2 || colors.length > 3) {
        fail('A colorScale has two or three colours, low to high.');
      }
      const at: Threshold[] =
        colors.length === 2
          ? [{ type: 'min' }, { type: 'max' }]
          : [{ type: 'min' }, { type: 'percentile', value: 50 }, { type: 'max' }];
      return {
        type: 'colorScale',
        stops: colors.map((color, i) => ({ at: at[i] ?? { type: 'max' }, color })),
      };
    }
    case 'dataBar':
      return { type: 'dataBar', color: (rule['color'] as string | undefined) ?? '#638EC6' };
    case 'icons': {
      const set = (rule['set'] as string | undefined) ?? 'threeArrows';
      if (!(ICON_SETS as string[]).includes(set)) {
        fail(`There is no icon set "${set}". The sets are: ${ICON_SETS.join(', ')}.`);
      }
      const n = iconCount(set);
      const thresholds: Threshold[] = Array.from({ length: n - 1 }, (_, i) => ({
        type: 'percent',
        value: Math.round(((i + 1) * 100) / n),
      }));
      return { type: 'icons', set: set as IconSet, thresholds, reverse: false };
    }
    case 'value': {
      const operator = OPERATORS[String(rule['operator'])];
      if (operator === undefined) {
        fail(`A value rule's operator is one of: ${Object.keys(OPERATORS).join(', ')}.`);
      }
      const two = operator === 'between' || operator === 'outside';
      if (two && rule['value2'] === undefined) fail(`"${String(rule['operator'])}" needs value2.`);
      const formulas = [operand(rule['value'] as Value)];
      if (two) formulas.push(operand(rule['value2'] as Value));
      return { type: 'cellValue', operator, formulas, format: format() };
    }
    case 'text':
      return {
        type: 'condition',
        condition: { type: 'textContains', value: String(rule['contains'] ?? '') },
        format: format(),
      };
    case 'formula': {
      const formula = String(rule['formula'] ?? '');
      return {
        type: 'condition',
        condition: {
          type: 'customFormula',
          formula: formula.startsWith('=') ? formula : `=${formula}`,
        },
        format: format(),
      };
    }
    case 'top':
    case 'bottom': {
      const count = rule['count'];
      if (typeof count !== 'number' || count < 1) fail(`A "${rule['type']}" rule needs a count.`);
      return {
        type: 'rank',
        bottom: rule['type'] === 'bottom',
        percent: rule['percent'] === true,
        count: Math.floor(count),
        format: format(),
      };
    }
    case 'aboveAverage':
    case 'belowAverage':
      return { type: 'average', below: rule['type'] === 'belowAverage', format: format() };
    case 'duplicates':
    case 'unique':
      return { type: 'duplicate', unique: rule['type'] === 'unique', format: format() };
    case 'errors':
      return { type: 'errors', errors: true, format: format() };
    default:
      return fail(
        `A conditional format's type is one of: colorScale, dataBar, icons, value, text, formula, top, bottom, aboveAverage, belowAverage, duplicates, unique, errors.`,
      );
  }
}

/** The type a script names a rule by, from the engine's effect. */
export function conditionalType(effect: ConditionalEffect): string {
  switch (effect.type) {
    case 'cellValue':
      return 'value';
    case 'condition':
      return effect.condition.type === 'customFormula'
        ? 'formula'
        : effect.condition.type === 'textContains'
          ? 'text'
          : 'condition';
    case 'rank':
      return effect.bottom ? 'bottom' : 'top';
    case 'average':
      return effect.below ? 'belowAverage' : 'aboveAverage';
    case 'duplicate':
      return effect.unique ? 'unique' : 'duplicates';
    case 'dateOccurring':
      return 'date';
    default:
      return effect.type;
  }
}

/** A date written "2026-03-01" as the engine's serial number (days since 1899-12-30). */
function dateSerial(text: string): number {
  const match = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(text.trim());
  if (match === null) fail(`"${text}" is not a date as "2026-03-01".`);
  const ms = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return Math.round(ms / 86_400_000) + 25_569;
}

function comparison(
  bounds: { min?: unknown; max?: unknown } | undefined,
  bound: (v: unknown) => ValidationBound,
  what: string,
): ValidationComparison {
  const min = bounds?.min;
  const max = bounds?.max;
  if (min !== undefined && max !== undefined) {
    return { operator: 'between', first: bound(min), second: bound(max) };
  }
  if (min !== undefined) return { operator: 'greaterOrEqual', first: bound(min) };
  if (max !== undefined) return { operator: 'lessOrEqual', first: bound(max) };
  return fail(`A ${what} rule takes a min, a max, or both: { ${what}: { min: 1, max: 10 } }.`);
}

const numberBound = (v: unknown): ValidationBound => {
  if (typeof v !== 'number') fail(`A bound is a number; it was ${JSON.stringify(v)}.`);
  return { type: 'value', value: v };
};

/** A validation rule (api.d.ts's ValidationRule) as the engine's. */
export function validationOf(
  rule: Record<string, unknown>,
  listFrom: (address: string) => { sheet: string; range: import('@usual-office/core').Range },
): DataValidation {
  const criteria = ((): DataValidation['criteria'] => {
    if (Array.isArray(rule['list'])) {
      return {
        type: 'list',
        source: { type: 'values', values: (rule['list'] as unknown[]).map(String) },
      };
    }
    if (typeof rule['listFrom'] === 'string') {
      return { type: 'list', source: { type: 'range', source: listFrom(rule['listFrom']) } };
    }
    if (rule['wholeNumber'] !== undefined) {
      return {
        type: 'wholeNumber',
        comparison: comparison(rule['wholeNumber'] as never, numberBound, 'wholeNumber'),
      };
    }
    if (rule['number'] !== undefined) {
      return {
        type: 'decimal',
        comparison: comparison(rule['number'] as never, numberBound, 'number'),
      };
    }
    if (rule['date'] !== undefined) {
      return {
        type: 'date',
        comparison: comparison(
          rule['date'] as never,
          (v) => ({ type: 'value', value: dateSerial(String(v)) }),
          'date',
        ),
      };
    }
    if (rule['textLength'] !== undefined) {
      return {
        type: 'textLength',
        comparison: comparison(rule['textLength'] as never, numberBound, 'textLength'),
      };
    }
    if (typeof rule['formula'] === 'string') {
      const formula = rule['formula'];
      return { type: 'custom', formula: formula.startsWith('=') ? formula : `=${formula}` };
    }
    return fail(
      'A validation rule is one of: { list: [...] }, { listFrom: "Lookups!A2:A20" }, { wholeNumber: { min, max } }, { number: { min, max } }, { date: { min, max } }, { textLength: { min, max } }, { formula: "=…" }.',
    );
  })();
  const message = typeof rule['message'] === 'string' ? rule['message'] : undefined;
  return {
    criteria,
    ignoreBlank: true,
    ...(criteria.type === 'list' ? { inCellDropdown: true } : {}),
    errorAlert: {
      style: rule['warnOnly'] === true ? 'warning' : 'blocking',
      ...(message === undefined ? {} : { message: { text: message } }),
    },
  };
}
