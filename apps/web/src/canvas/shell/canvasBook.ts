// A canvas or HTML tab kept by the workbook's log (spec/changes "The log"): each batch the
// session applies is committed as a change of the tab's canvas part (CHANGE-LOG-002), undo and
// redo too; others' changes are applied as they are accepted (CHANGE-LOG-004); the content is
// folded into the tab's record after each accepted change paints and when the page is hidden
// or closed (CHANGE-LOG-006).
import type { Author, Op } from '@usual-office/core/canvas';
import type { Change, Part } from '@usual-office/core/book';

import { currentAuthor } from '../../editor/comments/author.ts';
import { showToast } from '../../editor/toast.tsx';
import {
  canvasContent,
  loggedOps,
  type Envelope,
  type OpenWorkbook,
  type OpenedTab,
} from '../../store/workbook.ts';
import { addedAssets } from '../../store/local.ts';
import type { Canvas } from '@usual-office/core/canvas';
import { CanvasSession, localAuthor, type LogEnvelope, type SessionOptions } from '../session.ts';

export type SaveStatus = 'saved' | 'saving' | 'failed';

/** A change's reverse as the undo compares it: an asset's bytes, given or named, count alike. */
const shape = (change: Change, tab: string) =>
  JSON.stringify(
    change.parts.flatMap((p) => (p.kind === 'canvas' && p.tab === tab ? p.ops : [])),
    (key, value: unknown) => (key === 'bytes' ? 0 : value),
  );

const touches = (change: Change, tab: string) =>
  change.parts.some((p) => p.kind === 'canvas' && p.tab === tab);

export class CanvasBook {
  readonly workbook: OpenWorkbook;
  readonly tab: string;
  #session: CanvasSession | undefined;
  #opened: OpenedTab<Canvas> | undefined;
  /** Each asset's bytes' ID in the asset store, by its ID in the canvas (CHANGE-ASSET-003). */
  #known = new Map<string, string>();
  #begun: Envelope | undefined;
  /** Each own change not yet accepted: its reverse, as the session's undo keeps it. */
  #reverses = new Map<string, string>();
  #listeners = new Set<() => void>();
  #cancel: (() => void) | undefined;
  #folding: Promise<void> | undefined;
  #unfolded = false;
  #closed: Promise<void> | undefined;
  #stop: () => void;

