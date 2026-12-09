//! Narrow reads of a sheet's cells, for an app that keeps a copy of them in step with edits
//! instead of reading the whole sheet again: the cells of an area, and the cells whose values
//! formulas work out (the only ones that can change outside what an edit reports it changed).

use crate::formula::Place;
use crate::{CellRef, CellView, Error, MAX_COLS, MAX_ROWS, Range, Value, Workbook};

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
        usual_ooxml::sort::sort_by_key(&mut spilled, |(at, _)| *at);
        let est = (inputs.len() + spilled.len())
            .saturating_mul(30)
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
        let mut take = |(&at, input): (&CellRef, &crate::cell::CellStr)| {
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

    /// Streams the cells of `area` on `sheet` directly into the compact wire JSON array format.
    ///
    /// # Errors
    ///
    /// [`Error::UnknownSheet`] when no sheet has the ID.
    ///
    /// # Panics
    ///
    /// Never panics: compact cell JSON is always valid UTF-8.
    pub fn cells_in_compact(&self, sheet: &str, area: Range) -> Result<String, Error> {
        self.sheet_index(sheet)?;
        // An area given from outside may be backwards: it holds no cells.
        if area.start_row > area.end_row || area.start_col > area.end_col {
            return Ok(Self::encode_cells_compact(&[]));
        }
        let cells = self.cells_in(sheet, area)?;
        Ok(Self::encode_cells_compact(&cells))
    }

    /// The last row and column on `sheet` with anything in them (an input, spilled value, merge,
    /// or non-whole-axis format). `None` when empty.
    ///
    /// # Errors
    ///
    /// [`Error::UnknownSheet`] when no sheet has the ID.
    pub fn used_end_of(&self, sheet: &str) -> Result<Option<CellRef>, Error> {
        let index = self.sheet_index(sheet)?;
        Ok(self.used_end(index))
    }

    /// The first column strictly after `col` in `row` that holds an input or spilled value.
    ///
    /// # Errors
    ///
    /// [`Error::UnknownSheet`] when no sheet has the ID.
    pub fn next_input_col(&self, sheet: &str, row: u32, col: u32) -> Result<Option<u32>, Error> {
        let index = self.sheet_index(sheet)?;
        let Some(next_col) = col.checked_add(1) else {
            return Ok(None);
        };
        if next_col >= MAX_COLS {
            return Ok(None);
        }
        let first = CellRef { row, col: next_col };
        let last = CellRef {
            row,
            col: MAX_COLS - 1,
        };
        let mut found = self.sheets[index]
            .cells
            .range(first..=last)
            .next()
            .map(|(at, _)| at.col);
        for (at, _) in self.formulas.spilled_cells(index) {
            if at.row == row && at.col >= next_col {
                found = Some(found.map_or(at.col, |best| best.min(at.col)));
            }
        }
        Ok(found)
    }

    /// Ctrl+Arrow jump from `from` along rows (`by_row = true`) or columns (`by_row = false`),
    /// matching `CellIndex.jump` semantics.
    ///
    /// # Errors
    ///
    /// [`Error::UnknownSheet`] when no sheet has the ID, [`Error::OutOfBounds`] when `from` is
    /// past the sheet.
    pub fn jump_cell(
        &self,
        sheet: &str,
        from: CellRef,
        by_row: bool,
        forward: bool,
        count: u32,
    ) -> Result<CellRef, Error> {
        let index = self.sheet_index(sheet)?;
        CellRef::new(from.row, from.col)?;
        let edge = if forward { count.saturating_sub(1) } else { 0 };
        if !by_row {
            let mut cols: Vec<u32> = self.sheets[index]
                .cells
                .range(
                    CellRef {
                        row: from.row,
                        col: 0,
                    }..=CellRef {
                        row: from.row,
                        col: MAX_COLS - 1,
                    },
                )
                .map(|(at, _)| at.col)
                .collect();
            let spilled = self.formulas.spilled_cells(index);
            if !spilled.is_empty() {
                for (at, _) in spilled {
                    if at.row == from.row {
                        cols.push(at.col);
                    }
                }
                usual_ooxml::sort::sort(&mut cols);
                cols.dedup();
            }
            let target = jump_in_sorted(&cols, from.col, forward, edge);
            return Ok(CellRef {
                row: from.row,
                col: target,
            });
        }
        let has = |row: u32| self.has_occupied_at(index, row, from.col);
        let occupied = has(from.row);
        let neighbor = if forward {
            from.row.checked_add(1).filter(|&r| r < count)
        } else {
            from.row.checked_sub(1)
        };
        if occupied && let Some(mut cur) = neighbor.filter(|&r| has(r)) {
            loop {
                let next = if forward {
                    cur.checked_add(1).filter(|&r| r < count)
                } else {
                    cur.checked_sub(1)
                };
                if let Some(r) = next
                    && has(r)
                {
                    cur = r;
                } else {
                    break;
                }
            }
            return Ok(CellRef {
                row: cur,
                col: from.col,
            });
        }
        let inputs = &self.sheets[index].cells;
        let mut best: Option<u32> = if forward {
            from.row
                .checked_add(1)
                .filter(|&r| r < count)
                .and_then(|start| {
                    inputs
                        .range(CellRef { row: start, col: 0 }..)
                        .find(|(at, _)| at.col == from.col && at.row < count)
                        .map(|(at, _)| at.row)
                })
        } else {
            inputs
                .range(
                    ..CellRef {
                        row: from.row,
                        col: 0,
                    },
                )
                .rev()
                .find(|(at, _)| at.col == from.col)
                .map(|(at, _)| at.row)
        };
        for (at, _) in self.formulas.spilled_cells(index) {
            if at.col != from.col {
                continue;
            }
            if forward && at.row > from.row && at.row < count {
                best = Some(best.map_or(at.row, |b| b.min(at.row)));
            } else if !forward && at.row < from.row {
                best = Some(best.map_or(at.row, |b| b.max(at.row)));
            }
        }
        Ok(CellRef {
            row: best.unwrap_or(edge),
            col: from.col,
        })
    }

    /// Expands a rectangle around `active` to its contiguous data region (Ctrl+A / Filter).
    ///
    /// # Errors
    ///
    /// [`Error::UnknownSheet`] when no sheet has the ID, [`Error::OutOfBounds`] when `active` is
    /// past the sheet.
    pub fn current_region(&self, sheet: &str, active: CellRef) -> Result<Range, Error> {
        let index = self.sheet_index(sheet)?;
        CellRef::new(active.row, active.col)?;
        let spilled = self.formulas.spilled_cells(index);
        let mut range = Range {
            start_row: active.row,
            start_col: active.col,
            end_row: active.row,
            end_col: active.col,
        };
        loop {
            let before = range;
            if range.start_row > 0
                && self.row_has_any(
                    index,
                    &spilled,
                    range.start_row - 1,
                    range.start_col,
                    range.end_col,
                )
            {
                range.start_row -= 1;
            }
            if range.end_row + 1 < MAX_ROWS
                && self.row_has_any(
                    index,
                    &spilled,
                    range.end_row + 1,
                    range.start_col,
                    range.end_col,
                )
            {
                range.end_row += 1;
            }
            if range.start_col > 0
                && self.col_has_any(
                    index,
                    &spilled,
                    range.start_col - 1,
                    range.start_row,
                    range.end_row,
                )
            {
                range.start_col -= 1;
            }
            if range.end_col + 1 < MAX_COLS
                && self.col_has_any(
                    index,
                    &spilled,
                    range.end_col + 1,
                    range.start_row,
                    range.end_row,
                )
            {
                range.end_col += 1;
            }
            if range == before {
                return Ok(range);
            }
        }
    }

    fn has_occupied_at(&self, index: usize, row: u32, col: u32) -> bool {
        let at = CellRef { row, col };
        self.sheets[index].cells.contains_key(&at)
            || self.formulas.spilled(Place { sheet: index, at }).is_some()
    }

    fn row_has_any(
        &self,
        index: usize,
        spilled: &[(CellRef, Value)],
        row: u32,
        start_col: u32,
        end_col: u32,
    ) -> bool {
        let first = CellRef {
            row,
            col: start_col,
        };
        let last = CellRef { row, col: end_col };
        if self.sheets[index]
            .cells
            .range(first..=last)
            .next()
            .is_some()
        {
            return true;
        }
        spilled
            .iter()
            .any(|(at, _)| at.row == row && at.col >= start_col && at.col <= end_col)
    }

    fn col_has_any(
        &self,
        index: usize,
        spilled: &[(CellRef, Value)],
        col: u32,
        start_row: u32,
        end_row: u32,
    ) -> bool {
        let cells = &self.sheets[index].cells;
        if end_row.saturating_sub(start_row) < 64 {
            for row in start_row..=end_row {
                if cells.contains_key(&CellRef { row, col }) {
                    return true;
                }
            }
        } else if cells
            .range(
                CellRef {
                    row: start_row,
                    col,
                }..=CellRef { row: end_row, col },
            )
            .any(|(at, _)| at.col == col)
        {
            return true;
        }
        spilled
            .iter()
            .any(|(at, _)| at.col == col && at.row >= start_row && at.row <= end_row)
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
            usual_ooxml::sort::sort_by_key(cells, |cell| (cell.row, cell.col));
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

fn jump_in_sorted(values: &[u32], start: u32, forward: bool, edge: u32) -> u32 {
    let idx = values.partition_point(|&v| v < start);
    let occupied = values.get(idx).copied() == Some(start);
    if forward {
        let next = idx + usize::from(occupied);
        let Some(&first) = values.get(next) else {
            return edge;
        };
        if occupied && first == start.saturating_add(1) {
            let mut end = next;
            while end + 1 < values.len() && values[end + 1] == values[end] + 1 {
                end += 1;
            }
            values[end]
        } else {
            first
        }
    } else {
        let Some(prev) = idx.checked_sub(1) else {
            return edge;
        };
        let first = values[prev];
        if occupied && first.saturating_add(1) == start {
            let mut end = prev;
            while end > 0 && values[end - 1] + 1 == values[end] {
                end -= 1;
            }
            values[end]
        } else {
            first
        }
    }
}

fn push_u32(buf: &mut Vec<u8>, mut n: u32) {
    if n < 10 {
        #[allow(clippy::cast_possible_truncation)]
        buf.push(b'0' + n as u8);
        return;
    }
    let mut tmp = [0u8; 10];
    let mut i = 10;
    while n > 0 {
        i -= 1;
        #[allow(clippy::cast_possible_truncation)]
        {
            tmp[i] = b'0' + (n % 10) as u8;
        }
        n /= 10;
    }
    buf.extend_from_slice(&tmp[i..]);
}

fn push_json_str(buf: &mut Vec<u8>, s: &str) {
    if s.bytes().any(|b| b < 0x20 || b == b'"' || b == b'\\') {
        serde_json::to_writer(&mut *buf, s).expect("json string");
    } else {
        buf.push(b'"');
        buf.extend_from_slice(s.as_bytes());
        buf.push(b'"');
    }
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
        push_json_str(buf, &cell.input);
    }
    match (kind, num_val, text_val, err_val) {
        (1, Some(n), _, _) => {
            buf.push(b',');
            if n.is_finite()
                && n.fract() == 0.0
                && !n.is_sign_negative()
                && n <= f64::from(u32::MAX)
            {
                #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
                push_u32(buf, n as u32);
            } else {
                serde_json::to_writer(&mut *buf, &n).expect("json number");
            }
        }
        (2, _, Some(s), _) if !input_flag => {
            buf.push(b',');
            push_json_str(buf, s);
        }
        (5, _, _, Some(e)) => {
            buf.push(b',');
            serde_json::to_writer(&mut *buf, &e).expect("json error");
        }
        _ => {}
    }
    if !display_eq_input && !display_eq_int {
        buf.push(b',');
        push_json_str(buf, &cell.display);
    }
    if let Some(color) = &cell.color {
        buf.push(b',');
        push_json_str(buf, color);
    }
    if let Some(fill) = &cell.fill {
        buf.push(b',');
        serde_json::to_writer(&mut *buf, fill).expect("json fill");
    }
}
