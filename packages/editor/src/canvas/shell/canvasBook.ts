// A canvas or HTML tab kept by the workbook's log (spec/changes "The log"): each batch the
// session applies is committed as a change of the tab's canvas part (CHANGE-LOG-002), undo and
// redo too; others' changes are applied as they are accepted (CHANGE-LOG-004); the content is
// folded into the tab's record after each accepted change paints and when the page is hidden
// or closed (CHANGE-LOG-006). A link's update in Viewing is shown and not saved
// (CANVAS-LINK-004): the canvas has it, the log does not, until Viewing is left.
import type { AssetEntry, Author, Op } from '@usual-office/core/canvas';
import type { CanvasAsset } from '@usual-office/core/backend';
import type { Change, Part } from '@usual-office/core/book';

import { currentAuthor } from '../../editor/comments/author.ts';
import { showToast } from '../../editor/toast.tsx';
import {
  canvasAssets,
  GONE,
  loggedOps,
  type Envelope,
  type OpenWorkbook,
  type OpenedTab,
} from '@usual-office/session';
import { addedAssets } from '@usual-office/session/indexeddb';
import { readAsset } from '@usual-office/session/indexeddb';
import { ShownUpdates, type ShownBatch } from '@usual-office/session';
import { canvasContext, type Canvas } from '@usual-office/core/canvas';
import { CanvasSession, localAuthor, type LogEnvelope, type SessionOptions } from '../session.ts';

export type SaveStatus = 'saved' | 'saving' | 'failed';

