// A slides tab kept by the workbook's log (SLIDES-TAB-001, spec/changes "The log"): each gesture
// is one batch, committed as a change of the tab's slides part, undo and redo too; others'
// changes are applied as they are accepted; the deck is folded into the tab's record after
// accepted changes paint and when the page is hidden or closed (CHANGE-LOG-006).
import { addAsset } from '@usual-office/core';
import type { Change, Part } from '@usual-office/core/book';
import type { Deck, Op } from '@usual-office/core/slides';

import { showToast } from '../editor/toast.tsx';
import { canUndoAdded, undoAdded } from '../store/addedTab.ts';
import type { SheetVersion } from '../storage.ts';
import { loadDeckFonts } from './deckFonts.ts';
import { changeStarts } from './perf.ts';
import { GONE, slidesAssets, type OpenWorkbook, type OpenedTab } from '../store/workbook.ts';
import { addedAssets, slidesEngine, VERSION_MS } from '../store/local.ts';

export type SaveStatus = 'saved' | 'saving' | 'failed';

/** How long after a step's last batch a batch with the same key still joins it (README). */
const JOIN_MS = 1500;
/** The most undo steps kept (README). */
const MAX_STEPS = 100;

type Step = { ops: Op[]; key: string | undefined; last: number };

const touches = (change: Change, tab: string) =>
  change.parts.some((p) => p.kind === 'slides' && p.tab === tab);

/** Slides operations as a change carries them: an asset's bytes named by their asset ID, the
 * page given them first (CHANGE-ASSET-003). `known` learns which asset each one's bytes are. */
function logged(ops: readonly Op[], known: Map<string, string>): Op[] {
  return ops.map((op) => {
    if (op.type !== 'addAsset' || !(op.bytes instanceof Uint8Array)) return op;
    const asset = addAsset(op.bytes);
    known.set(op.id, asset);
    return { ...op, bytes: { asset } };
  });
}

/** Op types that can change themes, masters, layouts, or slide-wide design. */
const THEME_OPS = new Set<Op['type']>([
  'addMaster',
  'updateMaster',
  'deleteMaster',
  'addLayout',
  'updateLayout',
  'moveLayout',
  'deleteLayout',
  'setBackground',
  'setHeaderFooter',
  'setSlideSize',
  'restore',
]);

/** Op types that can change comment threads or slide open-comment counts. */
const COMMENT_OPS = new Set<Op['type']>([
  'addComment',
  'replyComment',
  'editComment',
  'resolveComment',
  'deleteComment',
  'deleteSlides',
  'duplicateSlides',
  'pasteFrom',
  'restore',
]);

/** Op types that can replace/copy/remove whole slides (and thus their notes). */
const GLOBAL_NOTES_OPS = new Set<Op['type']>([
  'deleteSlides',
  'duplicateSlides',
  'pasteFrom',
  'restore',
]);

export class SlidesBook {
  readonly workbook: OpenWorkbook;
  readonly tab: string;
  #deck: Deck | undefined;
  #opened: OpenedTab<Deck> | undefined;
  #known = new Map<string, string>();
  #undo: Step[] = [];
  #redo: Step[] = [];
  #listeners = new Set<() => void>();
  /** Bumped on every change to the deck, for what draws it. */
  version = 0;
  /** Bumped only when themes, masters, layouts, or slide-wide design change. */
  themeVersion = 0;
  /** Bumped only when comments (or slide removals/duplications) change. */
  commentsVersion = 0;
  #notesGlobalVersion = 0;
  #notesVersions = new Map<string, number>();
  #openCommentsCache: { version: number; counts: Map<string, number> } | undefined;
  /** Viewing mode (SLIDES-EDIT-015): nothing the editor does changes the deck. */
  #viewing = false;
  /** What the tab was, newest first, as its record keeps them (SLIDES-TAB-002). */
  versions: SheetVersion[] = [];
  /** Version history is shown in place of the editor. */
  #history = false;
  #cancel: (() => void) | undefined;
  #folding: Promise<void> | undefined;
  #unfolded = false;
  #needsFull = false;
  #closed: Promise<void> | undefined;
  #stop: () => void;

