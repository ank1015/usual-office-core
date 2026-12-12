//! A workbook: its sheets, their order and their contents.

use serde::{Deserialize, Serialize};

use crate::cell::check_input_length;
use crate::format::normalize_color;
use crate::formula::{Clock, Formulas, Place, moved_input};
use crate::layout::AxisEdit;
use crate::numfmt::Filled;
use crate::sheet::Sheet;
use crate::structure::{Move, Shift};
use crate::style_table::StyleTable;
use crate::{
    BorderLines, BorderRegion, BorderRegions, CellFormat, CellRef, Change, DeleteShift, Error,
    FormatPatch, FormatRegion, FormattedCell, InsertShift, MAX_COLS, MAX_INPUT_LEN, MAX_ROWS,
    NumberFormat, NumberFormatKind, Op, Range, SheetLayout, Value, numfmt,
};

/// The spreadsheet engine: every grid of a workbook, with one dependency graph for the
/// formulas between them. It always has at least one visible sheet.
#[derive(Debug, Clone)]
#[allow(clippy::struct_field_names)] // `sheets.sheets`: the engine and its grids.
pub struct Sheets {
    pub(crate) sheets: Vec<Sheet>,
    pub(crate) styles: StyleTable,
    pub(crate) formulas: Formulas,
    pub(crate) xlsx_default_font: Option<crate::CellFormat>,
    /// The twelve colours of an imported Excel workbook's theme, when it has one.
    pub(crate) theme: Option<Vec<String>>,
    pub(crate) structure_protected: bool,
    pub(crate) structure_password: Option<crate::PasswordHash>,
    /// The access of whoever applies the changes (CHANGE-SAME-003), never saved.
    pub(crate) access: crate::Access,
    /// The bytes it was given, by asset ID: beside the content, which names them
    /// (CHANGE-ASSET-001). Not part of what it holds: two copies with the same content are
    /// equal whichever bytes each was given.
    pub(crate) assets: usual_base::Assets,
    /// Chunk keys belonging to removed sheets, drained on the next `checkpoint_dirty`.
    pub(crate) deleted_chunks: std::collections::BTreeSet<String>,
    /// Whether the workbook has unsaved manifest/metadata mutations since the last `checkpoint_dirty`.
    pub(crate) manifest_dirty: bool,
}

impl PartialEq for Sheets {
    fn eq(&self, other: &Self) -> bool {
        self.sheets.len() == other.sheets.len()
            && self
                .sheets
                .iter()
                .zip(&other.sheets)
                .all(|(a, b)| a.eq_with_styles(b, &self.styles, &other.styles))
            && self.formulas == other.formulas
            && self.xlsx_default_font == other.xlsx_default_font
            && self.theme == other.theme
            && self.structure_protected == other.structure_protected
            && self.structure_password == other.structure_password
            && self.access == other.access
            && self.assets == other.assets
    }
}

/// A sheet, as it is listed.
#[allow(clippy::struct_excessive_bools)]
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase")]
pub struct SheetInfo {
    pub id: String,
    pub name: String,
    #[cfg_attr(feature = "tsify", tsify(type = "string | null"))]
    pub color: Option<String>,
    pub hidden: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub protection: Option<crate::Protection>,
    #[serde(default)]
    pub has_validations: bool,
    #[serde(default)]
    pub has_tables: bool,
    #[serde(default)]
    pub has_conditional_rules: bool,
    #[serde(default)]
    pub has_spills: bool,
}

/// A cell with an input: what was typed, and what it stands for.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
pub struct CellView {
    pub row: u32,
    pub col: u32,
    /// The input as the formula bar shows it: as typed, but a number in a cell of percent, date
    /// or time as Sheets shows it there (`12%`, `1/2/2027`, `3:59:00 PM`).
    pub input: String,
    pub value: Value,
    /// The value as the cell shows it, by its number format.
    pub display: String,
    /// Present for numbers shown with a format other than General, including inherited formats.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    #[serde(rename = "formattedNumber")]
    pub formatted_number: Option<bool>,
    /// The colour the number format gives the value (`[Red]`), as `#rrggbb`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub color: Option<String>,
    /// The number format's fill (`*x`, as accounting has between `$` and the amount): the
    /// display split where its character is repeated to fill the cell's width.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub fill: Option<Filled>,
}

/// The first sheet of a new workbook.
const FIRST_SHEET_ID: &str = "sheet-1";
const FIRST_SHEET_NAME: &str = "Sheet1";
const MAX_SHEET_ID_LEN: usize = 64;
/// A change's ID, as CHANGE-ENV-001 has it.
const MAX_CHANGE_ID_LEN: usize = 64;
/// Excel's limit, so that every workbook can be saved as one.
const MAX_SHEET_NAME_LEN: usize = 31;

impl Default for Sheets {
    fn default() -> Self {
        Self::new()
    }
}

impl Sheets {
    /// A new workbook, with one empty sheet.
    pub fn new() -> Self {
        Self {
            sheets: vec![Sheet::new(FIRST_SHEET_ID.into(), FIRST_SHEET_NAME.into())],
            styles: StyleTable::default(),
            formulas: Formulas::default(),
            xlsx_default_font: None,
            theme: None,
            structure_protected: false,
            structure_password: None,
            access: crate::Access::default(),
            assets: usual_base::Assets::default(),
            deleted_chunks: std::collections::BTreeSet::new(),
            manifest_dirty: true,
        }
    }

    pub(crate) fn without_sheets() -> Self {
        Self {
            sheets: Vec::new(),
            styles: StyleTable::default(),
            formulas: Formulas::default(),
            xlsx_default_font: None,
            theme: None,
            structure_protected: false,
            structure_password: None,
            access: crate::Access::default(),
            assets: usual_base::Assets::default(),
            deleted_chunks: std::collections::BTreeSet::new(),
            manifest_dirty: true,
        }
    }

    pub(crate) fn record_deleted_sheet_chunks(&mut self, sheet: &Sheet) {
        self.deleted_chunks.insert(format!("s:{}:pool", sheet.id));
        for &bid in sheet.cells.blocks().keys() {
            self.deleted_chunks
                .insert(format!("s:{}:b:{bid}", sheet.id));
        }
    }

