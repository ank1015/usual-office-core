use super::AllowedAction as Action;
use crate::{ClearMode, Error, MAX_COLS, MAX_ROWS, Op, PasteMode, Range, Workbook, sheet::Sheet};

fn cell(row: u32, col: u32) -> Range {
    Range {
        start_row: row,
        end_row: row,
        start_col: col,
        end_col: col,
    }
}

impl Workbook {
    /// Checks permissions only. Bounds, object identity and other edit invariants are
    /// validated when the operation is applied.
    /// # Errors
    /// The workbook structure or worksheet disallows the operation.
    pub fn check_permission(&self, op: &Op) -> Result<(), Error> {
        if self.access.trusts_all() {
            return Ok(());
        }
        // A restore puts the structure's protection back as `protectWorkbook` sets it.
        let protects = match op {
            Op::ProtectWorkbook { .. } => true,
            Op::Restore(r) => r.structure_protected.is_some(),
            _ => false,
        };
        if protects && self.structure_password_required() {
            return Err(Error::ProtectionPassword);
        }
        if self.structure_protected
            && match op {
                Op::AddSheet { .. }
                | Op::RemoveSheet { .. }
                | Op::RenameSheet { .. }
                | Op::MoveSheet { .. }
                | Op::DuplicateSheet { .. }
                | Op::HideSheet { .. }
                | Op::ShowSheet { .. }
                | Op::PasteSheet { .. }
                | Op::SetSheetColor { .. }
                | Op::ReplaceWorkbook { .. } => true,
                Op::Restore(r) => {
                    !r.put.is_empty()
                        || !r.drop.is_empty()
                        || r.order.is_some()
                        || r.sheets.iter().any(|s| {
                            s.parts.name.is_some()
                                || s.parts.hidden.is_some()
                                || s.parts.color.is_some()
                        })
                }
                _ => false,
            }
        {
            return Err(Error::WorkbookProtected);
        }
        for sheet in &self.sheets {
            if self.guarded(sheet) && !self.permitted_on(sheet, op)? {
                return Err(Error::SheetProtected);
            }
        }
        Ok(())
    }

