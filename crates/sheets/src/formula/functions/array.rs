//! Functions that give arrays. A formula whose answer is an array spills it into the cells
//! below and to the right (see `engine.rs`).

use std::cmp::Ordering;
use std::collections::HashMap;
use std::rc::Rc;

use crate::{FormulaError as Code, Value};

use super::super::eval::{Array, MAX_ARRAY, Operand, Result, finite, truth};
use super::{Call, Grid, array, whole};

/// A default for omitted arguments in Excel's dynamic array functions.
fn optional_number(c: &Call, i: usize, default: f64) -> Result<f64> {
    match c.args.get(i) {
        None | Some(Operand::Value(Value::Empty)) => Ok(default),
        _ => c.num(i),
    }
}

/// A positive whole-number size argument.
fn size(c: &Call, i: usize, default: f64) -> Result<usize> {
    let n = optional_number(c, i, default)?.trunc();
    if n == 0.0 {
        return Err(Code::Calc);
    }
    if n < 0.0 {
        return Err(Code::Value);
    }
    whole(n).ok_or(Code::Number)
}

pub(super) fn sequence(c: &mut Call) -> Result<Operand> {
    let rows = size(c, 0, 1.0)?;
    let cols = size(c, 1, 1.0)?;
    let start = optional_number(c, 2, 1.0)?;
    let step = optional_number(c, 3, 1.0)?;
    if rows.saturating_mul(cols) > MAX_ARRAY {
        return Err(Code::Number);
    }
    let mut values = Vec::with_capacity(rows * cols);
    let mut n = 0.0;
    for _ in 0..rows * cols {
        values.push(finite(start + n * step).unwrap_or_else(Value::Error));
        n += 1.0;
    }
    Ok(array(Array::new(rows, cols, values)?))
}

/// A value as a key that tells apart what `UNIQUE` tells apart: text with its case.
fn key(value: &Value) -> String {
    match value {
        Value::Number(n) => format!("n{}", if *n == 0.0 { 0.0 } else { *n }),
        Value::Text(t) => format!("t{t}"),
        Value::Bool(b) => format!("b{b}"),
        Value::Empty => "e".into(),
        Value::Error(code) => format!("x{code:?}"),
    }
}

pub(super) fn unique(c: &mut Call) -> Result<Operand> {
    let source = c.grid(0).to_array(c.book)?;
    let by_column = c.truth_or(1, false)?;
    let exactly_once = c.truth_or(2, false)?;
    let source = if by_column {
        Rc::new(source.transposed())
    } else {
        source
    };
    let keys: Vec<String> = (0..source.rows)
        .map(|r| {
            source
                .row(r)
                .iter()
                .map(key)
                .collect::<Vec<_>>()
                .join("\u{1}")
        })
        .collect();
    let mut counts: HashMap<&str, usize> = HashMap::new();
    for k in &keys {
        *counts.entry(k.as_str()).or_default() += 1;
    }
    let mut seen = std::collections::HashSet::new();
    let mut values = Vec::new();
    let mut rows = 0;
    for (r, k) in keys.iter().enumerate() {
        let keep = if exactly_once {
            counts[k.as_str()] == 1
        } else {
            seen.insert(k.as_str())
        };
        if keep {
            values.extend_from_slice(source.row(r));
            rows += 1;
        }
    }
    if rows == 0 {
        return Err(Code::NotAvailable);
    }
    let result = Array::new(rows, source.cols, values)?;
    Ok(array(if by_column {
        result.transposed()
    } else {
        result
    }))
}

/// The order of values in a sort: numbers, then text, then booleans, then errors; empty cells
/// last whichever the direction.
fn sort_order(a: &Value, b: &Value, ascending: bool) -> Ordering {
    let rank = |v: &Value| match v {
        Value::Number(_) => 0,
        Value::Text(_) => 1,
        Value::Bool(_) => 2,
        Value::Error(_) => 3,
        Value::Empty => 4,
    };
    match (a, b) {
        (Value::Empty, Value::Empty) => return Ordering::Equal,
        (Value::Empty, _) => return Ordering::Greater,
        (_, Value::Empty) => return Ordering::Less,
        _ => {}
    }
    let order = match (a, b) {
        (Value::Number(x), Value::Number(y)) => x.total_cmp(y),
        (Value::Text(x), Value::Text(y)) => x.to_lowercase().cmp(&y.to_lowercase()),
        (Value::Bool(x), Value::Bool(y)) => x.cmp(y),
        _ => rank(a).cmp(&rank(b)),
    };
    if ascending { order } else { order.reverse() }
}

