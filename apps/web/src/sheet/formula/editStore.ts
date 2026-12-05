// The edit of a cell under way: what is typed, where, and the cell it goes into. It is kept by
// the editor, not the grid, so that a formula's edit goes on while another sheet is shown (to
// point at its cells), and so that the Functions menu can start one.

import type { CellRef } from '@usual-office/core/sheets';
import type { Selection } from '../gridSelection.ts';

/** A reference being put into the formula by pointing at cells (clicking, dragging, arrows). */
export type Pointing = {
  /** Where the reference is in the text. */
  start: number;
  end: number;
  /** The range pointed at, on the shown sheet: from `anchor` to `focus`. */
  anchor: CellRef;
  focus: CellRef;
  kind: 'cell' | 'row' | 'col';
};

export type EditSession = {
  text: string;
  /** The cell the edit goes into: where it began. */
  origin: { sheet: string; row: number; col: number };
  /** The cell's input when the edit began: committing the same changes nothing. */
  initial: string;
  selection?: Selection | undefined;
  /** Where the caret is in the text. */
  caret: number;
  /** In the cell (typing, F2, double-click) or in the formula bar (clicked). */
  place: 'cell' | 'bar';
  mode?: 'edit' | undefined;
  completion?: number | undefined;
  wrap?: boolean | undefined;
  hiddenHelp?: string | undefined;
  pointing?: Pointing | undefined;
  /** The inserted SUM call offers related functions until the edit changes. */
  autoSum?: true | undefined;
  /** The caret is to be put at `caret` in the input: the text was changed by the editor. */
  placeCaret?: boolean | undefined;
};

/** Where to go once the sheet the edit went into is open again (Enter on another sheet). */
export type ReturnTo = {
  at: CellRef;
  axis: 'row' | 'col';
  delta: number;
  selection?: Selection | undefined;
};

export class EditStore {
  #session: EditSession | undefined;
  #helpCollapsed = false;
  #version = 0;
  #listeners = new Set<() => void>();
  #returnTo: ReturnTo | undefined;

  subscribe = (listener: () => void) => {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  };

  get = () => this.#session;
  version = () => this.#version;
  get helpCollapsed() {
    return this.#helpCollapsed;
  }

  #notify() {
    this.#version++;
    for (const listener of this.#listeners) listener();
  }

  set(session: EditSession | undefined) {
    this.#session = session;
    this.#notify();
  }

  update(patch: Partial<EditSession>) {
    if (this.#session === undefined) return;
    this.#session = { ...this.#session, ...patch };
    this.#notify();
  }

  /** Marks the caret placed, without a render. */
  caretPlaced() {
    // In place: the same session, for which nothing is to be drawn again.
    if (this.#session !== undefined) this.#session.placeCaret = false;
  }

  returnTo(to: ReturnTo) {
    this.#returnTo = to;
  }

  /** Where to go, once: for the grid that opens next. */
  takeReturn(): ReturnTo | undefined {
    const to = this.#returnTo;
    this.#returnTo = undefined;
    return to;
  }

  toggleHelp() {
    this.#helpCollapsed = !this.#helpCollapsed;
    this.#notify();
  }
}
