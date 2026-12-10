//! Spreadsheet data commands and their previews.

mod flash;
mod outline;
mod text;
mod validation;

pub use outline::{DataAxis, OutlineGroup};
use text::WriteKind;
pub use text::{
    DataWrite, DateOrder, SplitColumnFormat, SplitDelimiter, SplitOptions, SplitQualifier,
    SplitTextPreview,
};
pub(crate) use validation::ValidationRegions;
pub use validation::{
    DataValidation, ValidationAlert, ValidationAlertStyle, ValidationBound, ValidationComparison,
    ValidationCriteria, ValidationList, ValidationMessage, ValidationOperator, ValidationResult,
};

use serde::{Deserialize, Serialize};

use crate::{CellRef, Error, Op, Range, Value, Workbook};

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase")]
pub struct ValidationRangeSource {
    pub sheet: String,
    pub range: Range,
}

impl Workbook {
    pub(crate) fn data_value(&self, sheet: usize, at: CellRef) -> Value {
        self.formulas
            .spilled(crate::formula::Place { sheet, at })
            .unwrap_or_else(|| self.value_at(sheet, at))
    }

    pub(crate) fn apply_data(&mut self, op: Op) -> Result<(), Error> {
        match op {
            Op::SortData {
                sheet,
                range,
                options,
            } => self.sort_data(&sheet, range, options),
            Op::RemoveDuplicates {
                sheet,
                range,
                columns,
                has_header,
            } => self.remove_duplicates(&sheet, range, &columns, has_header),
            Op::SetDataValidation { sheet, range, rule } => {
                self.set_data_validation(&sheet, range, rule.map(|r| *r))
            }
            Op::SplitTextToColumns {
                sheet,
                range,
                delimiters,
                overwrite,
                options,
            } => {
                let (writes, conflict) =
                    self.split_text_plan(&sheet, range, &delimiters, &options)?;
                if conflict.is_some() && !overwrite {
                    return Err(Error::InvalidData(
                        "splitting would overwrite an existing cell",
                    ));
                }
                self.apply_data_writes(&sheet, writes)
            }
            Op::FlashFill {
                sheet,
                source,
                output_column,
            } => {
                let writes = self.flash_fill_preview(&sheet, source, output_column)?;
                self.apply_data_writes(
                    &sheet,
                    writes
                        .into_iter()
                        .map(|write| (write, WriteKind::Literal))
                        .collect(),
                )
            }
            Op::GroupLines {
                sheet,
                axis,
                start,
                end,
                id,
            } => self.group_lines(&sheet, axis, start, end, &id, 1),
            Op::UngroupLines {
                sheet,
                axis,
                start,
                end,
                id,
            } => self.group_lines(&sheet, axis, start, end, &id, -1),
            Op::ClearOutline { sheet, axis } => self.clear_outline(&sheet, axis),
            Op::AutoOutline { sheet, range, id } => self.auto_outline(&sheet, range, &id),
            Op::AddOutlineGroup { sheet, group } => self.add_outline(&sheet, group),
            Op::RemoveOutlineGroup { sheet, id } => self.edit_outline(&sheet, &id, None),
            Op::SetOutlineCollapsed {
                sheet,
                id,
                collapsed,
            } => self.edit_outline(&sheet, &id, Some(collapsed)),
            Op::SetOutlineLevel { sheet, axis, level } => self.outline_level(&sheet, axis, level),
            op => self.apply_object(op),
        }
    }

    fn apply_data_writes(
        &mut self,
        sheet: &str,
        writes: Vec<(DataWrite, WriteKind)>,
    ) -> Result<(), Error> {
        let index = self.sheet_index(sheet)?;
        let this_year = self.formulas.this_year();
        let mut prepared = Vec::with_capacity(writes.len());
        for (
            DataWrite {
                at: CellRef { row, col },
                mut text,
            },
            kind,
        ) in writes
        {
            let at = CellRef::new(row, col)?;
            // Flash Fill and Text columns write text; other pieces are entered as typed, but a
            // piece beginning with = or ' stays literal.
            if !text.is_empty() && (kind == WriteKind::Literal || text.starts_with(['=', '\''])) {
                text.insert(0, '\'');
            }
            let len = text.chars().count();
            if len > crate::MAX_INPUT_LEN {
                return Err(Error::InputTooLong { len });
            }
            self.sheets[index].check_uncovered(at)?;
            let current = self.sheets[index]
                .formats
                .get(at)
                .and_then(|&id| self.styles.get(id).number_format.as_ref());
            let (entry, number_format) = crate::numfmt::entry(text, current, this_year);
            let entry = self.stored_formula(entry);
            let len = entry.chars().count();
            if len > crate::MAX_INPUT_LEN {
                return Err(Error::InputTooLong { len });
            }
            let headers = self.header_names_at(index, at);
            let entry = self.unique_header_input(index, at, entry);
            let len = entry.chars().count();
            if len > crate::MAX_INPUT_LEN {
                return Err(Error::InputTooLong { len });
            }
            prepared.push((at, entry, number_format, headers));
        }

        let mut places = Vec::with_capacity(prepared.len());
        let mut areas = Vec::with_capacity(prepared.len());
        let mut header_renames = Vec::new();
        for (at, input, number_format, headers) in prepared {
            self.sheets[index].set_cell(at, &input)?;
            if let Some(nf) = number_format {
                let patch = crate::FormatPatch {
                    number_format: crate::Change::Set(nf),
                    ..crate::FormatPatch::default()
                };
                let cell = Range {
                    start_row: at.row,
                    start_col: at.col,
                    end_row: at.row,
                    end_col: at.col,
                };
                self.sheets[index].set_format(&mut self.styles, cell, patch)?;
                self.formulas.note_format_change(index, cell);
            }
            places.push(crate::formula::Place { sheet: index, at });
            areas.push(crate::formula::Area {
                sheet: index,
                first: at,
                last: at,
            });
            if !headers.is_empty() {
                header_renames.push(headers);
            }
        }
        if !places.is_empty() {
            self.formulas.batch_edit(&self.sheets, &places, &areas);
        }
        for headers in header_renames {
            self.follow_header_names(index, headers);
        }
        Ok(())
    }
}
