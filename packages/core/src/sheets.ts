import {
  AssetStore,
  keepAsset,
  lendMissingAssets,
  lendNamedAssets,
  mirrorHeldAssets,
} from './assets.ts';
import type { EngineHandle, OpenOptions, PartContext } from './engine.ts';
import { call, CoreError } from './errors.ts';
export { CoreError } from './errors.ts';
import {
  consumeCheckpointDelta,
  packChunks,
  type CheckpointDelta,
  type ChunkSource,
} from './checkpoint.ts';
import {
  appendXlsx as ioAppendXlsx,
  readXlsx as ioReadXlsx,
  workbookToXlsx as ioWorkbookToXlsx,
} from './io.ts';
import { decodeCompactCells, layoutParentOf, patchCells } from './sheetCells.ts';
export { layoutParentOf };
import { parseJson, toJson } from './json.ts';
import { instrument, measure } from './boundaryPerf.ts';
import {
  cellStyleCatalog as rawCellStyleCatalog,
  changeDecimals as rawChangeDecimals,
  fileVersion,
  protectionHash as rawProtectionHash,
  formatNumber as rawFormatNumber,
  formattedEntryDisplay as rawFormattedEntryDisplay,
  functionCatalog as rawFunctionCatalog,
  homeNumberFormat as rawHomeNumberFormat,
  insertChartCatalog as rawInsertChartCatalog,
  isValidNumberFormat as rawIsValidNumberFormat,
  numberFormatPattern as rawNumberFormatPattern,
  shapeCatalog as rawShapeCatalog,
  tableStyleCatalog as rawTableStyleCatalog,
  themeColors as rawThemeColors,
  translateFormula as rawTranslateFormula,
  transposeFormula as rawTransposeFormula,
  SheetAccess as WasmAccess,
  Sheets as WasmSheets,
} from '../wasm-sheets/usual_wasm_sheets.js';

// The opt-in boundary profiler (`boundaryPerf.ts`): Vite folds this away in ordinary builds.
declare const UOC_BOUNDARY_PERF: boolean;
const perf = typeof UOC_BOUNDARY_PERF !== 'undefined' && UOC_BOUNDARY_PERF;
if (perf) instrument(WasmSheets);
const timed = <T extends unknown[], R>(name: string, fn: (...args: T) => R) =>
  perf ? measure(name, fn) : fn;
const wasmCellStyleCatalog = timed('cellStyleCatalog', rawCellStyleCatalog);
const wasmChangeDecimals = timed('changeDecimals', rawChangeDecimals);
const wasmProtectionHash = timed('protectionHash', rawProtectionHash);
const wasmFormatNumber = timed('formatNumber', rawFormatNumber);
const wasmFormattedEntryDisplay = timed('formattedEntryDisplay', rawFormattedEntryDisplay);
const wasmFunctionCatalog = timed('functionCatalog', rawFunctionCatalog);
const wasmHomeNumberFormat = timed('homeNumberFormat', rawHomeNumberFormat);
const wasmInsertChartCatalog = timed('insertChartCatalog', rawInsertChartCatalog);
const wasmIsValidNumberFormat = timed('isValidNumberFormat', rawIsValidNumberFormat);
const wasmNumberFormatPattern = timed('numberFormatPattern', rawNumberFormatPattern);
const wasmShapeCatalog = timed('shapeCatalog', rawShapeCatalog);
const wasmTableStyleCatalog = timed('tableStyleCatalog', rawTableStyleCatalog);
const wasmThemeColors = timed('themeColors', rawThemeColors);
const wasmTranslateFormula = timed('translateFormula', rawTranslateFormula);
const wasmTransposeFormula = timed('transposeFormula', rawTransposeFormula);

/** Whether a defined name is a hidden link anchor (`_Link1`), shown nowhere (LINK-ANCHOR-001). */
export function isLinkName(name: string): boolean {
  return name.slice(0, 5).toLowerCase() === '_link';
}

const MAX_ROWS = 1_048_576;
const MAX_COLS = 16_384;

function checkU32(value: number, label: string): number {
  if (!Number.isInteger(value) || value < 0 || value > 0xffff_ffff) {
    throw new CoreError('out_of_bounds', `expected whole number for ${label}, got ${value}`);
  }
  return value;
}

function checkClock(clock: Clock): [number, number] {
  if (
    typeof clock !== 'object' ||
    clock === null ||
    typeof clock.unixMs !== 'number' ||
    typeof clock.utcOffsetMinutes !== 'number'
  ) {
    throw new CoreError('unknown', 'invalid clock');
  }
  return [clock.unixMs, clock.utcOffsetMinutes];
}

const readJson = <T>(fn: () => string): T => parseJson<T>(call(fn));
const readOptJson = <T>(fn: () => string | undefined): T | undefined => {
  const raw = call(fn);
  return raw === undefined ? undefined : parseJson<T>(raw);
};
const checkRange = (r: Range): [number, number, number, number] => [
  checkU32(r.startRow, 'startRow'),
  checkU32(r.startCol, 'startCol'),
  checkU32(r.endRow, 'endRow'),
  checkU32(r.endCol, 'endCol'),
];
import type {
  SheetImageFormat,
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
  SheetPasswordHash as PasswordHash,
  SheetRangeRead as RangeRead,
  SheetSheetSummary as SheetSummary,
  SheetSummarized as Summarized,
} from '../wasm-sheets/usual_wasm_sheets.js';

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
  SheetChartTitlePosition as ChartTitlePosition,
} from '../wasm-sheets/usual_wasm_sheets.js';

