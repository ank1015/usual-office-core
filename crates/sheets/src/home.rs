//! Commands shared by the Home ribbon and other workbook clients.

mod clipboard;
mod conditional;
pub(crate) mod range_move;
mod styles;

use serde::{Deserialize, Serialize};

use crate::format::normalize_color;
use crate::{
    Border, BorderPatch, BorderStyle, CellRef, Change, Error, FormatPatch, HorizontalAlign,
    MAX_INPUT_LEN, MergeHow, Op, Range, Workbook,
};

pub use clipboard::{
    ClipboardBorder, ClipboardCell, ClipboardFormat, ClipboardRange, ClipboardValidation, PasteMode,
};
pub use conditional::{
    ColorStop, ConditionalEffect, ConditionalFormat, ConditionalRule, DataBar, DatePeriod, IconSet,
    RuleIcon, Threshold,
};
pub use styles::{
    CellStyle, HomeNumberFormat, TableStyleFamily, TableStylePreset, ThemeColor,
    cell_style_catalog, home_number_format, table_style_catalog, theme_colors,
};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase")]
pub enum ClearMode {
    Contents,
    Formats,
    Comments,
    Notes,
    All,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(deny_unknown_fields)]
pub struct CellNote {
    pub row: u32,
    pub col: u32,
    pub text: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub author: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct NoteContent {
    pub(crate) text: String,
    pub(crate) author: Option<String>,
}

pub(crate) const DEFAULT_NOTE_AUTHOR: &str = "Usual Office";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase")]
pub enum BorderPreset {
    None,
    Top,
    Bottom,
    Left,
    Right,
    All,
    Outside,
    Inside,
    InsideHorizontal,
    InsideVertical,
    ThickOutside,
    ThickBottom,
    DoubleBottom,
    TopAndBottom,
    TopAndThickBottom,
    TopAndDoubleBottom,
}

impl BorderPreset {
    fn patch(self, pen: &Border) -> BorderPatch {
        use BorderPreset as P;
        let mark = || Change::Set(pen.clone());
        let styled = |style| {
            Change::Set(Border {
                style,
                ..pen.clone()
            })
        };
        let mut patch = BorderPatch::default();
        match self {
            P::None => return no_borders(),
            P::All | P::Outside | P::ThickOutside => {
                let edge = if self == P::ThickOutside {
                    styled(BorderStyle::SolidThick)
                } else {
                    mark()
                };
                patch.top = edge.clone();
                patch.bottom = edge.clone();
                patch.left = edge.clone();
                patch.right = edge;
                if self == P::All {
                    patch.inner_horizontal = mark();
                    patch.inner_vertical = mark();
                }
            }
            P::Left => patch.left = mark(),
            P::Right => patch.right = mark(),
            P::Top => patch.top = mark(),
            P::Bottom => patch.bottom = mark(),
            P::Inside => {
                patch.inner_horizontal = mark();
                patch.inner_vertical = mark();
            }
            P::InsideHorizontal => patch.inner_horizontal = mark(),
            P::InsideVertical => patch.inner_vertical = mark(),
            P::ThickBottom => patch.bottom = styled(BorderStyle::SolidThick),
            P::DoubleBottom => patch.bottom = styled(BorderStyle::Double),
            P::TopAndBottom | P::TopAndThickBottom | P::TopAndDoubleBottom => {
                patch.top = mark();
                patch.bottom = match self {
                    P::TopAndThickBottom => styled(BorderStyle::SolidThick),
                    P::TopAndDoubleBottom => styled(BorderStyle::Double),
                    _ => mark(),
                };
            }
        }
        patch
    }
}

fn no_borders() -> BorderPatch {
    BorderPatch {
        top: Change::Clear,
        bottom: Change::Clear,
        left: Change::Clear,
        right: Change::Clear,
        inner_horizontal: Change::Clear,
        inner_vertical: Change::Clear,
    }
}

impl Workbook {
    fn apply_cell_style(
        &mut self,
        sheet: &str,
        range: Range,
        style: CellStyle,
    ) -> Result<(), Error> {
        if style == CellStyle::Normal {
            return self.clear_selection(sheet, &[range], ClearMode::Formats);
        }
        let (format, borders) = style.patch()?;
        range.check()?;
        let changes_number_format = !matches!(format.number_format, Change::Keep);
        let index = self.sheet_index(sheet)?;
        let data = &mut self.sheets[index];
        data.set_format(range, format)?;
        data.set_borders(range, borders)?;
        if changes_number_format {
            self.formulas.note_format_change(index, range);
        }
        Ok(())
    }

