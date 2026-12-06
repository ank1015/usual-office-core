//! Narrow reads of a sheet's cells, for an app that keeps a copy of them in step with edits
//! instead of reading the whole sheet again: the cells of an area, and the cells whose values
//! formulas work out (the only ones that can change outside what an edit reports it changed).

use std::io::Write;

use crate::formula::Place;
use crate::{CellRef, CellView, Error, Range, Value, Workbook};

/// Up to this many rows, an area is read row by row; a taller one in one pass over its rows.
const ROW_BY_ROW: u32 = 4096;

/// Formula and spill changes on one sheet since the last drain.
#[derive(Debug, Default)]
pub struct RecalcChanges {
    /// True when the formula index was rebuilt and the caller must re-read the sheet whole.
    pub all: bool,
    /// Formula cells on this sheet whose value or hyperlink changed.
    pub places: Vec<CellRef>,
    /// Regions on this sheet whose spilled footprint changed.
    pub spills: Vec<Range>,
}

impl Workbook {
    /// Turns incremental formula-change logging on or off (for `OpenCells`).
    pub fn track_recalc(&mut self, enabled: bool) {
        self.formulas.track_recalc(enabled);
    }

    /// Drains formula/spill changes recorded since the last call, filtered to `sheet`.
    ///
    /// # Errors
    ///
    /// [`Error::UnknownSheet`] when no sheet has the ID.
    pub fn take_recalc_changes(&mut self, sheet: &str) -> Result<RecalcChanges, Error> {
        let index = self.sheet_index(sheet)?;
        let Some(log) = self.formulas.take_recalc_log() else {
            return Ok(RecalcChanges {
                all: true,
                ..Default::default()
            });
        };
        if log.all {
            return Ok(RecalcChanges {
                all: true,
                ..Default::default()
            });
        }
        let mut places: Vec<CellRef> = log
            .places
            .into_iter()
            .filter(|p| p.sheet == index)
            .map(|p| p.at)
            .collect();
        if !log.format_areas.is_empty() {
            places.extend(self.formulas.dependents_on_sheet(index, &log.format_areas));
        }
        let spills = log
            .spills
            .into_iter()
            .filter(|a| a.sheet == index)
            .map(|a| Range {
                start_row: a.first.row,
                start_col: a.first.col,
                end_row: a.last.row,
                end_col: a.last.col,
            })
            .collect();
        Ok(RecalcChanges {
            all: false,
            places,
            spills,
        })
    }

    /// Streams every cell of `sheet` directly into the compact wire JSON array, without
    /// materializing an intermediate `Vec<CellView>`.
    ///
    /// # Errors
    ///
    /// [`Error::UnknownSheet`] when no sheet has the ID.
    ///
    /// # Panics
    ///
    /// Never panics: compact cell JSON is always valid UTF-8.
    pub fn open_cells_compact(&self, sheet: &str) -> Result<String, Error> {
        let index = self.sheet_index(sheet)?;
        let inputs = &self.sheets[index].cells;
        let mut spilled = self.formulas.spilled_cells(index);
        spilled.sort_by_key(|(at, _)| *at);
        let est = (inputs.len() + spilled.len())
            .saturating_mul(24)
            .saturating_add(16);
        let mut buf = Vec::with_capacity(est);
        buf.push(b'[');
        let mut first = true;
        let mut in_iter = inputs.iter().peekable();
        let mut sp_iter = spilled.into_iter().peekable();
        loop {
            match (in_iter.peek(), sp_iter.peek()) {
                (Some(&(&at_in, input)), Some(&(at_sp, _))) => {
                    if at_in <= at_sp {
                        in_iter.next();
                        let view = self.view(
                            Place {
                                sheet: index,
                                at: at_in,
                            },
                            input,
                        );
                        write_cell_compact(&mut buf, &view, &mut first);
                    } else {
                        let (at_sp, val) = sp_iter.next().expect("peeked");
                        let view = self.shown(
                            Place {
                                sheet: index,
                                at: at_sp,
                            },
                            "",
                            val,
                        );
                        write_cell_compact(&mut buf, &view, &mut first);
                    }
                }
                (Some(&(&at_in, input)), None) => {
                    in_iter.next();
                    let view = self.view(
                        Place {
                            sheet: index,
                            at: at_in,
                        },
                        input,
                    );
                    write_cell_compact(&mut buf, &view, &mut first);
                }
                (None, Some(_)) => {
                    let (at_sp, val) = sp_iter.next().expect("peeked");
                    let view = self.shown(
                        Place {
                            sheet: index,
                            at: at_sp,
                        },
                        "",
                        val,
                    );
                    write_cell_compact(&mut buf, &view, &mut first);
                }
                (None, None) => break,
            }
        }
        buf.push(b']');
        Ok(String::from_utf8(buf).expect("compact cell JSON is UTF-8"))
    }