/** Creates an Excel sheet/range password verifier with a fresh 128-bit salt. */
export function protectionHash(password: string): PasswordHash {
  return readJson<PasswordHash>(() =>
    wasmProtectionHash(password, crypto.getRandomValues(new Uint8Array(16))),
  );
}

let takeAccess: (access: Access) => WasmAccess;
let wrapAccess: (inner: WasmAccess) => Access;

/**
 * What one person or agent applying changes has unlocked: the workbook's structure, protected
 * sheets and ranges, by their passwords (CHANGE-SAME-003). It is theirs, not the workbook's:
 * whoever holds a workbook keeps one for each author and gives it with their changes
 * (`Workbook.swapAccess`). A workbook's file never carries it.
 */
export class Access implements Disposable {
  #inner: WasmAccess | undefined;

  private constructor(inner: WasmAccess) {
    this.#inner = inner;
  }

  static {
    takeAccess = (access) => {
      const inner = access.#inner;
      if (inner === undefined) throw new CoreError('unknown', 'this access was given away');
      access.#inner = undefined;
      return inner;
    };
    wrapAccess = (inner) => new Access(inner);
  }

  /** An access that has unlocked nothing. */
  static none(): Access {
    return new Access(new WasmAccess());
  }

  /**
   * The access a copy applies changes accepted elsewhere with: they were checked where they
   * were made, under their author's access, so every operation is trusted (CHANGE-SAME-003).
   */
  static accepted(): Access {
    return new Access(WasmAccess.accepted());
  }

  free(): void {
    this.#inner?.free();
    this.#inner = undefined;
  }

  [Symbol.dispose](): void {
    this.free();
  }
}

/** What `Sheets.view()` gives: the workbook's sheets and defined names, without their cells. */
export type SheetsView = { sheets: SheetInfo[]; names: DefinedName[] };

export class Sheets implements EngineHandle<Op, SheetsView> {
  readonly kind = 'sheets';
  /** It backs every sheet tab: the book's sheet tabs show its sheets, in order
   * (CHANGE-BOOK-004). */
  readonly shared = { tabKinds: ['sheet'], parts: () => this.sheets() } as const;
  #inner: WasmSheets;
  #assets: AssetStore;
  #lentAssets: Set<string>;
  /** The sheet whose cells `openCells` keeps in step, and its cells as last read. */
  #open: { sheet: string; cells: CellView[] } | undefined;