    pub(crate) fn apply_home(&mut self, op: Op) -> Result<(), Error> {
        match op {
            Op::ClearSelection {
                sheet,
                ranges,
                mode,
            } => self.clear_selection(&sheet, &ranges, mode),
            Op::SetNote {
                sheet,
                row,
                col,
                text,
            } => self.set_note(&sheet, CellRef { row, col }, text),
            Op::MergeAndCenter { sheet, range } => self.merge_and_center(&sheet, range),
            Op::ApplyBorderPreset {
                sheet,
                range,
                preset,
                mut pen,
            } => {
                normalize_color(&mut pen.color)?;
                self.sheet_mut(&sheet)?
                    .set_borders(range, preset.patch(&pen))
            }
            Op::ApplyCellStyle {
                sheet,
                range,
                style,
            } => self.apply_cell_style(&sheet, range, style),
            Op::SetConditionalRule { sheet, rule } => self.set_conditional_rule(&sheet, rule),
            Op::RemoveConditionalRule { sheet, id } => self.edit_rule_order(&sheet, &id, None),
            Op::MoveConditionalRule { sheet, id, to } => {
                self.edit_rule_order(&sheet, &id, Some(to as usize))
            }
            Op::ClearConditionalRules { sheet, ranges } => {
                self.clear_conditional_rules(&sheet, ranges.as_deref())
            }
            Op::ClearFilterCriteria { sheet } => {
                let filter = self
                    .sheet_mut(&sheet)?
                    .objects
                    .filter
                    .as_mut()
                    .ok_or(Error::NoFilter)?;
                filter.criteria.clear();
                Ok(())
            }
            Op::SetFilterSort { sheet, sort } => {
                let filter = self
                    .sheet_mut(&sheet)?
                    .objects
                    .filter
                    .as_mut()
                    .ok_or(Error::NoFilter)?;
                if sort.is_some_and(|sort| {
                    !(filter.range.start_col..=filter.range.end_col).contains(&sort.column)
                }) {
                    return Err(Error::InvalidFilter(
                        "a filter's sort column must be within its range",
                    ));
                }
                filter.sort = sort;
                Ok(())
            }
            Op::ReapplyFilter { sheet } => self.reapply_filter(&sheet),
            Op::AddStyledTable {
                sheet,
                id,
                range,
                name,
                has_header,
                mut style,
            } => {
                style.normalize()?;
                self.apply_object(Op::AddTable {
                    sheet,
                    id: id.clone(),
                    range,
                    name,
                    has_header,
                })?;
                self.apply_object(Op::SetTableStyle { table: id, style })
            }
            Op::DeleteTableRows { table, start, end } => {
                self.delete_table_lines(&table, start, end, false)
            }
            Op::DeleteTableColumns { table, start, end } => {
                self.delete_table_lines(&table, start, end, true)
            }
            op => self.apply_clipboard(op),
        }
    }

    fn apply_clipboard(&mut self, op: Op) -> Result<(), Error> {
        match op {
            Op::PasteRange {
                sheet,
                at,
                source,
                mode,
            } => self.paste_range(&sheet, at, &source, Some(mode), None),
            Op::InsertCopiedCells {
                sheet,
                at,
                source,
                shift,
            } => self.paste_range(&sheet, at, &source, None, Some(shift)),
            Op::PasteSheet { id, snapshot } => self.paste_sheet(id, &snapshot),
            Op::PasteValidations {
                sheet,
                at,
                source,
                validations,
            } => {
                let mut changed = self.clone();
                changed.paste_validations(&sheet, at, source, &validations)?;
                *self = changed;
                Ok(())
            }
            op => self.apply_insert(op),
        }
    }

    pub(crate) fn calculated_value_at(&self, sheet: usize, at: CellRef) -> crate::Value {
        self.formulas
            .spilled(crate::formula::Place { sheet, at })
            .unwrap_or_else(|| self.value_at(sheet, at))
    }

