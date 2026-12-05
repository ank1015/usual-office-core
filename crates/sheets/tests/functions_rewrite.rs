//! References inside the formulas the function library adds to (array literals, computed
//! references) under structural changes and copying.

mod common;

use common::*;
use usual_sheets::{Op, translate_formula};

#[test]
fn references_inside_array_literals_follow_structural_changes() {
    let mut workbook = book(&[
        ("A1", "1"),
        ("A2", "2"),
        ("B1", "3"),
        ("D1", "=SUM({A1, B1; 10, 20; A2:A2, $B$1})"),
    ]);
    assert_eq!(value(&workbook, "D1"), n(39.0));
    workbook
        .apply(Op::InsertRows {
            sheet: FIRST.into(),
            at: 1,
            count: 1,
        })
        .unwrap();
    let cell = workbook.cell(FIRST, 0, 3).unwrap().unwrap();
    assert_eq!(cell.input, "=SUM({A1, B1; 10, 20; A3:A3, $B$1})");
    assert_eq!(cell.value, n(39.0));
    workbook
        .apply(Op::DeleteColumns {
            sheet: FIRST.into(),
            start: 1,
            end: 1,
        })
        .unwrap();
    assert_eq!(
        workbook.cell(FIRST, 0, 2).unwrap().unwrap().input,
        "=SUM({A1, #REF!; 10, 20; A3:A3, #REF!})"
    );
}

#[test]
fn references_inside_array_literals_follow_a_copy() {
    assert_eq!(
        translate_formula("={A1, $B$2; C3:D4, 1}", 1, 1),
        "={B2, $B$2; D4:E5, 1}"
    );
    assert_eq!(
        translate_formula("=ERROR.TYPE(A1)+SUM({A1;A2})", 1, 0),
        "=ERROR.TYPE(A2)+SUM({A2;A3})"
    );
}

#[test]
fn a_spilled_array_moves_with_its_formula() {
    let mut workbook = book(&[("B2", "=SEQUENCE(2)"), ("D1", "=SUM(B2:B3)")]);
    assert_eq!(value(&workbook, "D1"), n(3.0));
    workbook
        .apply(Op::InsertRows {
            sheet: FIRST.into(),
            at: 0,
            count: 2,
        })
        .unwrap();
    assert_eq!(value(&workbook, "B4"), n(1.0));
    assert_eq!(value(&workbook, "B5"), n(2.0));
    assert_eq!(value(&workbook, "B3"), usual_sheets::Value::Empty);
    assert_eq!(value(&workbook, "D3"), n(3.0));
}
