//! Lookup and reference functions. `INDEX`, `OFFSET` and `INDIRECT` give references, whose cells
//! are worked out only when something uses their values.

use std::cmp::Ordering;
use std::rc::Rc;

use crate::cell::column_name;
use crate::{CellRef, FormulaError as Code, MAX_COLS, MAX_ROWS, Value};

use super::super::engine::IndexedLookup;
use super::super::eval::{Array, Operand, Result, count};
use super::super::{Area, Expr, Formula, name_char};
use super::criteria::{has_wildcards, wildcard_match};
use super::{Call, Grid, array, coordinate, num, val, whole};

/// How a search compares the key with each value.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Mode {
    Exact {
        wildcards: bool,
    },
    /// The key, or else the largest value below it.
    Below,
    /// The key, or else the smallest value above it.
    Above,
    /// In values sorted ascending, the last that is not above the key.
    Ascending,
    /// In values sorted descending, the last that is not below the key.
    Descending,
}

fn equal_prepared(key: &Value, key_lower: Option<&str>, value: &Value, wildcards: bool) -> bool {
    match (key, value) {
        (Value::Number(a), Value::Number(b)) => a.partial_cmp(b) == Some(Ordering::Equal),
        (Value::Bool(a), Value::Bool(b)) => a == b,
        (Value::Text(_), Value::Text(b)) => {
            let a = key_lower.expect("lowercase key prepared for text");
            if wildcards && has_wildcards(a) {
                wildcard_match(a, &b.to_lowercase())
            } else if a.is_ascii() && b.is_ascii() {
                a.eq_ignore_ascii_case(b)
            } else {
                a == b.to_lowercase()
            }
        }
        _ => false,
    }
}

/// How a value compares with the key, when they are of one kind.
fn order_prepared(value: &Value, key: &Value, key_lower: Option<&str>) -> Option<Ordering> {
    match (value, key) {
        (Value::Number(a), Value::Number(b)) => a.partial_cmp(b),
        (Value::Bool(a), Value::Bool(b)) => Some(a.cmp(b)),
        (Value::Text(a), Value::Text(_)) => {
            let b = key_lower.expect("lowercase key prepared for text");
            Some(a.to_lowercase().as_str().cmp(b))
        }
        _ => None,
    }
}

/// How two values compare, when they are of one kind.
fn order(value: &Value, key: &Value) -> Option<Ordering> {
    match (value, key) {
        (Value::Number(a), Value::Number(b)) => a.partial_cmp(b),
        (Value::Bool(a), Value::Bool(b)) => Some(a.cmp(b)),
        (Value::Text(a), Value::Text(b)) => Some(crate::cell::cmp_lower(a, b)),
        _ => None,
    }
}

/// The index of the key in values, searched first to last or, `reverse`, last to first.
fn search(values: &[Value], key: &Value, mode: Mode, reverse: bool) -> Option<usize> {
    let key_lower = match key {
        Value::Text(s) => Some(s.to_lowercase()),
        _ => None,
    };
    let kl = key_lower.as_deref();
    match mode {
        Mode::Exact { wildcards } => {
            if reverse {
                (0..values.len())
                    .rev()
                    .find(|&i| equal_prepared(key, kl, &values[i], wildcards))
            } else {
                (0..values.len()).find(|&i| equal_prepared(key, kl, &values[i], wildcards))
            }
        }
        Mode::Below | Mode::Above => {
            let wanted = if mode == Mode::Below {
                Ordering::Less
            } else {
                Ordering::Greater
            };
            let mut best: Option<usize> = None;
            let mut step = |i: usize| -> Option<usize> {
                let value = &values[i];
                if equal_prepared(key, kl, value, false) {
                    return Some(i);
                }
                if order_prepared(value, key, kl) == Some(wanted)
                    && best.is_none_or(|b| order(value, &values[b]) == Some(wanted.reverse()))
                {
                    best = Some(i);
                }
                None
            };
            if reverse {
                for i in (0..values.len()).rev() {
                    if let Some(hit) = step(i) {
                        return Some(hit);
                    }
                }
            } else {
                for i in 0..values.len() {
                    if let Some(hit) = step(i) {
                        return Some(hit);
                    }
                }
            }
            best
        }
        Mode::Ascending | Mode::Descending => {
            let stop = if mode == Mode::Ascending {
                Ordering::Greater
            } else {
                Ordering::Less
            };
            let mut last = None;
            for (i, value) in values.iter().enumerate() {
                match order_prepared(value, key, kl) {
                    Some(ord) if ord == stop => break,
                    Some(_) => last = Some(i),
                    None => {}
                }
            }
            last
        }
    }
}

