// A slides tab kept by the workbook's log (SLIDES-TAB-001, spec/changes "The log"), through the
// editor's session (decision 0046): each gesture is one batch, committed as a change of the tab's
// slides part, undo and redo too; others' changes are applied as they are accepted; the deck is
// folded into the workbook's content after accepted changes paint and when the page is hidden or
// closed (CHANGE-LOG-006), with a version every VERSION_MS for a backend that keeps versions
// (SLIDES-TAB-002).
import { load, type AssetStore } from '@usual-office/core';
import type { CanvasAsset } from '@usual-office/core/backend';
import type { Change, Part } from '@usual-office/core/book';
import type { Sheets } from '@usual-office/core/sheets';
import type { Deck, Op } from '@usual-office/core/slides';
import { addedAssets } from '@usual-office/core/book';
import { GONE, type OpenedEngine, type Session } from '@usual-office/session';

import { showToast } from '../editor/toast.tsx';
import { foldedAssets } from '../canvas/shell/foldTab.ts';
import { saveStatus, type SaveStatus } from '../canvas/shell/canvasBook.ts';
import { canUndoAdded, undoAdded } from '../workbook/tabOps.ts';
import { VERSION_MS, type Version } from '../workbook/versions.ts';
import { loadDeckFonts } from './deckFonts.ts';
import { disposeDeckImages } from './images.ts';
import { subscribeMeasures } from './measure.ts';
import { changeStarts } from './perf.ts';
import { currentEditor, type EditorInstance } from '../host.tsx';
import { isBuiltIn } from '../extensions/registry.ts';

export type { SaveStatus };

/** How long after a step's last batch a batch with the same key still joins it (README). */
const JOIN_MS = 1500;
/** The most undo steps kept (README). */
const MAX_STEPS = 100;

type Step = { ops: Op[]; key: string | undefined; last: number };

const touches = (change: Change, tab: string) =>
  change.parts.some((p) => p.kind === 'slides' && p.tab === tab);

/** Slides operations as a change carries them: an asset's bytes named by their asset ID, the
 * workbook's store given them first (CHANGE-ASSET-003). `known` learns which asset each one's
 * bytes are. */
