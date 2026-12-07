// The undo history of one canvas tab (CANVAS-EDIT-045, CANVAS-STAGE-034): steps of applied
// batches' reverses, joined by key within 1,500 ms (a text editing session's with no time limit),
// at most 100 steps.
import type { Change, Op } from '@usual-office/core/canvas';

/** How long after a step's last batch a batch with the same key still joins it. */
export const JOIN_MS = 1500;
/** The most steps kept. */
export const MAX_STEPS = 100;

/** One undo or redo step: the reverses of its batches, in the order they were applied. */
export type Step = {
  reverses: Op[][];
  /** The join key of its batches, when they have one. */
  key: string | undefined;
  /** When its last batch was applied. */
  last: number;
  /** What its batches changed, for showing the page and frames after undo. */
  changes: Change[];
};

export class UndoHistory {
  #undo: Step[] = [];
  #redo: Step[] = [];

  get canUndo(): boolean {
    return this.#undo.length > 0;
  }

  get canRedo(): boolean {
    return this.#redo.length > 0;
  }

  /**
   * Records an applied batch. An empty reverse adds no step. A batch joins the step on top when
   * both have the same key and it comes within `JOIN_MS` of that step's last batch, or at any
   * time for a text editing session's key (`text:…`); a new step
   * clears the redo steps.
   */
  record(reverse: Op[], changes: Change[], key: string | undefined, at: number): void {
    if (reverse.length === 0) return;
    const top = this.#undo.at(-1);
    if (
      top &&
      key !== undefined &&
      top.key === key &&
      (key.startsWith('text:') || at - top.last < JOIN_MS)
    ) {
      top.reverses.push(reverse);
      top.changes.push(...changes);
      top.last = at;
    } else {
      this.#undo.push({ reverses: [reverse], key, last: at, changes: [...changes] });
      if (this.#undo.length > MAX_STEPS) this.#undo.shift();
    }
    this.#redo = [];
  }

  /** The step to undo, taken off the stack. */
  takeUndo(): Step | undefined {
    return this.#undo.pop();
  }

  /** The step to redo, taken off the stack. */
  takeRedo(): Step | undefined {
    return this.#redo.pop();
  }

  /** Puts an undone step's own reverse on the redo stack. */
  pushRedo(step: Step): void {
    this.#redo.push(step);
  }

  /** Puts a redone step's own reverse back on the undo stack, keeping the redo steps. */
  pushUndo(step: Step): void {
    this.#undo.push(step);
    if (this.#undo.length > MAX_STEPS) this.#undo.shift();
  }

  /** Ends joining: the next batch starts a step of its own. */
  seal(): void {
    const top = this.#undo.at(-1);
    if (top) top.key = undefined;
  }

  clear(): void {
    this.#undo = [];
    this.#redo = [];
  }
}
