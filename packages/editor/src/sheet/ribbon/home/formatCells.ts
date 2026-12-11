import type { FormatPage } from './FormatCellsPane.tsx';

export function openFormatCells(page: FormatPage = 'number') {
  void import('./FormatCellsPane.tsx').then((m) => m.openFormatCells(page));
}
