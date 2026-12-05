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
