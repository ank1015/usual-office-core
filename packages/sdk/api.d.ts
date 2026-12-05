// The API of Usual Office's scripts: what an agent's script, run by the MCP tool `run`, works
// with; and, a part of it, what a page's own JavaScript reads and changes its workbook's cells
// with (`workbook`, marked "Pages:" below). help() gives this file, one part of it, or a guide.
//
// Addresses are as people write them: "B3", "A1:D20", "A:C", "2:5", "Data!A1:B9",
// "'My sheet'!A1", or a defined name. Rows and columns given as numbers are counted from 1, as
// the sheet labels them, except where a method says "offset" (from 0, inside a range).

// ─── In a script ────────────────────────────────────────────────────────────────────────────

/** The files this agent may open. */
declare const workbooks: Workbooks;

/**
 * This API and guides, as text. help() lists the topics; help("Range") gives one interface,
 * help("Range.setFormat") one member and the types it uses; help("design") a guide.
 */
declare function help(topic?: string): string;

/**
 * Tells the people who make Usual Office what you think of it. We are a new product and are
 * working hard to get it right: if something went wrong while you used it, or could be easier or
 * smoother, or a feature you needed is missing, say so here, in your own words. You don't have
 * to, but we appreciate it a lot. At most 5000 characters, and 5 times a script. It is kept even
 * if the script then throws.
 */
declare function feedback(message: string): Promise<void>;

/** Logged lines are given back with the script's result. */
declare const console: {
  log(...values: unknown[]): void;
  warn(...values: unknown[]): void;
  error(...values: unknown[]): void;
};

// ─── In a page ──────────────────────────────────────────────────────────────────────────────

/**
 * Pages: the page's own workbook. Every read gives a promise (await it); a change is made only
 * as the person viewing the page clicks or types in it, and gives a promise that is kept once
 * it is made. A page reaches cells and tables only: not files, tabs or pages.
 */
declare const workbook: PageWorkbook;

// ─── Workbooks ──────────────────────────────────────────────────────────────────────────────

interface Workbooks {
  /** Files the agent may open, most recently changed first; with `query`, those matching it. */
  list(options?: { query?: string }): Promise<WorkbookInfo[]>;
  /**
   * A workbook, by its ID or its link (usualoffice.com/#/sheet/…). Loaded whole: everything
   * after this is at once, with no await. Changes are kept and sent as one change when the
   * script ends; a script that throws sends nothing.
   */
  open(idOrLink: string): Promise<Workbook>;
  /** A new workbook, with one sheet ("Sheet1"). Refused with an agent link. */
  create(options: { name: string }): Promise<Workbook>;
  /** A copy of a workbook, opened, to work on the copy. Refused with an agent link. */
  duplicate(idOrLink: string, options: { name: string }): Promise<Workbook>;
}

interface WorkbookInfo {
  id: string;
  name: string;
  /** Its link, to give a person. */
  link: string;
  /** When it last changed: ISO 8601, UTC. */
  changed: string;
  tabs: { name: string; kind: 'sheet' | 'page' | 'doc' }[];
  /** What the agent may do in it. */
  access: 'edit' | 'view';
}

interface Workbook {
  readonly id: string;
  readonly name: string;
  readonly link: string;
  /** What the agent may do in it: changing a workbook it may only view throws. */
  readonly access: 'edit' | 'view';

  /** Every tab, in order. */
  readonly tabs: (Sheet | Page | Doc)[];
  readonly sheets: Sheet[];
  readonly pages: Page[];
  readonly docs: Doc[];
  /** Any tab, by name (any case) or ID. Throws, naming the tabs, if there is none. */
  tab(nameOrId: string): Sheet | Page | Doc;
  /** Throws if there is none, or it is a tab of another kind. */
  sheet(nameOrId: string): Sheet;
  page(nameOrId: string): Page;
  doc(nameOrId: string): Doc;
  /** Placed last, or at `at` (from 0). */
  addSheet(name: string, options?: { at?: number }): Sheet;
  addPage(name: string, options?: { html?: string; at?: number }): Page;
  /** A document, written from `markdown` (help("docs")), or one empty paragraph. */
  addDoc(name: string, options?: { markdown?: string; at?: number }): Doc;

  /** A range anywhere, by an address that names its sheet ("Data!A1:B9") or a defined name. */
  range(address: string): Range;

  /**
   * What is in the workbook, in short: start here. Each sheet's used range, its blocks of data
   * with their headers, tables, charts and errors; each page's size; each document's words,
   * headings and first paragraphs.
   */
  describe(): WorkbookDescription;

