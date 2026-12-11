import { formatNumber, numberFormatPattern, type NumberFormat } from '@usual-office/core/sheets';

export const CATEGORIES = [
  'General',
  'Number',
  'Currency',
  'Accounting',
  'Date',
  'Time',
  'Percentage',
  'Fraction',
  'Scientific',
  'Text',
  'Special',
  'Custom',
] as const;

export type Category = (typeof CATEGORIES)[number];
type DecimalCategory = 'Number' | 'Currency' | 'Accounting' | 'Percentage' | 'Scientific';

const DECIMAL_KINDS = {
  Number: 'number',
  Currency: 'currency',
  Accounting: 'accounting',
  Percentage: 'percent',
  Scientific: 'scientific',
} as const;

export const SYMBOLS = [
  ['$', '$ English (United States)'],
  ['£', '£ English (United Kingdom)'],
  ['€', '€ Euro'],
  ['¥', '¥ Chinese (Simplified, Mainland China)'],
  ['CHF', 'CHF French (Switzerland)'],
  ['', 'None'],
] as const;

export const LOCALES = [
  ['409', 'English (United States)'],
  ['809', 'English (United Kingdom)'],
  ['40C', 'French (France)'],
  ['407', 'German (Germany)'],
] as const;
export type Locale = (typeof LOCALES)[number][0];

export const FRACTIONS = [
  ['# ?/?', 'Up to one digit (1/4)'],
  ['# ??/??', 'Up to two digits (21/25)'],
  ['# ???/???', 'Up to three digits (312/943)'],
  ['# ?/2', 'As halves (1/2)'],
  ['# ?/4', 'As quarters (2/4)'],
  ['# ?/8', 'As eighths (4/8)'],
  ['# ??/16', 'As sixteenths (8/16)'],
  ['# ?/10', 'As tenths (3/10)'],
  ['# ??/100', 'As hundredths (30/100)'],
] as const;

const SPECIAL_US = [
  ['00000', 'ZIP Code'],
  ['00000-0000', 'ZIP Code + 4'],
  ['[<=9999999]000-0000;(000) 000-0000', 'Phone Number'],
  ['000-00-0000', 'Social Security Number'],
] as const;

const SPECIAL_REGIONAL = {
  '409': SPECIAL_US,
  '809': [['00000 000000', 'Phone Number']],
  '40C': [
    ['00000', 'Code postal'],
    ['00 00 00 00 00', 'Numéro de téléphone'],
  ],
  '407': [
    ['00000', 'Postleitzahl'],
    ['0000 0000000', 'Telefonnummer'],
  ],
} as const;

const SHORT_DATE = {
  '409': 'm/d/yyyy',
  '809': 'dd/mm/yyyy',
  '40C': 'dd/mm/yyyy',
  '407': 'dd.mm.yyyy',
};
const LONG_DATE = {
  '409': 'dddd, mmmm d, yyyy',
  '809': 'dddd, d mmmm yyyy',
  '40C': 'dddd d mmmm yyyy',
  '407': 'dddd, d. mmmm yyyy',
};

const DATE_TYPES = [
  'yyyy-mm-dd',
  'm/d',
  'm/d/yy',
  'mm/dd/yy',
  'd-mmm',
  'd-mmm-yy',
  'd-mmm-yyyy',
  'mmm-yy',
  'mmmm yyyy',
  'mmmmm',
  'mmmmm-yy',
];
const TIME_TYPES = [
  'hh:mm',
  'h:mm AM/PM',
  'hh:mm:ss',
  'h:mm:ss AM/PM',
  'mm:ss.0',
  '[h]:mm:ss',
  'm/d/yy h:mm AM/PM',
  'm/d/yy hh:mm',
];
const DATE_SAMPLE = 40982 + (13 * 3600 + 30 * 60 + 55) / 86400;

export const BUILTIN_CODES = [
  'General',
  '0',
  '0.00',
  '#,##0',
  '#,##0.00',
  '#,##0_);(#,##0)',
  '#,##0_);[Red](#,##0)',
  '#,##0.00_);(#,##0.00)',
  '#,##0.00_);[Red](#,##0.00)',
  '$#,##0',
  '$#,##0_);($#,##0)',
  '$#,##0.00',
  '$#,##0.00_);[Red]($#,##0.00)',
  '0%',
  '0.00%',
  '0.00E+00',
  '##0.0E+0',
  ...FRACTIONS.map(([code]) => code),
  'm/d/yyyy',
  'd-mmm',
  'd-mmm-yy',
  'mmm-yy',
  'h:mm AM/PM',
  'h:mm:ss AM/PM',
  'h:mm',
  'h:mm:ss',
  'm/d/yyyy h:mm',
  'mm:ss',
  'mm:ss.0',
  '@',
  '[h]:mm:ss',
  '_("$"* #,##0.00_);_("$"* (#,##0.00);_("$"* "-"??_);_(@_)',
  ...SPECIAL_US.map(([code]) => code),
];

export function decimalCategory(category: Category): category is DecimalCategory {
  return Object.hasOwn(DECIMAL_KINDS, category);
}

