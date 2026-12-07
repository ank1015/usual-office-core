// A canvas tab's save (CANVAS-IO-001): after paint, at most one write in flight, flushed when
// hidden, left or asked. A failing write is retried with a growing pause and said once; a tab
// deleted elsewhere stops saving.

export type SaveStatus = 'saved' | 'saving' | 'failed';

export type SaverDeps<S> = {
  /** Writes what `snapshot` took. */
  write: (snapshot: S) => Promise<void>;
  /** While the page is hidden or closed: a write that needs no read, or none when it can't. */
  checkpoint?: ((snapshot: S) => Promise<void> | undefined) | undefined;
  status: (status: SaveStatus) => void;
  /** Says a failure to the person, once until a write succeeds again. */
  report: (message: string) => void;
  /** Runs `f` after the next paint; returns a cancel. */
  afterPaint?: ((f: () => void) => () => void) | undefined;
  /** Runs `f` after `ms`; returns a cancel (tests give a fake clock). */
  later?: ((f: () => void, ms: number) => () => void) | undefined;
};

/** The first retry's pause; each failure doubles it, up to `MAX_RETRY_MS`. */
export const FIRST_RETRY_MS = 1000;
export const MAX_RETRY_MS = 30_000;
export const SAVE_FAILED = "This canvas couldn't be saved. It will try again.";

const laterByTimer = (f: () => void, ms: number) => {
  const timer = setTimeout(f, ms);
  return () => clearTimeout(timer);
};

const afterPaintByFrame = (f: () => void) => {
  let after: ReturnType<typeof setTimeout> | undefined;
  // A hidden page paints no frames: the timeout writes anyway.
  const late = setTimeout(f, 100);
  const frame = requestAnimationFrame(() => {
    clearTimeout(late);
    after = setTimeout(f);
  });
  return () => {
    cancelAnimationFrame(frame);
    clearTimeout(after);
    clearTimeout(late);
  };
};

export class CanvasSaver<Source, S> {
  #deps: SaverDeps<S>;
  #snapshot: (source: Source) => S;
  #source: Source | undefined;
  #dirty = false;
  #writing: Promise<void> | undefined;
  #cancel: (() => void) | undefined;
  #failures = 0;
  #reported = false;
  #stopped = false;

  constructor(snapshot: (source: Source) => S, deps: SaverDeps<S>) {
    this.#snapshot = snapshot;
    this.#deps = deps;
  }

  /** What is saved (the open session); `undefined` while none. */
  attach(source: Source | undefined): void {
    this.#source = source;
  }

  get dirty(): boolean {
    return this.#dirty;
  }

  /** How many writes in a row have failed. */
  get failures(): number {
    return this.#failures;
  }

  /** Something changed: a write after paint, or at the retry when writes are failing. */
  changed(): void {
    if (this.#stopped) return;
    this.#dirty = true;
    if (this.#failures === 0) this.#deps.status('saving');
    this.#schedule();
  }

  /** Writes now (after the write in flight); resolves when what was unsaved is written. */
  flush = (): Promise<void> => {
    this.#cancel?.();
    this.#cancel = undefined;
    if (this.#stopped || !this.#dirty || !this.#source) return this.#writing ?? Promise.resolve();
    if (this.#writing) return this.#writing.then(this.flush);
    this.#dirty = false;
    const snapshot = this.#snapshot(this.#source);
    if (this.#failures === 0) this.#deps.status('saving');
    this.#writing = this.#deps
      .write(snapshot)
      .then(
        () => {
          this.#failures = 0;
          this.#reported = false;
          this.#deps.status(this.#dirty ? 'saving' : 'saved');
        },
        () => {
          this.#dirty = true;
          this.#failures += 1;
          this.#deps.status('failed');
          if (!this.#reported && !this.#stopped) {
            this.#reported = true;
            this.#deps.report(SAVE_FAILED);
          }
        },
      )
      .finally(() => {
        this.#writing = undefined;
        if (this.#dirty) this.#schedule();
      });
    return this.#writing;
  };

  /** While the page is hidden or closed: a write that needs no read. */
  closing(): void {
    this.#cancel?.();
    this.#cancel = undefined;
    if (this.#stopped || !this.#dirty || !this.#source) return;
    const done = this.#deps.checkpoint?.(this.#snapshot(this.#source));
    if (!done) {
      void this.flush();
      return;
    }
    this.#dirty = false;
    void done.catch(() => {
      this.#dirty = true;
    });
  }

  /** The tab is gone (deleted elsewhere): nothing is written or retried again. */
  stop(): void {
    this.#stopped = true;
    this.#dirty = false;
    this.#cancel?.();
    this.#cancel = undefined;
  }

  #schedule(): void {
    if (this.#cancel || this.#stopped) return;
    const run = () => {
      this.#cancel = undefined;
      void this.flush();
    };
    if (this.#failures > 0) {
      const pause = Math.min(MAX_RETRY_MS, FIRST_RETRY_MS * 2 ** (this.#failures - 1));
      this.#cancel = (this.#deps.later ?? laterByTimer)(run, pause);
    } else this.#cancel = (this.#deps.afterPaint ?? afterPaintByFrame)(run);
  }
}
