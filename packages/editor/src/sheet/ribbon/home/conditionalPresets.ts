import type {
  ConditionalEffect,
  ConditionalRule,
  DatePeriod,
  FormatPatch,
  Range,
  ValidationOperator,
} from '@usual-office/core/sheets';
import { BARS, barPreset, iconPreset, SCALES, scalePreset } from './conditionalVisuals.tsx';

export type Formatted = Extract<ConditionalEffect, { format: FormatPatch }>;
export const DEFAULT_FORMAT: FormatPatch = { fillColor: '#ffc7ce', textColor: '#9c0006' };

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

export const HIGHLIGHT = [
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
export type Highlight = (typeof HIGHLIGHT)[number][0] | 'condition';

export const RANKS = [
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
export type Rank = (typeof RANKS)[number][0];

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

export const TABS = [
  ['highlight', 'Highlight', 'cf-highlight'],
  ['rank', 'Top/Bottom', 'cf-top-bottom'],
  ['dataBar', 'Data Bar', 'cf-data-bars'],
  ['colorScale', 'Color Scale', 'cf-color-scales'],
  ['icons', 'Icon Set', 'cf-icon-sets'],
  ['formula', 'Formula', 'formulas:insert-function'],
] as const;
export type RuleTab = (typeof TABS)[number][0];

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

export type RegisterClose = (handler?: (close: () => void) => void) => void;
export type RuleDraft = { effect: ConditionalEffect; ranges: Range[]; existing?: ConditionalRule };
