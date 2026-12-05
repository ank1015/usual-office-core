// The host: what the client's calls reach. It runs the engine (`Workbook`): it finds what a
// handle names, reads through the engine's queries, and makes each change the engine's operations.
//
// In a script, each change is applied at once to the host's own copy of the workbook (so that the
// next read sees it, formulas worked out) and kept; the server sends what was kept as one change
// when the script ends. In a page, a change is handed to `submit`, as one change per call, and
// only the Page* part of the API is answered.
//
// Every method the client calls is in METHODS, at the end, by its wire name.

import {
  type CellRead,
  type ClipboardRange,
  type CellView,
  type Chart,
  type ChartSpec,
  type CommentThread,
  type ConditionalRule,
  CoreError,
  type DefinedName,
  bodyParagraphs,
  type Doc,
  type DocNote,
  type DocPart,
  type DocTable,
  engineVersion,
  type MarkChanges,
  type Op,
  type Paragraph,
  type ParagraphChanges,
  type Range,
  type SheetInfo,
  type Suggestion,
  type TableView,
  translateFormula,
  type Value as EngineValue,
  type Workbook,
} from '@usual-office/core';

import {
  areaText,
  cellText,
  columnLetters,
  columnOf,
  parseArea,
  parseLines,
  rangeA1,
  sheetPrefix,
  splitSheet,
} from './address.ts';
import { blocksOf, MAX_BLOCKS } from './blocks.ts';
import { fail } from './fail.ts';
import { fitWidth } from './fit.ts';
import { help } from './help.ts';
import {
  borderOf,
  cellStyleOf,
  conditionalEffect,
  conditionalType,
  type Format,
  formatOf,
  formatPatch,
  numberFormatOf,
  tableStyleOf,
  validationOf,
} from './looks.ts';
import { checkOperation } from './ops.ts';
import { documentMarkdown, noteWriter, readMarkdown } from './doc-markdown.ts';
import { pageChanges, pageOf, textWidth } from './doc-page.ts';
import {
  acceptedDoc,
  commentAt,
  suggestDocumentEdits,
  suggestWorkbookEdits,
  suggestionsOf,
  typeParagraph,
  visibleTextEdits,
} from './doc-review.ts';
import { newCell, newTableColumns, newTableRows, placedCells, tableGrid } from './doc-tables.ts';
import {
  bodyKey,
  countWords,
  engineBlock,
  findIn,
  isBlank,
  MARKS,
  newBlocks,
  replaceEdits,
  SETTINGS,
  shownSettings,
  textEdits,
  textOf,
  writeBlocks,
} from './docs.ts';
import { type BodyBlock, isBodyParagraph, OBJECT, paragraphMarkdown } from './markdown.ts';
import { carryIds, elementAt, elementEdits, sitesNotAllowed, withoutIds } from './pages.ts';

/** A workbook as the host is given it. */
export interface WorkbookMeta {
  id: string;
  name: string;
  link: string;
  access: 'edit' | 'view';
}

export type HostOptions = {
  mode: 'script' | 'page';
  author: { id: string; name: string };
  /** Milliseconds since 1970. */
  now: () => number;
  newId: () => string;
  /** Page mode: applies a call's operations as one change, or throws why not. */
  submit?: (workbookId: string, ops: Op[]) => void;
};

type Value = number | string | boolean | null;
type Size = { rows: number; columns: number };

/** A formula showing an error. */
type ErrorCell = {
  sheet: string;
  sheetName: string;
  row: number;
  col: number;
  formula: string;
  error: string;
};

type Open = {
  meta: WorkbookMeta;
  book: Workbook;
  ops: Op[];
  /** The formulas showing an error when it was attached. */
  start: ErrorCell[];
  count: number;
  suggesting: Set<string>;
};

/** The ref of a handle, as the client sends it. */
type Ref = {
  wb: string;
  tab?: string;
  sheet?: string;
  address?: string;
  used?: boolean;
  table?: string;
  part?: 'range' | 'data' | 'column';
  header?: string;
  steps?: [string, ...number[]][];
  chart?: string;
  name?: string;
  rule?: string;
  thread?: string;
  paragraph?: string;
  docTable?: string;
  from?: number;
  to?: number;
  /** A text range's text when it was found: a change to it checks it is still there. */
  text?: string;
};

type Resolved = { open: Open; sheet: SheetInfo; range: Range; size: Size };

/** The most cells one read gives. */
const MAX_READ = 500_000;
/** The most cells one write types into. */
const MAX_WRITE = 100_000;
/** The most cells find gives. */
const MAX_FOUND = 1000;
/** How many formulas with errors a sheet's description gives. */
const MAX_ERRORS = 20;

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const quoted = (names: string[]) => names.map((n) => `"${n}"`).join(', ');
const kindOf = (tab: SheetInfo): 'sheet' | 'page' | 'doc' =>
  tab.kind === 'html' ? 'page' : tab.kind;

function plain(value: EngineValue): Value {
  switch (value.type) {
    case 'number':
    case 'text':
    case 'bool':
      return value.value;
    case 'empty':
      return null;
    case 'error':
      return value.value;
  }
}

function str(value: unknown, what: string): string {
  if (typeof value !== 'string') fail(`${what} is text; it was ${JSON.stringify(value)}.`);
  return value;
}

function int(value: unknown, what: string, min: number): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min) {
    fail(`${what} is a whole number from ${min}; it was ${JSON.stringify(value)}.`);
  }
  return value;
}

function optionsOf(value: unknown, what: string): Record<string, unknown> {
  if (value === undefined || value === null) return {};
  if (typeof value !== 'object' || Array.isArray(value))
    fail(`${what} takes its options as an object.`);
  return value as Record<string, unknown>;
}

/** A value as a person types it. */
function inputOf(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE';
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) fail(`${value} is not a number a cell can hold.`);
    return String(value);
  }
  if (typeof value === 'string') return value;
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return fail(
    `A cell's value is a number, text, true/false or null; one was ${JSON.stringify(value)}.`,
  );
}

/** An input filled from its first cell to one `rows` down and `cols` across, as Excel fills. */
function filled(input: string, rows: number, cols: number): string {
  return input.startsWith('=') && (rows !== 0 || cols !== 0)
    ? translateFormula(input, rows, cols)
    : input;
}

const cellCount = (r: Range) => (r.endRow - r.startRow + 1) * (r.endCol - r.startCol + 1);

function clip(text: string, n = 60): string {
  return text.length > n ? `${text.slice(0, n)}…` : text;
}

export class ScriptHost {
  readonly #options: HostOptions;
  readonly #open = new Map<string, Open>();

  constructor(options: HostOptions) {
    this.#options = options;
  }

  get mode(): 'script' | 'page' {
    return this.#options.mode;
  }

