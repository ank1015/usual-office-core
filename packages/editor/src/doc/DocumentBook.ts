import type { Document, Op } from '@usual-office/core';
import type { Accepted } from '@usual-office/core/backend';
import type { Change } from '@usual-office/core/book';
import type { HistoryEntry } from '@usual-office/session/indexeddb';
import { GONE, type OpenWorkbook, type OpenedTab } from '@usual-office/session';
import { showToast } from '../editor/toast.tsx';
import { ShownUpdates } from '@usual-office/session';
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
 * A document tab the page shows, kept by the workbook's log (spec/changes "The log"): each edit
 * is a change of the tab's document part (CHANGE-LOG-002), others' are applied as they are
 * accepted (CHANGE-LOG-004), and the content is folded into the tab's record after each
 * accepted change paints and when the page is hidden or closed (CHANGE-LOG-006). A link's update
 * in Viewing is shown and not saved (LINK-RESOLVE-003): the model has it, the log does not.
 */
export class DocumentBook {
  readonly model: Document;
  readonly id: string;
  readonly workbook: OpenWorkbook;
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
  private opened: OpenedTab<Document>;
  private stop: () => void;
  /** Updates shown in Viewing and not saved, taken back while the copy applies to the model. */
  readonly shown: ShownUpdates<Op>;

  constructor(
    workbook: OpenWorkbook,
    id: string,
    opened: OpenedTab<Document>,
    shown: ShownUpdates<Op>,
  ) {
    this.workbook = workbook;
    this.id = id;
    this.opened = opened;
    this.model = opened.engine;
    this.shown = shown;
    this.contentRevision = opened.contentRevision;
    this.history = opened.entries.reduce(withEdit, opened.history);
    this.stop = workbook.subscribe({
      changed: (applied) => this.followed(applied),
      dropped: (change, error) => {
        this.reverses.delete(change.id);
        if (!change.parts.some((p) => p.kind === 'document' && p.tab === id)) return;
        this.undo?.forget();
        if (!this.quiet.delete(change.id) && error !== GONE)
          showToast('A workbook change conflicted with this edit.');
        this.undo?.refresh();
        this.notify();
      },
      reversed: (change, reverse) => {
        const kept = this.reverses.get(change.id);
        if (kept === undefined) return;
        const now = JSON.stringify(docOps(reverse, id));
        if (kept !== now) this.undo?.forget();
        this.reverses.set(change.id, now);
      },
      saved: (saved) => {
        if (saved) {
          if (this.pendingOwn) {
            this.pendingOwn = false;
            this.contentRevision = this.workbook.copy.revision;
            if (this.stashedUndo) this.stashedUndo.revision = this.contentRevision;
          }
          this.reverses.clear();
          this.quiet.clear();
          this.schedule();
        }
        this.notify();
      },
      failed: () => this.notify(),
    });
    // The tab's record is behind the log: it is brought up to it once (CHANGE-LOG-006).
    if (opened.applied) {
      this.unfolded = true;
      this.schedule();
    }
  }

  /** A document tab's engine at the copy's revision; undefined when the tab has no content. */
  static async open(workbook: OpenWorkbook, id: string): Promise<DocumentBook | undefined> {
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
    const opened = await workbook.openDocument(id, (engine) => {
      model = engine;
      return {
        applyPart: (ops) => {
          shown.hold();
          return { reverse: engine.apply(ops as Op[]) };
        },
        toJsonWithAssets: () => engine.toJsonWithAssets(),
        checkpointPacked: () => engine.checkpointPacked(),
      };
    });
    if (!opened) return undefined;
    book = new DocumentBook(workbook, id, opened, shown);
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
    if (this.workbook.failed) return 'failed';
    return this.workbook.copy.saved ? 'saved' : 'saving';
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
  private followed(applied: Accepted[]) {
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
    const envelope = this.workbook.envelope();
    const tab = this.id;
    this.workbook.record(
      { ...envelope, parts: [{ kind: 'document', tab, ops: [...ops] }] },
      {
        ...envelope,
        id: `${envelope.id}:undo`,
        parts: [{ kind: 'document', tab, ops: [...reverse] }],
      },
      this.workbook.grids?.lastChange(),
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
    if (!this.unfolded || !this.workbook.copy.saved) return;
    this.unfolded = false;
    const revision = this.workbook.copy.revision;
    // Without what is only shown: the checkpoint never has it.
    const full = this.needsFull;
    const { delta, assetIds } = this.shown.without(() => ({
      delta: full ? this.model.checkpointFull() : this.model.checkpointDirty(),
      assetIds: this.model.assetIds(),
    }));
    this.needsFull = false;
    const statusBefore = this.status;
    this.folding = this.workbook.session
      .foldTabCheckpoint(revision, this.id, 'document', delta, {
        history: this.history,
        assetIds,
      })
      .then(
        () => undefined,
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
    await this.workbook.flush();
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
      await this.workbook.flush().catch(() => undefined);
      if (!this.workbook.copy.saved)
        await new Promise<void>((resolve) => {
          const stop = this.workbook.subscribe({
            saved: (saved) => {
              if (!saved) return;
              stop();
              resolve();
            },
          });
        });
      await this.fold().catch(() => undefined);
      this.stop();
      this.opened.close();
      // What was only shown goes with the model.
      this.shown.clear();
      this.model.free();
    })();
    return this.closed;
  }
}
