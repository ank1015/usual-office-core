// Where this tab is in a file of the server's, as it tells the others (`presence`,
// packages/core/src/protocol.ts): its sheet and selection, and the mouse over the grid. Never a
// change: nothing of it is an operation, stored, or undone.
//
// - A new selection or sheet is sent at once, then at most every `WHERE_MS`: what changes
//   faster (a drag, keys held down) is sent as it is at the end of each wait.
// - The mouse at most every `POINTER_MS`, only while it moves; leaving the grid, once without it.
// - Nowhere (`null`) while the tab is hidden, or after `IDLE_MS` with nothing done in it; where
//   it is again on the next thing done, or when shown again.
// - The device sends it again each time it connects (`DeviceCopy.presence`).

import type { Range } from '@usual-office/core';
import type { GridPoint, Presence } from '@usual-office/core/protocol';

export const WHERE_MS = 80;
export const POINTER_MS = 100;
export const IDLE_MS = 60_000;
/** The most ranges a room takes in a selection (decision 0018): the last ones are sent. */
export const MOST_RANGES = 50;

/** Where in the workbook: the sheet, its selection and the active cell. */
export type Where = {
  sheet: string;
  ranges: Range[];
  active: { row: number; col: number };
  /** On a page, the element selected (decision 0022). */
  element?: string | undefined;
  /** In a document, the selection in its text (decision 0029). */
  text?: Presence['text'];
};

/** The clock, so that tests can give their own. */
export type Clock = {
  now(): number;
  setTimeout(run: () => void, ms: number): unknown;
  clearTimeout(timer: unknown): void;
};

const realClock: Clock = {
  now: () => Date.now(),
  setTimeout: (run, ms) => setTimeout(run, ms),
  clearTimeout: (timer) => clearTimeout(timer as ReturnType<typeof setTimeout>),
};

export class PresenceSender {
  readonly #send: (presence: Presence | null) => void;
  readonly #clock: Clock;
  #where: Where | undefined;
  #pointer: GridPoint | undefined;
  #hidden = false;
  #idle = false;
  /** What was sent last, as JSON: the same is not sent again. Nothing yet is nowhere. */
  #sent = 'null';
  #sentAt = -Infinity;
  /** A send waiting for the end of the wait, and how long that wait is. */
  #timer: unknown;
  #wait = Infinity;
  #idleTimer: unknown;
  #stopped = false;

  constructor(send: (presence: Presence | null) => void, clock: Clock = realClock) {
    this.#send = send;
    this.#clock = clock;
    this.#idleTimer = clock.setTimeout(() => this.#goIdle(), IDLE_MS);
  }

  /** The sheet and selection, each time they change. */
  where(where: Where): void {
    this.#where =
      where.ranges.length > MOST_RANGES
        ? { ...where, ranges: where.ranges.slice(-MOST_RANGES) }
        : where;
    this.#active();
    this.#schedule(WHERE_MS);
  }

  /** The mouse over the grid, as it moves; `undefined` once it leaves it. */
  pointer(point: GridPoint | undefined): void {
    const same =
      point === this.#pointer ||
      (point !== undefined &&
        this.#pointer !== undefined &&
        point.row === this.#pointer.row &&
        point.col === this.#pointer.col &&
        point.x === this.#pointer.x &&
        point.y === this.#pointer.y);
    if (same) return;
    this.#pointer = point;
    if (point !== undefined) this.#active();
    this.#schedule(POINTER_MS);
  }

  /** Something was done in the tab (a key, a click): it is not idle. */
  activity(): void {
    this.#active();
  }

  /** The tab was hidden, or shown again. */
  hidden(hidden: boolean): void {
    if (hidden === this.#hidden) return;
    this.#hidden = hidden;
    if (!hidden) this.#active();
    this.#flush();
  }

  /** Nothing more is sent. */
  stop(): void {
    this.#stopped = true;
    this.#clock.clearTimeout(this.#timer);
    this.#clock.clearTimeout(this.#idleTimer);
  }

  /** What is to be sent now. */
  get current(): Presence | null {
    if (this.#hidden || this.#idle || this.#where === undefined) return null;
    return {
      ...this.#where,
      ...(this.#pointer === undefined ? {} : { pointer: this.#pointer }),
    };
  }

  #active(): void {
    if (this.#stopped) return;
    this.#clock.clearTimeout(this.#idleTimer);
    this.#idleTimer = this.#clock.setTimeout(() => this.#goIdle(), IDLE_MS);
    if (this.#idle) {
      this.#idle = false;
      this.#flush();
    }
  }

  #goIdle(): void {
    this.#idle = true;
    this.#flush();
  }

  /** Sends now if the last was sent long enough ago, else at the end of the shortest wait due. */
  #schedule(wait: number): void {
    if (this.#stopped) return;
    const since = this.#clock.now() - this.#sentAt;
    if (this.#timer === undefined && since >= wait) {
      this.#flush();
      return;
    }
    if (this.#timer !== undefined && this.#wait <= wait) return;
    this.#clock.clearTimeout(this.#timer);
    this.#wait = wait;
    this.#timer = this.#clock.setTimeout(() => this.#flush(), Math.max(0, wait - since));
  }

  #flush(): void {
    this.#clock.clearTimeout(this.#timer);
    this.#timer = undefined;
    this.#wait = Infinity;
    if (this.#stopped) return;
    const presence = this.current;
    const json = JSON.stringify(presence);
    if (json === this.#sent) return;
    this.#sent = json;
    this.#sentAt = this.#clock.now();
    this.#send(presence);
  }
}
