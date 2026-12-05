//! The number format a formula's answer shows with when its cell has none: Sheets' automatic
//! format, taken from the cells the formula uses or from what its function gives.

mod common;

use common::*;
use usual_sheets::{
    CellRef, Change, FormatPatch, NumberFormat, NumberFormatKind as K, Op, Range, Workbook,
};

fn shown(workbook: &Workbook, address: &str) -> String {
    let CellRef { row, col } = CellRef::from_a1(address).unwrap();
    workbook.cell(FIRST, row, col).unwrap().unwrap().display
}

fn format(workbook: &mut Workbook, address: &str, kind: K) {
    let CellRef { row, col } = CellRef::from_a1(address).unwrap();
    workbook
        .apply(Op::SetFormat {
            sheet: FIRST.into(),
            range: Range {
                start_row: row,
                start_col: col,
                end_row: row,
                end_col: col,
            },
            format: FormatPatch {
                number_format: Change::Set(NumberFormat {
                    kind,
                    pattern: None,
                }),
                ..FormatPatch::default()
            },
        })
        .unwrap();
}

#[test]
fn a_formula_takes_the_format_of_the_cells_it_uses() {
    let mut workbook = book(&[
        ("A1", "$10.00"),
        ("A2", "$2.50"),
        ("B1", "1/2/2027"),
        ("B2", "1/9/2027"),
        ("C1", "=SUM(A1:A2)"),
        ("C2", "=A1*3"),
        ("C3", "=B1+1"),
        ("C4", "=B2-B1"),
        ("C5", "=IF(TRUE, A2, 0)"),
        ("C6", "=MAX(B1:B2)"),
        ("C7", "=COUNT(A1:A2)"),
        ("C8", "=LEN(A1)"),
        ("C9", "=5+A2"),
    ]);
    assert_eq!(shown(&workbook, "C1"), "$12.50");
    assert_eq!(shown(&workbook, "C2"), "$30.00");
    assert_eq!(shown(&workbook, "C3"), "1/3/2027");
    // Days between two dates are a number.
    assert_eq!(shown(&workbook, "C4"), "7");
    assert_eq!(shown(&workbook, "C5"), "$2.50");
    assert_eq!(shown(&workbook, "C6"), "1/9/2027");
    assert_eq!(shown(&workbook, "C7"), "2");
    assert_eq!(shown(&workbook, "C8"), "2");
    assert_eq!(shown(&workbook, "C9"), "$7.50");
    // The cell's own format wins.
    format(&mut workbook, "C1", K::Number);
    assert_eq!(shown(&workbook, "C1"), "12.50");
}

#[test]
fn date_and_time_functions_give_dates_and_times() {
    let mut workbook = book(&[
        ("A1", "=DATE(2020, 1, 2)"),
        ("A2", "=EDATE(DATE(2020, 1, 31), 1)"),
        ("A3", "=TIME(18, 30, 0)"),
        ("A4", "=YEAR(DATE(2020, 1, 2))"),
    ]);
    workbook.set_clock(clock(2020, 1, 2, 18, 0));
    set(&mut workbook, "A5", "=TODAY()");
    set(&mut workbook, "A6", "=NOW()");
    assert_eq!(shown(&workbook, "A1"), "1/2/2020");
    assert_eq!(shown(&workbook, "A2"), "2/29/2020");
    assert_eq!(shown(&workbook, "A3"), "6:30:00 PM");
    assert_eq!(shown(&workbook, "A4"), "2020");
    assert_eq!(shown(&workbook, "A5"), "1/2/2020");
    assert_eq!(shown(&workbook, "A6"), "1/2/2020 18:00:00");
}
