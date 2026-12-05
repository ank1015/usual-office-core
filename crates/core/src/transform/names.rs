//! What each operation names: its sheet, its cells, ranges, rows and columns, the objects it
//! acts on and the formulas it holds. One function, [`visit`], hands each of these to a
//! [`Places`], so that how a structural change moves a place is written once, for every
//! operation, and every operation is listed once (the match has no catch-all: a new operation
//! does not compile until it says what it names).

use crate::{
    CellRef, ChartAnchor, ChartSpec, ClipboardRange, ClipboardValidation, ConditionalRule,
    DataAxis, DataRange, DataValidation, DeleteShift, DrawingPlacement, InsertShift, MAX_COLS,
    MAX_ROWS, Op, PasteMode, PivotTable, Range, Restore, Slicer,
};

/// What a place's change does to the operation naming it: `Err` when the place is gone, and
/// the operation with it.
pub(crate) type Kept = Result<(), Gone>;

/// The place an operation names is gone (its row deleted, its sheet or object removed).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct Gone;

/// The kinds of object operations name by ID.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Kind {
    Table,
    Chart,
    /// A comment thread, or one of its messages.
    Comment,
    Drawing,
    Pivot,
    Slicer,
    Component,
    ConditionalRule,
    Outline,
    DefinedName,
    /// An element of a page, by its ID (decision 0022).
    Element,
}

