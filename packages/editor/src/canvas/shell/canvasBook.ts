// A canvas or HTML tab kept by the workbook's log (spec/changes "The log"), through the editor's
// session (decision 0046): each batch the canvas session applies is committed as a change of the
// tab's canvas part (CHANGE-LOG-002), undo and redo too; others' changes are applied as they are
// accepted (CHANGE-LOG-004); the content is folded into the workbook's content after each
// accepted change paints and when the page is hidden or closed (CHANGE-LOG-006). A link's update
// in Viewing is shown and not saved (CANVAS-LINK-004): the canvas has it, the log does not,
// until Viewing is left.
import { load } from '@usual-office/core';
import type { CanvasAsset } from '@usual-office/core/backend';
import type { CanvasEngine, Change, Part, WorkbookEngine } from '@usual-office/core/book';
import {
  canvasContext,
  type AssetEntry,
  type Author,
  type Canvas,
  type Op,
} from '@usual-office/core/canvas';
import {
  GONE,
  loggedOps,
  ShownUpdates,
  addedAssets,
  type OpenedEngine,
  type Session,
  type ShownBatch,
} from '@usual-office/session';

import { currentAuthor } from '../../editor/comments/author.ts';
import { showToast } from '../../editor/toast.tsx';
import { canUndoAdded, undoAdded } from '../../workbook/tabOps.ts';
import { CanvasSession, localAuthor, type LogEnvelope, type SessionOptions } from '../session.ts';
import { foldedAssets } from './foldTab.ts';

export type SaveStatus = 'saved' | 'saving' | 'failed';

type Context = Parameters<Canvas['apply']>[1];
type Envelope = Omit<Change, 'parts'>;

/** A change's reverse as the undo compares it: an asset's bytes, given or named, count alike. */
const shape = (change: Change, tab: string) =>
  JSON.stringify(
    change.parts.flatMap((p) => (p.kind === 'canvas' && p.tab === tab ? p.ops : [])),
    (key, value: unknown) => (key === 'bytes' ? 0 : value),
  );

const touches = (change: Change, tab: string) =>
  change.parts.some((p) => p.kind === 'canvas' && p.tab === tab);

/** How long the tab waits for a read of it (a link's value, an export) to let it go. */
const WAIT_MS = 50;
const WAIT_TRIES = 100;

/** The save state a workbook's session shows (CHANGE-LOG-007). */
export function saveStatus(workbook: Session): SaveStatus {
  const status = workbook.status;
  if (status === 'offline' || status === 'behind') return 'failed';
  return workbook.saved ? 'saved' : 'saving';
}