export function categoryOf(format: NumberFormat | undefined): Category {
  switch (format?.kind) {
    case 'number':
      return 'Number';
    case 'currency':
    case 'currencyRounded':
      return 'Currency';
    case 'accounting':
    case 'financial':
      return 'Accounting';
    case 'date':
    case 'dateTime':
      return 'Date';
    case 'duration':
    case 'time':
      return 'Time';
    case 'percent':
      return 'Percentage';
    case 'scientific':
      return 'Scientific';
    case 'text':
      return 'Text';
    case 'custom': {
      const code = format.pattern ?? '';
      if (FRACTIONS.some(([pattern]) => pattern === code)) return 'Fraction';
      const locale = localeOf(code);
      if (SPECIAL_REGIONAL[locale].some(([pattern]) => pattern === splitLocale(code)))
        return 'Special';
      return 'Custom';
    }
    default:
      return 'General';
  }
}

export function localeOf(code: string): Locale {
  return LOCALES.find(([locale]) => code.toUpperCase().startsWith(`[$-${locale}]`))?.[0] ?? '409';
}

function splitLocale(code: string) {
  return code.replace(/^\[\$-[\da-f]+\]/i, '');
}

export function typeChoices(category: 'Date' | 'Time' | 'Fraction' | 'Special', locale: Locale) {
  if (category === 'Fraction') return FRACTIONS;
  const code = (pattern: string) => (locale === '409' ? pattern : `[$-${locale}]${pattern}`);
  if (category === 'Special') {
    return SPECIAL_REGIONAL[locale].map(([pattern, label]) => [code(pattern), label] as const);
  }
  const dates = category === 'Date';
  const regional = dates
    ? [SHORT_DATE[locale], LONG_DATE[locale]]
    : [locale === '409' ? 'h:mm:ss AM/PM' : 'hh:mm:ss'];
  const patternChoices = dates ? DATE_TYPES : TIME_TYPES;
  const patterns = [...regional, ...patternChoices];
  return patterns
    .map((pattern, i) => {
      const patternCode = code(pattern);
      const sample =
        pattern === '[h]:mm:ss'
          ? 1 + (DATE_SAMPLE % 1)
          : DATE_SAMPLE + (pattern === 'mm:ss.0' ? 0.2 / 86400 : 0);
      const label = formatNumber(sample, { kind: 'custom', pattern: patternCode }).text;
      return [patternCode, `${i < regional.length ? '*' : ''}${label}`] as const;
    })
    .filter(([pattern], i, all) => all.findIndex(([other]) => pattern === other) === i);
}

export function typeFormat(
  category: 'Date' | 'Time' | 'Fraction' | 'Special',
  pattern: string,
): NumberFormat {
  return { kind: category === 'Date' ? 'date' : category === 'Time' ? 'time' : 'custom', pattern };
}

type DecimalOptions = { places: number; grouping: boolean; symbol: string; negative: string };

export function decimalOptions(format: NumberFormat | undefined): DecimalOptions {
  const code = (format && numberFormatPattern(format)) ?? '';
  const [positive = '', negative] = code.split(';');
  const symbol =
    SYMBOLS.find(([candidate]) => candidate !== '' && positive.includes(candidate))?.[0] ?? '';
  return {
    places: positive.match(/\.([0#?]+)/)?.[1]?.length ?? (code === '' ? 2 : 0),
    grouping: positive.includes('#,##0'),
    symbol: code === '' ? '$' : symbol,
    negative: `${negative?.includes('[Red]') ? 'red' : ''}${negative?.includes('(') ? 'parentheses' : 'minus'}`,
  };
}

export function decimalFormat(category: DecimalCategory, options: DecimalOptions): NumberFormat {
  const { places, grouping, symbol, negative } = options;
  const currency = category === 'Currency' || category === 'Accounting';
  const digits = grouping || currency ? '#,##0' : '0';
  const fraction = places ? `.${'0'.repeat(places)}` : '';
  const prefix = currency && symbol ? `"${symbol}"` : '';
  const suffix = category === 'Percentage' ? '%' : category === 'Scientific' ? 'E+00' : '';
  const amount = `${digits}${fraction}${suffix}`;
  const accounting = category === 'Accounting';
  const positive = accounting ? `${prefix}* ${amount}_)` : `${prefix}${amount}`;
  const color = negative.startsWith('red') ? '[Red]' : '';
  const body = accounting ? `${prefix}* ${amount}` : positive;
  const below = negative.endsWith('parentheses')
    ? accounting
      ? `${prefix}* (${amount})`
      : `(${body})`
    : `-${body}`;
  const zero = accounting ? `;${prefix}* "-"${'?'.repeat(places)}_)` : '';
  const pattern =
    negative === 'minus' && !accounting ? positive : `${positive};${color}${below}${zero}`;
  return { kind: DECIMAL_KINDS[category], pattern };
}

export function defaultCategory(category: Category): NumberFormat | null {
  if (category === 'General' || category === 'Custom') return null;
  if (category === 'Text') return { kind: 'text' };
  if (decimalCategory(category)) {
    return decimalFormat(category, {
      ...decimalOptions(undefined),
      negative: category === 'Accounting' ? 'parentheses' : 'minus',
    });
  }
  const pattern = typeChoices(category, '409')[0]?.[0];
  return pattern === undefined ? null : typeFormat(category, pattern);
}
