export const FORMULA_FEEDBACK = 'https://github.com/ank1015/usual-office-core/issues/new';

export function helpLink(name: string) {
  return `https://support.microsoft.com/search?query=${encodeURIComponent(`${name} function`)}`;
}

const EXAMPLES: Record<string, string> = {
  SUM: '=SUM(A1:A3)',
  AVERAGE: '=AVERAGE(A1:A3)',
  COUNT: '=COUNT(A1:A3)',
  IF: '=IF(A1>0,"Yes","No")',
  MAX: '=MAX(A1:A3)',
  MIN: '=MIN(A1:A3)',
  ROUND: '=ROUND(A1,2)',
  SUMIF: '=SUMIF(A1:A3,">0",B1:B3)',
  TEXTSPLIT: '=TEXTSPLIT(A1,",",";")',
  XLOOKUP: '=XLOOKUP(D1,A1:A3,B1:B3)',
};

export function functionExample(name: string) {
  return EXAMPLES[name];
}

const ARGUMENTS: Record<string, string> = {
  array: 'The array or range of cells to use.',
  criteria: 'The condition a cell must meet.',
  criteria_range: 'The range to check against the condition.',
  criterion: 'The condition a cell must meet.',
  logical_test: 'The condition to test. It evaluates to TRUE or FALSE.',
  lookup_array: 'The range or array to search.',
  lookup_value: 'The value to look for.',
  num_digits: 'The number of digits to round to.',
  range: 'The range of cells to evaluate.',
  return_array: 'The range or array containing the results.',
  sum_range: 'The cells to add.',
  text: 'The text or cell reference to use.',
  value_if_false: 'The value to return when the condition is FALSE.',
  value_if_true: 'The value to return when the condition is TRUE.',
};

const TEXTSPLIT_ARGUMENTS: Record<string, string> = {
  col_delimiter: 'The delimiter that marks where the text splits into columns.',
  row_delimiter: 'The delimiter that marks where the text splits into rows.',
  ignore_empty: 'TRUE skips empty results between consecutive delimiters. FALSE keeps them.',
  match_mode: 'Use 0 for case-sensitive matching or 1 to ignore case.',
  pad_with: 'The value used to fill missing positions. The default is #N/A.',
};

export function argumentHelp(functionName: string, argument: string) {
  const key = argument.replaceAll('[', '').replaceAll(']', '').replace(/\d+$/, '');
  if (functionName === 'TEXTSPLIT' && TEXTSPLIT_ARGUMENTS[key]) return TEXTSPLIT_ARGUMENTS[key];
  if (key === 'number' && functionName === 'SUM') return 'The number or range of cells to add.';
  if (key === 'number') return 'The number or cell reference to use.';
  return ARGUMENTS[key];
}