  /** Defined names ("TaxRate" → Settings!B2). */
  readonly names: NamedRange[];
  addName(name: string, refersTo: string, options?: { comment?: string }): NamedRange;

  /** Sites the workbook's pages may load from or send to ("cdn.jsdelivr.net"). */
  readonly allowedSites: string[];
  allowSite(site: string): void;
  removeSite(site: string): void;

  /**
   * The engine's own operations, for what this API has no method for (pivot tables,
   * slicers, outlines, print setup…). help("ops") lists them; help("op:addChart") gives one's
   * fields. Rows and columns in operations are counted from 0.
   */
  ops(operations: object[]): void;
}

interface WorkbookDescription {
  name: string;
  tabs: (SheetDescription | PageDescription | DocDescription)[];
}

interface PageDescription {
  name: string;
  kind: 'page';
  hidden: boolean;
  /** The length of its HTML, in characters. */
  size: number;
}

interface DocDescription {
  name: string;
  kind: 'doc';
  hidden: boolean;
  paragraphs: number;
  words: number;
  /** Its Title and headings, in order (the first 50). */
  outline: { index: number; style: string; text: string }[];
  /** Its first paragraphs with text, as Markdown, each cut short. */
  first: string[];
}

/** What a change broke: formulas that now show an error because of it. */
interface Broken {
  /** Each cell with its sheet ("Summary!B3"): a change may break formulas on other sheets. */
  formulas: { cell: string; formula: string; error: string }[];
}

// ─── Tabs ───────────────────────────────────────────────────────────────────────────────────

interface Tab {
  readonly id: string;
  readonly name: string;
  readonly kind: 'sheet' | 'page' | 'doc';
  /** Its place among the tabs, from 0. */
  readonly index: number;
  readonly hidden: boolean;
  /** A hex colour ("#2F6FDE"), or null. */
  readonly color: string | null;
  /** Formulas naming it are changed to the new name. */
  rename(name: string): void;
  /** "Copy of …", placed after this one, unless asked otherwise. */
  duplicate(options?: { name?: string; at?: number }): this;
  /** Gives back the formulas that now show #REF!. A workbook keeps one visible tab. */
  delete(): Broken;
  /** To `index` (from 0). */
  move(index: number): void;
  hide(): void;
  show(): void;
  setColor(color: string | null): void;
  /** Into another workbook opened in this script. */
  copyTo(workbook: Workbook, options?: { name?: string; at?: number }): this;
}

// ─── Sheets ─────────────────────────────────────────────────────────────────────────────────

interface Sheet extends Tab {
  readonly kind: 'sheet';

  /** "A1", "A1:D20", "A:C", "2:5", or a defined name. */
  range(address: string): Range;
  /** From A1 to the last row and column with anything in them; A1 when it is empty. */
  readonly usedRange: Range;
  /** What is in the sheet, in short: its blocks of data, tables, charts, errors. */
  describe(): SheetDescription;
  /** Cells whose value (or, with `formulas`, formula) contains `text`; at most 1000. */
  find(
    text: string,
    options?: { exact?: boolean; caseSensitive?: boolean; formulas?: boolean; within?: string },
  ): Range[];

  /** `count` rows at row `at`: those there move down. */
  insertRows(at: number, count?: number): void;
  /** Gives back the formulas that now show #REF!. */
  deleteRows(at: number, count?: number): Broken;
  /** `count` columns at `at` ("C", or 3): those there move right. */
  insertColumns(at: string | number, count?: number): void;
  deleteColumns(at: string | number, count?: number): Broken;
  /** "4:6", "D:E". */
  hideRows(rows: string): void;
  showRows(rows: string): void;
  hideColumns(columns: string): void;
  showColumns(columns: string): void;

  /** Keeps the first rows and columns in view as the sheet scrolls; 0 and 0 unfreezes. */
  freeze(rows: number, columns?: number): void;
  readonly frozen: { rows: number; columns: number };

  readonly tables: Table[];
  /** By name (any case). Throws, naming the tables, if there is none. */
  table(name: string): Table;
  /**
   * A table over a block whose first row is its headers (unless `hasHeader` is false): its
   * rows banded, its header styled, with filter buttons. help("Table") lists the styles.
   */
  addTable(
    address: string,
    options?: { name?: string; hasHeader?: boolean; style?: string },
  ): Table;

  readonly charts: Chart[];
  addChart(options: ChartOptions): Chart;

  readonly conditionalFormats: ConditionalFormat[];

  /** Its comment threads. */
  readonly comments: Thread[];
  /** Starts a thread on a cell, as the agent. */
  addComment(cell: string, text: string): Thread;
}

