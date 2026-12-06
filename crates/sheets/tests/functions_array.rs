//! Arrays: literals, functions that give arrays, LET, and how an array answer spills
//! into the cells around its formula.

mod common;

use common::*;
use usual_sheets::{CellView, Op, Range, Value};

/// The values of a rectangle, row by row.
fn grid(workbook: &usual_sheets::Workbook, cells: &[&str]) -> Vec<Value> {
    cells
        .iter()
        .map(|address| value(workbook, address))
        .collect()
}

#[test]
fn an_array_literal_spills() {
    let workbook = book(&[("B2", "={1,2;3,4}")]);
    assert_eq!(
        grid(&workbook, &["B2", "C2", "B3", "C3", "D2", "B4"]),
        [n(1.0), n(2.0), n(3.0), n(4.0), Value::Empty, Value::Empty]
    );
    each(&[
        ("={1,2;3}", VALUE),
        ("=SUM({1,2;3,4}*10)", n(100.0)),
        ("={\"a\"}", t("a")),
        ("=ROWS({1;2;3})", n(3.0)),
        ("=COLUMNS({1,2,3})", n(3.0)),
        ("=INDEX({1,2;3,4}*2, 2, 2)", n(8.0)),
    ]);
    // Ranges inside a literal are joined side by side, or stacked.
    let joined = book(&[
        ("A1", "1"),
        ("A2", "2"),
        ("B1", "3"),
        ("B2", "4"),
        ("D1", "={A1:A2, B1:B2}"),
        ("D4", "={A1:B1; A2:B2; 9, 9}"),
    ]);
    assert_eq!(
        grid(&joined, &["D1", "E1", "D2", "E2"]),
        [n(1.0), n(3.0), n(2.0), n(4.0)]
    );
    assert_eq!(grid(&joined, &["D4", "E5", "D6"]), [n(1.0), n(4.0), n(9.0)]);
}

#[test]
fn spilled_cells_are_listed_and_read() {
    let mut workbook = book(&[
        ("A1", "=SEQUENCE(3)"),
        ("B1", "=SUM(A1:A3)"),
        ("B2", "=A3*10"),
    ]);
    assert_eq!(value(&workbook, "B1"), n(6.0));
    assert_eq!(value(&workbook, "B2"), n(30.0));
    let cells = workbook.cells(FIRST).unwrap();
    assert!(cells.contains(&CellView {
        row: 2,
        col: 0,
        input: String::new(),
        value: n(3.0),
        display: "3".into(),
        formatted_number: None,
        color: None,
        fill: None,
    }));
    // What reads a spilled cell follows the array when it changes.
    set(&mut workbook, "A1", "=SEQUENCE(3, 1, 10)");
    assert_eq!(value(&workbook, "B1"), n(33.0));
    assert_eq!(value(&workbook, "B2"), n(120.0));
    set(&mut workbook, "A1", "=SEQUENCE(2)");
    assert_eq!(value(&workbook, "A3"), Value::Empty);
    assert_eq!(value(&workbook, "B2"), n(0.0));
    set(&mut workbook, "A1", "");
    assert_eq!(value(&workbook, "A2"), Value::Empty);
    assert_eq!(value(&workbook, "B1"), n(0.0));
    assert!(
        workbook
            .cells(FIRST)
            .unwrap()
            .iter()
            .all(|c| !c.input.is_empty())
    );
}

#[test]
fn a_blocked_array_gives_spill_until_its_cells_are_free() {
    let mut workbook = book(&[("A3", "x"), ("A1", "=SEQUENCE(3)"), ("C1", "=A1")]);
    assert_eq!(
        value(&workbook, "A1"),
        err(usual_sheets::FormulaError::Spill)
    );
    assert_eq!(value(&workbook, "A2"), Value::Empty);
    assert_eq!(
        value(&workbook, "C1"),
        err(usual_sheets::FormulaError::Spill)
    );
    set(&mut workbook, "A3", "");
    assert_eq!(value(&workbook, "A1"), n(1.0));
    assert_eq!(value(&workbook, "A3"), n(3.0));
    assert_eq!(value(&workbook, "C1"), n(1.0));
    // Typing into a spilled cell blocks the array again.
    set(&mut workbook, "A2", "y");
    assert_eq!(
        value(&workbook, "A1"),
        err(usual_sheets::FormulaError::Spill)
    );
    assert_eq!(value(&workbook, "A2"), t("y"));
    assert_eq!(value(&workbook, "A3"), Value::Empty);
    // So does another array, and an array past the sheet's edge.
    set(&mut workbook, "A2", "");
    set(&mut workbook, "B1", "={1;2}");
    set(&mut workbook, "A5", "={1,2,3}");
    set(&mut workbook, "B4", "=SEQUENCE(2)");
    assert_eq!(
        value(&workbook, "B4"),
        err(usual_sheets::FormulaError::Spill)
    );
    assert_eq!(value(&workbook, "C5"), n(3.0));
    set(&mut workbook, "A1048576", "=SEQUENCE(2)");
    assert_eq!(
        value(&workbook, "A1048576"),
        err(usual_sheets::FormulaError::Spill)
    );
}

