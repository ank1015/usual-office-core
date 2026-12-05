// The engine, for TypeScript: usual-core's wasm build, loaded once, with its errors turned into
// `CoreError`s that say their code. Every type here is generated from the Rust types, so this
// file only loads the module and wraps its calls.

import init, {
  cellStyleCatalog as wasmCellStyleCatalog,
  changeDecimals as wasmChangeDecimals,
  docFromDocx as wasmDocFromDocx,
  engineVersion as wasmEngineVersion,
  fileVersion,
  formatNumber as wasmFormatNumber,
  fromA1 as wasmFromA1,
  functionCatalog as wasmFunctionCatalog,
  homeNumberFormat as wasmHomeNumberFormat,
  initSync,
  insertChartCatalog as wasmInsertChartCatalog,
  isValidNumberFormat as wasmIsValidNumberFormat,
  numberFormatPattern as wasmNumberFormatPattern,
  shapeCatalog as wasmShapeCatalog,
  tableStyleCatalog as wasmTableStyleCatalog,
  themeColors as wasmThemeColors,
  toA1 as wasmToA1,
  translateFormula as wasmTranslateFormula,
  Workbook as WasmWorkbook,
} from '../wasm/usual_wasm.js';
import type {
  Suggestion,
  BorderLines,
  BorderRegions,
  CellFormat,
  CellLink,
  CellNote,
  CellStyle,
  ClipboardRange,
  ConditionalFormat,
  ConditionalRule,
  CellRef,
  CellView,
  Clock,
  Chart,
  ChartData,
  CommentThread,
  Filter,
  FormattedCell,
  FormatRegion,
  FunctionInfo,
  HomeNumberFormat,
  NumberFormat,
  Op,
  Range,
  SheetInfo,
  SheetLayout,
  Shown,
  TableStylePreset,
  TableView,
  ThemeColor,
  Value,
  ChartPreset,
  Component,
  Drawing,
  Page,
  Doc,
  DocBlock,
  Paragraph,
  DocStyle,
  DataRange,
  DocTable,
  DocTableStyle,
  DocxRead,
  InsertChartData,
  PivotData,
  PivotTable,
  CalculationMode,
  DefinedName,
  PageLayout,
  PrintPage,
  PrintPlanRequest,
  DataValidation,
  DataWrite,
  OutlineGroup,
  SplitDelimiter,
  SplitOptions,
  SplitTextPreview,
  ValidationResult,
  ShapePreset,
  Slicer,
  Applied,
  Envelope,
  RangeRead,
  SheetSummary,
  Summarized,
} from '../wasm/usual_wasm.js';

export { isValidObjectId } from '../wasm/usual_wasm.js';