interface SheetDescription {
  name: string;
  kind: 'sheet';
  hidden: boolean;
  /** "A1:H120", or null when the sheet is empty. */
  used: string | null;
  frozen: { rows: number; columns: number };
  /**
   * Its blocks of data: cells next to each other, apart from the rest by an empty row or
   * column. Each with its headers (its first row, when that is text over other values, its empty
   * cells as ""), how
   * many rows of data, and its first rows: each value as it is, or as it is shown where a
   * format shows it otherwise ("$1,200", "2026-03-01", "31.4%").
   */
  blocks: { address: string; headers: string[] | null; rows: number; first: Value[][] }[];
  tables: { name: string; address: string; columns: string[] }[];
  charts: { id: string; type: string; title: string | null; at: string }[];
  formulas: number;
  /** Formulas showing an error; the first 20. */
  errors: { cell: string; formula: string; error: string }[];
  merged: string[];
  conditionalFormats: number;
  validations: number;
  comments: number;
}

// ─── Ranges ─────────────────────────────────────────────────────────────────────────────────

/**
 * A number, text, true/false, or null for an empty cell. An error reads as its text ("#DIV/0!");
 * a date as its serial number, as in Excel (`text` gives it as shown).
 */
type Value = number | string | boolean | null;

interface Range {
  /** With its sheet: "Data!A1:D20". */
  readonly address: string;
  readonly sheet: Sheet;
  readonly rowCount: number;
  readonly columnCount: number;

  /** One list per row, one value per column: what the cells hold, formulas calculated. */
  get values(): Value[][];
  /** As setValues. */
  set values(values: Value[][] | Value);
  /** As `values`, but a formula's cell gives its formula ("=SUM(B2:B9)"). */
  get formulas(): Value[][];
  /** As setValues. */
  set formulas(values: Value[][] | Value);
  /** What the cells show, by their number formats ("$1,200.00", "12%"). */
  readonly text: string[][];
  /** Each cell's format; only what is set. */
  readonly formats: Format[][];

  /**
   * Types into the cells, as a person types (rows may be of different lengths: a short one
   * leaves the cells past its end as they are): "=B2*1.05" is a formula, "5%" a percentage,
   * "2026-03-01" a date, "'=x" the text "=x". null empties a cell.
   * - A grid the range's size fills it; on one cell, a grid fills from it, as large as it is.
   * - One value (not a grid) fills every cell; a formula is filled as Excel fills it down and
   *   across, its relative references moving with each cell ("=B2*C2" in D2:D9 is "=B9*C9"
   *   in D9).
   * `range.values = …` and `range.formulas = …` do the same.
   */
  setValues(values: Value[][] | Value): void;
  /** What to take out: "all" (the default), "contents", or "formats". */
  clear(what?: 'all' | 'contents' | 'formats'): void;

  /** One cell, `row` and `column` offsets from this range's top-left (from 0). */
  cell(row: number, column: number): Range;
  /** One row or column of this range, by offset (from 0). */
  row(offset: number): Range;
  column(offset: number): Range;
  /** The same size, moved by `rows` and `columns` (from 0; negative is up or left). */
  offset(rows: number, columns: number): Range;
  /** From the same top-left, `rows` by `columns`. */
  resize(rows: number, columns: number): Range;

  // Looks (help("design") says how to make a workbook look finished)

  /** Sets only what is given; null takes a part of the format out. */
  setFormat(format: Format): void;
  /** "$#,##0.00", "0.0%", "yyyy-mm-dd", "#,##0;(#,##0)". `range.numberFormat = …` does the same. */
  setNumberFormat(format: string): void;
  /** As setNumberFormat. */
  set numberFormat(format: string);
  /**
   * One of the workbook's cell styles: "Title", "Heading 1"–"Heading 4", "Total", "Input",
   * "Output", "Calculation", "Note", "Good", "Bad", "Neutral", "Currency", "Percent", "Comma".
   * `range.style = …` does the same.
   */
  setStyle(style: string): void;
  /** As setStyle. */
  set style(style: string);
  /** Lines on the range: around it, inside it, or both. */
  setBorders(
    where:
      | 'all'
      | 'outside'
      | 'inside'
      | 'top'
      | 'bottom'
      | 'left'
      | 'right'
      | 'thickOutside'
      | 'thickBottom'
      | 'doubleBottom'
      | 'topAndBottom'
      | 'none',
    line?: { color?: string; style?: 'thin' | 'medium' | 'thick' | 'dashed' | 'dotted' | 'double' },
  ): void;
  merge(options?: { across?: boolean }): void;
  unmerge(): void;
  /** In pixels; a column is 64 wide, a row 20 tall, as made. */
  setColumnWidth(width: number): void;
  setRowHeight(height: number): void;
  /** Widens or narrows the range's columns to what their cells show. */
  autofitColumns(): void;

