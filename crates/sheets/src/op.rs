//! The operations that change a workbook: the only way one changes.

use serde::{Deserialize, Deserializer, Serialize, de};

use crate::{
    Border, BorderPatch, BorderPreset, CalculationMode, CellRef, CellStyle, ChartAnchor, ChartSpec,
    ClearMode, ClipboardRange, ColumnType, ConditionalRule, DefinedName, Drawing, Error,
    FilterCriteria, FormatPatch, HeaderFooter, LineSpan, PageSetup, PasteMode, PivotTable, Range,
    Slicer, SortKey, TableStyle,
};

/// The shape of the merges to make in a range.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase")]
pub enum MergeHow {
    All,
    Horizontally,
    Vertically,
}

/// One change to a workbook. Applying it either does all of it or, refused, nothing.
///
/// IDs are given by the caller, not made here: the engine makes no random numbers, so the same
/// operations on the same workbook always give the same workbook.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Op {
    /// Sets a cell's input, as a person types it. An empty input empties the cell.
    SetCell {
        sheet: String,
        #[serde(deserialize_with = "whole_number")]
        row: u32,
        #[serde(deserialize_with = "whole_number")]
        col: u32,
        input: String,
    },
    /// Adds a sheet after the last.
    AddSheet { id: String, name: String },
    /// Renames a sheet.
    RenameSheet { sheet: String, name: String },
    /// Removes a sheet and its contents, unless it is the only visible sheet.
    RemoveSheet { sheet: String },
    /// Empties the inputs in all of the ranges as one change, leaving their layout and formats.
    ClearCells { sheet: String, ranges: Vec<Range> },
    /// Sets or unsets the given format attributes and leaves the rest alone.
    SetFormat {
        sheet: String,
        range: Range,
        #[serde(deserialize_with = "format_value")]
        format: Box<FormatPatch>,
    },
    /// Unsets every format attribute in the range.
    ClearFormat { sheet: String, range: Range },
    /// Sets or clears the given borders and leaves the other lines alone.
    SetBorders {
        sheet: String,
        range: Range,
        #[serde(deserialize_with = "format_value")]
        borders: Box<BorderPatch>,
    },
    /// Makes merged cells, keeping only their top-left inputs.
    Merge {
        sheet: String,
        range: Range,
        how: MergeHow,
    },
    /// Undoes every merge touching the range.
    Unmerge { sheet: String, range: Range },
    /// Clears the requested kinds of cell data in all ranges.
    ClearSelection {
        sheet: String,
        ranges: Vec<Range>,
        mode: ClearMode,
    },
    /// Sets a note, or removes it when text is null.
    SetNote {
        sheet: String,
        #[serde(deserialize_with = "whole_number")]
        row: u32,
        #[serde(deserialize_with = "whole_number")]
        col: u32,
        #[cfg_attr(feature = "tsify", tsify(type = "string | null"))]
        text: Option<String>,
    },
    /// Merges cells and centers the retained input.
    MergeAndCenter { sheet: String, range: Range },
    /// Applies a named arrangement of strokes using the pen's color.
    ApplyBorderPreset {
        sheet: String,
        range: Range,
        preset: BorderPreset,
        pen: Border,
    },
    /// Applies a named cell style's direct format.
    ApplyCellStyle {
        sheet: String,
        range: Range,
        style: CellStyle,
    },
    /// Adds a rule at highest priority or replaces it in place.
    SetConditionalRule {
        sheet: String,
        rule: Box<ConditionalRule>,
    },
    /// Removes a sheet's conditional rule.
    RemoveConditionalRule { sheet: String, id: String },
    /// Moves a sheet's conditional rule to a zero-based priority.
    MoveConditionalRule {
        sheet: String,
        id: String,
        #[serde(deserialize_with = "whole_number")]
        to: u32,
    },
    /// Clears conditional rules from these ranges, or from the whole sheet when omitted.
    ClearConditionalRules {
        sheet: String,
        #[serde(default)]
        #[cfg_attr(feature = "tsify", tsify(optional))]
        ranges: Option<Vec<Range>>,
    },
    /// Removes all criteria, keeping the sheet's filter and remembered sort.
    ClearFilterCriteria { sheet: String },
    /// Remembers a filter's sort without rearranging its current rows.
    SetFilterSort {
        sheet: String,
        #[cfg_attr(feature = "tsify", tsify(type = "SheetSortKey | null"))]
        sort: Option<SortKey>,
    },
    /// Reapplies the filter's most recent sort, if any.
    ReapplyFilter { sheet: String },
    /// Adds a table with the selected style in the same operation.
    AddStyledTable {
        sheet: String,
        id: String,
        range: Range,
        name: String,
        has_header: bool,
        style: TableStyle,
    },
    /// Deletes a span of table data rows, specified by absolute sheet row indices.
    DeleteTableRows {
        table: String,
        #[serde(deserialize_with = "whole_number")]
        start: u32,
        #[serde(deserialize_with = "whole_number")]
        end: u32,
    },
    /// Deletes a span of table columns, specified by absolute sheet column indices.
    DeleteTableColumns {
        table: String,
        #[serde(deserialize_with = "whole_number")]
        start: u32,
        #[serde(deserialize_with = "whole_number")]
        end: u32,
    },
    /// Pastes a range snapshot at the destination.
    PasteRange {
        sheet: String,
        at: CellRef,
        source: Box<ClipboardRange>,
        mode: PasteMode,
    },
    /// Packs ordered source row bands at the destination, with references following the cells.
    MoveRange {
        source_sheet: String,
        sources: Vec<Range>,
        sheet: String,
        at: CellRef,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "tsify", tsify(optional))]
        insert: Option<InsertShift>,
    },
    /// Inserts a copied range and pastes into the gap as one change.
    InsertCopiedCells {
        sheet: String,
        at: CellRef,
        source: Box<ClipboardRange>,
        shift: InsertShift,
    },
    /// Pastes copied cells' validation (`ClipboardRange.validations`, copied from `source`)
    /// with its top left at `at`, in place of the rules there: what a full paste does.
    PasteValidations {
        sheet: String,
        at: CellRef,
        source: Range,
        validations: Vec<crate::ClipboardValidation>,
    },
    /// Adds a sheet from a sheet clipboard snapshot.
    PasteSheet { id: String, snapshot: String },
    /// Adds checkbox formatting, or clears it while keeping the cells' inputs.
    SetCheckboxes {
        sheet: String,
        ranges: Vec<Range>,
        enabled: bool,
    },
    /// Toggles the explicit boolean values of standalone checkboxes in the selection.
    ToggleCheckboxes { sheet: String, ranges: Vec<Range> },
    /// Adds or updates a picture, shape or text box in the sheet.
    SetDrawing {
        sheet: String,
        drawing: Box<Drawing>,
    },
    /// Moves or resizes a drawing, or puts a picture in a cell or over cells, keeping its
    /// content.
    MoveDrawing {
        sheet: String,
        id: String,
        placement: crate::DrawingPlacement,
    },
    /// Moves a drawing to a zero-based place in the sheet's stacking order (the last on top),
    /// as Bring Forward and Send Backward do.
    ReorderDrawing {
        sheet: String,
        id: String,
        #[serde(deserialize_with = "whole_number")]
        to: u32,
    },
    /// Moves a chart or drawing to a zero-based place in the sheet's one stack of floating
    /// objects (the last on top; see `Workbook::object_order`), as Bring Forward, Send
    /// Backward, Bring to Front and Send to Back do.
    ReorderObject {
        sheet: String,
        object: crate::ObjectRef,
        #[serde(deserialize_with = "whole_number")]
        to: u32,
    },
    /// Removes a drawing from the sheet.
    RemoveDrawing { sheet: String, id: String },
    /// Adds or updates a pivot table definition.
    SetPivotTable {
        sheet: String,
        pivot: Box<PivotTable>,
    },
    /// Removes a pivot table and disconnects its slicers.
    RemovePivotTable { sheet: String, id: String },
    /// Adds or updates a slicer.
    SetSlicer { sheet: String, slicer: Box<Slicer> },
    /// Removes a slicer and its filtering effect.
    RemoveSlicer { sheet: String, id: String },
    /// Saves page setup for a worksheet.
    SetPageSetup { sheet: String, setup: PageSetup },
    /// Changes the direction in which a sheet is read and printed.
    SetSheetRightToLeft { sheet: String, enabled: bool },
    /// Replaces the print areas of a worksheet. An empty list clears them.
    SetPrintAreas { sheet: String, areas: Vec<Range> },
    /// Adds a rectangle to the worksheet's print areas.
    AddPrintArea { sheet: String, area: Range },
    /// Adds or removes a break before either of the specified lines.
    SetPageBreak {
        sheet: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "tsify", tsify(optional))]
        row: Option<u32>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "tsify", tsify(optional))]
        column: Option<u32>,
        enabled: bool,
    },
    /// Removes all manually set page breaks from the sheet.
    ResetPageBreaks { sheet: String },
    /// Sets Excel's Print Titles: the rows repeated at the top of each printed page and the
    /// columns at its left; `None` repeats none.
    SetPrintTitles {
        sheet: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "tsify", tsify(optional))]
        rows: Option<LineSpan>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "tsify", tsify(optional))]
        columns: Option<LineSpan>,
    },
    /// Sets the sheet's printed header and footer.
    SetHeaderFooter {
        sheet: String,
        header_footer: Box<HeaderFooter>,
    },
    /// Creates or updates a workbook name identified by a stable ID.
    SetDefinedName { definition: Box<DefinedName> },
    /// Removes a defined name.
    RemoveDefinedName { id: String },
    /// Keeps a document's anchor that formulas name, with its last value: a new one, or a new
    /// value of one kept (LINK-SHEET-002, LINK-SHEET-003). The formulas that name it are worked
    /// out again.
    SetDataLink { link: Box<crate::DataLink> },
    /// Forgets a kept link: formulas that still name it give `#N/A`.
    RemoveDataLink { part: String, anchor: String },
    /// Changes when the workbook recalculates formulas.
    SetCalculationMode { mode: CalculationMode },
    /// Recalculates all formulas.
    CalculateWorkbook,
    /// Recalculates only the target sheet.
    CalculateSheet { sheet: String },
    /// Sorts cells with row or column orientation and value or appearance keys.
    SortData {
        sheet: String,
        range: Range,
        options: crate::DataSortOptions,
    },
    /// Removes duplicate rows within a rectangle.
    RemoveDuplicates {
        sheet: String,
        range: Range,
        columns: Vec<u32>,
        has_header: bool,
    },
    /// Sets or clears an input rule for a rectangle.
    SetDataValidation {
        sheet: String,
        range: Range,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "tsify", tsify(optional))]
        rule: Option<Box<crate::DataValidation>>,
    },
    /// Splits values in one column at delimiters.
    SplitTextToColumns {
        sheet: String,
        range: Range,
        delimiters: Vec<crate::SplitDelimiter>,
        overwrite: bool,
        /// Fixed widths, consecutive delimiters, the qualifier, where the result goes and
        /// each column's format.
        #[serde(default)]
        #[cfg_attr(feature = "tsify", tsify(optional))]
        options: crate::SplitOptions,
    },
    /// Fills empty destination cells using examples and adjacent source text.
    FlashFill {
        sheet: String,
        source: Range,
        output_column: u32,
    },
    /// Adds a worksheet row or column group.
    AddOutlineGroup {
        sheet: String,
        group: crate::OutlineGroup,
    },
    /// Removes one outline group.
    RemoveOutlineGroup { sheet: String, id: String },
    /// Collapses or expands one outline group.
    SetOutlineCollapsed {
        sheet: String,
        id: String,
        collapsed: bool,
    },
    /// Excel's Group: one more outline level on these rows or columns (up to eight). The
    /// outline's groups are then each level's runs of lines: groups side by side at a level
    /// join. A group that keeps or takes in an old one keeps its ID; new ones are `id`,
    /// `id-2`, `id-3`…
    GroupLines {
        sheet: String,
        axis: crate::DataAxis,
        #[serde(deserialize_with = "whole_number")]
        start: u32,
        #[serde(deserialize_with = "whole_number")]
        end: u32,
        id: String,
    },
    /// Excel's Ungroup: one outline level less on these rows or columns. Ungrouping part of a
    /// group splits it; new groups are named from `id` as for `GroupLines`.
    UngroupLines {
        sheet: String,
        axis: crate::DataAxis,
        #[serde(deserialize_with = "whole_number")]
        start: u32,
        #[serde(deserialize_with = "whole_number")]
        end: u32,
        id: String,
    },
    /// Excel's Clear Outline: removes the groups of an axis, or of both, showing their lines.
    ClearOutline {
        sheet: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "tsify", tsify(optional))]
        axis: Option<crate::DataAxis>,
    },
    /// Excel's Auto Outline: groups the rows (columns) that summary formulas below (right of)
    /// them add up, in the range or the whole sheet, in place of the outline of those axes.
    /// Groups are named from `id` as for `GroupLines`.
    AutoOutline {
        sheet: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "tsify", tsify(optional))]
        range: Option<Range>,
        id: String,
    },
    /// Sets the visible nested outline level for an axis.
    SetOutlineLevel {
        sheet: String,
        axis: crate::DataAxis,
        level: u8,
    },
    /// Sets the width of the given columns in pixels.
    SetColumnWidth {
        sheet: String,
        #[serde(deserialize_with = "whole_number")]
        start: u32,
        #[serde(deserialize_with = "whole_number")]
        end: u32,
        #[serde(deserialize_with = "whole_number")]
        width: u32,
        /// A minimum width for a column that has never been manually resized.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "tsify", tsify(optional))]
        automatic: Option<bool>,
    },
    /// Sets the height of the given rows in pixels.
    SetRowHeight {
        sheet: String,
        #[serde(deserialize_with = "whole_number")]
        start: u32,
        #[serde(deserialize_with = "whole_number")]
        end: u32,
        #[serde(deserialize_with = "whole_number")]
        height: u32,
    },
    /// Hides the given columns.
    HideColumns {
        sheet: String,
        #[serde(deserialize_with = "whole_number")]
        start: u32,
        #[serde(deserialize_with = "whole_number")]
        end: u32,
    },
    /// Shows the given columns.
    ShowColumns {
        sheet: String,
        #[serde(deserialize_with = "whole_number")]
        start: u32,
        #[serde(deserialize_with = "whole_number")]
        end: u32,
    },
    /// Hides the given rows.
    HideRows {
        sheet: String,
        #[serde(deserialize_with = "whole_number")]
        start: u32,
        #[serde(deserialize_with = "whole_number")]
        end: u32,
    },
    /// Shows the given rows.
    ShowRows {
        sheet: String,
        #[serde(deserialize_with = "whole_number")]
        start: u32,
        #[serde(deserialize_with = "whole_number")]
        end: u32,
    },
    /// Sets worksheet zoom and gridline visibility together.
    SetWorksheetView {
        sheet: String,
        view: crate::layout::WorksheetView,
    },
    /// Sets the number of rows and columns frozen at the top and left.
    Freeze {
        sheet: String,
        #[serde(deserialize_with = "whole_number")]
        rows: u32,
        #[serde(deserialize_with = "whole_number")]
        columns: u32,
    },
    /// Resizes a sheet, clipping anything outside the new boundaries.
    SetSheetSize {
        sheet: String,
        #[serde(deserialize_with = "whole_number")]
        rows: u32,
        #[serde(deserialize_with = "whole_number")]
        columns: u32,
    },
    /// Sets the sheet's tab colour, or clears it with null.
    SetSheetColor {
        sheet: String,
        #[serde(deserialize_with = "format_value")]
        #[cfg_attr(feature = "tsify", tsify(type = "string | null"))]
        color: Option<String>,
    },
    /// Hides a sheet, unless it is the only visible one.
    HideSheet { sheet: String },
    /// Shows a sheet.
    ShowSheet { sheet: String },
    /// Moves a sheet to a zero-based position in the workbook.
    MoveSheet {
        sheet: String,
        #[serde(deserialize_with = "whole_number")]
        to: u32,
    },
    /// Makes a visible copy of a sheet directly after it.
    DuplicateSheet { sheet: String, id: String },
    /// Inserts `count` empty rows before row `at` (`at` may be the row count: after the last).
    /// Everything below moves down, and formulas in every sheet are rewritten to follow.
    InsertRows {
        sheet: String,
        #[serde(deserialize_with = "whole_number")]
        at: u32,
        #[serde(deserialize_with = "whole_number")]
        count: u32,
    },
    /// Inserts `count` empty columns before column `at`, as `InsertRows` does rows.
    InsertColumns {
        sheet: String,
        #[serde(deserialize_with = "whole_number")]
        at: u32,
        #[serde(deserialize_with = "whole_number")]
        count: u32,
    },
    /// Deletes the rows from `start` to `end` with all they hold; the rows below move up. A
    /// reference to a deleted cell becomes `#REF!`. A sheet keeps at least one row.
    DeleteRows {
        sheet: String,
        #[serde(deserialize_with = "whole_number")]
        start: u32,
        #[serde(deserialize_with = "whole_number")]
        end: u32,
    },
    /// Deletes the columns from `start` to `end`, as `DeleteRows` does rows.
    DeleteColumns {
        sheet: String,
        #[serde(deserialize_with = "whole_number")]
        start: u32,
        #[serde(deserialize_with = "whole_number")]
        end: u32,
    },
    /// Inserts empty cells in the range, pushing the cells there and below it (or right of it)
    /// down (or right). The sheet grows to keep what is pushed.
    InsertCells {
        sheet: String,
        range: Range,
        shift: InsertShift,
    },
    /// Deletes the cells in the range, pulling the cells below it (or right of it) up (or left).
    DeleteCells {
        sheet: String,
        range: Range,
        shift: DeleteShift,
    },
    /// Makes the whole cell a link to `url`, or, with `url` null, takes its link off. With
    /// `text`, the cell's input becomes that text too, as Sheets' Insert link does. A link
    /// goes when its cell is emptied or cleared, and moves with it.
    SetLink {
        sheet: String,
        #[serde(deserialize_with = "whole_number")]
        row: u32,
        #[serde(deserialize_with = "whole_number")]
        col: u32,
        #[cfg_attr(feature = "tsify", tsify(type = "string | null"))]
        url: Option<String>,
        #[serde(default)]
        #[cfg_attr(feature = "tsify", tsify(optional))]
        text: Option<String>,
    },
    /// Starts a comment thread at a cell, `id` its first message's
    /// and the thread's.
    AddComment {
        sheet: String,
        #[serde(deserialize_with = "whole_number")]
        row: u32,
        #[serde(deserialize_with = "whole_number")]
        col: u32,
        id: String,
        author: String,
        text: String,
        /// Milliseconds since 1970.
        at: f64,
    },
    /// Adds a reply to a thread. A resolved thread is reopened.
    ReplyComment {
        thread: String,
        id: String,
        author: String,
        text: String,
        /// Milliseconds since 1970.
        at: f64,
    },
    /// Changes a comment's text, noting when (`at`, milliseconds since 1970).
    EditComment { id: String, text: String, at: f64 },
    /// Deletes a reply, or, given a thread's ID (its first message's), the whole thread.
    DeleteComment { id: String },
    /// Resolves a thread, or reopens it.
    ResolveThread { thread: String, resolved: bool },
    /// Puts a filter on the sheet's range (its first row the header), replacing the sheet's
    /// filter but keeping the criteria of the columns still in it; null takes the filter off.
    SetFilter {
        sheet: String,
        #[cfg_attr(feature = "tsify", tsify(type = "SheetRange | null"))]
        range: Option<Range>,
    },
    /// Sets the criteria of one column of the sheet's filter (a column of the sheet, in the
    /// filter's range), or clears them with null.
    SetFilterCriteria {
        sheet: String,
        #[serde(deserialize_with = "whole_number")]
        column: u32,
        #[cfg_attr(feature = "tsify", tsify(type = "SheetFilterCriteria | null"))]
        criteria: Option<FilterCriteria>,
    },
    /// Sorts the rows of a range by the keys, as one change: each row's inputs, formats, side
    /// borders, links and comments move with it, and a moved formula's relative references
    /// move as if it were copied there. With `hasHeader`, the first row stays.
    SortRange {
        sheet: String,
        range: Range,
        keys: Vec<SortKey>,
        has_header: bool,
    },
    /// Sorts the sheet's filter range below its header by one column.
    SortFilter {
        sheet: String,
        #[serde(deserialize_with = "whole_number")]
        column: u32,
        ascending: bool,
    },
    /// Makes a range a table. Its name is unique among the workbook's tables, without case.
    /// With `hasHeader`, the first row's cells name the columns.
    AddTable {
        sheet: String,
        id: String,
        range: Range,
        name: String,
        has_header: bool,
    },
    /// Removes the table metadata. Convert to Range also resolves its formula references.
    RemoveTable {
        table: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "tsify", tsify(optional))]
        convert_references: Option<bool>,
    },
    /// Renames a table.
    RenameTable { table: String, name: String },
    /// Gives a table another range on its sheet. Columns still in it keep their names and
    /// types; new ones have none.
    ResizeTable { table: String, range: Range },
    /// Sets a table column's name, or type, or both (`column` is its place in the table, from
    /// 0). With a header, the name is typed into the column's header cell.
    SetTableColumn {
        table: String,
        #[serde(deserialize_with = "whole_number")]
        column: u32,
        #[serde(default)]
        #[cfg_attr(feature = "tsify", tsify(optional))]
        name: Option<String>,
        #[serde(default)]
        #[cfg_attr(feature = "tsify", tsify(optional))]
        column_type: Option<ColumnType>,
    },
    /// Sets how a table looks.
    SetTableStyle { table: String, style: TableStyle },
    /// Shows or hides the table header, keeping its column types and identity.
    SetTableHeader { table: String, has_header: bool },
    /// Puts a chart over the sheet, on top of the others.
    AddChart {
        sheet: String,
        id: String,
        spec: Box<ChartSpec>,
        anchor: ChartAnchor,
        #[serde(deserialize_with = "whole_number")]
        width: u32,
        #[serde(deserialize_with = "whole_number")]
        height: u32,
    },
    /// Replaces a chart's spec.
    UpdateChart { chart: String, spec: Box<ChartSpec> },
    /// Moves and resizes a chart on its sheet.
    MoveChart {
        chart: String,
        anchor: ChartAnchor,
        #[serde(deserialize_with = "whole_number")]
        width: u32,
        #[serde(deserialize_with = "whole_number")]
        height: u32,
    },
    /// Removes a chart.
    RemoveChart { chart: String },
    /// Puts back what a change took away, exactly as it was (see [`crate::Restore`]): what
    /// applying a change gives back to undo it, not an edit a person makes.
    Restore(Box<crate::Restore>),
    /// Makes a workbook file (of any version this engine reads) the workbook, as restoring an
    /// earlier version does.
    ReplaceWorkbook { file: String },
    /// Replaces the protection settings of one sheet.
    SetSheetProtection {
        sheet: String,
        protection: Box<crate::Protection>,
    },
    /// Locks or unlocks the workbook's sheet structure.
    ProtectWorkbook { enabled: bool },
}

