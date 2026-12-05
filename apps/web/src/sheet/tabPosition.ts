import type { DocSelection } from '../doc/model.ts';

/** Where to resume a tab when its editor is mounted again, for this open workbook only. */
type Position = {
  text?: { selection: DocSelection; marginPage: number; sheetTable?: string };
  scroll?: { left: number; top: number };
};

export class TabPosition {
  readonly saved: Readonly<Position> = {};

  keep(position: Position) {
    Object.assign(this.saved, position);
  }
}