/// Fast-path O(1) exact lookup over a ready 1D range, falling back to `search` otherwise.
fn try_indexed_exact(
    c: &Call,
    slice: Area,
    key: &Value,
    mode: Mode,
    reverse: bool,
) -> IndexedLookup {
    let Mode::Exact { wildcards } = mode else {
        return IndexedLookup::Unindexed;
    };
    if wildcards && matches!(key, Value::Text(s) if has_wildcards(s)) {
        return IndexedLookup::Unindexed;
    }
    c.book.lookup_exact_1d(slice, key, reverse)
}

/// One column of a grid, as values.
fn column_of(c: &Call, grid: &Grid, col: usize) -> Result<Vec<Value>> {
    let (rows, _) = grid.used(c.book);
    match grid {
        Grid::Range(area) => {
            let col = u32::try_from(col).map_err(|_| Code::Reference)?;
            let slice = Area {
                first: CellRef {
                    row: area.first.row,
                    col: area.first.col + col,
                },
                last: CellRef {
                    row: area.first.row + u32::try_from(rows).unwrap_or(1) - 1,
                    col: area.first.col + col,
                },
                ..*area
            };
            Ok(Grid::Range(slice).to_array(c.book)?.values.clone())
        }
        _ => Ok((0..rows).map(|r| grid.get(c.book, r, col)).collect()),
    }
}

/// One row of a grid, as values.
fn row_of(c: &Call, grid: &Grid, row: usize) -> Result<Vec<Value>> {
    let (_, cols) = grid.used(c.book);
    match grid {
        Grid::Range(area) => {
            let row = u32::try_from(row).map_err(|_| Code::Reference)?;
            let slice = Area {
                first: CellRef {
                    row: area.first.row + row,
                    col: area.first.col,
                },
                last: CellRef {
                    row: area.first.row + row,
                    col: area.first.col + u32::try_from(cols).unwrap_or(1) - 1,
                },
                ..*area
            };
            Ok(Grid::Range(slice).to_array(c.book)?.values.clone())
        }
        _ => Ok((0..cols).map(|col| grid.get(c.book, row, col)).collect()),
    }
}

/// The values of a grid of one row or one column. `None` for one of more of both.
fn vector(c: &Call, grid: &Grid) -> Result<Option<Vec<Value>>> {
    if grid.cols() == 1 {
        column_of(c, grid, 0).map(Some)
    } else if grid.rows() == 1 {
        row_of(c, grid, 0).map(Some)
    } else {
        Ok(None)
    }
}

fn found(value: Value) -> Result<Operand> {
    val(Ok(value))
}

fn table_lookup(c: &Call, vertical: bool) -> Result<Operand> {
    let key = c.value(0);
    let grid = c.grid(1);
    let index = c.num(2)?;
    let sorted = c.truth_or(3, true)?;
    if index < 1.0 {
        return Err(Code::Value);
    }
    let index = whole(index).unwrap_or(usize::MAX) - 1;
    let size = if vertical { grid.cols() } else { grid.rows() };
    if index >= size {
        return Err(Code::Reference);
    }
    let mode = if sorted {
        Mode::Ascending
    } else {
        Mode::Exact { wildcards: true }
    };
    let fast = if let Grid::Range(area) = &grid {
        let slice = if vertical {
            Area {
                last: CellRef {
                    row: area.last.row,
                    col: area.first.col,
                },
                ..*area
            }
        } else {
            Area {
                last: CellRef {
                    row: area.first.row,
                    col: area.last.col,
                },
                ..*area
            }
        };
        try_indexed_exact(c, slice, &key, mode, false)
    } else {
        IndexedLookup::Unindexed
    };
    let at = match fast {
        IndexedLookup::Hit(pos) => Some(pos),
        IndexedLookup::Miss => None,
        IndexedLookup::Unindexed => {
            let keys = if vertical {
                column_of(c, &grid, 0)?
            } else {
                row_of(c, &grid, 0)?
            };
            search(&keys, &key, mode, false)
        }
    }
    .ok_or(Code::NotAvailable)?;
    found(if vertical {
        grid.get(c.book, at, index)
    } else {
        grid.get(c.book, index, at)
    })
}