  private constructor(workbook: OpenWorkbook, tab: string) {
    this.workbook = workbook;
    this.tab = tab;
    this.#stop = workbook.subscribe({
      changed: (applied) => {
        if (!applied.some((a) => touches(a.change, tab))) return;
        this.#unfolded = true;
        this.#changed();
      },
      dropped: (change, error) => {
        if (!touches(change, tab)) return;
        this.#forget();
        if (error !== GONE) showToast('A workbook change conflicted with this edit.');
        this.#changed();
      },
      reversed: (change) => {
        if (touches(change, tab)) this.#forget();
      },
      saved: (saved) => {
        if (saved) this.#schedule();
        this.#notify();
      },
      failed: () => this.#notify(),
    });
  }

  /** The tab's deck at the copy's revision. Undefined when the tab has no content. */
  static async open(workbook: OpenWorkbook, tab: string): Promise<SlidesBook | undefined> {
    const book = new SlidesBook(workbook, tab);
    try {
      const opened = await workbook.openSlides(tab, (deck) => {
        book.#deck = deck;
        return slidesEngine(deck);
      });
      if (!opened) {
        book.#stop();
        return undefined;
      }
      book.#opened = opened;
      if (book.#deck) loadDeckFonts(book.#deck);
      // Versions were read in the same IDB transaction as the checkpoint (no extra read!).
      book.versions = opened.versions;
      for (const { id, asset } of opened.assets) book.#known.set(id, asset);
      if (opened.applied) {
        book.#unfolded = true;
        book.#schedule();
      }
      return book;
    } catch (error) {
      book.#stop();
      throw error;
    }
  }

  get deck(): Deck {
    if (!this.#deck) throw new Error('This presentation was closed.');
    return this.#deck;
  }

  get canUndo(): boolean {
    return this.#undo.length > 0 || canUndoAdded(this.tab);
  }

  get canRedo(): boolean {
    return this.#redo.length > 0;
  }

  /** "Saved to this device" once every change this page made is accepted (CHANGE-LOG-007). */
  get status(): SaveStatus {
    if (this.workbook.failed) return 'failed';
    return this.workbook.copy.saved ? 'saved' : 'saving';
  }

  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  #notify(): void {
    for (const listener of this.#listeners) listener();
  }

  #changed(ops?: readonly Op[]): void {
    changeStarts();
    this.version++;
    if (!ops) {
      // Remote change or conflict drop: conservatively bump granular versions.
      this.themeVersion++;
      this.commentsVersion++;
      this.#notesGlobalVersion++;
    } else {
      let touchedTheme = false;
      let touchedComments = false;
      let touchedAllNotes = false;
      for (const op of ops) {
        if (THEME_OPS.has(op.type)) touchedTheme = true;
        if (COMMENT_OPS.has(op.type)) touchedComments = true;
        if (GLOBAL_NOTES_OPS.has(op.type)) touchedAllNotes = true;
        if ('target' in op && typeof op.target === 'string' && op.target.endsWith(':notes')) {
          const slide = op.target.slice(0, -':notes'.length);
          this.#notesVersions.set(slide, (this.#notesVersions.get(slide) ?? 0) + 1);
        }
      }
      if (touchedTheme) this.themeVersion++;
      if (touchedComments) this.commentsVersion++;
      if (touchedAllNotes) this.#notesGlobalVersion++;
    }
    this.#notify();
  }

  /** Monotonic revision for a slide's speaker notes: unchanged when editing slide shapes. */
  notesVersion(slide: string): number {
    return this.#notesGlobalVersion + (this.#notesVersions.get(slide) ?? 0);
  }

  /** Open (unresolved) comment count for a slide, cached across renders per `commentsVersion`. */
  openCommentCount(slide: string): number {
    if (this.#openCommentsCache?.version !== this.commentsVersion) {
      const counts = new Map<string, number>();
      if (this.#deck) {
        try {
          for (const thread of this.#deck.comments()) {
            if (!thread.resolved) counts.set(thread.slide, (counts.get(thread.slide) ?? 0) + 1);
          }
        } catch {
          // Deck unavailable.
        }
      }
      this.#openCommentsCache = { version: this.commentsVersion, counts };
    }
    return this.#openCommentsCache.counts.get(slide) ?? 0;
  }

  #forget(): void {
    this.#undo = [];
    this.#redo = [];
  }

  /** Applies one batch as one change of the log; answers its reverse. Refused, throws and
   * nothing changes. */
  #commit(ops: Op[]): Op[] {
    const parts: Part[] = [{ kind: 'slides', tab: this.tab, ops: logged(ops, this.#known) }];
    const reverse = this.workbook.edit(parts);
    for (const part of parts)
      if (part.kind === 'slides')
        for (const { id, asset } of addedAssets(part.ops)) this.#known.set(id, asset);
    this.#unfolded = true;
    this.#changed(ops);
    return reverse.parts.flatMap((p) => (p.kind === 'slides' && p.tab === this.tab ? p.ops : []));
  }

  /**
   * One gesture's batch (README "Undo"): applied and committed, its reverse an undo step. A
   * batch with the same `key` as the step on top, within 1,500 ms, joins it.
   */
  apply(ops: Op[], key?: string): Op[] {
    if (!ops.length || this.#viewing) return [];
    const reverse = this.#commit(ops);
    const now = Date.now();
    const top = this.#undo.at(-1);
    if (top && key !== undefined && top.key === key && now - top.last < JOIN_MS) {
      top.ops = [...reverse, ...top.ops];
      top.last = now;
    } else {
      this.#undo.push({ ops: reverse, key, last: now });
      if (this.#undo.length > MAX_STEPS) this.#undo.shift();
    }
    this.#redo = [];
    return reverse;
  }

  /** A batch that is no undo step of its own: a linked chart following its data
   * (SLIDES-CHART-004). */
  follow(ops: Op[]): void {
    if (ops.length) this.#commit(ops);
  }

  /** Ends joining: the next batch starts a step of its own. */
  seal(): void {
    const top = this.#undo.at(-1);
    if (top) top.key = undefined;
  }

  undo(): void {
    if (!this.#undo.length) void undoAdded(this.tab);
    else this.#travel(this.#undo, this.#redo);
  }

  redo(): void {
    this.#travel(this.#redo, this.#undo);
  }

  get viewing(): boolean {
    return this.#viewing;
  }

  get history(): boolean {
    return this.#history;
  }

  /** Shows version history in place of the editor, or the editor again. */
  setHistory(shown: boolean): void {
    if (shown === this.#history) return;
    this.#history = shown;
    this.#notify();
  }

  /** Editing or Viewing, as the mode menu sets it. */
  setViewing(viewing: boolean): void {
    if (viewing === this.#viewing) return;
    this.#viewing = viewing;
    this.#notify();
  }

  #travel(from: Step[], to: Step[]): void {
    if (this.#viewing) return;
    const step = from.pop();
    if (!step) return;
    try {
      to.push({ ops: this.#commit(step.ops), key: undefined, last: 0 });
    } catch {
      // What it would put back no longer fits the deck: the history is of no more use.
      this.#forget();
      showToast("This can't be undone.");
      this.#notify();
    }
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

  /** Writes the deck, as every accepted change leaves it, into the tab's record. */
  fold = async (): Promise<void> => {
    this.#cancel?.();
    this.#cancel = undefined;
    if (this.#folding) await this.#folding;
    const deck = this.#deck;
    if (!deck || !this.#unfolded || !this.workbook.copy.saved) return;
    this.#unfolded = false;
    const revision = this.workbook.copy.revision;
    const full = this.#needsFull;
    const delta = full ? deck.checkpointFull() : deck.checkpointDirty();
    this.#needsFull = false;
    const needVersion = Date.now() - (this.versions[0]?.at ?? -Infinity) >= VERSION_MS;
    const versionContent = needVersion ? deck.toJson({ assetData: false }) : undefined;
    const statusBefore = this.status;
    let versionsChanged = false;
    this.#folding = slidesAssets(this.workbook.session, deck, this.#known)
      .then((assets) =>
        this.workbook.session.foldTabCheckpoint(revision, this.tab, 'slides', delta, {
          assets,
          ...(versionContent !== undefined && {
            versionSnapshot: { content: versionContent, assets },
          }),
        }),
      )
      .then(
        (folded) => {
          if (folded.versions) {
            this.versions = folded.versions;
            versionsChanged = true;
          }
        },
        (error: unknown) => {
          this.#unfolded = true;
          this.#needsFull = true;
          throw error;
        },
      )
      .finally(() => {
        this.#folding = undefined;
        if (versionsChanged || this.status !== statusBefore) this.#notify();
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

  /** Commits and folds what is left, then lets the deck go. */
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
      this.#deck?.free();
      this.#deck = undefined;
    })();
    return this.#closed;
  }
}
