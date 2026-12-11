import type { Accepted } from '@usual-office/core/backend';
import {
  bookOpsForGrids,
  gridSheets,
  type BookOp,
  type Change,
  type Part,
} from '@usual-office/core/book';
import type { Op, Summary, Sheets } from '@usual-office/core/sheets';
import { GONE, type OpenedEngine, type Session } from '@usual-office/session';
import type { HistoryEntry } from '../workbook/history.ts';
import { onTabsChanged } from '../workbook/tabOps.ts';
import { VERSION_MS, type Version } from '../workbook/versions.ts';
import { showToast } from '../editor/toast.tsx';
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

/** A change's envelope: what the sheet editor applies its operations under. */
export type Envelope = ReturnType<Session['envelope']>;

/** The editor's grids: every sheet tab's, opened from its session (decision 0046). */
export class SheetBook {
  readonly model: Sheets;
  /** The grids' content as the backend names it. */
  readonly id = 'sheets';
  readonly session: Session;
  private readonly opened: OpenedEngine<Sheets>;
  private listeners = new Set<() => void>();
  versions: Version[];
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
  /** The change this book is recording: its own, already shown. */
  private recording: string | undefined;

  /** The grids at the session's revision; undefined when the workbook has none. */
  static async open(session: Session): Promise<SheetBook | undefined> {
    const opened = await session.open<Sheets>('sheets');
    if (!opened) return undefined;
    const versions = await session.versions('sheets').catch(() => []);
    return new SheetBook(session, opened, versions);
  }

  constructor(session: Session, opened: OpenedEngine<Sheets>, versions: Version[]) {
    this.session = session;
    this.opened = opened;
    this.model = opened.engine;
    this.snapshotMs = 0;
    this.needsFull = !opened.fromCheckpoint;
    this.unfolded = opened.applied > 0;
    this.ids = new Set(this.model.sheets().map((s) => s.id));
    this.versions = versions;
    // Newest first: the changes applied after the content, then what the content kept.
    this.history = [
      ...(opened.entries as HistoryEntry[]).toReversed(),
      ...(opened.history as HistoryEntry[]),
    ].slice(0, 100);
    const stops = [
      session.on('followed', (applied) => this.followed(applied)),
      // An own change to the grids this book did not make (an extension's, the host's
      // `session.edit`) is shown as another's is. Tab structure changes come through `tabs`.
      session.on('change', ({ change, own, history }) => {
        if (!own || change.id === this.recording) return;
        if (!change.parts.some((p) => p.kind === 'sheets')) return;
        if (change.parts.some((p) => p.kind === 'book')) return;
        this.undo?.forget();
        this.followed([{ change, revision: session.revision, ...(history && { history }) }]);
      }),
      session.on('dropped', (change, error) => {
        // A change to a document, canvas or HTML tab is that tab's to show.
        if (!change.parts.some((p) => p.kind === 'sheets' || p.kind === 'book')) return;
        this.undo?.forget();
        if (error !== GONE) showToast('A workbook change conflicted with this edit.', this.editor);
        this.refreshView();
        this.notify();
      }),
      session.on('reversed', (change, reverse) => {
        const kept = this.reverses.get(change.id);
        const now = JSON.stringify(sheetsOps(reverse));
        if (kept !== undefined && kept !== now) this.undo?.forget();
        this.reverses.set(change.id, now);
      }),
      session.on('status', (status) => {
        if (status === 'saved') {
          this.reverses.clear();
          this.unfolded = true;
          this.schedule();
        }
        this.notify();
      }),
      onTabsChanged(session, (reverse) => {
        this.undo?.tabs(sheetsOps(reverse), bookOps(reverse));
        this.refreshView();
        this.notify();
      }),
    ];
    this.stop = () => {
      for (const stop of stops) stop();
    };
    if (this.unfolded) this.schedule();
  }
  /** "Saved to this device" once every change this editor made is accepted (CHANGE-LOG-007). */
  get status(): string {
    if (this.session.status === 'offline') return 'Not saved';
    return this.session.saved ? 'Saved to this device' : 'Saving…';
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
  private followed(applied: readonly Accepted[]) {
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
  begin = (): Envelope => this.session.envelope();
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
    const book = this.session.workbook.book;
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
    this.recording = envelope.id;
    this.session.record(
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
    const author = this.session.author.name?.trim() || 'You';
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
    if (!this.unfolded || !this.session.saved) return;
    this.unfolded = false;
    this.folding = (async () => {
      const session = this.session;
      const revision = session.revision;
      const started = performance.now();
      const wasReplaced = this.replacedSinceFold;
      const needsVersion =
        session.keepsVersions &&
        (wasReplaced || Date.now() - (this.versions[0]?.at ?? -Infinity) >= VERSION_MS);
      // The content and any version, read together at the revision, before the backend writes.
      const content = session.foldsCheckpoints
        ? {
            of: 'sheets',
            checkpoint: this.needsFull ? this.model.checkpointFull() : this.model.checkpointDirty(),
            named: this.model.assetIds(),
            ...(needsVersion && { version: { json: this.model.toJson() } }),
          }
        : { of: 'sheets', json: this.model.toJson(), ...(needsVersion && { version: true }) };
      this.needsFull = false;
      this.replacedSinceFold = false;
      this.snapshotMs = performance.now() - started;
      let changed = false;
      try {
        const folded = await session.fold([content], revision);
        if (!folded) {
          this.unfolded = true;
          this.needsFull = true;
        } else if (needsVersion) {
          this.versions = await session.versions('sheets');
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
    await this.session.flush();
    await this.fold();
  };
  keepVersion = async () => {
    this.unfolded = true;
    await this.flush();
    if (!this.session.keepsVersions) return false;
    this.versions = await this.session.saveVersion('sheets', { json: this.model.toJson() });
    this.notify();
    return true;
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
  /** Lets the grids go once what is accepted is folded: the session applies no more to them.
   * A session closed freed them. */
  async close(): Promise<void> {
    this.dispose();
    if (this.session.closed) return;
    await this.fold().catch(() => undefined);
    if (this.session.closed) return;
    this.opened.close();
    // Freed unless another part of the editor still has the grids open.
    if (this.session.workbook.engine('sheets') !== this.model) this.model.free();
  }
}