pub(super) fn vlookup(c: &mut Call) -> Result<Operand> {
    table_lookup(c, true)
}

pub(super) fn hlookup(c: &mut Call) -> Result<Operand> {
    table_lookup(c, false)
}

pub(super) fn lookup(c: &mut Call) -> Result<Operand> {
    let key = c.value(0);
    let grid = c.grid(1);
    let (keys, results) = if c.has(2) {
        let keys = vector(c, &grid)?.ok_or(Code::NotAvailable)?;
        let results = vector(c, &c.grid(2))?.ok_or(Code::NotAvailable)?;
        (keys, results)
    } else if grid.cols() > grid.rows() {
        (row_of(c, &grid, 0)?, row_of(c, &grid, grid.rows() - 1)?)
    } else {
        (
            column_of(c, &grid, 0)?,
            column_of(c, &grid, grid.cols() - 1)?,
        )
    };
    let at = search(&keys, &key, Mode::Ascending, false).ok_or(Code::NotAvailable)?;
    found(results.get(at).cloned().ok_or(Code::Reference)?)
}

/// A 1-based index argument, 0 for all; negative is `#VALUE!`.
fn index_arg(c: &Call, i: usize) -> Result<usize> {
    let n = c.num_or(i, 0.0)?;
    if n < 0.0 {
        return Err(Code::Value);
    }
    Ok(whole(n).unwrap_or(usize::MAX))
}

pub(super) fn index(c: &mut Call) -> Result<Operand> {
    let area = index_arg(c, 3)?;
    let grid = match &c.args[0] {
        Operand::Union(areas) => {
            c.grid_of(areas.get(area.saturating_sub(1)).ok_or(Code::Reference)?)
        }
        _ if area <= 1 => c.grid(0),
        _ => return Err(Code::Reference),
    };
    if let Grid::Value(Value::Error(code)) = grid {
        return Err(code);
    }
    let (mut row, mut col) = (index_arg(c, 1)?, index_arg(c, 2)?);
    // A single row's one index is a column.
    if grid.rows() == 1 && grid.cols() > 1 && !c.has(2) {
        (row, col) = (0, row);
    }
    if row > grid.rows() || col > grid.cols() {
        return Err(Code::Reference);
    }
    let rows = if row == 0 {
        0..grid.rows()
    } else {
        row - 1..row
    };
    let cols = if col == 0 {
        0..grid.cols()
    } else {
        col - 1..col
    };
    match &grid {
        Grid::Range(area) => {
            let first = CellRef {
                row: area.first.row + rows.start as u32,
                col: area.first.col + cols.start as u32,
            };
            let last = CellRef {
                row: area.first.row + rows.end as u32 - 1,
                col: area.first.col + cols.end as u32 - 1,
            };
            Ok(Operand::Ref(Area {
                first,
                last,
                ..*area
            }))
        }
        Grid::Array(source) => {
            let mut values = Vec::new();
            for r in rows.clone() {
                for col in cols.clone() {
                    values.push(source.get(r, col).clone());
                }
            }
            Ok(array(Array::new(rows.len(), cols.len(), values)?))
        }
        Grid::Value(value) | Grid::Cell(value) => found(value.clone()),
    }
}

