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

/// Defines `pub enum Op` (internally tagged for `Serialize`, `Tsify`, and `JsonSchema`) alongside
/// an externally-tagged `enum OpDe` (`Deserialize` only) and `From<OpDe> for Op`.
///
/// Avoiding `#[serde(tag = "type")]` on `Deserialize` eliminates `ContentDeserializer`
/// monomorphizations for every transitive sheet type, shrinking the WebAssembly binary.
macro_rules! define_op {
    (
        $(#[$enum_meta:meta])*
        pub enum Op {
            $($body:tt)*
        }
    ) => {
        $(#[$enum_meta])*
        pub enum Op {
            $($body)*
        }

        define_op!(@emit_de [] $($body)*);
        define_op!(@emit_from [] $($body)*);
    };

    (@emit_de [$($acc:tt)*]) => {
        #[derive(Deserialize)]
        #[serde(rename_all = "camelCase", rename_all_fields = "camelCase")]
        enum OpDe {
            $($acc)*
        }
    };
    (@emit_de [$($acc:tt)*] $(#[$_vm:meta])* $v:ident { $($fields:tt)* }, $($rest:tt)*) => {
        define_op!(@filter_fields [$($acc)*] $v [] [$($fields)*] $($rest)*);
    };
    (@emit_de [$($acc:tt)*] $(#[$_vm:meta])* $v:ident ( $ty:ty ), $($rest:tt)*) => {
        define_op!(@emit_de [$($acc)* $v($ty),] $($rest)*);
    };
    (@emit_de [$($acc:tt)*] $(#[$_vm:meta])* $v:ident, $($rest:tt)*) => {
        define_op!(@emit_de [$($acc)* $v {},] $($rest)*);
    };

    (@filter_fields [$($acc:tt)*] $v:ident [$($facc:tt)*] [] $($rest:tt)*) => {
        define_op!(@emit_de [$($acc)* $v { $($facc)* },] $($rest)*);
    };
    (@filter_fields [$($acc:tt)*] $v:ident [$($facc:tt)*] [#[serde($($s:tt)*)] $($frest:tt)*] $($rest:tt)*) => {
        define_op!(@filter_fields [$($acc)*] $v [$($facc)* #[serde($($s)*)]] [$($frest)*] $($rest)*);
    };
    (@filter_fields [$($acc:tt)*] $v:ident [$($facc:tt)*] [#[$_other:meta] $($frest:tt)*] $($rest:tt)*) => {
        define_op!(@filter_fields [$($acc)*] $v [$($facc)*] [$($frest)*] $($rest)*);
    };
    (@filter_fields [$($acc:tt)*] $v:ident [$($facc:tt)*] [$f:ident : $ty:ty $(, $($frest:tt)*)?] $($rest:tt)*) => {
        define_op!(@filter_fields [$($acc)*] $v [$($facc)* $f : $ty,] [$($($frest)*)?] $($rest)*);
    };

    (@emit_from [$($arms:tt)*]) => {
        impl From<OpDe> for Op {
            #[allow(clippy::too_many_lines)]
            fn from(op: OpDe) -> Self {
                match op {
                    $($arms)*
                }
            }
        }
    };
    (@emit_from [$($arms:tt)*] $(#[$_vm:meta])* $v:ident { $($(#[$_fm:meta])* $f:ident : $_ty:ty),* $(,)? }, $($rest:tt)*) => {
        define_op!(@emit_from [$($arms)* OpDe::$v { $($f),* } => Self::$v { $($f),* },] $($rest)*);
    };
    (@emit_from [$($arms:tt)*] $(#[$_vm:meta])* $v:ident ( $_ty:ty ), $($rest:tt)*) => {
        define_op!(@emit_from [$($arms)* OpDe::$v(inner) => Self::$v(inner),] $($rest)*);
    };
    (@emit_from [$($arms:tt)*] $(#[$_vm:meta])* $v:ident, $($rest:tt)*) => {
        define_op!(@emit_from [$($arms)* OpDe::$v {} => Self::$v,] $($rest)*);
    };
}

define_op! {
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
        format: FormatPatch,
    },
    /// Unsets every format attribute in the range.
    ClearFormat { sheet: String, range: Range },
    /// Sets or clears the given borders and leaves the other lines alone.
    SetBorders {
        sheet: String,
        range: Range,
        #[serde(deserialize_with = "format_value")]
        borders: BorderPatch,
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
        rule: ConditionalRule,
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
        source: ClipboardRange,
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
        source: ClipboardRange,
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
    SetDrawing { sheet: String, drawing: Drawing },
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
    SetPivotTable { sheet: String, pivot: PivotTable },
    /// Removes a pivot table and disconnects its slicers.
    RemovePivotTable { sheet: String, id: String },
    /// Adds or updates a slicer.
    SetSlicer { sheet: String, slicer: Slicer },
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
        header_footer: HeaderFooter,
    },
    /// Creates or updates a workbook name identified by a stable ID.
    SetDefinedName { definition: DefinedName },
    /// Removes a defined name.
    RemoveDefinedName { id: String },
    /// Keeps a document's anchor that formulas name, with its last value: a new one, or a new
    /// value of one kept (LINK-SHEET-002, LINK-SHEET-003). The formulas that name it are worked
    /// out again.
    SetDataLink { link: crate::DataLink },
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
        rule: Option<crate::DataValidation>,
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
        spec: ChartSpec,
        anchor: ChartAnchor,
        #[serde(deserialize_with = "whole_number")]
        width: u32,
        #[serde(deserialize_with = "whole_number")]
        height: u32,
    },
    /// Replaces a chart's spec.
    UpdateChart { chart: String, spec: ChartSpec },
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
        protection: crate::Protection,
    },
    /// Locks or unlocks the workbook's sheet structure.
    ProtectWorkbook { enabled: bool },
}
}

fn rewrite_tagged_raw(raw: &str) -> Result<String, serde_json::Error> {
    use serde::de::{MapAccess, Visitor};
    use serde_json::value::RawValue;
    use std::borrow::Cow;

    struct ScanVisitor;
    impl<'de> Visitor<'de> for ScanVisitor {
        type Value = (Option<&'de RawValue>, Vec<(Cow<'de, str>, &'de RawValue)>);
        fn expecting(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
            f.write_str("a JSON object")
        }
        fn visit_map<A: MapAccess<'de>>(self, mut map: A) -> Result<Self::Value, A::Error> {
            let mut tag = None;
            let mut fields = Vec::with_capacity(map.size_hint().unwrap_or(4));
            while let Some((k, v)) = map.next_entry::<Cow<'de, str>, &'de RawValue>()? {
                if k == "type" {
                    if tag.is_some() {
                        return Err(de::Error::duplicate_field("type"));
                    }
                    tag = Some(v);
                } else {
                    fields.push((k, v));
                }
            }
            Ok((tag, fields))
        }
    }

    let mut d = serde_json::Deserializer::from_str(raw);
    let (tag, fields) = d.deserialize_map(ScanVisitor)?;
    d.end()?;
    let tag_raw = tag.ok_or_else(|| de::Error::missing_field("type"))?;
    if !tag_raw.get().starts_with('"') {
        return Err(de::Error::custom("expected string for `type`"));
    }
    let mut out = String::with_capacity(raw.len() + 4);
    out.push('{');
    out.push_str(tag_raw.get());
    out.push_str(":{");
    for (i, (k, v)) in fields.iter().enumerate() {
        if i > 0 {
            out.push(',');
        }
        if k.bytes().any(|b| b < 0x20 || b == b'"' || b == b'\\') {
            out.push_str(&serde_json::to_string(k.as_ref())?);
        } else {
            out.push('"');
            out.push_str(k.as_ref());
            out.push('"');
        }
        out.push(':');
        out.push_str(v.get());
    }
    out.push_str("}}");
    Ok(out)
}

impl Op {
    /// Deserializes one operation directly from a JSON string without intermediate DOM trees.
    ///
    /// # Errors
    /// Returns any JSON syntax or operation schema error.
    pub fn from_json_str(raw: &str) -> Result<Self, serde_json::Error> {
        let wrapped = rewrite_tagged_raw(raw)?;
        serde_json::from_str::<OpDe>(&wrapped).map(Self::from)
    }

    /// Deserializes a JSON array of operations directly from a JSON string.
    ///
    /// # Errors
    /// Returns any JSON syntax or operation schema error.
    pub fn vec_from_json_str(raw: &str) -> Result<Vec<Self>, serde_json::Error> {
        let items: Vec<&serde_json::value::RawValue> = serde_json::from_str(raw)?;
        let mut ops = Vec::with_capacity(items.len());
        for item in items {
            ops.push(Self::from_json_str(item.get())?);
        }
        Ok(ops)
    }
}

impl<'de> Deserialize<'de> for Op {
    fn deserialize<D: Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        // The keys as given, repeats kept, so that a repeated field is refused as before.
        struct Fields;
        impl<'de> de::Visitor<'de> for Fields {
            type Value = (Option<String>, Vec<(String, serde_json::Value)>);
            fn expecting(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
                f.write_str("an operation")
            }
            fn visit_map<A: de::MapAccess<'de>>(self, mut map: A) -> Result<Self::Value, A::Error> {
                let mut tag = None;
                let mut fields = Vec::with_capacity(map.size_hint().unwrap_or(4));
                while let Some(key) = map.next_key::<String>()? {
                    if key == "type" {
                        if tag.is_some() {
                            return Err(de::Error::duplicate_field("type"));
                        }
                        tag = Some(map.next_value::<String>()?);
                    } else {
                        fields.push((key, map.next_value::<serde_json::Value>()?));
                    }
                }
                Ok((tag, fields))
            }
        }
        let (tag, fields) = d.deserialize_map(Fields)?;
        let tag = tag.ok_or_else(|| de::Error::missing_field("type"))?;
        let mut wrapped = String::with_capacity(16 + fields.len() * 16);
        wrapped.push('{');
        wrapped.push_str(&serde_json::to_string(&tag).map_err(de::Error::custom)?);
        wrapped.push_str(":{");
        for (i, (key, value)) in fields.iter().enumerate() {
            if i > 0 {
                wrapped.push(',');
            }
            wrapped.push_str(&serde_json::to_string(key).map_err(de::Error::custom)?);
            wrapped.push(':');
            wrapped.push_str(&serde_json::to_string(value).map_err(de::Error::custom)?);
        }
        wrapped.push_str("}}");
        serde_json::from_str::<OpDe>(&wrapped)
            .map(Self::from)
            .map_err(de::Error::custom)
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

fn format_value<'de, D: Deserializer<'de>, T: Deserialize<'de>>(d: D) -> Result<T, D::Error> {
    T::deserialize(d)
        .map_err(|e| de::Error::custom(format!("[{}] {e}", Error::InvalidFormat("").code())))
}