const SHEET_OP_VARIANTS: &[&str] = &[
    "setCell",
    "addSheet",
    "renameSheet",
    "removeSheet",
    "clearCells",
    "setFormat",
    "clearFormat",
    "setBorders",
    "merge",
    "unmerge",
    "clearSelection",
    "setNote",
    "mergeAndCenter",
    "applyBorderPreset",
    "applyCellStyle",
    "setConditionalRule",
    "removeConditionalRule",
    "moveConditionalRule",
    "clearConditionalRules",
    "clearFilterCriteria",
    "setFilterSort",
    "reapplyFilter",
    "addStyledTable",
    "deleteTableRows",
    "deleteTableColumns",
    "pasteRange",
    "moveRange",
    "insertCopiedCells",
    "pasteValidations",
    "pasteSheet",
    "setCheckboxes",
    "toggleCheckboxes",
    "setDrawing",
    "moveDrawing",
    "reorderDrawing",
    "reorderObject",
    "removeDrawing",
    "setPivotTable",
    "removePivotTable",
    "setSlicer",
    "removeSlicer",
    "setPageSetup",
    "setSheetRightToLeft",
    "setPrintAreas",
    "addPrintArea",
    "setPageBreak",
    "resetPageBreaks",
    "setPrintTitles",
    "setHeaderFooter",
    "setDefinedName",
    "removeDefinedName",
    "setDataLink",
    "removeDataLink",
    "setCalculationMode",
    "calculateWorkbook",
    "calculateSheet",
    "sortData",
    "removeDuplicates",
    "setDataValidation",
    "splitTextToColumns",
    "flashFill",
    "addOutlineGroup",
    "removeOutlineGroup",
    "setOutlineCollapsed",
    "groupLines",
    "ungroupLines",
    "clearOutline",
    "autoOutline",
    "setOutlineLevel",
    "setColumnWidth",
    "setRowHeight",
    "hideColumns",
    "showColumns",
    "hideRows",
    "showRows",
    "setWorksheetView",
    "freeze",
    "setSheetSize",
    "setSheetColor",
    "hideSheet",
    "showSheet",
    "moveSheet",
    "duplicateSheet",
    "insertRows",
    "insertColumns",
    "deleteRows",
    "deleteColumns",
    "insertCells",
    "deleteCells",
    "setLink",
    "addComment",
    "replyComment",
    "editComment",
    "deleteComment",
    "resolveThread",
    "setFilter",
    "setFilterCriteria",
    "sortRange",
    "sortFilter",
    "addTable",
    "removeTable",
    "renameTable",
    "resizeTable",
    "setTableColumn",
    "setTableStyle",
    "setTableHeader",
    "addChart",
    "updateChart",
    "moveChart",
    "removeChart",
    "restore",
    "replaceWorkbook",
    "setSheetProtection",
    "protectWorkbook",
];