    /// The colours of the workbook's theme, as Excel orders them: light 1, dark 1, light 2,
    /// dark 2, accents 1 to 6, hyperlink and followed hyperlink. None for the default theme.
    pub fn theme(&self) -> Option<&[String]> {
        self.theme.as_deref()
    }

    /// Applies an operation. Refused, it changes nothing.
    ///
    /// Applied so, without a change's ID, it moves the random numbers on for this copy alone:
    /// apply changes another copy must agree with by [`Sheets::apply_change`].
    ///
    /// # Errors
    ///
    /// Why the operation was refused.
    pub fn apply(&mut self, op: Op) -> Result<(), Error> {
        self.unnamed(|book| book.apply_checked(op))
    }

    /// Applies an operation, as [`Sheets::apply`] does, as part of what is being applied: a
    /// file read, or an operation made of others. The random numbers start where they did.
    pub(crate) fn apply_checked(&mut self, op: Op) -> Result<(), Error> {
        #[cfg(feature = "verify-reverse")]
        if crate::verify::wanted(self) {
            return crate::verify::apply(self, op);
        }
        self.check_permission(&op)?;
        self.apply_op(op)?;
        Ok(())
    }

    /// Applies an operation, as [`Sheets::apply`] does: what everything inside the engine
    /// calls.
    pub(crate) fn apply_op(&mut self, op: Op) -> Result<(), Error> {
        let layout_changed = matches!(
            op,
            Op::HideRows { .. }
                | Op::ShowRows { .. }
                | Op::AddOutlineGroup { .. }
                | Op::RemoveOutlineGroup { .. }
                | Op::SetOutlineCollapsed { .. }
                | Op::ClearOutline { .. }
                | Op::SetOutlineLevel { .. }
        );
        let pivot_changed = matches!(
            op,
            Op::SetPivotTable { .. }
                | Op::RemovePivotTable { .. }
                | Op::SetSlicer { .. }
                | Op::RemoveSlicer { .. }
        );
        self.apply_edit(op)?;
        self.manifest_dirty = true;
        if pivot_changed {
            self.formulas.tables_changed(&self.sheets);
        }
        self.refresh_subtotal_visibility(layout_changed);
        Ok(())
    }

    pub(crate) fn refresh_subtotal_visibility(&mut self, layout_changed: bool) {
        // Manual calculation still evaluates a newly entered formula immediately, including
        // the first subtotal entered after applying a filter.
        if self.formulas.has_subtotals() || self.formulas.mode == crate::CalculationMode::Manual {
            let filtered = self.filter_visibility();
            self.formulas
                .update_visibility(&self.sheets, filtered, layout_changed);
        }
    }

    pub(crate) fn filter_visibility(&self) -> Vec<Vec<u32>> {
        (0..self.sheets.len())
            .map(|i| self.filtered_rows_at(i))
            .collect()
    }

    fn set_format_tracked(
        &mut self,
        sheet: &str,
        range: Range,
        format: FormatPatch,
    ) -> Result<(), Error> {
        let index = self.sheet_index(sheet)?;
        let changes_number_format = !matches!(format.number_format, Change::Keep);
        self.sheets[index].set_format(&mut self.styles, range, format)?;
        if changes_number_format {
            self.formulas.note_format_change(index, range);
        }
        Ok(())
    }

    fn clear_format_tracked(&mut self, sheet: &str, range: Range) -> Result<(), Error> {
        let index = self.sheet_index(sheet)?;
        let protected = self.guarded(&self.sheets[index]);
        self.sheets[index].clear_format(&mut self.styles, range, protected)?;
        self.formulas.note_format_change(index, range);
        Ok(())
    }

    fn apply_edit(&mut self, op: Op) -> Result<(), Error> {
        match op {
            Op::SetCell {
                sheet,
                row,
                col,
                input,
            } => self.edit_with_validation(&sheet, row, col, input),
            Op::ClearCells { sheet, ranges } => {
                self.prune_cells(&sheet, &ranges, |s, _| s.clear_cells(&ranges))
            }
            Op::SetFormat {
                sheet,
                range,
                format,
            } => self.set_format_tracked(&sheet, range, *format),
            Op::ClearFormat { sheet, range } => self.clear_format_tracked(&sheet, range),
            Op::SetBorders {
                sheet,
                range,
                borders,
            } => self.sheet_mut(&sheet)?.set_borders(range, *borders),
            Op::Merge { sheet, range, how } => self.merge_cells(&sheet, range, how),
            Op::Unmerge { sheet, range } => {
                let index = self.sheet_index(&sheet)?;
                self.sheets[index].unmerge(range)?;
                self.formulas.merges_changed(&self.sheets, index, range);
                Ok(())
            }
            Op::SetColumnWidth {
                sheet,
                start,
                end,
                width,
                automatic,
            } => {
                let edit = if automatic == Some(true) {
                    AxisEdit::Grow(width)
                } else {
                    AxisEdit::Resize(width)
                };
                self.sheet_mut(&sheet)?
                    .columns
                    .edit(start, end, MAX_COLS, edit)
            }
            Op::SetRowHeight {
                sheet,
                start,
                end,
                height,
            } => self
                .sheet_mut(&sheet)?
                .rows
                .edit(start, end, MAX_ROWS, AxisEdit::Resize(height)),
            Op::HideColumns { sheet, start, end } => {
                self.sheet_mut(&sheet)?
                    .columns
                    .edit(start, end, MAX_COLS, AxisEdit::Hide)
            }
            Op::ShowColumns { sheet, start, end } => {
                self.sheet_mut(&sheet)?
                    .columns
                    .edit(start, end, MAX_COLS, AxisEdit::Show)
            }
            Op::HideRows { sheet, start, end } => {
                self.sheet_mut(&sheet)?
                    .rows
                    .edit(start, end, MAX_ROWS, AxisEdit::Hide)
            }
            Op::ShowRows { sheet, start, end } => {
                self.sheet_mut(&sheet)?
                    .rows
                    .edit(start, end, MAX_ROWS, AxisEdit::Show)
            }
            Op::SetWorksheetView { sheet, view } => {
                view.check()?;
                self.sheet_mut(&sheet)?.view = view;
                Ok(())
            }
            Op::Freeze {
                sheet,
                rows,
                columns,
            } => self.sheet_mut(&sheet)?.freeze(rows, columns),
            Op::SetSheetSize {
                sheet,
                rows,
                columns,
            } => {
                self.sheet(&sheet)?;
                Sheet::resize(rows, columns)
            }
            op => self.apply_tab(op),
        }
    }