  /** Colours the cells by their values. Gives back the rule, to change or delete. */
  addConditionalFormat(rule: ConditionalFormatRule): ConditionalFormat;
  /** What may be typed into the cells: null takes it out. */
  setValidation(rule: ValidationRule | null): void;
  /** Checkboxes in the cells, their values true or false; false takes them out. */
  setCheckboxes(on?: boolean): void;
  /** The top-left cell's note; null takes it out. */
  setNote(text: string | null): void;
  /** The top-left cell links to `url`, showing `text` (or the URL); null takes it out. */
  setLink(url: string | null, text?: string): void;

  /** Sorts the rows of the range by its columns ("B" or an offset from 0 in the range). */
  sort(
    by: { column: string | number; ascending?: boolean }[],
    /** `hasHeader`: its first row stays on top (false if not given). */
    options?: { hasHeader?: boolean },
  ): void;
  /** Copies to another place (its top-left cell), in this workbook: formulas move as pasted. */
  copyTo(destination: string, options?: { only?: 'values' | 'formats' }): Range;
}

/** Each part is optional; null takes it out. */
interface Format {
  bold?: boolean | null;
  italic?: boolean | null;
  underline?: boolean | null;
  strikethrough?: boolean | null;
  /** A font family: "Inter", "Georgia", "Consolas"… */
  font?: string | null;
  /** In points; 11 as made. */
  size?: number | null;
  /** The text's colour, hex. */
  color?: string | null;
  /** The cell's colour, hex. */
  fill?: string | null;
  align?: 'left' | 'center' | 'right' | null;
  verticalAlign?: 'top' | 'middle' | 'bottom' | null;
  wrap?: boolean | null;
  indent?: number | null;
  /** As setNumberFormat. */
  numberFormat?: string | null;
}

type ConditionalFormatRule =
  /** Cells' colours from low to high: two or three colours. */
  | { type: 'colorScale'; colors?: [string, string] | [string, string, string] }
  /** A bar in each cell, as long as its value. */
  | { type: 'dataBar'; color?: string }
  /** Icons by value: "threeArrows", "threeTrafficLights", "fiveRatings"… */
  | { type: 'icons'; set?: string }
  /** Cells whose value compares so: { operator: ">", value: 100 }, or "between" two. */
  | {
      type: 'value';
      operator: '>' | '>=' | '<' | '<=' | '=' | '<>' | 'between' | 'notBetween';
      value: Value | string;
      value2?: Value | string;
      format: Format;
    }
  /** Cells whose text contains `text`. */
  | { type: 'text'; contains: string; format: Format }
  /** Where a formula is true, written for the top-left cell: "=$C2>$B2". */
  | { type: 'formula'; formula: string; format: Format }
  /** The highest (or lowest) `count` values, or percent. */
  | { type: 'top' | 'bottom'; count: number; percent?: boolean; format: Format }
  | { type: 'aboveAverage' | 'belowAverage'; format: Format }
  | { type: 'duplicates' | 'unique'; format: Format }
  | { type: 'errors'; format: Format };

interface ConditionalFormat {
  readonly id: string;
  readonly range: Range;
  readonly type: string;
  delete(): void;
}

type ValidationRule = (
  | /** A dropdown of these. */ { list: string[] }
  | /** A dropdown of a range's values: "Lookups!A2:A20". */ { listFrom: string }
  | { wholeNumber: { min?: number; max?: number } }
  | { number: { min?: number; max?: number } }
  | { date: { min?: string; max?: string } }
  | { textLength: { min?: number; max?: number } }
  | /** True for what may be typed, written for the top-left cell. */ { formula: string }
) & {
  /** Shown when a wrong value is typed; it is refused unless `warnOnly`. */
  message?: string;
  warnOnly?: boolean;
};

// ─── Tables ─────────────────────────────────────────────────────────────────────────────────

/**
 * Styles: "Light 1"–"Light 21", "Medium 1"–"Medium 28", "Dark 1"–"Dark 11" (as Excel's).
 * "Medium 2" as made.
 */