pub(super) fn sort(c: &mut Call) -> Result<Operand> {
    let source = c.grid(0).to_array(c.book)?;
    let by_col = c.truth_or(3, false)?;
    let source = if by_col {
        Rc::new(source.transposed())
    } else {
        source
    };
    let key = whole(optional_number(c, 1, 1.0)?)
        .filter(|&n| (1..=source.cols).contains(&n))
        .ok_or(Code::Value)?
        - 1;
    let ascending = match optional_number(c, 2, 1.0)? {
        1.0 => true,
        -1.0 => false,
        _ => return Err(Code::Value),
    };
    let mut order: Vec<usize> = (0..source.rows).collect();
    order.sort_by(|&a, &b| sort_order(source.get(a, key), source.get(b, key), ascending));
    let mut values = Vec::with_capacity(source.values.len());
    for row in order {
        values.extend_from_slice(source.row(row));
    }
    let sorted = Array::new(source.rows, source.cols, values)?;
    Ok(array(if by_col { sorted.transposed() } else { sorted }))
}

pub(super) fn filter(c: &mut Call) -> Result<Operand> {
    let source = c.grid(0).to_array(c.book)?;
    let include = c.grid(1).to_array(c.book)?;
    let by_rows = include.cols == 1 && include.rows == source.rows;
    let by_cols = include.rows == 1 && include.cols == source.cols;
    if !by_rows && !by_cols {
        return Err(Code::Value);
    }
    let mut kept = Vec::new();
    for (index, value) in include.values.iter().enumerate() {
        if truth(value)? {
            kept.push(index);
        }
    }
    if kept.is_empty() {
        return c.args.get(2).cloned().ok_or(Code::Calc);
    }
    let (rows, cols, values) = if by_rows {
        let values = kept
            .iter()
            .flat_map(|&r| source.row(r).iter().cloned())
            .collect();
        (kept.len(), source.cols, values)
    } else {
        let mut values = Vec::with_capacity(source.rows * kept.len());
        for r in 0..source.rows {
            for &col in &kept {
                values.push(source.get(r, col).clone());
            }
        }
        (source.rows, kept.len(), values)
    };
    Ok(array(Array::new(rows, cols, values)?))
}

pub(super) fn transpose(c: &mut Call) -> Result<Operand> {
    let source = c.grid(0).to_array(c.book)?;
    Ok(array(source.transposed()))
}

pub(super) fn arrayformula(c: &mut Call) -> Result<Operand> {
    Ok(match c.grid(0) {
        Grid::Value(value) => Operand::Value(value),
        Grid::Cell(value) => Operand::Cell(value),
        grid => array(grid.to_array(c.book)?.as_ref().clone()),
    })
}

fn rectangle(
    rows: usize,
    cols: usize,
    mut at: impl FnMut(usize, usize) -> Value,
) -> Result<Operand> {
    if rows == 0 || cols == 0 {
        return Err(Code::Calc);
    }
    if rows.saturating_mul(cols) > MAX_ARRAY {
        return Err(Code::Number);
    }
    let mut values = Vec::with_capacity(rows * cols);
    for row in 0..rows {
        for col in 0..cols {
            let value = at(row, col);
            values.push(if matches!(value, Value::Empty) {
                Value::Number(0.0)
            } else {
                value
            });
        }
    }
    Ok(Operand::Array(Rc::new(Array::new(rows, cols, values)?)))
}

fn bounds(c: &Call, i: usize, length: usize, drop: bool) -> Result<(usize, usize)> {
    if matches!(c.args.get(i), None | Some(Operand::Value(Value::Empty))) {
        return Ok((0, length));
    }
    let n = c.num(i)?.trunc();
    let size = whole(n.abs()).unwrap_or(usize::MAX).min(length);
    let offset = match (drop, n < 0.0) {
        (true, false) => size,
        (false, true) => length - size,
        _ => 0,
    };
    Ok((offset, if drop { length - size } else { size }))
}
fn slice(c: &Call, drop: bool) -> Result<Operand> {
    let a = c.grid(0).to_array(c.book)?;
    let (top, rows) = bounds(c, 1, a.rows, drop)?;
    let (left, cols) = bounds(c, 2, a.cols, drop)?;
    rectangle(rows, cols, |r, col| a.get(top + r, left + col).clone())
}
pub(super) fn take(c: &mut Call) -> Result<Operand> {
    slice(c, false)
}
pub(super) fn drop(c: &mut Call) -> Result<Operand> {
    slice(c, true)
}