#[test]
fn spilling_survives_merging_and_reopening() {
    let mut workbook = book(&[("A1", "=SEQUENCE(2, 2)"), ("D1", "=SUM(A1:B2)")]);
    assert_eq!(value(&workbook, "D1"), n(10.0));
    workbook
        .apply(Op::Merge {
            sheet: FIRST.into(),
            range: Range {
                start_row: 5,
                start_col: 0,
                end_row: 5,
                end_col: 1,
            },
            how: usual_sheets::MergeHow::All,
        })
        .unwrap();
    assert_eq!(value(&workbook, "B2"), n(4.0));
    let opened = usual_sheets::file::from_json(&usual_sheets::file::to_json(&workbook)).unwrap();
    assert_eq!(value(&opened, "B2"), n(4.0));
    assert_eq!(value(&opened, "D1"), n(10.0));
}

#[test]
fn let_applies_operators_and_functions_to_ranges() {
    let mut workbook = book(&[
        ("A1", "1"),
        ("A2", "2"),
        ("A3", "3"),
        ("B1", "10"),
        ("B2", "20"),
        ("B3", "30"),
        ("C1", "=LET(result,A1:A3*B1:B3,result)"),
        ("D1", "=LET(result,IF(A1:A3>1, \"big\", \"small\"),result)"),
        ("E1", "=LET(result,LEN(B1:B3&\"x\"),result)"),
        ("F1", "=TRANSPOSE(TRANSPOSE(A1:A3))"),
        ("G1", "=LET(result,ROUND(A1:A3/3, 1),result)"),
        ("H1", "=LET(result,SUM(A1:A3*B1:B3),result)"),
    ]);
    assert_eq!(
        grid(&workbook, &["C1", "C2", "C3"]),
        [n(10.0), n(40.0), n(90.0)]
    );
    assert_eq!(
        grid(&workbook, &["D1", "D2", "D3"]),
        [t("small"), t("big"), t("big")]
    );
    assert_eq!(grid(&workbook, &["E1", "E3"]), [n(3.0), n(3.0)]);
    assert_eq!(grid(&workbook, &["F1", "F3"]), [n(1.0), n(3.0)]);
    assert_eq!(grid(&workbook, &["G1", "G2"]), [n(0.3), n(0.7)]);
    assert_eq!(value(&workbook, "H1"), n(140.0));
    set(&mut workbook, "A2", "5");
    assert_eq!(value(&workbook, "C2"), n(100.0));
    assert_eq!(value(&workbook, "H1"), n(200.0));
    // A row and a column stretch to a rectangle.
    set(&mut workbook, "J1", "=LET(result,A1:A3*{1,10},result)");
    assert_eq!(
        grid(&workbook, &["J1", "K1", "K3"]),
        [n(1.0), n(10.0), n(30.0)]
    );
    // Arrays of other sizes leave #N/A where one has no value.
    set(&mut workbook, "M1", "={1;2;3}+{1;2}");
    assert_eq!(grid(&workbook, &["M1", "M2", "M3"]), [n(2.0), n(4.0), NA]);
    // A range a function gives spills; one written, even through IF, is not spilled yet
    // (SHEETS-FORMULA-003).
    set(&mut workbook, "P1", "=OFFSET(A1, 0, 0, 2)");
    assert_eq!(grid(&workbook, &["P1", "P2"]), [n(1.0), n(5.0)]);
    set(&mut workbook, "Q1", "=IF(TRUE, A1:A2)");
    assert_eq!(value(&workbook, "Q1"), VALUE);
    set(&mut workbook, "Q1", "=IFERROR(A1:A2)");
    assert_eq!(value(&workbook, "Q1"), VALUE);
    // Outside array context, a range in a formula's row gives that row's cell.
    set(&mut workbook, "N2", "=A1:A3*2");
    assert_eq!(value(&workbook, "N2"), n(10.0));
    set(&mut workbook, "N5", "=A1:A3*2");
    assert_eq!(value(&workbook, "N5"), VALUE);
}