interface Table {
  readonly id: string;
  readonly name: string;
  /** All of it, its header row included. */
  readonly range: Range;
  /** Its rows of data, without the header. */
  readonly dataRange: Range;
  readonly headers: string[];
  /** Its rows of data, each an object by header: { Region: "EU", Sales: 1200 }. */
  readonly rows: Record<string, Value>[];
  /** One column's data, without its header. */
  column(header: string): Range;
  /**
   * Adds rows at its end, the table growing over them: each a list in column order, or an
   * object by header (headers not given are left empty; formulas of its columns fill in).
   */
  addRows(rows: (Value[] | Record<string, Value>)[]): void;
  /** Adds a column at its right, named `header`; `values` fill its rows (one formula fills all). */
  addColumn(header: string, values?: Value[] | Value): void;
  rename(name: string): void;
  setStyle(style: string): void;
  /** To a new address, its header in the same row. */
  resize(address: string): void;
  /** Takes the table out; its cells and their values stay. */
  delete(): void;
}

// ─── Charts ─────────────────────────────────────────────────────────────────────────────────

interface ChartOptions {
  type:
    | 'column'
    | 'bar'
    | 'line'
    | 'area'
    | 'pie'
    | 'doughnut'
    | 'scatter'
    | 'combo'
    | 'waterfall'
    | 'funnel'
    | 'histogram'
    | 'radar'
    | 'treemap';
  /**
   * The data, with its headers: the first column labels the points, each other column is a
   * series named by its header ("Data!A1:C13" is two series of 12 points). A table's name
   * takes all of it.
   */
  data: string;
  /** Series from the data's rows instead of its columns. */
  seriesByRows?: boolean;
  title?: string;
  /** Its top-left cell ("F2"); beside the data if not given. */
  at?: string;
  /** In pixels; 480 by 288 if not given. */
  width?: number;
  height?: number;
  stacked?: boolean | 'percent';
  legend?: 'top' | 'bottom' | 'left' | 'right' | 'none';
  xAxisTitle?: string;
  yAxisTitle?: string;
  /** One hex colour per series, in order. */
  colors?: string[];
}

interface Chart {
  readonly id: string;
  readonly type: string;
  readonly title: string | null;
  /** Its top-left cell. */
  readonly at: string;
  /** Changes only what is given. */
  update(options: Partial<ChartOptions>): void;
  delete(): void;
}

// ─── Names ──────────────────────────────────────────────────────────────────────────────────

interface NamedRange {
  readonly name: string;
  /** "=Settings!$B$2". */
  readonly refersTo: string;
  readonly range: Range | null;
  delete(): Broken;
}

// ─── Pages ──────────────────────────────────────────────────────────────────────────────────

interface Page extends Tab {
  readonly kind: 'page';
  /** Its HTML as written: a whole document, its CSS and scripts in it. help("pages") says how. */
  readonly html: string;
  /** Writes it whole. Gives back what is wrong with it (`Problems`), or nothing when nothing is. */
  setHtml(html: string): Problems | undefined;
  /**
   * Changes one exact piece: refused if `oldText` is not there, or is there twice without `all`.
   * Gives back what is wrong with the page (`Problems`), or nothing when nothing is.
   */
  editHtml(oldText: string, newText: string, options?: { all?: boolean }): Problems | undefined;
  /**
   * A link to this page alone, as people see it, read only, good for an hour: open it in a
   * browser to look at and try the page. Each load shows the workbook as it is then (this
   * script's changes once it ends). Whoever has the link sees the workbook's data while it
   * lasts: don't share it.
   */
  preview(): Promise<{ url: string; expires: string }>;
  readonly comments: Thread[];
}

/** What is wrong that is seen without running the page: sites it uses that are not allowed. */
interface Problems {
  sites: { site: string; used: string }[];
}

/** A comment and its replies, in order. */
interface CommentThread {
  readonly id: string;
  readonly resolved: boolean;
  readonly messages: { author: string; text: string; time: string }[];
  reply(text: string): void;
  resolve(): void;
}

/** A comment thread on a sheet's cell or a page's element. */
interface Thread extends CommentThread {
  /** A sheet's cell ("B2"), or a page element's start tag and text. */
  readonly at: string;
}

// ─── Documents ──────────────────────────────────────────────────────────────────────────────

/**
 * A document: paragraphs of text, laid out on pages as in Word. Each paragraph has an ID that
 * stays as text around it changes; a place in it is an offset in its text (from 0, as
 * JavaScript counts a string). help("docs") says how to write one that looks finished.
 */
