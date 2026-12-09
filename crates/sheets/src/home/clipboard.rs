use serde::{Deserialize, Serialize};

use crate::format::normalize_color;
use crate::sheet::Sheet;
use crate::{
    Border, CellFormat, CellRef, DataValidation, Error, FormatPatch, InsertShift, MAX_INPUT_LEN,
    Op, Range, Value, Workbook, file, translate_formula,
};

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ClipboardRange {
    pub sheet: String,
    pub range: Range,
    pub cells: Vec<ClipboardCell>,
    pub formats: Vec<ClipboardFormat>,
    pub borders: Vec<ClipboardBorder>,
    pub widths: Vec<u32>,
    /// The data validation rules of the copied cells, each for the part of the range it
    /// covers, written for that part's first cell.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub validations: Vec<ClipboardValidation>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(deny_unknown_fields)]
pub struct ClipboardValidation {
    pub range: Range,
    pub rule: DataValidation,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(deny_unknown_fields)]
pub struct ClipboardCell {
    pub row: u32,
    pub col: u32,
    pub input: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub link: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(deny_unknown_fields)]
pub struct ClipboardFormat {
    pub range: Range,
    pub format: CellFormat,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(deny_unknown_fields)]
pub struct ClipboardBorder {
    /// Coordinates of parallel edges, including a possible bottom or right outer edge.
    pub range: Range,
    pub vertical: bool,
    pub border: Border,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase")]
pub enum PasteMode {
    All,
    Formulas,
    WithSourceWidths,
    LinkToSource,
}

const DEFAULT_COLUMN_WIDTH: u32 = 100;

fn edge_range(range: Range, vertical: bool) -> Range {
    Range {
        end_row: range.end_row + u32::from(!vertical),
        end_col: range.end_col + u32::from(vertical),
        ..range
    }
}

fn copy_borders(
    sheet: &Sheet,
    range: Range,
    vertical: bool,
) -> impl Iterator<Item = ClipboardBorder> {
    let edges = if vertical {
        &sheet.vertical
    } else {
        &sheet.horizontal
    };
    let area = edge_range(range, vertical);
    edges.0.iter().filter_map(move |edge| {
        edge.range.intersection(area).map(|range| ClipboardBorder {
            range,
            vertical,
            border: edge.value.clone(),
        })
    })
}

impl Workbook {
    /// A self-contained copy of the raw inputs and direct formatting of this range.
    ///
    /// # Errors
    ///
    /// When the sheet or source range is invalid.
    pub fn copy_range(&self, id: &str, range: Range) -> Result<ClipboardRange, Error> {
        range.check()?;
        let sheet = self.sheet(id)?;
        if !sheet.bounds().contains(range) {
            return Err(Error::Bounds("the copied range must be on the sheet"));
        }
        let cells = sheet
            .cells
            .iter()
            .filter(|&(&at, _)| range.has(at))
            .map(|(&at, input)| ClipboardCell {
                row: at.row,
                col: at.col,
                input: input.to_string_owned(),
                link: sheet.objects.links.get(&at).cloned(),
            })
            .collect();
        let formats = sheet
            .formats
            .0
            .iter()
            .filter_map(|region| {
                region
                    .range
                    .intersection(range)
                    .map(|range| ClipboardFormat {
                        range,
                        format: region.value.clone(),
                    })
            })
            .collect();
        let mut widths = vec![DEFAULT_COLUMN_WIDTH; (range.end_col - range.start_col + 1) as usize];
        for column in sheet.layout().columns {
            if (range.start_col..=range.end_col).contains(&column.col)
                && let Some(width) = column.width
            {
                widths[(column.col - range.start_col) as usize] = width;
            }
        }
        let validations = sheet
            .validation
            .0
            .iter()
            .filter_map(|region| {
                let part = region.range.intersection(range)?;
                Some(
                    region
                        .value
                        .translated(region.range, part)
                        .map(|rule| ClipboardValidation { range: part, rule }),
                )
            })
            .collect::<Result<_, _>>()?;
        Ok(ClipboardRange {
            sheet: id.to_owned(),
            range,
            cells,
            formats,
            widths,
            validations,
            borders: copy_borders(sheet, range, false)
                .chain(copy_borders(sheet, range, true))
                .collect(),
        })
    }

    pub(super) fn paste_range(
        &mut self,
        id: &str,
        at: CellRef,
        source: &ClipboardRange,
        mode: Option<PasteMode>,
        insert: Option<InsertShift>,
    ) -> Result<(), Error> {
        let target = destination(source.range, at)?;
        // Inserting can rewrite references on several sheets before a target cell or append
        // is refused. Keep that work local until the complete paste has succeeded.
        let mut changed = self.clone();
        if let Some(shift) = insert {
            changed.shift_cells(id, target, shift == InsertShift::Right, true)?;
        }
        if mode == Some(PasteMode::LinkToSource) {
            changed.paste_range_links(id, target, source)?;
        } else {
            changed.paste_range_cells(id, target, source, mode)?;
        }
        *self = changed;
        Ok(())
    }

    fn paste_range_cells(
        &mut self,
        id: &str,
        target: Range,
        source: &ClipboardRange,
        mode: Option<PasteMode>,
    ) -> Result<(), Error> {
        let translate = Placement {
            source: source.range,
            target,
        };
        let formulas = mode == Some(PasteMode::Formulas);
        if !formulas {
            self.apply_checked(Op::ClearSelection {
                sheet: id.to_owned(),
                ranges: vec![target],
                mode: super::ClearMode::Contents,
            })?;
            let sheet = self.sheet(id)?;
            if !self.guarded(sheet)
                || sheet
                    .protection
                    .allowed
                    .contains(&crate::AllowedAction::FormatCells)
            {
                self.paste_range_format(id, source, &translate)?;
            }
            // The target's rules go first: as in Excel, a paste is never refused by them.
            self.set_data_validation(id, target, None)?;
        }
        for cell in &source.cells {
            let at = CellRef {
                row: cell.row,
                col: cell.col,
            };
            if !source.range.has(at) {
                return Err(Error::Bounds("a copied cell is outside the source"));
            }
            if formulas && !cell.input.starts_with('=') {
                continue;
            }
            let destination = translate.cell(at);
            let input = translate_formula(
                &cell.input,
                i64::from(target.start_row) - i64::from(source.range.start_row),
                i64::from(target.start_col) - i64::from(source.range.start_col),
            );
            self.apply_checked(Op::SetCell {
                sheet: id.to_owned(),
                row: destination.row,
                col: destination.col,
                input,
            })?;
            if !formulas && cell.link.is_some() {
                self.apply_checked(Op::SetLink {
                    sheet: id.to_owned(),
                    row: destination.row,
                    col: destination.col,
                    url: cell.link.clone(),
                    text: None,
                })?;
            }
        }
        if !formulas {
            let at = CellRef {
                row: target.start_row,
                col: target.start_col,
            };
            self.paste_validations(id, at, source.range, &source.validations)?;
        }
        if mode == Some(PasteMode::WithSourceWidths) {
            let columns = (target.end_col - target.start_col + 1) as usize;
            if source.widths.len() != columns {
                return Err(Error::InvalidFormat(
                    "the snapshot must provide every source column width",
                ));
            }
            for (offset, &width) in source.widths.iter().enumerate() {
                let col = target.start_col + offset as u32;
                self.apply_checked(Op::SetColumnWidth {
                    sheet: id.to_owned(),
                    start: col,
                    end: col,
                    width,
                    automatic: None,
                })?;
            }
        }
        Ok(())
    }

    /// A full paste's validation: the copied cells' rules, in place of the target's, their
    /// relative references moved as the cells are.
    pub(super) fn paste_validations(
        &mut self,
        id: &str,
        at: CellRef,
        source: Range,
        validations: &[ClipboardValidation],
    ) -> Result<(), Error> {
        source.check()?;
        let target = Range {
            start_row: at.row,
            start_col: at.col,
            end_row: at.row + source.end_row - source.start_row,
            end_col: at.col + source.end_col - source.start_col,
        };
        target.check()?;
        let place = Placement { source, target };
        self.set_data_validation(id, target, None)?;
        for item in validations {
            if !source.contains(item.range) {
                return Err(Error::Bounds(
                    "a copied validation rule is outside the source",
                ));
            }
            let range = place.range(item.range);
            let rule = item.rule.translated(item.range, range)?;
            self.set_data_validation(id, range, Some(rule))?;
        }
        Ok(())
    }

    pub(super) fn paste_range_format(
        &mut self,
        id: &str,
        source: &ClipboardRange,
        placement: &Placement,
    ) -> Result<(), Error> {
        let index = self.sheet_index(id)?;
        let protected = self.guarded(&self.sheets[index]);
        let sheet = &mut self.sheets[index];
        let target = placement.target;

        sheet.clear_format(target, protected)?;
        sheet.set_borders(target, super::no_borders())?;
        for item in &source.formats {
            if !source.range.contains(item.range) {
                return Err(Error::Bounds("copied formatting is outside the source"));
            }
            let mut format = FormatPatch::from(item.format.clone());
            if protected {
                format.hidden = crate::Change::Keep;
                format.locked = crate::Change::Keep;
            }
            sheet.set_format(placement.range(item.range), format)?;
        }
        self.formulas.note_format_change(index, target);
        let sheet = &mut self.sheets[index];
        for edge in &source.borders {
            let from = edge.range;
            if from.start_row > from.end_row
                || from.start_col > from.end_col
                || !edge_range(source.range, edge.vertical).contains(from)
            {
                return Err(Error::Bounds("a copied border is outside the source"));
            }
            let edges = if edge.vertical {
                &mut sheet.vertical
            } else {
                &mut sheet.horizontal
            };
            let mut border = edge.border.clone();
            normalize_color(&mut border.color)?;
            edges.set(placement.range(from), Some(border));
        }
        Ok(())
    }

    fn paste_range_links(
        &mut self,
        id: &str,
        target: Range,
        source: &ClipboardRange,
    ) -> Result<(), Error> {
        let sheet = self.sheet(&source.sheet)?;
        if !sheet.bounds().contains(source.range) {
            return Err(Error::Bounds(
                "the linked range must be on the source sheet",
            ));
        }
        self.sheet(id)?;
        let area = u64::from(target.end_row - target.start_row + 1)
            * u64::from(target.end_col - target.start_col + 1);
        if area > 1_000_000 {
            return Err(Error::Bounds(
                "paste links can make up to one million formulas",
            ));
        }
        // As Excel's Paste Link writes them (LINK-SHEET-004): one cell as an absolute reference,
        // a range as a relative one in each cell; the sheet's name quoted only when it must be.
        let name = &sheet.name;
        let prefix = if !name.is_empty()
            && name.chars().all(|c| c.is_alphanumeric() || c == '_')
            && !name.starts_with(|c: char| c.is_ascii_digit())
            && CellRef::from_a1(name).is_err()
        {
            format!("{name}!")
        } else {
            format!("'{}'!", name.replace('\'', "''"))
        };
        let absolute = source.range.is_single_cell();
        let place = Placement {
            target: source.range,
            source: target,
        };
        for row in target.start_row..=target.end_row {
            for col in target.start_col..=target.end_col {
                let reference = place.cell(CellRef { row, col }).to_a1();
                let input = if absolute {
                    let split = reference
                        .find(|c: char| c.is_ascii_digit())
                        .expect("an A1 row number");
                    format!("={prefix}${}${}", &reference[..split], &reference[split..])
                } else {
                    format!("={prefix}{reference}")
                };
                self.apply_checked(Op::SetCell {
                    sheet: id.to_owned(),
                    row,
                    col,
                    input,
                })?;
            }
        }
        Ok(())
    }

    /// The numeric run above the given cell, or the one to its left if there is none above.
    ///
    /// # Errors
    ///
    /// When the sheet or address is invalid.
    pub fn auto_sum_range(&self, id: &str, at: CellRef) -> Result<Option<Range>, Error> {
        CellRef::new(at.row, at.col)?;
        let sheet = self.sheet_index(id)?;
        let is_number = |row, col| {
            matches!(
                self.calculated_value_at(sheet, CellRef { row, col }),
                Value::Number(_)
            )
        };
        let row = (0..at.row)
            .rev()
            .take_while(|&row| is_number(row, at.col))
            .last();
        if let Some(row) = row {
            return Ok(Some(Range {
                start_row: row,
                end_row: at.row - 1,
                start_col: at.col,
                end_col: at.col,
            }));
        }
        let col = (0..at.col)
            .rev()
            .take_while(|&col| is_number(at.row, col))
            .last();
        Ok(col.map(|col| Range {
            start_row: at.row,
            end_row: at.row,
            start_col: col,
            end_col: at.col - 1,
        }))
    }

    /// A clipboard file containing only this sheet. Charts keep data from this sheet.
    ///
    /// # Errors
    ///
    /// When the sheet does not exist.
    pub fn copy_sheet(&self, id: &str) -> Result<String, Error> {
        let mut source = Self::without_sheets();
        let mut sheet = self.sheet(id)?.clone();
        sheet.hidden = false;
        source.sheets.push(sheet);
        for other in &self.sheets {
            if other.id != id {
                source.forget_chart_ranges(&other.id);
            }
        }
        source.refresh_pivot_sources();
        let local_pivots = source.sheets[0]
            .objects
            .insert
            .pivots
            .iter()
            .map(|pivot| pivot.id.clone())
            .collect::<std::collections::BTreeSet<_>>();
        source.sheets[0]
            .objects
            .insert
            .slicers
            .retain_mut(|slicer| {
                slicer.pivots.retain(|id| local_pivots.contains(id));
                // A table's slicer of a table elsewhere went in `refresh_pivot_sources`.
                slicer.table.is_some() || !slicer.pivots.is_empty()
            });
        Ok(file::to_json(&source))
    }

    pub(super) fn paste_sheet(&mut self, id: String, snapshot: &str) -> Result<(), Error> {
        self.check_new_id(&id)?;
        let mut source = file::from_json(snapshot)?;
        if source.sheets.len() != 1 {
            return Err(Error::InvalidFile(
                "a sheet snapshot has exactly one sheet".into(),
            ));
        }
        let sheet = &source.sheets[0];
        let from = sheet.id.clone();
        let name = if self.name_taken(&sheet.name, None) {
            self.copy_name(&sheet.name)
        } else {
            sheet.name.clone()
        };
        let objects = self.duplicated_objects(sheet, &id)?;
        source.apply_checked(Op::RenameSheet {
            sheet: from.clone(),
            name,
        })?;
        let mut copy = source.sheets.remove(0);
        let table_renames = copy
            .objects
            .tables
            .iter()
            .zip(&objects.tables)
            .filter(|(before, after)| before.name != after.name)
            .map(|(before, after)| crate::formula::Rename::Table {
                old: before.name.clone(),
                new: after.name.clone(),
            })
            .collect::<Vec<_>>();
        copy.rebind_validation_source(&from, &id);
        copy.id = id;
        copy.objects = objects;
        self.sheets.push(copy);
        self.formulas.rebuild(&self.sheets);
        // Only the pasted sheet should follow names changed by the paste.
        let index = self.sheets.len() - 1;
        for rename in table_renames {
            for (place, input) in self.formulas.renamed_table_inputs(&self.sheets, &rename) {
                if place.sheet == index && input.chars().count() <= MAX_INPUT_LEN {
                    self.sheets[index].cells.insert(place.at, input.into());
                }
            }
        }
        self.formulas.sheets_changed(&self.sheets);
        Ok(())
    }
}

pub(super) fn destination(source: Range, at: CellRef) -> Result<Range, Error> {
    source.check()?;
    CellRef::new(at.row, at.col)?;
    let target = Range {
        start_row: at.row,
        start_col: at.col,
        end_row: at.row + source.end_row - source.start_row,
        end_col: at.col + source.end_col - source.start_col,
    };
    target.check()?;
    Ok(target)
}

pub(super) struct Placement {
    pub(super) source: Range,
    pub(super) target: Range,
}

impl Placement {
    pub(super) fn cell(&self, at: CellRef) -> CellRef {
        CellRef {
            row: self.target.start_row + at.row - self.source.start_row,
            col: self.target.start_col + at.col - self.source.start_col,
        }
    }

    pub(super) fn range(&self, range: Range) -> Range {
        let start = self.cell(CellRef {
            row: range.start_row,
            col: range.start_col,
        });
        let end = self.cell(CellRef {
            row: range.end_row,
            col: range.end_col,
        });
        Range {
            start_row: start.row,
            start_col: start.col,
            end_row: end.row,
            end_col: end.col,
        }
    }
}