  private constructor(workbook: OpenWorkbook, tab: string) {
    this.workbook = workbook;
    this.tab = tab;
    this.#stop = workbook.subscribe({
      changed: (applied) => {
        if (applied.some((a) => touches(a.change, tab))) this.#unfolded = true;
      },
      dropped: (change) => {
        this.#reverses.delete(change.id);
        if (!touches(change, tab)) return;
        this.#session?.forgetHistory();
        showToast('A workbook change conflicted with this edit.');
        this.#notify();
      },
      reversed: (change, reverse) => {
        const kept = this.#reverses.get(change.id);
        if (kept === undefined) return;
        const now = shape(reverse, tab);
        if (kept !== now) this.#session?.forgetHistory();
        this.#reverses.set(change.id, now);
      },
      saved: (saved) => {
        if (saved) {
          this.#reverses.clear();
          this.#schedule();
        }
        this.#notify();
      },
      failed: () => this.#notify(),
    });
  }

  /** The tab's canvas at the copy's revision, in a session that commits its changes. Undefined
   * when the tab has no content. */
  static async open(
    workbook: OpenWorkbook,
    tab: string,
    options: Omit<SessionOptions, 'author' | 'log'> = {},
  ): Promise<CanvasBook | undefined> {
    const book = new CanvasBook(workbook, tab);
    try {
      const opened = await workbook.openCanvas(tab, (canvas) => {
        book.#session = new CanvasSession(canvas, {
          ...options,
          author: localAuthor(currentAuthor()),
          log: { begin: () => book.#begin(), record: (c, b) => book.#record(c, b) },
        });
        return { apply: (ops, context) => book.#follow(ops, context) };
      });
      if (!opened) {
        book.#stop();
        return undefined;
      }
      book.#opened = opened;
      // The tab's record is behind the log: it is brought up to it once (CHANGE-LOG-006).
      if (opened.applied) {
        book.#unfolded = true;
        book.#schedule();
      }
      for (const { id, asset } of opened.assets)
        if (!book.#known.has(id)) book.#known.set(id, asset);
      return book;
    } catch (error) {
      book.#stop();
      throw error;
    }
  }

  get session(): CanvasSession {
    if (!this.#session) throw new Error('This canvas was closed.');
    return this.#session;
  }

  /** "Saved to this device" once every change this page made is accepted (CHANGE-LOG-007). */
  get status(): SaveStatus {
    if (this.workbook.failed) return 'failed';
    return this.workbook.copy.saved ? 'saved' : 'saving';
  }

  subscribe(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  #notify(): void {
    for (const listener of this.#listeners) listener();
  }

  #begin(): LogEnvelope {
    const envelope = this.workbook.envelope();
    this.#begun = envelope;
    return { id: envelope.id, author: envelope.author as Author, at: envelope.time.unixMs };
  }

  #record(change: LogEnvelope, batches: readonly { ops: Op[]; reverse: Op[] }[]): void {
    const begun = this.#begun;
    if (!begun || begun.id !== change.id) throw new Error('A canvas change began elsewhere.');
    this.#begun = undefined;
    const envelope: Envelope = { ...begun, author: change.author };
    const tab = this.tab;
    const parts: Part[] = batches.map((b) => ({
      kind: 'canvas',
      tab,
      ops: loggedOps(b.ops, this.#known),
    }));
    const reverse: Part[] = batches.toReversed().map((b) => ({
      kind: 'canvas',
      tab,
      ops: loggedOps(b.reverse, this.#known),
    }));
    const undo: Change = { ...envelope, id: `${envelope.id}:undo`, parts: reverse };
    this.workbook.record({ ...envelope, parts }, undo, this.workbook.grids?.lastChange());
    this.#reverses.set(envelope.id, shape(undo, tab));
    this.#unfolded = true;
    this.#notify();
  }

  /** A batch of the log for this tab, which the copy applies. */
  #follow(ops: Op[], context: Parameters<Canvas['apply']>[1]) {
    const applied = this.session.follow(ops, context);
    for (const { id, asset } of addedAssets(ops)) this.#known.set(id, asset);
    return applied;
  }

  /** Folds the accepted changes into the tab's record once this paints (CHANGE-LOG-006). */
  #schedule(): void {
    if (this.#cancel || this.#folding || this.#closed) return;
    const fold = () => {
      this.#cancel = undefined;
      void this.fold().catch(() => undefined);
    };
    let after: ReturnType<typeof setTimeout> | undefined;
    const frame = requestAnimationFrame(() => {
      after = setTimeout(fold);
    });
    const late = setTimeout(fold, 100);
    this.#cancel = () => {
      cancelAnimationFrame(frame);
      clearTimeout(after);
      clearTimeout(late);
    };
  }

  /** Writes the canvas, as every accepted change leaves it, into the tab's record. */
  fold = async (): Promise<void> => {
    this.#cancel?.();
    this.#cancel = undefined;
    if (this.#folding) await this.#folding;
    const session = this.#session;
    if (!session || !this.#unfolded || !this.workbook.copy.saved) return;
    this.#unfolded = false;
    const revision = this.workbook.copy.revision;
    this.#folding = canvasContent(this.workbook.session, session.canvas, this.#known)
      .then(({ json, assets }) =>
        this.workbook.session.foldTab(revision, this.tab, json, { assets }),
      )
      .then(
        () => undefined,
        (error: unknown) => {
          this.#unfolded = true;
          throw error;
        },
      )
      .finally(() => {
        this.#folding = undefined;
        this.#notify();
      });
    await this.#folding;
  };

  /** Commits every own change and folds them into the tab's record. */
  flush = async (): Promise<void> => {
    await this.workbook.flush();
    await this.fold();
  };

  /** The page is hidden or closing: what is accepted is folded at once. */
  checkpoint = (): void => {
    void this.flush().catch(() => undefined);
  };

  /**
   * Commits and folds what is left, then lets the session go: the copy applies no more to it.
   * While an own change waits, the copy may take it back and apply it again: the canvas is kept
   * until every own change is accepted.
   */
  close(): Promise<void> {
    this.#closed ??= (async () => {
      this.#cancel?.();
      this.#cancel = undefined;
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
      this.#stop();
      this.#opened?.close();
      this.#session?.dispose();
      this.#session = undefined;
    })();
    return this.#closed;
  }
}