  private constructor(inner: WasmSheets, options: OpenOptions, syncAssets = false) {
    this.#inner = inner;
    this.#assets = options.assets ?? new AssetStore();
    if (syncAssets) {
      this.#lentAssets = mirrorHeldAssets(inner, this.#assets);
      lendMissingAssets(inner, this.#assets, this.#lentAssets);
    } else {
      this.#lentAssets = new Set();
    }
  }

  /** A new workbook, with one empty sheet. */
  static create(options: OpenOptions = {}): Sheets {
    return new Sheets(new WasmSheets(), options).#clocked();
  }

  /** The workbook a native snapshot holds; the bytes of the assets it names come from
   * `assets`. */
  static fromJson(json: string, options: OpenOptions = {}): Sheets {
    return new Sheets(
      call(() => WasmSheets.fromJson(json)),
      options,
      true,
    ).#clocked();
  }

  static fromCheckpointPacked(bytes: Uint8Array, options: OpenOptions = {}): Sheets {
    return new Sheets(
      call(() => WasmSheets.fromCheckpointPacked(bytes)),
      options,
      true,
    ).#clocked();
  }

  static fromCheckpoint(
    manifest: Uint8Array,
    chunks: ChunkSource,
    options: OpenOptions = {},
  ): Sheets {
    const { keys, data, lengths } = packChunks(chunks);
    return new Sheets(
      call(() => WasmSheets.fromCheckpoint(manifest, keys, data, lengths)),
      options,
      true,
    ).#clocked();
  }

  /** The store its asset bytes are kept in. */
  get assetStore(): AssetStore {
    return this.#assets;
  }

  /**
   * Applies a change's sheets part (`EngineHandle`): random numbers start from the change's ID
   * (CHANGE-SAME-002), and an accepted change is applied without checking access again
   * (CHANGE-SAME-003).
   */
  applyPart(ops: Op[], ctx: PartContext): { reverse: Op[] } {
    if (!ctx.accepted) return this.apply(ops, ctx.time, ctx.changeId);
    const own = this.swapAccess(Access.accepted());
    try {
      return this.apply(ops, ctx.time, ctx.changeId);
    } finally {
      this.swapAccess(own).free();
    }
  }

  /** A full chunked checkpoint (`EngineHandle`): `checkpointFull()`. */
  checkpoint(): CheckpointDelta {
    return this.checkpointFull();
  }

  /** An `.xlsx` file's sheets as native grids JSON; the bytes of its pictures go to `assets`. */
  static readXlsx(
    bytes: Uint8Array,
    prefix = '',
    assets?: AssetStore,
  ): { content: string; leftOut: string[] } {
    return ioReadXlsx(bytes, prefix, assets);
  }

  static appendImported(existing: string, source: string, names: string[]): string {
    return ioAppendXlsx(existing, source, names);
  }

  toXlsx(): { bytes: Uint8Array<ArrayBuffer>; leftOut: string[] } {
    const packed = this.#inner.checkpointPacked();
    const assets: [string, Uint8Array][] = [];
    for (const id of this.assetIds()) {
      const bytes = this.#assets.get(id) ?? this.#inner.assetBytes(id);
      if (bytes) assets.push([id, bytes]);
    }
    return ioWorkbookToXlsx(packed, assets);
  }

  checkpointPacked(): Uint8Array<ArrayBuffer> {
    return this.#inner.checkpointPacked() as Uint8Array<ArrayBuffer>;
  }

  checkpointFull(): CheckpointDelta {
    return consumeCheckpointDelta(this.#inner.checkpointFull());
  }

  checkpointDirty(): CheckpointDelta {
    return consumeCheckpointDelta(this.#inner.checkpointDirty());
  }

  /**
   * Apply the operations as one edit. Apply the returned reverse to undo it. With `change`, the
   * ID of the change they are (1 to 64 characters), random numbers start from it and the
   * workbook keeps it, so that every copy applying the same changes shows the same values
   * (CHANGE-SAME-002). Without it, they move on for this copy alone.
   */
  apply(input: Op | Op[], clock: Clock = clockNow(), change?: string): Applied {
    const [unixMs, offset] = checkClock(clock);
    const single = Array.isArray(input) ? (input.length === 1 ? input[0] : undefined) : input;
    if (
      change === undefined &&
      single !== undefined &&
      single.type === 'setCell' &&
      typeof single.sheet === 'string' &&
      typeof single.input === 'string' &&
      Number.isInteger(single.row) &&
      single.row >= 0 &&
      single.row <= 0xffff_ffff &&
      Number.isInteger(single.col) &&
      single.col >= 0 &&
      single.col <= 0xffff_ffff &&
      Object.keys(single).length === 5
    ) {
      return readJson<Applied>(() =>
        this.#inner.applySetCell(
          single.sheet,
          single.row,
          single.col,
          single.input,
          unixMs,
          offset,
        ),
      );
    }
    const ops = toJson(Array.isArray(input) ? input : [input]);
    lendNamedAssets(this.#inner, ops, this.#assets, this.#lentAssets);
    return readJson<Applied>(() => this.#inner.applyBatch(ops, unixMs, offset, change));
  }

  /**
   * Applies a sequence of accepted changes in a single engine call without computing reverse
   * operations or change summaries.
   */
  applyAccepted(changes: readonly { id: string; time: Clock; ops: Op[] }[]): void {
    if (changes.length === 0) return;
    const payload = changes.map((c) => {
      const [unixMs, utcOffsetMinutes] = checkClock(c.time);
      return { id: c.id, unixMs, utcOffsetMinutes, ops: c.ops };
    });
    this.#open = undefined;
    const json = toJson(payload);
    lendNamedAssets(this.#inner, json, this.#assets, this.#lentAssets);
    call(() => this.#inner.applyAccepted(json));
  }

  /**
   * Zero-JSON fast path for a single typed `setCell` edit with local history summary and
   * `previousChange` returned in 1 WASM call (eliminates `toJson(ops)` + `lastChange()`).
   */
  applySetCellSummarized(
    sheet: string,
    row: number,
    col: number,
    input: string,
    undo = false,
    clock: Clock = clockNow(),
    change?: string,
  ): {
    reverse: Op[];
    changed: Applied['changed'];
    summary: Summarized['summary'];
    previousChange?: string;
  } {
    const [unixMs, offset] = checkClock(clock);
    return readJson(() =>
      this.#inner.applySetCellSummarized(
        sheet,
        checkU32(row, 'row'),
        checkU32(col, 'col'),
        input,
        undo,
        unixMs,
        offset,
        change,
      ),
    );
  }

  /**
   * Apply one edit and return its reverse, changed regions and local history summary. `change`
   * is as `apply` takes it.
   */
  applySummarized(
    input: Op | Op[],
    undo = false,
    clock: Clock = clockNow(),
    change?: string,
  ): Summarized & { previousChange?: string } {
    const [unixMs, offset] = checkClock(clock);
    const single = Array.isArray(input) ? (input.length === 1 ? input[0] : undefined) : input;
    if (
      single !== undefined &&
      single.type === 'setCell' &&
      typeof single.sheet === 'string' &&
      typeof single.input === 'string' &&
      Number.isInteger(single.row) &&
      single.row >= 0 &&
      single.row <= 0xffff_ffff &&
      Number.isInteger(single.col) &&
      single.col >= 0 &&
      single.col <= 0xffff_ffff &&
      Object.keys(single).length === 5
    ) {
      const res = readJson<{
        reverse: Op[];
        changed: Applied['changed'];
        summary: Summarized['summary'];
        previousChange?: string;
      }>(() =>
        this.#inner.applySetCellSummarized(
          single.sheet,
          single.row,
          single.col,
          single.input,
          undo,
          unixMs,
          offset,
          change,
        ),
      );
      return {
        applied: { reverse: res.reverse, changed: res.changed },
        summary: res.summary,
        ...(res.previousChange !== undefined ? { previousChange: res.previousChange } : {}),
      };
    }
    const previousChange = this.#inner.lastChange();
    const ops = toJson(Array.isArray(input) ? input : [input]);
    lendNamedAssets(this.#inner, ops, this.#assets, this.#lentAssets);
    const res = readJson<Summarized>(() =>
      this.#inner.applySummarized(ops, undo, unixMs, offset, change),
    );
    return previousChange !== undefined ? { ...res, previousChange } : res;
  }

  /** The ID of the latest change applied, which random numbers start from. */
  lastChange(): string | undefined {
    return this.#inner.lastChange();
  }

  /** Puts back the latest change a refused change found (CHANGE-ENV-002). */
  setLastChange(id: string | undefined): void {
    this.#inner.setLastChange(id);
  }

  /**
   * Give the workbook the access of whoever applies the next changes, and get back the one it
   * had. `access` is taken: free the one returned when done with it.
   */
  swapAccess(access: Access): Access {
    const inner = takeAccess(access);
    return wrapAccess(call(() => this.#inner.swapAccess(inner)));
  }

  /**
   * A range's values, inputs (formulas as written) and formats, row by row, by its address
   * (`A1:D20`, `B3`, `A:C`), on a sheet given by its ID or name. Whole rows or columns are read
   * to the sheet's used end.
   */
  readRange(sheet: string, address: string): RangeRead {
    return readJson<RangeRead>(() => this.#inner.readRange(sheet, address));
  }

  /** The selected array's outline and anchor formula, including blocked spills. */
  spillRange(sheet: string, at: CellRef): SpillRange | undefined {
    const row = checkU32(at.row, 'row');
    const col = checkU32(at.col, 'col');
    return readOptJson<SpillRange>(() => this.#inner.spillRange(sheet, row, col));
  }

  /** The first circular reference, preferring the current sheet. */
  circularReference(sheet: string): CircularReference | undefined {
    return readOptJson<CircularReference>(() => this.#inner.circularReference(sheet));
  }

  /** What a sheet, given by its ID or name, holds, in short: its used range, tables, charts… */
  sheetSummary(sheet: string): SheetSummary {
    return readJson<SheetSummary>(() => this.#inner.sheetSummary(sheet));
  }

  /**
   * Sets the date and time `TODAY` and `NOW` see, and works out again the formulas that use the
   * time or random numbers, for this copy's view: the workbook's file stays the same, and so
   * do its random numbers. `apply` sets it to the time now by itself.
   */
  setClock(clock: Clock): void {
    const [unixMs, offset] = checkClock(clock);
    call(() => this.#inner.setClock(unixMs, offset));
  }

  /**
   * Moves the clock on to the time now (or `clock`), as an open workbook's app does every
   * minute: when the date has changed, `TODAY()` and the other volatile formulas are worked out
   * again; otherwise nothing is, so it is cheap. Says whether the date changed, and so whether
   * what the workbook shows (its values, its filters by date) may have.
   */
  tick(clock: Clock = clockNow()): boolean {
    const [unixMs, offset] = checkClock(clock);
    return call(() => this.#inner.tick(unixMs, offset));
  }

  #clocked(): this {
    this.setClock(clockNow());
    return this;
  }

  structureProtected() {
    return this.#inner.structureProtected();
  }
  hasSessionProtectionAccess() {
    return this.#inner.hasSessionProtectionAccess();
  }
  protectionPaused(sheet: string) {
    return this.#inner.protectionPaused(sheet);
  }
  unlockedAreas(sheet: string): Range[] {
    return readJson<Range[]>(() => this.#inner.unlockedAreas(sheet));
  }
  editableRange(sheet: string, range: Range): boolean {
    return call(() => this.#inner.editableRange(sheet, ...checkRange(range)));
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
    const next = call(() => WasmSheets.fromJson(file));
    this.#inner.free();
    this.#inner = next;
    this.#open = undefined;
    this.#clocked();
  }

  view(): SheetsView {
    return { sheets: this.sheets(), names: this.definedNames() };
  }

  /** The sheets, in order. */
  sheets(): SheetInfo[] {
    return readJson<SheetInfo[]>(() => this.#inner.sheets());
  }

  /** The cells of a sheet that have an input, in row and then column order. */
  cells(sheet: string): CellView[] {
    if (this.#open?.sheet === sheet) return this.openCells(sheet);
    return decodeCompactCells(readJson<unknown[]>(() => this.#inner.cells(sheet)));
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
      let raw: string | undefined;
      try {
        raw = call(() => this.#inner.cellChanges());
      } catch (error) {
        this.#open = undefined;
        throw error;
      }
      if (raw === '') return open.cells;
      if (raw !== undefined) {
        const parsed = parseJson<{ areas: Range[]; cells: unknown[]; removed: CellRef[] }>(raw);
        return (open.cells = patchCells(open.cells, {
          areas: parsed.areas,
          cells: decodeCompactCells(parsed.cells),
          removed: parsed.removed,
        }));
      }
    }
    this.#open = undefined;
    const cells = decodeCompactCells(readJson<unknown[]>(() => this.#inner.openCells(sheet)));
    this.#open = { sheet, cells };
    return cells;
  }

  /**
   * Starts tracking incremental cell deltas on `sheet` via `cellChanges()` without serializing
   * every cell of the sheet.
   */
  watchCells(sheet: string): void {
    this.#open = undefined;
    call(() => this.#inner.watchCells(sheet));
  }

  /**
   * Drains incremental cell changes on the watched sheet since `watchCells`/`openCells` or the
   * previous call. Returns `'unchanged'` when nothing changed, `'whole'` when cached rows must be
   * invalidated, or `{ areas, cells, removed }` for targeted patching.
   */
  cellChanges(): 'unchanged' | 'whole' | { areas: Range[]; cells: CellView[]; removed: CellRef[] } {
    const raw = call(() => this.#inner.cellChanges());
    if (raw === '') return 'unchanged';
    if (raw === undefined) return 'whole';
    const parsed = parseJson<{ areas: Range[]; cells: unknown[]; removed: CellRef[] }>(raw);
    return {
      areas: parsed.areas,
      cells: decodeCompactCells(parsed.cells),
      removed: parsed.removed,
    };
  }

  /** One cell's view, or `undefined` when empty. */
  cell(sheet: string, row: number, col: number): CellView | undefined {
    return readOptJson<CellView>(() =>
      this.#inner.cell(sheet, checkU32(row, 'row'), checkU32(col, 'col')),
    );
  }

  /** The cells inside a rectangular area, in row then column order. */
  cellsIn(sheet: string, area: Range): CellView[] {
    return decodeCompactCells(
      readJson<unknown[]>(() => this.#inner.cellsIn(sheet, ...checkRange(area))),
    );
  }

  /** The last row and column on `sheet` with anything in them, or `undefined` when empty. */
  usedEnd(sheet: string): CellRef | undefined {
    return readOptJson<CellRef>(() => this.#inner.usedEnd(sheet));
  }

  /** The first column strictly after `col` in `row` with an input or spilled value. */
  nextInputColumn(sheet: string, row: number, col: number): number | undefined {
    return call(() => this.#inner.nextInputCol(sheet, checkU32(row, 'row'), checkU32(col, 'col')));
  }

  /** Ctrl+Arrow jump target from `from` along `axis` (`'row'` or `'col'`). */
  jumpCell(
    sheet: string,
    from: CellRef,
    axis: 'row' | 'col',
    delta: number,
    count: number,
  ): CellRef {
    return readJson<CellRef>(() =>
      this.#inner.jumpCell(
        sheet,
        checkU32(from.row, 'row'),
        checkU32(from.col, 'col'),
        axis === 'row',
        delta > 0,
        checkU32(count, 'count'),
      ),
    );
  }

  /** The contiguous data region around `active` (Ctrl+A / Filter). */
  currentRegion(sheet: string, active: CellRef): Range {
    return readJson<Range>(() =>
      this.#inner.currentRegion(sheet, checkU32(active.row, 'row'), checkU32(active.col, 'col')),
    );
  }

  /** One cell's set format attributes, or an empty object. */
  format(sheet: string, row: number, col: number): CellFormat {
    return readJson<CellFormat>(() =>
      this.#inner.format(sheet, checkU32(row, 'row'), checkU32(col, 'col')),
    );
  }

  /** The formatted cells, in row and then column order. */
  formats(sheet: string): FormattedCell[] {
    return readJson<FormattedCell[]>(() => this.#inner.formats(sheet));
  }

  /** The marked border lines, horizontal and vertical. */
  borders(sheet: string): BorderLines {
    return readJson<BorderLines>(() => this.#inner.borders(sheet));
  }

  /** The formatted cells as rectangles of one format each: a whole column formatted is one. */
  formatRegions(sheet: string): FormatRegion[] {
    return readJson<FormatRegion[]>(() => this.#inner.formatRegions(sheet));
  }

  /** The marked border lines as rectangles of one line each, horizontal and vertical. */
  borderRegions(sheet: string): BorderRegions {
    return readJson<BorderRegions>(() => this.#inner.borderRegions(sheet));
  }

  /** The merged ranges, in top-left cell order. */
  merges(sheet: string): Range[] {
    return readJson<Range[]>(() => this.#inner.merges(sheet));
  }

  /** The sheet size, row and column overrides, and frozen counts. */
  layout(sheet: string): SheetLayout {
    return readJson<SheetLayout>(() => this.#inner.layout(sheet));
  }

  /** Notes, separate from comment threads, in row and column order. */
  notes(sheet: string): CellNote[] {
    return readJson<CellNote[]>(() => this.#inner.notes(sheet));
  }

  /** Conditional rules in priority order. */
  conditionalRules(sheet: string): ConditionalRule[] {
    return readJson<ConditionalRule[]>(() => this.#inner.conditionalRules(sheet));
  }

  /** Conditional effects that apply to cells in an area of the sheet. */
  conditionalFormats(sheet: string, area: Range): ConditionalFormat[] {
    return readJson<ConditionalFormat[]>(() =>
      this.#inner.conditionalFormats(sheet, ...checkRange(area)),
    );
  }

  /** A snapshot of the source cells for a paste command. */
  copyRange(sheet: string, area: Range): ClipboardRange {
    return readJson<ClipboardRange>(() => this.#inner.copyRange(sheet, ...checkRange(area)));
  }

  /** A snapshot of a sheet suitable for Paste Sheet in another workbook. */
  copySheet(sheet: string): string {
    return call(() => this.#inner.copySheet(sheet));
  }

  /** The numeric run above or to the left of a cell. */
  autoSumRange(sheet: string, at: CellRef): Range | null {
    return readJson<Range | null>(() =>
      this.#inner.autoSumRange(sheet, checkU32(at.row, 'row'), checkU32(at.col, 'col')),
    );
  }

  /** The sheet's drawings in stacking order. */
  drawings(sheet: string): Drawing[] {
    return readJson<Drawing[]>(() => this.#inner.drawings(sheet));
  }

  /** The sheet's pivot table definitions. */
  pivotTables(sheet: string): PivotTable[] {
    return readJson<PivotTable[]>(() => this.#inner.pivotTables(sheet));
  }

  /** The current values in a pivot table. */
  pivotData(sheet: string, id: string): PivotData {
    return readJson<PivotData>(() => this.#inner.pivotData(sheet, id));
  }

  /** The sheet's saved print settings. */
  pageLayout(sheet: string): PageLayout {
    return readJson<PageLayout>(() => this.#inner.pageLayout(sheet));
  }

  /** Printable pages for a sheet, workbook or selection. */
  printPlan(request: PrintPlanRequest): PrintPage[] {
    return readJson<PrintPage[]>(() => this.#inner.printPlan(toJson(request)));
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
    return readJson<DefinedName[]>(() => this.#inner.definedNames());
  }

  /**
   * What a sheet's cells, a defined name or a Sheet Table give a document (LINK-SHEET-001).
   * Throws `missingAddress` when there is no such sheet, anchor or address.
   */
  linkValue(sheet: string | undefined, at: LinkAddress): LinkValue {
    if (sheet === undefined)
      throw new CoreError('missingAddress', 'A link to the sheets names a sheet.');
    return readJson<LinkValue>(() => this.#inner.linkValue(sheet, toJson(at)));
  }

  /** The documents' anchors formulas name, with their cached values and cells (LINK-SHEET-002). */
  dataLinks(): DataLinkUse[] {
    return readJson<DataLinkUse[]>(() => this.#inner.dataLinks());
  }

  /** The Sheet Tables and visible defined names of a sheet a document can link to. */
  linkSources(sheet: string): LinkSource[] {
    return readJson<LinkSource[]>(() => this.#inner.linkSources(sheet));
  }

  /** The ID of the Sheet Table or defined name a range is exactly, if there is one. */
  linkAnchorAt(sheet: string, range: Range): string | undefined {
    return call(() => this.#inner.linkAnchorAt(sheet, ...checkRange(range)));
  }

  /** The name the next hidden link anchor takes: `_Link1`, `_Link2`, … */
  nextLinkName(): string {
    return call(() => this.#inner.nextLinkName());
  }

  /** The links a formula names by names the workbook has no link for yet, as written. */
  unknownLinks(input: string): LinkPlace[] {
    return readJson<LinkPlace[]>(() => this.#inner.unknownLinks(input));
  }

  /** The links one cell's formula names, each once. */
  cellLinks(sheet: string, row: number, col: number): LinkPlace[] {
    return readJson<LinkPlace[]>(() =>
      this.#inner.cellLinks(sheet, checkU32(row, 'row'), checkU32(col, 'col')),
    );
  }

  /** The link the workbook keeps for a document's anchor, if any. */
  dataLink(part: string, anchor: string): DataLink | undefined {
    return readOptJson<DataLink>(() => this.#inner.dataLink(part, anchor));
  }

  /** The references of the links one sheet's formulas name, each once (LINK-SHEET-003). */
  sheetLinkReferences(sheet: string): LinkReference[] {
    return readJson<LinkReference[]>(() => this.#inner.sheetLinkReferences(sheet));
  }

  /** The cells a Sheet Table or defined name covers, by its ID. */
  linkAnchorArea(anchor: string): LinkArea | undefined {
    return readOptJson<LinkArea>(() => this.#inner.linkAnchorArea(anchor));
  }

  /** What a formula (`=...`) gives in a cell without being put there: its values, row by row. */
  evaluateFormula(sheet: string, at: CellRef, input: string): Value[] {
    return readJson<Value[]>(() =>
      this.#inner.evaluateFormula(sheet, checkU32(at.row, 'row'), checkU32(at.col, 'col'), input),
    );
  }

  /** The imported workbook's theme colours (light 1, dark 1, light 2, dark 2, accents 1 to 6,
   * hyperlink, followed hyperlink), or null for the default theme. */
  theme(): string[] | null {
    return readJson<string[] | null>(() => this.#inner.theme());
  }

  /** When the workbook recalculates formulas. */
  calculationMode(): CalculationMode {
    return readJson<CalculationMode>(() => this.#inner.calculationMode());
  }

  /** The worksheet's saved outline groups. */
  outlineGroups(sheet: string): OutlineGroup[] {
    return readJson<OutlineGroup[]>(() => this.#inner.outlineGroups(sheet));
  }

  /** The validation rule interpreted at the cell. */
  dataValidation(sheet: string, at: CellRef): DataValidation | null {
    return readJson<DataValidation | null>(() =>
      this.#inner.dataValidation(sheet, checkU32(at.row, 'row'), checkU32(at.col, 'col')),
    );
  }

  /** The choices a list rule offers in the cell's dropdown, in order. */
  validationChoices(sheet: string, at: CellRef): string[] {
    return readJson<string[]>(() =>
      this.#inner.validationChoices(sheet, checkU32(at.row, 'row'), checkU32(at.col, 'col')),
    );
  }

  /** Checks a prospective input without changing the workbook. */
  validateCellInput(sheet: string, at: CellRef, input: string): ValidationResult {
    return readJson<ValidationResult>(() =>
      this.#inner.validateCellInput(sheet, checkU32(at.row, 'row'), checkU32(at.col, 'col'), input),
    );
  }

  /** The cell writes and any occupied destination of a split. */
  splitTextPreview(
    sheet: string,
    range: Range,
    delimiters: SplitDelimiter[],
    options?: SplitOptions,
  ): SplitTextPreview {
    return readJson<SplitTextPreview>(() =>
      this.#inner.splitTextPreview(
        sheet,
        ...checkRange(range),
        toJson(delimiters),
        options === undefined ? undefined : toJson(options),
      ),
    );
  }

  /** Excel's Circle Invalid Data: the range's cells that fail their rule, at most 255. */
  invalidCells(sheet: string, range: Range): CellRef[] {
    return readJson<CellRef[]>(() => this.#inner.invalidCells(sheet, ...checkRange(range)));
  }

  /** Values inferred from the existing examples in a destination column. */
  flashFillPreview(sheet: string, source: Range, outputColumn: number): DataWrite[] {
    return readJson<DataWrite[]>(() =>
      this.#inner.flashFillPreview(
        sheet,
        ...checkRange(source),
        checkU32(outputColumn, 'outputColumn'),
      ),
    );
  }

  /** Later rows that match a previous row's displayed values. */
  duplicateRows(sheet: string, range: Range, columns: number[], hasHeader: boolean): number[] {
    const cols = Uint32Array.from(columns, (c) => checkU32(c, 'column'));
    return Array.from(
      call(() => this.#inner.duplicateRows(sheet, ...checkRange(range), cols, hasHeader)),
    );
  }

  /** The sheet's slicers. */
  slicers(sheet: string): Slicer[] {
    return readJson<Slicer[]>(() => this.#inner.slicers(sheet));
  }

  /** The available values of a slicer's selected field. */
  slicerValues(sheet: string, id: string): Value[] {
    return readJson<Value[]>(() => this.#inner.slicerValues(sheet, id));
  }

  /** Calculated data for the chart's Insert gallery type. */
  insertChartData(sheet: string, id: string): InsertChartData {
    return readJson<InsertChartData>(() => this.#inner.insertChartData(sheet, id));
  }

  /** Linked cells in row and column order, including formula results unless storedOnly is true. */
  links(sheet: string, storedOnly?: boolean): CellLink[] {
    return readJson<CellLink[]>(() => this.#inner.links(sheet, storedOnly));
  }

  /** The comment threads, by cell in row and then column order, then as they were added. */
  comments(sheet: string): CommentThread[] {
    return readJson<CommentThread[]>(() => this.#inner.comments(sheet));
  }

  /** The sheet's filter, or null when it has none. */
  filter(sheet: string): Filter | null {
    return readJson<Filter | null>(() => this.#inner.filter(sheet));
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
    return readJson<TableView[]>(() => this.#inner.tables(sheet));
  }

  /** The charts floating over the sheet, bottom to top. */
  charts(sheet: string): Chart[] {
    return readJson<Chart[]>(() => this.#inner.charts(sheet));
  }

  /** A chart's labels and series values, read from the cells, ready to draw. */
  chartData(sheet: string, id: string): ChartData {
    return readJson<ChartData>(() => this.#inner.chartData(sheet, id));
  }

  /** The workbook's file, at the current version. */
  /** The file, naming its pictures' assets; their bytes are kept beside it (CHANGE-ASSET-001). */
  toJson(): string {
    return this.#inner.toJson();
  }
  /** The file with the bytes of the assets it names, for a copy with nowhere else to find them. */
  toJsonWithAssets(): string {
    return this.#inner.toJson(true);
  }
  /** Keeps a picture's bytes for this workbook and in its store; returns their asset ID. */
  addAsset(bytes: Uint8Array, format: SheetImageFormat): string {
    const id = call(() => this.#inner.addAsset(bytes, format));
    keepAsset(this.#assets, id, bytes);
    this.#lentAssets.add(id);
    return id;
  }
  /** The asset IDs its pictures name. */
  assetIds(): string[] {
    return this.#inner.assetIds();
  }

  free(): void {
    this.#open = undefined;
    this.#inner.free();
  }

  [Symbol.dispose](): void {
    this.free();
  }
}

/** Column letters cache (0 -> "A", ..., 16383 -> "XFD"). */
const colLetters: string[] = [];
function columnLetters(col: number): string {
  let letters = colLetters[col];
  if (letters !== undefined) return letters;
  let n = col + 1;
  letters = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    letters = String.fromCharCode(65 + rem) + letters;
    n = (n - 1 - rem) / 26;
  }
  colLetters[col] = letters;
  return letters;
}

/** A cell's address as people write it, such as `B3`. Pure JS, matching Rust's `CellRef::new`. */
export function toA1(row: number, col: number): string {
  if (!Number.isInteger(row) || !Number.isInteger(col) || row < 0 || col < 0) {
    throw new CoreError('out_of_bounds', `cell (${row}, ${col}) is outside a sheet`);
  }
  if (row >= MAX_ROWS || col >= MAX_COLS) {
    throw new CoreError('out_of_bounds', `cell (${row}, ${col}) is outside a sheet`);
  }
  return `${columnLetters(col)}${row + 1}`;
}

/** The cell an address such as `B3` names. Pure JS, matching Rust's `CellRef::from_a1`. */
export function fromA1(address: string): CellRef {
  const match = /^([A-Za-z]{1,3})([1-9]\d*)$/.exec(address);
  if (!match) {
    throw new CoreError('invalid_address', `not a cell address: "${address}"`);
  }
  const letters = match[1] as string;
  const digits = match[2] as string;
  let col = 0;
  for (let i = 0; i < letters.length; i++) {
    col = col * 26 + ((letters.charCodeAt(i) & ~32) - 64);
  }
  col -= 1;
  // As Rust reads the row: a number past u32 is not an address; one past the sheet is outside it.
  const number = Number(digits);
  if (!Number.isSafeInteger(number) || number > 0xffff_ffff) {
    throw new CoreError('invalid_address', `not a cell address: "${address}"`);
  }
  const row = number - 1;
  if (row >= MAX_ROWS || col >= MAX_COLS) {
    throw new CoreError('out_of_bounds', `cell (${row}, ${col}) is outside a sheet`);
  }
  return { row, col };
}

/** The time now, as the engine's clock takes it: local time is UTC plus the offset. */
export function clockNow(): Clock {
  const date = new Date();
  return { unixMs: date.getTime(), utcOffsetMinutes: -date.getTimezoneOffset() };
}

// Static catalogs are immutable for the lifetime of the module: fetch across wasm at most once.
let cachedFunctions: FunctionInfo[] | undefined;
let cachedCellStyles: CellStyle[] | undefined;
let cachedTableStyles: TableStylePreset[] | undefined;
let cachedThemeColors: ThemeColor[] | undefined;
let cachedShapes: ShapePreset[] | undefined;
let cachedCharts: ChartPreset[] | undefined;
const cachedHomeFormats = new Map<string, NumberFormat>();
const formatNumberCache = new Map<string, Shown>();
const formatJsonCache = new WeakMap<NumberFormat, string>();
const MAX_FORMAT_NUMBER_CACHE = 4096;

/**
 * The Excel function catalog, with syntax (`SUM(number1, [number2], …)`)
 * and a short description for each listed function.
 */
export function functionCatalog(): FunctionInfo[] {
  return (cachedFunctions ??= parseJson<FunctionInfo[]>(wasmFunctionCatalog()));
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
  return wasmTransposeFormula(
    input,
    checkU32(from.row, 'row'),
    checkU32(from.col, 'col'),
    checkU32(to.row, 'row'),
    checkU32(to.col, 'col'),
  );
}

/** A number as a number format shows it (the automatic format without one). */
export function formatNumber(value: number, format?: NumberFormat): Shown {
  let fmtJson: string | undefined;
  if (format !== undefined && format !== null) {
    fmtJson = formatJsonCache.get(format);
    if (fmtJson === undefined) {
      fmtJson = toJson(format);
      formatJsonCache.set(format, fmtJson);
    }
  }
  const key = `${Object.is(value, -0) ? '-0' : value}|${fmtJson ?? ''}`;
  const cached = formatNumberCache.get(key);
  if (cached !== undefined) return cached;
  const shown = readJson<Shown>(() => wasmFormatNumber(value, fmtJson));
  if (formatNumberCache.size >= MAX_FORMAT_NUMBER_CACHE) {
    const oldest = formatNumberCache.keys().next().value;
    if (oldest !== undefined) formatNumberCache.delete(oldest);
  }
  formatNumberCache.set(key, shown);
  return shown;
}

/** The display of a literal entry that will have a number format. */
export function formattedEntryDisplay(
  input: string,
  format: NumberFormat | undefined,
  year: number,
): string | undefined {
  return call(() =>
    wasmFormattedEntryDisplay(
      input,
      format === undefined || format === null ? undefined : toJson(format),
      year,
    ),
  );
}

/** The pattern a number format shows by: its own, or its kind's; `undefined` for automatic. */
export function numberFormatPattern(format: NumberFormat): string | undefined {
  return call(() => wasmNumberFormatPattern(toJson(format)));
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
  return readOptJson<NumberFormat>(() =>
    wasmChangeDecimals(
      format === undefined ? undefined : toJson(format),
      value === undefined ? undefined : toJson(value),
      more,
    ),
  );
}

/** The highest native workbook version this build supports. */
export function workbookFileVersion(): number {
  return fileVersion();
}

/** The ordinary workbook number format used by a Home preset. */
export function homeNumberFormat(preset: HomeNumberFormat): NumberFormat {
  const cached = cachedHomeFormats.get(preset);
  if (cached !== undefined) return cached;
  const format = readJson<NumberFormat>(() => wasmHomeNumberFormat(toJson(preset)));
  cachedHomeFormats.set(preset, format);
  return format;
}

/** Named cell styles for the Home gallery. */
export function cellStyleCatalog(): CellStyle[] {
  return (cachedCellStyles ??= readJson<CellStyle[]>(wasmCellStyleCatalog));
}

/** Named table styles for the Home gallery. */
export function tableStyleCatalog(): TableStylePreset[] {
  return (cachedTableStyles ??= readJson<TableStylePreset[]>(wasmTableStyleCatalog));
}

/** Colors and shades from the default workbook theme. */
export function themeColors(): ThemeColor[] {
  return (cachedThemeColors ??= readJson<ThemeColor[]>(wasmThemeColors));
}

/** Shape choices in the Insert gallery. */
export function shapeCatalog(): ShapePreset[] {
  return (cachedShapes ??= readJson<ShapePreset[]>(wasmShapeCatalog));
}

/** Chart choices in the Insert gallery. */
export function insertChartCatalog(): ChartPreset[] {
  return (cachedCharts ??= readJson<ChartPreset[]>(wasmInsertChartCatalog));
}