    /// The operations on tabs themselves: adding, naming, colouring, hiding, moving, copying
    /// and removing them.
    fn apply_tab(&mut self, op: Op) -> Result<(), Error> {
        match op {
            Op::SetSheetProtection { sheet, protection } => {
                self.set_sheet_protection(&sheet, *protection)
            }
            Op::ProtectWorkbook { enabled } => {
                self.set_structure_protection(enabled);
                Ok(())
            }
            Op::AddSheet { id, name } => self.add_sheet(id, name),
            Op::RenameSheet { sheet, name } => self.rename_sheet(&sheet, name),
            Op::RemoveSheet { sheet } => self.remove_sheet(&sheet),
            Op::SetSheetColor { sheet, mut color } => {
                if let Some(color) = &mut color {
                    normalize_color(color)?;
                }
                self.sheet_mut(&sheet)?.color = color;
                Ok(())
            }
            Op::HideSheet { sheet } => {
                let index = self.sheet_index(&sheet)?;
                self.check_visible_remains(index)?;
                self.sheets[index].hidden = true;
                Ok(())
            }
            Op::ShowSheet { sheet } => {
                self.sheet_mut(&sheet)?.hidden = false;
                Ok(())
            }
            Op::MoveSheet { sheet, to } => self.move_sheet(&sheet, to as usize),
            Op::DuplicateSheet { sheet, id } => self.duplicate_sheet(&sheet, id),
            op => self.apply_structural(op),
        }
    }

    /// Inserting and deleting rows, columns and cells; then the operations on objects.
    fn apply_structural(&mut self, op: Op) -> Result<(), Error> {
        match op {
            Op::InsertRows { sheet, at, count } => self.insert_lines(&sheet, false, at, count),
            Op::InsertColumns { sheet, at, count } => self.insert_lines(&sheet, true, at, count),
            Op::DeleteRows { sheet, start, end } => self.delete_lines(&sheet, false, start, end),
            Op::DeleteColumns { sheet, start, end } => self.delete_lines(&sheet, true, start, end),
            Op::InsertCells {
                sheet,
                range,
                shift,
            } => self.shift_cells(&sheet, range, shift == InsertShift::Right, true),
            Op::DeleteCells {
                sheet,
                range,
                shift,
            } => self.shift_cells(&sheet, range, shift == DeleteShift::Left, false),
            Op::MoveRange {
                source_sheet,
                sources,
                sheet,
                at,
                insert,
            } => self.move_range(&source_sheet, &sources, &sheet, at, insert),
            Op::Restore(restore) => self.restore(*restore),
            Op::ReplaceWorkbook { file } => self.replace_with(&file),
            op => self.apply_home(op),
        }
    }

    fn insert_lines(&mut self, id: &str, columns: bool, at: u32, count: u32) -> Result<(), Error> {
        self.sheet(id)?;
        let limit = if columns { MAX_COLS } else { MAX_ROWS };
        if count == 0 || at >= limit || count > limit - at {
            return Err(Error::Bounds(
                "insert at least one row or column, on the sheet, and no more than it has after it",
            ));
        }
        self.restructure(
            id,
            Move {
                columns,
                shift: Shift::Insert { at, count },
                band: None,
            },
        )
    }

    fn delete_lines(&mut self, id: &str, columns: bool, start: u32, end: u32) -> Result<(), Error> {
        let sheet = self.sheet(id)?;
        let have = if columns {
            sheet.columns.count
        } else {
            sheet.rows.count
        };
        if start > end || end >= have {
            return Err(Error::Bounds(
                "the rows or columns to delete must be on the sheet, the first before the last",
            ));
        }
        self.restructure(
            id,
            Move {
                columns,
                shift: Shift::Delete { start, end },
                band: None,
            },
        )
    }

    /// Inserts (or deletes) the cells of a range, the others moving down or up (with `columns`,
    /// right or left).
    pub(crate) fn shift_cells(
        &mut self,
        id: &str,
        range: Range,
        columns: bool,
        insert: bool,
    ) -> Result<(), Error> {
        range.check()?;
        if !self.sheet(id)?.bounds().contains(range) {
            return Err(Error::Bounds("the cells must be on the sheet"));
        }
        let (start, end, band) = if columns {
            (
                range.start_col,
                range.end_col,
                (range.start_row, range.end_row),
            )
        } else {
            (
                range.start_row,
                range.end_row,
                (range.start_col, range.end_col),
            )
        };
        let shift = if insert {
            Shift::Insert {
                at: start,
                count: end - start + 1,
            }
        } else {
            Shift::Delete { start, end }
        };
        self.restructure(
            id,
            Move {
                columns,
                shift,
                band: Some(band),
            },
        )
    }

    /// Moves a sheet's contents, and rewrites the references to it in every sheet's formulas.
    fn restructure(&mut self, id: &str, change: Move) -> Result<(), Error> {
        let index = self.sheet_index(id)?;
        let name = self.sheets[index].name.to_lowercase();
        let mut changes = Vec::new();
        for (sheet, data) in self.sheets.iter().enumerate() {
            for (at, input) in data.cells.formulas_iter() {
                let refers = |named: Option<&str>| named.map_or(sheet == index, |n| n == name);
                if let Some(rewritten) = moved_input(input, change, refers) {
                    let len = rewritten.chars().count();
                    if len > MAX_INPUT_LEN {
                        return Err(Error::InputTooLong { len });
                    }
                    changes.push((sheet, at, rewritten));
                }
            }
        }
        let rule_changes = self.rule_formulas_after_move(index, &name, change)?;
        let names = self.names_after_move(id, &name, change)?;
        let validation = self.validations_after_move(index, change)?;
        // Each checks its own refusals before it changes anything.
        let source_tables = self.sheets[index]
            .objects
            .tables
            .iter()
            .map(|table| (table.id.clone(), table.range))
            .collect::<Vec<_>>();
        let objects = self.sheets[index].objects.moved(change)?;
        self.sheets[index].restructure(change)?;
        self.objects_restructured(index, objects, change);
        self.move_pivot_sources(id, change, &source_tables);
        self.update_name_references(names);
        self.restore_moved_validations(validation);
        self.set_rule_formulas(rule_changes);
        for (sheet, at, input) in changes {
            let at = if sheet == index {
                match change.cell(at) {
                    Some(at) => at,
                    None => continue,
                }
            } else {
                at
            };
            self.sheets[sheet].cells.insert(at, &input);
        }
        self.formulas.sheets_changed(&self.sheets);
        Ok(())
    }

