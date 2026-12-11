import type { Accepted } from '@usual-office/core/backend';
import type { BookOp, Change, Part } from '@usual-office/core/book';
import type { Op, Summary, Sheets } from '@usual-office/core/sheets';
import {
  saveSheetVersion,
  type HistoryEntry,
  type SheetVersion,
} from '@usual-office/session/indexeddb';
import { VERSION_MS } from '@usual-office/session/indexeddb';
import {
  bookOpsForGrids,
  GONE,
  gridSheets,
  type Envelope,
  type LoadedGrids,
  type OpenWorkbook,
} from '@usual-office/session';
import { showToast } from '../editor/toast.tsx';
import { currentAuthor } from '../editor/comments/author.ts';
import { rangeText } from './ribbon/data/region.ts';
import type { EditorInstance } from '../host.tsx';

/**
 * A workbook whose content takes longer than this (ms) to make is large: its changes are
 * folded into its record only after a pause of a few times that, for all the changes made by
 * then (CHANGE-LOG-006). Smaller ones are folded after each change paints.
 */
const LARGE_SNAPSHOT_MS = 100;
const snapshotPause = (ms: number) => Math.min(5000, Math.max(1000, 10 * ms));

/** The grids' operations of a change's parts. */
const sheetsOps = (change: Change) =>
  change.parts.flatMap((p) => (p.kind === 'sheets' ? p.ops : []));
const bookOps = (change: Change) => change.parts.flatMap((p) => (p.kind === 'book' ? p.ops : []));

/** The undo of the sheet editor showing the grids, as the grids tell it. */
export type GridsUndo = {
  /** A tab structure change made outside the editor: its reverse, to undo as one step. */
  tabs(ops: Op[], book: BookOp[]): void;
  /** What the undo steps would put back no longer fits: an own change was dropped. */
  forget(): void;
};

/** The page's grids: every sheet tab's, kept by the workbook's log (spec/changes "The log"). */
export class SheetBook {
  readonly model: Sheets;
  readonly id: string;
  readonly workbook: OpenWorkbook;
  private listeners = new Set<() => void>();
  versions: SheetVersion[];
  history: HistoryEntry[];
  revision = 0;
  private stamp = 0;
  /** How long the last content took to make, in ms. */
  private snapshotMs = 0;
  private cancel: (() => void) | undefined;
  private folding: Promise<void> | undefined;
  /** Whether own changes were accepted that the grids' record does not have yet. */
  private unfolded = false;
  /** Whether the next fold must emit a full binary checkpoint (e.g. after a failed fold). */
  private needsFull = false;
  /** Whether a `replaceWorkbook` op happened since the last version snapshot. */
  private replacedSinceFold = false;
  /** Each own change not yet accepted: its grids' reverse, as the editor's undo keeps it. */
  private reverses = new Map<string, string>();
  undo: GridsUndo | undefined;
  /** The editor the book is shown in, which sets it: where its toasts show. */
  editor: EditorInstance | undefined;
  private stop: () => void;

