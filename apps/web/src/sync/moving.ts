// Moving lists of operations past each other with the engine's transform (decision 0011): a
// device's pending changes past others' placed before them, and the steps of undo and redo
// past others' changes, so that undo only undoes the person's own.

import { CoreError, type Op, type Workbook } from '@usual-office/core';

import type { DocSelection } from '../doc/model.ts';
import { selectionAfterReview } from '../doc/review/anchors.ts';

import { inPlace } from '@usual-office/core/moving';

export { inPlace };

/** The directed selections on either side of the stored operations. */
export type TravelSelection = { from: DocSelection; to: DocSelection };

/** A step of undo or redo: the operations that go back (or forward), and the sheet it was on. */
export type Step = {
  selection?: TravelSelection | undefined;
  ops: Op[];
  sheet: string;
  /** Changes applied in one group are one step (`ApplyOptions` in `sheet/editor.tsx`). */
  group?: string | undefined;
};

/**
 * Steps of undo (or redo), the next to apply last, moved past others' changes `past`, which
 * were made on `book` as it is: each then undoes what it did, where it now is. A step whose
 * every operation is gone (what it put back was deleted) goes.
 */
export function moveSteps(book: Workbook, steps: readonly Step[], past: Op[]): Step[] {
  if (steps.length === 0 || inPlace(past)) return steps.slice();
  using cursor =
    steps.length > 1 || steps.some((s) => s.selection) ? book.forkForTransform() : undefined;
  const moved: Step[] = [];
  let theirs = past;
  for (let i = steps.length - 1; i >= 0; i--) {
    const step = steps[i];
    if (step === undefined) continue;
    try {
      const [mine, after] = (cursor?.book ?? book).transformSequences(step.ops, theirs);
      // The source selection lives on this workbook. The target belongs to the workbook
      // after the stored undo or redo, where the peer's change has become `after`.
      const selection = step.selection;
      const from =
        selection && selectionAfterReview(cursor?.book ?? book, step.sheet, selection.from, theirs);
      if (cursor && (i > 0 || selection)) for (const op of step.ops) cursor.advance(op);
      if (mine.length > 0)
        moved.unshift({
          ...step,
          ops: mine,
          selection: selection &&
            from && {
              from,
              to: selectionAfterReview(cursor?.book ?? book, step.sheet, selection.to, after),
            },
        });
      theirs = after;
      if (inPlace(theirs)) {
        moved.unshift(...steps.slice(0, i));
        break;
      }
    } catch (error) {
      if (!(error instanceof CoreError)) throw error;
      // A refused prefix leaves no workbook on which to move the remaining history.
      break;
    }
  }
  return moved;
}