    /// Encodes a slice of `CellView`s in the same compact wire JSON array format.
    ///
    /// # Panics
    ///
    /// Never panics: compact cell JSON is always valid UTF-8.
    pub fn encode_cells_compact(cells: &[CellView]) -> String {
        let mut buf = Vec::with_capacity(cells.len().saturating_mul(24).saturating_add(16));
        buf.push(b'[');
        let mut first = true;
        for cell in cells {
            write_cell_compact(&mut buf, cell, &mut first);
        }
        buf.push(b']');
        String::from_utf8(buf).expect("compact cell JSON is UTF-8")
    }
    /// The cells of an area of a sheet as [`Workbook::cells`] gives them: those with an input
    /// and those showing a spilled value, in row and then column order.
    ///
    /// # Errors
    ///
    /// [`Error::UnknownSheet`] when no sheet has the ID.
    pub fn cells_in(&self, sheet: &str, area: Range) -> Result<Vec<CellView>, Error> {
        let index = self.sheet_index(sheet)?;
        let inputs = &self.sheets[index].cells;
        let mut cells = Vec::new();
        let mut take = |(&at, input): (&CellRef, &String)| {
            if at.col >= area.start_col && at.col <= area.end_col {
                cells.push(self.view(Place { sheet: index, at }, input));
            }
        };
        if area.end_row.saturating_sub(area.start_row) < ROW_BY_ROW {
            for row in area.start_row..=area.end_row {
                let first = CellRef {
                    row,
                    col: area.start_col,
                };
                let last = CellRef {
                    row,
                    col: area.end_col,
                };
                inputs.range(first..=last).for_each(&mut take);
            }
        } else {
            let first = CellRef {
                row: area.start_row,
                col: 0,
            };
            let last = CellRef {
                row: area.end_row,
                col: u32::MAX,
            };
            inputs.range(first..=last).for_each(&mut take);
        }
        self.add_spilled(index, Some(area), &mut cells);
        Ok(cells)
    }

    /// The cells of a sheet whose values formulas work out, as [`Workbook::cells`] gives them:
    /// those with a formula and those showing a spilled value, in row and then column order.
    /// An edit can change what these show anywhere; other cells change only where it says
    /// ([`crate::Changed`]).
    ///
    /// # Errors
    ///
    /// [`Error::UnknownSheet`] when no sheet has the ID.
    pub fn computed_cells(&self, sheet: &str) -> Result<Vec<CellView>, Error> {
        let index = self.sheet_index(sheet)?;
        let inputs = &self.sheets[index].cells;
        let mut cells: Vec<CellView> = self
            .formulas
            .formula_cells(index)
            .filter_map(|at| {
                let input = inputs.get(&at)?;
                Some(self.view(Place { sheet: index, at }, input))
            })
            .collect();
        self.add_spilled(index, None, &mut cells);
        Ok(cells)
    }

    /// Adds the spilled values (in `area`, when given) to cells in order, keeping the order.
    fn add_spilled(&self, sheet: usize, area: Option<Range>, cells: &mut Vec<CellView>) {
        let spilled = self.formulas.spilled_cells(sheet);
        let id = &self.sheets[sheet].id;
        let before = cells.len();
        cells.extend(
            spilled
                .into_iter()
                .filter(|(at, _)| area.is_none_or(|area| area.has(*at)))
                .filter_map(|(at, _)| self.cell(id, at.row, at.col).ok().flatten()),
        );
        if cells.len() > before {
            cells.sort_by_key(|cell| (cell.row, cell.col));
        }
    }
}

