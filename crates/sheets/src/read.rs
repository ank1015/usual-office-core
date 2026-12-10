//! Reading a workbook: a range by its
//! address, and a short summary of a sheet, as plain data.

use serde::{Deserialize, Serialize};

use crate::cell::column_name;
use crate::formula::Place;
use crate::{
    CellFormat, CellRef, ChartKind, DrawingContent, DrawingPlacement, Error, MAX_COLS, MAX_ROWS,
    Range, Value, Workbook,
};

/// The most cells one read gives: a larger range is refused (read it in parts).
pub const MAX_READ_CELLS: u64 = 100_000;

/// A range's cells, row by row.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase")]
pub struct RangeRead {
    /// The sheet's ID.
    pub sheet: String,
    /// What was read: the range asked for, ending at the sheet's used end when it reached
    /// past it (`A:A` is read to the last row used).
    pub range: Range,
    /// Its address, such as `A1:D20`.
    pub address: String,
    /// One list per row, one cell per column.
    pub rows: Vec<Vec<CellRead>>,
}

/// One cell, as read.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase")]
pub struct CellRead {
    pub value: Value,
    /// What it shows, by its number format.
    pub display: String,
    /// What was typed: a formula, or the value as typed. Absent when empty.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub input: Option<String>,
    /// Its format attributes. Absent when it has none.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub format: Option<CellFormat>,
}

/// What a sheet holds, in short.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase")]
pub struct SheetSummary {
    pub id: String,
    pub name: String,
    pub hidden: bool,
    /// From A1 to the last row and column with anything in them, as Excel's used range.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub used: Option<String>,
    /// How many cells have an input, and how many of those are formulas.
    pub cells: usize,
    pub formulas: usize,
    pub frozen_rows: u32,
    pub frozen_columns: u32,
    /// The merged ranges, by address.
    pub merges: Vec<String>,
    pub tables: Vec<TableSummary>,
    pub charts: Vec<ObjectSummary>,
    pub pivots: Vec<ObjectSummary>,
    pub slicers: Vec<ObjectSummary>,
    pub drawings: Vec<ObjectSummary>,
    /// The defined names on the sheet: those its formulas see first (scoped to it), and the
    /// workbook's whose references are written from it.
    pub names: Vec<NameSummary>,
    /// The filter's range, when it has one.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub filter: Option<String>,
    pub conditional_rules: usize,
    pub validation_ranges: usize,
    pub comments: usize,
    pub notes: usize,
    pub links: usize,
}

/// A table, in short.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase")]
pub struct TableSummary {
    pub id: String,
    pub name: String,
    pub range: String,
    pub has_header: bool,
    pub columns: Vec<String>,
}

/// A chart, pivot table, slicer, drawing: its ID, what it is, and where.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase")]
pub struct ObjectSummary {
    pub id: String,
    /// What kind it is (a chart's kind, a drawing's picture or shape), or its title.
    pub label: String,
    /// The cell it is at or over.
    pub at: String,
}

/// A defined name, in short.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase")]
pub struct NameSummary {
    pub name: String,
    pub refers_to: String,
    /// Whether only this sheet's formulas see it unqualified.
    pub scoped: bool,
}

/// The array formula and the range it spills into, or would if unobstructed.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[serde(rename_all = "camelCase")]
pub struct SpillRange {
    pub range: Range,
    pub formula: String,
    pub blocked: bool,
}

/// The address of a cell taking part in a circular calculation.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[serde(rename_all = "camelCase")]
pub struct CircularReference {
    pub sheet: String,
    pub cell: CellRef,
}