    pub(crate) fn set_cell(
        &mut self,
        id: &str,
        row: u32,
        col: u32,
        input: String,
    ) -> Result<(), Error> {
        let at = CellRef::new(row, col)?;
        check_input_length(&input)?;
        let sheet = self.sheet_index(id)?;
        // Typed as a person types it: `$5` is the number 5, and the cell becomes currency.
        let current = self.sheets[sheet]
            .formats
            .get(at)
            .map(|&id| self.styles.get(id));
        let (input, number_format) = numfmt::entry(
            input,
            current.and_then(|f| f.number_format.as_ref()),
            self.formulas.this_year(),
        );
        let input = self.stored_formula(input);
        check_input_length(&input)?;
        let headers = self.header_names_at(sheet, at);
        let input = self.unique_header_input(sheet, at, input);
        check_input_length(&input)?;
        self.sheets[sheet].set_cell(at, &input)?;
        if let Some(number_format) = number_format {
            let patch = FormatPatch {
                number_format: Change::Set(number_format),
                ..FormatPatch::default()
            };
            let cell = Range {
                start_row: row,
                start_col: col,
                end_row: row,
                end_col: col,
            };
            self.sheets[sheet].set_format(&mut self.styles, cell, patch)?;
            self.formulas.note_format_change(sheet, cell);
        }
        self.formulas.edit(&self.sheets, Place { sheet, at });
        // A header cell names its table's column: formulas follow a new name.
        if !headers.is_empty() {
            self.follow_header_names(sheet, headers);
        }
        Ok(())
    }

    /// Removing a batch of inputs invalidates only formulas inside `ranges` and their dependents
    /// (instead of rebuilding every formula in the workbook).
    pub(crate) fn prune_cells(
        &mut self,
        id: &str,
        ranges: &[Range],
        edit: impl FnOnce(&mut Sheet, &mut StyleTable) -> Result<(), Error>,
    ) -> Result<(), Error> {
        let index = self.sheet_index(id)?;
        let before = self.sheets[index].cells.len();
        let mut formula_places = Vec::new();
        for &range in ranges {
            if range.start_row <= range.end_row && range.start_col <= range.end_col {
                for (at, _) in self.sheets[index].cells.formulas_in_range(range) {
                    formula_places.push(Place { sheet: index, at });
                }
            }
        }
        edit(&mut self.sheets[index], &mut self.styles)?;
        if before != self.sheets[index].cells.len() || !formula_places.is_empty() {
            usual_base::sort::sort(&mut formula_places);
            formula_places.dedup();
            let areas: Vec<crate::formula::Area> = ranges
                .iter()
                .filter(|r| r.start_row <= r.end_row && r.start_col <= r.end_col)
                .map(|r| crate::formula::Area {
                    sheet: index,
                    first: CellRef {
                        row: r.start_row,
                        col: r.start_col,
                    },
                    last: CellRef {
                        row: r.end_row,
                        col: r.end_col,
                    },
                })
                .collect();
            self.formulas
                .batch_edit(&self.sheets, &formula_places, &areas);
        }
        Ok(())
    }

    pub(crate) fn add_sheet(&mut self, id: String, name: String) -> Result<(), Error> {
        self.check_new_id(&id)?;
        self.check_sheet_name(&name, None)?;
        self.sheets.push(Sheet::new(id, name));
        self.formulas.sheets_changed(&self.sheets);
        Ok(())
    }

    fn rename_sheet(&mut self, id: &str, name: String) -> Result<(), Error> {
        let index = self.sheet_index(id)?;
        self.check_sheet_name(&name, Some(index))?;
        if self.sheets[index].name != name {
            let changes =
                self.formulas
                    .renamed_inputs(&self.sheets, &self.sheets[index].name, &name)?;
            let names = self.names_after_sheet_rename(&self.sheets[index].name, &name)?;
            let validation = self.validations_after_rename(&self.sheets[index].name, &name)?;
            let old = &self.sheets[index].name;
            let rename = |formula: &str| {
                crate::formula::renamed_qualifiers(formula, &self.sheets, old, &name)
            };
            let rules = self.rule_formulas_rewritten(|_, formula| rename(formula))?;
            let filters = self.filter_formulas_rewritten(|_, formula| rename(formula))?;
            for (place, input) in changes {
                self.sheets[place.sheet].cells.insert(place.at, &input);
            }
            self.set_rule_formulas(rules);
            self.set_filter_formulas(filters);
            self.sheets[index].name = name;
            self.update_name_references(names);
            self.restore_moved_validations(validation);
            self.formulas.sheets_changed(&self.sheets);
        }
        Ok(())
    }

    fn remove_sheet(&mut self, id: &str) -> Result<(), Error> {
        let index = self.sheet_index(id)?;
        self.check_visible_remains(index)?;
        let validation = self.validations_after_removal(index)?;
        self.access.forget(id);
        let removed = self.sheets.remove(index);
        self.record_deleted_sheet_chunks(&removed);
        self.update_names_for_removed_sheet(id, &removed.name);
        self.restore_moved_validations(validation);
        self.disconnect_pivots(
            &removed
                .objects
                .insert
                .pivots
                .into_iter()
                .map(|pivot| pivot.id)
                .collect::<Vec<_>>(),
        );
        self.refresh_pivot_sources();
        self.forget_chart_ranges(id);
        self.formulas.sheets_changed(&self.sheets);
        Ok(())
    }

