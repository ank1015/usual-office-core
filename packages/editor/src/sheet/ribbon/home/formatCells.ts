import type { InScope } from '../../scope.ts';
import type { FormatPage } from './FormatCellsPane.tsx';

export function openFormatCells(scope: InScope, page: FormatPage = 'number') {
  void import('./FormatCellsPane.tsx').then((m) => m.openFormatCells(scope, page));
}