/// A range's address: `B3` for one cell, `A1:D20`, `A:C` for whole columns, `2:4` for rows.
pub fn range_a1(range: Range) -> String {
    let whole_columns = range.start_row == 0 && range.end_row == MAX_ROWS - 1;
    let whole_rows = range.start_col == 0 && range.end_col == MAX_COLS - 1;
    if whole_columns && !whole_rows {
        return format!(
            "{}:{}",
            column_name(range.start_col),
            column_name(range.end_col)
        );
    }
    if whole_rows && !whole_columns {
        return format!("{}:{}", range.start_row + 1, range.end_row + 1);
    }
    let start = CellRef {
        row: range.start_row,
        col: range.start_col,
    }
    .to_a1();
    if range.is_single_cell() {
        return start;
    }
    let end = CellRef {
        row: range.end_row,
        col: range.end_col,
    }
    .to_a1();
    format!("{start}:{end}")
}

/// The range an address names: `B3`, `A1:D20` (either corner first), `A:C`, `2:4`, with or
/// without `$`.
///
/// # Errors
///
/// [`Error::InvalidAddress`] when it is not one, [`Error::OutOfBounds`] past the sheet's end.
pub fn parse_range(address: &str) -> Result<Range, Error> {
    let invalid = || Error::InvalidAddress(address.to_owned());
    let plain: String = address.trim().chars().filter(|&c| c != '$').collect();
    let (first, last) = plain.split_once(':').unwrap_or((&plain, &plain));
    let letters = |part: &str| !part.is_empty() && part.chars().all(|c| c.is_ascii_alphabetic());
    let digits = |part: &str| !part.is_empty() && part.chars().all(|c| c.is_ascii_digit());
    let (a, b) = if letters(first) && letters(last) && plain.contains(':') {
        let column = |part: &str| CellRef::from_a1(&format!("{part}1")).map(|at| at.col);
        let (a, b) = (
            column(first).map_err(|_| invalid())?,
            column(last).map_err(|_| invalid())?,
        );
        (
            CellRef { row: 0, col: a },
            CellRef {
                row: MAX_ROWS - 1,
                col: b,
            },
        )
    } else if digits(first) && digits(last) && plain.contains(':') {
        let row = |part: &str| CellRef::from_a1(&format!("A{part}")).map(|at| at.row);
        let (a, b) = (
            row(first).map_err(|_| invalid())?,
            row(last).map_err(|_| invalid())?,
        );
        (
            CellRef { row: a, col: 0 },
            CellRef {
                row: b,
                col: MAX_COLS - 1,
            },
        )
    } else {
        (CellRef::from_a1(first)?, CellRef::from_a1(last)?)
    };
    Ok(Range {
        start_row: a.row.min(b.row),
        start_col: a.col.min(b.col),
        end_row: a.row.max(b.row),
        end_col: a.col.max(b.col),
    })
}

impl Workbook {
    /// A spill result's anchor formula and outline, including blocked arrays at their anchor.
    ///
    /// # Errors
    ///
    /// When the cell or sheet is unknown.
    pub fn spill_range(&self, sheet: &str, at: CellRef) -> Result<Option<SpillRange>, Error> {
        let sheet = self.sheet_index(sheet)?;
        let at = CellRef::new(at.row, at.col)?;
        Ok(self
            .formulas
            .spill_range(Place { sheet, at })
            .and_then(|(range, blocked)| {
                let anchor = CellRef {
                    row: range.start_row,
                    col: range.start_col,
                };
                self.sheets[sheet]
                    .cells
                    .get_formula(anchor)
                    .map(|input| SpillRange {
                        range,
                        blocked,
                        formula: self.shown_formula(input).into_owned(),
                    })
            }))
    }

    /// A circular reference, preferring the current sheet's first circular cell.
    ///
    /// # Errors
    ///
    /// When no sheet has the ID.
    pub fn circular_reference(&self, sheet: &str) -> Result<Option<CircularReference>, Error> {
        let sheet = self.sheet_index(sheet)?;
        Ok(self
            .formulas
            .circular_reference(sheet)
            .map(|place| CircularReference {
                sheet: self.sheets[place.sheet].id.clone(),
                cell: place.at,
            }))
    }

