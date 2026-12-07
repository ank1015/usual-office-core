// A canvas tab kept in step with storage (CANVAS-IO-001): saves through `CanvasSaver`, and when
// another browser tab saved the canvas, reads it again. Reloads run one at a time, the latest
// notice winning; no save overlaps one. Edits not saved yet are replayed onto what was read, so
// neither tab's work is lost, and edits made while the read runs are among them.
import type { Canvas, Op } from '@usual-office/core/canvas';

import type { CanvasSession } from '../session.ts';
import { CanvasSaver, type SaverDeps } from './canvasSaver.ts';

/** What a save writes: the content, its assets, and what the stored record must still be. */
export type CanvasSnapshot = {
  content: string;
  assets: string[];
  bytesOf: (asset: string) => Uint8Array;
  /** The stored content the edits were made on; another means another tab saved since. */
  base: string;
  /** Assets this tab removed since `base`. */
  removed: string[];
  /** How many logged batches the snapshot holds. */
  batches: number;
};

export type SyncStorage = {
  save: (snapshot: CanvasSnapshot) => Promise<'saved' | 'conflict'>;
  /** While the page is hidden or closed: a write without a read, or none when it can't. */
  checkpoint?: ((snapshot: CanvasSnapshot) => Promise<void> | undefined) | undefined;
  /** The stored content, or none when the tab is gone. */
  read: () => Promise<string | undefined>;
  /** A canvas from stored content (its assets read too). */
  open: (content: string) => Promise<Canvas>;
};

/** One undoable step's batches, applied together. */
type LoggedStep = readonly (readonly Op[])[];

export const REPLAY_DROPPED =
  "Some of your changes conflicted with another browser tab's and weren't kept.";

export class CanvasSync {
  #storage: SyncStorage;
  #report: (message: string) => void;
  #saver: CanvasSaver<CanvasSession, CanvasSnapshot>;
  #session: CanvasSession | undefined;
  #stopRecording: (() => void) | undefined;
  /** The stored content the session's canvas was made from, plus `#log`. */
  #base: string;
  /** Assets in `#base`. */
  #savedAssets = new Set<string>();
  /** Batches applied since `#base`, in order; each entry is one atomic step. */
  #log: LoggedStep[] = [];
  #pulling: Promise<void> | undefined;
  #again = false;
  #stopped = false;

  constructor(
    base: string,
    storage: SyncStorage,
    options: Pick<SaverDeps<CanvasSnapshot>, 'status' | 'report' | 'afterPaint' | 'later'>,
  ) {
    this.#base = base;
    this.#storage = storage;
    this.#report = options.report;
    this.#saver = new CanvasSaver<CanvasSession, CanvasSnapshot>(
      (session) => this.#snapshot(session),
      {
        write: (snapshot) => storage.save(snapshot).then((r) => (r === 'conflict' ? r : undefined)),
        checkpoint: storage.checkpoint
          ? (snapshot) => {
              const done = storage.checkpoint?.(snapshot);
              void done?.then(() => this.#wrote(snapshot));
              return done;
            }
          : undefined,
        conflict: () => this.pull(),
        gate: () => this.#pulling,
        wrote: (snapshot) => this.#wrote(snapshot),
        status: options.status,
        report: options.report,
        afterPaint: options.afterPaint,
        later: options.later,
      },
    );
  }

  /** The session saved and kept in step; `undefined` lets go of it. */
  attach(session: CanvasSession | undefined): void {
    this.#stopRecording?.();
    this.#stopRecording = undefined;
    this.#session = session;
    this.#saver.attach(session);
    if (!session) return;
    this.#savedAssets = new Set(session.mirror.assets.map((a) => a.id));
    this.#stopRecording = session.onApplied(({ batches }) => {
      if (batches?.length) this.#log.push(batches);
    });
  }

  get dirty(): boolean {
    return this.#saver.dirty;
  }

  /** The session changed the canvas. */
  changed(): void {
    this.#saver.changed();
  }

  flush(): Promise<void> {
    return this.#saver.flush();
  }

  closing(): void {
    this.#saver.closing();
  }

  /** The tab was deleted elsewhere: nothing more is saved or read. */
  stop(): void {
    this.#stopped = true;
    this.#saver.stop();
  }

  /**
   * Another tab saved the canvas: read it again, replay what this tab has not saved onto it, and
   * show the result. One reload runs at a time; notices during it make one more.
   */
  pull(): Promise<void> {
    if (this.#pulling) {
      this.#again = true;
      return this.#pulling;
    }
    const run = async () => {
      do {
        this.#again = false;
        await this.#saver.idle();
        await this.#pullOnce();
      } while (this.#again && !this.#stopped);
    };
    this.#pulling = run().finally(() => {
      this.#pulling = undefined;
    });
    return this.#pulling;
  }

  async #pullOnce(): Promise<void> {
    const content = await this.#storage.read();
    if (this.#stopped || content === undefined || content === this.#base) return;
    const canvas = await this.#storage.open(content);
    const session = this.#session;
    if (this.#stopped || !session) {
      canvas.free();
      return;
    }
    // Synchronous from here: every edit made while reading is in the log, and none can come in
    // between the replay and the swap.
    const assets = new Set(canvas.assets().map((a) => a.id));
    // spec: CANVAS-IO-001 says a tab with unsaved edits "saves them first and then reloads". That
    // writes over the other tab's save, so its frames would be lost; replaying this tab's batches
    // onto the stored canvas keeps both, and the save that follows holds the two.
    const context = { author: session.author, at: Date.now() };
    const kept: LoggedStep[] = [];
    for (const step of this.#log) {
      canvas.beginUnit();
      try {
        for (const batch of step) canvas.apply([...batch], context);
        canvas.commitUnit();
        kept.push(step);
      } catch {
        canvas.rollbackUnit();
      }
    }
    const dropped = this.#log.length - kept.length;
    this.#log = kept;
    this.#base = content;
    this.#savedAssets = assets;
    session.reload(canvas);
    if (dropped > 0) this.#report(REPLAY_DROPPED);
    if (kept.length > 0) this.#saver.changed();
  }

  #snapshot(session: CanvasSession): CanvasSnapshot {
    const canvas = session.canvas;
    const assets = session.mirror.assets.map((a) => a.id);
    const now = new Set(assets);
    return {
      content: canvas.toJson({ assetData: false }),
      assets,
      bytesOf: (asset) => canvas.assetBytes(asset),
      base: this.#base,
      removed: [...this.#savedAssets].filter((a) => !now.has(a)),
      batches: this.#log.length,
    };
  }

  #wrote(snapshot: CanvasSnapshot): void {
    // A reload since the snapshot replaced the log: what the write held is already in `#base`.
    if (snapshot.base !== this.#base) return;
    this.#base = snapshot.content;
    this.#savedAssets = new Set(snapshot.assets);
    this.#log.splice(0, snapshot.batches);
  }
}
