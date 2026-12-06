import { Workbook, type Op, type Summary } from '@usual-office/core/sheets';
import {
  replaySheetEdit,
  saveSheetVersion,
  type SheetVersion,
  type TabPosition,
  saveSheetEdits,
  sheetEditId,
  stageSheetEdit,
  type SheetEdit,
  type HistoryEntry,
  type StoredDocument,
} from '../storage.ts';
import { currentAuthor } from './comments/author.ts';
import { rangeText } from './ribbon/data/region.ts';

type PendingEdit = { edit: SheetEdit; staged: Promise<boolean> | undefined };
/**
 * A workbook whose snapshot takes longer than this (ms) to make is large: each edit is stored at
 * once by itself (staged), and the whole workbook is written again only after a pause of a few
 * times that, for all the edits made by then. Smaller ones are written after each edit paints.
 */
const LARGE_SNAPSHOT_MS = 100;
const snapshotPause = (ms: number) => Math.min(5000, Math.max(1000, 10 * ms));
const stage = (edit: SheetEdit) =>
  stageSheetEdit(edit).then(
    () => true,
    () => false,
  );

/** The open workbook owns one grid model. Deferred saves fold durable edits into its snapshot. */
export class SheetBook {
  readonly model: Workbook;
  readonly id: string;
  private base: string;
  private pending: PendingEdit[] = [];
  private writing: Promise<void> | undefined;
  private cancel: (() => void) | undefined;
  private listeners = new Set<() => void>();
  versions: SheetVersion[];
  private lastVersion = -Infinity;
  keepVersion = async () => {
    await this.flush();
    const result = await saveSheetVersion(this.id);
    this.versions = result.versions;
    this.notify();
    return result.kept;
  };
  history: HistoryEntry[];
  revision = 0;
  status = 'Saved to this device';
  private stamp = 0;
  /** How long the last snapshot took to make, in ms. */
  private snapshotMs = 0;
  constructor(record: StoredDocument) {
    this.id = record.id;
    this.base = record.content;
    // Until one is made, a snapshot's time is guessed from its size (about 4 ms a megabyte).
    this.snapshotMs = record.content.length / 250_000;
    this.model = Workbook.fromJson(record.content);
    this.ids = new Set(this.model.sheets().map((s) => s.id));
    this.versions = record.versions ?? [];
    this.history = record.history ?? [];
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
  refresh(record: StoredDocument) {
    if (this.base === record.content || this.writing || this.pending.length) return;
    this.model.reloadSnapshot(record.content);
    this.base = record.content;
    this.versions = record.versions ?? [];
    this.history = record.history ?? [];
    this.refreshView();
    this.notify();
  }
  edit = (
    ops: Op[],
    summary: Summary,
    structure: boolean,
    positions?: TabPosition[],
    recoveryBase?: string,
  ) => {
    if (structure) this.refreshView();
    const at = Date.now();
    const author = currentAuthor();
    const touched =
      summary.items.length === 1 && summary.touched.length === 1
        ? summary.touched[0]?.range
        : undefined;
    const entries = summary.items.map((item) => ({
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
    const edit: SheetEdit = {
      id: sheetEditId(this.id),
      ops,
      history: entries,
      structure,
      positions,
      ...(recoveryBase === undefined
        ? {}
        : { snapshot: { before: recoveryBase, after: this.model.toJson() } }),
    };
    for (const pending of this.pending) pending.staged ??= stage(pending.edit);
    this.pending.push({ edit, staged: stage(edit) });
    this.history = [...entries, ...this.history].slice(0, 100);
    this.status = 'Saving…';
    this.notify();
    if (this.cancel || this.writing) return;
    this.schedule();
  };
  /** Starts the save of the pending edits: after this paints, or after a pause when large. */
  private schedule() {
    const save = () => void this.flush(true).catch(() => undefined);
    if (this.snapshotMs > LARGE_SNAPSHOT_MS) {
      const later = setTimeout(save, snapshotPause(this.snapshotMs));
      this.cancel = () => clearTimeout(later);
      return;
    }
    let after: ReturnType<typeof setTimeout> | undefined;
    const frame = requestAnimationFrame(() => {
      after = setTimeout(save);
    });
    const late = setTimeout(save, 100);
    this.cancel = () => {
      cancelAnimationFrame(frame);
      clearTimeout(after);
      clearTimeout(late);
    };
  }
  /**
   * Writes every pending edit into the snapshot. A scheduled save of a large workbook leaves
   * the edits made while it wrote to the next pause; any other call writes them all now.
   */
  flush = async (scheduled = false): Promise<void> => {
    this.cancel?.();
    this.cancel = undefined;
    if (this.writing) {
      await this.writing;
      return this.flush(scheduled);
    }
    if (!this.pending.length) return;
    this.writing = this.write().finally(() => {
      this.writing = undefined;
      this.notify();
    });
    await this.writing;
    if (!this.pending.length) return;
    if (scheduled && this.snapshotMs > LARGE_SNAPSHOT_MS) {
      if (!this.cancel) this.schedule();
    } else await this.flush();
  };

  private async write() {
    let batch: PendingEdit[] = [];
    let rejected = false;
    try {
      // All writes are started in edit(), before a close or independent reader can race
      // the deferred save. Include new edits until the next snapshot transaction can start.
      let count: number;
      do {
        count = this.pending.length;
        const stored = await Promise.all(
          this.pending.map((pending) => (pending.staged ??= stage(pending.edit))),
        );
        if (!stored.every(Boolean)) {
          stored.forEach((ok, index) => {
            const pending = this.pending[index];
            if (!ok && pending) pending.staged = undefined;
          });
          throw new Error('Could not record the sheet edits.');
        }
      } while (this.pending.length !== count);

      batch = this.pending.splice(0);
      const started = performance.now();
      const content = this.model.toJson();
      this.snapshotMs = performance.now() - started;
      const keepVersion =
        Date.now() - this.lastVersion >= 300_000 ||
        batch.some(({ edit }) => edit.ops.some((op) => op.type === 'replaceWorkbook'));
      const result = await saveSheetEdits(this.id, {
        base: this.base,
        content,
        ids: new Set(batch.map(({ edit }) => edit.id)),
        keepVersion,
      });
      batch = [];
      const { record } = result;
      if (!record) throw new Error('Sheet data is unavailable.');
      rejected = result.rejected;
      if (result.changed && keepVersion) this.lastVersion = Date.now();
      this.versions = record.versions ?? [];
      this.base = record.content;
      this.history = [
        ...this.pending.toReversed().flatMap(({ edit }) => edit.history),
        ...(record.history ?? []),
      ].slice(0, 100);
      if (record.content !== content) {
        this.model.reloadSnapshot(record.content);
        for (const pending of this.pending) replaySheetEdit(this.model, pending.edit);
        this.refreshView();
      }
      this.status = rejected
        ? 'Not saved'
        : this.pending.length
          ? 'Saving…'
          : 'Saved to this device';
    } catch (error) {
      this.pending.unshift(...batch);
      this.status = 'Not saved';
      throw error;
    }
    if (rejected) throw new Error('A workbook change conflicted with this edit.');
  }
  checkpoint = () => {
    void this.flush().catch(() => undefined);
  };
}
