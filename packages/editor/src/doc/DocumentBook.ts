import type { Document, Op } from '@usual-office/core/docs';
import type { Accepted } from '@usual-office/core/backend';
import type { Change } from '@usual-office/core/book';
import type { Sheets } from '@usual-office/core/sheets';
import { GONE, type OpenedEngine, type Session } from '@usual-office/session';
import { ShownUpdates } from '../editor/shown.ts';
import type { HistoryEntry } from '../workbook/history.ts';
import { showToast } from '../editor/toast.tsx';
import { withEdit } from './changes/history.ts';

/** The document part's operations of a change, for one tab. */
const docOps = (change: Change, tab: string) =>
  change.parts.flatMap((p) => (p.kind === 'document' && p.tab === tab ? p.ops : []));

/** The undo of the editor showing the document, as the log tells it. */
export type DocumentUndo = {
  /** Others' changes were applied to the model: it is drawn again. */
  refresh(): void;
  /** What the undo steps would put back no longer fits: an own change was dropped. */
  forget(): void;
};

/**
 * A document tab the editor shows, opened from its session (decision 0046): each edit is a change
 * of the tab's document part (CHANGE-LOG-002), others' are applied as they are accepted
 * (CHANGE-LOG-004), and the content is folded into the backend after each accepted change paints
 * and when the page is hidden or closed (CHANGE-LOG-006). A link's update in Viewing is shown and
 * not saved (LINK-RESOLVE-003): the model has it, the log does not.
 */
export class DocumentBook {
  readonly model: Document;
  readonly id: string;
  readonly session: Session;
  /** Show Changes' entries, oldest first. */
  history: HistoryEntry[];
  /** Latest accepted revision that touched this document (for revision-keyed undo stash). */
  contentRevision: number;
  private undo: DocumentUndo | undefined;
  private stashedUndo: { revision: number } | undefined;
  private pendingOwn = false;
  private listeners = new Set<() => void>();
  private stamp = 0;
  private cancel: (() => void) | undefined;
  private folding: Promise<void> | undefined;
  private unfolded = false;
  private needsFull = false;
  private closed: Promise<void> | undefined;
  /** Each own change not yet accepted: its reverse, as the editor's undo keeps it. */
  private reverses = new Map<string, string>();
  /** Own changes the editor made by itself (a link's update), not shown when dropped. */
  private quiet = new Set<string>();
  private opened: OpenedEngine<Document>;
  /** The change this book is recording: its own, already shown. */
  private recording: string | undefined;
  private stop: () => void;
  /** Updates shown in Viewing and not saved, taken back while the copy applies to the model. */
  readonly shown: ShownUpdates<Op>;

  constructor(
    session: Session,
    id: string,
    opened: OpenedEngine<Document>,
    shown: ShownUpdates<Op>,
  ) {
    this.session = session;
    this.id = id;
    this.opened = opened;
    this.model = opened.engine;
    this.shown = shown;
    this.contentRevision = opened.revision;
    this.history = (opened.entries as HistoryEntry[]).reduce(
      withEdit,
      opened.history as HistoryEntry[],
    );
    const stops = [
      session.on('followed', (applied) => this.followed(applied)),
      // An own change this book did not make (an extension's, the host's `session.edit`, a tab
      // structure change) is shown as another's is.
      session.on('change', ({ change, own, history }) => {
        if (!own || change.id === this.recording) return;
        const revision = this.contentRevision;
        this.followed([{ change, revision, ...(history && { history }) }]);
      }),
      session.on('dropped', (change, error) => {
        this.reverses.delete(change.id);
        if (!change.parts.some((p) => p.kind === 'document' && p.tab === id)) return;
        this.undo?.forget();
        if (!this.quiet.delete(change.id) && error !== GONE)
          showToast('A workbook change conflicted with this edit.');
        this.undo?.refresh();
        this.notify();
      }),
      session.on('reversed', (change, reverse) => {
        const kept = this.reverses.get(change.id);
        if (kept === undefined) return;
        const now = JSON.stringify(docOps(reverse, id));
        if (kept !== now) this.undo?.forget();
        this.reverses.set(change.id, now);
      }),
      session.on('status', (status) => {
        if (status === 'saved') {
          if (this.pendingOwn) {
            this.pendingOwn = false;
            this.contentRevision = this.session.revision;
            if (this.stashedUndo) this.stashedUndo.revision = this.contentRevision;
          }
          this.reverses.clear();
          this.quiet.clear();
          this.schedule();
        }
        this.notify();
      }),
    ];
    this.stop = () => {
      for (const stop of stops) stop();
    };
    // The tab's record is behind the log: it is brought up to it once (CHANGE-LOG-006).
    if (opened.applied) {
      this.unfolded = true;
      this.schedule();
    }
  }

