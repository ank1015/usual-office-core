import type { DocSelection } from '../doc/model.ts';

/** Where to resume a tab when its editor is mounted again, for this open model only. */
type Position = {
  text?: { selection: DocSelection; marginPage: number };
  scroll?: { left: number; top: number };
};

export class EditorPosition {
  readonly saved: Readonly<Position> = {};

  keep(position: Position) {
    Object.assign(this.saved, position);
  }
}
