import { call } from './errors.ts';
export { CoreError } from './errors.ts';
import { patchCells } from './sheetCells.ts';
import { instrument, measure } from './boundaryPerf.ts';
import {
  cellStyleCatalog as rawCellStyleCatalog,
  changeDecimals as rawChangeDecimals,
  fileVersion,
  protectionHash as rawProtectionHash,
  formatNumber as rawFormatNumber,
  formattedEntryDisplay as rawFormattedEntryDisplay,
  fromA1 as rawFromA1,
  functionCatalog as rawFunctionCatalog,
  homeNumberFormat as rawHomeNumberFormat,
  insertChartCatalog as rawInsertChartCatalog,
  isValidNumberFormat as rawIsValidNumberFormat,
  numberFormatPattern as rawNumberFormatPattern,
  shapeCatalog as rawShapeCatalog,
  tableStyleCatalog as rawTableStyleCatalog,
  themeColors as rawThemeColors,
  toA1 as rawToA1,
  translateFormula as rawTranslateFormula,
  transposeFormula as rawTransposeFormula,
  Workbook as WasmWorkbook,
} from '../wasm/usual_wasm.js';

// The opt-in boundary profiler (`boundaryPerf.ts`): Vite folds this away in ordinary builds.
declare const UOC_BOUNDARY_PERF: boolean;
const perf = typeof UOC_BOUNDARY_PERF !== 'undefined' && UOC_BOUNDARY_PERF;
if (perf) instrument(WasmWorkbook);
const timed = <T extends unknown[], R>(name: string, fn: (...args: T) => R) =>
  perf ? measure(name, fn) : fn;
const wasmCellStyleCatalog = timed('cellStyleCatalog', rawCellStyleCatalog);
const wasmChangeDecimals = timed('changeDecimals', rawChangeDecimals);
const wasmProtectionHash = timed('protectionHash', rawProtectionHash);
const wasmFormatNumber = timed('formatNumber', rawFormatNumber);
const wasmFormattedEntryDisplay = timed('formattedEntryDisplay', rawFormattedEntryDisplay);
const wasmFromA1 = timed('fromA1', rawFromA1);
const wasmFunctionCatalog = timed('functionCatalog', rawFunctionCatalog);
const wasmHomeNumberFormat = timed('homeNumberFormat', rawHomeNumberFormat);
const wasmInsertChartCatalog = timed('insertChartCatalog', rawInsertChartCatalog);
const wasmIsValidNumberFormat = timed('isValidNumberFormat', rawIsValidNumberFormat);
const wasmNumberFormatPattern = timed('numberFormatPattern', rawNumberFormatPattern);
const wasmShapeCatalog = timed('shapeCatalog', rawShapeCatalog);
const wasmTableStyleCatalog = timed('tableStyleCatalog', rawTableStyleCatalog);
const wasmThemeColors = timed('themeColors', rawThemeColors);
const wasmToA1 = timed('toA1', rawToA1);
const wasmTranslateFormula = timed('translateFormula', rawTranslateFormula);
const wasmTransposeFormula = timed('transposeFormula', rawTransposeFormula);

/** Whether a defined name is a hidden link anchor (`_Link1`), shown nowhere (LINK-ANCHOR-001). */
export function isLinkName(name: string): boolean {
  return name.slice(0, 5).toLowerCase() === '_link';
}

// Operations cross to the engine as JSON, which it reads with the reader its files need. They
// read as JavaScript values read: a property set to `undefined` as `null`, and a lone surrogate
// (which JSON escapes, and the engine refuses) as U+FFFD, as strings crossing on their own do.
const unsetAsNull = (_key: string, value: unknown) => (value === undefined ? null : value);
const loneSurrogate = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;
const wellFormed = (key: string, value: unknown) =>
  typeof value === 'string' ? value.replace(loneSurrogate, '\uFFFD') : unsetAsNull(key, value);
