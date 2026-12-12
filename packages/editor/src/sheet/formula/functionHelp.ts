import { ARGUMENTS, FUNCTION_ARGUMENTS } from './argumentDescriptions.ts';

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

/**
 * What an argument of a function is: `[row_delimiter]`, `number2` or `deg_freedom1` as the
 * syntax writes it, by its own name or else without its number.
 */
export function argumentHelp(functionName: string, argument: string): string | undefined {
  const name = argument.replaceAll('[', '').replaceAll(']', '').trim().toLowerCase();
  const base = name.replace(/\d+$/, '');
  const own = FUNCTION_ARGUMENTS[functionName.toUpperCase()];
  return own?.[name] ?? own?.[base] ?? ARGUMENTS[name] ?? ARGUMENTS[base];
}