/// `MATCH`'s and `XMATCH`'s search type as a mode.
pub(super) fn match_(c: &mut Call) -> Result<Operand> {
    let key = c.value(0);
    let grid = c.grid(1);
    if grid.cols() != 1 && grid.rows() != 1 {
        return Err(Code::NotAvailable);
    }
    let kind = c.num_or(2, 1.0)?;
    let mode = if kind == 0.0 {
        Mode::Exact { wildcards: true }
    } else if kind > 0.0 {
        Mode::Ascending
    } else {
        Mode::Descending
    };
    let fast = match &grid {
        Grid::Range(area) => try_indexed_exact(c, *area, &key, mode, false),
        _ => IndexedLookup::Unindexed,
    };
    let at = match fast {
        IndexedLookup::Hit(pos) => Some(pos),
        IndexedLookup::Miss => None,
        IndexedLookup::Unindexed => {
            let values = vector(c, &grid)?.ok_or(Code::NotAvailable)?;
            search(&values, &key, mode, false)
        }
    }
    .ok_or(Code::NotAvailable)?;
    num(count(at + 1))
}

fn x_mode(c: &Call, i: usize) -> Result<Mode> {
    Ok(match c.num_or(i, 0.0)? as i64 {
        0 => Mode::Exact { wildcards: false },
        -1 => Mode::Below,
        1 => Mode::Above,
        2 => Mode::Exact { wildcards: true },
        _ => return Err(Code::Value),
    })
}

/// `XLOOKUP`'s and `XMATCH`'s search mode: whether to search from the last.
fn x_reverse(c: &Call, i: usize) -> Result<bool> {
    Ok(match c.num_or(i, 1.0)? as i64 {
        1 | 2 => false,
        -1 | -2 => true,
        _ => return Err(Code::Value),
    })
}

pub(super) fn xlookup(c: &mut Call) -> Result<Operand> {
    let key = c.value(0);
    let lookup = c.grid(1);
    let results = c.grid(2);
    if lookup.cols() != 1 && lookup.rows() != 1 {
        return Err(Code::Value);
    }
    let mode = x_mode(c, 4)?;
    let reverse = x_reverse(c, 5)?;
    let vertical = lookup.cols() == 1 && lookup.rows() > 1 || lookup.size() == 1;
    let length = if vertical {
        results.rows()
    } else {
        results.cols()
    };
    if length != lookup.size() {
        return Err(Code::Value);
    }
    let fast = match &lookup {
        Grid::Range(area) => try_indexed_exact(c, *area, &key, mode, reverse),
        _ => IndexedLookup::Unindexed,
    };
    let hit = match fast {
        IndexedLookup::Hit(pos) => Some(pos),
        IndexedLookup::Miss => None,
        IndexedLookup::Unindexed => {
            let keys = vector(c, &lookup)?.ok_or(Code::Value)?;
            search(&keys, &key, mode, reverse)
        }
    };
    let Some(at) = hit else {
        // A missing value left out (`XLOOKUP(k, a, b, , 1)`) is none.
        if c.has(3) && !matches!(c.args[3], Operand::Value(Value::Empty)) {
            return Ok(c.args[3].clone());
        }
        return Err(Code::NotAvailable);
    };
    let at32 = u32::try_from(at).map_err(|_| Code::Reference)?;
    match &results {
        Grid::Range(area) => {
            let (first, last) = if vertical {
                (
                    CellRef {
                        row: area.first.row + at32,
                        col: area.first.col,
                    },
                    CellRef {
                        row: area.first.row + at32,
                        col: area.last.col,
                    },
                )
            } else {
                (
                    CellRef {
                        row: area.first.row,
                        col: area.first.col + at32,
                    },
                    CellRef {
                        row: area.last.row,
                        col: area.first.col + at32,
                    },
                )
            };
            Ok(Operand::Ref(Area {
                first,
                last,
                ..*area
            }))
        }
        Grid::Array(source) => {
            let values: Vec<Value> = if vertical {
                source.row(at).to_vec()
            } else {
                (0..source.rows)
                    .map(|r| source.get(r, at).clone())
                    .collect()
            };
            let (rows, cols) = if vertical {
                (1, values.len())
            } else {
                (values.len(), 1)
            };
            Ok(array(Array::new(rows, cols, values)?))
        }
        Grid::Value(value) | Grid::Cell(value) => found(value.clone()),
    }
}