  /** Gives the host a workbook (the server: one a script opened; the app: the page's own). */
  attach(meta: WorkbookMeta, workbook: Workbook): void {
    const open: Open = {
      meta,
      book: workbook,
      ops: [],
      start: [],
      count: 0,
      suggesting: new Set(),
    };
    if (this.#options.mode === 'script') open.start = errorCells(open);
    this.#open.set(meta.id, open);
  }

  /** One call from the client. Its arguments and result are JSON. */
  call(method: string, args: unknown[]): unknown {
    const run = METHODS[method];
    if (run === undefined) fail(`There is no ${method}.`);
    if (this.#options.mode === 'page' && !PAGE_METHODS.has(method)) {
      fail(
        `A page reads cells and tables, and changes them only with setValues, clear and addRows: ${method} is not for pages.`,
      );
    }
    try {
      return run(this, Array.isArray(args) ? args : []);
    } catch (error) {
      if (error instanceof CoreError) fail(refusal(error));
      throw error;
    }
  }

  /** Script mode: the operations made in this workbook so far, in order. */
  ops(workbookId: string): Op[] {
    return [...this.open(workbookId).ops];
  }

  /** Script mode: formulas showing an error now that did not when the workbook was attached. */
  errorsAdded(
    workbookId: string,
  ): { sheet: string; cell: string; formula: string; error: string }[] {
    const open = this.open(workbookId);
    const before = new Set(open.start.map((e) => `${e.sheet}|${e.formula}`));
    const at = new Set(open.start.map((e) => `${e.sheet}|${e.row}|${e.col}`));
    return errorCells(open)
      .filter(
        (e) => !before.has(`${e.sheet}|${e.formula}`) && !at.has(`${e.sheet}|${e.row}|${e.col}`),
      )
      .map((e) => ({
        sheet: e.sheetName,
        cell: cellText(e.row, e.col),
        formula: e.formula,
        error: e.error,
      }));
  }

  // ─── Finding what a handle names ──────────────────────────────────────────────────────────

  open(id: string): Open {
    const open = this.#open.get(id);
    if (open === undefined) {
      fail(`The workbook "${id}" is not open here: open it with workbooks.open first.`);
    }
    return open;
  }

  tabOf(open: Open, nameOrId: unknown): SheetInfo {
    const wanted = str(nameOrId, "A tab's name");
    const tabs = open.book.sheets();
    const found =
      tabs.find((t) => t.id === wanted) ??
      tabs.find((t) => t.name.toLowerCase() === wanted.toLowerCase());
    if (found === undefined) {
      fail(`There is no tab "${wanted}". The tabs are: ${quoted(tabs.map((t) => t.name))}.`);
    }
    return found;
  }

  sheetOf(open: Open, nameOrId: unknown): SheetInfo {
    const wanted = str(nameOrId, "A sheet's name");
    const tabs = open.book.sheets();
    const found =
      tabs.find((t) => t.id === wanted) ??
      tabs.find((t) => t.name.toLowerCase() === wanted.toLowerCase());
    if (found === undefined) {
      const sheets = tabs.filter((t) => t.kind === 'sheet').map((t) => t.name);
      fail(`There is no sheet "${wanted}". The sheets are: ${quoted(sheets)}.`);
    }
    if (found.kind !== 'sheet') {
      fail(
        found.kind === 'doc'
          ? `"${found.name}" is a document, not a sheet: it has no cells. workbook.doc("${found.name}") gives it.`
          : `"${found.name}" is a page, not a sheet: it has no cells. workbook.page("${found.name}") gives it.`,
      );
    }
    return found;
  }

  pageOf(open: Open, nameOrId: unknown): SheetInfo {
    const found = this.tabOf(open, nameOrId);
    if (found.kind !== 'html') {
      fail(
        found.kind === 'doc'
          ? `"${found.name}" is a document, not a page. workbook.doc("${found.name}") gives it.`
          : `"${found.name}" is a sheet, not a page. workbook.sheet("${found.name}") gives it.`,
      );
    }
    return found;
  }

  docOf(open: Open, nameOrId: unknown): SheetInfo {
    const found = this.tabOf(open, nameOrId);
    if (found.kind !== 'doc') {
      const kind = kindOf(found);
      fail(
        `"${found.name}" is a ${kind}, not a document. workbook.${kind}("${found.name}") gives it.`,
      );
    }
    return found;
  }

  size(open: Open, sheet: string): Size {
    const layout = open.book.layout(sheet);
    return { rows: layout.rowCount, columns: layout.columnCount };
  }

  /** A defined name, as seen from `sheet` (a sheet's own first, then the workbook's). */
  nameOf(open: Open, name: string, sheet?: string): DefinedName | undefined {
    const same = open.book
      .definedNames()
      .filter((n) => n.name.toLowerCase() === name.toLowerCase());
    return (
      same.find((n) => n.scope !== undefined && n.scope === sheet) ??
      same.find((n) => n.scope === undefined) ??
      same[0]
    );
  }

  /** The cells a defined name refers to, or undefined when it is not a range. */
  nameRange(open: Open, name: DefinedName): { sheet: SheetInfo; range: Range } | undefined {
    const text = name.refersTo.replace(/^=/, '');
    const { sheet, rest } = splitSheet(text);
    const tab =
      sheet === undefined
        ? open.book.sheets().find((t) => t.id === name.sheet)
        : open.book.sheets().find((t) => t.name.toLowerCase() === sheet.toLowerCase());
    if (tab === undefined || tab.kind !== 'sheet') return undefined;
    const range = parseArea(rest, this.size(open, tab.id));
    return range === undefined ? undefined : { sheet: tab, range };
  }

  /** The cells an address names: on `sheet` unless it names its own, or a defined name. */
  area(open: Open, address: unknown, on?: SheetInfo): { sheet: SheetInfo; range: Range } {
    const text = str(address, 'An address');
    const { sheet: named, rest } = splitSheet(text);
    const sheet = named === undefined ? on : this.sheetOf(open, named);
    if (sheet !== undefined) {
      const range = parseArea(rest, this.size(open, sheet.id));
      if (range !== undefined) return { sheet, range };
    }
    const name = this.nameOf(open, rest, sheet?.id);
    if (name !== undefined) {
      const found = this.nameRange(open, name);
      if (found === undefined)
        fail(`The name "${name.name}" is not a range: it refers to ${name.refersTo}.`);
      return found;
    }
    if (sheet === undefined) {
      fail(
        `"${text}" does not name its sheet: write "Data!${text}", or use sheet.range("${text}"). It is not a defined name either.`,
      );
    }
    return fail(
      `"${text}" is not an address (as "B3", "A1:D20", "A:C" or "2:5"), nor a defined name.`,
    );
  }

  tableIn(
    open: Open,
    sheet: string | undefined,
    nameOrId: string,
  ): { table: TableView; sheet: SheetInfo } {
    const sheets = open.book.sheets().filter((t) => t.kind === 'sheet');
    const on = sheet === undefined ? undefined : this.sheetOf(open, sheet);
    const order = on === undefined ? sheets : [on, ...sheets.filter((s) => s.id !== on.id)];
    for (const s of order) {
      const table = open.book
        .tables(s.id)
        .find((t) => t.id === nameOrId || t.name.toLowerCase() === nameOrId.toLowerCase());
      if (table !== undefined) return { table, sheet: s };
    }
    const names = (on === undefined ? sheets : [on]).flatMap((s) =>
      open.book.tables(s.id).map((t) => t.name),
    );
    return fail(
      `There is no table "${nameOrId}"${on === undefined ? '' : ` on "${on.name}"`}. ${names.length === 0 ? 'It has no tables: sheet.addTable makes one.' : `The tables are: ${quoted(names)}.`}`,
    );
  }

  /** What a range's handle names now. */
  resolve(ref: Ref): Resolved {
    const open = this.open(ref.wb);
    let sheet: SheetInfo;
    let range: Range;
    if (ref.table !== undefined) {
      const found = this.tableIn(open, ref.sheet, ref.table);
      sheet = found.sheet;
      const t = found.table;
      const data = { ...t.range, startRow: t.range.startRow + (t.hasHeader ? 1 : 0) };
      if (ref.part === 'range') range = t.range;
      else if (ref.part === 'column') {
        const index = t.columns.findIndex(
          (c) => c.name.toLowerCase() === (ref.header ?? '').toLowerCase(),
        );
        if (index === -1) {
          fail(
            `The table "${t.name}" has no column "${ref.header}". Its columns are: ${quoted(t.columns.map((c) => c.name))}.`,
          );
        }
        range = { ...data, startCol: t.range.startCol + index, endCol: t.range.startCol + index };
      } else range = data;
    } else if (ref.used === true) {
      sheet = this.sheetOf(open, ref.sheet);
      const used = open.book.sheetSummary(sheet.id).used;
      range = (used === undefined ? undefined : parseArea(used, this.size(open, sheet.id))) ?? {
        startRow: 0,
        startCol: 0,
        endRow: 0,
        endCol: 0,
      };
    } else {
      const found = this.area(
        open,
        ref.address,
        ref.sheet === undefined ? undefined : this.sheetOf(open, ref.sheet),
      );
      sheet = found.sheet;
      range = found.range;
    }
    const size = this.size(open, sheet.id);
    for (const [step, a = 0, b = 0] of ref.steps ?? []) {
      const rows = range.endRow - range.startRow + 1;
      const cols = range.endCol - range.startCol + 1;
      switch (step) {
        case 'cell':
          range = {
            startRow: range.startRow + a,
            startCol: range.startCol + b,
            endRow: range.startRow + a,
            endCol: range.startCol + b,
          };
          break;
        case 'row':
          if (a >= rows)
            fail(`row(${a}) is outside the range: it has ${plural(rows, 'row')} (offsets from 0).`);
          range = { ...range, startRow: range.startRow + a, endRow: range.startRow + a };
          break;
        case 'column':
          if (a >= cols)
            fail(
              `column(${a}) is outside the range: it has ${plural(cols, 'column')} (offsets from 0).`,
            );
          range = { ...range, startCol: range.startCol + a, endCol: range.startCol + a };
          break;
        case 'offset':
          range = {
            startRow: range.startRow + a,
            startCol: range.startCol + b,
            endRow: range.endRow + a,
            endCol: range.endCol + b,
          };
          break;
        case 'resize':
          range = { ...range, endRow: range.startRow + a - 1, endCol: range.startCol + b - 1 };
          break;
        default:
          fail(`A range has no ${step}.`);
      }
      if (
        range.startRow < 0 ||
        range.startCol < 0 ||
        range.endRow >= size.rows ||
        range.endCol >= size.columns
      ) {
        fail(
          `${step}(${[a, b].slice(0, step === 'row' || step === 'column' ? 1 : 2).join(', ')}) goes off the sheet.`,
        );
      }
    }
    return { open, sheet, range, size };
  }

  addressOf(r: { sheet: SheetInfo; range: Range; size: Size }): string {
    return `${sheetPrefix(r.sheet.name)}!${areaText(r.range, r.size)}`;
  }

  /** The cells of a range, row by row: whole rows and columns to the sheet's used end. */
  read(r: Resolved): CellRead[][] {
    const range = { ...r.range };
    const wholeRows = range.startRow === 0 && range.endRow === r.size.rows - 1;
    const wholeColumns = range.startCol === 0 && range.endCol === r.size.columns - 1;
    if (wholeRows || wholeColumns) {
      const used = r.open.book.sheetSummary(r.sheet.id).used;
      const end = (used === undefined ? undefined : parseArea(used, r.size)) ?? {
        endRow: 0,
        endCol: 0,
      };
      if (wholeRows) range.endRow = Math.max(range.startRow, Math.min(range.endRow, end.endRow));
      if (wholeColumns) range.endCol = Math.max(range.startCol, Math.min(range.endCol, end.endCol));
    }
    const cells = cellCount(range);
    if (cells > MAX_READ) {
      fail(
        `${this.addressOf({ ...r, range })} is ${cells.toLocaleString('en')} cells: read at most ${MAX_READ.toLocaleString('en')} at a time.`,
      );
    }
    return r.open.book.readRange(r.sheet.id, rangeA1(range)).rows;
  }

  // ─── Changing ─────────────────────────────────────────────────────────────────────────────

  /** Makes one change: applies it (a script) or submits it (a page). Gives the reverse in a script. */
  change(open: Open, ops: Op[]): Op[] {
    if (ops.length === 0) return [];
    if (open.meta.access !== 'edit') {
      fail(`You may only view "${open.meta.name}": it cannot be changed.`);
    }
    if (this.#options.mode === 'page') {
      const submit = this.#options.submit;
      if (submit === undefined) fail('This page cannot change cells here.');
      submit(open.meta.id, ops);
      return [];
    }
    const reverse = this.applyNow(open, ops);
    open.ops.push(...ops);
    return reverse;
  }

  changeDocument(open: Open, sheet: string, ops: Op[]): Map<string, string> | undefined {
    if (!open.suggesting.has(sheet) || ops.length === 0 || open.meta.access !== 'edit') {
      this.change(open, ops);
      return undefined;
    }
    const suggested = suggestDocumentEdits(open.book, sheet, ops, this.suggestion(), () =>
      this.newId(),
    );
    this.change(open, suggested.ops);
    return suggested.ids;
  }

  /** Applies operations to the host's copy, not kept: one envelope, all or none. */
  applyNow(open: Open, ops: Op[]): Op[] {
    open.count++;
    const applied = open.book.applyEnvelope({
      // The host's own: the server sends what was kept as an envelope of its own.
      id: `${open.meta.id}:${open.count}`,
      device: 'script',
      count: open.count,
      time: { unixMs: this.#options.now(), utcOffsetMinutes: 0 },
      author: this.#options.author,
      engine: engineVersion(),
      ops,
    });
    return applied.reverse;
  }

  /** Makes a change that may break formulas, and says which it broke. */
  breaking(open: Open, ops: Op[], moved?: (e: ErrorCell) => ErrorCell | undefined): Broken {
    const before = new Set(
      errorCells(open)
        .map((e) => (moved === undefined ? e : moved(e)))
        .filter((e) => e !== undefined)
        .map((e) => `${e.sheet}|${e.row}|${e.col}`),
    );
    this.change(open, ops);
    if (this.#options.mode === 'page') return { formulas: [] };
    return {
      formulas: errorCells(open)
        .filter((e) => !before.has(`${e.sheet}|${e.row}|${e.col}`))
        .map((e) => ({
          cell: `${sheetPrefix(e.sheetName)}!${cellText(e.row, e.col)}`,
          formula: e.formula,
          error: e.error,
        })),
    };
  }

  newId(): string {
    return this.#options.newId();
  }

  suggestion(): Suggestion {
    return { id: this.newId(), author: this.author.name, time: this.now() };
  }

  get author(): { id: string; name: string } {
    return this.#options.author;
  }

  now(): number {
    return this.#options.now();
  }
}

type Broken = { formulas: { cell: string; formula: string; error: string }[] };

/** The formulas showing an error, on every sheet. */
function errorCells(open: Open): ErrorCell[] {
  const out: ErrorCell[] = [];
  for (const tab of open.book.sheets()) {
    if (tab.kind !== 'sheet') continue;
    for (const cell of open.book.cells(tab.id)) {
      if (cell.value.type === 'error' && cell.input.startsWith('=')) {
        out.push({
          sheet: tab.id,
          sheetName: tab.name,
          row: cell.row,
          col: cell.col,
          formula: cell.input,
          error: cell.value.value,
        });
      }
    }
  }
  return out;
}

/** The engine's refusal, as an agent reads it. */
function refusal(error: CoreError): string {
  const message = error.message.charAt(0).toUpperCase() + error.message.slice(1);
  return `Refused: ${message}${/[.!?]$/.test(message) ? '' : '.'} [${error.code}]`;
}

// ─── Tabs ───────────────────────────────────────────────────────────────────────────────────

function tabInfo(open: Open, tab: SheetInfo) {
  const index = open.book.sheets().findIndex((t) => t.id === tab.id);
  return {
    id: tab.id,
    name: tab.name,
    kind: kindOf(tab),
    index,
    hidden: tab.hidden,
    color: tab.color,
  };
}

const brief = (tab: SheetInfo) => ({ id: tab.id, name: tab.name, kind: kindOf(tab) });

function tabRef(h: ScriptHost, args: unknown[]): { open: Open; tab: SheetInfo } {
  const ref = args[0] as Ref;
  const open = h.open(ref.wb);
  return { open, tab: h.tabOf(open, ref.tab) };
}

function sheetRef(h: ScriptHost, args: unknown[]): { open: Open; sheet: SheetInfo } {
  const ref = args[0] as Ref;
  const open = h.open(ref.wb);
  return { open, sheet: h.sheetOf(open, ref.tab) };
}

/** Places a tab, after the operations that make it, at `at` when given. */
function placed(open: Open, id: string, at: unknown): Op[] {
  if (at === undefined || at === null) return [];
  const index = int(at, 'at', 0);
  const last = open.book.sheets().length;
  return [{ type: 'moveSheet', sheet: id, to: Math.min(index, last) }];
}

function find(open: Open, id: string): SheetInfo {
  const tab = open.book.sheets().find((t) => t.id === id);
  if (tab === undefined) fail('The tab was not made.');
  return tab;
}

// ─── Describing ─────────────────────────────────────────────────────────────────────────────

function describeSheet(open: Open, sheet: SheetInfo) {
  const summary = open.book.sheetSummary(sheet.id);
  const cells = open.book.cells(sheet.id);
  const at = new Map<string, CellView>();
  for (const cell of cells) at.set(`${cell.row},${cell.col}`, cell);
  const valueAt = (row: number, col: number) => {
    const cell = at.get(`${row},${col}`);
    return cell === undefined ? null : plain(cell.value);
  };
  const blocks = blocksOf(cells)
    .slice(0, MAX_BLOCKS)
    .map((block) => {
      const width = block.endCol - block.startCol + 1;
      const rowOf = (row: number) =>
        Array.from({ length: width }, (_, i) => valueAt(row, block.startCol + i));
      const first = rowOf(block.startRow);
      const below: Value[] = [];
      for (let row = block.startRow + 1; row <= block.endRow && below.length < 2000; row++)
        below.push(...rowOf(row));
      // A header row: text, at least two cells of it, and nothing else but empty cells (a
      // model's corner cell above its row labels is empty), over rows with some numbers.
      const named = first.filter((v) => v !== null && v !== '');
      const headed =
        block.endRow > block.startRow &&
        named.length >= 2 &&
        named.every((v) => typeof v === 'string') &&
        below.some((v) => v !== null && typeof v !== 'string');
      const start = block.startRow + (headed ? 1 : 0);
      const rows = block.endRow - start + 1;
      return {
        address: rangeA1(block),
        headers: headed ? first.map((v) => (v === null ? '' : String(v))) : null,
        rows,
        // A value as it is, or, where a format shows it otherwise, as shown ("$1,200",
        // "2026-03-01", "31.4%"): what the values are, and how they are formatted, in one.
        first: Array.from({ length: Math.min(3, rows) }, (_, i) =>
          Array.from({ length: width }, (_cell, j): Value => {
            const cell = at.get(`${start + i},${block.startCol + j}`);
            if (cell === undefined) return null;
            const value = plain(cell.value);
            return typeof value === 'number' && String(value) !== cell.display
              ? cell.display
              : value;
          }),
        ),
      };
    });
  const errors = cells
    .filter((c) => c.value.type === 'error' && c.input.startsWith('='))
    .slice(0, MAX_ERRORS)
    .map((c) => ({
      cell: cellText(c.row, c.col),
      formula: c.input,
      error: plain(c.value) as string,
    }));
  return {
    name: sheet.name,
    kind: 'sheet' as const,
    hidden: sheet.hidden,
    used: summary.used ?? null,
    frozen: { rows: summary.frozenRows, columns: summary.frozenColumns },
    blocks,
    tables: summary.tables.map((t) => ({ name: t.name, address: t.range, columns: t.columns })),
    charts: open.book.charts(sheet.id).map((c) => chartInfo(c)),
    formulas: summary.formulas,
    errors,
    merged: summary.merges,
    conditionalFormats: summary.conditionalRules,
    validations: summary.validationRanges,
    comments: summary.comments,
  };
}

function describeTab(open: Open, tab: SheetInfo) {
  if (tab.kind === 'html') {
    return {
      name: tab.name,
      kind: 'page' as const,
      hidden: tab.hidden,
      size: withoutIds(open.book.page(tab.id).html).length,
    };
  }
  if (tab.kind === 'doc') return describeDoc(open, tab);
  return describeSheet(open, tab);
}

// ─── Ranges ─────────────────────────────────────────────────────────────────────────────────

function rangeArgs(h: ScriptHost, args: unknown[]): Resolved {
  return h.resolve(args[0] as Ref);
}

/** The operations that type `values` into a range, as setValues says. */
function typing(h: ScriptHost, r: Resolved, values: unknown): Op[] {
  const sheet = r.sheet.id;
  const { range } = r;
  const ops: Op[] = [];
  const rows = range.endRow - range.startRow + 1;
  const cols = range.endCol - range.startCol + 1;
  if (Array.isArray(values)) {
    if (!values.every((row) => Array.isArray(row))) {
      fail(
        'setValues takes a grid (a list of rows, each a list of values) or one value: [["Region", "Sales"], ["EU", 1200]].',
      );
    }
    const grid = values as unknown[][];
    const height = grid.length;
    // Rows may be of different lengths: a short row leaves the cells past its end as they are.
    const width = Math.max(0, ...grid.map((row) => row.length));
    if (height === 0 || width === 0) fail('setValues was given an empty grid.');
    const one = rows === 1 && cols === 1;
    if (!one && (height !== rows || width !== cols)) {
      fail(
        `${h.addressOf(r)} is ${plural(rows, 'row')} by ${plural(cols, 'column')}, and the values are ${plural(height, 'row')} by ${plural(width, 'column')}. Give a grid its size, one value to fill it, or write the grid from its top-left cell alone.`,
      );
    }
    if (height * width > MAX_WRITE)
      fail(
        `That is ${(height * width).toLocaleString('en')} cells: write at most ${MAX_WRITE.toLocaleString('en')} at a time.`,
      );
    if (range.startRow + height > r.size.rows || range.startCol + width > r.size.columns) {
      fail('The grid goes off the sheet.');
    }
    grid.forEach((row, i) =>
      row.forEach((value, j) => {
        ops.push({
          type: 'setCell',
          sheet,
          row: range.startRow + i,
          col: range.startCol + j,
          input: inputOf(value),
        });
      }),
    );
    return ops;
  }
  const input = inputOf(values);
  const cells = rows * cols;
  if (cells > MAX_WRITE) {
    fail(
      `${h.addressOf(r)} is ${cells.toLocaleString('en')} cells: fill at most ${MAX_WRITE.toLocaleString('en')} at a time (name the rows, as "C2:C500", not the whole column).`,
    );
  }
  for (let i = 0; i < rows; i++) {
    for (let j = 0; j < cols; j++) {
      ops.push({
        type: 'setCell',
        sheet,
        row: range.startRow + i,
        col: range.startCol + j,
        input: filled(input, i, j),
      });
    }
  }
  return ops;
}

function onlyCell(r: Resolved) {
  return { row: r.range.startRow, col: r.range.startCol };
}

/** Values as typed, to paste them alone: what each cell shows, not its formula. */
function valuesOf(read: CellRead[][]): string[][] {
  return read.map((row) =>
    row.map((cell) => {
      const v = cell.value;
      if (v.type === 'text')
        return /^[=+\-@']/.test(v.value) || /^[\d.]/.test(v.value) ? `'${v.value}` : v.value;
      if (v.type === 'number') return String(v.value);
      if (v.type === 'bool') return v.value ? 'TRUE' : 'FALSE';
      if (v.type === 'error') return cell.display;
      return '';
    }),
  );
}

/**
 * The operations that paste a copied range at `dest`, as Excel's Paste (`contents`) or Paste
 * Formats: its formats and borders, and with its contents, its cells (formulas moved as pasted),
 * links and validation. The engine's pasteRange pastes formulas alone, or with the columns' widths.
 */
function pasted(source: ClipboardRange, sheet: string, dest: Range, contents: boolean): Op[] {
  const dr = dest.startRow - source.range.startRow;
  const dc = dest.startCol - source.range.startCol;
  const moved = (range: Range): Range => ({
    startRow: range.startRow + dr,
    startCol: range.startCol + dc,
    endRow: range.endRow + dr,
    endCol: range.endCol + dc,
  });
  const ops: Op[] = [];
  if (contents) ops.push({ type: 'clearSelection', sheet, ranges: [dest], mode: 'contents' });
  ops.push({ type: 'clearFormat', sheet, range: dest });
  for (const region of source.formats) {
    ops.push({ type: 'setFormat', sheet, range: moved(region.range), format: region.format });
  }
  for (const line of source.borders) {
    // A run of parallel edges: each the top (or left) of a row (or column) of cells.
    const edges = moved(line.range);
    const from = line.vertical ? edges.startCol : edges.startRow;
    const to = line.vertical ? edges.endCol : edges.endRow;
    for (let k = from; k <= to; k++) {
      ops.push({
        type: 'setBorders',
        sheet,
        range: line.vertical
          ? { ...edges, startCol: k, endCol: k }
          : { ...edges, startRow: k, endRow: k },
        borders: line.vertical ? { left: line.border } : { top: line.border },
      });
    }
  }
  if (!contents) return ops;
  for (const cell of source.cells) {
    const row = cell.row + dr;
    const col = cell.col + dc;
    ops.push({ type: 'setCell', sheet, row, col, input: filled(cell.input, dr, dc) });
    if (cell.link !== undefined) ops.push({ type: 'setLink', sheet, row, col, url: cell.link });
  }
  if (source.validations !== undefined && source.validations.length > 0) {
    ops.push({
      type: 'pasteValidations',
      sheet,
      at: { row: dest.startRow, col: dest.startCol },
      source: source.range,
      validations: source.validations,
    });
  }
  return ops;
}

function autofit(r: Resolved): Op[] {
  const { book } = r.open;
  const merges = book.merges(r.sheet.id).filter((m) => m.startCol !== m.endCol);
  const inMerge = (row: number, col: number) =>
    merges.some(
      (m) => m.startRow <= row && row <= m.endRow && m.startCol <= col && col <= m.endCol,
    );
  const byColumn = new Map<number, { text: string; format: ReturnType<Workbook['format']> }[]>();
  for (const cell of book.cells(r.sheet.id)) {
    if (cell.col < r.range.startCol || cell.col > r.range.endCol) continue;
    if (cell.row < r.range.startRow || cell.row > r.range.endRow) continue;
    if (cell.display === '' || inMerge(cell.row, cell.col)) continue;
    const list = byColumn.get(cell.col) ?? [];
    list.push({ text: cell.display, format: book.format(r.sheet.id, cell.row, cell.col) });
    byColumn.set(cell.col, list);
  }
  const ops: Op[] = [];
  for (let col = r.range.startCol; col <= r.range.endCol && col - r.range.startCol < 1000; col++) {
    ops.push({
      type: 'setColumnWidth',
      sheet: r.sheet.id,
      start: col,
      end: col,
      width: fitWidth(byColumn.get(col) ?? []),
    });
  }
  return ops;
}

// ─── Tables ─────────────────────────────────────────────────────────────────────────────────

function tableArgs(
  h: ScriptHost,
  args: unknown[],
): { open: Open; table: TableView; sheet: SheetInfo } {
  const ref = args[0] as Ref;
  const open = h.open(ref.wb);
  return { open, ...h.tableIn(open, ref.sheet, str(ref.table, "A table's name")) };
}

function dataOf(t: TableView): Range {
  return { ...t.range, startRow: t.range.startRow + (t.hasHeader ? 1 : 0) };
}

function tableRows(
  h: ScriptHost,
  open: Open,
  sheet: SheetInfo,
  t: TableView,
): Record<string, Value>[] {
  const data = dataOf(t);
  if (data.startRow > data.endRow) return [];
  const read = h.read({ open, sheet, range: data, size: h.size(open, sheet.id) });
  const names = t.columns.map((c) => c.name);
  return read.map((row) =>
    Object.fromEntries(row.map((cell, i) => [names[i] ?? `Column ${i + 1}`, plain(cell.value)])),
  );
}

/** Whether any of a range's cells has something in it. */
function anyFilled(open: Open, sheet: string, range: Range): boolean {
  return open.book
    .cells(sheet)
    .some(
      (c) =>
        c.input !== '' &&
        c.row >= range.startRow &&
        c.row <= range.endRow &&
        c.col >= range.startCol &&
        c.col <= range.endCol,
    );
}

function addRows(h: ScriptHost, args: unknown[]): void {
  const { open, table: t, sheet } = tableArgs(h, args);
  const rows = args[1];
  if (!Array.isArray(rows))
    fail('addRows takes a list of rows: [["EU", 1200]] or [{ Region: "EU", Sales: 1200 }].');
  if (rows.length === 0) return;
  const names = t.columns.map((c) => c.name);
  const width = names.length;
  const grid: (string | null)[][] = rows.map((row: unknown, i) => {
    if (Array.isArray(row)) {
      if (row.length > width)
        fail(
          `Row ${i + 1} has ${row.length} values, and the table ${plural(width, 'column')}: ${quoted(names)}.`,
        );
      return Array.from({ length: width }, (_, j) =>
        j < row.length && row[j] !== null && row[j] !== undefined ? inputOf(row[j]) : null,
      );
    }
    if (typeof row !== 'object' || row === null)
      fail(`Row ${i + 1} is neither a list nor an object by header.`);
    const out: (string | null)[] = Array.from({ length: width }, () => null);
    for (const [key, value] of Object.entries(row as Record<string, unknown>)) {
      const j = names.findIndex((n) => n.toLowerCase() === key.toLowerCase());
      if (j === -1)
        fail(`The table "${t.name}" has no column "${key}". Its columns are: ${quoted(names)}.`);
      out[j] = value === null || value === undefined ? null : inputOf(value);
    }
    return out;
  });
  const sheetId = sheet.id;
  const below = {
    startRow: t.range.endRow + 1,
    endRow: t.range.endRow + rows.length,
    startCol: t.range.startCol,
    endCol: t.range.endCol,
  };
  const size = h.size(open, sheetId);
  if (below.endRow >= size.rows) fail('The table would grow off the sheet.');
  const ops: Op[] = [];
  // What is below the table moves down, as Excel's table grows.
  if (anyFilled(open, sheetId, below))
    ops.push({ type: 'insertCells', sheet: sheetId, range: below, shift: 'down' });
  // A column whose last row is a formula fills it into the new rows left empty.
  const last = t.range.endRow;
  const lastInputs =
    last >= dataOf(t).startRow
      ? (open.book.readRange(sheetId, rangeA1({ ...t.range, startRow: last })).rows[0] ?? [])
      : [];
  grid.forEach((row, i) =>
    row.forEach((input, j) => {
      const above = lastInputs[j]?.input;
      const value = input ?? (above?.startsWith('=') === true ? filled(above, i + 1, 0) : null);
      if (value !== null)
        ops.push({
          type: 'setCell',
          sheet: sheetId,
          row: below.startRow + i,
          col: t.range.startCol + j,
          input: value,
        });
    }),
  );
  ops.push({ type: 'resizeTable', table: t.id, range: { ...t.range, endRow: below.endRow } });
  h.change(open, ops);
}

function addColumn(h: ScriptHost, args: unknown[]): void {
  const { open, table: t, sheet } = tableArgs(h, args);
  const header = str(args[1], "The column's header");
  const values = args[2];
  const col = t.range.endCol + 1;
  const size = h.size(open, sheet.id);
  if (col >= size.columns) fail('The table would grow off the sheet.');
  const right = { ...t.range, startCol: col, endCol: col };
  const ops: Op[] = [];
  if (anyFilled(open, sheet.id, right))
    ops.push({ type: 'insertCells', sheet: sheet.id, range: right, shift: 'right' });
  if (t.hasHeader)
    ops.push({ type: 'setCell', sheet: sheet.id, row: t.range.startRow, col, input: header });
  const data = dataOf(t);
  const count = data.endRow - data.startRow + 1;
  if (Array.isArray(values)) {
    if (values.length !== count)
      fail(
        `The table has ${plural(count, 'row')}, and ${values.length} values were given: give one per row, or one value for all.`,
      );
    values.forEach((v: unknown, i) =>
      ops.push({
        type: 'setCell',
        sheet: sheet.id,
        row: data.startRow + i,
        col,
        input: inputOf(v),
      }),
    );
  } else if (values !== null && values !== undefined) {
    const input = inputOf(values);
    for (let i = 0; i < count; i++)
      ops.push({
        type: 'setCell',
        sheet: sheet.id,
        row: data.startRow + i,
        col,
        input: filled(input, i, 0),
      });
  }
  ops.push({ type: 'resizeTable', table: t.id, range: { ...t.range, endCol: col } });
  if (!t.hasHeader) {
    ops.push({ type: 'setTableColumn', table: t.id, column: col - t.range.startCol, name: header });
  }
  h.change(open, ops);
}

/** A name no table of the workbook has: "Table1", "Table2"… */
function newTableName(open: Open): string {
  const taken = new Set(
    open.book
      .sheets()
      .filter((s) => s.kind === 'sheet')
      .flatMap((s) => open.book.tables(s.id).map((t) => t.name.toLowerCase())),
  );
  let n = 1;
  while (taken.has(`table${n}`)) n++;
  return `Table${n}`;
}

// ─── Charts ─────────────────────────────────────────────────────────────────────────────────

const CHART_TYPES = [
  'column',
  'bar',
  'line',
  'area',
  'pie',
  'doughnut',
  'scatter',
  'combo',
  'waterfall',
  'funnel',
  'histogram',
  'radar',
  'treemap',
];
const LEGENDS = ['top', 'bottom', 'left', 'right', 'none'];

function chartInfo(chart: Chart) {
  return {
    id: chart.id,
    type: chart.spec.kind as string,
    title: chart.spec.title ?? null,
    at: cellText(chart.anchor.row, chart.anchor.col),
  };
}

function chartArgs(h: ScriptHost, args: unknown[]): { open: Open; sheet: SheetInfo; chart: Chart } {
  const ref = args[0] as Ref;
  const open = h.open(ref.wb);
  const sheet = h.sheetOf(open, ref.sheet);
  const chart = open.book.charts(sheet.id).find((c) => c.id === ref.chart);
  if (chart === undefined) fail('The chart is not there: it was deleted.');
  return { open, sheet, chart };
}

/** The data a chart's options name: a table's name, or an address. */
function chartData(
  h: ScriptHost,
  open: Open,
  on: SheetInfo,
  data: unknown,
): { sheet: SheetInfo; range: Range } {
  const text = str(data, "A chart's data");
  for (const s of open.book.sheets().filter((t) => t.kind === 'sheet')) {
    const table = open.book
      .tables(s.id)
      .find((t) => t.name.toLowerCase() === text.trim().toLowerCase());
    if (table !== undefined) return { sheet: s, range: table.range };
  }
  return h.area(open, text, on);
}

/** The labels and series of a chart's data, cut by columns (or rows), its first line the labels. */
function chartSeries(
  open: Open,
  data: { sheet: SheetInfo; range: Range },
  byRows: boolean,
): Pick<ChartSpec, 'labels' | 'series' | 'header'> {
  const { range } = data;
  const lines: Range[] = byRows
    ? Array.from({ length: range.endRow - range.startRow + 1 }, (_, i) => ({
        ...range,
        startRow: range.startRow + i,
        endRow: range.startRow + i,
      }))
    : Array.from({ length: range.endCol - range.startCol + 1 }, (_, i) => ({
        ...range,
        startCol: range.startCol + i,
        endCol: range.startCol + i,
      }));
  const read = open.book.readRange(data.sheet.id, rangeA1(range)).rows;
  const at = (row: number, col: number) =>
    read[row - range.startRow]?.[col - range.startCol]?.value.type ?? 'empty';
  // A header: the first cells are not numbers, and below them some are (as the app guesses).
  const firstOf = (line: Range) => at(line.startRow, line.startCol);
  const restOf = (line: Range) => {
    const out: string[] = [];
    for (let row = line.startRow + (byRows ? 0 : 1); row <= line.endRow; row++) {
      for (let col = line.startCol + (byRows ? 1 : 0); col <= line.endCol; col++)
        out.push(at(row, col));
    }
    return out;
  };
  const values = lines.length > 1 ? lines.slice(1) : lines;
  const header =
    (byRows ? range.endCol > range.startCol : range.endRow > range.startRow) &&
    values.every((line) => firstOf(line) !== 'number') &&
    values.some((line) => restOf(line).includes('number'));
  const sheet = data.sheet.id;
  const [labels, ...rest] = lines;
  if (labels !== undefined && rest.length > 0) {
    return {
      labels: { sheet, range: labels },
      series: rest.map((r) => ({ range: { sheet, range: r } })),
      header,
    };
  }
  return { series: lines.map((r) => ({ range: { sheet, range: r } })), header };
}

/** A chart's spec with the options given changed. */
function chartSpec(
  h: ScriptHost,
  open: Open,
  on: SheetInfo,
  given: Record<string, unknown>,
  base?: ChartSpec,
): ChartSpec {
  let spec: ChartSpec = base === undefined ? { kind: 'column', series: [] } : { ...base };
  if (given['type'] !== undefined) {
    if (!CHART_TYPES.includes(String(given['type'])))
      fail(`A chart's type is one of: ${CHART_TYPES.join(', ')}.`);
    spec.kind = given['type'] as ChartSpec['kind'];
  }
  if (given['data'] !== undefined || given['seriesByRows'] !== undefined) {
    const data =
      given['data'] !== undefined
        ? chartData(h, open, on, given['data'])
        : base === undefined
          ? fail('A chart needs its data: { data: "A1:C13" }.')
          : specData(open, base);
    const cut = chartSeries(open, data, given['seriesByRows'] === true);
    spec = { ...spec, series: cut.series, header: cut.header ?? false };
    if (cut.labels === undefined) delete spec.labels;
    else spec.labels = cut.labels;
  }
  if (given['title'] !== undefined) {
    if (given['title'] === null) delete spec.title;
    else spec.title = str(given['title'], "A chart's title");
  }
  if (given['stacked'] !== undefined) {
    spec.stacking =
      given['stacked'] === 'percent' ? 'percent' : given['stacked'] === true ? 'stacked' : 'none';
  }
  if (given['legend'] !== undefined) {
    if (!LEGENDS.includes(String(given['legend'])))
      fail(`A chart's legend is one of: ${LEGENDS.join(', ')}.`);
    spec.legend = given['legend'] as NonNullable<ChartSpec['legend']>;
  }
  if (given['xAxisTitle'] !== undefined) spec.xAxisTitle = str(given['xAxisTitle'], 'xAxisTitle');
  if (given['yAxisTitle'] !== undefined) spec.yAxisTitle = str(given['yAxisTitle'], 'yAxisTitle');
  const colors = given['colors'];
  if (colors !== undefined) {
    if (!Array.isArray(colors)) fail("A chart's colors are a list of hex colours, one per series.");
    spec.series = spec.series.map((s, i) =>
      typeof colors[i] === 'string' ? { ...s, color: colors[i] as string } : s,
    );
  }
  return spec;
}

/** The cells a chart's spec reads, when on one sheet. */
function specData(open: Open, spec: ChartSpec): { sheet: SheetInfo; range: Range } {
  const parts = [...(spec.labels ? [spec.labels] : []), ...spec.series.map((s) => s.range)];
  const head = parts[0];
  const sheet =
    head === undefined ? undefined : open.book.sheets().find((s) => s.id === head.sheet);
  if (head === undefined || sheet === undefined || parts.some((p) => p.sheet !== head.sheet)) {
    fail('The chart has no data on one sheet: give its data, as { data: "A1:C13" }.');
  }
  return {
    sheet,
    range: {
      startRow: Math.min(...parts.map((p) => p.range.startRow)),
      startCol: Math.min(...parts.map((p) => p.range.startCol)),
      endRow: Math.max(...parts.map((p) => p.range.endRow)),
      endCol: Math.max(...parts.map((p) => p.range.endCol)),
    },
  };
}

function pixels(value: unknown, what: string, fallback: number): number {
  if (value === undefined) return fallback;
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0)
    fail(`${what} is a number of pixels.`);
  return Math.round(value);
}

// ─── Pages ──────────────────────────────────────────────────────────────────────────────────

/** What is wrong with a page's HTML, seen without running it; nothing when nothing is. */
function problemsOf(text: string, open: Open) {
  const sites = sitesNotAllowed(text, open.book.allowedDomains());
  return sites.length > 0 ? { sites } : undefined;
}

/** Writes a page as a script wrote it: its elements keep their IDs; one element's edit when it can be. */
function writePage(h: ScriptHost, open: Open, tab: SheetInfo, text: string) {
  const before = open.book.page(tab.id).html;
  const next = carryIds(before, text);
  const edits = elementEdits(tab.id, before, next);
  if (edits !== undefined && edits.length === 0) {
    return problemsOf(text, open);
  }
  let made = false;
  if (edits !== undefined && h.mode === 'script' && open.meta.access === 'edit') {
    // The element's edit, kept only when it makes the page the script wrote.
    const reverse = h.applyNow(open, edits);
    if (withoutIds(open.book.page(tab.id).html) === withoutIds(next)) {
      open.ops.push(...edits);
      made = true;
    } else h.applyNow(open, reverse);
  }
  if (!made) h.change(open, [{ type: 'setPage', sheet: tab.id, html: next }]);
  return problemsOf(text, open);
}

function threadArgs(
  h: ScriptHost,
  args: unknown[],
): { open: Open; tab: SheetInfo; thread: CommentThread } {
  const ref = args[0] as Ref;
  const open = h.open(ref.wb);
  const tab = h.tabOf(open, ref.tab);
  const thread = open.book.comments(tab.id).find((t) => t.id === ref.thread);
  if (thread === undefined) fail('The comment thread is not there: it was deleted.');
  return { open, tab, thread };
}

function ruleArgs(
  h: ScriptHost,
  args: unknown[],
): { open: Open; sheet: SheetInfo; rule: ConditionalRule } {
  const ref = args[0] as Ref;
  const open = h.open(ref.wb);
  const sheet = h.sheetOf(open, ref.sheet);
  const rule = open.book.conditionalRules(sheet.id).find((r) => r.id === ref.rule);
  if (rule === undefined) fail('The conditional format is not there: it was deleted.');
  return { open, sheet, rule };
}

function nameArgs(h: ScriptHost, args: unknown[]): { open: Open; name: DefinedName } {
  const ref = args[0] as Ref;
  const open = h.open(ref.wb);
  const name = h.nameOf(open, str(ref.name, 'A name'));
  if (name === undefined) fail(`There is no name "${ref.name}": it was deleted.`);
  return { open, name };
}

/** Operations a script gives (`workbook.ops`), checked, sheets named by name made IDs. */
function givenOps(h: ScriptHost, open: Open, list: unknown): Op[] {
  if (!Array.isArray(list))
    fail(
      'workbook.ops takes a list of operations: [{ type: "freeze", sheet: "Data", rows: 1, columns: 0 }].',
    );
  const sheets = open.book.sheets().map((s) => ({ id: s.id, name: s.name }));
  return list.map((given: unknown, index) => {
    let value = given;
    if (typeof given === 'object' && given !== null && !Array.isArray(given)) {
      const record = { ...(given as Record<string, unknown>) };
      const sheet = record['sheet'];
      if (typeof sheet === 'string' && !sheets.some((s) => s.id === sheet)) {
        const named = sheets.find((s) => s.name.toLowerCase() === sheet.toLowerCase());
        if (named !== undefined) record['sheet'] = named.id;
      }
      // A comment a script writes is the agent's, written now.
      if (record['type'] === 'addComment' || record['type'] === 'replyComment') {
        record['author'] = h.author.name;
        record['at'] = h.now();
      }
      value = record;
    }
    const checked = checkOperation(value);
    if ('problem' in checked)
      fail(`Operation ${index + 1} of ${list.length}: ${checked.problem}. Nothing was changed.`);
    const op = checked.op;
    if (op.type === 'addSheet' || op.type === 'addTab') sheets.push({ id: op.id, name: op.name });
    if (op.type === 'renameSheet') {
      const renamed = sheets.find((s) => s.id === op.sheet);
      if (renamed !== undefined) renamed.name = op.name;
    }
    return op;
  });
}

function sortKeys(r: Resolved, by: unknown): { column: number; ascending: boolean }[] {
  if (!Array.isArray(by) || by.length === 0)
    fail('sort takes the columns to sort by: [{ column: "B", ascending: false }].');
  return by.map((key: unknown) => {
    const k = optionsOf(key, 'Each sort key');
    const column = k['column'];
    let col: number | undefined;
    if (typeof column === 'string') col = columnOf(column);
    else if (typeof column === 'number' && Number.isInteger(column) && column >= 0)
      col = r.range.startCol + column;
    if (col === undefined || col < r.range.startCol || col > r.range.endCol) {
      fail(
        `Sort by a column of the range (${columnLetters(r.range.startCol)} to ${columnLetters(r.range.endCol)}), as "B", or its offset from 0; it was ${JSON.stringify(column)}.`,
      );
    }
    return { column: col, ascending: k['ascending'] !== false };
  });
}

// ─── Documents ──────────────────────────────────────────────────────────────────────────────

/** The most text ranges find gives. */
const MAX_FOUND_TEXT = 1000;
/** How many of a document's first paragraphs, and headings, its description gives. */
const FIRST_PARAGRAPHS = 5;
const MAX_OUTLINE = 50;

function docTabRef(h: ScriptHost, args: unknown[]) {
  const ref = args[0] as Ref;
  const open = h.open(ref.wb);
  return { open, tab: h.docOf(open, ref.tab) };
}

function docRef(h: ScriptHost, args: unknown[]) {
  const { open, tab } = docTabRef(h, args);
  const doc = open.book.doc(tab.id);
  return { open, tab, doc: { ...doc, paragraphs: bodyParagraphs(doc.blocks) } };
}

function paragraphRef(h: ScriptHost, args: unknown[]) {
  const ref = args[0] as Ref;
  const { open, tab, doc } = docRef(h, args);
  const index = doc.paragraphs.findIndex((p) => p.id === ref.paragraph);
  const p = doc.paragraphs[index];
  if (p === undefined) {
    fail('The paragraph is not in the document any more: read doc.paragraphs again.');
  }
  return { open, tab, doc, p, index };
}

/** A text range, its text checked to be still where it was found. */
function rangeRef(h: ScriptHost, args: unknown[]) {
  const ref = args[0] as Ref;
  const found = paragraphRef(h, args);
  const from = ref.from ?? 0;
  const to = ref.to ?? 0;
  const text = textOf(found.p);
  if (to > text.length || (ref.text !== undefined && text.slice(from, to) !== ref.text)) {
    fail(
      `The text "${clip(ref.text ?? '')}" is not where it was found any more: a change before it moved it. Find it again (doc.find), or change ranges from the last to the first.`,
    );
  }
  return { ...found, from, to };
}

/** A paragraph's text as given: no line breaks or tabs. */
function lineOf(value: unknown, what: string): string {
  const text = str(value, what);
  if (/[\n\r\t]/.test(text)) {
    fail(
      `${what} has no line breaks or tabs: a paragraph is one line of text. For more paragraphs, use insertParagraphAfter, or doc.insertMarkdown.`,
    );
  }
  return text;
}

/** An offset in a paragraph's text, from 0 to its length. */
function offset(value: unknown, what: string, length: number): number {
  const at = int(value, what, 0);
  if (at > length) fail(`${what} (${at}) is past the paragraph's end: its text is ${length} long.`);
  return at;
}

/** A style a document has, by its name in any case. */
function styleNamed(open: Open, name: unknown): string {
  const wanted = str(name, 'A style');
  const styles = open.book.docStyles();
  const found = styles.find((s) => s.name.toLowerCase() === wanted.trim().toLowerCase());
  if (found === undefined) {
    fail(`There is no style "${wanted}". The styles are: ${quoted(styles.map((s) => s.name))}.`);
  }
  return found.name;
}

const MARK_NAMES: readonly string[] = MARKS;
const SETTING_NAMES: readonly string[] = SETTINGS;

/** Marks as a script gives them: to type text with (`null` left out), or to set (`null` takes out). */
function marksArg(value: unknown, what: string, setting: boolean): Record<string, unknown> {
  if (value === undefined || value === null) return {};
  if (typeof value !== 'object' || Array.isArray(value))
    fail(`${what} takes its marks as an object.`);
  const out: Record<string, unknown> = {};
  for (const [key, mark] of Object.entries(value as Record<string, unknown>)) {
    if (!MARK_NAMES.includes(key)) {
      const near = key === 'strikethrough' || key === 'strikeThrough' ? ' (strike, here)' : '';
      fail(`There is no mark "${key}"${near}. The marks are: ${MARK_NAMES.join(', ')}.`);
    }
    if (mark === undefined || (mark === null && !setting)) continue;
    out[key] = mark;
  }
  return out;
}

/** A paragraph's settings as a script gives them, each a value or `null` to take it out. */
function settingsArg(value: unknown): ParagraphChanges {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    fail('setFormat takes its settings as an object: { align: "center" }.');
  }
  const out: Record<string, unknown> = {};
  for (const [key, setting] of Object.entries(value as Record<string, unknown>)) {
    if (!SETTING_NAMES.includes(key)) {
      fail(`A paragraph has no setting "${key}". Its settings are: ${SETTING_NAMES.join(', ')}.`);
    }
    if (setting === undefined) continue;
    if (key === 'list' && setting !== null) {
      const list = setting as Record<string, unknown>;
      if (typeof list !== 'object' || (list['kind'] !== 'bullet' && list['kind'] !== 'number')) {
        fail(
          'A list is { kind: "bullet" } or { kind: "number" }, with its level (from 0) if not 0.',
        );
      }
      out[key] = { level: 0, ...list };
      continue;
    }
    out[key] = setting;
  }
  return out as ParagraphChanges;
}

/** A paragraph as a script reads it all at once (a page's `paragraphs`, a description). */
function paragraphData(p: Paragraph, index: number, markdown: string) {
  return {
    id: p.id,
    index,
    text: textOf(p),
    style: p.style,
    list: p.list ?? null,
    label: p.label ?? null,
    runs: p.runs ?? [],
    markdown,
  };
}

/** Where a paragraph is put: after the one `after` names, or before the one `before` names. */
function anchorOf(
  doc: Doc & { paragraphs: Paragraph[] },
  options: Record<string, unknown>,
): string | null {
  const named = (value: unknown, what: string) => {
    const index =
      typeof value === 'number'
        ? value
        : doc.paragraphs.findIndex((p) => p.id === str(value, what));
    if (!Number.isInteger(index) || index < 0 || index >= doc.paragraphs.length) {
      fail(
        `${what} names no paragraph: give a paragraph, its ID or its index (from 0; the document has ${plural(doc.paragraphs.length, 'paragraph')}).`,
      );
    }
    return index;
  };
  if (options['after'] !== undefined && options['before'] !== undefined) {
    fail('Give after or before, not both.');
  }
  if (options['before'] !== undefined) {
    const index = named(options['before'], 'before');
    const id = doc.paragraphs[index]?.id;
    const previous = doc.blocks.findIndex((block) => block.id === id) - 1;
    return doc.blocks[previous]?.id ?? null;
  }
  if (options['after'] !== undefined) {
    return doc.paragraphs[named(options['after'], 'after')]?.id ?? null;
  }
  return doc.blocks.at(-1)?.id ?? null;
}

function writeDoc(h: ScriptHost, open: Open, tab: SheetInfo, doc: Doc, markdown: string): void {
  const suggesting = open.suggesting.has(tab.id);
  const preview = acceptedDoc(tab.id, doc);
  const previewView = documentMarkdown(open.book, tab.id, preview);
  if (markdown === previewView.render(preview.blocks)) return;
  const view =
    suggesting || preview === doc ? previewView : documentMarkdown(open.book, tab.id, doc);
  if (view !== previewView) view.render(doc.blocks);
  const newId = () => h.newId();
  const { blocks, added, updated } = readMarkdown(tab.id, markdown, newId, view);
  const written = writeBlocks(
    tab.id,
    doc.blocks,
    blocks,
    newId,
    textWidth(doc.page),
    view.key,
    suggesting ? visibleTextEdits : undefined,
    view.sheetTable,
  );
  if (suggesting) {
    if (written.replaceBody || added.length > 0)
      fail(
        'Suggesting supports text and paragraph breaks. This Markdown write changes inline objects.',
      );
    h.changeDocument(open, tab.id, [...updated, ...written.ops]);
    return;
  }
  if (!written.replaceBody) {
    const notes = noteWriter(tab.id, added);
    const bodyOps = written.ops.map((op) =>
      op.type === 'insertParagraphs' ? { ...op, paragraphs: notes.body(op.paragraphs) } : op,
    );
    const ops = [...updated, ...bodyOps, ...notes.ops];
    if (ops.length === 0) return;
    if (h.mode === 'script' && open.meta.access === 'edit') {
      // Keep paragraph edits when they made the intended body and can merge with other edits.
      const reverse = h.applyNow(open, ops);
      const after = open.book.doc(tab.id).blocks;
      if (
        after.length === written.whole.length &&
        written.whole.every((wanted, i) => {
          const actual = after[i];
          return actual?.id === wanted.id && bodyKey(actual) === bodyKey(wanted);
        })
      ) {
        open.ops.push(...ops);
        return;
      }
      h.applyNow(open, reverse);
    }
  }
  const notes = noteWriter(tab.id, added);
  h.change(open, [
    ...updated,
    { type: 'setDoc', sheet: tab.id, blocks: notes.body(written.whole).map(engineBlock) },
    ...notes.ops,
  ]);
}

function partMarkdown(h: ScriptHost, args: unknown[], part: DocPart, write: boolean) {
  const { open, tab, doc } = docRef(h, args);
  const previous = doc[part] ?? [];
  const view = documentMarkdown(open.book, tab.id, doc, part);
  const current = view.render(previous);
  if (!write) return current;
  const markdown = str(args[1], `The ${part} markdown`);
  if (markdown === current && (markdown !== '' || previous.length === 0)) return null;
  const newId = () => h.newId();
  const { blocks, added, updated } = readMarkdown(tab.id, markdown, newId, view, part);
  const paragraphs = blocks.flatMap((block) => {
    if (block.kind === 'table' || block.kind === 'toc') return [];
    return [
      {
        ...block,
        style: block.style === 'Normal' ? (part === 'header' ? 'Header' : 'Footer') : block.style,
      },
    ];
  });
  if (open.suggesting.has(tab.id)) {
    if (previous.length === 0 || paragraphs.length === 0 || added.length > 0) {
      fail(
        `Suggesting supports text and paragraph breaks. Creating or clearing the ${part} needs editing mode.`,
      );
    }
    const written = writeBlocks(
      tab.id,
      previous,
      paragraphs,
      newId,
      textWidth(doc.page),
      view.key,
      visibleTextEdits,
    );
    if (written.replaceBody)
      fail(
        'Suggesting supports text and paragraph breaks. This Markdown write changes inline objects.',
      );
    h.changeDocument(open, tab.id, [
      ...updated,
      ...written.ops.map((op) =>
        op.type === 'insertParagraphs' && op.after === undefined ? { ...op, in: part } : op,
      ),
    ]);
    return null;
  }
  const next =
    paragraphs.length === 0
      ? []
      : bodyParagraphs(
          writeBlocks(tab.id, previous, paragraphs, newId, textWidth(doc.page), view.key).whole.map(
            engineBlock,
          ),
        );
  const notes = noteWriter(tab.id, added);
  h.change(open, [
    ...updated,
    {
      type: 'setDocPart',
      sheet: tab.id,
      part,
      paragraphs: next.map(notes.paragraph),
    },
    ...notes.ops,
  ]);
  return null;
}

/** Insert at a body boundary, replacing the initial empty paragraph when present. */
function insertBody(
  h: ScriptHost,
  open: Open,
  tab: SheetInfo,
  doc: Doc,
  after: string | null,
  blocks: BodyBlock[],
  added: DocNote[] = [],
): { id: string }[] {
  if (blocks.length === 0) return [];
  const first = blocks[0];
  const blank = doc.blocks[0];
  if (
    open.suggesting.has(tab.id) &&
    isBlank(doc.blocks) &&
    blank?.kind === 'paragraph' &&
    first !== undefined &&
    isBodyParagraph(first)
  ) {
    const rest = blocks.slice(1);
    const notes = noteWriter(tab.id, added);
    const ids = h.changeDocument(open, tab.id, [
      ...typeParagraph(tab.id, blank.id, first),
      ...(rest.length === 0
        ? []
        : [
            {
              type: 'insertParagraphs' as const,
              sheet: tab.id,
              after: blank.id,
              paragraphs: notes.body(rest),
            },
          ]),
      ...notes.ops,
    ]);
    return [
      { id: blank.id },
      ...rest.flatMap((p) => (isBodyParagraph(p) ? [{ id: ids?.get(p.id) ?? p.id }] : [])),
    ];
  }
  const notes = noteWriter(tab.id, added);
  const body = notes.body(blocks);
  const block = body[0];
  const insert: Op =
    body.length === 1 && block?.kind === 'table'
      ? { type: 'insertTable', sheet: tab.id, after, table: block }
      : { type: 'insertParagraphs', sheet: tab.id, after: after ?? undefined, paragraphs: body };
  const ids = h.changeDocument(open, tab.id, [
    insert,
    ...notes.ops,
    ...(isBlank(doc.blocks)
      ? [
          {
            type: 'removeParagraphs' as const,
            sheet: tab.id,
            paragraphs: doc.blocks.map((p) => p.id),
          },
        ]
      : []),
  ]);
  return blocks.filter(isBodyParagraph).map((p) => ({ id: ids?.get(p.id) ?? p.id }));
}

function tableRef(h: ScriptHost, args: unknown[]) {
  const found = docRef(h, args);
  const id = (args[0] as Ref).docTable;
  const table = found.doc.blocks.find((b) => b.kind === 'table' && b.id === id);
  if (table?.kind !== 'table')
    fail('The table is not in the document any more: read doc.tables again.');
  return { ...found, table };
}

function docTableRows(value: unknown): string[][] {
  if (
    !Array.isArray(value) ||
    value.length === 0 ||
    !Array.isArray(value[0]) ||
    value[0].length === 0
  ) {
    fail('insertTable needs a nonempty rectangular grid of text, such as [["Name", "Status"]].');
  }
  const columns = value[0].length;
  return Array.from(value, (row: unknown) => {
    if (!Array.isArray(row) || row.length !== columns)
      fail('Each table row needs the same number of cells.');
    return Array.from(row, (cell: unknown) => str(cell, "The cell's text"));
  });
}

function cellParagraphs(text: string): Omit<Paragraph, 'id'>[] {
  return text.split(/\r\n?|\n/).map((line) => ({
    style: 'Normal',
    runs: line === '' ? [] : [{ text: lineOf(line, "The cell's paragraph") }],
  }));
}

function gridIndex(value: unknown, name: string, last: number): number {
  const i = int(value, name, 0);
  if (i > last) fail(`${name} (${i}) is outside the table (indexes 0 to ${last}).`);
  return i;
}

function changeTableGrid(h: ScriptHost, args: unknown[], axis: 'row' | 'column', insert: boolean) {
  const { open, tab, doc, table } = tableRef(h, args);
  const size = axis === 'row' ? table.rows.length : table.columns.length;
  const at = gridIndex(args[1], axis, insert ? size : size - 1);
  const count = args[2] === undefined ? 1 : int(args[2], 'count', 1);
  if (!insert && count > size - at) fail(`Cannot remove ${count} ${axis}s starting at ${at}.`);
  const sheet = tab.id;
  const newId = () => h.newId();
  if (!insert && count === size) {
    h.changeDocument(open, tab.id, [
      ...(doc.blocks.length === 1
        ? [
            {
              type: 'insertParagraphs' as const,
              sheet,
              paragraphs: [{ id: newId(), style: 'Normal' }],
            },
          ]
        : []),
      { type: 'removeParagraphs', sheet, paragraphs: [table.id] },
    ]);
    return null;
  }
  let op: Op;
  if (axis === 'row') {
    op = insert
      ? {
          type: 'insertTableRows',
          sheet,
          table: table.id,
          at,
          rows: newTableRows(table, at, count, newId),
        }
      : {
          type: 'removeTableRows',
          sheet,
          table: table.id,
          rows: table.rows.slice(at, at + count).map((r) => r.id),
        };
  } else {
    op = insert
      ? {
          type: 'insertTableColumns',
          sheet,
          table: table.id,
          at,
          widths: Array.from(
            { length: count },
            () => table.columns[Math.max(0, at - 1)] ?? textWidth(doc.page),
          ),
          cells: newTableColumns(table, at, count, newId),
        }
      : { type: 'removeTableColumns', sheet, table: table.id, at, count };
  }
  h.changeDocument(open, tab.id, [op]);
  return null;
}

function decideSuggestions(
  h: ScriptHost,
  args: unknown[],
  type: 'acceptSuggestions' | 'rejectSuggestions',
) {
  const { open, tab } = docRef(h, args);
  const ids = args[1];
  if (ids !== undefined && (!Array.isArray(ids) || !ids.every((id) => typeof id === 'string')))
    fail('Give an array of suggestion IDs, or omit it to decide all suggestions.');
  h.change(open, [{ type, sheet: tab.id, ...(ids === undefined ? {} : { ids }) }]);
  return null;
}

function describeDoc(open: Open, tab: SheetInfo) {
  const doc = open.book.doc(tab.id);
  const paragraphs = bodyParagraphs(doc.blocks);
  const view = documentMarkdown(open.book, tab.id, doc);
  const texts = paragraphs.map(textOf);
  return {
    name: tab.name,
    kind: 'doc' as const,
    hidden: tab.hidden,
    paragraphs: paragraphs.length,
    words: countWords(texts.join('\n')),
    outline: paragraphs
      .map((p, index) => ({ index, style: p.style, text: clip(texts[index] ?? '', 100) }))
      .filter((p) => p.style === 'Title' || p.style.startsWith('Heading '))
      .slice(0, MAX_OUTLINE),
    first: paragraphs
      .filter((_, i) => texts[i] !== '')
      .slice(0, FIRST_PARAGRAPHS)
      .map((p) => clip(paragraphMarkdown(p, view.inline), 160)),
  };
}

// ─── The methods, by their wire names ───────────────────────────────────────────────────────

type Method = (h: ScriptHost, args: unknown[]) => unknown;

const METHODS: Record<string, Method> = {
  help: (_h, [topic]) => help(typeof topic === 'string' ? topic : undefined),

  // Workbook
  'workbook.name': (h, [ref]) => h.open((ref as Ref).wb).meta.name,
  'workbook.tabs': (h, [ref]) =>
    h
      .open((ref as Ref).wb)
      .book.sheets()
      .map(brief),
  'workbook.sheets': (h, [ref]) =>
    h
      .open((ref as Ref).wb)
      .book.sheets()
      .filter((t) => t.kind === 'sheet')
      .map(brief),
  'workbook.pages': (h, [ref]) =>
    h
      .open((ref as Ref).wb)
      .book.sheets()
      .filter((t) => t.kind === 'html')
      .map(brief),
  'workbook.docs': (h, [ref]) =>
    h
      .open((ref as Ref).wb)
      .book.sheets()
      .filter((t) => t.kind === 'doc')
      .map(brief),
  'workbook.tab': (h, [ref, name]) => brief(h.tabOf(h.open((ref as Ref).wb), name)),
  'workbook.sheet': (h, [ref, name]) => brief(h.sheetOf(h.open((ref as Ref).wb), name)),
  'workbook.page': (h, [ref, name]) => brief(h.pageOf(h.open((ref as Ref).wb), name)),
  'workbook.doc': (h, [ref, name]) => brief(h.docOf(h.open((ref as Ref).wb), name)),
  'workbook.addSheet': (h, [ref, name, opts]) => {
    const open = h.open((ref as Ref).wb);
    const id = h.newId();
    h.change(open, [
      { type: 'addSheet', id, name: str(name, "The sheet's name") },
      ...placed(open, id, optionsOf(opts, 'addSheet')['at']),
    ]);
    return brief(find(open, id));
  },
  'workbook.addPage': (h, [ref, name, opts]) => {
    const open = h.open((ref as Ref).wb);
    const o = optionsOf(opts, 'addPage');
    const id = h.newId();
    const html = o['html'] === undefined ? undefined : str(o['html'], "The page's html");
    h.change(open, [
      { type: 'addTab', id, name: str(name, "The page's name"), kind: 'html' },
      ...(html === undefined ? [] : [{ type: 'setPage' as const, sheet: id, html }]),
      ...placed(open, id, o['at']),
    ]);
    return brief(find(open, id));
  },
  'workbook.addDoc': (h, [ref, name, opts]) => {
    const open = h.open((ref as Ref).wb);
    const o = optionsOf(opts, 'addDoc');
    const id = h.newId();
    const markdown =
      o['markdown'] === undefined ? undefined : str(o['markdown'], "The document's markdown");
    const add = {
      type: 'addTab' as const,
      id,
      name: str(name, "The document's name"),
      kind: 'doc' as const,
    };
    const newId = () => h.newId();
    const { blocks, added } = readMarkdown(id, markdown ?? '', newId);
    const notes = noteWriter(id, added);
    h.change(open, [
      add,
      ...(blocks.length === 0
        ? []
        : [
            {
              type: 'setDoc' as const,
              sheet: id,
              blocks: notes.body(newBlocks(blocks, 468, newId)).map(engineBlock),
            },
          ]),
      ...notes.ops,
      ...placed(open, id, o['at']),
    ]);
    return brief(find(open, id));
  },
  'workbook.range': (h, [ref, address]) => {
    h.resolve({ wb: (ref as Ref).wb, address: str(address, 'An address') });
    return null;
  },
  'workbook.describe': (h, [ref]) => {
    const open = h.open((ref as Ref).wb);
    return { name: open.meta.name, tabs: open.book.sheets().map((t) => describeTab(open, t)) };
  },
  'workbook.names': (h, [ref]) =>
    h
      .open((ref as Ref).wb)
      .book.definedNames()
      .map((n) => ({ name: n.name })),
  'workbook.addName': (h, [ref, name, refersTo, opts]) => {
    const open = h.open((ref as Ref).wb);
    const text = str(refersTo, 'What a name refers to');
    const formula = text.startsWith('=') ? text : `=${text}`;
    const named = splitSheet(formula.slice(1)).sheet;
    const sheets = open.book.sheets().filter((t) => t.kind === 'sheet');
    const sheet = named === undefined ? sheets[0] : h.sheetOf(open, named);
    if (sheet === undefined) fail('The workbook has no sheet for a name to refer to.');
    const comment = optionsOf(opts, 'addName')['comment'];
    const definition: DefinedName = {
      id: h.newId(),
      name: str(name, 'A name'),
      sheet: sheet.id,
      refersTo: formula,
    };
    if (typeof comment === 'string') definition.comment = comment;
    h.change(open, [{ type: 'setDefinedName', definition }]);
    return { name: definition.name };
  },
  'workbook.allowedSites': (h, [ref]) => h.open((ref as Ref).wb).book.allowedDomains(),
  'workbook.allowSite': (h, [ref, site]) => {
    h.change(h.open((ref as Ref).wb), [{ type: 'allowDomain', domain: str(site, 'A site') }]);
    return null;
  },
  'workbook.removeSite': (h, [ref, site]) => {
    h.change(h.open((ref as Ref).wb), [{ type: 'removeDomain', domain: str(site, 'A site') }]);
    return null;
  },
  'workbook.ops': (h, [ref, list]) => {
    const open = h.open((ref as Ref).wb);
    const ops = givenOps(h, open, list);
    h.change(
      open,
      open.meta.access !== 'edit'
        ? ops
        : suggestWorkbookEdits(
            open.book,
            ops,
            open.suggesting,
            () => h.suggestion(),
            () => h.newId(),
          ),
    );
    return null;
  },

  // Tab
  'tab.info': (h, args) => {
    const { open, tab } = tabRef(h, args);
    return tabInfo(open, tab);
  },
  'tab.id': (h, args) => tabRef(h, args).tab.id,
  'tab.name': (h, args) => tabRef(h, args).tab.name,
  'tab.kind': (h, args) => kindOf(tabRef(h, args).tab),
  'tab.index': (h, args) => {
    const { open, tab } = tabRef(h, args);
    return tabInfo(open, tab).index;
  },
  'tab.hidden': (h, args) => tabRef(h, args).tab.hidden,
  'tab.color': (h, args) => tabRef(h, args).tab.color,
  'tab.rename': (h, args) => {
    const { open, tab } = tabRef(h, args);
    h.change(open, [{ type: 'renameSheet', sheet: tab.id, name: str(args[1], 'The new name') }]);
    return null;
  },
  'tab.duplicate': (h, args) => {
    const { open, tab } = tabRef(h, args);
    const o = optionsOf(args[1], 'duplicate');
    const id = h.newId();
    h.change(open, [
      { type: 'duplicateSheet', sheet: tab.id, id },
      ...(o['name'] === undefined
        ? []
        : [{ type: 'renameSheet' as const, sheet: id, name: str(o['name'], 'name') }]),
      ...placed(open, id, o['at']),
    ]);
    return brief(find(open, id));
  },
  'tab.delete': (h, args) => {
    const { open, tab } = tabRef(h, args);
    return h.breaking(open, [{ type: 'removeSheet', sheet: tab.id }], (e) =>
      e.sheet === tab.id ? undefined : e,
    );
  },
  'tab.move': (h, args) => {
    const { open, tab } = tabRef(h, args);
    h.change(open, [{ type: 'moveSheet', sheet: tab.id, to: int(args[1], 'index', 0) }]);
    return null;
  },
  'tab.hide': (h, args) => {
    const { open, tab } = tabRef(h, args);
    h.change(open, [{ type: 'hideSheet', sheet: tab.id }]);
    return null;
  },
  'tab.show': (h, args) => {
    const { open, tab } = tabRef(h, args);
    h.change(open, [{ type: 'showSheet', sheet: tab.id }]);
    return null;
  },
  'tab.setColor': (h, args) => {
    const { open, tab } = tabRef(h, args);
    const color = args[1] === null || args[1] === undefined ? null : str(args[1], 'A colour');
    h.change(open, [{ type: 'setSheetColor', sheet: tab.id, color }]);
    return null;
  },
  'tab.copyTo': (h, args) => {
    const { open, tab } = tabRef(h, args);
    const other = h.open(str(args[1], 'A workbook'));
    const o = optionsOf(args[2], 'copyTo');
    const snapshot = open.book.copySheet(tab.id);
    const id = h.newId();
    h.change(other, [
      { type: 'pasteSheet', id, snapshot },
      ...(o['name'] === undefined
        ? []
        : [{ type: 'renameSheet' as const, sheet: id, name: str(o['name'], 'name') }]),
      ...placed(other, id, o['at']),
    ]);
    return brief(find(other, id));
  },
  'tab.comments': (h, args) => {
    const { open, tab } = tabRef(h, args);
    return open.book.comments(tab.id).map((t) => ({ id: t.id }));
  },

  // Sheet
  'sheet.range': (h, [ref, address]) => {
    const r = ref as Ref;
    h.resolve({ wb: r.wb, sheet: str(r.tab, 'A sheet'), address: str(address, 'An address') });
    return null;
  },
  'sheet.describe': (h, args) => {
    const { open, sheet } = sheetRef(h, args);
    return describeSheet(open, sheet);
  },
  'sheet.find': (h, args) => {
    const { open, sheet } = sheetRef(h, args);
    const text = str(args[1], 'What to find');
    const o = optionsOf(args[2], 'find');
    const fold = (s: string) => (o['caseSensitive'] === true ? s : s.toLowerCase());
    const wanted = fold(text);
    const within = o['within'] === undefined ? undefined : h.area(open, o['within'], sheet);
    if (within !== undefined && within.sheet.id !== sheet.id)
      fail('find looks within a range of its own sheet.');
    const found: string[] = [];
    for (const cell of open.book.cells(sheet.id)) {
      if (found.length === MAX_FOUND) break;
      if (within !== undefined) {
        const w = within.range;
        if (
          cell.row < w.startRow ||
          cell.row > w.endRow ||
          cell.col < w.startCol ||
          cell.col > w.endCol
        )
          continue;
      }
      const shown = fold(o['formulas'] === true ? cell.input : cell.display);
      if (o['exact'] === true ? shown === wanted : shown.includes(wanted))
        found.push(cellText(cell.row, cell.col));
    }
    return found;
  },
  'sheet.insertRows': (h, args) => {
    const { open, sheet } = sheetRef(h, args);
    const at = int(args[1], 'at', 1);
    const count = args[2] === undefined || args[2] === null ? 1 : int(args[2], 'count', 1);
    h.change(open, [{ type: 'insertRows', sheet: sheet.id, at: at - 1, count }]);
    return null;
  },
  'sheet.deleteRows': (h, args) => {
    const { open, sheet } = sheetRef(h, args);
    const start = int(args[1], 'at', 1) - 1;
    const count = args[2] === undefined || args[2] === null ? 1 : int(args[2], 'count', 1);
    const end = start + count - 1;
    return h.breaking(open, [{ type: 'deleteRows', sheet: sheet.id, start, end }], (e) =>
      e.sheet !== sheet.id || e.row < start
        ? e
        : e.row > end
          ? { ...e, row: e.row - count }
          : undefined,
    );
  },
  'sheet.insertColumns': (h, args) => {
    const { open, sheet } = sheetRef(h, args);
    const at = columnOf(args[1] as string | number);
    if (at === undefined)
      fail(
        `A column is its letters ("C") or its number from 1 (3); it was ${JSON.stringify(args[1])}.`,
      );
    const count = args[2] === undefined || args[2] === null ? 1 : int(args[2], 'count', 1);
    h.change(open, [{ type: 'insertColumns', sheet: sheet.id, at, count }]);
    return null;
  },
  'sheet.deleteColumns': (h, args) => {
    const { open, sheet } = sheetRef(h, args);
    const start = columnOf(args[1] as string | number);
    if (start === undefined)
      fail(
        `A column is its letters ("C") or its number from 1 (3); it was ${JSON.stringify(args[1])}.`,
      );
    const count = args[2] === undefined || args[2] === null ? 1 : int(args[2], 'count', 1);
    const end = start + count - 1;
    return h.breaking(open, [{ type: 'deleteColumns', sheet: sheet.id, start, end }], (e) =>
      e.sheet !== sheet.id || e.col < start
        ? e
        : e.col > end
          ? { ...e, col: e.col - count }
          : undefined,
    );
  },
  ...Object.fromEntries(
    (
      [
        ['sheet.hideRows', 'hideRows', 'rows'],
        ['sheet.showRows', 'showRows', 'rows'],
        ['sheet.hideColumns', 'hideColumns', 'columns'],
        ['sheet.showColumns', 'showColumns', 'columns'],
      ] as const
    ).map(([wire, type, what]): [string, Method] => [
      wire,
      (h, args) => {
        const { open, sheet } = sheetRef(h, args);
        const lines = parseLines(str(args[1], `The ${what}`), what);
        if (lines === undefined)
          fail(
            `Give the ${what} as ${what === 'rows' ? '"4:6" or "4"' : '"D:E" or "D"'}; it was ${JSON.stringify(args[1])}.`,
          );
        h.change(open, [{ type, sheet: sheet.id, start: lines[0], end: lines[1] }]);
        return null;
      },
    ]),
  ),
  'sheet.freeze': (h, args) => {
    const { open, sheet } = sheetRef(h, args);
    const rows = int(args[1], 'rows', 0);
    const columns = args[2] === undefined || args[2] === null ? 0 : int(args[2], 'columns', 0);
    h.change(open, [{ type: 'freeze', sheet: sheet.id, rows, columns }]);
    return null;
  },
  'sheet.frozen': (h, args) => {
    const { open, sheet } = sheetRef(h, args);
    const layout = open.book.layout(sheet.id);
    return { rows: layout.frozenRows, columns: layout.frozenColumns };
  },
  'sheet.tables': (h, args) => {
    const ref = args[0] as Ref;
    const open = h.open(ref.wb);
    const sheet = h.sheetOf(open, ref.tab);
    return open.book.tables(sheet.id).map((t) => ({ id: t.id, name: t.name }));
  },
  'sheet.table': (h, args) => {
    const { open, sheet } = sheetRef(h, args);
    const { table } = h.tableIn(open, sheet.id, str(args[1], "A table's name"));
    return { id: table.id, name: table.name };
  },
  'sheet.addTable': (h, args) => {
    const { open, sheet } = sheetRef(h, args);
    const at = h.area(open, args[1], sheet);
    const o = optionsOf(args[2], 'addTable');
    const id = h.newId();
    const name = o['name'] === undefined ? newTableName(open) : str(o['name'], "The table's name");
    const style =
      o['style'] === undefined
        ? tableStyleOf('Medium 2')
        : tableStyleOf(str(o['style'], "The table's style"));
    h.change(open, [
      {
        type: 'addStyledTable',
        sheet: at.sheet.id,
        id,
        range: at.range,
        name,
        hasHeader: o['hasHeader'] !== false,
        style: { preset: style },
      },
    ]);
    return { id, name };
  },
  'sheet.charts': (h, args) => {
    const { open, sheet } = sheetRef(h, args);
    return open.book.charts(sheet.id).map((c) => ({ id: c.id }));
  },
  'sheet.addChart': (h, args) => {
    const { open, sheet } = sheetRef(h, args);
    const o = optionsOf(args[1], 'addChart');
    if (o['type'] === undefined) fail(`addChart needs a type: one of ${CHART_TYPES.join(', ')}.`);
    if (o['data'] === undefined)
      fail('addChart needs its data: { data: "A1:C13" } (with its headers), or a table\'s name.');
    const spec = chartSpec(h, open, sheet, o);
    const data = chartData(h, open, sheet, o['data']);
    const size = h.size(open, sheet.id);
    let anchor: { row: number; col: number };
    if (o['at'] !== undefined) {
      const at = parseArea(str(o['at'], "The chart's place"), size);
      if (at === undefined)
        fail(`A chart's place is its top-left cell, as "F2"; it was ${JSON.stringify(o['at'])}.`);
      anchor = { row: at.startRow, col: at.startCol };
    } else if (data.sheet.id === sheet.id) {
      // Beside the data, but not in frozen rows or columns, as the app places one.
      const layout = open.book.layout(sheet.id);
      anchor = {
        row: Math.min(Math.max(data.range.startRow, layout.frozenRows), size.rows - 1),
        col: Math.min(Math.max(data.range.endCol + 2, layout.frozenColumns), size.columns - 1),
      };
    } else anchor = { row: 1, col: 1 };
    const id = h.newId();
    h.change(open, [
      {
        type: 'addChart',
        sheet: sheet.id,
        id,
        spec,
        anchor: { ...anchor, dx: 0, dy: 0 },
        width: pixels(o['width'], "The chart's width", 480),
        height: pixels(o['height'], "The chart's height", 288),
      },
    ]);
    return { id };
  },
  'sheet.conditionalFormats': (h, args) => {
    const { open, sheet } = sheetRef(h, args);
    return open.book.conditionalRules(sheet.id).map((r) => ({ id: r.id }));
  },
  'sheet.addComment': (h, args) => {
    const { open, sheet } = sheetRef(h, args);
    const at = h.area(open, args[1], sheet);
    const id = h.newId();
    h.change(open, [
      {
        type: 'addComment',
        sheet: at.sheet.id,
        row: at.range.startRow,
        col: at.range.startCol,
        id,
        author: h.author.name,
        text: str(args[2], "The comment's text"),
        at: h.now(),
      },
    ]);
    return { id };
  },

  // Page
  'page.html': (h, args) => {
    const ref = args[0] as Ref;
    const open = h.open(ref.wb);
    return withoutIds(open.book.page(h.pageOf(open, ref.tab).id).html);
  },
  'page.setHtml': (h, args) => {
    const ref = args[0] as Ref;
    const open = h.open(ref.wb);
    return writePage(h, open, h.pageOf(open, ref.tab), str(args[1], "The page's html"));
  },
  'page.editHtml': (h, args) => {
    const ref = args[0] as Ref;
    const open = h.open(ref.wb);
    const tab = h.pageOf(open, ref.tab);
    const oldText = str(args[1], 'oldText');
    const newText = str(args[2], 'newText');
    if (oldText === '') fail('editHtml needs the piece to change: oldText is empty.');
    const current = withoutIds(open.book.page(tab.id).html);
    const count = current.split(oldText).length - 1;
    if (count === 0) {
      fail(
        `The page has no "${clip(oldText)}". Read page.html, and give a piece of it exactly, its spaces and quotes as they are.`,
      );
    }
    const all = optionsOf(args[3], 'editHtml')['all'] === true;
    if (count > 1 && !all) {
      fail(
        `"${clip(oldText)}" is in the page ${count} times: give more of it, so that it is there once, or { all: true } to change each.`,
      );
    }
    const next = all
      ? current.split(oldText).join(newText)
      : current.replace(oldText, () => newText);
    return writePage(h, open, tab, next);
  },

  // Doc
  'doc.paragraphs': (h, args) => {
    const { open, tab, doc } = docRef(h, args);
    const view = documentMarkdown(open.book, tab.id, doc);
    return doc.paragraphs.map((p, i) => paragraphData(p, i, paragraphMarkdown(p, view.inline)));
  },
  'doc.paragraph': (h, [ref, idOrIndex]) => {
    const { doc } = docRef(h, [ref]);
    const p =
      typeof idOrIndex === 'number'
        ? doc.paragraphs[idOrIndex]
        : doc.paragraphs.find((q) => q.id === str(idOrIndex, "A paragraph's ID or index"));
    if (p === undefined) {
      fail(
        `There is no paragraph ${JSON.stringify(idOrIndex)}: the document has ${plural(doc.paragraphs.length, 'paragraph')} (indexes from 0).`,
      );
    }
    return { id: p.id };
  },
  'doc.text': (h, args) => {
    const { tab, doc } = docRef(h, args);
    return bodyParagraphs(acceptedDoc(tab.id, doc).blocks).map(textOf).join('\n');
  },
  'doc.markdown': (h, args) => {
    const { open, tab, doc } = docRef(h, args);
    const preview = acceptedDoc(tab.id, doc);
    return documentMarkdown(open.book, tab.id, preview).render(preview.blocks);
  },
  'doc.suggesting': (h, args) => {
    const { open, tab } = docTabRef(h, args);
    return open.suggesting.has(tab.id);
  },
  'doc.setSuggesting': (h, args) => {
    const { open, tab } = docTabRef(h, args);
    if (typeof args[1] !== 'boolean') fail('Set doc.suggesting to true or false.');
    if (args[1]) open.suggesting.add(tab.id);
    else open.suggesting.delete(tab.id);
    return null;
  },
  'doc.suggestions': (h, args) => suggestionsOf(docRef(h, args).doc),
  'doc.acceptSuggestions': (h, args) => decideSuggestions(h, args, 'acceptSuggestions'),
  'doc.rejectSuggestions': (h, args) => decideSuggestions(h, args, 'rejectSuggestions'),
  'doc.setMarkdown': (h, args) => {
    const { open, tab, doc } = docRef(h, args);
    writeDoc(h, open, tab, doc, str(args[1], 'The markdown'));
    return null;
  },
  'doc.insertMarkdown': (h, args) => {
    const { open, tab, doc } = docRef(h, args);
    const after = anchorOf(doc, optionsOf(args[2], 'insertMarkdown'));
    const newId = () => h.newId();
    const { blocks, added } = readMarkdown(tab.id, str(args[1], 'The markdown'), newId);
    return insertBody(
      h,
      open,
      tab,
      doc,
      after,
      newBlocks(blocks, textWidth(doc.page), newId),
      added,
    );
  },
  'doc.appendParagraph': (h, args) => {
    const { open, tab, doc } = docRef(h, args);
    const text = lineOf(args[1], "The paragraph's text");
    const o = optionsOf(args[2], 'appendParagraph');
    const style = o['style'] === undefined ? 'Normal' : styleNamed(open, o['style']);
    const p: Paragraph = { id: h.newId(), style, runs: text === '' ? [] : [{ text }] };
    return insertBody(h, open, tab, doc, doc.blocks.at(-1)?.id ?? null, [p])[0];
  },
  'doc.page': (h, args) => pageOf(docRef(h, args).doc.page),
  'doc.setPage': (h, args) => {
    const { open, tab, doc } = docRef(h, args);
    const changes = pageChanges(doc.page, optionsOf(args[1], 'setPage'));
    if (Object.keys(changes).length > 0)
      h.change(open, [{ type: 'setDocPage', sheet: tab.id, ...changes }]);
    return null;
  },
  'doc.header': (h, args) => partMarkdown(h, args, 'header', false),
  'doc.footer': (h, args) => partMarkdown(h, args, 'footer', false),
  'doc.setHeader': (h, args) => partMarkdown(h, args, 'header', true),
  'doc.setFooter': (h, args) => partMarkdown(h, args, 'footer', true),
  'doc.tables': (h, args) =>
    docRef(h, args)
      .doc.blocks.filter((b) => b.kind === 'table')
      .map(({ id }) => ({ id })),
  'doc.insertSheetTable': (h, args) => {
    const { open, tab, doc } = docRef(h, args);
    const ref = str(args[1], 'The range').trim();
    const options = optionsOf(args[2], 'insertSheetTable');
    const formatting = options['formatting'] ?? true;
    if (typeof formatting !== 'boolean') fail('formatting must be true or false.');
    const anchor = options['after'];
    const after =
      typeof anchor === 'string' && doc.blocks.some((b) => b.id === anchor)
        ? anchor
        : anchorOf(doc, options);
    h.changeDocument(open, tab.id, [
      {
        type: 'insertParagraphs',
        sheet: tab.id,
        after,
        paragraphs: [{ kind: 'sheetTable', id: h.newId(), ref, formatting }],
      },
    ]);
    return null;
  },
  'doc.insertTable': (h, args) => {
    const { open, tab, doc } = docRef(h, args);
    const rows = docTableRows(args[1]);
    const options = optionsOf(args[2], 'insertTable');
    const after = anchorOf(doc, options);
    const count = rows[0]?.length ?? 0;
    const widths =
      options['widths'] ?? Array.from({ length: count }, () => textWidth(doc.page) / count);
    if (
      !Array.isArray(widths) ||
      widths.length !== count ||
      !widths.every((w) => typeof w === 'number' && Number.isFinite(w) && w > 0)
    ) {
      fail('Give one positive width in points for each column.');
    }
    const style = options['style'];
    const newId = () => h.newId();
    const table: DocTable = {
      id: newId(),
      columns: widths,
      ...(style === undefined ? {} : { style: str(style, "The table's style") }),
      rows: rows.map((row, r) => ({
        id: newId(),
        ...(r === 0 && options['header'] === true ? { header: true } : {}),
        cells: row.map((cell) => newCell(cellParagraphs(cell), newId)),
      })),
    };
    insertBody(h, open, tab, doc, after, [{ ...table, kind: 'table' }]);
    return { id: table.id };
  },
  'docTable.rows': (h, args) =>
    tableGrid(tableRef(h, args).table, '', (cell) => cell.paragraphs.map(textOf).join('\n')),
  'docTable.style': (h, args) => tableRef(h, args).table.style ?? 'Table Grid',
  'docTable.widths': (h, args) => tableRef(h, args).table.columns,
  'docTable.setCellText': (h, args) => {
    const { open, tab, table } = tableRef(h, args);
    const row = gridIndex(args[1], 'row', table.rows.length - 1);
    const col = gridIndex(args[2], 'column', table.columns.length - 1);
    const found = placedCells(table).find(
      (p) =>
        p.row <= row &&
        p.row + (p.cell.rowSpan ?? 1) > row &&
        p.col <= col &&
        p.col + (p.cell.span ?? 1) > col,
    );
    if (found === undefined) fail('There is no cell at that position.');
    const previous = found.cell.paragraphs;
    const next = cellParagraphs(str(args[3], "The cell's text"));
    const sheet = tab.id;
    const ops = previous
      .slice(0, next.length)
      .flatMap((p, i) => textEdits(sheet, p, textOf(next[i] ?? {})));
    if (next.length > previous.length) {
      ops.push({
        type: 'insertParagraphs',
        sheet,
        after: previous.at(-1)?.id,
        paragraphs: next.slice(previous.length).map((p) => ({ ...p, id: h.newId() })),
      });
    }
    if (previous.length > next.length) {
      ops.push({
        type: 'removeParagraphs',
        sheet,
        paragraphs: previous.slice(next.length).map((p) => p.id),
      });
    }
    h.changeDocument(open, tab.id, ops);
    return null;
  },
  'docTable.insertRows': (h, args) => changeTableGrid(h, args, 'row', true),
  'docTable.removeRows': (h, args) => changeTableGrid(h, args, 'row', false),
  'docTable.insertColumns': (h, args) => changeTableGrid(h, args, 'column', true),
  'docTable.removeColumns': (h, args) => changeTableGrid(h, args, 'column', false),
  'doc.find': (h, args) => {
    const { doc } = docRef(h, args);
    const text = str(args[1], 'The text to find');
    if (text === '') fail('find needs the text to find: it is empty.');
    return findIn(doc.paragraphs, text, optionsOf(args[2], 'find'), MAX_FOUND_TEXT);
  },
  'doc.replace': (h, args) => {
    const { open, tab, doc } = docRef(h, args);
    const text = str(args[1], 'The text to find');
    if (text === '') fail('replace needs the text to find: it is empty.');
    const replacement = lineOf(args[2], 'The replacement');
    const o = optionsOf(args[3], 'replace');
    const found = findIn(doc.paragraphs, text, o, Number.MAX_SAFE_INTEGER);
    if (found.length > 1 && o['all'] !== true) {
      fail(
        `"${clip(text)}" is in the document ${found.length} times: give more of it, so that it is there once, or { all: true } to replace each.`,
      );
    }
    h.changeDocument(open, tab.id, replaceEdits(tab.id, doc.paragraphs, found, replacement));
    return found.length;
  },
  'doc.styles': (h, args) => {
    docRef(h, args);
    return h.open((args[0] as Ref).wb).book.docStyles();
  },
  'doc.describe': (h, args) => {
    const { open, tab } = docRef(h, args);
    return describeDoc(open, tab);
  },

  // Paragraph
  'paragraph.info': (h, args) => {
    const { p } = paragraphRef(h, args);
    return { id: p.id, style: p.style, text: clip(textOf(p), 100) };
  },
  'paragraph.index': (h, args) => paragraphRef(h, args).index,
  'paragraph.text': (h, args) => textOf(paragraphRef(h, args).p),
  'paragraph.style': (h, args) => paragraphRef(h, args).p.style,
  'paragraph.list': (h, args) => paragraphRef(h, args).p.list ?? null,
  'paragraph.label': (h, args) => paragraphRef(h, args).p.label ?? null,
  'paragraph.runs': (h, args) => paragraphRef(h, args).p.runs ?? [],
  'paragraph.markdown': (h, args) => {
    const { open, tab, doc, p } = paragraphRef(h, args);
    return paragraphMarkdown(p, documentMarkdown(open.book, tab.id, doc).inline);
  },
  ...Object.fromEntries(
    (
      [
        'align',
        'indentLeft',
        'indentRight',
        'indentFirst',
        'spaceBefore',
        'spaceAfter',
        'lineSpacing',
      ] as const
    ).map((name): [string, Method] => [
      `paragraph.${name}`,
      (h, args) => {
        const { open, p } = paragraphRef(h, args);
        const style = open.book.docStyles().find((s) => s.name === p.style);
        return shownSettings(p, style)[name];
      },
    ]),
  ),
  'paragraph.setText': (h, args) => {
    const { open, tab, p } = paragraphRef(h, args);
    const edit = open.suggesting.has(tab.id) ? visibleTextEdits : textEdits;
    h.changeDocument(open, tab.id, edit(tab.id, p, lineOf(args[1], "The paragraph's text")));
    return null;
  },
  'paragraph.insertText': (h, args) => {
    const { open, tab, p } = paragraphRef(h, args);
    const at = offset(args[1], 'at', textOf(p).length);
    const text = lineOf(args[2], 'The text');
    if (text === '') return null;
    const marks = args[3] === undefined ? undefined : marksArg(args[3], 'insertText', false);
    h.changeDocument(open, tab.id, [
      {
        type: 'insertText',
        sheet: tab.id,
        paragraph: p.id,
        at,
        text,
        ...(marks === undefined ? {} : { marks }),
      },
    ]);
    return null;
  },
  'paragraph.appendText': (h, args) => {
    const { open, tab, p } = paragraphRef(h, args);
    const text = lineOf(args[1], 'The text');
    if (text === '') return null;
    const marks = args[2] === undefined ? undefined : marksArg(args[2], 'appendText', false);
    h.changeDocument(open, tab.id, [
      {
        type: 'insertText',
        sheet: tab.id,
        paragraph: p.id,
        at: textOf(p).length,
        text,
        ...(marks === undefined ? {} : { marks }),
      },
    ]);
    return null;
  },
  'paragraph.setStyle': (h, args) => {
    const { open, tab, p } = paragraphRef(h, args);
    const style = styleNamed(open, args[1]);
    if (style !== p.style)
      h.changeDocument(open, tab.id, [
        { type: 'setParagraph', sheet: tab.id, paragraph: p.id, style },
      ]);
    return null;
  },
  'paragraph.setFormat': (h, args) => {
    const { open, tab, p } = paragraphRef(h, args);
    const settings = settingsArg(args[1]);
    if (Object.keys(settings).length > 0) {
      h.changeDocument(open, tab.id, [
        { type: 'setParagraph', sheet: tab.id, paragraph: p.id, settings },
      ]);
    }
    return null;
  },
  'paragraph.formatText': (h, args) => {
    const { open, tab, p } = paragraphRef(h, args);
    const length = textOf(p).length;
    const from = offset(args[1], 'from', length);
    const to = offset(args[2], 'to', length);
    if (to < from) fail(`to (${to}) is before from (${from}).`);
    const marks = marksArg(args[3], 'formatText', true) as MarkChanges;
    if (to > from && Object.keys(marks).length > 0) {
      h.changeDocument(open, tab.id, [
        { type: 'formatText', sheet: tab.id, paragraph: p.id, from, to, marks },
      ]);
    }
    return null;
  },
  'paragraph.setLink': (h, args) => {
    const { open, tab, p } = paragraphRef(h, args);
    const length = textOf(p).length;
    const from = offset(args[1], 'from', length);
    const to = offset(args[2], 'to', length);
    if (to < from) fail(`to (${to}) is before from (${from}).`);
    const link = args[3] === null ? null : str(args[3], 'The link');
    if (to > from)
      h.changeDocument(open, tab.id, [
        { type: 'formatText', sheet: tab.id, paragraph: p.id, from, to, marks: { link } },
      ]);
    return null;
  },
  'paragraph.insertCellValue': (h, args) => {
    const { open, tab, p } = paragraphRef(h, args);
    const at = offset(args[1], 'at', textOf(p).length);
    const address = str(args[2], 'The cell address');
    const parsed = splitSheet(address);
    if (!parsed.sheet || !/^\$?[A-Za-z]{1,3}\$?[1-9]\d*$/.test(parsed.rest))
      fail('Give one cell with its sheet, such as "Data!B2".');
    const resolved = h.resolve({ wb: open.meta.id, address });
    const ref = `${sheetPrefix(resolved.sheet.name)}!${rangeA1(resolved.range)}`;
    h.changeDocument(open, tab.id, [
      {
        type: 'insertText',
        sheet: tab.id,
        paragraph: p.id,
        at,
        text: OBJECT,
        marks: { object: { kind: 'cell', ref } },
      },
    ]);
    return null;
  },
  'paragraph.insertParagraphAfter': (h, args) => {
    const { open, tab, p } = paragraphRef(h, args);
    const text = lineOf(args[1], "The paragraph's text");
    const o = optionsOf(args[2], 'insertParagraphAfter');
    const id = h.newId();
    if (o['style'] !== undefined) {
      const style = styleNamed(open, o['style']);
      h.changeDocument(open, tab.id, [
        {
          type: 'insertParagraphs',
          sheet: tab.id,
          after: p.id,
          paragraphs: [{ id, style, runs: text === '' ? [] : [{ text }] }],
        },
      ]);
      return { id };
    }
    // As Enter at its end, then typing: its style (or the one after it) and its list.
    h.changeDocument(open, tab.id, [
      { type: 'splitParagraph', sheet: tab.id, paragraph: p.id, at: textOf(p).length, id },
      ...(p.columnBreakBefore
        ? [
            {
              type: 'setParagraph' as const,
              sheet: tab.id,
              paragraph: id,
              settings: { columnBreakBefore: null },
            },
          ]
        : []),
      ...(text === ''
        ? []
        : [{ type: 'insertText' as const, sheet: tab.id, paragraph: id, at: 0, text }]),
    ]);
    return { id };
  },
  'paragraph.delete': (h, args) => {
    const { open, tab, doc, p } = paragraphRef(h, args);
    if (doc.paragraphs.length > 1) {
      h.changeDocument(open, tab.id, [
        { type: 'removeParagraphs', sheet: tab.id, paragraphs: [p.id] },
      ]);
      return null;
    }
    // A document keeps one paragraph: the last is emptied, Normal.
    const clear: ParagraphChanges = {};
    for (const key of SETTINGS) if (p[key] !== undefined) clear[key] = null;
    if (p.columnBreakBefore === true) clear.columnBreakBefore = null;
    if (p.pageBreakBefore === true) clear.pageBreakBefore = null;
    h.changeDocument(open, tab.id, [
      ...(open.suggesting.has(tab.id) ? visibleTextEdits : textEdits)(tab.id, p, ''),
      ...(p.style === 'Normal' && Object.keys(clear).length === 0
        ? []
        : [
            {
              type: 'setParagraph' as const,
              sheet: tab.id,
              paragraph: p.id,
              style: 'Normal',
              settings: clear,
            },
          ]),
    ]);
    return null;
  },
  'paragraph.comment': (h, args) => {
    const { open, tab, p } = paragraphRef(h, args);
    const length = textOf(p).length;
    const from = offset(args[1], 'from', length);
    const to = offset(args[2], 'to', length);
    if (to < from) fail(`to (${to}) is before from (${from}).`);
    const id = h.newId();
    h.change(open, [
      {
        type: 'addComment',
        sheet: tab.id,
        id,
        author: h.author.name,
        at: h.now(),
        text: str(args[3], "The comment's text"),
        from: { paragraph: p.id, at: from },
        to: { paragraph: p.id, at: to },
      },
    ]);
    return { id };
  },
  'paragraph.range': (h, args) => {
    const { p } = paragraphRef(h, args);
    const length = textOf(p).length;
    const from = args[1] === undefined ? 0 : offset(args[1], 'from', length);
    const to = args[2] === undefined ? length : offset(args[2], 'to', length);
    if (to < from) fail(`to (${to}) is before from (${from}).`);
    return { from, to, text: textOf(p).slice(from, to) };
  },

  // TextRange
  'textRange.text': (h, args) => {
    const ref = args[0] as Ref;
    const { p } = paragraphRef(h, args);
    return textOf(p).slice(ref.from ?? 0, ref.to ?? 0);
  },
  'textRange.setFormat': (h, args) => {
    const { open, tab, p, from, to } = rangeRef(h, args);
    const marks = marksArg(args[1], 'setFormat', true) as MarkChanges;
    if (to > from && Object.keys(marks).length > 0) {
      h.changeDocument(open, tab.id, [
        { type: 'formatText', sheet: tab.id, paragraph: p.id, from, to, marks },
      ]);
    }
    return null;
  },
  'textRange.replace': (h, args) => {
    const { open, tab, p, from, to } = rangeRef(h, args);
    h.changeDocument(
      open,
      tab.id,
      replaceEdits(tab.id, [p], [{ paragraph: p.id, from, to }], lineOf(args[1], 'The text')),
    );
    return null;
  },
  'textRange.delete': (h, args) => {
    const { open, tab, p, from, to } = rangeRef(h, args);
    h.changeDocument(open, tab.id, replaceEdits(tab.id, [p], [{ paragraph: p.id, from, to }], ''));
    return null;
  },

  // Range
  'range.address': (h, args) => h.addressOf(rangeArgs(h, args)),
  'range.sheet': (h, args) => brief(rangeArgs(h, args).sheet),
  'range.rowCount': (h, args) => {
    const { range } = rangeArgs(h, args);
    return range.endRow - range.startRow + 1;
  },
  'range.columnCount': (h, args) => {
    const { range } = rangeArgs(h, args);
    return range.endCol - range.startCol + 1;
  },
  'range.values': (h, args) =>
    h.read(rangeArgs(h, args)).map((row) => row.map((c) => plain(c.value))),
  'range.formulas': (h, args) =>
    h
      .read(rangeArgs(h, args))
      .map((row) => row.map((c) => (c.input?.startsWith('=') === true ? c.input : plain(c.value)))),
  'range.text': (h, args) => h.read(rangeArgs(h, args)).map((row) => row.map((c) => c.display)),
  'range.formats': (h, args) =>
    h.read(rangeArgs(h, args)).map((row) => row.map((c) => formatOf(c.format))),
  'range.setValues': (h, args) => {
    const r = rangeArgs(h, args);
    h.change(r.open, typing(h, r, args[1]));
    return null;
  },
  'range.clear': (h, args) => {
    const r = rangeArgs(h, args);
    const what =
      h.mode === 'page' ? 'contents' : args[1] === undefined || args[1] === null ? 'all' : args[1];
    if (what !== 'all' && what !== 'contents' && what !== 'formats')
      fail('clear takes "all", "contents" or "formats".');
    h.change(r.open, [
      { type: 'clearSelection', sheet: r.sheet.id, ranges: [r.range], mode: what },
    ]);
    return null;
  },
  'range.setFormat': (h, args) => {
    const r = rangeArgs(h, args);
    const format = formatPatch(args[1] as Format);
    if (Object.keys(format).length > 0)
      h.change(r.open, [{ type: 'setFormat', sheet: r.sheet.id, range: r.range, format }]);
    return null;
  },
  'range.setNumberFormat': (h, args) => {
    const r = rangeArgs(h, args);
    const format = numberFormatOf(str(args[1], 'A number format'));
    h.change(r.open, [
      { type: 'setFormat', sheet: r.sheet.id, range: r.range, format: { numberFormat: format } },
    ]);
    return null;
  },
  'range.setStyle': (h, args) => {
    const r = rangeArgs(h, args);
    h.change(r.open, [
      {
        type: 'applyCellStyle',
        sheet: r.sheet.id,
        range: r.range,
        style: cellStyleOf(args[1] as string),
      },
    ]);
    return null;
  },
  'range.setBorders': (h, args) => {
    const r = rangeArgs(h, args);
    const { preset, pen } = borderOf(
      str(args[1], 'Where the lines go'),
      optionsOf(args[2], 'setBorders') as never,
    );
    h.change(r.open, [
      { type: 'applyBorderPreset', sheet: r.sheet.id, range: r.range, preset, pen },
    ]);
    return null;
  },
  'range.merge': (h, args) => {
    const r = rangeArgs(h, args);
    const how = optionsOf(args[1], 'merge')['across'] === true ? 'horizontally' : 'all';
    h.change(r.open, [{ type: 'merge', sheet: r.sheet.id, range: r.range, how }]);
    return null;
  },
  'range.unmerge': (h, args) => {
    const r = rangeArgs(h, args);
    h.change(r.open, [{ type: 'unmerge', sheet: r.sheet.id, range: r.range }]);
    return null;
  },
  'range.setColumnWidth': (h, args) => {
    const r = rangeArgs(h, args);
    const width = Math.round(pixels(args[1], 'A width', 0));
    h.change(r.open, [
      {
        type: 'setColumnWidth',
        sheet: r.sheet.id,
        start: r.range.startCol,
        end: r.range.endCol,
        width,
      },
    ]);
    return null;
  },
  'range.setRowHeight': (h, args) => {
    const r = rangeArgs(h, args);
    const height = Math.round(pixels(args[1], 'A height', 0));
    h.change(r.open, [
      {
        type: 'setRowHeight',
        sheet: r.sheet.id,
        start: r.range.startRow,
        end: r.range.endRow,
        height,
      },
    ]);
    return null;
  },
  'range.autofitColumns': (h, args) => {
    const r = rangeArgs(h, args);
    h.change(r.open, autofit(r));
    return null;
  },
  'range.addConditionalFormat': (h, args) => {
    const r = rangeArgs(h, args);
    const effect = conditionalEffect(optionsOf(args[1], 'addConditionalFormat'));
    const id = h.newId();
    h.change(r.open, [
      {
        type: 'setConditionalRule',
        sheet: r.sheet.id,
        rule: { id, ranges: [r.range], anchor: onlyCell(r), effect },
      },
    ]);
    return { id, sheet: r.sheet.id };
  },
  'range.setValidation': (h, args) => {
    const r = rangeArgs(h, args);
    const rule =
      args[1] === null
        ? null
        : validationOf(optionsOf(args[1], 'setValidation'), (address) => {
            const at = h.area(r.open, address, r.sheet);
            return { sheet: at.sheet.id, range: at.range };
          });
    h.change(r.open, [
      {
        type: 'setDataValidation',
        sheet: r.sheet.id,
        range: r.range,
        ...(rule === null ? {} : { rule }),
      },
    ]);
    return null;
  },
  'range.setCheckboxes': (h, args) => {
    const r = rangeArgs(h, args);
    h.change(r.open, [
      { type: 'setCheckboxes', sheet: r.sheet.id, ranges: [r.range], enabled: args[1] !== false },
    ]);
    return null;
  },
  'range.setNote': (h, args) => {
    const r = rangeArgs(h, args);
    const text = args[1] === null ? null : str(args[1], "The note's text");
    h.change(r.open, [{ type: 'setNote', sheet: r.sheet.id, ...onlyCell(r), text }]);
    return null;
  },
  'range.setLink': (h, args) => {
    const r = rangeArgs(h, args);
    const url = args[1] === null ? null : str(args[1], 'A link');
    const text =
      args[2] === undefined || args[2] === null ? undefined : str(args[2], "The link's text");
    h.change(r.open, [
      {
        type: 'setLink',
        sheet: r.sheet.id,
        ...onlyCell(r),
        url,
        ...(text === undefined ? {} : { text }),
      },
    ]);
    return null;
  },
  'range.sort': (h, args) => {
    const r = rangeArgs(h, args);
    const keys = sortKeys(r, args[1]);
    const hasHeader = optionsOf(args[2], 'sort')['hasHeader'] === true;
    h.change(r.open, [{ type: 'sortRange', sheet: r.sheet.id, range: r.range, keys, hasHeader }]);
    return null;
  },
  'range.copyTo': (h, args) => {
    const r = rangeArgs(h, args);
    const to = h.area(r.open, args[1], r.sheet);
    const dest = {
      startRow: to.range.startRow,
      startCol: to.range.startCol,
      endRow: to.range.startRow + r.range.endRow - r.range.startRow,
      endCol: to.range.startCol + r.range.endCol - r.range.startCol,
    };
    const size = h.size(r.open, to.sheet.id);
    if (dest.endRow >= size.rows || dest.endCol >= size.columns) {
      fail('The copy would go off the sheet.');
    }
    const only = optionsOf(args[2], 'copyTo')['only'];
    if (only !== undefined && only !== 'values' && only !== 'formats') {
      fail('copyTo\'s only is "values" or "formats".');
    }
    const ops =
      only === 'values'
        ? valuesOf(h.read(r)).flatMap((row, i) =>
            row.map((input, j): Op => ({
              type: 'setCell',
              sheet: to.sheet.id,
              row: dest.startRow + i,
              col: dest.startCol + j,
              input,
            })),
          )
        : pasted(r.open.book.copyRange(r.sheet.id, r.range), to.sheet.id, dest, only === undefined);
    h.change(r.open, ops);
    return { sheet: to.sheet.id, address: areaText(dest, size) };
  },

  // Table
  'table.info': (h, args) => {
    const { table, sheet, open } = tableArgs(h, args);
    return {
      name: table.name,
      address: h.addressOf({ sheet, range: table.range, size: h.size(open, sheet.id) }),
    };
  },
  'table.id': (h, args) => tableArgs(h, args).table.id,
  'table.name': (h, args) => tableArgs(h, args).table.name,
  'table.headers': (h, args) => tableArgs(h, args).table.columns.map((c) => c.name),
  'table.rows': (h, args) => {
    const { open, sheet, table } = tableArgs(h, args);
    return tableRows(h, open, sheet, table);
  },
  'table.column': (h, args) => {
    const ref = args[0] as Ref;
    h.resolve({ ...ref, part: 'column', header: str(args[1], 'A header') });
    return null;
  },
  'table.addRows': addRows,
  'table.addColumn': addColumn,
  'table.rename': (h, args) => {
    const { open, table } = tableArgs(h, args);
    h.change(open, [{ type: 'renameTable', table: table.id, name: str(args[1], 'The new name') }]);
    return null;
  },
  'table.setStyle': (h, args) => {
    const { open, table } = tableArgs(h, args);
    const preset = tableStyleOf(str(args[1], "The table's style"));
    h.change(open, [{ type: 'setTableStyle', table: table.id, style: { ...table.style, preset } }]);
    return null;
  },
  'table.resize': (h, args) => {
    const { open, table, sheet } = tableArgs(h, args);
    const at = h.area(open, args[1], sheet);
    if (at.sheet.id !== sheet.id) fail('A table is resized on its own sheet.');
    if (at.range.startRow !== table.range.startRow && table.hasHeader) {
      fail(
        `A table keeps its header in row ${table.range.startRow + 1}: start the new address there.`,
      );
    }
    h.change(open, [{ type: 'resizeTable', table: table.id, range: at.range }]);
    return null;
  },
  'table.delete': (h, args) => {
    const { open, table } = tableArgs(h, args);
    h.change(open, [{ type: 'removeTable', table: table.id }]);
    return null;
  },

  // Chart
  'chart.info': (h, args) => chartInfo(chartArgs(h, args).chart),
  'chart.type': (h, args) => chartInfo(chartArgs(h, args).chart).type,
  'chart.title': (h, args) => chartInfo(chartArgs(h, args).chart).title,
  'chart.at': (h, args) => chartInfo(chartArgs(h, args).chart).at,
  'chart.update': (h, args) => {
    const { open, sheet, chart } = chartArgs(h, args);
    const o = optionsOf(args[1], 'update');
    const ops: Op[] = [];
    const specKeys = [
      'type',
      'data',
      'seriesByRows',
      'title',
      'stacked',
      'legend',
      'xAxisTitle',
      'yAxisTitle',
      'colors',
    ];
    if (specKeys.some((k) => o[k] !== undefined)) {
      ops.push({
        type: 'updateChart',
        chart: chart.id,
        spec: chartSpec(h, open, sheet, o, chart.spec),
      });
    }
    if (o['at'] !== undefined || o['width'] !== undefined || o['height'] !== undefined) {
      let anchor = chart.anchor;
      if (o['at'] !== undefined) {
        const at = parseArea(str(o['at'], "The chart's place"), h.size(open, sheet.id));
        if (at === undefined) fail(`A chart's place is its top-left cell, as "F2".`);
        anchor = { row: at.startRow, col: at.startCol, dx: 0, dy: 0 };
      }
      ops.push({
        type: 'moveChart',
        chart: chart.id,
        anchor,
        width: pixels(o['width'], "The chart's width", chart.width),
        height: pixels(o['height'], "The chart's height", chart.height),
      });
    }
    h.change(open, ops);
    return null;
  },
  'chart.delete': (h, args) => {
    const { open, chart } = chartArgs(h, args);
    h.change(open, [{ type: 'removeChart', chart: chart.id }]);
    return null;
  },

  // NamedRange
  'namedRange.refersTo': (h, args) => nameArgs(h, args).name.refersTo,
  'namedRange.range': (h, args) => {
    const { open, name } = nameArgs(h, args);
    const found = h.nameRange(open, name);
    return found === undefined
      ? null
      : { sheet: found.sheet.id, address: areaText(found.range, h.size(open, found.sheet.id)) };
  },
  'namedRange.delete': (h, args) => {
    const { open, name } = nameArgs(h, args);
    return h.breaking(open, [{ type: 'removeDefinedName', id: name.id }]);
  },

  // ConditionalFormat
  'conditionalFormat.range': (h, args) => {
    const { open, sheet, rule } = ruleArgs(h, args);
    const range = rule.ranges[0] ?? { startRow: 0, startCol: 0, endRow: 0, endCol: 0 };
    return { sheet: sheet.id, address: areaText(range, h.size(open, sheet.id)) };
  },
  'conditionalFormat.type': (h, args) => conditionalType(ruleArgs(h, args).rule.effect),
  'conditionalFormat.delete': (h, args) => {
    const { open, sheet, rule } = ruleArgs(h, args);
    h.change(open, [{ type: 'removeConditionalRule', sheet: sheet.id, id: rule.id }]);
    return null;
  },

  // Thread
  'thread.at': (h, args) => {
    const { open, tab, thread } = threadArgs(h, args);
    if (tab.kind === 'html') return elementAt(open.book.page(tab.id).html, thread.element);
    if (tab.kind === 'doc') return commentAt(open.book.doc(tab.id), thread);
    return cellText(thread.row, thread.col);
  },
  'thread.resolved': (h, args) => threadArgs(h, args).thread.resolved,
  'thread.messages': (h, args) =>
    threadArgs(h, args).thread.messages.map((m) => ({
      author: m.author,
      text: m.text,
      time: new Date(m.at).toISOString(),
    })),
  'thread.reply': (h, args) => {
    const { open, thread } = threadArgs(h, args);
    h.change(open, [
      {
        type: 'replyComment',
        thread: thread.id,
        id: h.newId(),
        author: h.author.name,
        text: str(args[1], "The reply's text"),
        at: h.now(),
      },
    ]);
    return null;
  },
  'thread.resolve': (h, args) => {
    const { open, thread } = threadArgs(h, args);
    h.change(open, [{ type: 'resolveThread', thread: thread.id, resolved: true }]);
    return null;
  },
};

/** What a page may call (api.d.ts's Page* interfaces). */
const PAGE_METHODS = new Set([
  'workbook.name',
  'workbook.sheets',
  'tab.name',
  'sheet.tables',
  'range.address',
  'range.rowCount',
  'range.columnCount',
  'range.values',
  'range.formulas',
  'range.text',
  'range.setValues',
  'range.clear',
  'table.name',
  'table.headers',
  'table.rows',
  'table.addRows',
  'doc.text',
  'doc.markdown',
  'doc.paragraphs',
]);

/** Every wire method, for AGENTS.md and the tests. */
export const WIRE_METHODS: readonly string[] = Object.keys(METHODS);
export const PAGE_WIRE_METHODS: readonly string[] = [...PAGE_METHODS];