function opsJson(ops: Op[]): string {
  const json = JSON.stringify(ops, unsetAsNull);
  // A lone surrogate is written as an escape (a backslash written is doubled, so this can also
  // match text that only looks like one: written again, it stays as it is).
  return /\\u[dD][89a-fA-F]/.test(json) ? JSON.stringify(ops, wellFormed) : json;
}
import type {
  SheetBorderLines as BorderLines,
  SheetBorderRegions as BorderRegions,
  SheetCellFormat as CellFormat,
  SheetCellLink as CellLink,
  SheetCellNote as CellNote,
  SheetCellStyle as CellStyle,
  SheetClipboardRange as ClipboardRange,
  SheetConditionalFormat as ConditionalFormat,
  SheetConditionalRule as ConditionalRule,
  SheetCellRef as CellRef,
  SheetCellView as CellView,
  SheetCircularReference as CircularReference,
  SheetSpillRange as SpillRange,
  SheetClock as Clock,
  SheetChart as Chart,
  SheetChartData as ChartData,
  SheetCommentThread as CommentThread,
  SheetFilter as Filter,
  SheetFormattedCell as FormattedCell,
  SheetFormatRegion as FormatRegion,
  SheetFunctionInfo as FunctionInfo,
  SheetHomeNumberFormat as HomeNumberFormat,
  SheetNumberFormat as NumberFormat,
  SheetOp as Op,
  SheetRange as Range,
  SheetSheetInfo as SheetInfo,
  SheetSheetLayout as SheetLayout,
  SheetShown as Shown,
  SheetTableStylePreset as TableStylePreset,
  SheetTableView as TableView,
  SheetThemeColor as ThemeColor,
  SheetValue as Value,
  SheetChartPreset as ChartPreset,
  SheetDrawing as Drawing,
  SheetInsertChartData as InsertChartData,
  SheetPivotData as PivotData,
  SheetPivotTable as PivotTable,
  SheetCalculationMode as CalculationMode,
  SheetDefinedName as DefinedName,
  SheetDataLink as DataLink,
  SheetDataLinkUse as DataLinkUse,
  SheetLinkAddress as LinkAddress,
  SheetLinkArea as LinkArea,
  SheetLinkPlace as LinkPlace,
  SheetLinkReference as LinkReference,
  SheetLinkSource as LinkSource,
  SheetLinkValue as LinkValue,
  SheetPageLayout as PageLayout,
  SheetPrintPage as PrintPage,
  SheetPrintPlanRequest as PrintPlanRequest,
  SheetDataValidation as DataValidation,
  SheetDataWrite as DataWrite,
  SheetOutlineGroup as OutlineGroup,
  SheetSplitDelimiter as SplitDelimiter,
  SheetSplitOptions as SplitOptions,
  SheetSplitTextPreview as SplitTextPreview,
  SheetValidationResult as ValidationResult,
  SheetShapePreset as ShapePreset,
  SheetSlicer as Slicer,
  SheetApplied as Applied,
  SheetRangeRead as RangeRead,
  SheetSheetSummary as SheetSummary,
  SheetSummarized as Summarized,
} from '../wasm/usual_wasm.js';

