//! The operations that change a workbook: the only way one changes.

use serde::{Deserialize, Deserializer, Serialize, de};

use crate::{
    Border, BorderPatch, BorderPreset, CalculationMode, CellRef, CellStyle, ChartAnchor, ChartSpec,
    ClearMode, ClipboardRange, ColumnType, Component, ComponentFallback, ComponentPlacement,
    ConditionalRule, DefinedName, Drawing, Error, FilterCriteria, FormatPatch, HeaderFooter,
    LineSpan, PageSetup, PasteMode, PivotTable, Range, Slicer, SortKey, TableStyle,
};

/// The shape of the merges to make in a range.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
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
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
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
    /// Adds a tab of a kind after the last: a sheet as `addSheet` does, an empty page, or a
    /// document of one empty paragraph, `p1` (decisions 0020, 0029).
    AddTab {
        id: String,
        name: String,
        kind: crate::SheetKind,
    },
    /// Makes a page's content this HTML. Every element shown as itself is given an ID where it
    /// has none (`data-uid`, decision 0022).
    // The `bindings` of one made before decision 0026 are ignored as it is read.
    SetPage { sheet: String, html: String },
    /// Sets properties of an element's `style` (a value), or takes them out (`null`).
    SetElementStyle {
        sheet: String,
        element: String,
        #[cfg_attr(feature = "tsify", tsify(type = "Record<string, string | null>"))]
        styles: crate::StyleChanges,
    },
    /// Makes the text of an element that holds no elements this.
    SetElementText {
        sheet: String,
        element: String,
        text: String,
    },
    /// Makes an element's content (what is between its tags) this HTML.
    SetElementContent {
        sheet: String,
        element: String,
        html: String,
    },
    /// Sets an attribute of an element, or takes it out (`null`); not its ID.
    SetElementAttribute {
        sheet: String,
        element: String,
        name: String,
        value: Option<String>,
    },
    /// Puts back an element's start tag as it was written: what undo does after its style or
    /// an attribute changed.
    SetElementTag {
        sheet: String,
        element: String,
        tag: String,
    },
    /// Adds one element, of its HTML, with the ID given (those in it numbered from it): before
    /// `before`, or at the end of `parent`, or of the page's body.
    InsertElement {
        sheet: String,
        id: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "tsify", tsify(optional))]
        parent: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "tsify", tsify(optional))]
        before: Option<String>,
        html: String,
    },
    /// Takes an element, and all in it, out of the page.
    RemoveElement { sheet: String, element: String },
    /// Moves an element: before `before`, or to the end of `parent`, or of the page's body.
    MoveElement {
        sheet: String,
        element: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "tsify", tsify(optional))]
        parent: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "tsify", tsify(optional))]
        before: Option<String>,
    },
    /// Set one of a page's bindings, before decision 0026 took them out. Kept only so that a
    /// change made before then still reads: it changes nothing, and is never made, nor written
    /// (what it held is ignored).
    #[serde(skip_serializing)]
    #[cfg_attr(feature = "schema", schemars(skip))]
    SetPageBinding {},
    /// Lets the workbook's pages reach a site (decision 0023): a host name, or `*.example.com`
    /// for every subdomain of one; public ones only. Already allowed, nothing changes.
    AllowDomain { domain: String },
    /// Stops the workbook's pages reaching a site. Not allowed, nothing changes.
    RemoveDomain { domain: String },
    /// Sets properties of the page's own style (its body's), as `setElementStyle` does.
    SetPageStyle {
        sheet: String,
        #[cfg_attr(feature = "tsify", tsify(type = "Record<string, string | null>"))]
        styles: crate::StyleChanges,
    },
    /// Puts text in a document's paragraph at `at` (UTF-16 code units from its start). With
    /// `marks` (every mark it sets, as a run gives them) the text has those; without, the marks
    /// of the text before `at`, or after it at the paragraph's start, or none in an empty one.
    InsertText {
        sheet: String,
        paragraph: String,
        #[serde(deserialize_with = "whole_number")]
        at: u32,
        text: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "tsify", tsify(optional))]
        marks: Option<crate::Marks>,
    },
    /// Takes out the text of a document's paragraph from `from` to `to`.
    DeleteText {
        sheet: String,
        paragraph: String,
        #[serde(deserialize_with = "whole_number")]
        from: u32,
        #[serde(deserialize_with = "whole_number")]
        to: u32,
    },
    /// Sets marks on the text of a document's paragraph from `from` to `to`: each a value, or
    /// `null` to take it out (back to the style's).
    FormatText {
        sheet: String,
        paragraph: String,
        #[serde(deserialize_with = "whole_number")]
        from: u32,
        #[serde(deserialize_with = "whole_number")]
        to: u32,
        marks: crate::MarkChanges,
    },
    /// Ends a document's paragraph at `at` (Enter): its text from there goes to a new paragraph
    /// `id` after it, with its style and what it sets. Split at the end of its text, a
    /// paragraph whose style has a next style gives the new one that style.
    SplitParagraph {
        sheet: String,
        paragraph: String,
        #[serde(deserialize_with = "whole_number")]
        at: u32,
        id: String,
    },
    /// Puts the text of the paragraph after `paragraph` at its end, with its marks, and takes
    /// that one out (Backspace at the next one's start).
    JoinParagraphs { sheet: String, paragraph: String },
    /// Sets a document's paragraph's style, and what it sets apart from it: each a value, or
    /// `null` to take it out.
    SetParagraph {
        sheet: String,
        paragraph: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "tsify", tsify(optional))]
        style: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "tsify", tsify(optional))]
        settings: Option<crate::ParagraphChanges>,
    },
    /// Puts paragraphs (as `Workbook::doc` gives them; a `label` is ignored) in a document after
    /// the paragraph `after`, or first when it is `null`.
    InsertParagraphs {
        sheet: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(
            feature = "tsify",
            tsify(optional, type = "DocAfter | null | undefined")
        )]
        after: Option<crate::DocAfter>,
        #[serde(rename = "in", default, skip_serializing_if = "Option::is_none")]
        container: Option<String>,
        #[serde(alias = "blocks", deserialize_with = "crate::doc::read_blocks")]
        #[cfg_attr(feature = "schema", schemars(with = "Vec<crate::doc::BlockInput>"))]
        #[cfg_attr(feature = "tsify", tsify(type = "(DocBlock | Paragraph)[]"))]
        paragraphs: Vec<crate::DocBlock>,
    },
    /// Takes paragraphs out of a document, which keeps at least one.
    RemoveParagraphs {
        sheet: String,
        paragraphs: Vec<String>,
    },
    /// Makes a document these paragraphs (at least one), its page as it was.
    SetDoc {
        sheet: String,
        #[serde(flatten)]
        paragraphs: crate::DocBody,
    },
    /// Sets the supplied page properties.
    SetDocPage {
        sheet: String,
        #[serde(flatten)]
        settings: crate::DocPageChanges,
    },
    /// Inserts a table in the body.
    InsertTable {
        sheet: String,
        #[serde(default)]
        #[cfg_attr(feature = "tsify", tsify(optional, type = "string | null"))]
        after: Option<String>,
        #[serde(deserialize_with = "crate::doc::table::read_table")]
        #[cfg_attr(feature = "schema", schemars(with = "crate::doc::table::TableInput"))]
        #[cfg_attr(
            feature = "tsify",
            tsify(type = "DocTable | Extract<DocBlock, { kind: 'table' }>")
        )]
        table: crate::DocTable,
    },
    /// Inserts a band of rows at a zero-based row boundary.
    InsertTableRows {
        sheet: String,
        table: String,
        at: usize,
        rows: Vec<crate::DocRow>,
    },
    /// Removes rows by their IDs.
    RemoveTableRows {
        sheet: String,
        table: String,
        rows: Vec<String>,
    },
    /// Inserts a band of columns with cells supplied in row order.
    InsertTableColumns {
        sheet: String,
        table: String,
        at: usize,
        widths: Vec<f64>,
        cells: Vec<Vec<crate::DocCell>>,
    },
    /// Removes a band of columns.
    RemoveTableColumns {
        sheet: String,
        table: String,
        at: usize,
        count: usize,
    },
    /// Joins the cells in a rectangle in reading order.
    MergeTableCells {
        sheet: String,
        table: String,
        from: String,
        to: String,
    },
    /// Replaces a span with individual cells.
    SplitTableCell {
        sheet: String,
        cell: String,
        ids: Vec<crate::SplitCellIds>,
    },
    /// Changes the given table settings.
    SetTable {
        sheet: String,
        table: String,
        settings: crate::DocTableChanges,
    },
    /// Changes the given cell settings.
    SetTableCell {
        sheet: String,
        cell: String,
        settings: crate::DocCellChanges,
    },
    /// Restores the structure and content of an existing table.
    RestoreDocTable {
        sheet: String,
        table: crate::DocTable,
    },
    /// Changes the source or presentation of a linked range.
    SetSheetTable {
        sheet: String,
        table: String,
        #[serde(flatten)]
        settings: crate::SheetTableChanges,
    },
    /// Exchanges a live range and its editable snapshot, preserving the block ID.
    ConvertSheetTable {
        sheet: String,
        block: crate::DocBlock,
    },
    /// Selects the heading levels in a table of contents.
    SetToc {
        sheet: String,
        toc: String,
        levels: u8,
    },
    /// Inserts a note reference and its body as one edit.
    InsertNote {
        sheet: String,
        paragraph: String,
        at: u32,
        note: crate::DocNote,
    },
    /// Puts back a note body removed along with its reference.
    RestoreDocNote {
        sheet: String,
        id: String,
        at: usize,
        note: Option<crate::DocNote>,
    },
    /// Restores page properties from a file predating the current page setup limits.
    RestoreDocPage {
        sheet: String,
        #[serde(flatten)]
        settings: crate::DocPageChanges,
    },
    /// Replaces the header or footer, clearing it when the list is empty.
    SetDocPart {
        sheet: String,
        part: crate::DocPart,
        paragraphs: Vec<crate::Paragraph>,
    },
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
    /// Adds or replaces a sheet's conditional rule, keeping its priority if replaced.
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
        #[cfg_attr(feature = "tsify", tsify(type = "SortKey | null"))]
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
    /// Adds or updates a range-bound HTML/JS component on the sheet.
    SetComponent { sheet: String, component: Component },
    /// Moves or resizes a component to a new cell range, keeping its code.
    MoveComponent {
        sheet: String,
        id: String,
        placement: ComponentPlacement,
    },
    /// Sets or clears a component's print/export/hibernation fallback without rewriting its HTML.
    SetComponentFallback {
        sheet: String,
        id: String,
        #[cfg_attr(feature = "tsify", tsify(type = "ComponentFallback | null"))]
        fallback: Option<ComponentFallback>,
    },
    /// Removes a component from the sheet.
    RemoveComponent { sheet: String, id: String },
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
    /// Applies the selected insertions and deletions, or every suggestion when IDs are omitted.
    AcceptSuggestions {
        sheet: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        ids: Option<Vec<String>>,
    },
    /// Discards the selected suggestions, or every suggestion when IDs are omitted.
    RejectSuggestions {
        sheet: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        ids: Option<Vec<String>>,
    },
    /// Restores only the anchor of an existing thread after undo restores its text.
    SetCommentRange {
        sheet: String,
        thread: String,
        #[serde(flatten)]
        range: crate::DocRange,
    },
    /// Starts a comment thread at a cell, or on an element of a page, `id` its first message's
    /// and the thread's.
    AddComment {
        sheet: String,
        #[serde(flatten)]
        anchor: crate::CommentAnchor,
        id: String,
        author: String,
        text: String,
        /// Milliseconds since 1970.
        at: f64,
        /// On a page, the element the thread is on (its `data-uid`), at row 0, column 0
        /// (decision 0024).
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "tsify", tsify(optional))]
        element: Option<String>,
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
        #[cfg_attr(feature = "tsify", tsify(type = "Range | null"))]
        range: Option<Range>,
    },
    /// Sets the criteria of one column of the sheet's filter (a column of the sheet, in the
    /// filter's range), or clears them with null.
    SetFilterCriteria {
        sheet: String,
        #[serde(deserialize_with = "whole_number")]
        column: u32,
        #[cfg_attr(feature = "tsify", tsify(type = "FilterCriteria | null"))]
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
    /// Turns a table back into a range, leaving its cells as they are.
    RemoveTable { table: String },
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
}

/// Which way inserted cells push the others.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase")]
pub enum InsertShift {
    Down,
    Right,
}

/// Which way the cells after deleted ones move.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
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
