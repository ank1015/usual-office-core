// One open copy of a workbook kept by its log (spec/changes "The log", decision 0038). A tab's
// edit is applied at once and committed in order; the changes others commit are applied as
// they come, to the engines this copy has open. When others' changes come first, this copy's
// changes not yet accepted are taken back, the others' applied, and its own applied again
// (CHANGE-LOG-003): unchanged, or as a `move` function given to the copy moves them past the
// others'. No such function is here: moving is the closed repository's.

import type { Accepted, CommitNote, Content, WorkbookLog } from '@usual-office/core/backend';
import {
  applyChange,
  holds,
  partOf,
  type Change,
  type ChangeHolder,
} from '@usual-office/core/book';
import { CoreError } from '@usual-office/core';

type Pending = {
  change: Change;
  reverse: Change;
  /** The grids' latest change before this one was applied (CHANGE-SAME-002). */
  before: string | undefined;
  note?: CommitNote | undefined;
};

export type CopyEvents = {
  /** Others' changes were applied, and the copy shows something new. */
  changed?(applied: Accepted[]): void;
  /** An own change no longer applies and was dropped (CHANGE-LOG-003). */
  dropped?(change: Change, error: unknown): void;
  /** An own change was applied again over others': its reverse is now this. */
  reversed?(change: Change, reverse: Change): void;
  /** Every own change is accepted, or one started waiting (CHANGE-LOG-007). */
  saved?(saved: boolean): void;
  /** The changes after this copy's revision were folded away: open the workbook again. */
  reopen?(): void;
  /** Own changes the backend accepted, oldest first (CHANGE-LOG-007). */
  accepted?(changes: Change[]): void;
  /** The host's `move` threw: own changes are applied again unchanged, as without one. */
  moveFailed?(error: unknown): void;
  /** An own change was moved past others' and nothing is left of it: what it changed is gone
   * (CHANGE-LOG-003). Nothing needs saying. */
  gone?(change: Change): void;
};

/** What an own change became, moved past others' (CHANGE-LOG-003). */
export type Moved = { change: Change } | { gone: true } | { refused: unknown };

/**
 * Moves own changes past others': `own` were made in order from the holder's engines as they
 * are when it is called, and `past` were accepted in order from there. Answers what each own
 * change became, in order.
 */
export type MoveOwn = (holder: ChangeHolder, own: Change[], past: Change[]) => Moved[];

export type CopyOptions = CopyEvents & {
  /** The engines' content now, for folding (CHANGE-LOG-006): the book as `book`. */
  contents?(): Content[];
  /** Moves own changes past others' before they are applied again; without it, they are
   * applied unchanged (CHANGE-LOG-003). */
  move?: MoveOwn;
};

export class WorkbookCopy {
  readonly log: WorkbookLog;
  readonly holder: ChangeHolder;
  readonly events: CopyOptions;
  #revision: number;
  #pending: Pending[] = [];
  #sending = 0;
  #flight: Promise<void> | undefined;
  #held: Accepted[] = [];
  #unfollow: () => void;
  #catchingUp: Promise<void> | undefined;

  /** `revision`: the revision the holder's engines are at. */
  constructor(log: WorkbookLog, holder: ChangeHolder, revision: number, events: CopyOptions = {}) {
    this.log = log;
    this.holder = holder;
    this.events = events;
    this.#revision = revision;
    this.#unfollow = log.follow((accepted) => this.#receive([...accepted]));
  }

  /** The revision of the latest accepted change applied here. */
  get revision(): number {
    return this.#revision;
  }

  /** Whether every own change has been accepted. */
  get saved(): boolean {
    return this.#pending.length === 0;
  }

  /** The own changes not yet accepted, oldest first: a copy opened again applies them. */
  get pending(): Change[] {
    return this.#pending.map((p) => p.change);
  }

  /** Whether this copy has the engine open: `book`, `sheets` or a tab's ID. */
  has(engine: string): boolean {
    return holds(this.holder, engine);
  }

  /** Whether an own change not yet accepted adds `target` (its note has the first content). */
  creates(target: string): boolean {
    return this.#pending.some((p) => p.note?.created?.some((c) => c.of === target));
  }

  /** Applies the change here and queues it to commit; returns its reverse. Refused, nothing
   * changes and nothing is queued. */
  edit(change: Change, note?: CommitNote): Change {
    const { reverse, before } = this.#apply(change);
    this.#queue({ change, reverse, before, note });
    return reverse;
  }

