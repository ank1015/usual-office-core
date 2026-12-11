// A value whose number format has a fill (`*x`, as accounting's `* `): its character repeated
// to take up the cell's width between the text before and after it, as Sheets draws it. The
// engine says where it is (`CellView.fill`); the cell's width is the grid's. The text holds the
// character once, as the engine's display does; the repeats are drawn, not text.

import type { Filled } from '@usual-office/core/sheets';

/** Enough of the character for the widest cell; the rest is clipped. */
const REPEATS = 400;

export function CellFill({ fill }: { fill: Filled }) {
  return (
    <span className="cell-fill">
      <span>{fill.before}</span>
      <span
        className="cell-fill-repeat"
        data-repeat={fill.repeat.trim() === '' ? undefined : fill.repeat.repeat(REPEATS)}
      >
        {fill.repeat}
      </span>
      <span>{fill.after}</span>
    </span>
  );
}