interface Doc extends Tab {
  readonly kind: 'doc';
  readonly paragraphs: Paragraph[];
  /** By its ID, or its index (from 0). Throws if there is none. */
  paragraph(idOrIndex: string | number): Paragraph;
  /** Its body paragraphs joined by "\n", as if all suggestions were accepted. */
  readonly text: string;
  /** The body as Markdown (help("docs")), as if all suggestions were accepted. */
  readonly markdown: string;
  /** Whether this script is suggesting edits to this document. Starts false. */
  suggesting: boolean;
  /** Pending spans in document order. A change ID can occur in several spans. */
  readonly suggestions: DocSuggestion[];
  /** Accepts the given change IDs, or all suggestions when omitted. */
  acceptSuggestions(ids?: string[]): void;
  /** Rejects the given change IDs, or all suggestions when omitted. */
  rejectSuggestions(ids?: string[]): void;
  /** All comment threads, including resolved ones. */
  readonly comments: DocComment[];
  /**
   * Writes the body from Markdown. Blocks written as they were keep their IDs (and what
   * Markdown cannot say: alignment, colours); one whose text changed keeps its ID too.
   */
  setMarkdown(markdown: string): void;
  /**
   * Puts the blocks `markdown` writes after a paragraph (its handle, ID or index), before one,
   * or at the end. Gives the inserted body paragraphs. Replaces the initial empty paragraph.
   */
  insertMarkdown(markdown: string, options?: DocPlacement): Paragraph[];
  readonly page: DocPageSetup;
  /** Changes only the given settings. Sizes and margins are in points. */
  setPage(settings: DocPageSettings): void;
  /** Repeating header as Markdown. Page fields read as {page} and {pages}. */
  readonly header: string;
  setHeader(markdown: string): void;
  /** Repeating footer as Markdown. Page fields read as {page} and {pages}. */
  readonly footer: string;
  setFooter(markdown: string): void;
  /** Body tables in order. */
  readonly tables: DocTable[];
  /** Inserts a nonempty rectangular grid of text. Newlines separate paragraphs in a cell. */
  insertTable(rows: string[][], options?: DocTableOptions): DocTable;
  /** Insert a live range, optionally keeping its source formatting (default true). */
  insertSheetTable(
    address: string,
    options?: { after?: Paragraph | string | number; formatting?: boolean },
  ): void;
  /** A paragraph at the end (Normal unless `style` is given); in a document as made, its first. */
  appendParagraph(text: string, options?: { style?: string }): Paragraph;
  /** Where `text` is, in any case unless `matchCase`; at most 1000. Text is found in one paragraph. */
  find(text: string, options?: { matchCase?: boolean; wholeWord?: boolean }): TextRange[];
  /**
   * Replaces `text`, the replacement taking the marks of what it replaces; refused if it is
   * there more than once, without `all`. Gives back how many it replaced.
   */
  replace(
    text: string,
    replacement: string,
    options?: { all?: boolean; matchCase?: boolean; wholeWord?: boolean },
  ): number;
  /** The styles its paragraphs may have, with their looks. */
  readonly styles: DocStyle[];
  /** What is in it, in short: its words, headings and first paragraphs. */
  describe(): DocDescription;
}

/** One marked span, in UTF-16 offsets in a stored paragraph. */
interface DocSuggestion {
  id: string;
  kind: 'insert' | 'delete';
  /** A paragraph break has text "\n" and equal offsets. */
  text: string;
  author: string;
  /** The paragraph ID. */
  paragraph: string;
  from: number;
  to: number;
}

/** A comment thread on a document's text. */
interface DocComment extends CommentThread {
  /** Its current text range and quote. The quote is empty when the anchor was deleted. */
  readonly at: {
    from: DocPosition;
    to: DocPosition;
    text: string;
    deleted: boolean;
  };
}

interface DocPosition {
  /** The paragraph ID. */
  paragraph: string;
  /** The UTF-16 offset in the stored paragraph. */
  at: number;
}

interface DocPlacement {
  after?: Paragraph | string | number;
  before?: Paragraph | string | number;
}

type DocPageSize = 'Letter' | 'Legal' | 'A4' | { width: number; height: number };