fn whole_number_str(raw: &str) -> Result<u32, serde_json::Error> {
    serde_json::from_str::<u32>(raw).map_err(|e| {
        de::Error::custom(format!(
            "[{}] expected a nonnegative whole number: {e}",
            Error::Bounds("").code()
        ))
    })
}

fn format_value_str<T: serde::de::DeserializeOwned>(raw: &str) -> Result<T, serde_json::Error> {
    serde_json::from_str::<T>(raw)
        .map_err(|e| de::Error::custom(format!("[{}] {e}", Error::InvalidFormat("").code())))
}

impl Op {
    /// Deserializes one operation directly from a JSON string in a single pass without
    /// intermediate `serde_json::Value` DOM trees or `serde::__private::de::Content` buffering.
    ///
    /// # Errors
    /// Returns any JSON syntax or operation schema error.
    #[allow(clippy::too_many_lines)]
    pub fn from_json_str(raw: &str) -> Result<Self, serde_json::Error> {
        let obj = usual_base::de::scan_object(raw)?;
        for (i, (k, _)) in obj.fields.iter().enumerate() {
            if obj.fields[i + 1..].iter().any(|(other, _)| other == k) {
                return Err(usual_base::de::custom_err(format!("duplicate field `{k}`")));
            }
        }
        let kind = match obj.get("type") {
            None => return Err(usual_base::de::missing_field("type")),
            Some(v) => serde_json::from_str::<String>(v.get())
                .map_err(|_| usual_base::de::custom_err("expected string for `type`"))?,
        };
        match kind.as_str() {
            "setCell" => usual_base::de_map!(obj, Self, allow, {
                req "sheet" => sheet: String,
                raw "row" => row: u32, whole_number_str,
                raw "col" => col: u32, whole_number_str,
                req "input" => input: String
            }, Self::SetCell { sheet, row, col, input }),
            "addSheet" => usual_base::de_map!(obj, Self, allow, {
                req "id" => id: String,
                req "name" => name: String
            }, Self::AddSheet { id, name }),
            "renameSheet" => usual_base::de_map!(obj, Self, allow, {
                req "sheet" => sheet: String,
                req "name" => name: String
            }, Self::RenameSheet { sheet, name }),
            "removeSheet" => usual_base::de_map!(obj, Self, allow, {
                req "sheet" => sheet: String
            }, Self::RemoveSheet { sheet }),
            "clearCells" => usual_base::de_map!(obj, Self, allow, {
                req "sheet" => sheet: String,
                req "ranges" => ranges: Vec<Range>
            }, Self::ClearCells { sheet, ranges }),
            "setFormat" => usual_base::de_map!(obj, Self, allow, {
                req "sheet" => sheet: String,
                req "range" => range: Range,
                raw "format" => format: Box<FormatPatch>, format_value_str::<Box<FormatPatch>>
            }, Self::SetFormat { sheet, range, format }),
            "clearFormat" => usual_base::de_map!(obj, Self, allow, {
                req "sheet" => sheet: String,
                req "range" => range: Range
            }, Self::ClearFormat { sheet, range }),
            "setBorders" => usual_base::de_map!(obj, Self, allow, {
                req "sheet" => sheet: String,
                req "range" => range: Range,
                raw "borders" => borders: Box<BorderPatch>, format_value_str::<Box<BorderPatch>>
            }, Self::SetBorders { sheet, range, borders }),
            "merge" => usual_base::de_map!(obj, Self, allow, {
                req "sheet" => sheet: String,
                req "range" => range: Range,
                req "how" => how: MergeHow
            }, Self::Merge { sheet, range, how }),
            "unmerge" => usual_base::de_map!(obj, Self, allow, {
                req "sheet" => sheet: String,
                req "range" => range: Range
            }, Self::Unmerge { sheet, range }),
            "clearSelection" => usual_base::de_map!(obj, Self, allow, {
                req "sheet" => sheet: String,
                req "ranges" => ranges: Vec<Range>,
                req "mode" => mode: ClearMode
            }, Self::ClearSelection { sheet, ranges, mode }),
            "setNote" => usual_base::de_map!(obj, Self, allow, {
                req "sheet" => sheet: String,
                raw "row" => row: u32, whole_number_str,
                raw "col" => col: u32, whole_number_str,
                opt "text" => text: String
            }, Self::SetNote { sheet, row, col, text }),
            "mergeAndCenter" => usual_base::de_map!(obj, Self, allow, {
                req "sheet" => sheet: String,
                req "range" => range: Range
            }, Self::MergeAndCenter { sheet, range }),
            "applyBorderPreset" => usual_base::de_map!(obj, Self, allow, {
                req "sheet" => sheet: String,
                req "range" => range: Range,
                req "preset" => preset: BorderPreset,
                req "pen" => pen: Border
            }, Self::ApplyBorderPreset { sheet, range, preset, pen }),
            "applyCellStyle" => usual_base::de_map!(obj, Self, allow, {
                req "sheet" => sheet: String,
                req "range" => range: Range,
                req "style" => style: CellStyle
            }, Self::ApplyCellStyle { sheet, range, style }),
            "setConditionalRule" => usual_base::de_map!(obj, Self, allow, {
                req "sheet" => sheet: String,
                req "rule" => rule: Box<ConditionalRule>
            }, Self::SetConditionalRule { sheet, rule }),
            "removeConditionalRule" => usual_base::de_map!(obj, Self, allow, {
                req "sheet" => sheet: String,
                req "id" => id: String
            }, Self::RemoveConditionalRule { sheet, id }),
            "moveConditionalRule" => usual_base::de_map!(obj, Self, allow, {
                req "sheet" => sheet: String,
                req "id" => id: String,
                raw "to" => to: u32, whole_number_str
            }, Self::MoveConditionalRule { sheet, id, to }),
            "clearConditionalRules" => usual_base::de_map!(obj, Self, allow, {
                req "sheet" => sheet: String,
                opt "ranges" => ranges: Vec<Range>
            }, Self::ClearConditionalRules { sheet, ranges }),
            "clearFilterCriteria" => usual_base::de_map!(obj, Self, allow, {
                req "sheet" => sheet: String
            }, Self::ClearFilterCriteria { sheet }),
            "setFilterSort" => usual_base::de_map!(obj, Self, allow, {
                req "sheet" => sheet: String,
                opt "sort" => sort: SortKey
            }, Self::SetFilterSort { sheet, sort }),
            "reapplyFilter" => usual_base::de_map!(obj, Self, allow, {
                req "sheet" => sheet: String
            }, Self::ReapplyFilter { sheet }),
            "addStyledTable" => usual_base::de_map!(obj, Self, allow, {
                req "sheet" => sheet: String,
                req "id" => id: String,
                req "range" => range: Range,
                req "name" => name: String,
                req "hasHeader" => has_header: bool,
                req "style" => style: TableStyle
            }, Self::AddStyledTable { sheet, id, range, name, has_header, style }),
            "deleteTableRows" => usual_base::de_map!(obj, Self, allow, {
                req "table" => table: String,
                raw "start" => start: u32, whole_number_str,
                raw "end" => end: u32, whole_number_str
            }, Self::DeleteTableRows { table, start, end }),
            "deleteTableColumns" => usual_base::de_map!(obj, Self, allow, {
                req "table" => table: String,
                raw "start" => start: u32, whole_number_str,
                raw "end" => end: u32, whole_number_str
            }, Self::DeleteTableColumns { table, start, end }),
            "pasteRange" => usual_base::de_map!(obj, Self, allow, {
                req "sheet" => sheet: String,
                req "at" => at: CellRef,
                req "source" => source: Box<ClipboardRange>,
                req "mode" => mode: PasteMode
            }, Self::PasteRange { sheet, at, source, mode }),
            "moveRange" => usual_base::de_map!(obj, Self, allow, {
                req "sourceSheet" => source_sheet: String,
                req "sources" => sources: Vec<Range>,
                req "sheet" => sheet: String,
                req "at" => at: CellRef,
                opt "insert" => insert: InsertShift
            }, Self::MoveRange { source_sheet, sources, sheet, at, insert }),
            "insertCopiedCells" => usual_base::de_map!(obj, Self, allow, {
                req "sheet" => sheet: String,
                req "at" => at: CellRef,
                req "source" => source: Box<ClipboardRange>,
                req "shift" => shift: InsertShift
            }, Self::InsertCopiedCells { sheet, at, source, shift }),
            "pasteValidations" => usual_base::de_map!(obj, Self, allow, {
                req "sheet" => sheet: String,
                req "at" => at: CellRef,
                req "source" => source: Range,
                req "validations" => validations: Vec<crate::ClipboardValidation>
            }, Self::PasteValidations { sheet, at, source, validations }),
            "pasteSheet" => usual_base::de_map!(obj, Self, allow, {
                req "id" => id: String,
                req "snapshot" => snapshot: String
            }, Self::PasteSheet { id, snapshot }),
            "setCheckboxes" => usual_base::de_map!(obj, Self, allow, {
                req "sheet" => sheet: String,
                req "ranges" => ranges: Vec<Range>,
                req "enabled" => enabled: bool
            }, Self::SetCheckboxes { sheet, ranges, enabled }),
            "toggleCheckboxes" => usual_base::de_map!(obj, Self, allow, {
                req "sheet" => sheet: String,
                req "ranges" => ranges: Vec<Range>
            }, Self::ToggleCheckboxes { sheet, ranges }),
            "setDrawing" => usual_base::de_map!(obj, Self, allow, {
                req "sheet" => sheet: String,
                req "drawing" => drawing: Box<Drawing>
            }, Self::SetDrawing { sheet, drawing }),
            "moveDrawing" => usual_base::de_map!(obj, Self, allow, {
                req "sheet" => sheet: String,
                req "id" => id: String,
                req "placement" => placement: crate::DrawingPlacement
            }, Self::MoveDrawing { sheet, id, placement }),
            "reorderDrawing" => usual_base::de_map!(obj, Self, allow, {
                req "sheet" => sheet: String,
                req "id" => id: String,
                raw "to" => to: u32, whole_number_str
            }, Self::ReorderDrawing { sheet, id, to }),
            "reorderObject" => usual_base::de_map!(obj, Self, allow, {
                req "sheet" => sheet: String,
                req "object" => object: crate::ObjectRef,
                raw "to" => to: u32, whole_number_str
            }, Self::ReorderObject { sheet, object, to }),
            "removeDrawing" => usual_base::de_map!(obj, Self, allow, {
                req "sheet" => sheet: String,
                req "id" => id: String
            }, Self::RemoveDrawing { sheet, id }),
            "setPivotTable" => usual_base::de_map!(obj, Self, allow, {
                req "sheet" => sheet: String,
                req "pivot" => pivot: Box<PivotTable>
            }, Self::SetPivotTable { sheet, pivot }),
            "removePivotTable" => usual_base::de_map!(obj, Self, allow, {
                req "sheet" => sheet: String,
                req "id" => id: String
            }, Self::RemovePivotTable { sheet, id }),
            "setSlicer" => usual_base::de_map!(obj, Self, allow, {
                req "sheet" => sheet: String,
                req "slicer" => slicer: Box<Slicer>
            }, Self::SetSlicer { sheet, slicer }),
            "removeSlicer" => usual_base::de_map!(obj, Self, allow, {
                req "sheet" => sheet: String,
                req "id" => id: String
            }, Self::RemoveSlicer { sheet, id }),
            "setPageSetup" => usual_base::de_map!(obj, Self, allow, {
                req "sheet" => sheet: String,
                req "setup" => setup: PageSetup
            }, Self::SetPageSetup { sheet, setup }),
            "setSheetRightToLeft" => usual_base::de_map!(obj, Self, allow, {
                req "sheet" => sheet: String,
                req "enabled" => enabled: bool
            }, Self::SetSheetRightToLeft { sheet, enabled }),
            "setPrintAreas" => usual_base::de_map!(obj, Self, allow, {
                req "sheet" => sheet: String,
                req "areas" => areas: Vec<Range>
            }, Self::SetPrintAreas { sheet, areas }),
            "addPrintArea" => usual_base::de_map!(obj, Self, allow, {
                req "sheet" => sheet: String,
                req "area" => area: Range
            }, Self::AddPrintArea { sheet, area }),
            "setPageBreak" => usual_base::de_map!(obj, Self, allow, {
                req "sheet" => sheet: String,
                opt "row" => row: u32,
                opt "column" => column: u32,
                req "enabled" => enabled: bool
            }, Self::SetPageBreak { sheet, row, column, enabled }),
            "resetPageBreaks" => usual_base::de_map!(obj, Self, allow, {
                req "sheet" => sheet: String
            }, Self::ResetPageBreaks { sheet }),
            "setPrintTitles" => usual_base::de_map!(obj, Self, allow, {
                req "sheet" => sheet: String,
                opt "rows" => rows: LineSpan,
                opt "columns" => columns: LineSpan
            }, Self::SetPrintTitles { sheet, rows, columns }),
            "setHeaderFooter" => usual_base::de_map!(obj, Self, allow, {
                req "sheet" => sheet: String,
                req "headerFooter" => header_footer: Box<HeaderFooter>
            }, Self::SetHeaderFooter { sheet, header_footer }),
            "setDefinedName" => usual_base::de_map!(obj, Self, allow, {
                req "definition" => definition: Box<DefinedName>
            }, Self::SetDefinedName { definition }),
            "removeDefinedName" => usual_base::de_map!(obj, Self, allow, {
                req "id" => id: String
            }, Self::RemoveDefinedName { id }),
            "setDataLink" => usual_base::de_map!(obj, Self, allow, {
                req "link" => link: Box<crate::DataLink>
            }, Self::SetDataLink { link }),
            "removeDataLink" => usual_base::de_map!(obj, Self, allow, {
                req "part" => part: String,
                req "anchor" => anchor: String
            }, Self::RemoveDataLink { part, anchor }),
            "setCalculationMode" => usual_base::de_map!(obj, Self, allow, {
                req "mode" => mode: CalculationMode
            }, Self::SetCalculationMode { mode }),
            "calculateWorkbook" => Ok(Self::CalculateWorkbook),
            "calculateSheet" => usual_base::de_map!(obj, Self, allow, {
                req "sheet" => sheet: String
            }, Self::CalculateSheet { sheet }),
            "sortData" => usual_base::de_map!(obj, Self, allow, {
                req "sheet" => sheet: String,
                req "range" => range: Range,
                req "options" => options: crate::DataSortOptions
            }, Self::SortData { sheet, range, options }),
            "removeDuplicates" => usual_base::de_map!(obj, Self, allow, {
                req "sheet" => sheet: String,
                req "range" => range: Range,
                req "columns" => columns: Vec<u32>,
                req "hasHeader" => has_header: bool
            }, Self::RemoveDuplicates { sheet, range, columns, has_header }),
            "setDataValidation" => usual_base::de_map!(obj, Self, allow, {
                req "sheet" => sheet: String,
                req "range" => range: Range,
                opt "rule" => rule: Box<crate::DataValidation>
            }, Self::SetDataValidation { sheet, range, rule }),
            "splitTextToColumns" => usual_base::de_map!(obj, Self, allow, {
                req "sheet" => sheet: String,
                req "range" => range: Range,
                req "delimiters" => delimiters: Vec<crate::SplitDelimiter>,
                req "overwrite" => overwrite: bool,
                def "options" => options: crate::SplitOptions
            }, Self::SplitTextToColumns { sheet, range, delimiters, overwrite, options }),
            "flashFill" => usual_base::de_map!(obj, Self, allow, {
                req "sheet" => sheet: String,
                req "source" => source: Range,
                req "outputColumn" => output_column: u32
            }, Self::FlashFill { sheet, source, output_column }),
            "addOutlineGroup" => usual_base::de_map!(obj, Self, allow, {
                req "sheet" => sheet: String,
                req "group" => group: crate::OutlineGroup
            }, Self::AddOutlineGroup { sheet, group }),
            "removeOutlineGroup" => usual_base::de_map!(obj, Self, allow, {
                req "sheet" => sheet: String,
                req "id" => id: String
            }, Self::RemoveOutlineGroup { sheet, id }),
            "setOutlineCollapsed" => usual_base::de_map!(obj, Self, allow, {
                req "sheet" => sheet: String,
                req "id" => id: String,
                req "collapsed" => collapsed: bool
            }, Self::SetOutlineCollapsed { sheet, id, collapsed }),
            "groupLines" => usual_base::de_map!(obj, Self, allow, {
                req "sheet" => sheet: String,
                req "axis" => axis: crate::DataAxis,
                raw "start" => start: u32, whole_number_str,
                raw "end" => end: u32, whole_number_str,
                req "id" => id: String
            }, Self::GroupLines { sheet, axis, start, end, id }),
            "ungroupLines" => usual_base::de_map!(obj, Self, allow, {
                req "sheet" => sheet: String,
                req "axis" => axis: crate::DataAxis,
                raw "start" => start: u32, whole_number_str,
                raw "end" => end: u32, whole_number_str,
                req "id" => id: String
            }, Self::UngroupLines { sheet, axis, start, end, id }),
            "clearOutline" => usual_base::de_map!(obj, Self, allow, {
                req "sheet" => sheet: String,
                opt "axis" => axis: crate::DataAxis
            }, Self::ClearOutline { sheet, axis }),
            "autoOutline" => usual_base::de_map!(obj, Self, allow, {
                req "sheet" => sheet: String,
                opt "range" => range: Range,
                req "id" => id: String
            }, Self::AutoOutline { sheet, range, id }),
            "setOutlineLevel" => usual_base::de_map!(obj, Self, allow, {
                req "sheet" => sheet: String,
                req "axis" => axis: crate::DataAxis,
                req "level" => level: u8
            }, Self::SetOutlineLevel { sheet, axis, level }),
            "setColumnWidth" => usual_base::de_map!(obj, Self, allow, {
                req "sheet" => sheet: String,
                raw "start" => start: u32, whole_number_str,
                raw "end" => end: u32, whole_number_str,
                raw "width" => width: u32, whole_number_str,
                opt "automatic" => automatic: bool
            }, Self::SetColumnWidth { sheet, start, end, width, automatic }),
            "setRowHeight" => usual_base::de_map!(obj, Self, allow, {
                req "sheet" => sheet: String,
                raw "start" => start: u32, whole_number_str,
                raw "end" => end: u32, whole_number_str,
                raw "height" => height: u32, whole_number_str
            }, Self::SetRowHeight { sheet, start, end, height }),
            "hideColumns" => usual_base::de_map!(obj, Self, allow, {
                req "sheet" => sheet: String,
                raw "start" => start: u32, whole_number_str,
                raw "end" => end: u32, whole_number_str
            }, Self::HideColumns { sheet, start, end }),
            "showColumns" => usual_base::de_map!(obj, Self, allow, {
                req "sheet" => sheet: String,
                raw "start" => start: u32, whole_number_str,
                raw "end" => end: u32, whole_number_str
            }, Self::ShowColumns { sheet, start, end }),
            "hideRows" => usual_base::de_map!(obj, Self, allow, {
                req "sheet" => sheet: String,
                raw "start" => start: u32, whole_number_str,
                raw "end" => end: u32, whole_number_str
            }, Self::HideRows { sheet, start, end }),
            "showRows" => usual_base::de_map!(obj, Self, allow, {
                req "sheet" => sheet: String,
                raw "start" => start: u32, whole_number_str,
                raw "end" => end: u32, whole_number_str
            }, Self::ShowRows { sheet, start, end }),
            "setWorksheetView" => usual_base::de_map!(obj, Self, allow, {
                req "sheet" => sheet: String,
                req "view" => view: crate::layout::WorksheetView
            }, Self::SetWorksheetView { sheet, view }),
            "freeze" => usual_base::de_map!(obj, Self, allow, {
                req "sheet" => sheet: String,
                raw "rows" => rows: u32, whole_number_str,
                raw "columns" => columns: u32, whole_number_str
            }, Self::Freeze { sheet, rows, columns }),
            "setSheetSize" => usual_base::de_map!(obj, Self, allow, {
                req "sheet" => sheet: String,
                raw "rows" => rows: u32, whole_number_str,
                raw "columns" => columns: u32, whole_number_str
            }, Self::SetSheetSize { sheet, rows, columns }),
            "setSheetColor" => usual_base::de_map!(obj, Self, allow, {
                req "sheet" => sheet: String,
                raw "color" => color: Option<String>, format_value_str::<Option<String>>
            }, Self::SetSheetColor { sheet, color }),
            "hideSheet" => usual_base::de_map!(obj, Self, allow, {
                req "sheet" => sheet: String
            }, Self::HideSheet { sheet }),
            "showSheet" => usual_base::de_map!(obj, Self, allow, {
                req "sheet" => sheet: String
            }, Self::ShowSheet { sheet }),
            "moveSheet" => usual_base::de_map!(obj, Self, allow, {
                req "sheet" => sheet: String,
                raw "to" => to: u32, whole_number_str
            }, Self::MoveSheet { sheet, to }),
            "duplicateSheet" => usual_base::de_map!(obj, Self, allow, {
                req "sheet" => sheet: String,
                req "id" => id: String
            }, Self::DuplicateSheet { sheet, id }),
            "insertRows" => usual_base::de_map!(obj, Self, allow, {
                req "sheet" => sheet: String,
                raw "at" => at: u32, whole_number_str,
                raw "count" => count: u32, whole_number_str
            }, Self::InsertRows { sheet, at, count }),
            "insertColumns" => usual_base::de_map!(obj, Self, allow, {
                req "sheet" => sheet: String,
                raw "at" => at: u32, whole_number_str,
                raw "count" => count: u32, whole_number_str
            }, Self::InsertColumns { sheet, at, count }),
            "deleteRows" => usual_base::de_map!(obj, Self, allow, {
                req "sheet" => sheet: String,
                raw "start" => start: u32, whole_number_str,
                raw "end" => end: u32, whole_number_str
            }, Self::DeleteRows { sheet, start, end }),
            "deleteColumns" => usual_base::de_map!(obj, Self, allow, {
                req "sheet" => sheet: String,
                raw "start" => start: u32, whole_number_str,
                raw "end" => end: u32, whole_number_str
            }, Self::DeleteColumns { sheet, start, end }),
            "insertCells" => usual_base::de_map!(obj, Self, allow, {
                req "sheet" => sheet: String,
                req "range" => range: Range,
                req "shift" => shift: InsertShift
            }, Self::InsertCells { sheet, range, shift }),
            "deleteCells" => usual_base::de_map!(obj, Self, allow, {
                req "sheet" => sheet: String,
                req "range" => range: Range,
                req "shift" => shift: DeleteShift
            }, Self::DeleteCells { sheet, range, shift }),
            "setLink" => usual_base::de_map!(obj, Self, allow, {
                req "sheet" => sheet: String,
                raw "row" => row: u32, whole_number_str,
                raw "col" => col: u32, whole_number_str,
                opt "url" => url: String,
                opt "text" => text: String
            }, Self::SetLink { sheet, row, col, url, text }),
            "addComment" => usual_base::de_map!(obj, Self, allow, {
                req "sheet" => sheet: String,
                raw "row" => row: u32, whole_number_str,
                raw "col" => col: u32, whole_number_str,
                req "id" => id: String,
                req "author" => author: String,
                req "text" => text: String,
                req "at" => at: f64
            }, Self::AddComment { sheet, row, col, id, author, text, at }),
            "replyComment" => usual_base::de_map!(obj, Self, allow, {
                req "thread" => thread: String,
                req "id" => id: String,
                req "author" => author: String,
                req "text" => text: String,
                req "at" => at: f64
            }, Self::ReplyComment { thread, id, author, text, at }),
            "editComment" => usual_base::de_map!(obj, Self, allow, {
                req "id" => id: String,
                req "text" => text: String,
                req "at" => at: f64
            }, Self::EditComment { id, text, at }),
            "deleteComment" => usual_base::de_map!(obj, Self, allow, {
                req "id" => id: String
            }, Self::DeleteComment { id }),
            "resolveThread" => usual_base::de_map!(obj, Self, allow, {
                req "thread" => thread: String,
                req "resolved" => resolved: bool
            }, Self::ResolveThread { thread, resolved }),
            "setFilter" => usual_base::de_map!(obj, Self, allow, {
                req "sheet" => sheet: String,
                opt "range" => range: Range
            }, Self::SetFilter { sheet, range }),
            "setFilterCriteria" => usual_base::de_map!(obj, Self, allow, {
                req "sheet" => sheet: String,
                raw "column" => column: u32, whole_number_str,
                opt "criteria" => criteria: FilterCriteria
            }, Self::SetFilterCriteria { sheet, column, criteria }),
            "sortRange" => usual_base::de_map!(obj, Self, allow, {
                req "sheet" => sheet: String,
                req "range" => range: Range,
                req "keys" => keys: Vec<SortKey>,
                req "hasHeader" => has_header: bool
            }, Self::SortRange { sheet, range, keys, has_header }),
            "sortFilter" => usual_base::de_map!(obj, Self, allow, {
                req "sheet" => sheet: String,
                raw "column" => column: u32, whole_number_str,
                req "ascending" => ascending: bool
            }, Self::SortFilter { sheet, column, ascending }),
            "addTable" => usual_base::de_map!(obj, Self, allow, {
                req "sheet" => sheet: String,
                req "id" => id: String,
                req "range" => range: Range,
                req "name" => name: String,
                req "hasHeader" => has_header: bool
            }, Self::AddTable { sheet, id, range, name, has_header }),
            "removeTable" => usual_base::de_map!(obj, Self, allow, {
                req "table" => table: String,
                opt "convertReferences" => convert_references: bool
            }, Self::RemoveTable { table, convert_references }),
            "renameTable" => usual_base::de_map!(obj, Self, allow, {
                req "table" => table: String,
                req "name" => name: String
            }, Self::RenameTable { table, name }),
            "resizeTable" => usual_base::de_map!(obj, Self, allow, {
                req "table" => table: String,
                req "range" => range: Range
            }, Self::ResizeTable { table, range }),
            "setTableColumn" => usual_base::de_map!(obj, Self, allow, {
                req "table" => table: String,
                raw "column" => column: u32, whole_number_str,
                opt "name" => name: String,
                opt "columnType" => column_type: ColumnType
            }, Self::SetTableColumn { table, column, name, column_type }),
            "setTableStyle" => usual_base::de_map!(obj, Self, allow, {
                req "table" => table: String,
                req "style" => style: TableStyle
            }, Self::SetTableStyle { table, style }),
            "setTableHeader" => usual_base::de_map!(obj, Self, allow, {
                req "table" => table: String,
                req "hasHeader" => has_header: bool
            }, Self::SetTableHeader { table, has_header }),
            "addChart" => usual_base::de_map!(obj, Self, allow, {
                req "sheet" => sheet: String,
                req "id" => id: String,
                req "spec" => spec: Box<ChartSpec>,
                req "anchor" => anchor: ChartAnchor,
                raw "width" => width: u32, whole_number_str,
                raw "height" => height: u32, whole_number_str
            }, Self::AddChart { sheet, id, spec, anchor, width, height }),
            "updateChart" => usual_base::de_map!(obj, Self, allow, {
                req "chart" => chart: String,
                req "spec" => spec: Box<ChartSpec>
            }, Self::UpdateChart { chart, spec }),
            "moveChart" => usual_base::de_map!(obj, Self, allow, {
                req "chart" => chart: String,
                req "anchor" => anchor: ChartAnchor,
                raw "width" => width: u32, whole_number_str,
                raw "height" => height: u32, whole_number_str
            }, Self::MoveChart { chart, anchor, width, height }),
            "removeChart" => usual_base::de_map!(obj, Self, allow, {
                req "chart" => chart: String
            }, Self::RemoveChart { chart }),
            "restore" => {
                let stripped = obj.without_key("type")?;
                serde_json::from_str::<crate::Restore>(&stripped)
                    .map(|r| Self::Restore(Box::new(r)))
            }
            "replaceWorkbook" => usual_base::de_map!(obj, Self, allow, {
                req "file" => file: String
            }, Self::ReplaceWorkbook { file }),
            "setSheetProtection" => usual_base::de_map!(obj, Self, allow, {
                req "sheet" => sheet: String,
                req "protection" => protection: Box<crate::Protection>
            }, Self::SetSheetProtection { sheet, protection }),
            "protectWorkbook" => usual_base::de_map!(obj, Self, allow, {
                req "enabled" => enabled: bool
            }, Self::ProtectWorkbook { enabled }),
            other => Err(de::Error::unknown_variant(other, SHEET_OP_VARIANTS)),
        }
    }