    fn check_visible_remains(&self, index: usize) -> Result<(), Error> {
        if !self.sheets[index].hidden
            && !self
                .sheets
                .iter()
                .enumerate()
                .any(|(i, s)| i != index && !s.hidden)
        {
            return Err(Error::LastVisibleSheet);
        }
        Ok(())
    }

    fn move_sheet(&mut self, id: &str, to: usize) -> Result<(), Error> {
        let index = self.sheet_index(id)?;
        if to >= self.sheets.len() {
            return Err(Error::Bounds(
                "the destination is outside the workbook's sheet order",
            ));
        }
        let sheet = self.sheets.remove(index);
        self.sheets.insert(to, sheet);
        self.formulas.sheets_changed(&self.sheets);
        Ok(())
    }

    fn duplicate_sheet(&mut self, source: &str, id: String) -> Result<(), Error> {
        let index = self.sheet_index(source)?;
        self.check_new_id(&id)?;
        let name = self.copy_name(&self.sheets[index].name);
        let mut copy = self.sheets[index].clone();
        // Links, comments, the filter, tables and charts are copied, with derived IDs.
        copy.objects = self.duplicated_objects(&self.sheets[index], &id)?;
        let names = self.duplicated_names(source, &id)?;
        copy.rebind_validation_source(source, &id);
        copy.id = id;
        copy.name = name;
        copy.hidden = false;
        copy.cells.mark_all_dirty();
        self.sheets.insert(index + 1, copy);
        let copies_names = !names.is_empty();
        self.add_duplicated_names(names);
        if copies_names {
            self.formulas.rebuild(&self.sheets);
        } else {
            self.formulas.sheets_changed(&self.sheets);
        }
        Ok(())
    }

    pub(crate) fn copy_name(&self, source: &str) -> String {
        const PREFIX: &str = "Copy of ";
        let mut n = 1_usize;
        loop {
            let suffix = if n == 1 {
                String::new()
            } else {
                format!(" {n}")
            };
            let max = MAX_SHEET_NAME_LEN - PREFIX.len() - suffix.len();
            let cut: String = source.chars().take(max).collect();
            let name = format!("{PREFIX}{}{suffix}", cut.trim_end_matches('\''));
            if !self.name_taken(&name, None) {
                return name;
            }
            n += 1;
        }
    }

    /// The sheets, in order.
    pub fn sheets(&self) -> Vec<SheetInfo> {
        self.sheets
            .iter()
            .enumerate()
            .map(|(index, s)| SheetInfo {
                id: s.id.clone(),
                name: s.name.clone(),
                color: s.color.clone(),
                hidden: s.hidden,
                protection: (!s.protection.is_default()).then(|| s.protection.clone()),
                has_validations: !s.validation.is_empty(),
                has_tables: !s.objects.tables.is_empty(),
                has_conditional_rules: !s.objects.conditional_rules.is_empty(),
                has_spills: self.formulas.has_spills_on(index),
            })
            .collect()
    }

    /// The cells of a sheet that have an input, in row and then column order, and those that
    /// show a value an array formula spilled into them (with an empty input).
    ///
    /// # Errors
    ///
    /// [`Error::UnknownSheet`] when no sheet has the ID.
    pub fn cells(&self, sheet: &str) -> Result<Vec<CellView>, Error> {
        let sheet = self.sheet_index(sheet)?;
        let data = &self.sheets[sheet];
        let mut buf = [0u8; 32];
        let mut cells: Vec<CellView> = data
            .cells
            .iter()
            .map(|(at, val)| {
                let place = Place { sheet, at };
                let value = if val.is_formula() {
                    self.formulas.formula_value(place)
                } else {
                    data.cells.value_of(val)
                };
                let input = data.cells.format_val(val, &mut buf);
                self.shown(place, input, value)
            })
            .collect();
        let spilled = self.formulas.spilled_cells(sheet);
        if !spilled.is_empty() {
            cells.extend(
                spilled
                    .into_iter()
                    .map(|(at, value)| self.shown(Place { sheet, at }, "", value)),
            );
            usual_base::sort::sort_by_key(&mut cells, |cell| (cell.row, cell.col));
        }
        Ok(cells)
    }

    /// One cell, or `None` when it is empty: no input and no spilled value.
    ///
    /// # Errors
    ///
    /// [`Error::UnknownSheet`] when no sheet has the ID, [`Error::OutOfBounds`] when the cell is
    /// outside the engine limits.
    pub fn cell(&self, sheet: &str, row: u32, col: u32) -> Result<Option<CellView>, Error> {
        let at = CellRef::new(row, col)?;
        let sheet = self.sheet_index(sheet)?;
        let place = Place { sheet, at };
        let data = &self.sheets[sheet];
        Ok(match data.cells.get_val(at) {
            Some(val) => {
                let value = if val.is_formula() {
                    self.formulas.formula_value(place)
                } else {
                    data.cells.value_of(val)
                };
                let mut buf = [0u8; 32];
                let input = data.cells.format_val(val, &mut buf);
                Some(self.shown(place, input, value))
            }
            None => self
                .formulas
                .spilled(place)
                .map(|value| self.shown(place, "", value)),
        })
    }

    /// Applies an operation at a time: as [`Sheets::apply`], the formulas it works out seeing
    /// this time in `TODAY` and `NOW`, and a date typed without a year taking its year.
    /// Refused, it changes nothing, the clock included.
    ///
    /// # Errors
    ///
    /// Why the operation was refused.
    pub fn apply_at(&mut self, op: Op, clock: Clock) -> Result<(), Error> {
        self.at_clock(clock, |book| book.apply(op))
    }