function logged(ops: readonly Op[], known: Map<string, string>, assets: AssetStore): Op[] {
  return ops.map((op) => {
    if (op.type !== 'addAsset' || !(op.bytes instanceof Uint8Array)) return op;
    const asset = assets.put(op.bytes);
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

/** Op types that cannot change a shape's text-body AutoFit mode. */
const AUTO_FIT_SAFE_OPS = new Set<Op['type']>([
  'insertText',
  'deleteText',
  'replaceText',
  'insertField',
  'refreshField',
  'changeCase',
  'formatText',
  'formatParagraphs',
  'setPlainText',
  'setLink',
  'addComment',
  'replyComment',
  'editComment',
  'resolveComment',
  'deleteComment',
]);

/** Op types that may add, remove, or re-reference deck assets. */
const ASSET_OPS = new Set<Op['type']>([
  'addAsset',
  'removeAsset',
  'changePicture',
  'pasteFrom',
  'duplicateSlides',
  'duplicateShapes',
  'deleteSlides',
  'deleteShapes',
  'addShape',
  'setBackground',
  'updateSlide',
  'updateLayout',
  'updateMaster',
  'restore',
]);

type RestoreTextEntry = { slide: string; path: number[]; txBody?: unknown };
type RestoreShapeEntry = { slide: string; path: number[]; shape: unknown };
type RestoreSlidePut = { order: string[]; put?: Array<{ id: string } & Record<string, unknown>> };
type RestoreOpLike = {
  type: 'restore';
  slides?: RestoreSlidePut;
  shapes?: RestoreShapeEntry[];
  texts?: RestoreTextEntry[];
  masters?: unknown;
  layouts?: unknown;
  themes?: unknown;
  deck?: unknown;
};

const targetKey = (slide: string, path: readonly number[]) => `${slide}:${path.join('.')}`;

function isRestoreOp(op: Op): op is Op & RestoreOpLike {
  return op.type === 'restore';
}

function hasOtherRestoreKeys(op: RestoreOpLike): boolean {
  return (
    op.masters !== undefined ||
    op.layouts !== undefined ||
    op.themes !== undefined ||
    op.deck !== undefined
  );
}

function sameOrder(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

/**
 * Coalesces two adjacent undo `restore` ops (`newer` executes before `older` on undo, so `older`
 * wins for any shape/text/slide restored by both). Returns `undefined` when they cannot be merged.
 */
function coalesceRestorePair(
  newer: RestoreOpLike,
  older: RestoreOpLike,
): RestoreOpLike | undefined {
  if (hasOtherRestoreKeys(newer) || hasOtherRestoreKeys(older)) return undefined;

  // 1. Pure surgical text restores -> keep earliest `txBody` per (slide, path).
  if (
    newer.texts !== undefined &&
    newer.shapes === undefined &&
    newer.slides === undefined &&
    older.texts !== undefined &&
    older.shapes === undefined &&
    older.slides === undefined
  ) {
    const olderKeys = new Set(older.texts.map((t) => targetKey(t.slide, t.path)));
    const keptNewer = newer.texts.filter((t) => !olderKeys.has(targetKey(t.slide, t.path)));
    return { type: 'restore', texts: [...keptNewer, ...older.texts] };
  }

  // 2. Pure surgical shape restores (or newer text restore subsumed by older shape restore).
  if (
    newer.slides === undefined &&
    older.slides === undefined &&
    older.shapes !== undefined &&
    older.texts === undefined
  ) {
    const olderShapeKeys = new Set(older.shapes.map((s) => targetKey(s.slide, s.path)));
    const keptTexts = newer.texts?.filter((t) => !olderShapeKeys.has(targetKey(t.slide, t.path)));
    const keptShapes = newer.shapes?.filter((s) => !olderShapeKeys.has(targetKey(s.slide, s.path)));
    if (keptTexts && keptTexts.length > 0) return undefined;
    return { type: 'restore', shapes: [...(keptShapes ?? []), ...older.shapes] };
  }

  // 3. Full-slide restores with identical slide order -> keep earliest slide snapshot per slide id.
  if (older.slides !== undefined && older.shapes === undefined && older.texts === undefined) {
    const olderPutIds = new Set((older.slides.put ?? []).map((s) => s.id));
    if (
      newer.slides !== undefined &&
      newer.shapes === undefined &&
      newer.texts === undefined &&
      sameOrder(newer.slides.order, older.slides.order)
    ) {
      const keptPut = (newer.slides.put ?? []).filter((s) => !olderPutIds.has(s.id));
      return {
        type: 'restore',
        slides: {
          order: older.slides.order,
          put: [...keptPut, ...(older.slides.put ?? [])],
        },
      };
    }
    // Newer surgical text/shape restore whose targets are all overwritten by `older.slides.put`.
    if (newer.slides === undefined) {
      const allCovered =
        (newer.texts ?? []).every((t) => olderPutIds.has(t.slide)) &&
        (newer.shapes ?? []).every((s) => olderPutIds.has(s.slide));
      if (allCovered) return older;
    }
  }

  return undefined;
}

/**
 * Joins `reverse` (newer batch's undo) in front of `existing` (older batch's undo), coalescing
 * consecutive surgical `RestoreText` / `RestoreShape` / `Restore` ops targeting the same shape/slide
 * so typing N characters keeps only the earliest prior state.
 */
export function coalesceSlidesUndoOps(reverse: readonly Op[], existing: readonly Op[]): Op[] {
  const out: Op[] = [...reverse];
  for (const op of existing) {
    const prev = out.at(-1);
    if (prev && isRestoreOp(prev) && isRestoreOp(op)) {
      const merged = coalesceRestorePair(prev, op);
      if (merged) {
        out[out.length - 1] = merged as unknown as Op;
        continue;
      }
    }
    out.push(op);
  }
  return out;
}

export class SlidesBook {
  #editor: EditorInstance | undefined;
  /** The editor the deck is shown in: where its dialogs, panes and toasts show. Until it is
   * shown, the one the person works in. */
  get editor(): EditorInstance {
    return this.#editor ?? currentEditor();
  }
  /** The editor showing the deck gives itself. */
  showIn(editor: EditorInstance | undefined): void {
    this.#editor = editor;
  }
  /** The editor's session of the workbook: the host's, never closed here. */
  readonly workbook: Session;
  readonly tab: string;
  #deck: Deck | undefined;
  #opened: OpenedEngine<Deck> | undefined;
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
  #autoFitCache = new Map<string, boolean>();
  #lastAssets: CanvasAsset[] = [];
  #assetsDirty = false;
  /** Viewing mode (SLIDES-EDIT-015): nothing the editor does changes the deck. */
  #viewing = false;
  // The host lets people only view (`WorkbookEditor`'s `mode` other than `edit`).
  #viewOnly = false;
  /** What the tab was, newest first, as the backend keeps them (SLIDES-TAB-002); none for a
   * backend without versions. */
  versions: Version[] = [];
  /** Version history is shown in place of the editor. */
  #history = false;
  #cancel: (() => void) | undefined;
  #folding: Promise<void> | undefined;
  #unfolded = false;
  /** The next fold gives every chunk: the deck was opened from JSON, or a fold failed. */
  #needsFull = false;
  #closed: Promise<void> | undefined;
  #stops: (() => void)[] = [];
  #stopMeasures: () => void;
  /** The grids, opened for linked charts and fields while the deck is (`grids`). */
  #grids: Promise<OpenedEngine<Sheets> | undefined> | undefined;
  #heldGrids: OpenedEngine<Sheets> | undefined;

  private constructor(workbook: Session, tab: string) {
    this.workbook = workbook;
    this.tab = tab;
    this.#stopMeasures = subscribeMeasures(() => {
      this.#deck?.clearMeasureCache();
    });
    this.#stops = [
      workbook.on('followed', (accepted) => {
        if (!accepted.some((a) => touches(a.change as Change, tab))) return;
        this.#unfolded = true;
        this.#changed();
      }),
      workbook.on('dropped', (change, error) => {
        if (!touches(change, tab)) return;
        this.#forget();
        if (error !== GONE) showToast('A workbook change conflicted with this edit.', this.editor);
        this.#changed();
      }),
      workbook.on('reversed', (change) => {
        if (touches(change, tab)) this.#forget();
      }),
      workbook.on('status', (status) => {
        if (status === 'saved') this.#schedule();
        this.#notify();
      }),
    ];
  }

  #stop(): void {
    for (const stop of this.#stops) stop();
    this.#stops = [];
    this.#stopMeasures();
  }

  /** The tab's deck at the session's revision. Undefined when the tab has no content. */
  static async open(workbook: Session, tab: string): Promise<SlidesBook | undefined> {
    await load({ engines: ['slides'] });
    const book = new SlidesBook(workbook, tab);
    try {
      // A deck is what the copy applies changes to: others' are told by `followed`.
      const opened = await workbook.open<Deck>(tab);
      if (!opened) {
        book.#stop();
        return undefined;
      }
      book.#opened = opened;
      book.#deck = opened.engine;
      book.#needsFull = !opened.fromCheckpoint;
      loadDeckFonts(opened.engine);
      book.versions = workbook.keepsVersions ? await workbook.versions(tab).catch(() => []) : [];
      book.#lastAssets = opened.assets;
      for (const { id, asset } of opened.assets) book.#known.set(id, asset);
      if (opened.applied) {
        book.#assetsDirty = true;
        book.#unfolded = true;
        book.#schedule();
      }
      return book;
    } catch (error) {
      book.#stop();
      throw error;
    }
  }

  /** The grids, opened for linked charts and fields (SLIDES-CHART-004, SLIDES-TAB-006) and
   * kept open while the deck is; undefined when the workbook has no sheet tab. */
  async grids(): Promise<Sheets | undefined> {
    const workbook = this.workbook;
    if (this.#closed || workbook.closed) return undefined;
    if (!workbook.workbook.book.value.tabs.some((t) => t.kind === 'sheet')) return undefined;
    // The last sheet tab's removal took the grids out (`Session.without`): opened again.
    if (this.#heldGrids && !workbook.has('sheets')) {
      this.#heldGrids = undefined;
      this.#grids = undefined;
    }
    this.#grids ??= load({ engines: ['sheets'] })
      .then(() => workbook.open<Sheets>('sheets'))
      .then((opened) => (this.#heldGrids = opened))
      .catch(() => undefined);
    const opened = await this.#grids;
    if (!opened) this.#grids = undefined;
    return opened?.engine;
  }

  get deck(): Deck {
    if (!this.#deck) throw new Error('This presentation was closed.');
    return this.#deck;
  }

  get canUndo(): boolean {
    return this.#undo.length > 0 || canUndoAdded(this.workbook, this.tab);
  }

  get canRedo(): boolean {
    return this.#redo.length > 0;
  }

  /** "Saved to this device" once every change this page made is accepted (CHANGE-LOG-007). */
  get status(): SaveStatus {
    return saveStatus(this.workbook);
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
      this.#autoFitCache.clear();
      this.#assetsDirty = true;
    } else {
      let touchedTheme = false;
      let touchedComments = false;
      let touchedAllNotes = false;
      let touchedAutoFit = false;
      for (const op of ops) {
        if (THEME_OPS.has(op.type)) touchedTheme = true;
        if (COMMENT_OPS.has(op.type)) touchedComments = true;
        if (GLOBAL_NOTES_OPS.has(op.type)) touchedAllNotes = true;
        if (!AUTO_FIT_SAFE_OPS.has(op.type)) touchedAutoFit = true;
        if (ASSET_OPS.has(op.type)) this.#assetsDirty = true;
        if ('target' in op && typeof op.target === 'string' && op.target.endsWith(':notes')) {
          const slide = op.target.slice(0, -':notes'.length);
          this.#notesVersions.set(slide, (this.#notesVersions.get(slide) ?? 0) + 1);
        }
      }
      if (touchedTheme) this.themeVersion++;
      if (touchedComments) this.commentsVersion++;
      if (touchedAllNotes) this.#notesGlobalVersion++;
      if (touchedAutoFit) this.#autoFitCache.clear();
    }
    this.#notify();
  }

  /** Whether `id` uses text AutoFit (`shrink` or `resize`), cached across text-only keystrokes. */
  hasAutoFit(id: string): boolean {
    if (id.includes(':')) return false;
    const cached = this.#autoFitCache.get(id);
    if (cached !== undefined) return cached;
    let enabled = false;
    if (this.#deck) {
      try {
        enabled = this.#deck.textFormat(id, 0, 0).body.autofit !== 'none';
      } catch {
        enabled = false;
      }
    }
    this.#autoFitCache.set(id, enabled);
    return enabled;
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
    const parts: Part[] = [
      { kind: 'slides', tab: this.tab, ops: logged(ops, this.#known, this.workbook.assets) },
    ];
    const reverse = this.workbook.edit({ ...this.workbook.envelope(), parts }, { undoable: false });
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
      top.ops = coalesceSlidesUndoOps(reverse, top.ops);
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
    if (!this.#undo.length) void undoAdded(this.workbook, this.tab);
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
    // Version history is a built-in a host may replace (extensions/builtIns.ts).
    if (shown && !isBuiltIn(this.editor, 'usual-office.version-history')) return;
    this.#history = shown;
    this.#notify();
  }

  get viewOnly(): boolean {
    return this.#viewOnly;
  }

  /** Whether the host lets people only view: the deck is Viewing while it does. */
  setViewOnly(viewOnly: boolean): void {
    this.#viewOnly = viewOnly;
    if (viewOnly) this.setViewing(true);
    else this.#notify();
  }

  /** Editing or Viewing, as the mode menu sets it. */
  setViewing(viewing: boolean): void {
    if (!viewing && this.#viewOnly) return;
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
      showToast("This can't be undone.", this.editor);
      this.#notify();
    }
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

  /** Writes the deck, as every accepted change leaves it, into the workbook's content, with a
   * version when the last is VERSION_MS old (SLIDES-TAB-002). */
  fold = async (): Promise<void> => {
    this.#cancel?.();
    this.#cancel = undefined;
    if (this.#folding) await this.#folding;
    const deck = this.#deck;
    const workbook = this.workbook;
    if (!deck || !this.#unfolded || workbook.closed || !workbook.saved) return;
    this.#unfolded = false;
    // The content is read with no wait after the revision: it is the content at it.
    const revision = workbook.revision;
    const full = this.#needsFull;
    const checkpoint = full ? deck.checkpointFull() : deck.checkpointDirty();
    this.#needsFull = false;
    const needVersion =
      workbook.keepsVersions && Date.now() - (this.versions[0]?.at ?? -Infinity) >= VERSION_MS;
    const versionJson = needVersion ? deck.toJson({ assetData: false }) : undefined;
    const assetsDirty = this.#assetsDirty;
    this.#assetsDirty = false;
    const statusBefore = this.status;
    let versionsChanged = false;
    const assetsPromise = assetsDirty
      ? foldedAssets(workbook, deck, this.#known).then((assets) => {
          this.#lastAssets = assets;
          return assets;
        })
      : Promise.resolve(this.#lastAssets);
    this.#folding = assetsPromise
      .then((assets) =>
        workbook.fold(
          [
            {
              of: this.tab,
              checkpoint,
              assets,
              ...(versionJson !== undefined && { version: { json: versionJson, assets } }),
            },
          ],
          revision,
        ),
      )
      .then(
        async (folded) => {
          if (!folded || versionJson === undefined) return;
          this.versions = await workbook.versions(this.tab);
          versionsChanged = true;
        },
        (error: unknown) => {
          this.#unfolded = true;
          this.#needsFull = true;
          if (assetsDirty) this.#assetsDirty = true;
          throw error;
        },
      )
      .finally(() => {
        this.#folding = undefined;
        if (versionsChanged || this.status !== statusBefore) this.#notify();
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

  /** Commits and folds what is left, then lets the deck go. The workbook's session stays open:
   * it is the host's. */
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
      await this.#grids;
      const grids = this.#heldGrids;
      this.#grids = undefined;
      this.#heldGrids = undefined;
      if (grids) {
        grids.close();
        if (!workbook.closed && !workbook.has('sheets')) grids.engine.free();
      }
      this.#opened?.close();
      const deck = this.#deck;
      this.#deck = undefined;
      if (deck) disposeDeckImages(deck);
      // Freed unless something else here still reads it, or the session freed it.
      if (deck && !workbook.closed && !workbook.has(this.tab)) deck.free();
    })();
    return this.#closed;
  }
}
