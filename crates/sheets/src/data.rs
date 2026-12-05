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
                self.set_data_validation(&sheet, range, rule)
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
        let mut next = self.clone();
        for (
            DataWrite {
                at: CellRef { row, col },
                mut text,
            },
            kind,
        ) in writes
        {
            // Flash Fill and Text columns write text; other pieces are entered as typed, but a
            // piece beginning with = or ' stays literal.
            if !text.is_empty() && (kind == WriteKind::Literal || text.starts_with(['=', '\''])) {
                text.insert(0, '\'');
            }
            next.set_cell(sheet, row, col, text)?;
        }
        *self = next;
        Ok(())
    }
}