export type {
  Suggestion,
  DocPlace,
  DocRange,
  CommentAnchor,
  Applied,
  Author,
  CellChange,
  CellShown,
  Summarized,
  Summary,
  SummaryItem,
  Touched,
  AxisRun,
  AxisSpan,
  AxisState,
  CellInput,
  CellRead,
  CellText,
  Changed,
  Envelope,
  ListRestore,
  NameSummary,
  ObjectSummary,
  RangeRead,
  Region,
  RegionsRestore,
  Restore,
  SheetChange,
  SheetParts,
  SheetPut,
  SheetRestore,
  SheetSummary,
  Table,
  TableColumn,
  TableSummary,
  AxisOptions,
  Baseline,
  Border,
  BorderEdge,
  BorderLines,
  BorderPatch,
  BorderRegion,
  BorderRegions,
  BorderPreset,
  BorderStyle,
  CellFormat,
  CellLink,
  CellNote,
  CellStyle,
  ClearMode,
  ClipboardBorder,
  ClipboardCell,
  ClipboardFormat,
  ClipboardRange,
  ClipboardValidation,
  CellRef,
  CellView,
  Change,
  Clock,
  Chart,
  ChartAnchor,
  ChartData,
  ChartKind,
  ChartSeries,
  ChartSpec,
  ColorFilter,
  ColorTarget,
  ColorStop,
  DatePeriod,
  Threshold,
  ColumnFilter,
  ColumnLayout,
  ColumnType,
  Comment,
  CommentThread,
  Condition,
  ConditionalEffect,
  ConditionalFormat,
  ConditionalRule,
  DataBar,
  DataLabels,
  DataRange,
  DeleteShift,
  DropdownOption,
  Filled,
  Filter,
  FilterCriteria,
  FormattedCell,
  FormatPatch,
  FormatRegion,
  FunctionCategory,
  FunctionInfo,
  Gridlines,
  HomeNumberFormat,
  HorizontalAlign,
  IconSet,
  InsertShift,
  LabelPosition,
  LegendPosition,
  MergeHow,
  NumberFormat,
  NumberFormatKind,
  Op,
  PasteMode,
  PieLabel,
  PointShape,
  Range,
  RelativeDate,
  Rotation,
  RowLayout,
  RuleIcon,
  SeriesData,
  SeriesKind,
  SheetInfo,
  SheetKind,
  SheetLayout,
  Shown,
  SortKey,
  Stacking,
  StackedRotation,
  TableColumnView,
  TableStyle,
  TableStyleFamily,
  TableStylePreset,
  TableView,
  ThemeColor,
  Trendline,
  TrendlineKind,
  Value,
  VerticalAlign,
  Wrap,
  BoxSummary,
  ChartBin,
  ChartLine,
  ChartOptions,
  ChartPreset,
  Component,
  ComponentFallback,
  Page,
  Doc,
  DocBlock,
  DocTable,
  DocRow,
  DocCell,
  DocNote,
  NoteKind,
  DocAfter,
  DocBody,
  DocPart,
  Toc,
  TocEntry,
  DocMargins,
  DocTableStyle,
  DocTableChanges,
  DocCellChanges,
  SplitCellIds,
  DocColumns,
  DocPageChanges,
  DocBorder,
  DocBorderStyle,
  DocObject,
  DocPictureSize,
  DocPage,
  DocStyle,
  DocxLeftOut,
  DocxRead,
  MarkChanges,
  Marks,
  NumberingFormat,
  Paragraph,
  ParagraphAlign,
  ParagraphChanges,
  ParagraphList,
  Run,
  TextScript,
  ComponentImage,
  ComponentPlacement,
  Drawing,
  DrawingContent,
  DrawingPlacement,
  DrawingStyle,
  HierarchyNode,
  ImageFormat,
  InsertChartData,
  ParetoPoint,
  PivotAggregate,
  PivotData,
  PivotFilter,
  PivotMeasure,
  PivotRowItem,
  PivotShowAs,
  PivotSort,
  PivotTopBy,
  PivotValueCondition,
  PivotValueFilter,
  PivotSource,
  PivotTable,
  ShapePreset,
  Slicer,
  WaterfallPoint,
  CalculationMode,
  DefinedName,
  PageLayout,
  PageCentering,
  PageMargins,
  PageOrientation,
  PageScale,
  PageSetup,
  PaperSize,
  PrintPage,
  PrintPlanRequest,
  PrintScope,
  PrintColor,
  PageOrder,
  LineSpan,
  PrintTitles,
  HeaderFooter,
  HeaderFooterRun,
  HeaderFooterRuns,
  HeaderFooterText,
  PrintFields,
  DataAxis,
  DataSortKey,
  DataSortOptions,
  DataSortOrder,
  DataValidation,
  DataWrite,
  OutlineGroup,
  DateOrder,
  SplitColumnFormat,
  SplitDelimiter,
  SplitOptions,
  SplitQualifier,
  SplitTextPreview,
  ValidationResult,
  ValidationAlert,
  ValidationAlertStyle,
  ValidationBound,
  ValidationComparison,
  ValidationCriteria,
  ValidationList,
  ValidationMessage,
  ValidationOperator,
  ValidationRangeSource,
} from '../wasm/usual_wasm.js';