export type {
  SheetAllowedAction as AllowedAction,
  SheetProtection as Protection,
  SheetPasswordHash as PasswordHash,
  SheetEditRange as EditRange,
  SheetFormulaError as FormulaError,
  SheetRunScript as RunScript,
  SheetRunUnderline as RunUnderline,
  SheetApplied as Applied,
  SheetCellChange as CellChange,
  SheetCellShown as CellShown,
  SheetSummarized as Summarized,
  SheetSummary as Summary,
  SheetSummaryItem as SummaryItem,
  SheetTouched as Touched,
  SheetAxisRun as AxisRun,
  SheetAxisSpan as AxisSpan,
  SheetAxisState as AxisState,
  SheetCellInput as CellInput,
  SheetCellRead as CellRead,
  SheetCellText as CellText,
  SheetChanged as Changed,
  SheetListRestore as ListRestore,
  SheetNameSummary as NameSummary,
  SheetObjectSummary as ObjectSummary,
  SheetRangeRead as RangeRead,
  SheetRegion as Region,
  SheetRegionsRestore as RegionsRestore,
  SheetRestore as Restore,
  SheetSheetChange as SheetChange,
  SheetSheetParts as SheetParts,
  SheetSheetPut as SheetPut,
  SheetSheetRestore as SheetRestore,
  SheetSheetSummary as SheetSummary,
  SheetTable as Table,
  SheetTableColumn as TableColumn,
  SheetTableSummary as TableSummary,
  SheetAxisOptions as AxisOptions,
  SheetBaseline as Baseline,
  SheetBorder as Border,
  SheetBorderEdge as BorderEdge,
  SheetBorderLines as BorderLines,
  SheetBorderPatch as BorderPatch,
  SheetBorderRegion as BorderRegion,
  SheetBorderRegions as BorderRegions,
  SheetBorderPreset as BorderPreset,
  SheetBorderStyle as BorderStyle,
  SheetFillPattern as FillPattern,
  SheetGradientFill as GradientFill,
  SheetPatternStyle as PatternStyle,
  SheetCellFormat as CellFormat,
  SheetCellLink as CellLink,
  SheetCellNote as CellNote,
  SheetCellStyle as CellStyle,
  SheetClearMode as ClearMode,
  SheetClipboardBorder as ClipboardBorder,
  SheetClipboardCell as ClipboardCell,
  SheetClipboardFormat as ClipboardFormat,
  SheetClipboardRange as ClipboardRange,
  SheetClipboardValidation as ClipboardValidation,
  SheetCellRef as CellRef,
  SheetCellView as CellView,
  SheetCircularReference as CircularReference,
  SheetSpillRange as SpillRange,
  SheetChange as Change,
  SheetClock as Clock,
  SheetChart as Chart,
  SheetChartAnchor as ChartAnchor,
  SheetChartData as ChartData,
  SheetChartKind as ChartKind,
  SheetChartSeries as ChartSeries,
  SheetChartSpec as ChartSpec,
  SheetColorFilter as ColorFilter,
  SheetColorTarget as ColorTarget,
  SheetColorStop as ColorStop,
  SheetDatePeriod as DatePeriod,
  SheetThreshold as Threshold,
  SheetColumnFilter as ColumnFilter,
  SheetColumnLayout as ColumnLayout,
  SheetColumnType as ColumnType,
  SheetComment as Comment,
  SheetCommentThread as CommentThread,
  SheetCondition as Condition,
  SheetConditionalEffect as ConditionalEffect,
  SheetConditionalFormat as ConditionalFormat,
  SheetConditionalRule as ConditionalRule,
  SheetDataBar as DataBar,
  SheetDataLabels as DataLabels,
  SheetDataRange as DataRange,
  SheetDeleteShift as DeleteShift,
  SheetDropdownOption as DropdownOption,
  SheetFilled as Filled,
  SheetFilter as Filter,
  SheetFilterCriteria as FilterCriteria,
  SheetFormattedCell as FormattedCell,
  SheetFormatPatch as FormatPatch,
  SheetFormatRegion as FormatRegion,
  SheetFunctionCategory as FunctionCategory,
  SheetFunctionInfo as FunctionInfo,
  SheetGridlines as Gridlines,
  SheetHomeNumberFormat as HomeNumberFormat,
  SheetHorizontalAlign as HorizontalAlign,
  SheetIconSet as IconSet,
  SheetInsertShift as InsertShift,
  SheetLabelPosition as LabelPosition,
  SheetLegendPosition as LegendPosition,
  SheetMergeHow as MergeHow,
  SheetNumberFormat as NumberFormat,
  SheetNumberFormatKind as NumberFormatKind,
  SheetOp as Op,
  SheetPasteMode as PasteMode,
  SheetPieLabel as PieLabel,
  SheetPointShape as PointShape,
  SheetRange as Range,
  SheetRelativeDate as RelativeDate,
  SheetRotation as Rotation,
  SheetRowLayout as RowLayout,
  SheetRuleIcon as RuleIcon,
  SheetSeriesData as SeriesData,
  SheetSeriesKind as SeriesKind,
  SheetSheetInfo as SheetInfo,
  SheetSheetLayout as SheetLayout,
  SheetShown as Shown,
  SheetSortKey as SortKey,
  SheetStacking as Stacking,
  SheetStackedRotation as StackedRotation,
  SheetTableColumnView as TableColumnView,
  SheetTableStyle as TableStyle,
  SheetTableStyleFamily as TableStyleFamily,
  SheetTableStylePreset as TableStylePreset,
  SheetTableView as TableView,
  SheetThemeColor as ThemeColor,
  SheetTrendline as Trendline,
  SheetTrendlineKind as TrendlineKind,
  SheetValue as Value,
  SheetVerticalAlign as VerticalAlign,
  SheetWrap as Wrap,
  SheetBoxSummary as BoxSummary,
  SheetChartBin as ChartBin,
  SheetChartLine as ChartLine,
  SheetChartOptions as ChartOptions,
  SheetChartPreset as ChartPreset,
  SheetDrawing as Drawing,
  SheetDrawingContent as DrawingContent,
  SheetDrawingPlacement as DrawingPlacement,
  SheetDrawingStyle as DrawingStyle,
  SheetObjectKind as ObjectKind,
  SheetObjectRef as ObjectRef,
  SheetHierarchyNode as HierarchyNode,
  SheetImageFormat as ImageFormat,
  SheetInsertChartData as InsertChartData,
  SheetParetoPoint as ParetoPoint,
  SheetPivotAggregate as PivotAggregate,
  SheetPivotDesign as PivotDesign,
  SheetPivotLayout as PivotLayout,
  SheetPivotSubtotals as PivotSubtotals,
  SheetTimeline as Timeline,
  SheetTimelinePeriod as TimelinePeriod,
  SheetPivotData as PivotData,
  SheetPivotFilter as PivotFilter,
  SheetPivotMeasure as PivotMeasure,
  SheetPivotRowItem as PivotRowItem,
  SheetPivotShowAs as PivotShowAs,
  SheetPivotSort as PivotSort,
  SheetPivotTopBy as PivotTopBy,
  SheetPivotValueCondition as PivotValueCondition,
  SheetPivotValueFilter as PivotValueFilter,
  SheetPivotSource as PivotSource,
  SheetPivotTable as PivotTable,
  SheetShapePreset as ShapePreset,
  SheetSlicer as Slicer,
  SheetWaterfallPoint as WaterfallPoint,
  SheetCalculationMode as CalculationMode,
  SheetDefinedName as DefinedName,
  SheetDataLink as DataLink,
  SheetDataLinkUse as DataLinkUse,
  SheetLinkAddress as LinkAddress,
  SheetLinkArea as LinkArea,
  SheetLinkCellRef as LinkCellRef,
  SheetLinkError as LinkError,
  SheetLinkPlace as LinkPlace,
  SheetLinkReference as LinkReference,
  SheetLinkSource as LinkSource,
  SheetLinkValue as LinkValue,
  SheetPageLayout as PageLayout,
  SheetPageCentering as PageCentering,
  SheetPageMargins as PageMargins,
  SheetPageOrientation as PageOrientation,
  SheetPageScale as PageScale,
  SheetPageSetup as PageSetup,
  SheetPaperSize as PaperSize,
  SheetPrintPage as PrintPage,
  SheetPrintPlanRequest as PrintPlanRequest,
  SheetPrintScope as PrintScope,
  SheetPrintColor as PrintColor,
  SheetPageOrder as PageOrder,
  SheetLineSpan as LineSpan,
  SheetPrintTitles as PrintTitles,
  SheetHeaderFooter as HeaderFooter,
  SheetHeaderFooterRun as HeaderFooterRun,
  SheetHeaderFooterRuns as HeaderFooterRuns,
  SheetHeaderFooterText as HeaderFooterText,
  SheetPrintFields as PrintFields,
  SheetDataAxis as DataAxis,
  SheetDataSortKey as DataSortKey,
  SheetDataSortOptions as DataSortOptions,
  SheetDataSortOrder as DataSortOrder,
  SheetDataValidation as DataValidation,
  SheetDataWrite as DataWrite,
  SheetOutlineGroup as OutlineGroup,
  SheetDateOrder as DateOrder,
  SheetSplitColumnFormat as SplitColumnFormat,
  SheetSplitDelimiter as SplitDelimiter,
  SheetSplitOptions as SplitOptions,
  SheetSplitQualifier as SplitQualifier,
  SheetSplitTextPreview as SplitTextPreview,
  SheetValidationResult as ValidationResult,
  SheetValidationAlert as ValidationAlert,
  SheetValidationAlertStyle as ValidationAlertStyle,
  SheetValidationBound as ValidationBound,
  SheetValidationComparison as ValidationComparison,
  SheetValidationCriteria as ValidationCriteria,
  SheetValidationList as ValidationList,
  SheetValidationMessage as ValidationMessage,
  SheetValidationOperator as ValidationOperator,
  SheetValidationRangeSource as ValidationRangeSource,
} from '../wasm/usual_wasm.js';

