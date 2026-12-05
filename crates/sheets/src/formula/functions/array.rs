//! Functions that give arrays. A formula whose answer is an array spills it into the cells
//! below and to the right (see `engine.rs`).

use std::cmp::Ordering;
use std::collections::HashMap;
use std::rc::Rc;

use crate::{FormulaError as Code, Value};

use super::super::eval::{Array, MAX_ARRAY, Operand, Result, truth};
use super::{Call, Grid, array, whole};

/// A positive whole-number size argument.
fn size(c: &Call, i: usize, default: f64) -> Result<usize> {
    let n = c.num_or(i, default)?.trunc();
    if n < 1.0 {
        return Err(Code::Value);
    }
    whole(n).ok_or(Code::Number)
}

pub(super) fn sequence(c: &mut Call) -> Result<Operand> {
    let rows = size(c, 0, 1.0)?;
    let cols = size(c, 1, 1.0)?;
    let start = c.num_or(2, 1.0)?;
    let step = c.num_or(3, 1.0)?;
    if rows.saturating_mul(cols) > MAX_ARRAY {
        return Err(Code::Number);
    }
    let mut values = Vec::with_capacity(rows * cols);
    let mut n = 0.0;
    for _ in 0..rows * cols {
        values.push(Value::Number(start + n * step));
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
    let mut keys: Vec<(Vec<Value>, bool)> = Vec::new();
    let mut i = 1;
    while i < c.len() {
        let ascending = c.truth_or(i + 1, true)?;
        let column = match c.grid(i) {
            Grid::Value(value) | Grid::Cell(value) => {
                let n = super::super::eval::number(&value)?;
                let col = whole(n)
                    .filter(|&n| n >= 1 && n <= source.cols)
                    .ok_or(Code::Value)?;
                (0..source.rows)
                    .map(|r| source.get(r, col - 1).clone())
                    .collect()
            }
            grid => {
                let values = grid.to_array(c.book)?;
                if values.cols != 1 || values.rows != source.rows {
                    return Err(Code::Value);
                }
                values.values.clone()
            }
        };
        keys.push((column, ascending));
        i += 2;
    }
    if keys.is_empty() {
        keys.push((
            (0..source.rows).map(|r| source.get(r, 0).clone()).collect(),
            true,
        ));
    }
    let mut order: Vec<usize> = (0..source.rows).collect();
    order.sort_by(|&a, &b| {
        keys.iter()
            .map(|(column, ascending)| sort_order(&column[a], &column[b], *ascending))
            .find(|o| o.is_ne())
            .unwrap_or(Ordering::Equal)
    });
    let mut values = Vec::with_capacity(source.values.len());
    for r in order {
        values.extend_from_slice(source.row(r));
    }
    Ok(array(Array::new(source.rows, source.cols, values)?))
}

pub(super) fn filter(c: &mut Call) -> Result<Operand> {
    let source = c.grid(0).to_array(c.book)?;
    let conditions = (1..c.len())
        .map(|i| c.grid(i).to_array(c.book))
        .collect::<Result<Vec<_>>>()?;
    let by_rows = conditions
        .iter()
        .all(|cond| cond.cols == 1 && cond.rows == source.rows);
    let by_cols = conditions
        .iter()
        .all(|cond| cond.rows == 1 && cond.cols == source.cols);
    if !by_rows && !by_cols {
        return Err(Code::Value);
    }
    let len = if by_rows { source.rows } else { source.cols };
    let mut keep = vec![true; len];
    for cond in &conditions {
        for (k, keep) in keep.iter_mut().enumerate() {
            let value = &cond.values[k];
            *keep &= match value {
                Value::Error(code) => return Err(*code),
                Value::Text(_) => false,
                value => truth(value)?,
            };
        }
    }
    let kept: Vec<usize> = (0..len).filter(|&k| keep[k]).collect();
    if kept.is_empty() {
        return Err(Code::NotAvailable);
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