    /// Applies a change: its operations as one, all or none, at the change's time, with random
    /// numbers starting from its ID (`id`, 1 to 64 characters), which the workbook keeps and
    /// saves as the latest change applied. What it leaves, values included, depends on the
    /// workbook, the operations, `clock` and `id` alone, so every copy that applies the same
    /// changes in the same order ends the same (CHANGE-SAME-001, CHANGE-SAME-002). Gives back
    /// the operations that reverse it and what it changed. Refused, it changes nothing.
    ///
    /// # Errors
    ///
    /// Why the change was refused: an operation, the clock or the ID.
    pub fn apply_change(
        &mut self,
        ops: Vec<Op>,
        clock: Clock,
        id: &str,
    ) -> Result<crate::Applied, Error> {
        self.in_change(clock, id, |book| book.apply_joined(ops))
    }

    /// Applies an accepted change without computing reverse operations or change summaries.
    ///
    /// Preserves exact permission, clock, random-seed, and rollback semantics while avoiding
    /// snapshot/diff overhead during log replay.
    ///
    /// # Errors
    ///
    /// Why the change was refused: an operation, the clock, or the ID.
    pub fn apply_change_no_reverse(
        &mut self,
        ops: Vec<Op>,
        clock: Clock,
        id: &str,
    ) -> Result<(), Error> {
        self.in_change(clock, id, |book| match <[Op; 1]>::try_from(ops) {
            Ok([op]) => {
                book.check_permission(&op)?;
                book.apply_op(op)
            }
            Err(ops) if ops.is_empty() => Ok(()),
            Err(ops) => book.apply_joined(ops).map(|_| ()),
        })
    }

    /// Applies a change, as [`Sheets::apply_change`] does, and summarizes it, as
    /// [`Sheets::apply_ops_summarized`] does.
    ///
    /// # Errors
    ///
    /// Why the change was refused: an operation, the clock or the ID.
    #[cfg(feature = "views")]
    pub fn apply_change_summarized(
        &mut self,
        ops: Vec<Op>,
        undo: bool,
        clock: Clock,
        id: &str,
    ) -> Result<crate::Summarized, Error> {
        self.in_change(clock, id, |book| book.summarized(ops, undo))
    }

    /// The ID of the latest change applied ([`Sheets::apply_change`]), which random numbers
    /// start from. `None` for a workbook no change was applied to.
    pub fn last_change(&self) -> Option<&str> {
        self.formulas.last_change()
    }

    /// Puts back the latest change a refused change found, so random numbers start where they
    /// did (CHANGE-ENV-002), and works the volatile formulas out again from it.
    pub fn set_last_change(&mut self, id: Option<&str>) {
        self.formulas.set_last_change(id.map(str::to_owned));
        self.formulas.recalculate_volatile(&self.sheets);
    }

    fn in_change<T>(
        &mut self,
        clock: Clock,
        id: &str,
        apply: impl FnOnce(&mut Self) -> Result<T, Error>,
    ) -> Result<T, Error> {
        check_clock(clock)?;
        if id.is_empty() || id.chars().count() > MAX_CHANGE_ID_LEN {
            return Err(Error::InvalidData(
                "A change's ID is 1 to 64 characters long.",
            ));
        }
        // Starting the change works the volatile formulas out again, and the subtotals a filter
        // by date hides rows from: put them back if it is refused (without cloning all ASTs/deps).
        let before = if self.formulas.has_volatile() || self.formulas.has_subtotals() {
            Ok(self.formulas.snapshot_cache(false))
        } else {
            Err((self.formulas.clock(), self.formulas.random_start()))
        };
        self.formulas
            .begin_change(&self.sheets, clock, id.to_owned());
        self.refresh_subtotal_visibility(false);
        let result = apply(self);
        if result.is_err() {
            match before {
                Ok(snapshot) => self.formulas.restore_cache(snapshot),
                Err((clock, random)) => {
                    self.formulas.keep_clock(clock);
                    self.formulas.set_random_start(random);
                }
            }
        }
        result
    }

    /// Applies what has no change ID: random numbers move on for this copy alone, as on every
    /// edit, and back again when it is refused.
    pub(crate) fn unnamed<T>(
        &mut self,
        apply: impl FnOnce(&mut Self) -> Result<T, Error>,
    ) -> Result<T, Error> {
        let before = self.formulas.random_start();
        self.formulas.unnamed_edit();
        let result = apply(self);
        if result.is_err() {
            self.formulas.set_random_start(before);
        }
        result
    }

    /// Applies an atomic batch at the supplied formula clock.
    ///
    /// # Errors
    /// Returns the reason the batch was refused.
    pub fn apply_ops_at(&mut self, ops: Vec<Op>, clock: Clock) -> Result<crate::Applied, Error> {
        self.at_clock(clock, |book| book.apply_ops_with_reverse(ops))
    }

    /// Applies and summarizes one local history entry at the supplied formula clock.
    ///
    /// # Errors
    /// Returns the reason the batch was refused.
    #[cfg(feature = "views")]
    pub fn apply_ops_summarized_at(
        &mut self,
        ops: Vec<Op>,
        undo: bool,
        clock: Clock,
    ) -> Result<crate::Summarized, Error> {
        self.at_clock(clock, |book| book.apply_ops_summarized(ops, undo))
    }

    fn at_clock<T>(
        &mut self,
        clock: Clock,
        apply: impl FnOnce(&mut Self) -> Result<T, Error>,
    ) -> Result<T, Error> {
        check_clock(clock)?;
        let before = self.formulas.clock();
        self.formulas.keep_clock(Some(clock));
        let result = apply(self);
        if result.is_err() {
            self.formulas.keep_clock(before);
        }
        result
    }

    /// Sets the date and time that `TODAY` and `NOW` see, and works out again the formulas that
    /// use the time or random numbers. The engine has no clock: the app gives it the time.
    /// This changes what this copy shows, not the workbook or its file, so it is not an
    /// operation; random numbers stay as the latest change started them (CHANGE-SAME-001).
    pub fn set_clock(&mut self, clock: Clock) {
        self.formulas.set_clock(&self.sheets, clock);
        self.refresh_subtotal_visibility(false);
    }

    /// Moves the clock on, as the app does every minute while a workbook is open: when the date
    /// has changed, the formulas that use `TODAY`, `NOW` and random numbers are worked out
    /// again, as Sheets does when a day begins. Otherwise nothing is worked out, so that it is
    /// cheap. Says whether the date changed, and so what the workbook shows may have (the
    /// filters by date relative to today, too). As [`Sheets::set_clock`], it changes only
    /// what this copy shows: never the file, and never the random numbers.
    pub fn tick(&mut self, clock: Clock) -> bool {
        let changed = self.formulas.tick(&self.sheets, clock);
        if changed {
            self.refresh_subtotal_visibility(false);
        }
        changed
    }