pub(super) fn xmatch(c: &mut Call) -> Result<Operand> {
    let key = c.value(0);
    let grid = c.grid(1);
    if grid.cols() != 1 && grid.rows() != 1 {
        return Err(Code::Value);
    }
    let mode = x_mode(c, 2)?;
    let reverse = x_reverse(c, 3)?;
    let fast = match &grid {
        Grid::Range(area) => try_indexed_exact(c, *area, &key, mode, reverse),
        _ => IndexedLookup::Unindexed,
    };
    let at = match fast {
        IndexedLookup::Hit(pos) => Some(pos),
        IndexedLookup::Miss => None,
        IndexedLookup::Unindexed => {
            let values = vector(c, &grid)?.ok_or(Code::Value)?;
            search(&values, &key, mode, reverse)
        }
    }
    .ok_or(Code::NotAvailable)?;
    num(count(at + 1))
}

/// The reference argument of `ROW`, `COLUMN` and the like.
fn reference(c: &Call, i: usize) -> Result<Area> {
    match c.grid(i) {
        Grid::Range(area) => Ok(area),
        Grid::Value(Value::Error(code)) | Grid::Cell(Value::Error(code)) => Err(code),
        _ => Err(Code::Value),
    }
}

/// Numbers from `first`, one per row or column.
fn numbering(first: u32, len: u32, down: bool) -> Result<Operand> {
    if len == 1 {
        return num(f64::from(first));
    }
    if len as usize > super::super::eval::MAX_ARRAY {
        return Err(Code::Number);
    }
    let values: Vec<Value> = (first..first + len)
        .map(|n| Value::Number(f64::from(n)))
        .collect();
    let n = values.len();
    let (rows, cols) = if down { (n, 1) } else { (1, n) };
    Ok(Operand::Array(Rc::new(Array::new(rows, cols, values)?)))
}

pub(super) fn row(c: &mut Call) -> Result<Operand> {
    if !c.has(0) {
        return num(f64::from(c.place.at.row + 1));
    }
    let area = reference(c, 0)?;
    numbering(area.first.row + 1, area.rows(), true)
}

pub(super) fn column(c: &mut Call) -> Result<Operand> {
    if !c.has(0) {
        return num(f64::from(c.place.at.col + 1));
    }
    let area = reference(c, 0)?;
    numbering(area.first.col + 1, area.cols(), false)
}

fn dimension(c: &Call, rows: bool) -> Result<Operand> {
    // `ROWS(A:A)` is the sheet's 1,048,576, as in Excel.
    if let Some(area) = c.written_area(0) {
        return num(f64::from(if rows { area.rows() } else { area.cols() }));
    }
    let grid = c.grid(0);
    if let Grid::Value(Value::Error(code)) | Grid::Cell(Value::Error(code)) = grid {
        return Err(code);
    }
    num(count(if rows { grid.rows() } else { grid.cols() }))
}

pub(super) fn rows(c: &mut Call) -> Result<Operand> {
    dimension(c, true)
}

pub(super) fn columns(c: &mut Call) -> Result<Operand> {
    dimension(c, false)
}

/// A sheet's name as a reference writes it, quoted when it must be.
fn sheet_prefix(name: &str) -> String {
    if !name.is_empty()
        && name.chars().all(name_char)
        && !name.starts_with(|c: char| c.is_ascii_digit())
    {
        format!("{name}!")
    } else {
        format!("'{}'!", name.replace('\'', "''"))
    }
}

pub(super) fn address(c: &mut Call) -> Result<Operand> {
    let (row, col) = (c.num(0)?.trunc(), c.num(1)?.trunc());
    let mode = c.num_or(2, 1.0)?.trunc();
    let a1 = c.truth_or(3, true)?;
    if row < 1.0 || col < 1.0 || row > f64::from(MAX_ROWS) || col > f64::from(MAX_COLS) {
        return Err(Code::Value);
    }
    let (absolute_row, absolute_col) = match mode as i64 {
        1 => (true, true),
        2 => (true, false),
        3 => (false, true),
        4 => (false, false),
        _ => return Err(Code::Value),
    };
    let (row, col) = (coordinate(row), coordinate(col));
    let mut out = if c.has(4) {
        sheet_prefix(&c.text(4)?)
    } else {
        String::new()
    };
    if a1 {
        if absolute_col {
            out.push('$');
        }
        out.push_str(&column_name(col - 1));
        if absolute_row {
            out.push('$');
        }
        out.push_str(&row.to_string());
    } else {
        let part = |letter: char, n: u32, absolute: bool| {
            if absolute {
                format!("{letter}{n}")
            } else {
                format!("{letter}[{n}]")
            }
        };
        out.push_str(&part('R', row, absolute_row));
        out.push_str(&part('C', col, absolute_col));
    }
    val(Ok(Value::Text(out.into())))
}