export class CanvasBook {
  /** The editor's session of the workbook: the host's, never closed here. */
  readonly workbook: Session;
  readonly tab: string;
  #session: CanvasSession | undefined;
  #opened: OpenedEngine<Canvas> | undefined;
  /** Each asset's bytes' ID in the asset store, by its ID in the canvas (CHANGE-ASSET-003). */
  #known = new Map<string, string>();
  #begun: Envelope | undefined;
  /** Each own change not yet accepted: its reverse, as the session's undo keeps it. */
  #reverses = new Map<string, string>();
  #listeners = new Set<() => void>();
  #cancel: (() => void) | undefined;
  #folding: Promise<void> | undefined;
  #unfolded = false;
  /** The next fold gives every chunk: the canvas was opened from JSON, or a fold failed. */
  #needsFull = false;
  #lastAssets: CanvasAsset[] = [];
  #lastMirrorAssets: readonly AssetEntry[] | undefined;
  #assetsDirty = false;
  #closed: Promise<void> | undefined;
  /** The workbook's session freed the canvas (it closed). */
  #freed = false;
  #stops: (() => void)[] = [];
  #unwatch: (() => void) | undefined;
  /** Updates shown in Viewing and not saved, taken back while the copy applies to the canvas. */
  #shown = new ShownUpdates<Op, Context>(
    (ops, context) => this.session.follow(ops, context).reverse,
    // `follow` draws each batch.
    () => undefined,
  );

  private constructor(workbook: Session, tab: string) {
    this.workbook = workbook;
    this.tab = tab;
    this.#stops = [
      workbook.on('followed', (accepted) => {
        if (accepted.some((a) => touches(a.change as Change, tab))) this.#unfolded = true;
      }),
      workbook.on('dropped', (change, error) => {
        this.#reverses.delete(change.id);
        if (!touches(change, tab)) return;
        this.#session?.forgetHistory();
        if (error !== GONE)
          showToast('A workbook change conflicted with this edit.', this.#session?.editor);
        this.#notify();
      }),
      workbook.on('reversed', (change, reverse) => {
        const kept = this.#reverses.get(change.id);
        if (kept === undefined) return;
        const now = shape(reverse, tab);
        if (kept !== now) this.#session?.forgetHistory();
        this.#reverses.set(change.id, now);
      }),
      workbook.on('status', (status) => {
        if (status === 'saved') {
          this.#reverses.clear();
          this.#schedule();
        }
        this.#notify();
      }),
    ];
  }

  /** The tab's canvas at the session's revision, in a canvas session that commits its changes.
   * Undefined when the tab has no content. */
  static async open(
    workbook: Session,
    tab: string,
    options: Omit<SessionOptions, 'author' | 'log' | 'tab' | 'added'> = {},
  ): Promise<CanvasBook | undefined> {
    await load({ engines: ['canvas'] });
    const book = new CanvasBook(workbook, tab);
    try {
      let opened: OpenedEngine<Canvas> | undefined;
      for (let tries = 0; ; tries++) {
        opened = await workbook.open<Canvas>(tab, {
          wrap: (canvas) => book.#attach(canvas, options),
        });
        if (!opened || book.#session) break;
        // Open here already without an editor (a read of the tab): its changes would not reach
        // this canvas session. Wait for the read to let it go.
        opened.close();
        opened = undefined;
        if (tries >= WAIT_TRIES) throw new Error('This tab is busy. Try again in a moment.');
        await new Promise((resolve) => setTimeout(resolve, WAIT_MS));
      }
      if (!opened) {
        book.#stop();
        return undefined;
      }
      book.#opened = opened;
      book.#needsFull = !opened.fromCheckpoint;
      book.#lastAssets = opened.assets;
      book.#lastMirrorAssets = book.#session?.mirror.assets;
      for (const { id, asset } of opened.assets)
        if (!book.#known.has(id)) book.#known.set(id, asset);
      // The workbook's content is behind the log: it is brought up to it once (CHANGE-LOG-006).
      if (opened.applied) {
        book.#assetsDirty = true;
        book.#unfolded = true;
        book.#schedule();
      }
      void book.#fillLoading(opened.assets);
      return book;
    } catch (error) {
      book.#stop();
      book.#session?.dispose();
      book.#session = undefined;
      throw error;
    }
  }

  /** The canvas session over the canvas, and what the workbook's copy applies changes to. */
  #attach(
    canvas: Canvas,
    options: Omit<SessionOptions, 'author' | 'log'>,
  ): WorkbookEngine & CanvasEngine {
    const workbook = this.workbook;
    const tab = this.tab;
    const session = new CanvasSession(canvas, {
      ...options,
      tab,
      author: localAuthor(currentAuthor()),
      added: {
        canUndo: () => canUndoAdded(workbook, tab),
        undo: () => undoAdded(workbook, tab),
      },
      log: {
        begin: () => this.#begin(),
        record: (c, b) => this.#record(c, b),
        show: (ops, reverse, context) => this.#shown.add(ops, reverse, context),
      },
    });
    this.#session = session;
    // Leaving Viewing keeps what it showed: the next edit is made over it.
    this.#unwatch = session.subscribe(() => {
      if (!session.viewing) this.#commitShown();
    });
    return {
      kind: 'canvas',
      applyPart: (ops, ctx) => {
        // Let go by its editor while something else still reads it: applied as it is.
        if (this.#session !== session) return canvas.applyPart(ops as Op[], ctx);
        return { reverse: this.#follow(ops as Op[], canvasContext(ctx)).reverse };
      },
      // Read without what is only shown: the workbook's content never has it.
      toJson: () => this.#shown.without(() => session.canvas.toJson({ assetData: false })),
      toJsonWithAssets: () => this.#shown.without(() => session.canvas.toJsonWithAssets()),
      checkpointPacked: () => this.#shown.without(() => session.canvas.checkpointPacked()),
      linkValue: (part, at) => session.canvas.linkValue(part, at),
      // The workbook's session frees what it has mounted when it closes.
      free: () => {
        this.#freed = true;
        canvas.free();
      },
    };
  }

  /** The videos opened loading get their bytes as they come (CANVAS-MODEL-002). */
  async #fillLoading(assets: readonly CanvasAsset[]): Promise<void> {
    const session = this.#session;
    if (!session) return;
    const loading = new Set(session.canvas.loadingAssets());
    if (!loading.size) return;
    await Promise.all(
      assets
        .filter(({ id }) => loading.has(id))
        .map(async ({ id, asset }) => {
          const bytes = await this.workbook.readAsset(asset).catch(() => undefined);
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
    return saveStatus(this.workbook);
  }

  subscribe(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  #notify(): void {
    for (const listener of this.#listeners) listener();
  }

  #stop(): void {
    for (const stop of this.#stops) stop();
    this.#stops = [];
    this.#unwatch?.();
    this.#unwatch = undefined;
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
    const assets = this.workbook.assets;
    const parts: Part[] = batches.map((b) => ({
      kind: 'canvas',
      tab,
      ops: loggedOps(b.ops, assets, this.#known),
    }));
    const reverse: Part[] = batches.toReversed().map((b) => ({
      kind: 'canvas',
      tab,
      ops: loggedOps(b.reverse, assets, this.#known),
    }));
    const undo: Change = { ...envelope, id: `${envelope.id}:undo`, parts: reverse };
    const grids = this.workbook.workbook.engine('sheets');
    this.workbook.record({ ...envelope, parts }, undo, grids?.lastChange?.());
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

  /** Folds the accepted changes into the workbook's content once this paints (CHANGE-LOG-006). */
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

  /** Writes the canvas, as every accepted change leaves it, into the workbook's content. */
  fold = async (): Promise<void> => {
    this.#cancel?.();
    this.#cancel = undefined;
    if (this.#folding) await this.#folding;
    const session = this.#session;
    const workbook = this.workbook;
    if (!session || !this.#unfolded || workbook.closed || !workbook.saved) return;
    this.#unfolded = false;
    // The content is read with no wait after the revision: it is the content at it.
    const revision = workbook.revision;
    const full = this.#needsFull;
    const assetsDirty =
      this.#assetsDirty || this.#shown.size > 0 || session.mirror.assets !== this.#lastMirrorAssets;
    this.#assetsDirty = false;
    // Read without what is only shown: the checkpoint never has it.
    const { checkpoint, assetsPromise } = this.#shown.without(() => ({
      checkpoint: full ? session.canvas.checkpointFull() : session.canvas.checkpointDirty(),
      assetsPromise: assetsDirty
        ? foldedAssets(workbook, session.canvas, this.#known).then((assets) => {
            this.#lastAssets = assets;
            this.#lastMirrorAssets = session.mirror.assets;
            return assets;
          })
        : Promise.resolve(this.#lastAssets),
    }));
    this.#needsFull = false;
    this.#folding = assetsPromise
      .then((assets) => workbook.fold([{ of: this.tab, checkpoint, assets }], revision))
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

  /** Commits every own change and folds them into the workbook's content. */
  flush = async (): Promise<void> => {
    await this.workbook.flush();
    await this.fold();
  };

  /** The page is hidden or closing: what is accepted is folded at once. */
  checkpoint = (): void => {
    void this.flush().catch(() => undefined);
  };

  /**
   * Commits and folds what is left, then lets the canvas go: the copy applies no more to it.
   * While an own change waits, the copy may take it back and apply it again: the canvas is kept
   * until every own change is accepted. The workbook's session stays open: it is the host's.
   */
  close(): Promise<void> {
    this.#closed ??= (async () => {
      this.#cancel?.();
      this.#cancel = undefined;
      const workbook = this.workbook;
      // A session closed first folded and freed its engines itself.
      if (!workbook.closed) {
        await workbook.flush().catch(() => undefined);
        if (!workbook.saved && workbook.status !== 'offline' && workbook.status !== 'behind')
          await new Promise<void>((resolve) => {
            const stop = workbook.on('status', (status) => {
              if (status === 'saving') return;
              stop();
              resolve();
            });
          });
        if (!workbook.closed) await this.fold().catch(() => undefined);
      }
      this.#stop();
      this.#opened?.close();
      // Something else here still reads the canvas (a link's value): it keeps it.
      const kept = this.#freed || workbook.closed || workbook.has(this.tab);
      // What was only shown goes with the canvas.
      if (!kept) this.#shown.clear();
      this.#session?.dispose({ keepCanvas: kept });
      this.#session = undefined;
    })();
    return this.#closed;
  }
}