  /**
   * Queues a change the caller already applied to the holder's engines, as `edit` would have:
   * for an editor that applies its own operations first and builds the change from them.
   * `reverse` is the change's reverse; `before`, the grids' latest change before it.
   */
  record(change: Change, reverse: Change, before: string | undefined, note?: CommitNote): void {
    this.#queue({ change, reverse, before, note });
  }

  #queue(pending: Pending): void {
    const was = this.saved;
    this.#pending.push(pending);
    if (was) this.events.saved?.(false);
  }

  /** Commits what is queued, until every own change is accepted or dropped. */
  flush(): Promise<void> {
    this.#flight ??= this.#commitAll().finally(() => {
      this.#flight = undefined;
    });
    return this.#flight;
  }

  async #commitAll(): Promise<void> {
    while (this.#pending.length) {
      await this.#catchingUp;
      const sent = this.#pending.slice();
      this.#sending = sent.length;
      let result;
      try {
        result = await this.log.commit(
          this.#revision,
          sent.map((p) => p.change),
          sent.map((p) => p.note),
        );
      } finally {
        this.#sending = 0;
      }
      if ('accepted' in result) {
        const count = result.changes ? this.#replace(sent.length, result.changes) : sent.length;
        const accepted = this.#pending.splice(0, count);
        this.#revision = result.accepted + count - 1;
        this.events.accepted?.(accepted.map((p) => p.change));
      } else if ('behind' in result) {
        this.#rebase(result.behind);
      } else if ('folded' in result) {
        this.events.reopen?.();
        return;
      } else {
        // The change does not apply on top: drop what was sent, keep what came after.
        const error = new CoreError(result.refused.code, result.refused.message);
        this.#rebase([], (_, i) => i < sent.length && { error });
      }
      const held = this.#held.splice(0);
      if (held.length) this.#receive(held);
    }
    this.events.saved?.(true);
  }

  #receive(accepted: Accepted[]): void {
    // While a commit is answered, others' changes wait: the answer may hold them.
    if (this.#sending) {
      this.#held.push(...accepted);
      return;
    }
    const fresh = accepted.filter((a) => a.revision > this.#revision);
    fresh.sort((a, b) => a.revision - b.revision);
    const first = fresh[0];
    if (!first) return;
    if (first.revision !== this.#revision + 1) {
      void this.catchUp();
      return;
    }
    this.#rebase(fresh);
  }

  /** Reads and applies the changes after this copy's revision (CHANGE-LOG-004). */
  catchUp(): Promise<void> {
    this.#catchingUp ??= (async () => {
      const after = await this.log.changesAfter(this.#revision);
      if (!after) this.events.reopen?.();
      else if (this.#sending) this.#held.push(...after);
      else this.#rebase(after.filter((a) => a.revision > this.#revision));
    })().finally(() => {
      this.#catchingUp = undefined;
    });
    return this.#catchingUp;
  }

  /**
   * An engine opened after the copy, from content at `revision`: the parts for it of the
   * changes after that, up to this copy's revision, are applied to it. Call before it is
   * edited; the holder must already give it.
   */
  async attach(engine: string, revision: number): Promise<void> {
    if (revision >= this.#revision) return;
    const after = await this.log.changesAfter(revision);
    if (!after) {
      this.events.reopen?.();
      return;
    }
    if (engine === 'sheets') {
      const sheets = this.holder.sheets?.();
      if (sheets?.applyAccepted) {
        const batch: {
          id: string;
          time: Change['time'];
          ops: Extract<Change['parts'][number], { kind: 'sheets' }>['ops'];
        }[] = [];
        for (const accepted of after) {
          if (accepted.revision > this.#revision) break;
          for (const part of accepted.change.parts) {
            if (part.kind === 'sheets') {
              batch.push({ id: accepted.change.id, time: accepted.change.time, ops: part.ops });
            }
          }
        }
        if (batch.length > 0) sheets.applyAccepted(batch);
        return;
      }
    }
    for (const accepted of after) {
      if (accepted.revision > this.#revision) break;
      if (!accepted.change.parts.some((part) => partOf(part) === engine)) continue;
      applyChange(accepted.change, this.holder, { only: (e) => e === engine, accepted: true });
    }
  }

  /** Gives the backend the engines' content to fold, when every own change is accepted. */
  async fold(): Promise<void> {
    const contents = this.events.contents;
    if (!this.log.fold || !contents || !this.saved) return;
    await this.log.fold(this.#revision, contents());
  }

  /** Takes back own pending changes, applies others', applies own again (CHANGE-LOG-003). */
  #rebase(
    others: Accepted[],
    drop: (pending: Pending, at: number) => false | { error: unknown } = () => false,
  ): void {
    const had = this.#pending.length;
    this.#takeBack();
    const moved = this.#move(others);
    let next = this.#revision + 1;
    const sheetsEngine = this.holder.sheets?.();
    const canBatchSheets = sheetsEngine?.applyAccepted !== undefined && others.length > 1;
    const sheetsBatch: {
      id: string;
      time: Change['time'];
      ops: Extract<Change['parts'][number], { kind: 'sheets' }>['ops'];
    }[] = [];
    for (const accepted of others) {
      if (accepted.revision !== next) throw new Error('The log skipped a revision.');
      if (canBatchSheets) {
        let hasOther = false;
        for (const part of accepted.change.parts) {
          if (part.kind === 'sheets') {
            sheetsBatch.push({
              id: accepted.change.id,
              time: accepted.change.time,
              ops: part.ops,
            });
          } else if (this.has(partOf(part))) {
            hasOther = true;
          }
        }
        if (hasOther) {
          applyChange(accepted.change, this.holder, {
            only: (e) => e !== 'sheets' && this.has(e),
            accepted: true,
          });
        }
      } else {
        applyChange(accepted.change, this.holder, { only: (e) => this.has(e), accepted: true });
      }
      this.#revision = next++;
    }
    if (sheetsBatch.length > 0) {
      sheetsEngine?.applyAccepted?.(sheetsBatch);
    }
    // An own change among the others' was accepted already, from a commit whose answer this
    // copy never had (its page closed first): it is not applied again.
    const known = new Set(others.map((a) => a.change.id));
    const came = this.#pending.filter((p) => known.has(p.change.id));
    if (came.length) this.events.accepted?.(came.map((p) => p.change));
    const kept: Pending[] = [];
    for (const [at, pending] of this.#pending.entries()) {
      if (known.has(pending.change.id)) continue;
      const dropped = drop(pending, at);
      if (dropped) {
        this.events.dropped?.(pending.change, dropped.error);
        continue;
      }
      const became = moved?.get(pending);
      if (became && 'gone' in became) {
        this.events.gone?.(pending.change);
        continue;
      }
      if (became && 'refused' in became) {
        this.events.dropped?.(pending.change, became.refused);
        continue;
      }
      const change = became?.change ?? pending.change;
      try {
        const applied = this.#apply(change);
        kept.push({ ...pending, change, ...applied });
        if (others.length) this.events.reversed?.(pending.change, applied.reverse);
      } catch (error) {
        this.events.dropped?.(pending.change, error);
      }
    }
    this.#pending = kept;
    if (others.length) this.events.changed?.(others);
    if (had && !kept.length) this.events.saved?.(true);
  }

  /**
   * What each own change becomes past `others`, asked while the engines are as both started
   * from: own changes already among the others are not moved. Without a `move` function, or
   * when it throws (told as `moveFailed`), own changes are applied again unchanged.
   */
  #move(others: Accepted[]): Map<Pending, Moved> | undefined {
    const move = this.events.move;
    if (!move || !others.length || !this.#pending.length) return undefined;
    const known = new Set(others.map((a) => a.change.id));
    const own = this.#pending.filter((p) => !known.has(p.change.id));
    try {
      const moved = move(
        this.holder,
        own.map((p) => p.change),
        others.map((a) => a.change),
      );
      return new Map(own.flatMap((p, i) => (moved[i] ? [[p, moved[i]] as const] : [])));
    } catch (error) {
      this.events.moveFailed?.(error);
      return undefined;
    }
  }

  /** A backend put the first `count` own changes in the order as `changes`; answers how many
   * changes now stand for them. */
  #replace(count: number, changes: Change[]): number {
    const rest = this.#pending.slice(count);
    this.#takeBack();
    const put = changes.map((change) => ({ change, ...this.#apply(change) }));
    this.#pending = [...put, ...rest.map((p) => ({ ...p, ...this.#apply(p.change) }))];
    return put.length;
  }

  #apply(change: Change): { reverse: Change; before: string | undefined } {
    const before = this.holder.sheets?.()?.lastChange();
    return { reverse: applyChange(change, this.holder), before };
  }

  /** Reverses every own pending change, newest first. The grids keep the latest change they had
   * before them, as a copy that never applied them has. */
  #takeBack(): void {
    for (const pending of this.#pending.toReversed())
      applyChange(pending.reverse, this.holder, { accepted: true, only: (e) => this.has(e) });
    const first = this.#pending[0];
    if (first) this.holder.sheets?.()?.setLastChange(first.before);
  }

  [Symbol.dispose](): void {
    this.#unfollow();
  }
}