let loading: Promise<void> | undefined;

/**
 * Loads the engine, in a browser: from the `.wasm` file beside this module, once. Everything
 * else here needs it to have finished.
 */
export function loadCore(): Promise<void> {
  loading ??= init().then(() => undefined);
  return loading;
}

/**
 * Loads the engine at once, from its bytes (Node, where there is nothing to fetch) or its
 * compiled module (a Cloudflare Worker, which imports the `.wasm` as one).
 */
export function loadCoreSync(wasm: BufferSource | WebAssembly.Module): void {
  initSync({ module: wasm });
  loading = Promise.resolve();
}

/**
 * Why the engine refused something. `code` is the kind, which stays the same between
 * versions (such as `unknown_sheet`); the message is for people.
 */
export class CoreError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = 'CoreError';
    this.code = code;
  }
}

/** The engine's errors, which start with their code in brackets, as `CoreError`s. */
function call<T>(fn: () => T): T {
  try {
    return fn();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const match = /^\[([a-z_]+)\] (.*)$/s.exec(message);
    if (match?.[1] !== undefined && match[2] !== undefined) {
      throw new CoreError(match[1], match[2]);
    }
    throw new CoreError('unknown', message);
  }
}

/** The paragraph-only editor and scripts skip table and TOC blocks. */
export function bodyParagraphs(blocks: readonly (DocBlock | Paragraph)[]): Paragraph[] {
  return blocks.flatMap((block) => {
    if (!('kind' in block)) return [block];
    if (block.kind !== 'paragraph') return [];
    const { kind: _kind, ...paragraph } = block;
    return [paragraph];
  });
}

/**
 * A workbook. It is changed only by `apply`: what a person does in the app and what an agent
 * does through code are the same operations. Free it with `free()`, or `using`.
 */
export class Workbook implements Disposable {
  #inner: WasmWorkbook;

  private constructor(inner: WasmWorkbook) {
    this.#inner = inner;
  }

  /** A new workbook, with one empty sheet. */
  static create(): Workbook {
    return new Workbook(new WasmWorkbook()).#clocked();
  }

  /** The workbook a file holds, of this version or an earlier one. */
  static fromJson(json: string): Workbook {
    return new Workbook(call(() => WasmWorkbook.fromJson(json))).#clocked();
  }

  /**
   * A new workbook whose one tab is a document, of this ID and name, with this content and on
   * its page: as a Word file read with `docFromDocx` opens.
   */
  static fromDoc(id: string, name: string, doc: Doc, comments?: CommentThread[]): Workbook {
    return new Workbook(call(() => WasmWorkbook.fromDoc(id, name, doc, comments))).#clocked();
  }