type Context = Parameters<Canvas['apply']>[1];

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
  #needsFull = false;
  #lastAssets: CanvasAsset[] = [];
  #lastMirrorAssets: readonly AssetEntry[] | undefined;
  #assetsDirty = false;
  #closed: Promise<void> | undefined;
  #stop: () => void;
  #unwatch: (() => void) | undefined;
  /** Updates shown in Viewing and not saved, taken back while the copy applies to the canvas. */
  #shown = new ShownUpdates<Op, Context>(
    (ops, context) => this.session.follow(ops, context).reverse,
    // `follow` draws each batch.
    () => undefined,
  );

  private constructor(workbook: OpenWorkbook, tab: string) {
    this.workbook = workbook;
    this.tab = tab;
    this.#stop = workbook.subscribe({
      changed: (applied) => {
        if (applied.some((a) => touches(a.change, tab))) this.#unfolded = true;
      },
      dropped: (change, error) => {
        this.#reverses.delete(change.id);
        if (!touches(change, tab)) return;
        this.#session?.forgetHistory();
        if (error !== GONE)
          showToast('A workbook change conflicted with this edit.', this.#session?.editor);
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
      const opened = await workbook.openCanvas(
        tab,
        (canvas) => {
          book.#session = new CanvasSession(canvas, {
            ...options,
            tab,
            author: localAuthor(currentAuthor()),
            log: {
              begin: () => book.#begin(),
              record: (c, b) => book.#record(c, b),
              show: (ops, reverse, context) => book.#shown.add(ops, reverse, context),
            },
          });
          const session = book.#session;
          // Leaving Viewing keeps what it showed: the next edit is made over it.
          book.#unwatch = session.subscribe(() => {
            if (!session.viewing) book.#commitShown();
          });
          return {
            applyPart: (ops, ctx) => ({
              reverse: book.#follow(ops as Op[], canvasContext(ctx)).reverse,
            }),
            toJsonWithAssets: () => canvas.toJsonWithAssets(),
            checkpointPacked: () => canvas.checkpointPacked(),
          };
        },
        { loading: true },
      );
      if (!opened) {
        book.#stop();
        book.#unwatch?.();
        return undefined;
      }
      book.#opened = opened;
      book.#lastAssets = opened.assets;
      book.#lastMirrorAssets = book.#session?.mirror.assets;
      // The tab's record is behind the log: it is brought up to it once (CHANGE-LOG-006).
      if (opened.applied) {
        book.#assetsDirty = true;
        book.#unfolded = true;
        book.#schedule();
      }
      for (const { id, asset } of opened.assets)
        if (!book.#known.has(id)) book.#known.set(id, asset);
      void book.#fillLoading(opened.assets);
      return book;
    } catch (error) {
      book.#stop();
      book.#unwatch?.();
      throw error;
    }
  }

  /** The videos opened loading get their bytes as they come (CANVAS-MODEL-002). */
  async #fillLoading(assets: readonly CanvasAsset[]): Promise<void> {
    const session = this.#session;
    if (!session) return;
    const loading = new Set(session.canvas.loadingAssets());
    await Promise.all(
      assets
        .filter(({ id }) => loading.has(id))
        .map(async ({ id, asset }) => {
          const bytes = await readAsset(this.workbook.id, asset).catch(() => undefined);
          if (bytes && this.#session === session) session.fillAsset(id, bytes);
        }),
    );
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
    // A batch applied over updates only shown needs them in the log first.
    this.#commitShown();
    const envelope = this.workbook.envelope();
    this.#begun = envelope;
    return { id: envelope.id, author: envelope.author as Author, at: envelope.time.unixMs };
  }

  #record(change: LogEnvelope, batches: readonly { ops: Op[]; reverse: Op[] }[]): void {
    const begun = this.#begun;
    if (!begun || begun.id !== change.id) throw new Error('A canvas change began elsewhere.');
    this.#begun = undefined;
    const envelope: Envelope = { ...begun, author: change.author };
    const undo = this.#commit(envelope, batches);
    this.#reverses.set(envelope.id, shape(undo, this.tab));
    this.#notify();
  }

  /** What is shown and not saved is committed as one change, with no undo step: the canvas is
   * edited, or no longer only viewed. */
  #commitShown(): void {
    const session = this.#session;
    if (!session || !this.#shown.size) return;
    const envelope: Envelope = { ...this.workbook.envelope(), author: session.author };
    // Applied again under the change, as every other page applies it.
    const batches: ShownBatch<Op, Context>[] = this.#shown.take({
      author: session.author,
      at: envelope.time.unixMs,
      change: envelope.id,
    });
    if (!batches.length) return;
    this.#commit(envelope, batches);
    this.#notify();
  }

  /** Commits batches already applied as one change; answers its reverse. */
  #commit(envelope: Envelope, batches: readonly { ops: Op[]; reverse: Op[] }[]): Change {
    const tab = this.tab;
    const parts: Part[] = batches.map((b) => ({
      kind: 'canvas',
      tab,
      ops: loggedOps(b.ops, this.workbook.assets, this.#known),
    }));
    const reverse: Part[] = batches.toReversed().map((b) => ({
      kind: 'canvas',
      tab,
      ops: loggedOps(b.reverse, this.workbook.assets, this.#known),
    }));
    const undo: Change = { ...envelope, id: `${envelope.id}:undo`, parts: reverse };
    this.workbook.record({ ...envelope, parts }, undo, this.workbook.grids?.lastChange());
    this.#unfolded = true;
    return undo;
  }

  /** A batch of the log for this tab, which the copy applies. */
  #follow(ops: Op[], context: Context) {
    // The log is applied to the canvas without what is only shown.
    this.#shown.hold();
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
    const full = this.#needsFull;
    const assetsDirty =
      this.#assetsDirty || this.#shown.size > 0 || session.mirror.assets !== this.#lastMirrorAssets;
    this.#assetsDirty = false;
    // Read without what is only shown: the checkpoint never has it.
    const { delta, assetsPromise } = this.#shown.without(() => ({
      delta: full ? session.canvas.checkpointFull() : session.canvas.checkpointDirty(),
      assetsPromise: assetsDirty
        ? canvasAssets(this.workbook.session, session.canvas, this.#known).then((assets) => {
            this.#lastAssets = assets;
            this.#lastMirrorAssets = session.mirror.assets;
            return assets;
          })
        : Promise.resolve(this.#lastAssets),
    }));
    this.#needsFull = false;
    this.#folding = assetsPromise
      .then((assets) =>
        this.workbook.session.foldTabCheckpoint(revision, this.tab, 'canvas', delta, { assets }),
      )
      .then(
        () => undefined,
        (error: unknown) => {
          this.#unfolded = true;
          this.#needsFull = true;
          if (assetsDirty) this.#assetsDirty = true;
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
      this.#unwatch?.();
      this.#opened?.close();
      // What was only shown goes with the canvas.
      this.#shown.clear();
      this.#session?.dispose();
      this.#session = undefined;
    })();
    return this.#closed;
  }
}
