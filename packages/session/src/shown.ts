// Updates a tab shows and does not save: a link's automatic update in Viewing (LINK-RESOLVE-003,
// CANVAS-LINK-004). They are not changes of the workbook's log (CHANGE-LOG-006), so the engine
// is without them whenever the log is applied to it or its content is written: before the copy
// applies anything, they are taken back, newest first; once it is done, they are applied again
// in order, and one that no longer applies is dropped. Leaving Viewing commits them as one change.

/** A shown update: the operations applied and the reverse that takes them back. */
export type ShownBatch<O, C = undefined> = { ops: O[]; reverse: O[]; context: C };

export class ShownUpdates<O, C = undefined> {
  #batches: ShownBatch<O, C>[] = [];
  /** Taken back for the copy: applied again once it is done. */
  #back = false;
  /** Taking back or applying again: what that draws may ask for the updates, which waits. */
  #busy = false;
  #apply: (ops: O[], context: C) => O[];
  #restored: () => void;

  /** `apply` applies operations to the engine and answers their reverse; `restored` draws the
   * engine again after the updates are applied again for the copy. */
  constructor(apply: (ops: O[], context: C) => O[], restored: () => void) {
    this.#apply = apply;
    this.#restored = restored;
  }

  get size(): number {
    return this.#batches.length;
  }

  /** An update the editor applied to the engine and shows only. */
  add(ops: O[], reverse: O[], context: C): void {
    if (!this.#back) {
      this.#batches.push({ ops, reverse, context });
      return;
    }
    // Applied on the engine without the others: it is taken back too, and applied after them.
    this.#apply(reverse, context);
    this.#batches.push({ ops, reverse, context });
  }

  /** The copy is about to apply to the engine: the updates are taken back, and applied again
   * once the work of this task so far is done. */
  hold(): void {
    if (this.#busy || this.#back || !this.#batches.length) return;
    this.#takeBack();
    queueMicrotask(() => {
      if (!this.#back) return;
      this.#restore();
      this.#restored();
    });
  }

  /** Runs `read` on the engine without the updates (to write its content). */
  without<R>(read: () => R): R {
    if (this.#busy || this.#back || !this.#batches.length) return read();
    this.#takeBack();
    try {
      return read();
    } finally {
      this.#restore();
    }
  }

  /** The updates, in order, to commit: they are no longer only shown. With `context`, they are
   * applied again under it first (the change they are committed as). */
  take(context?: C): ShownBatch<O, C>[] {
    if (this.#busy) return [];
    if (context !== undefined && this.#batches.length) {
      if (!this.#back) this.#takeBack();
      this.#batches = this.#batches.map((batch) => ({ ...batch, context }));
    }
    if (this.#back) {
      this.#restore();
      this.#restored();
    }
    return this.#batches.splice(0);
  }

  /** Forgets the updates: the engine is let go. */
  clear(): void {
    this.#batches = [];
    this.#back = false;
  }

  #takeBack(): void {
    this.#back = true;
    this.#busy = true;
    try {
      this.#reverseAll();
    } finally {
      this.#busy = false;
    }
  }

  #reverseAll(): void {
    for (let at = this.#batches.length - 1; at >= 0; at--) {
      const batch = this.#batches[at];
      if (!batch) continue;
      try {
        this.#apply(batch.reverse, batch.context);
      } catch {
        // Cannot happen to a reverse applied just after its update; if it does, the older
        // updates stay applied and are forgotten.
        this.#batches.splice(0, at + 1);
        return;
      }
    }
  }

  #restore(): void {
    this.#back = false;
    this.#busy = true;
    const kept: ShownBatch<O, C>[] = [];
    try {
      for (const batch of this.#batches) {
        try {
          kept.push({ ...batch, reverse: this.#apply(batch.ops, batch.context) });
        } catch {
          // No longer applies over what the copy applied: dropped.
        }
      }
    } finally {
      this.#batches = kept;
      this.#busy = false;
    }
  }
}