#[test]
fn errors_in_arrays_and_iferror() {
    let workbook = book(&[
        ("A1", "1"),
        ("A2", "0"),
        ("B1", "=LET(result,IFERROR(1/A1:A2, \"none\"),result)"),
        ("C1", "=LET(result,1/A1:A2,result)"),
        ("D1", "=LET(result,ISERROR(1/A1:A2),result)"),
    ]);
    assert_eq!(grid(&workbook, &["B1", "B2"]), [n(1.0), t("none")]);
    assert_eq!(grid(&workbook, &["C1", "C2"]), [n(1.0), DIV0]);
    assert_eq!(grid(&workbook, &["D1", "D2"]), [b(false), b(true)]);
}

#[test]
fn sequence() {
    let workbook = book(&[("A1", "=SEQUENCE(2, 3, 5, 10)")]);
    assert_eq!(
        grid(&workbook, &["A1", "B1", "C1", "A2", "C2"]),
        [n(5.0), n(15.0), n(25.0), n(35.0), n(55.0)]
    );
    each(&[
        ("=SEQUENCE(1)", n(1.0)),
        ("=SUM(SEQUENCE(100))", n(5050.0)),
        ("=SEQUENCE(0)", err(usual_sheets::FormulaError::Calc)),
        ("=SEQUENCE(2000000)", NUM),
        ("=SUM(SEQUENCE(3)*2)", n(12.0)),
    ]);
}

#[test]
fn unique() {
    let inputs = [
        ("A1", "a"),
        ("A2", "b"),
        ("A3", "a"),
        ("A4", "A"),
        ("B1", "1"),
        ("B2", "2"),
        ("B3", "1"),
        ("B4", "1"),
    ];
    let mut workbook = book(&inputs);
    set(&mut workbook, "D1", "=UNIQUE(A1:A4)");
    assert_eq!(
        grid(&workbook, &["D1", "D2", "D3", "D4"]),
        [t("a"), t("b"), t("A"), Value::Empty]
    );
    set(&mut workbook, "E1", "=UNIQUE(A1:B4)");
    assert_eq!(
        grid(&workbook, &["E1", "F1", "E3", "F3", "E4"]),
        [t("a"), n(1.0), t("A"), n(1.0), Value::Empty]
    );
    set(&mut workbook, "H1", "=UNIQUE(A1:A4, FALSE, TRUE)");
    assert_eq!(
        grid(&workbook, &["H1", "H2", "H3"]),
        [t("b"), t("A"), Value::Empty]
    );
    set(&mut workbook, "I1", "=UNIQUE({1,2,1}, TRUE)");
    assert_eq!(
        grid(&workbook, &["I1", "J1", "K1"]),
        [n(1.0), n(2.0), Value::Empty]
    );
    each(&[
        ("=UNIQUE({1,1}, TRUE, TRUE)", NA),
        ("=ROWS(UNIQUE({1;2;2;3}))", n(3.0)),
    ]);
}

#[test]
fn sort() {
    let inputs = [
        ("A1", "pear"),
        ("A2", "apple"),
        ("A3", "fig"),
        ("B1", "2"),
        ("B2", "3"),
        ("B3", "1"),
    ];
    let mut workbook = book(&inputs);
    set(&mut workbook, "D1", "=SORT(A1:B3)");
    assert_eq!(
        grid(&workbook, &["D1", "D2", "D3", "E1"]),
        [t("apple"), t("fig"), t("pear"), n(3.0)]
    );
    set(&mut workbook, "G1", "=SORT(A1:B3, 2, -1)");
    assert_eq!(
        grid(&workbook, &["G1", "G2", "G3"]),
        [t("apple"), t("pear"), t("fig")]
    );
    set(&mut workbook, "J1", "=INDEX(SORT(A1:B3, 2), 0, 1)");
    assert_eq!(
        grid(&workbook, &["J1", "J2", "J3"]),
        [t("fig"), t("pear"), t("apple")]
    );
    // Numbers before text before booleans; empty cells last either way.
    set(&mut workbook, "L1", "=SORT({\"b\";TRUE;3;\"a\";1})");
    assert_eq!(
        grid(&workbook, &["L1", "L2", "L3", "L4", "L5"]),
        [n(1.0), n(3.0), t("a"), t("b"), b(true)]
    );
    set(&mut workbook, "M1", "=SORT(A1:A4, 1, -1)");
    assert_eq!(
        grid(&workbook, &["M1", "M3", "M4"]),
        [t("pear"), t("apple"), Value::Empty]
    );
    each(&[
        ("=SORT({3;1;2}, 2, 1)", VALUE),
        ("=INDEX(SORT({3;1;2}), 1, 1)", n(1.0)),
    ]);
}