    /// The ID of a sheet given by its ID or, failing that, its name (without case).
    ///
    /// # Errors
    ///
    /// [`Error::UnknownSheet`] when no sheet has it as ID or name.
    pub fn find_sheet(&self, sheet: &str) -> Result<String, Error> {
        if let Some(found) = self.sheets.iter().find(|s| s.id == sheet) {
            return Ok(found.id.clone());
        }
        self.sheets
            .iter()
            .find(|s| crate::cell::eq_lower(&s.name, sheet))
            .map(|s| s.id.clone())
            .ok_or_else(|| Error::UnknownSheet(sheet.to_owned()))
    }

    /// The values, inputs and formats of a range given by its address (`A1:D20`), on a sheet
    /// given by its ID or name, row by row. Whole rows or columns are read to the used end.
    ///
    /// # Errors
    ///
    /// When there is no such sheet, the address is not one, or the range has more than
    /// [`MAX_READ_CELLS`] cells.
    pub fn read_range(&self, sheet: &str, address: &str) -> Result<RangeRead, Error> {
        let id = self.find_sheet(sheet)?;
        let index = self.sheet_index(&id)?;
        let range = self.clip_whole(index, parse_range(address)?);
        let cells = u64::from(range.end_row - range.start_row + 1)
            * u64::from(range.end_col - range.start_col + 1);
        if cells > MAX_READ_CELLS {
            return Err(Error::Bounds(
                "a read gives at most 100,000 cells: read a smaller range",
            ));
        }
        let data = &self.sheets[index];
        let row_count = (range.end_row - range.start_row + 1) as usize;
        let col_count = (range.end_col - range.start_col + 1) as usize;
        let has_spills = self.formulas.has_anchors();
        let mut cell_iter = data.cells.range(range).peekable();
        let mut buf = [0u8; 32];
        let mut rows = Vec::with_capacity(row_count);
        for row in range.start_row..=range.end_row {
            let mut line = Vec::with_capacity(col_count);
            for col in range.start_col..=range.end_col {
                let at = CellRef { row, col };
                let fmt_ref = data.formats.get(at).map(|&id| self.styles.get(id));
                let number_format = fmt_ref.and_then(|f| f.number_format.as_ref());
                let format = fmt_ref.filter(|f| !f.is_empty()).cloned();
                let next_val = cell_iter.next_if(|&(cell_at, _)| cell_at == at);
                if let Some((_, val)) = next_val {
                    let place = Place { sheet: index, at };
                    let (value, input_str, is_formula) = if val.is_formula() {
                        let raw = data.cells.formula_str(val).unwrap_or_default();
                        (
                            self.formulas.formula_value(place),
                            self.shown_formula(raw).into_owned(),
                            true,
                        )
                    } else {
                        let raw = data.cells.format_val(val, &mut buf);
                        (data.cells.value_of(val), raw.to_owned(), false)
                    };
                    let inherited = match (&value, number_format) {
                        (
                            Value::Number(_),
                            None
                            | Some(crate::NumberFormat {
                                kind: crate::NumberFormatKind::Automatic,
                                ..
                            }),
                        ) if is_formula => {
                            self.formulas
                                .inherited_format(&self.sheets, &self.styles, place)
                        }
                        _ => None,
                    };
                    let effective = inherited.as_ref().or(number_format);
                    let display = crate::numfmt::display(&value, effective).text;
                    line.push(CellRead {
                        value,
                        display,
                        input: Some(input_str),
                        format,
                    });
                } else if has_spills
                    && let Some(value) = self.formulas.spilled(Place { sheet: index, at })
                {
                    let display = crate::numfmt::display(&value, number_format).text;
                    line.push(CellRead {
                        value,
                        display,
                        input: None,
                        format,
                    });
                } else {
                    line.push(CellRead {
                        value: Value::Empty,
                        display: String::new(),
                        input: None,
                        format,
                    });
                }
            }
            rows.push(line);
        }
        Ok(RangeRead {
            sheet: id,
            address: range_a1(range),
            range,
            rows,
        })
    }