  /**
   * Applies an operation. Refused, it throws a `CoreError` and changes nothing. The engine has
   * no clock: the operation is applied at the time now, so that what it works out sees a current
   * `TODAY()` and `NOW()`, and `RAND()` changes with each edit, as in Sheets. A convenience for
   * tests and scripts: the editor applies changes as envelopes (`applyEnvelope`).
   */
  apply(op: Op): void {
    call(() => this.#inner.applyAt(op, clockNow()));
  }

  /** A private working copy on which a transform can advance through its original operations. */
  forkForTransform() {
    const book = new Workbook(this.#inner.fork());
    return {
      book,
      advance(op: Op) {
        // Keep the copy's formula clock as it was when it forked.
        call(() => book.#inner.apply(op));
      },
      [Symbol.dispose]() {
        book.free();
      },
    };
  }

  /**
   * `op` as it must be applied after `past`, both made on this workbook at the same time (on
   * two copies of it): a row inserted above moves an edit down, an edit to a deleted row is
   * dropped (none comes back), a range torn by the change comes back in pieces. `pastFirst`
   * says `past` is placed before `op` in the order; with false, of two insertions at one place
   * `op`'s stays first.
   */
  transform(op: Op, past: Op, pastFirst = true): Op[] {
    return call(() => this.#inner.transform(op, past, pastFirst));
  }

  /** The later sequence moved past the earlier, and the earlier moved past the later. */
  transformSequences(later: Op[], earlier: Op[]): [Op[], Op[]] {
    return call(() => this.#inner.transformSequences(later, earlier));
  }

  /**
   * Applies a change: all of its operations, or (one refused) none, at the time it was made,
   * never the time now. Gives back the operations that reverse it, and what it changed.
   * Refused, it throws a `CoreError` and changes nothing.
   */
  applyEnvelope(envelope: Envelope): Applied {
    return call(() => this.#inner.applyEnvelope(envelope));
  }

  /**
   * Applies a change as `applyEnvelope` does, and says what it did: the items a file's history
   * lists for it (`@usual-office/core/history`), where it was made (the sheets and the ranges of
   * cells, as they were placed then), and whether it was an undo or restored a version.
   */
  applyEnvelopeSummarized(envelope: Envelope): Summarized {
    return call(() => this.#inner.applyEnvelopeSummarized(envelope));
  }

  /**
   * A range's values, inputs (formulas as written) and formats, row by row, by its address
   * (`A1:D20`, `B3`, `A:C`), on a sheet given by its ID or name. Whole rows or columns are read
   * to the sheet's used end.
   */
  readRange(sheet: string, address: string): RangeRead {
    return call(() => this.#inner.readRange(sheet, address));
  }

  /** What a sheet, given by its ID or name, holds, in short: its used range, tables, charts… */
  sheetSummary(sheet: string): SheetSummary {
    return call(() => this.#inner.sheetSummary(sheet));
  }

  /**
   * Sets the date and time `TODAY`, `NOW` and the random functions see, and works out again
   * the formulas that use them. `apply` sets it to the time now by itself.
   */
  setClock(clock: Clock): void {
    call(() => this.#inner.setClock(clock));
  }

  /**
   * Moves the clock on to the time now (or `clock`), as an open workbook's app does every
   * minute: when the date has changed, `TODAY()` and the other volatile formulas are worked out
   * again; otherwise nothing is, so it is cheap. Says whether the date changed, and so whether
   * what the workbook shows (its values, its filters by date) may have.
   */
  tick(clock: Clock = clockNow()): boolean {
    return call(() => this.#inner.tick(clock));
  }

  #clocked(): this {
    this.setClock(clockNow());
    return this;
  }

  /** The sheets, in order. */
  sheets(): SheetInfo[] {
    return call(() => this.#inner.sheets());
  }

  /** The cells of a sheet that have an input, in row and then column order. */
  cells(sheet: string): CellView[] {
    return call(() => this.#inner.cells(sheet));
  }

  /** One cell's set format attributes, or an empty object. */
  format(sheet: string, row: number, col: number): CellFormat {
    return call(() => this.#inner.format(sheet, { row, col }));
  }

  /** The formatted cells, in row and then column order. */
  formats(sheet: string): FormattedCell[] {
    return call(() => this.#inner.formats(sheet));
  }

  /** The marked border lines, horizontal and vertical. */
  borders(sheet: string): BorderLines {
    return call(() => this.#inner.borders(sheet));
  }

  /** The formatted cells as rectangles of one format each: a whole column formatted is one. */
  formatRegions(sheet: string): FormatRegion[] {
    return call(() => this.#inner.formatRegions(sheet));
  }

  /** The marked border lines as rectangles of one line each, horizontal and vertical. */
  borderRegions(sheet: string): BorderRegions {
    return call(() => this.#inner.borderRegions(sheet));
  }

  /** The merged ranges, in top-left cell order. */
  merges(sheet: string): Range[] {
    return call(() => this.#inner.merges(sheet));
  }

  /** The sheet size, row and column overrides, and frozen counts. */
  layout(sheet: string): SheetLayout {
    return call(() => this.#inner.layout(sheet));
  }

  /** Notes, separate from comment threads, in row and column order. */
  notes(sheet: string): CellNote[] {
    return call(() => this.#inner.notes(sheet));
  }

  /** Conditional rules in priority order. */
  conditionalRules(sheet: string): ConditionalRule[] {
    return call(() => this.#inner.conditionalRules(sheet));
  }

  /** Conditional effects that apply to cells in an area of the sheet. */
  conditionalFormats(sheet: string, area: Range): ConditionalFormat[] {
    return call(() => this.#inner.conditionalFormats(sheet, area));
  }

  /** A snapshot of the source cells for a paste command. */
  copyRange(sheet: string, area: Range): ClipboardRange {
    return call(() => this.#inner.copyRange(sheet, area));
  }

  /** A snapshot of a sheet suitable for Paste Sheet in another workbook. */
  copySheet(sheet: string): string {
    return call(() => this.#inner.copySheet(sheet));
  }

  /** The numeric run above or to the left of a cell. */
  autoSumRange(sheet: string, at: CellRef): Range | null {
    return call(() => this.#inner.autoSumRange(sheet, at));
  }

  /** The sheet's drawings in stacking order. */
  drawings(sheet: string): Drawing[] {
    return call(() => this.#inner.drawings(sheet));
  }

  /** The sheet's HTML/JS components in stacking order. */
  components(sheet: string): Component[] {
    return call(() => this.#inner.components(sheet));
  }

  /** A page's content: its HTML and the ranges of sheets it reads (decision 0021). */
  page(sheet: string): Page {
    return call(() => this.#inner.page(sheet));
  }

  /**
   * A document's content: its page and paragraphs, each list paragraph with the label it shows
   * worked out from those before it.
   */
  doc(sheet: string): Doc {
    return call(() => this.#inner.doc(sheet));
  }

  /** Makes one sequence of ordinary document edits as suggestions. */
  suggestEdits(sheet: string, ops: Op[], mark: Suggestion): Op[] {
    return call(() => this.#inner.suggestEdits(sheet, ops, mark));
  }

  /**
   * A document's Word file (.docx): its paragraphs, styles, lists and page, as Word, Google Docs
   * and LibreOffice open them. The same document always gives the same bytes.
   */
  docx(sheet: string): Uint8Array<ArrayBuffer> {
    // A copy of the engine's bytes, out of its memory: its own buffer, never shared.
    return call(() => this.#inner.docx(sheet) as Uint8Array<ArrayBuffer>);
  }

  /** The current formatted value of a cell referenced by a document. */
  docText(sheet: string, ref: string): string {
    return call(() => this.#inner.docText(sheet, ref));
  }

  docSheetRange(ref: string): DataRange {
    return call(() => this.#inner.docSheetRange(ref));
  }

  docSheetTable(sheet: string, id: string): DocTable {
    return call(() => this.#inner.docSheetTable(sheet, id));
  }

  docTableStyles(): DocTableStyle[] {
    return call(() => this.#inner.docTableStyles());
  }

  /** The built-in document styles, in gallery order. */
  docStyles(): DocStyle[] {
    return call(() => this.#inner.docStyles());
  }

  /** The sheet's pivot table definitions. */
  pivotTables(sheet: string): PivotTable[] {
    return call(() => this.#inner.pivotTables(sheet));
  }

  /** The current values in a pivot table. */
  pivotData(sheet: string, id: string): PivotData {
    return call(() => this.#inner.pivotData(sheet, id));
  }

  /** The sheet's saved print settings. */
  pageLayout(sheet: string): PageLayout {
    return call(() => this.#inner.pageLayout(sheet));
  }

  /** Printable pages for a sheet, workbook or selection. */
  printPlan(request: PrintPlanRequest): PrintPage[] {
    return call(() => this.#inner.printPlan(request));
  }

  /** The workbook's defined names. */
  definedNames(): DefinedName[] {
    return call(() => this.#inner.definedNames());
  }

  /** What a formula (`=...`) gives in a cell without being put there: its values, row by row. */
  evaluateFormula(sheet: string, at: CellRef, input: string): Value[] {
    return call(() => this.#inner.evaluateFormula(sheet, at, input));
  }

  /** When the workbook recalculates formulas. */
  calculationMode(): CalculationMode {
    return call(() => this.#inner.calculationMode());
  }

  /** The sites the workbook's pages may reach (decision 0023), by name: `example.com`, or
   * `*.example.com` for every subdomain of it. */
  allowedDomains(): string[] {
    return this.#inner.allowedDomains();
  }

  /** The worksheet's saved outline groups. */
  outlineGroups(sheet: string): OutlineGroup[] {
    return call(() => this.#inner.outlineGroups(sheet));
  }

  /** The validation rule interpreted at the cell. */
  dataValidation(sheet: string, at: CellRef): DataValidation | null {
    return call(() => this.#inner.dataValidation(sheet, at));
  }

  /** The choices a list rule offers in the cell's dropdown, in order. */
  validationChoices(sheet: string, at: CellRef): string[] {
    return call(() => this.#inner.validationChoices(sheet, at));
  }

  /** Checks a prospective input without changing the workbook. */
  validateCellInput(sheet: string, at: CellRef, input: string): ValidationResult {
    return call(() => this.#inner.validateCellInput(sheet, at, input));
  }

  /** The cell writes and any occupied destination of a split. */
  splitTextPreview(
    sheet: string,
    range: Range,
    delimiters: SplitDelimiter[],
    options?: SplitOptions,
  ): SplitTextPreview {
    return call(() => this.#inner.splitTextPreview(sheet, range, delimiters, options));
  }

  /** Excel's Circle Invalid Data: the range's cells that fail their rule, at most 255. */
  invalidCells(sheet: string, range: Range): CellRef[] {
    return call(() => this.#inner.invalidCells(sheet, range));
  }

  /** Values inferred from the existing examples in a destination column. */
  flashFillPreview(sheet: string, source: Range, outputColumn: number): DataWrite[] {
    return call(() => this.#inner.flashFillPreview(sheet, source, outputColumn));
  }

  /** Later rows that match a previous row's displayed values. */
  duplicateRows(sheet: string, range: Range, columns: number[], hasHeader: boolean): number[] {
    return call(() => this.#inner.duplicateRows(sheet, range, columns, hasHeader));
  }

  /** The sheet's slicers. */
  slicers(sheet: string): Slicer[] {
    return call(() => this.#inner.slicers(sheet));
  }

  /** The available values of a slicer's selected field. */
  slicerValues(sheet: string, id: string): Value[] {
    return call(() => this.#inner.slicerValues(sheet, id));
  }

  /** Calculated data for the chart's Insert gallery type. */
  insertChartData(sheet: string, id: string): InsertChartData {
    return call(() => this.#inner.insertChartData(sheet, id));
  }

  /** The linked cells (`setLink`), in row and then column order. */
  links(sheet: string): CellLink[] {
    return call(() => this.#inner.links(sheet));
  }

  /** The comment threads, by cell in row and then column order, then as they were added. */
  comments(sheet: string): CommentThread[] {
    return call(() => this.#inner.comments(sheet));
  }

  /** The sheet's filter, or null when it has none. */
  filter(sheet: string): Filter | null {
    return call(() => this.#inner.filter(sheet));
  }

  /**
   * The rows the sheet's filter hides, in order, from the cells' current values. Rows hidden by
   * hand are in `layout`, not here.
   */
  filteredRows(sheet: string): number[] {
    return Array.from(call(() => this.#inner.filteredRows(sheet)));
  }

  /** The tables, in the order they were added, with their columns' names and types. */
  tables(sheet: string): TableView[] {
    return call(() => this.#inner.tables(sheet));
  }

  /** The charts floating over the sheet, bottom to top. */
  charts(sheet: string): Chart[] {
    return call(() => this.#inner.charts(sheet));
  }

  /** A chart's labels and series values, read from the cells, ready to draw. */
  chartData(sheet: string, id: string): ChartData {
    return call(() => this.#inner.chartData(sheet, id));
  }

  /** The workbook's file, at the current version. */
  toJson(): string {
    return this.#inner.toJson();
  }

  free(): void {
    this.#inner.free();
  }

  [Symbol.dispose](): void {
    this.free();
  }
}

/**
 * A Word file (.docx) read into a document's content (`doc`, its paragraphs `p1`, `p2`, … as
 * `setDoc` and `Workbook.fromDoc` take them), with what it had that a document cannot hold,
 * counted (`leftOut`). Refused with `invalid_docx` when it is not a Word file this reads.
 */
export function docFromDocx(bytes: Uint8Array): DocxRead {
  return call(() => wasmDocFromDocx(bytes));
}

/** A cell's address as people write it, such as `B3`. */
export function toA1(row: number, col: number): string {
  return call(() => wasmToA1(row, col));
}

/** The cell an address such as `B3` names. */
export function fromA1(address: string): CellRef {
  return call(() => wasmFromA1(address));
}

/** The time now, as the engine's clock takes it: local time is UTC plus the offset. */
export function clockNow(): Clock {
  const date = new Date();
  return { unixMs: date.getTime(), utcOffsetMinutes: -date.getTimezoneOffset() };
}

/**
 * Every function formulas can call, by category, with its syntax (`SUM(value1, [value2, …])`)
 * and a one-sentence description, as Sheets' help gives them.
 */
export function functionCatalog(): FunctionInfo[] {
  return wasmFunctionCatalog();
}

/**
 * A cell's input as it is when copied `rows` down and `cols` right (negative: up, left): a
 * formula's relative references move by as much, its `$` parts stay, and a reference moved off
 * the sheet becomes `#REF!`. Any other input comes back as it is. The offsets are whole numbers.
 */
export function translateFormula(input: string, rows: number, cols: number): string {
  return wasmTranslateFormula(input, rows, cols);
}

/** A number as a number format shows it (the automatic format without one). */
export function formatNumber(value: number, format?: NumberFormat): Shown {
  return call(() => wasmFormatNumber(value, format ?? null));
}

/** The pattern a number format shows by: its own, or its kind's; `undefined` for automatic. */
export function numberFormatPattern(format: NumberFormat): string | undefined {
  return call(() => wasmNumberFormatPattern(format));
}

/** Whether a custom number format pattern can be read. */
export function isValidNumberFormat(pattern: string): boolean {
  return wasmIsValidNumberFormat(pattern);
}

/**
 * The number format after Increase (`more`) or Decrease decimal places, for a cell with this
 * format and value, as Sheets changes it; `undefined` when nothing changes.
 */
export function changeDecimals(
  format: NumberFormat | undefined,
  value: Value | undefined,
  more: boolean,
): NumberFormat | undefined {
  return call(() => wasmChangeDecimals(format, value, more));
}

/** The engine's version, which every change it makes carries (`Envelope.engine`). */
export function engineVersion(): string {
  return wasmEngineVersion();
}

/** The version of the workbook file this build writes. */
export function workbookFileVersion(): number {
  return fileVersion();
}

/** The ordinary workbook number format used by a Home preset. */
export function homeNumberFormat(preset: HomeNumberFormat): NumberFormat {
  return call(() => wasmHomeNumberFormat(preset));
}

/** Named cell styles for the Home gallery. */
export function cellStyleCatalog(): CellStyle[] {
  return call(wasmCellStyleCatalog);
}

/** Named table styles for the Home gallery. */
export function tableStyleCatalog(): TableStylePreset[] {
  return call(wasmTableStyleCatalog);
}

/** Colors and shades from the default workbook theme. */
export function themeColors(): ThemeColor[] {
  return call(wasmThemeColors);
}

/** Shape choices in the Insert gallery. */
export function shapeCatalog(): ShapePreset[] {
  return call(wasmShapeCatalog);
}

/** Chart choices in the Insert gallery. */
export function insertChartCatalog(): ChartPreset[] {
  return call(wasmInsertChartCatalog);
}
