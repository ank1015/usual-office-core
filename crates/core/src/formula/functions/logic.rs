//! Logical functions. `IF`, `IFS`, `IFERROR`, `IFNA` and `SWITCH` work out only the arguments
//! they need, and so are evaluated by the evaluator's tasks.

use crate::{FormulaError as Code, Value};

use super::super::eval::{Operand, Result, truth};
use super::{Call, Grid, val};

/// The truth values of the arguments: in ranges, text and empty cells are left out. With none,
/// `#VALUE!`.
fn truths(c: &Call) -> Result<Vec<bool>> {
    let mut out = Vec::new();
    for grid in c.grids(0) {
        if let Grid::Value(value) = &grid {
            out.push(truth(value)?);
            continue;
        }
        for value in grid.values(c.book) {
            match value {
                Value::Text(_) | Value::Empty => {}
                value => out.push(truth(&value)?),
            }
        }
    }
    if out.is_empty() {
        return Err(Code::Value);
    }
    Ok(out)
}

pub(super) fn and(c: &mut Call) -> Result<Operand> {
    val(Ok(Value::Bool(truths(c)?.into_iter().all(|b| b))))
}

pub(super) fn or(c: &mut Call) -> Result<Operand> {
    val(Ok(Value::Bool(truths(c)?.into_iter().any(|b| b))))
}

pub(super) fn xor(c: &mut Call) -> Result<Operand> {
    val(Ok(Value::Bool(
        truths(c)?.into_iter().filter(|b| *b).count() % 2 == 1,
    )))
}

pub(super) fn not(c: &mut Call) -> Result<Operand> {
    val(Ok(Value::Bool(!c.truth(0)?)))
}

pub(super) fn true_(_: &mut Call) -> Result<Operand> {
    val(Ok(Value::Bool(true)))
}

pub(super) fn false_(_: &mut Call) -> Result<Operand> {
    val(Ok(Value::Bool(false)))
}