/// The sheet a place is on: the one the operation names, or that of an object it names.
#[derive(Debug, Clone, Copy)]
pub(crate) enum On<'a> {
    Sheet(&'a str),
    Table(&'a str),
    Chart(&'a str),
}

/// What a paste puts down.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Paste {
    /// Over the cells there.
    Over(PasteMode),
    /// Into new cells, pushing those there this way.
    Insert(InsertShift),
}

/// How each kind of place follows a change. Each method is given the place as the operation
/// has it, changes it to where it is after the change, or says it is gone.
pub(crate) trait Places {
    /// The sheet the operation acts on.
    fn sheet(&mut self, sheet: &str) -> Kept;
    /// The sheet a definition's unqualified references are on: when it goes, another visible
    /// one takes its place, as the engine does for defined names.
    fn home(&mut self, sheet: &mut String);
    /// The place in the order of sheets `sheet` is moved to.
    fn position(&mut self, sheet: &str, to: &mut u32);
    /// An object the operation needs to be there.
    fn object(&mut self, kind: Kind, sheet: Option<&str>, id: &str) -> Kept;
    /// One cell.
    fn cell(&mut self, on: On, at: &mut CellRef) -> Kept;
    /// A cell something is written from: when deleted, it goes to `fallback`, or stays.
    fn cell_or(&mut self, on: On, at: &mut CellRef, fallback: Option<CellRef>);
    /// Cells acted on one by one (formatted, cleared): the range grows with rows inserted in
    /// it, shrinks with some deleted, and may be split in pieces, one operation each.
    fn area(&mut self, on: On, range: &mut Range) -> Kept;
    /// As [`Self::area`], for a list: gone when every range is.
    fn areas(&mut self, on: On, ranges: &mut Vec<Range>) -> Kept;
    /// A range acted on as one (sorted, filtered, a component's): it grows and shrinks, and
    /// keeps its place when only some of its cells move.
    fn block(&mut self, on: On, range: &mut Range) -> Kept;
    /// A table's range.
    fn table(&mut self, on: On, range: &mut Range) -> Kept;
    /// Where a chart, drawing or slicer's corner is: it moves with its cell, and to the next
    /// one when that is deleted.
    fn anchor(&mut self, on: On, anchor: &mut ChartAnchor);
    /// Whole rows or columns, from `start` to `end`.
    fn lines(&mut self, on: On, axis: DataAxis, start: &mut u32, end: &mut u32) -> Kept;
    /// Whole rows or columns each given a size, or hidden or shown: those inserted among them
    /// are not, so the span is split around them.
    fn each_line(&mut self, on: On, axis: DataAxis, start: &mut u32, end: &mut u32) -> Kept;
    /// One whole row or column.
    fn line(&mut self, on: On, axis: DataAxis, at: &mut u32) -> Kept;
    /// The first `count` rows or columns (those frozen).
    fn leading(&mut self, on: On, axis: DataAxis, count: &mut u32);
    /// A row or column of the sheet inside `range` (a sort key's): it moves when the range's
    /// lines do.
    fn line_of(&mut self, on: On, range: Range, axis: DataAxis, at: &mut u32) -> Kept;
    /// A column of the sheet's filter.
    fn filter_column(&mut self, sheet: &str, at: &mut u32) -> Kept;
    /// A column of a table, by its place in the table.
    fn table_column(&mut self, table: &str, column: &mut u32) -> Kept;
    /// Cells put in, pushing others along `axis` (rows: down). `whole` for whole lines.
    fn insertion(&mut self, on: On, axis: DataAxis, whole: bool, range: &mut Range) -> Kept;
    /// Cells taken out, pulling others back along `axis`; may be split in pieces.
    fn deletion(&mut self, on: On, axis: DataAxis, whole: bool, range: &mut Range) -> Kept;
    /// Rows (or columns) of a table, taken out.
    fn table_lines(&mut self, table: &str, axis: DataAxis, start: &mut u32, end: &mut u32) -> Kept;
    /// Cells on a sheet named by ID (a chart's data).
    fn data(&mut self, data: &mut DataRange) -> Kept;
    /// A cell's formula, whose unqualified references are to the sheet `home`.
    fn formula(&mut self, home: On, text: &mut String);
    /// What a defined name refers to: as a formula, and its references to a sheet that goes
    /// become `#REF!`, as the engine does to the names it has.
    fn definition(&mut self, home: On, text: &mut String);
    /// A validation rule set on (or, `None`, cleared from) a range: its formulas are written
    /// for the range's first cell. May be split in pieces.
    fn validation(
        &mut self,
        sheet: &str,
        range: &mut Range,
        rule: &mut Option<DataValidation>,
    ) -> Kept;
    /// Copied cells put down at `at`.
    fn snapshot(
        &mut self,
        sheet: &str,
        at: &mut CellRef,
        source: &mut ClipboardRange,
        paste: Paste,
    ) -> Kept;
    /// Copied validation rules put down at `at`, `source` the copied range.
    fn validations(
        &mut self,
        sheet: &str,
        at: &mut CellRef,
        source: &mut Range,
        rules: &mut Vec<ClipboardValidation>,
    ) -> Kept;
    /// A pivot table: its corner, its source and its fields (columns of the source).
    fn pivot(&mut self, sheet: &str, pivot: &mut PivotTable) -> Kept;
    /// A slicer: its corner, and its field (a column of its table's or pivot's source).
    fn slicer(&mut self, sheet: &str, slicer: &mut Slicer) -> Kept;
    /// What a restore (an undo) puts back: parts of sheets, whole sheets, the order of sheets
    /// and the defined names, each exactly as it was. It is moved as the engine moves those
    /// parts, so that it ends the workbook as it would have ended had it been applied first.
    fn restore(&mut self, restore: &mut Restore) -> Kept;
}

fn cell_at(m: &mut impl Places, on: On, row: &mut u32, col: &mut u32) -> Kept {
    let mut at = CellRef {
        row: *row,
        col: *col,
    };
    m.cell(on, &mut at)?;
    *row = at.row;
    *col = at.col;
    Ok(())
}

/// Whole rows (or columns) from `start` to `end`, as a range.
pub(super) fn whole(axis: DataAxis, start: u32, end: u32) -> Range {
    match axis {
        DataAxis::Rows => Range {
            start_row: start,
            end_row: end,
            start_col: 0,
            end_col: MAX_COLS - 1,
        },
        DataAxis::Columns => Range {
            start_row: 0,
            end_row: MAX_ROWS - 1,
            start_col: start,
            end_col: end,
        },
    }
}

pub(super) fn along(axis: DataAxis, range: Range) -> (u32, u32) {
    match axis {
        DataAxis::Rows => (range.start_row, range.end_row),
        DataAxis::Columns => (range.start_col, range.end_col),
    }
}

fn insert_lines(m: &mut impl Places, on: On, axis: DataAxis, at: &mut u32, count: u32) -> Kept {
    let mut range = whole(axis, *at, *at + count.max(1) - 1);
    m.insertion(on, axis, true, &mut range)?;
    *at = along(axis, range).0;
    Ok(())
}

fn delete_lines(
    m: &mut impl Places,
    on: On,
    axis: DataAxis,
    start: &mut u32,
    end: &mut u32,
) -> Kept {
    let mut range = whole(axis, *start, (*end).max(*start));
    m.deletion(on, axis, true, &mut range)?;
    (*start, *end) = along(axis, range);
    Ok(())
}

fn spec(m: &mut impl Places, spec: &mut ChartSpec) {
    // As the engine does when a chart's data moves: a series whose cells are gone goes, and
    // so do labels and bubble sizes.
    if let Some(labels) = &mut spec.labels
        && m.data(labels).is_err()
    {
        spec.labels = None;
    }
    spec.series
        .retain_mut(|series| m.data(&mut series.range).is_ok());
    if let Some(options) = &mut spec.insert_options {
        if let Some(sizes) = &mut options.bubble_sizes
            && m.data(sizes).is_err()
        {
            options.bubble_sizes = None;
        }
        options.hierarchy.retain_mut(|data| m.data(data).is_ok());
    }
}

fn conditional_rule(m: &mut impl Places, on: On, rule: &mut ConditionalRule) -> Kept {
    m.areas(on, &mut rule.ranges)?;
    let first = rule.ranges.first().map(|range| CellRef {
        row: range.start_row,
        col: range.start_col,
    });
    if let Some(anchor) = &mut rule.anchor {
        m.cell_or(on, anchor, first);
    }
    for formula in rule.effect.formulas_mut() {
        m.formula(on, formula);
    }
    Ok(())
}

fn placement(m: &mut impl Places, on: On, placement: &mut DrawingPlacement) -> Kept {
    match placement {
        DrawingPlacement::InCell { cell } => m.cell(on, cell),
        DrawingPlacement::OverCells { anchor, .. } => {
            m.anchor(on, anchor);
            Ok(())
        }
    }
}

fn component_range(m: &mut impl Places, on: On, placement: &mut crate::ComponentPlacement) -> Kept {
    match placement {
        crate::ComponentPlacement::InRange { range } => m.block(on, range),
    }
}

const fn axis_of_insert(shift: InsertShift) -> DataAxis {
    match shift {
        InsertShift::Down => DataAxis::Rows,
        InsertShift::Right => DataAxis::Columns,
    }
}

const fn axis_of_delete(shift: DeleteShift) -> DataAxis {
    match shift {
        DeleteShift::Up => DataAxis::Rows,
        DeleteShift::Left => DataAxis::Columns,
    }
}

/// Hands each place `op` names to `m`, which moves it; `Err` when one is gone, and so the
/// operation (whatever `m` changed in it is then of no use).
// One arm for each operation and no catch-all, so that a new one must say what it names.
#[allow(clippy::too_many_lines)]
pub(crate) fn visit(op: &mut Op, m: &mut impl Places) -> Kept {
    use DataAxis::{Columns, Rows};
    match op {
        // Nothing on a sheet that is there now. (A whole file replaces everything: it names no
        // place. What it does to what is moved past it is in `Effect::of`. A page's binding,
        // made before decision 0026, changes nothing.)
        Op::AddSheet { .. }
        | Op::AddTab { .. }
        | Op::AllowDomain { .. }
        | Op::RemoveDomain { .. }
        | Op::PasteSheet { .. }
        | Op::SetCalculationMode { .. }
        | Op::CalculateWorkbook
        | Op::SetPageBinding {}
        | Op::ReplaceWorkbook { .. } => {}
        Op::Restore(restore) => m.restore(restore)?,
        // The sheet, and nothing in it.
        Op::RenameSheet { sheet, .. }
        | Op::RemoveSheet { sheet }
        | Op::ClearFilterCriteria { sheet }
        | Op::ReapplyFilter { sheet }
        | Op::SetPageSetup { sheet, .. }
        | Op::SetSheetRightToLeft { sheet, .. }
        | Op::ResetPageBreaks { sheet }
        | Op::SetHeaderFooter { sheet, .. }
        | Op::CalculateSheet { sheet }
        | Op::ClearOutline { sheet, .. }
        | Op::SetOutlineLevel { sheet, .. }
        | Op::SetSheetSize { sheet, .. }
        | Op::SetSheetColor { sheet, .. }
        | Op::HideSheet { sheet }
        | Op::ShowSheet { sheet }
        | Op::DuplicateSheet { sheet, .. }
        | Op::SetPageStyle { sheet, .. }
        | Op::SetPage { sheet, .. }
        // A document's edits name its tab, and places inside it (a paragraph and an offset)
        // that no other tab's change moves: past those they are applied as they are, and
        // dropped with their tab. Past one another's edits they are moved in `doc.rs`.
        | Op::InsertText { sheet, .. }
        | Op::DeleteText { sheet, .. }
        | Op::FormatText { sheet, .. }
        | Op::SplitParagraph { sheet, .. }
        | Op::JoinParagraphs { sheet, .. }
        | Op::SetParagraph { sheet, .. }
        | Op::InsertParagraphs { sheet, .. }
        | Op::RemoveParagraphs { sheet, .. }
        | Op::SetDocPage { sheet, .. }
        | Op::InsertTable { sheet, .. }
        | Op::InsertTableRows { sheet, .. }
        | Op::RemoveTableRows { sheet, .. }
        | Op::InsertTableColumns { sheet, .. }
        | Op::RemoveTableColumns { sheet, .. }
        | Op::MergeTableCells { sheet, .. }
        | Op::SplitTableCell { sheet, .. }
        | Op::SetTable { sheet, .. }
        | Op::SetTableCell { sheet, .. }
        | Op::RestoreDocTable { sheet, .. }
        | Op::SetSheetTable { sheet, .. }
        | Op::ConvertSheetTable { sheet, .. }
        | Op::SetToc { sheet, .. }
        | Op::InsertNote { sheet, .. }
        | Op::RestoreDocNote { sheet, .. }
        | Op::AcceptSuggestions { sheet, .. }
        | Op::RejectSuggestions { sheet, .. }
        | Op::RestoreDocPage { sheet, .. }
        | Op::SetDocPart { sheet, .. }
        | Op::AddComment { sheet, anchor: crate::CommentAnchor::Text(_), .. }
        | Op::SetDoc { sheet, .. } => m.sheet(sheet)?,
        // An element of a page, and those it goes in or before: one it goes before that is gone,
        // it goes at the end of where it goes instead.
        Op::SetElementStyle { sheet, element, .. }
        | Op::SetElementText { sheet, element, .. }
        | Op::SetElementContent { sheet, element, .. }
        | Op::SetElementAttribute { sheet, element, .. }
        | Op::SetElementTag { sheet, element, .. }
        | Op::RemoveElement { sheet, element } => {
            m.sheet(sheet)?;
            m.object(Kind::Element, Some(sheet), element)?;
        }
        Op::InsertElement {
            sheet,
            parent,
            before,
            ..
        } => {
            m.sheet(sheet)?;
            if let Some(parent) = parent {
                m.object(Kind::Element, Some(sheet), parent)?;
            }
            if before
                .as_deref()
                .is_some_and(|b| m.object(Kind::Element, Some(sheet), b).is_err())
            {
                *before = None;
            }
        }
        Op::MoveElement {
            sheet,
            element,
            parent,
            before,
        } => {
            m.sheet(sheet)?;
            m.object(Kind::Element, Some(sheet), element)?;
            if let Some(parent) = parent {
                m.object(Kind::Element, Some(sheet), parent)?;
            }
            if before
                .as_deref()
                .is_some_and(|b| m.object(Kind::Element, Some(sheet), b).is_err())
            {
                *before = None;
            }
        }
        Op::MoveSheet { sheet, to } => {
            m.sheet(sheet)?;
            m.position(sheet, to);
        }
        Op::SetCell {
            sheet,
            row,
            col,
            input,
        } => {
            m.sheet(sheet)?;
            cell_at(m, On::Sheet(sheet), row, col)?;
            m.formula(On::Sheet(sheet), input);
        }
        Op::SetNote {
            sheet, row, col, ..
        }
        | Op::SetLink {
            sheet, row, col, ..
        }
        | Op::AddComment {
                sheet, anchor: crate::CommentAnchor::Cell { row, col }, ..
        } => {
            m.sheet(sheet)?;
            cell_at(m, On::Sheet(sheet), row, col)?;
        }
        Op::SetFormat { sheet, range, .. }
        | Op::ClearFormat { sheet, range }
        | Op::SetBorders { sheet, range, .. }
        | Op::Merge { sheet, range, .. }
        | Op::Unmerge { sheet, range }
        | Op::MergeAndCenter { sheet, range }
        | Op::ApplyBorderPreset { sheet, range, .. }
        | Op::ApplyCellStyle { sheet, range, .. }
        | Op::AddPrintArea { sheet, area: range } => {
            m.sheet(sheet)?;
            m.area(On::Sheet(sheet), range)?;
        }
        Op::ClearCells { sheet, ranges }
        | Op::ClearSelection { sheet, ranges, .. }
        | Op::SetCheckboxes { sheet, ranges, .. }
        | Op::ToggleCheckboxes { sheet, ranges } => {
            m.sheet(sheet)?;
            m.areas(On::Sheet(sheet), ranges)?;
        }
        Op::ClearConditionalRules { sheet, ranges } => {
            m.sheet(sheet)?;
            if let Some(ranges) = ranges {
                m.areas(On::Sheet(sheet), ranges)?;
            }
        }
        Op::SetPrintAreas { sheet, areas } => {
            m.sheet(sheet)?;
            // All of them deleted, the sheet has none: the list is then empty, which clears.
            if !areas.is_empty() {
                let _ = m.areas(On::Sheet(sheet), areas);
            }
        }
        Op::SetConditionalRule { sheet, rule } => {
            m.sheet(sheet)?;
            conditional_rule(m, On::Sheet(sheet), rule)?;
        }
        Op::RemoveConditionalRule { sheet, id } | Op::MoveConditionalRule { sheet, id, .. } => {
            m.sheet(sheet)?;
            m.object(Kind::ConditionalRule, Some(sheet), id)?;
        }
        Op::SetFilterSort { sheet, sort } => {
            m.sheet(sheet)?;
            // Its column deleted, the filter has no sort.
            if let Some(key) = sort
                && m.filter_column(sheet, &mut key.column).is_err()
            {
                *sort = None;
            }
        }
        Op::SetFilter { sheet, range } => {
            m.sheet(sheet)?;
            // Its cells deleted, the sheet has no filter.
            if let Some(cells) = range
                && m.block(On::Sheet(sheet), cells).is_err()
            {
                *range = None;
            }
        }
        Op::SetFilterCriteria { sheet, column, .. } | Op::SortFilter { sheet, column, .. } => {
            m.sheet(sheet)?;
            m.filter_column(sheet, column)?;
        }
        Op::AddTable { sheet, range, .. } | Op::AddStyledTable { sheet, range, .. } => {
            m.sheet(sheet)?;
            m.table(On::Sheet(sheet), range)?;
        }
        Op::RemoveTable { table }
        | Op::RenameTable { table, .. }
        | Op::SetTableStyle { table, .. } => m.object(Kind::Table, None, table)?,
        Op::ResizeTable { table, range } => {
            m.object(Kind::Table, None, table)?;
            m.table(On::Table(table), range)?;
        }
        Op::SetTableColumn { table, column, .. } => {
            m.object(Kind::Table, None, table)?;
            m.table_column(table, column)?;
        }
        Op::DeleteTableRows { table, start, end } => {
            m.object(Kind::Table, None, table)?;
            m.table_lines(table, Rows, start, end)?;
        }
        Op::DeleteTableColumns { table, start, end } => {
            m.object(Kind::Table, None, table)?;
            m.table_lines(table, Columns, start, end)?;
        }
        Op::PasteRange {
            sheet,
            at,
            source,
            mode,
        } => {
            m.sheet(sheet)?;
            m.snapshot(sheet, at, source, Paste::Over(*mode))?;
        }
        Op::InsertCopiedCells {
            sheet,
            at,
            source,
            shift,
        } => {
            m.sheet(sheet)?;
            m.snapshot(sheet, at, source, Paste::Insert(*shift))?;
        }
        Op::PasteValidations {
            sheet,
            at,
            source,
            validations,
        } => {
            m.sheet(sheet)?;
            m.validations(sheet, at, source, validations)?;
        }
        Op::SetDrawing { sheet, drawing } => {
            m.sheet(sheet)?;
            placement(m, On::Sheet(sheet), &mut drawing.placement)?;
        }
        Op::MoveDrawing {
            sheet,
            id,
            placement: place,
        } => {
            m.sheet(sheet)?;
            m.object(Kind::Drawing, Some(sheet), id)?;
            placement(m, On::Sheet(sheet), place)?;
        }
        Op::ReorderDrawing { sheet, id, .. } | Op::RemoveDrawing { sheet, id } => {
            m.sheet(sheet)?;
            m.object(Kind::Drawing, Some(sheet), id)?;
        }
        Op::SetPivotTable { sheet, pivot } => {
            m.sheet(sheet)?;
            m.pivot(sheet, pivot)?;
        }
        Op::RemovePivotTable { sheet, id } => {
            m.sheet(sheet)?;
            m.object(Kind::Pivot, Some(sheet), id)?;
        }
        Op::SetSlicer { sheet, slicer } => {
            m.sheet(sheet)?;
            m.slicer(sheet, slicer)?;
        }
        Op::RemoveSlicer { sheet, id } => {
            m.sheet(sheet)?;
            m.object(Kind::Slicer, Some(sheet), id)?;
        }
        Op::SetComponent { sheet, component } => {
            m.sheet(sheet)?;
            component_range(m, On::Sheet(sheet), &mut component.placement)?;
        }
        Op::MoveComponent {
            sheet,
            id,
            placement,
        } => {
            m.sheet(sheet)?;
            m.object(Kind::Component, Some(sheet), id)?;
            component_range(m, On::Sheet(sheet), placement)?;
        }
        Op::SetComponentFallback { sheet, id, .. } | Op::RemoveComponent { sheet, id } => {
            m.sheet(sheet)?;
            m.object(Kind::Component, Some(sheet), id)?;
        }
        Op::SetPageBreak {
            sheet, row, column, ..
        } => {
            m.sheet(sheet)?;
            // A break is before a line after the first: one moved up to the first is gone.
            for (line, axis) in [(row, Rows), (column, Columns)] {
                if let Some(line) = line {
                    m.line(On::Sheet(sheet), axis, line)?;
                    if *line == 0 {
                        return Err(Gone);
                    }
                }
            }
        }
        Op::SetPrintTitles {
            sheet,
            rows,
            columns,
        } => {
            m.sheet(sheet)?;
            // Deleted, they are no longer repeated.
            for (span, axis) in [(rows, Rows), (columns, Columns)] {
                if let Some(lines) = span
                    && m.lines(On::Sheet(sheet), axis, &mut lines.start, &mut lines.end)
                        .is_err()
                {
                    *span = None;
                }
            }
        }
        Op::SetDefinedName { definition } => {
            if let Some(scope) = &definition.scope {
                m.sheet(scope)?;
            }
            let home = On::Sheet(&definition.sheet);
            m.definition(home, &mut definition.refers_to);
            if let Some(anchor) = &mut definition.anchor {
                m.cell_or(home, anchor, None);
            }
            m.home(&mut definition.sheet);
        }
        Op::RemoveDefinedName { id } => m.object(Kind::DefinedName, None, id)?,
        Op::SortData {
            sheet,
            range,
            options,
        } => {
            m.sheet(sheet)?;
            let before = *range;
            m.block(On::Sheet(sheet), range)?;
            // The keys are lines across the sorted ones: columns when rows are sorted.
            let keys = match options.axis {
                Rows => Columns,
                Columns => Rows,
            };
            let had = !options.keys.is_empty();
            options.keys.retain_mut(|key| {
                m.line_of(On::Sheet(sheet), before, keys, &mut key.index)
                    .is_ok()
            });
            if had && options.keys.is_empty() {
                return Err(Gone);
            }
        }
        Op::SortRange {
            sheet, range, keys, ..
        } => {
            m.sheet(sheet)?;
            let before = *range;
            m.block(On::Sheet(sheet), range)?;
            let had = !keys.is_empty();
            keys.retain_mut(|key| {
                m.line_of(On::Sheet(sheet), before, Columns, &mut key.column)
                    .is_ok()
            });
            if had && keys.is_empty() {
                return Err(Gone);
            }
        }
        Op::RemoveDuplicates {
            sheet,
            range,
            columns,
            ..
        } => {
            m.sheet(sheet)?;
            let before = *range;
            m.block(On::Sheet(sheet), range)?;
            let had = !columns.is_empty();
            columns
                .retain_mut(|column| m.line_of(On::Sheet(sheet), before, Columns, column).is_ok());
            if had && columns.is_empty() {
                return Err(Gone);
            }
        }
        Op::SetDataValidation { sheet, range, rule } => {
            m.sheet(sheet)?;
            m.validation(sheet, range, rule)?;
        }
        Op::SplitTextToColumns {
            sheet,
            range,
            options,
            ..
        } => {
            m.sheet(sheet)?;
            m.block(On::Sheet(sheet), range)?;
            if let Some(destination) = &mut options.destination {
                m.cell(On::Sheet(sheet), destination)?;
            }
        }
        Op::FlashFill {
            sheet,
            source,
            output_column,
        } => {
            m.sheet(sheet)?;
            m.block(On::Sheet(sheet), source)?;
            m.line(On::Sheet(sheet), Columns, output_column)?;
        }
        Op::AddOutlineGroup { sheet, group } => {
            m.sheet(sheet)?;
            m.lines(
                On::Sheet(sheet),
                group.axis,
                &mut group.start,
                &mut group.end,
            )?;
        }
        Op::RemoveOutlineGroup { sheet, id } | Op::SetOutlineCollapsed { sheet, id, .. } => {
            m.sheet(sheet)?;
            m.object(Kind::Outline, Some(sheet), id)?;
        }
        Op::GroupLines {
            sheet,
            axis,
            start,
            end,
            ..
        }
        | Op::UngroupLines {
            sheet,
            axis,
            start,
            end,
            ..
        } => {
            m.sheet(sheet)?;
            m.lines(On::Sheet(sheet), *axis, start, end)?;
        }
        Op::AutoOutline { sheet, range, .. } => {
            m.sheet(sheet)?;
            if let Some(range) = range {
                m.block(On::Sheet(sheet), range)?;
            }
        }
        Op::SetColumnWidth {
            sheet, start, end, ..
        }
        | Op::HideColumns { sheet, start, end }
        | Op::ShowColumns { sheet, start, end } => {
            m.sheet(sheet)?;
            m.each_line(On::Sheet(sheet), Columns, start, end)?;
        }
        Op::SetRowHeight {
            sheet, start, end, ..
        }
        | Op::HideRows { sheet, start, end }
        | Op::ShowRows { sheet, start, end } => {
            m.sheet(sheet)?;
            m.each_line(On::Sheet(sheet), Rows, start, end)?;
        }
        Op::Freeze {
            sheet,
            rows,
            columns,
        } => {
            m.sheet(sheet)?;
            m.leading(On::Sheet(sheet), Rows, rows);
            m.leading(On::Sheet(sheet), Columns, columns);
        }
        Op::InsertRows { sheet, at, count } => {
            m.sheet(sheet)?;
            insert_lines(m, On::Sheet(sheet), Rows, at, *count)?;
        }
        Op::InsertColumns { sheet, at, count } => {
            m.sheet(sheet)?;
            insert_lines(m, On::Sheet(sheet), Columns, at, *count)?;
        }
        Op::DeleteRows { sheet, start, end } => {
            m.sheet(sheet)?;
            delete_lines(m, On::Sheet(sheet), Rows, start, end)?;
        }
        Op::DeleteColumns { sheet, start, end } => {
            m.sheet(sheet)?;
            delete_lines(m, On::Sheet(sheet), Columns, start, end)?;
        }
        Op::InsertCells {
            sheet,
            range,
            shift,
        } => {
            m.sheet(sheet)?;
            m.insertion(On::Sheet(sheet), axis_of_insert(*shift), false, range)?;
        }
        Op::DeleteCells {
            sheet,
            range,
            shift,
        } => {
            m.sheet(sheet)?;
            m.deletion(On::Sheet(sheet), axis_of_delete(*shift), false, range)?;
        }
        Op::SetCommentRange { sheet, thread, .. } => {
            m.sheet(sheet)?;
            m.object(Kind::Comment, Some(sheet), thread)?;
        }
        Op::ReplyComment { thread: id, .. }
        | Op::EditComment { id, .. }
        | Op::DeleteComment { id }
        | Op::ResolveThread { thread: id, .. } => m.object(Kind::Comment, None, id)?,
        Op::AddChart {
            sheet,
            spec: chart,
            anchor,
            ..
        } => {
            m.sheet(sheet)?;
            m.anchor(On::Sheet(sheet), anchor);
            spec(m, chart);
        }
        Op::UpdateChart { chart, spec: data } => {
            m.object(Kind::Chart, None, chart)?;
            spec(m, data);
        }
        Op::MoveChart { chart, anchor, .. } => {
            m.object(Kind::Chart, None, chart)?;
            m.anchor(On::Chart(chart), anchor);
        }
        Op::RemoveChart { chart } => m.object(Kind::Chart, None, chart)?,
    }
    Ok(())
}
