import type { Range } from '@usual-office/core/sheets';
import { columnLetters, sheetPrefix } from '../../formula/tokens.ts';
import type { InScope } from '../../scope.ts';

const cell = (row: number, col: number) => `$${columnLetters(col)}$${row + 1}`;

/** A range as Excel writes it in Refers to: `=Sheet1!$A$1:$B$3`. */
export function absoluteRef(sheet: string, range: Range): string {
  const first = cell(range.startRow, range.startCol);
  const whole =
    range.startRow === range.endRow && range.startCol === range.endCol
      ? first
      : `${first}:${cell(range.endRow, range.endCol)}`;
  return `=${sheetPrefix(sheet)}${whole}`;
}

/** Opens Name Manager lazily: its list, or with `define`, the form for a new name. */
export function openNameManager(scope: InScope, define = false) {
  void import('./NameManager.tsx').then((m) => m.openNameManager(scope, define));
}