    /// What a sheet, given by its ID or name, holds, in short.
    ///
    /// # Errors
    ///
    /// When there is no such sheet.
    pub fn sheet_summary(&self, sheet: &str) -> Result<SheetSummary, Error> {
        let id = self.find_sheet(sheet)?;
        let index = self.sheet_index(&id)?;
        let data = &self.sheets[index];
        let objects = &data.objects;
        let used = self.used_end(index).map(|end| {
            range_a1(Range {
                start_row: 0,
                start_col: 0,
                end_row: end.row,
                end_col: end.col,
            })
        });
        let tables = self
            .tables(&id)?
            .into_iter()
            .map(|table| TableSummary {
                id: table.id,
                name: table.name,
                range: range_a1(table.range),
                has_header: table.has_header,
                columns: table.columns.into_iter().map(|c| c.name).collect(),
            })
            .collect();
        let [charts, pivots, slicers, drawings] = summed_objects(data);
        let names = self
            .defined_names()
            .into_iter()
            .filter(|name| name.scope.as_deref() == Some(id.as_str()) || name.sheet == id)
            .map(|name| NameSummary {
                scoped: name.scope.is_some(),
                name: name.name,
                refers_to: name.refers_to,
            })
            .collect();
        Ok(SheetSummary {
            name: data.name.clone(),
            hidden: data.hidden,
            used,
            cells: data.cells.len(),
            formulas: data.cells.formula_count(),
            frozen_rows: data.rows.frozen,
            frozen_columns: data.columns.frozen,
            merges: data.merges.iter().copied().map(range_a1).collect(),
            tables,
            charts,
            pivots,
            slicers,
            drawings,
            names,
            filter: objects.filter.as_ref().map(|f| range_a1(f.range)),
            conditional_rules: objects.conditional_rules.len(),
            validation_ranges: data.validation.len(),
            comments: objects.comments.len(),
            notes: objects.notes.len(),
            links: objects.links.len(),
            id,
        })
    }
}

/// A sheet's charts, pivot tables, slicers, and drawings, in short.
fn summed_objects(data: &crate::sheet::Sheet) -> [Vec<ObjectSummary>; 4] {
    let objects = &data.objects;
    let cell = |row: u32, col: u32| CellRef { row, col }.to_a1();
    let kind = |kind: ChartKind| {
        serde_json::to_string(&kind)
            .ok()
            .map(|v| v.trim_matches('"').to_owned())
            .unwrap_or_default()
    };
    let charts = objects
        .charts
        .iter()
        .map(|chart| ObjectSummary {
            id: chart.id.clone(),
            label: chart
                .spec
                .title
                .clone()
                .unwrap_or_else(|| kind(chart.spec.kind)),
            at: cell(chart.anchor.row, chart.anchor.col),
        })
        .collect();
    let insert = &objects.insert;
    let pivots = insert
        .pivots
        .iter()
        .map(|pivot| ObjectSummary {
            id: pivot.id.clone(),
            label: "pivot table".into(),
            at: cell(pivot.anchor.row, pivot.anchor.col),
        })
        .collect();
    let slicers = insert
        .slicers
        .iter()
        .map(|slicer| ObjectSummary {
            id: slicer.id.clone(),
            label: "slicer".into(),
            at: cell(slicer.anchor.row, slicer.anchor.col),
        })
        .collect();
    let drawings = insert
        .drawings
        .iter()
        .map(|drawing| ObjectSummary {
            id: drawing.id.clone(),
            label: match &drawing.content {
                DrawingContent::Picture { .. } => "picture".into(),
                DrawingContent::Shape { shape, .. } => format!("shape: {shape}"),
                DrawingContent::TextBox { .. } => "text box".into(),
                DrawingContent::Ink { .. } => "ink stroke".into(),
            },
            at: match drawing.placement {
                DrawingPlacement::InCell { cell: at } => at.to_a1(),
                DrawingPlacement::OverCells { anchor, .. } => cell(anchor.row, anchor.col),
            },
        })
        .collect();
    [charts, pivots, slicers, drawings]
}