/// A reference in R1C1 notation (`R2C3`, `R[1]C[-1]`, `R1C1:R2C2`), relative to the formula.
fn r1c1(c: &Call, text: &str) -> Option<Area> {
    let (sheet, body) = match text.rsplit_once('!') {
        Some((name, body)) => {
            let name = name
                .strip_prefix('\'')
                .and_then(|n| n.strip_suffix('\''))
                .map_or_else(|| name.to_owned(), |n| n.replace("''", "'"));
            (c.book.sheet_named(&name)?, body)
        }
        None => (c.place.sheet, text),
    };
    let point = |part: &str| -> Option<CellRef> {
        let upper = part.to_ascii_uppercase();
        let rest = upper.strip_prefix('R')?;
        let (row_part, col_part) = rest.split_once('C')?;
        let coordinate = |text: &str, own: u32| -> Option<u32> {
            let value: i64 = if text.is_empty() {
                i64::from(own) + 1
            } else if let Some(relative) = text.strip_prefix('[').and_then(|t| t.strip_suffix(']'))
            {
                i64::from(own) + 1 + relative.parse::<i64>().ok()?
            } else {
                text.parse().ok()?
            };
            u32::try_from(value - 1).ok()
        };
        let row = coordinate(row_part, c.place.at.row)?;
        let col = coordinate(col_part, c.place.at.col)?;
        (row < MAX_ROWS && col < MAX_COLS).then_some(CellRef { row, col })
    };
    let (first, last) = if let Some((a, b)) = body.split_once(':') {
        (point(a)?, point(b)?)
    } else {
        let p = point(body)?;
        (p, p)
    };
    Some(Area {
        sheet,
        first: CellRef {
            row: first.row.min(last.row),
            col: first.col.min(last.col),
        },
        last: CellRef {
            row: first.row.max(last.row),
            col: first.col.max(last.col),
        },
    })
}

pub(super) fn indirect(c: &mut Call) -> Result<Operand> {
    let text = c.text(0)?;
    let a1 = c.truth_or(1, true)?;
    let text = text.trim();
    let area = if a1 {
        let formula = Formula::parse(&format!("={text}"), c.place.sheet, |name| {
            c.book.sheet_named(name)
        });
        match &formula.nodes[formula.root] {
            Expr::Reference(rel) => Some(rel.resolve(c.place)),
            _ => None,
        }
    } else {
        r1c1(c, text)
    };
    area.map(Operand::Ref).ok_or(Code::Reference)
}

pub(super) fn offset(c: &mut Call) -> Result<Operand> {
    let area = reference(c, 0)?;
    let (down, right) = (c.num(1)?.trunc(), c.num(2)?.trunc());
    let height = c.num_or(3, f64::from(area.rows()))?.trunc();
    let width = c.num_or(4, f64::from(area.cols()))?.trunc();
    if height < 1.0 || width < 1.0 {
        return Err(Code::Reference);
    }
    let top = f64::from(area.first.row) + down;
    let left = f64::from(area.first.col) + right;
    let bottom = top + height - 1.0;
    let end = left + width - 1.0;
    if top < 0.0 || left < 0.0 || bottom >= f64::from(MAX_ROWS) || end >= f64::from(MAX_COLS) {
        return Err(Code::Reference);
    }
    Ok(Operand::Ref(Area {
        sheet: area.sheet,
        first: CellRef {
            row: coordinate(top),
            col: coordinate(left),
        },
        last: CellRef {
            row: coordinate(bottom),
            col: coordinate(end),
        },
    }))
}