    pub(crate) fn view(&self, place: Place, input: &str) -> CellView {
        self.shown(place, input, self.formulas.value(place, input))
    }

    /// A cell's input and value as the cell and the formula bar show them.
    pub(crate) fn shown(&self, place: Place, input: &str, value: Value) -> CellView {
        let cell_format = self.sheets[place.sheet]
            .formats
            .get(place.at)
            .map(|&id| self.styles.get(id));
        let number_format = cell_format.and_then(|f| f.number_format.as_ref());
        // A formula's number takes a format from what it uses when its cell has none, as in
        // Sheets.
        let inherited = match (&value, number_format) {
            (
                Value::Number(_),
                None
                | Some(NumberFormat {
                    kind: NumberFormatKind::Automatic,
                    ..
                }),
            ) if input.starts_with('=') => {
                self.formulas
                    .inherited_format(&self.sheets, &self.styles, place)
            }
            _ => None,
        };
        let effective = inherited.as_ref().or(number_format);
        let formatted_number = matches!(value, Value::Number(_))
            && effective.is_some_and(|f| f.kind != NumberFormatKind::Automatic);
        let shown = numfmt::display(&value, effective);
        CellView {
            row: place.at.row,
            col: place.at.col,
            input: if input.starts_with('=')
                && self.guarded(&self.sheets[place.sheet])
                && cell_format.is_some_and(|f| f.hidden == Some(true))
            {
                String::new()
            } else if input.starts_with('=') {
                self.shown_formula(input).into_owned()
            } else {
                numfmt::edit_text(input, number_format)
            },
            value,
            display: shown.text,
            formatted_number: formatted_number.then_some(true),
            color: shown.color,
            fill: shown.fill,
        }
    }

    /// A cell's format, empty when the cell has no attributes set.
    ///
    /// # Errors
    ///
    /// [`Error::UnknownSheet`] when no sheet has the ID, [`Error::OutOfBounds`] when the
    /// coordinate is outside the engine limits.
    pub fn format(&self, sheet: &str, row: u32, col: u32) -> Result<CellFormat, Error> {
        let at = CellRef::new(row, col)?;
        Ok(self
            .sheet(sheet)?
            .formats
            .get(at)
            .map(|&id| self.styles.get(id).clone())
            .unwrap_or_default())
    }

    /// Every cell with format attributes, in row and then column order.
    ///
    /// # Errors
    ///
    /// [`Error::UnknownSheet`] when no sheet has the ID.
    pub fn formats(&self, sheet: &str) -> Result<Vec<FormattedCell>, Error> {
        Ok(self.sheet(sheet)?.formats(&self.styles))
    }

    /// The formatted cells, as rectangles with the same format: formatting a whole column is
    /// one. Read this rather than [`Sheets::formats`], which lists each cell.
    ///
    /// # Errors
    ///
    /// [`Error::UnknownSheet`] when no sheet has the ID.
    pub fn format_regions(&self, sheet: &str) -> Result<Vec<FormatRegion>, Error> {
        Ok(self
            .sheet(sheet)?
            .formats
            .iter()
            .map(|region| FormatRegion {
                range: region.range,
                format: self.styles.get(region.value).clone(),
            })
            .collect())
    }

    /// The border lines, as rectangles with the same line. Read this rather than
    /// [`Sheets::borders`], which lists each edge.
    ///
    /// # Errors
    ///
    /// [`Error::UnknownSheet`] when no sheet has the ID.
    pub fn border_regions(&self, sheet: &str) -> Result<BorderRegions, Error> {
        let sheet = self.sheet(sheet)?;
        let regions = |lines: &crate::range::Regions<crate::Border>| {
            lines
                .iter()
                .map(|region| BorderRegion {
                    range: region.range,
                    border: region.value.clone(),
                })
                .collect()
        };
        Ok(BorderRegions {
            horizontal: regions(&sheet.horizontal),
            vertical: regions(&sheet.vertical),
        })
    }

    /// The horizontal and vertical border lines, each in row and then column order.
    ///
    /// # Errors
    ///
    /// [`Error::UnknownSheet`] when no sheet has the ID.
    pub fn borders(&self, sheet: &str) -> Result<BorderLines, Error> {
        Ok(self.sheet(sheet)?.borders())
    }

    /// The merged ranges, ordered by their top-left cells.
    ///
    /// # Errors
    ///
    /// [`Error::UnknownSheet`] when no sheet has the ID.
    pub fn merges(&self, sheet: &str) -> Result<Vec<Range>, Error> {
        Ok(self.sheet(sheet)?.merges.clone())
    }

    /// The size, dimension overrides, and frozen counts of a sheet.
    ///
    /// # Errors
    ///
    /// [`Error::UnknownSheet`] when no sheet has the ID.
    pub fn layout(&self, sheet: &str) -> Result<SheetLayout, Error> {
        Ok(self.sheet(sheet)?.layout())
    }

    pub(crate) fn check_new_id(&self, id: &str) -> Result<(), Error> {
        check_sheet_id(id)?;
        if self.sheets.iter().any(|s| s.id == id) {
            return Err(Error::DuplicateSheetId(id.to_owned()));
        }
        Ok(())
    }

    pub(crate) fn sheet(&self, id: &str) -> Result<&Sheet, Error> {
        self.sheets
            .iter()
            .find(|s| s.id == id)
            .ok_or_else(|| Error::UnknownSheet(id.to_owned()))
    }

    pub(crate) fn sheet_mut(&mut self, id: &str) -> Result<&mut Sheet, Error> {
        self.sheets
            .iter_mut()
            .find(|s| s.id == id)
            .ok_or_else(|| Error::UnknownSheet(id.to_owned()))
    }