#[test]
fn filter() {
    let inputs = [
        ("A1", "a"),
        ("A2", "b"),
        ("A3", "c"),
        ("B1", "5"),
        ("B2", "15"),
        ("B3", "25"),
    ];
    let mut workbook = book(&inputs);
    set(&mut workbook, "D1", "=FILTER(A1:B3, B1:B3>10)");
    assert_eq!(
        grid(&workbook, &["D1", "E1", "D2", "E2", "D3"]),
        [t("b"), n(15.0), t("c"), n(25.0), Value::Empty]
    );
    set(&mut workbook, "G1", "=FILTER(A1:A3, (B1:B3>10)*(B1:B3<20))");
    assert_eq!(grid(&workbook, &["G1", "G2"]), [t("b"), Value::Empty]);
    set(&mut workbook, "H1", "=FILTER(A1:A3, B1:B3>100)");
    assert_eq!(
        value(&workbook, "H1"),
        err(usual_sheets::FormulaError::Calc)
    );
    set(&mut workbook, "I1", "=FILTER({1,2,3}, {TRUE,FALSE,TRUE})");
    assert_eq!(grid(&workbook, &["I1", "J1"]), [n(1.0), n(3.0)]);
    // The filter follows its data.
    set(&mut workbook, "B1", "50");
    assert_eq!(grid(&workbook, &["G1"]), [t("b")]);
    assert_eq!(
        grid(&workbook, &["D1", "D2", "D3"]),
        [t("a"), t("b"), t("c")]
    );
    each(&[("=FILTER({1;2}, {TRUE;FALSE;TRUE})", VALUE)]);
}

#[test]
fn transpose() {
    let workbook = book(&[
        ("A1", "1"),
        ("A2", "2"),
        ("B1", "3"),
        ("D1", "=TRANSPOSE(A1:B2)"),
    ]);
    assert_eq!(
        grid(&workbook, &["D1", "E1", "D2", "E2"]),
        [n(1.0), n(2.0), n(3.0), Value::Empty]
    );
    each(&[("=COLUMNS(TRANSPOSE({1;2;3}))", n(3.0))]);
}

#[test]
fn whole_column_arrays_stop_at_the_sheet_contents() {
    let mut workbook = book(&[
        ("A1", "x"),
        ("A2", "y"),
        ("B4", "=COUNTA(LET(result,A:A&\"\",result))"),
    ]);
    // A whole column reads as far as the sheet has anything (B4 here), not its million rows.
    assert_eq!(value(&workbook, "B4"), n(4.0));
    set(&mut workbook, "C1", "=ROWS(FILTER(A:A, A:A<>\"\"))");
    assert_eq!(value(&workbook, "C1"), n(2.0));
}

#[test]
fn an_array_that_feeds_its_own_size_is_a_loop() {
    let mut workbook = book(&[("B1", "=A2"), ("A1", "=SEQUENCE(2 + B1)")]);
    assert_eq!(value(&workbook, "A1"), n(0.0));
    assert_eq!(value(&workbook, "B1"), n(0.0));
    assert!(workbook.circular_reference(FIRST).unwrap().is_some());
    set(&mut workbook, "B1", "1");
    assert!(workbook.circular_reference(FIRST).unwrap().is_none());
    assert_eq!(
        grid(&workbook, &["A1", "A3", "A4"]),
        [n(1.0), n(3.0), Value::Empty]
    );
}

#[test]
fn deeply_nested_lazy_functions_do_not_use_the_call_stack() {
    let depth = 2_000;
    let formula = format!("={}1{}", "IF(1,".repeat(depth), ",0)".repeat(depth));
    assert_eq!(calc(&formula), n(1.0));
    let formula = format!("={}1{}", "IFERROR(".repeat(depth), ")".repeat(depth));
    assert_eq!(calc(&formula), n(1.0));
}