    fn clear_selection(
        &mut self,
        id: &str,
        ranges: &[Range],
        mode: ClearMode,
    ) -> Result<(), Error> {
        for range in ranges {
            range.check()?;
        }
        let index = self.sheet_index(id)?;
        let protected = self.guarded(&self.sheets[index]);
        self.prune_cells(id, |sheet| {
            if matches!(mode, ClearMode::All | ClearMode::Contents) {
                sheet.clear_cells(ranges)?;
            }
            if matches!(mode, ClearMode::All | ClearMode::Formats) {
                for &range in ranges {
                    sheet.clear_format(range, protected)?;
                    sheet.set_borders(range, no_borders())?;
                }
            }
            let selected = |at| ranges.iter().any(|range| range.has(at));
            if matches!(mode, ClearMode::All | ClearMode::Comments) {
                sheet.objects.comments.retain(|c| {
                    !selected(CellRef {
                        row: c.row,
                        col: c.col,
                    })
                });
            }
            if matches!(mode, ClearMode::All | ClearMode::Notes) {
                sheet.objects.notes.retain(|&at, _| !selected(at));
            }
            if mode == ClearMode::All {
                conditional::subtract_rules(&mut sheet.objects.conditional_rules, ranges);
            }
            Ok(())
        })?;
        if matches!(mode, ClearMode::All | ClearMode::Formats) {
            for &range in ranges {
                self.formulas.note_format_change(index, range);
            }
        }
        Ok(())
    }

    fn set_note(&mut self, id: &str, at: CellRef, text: Option<String>) -> Result<(), Error> {
        let sheet = self.sheet_mut(id)?;
        if !sheet.bounds().has(at) {
            return Err(Error::Bounds("a note's cell must be on the sheet"));
        }
        if let Some(text) = text {
            if text.trim().is_empty() || text.chars().count() > MAX_INPUT_LEN {
                return Err(Error::InvalidNote(
                    "a note must have text that fits in a cell",
                ));
            }
            let previous = sheet
                .objects
                .notes
                .get(&at)
                .and_then(|note| note.author.clone());
            sheet.objects.notes.insert(
                at,
                NoteContent {
                    text,
                    author: previous,
                },
            );
        } else {
            sheet.objects.notes.remove(&at);
        }
        Ok(())
    }

    pub(crate) fn restore_note_author(
        &mut self,
        id: &str,
        at: CellRef,
        author: String,
    ) -> Result<(), Error> {
        crate::cell::check_input_length(&author)?;
        let note = self
            .sheet_mut(id)?
            .objects
            .notes
            .get_mut(&at)
            .ok_or(Error::InvalidNote("the note's cell has no note"))?;
        note.author = (author != DEFAULT_NOTE_AUTHOR).then_some(author);
        Ok(())
    }

    /// Notes on the sheet in row and column order.
    ///
    /// # Errors
    ///
    /// When no sheet has the ID.
    pub fn notes(&self, id: &str) -> Result<Vec<CellNote>, Error> {
        Ok(self
            .sheet(id)?
            .objects
            .notes
            .iter()
            .map(|(at, note)| CellNote {
                row: at.row,
                col: at.col,
                text: note.text.clone(),
                author: note.author.clone(),
            })
            .collect())
    }

    fn merge_and_center(&mut self, id: &str, range: Range) -> Result<(), Error> {
        self.merge_cells(id, range, MergeHow::All)?;
        let sheet = self.sheet_mut(id)?;
        let anchor = sheet
            .merges
            .iter()
            .find(|merged| merged.contains(range))
            .copied()
            .unwrap_or(range);
        sheet.set_format(
            Range {
                end_row: anchor.start_row,
                end_col: anchor.start_col,
                ..anchor
            },
            FormatPatch {
                horizontal_align: Change::Set(HorizontalAlign::Center),
                ..FormatPatch::default()
            },
        )
    }

    fn delete_table_lines(
        &mut self,
        id: &str,
        start: u32,
        end: u32,
        columns: bool,
    ) -> Result<(), Error> {
        let (sheet, table) = self
            .sheets
            .iter()
            .find_map(|s| {
                s.objects
                    .tables
                    .iter()
                    .find(|table| table.id == id)
                    .map(|table| (&s.id, table))
            })
            .ok_or_else(|| Error::UnknownObject {
                kind: "table",
                id: id.to_owned(),
            })?;
        let sheet = sheet.clone();
        let range = table.range;
        let (from, to) = if columns {
            (range.start_col, range.end_col)
        } else {
            (range.start_row + u32::from(table.has_header), range.end_row)
        };
        if start > end || start < from || end > to {
            return Err(Error::Bounds(
                "the deletion must be inside the table's data rows or columns",
            ));
        }
        let area = if columns {
            Range {
                start_col: start,
                end_col: end,
                ..range
            }
        } else {
            Range {
                start_row: start,
                end_row: end,
                ..range
            }
        };
        self.shift_cells(&sheet, area, columns, false)
    }
}