fn choose_axis(c: &Call, by_row: bool) -> Result<Operand> {
    let a = c.grid(0).to_array(c.book)?;
    let length = if by_row { a.rows } else { a.cols };
    let mut indices = Vec::new();
    for i in 1..c.len() {
        for value in &c.grid(i).to_array(c.book)?.values {
            let n = super::number(value)?.trunc();
            let index = whole(n.abs())
                .filter(|v| (1..=length).contains(v))
                .ok_or(Code::Value)?;
            indices.push(if n < 0.0 { length - index } else { index - 1 });
        }
    }
    if by_row {
        rectangle(indices.len(), a.cols, |r, c| a.get(indices[r], c).clone())
    } else {
        rectangle(a.rows, indices.len(), |r, c| a.get(r, indices[c]).clone())
    }
}
pub(super) fn chooserows(c: &mut Call) -> Result<Operand> {
    choose_axis(c, true)
}
pub(super) fn choosecols(c: &mut Call) -> Result<Operand> {
    choose_axis(c, false)
}

fn stack(c: &Call, vertical: bool) -> Result<Operand> {
    let mut ends = Vec::new();
    let mut pieces = Vec::new();
    let (mut length, mut width) = (0usize, 0);
    for i in 0..c.len() {
        let a = c.grid(i).to_array(c.book)?;
        length = length.saturating_add(if vertical { a.rows } else { a.cols });
        width = width.max(if vertical { a.cols } else { a.rows });
        ends.push(length);
        pieces.push(a);
    }
    let (rows, cols) = if vertical {
        (length, width)
    } else {
        (width, length)
    };
    rectangle(rows, cols, |r, c| {
        let index = if vertical { r } else { c };
        let i = ends.partition_point(|&end| end <= index);
        let offset = if i == 0 { 0 } else { ends[i - 1] };
        let a = &pieces[i];
        let (r, c) = if vertical {
            (r - offset, c)
        } else {
            (r, c - offset)
        };
        if r < a.rows && c < a.cols {
            a.get(r, c).clone()
        } else {
            Value::Error(Code::NotAvailable)
        }
    })
}
pub(super) fn hstack(c: &mut Call) -> Result<Operand> {
    stack(c, false)
}
pub(super) fn vstack(c: &mut Call) -> Result<Operand> {
    stack(c, true)
}

fn flatten(c: &Call, column: bool) -> Result<Operand> {
    let a = c.grid(0).to_array(c.book)?;
    let ignore = whole(c.num_or(1, 0.0)?)
        .filter(|n| *n <= 3)
        .ok_or(Code::Value)?;
    let by_col = c.truth_or(2, false)?;
    let mut values = Vec::new();
    for i in 0..a.values.len() {
        let v = if by_col {
            a.get(i % a.rows, i / a.rows)
        } else {
            &a.values[i]
        };
        if (ignore & 1 != 0 && matches!(v, Value::Empty))
            || (ignore & 2 != 0 && matches!(v, Value::Error(_)))
        {
            continue;
        }
        values.push(if matches!(v, Value::Empty) {
            Value::Number(0.0)
        } else {
            v.clone()
        });
    }
    if values.is_empty() {
        return Err(Code::Calc);
    }
    let (rows, cols) = if column {
        (values.len(), 1)
    } else {
        (1, values.len())
    };
    Ok(Operand::Array(Rc::new(Array::new(rows, cols, values)?)))
}
pub(super) fn tocol(c: &mut Call) -> Result<Operand> {
    flatten(c, true)
}
pub(super) fn torow(c: &mut Call) -> Result<Operand> {
    flatten(c, false)
}

