import { Workbook, type Op, type Summary } from '@usual-office/core/sheets';
import {
  saveSheetVersion,
  type SheetVersion,
  type TabPosition,
  saveSheetEdits,
  type HistoryEntry,
  type StoredDocument,
} from '../storage.ts';
import { currentAuthor } from './comments/author.ts';
import { rangeText } from './ribbon/data/region.ts';

/** The open workbook owns one grid model. Deferred saves snapshot it after paint. */
export class SheetBook {
  readonly model: Workbook;
  readonly id: string;
  private base: string;
  private structure = false;
  private positions: TabPosition[] | undefined;
  private pending: Op[] = [];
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
  constructor(record: StoredDocument) {
    this.id = record.id;
    this.base = record.content;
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
    this.model.apply({ type: 'replaceWorkbook', file: record.content });
    this.base = record.content;
    this.versions = record.versions ?? [];
    this.history = record.history ?? [];
    this.refreshView();
    this.notify();
  }
  edit = (ops: Op[], summary: Summary, structure: boolean, positions?: TabPosition[]) => {
    if (positions) this.positions = positions;
    if (structure) this.refreshView();
    this.structure ||= structure;
    this.pending.push(...ops);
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
    this.history = [...entries, ...this.history].slice(0, 100);
    this.status = 'Saving…';
    this.notify();
    if (this.cancel || this.writing) return;
    const save = () => void this.flush().catch(() => undefined);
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
  };
  flush = async (): Promise<void> => {
    this.cancel?.();
    this.cancel = undefined;
    if (this.writing) {
      await this.writing;
      return this.flush();
    }
    if (!this.pending.length && !this.positions) return;
    const ops = this.pending.splice(0);
    const content = this.model.toJson();
    const structure = this.structure;
    const positions = this.positions;
    this.positions = undefined;
    this.structure = false;
    const keepVersion =
      Date.now() - this.lastVersion >= 300_000 || ops.some((op) => op.type === 'replaceWorkbook');
    this.writing = saveSheetEdits(
      this.id,
      this.base,
      content,
      ops,
      this.history,
      structure,
      keepVersion,
      positions,
    )
      .then(
        (record) => {
          if (keepVersion) this.lastVersion = Date.now();
          this.versions = record.versions ?? [];
          this.base = record.content;
          if (record.content !== content) {
            this.model.apply({ type: 'replaceWorkbook', file: record.content });
            if (this.pending.length) this.model.apply(this.pending);
            this.refreshView();
          }
          this.status = this.pending.length ? 'Saving…' : 'Saved to this device';
        },
        (error: unknown) => {
          this.positions ??= positions;
          this.structure ||= structure;
          this.pending.unshift(...ops);
          this.status = 'Not saved';
          throw error;
        },
      )
      .finally(() => {
        this.writing = undefined;
        this.notify();
      });
    await this.writing;
    if (this.pending.length || this.positions) await this.flush();
  };
  checkpoint = () => {
    void this.flush().catch(() => undefined);
  };
}