/// True when `n` is a safe JS integer (excluding `-0.0`) whose base-10 string equals `text`.
fn safe_int_matches(n: f64, text: &str) -> bool {
    if !n.is_finite()
        || n.fract() != 0.0
        || n.abs() > 9_007_199_254_740_991.0
        || (n == 0.0 && n.is_sign_negative())
    {
        return false;
    }
    #[allow(clippy::cast_possible_truncation)]
    let i = n as i64;
    let bytes = text.as_bytes();
    if bytes.is_empty() || bytes.len() > 17 {
        return false;
    }
    let (neg, digits) = if bytes[0] == b'-' {
        (true, &bytes[1..])
    } else {
        (false, bytes)
    };
    if digits.is_empty() || (digits.len() > 1 && digits[0] == b'0') {
        return false;
    }
    if neg != (i < 0) {
        return false;
    }
    let mut acc: u64 = 0;
    for &b in digits {
        if !b.is_ascii_digit() {
            return false;
        }
        acc = acc * 10 + u64::from(b - b'0');
    }
    acc == i.unsigned_abs()
}

fn push_u32(buf: &mut Vec<u8>, n: u32) {
    let _ = write!(buf, "{n}");
}

fn write_cell_compact(buf: &mut Vec<u8>, cell: &CellView, first: &mut bool) {
    if *first {
        *first = false;
    } else {
        buf.push(b',');
    }
    let (kind, input_flag, num_val, text_val, err_val): (
        u32,
        bool,
        Option<f64>,
        Option<&str>,
        Option<crate::FormulaError>,
    ) = match &cell.value {
        Value::Empty => (0, cell.input.is_empty(), None, None, None),
        Value::Number(n) => (1, safe_int_matches(*n, &cell.input), Some(*n), None, None),
        Value::Text(s) => (2, s == &cell.input, None, Some(s.as_str()), None),
        Value::Bool(true) => (3, cell.input == "TRUE", None, None, None),
        Value::Bool(false) => (4, cell.input == "FALSE", None, None, None),
        Value::Error(e) => (5, false, None, None, Some(*e)),
    };
    let mut tag = kind;
    if input_flag {
        tag |= 8;
    }
    let display_eq_input = cell.display == cell.input;
    let display_eq_int =
        !display_eq_input && num_val.is_some_and(|n| safe_int_matches(n, &cell.display));
    if display_eq_input {
        tag |= 16;
    } else if display_eq_int {
        tag |= 32;
    }
    match cell.formatted_number {
        Some(true) => tag |= 64,
        Some(false) => tag |= 128,
        None => {}
    }
    if cell.color.is_some() {
        tag |= 256;
    }
    if cell.fill.is_some() {
        tag |= 512;
    }
    push_u32(buf, cell.row);
    buf.push(b',');
    push_u32(buf, cell.col);
    buf.push(b',');
    push_u32(buf, tag);
    let emit_input = kind == 2 || kind == 5 || !input_flag;
    if emit_input {
        buf.push(b',');
        serde_json::to_writer(&mut *buf, &cell.input).expect("json string");
    }
    match (kind, num_val, text_val, err_val) {
        (1, Some(n), _, _) => {
            buf.push(b',');
            serde_json::to_writer(&mut *buf, &n).expect("json number");
        }
        (2, _, Some(s), _) if !input_flag => {
            buf.push(b',');
            serde_json::to_writer(&mut *buf, s).expect("json string");
        }
        (5, _, _, Some(e)) => {
            buf.push(b',');
            serde_json::to_writer(&mut *buf, &e).expect("json error");
        }
        _ => {}
    }
    if !display_eq_input && !display_eq_int {
        buf.push(b',');
        serde_json::to_writer(&mut *buf, &cell.display).expect("json string");
    }
    if let Some(color) = &cell.color {
        buf.push(b',');
        serde_json::to_writer(&mut *buf, color).expect("json string");
    }
    if let Some(fill) = &cell.fill {
        buf.push(b',');
        serde_json::to_writer(&mut *buf, fill).expect("json fill");
    }
}