    /// The last row and the last column of a sheet with anything in them: an input, a
    /// spilled value, a merge, or a format of some cells. A format on whole rows or columns
    /// does not count (it is on all of them), as in Excel's used range. `None` when empty.
    pub(crate) fn used_end(&self, index: usize) -> Option<CellRef> {
        let sheet = &self.sheets[index];
        let mut end: Option<CellRef> = None;
        let mut include = |row: u32, col: u32| {
            let at = end.get_or_insert(CellRef { row, col });
            at.row = at.row.max(row);
            at.col = at.col.max(col);
        };
        if let Some(at) = sheet.cells.used_end() {
            include(at.row, at.col);
        }
        if let Some((row, col)) = self.formulas.spill_end(index) {
            include(row, col);
        }
        for merge in &sheet.merges {
            include(merge.end_row, merge.end_col);
        }
        for region in sheet.formats.iter() {
            let range = region.range;
            if range.end_row < MAX_ROWS - 1 {
                include(range.end_row, 0);
            }
            if range.end_col < MAX_COLS - 1 {
                include(0, range.end_col);
            }
        }
        end
    }

    /// The part of a range up to the sheet's used end (its start is kept, so a header row
    /// stays the first): `A:A` is A1 to the last used row. `None` when it holds nothing.
    pub(crate) fn clip_to_used(&self, index: usize, range: Range) -> Option<Range> {
        let end = self.used_end(index)?;
        let clipped = Range {
            end_row: range.end_row.min(end.row),
            end_col: range.end_col.min(end.col),
            ..range
        };
        (clipped.start_row <= clipped.end_row && clipped.start_col <= clipped.end_col)
            .then_some(clipped)
    }

    /// A range without the part of its whole rows or columns past the used end: `A:A` reads
    /// to the last used row, as formulas read it, while `A1:A10` stays as it is. At least its
    /// first row and column are kept.
    pub(crate) fn clip_whole(&self, index: usize, range: Range) -> Range {
        if range.end_row != MAX_ROWS - 1 && range.end_col != MAX_COLS - 1 {
            return range;
        }
        let end = self.used_end(index).unwrap_or(CellRef { row: 0, col: 0 });
        let mut clipped = range;
        if range.end_row == MAX_ROWS - 1 {
            clipped.end_row = end.row.max(range.start_row);
        }
        if range.end_col == MAX_COLS - 1 {
            clipped.end_col = end.col.max(range.start_col);
        }
        clipped
    }

    pub(crate) fn sheet_index(&self, id: &str) -> Result<usize, Error> {
        self.sheets
            .iter()
            .position(|s| s.id == id)
            .ok_or_else(|| Error::UnknownSheet(id.to_owned()))
    }

    /// A sheet name is checked as Excel checks one, so that every workbook can be saved as an
    /// Excel file. `except` is the sheet being renamed, whose own name does not count.
    fn check_sheet_name(&self, name: &str, except: Option<usize>) -> Result<(), Error> {
        check_sheet_name_syntax(name)?;
        if self.name_taken(name, except) {
            return Err(Error::DuplicateSheetName(name.to_owned()));
        }
        Ok(())
    }

    pub(crate) fn name_taken(&self, name: &str, except: Option<usize>) -> bool {
        self.sheets
            .iter()
            .enumerate()
            .any(|(i, s)| Some(i) != except && crate::cell::eq_lower(&s.name, name))
    }
}

/// A sheet name as Excel takes one, whatever the other sheets are named.
pub(crate) fn check_sheet_name_syntax(name: &str) -> Result<(), Error> {
    let invalid = |reason| Error::InvalidSheetName {
        name: name.to_owned(),
        reason,
    };
    if name.trim().is_empty() {
        return Err(invalid("it is empty"));
    }
    if name.chars().count() > MAX_SHEET_NAME_LEN {
        return Err(invalid("it is longer than 31 characters"));
    }
    if name.contains(['[', ']', ':', '*', '?', '/', '\\']) {
        return Err(invalid("it has one of [ ] : * ? / \\"));
    }
    if name.starts_with('\'') || name.ends_with('\'') {
        return Err(invalid("it starts or ends with an apostrophe"));
    }
    Ok(())
}

fn check_clock(clock: Clock) -> Result<(), Error> {
    if !clock.unix_ms.is_finite() || !clock.utc_offset_minutes.is_finite() {
        return Err(Error::InvalidClock);
    }
    Ok(())
}

pub(crate) fn check_sheet_id(id: &str) -> Result<(), Error> {
    if id.is_empty() || id.chars().count() > MAX_SHEET_ID_LEN {
        return Err(Error::InvalidSheetId(id.to_owned()));
    }
    Ok(())
}

impl usual_base::Engine for Sheets {
    fn apply_raw_json(
        &mut self,
        ops_json: &str,
        ctx: &usual_base::ApplyCtx<'_>,
    ) -> usual_base::Result<String> {
        let ops = Op::vec_from_json_str(ops_json)
            .map_err(|e| usual_base::Error::invalid(usual_base::validate::json_message(&e)))?;
        let lent = ctx.assets.lend_named(ops_json, &self.assets);
        if !lent.is_empty() {
            self.keep_assets(&lent);
        }
        // A change accepted elsewhere was checked under its author's access there; otherwise
        // the applying person's access, when the context gives one, is the access it is
        // checked under.
        let saved_access = if ctx.accepted {
            Some(self.swap_access(crate::Access::accepted()))
        } else {
            ctx.access
                .and_then(|a| a.downcast_ref::<crate::Access>())
                .map(|a| self.swap_access(a.clone()))
        };
        let applied = match (ctx.time, ctx.change_id) {
            (Some(clock), Some(change_id)) => self.apply_change(ops, clock, change_id),
            (Some(clock), None) => self.apply_ops_at(ops, clock),
            (None, _) => self.apply_ops_with_reverse(ops),
        };
        if let Some(prev) = saved_access {
            self.swap_access(prev);
        }
        let applied = applied.map_err(usual_base::Error::from)?;
        serde_json::to_string(&applied.reverse)
            .map_err(|e| usual_base::Error::invalid(e.to_string()))
    }

    fn asset_ids(&self) -> std::collections::BTreeSet<String> {
        Sheets::asset_ids(self)
    }
}
