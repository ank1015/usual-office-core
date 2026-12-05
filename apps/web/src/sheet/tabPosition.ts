import type { DocSelection } from '../doc/model.ts';
import type { Selection } from './gridSelection.ts';
import type { GridScroll } from './useGridViewport.ts';

/** Where to resume a tab when its editor is mounted again, for this open workbook only. */
type Position = {
  cells?: Selection;
  grid?: GridScroll;
  text?: { selection: DocSelection; marginPage: number; sheetTable?: string };
  scroll?: { left: number; top: number };
};

export class TabPosition {
  readonly saved: Readonly<Position> = {};

  keep(position: Position) {
    Object.assign(this.saved, position);
  }
}
