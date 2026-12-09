//! What the function tests share: a workbook with inputs, and what a formula gives in it.

#![allow(dead_code)]

use usual_sheets::{CellRef, Clock, FormulaError, Op, Value, Workbook};

pub const FIRST: &str = "sheet-1";

pub fn set(workbook: &mut Workbook, address: &str, input: &str) {
    set_on(workbook, FIRST, address, input);
}

pub fn set_on(workbook: &mut Workbook, sheet: &str, address: &str, input: &str) {
    let CellRef { row, col } = CellRef::from_a1(address).unwrap();
    workbook
        .apply(Op::SetCell {
            sheet: sheet.into(),
            row,
            col,
            input: input.into(),
        })
        .unwrap();
}

/// A workbook whose first sheet has these inputs.
pub fn book(inputs: &[(&str, &str)]) -> Workbook {
    let mut workbook = Workbook::new();
    for (address, input) in inputs {
        set(&mut workbook, address, input);
    }
    workbook
}

/// What a cell shows: `Empty` when it has nothing.
pub fn value(workbook: &Workbook, address: &str) -> Value {
    value_on(workbook, FIRST, address)
}

pub fn value_on(workbook: &Workbook, sheet: &str, address: &str) -> Value {
    let CellRef { row, col } = CellRef::from_a1(address).unwrap();
    workbook
        .cell(sheet, row, col)
        .unwrap()
        .map_or(Value::Empty, |cell| cell.value)
}

/// What a formula in Z1000 gives, with these inputs.
pub fn eval(formula: &str, inputs: &[(&str, &str)]) -> Value {
    let mut workbook = book(inputs);
    set(&mut workbook, "Z1000", formula);
    value(&workbook, "Z1000")
}

/// What a formula gives with no inputs.
pub fn calc(formula: &str) -> Value {
    eval(formula, &[])
}

pub fn n(n: f64) -> Value {
    Value::Number(n)
}

pub fn t(text: &str) -> Value {
    Value::Text(text.into())
}

pub fn b(b: bool) -> Value {
    Value::Bool(b)
}

pub fn err(code: FormulaError) -> Value {
    Value::Error(code)
}

pub const DIV0: Value = Value::Error(FormulaError::DivideByZero);
pub const VALUE: Value = Value::Error(FormulaError::Value);
pub const REF: Value = Value::Error(FormulaError::Reference);
pub const NAME: Value = Value::Error(FormulaError::Name);
pub const NA: Value = Value::Error(FormulaError::NotAvailable);
pub const NUM: Value = Value::Error(FormulaError::Number);

/// Asserts that a formula gives a number within a millionth of `expected`.
#[track_caller]
pub fn close(formula: &str, inputs: &[(&str, &str)], expected: f64) {
    match eval(formula, inputs) {
        Value::Number(actual) => assert!(
            (actual - expected).abs() <= 1e-6 * expected.abs().max(1.0),
            "{formula}: {actual} is not {expected}"
        ),
        other => panic!("{formula}: {other:?} is not {expected}"),
    }
}

/// Asserts what each formula gives, with no inputs.
#[track_caller]
pub fn each(cases: &[(&str, Value)]) {
    for (formula, expected) in cases {
        assert_eq!(&calc(formula), expected, "{formula}");
    }
}

/// Asserts what each formula gives, with these inputs.
#[track_caller]
pub fn each_with(inputs: &[(&str, &str)], cases: &[(&str, Value)]) {
    let mut workbook = book(inputs);
    for (formula, expected) in cases {
        set(&mut workbook, "Z1000", formula);
        assert_eq!(&value(&workbook, "Z1000"), expected, "{formula}");
    }
}

/// A clock at this local date and time, in UTC.
pub fn clock(year: i32, month: u32, day: u32, hour: u32, minute: u32) -> Clock {
    // Days from 1970-01-01, by the same civil-calendar arithmetic as the engine's.
    let y = i64::from(if month <= 2 { year - 1 } else { year });
    let era = y.div_euclid(400);
    let yoe = y - era * 400;
    let mp = (i64::from(month) + 9) % 12;
    let doy = (153 * mp + 2) / 5 + i64::from(day) - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    let days = era * 146_097 + doe - 719_468;
    let ms = (days * 86_400 + i64::from(hour) * 3600 + i64::from(minute) * 60) * 1000;
    #[allow(clippy::cast_precision_loss)]
    let unix_ms = ms as f64;
    Clock {
        unix_ms,
        utc_offset_minutes: 0.0,
    }
}