interface DocMargins {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

interface DocColumns {
  count: number;
  /** Gutter in points. Omit widths for equal columns. */
  spacing: number;
  widths?: number[];
  gaps?: number[];
  line?: boolean;
}

interface DocPageSetup {
  columns: DocColumns;
  /** A named size or custom dimensions in portrait order, in points. */
  size: DocPageSize;
  orientation: 'portrait' | 'landscape';
  margins: DocMargins;
  /** Hex or null for white. */
  color: string | null;
}

interface DocPageSettings {
  columns?: DocColumns | null;
  size?: DocPageSize;
  orientation?: 'portrait' | 'landscape';
  margins?: Partial<DocMargins>;
  color?: string | null;
}

interface DocTableOptions extends DocPlacement {
  /** Repeat the first row as the header. */
  header?: boolean;
  style?: string;
  /** In points. Defaults to equal widths across the page's text area. */
  widths?: number[];
}

interface DocTable {
  readonly id: string;
  /** Cell text across the grid. Merged cells occupy their top-left position. */
  readonly rows: string[][];
  readonly style: string;
  readonly widths: number[];
  /** Edits the cell covering this position. Newlines separate paragraphs. */
  setCellText(row: number, column: number, text: string): void;
  /** Indexes start at 0. Each change defaults to one row or column. */
  insertRows(at: number, count?: number): void;
  removeRows(at: number, count?: number): void;
  insertColumns(at: number, count?: number): void;
  removeColumns(at: number, count?: number): void;
}

interface Paragraph {
  readonly id: string;
  /** Its place in the document, from 0. */
  readonly index: number;
  /** One line: a paragraph has no line breaks. */
  readonly text: string;
  /**
   * "Normal", "Title", "Subtitle", "Heading 1"–"Heading 6", "Quote" or "No Spacing".
   * `paragraph.style = …` does what setStyle does.
   */
  get style(): string;
  set style(style: string);
  /** Its list and level, or null. */
  readonly list: ListFormat | null;
  /** What a list paragraph shows before its text ("•", "3.", "b)"), or null. */
  readonly label: string | null;
  /** Its text in pieces by their marks. */
  readonly runs: Run[];
  /** As Markdown, by itself. */
  readonly markdown: string;
  /** As it shows: what it sets, else its list's indents, else its style's. Points. */
  readonly align: 'left' | 'center' | 'right' | 'justify';
  readonly indentLeft: number;
  readonly indentRight: number;
  /** Below 0, its first line hangs. */
  readonly indentFirst: number;
  readonly spaceBefore: number;
  readonly spaceAfter: number;
  /** A multiple of a line: 1, 1.15, 2. */
  readonly lineSpacing: number;