    #[allow(clippy::too_many_lines)]
    fn permitted_on(&self, data: &Sheet, op: &Op) -> Result<bool, Error> {
        let id = &data.id;
        let allowed = |action| data.protection.allowed.contains(&action);
        let editable = |range| self.editable_range(id, range);
        let all_editable = |ranges: &[Range]| -> Result<bool, Error> {
            for &r in ranges {
                if !editable(r)? {
                    return Ok(false);
                }
            }
            Ok(true)
        };
        let sort_filter = || -> Result<bool, Error> {
            let Some(filter) = &data.objects.filter else {
                return Ok(true);
            };
            let mut rows = filter.range;
            rows.start_row += 1;
            Ok(allowed(Action::Sort) && (rows.start_row > rows.end_row || editable(rows)?))
        };
        Ok(match op {
            Op::MoveRange {
                source_sheet,
                sources,
                sheet,
                at,
                insert,
            } => {
                (source_sheet != id || all_editable(sources)?)
                    && (sheet != id
                        || insert.is_none()
                            && editable(crate::home::range_move::move_destination(
                                sources,
                                *at,
                                self.sheet(source_sheet)?.bounds(),
                            )?)?)
            }
            Op::SetSheetProtection { sheet, .. } => {
                sheet != id || data.protection.password.is_none()
            }
            Op::ReplaceWorkbook { .. } => false,
            Op::Restore(r) => {
                if r.drop.contains(id) {
                    return Ok(false);
                }
                for part in r.sheets.iter().filter(|s| &s.sheet == id) {
                    if !self.restore_permitted_on(data, &part.parts)? {
                        return Ok(false);
                    }
                }
                true
            }
            Op::SetCell {
                sheet, row, col, ..
            } => sheet != id || editable(cell(*row, *col))?,
            Op::SetLink {
                sheet, row, col, ..
            } => sheet != id || allowed(Action::InsertHyperlinks) && editable(cell(*row, *col))?,
            Op::ClearCells { sheet, ranges } | Op::ToggleCheckboxes { sheet, ranges } => {
                sheet != id || all_editable(ranges)?
            }
            Op::ClearSelection {
                sheet,
                ranges,
                mode,
            } => {
                sheet != id
                    || match mode {
                        ClearMode::Contents => all_editable(ranges)?,
                        ClearMode::Formats => allowed(Action::FormatCells),
                        ClearMode::Comments | ClearMode::Notes => allowed(Action::EditObjects),
                        ClearMode::All => {
                            allowed(Action::FormatCells)
                                && allowed(Action::EditObjects)
                                && all_editable(ranges)?
                        }
                    }
            }
            Op::SetFormat { sheet, format, .. } => {
                sheet != id
                    || allowed(Action::FormatCells)
                        && format.locked.is_keep()
                        && format.hidden.is_keep()
            }
            Op::ClearFormat { sheet, .. }
            | Op::SetBorders { sheet, .. }
            | Op::ApplyBorderPreset { sheet, .. }
            | Op::ApplyCellStyle { sheet, .. }
            | Op::SetConditionalRule { sheet, .. }
            | Op::RemoveConditionalRule { sheet, .. }
            | Op::MoveConditionalRule { sheet, .. }
            | Op::ClearConditionalRules { sheet, .. } => {
                sheet != id || allowed(Action::FormatCells)
            }
            Op::SetColumnWidth { sheet, .. }
            | Op::HideColumns { sheet, .. }
            | Op::ShowColumns { sheet, .. } => sheet != id || allowed(Action::FormatColumns),
            Op::SetRowHeight { sheet, .. }
            | Op::HideRows { sheet, .. }
            | Op::ShowRows { sheet, .. } => sheet != id || allowed(Action::FormatRows),
            Op::InsertColumns { sheet, .. } => sheet != id || allowed(Action::InsertColumns),
            Op::InsertRows { sheet, .. } => sheet != id || allowed(Action::InsertRows),
            Op::DeleteColumns { sheet, start, end } => {
                sheet != id
                    || allowed(Action::DeleteColumns)
                        && editable(Range {
                            start_row: 0,
                            end_row: MAX_ROWS - 1,
                            start_col: *start,
                            end_col: *end,
                        })?
            }
            Op::DeleteRows { sheet, start, end } => {
                sheet != id
                    || allowed(Action::DeleteRows)
                        && editable(Range {
                            start_col: 0,
                            end_col: MAX_COLS - 1,
                            start_row: *start,
                            end_row: *end,
                        })?
            }
            Op::SortData { sheet, range, .. } | Op::SortRange { sheet, range, .. } => {
                sheet != id || allowed(Action::Sort) && editable(*range)?
            }
            Op::SetFilterCriteria { sheet, .. } | Op::ClearFilterCriteria { sheet } => {
                sheet != id || allowed(Action::UseAutoFilter)
            }
            Op::ReapplyFilter { sheet } => {
                sheet != id
                    || allowed(Action::UseAutoFilter)
                        && (data
                            .objects
                            .filter
                            .as_ref()
                            .is_none_or(|f| f.sort.is_none())
                            || sort_filter()?)
            }
            Op::SortFilter { sheet, .. } | Op::SetFilterSort { sheet, .. } => {
                sheet != id || sort_filter()?
            }
            Op::SetPivotTable { sheet, .. } | Op::RemovePivotTable { sheet, .. } => {
                sheet != id || allowed(Action::UsePivotTable)
            }
            Op::SetDrawing { sheet, .. }
            | Op::MoveDrawing { sheet, .. }
            | Op::ReorderDrawing { sheet, .. }
            | Op::ReorderObject { sheet, .. }
            | Op::RemoveDrawing { sheet, .. }
            | Op::AddChart { sheet, .. }
            | Op::AddComment { sheet, .. }
            | Op::SetNote { sheet, .. }
            | Op::SetSlicer { sheet, .. }
            | Op::RemoveSlicer { sheet, .. } => sheet != id || allowed(Action::EditObjects),
            Op::EditComment { id: comment, .. }
            | Op::DeleteComment { id: comment }
            | Op::ReplyComment {
                thread: comment, ..
            }
            | Op::ResolveThread {
                thread: comment, ..
            } => {
                allowed(Action::EditObjects)
                    || !data
                        .objects
                        .comments
                        .iter()
                        .any(|t| t.messages.iter().any(|m| &m.id == comment))
            }
            Op::UpdateChart { chart, .. }
            | Op::MoveChart { chart, .. }
            | Op::RemoveChart { chart } => {
                allowed(Action::EditObjects) || !data.objects.charts.iter().any(|c| &c.id == chart)
            }
            Op::DeleteTableRows { table, .. }
            | Op::DeleteTableColumns { table, .. }
            | Op::SetTableHeader { table, .. }
            | Op::RenameTable { table, .. }
            | Op::RemoveTable { table, .. }
            | Op::ResizeTable { table, .. }
            | Op::SetTableColumn { table, .. }
            | Op::SetTableStyle { table, .. } => {
                !data.objects.tables.iter().any(|t| &t.id == table)
            }
            Op::PasteRange {
                sheet,
                at,
                source,
                mode,
            } => {
                if sheet != id {
                    return Ok(true);
                }
                source.range.check()?;
                let end_row = at
                    .row
                    .checked_add(source.range.end_row - source.range.start_row)
                    .ok_or(Error::SheetProtected)?;
                let end_col = at
                    .col
                    .checked_add(source.range.end_col - source.range.start_col)
                    .ok_or(Error::SheetProtected)?;
                (*mode != PasteMode::WithSourceWidths || allowed(Action::FormatColumns))
                    && editable(Range {
                        start_row: at.row,
                        start_col: at.col,
                        end_row,
                        end_col,
                    })?
            }
            Op::Merge { sheet, .. }
            | Op::Unmerge { sheet, .. }
            | Op::MergeAndCenter { sheet, .. }
            | Op::InsertCopiedCells { sheet, .. }
            | Op::InsertCells { sheet, .. }
            | Op::DeleteCells { sheet, .. }
            | Op::PasteValidations { sheet, .. }
            | Op::AddTable { sheet, .. }
            | Op::AddStyledTable { sheet, .. }
            | Op::SetCheckboxes { sheet, .. }
            | Op::SetFilter { sheet, .. }
            | Op::RemoveDuplicates { sheet, .. }
            | Op::SetDataValidation { sheet, .. }
            | Op::SplitTextToColumns { sheet, .. }
            | Op::FlashFill { sheet, .. }
            | Op::SetSheetSize { sheet, .. }
            | Op::GroupLines { sheet, .. }
            | Op::UngroupLines { sheet, .. }
            | Op::AddOutlineGroup { sheet, .. }
            | Op::ClearOutline { sheet, .. }
            | Op::AutoOutline { sheet, .. }
            | Op::SetOutlineLevel { sheet, .. }
            | Op::RemoveOutlineGroup { sheet, .. }
            | Op::SetOutlineCollapsed { sheet, .. } => sheet != id,
            Op::AddSheet { .. }
            | Op::RenameSheet { .. }
            | Op::RemoveSheet { .. }
            | Op::MoveSheet { .. }
            | Op::DuplicateSheet { .. }
            | Op::HideSheet { .. }
            | Op::ShowSheet { .. }
            | Op::SetSheetColor { .. }
            | Op::PasteSheet { .. }
            | Op::ProtectWorkbook { .. }
            | Op::SetCalculationMode { .. }
            | Op::CalculateSheet { .. }
            | Op::CalculateWorkbook
            | Op::SetDefinedName { .. }
            | Op::RemoveDefinedName { .. }
            | Op::SetDataLink { .. }
            | Op::RemoveDataLink { .. }
            | Op::SetWorksheetView { .. }
            | Op::Freeze { .. }
            | Op::SetPageSetup { .. }
            | Op::SetSheetRightToLeft { .. }
            | Op::SetPrintAreas { .. }
            | Op::AddPrintArea { .. }
            | Op::SetPageBreak { .. }
            | Op::ResetPageBreaks { .. }
            | Op::SetPrintTitles { .. }
            | Op::SetHeaderFooter { .. } => true,
        })
    }
}