  constructor(workbook: OpenWorkbook, loaded: LoadedGrids) {
    this.workbook = workbook;
    this.model = loaded.model;
    this.id = loaded.id;
    this.snapshotMs = 0;
    this.needsFull = !loaded.fromBinary;
    this.ids = new Set(this.model.sheets().map((s) => s.id));
    this.versions = loaded.versions;
    this.history = loaded.history;
    this.stop = workbook.subscribe({
      changed: (applied) => this.followed(applied),
      dropped: (change, error) => {
        // A change to a document, canvas or HTML tab is that tab's to show.
        if (!change.parts.some((p) => p.kind === 'sheets' || p.kind === 'book')) return;
        this.undo?.forget();
        if (error !== GONE) showToast('A workbook change conflicted with this edit.', this.editor);
        this.refreshView();
        this.notify();
      },
      reversed: (change, reverse) => {
        const kept = this.reverses.get(change.id);
        const now = JSON.stringify(sheetsOps(reverse));
        if (kept !== undefined && kept !== now) this.undo?.forget();
        this.reverses.set(change.id, now);
      },
      saved: (saved) => {
        if (saved) {
          this.reverses.clear();
          this.unfolded = true;
          this.schedule();
        }
        this.notify();
      },
      failed: () => this.notify(),
      tabs: (reverse) => {
        this.undo?.tabs(sheetsOps(reverse), bookOps(reverse));
        this.refreshView();
        this.notify();
      },
    });
  }
  /** "Saved to this device" once every change this page made is accepted (CHANGE-LOG-007). */
  get status(): string {
    if (this.workbook.failed) return 'Not saved';
    return this.workbook.copy.saved ? 'Saved to this device' : 'Saving…';
  }
  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  };
  version = () => this.stamp;
  private ids: Set<string>;
  currentSheetIds = () => this.ids;
  private refreshView() {
    this.ids = new Set(this.model.sheets().map((s) => s.id));
    this.revision++;
  }
  private notify() {
    this.stamp++;
    for (const fn of this.listeners) fn();
  }
  /** Others' changes were applied to the grids: their history, and the view drawn again. */
  private followed(applied: Accepted[]) {
    const entries = applied
      .toReversed()
      .flatMap((a) =>
        (a.history ?? []).flatMap((h) => (h.tab === 'sheets' ? (h.entries as HistoryEntry[]) : [])),
      );
    if (entries.length) this.history = [...entries, ...this.history].slice(0, 100);
    if (
      applied.some(({ change }) =>
        change.parts.some(
          (p) => p.kind === 'sheets' && p.ops.some((op) => op.type === 'replaceWorkbook'),
        ),
      )
    ) {
      this.replacedSinceFold = true;
    }
    this.refreshView();
    this.notify();
  }
  /** The envelope the editor applies its next operations under. */
  begin = (): Envelope => this.workbook.envelope();
  /**
   * The editor applied `ops` under `change`: they are committed as that change, with the book
   * operations that keep the sheet tabs as the grids' sheets (CHANGE-BOOK-004), or `tabs` for
   * an undo of a tab structure change. Answers the book operations' reverse; refused, throws
   * with the book as it was.
   */
  edit = (
    ops: Op[],
    summary: Summary,
    structure: boolean,
    change: Envelope | undefined,
    reverse: Op[],
    before: string | undefined,
    tabs?: BookOp[],
  ): BookOp[] => {
    const envelope = change ?? this.begin();
    const book = this.workbook.book;
    const derived = tabs ?? (structure ? bookOpsForGrids(book.value, this.model.sheets()) : []);
    const bookReverse = derived.length ? book.apply(derived) : [];
    if (structure || derived.length) {
      try {
        book.checkParts(['sheet'], gridSheets(this.model));
      } catch (error) {
        if (derived.length) book.apply(bookReverse);
        throw error;
      }
      this.refreshView();
    }
    const parts: Part[] = [];
    if (derived.length) parts.push({ kind: 'book', ops: derived });
    if (ops.length) parts.push({ kind: 'sheets', ops });
    if (!parts.length) return bookReverse;
    const reverseParts: Part[] = [];
    if (ops.length) reverseParts.push({ kind: 'sheets', ops: reverse });
    if (derived.length) reverseParts.push({ kind: 'book', ops: bookReverse });
    const entries = this.entries(summary);
    this.workbook.record(
      { ...envelope, parts },
      { ...envelope, id: `${envelope.id}:undo`, parts: reverseParts },
      before,
      entries.length ? { history: [{ tab: 'sheets', entries }] } : undefined,
    );
    this.reverses.set(envelope.id, JSON.stringify(reverse));
    this.unfolded = true;
    if (ops.some((op) => op.type === 'replaceWorkbook')) this.replacedSinceFold = true;
    this.history = [...entries, ...this.history].slice(0, 100);
    this.notify();
    return bookReverse;
  };
  /** Show Changes' entries for an edit's summary. */
  private entries(summary: Summary): HistoryEntry[] {
    const at = Date.now();
    const author = currentAuthor();
    const touched =
      summary.items.length === 1 && summary.touched.length === 1
        ? summary.touched[0]?.range
        : undefined;
    return summary.items.map((item) => ({
      at,
      author,
      sheet: item.sheet,
      action:
        (summary.undo ? 'Undo · ' : '') +
        (item.kind === 'other'
          ? item.text
          : item.count === 1 && item.cells[0]
            ? item.sheetName +
              '!' +
              item.cells[0].address +
              ' · ' +
              (item.cells[0].before.input || '(blank)') +
              ' → ' +
              (item.cells[0].after.input || '(blank)')
            : item.sheetName +
              '!' +
              item.range +
              ' · ' +
              item.count +
              ' cell' +
              (item.count === 1 ? '' : 's') +
              ' changed'),
      ...(item.kind === 'cells'
        ? {
            range: item.range,
            sheetCells: { cells: item.cells, count: item.count, sheetName: item.sheetName },
          }
        : touched && { range: rangeText(touched) }),
    }));
  }
  /** Folds the accepted changes into the grids' record: after this paints, or after a pause
   * when the workbook is large. */
  private schedule() {
    if (this.cancel || this.folding) return;
    const fold = () => {
      this.cancel = undefined;
      void this.fold().catch(() => undefined);
    };
    if (this.snapshotMs > LARGE_SNAPSHOT_MS) {
      const later = setTimeout(fold, snapshotPause(this.snapshotMs));
      this.cancel = () => clearTimeout(later);
      return;
    }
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
  /** Writes the grids, as every accepted change leaves them, into their record (CHANGE-LOG-006). */
  fold = async (): Promise<void> => {
    this.cancel?.();
    this.cancel = undefined;
    if (this.folding) await this.folding;
    if (!this.unfolded || !this.workbook.copy.saved) return;
    this.unfolded = false;
    this.folding = (async () => {
      const revision = this.workbook.copy.revision;
      const started = performance.now();
      const delta = this.needsFull ? this.model.checkpointFull() : this.model.checkpointDirty();
      const assetIds = this.model.assetIds();
      const wasReplaced = this.replacedSinceFold;
      const needsVersion =
        wasReplaced || Date.now() - (this.versions[0]?.at ?? -Infinity) >= VERSION_MS;
      // Compute any 5-minute or replaceWorkbook snapshot BEFORE opening the IDB write tx so
      // WASM serialization never stalls an active IndexedDB transaction callback.
      const versionJson = needsVersion ? this.model.toJson() : undefined;
      this.needsFull = false;
      this.replacedSinceFold = false;
      this.snapshotMs = performance.now() - started;
      let changed = false;
      try {
        const folded = await this.workbook.session.foldGridsCheckpoint(revision, delta, {
          assetIds,
          lastVersionAt: this.versions[0]?.at,
          ...(versionJson !== undefined && { versionJson }),
        });
        if (folded?.versions) {
          this.versions = folded.versions;
          changed = true;
        } else if (folded?.needsVersion) {
          const saved = await saveSheetVersion(this.id, this.workbook.id, this.model.toJson());
          this.versions = saved.versions;
          changed = true;
        }
      } catch (error) {
        this.unfolded = true;
        this.needsFull = true;
        if (wasReplaced) this.replacedSinceFold = true;
        changed = true;
        throw error;
      } finally {
        this.folding = undefined;
        if (changed) this.notify();
      }
    })();
    await this.folding;
  };
  /** Commits every own change and folds them into the grids' record. */
  flush = async (): Promise<void> => {
    await this.workbook.flush();
    await this.fold();
  };
  keepVersion = async () => {
    this.unfolded = true;
    await this.flush();
    const result = await saveSheetVersion(this.id, this.workbook.id, this.model.toJson());
    this.versions = result.versions;
    this.notify();
    return result.kept;
  };
  /** The page is hidden or closing: what is accepted is folded at once. */
  checkpoint = () => {
    void this.flush().catch(() => undefined);
  };
  dispose() {
    this.cancel?.();
    this.cancel = undefined;
    this.stop();
  }
}