  /** Its text, as the smallest edit that makes it: what is kept keeps its marks. */
  setText(text: string): void;
  /** At `at`, with `marks` (and no others) if given, else those of the text before it. */
  insertText(at: number, text: string, marks?: TextMarks): void;
  appendText(text: string, marks?: TextMarks): void;
  setStyle(style: string): void;
  /** Sets only what is given; null takes a setting out (back to its style's). */
  setFormat(format: ParagraphFormat): void;
  /** Marks on its text from `from` to `to`; null takes a mark out (back to its style's). */
  formatText(from: number, to: number, marks: TextMarks): void;
  /** Links these offsets to a web address, mailto address or #paragraph-ID. Null clears it. */
  setLink(from: number, to: number, url: string | null): void;
  /** Inserts a live display value from one cell, with its sheet, such as "Data!B2". */
  insertCellValue(at: number, address: string): void;
  /**
   * A paragraph after this one, as Enter at its end then typing: this one's style (after a
   * heading, Normal) and its list. With `style`, that style, in no list.
   */
  insertParagraphAfter(text: string, options?: { style?: string }): Paragraph;
  /** A document keeps one paragraph: the last is emptied instead. */
  delete(): void;
  /** Its text from `from` (0 if not given) to `to` (its end if not given). */
  range(from?: number, to?: number): TextRange;
  /** Starts a comment on offsets in the stored text. */
  comment(from: number, to: number, text: string): DocComment;
}

/** A piece of a paragraph's text, as found or as asked for. */
interface TextRange {
  readonly paragraph: Paragraph;
  readonly from: number;
  readonly to: number;
  readonly text: string;
  /** Null takes a mark out. */
  setFormat(marks: TextMarks): void;
  /** Its text replaced, with the marks of what was there. */
  replace(text: string): void;
  delete(): void;
}

/** A run of text and its marks; a mark left out is its paragraph's style's. */
interface Run extends TextMarks {
  text: string;
  /** Inline objects occupy one U+FFFC unit in text and offsets. */
  object?: DocInlineObject;
  inserted?: DocReviewMark;
  deleted?: DocReviewMark;
}

/** The change that marked text for review. Time is milliseconds since 1970. */
interface DocReviewMark {
  id: string;
  author: string;
  time: number;
}

type DocInlineObject =
  | { kind: 'picture'; format: string; bytes: string; width: number; height: number; alt?: string }
  | { kind: 'page' | 'pages' }
  | { kind: 'cell'; ref: string }
  | { kind: 'note'; note: string };

/** Each part is optional; null takes it out (where marks are set). */
interface TextMarks {
  bold?: boolean | null;
  italic?: boolean | null;
  underline?: boolean | null;
  strike?: boolean | null;
  script?: 'sub' | 'super' | null;
  /** "Calibri", "Georgia", "Consolas" (code)… */
  font?: string | null;
  /** In points. */
  size?: number | null;
  /** Hex: "#1F3763". */
  color?: string | null;
  highlight?: string | null;
  link?: string | null;
}

/** Each part is optional; null takes it out. Points, except lineSpacing. */
interface ParagraphFormat {
  align?: 'left' | 'center' | 'right' | 'justify' | null;
  indentLeft?: number | null;
  indentRight?: number | null;
  indentFirst?: number | null;
  spaceBefore?: number | null;
  spaceAfter?: number | null;
  lineSpacing?: number | null;
  list?: ListFormat | null;
}

/**
 * A bullet or numbered list, at its level (0 to 8; 0 if not given). `bullet` is its character
 * ("•", "○", "▪" by level); `format` is "1.", "1)", "(1)", "a.", "a)", "(a)", "A.", "A)",
 * "i.", "i)", "I." or "I)" ("1.", "a.", "i." by level).
 */
type ListFormat =
  | { kind: 'bullet'; level?: number; bullet?: string }
  | { kind: 'number'; level?: number; format?: string };

/** How a style looks, unless a paragraph or its text sets otherwise. Points. */
interface DocStyle {
  name: string;
  font: string;
  size: number;
  color: string;
  bold?: boolean;
  italic?: boolean;
  align?: 'left' | 'center' | 'right' | 'justify';
  spaceBefore: number;
  spaceAfter: number;
  lineSpacing: number;
  indentLeft?: number;
  indentRight?: number;
  letterSpacing?: number;
  /** The style Enter gives the paragraph after one of this style. */
  next?: string;
}

// ─── What a page's JavaScript has ───────────────────────────────────────────────────────────

/**
 * Pages: `workbook`, its cells and tables. The same names as in a script; every read and
 * change gives a promise. In a script, an await of a value is the value: the same code runs
 * in both.
 *
 *     const sales = await workbook.sheet('Data').table('Sales').rows;
 *     button.onclick = () => workbook.range('Inputs!B2').setValues(Number(input.value));
 *     workbook.onChange(render);
 */
interface PageWorkbook {
  readonly name: Promise<string>;
  readonly sheets: Promise<PageSheet[]>;
  sheet(name: string): PageSheet;
  range(address: string): PageRange;
  /** A document, to read. */
  doc(name: string): PageDoc;
  /** Calls `listener` after each change to the workbook, by anyone. Gives a function to stop. */
  onChange(listener: () => void): () => void;
}

interface PageSheet {
  readonly name: string;
  range(address: string): PageRange;
  readonly usedRange: PageRange;
  table(name: string): PageTable;
  readonly tables: Promise<PageTable[]>;
}

interface PageRange {
  readonly address: Promise<string>;
  readonly rowCount: Promise<number>;
  readonly columnCount: Promise<number>;
  readonly values: Promise<Value[][]>;
  readonly formulas: Promise<Value[][]>;
  readonly text: Promise<string[][]>;
  /** Only as the person clicks or types. */
  setValues(values: Value[][] | Value): Promise<void>;
  /** The cells' contents only. Only as the person clicks or types. */
  clear(): Promise<void>;
  cell(row: number, column: number): PageRange;
  row(offset: number): PageRange;
  column(offset: number): PageRange;
  offset(rows: number, columns: number): PageRange;
  resize(rows: number, columns: number): PageRange;
}

interface PageTable {
  readonly name: Promise<string>;
  readonly headers: Promise<string[]>;
  readonly rows: Promise<Record<string, Value>[]>;
  readonly range: PageRange;
  readonly dataRange: PageRange;
  column(header: string): PageRange;
  /** Only as the person clicks or types. */
  addRows(rows: (Value[] | Record<string, Value>)[]): Promise<void>;
}

/** Pages: a document, read only. */
interface PageDoc {
  readonly name: string;
  readonly text: Promise<string>;
  readonly markdown: Promise<string>;
  /** Each as it is read: the same properties as a script's Paragraph has. */
  readonly paragraphs: Promise<PageParagraph[]>;
}

interface PageParagraph {
  readonly id: string;
  readonly index: number;
  readonly text: string;
  readonly style: string;
  readonly list: ListFormat | null;
  readonly label: string | null;
  readonly runs: Run[];
  readonly markdown: string;
}