  /** A document tab's engine at the session's revision; undefined when the tab has no content. */
  static async open(session: Session, id: string): Promise<DocumentBook | undefined> {
    let book: DocumentBook | undefined;
    let model: Document | undefined;
    const shown = new ShownUpdates<Op>(
      (ops) => {
        if (!model) throw new Error('This document was closed.');
        return model.apply(ops);
      },
      () => {
        book?.undo?.refresh();
      },
    );
    // What the copy applies to the model, it applies without the updates only shown.
    const opened = await session.open<Document>(id, {
      wrap: (engine) => {
        model = engine;
        return {
          kind: 'document',
          applyPart: (ops) => {
            shown.hold();
            return { reverse: engine.apply(ops as Op[]) };
          },
          toJsonWithAssets: () => engine.toJsonWithAssets(),
          checkpointPacked: () => engine.checkpointPacked(),
        };
      },
    });
    if (!opened) return undefined;
    model = opened.engine;
    book = new DocumentBook(session, id, opened, shown);
    return book;
  }

  /** The editor showing the document: drawn again and its undo forgotten as the log says. */
  showIn(undo: DocumentUndo): () => void {
    this.undo = undo;
    return () => {
      if (this.undo === undo) this.undo = undefined;
    };
  }

  /** "Saved to this device" once every change this page made is accepted (CHANGE-LOG-007). */
  get status(): 'saved' | 'saving' | 'failed' {
    if (this.session.status === 'offline') return 'failed';
    return this.session.saved ? 'saved' : 'saving';
  }
  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  };
  version = () => this.stamp;
  private notify() {
    this.stamp++;
    for (const fn of this.listeners) fn();
  }

  /** Keeps a stashed undo entry's revision aligned if an unmount occurred while a commit flushed. */
  trackUndo(entry: { revision: number }): void {
    this.stashedUndo = entry;
    entry.revision = this.contentRevision;
  }

  /** Others' changes were applied: those to this document are shown, with their history. */
  private followed(applied: readonly Accepted[]) {
    let mine = false;
    for (const a of applied) {
      if (!a.change.parts.some((p) => p.kind === 'document' && p.tab === this.id)) continue;
      mine = true;
      this.contentRevision = a.revision;
      for (const h of a.history ?? [])
        if (h.tab === this.id)
          this.history = (h.entries as HistoryEntry[]).reduce(withEdit, this.history);
    }
    if (!mine) return;
    this.unfolded = true;
    this.undo?.refresh();
    this.notify();
  }

  /**
   * The editor applied `ops` to the model by itself in Viewing, `reverse` undoing them: they are
   * shown and not saved (LINK-RESOLVE-003).
   */
  show(ops: readonly Op[], reverse: readonly Op[]): void {
    this.shown.add([...ops], [...reverse], undefined);
  }

  /**
   * What is shown and not saved is committed as one change, with no undo step and no Show
   * Changes entry: the document is edited, or no longer only viewed.
   */
  commitShown(): void {
    const batches = this.shown.take();
    if (!batches.length) return;
    this.commit(
      batches.flatMap((b) => b.ops),
      batches.toReversed().flatMap((b) => b.reverse),
      undefined,
    );
  }

  /**
   * The editor applied `ops` to the model, `reverse` undoing them: they are committed as one
   * change. `entry` is what Show Changes keeps of it; none for the editor's own updates.
   */
  edit(ops: readonly Op[], reverse: readonly Op[], entry: HistoryEntry | undefined): void {
    // An edit made over updates only shown needs them in the log first.
    this.commitShown();
    this.commit(ops, reverse, entry);
  }

  private commit(ops: readonly Op[], reverse: readonly Op[], entry: HistoryEntry | undefined) {
    const envelope = this.session.envelope();
    const tab = this.id;
    this.recording = envelope.id;
    this.session.record(
      { ...envelope, parts: [{ kind: 'document', tab, ops: [...ops] }] },
      {
        ...envelope,
        id: `${envelope.id}:undo`,
        parts: [{ kind: 'document', tab, ops: [...reverse] }],
      },
      (this.session.workbook.engine('sheets') as Sheets | undefined)?.lastChange(),
      entry ? { history: [{ tab, entries: [entry] }] } : undefined,
    );
    this.reverses.set(envelope.id, JSON.stringify(reverse));
    if (entry) this.history = withEdit(this.history, entry);
    else this.quiet.add(envelope.id);
    this.pendingOwn = true;
    this.unfolded = true;
    this.notify();
  }

  /** Folds the accepted changes into the tab's record once this paints (CHANGE-LOG-006). */
  private schedule() {
    if (this.cancel || this.folding || this.closed) return;
    const fold = () => {
      this.cancel = undefined;
      void this.fold().catch(() => undefined);
    };
    let after: ReturnType<typeof setTimeout> | undefined;
    const frame = requestAnimationFrame(() => {
      after = setTimeout(fold);
    });
    const late = setTimeout(fold, 100);
    this.cancel = () => {
      cancelAnimationFrame(frame);
      clearTimeout(after);
      clearTimeout(late);
    };
  }

  /** Writes the document, as every accepted change leaves it, into its record. */
  fold = async (): Promise<void> => {
    this.cancel?.();
    this.cancel = undefined;
    if (this.folding) await this.folding;
    if (!this.unfolded || !this.session.saved) return;
    this.unfolded = false;
    const revision = this.session.revision;
    // Without what is only shown: the content folded never has it.
    const full = this.needsFull;
    const binary = this.session.foldsCheckpoints;
    const content = this.shown.without(() =>
      binary
        ? {
            of: this.id,
            checkpoint: full ? this.model.checkpointFull() : this.model.checkpointDirty(),
            named: this.model.assetIds(),
            history: this.history,
          }
        : { of: this.id, json: this.model.toJson(), history: this.history },
    );
    this.needsFull = false;
    const statusBefore = this.status;
    this.folding = this.session
      .fold([content], revision)
      .then(
        (folded) => {
          // A checkpoint taken and not folded is lost from the next one: the next is full.
          if (!folded) {
            this.unfolded = true;
            this.needsFull = true;
          }
        },
        (error: unknown) => {
          this.unfolded = true;
          this.needsFull = true;
          throw error;
        },
      )
      .finally(() => {
        this.folding = undefined;
        if (this.status !== statusBefore) this.notify();
      });
    await this.folding;
  };

  /** Commits every own change and folds them into the tab's record. */
  flush = async (): Promise<void> => {
    await this.session.flush();
    await this.fold();
  };

  /** The page is hidden or closing: what is accepted is folded at once. */
  checkpoint = () => {
    void this.flush().catch(() => undefined);
  };

  /**
   * Commits and folds what is left, then lets the model go: the copy applies no more to it.
   * While an own change waits, the copy may take it back and apply it again: the model is kept
   * until every own change is accepted.
   */
  close(): Promise<void> {
    this.closed ??= (async () => {
      this.cancel?.();
      this.cancel = undefined;
      this.undo = undefined;
      await this.session.flush().catch(() => undefined);
      if (!this.session.saved && !this.session.closed)
        await new Promise<void>((resolve) => {
          const stop = this.session.on('status', (status) => {
            if (status !== 'saved') return;
            stop();
            resolve();
          });
        });
      if (!this.session.closed) await this.fold().catch(() => undefined);
      this.stop();
      // What was only shown goes with the model.
      this.shown.clear();
      // A session closed freed what it had open.
      if (this.session.closed) return;
      this.opened.close();
      this.model.free();
    })();
    return this.closed;
  }
}
