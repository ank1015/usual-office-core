//! Information functions: what kind a value is.

use crate::{FormulaError as Code, Value};

use super::super::eval::{Operand, Result};
use super::{Call, Grid, num, val};

fn is(c: &Call, test: fn(&Value) -> bool) -> Result<Operand> {
    val(Ok(Value::Bool(test(&c.value(0)))))
}

pub(super) fn isblank(c: &mut Call) -> Result<Operand> {
    is(c, |v| matches!(v, Value::Empty))
}

pub(super) fn isnumber(c: &mut Call) -> Result<Operand> {
    is(c, |v| matches!(v, Value::Number(_)))
}

pub(super) fn istext(c: &mut Call) -> Result<Operand> {
    is(c, |v| matches!(v, Value::Text(_)))
}

pub(super) fn islogical(c: &mut Call) -> Result<Operand> {
    is(c, |v| matches!(v, Value::Bool(_)))
}

pub(super) fn iserror(c: &mut Call) -> Result<Operand> {
    is(c, |v| matches!(v, Value::Error(_)))
}

pub(super) fn iserr(c: &mut Call) -> Result<Operand> {
    is(
        c,
        |v| matches!(v, Value::Error(code) if *code != Code::NotAvailable),
    )
}

pub(super) fn isna(c: &mut Call) -> Result<Operand> {
    is(c, |v| matches!(v, Value::Error(Code::NotAvailable)))
}

pub(super) fn iseven(c: &mut Call) -> Result<Operand> {
    val(Ok(Value::Bool(c.num(0)?.trunc() % 2.0 == 0.0)))
}

pub(super) fn isodd(c: &mut Call) -> Result<Operand> {
    val(Ok(Value::Bool(c.num(0)?.trunc() % 2.0 != 0.0)))
}

pub(super) fn n(c: &mut Call) -> Result<Operand> {
    num(match c.value(0) {
        Value::Number(n) => n,
        Value::Bool(b) => f64::from(b),
        _ => 0.0,
    })
}

pub(super) fn t(c: &mut Call) -> Result<Operand> {
    val(Ok(match c.value(0) {
        Value::Text(text) => Value::Text(text),
        _ => Value::Text(String::new()),
    }))
}

pub(super) fn na(_: &mut Call) -> Result<Operand> {
    Err(Code::NotAvailable)
}

pub(super) fn type_(c: &mut Call) -> Result<Operand> {
    let grid = c.grid(0);
    if matches!(grid, Grid::Array(_)) || grid.size() > 1 {
        return num(64.0);
    }
    let value = match grid {
        Grid::Value(value) | Grid::Cell(value) => value,
        grid => grid.get(c.book, 0, 0),
    };
    num(match value {
        Value::Number(_) | Value::Empty => 1.0,
        Value::Text(_) => 2.0,
        Value::Bool(_) => 4.0,
        Value::Error(_) => 16.0,
    })
}

/// Excel's ERROR.TYPE number for each supported error.
pub(super) fn error_number(code: Code) -> f64 {
    match code {
        Code::DivideByZero => 2.0,
        Code::Value => 3.0,
        Code::Reference => 4.0,
        Code::Name => 5.0,
        Code::Number => 6.0,
        Code::NotAvailable => 7.0,
        Code::Null => 1.0,
        Code::Spill => 9.0,
        Code::Calc => 14.0,
    }
}

pub(super) fn error_type(c: &mut Call) -> Result<Operand> {
    match c.value(0) {
        Value::Error(code) => num(error_number(code)),
        _ => Err(Code::NotAvailable),
    }
}
pub(super) fn isomitted(c: &mut Call) -> Result<Operand> {
    Ok(Operand::Value(Value::Bool(matches!(
        c.args[0],
        Operand::Omitted
    ))))
}
