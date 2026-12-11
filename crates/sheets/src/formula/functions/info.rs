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
        _ => Value::Text("".into()),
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
    val(Ok(Value::Bool(matches!(c.args[0], Operand::Omitted))))
}

pub(super) fn isnontext(c: &mut Call) -> Result<Operand> {
    is(c, |v| !matches!(v, Value::Text(_)))
}
fn reference(c: &Call, i: usize) -> Result<super::Place> {
    let area = c.written_area(i).ok_or(Code::Value)?;
    Ok(super::Place {
        sheet: area.sheet,
        at: area.first,
    })
}
pub(super) fn isformula(c: &mut Call) -> Result<Operand> {
    val(Ok(Value::Bool(
        reference(c, 0)
            .ok()
            .and_then(|p| c.book.formula_text(p))
            .is_some(),
    )))
}
pub(super) fn formulatext(c: &mut Call) -> Result<Operand> {
    c.book
        .formula_text(reference(c, 0).map_err(|_| Code::NotAvailable)?)
        .filter(|s| s.chars().count() <= 8192)
        .map_or(Err(Code::NotAvailable), |s| val(Ok(Value::Text(s.into()))))
}
fn is_reference(op: &Operand) -> bool {
    match op {
        Operand::Range(_) | Operand::Ref(_) => true,
        Operand::Union(parts) => parts.iter().all(is_reference),
        _ => false,
    }
}
pub(super) fn isref(c: &mut Call) -> Result<Operand> {
    val(Ok(Value::Bool(is_reference(&c.args[0]))))
}
pub(super) fn areas(c: &mut Call) -> Result<Operand> {
    if !is_reference(&c.args[0]) {
        return Err(Code::Value);
    }
    num(if let Operand::Union(a) = &c.args[0] {
        super::super::eval::count(a.len())
    } else {
        1.0
    })
}
pub(super) fn sheet(c: &mut Call) -> Result<Operand> {
    let i = if !c.has(0) {
        c.place.sheet
    } else if let Some(a) = c.written_area(0) {
        a.sheet
    } else if let Value::Text(name) = c.value(0) {
        c.book.sheet_named(&name).ok_or(Code::NotAvailable)?
    } else {
        return Err(Code::Value);
    };
    num(super::super::eval::count(i + 1))
}
pub(super) fn sheets(c: &mut Call) -> Result<Operand> {
    if !c.has(0) {
        return num(super::super::eval::count(c.book.sheet_count()));
    }
    if c.written_area(0).is_some() {
        num(1.0)
    } else {
        Err(Code::Value)
    }
}
pub(super) fn cell(c: &mut Call) -> Result<Operand> {
    let p = if c.has(1) { reference(c, 1)? } else { c.place };
    match c.text(0)?.to_ascii_lowercase().as_str() {
        "address" => val(Ok(Value::Text(
            format!(
                "{d}{}{d}{}",
                crate::cell::column_name(p.at.col),
                p.at.row + 1,
                d = '$'
            )
            .into(),
        ))),
        "row" => num(f64::from(p.at.row + 1)),
        "col" => num(f64::from(p.at.col + 1)),
        "contents" => val(Ok(c.book.value(p))),
        "type" => val(Ok(Value::Text(
            match c.book.value(p) {
                Value::Empty => "b",
                Value::Text(_) => "l",
                _ => "v",
            }
            .into(),
        ))),
        _ => Err(Code::Value),
    }
}