fn pad(c: &Call, index: usize) -> Value {
    if c.has(index) {
        c.value(index)
    } else {
        Value::Error(Code::NotAvailable)
    }
}
fn wrap(c: &Call, column: bool) -> Result<Operand> {
    let a = c.grid(0).to_array(c.book)?;
    if a.rows > 1 && a.cols > 1 {
        return Err(Code::Value);
    }
    let width = whole(c.num(1)?)
        .filter(|n| *n > 0)
        .ok_or(Code::Number)?
        .min(a.values.len());
    let lines = a.values.len().div_ceil(width);
    let (rows, cols) = if column {
        (width, lines)
    } else {
        (lines, width)
    };
    let padding = pad(c, 2);
    rectangle(rows, cols, |r, col| {
        a.values
            .get(if column {
                col * rows + r
            } else {
                r * cols + col
            })
            .unwrap_or(&padding)
            .clone()
    })
}
pub(super) fn wrapcols(c: &mut Call) -> Result<Operand> {
    wrap(c, true)
}
pub(super) fn wraprows(c: &mut Call) -> Result<Operand> {
    wrap(c, false)
}
pub(super) fn expand(c: &mut Call) -> Result<Operand> {
    let a = c.grid(0).to_array(c.book)?;
    let dim = |i, n| {
        whole(optional_number(c, i, super::super::eval::count(n))?)
            .filter(|&v| v >= n)
            .ok_or(Code::Value)
    };
    let (rows, cols) = (dim(1, a.rows)?, dim(2, a.cols)?);
    let padding = pad(c, 3);
    rectangle(rows, cols, |r, col| {
        if r < a.rows && col < a.cols {
            a.get(r, col).clone()
        } else {
            padding.clone()
        }
    })
}
pub(super) fn sortby(c: &mut Call) -> Result<Operand> {
    let a = c.grid(0).to_array(c.book)?;
    let mut keys = Vec::new();
    let by_col = c.grid(1).cols() > 1;
    let length = if by_col { a.cols } else { a.rows };
    for i in (1..c.len()).step_by(2) {
        let key = c.grid(i).to_array(c.book)?;
        if key.values.len() != length || (if by_col { key.rows } else { key.cols }) != 1 {
            return Err(Code::Value);
        }
        let ascending = match optional_number(c, i + 1, 1.0)? {
            1.0 => true,
            -1.0 => false,
            _ => return Err(Code::Value),
        };
        keys.push((key, ascending));
    }
    let mut order: Vec<_> = (0..length).collect();
    order.sort_by(|&l, &r| {
        keys.iter()
            .map(|(key, asc)| sort_order(&key.values[l], &key.values[r], *asc))
            .find(|o| !o.is_eq())
            .unwrap_or(Ordering::Equal)
    });
    rectangle(a.rows, a.cols, |r, c| {
        if by_col {
            a.get(r, order[c])
        } else {
            a.get(order[r], c)
        }
        .clone()
    })
}

pub(super) fn randarray(c: &mut Call) -> Result<Operand> {
    let rows = size(c, 0, 1.0)?;
    let cols = size(c, 1, 1.0)?;
    let low = optional_number(c, 2, 0.0)?;
    let high = optional_number(c, 3, 1.0)?;
    let integer = c.truth_or(4, false)?;
    if low > high || integer && low.ceil() > high.floor() {
        return Err(Code::Value);
    }
    rectangle(rows, cols, |_, _| {
        let u = c.random.next();
        Value::Number(if integer {
            low.ceil() + (u * (high.floor() - low.ceil() + 1.0)).floor()
        } else {
            low + u * (high - low)
        })
    })
}

pub(super) fn trimrange(c: &mut Call) -> Result<Operand> {
    let mode = |i| {
        whole(optional_number(c, i, 3.0)?)
            .filter(|n| *n <= 3)
            .ok_or(Code::Value)
    };
    let (row_mode, col_mode) = (mode(1)?, mode(2)?);
    if let Some(mut area) = c.written_area(0) {
        if row_mode == 0 && col_mode == 0 {
            return Ok(Operand::Range(area));
        }
        let cells = c.book.cells_in(area);
        let (first, _) = cells.first().ok_or(Code::Reference)?;
        let (mut min, mut max) = (*first, *first);
        for (at, _) in cells.iter().skip(1) {
            min.row = min.row.min(at.row);
            min.col = min.col.min(at.col);
            max.row = max.row.max(at.row);
            max.col = max.col.max(at.col);
        }
        if row_mode & 1 != 0 {
            area.first.row = min.row;
        }
        if row_mode & 2 != 0 {
            area.last.row = max.row;
        }
        if col_mode & 1 != 0 {
            area.first.col = min.col;
        }
        if col_mode & 2 != 0 {
            area.last.col = max.col;
        }
        return Ok(Operand::Range(area));
    }
    let a = c.grid(0).to_array(c.book)?;
    let mut top = a.rows;
    let mut left = a.cols;
    let mut bottom = 0;
    let mut right = 0;
    for (i, v) in a.values.iter().enumerate() {
        if !matches!(v, Value::Empty) {
            top = top.min(i / a.cols);
            bottom = bottom.max(i / a.cols + 1);
            left = left.min(i % a.cols);
            right = right.max(i % a.cols + 1);
        }
    }
    if row_mode & 1 == 0 {
        top = 0;
    }
    if row_mode & 2 == 0 {
        bottom = a.rows;
    }
    if col_mode & 1 == 0 {
        left = 0;
    }
    if col_mode & 2 == 0 {
        right = a.cols;
    }
    if top >= bottom || left >= right {
        return Err(Code::Reference);
    }
    rectangle(bottom - top, right - left, |r, c| {
        a.get(top + r, left + c).clone()
    })
}