    /// Deserializes a JSON array of operations directly from a JSON string.
    ///
    /// # Errors
    /// Returns any JSON syntax or operation schema error.
    pub fn vec_from_json_str(raw: &str) -> Result<Vec<Self>, serde_json::Error> {
        usual_base::de::parse_array(raw, Self::from_json_str)
    }
}

impl<'de> Deserialize<'de> for Op {
    fn deserialize<D: Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        usual_base::de::from_raw(d, Self::from_json_str)
    }
}

/// Which way inserted cells push the others.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase")]
pub enum InsertShift {
    Down,
    Right,
}

/// Which way the cells after deleted ones move.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase")]
pub enum DeleteShift {
    Up,
    Left,
}

// A number from JavaScript can be fractional or negative even though the operation wants a
// nonnegative integer. Keep its refusal in the same category as other bounds violations.
pub(crate) fn whole_number<'de, D: Deserializer<'de>>(d: D) -> Result<u32, D::Error> {
    u32::deserialize(d).map_err(|e| {
        de::Error::custom(format!(
            "[{}] expected a nonnegative whole number: {e}",
            Error::Bounds("").code()
        ))
    })
}

#[cfg(test)]
mod size_tests {
    use super::*;
    use std::mem::size_of;

    #[test]
    fn op_and_value_sizes_stay_compact() {
        assert!(size_of::<Op>() <= 208, "Op grew to {}", size_of::<Op>());
        assert!(
            size_of::<crate::Value>() <= 24,
            "Value grew to {}",
            size_of::<crate::Value>()
        );
    }
}