/** Creates an Excel sheet/range password verifier with a fresh 128-bit salt. */
export function protectionHash(password: string) {
  return call(() => wasmProtectionHash(password, crypto.getRandomValues(new Uint8Array(16))));
}

export class Workbook implements Disposable {
  #inner: WasmWorkbook;
  /** The sheet whose cells `openCells` keeps in step, and its cells as last read. */
  #open: { sheet: string; cells: CellView[] } | undefined;

  private constructor(inner: WasmWorkbook) {
    this.#inner = inner;
  }

  /** A new workbook, with one empty sheet. */
  static create(): Workbook {
    return new Workbook(new WasmWorkbook()).#clocked();
  }

  /** The workbook a native snapshot holds. */
  static fromJson(json: string): Workbook {
    return new Workbook(call(() => WasmWorkbook.fromJson(json))).#clocked();
  }

  static readXlsx(bytes: Uint8Array, prefix = '') {
    const [content, leftOut] = call(() => WasmWorkbook.readXlsx(bytes, prefix));
    return { content, leftOut };
  }

  static appendImported(existing: string, source: string, names: string[]): string {
    return call(() => WasmWorkbook.appendImported(existing, source, names));
  }

  toXlsx() {
    const [bytes, leftOut] = call(() => this.#inner.toXlsx());
    return { bytes, leftOut };
  }

  /** Apply the operations as one edit. Apply the returned reverse to undo it. */
  apply(input: Op | Op[], clock: Clock = clockNow()): Applied {
    const ops = opsJson(Array.isArray(input) ? input : [input]);
    return call(() => this.#inner.applyBatch(ops, clock));
  }

  /** Apply one edit and return its reverse, changed regions and local history summary. */
  applySummarized(input: Op | Op[], undo = false, clock: Clock = clockNow()): Summarized {
    const ops = opsJson(Array.isArray(input) ? input : [input]);
    return call(() => this.#inner.applySummarized(ops, undo, clock));
  }

  /**
   * A range's values, inputs (formulas as written) and formats, row by row, by its address
   * (`A1:D20`, `B3`, `A:C`), on a sheet given by its ID or name. Whole rows or columns are read
   * to the sheet's used end.
   */
  readRange(sheet: string, address: string): RangeRead {
    return call(() => this.#inner.readRange(sheet, address));
  }

  /** The selected array's outline and anchor formula, including blocked spills. */
  spillRange(sheet: string, at: CellRef): SpillRange | undefined {
    return call(() => this.#inner.spillRange(sheet, at));
  }

  /** The first circular reference, preferring the current sheet. */
  circularReference(sheet: string): CircularReference | undefined {
    return call(() => this.#inner.circularReference(sheet));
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

  structureProtected() {
    return this.#inner.structureProtected();
  }
  hasSessionProtectionAccess(restoring: boolean) {
    return this.#inner.hasSessionProtectionAccess(restoring);
  }
  protectionPaused(sheet: string) {
    return this.#inner.protectionPaused(sheet);
  }
  unlockedAreas(sheet: string) {
    return call(() => this.#inner.unlockedAreas(sheet));
  }
  editableRange(sheet: string, range: Range) {
    return call(() => this.#inner.editableRange(sheet, range));
  }
  structurePasswordRequired() {
    return this.#inner.structurePasswordRequired();
  }
  authorizeStructure(password: string) {
    call(() => this.#inner.authorizeStructure(password));
  }
  accessProtection(sheet: string, range: string | undefined, password: string, resume = false) {
    call(() => this.#inner.accessProtection(sheet, range, password, resume));
  }

  /** Reopen the authoritative local storage record, expiring session-only grants. */
  reloadSnapshot(file: string) {
    const next = call(() => WasmWorkbook.fromJson(file));
    this.#inner.free();
    this.#inner = next;
    this.#open = undefined;
    this.#clocked();
  }

  /** The sheets, in order. */
  sheets(): SheetInfo[] {
    return call(() => this.#inner.sheets());
  }

  /** The cells of a sheet that have an input, in row and then column order. */
  cells(sheet: string): CellView[] {
    if (this.#open?.sheet === sheet) return this.openCells(sheet);
    return call(() => this.#inner.cells(sheet));
  }

  /**
   * The cells of the sheet open in an editor, as `cells` gives them, kept in step with the
   * workbook's changes: read again after an edit, only what the edit changed on the sheet comes
   * from the engine, and the very same list comes back when nothing on it changed. One sheet at
   * a time (opening another stops following the first). The list is shared: do not change it.
   */
  openCells(sheet: string): CellView[] {
    const open = this.#open;
    if (open?.sheet === sheet) {
      let changes;
      try {
        changes = call(() => this.#inner.cellChanges());
      } catch (error) {
        this.#open = undefined;
        throw error;
      }
      if (changes === undefined) return open.cells;
      if (changes !== null) return (open.cells = patchCells(open.cells, changes));
    }
    this.#open = undefined;
    const cells = JSON.parse(call(() => this.#inner.openCells(sheet))) as CellView[];
    this.#open = { sheet, cells };
    return cells;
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

  /**
   * The workbook's defined names that people see: the hidden `_Link` names links make
   * (LINK-ANCHOR-001) are left out, as `allDefinedNames` has them.
   */
  definedNames(): DefinedName[] {
    return this.allDefinedNames().filter((name) => !isLinkName(name.name));
  }

  /** Every defined name, the hidden `_Link` ones too. */
  allDefinedNames(): DefinedName[] {
    return call(() => this.#inner.definedNames());
  }

  /**
   * What a sheet's cells, a defined name or a Sheet Table give a document (LINK-SHEET-001).
   * Throws `missingAddress` when there is no such sheet, anchor or address.
   */
  linkValue(sheet: string, at: LinkAddress): LinkValue {
    return call(() => this.#inner.linkValue(sheet, at));
  }

  /** The documents' anchors formulas name, with their cached values and cells (LINK-SHEET-002). */
  dataLinks(): DataLinkUse[] {
    return call(() => this.#inner.dataLinks());
  }

  /** The Sheet Tables and visible defined names of a sheet a document can link to. */
  linkSources(sheet: string): LinkSource[] {
    return call(() => this.#inner.linkSources(sheet));
  }

  /** The ID of the Sheet Table or defined name a range is exactly, if there is one. */
  linkAnchorAt(sheet: string, range: Range): string | undefined {
    return call(() => this.#inner.linkAnchorAt(sheet, range));
  }

  /** The name the next hidden link anchor takes: `_Link1`, `_Link2`, … */
  nextLinkName(): string {
    return call(() => this.#inner.nextLinkName());
  }

  /** The links a formula names by names the workbook has no link for yet, as written. */
  unknownLinks(input: string): LinkPlace[] {
    return call(() => this.#inner.unknownLinks(input));
  }

  /** The links one cell's formula names, each once. */
  cellLinks(sheet: string, row: number, col: number): LinkPlace[] {
    return call(() => this.#inner.cellLinks(sheet, row, col));
  }

  /** The link the workbook keeps for a document's anchor, if any. */
  dataLink(part: string, anchor: string): DataLink | undefined {
    return call(() => this.#inner.dataLink(part, anchor));
  }

  /** The references of the links one sheet's formulas name, each once (LINK-SHEET-003). */
  sheetLinkReferences(sheet: string): LinkReference[] {
    return call(() => this.#inner.sheetLinkReferences(sheet));
  }

  /** The cells a Sheet Table or defined name covers, by its ID. */
  linkAnchorArea(anchor: string): LinkArea | undefined {
    return call(() => this.#inner.linkAnchorArea(anchor));
  }

  /** What a formula (`=...`) gives in a cell without being put there: its values, row by row. */
  evaluateFormula(sheet: string, at: CellRef, input: string): Value[] {
    return call(() => this.#inner.evaluateFormula(sheet, at, input));
  }

  /** The imported workbook's theme colours (light 1, dark 1, light 2, dark 2, accents 1 to 6,
   * hyperlink, followed hyperlink), or null for the default theme. */
  theme(): string[] | null {
    return call(() => this.#inner.theme());
  }

  /** When the workbook recalculates formulas. */
  calculationMode(): CalculationMode {
    return call(() => this.#inner.calculationMode());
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

  /** Linked cells in row and column order, including formula results unless storedOnly is true. */
  links(sheet: string, storedOnly?: boolean): CellLink[] {
    return call(() => this.#inner.links(sheet, storedOnly));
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
    this.#open = undefined;
    this.#inner.free();
  }

  [Symbol.dispose](): void {
    this.free();
  }
}

/** Addresses made, by place (`toA1`). */
const addresses = new Map<number, string>();

/** A cell's address as people write it, such as `B3`. */
export function toA1(row: number, col: number): string {
  // The grid asks for the same addresses on every draw: those of cells on a sheet are kept.
  const inside = Number.isInteger(row) && Number.isInteger(col) && row >= 0 && col >= 0;
  if (!inside || row >= 1_048_576 || col >= 16_384) return call(() => wasmToA1(row, col));
  const key = row * 16_384 + col;
  let address = addresses.get(key);
  if (address === undefined) {
    if (addresses.size >= 100_000) addresses.clear();
    address = call(() => wasmToA1(row, col));
    addresses.set(key, address);
  }
  return address;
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
 * The Excel function catalog, with syntax (`SUM(number1, [number2], …)`)
 * and a short description for each listed function.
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

/** Copies a formula with its relative row and column offsets transposed. */
export function transposeFormula(input: string, from: CellRef, to: CellRef): string {
  return wasmTransposeFormula(input, from.row, from.col, to.row, to.col);
}

/** A number as a number format shows it (the automatic format without one). */
export function formatNumber(value: number, format?: NumberFormat): Shown {
  return call(() => wasmFormatNumber(value, format ?? null));
}

/** The display of a literal entry that will have a number format. */
export function formattedEntryDisplay(
  input: string,
  format: NumberFormat | undefined,
  year: number,
): string | undefined {
  return call(() => wasmFormattedEntryDisplay(input, format ?? null, year));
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

/** The highest native workbook version this build supports. */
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
