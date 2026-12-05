//! Excel formula behavior from spec/sheets/formulas.md.

mod common;

use common::*;
use usual_sheets::{CellRef, DefinedName, Op, Range, SortKey};

#[test]
fn sort_translates_local_rows_and_clamps_ranges() {
    // SHEETS-DATA-001
    let mut workbook = book(&[
        ("A2", "1"),
        ("A3", "2"),
        ("A4", "3"),
        ("B4", "=IF(A4>2,SUM(A2:A6)+Other!A1+$A$4,0)"),
        ("C4", "=SUM('Other'!A1:A2)"),
    ]);
    workbook
        .apply(Op::AddSheet {
            id: "other".into(),
            name: "Other".into(),
        })
        .unwrap();
    set_on(&mut workbook, "other", "A1", "10");
    let before = workbook.clone();
    let applied = workbook
        .apply_ops_at(
            vec![Op::SortRange {
                sheet: FIRST.into(),
                range: Range {
                    start_row: 1,
                    start_col: 0,
                    end_row: 3,
                    end_col: 2,
                },
                keys: vec![SortKey {
                    column: 0,
                    ascending: false,
                }],
                has_header: false,
            }],
            clock(2026, 12, 5, 0, 0),
        )
        .unwrap();
    assert_eq!(
        workbook.cell(FIRST, 1, 1).unwrap().unwrap().input,
        "=IF(A2>2,SUM(A1:A4)+Other!A1+$A$4,0)"
    );
    assert_eq!(value(&workbook, "B2"), n(17.0));
    assert_eq!(value(&workbook, "C2"), n(10.0));
    for op in applied.reverse {
        workbook.apply(op).unwrap();
    }
    assert_eq!(workbook, before);
}

#[test]
fn sort_keeps_the_number_format_of_a_moved_formula() {
    // SHEETS-DATA-001
    let mut workbook = book(&[
        ("A2", "1"),
        ("A3", "2"),
        ("B2", "$2.00"),
        ("B3", "$4.00"),
        ("C3", "=AVERAGE(B2:B3)"),
    ]);
    let before = workbook.clone();
    let clock = clock(2026, 12, 5, 0, 0);
    let reverse = workbook
        .apply_ops_at(
            vec![Op::SortRange {
                sheet: FIRST.into(),
                range: Range {
                    start_row: 1,
                    start_col: 0,
                    end_row: 2,
                    end_col: 2,
                },
                keys: vec![SortKey {
                    column: 0,
                    ascending: false,
                }],
                has_header: false,
            }],
            clock,
        )
        .unwrap()
        .reverse;
    let cell = workbook.cell(FIRST, 1, 2).unwrap().unwrap();
    assert_eq!(cell.input, "=AVERAGE(B1:B2)");
    assert_eq!(cell.display, "$4.00");
    let sorted = workbook.clone();
    let redo = workbook.apply_ops_at(reverse, clock).unwrap().reverse;
    assert_eq!(workbook, before);
    workbook.apply_ops_at(redo, clock).unwrap();
    assert_eq!(workbook, sorted);
}

#[test]
fn cycle_members_read_as_zero() {
    // SHEETS-FORMULA-009
    let mut workbook = book(&[("D4", "=D4+1"), ("E4", "=D4+2"), ("A1", "=IF(FALSE,A1,1)")]);
    assert_eq!(value(&workbook, "D4"), n(0.0));
    assert_eq!(value(&workbook, "E4"), n(2.0));
    assert_eq!(value(&workbook, "A1"), n(1.0));
    let at = CellRef::from_a1("D4").unwrap();
    assert_eq!(
        workbook.circular_reference(FIRST).unwrap().unwrap().cell,
        at
    );
    set(&mut workbook, "D4", "7");
    assert_eq!(value(&workbook, "E4"), n(9.0));
    assert!(workbook.circular_reference(FIRST).unwrap().is_none());
}

#[test]
fn blocked_spill_reports_excel_error() {
    // SHEETS-FORMULA-010
    let mut workbook = book(&[("E3", "x"), ("E2", "=SEQUENCE(3)")]);
    assert_eq!(
        workbook.cell(FIRST, 1, 4).unwrap().unwrap().display,
        "#SPILL!"
    );
    let anchor = CellRef::from_a1("E2").unwrap();
    let ghost = CellRef::from_a1("E3").unwrap();
    let blocked = workbook.spill_range(FIRST, anchor).unwrap().unwrap();
    assert!(blocked.blocked);
    assert_eq!(blocked.range.end_row, 3);
    assert!(workbook.spill_range(FIRST, ghost).unwrap().is_none());
    set(&mut workbook, "E3", "");
    assert_eq!(value(&workbook, "E4"), n(3.0));
    let spill = workbook.spill_range(FIRST, ghost).unwrap().unwrap();
    assert_eq!(spill.range, blocked.range);
    assert_eq!(spill.formula, "=SEQUENCE(3)");
    assert!(!spill.blocked);
    let merge = Range {
        start_row: 2,
        end_row: 2,
        start_col: 4,
        end_col: 5,
    };
    workbook
        .apply(Op::Merge {
            sheet: FIRST.into(),
            range: merge,
            how: usual_sheets::MergeHow::All,
        })
        .unwrap();
    assert!(
        workbook
            .spill_range(FIRST, anchor)
            .unwrap()
            .unwrap()
            .blocked
    );
    workbook
        .apply(Op::Unmerge {
            sheet: FIRST.into(),
            range: merge,
        })
        .unwrap();
    assert_eq!(value(&workbook, "E4"), n(3.0));
}

#[test]
fn invalid_formulas_use_excel_errors() {
    // SHEETS-FORMULA-001, SHEETS-FORMULA-005
    each(&[("=1+", VALUE), ("=LAMBDA(x,x+1)(2)", NAME)]);
}

#[test]
fn filter_uses_a_row_or_column_mask_with_an_optional_fallback() {
    // SHEETS-FORMULA-011
    each(&[
        ("=FILTER({1;2;3;4},{0;0;0;0},\"none\")", t("none")),
        ("=SUM(FILTER({1;2;3;4},{1;0;1;0},\"unused\"))", n(4.0)),
        ("=SUM(FILTER({1,2;3,4},{TRUE,FALSE},\"unused\"))", n(4.0)),
    ]);
    let workbook = book(&[("A1", "=FILTER({1;2},{FALSE;FALSE})")]);
    assert_eq!(
        workbook.cell(FIRST, 0, 0).unwrap().unwrap().display,
        "#CALC!"
    );
}

#[test]
fn sort_accepts_excel_order_and_axis() {
    // SHEETS-FORMULA-011
    let workbook = book(&[
        ("A1", "=SORT({3;1;2},,-1)"),
        ("B1", "=SORT({3,1,2;30,10,20},1,1,TRUE)"),
    ]);
    assert_eq!(value(&workbook, "A1"), n(3.0));
    assert_eq!(value(&workbook, "A3"), n(1.0));
    assert_eq!(value(&workbook, "B1"), n(1.0));
    assert_eq!(value(&workbook, "D2"), n(30.0));
}

#[test]
fn choose_and_reference_dimensions_return_arrays() {
    // SHEETS-FORMULA-011
    let workbook = book(&[
        ("A1", "=CHOOSE({1,2},\"a\",\"b\")"),
        ("A2", "=ROW(A5:A7)"),
        ("A6", "=COLUMN(C1:E1)"),
        ("A7", "=SEQUENCE(0)"),
    ]);
    assert_eq!(value(&workbook, "B1"), t("b"));
    assert_eq!(value(&workbook, "A4"), n(7.0));
    assert_eq!(value(&workbook, "C6"), n(5.0));
    assert_eq!(
        workbook.cell(FIRST, 6, 0).unwrap().unwrap().display,
        "#CALC!"
    );
}

#[test]
fn unions_preserve_separate_areas() {
    // SHEETS-FORMULA-012
    each_with(
        &[("A1", "1"), ("A2", "2"), ("B2", "3")],
        &[
            ("=SUM((A1:A2,B2))", n(6.0)),
            ("=INDEX((A1:A2,B2),1,1,2)", n(3.0)),
            ("=SUM((1,2))", n(3.0)),
            ("=(A1,B2)", VALUE),
        ],
    );
}

#[test]
fn a_defined_name_can_join_multiple_areas() {
    // SHEETS-FORMULA-012
    let mut workbook = book(&[("A1", "1"), ("A2", "2"), ("B2", "3")]);
    workbook
        .apply(Op::SetDefinedName {
            definition: DefinedName {
                id: "selection".into(),
                name: "SelectedAreas".into(),
                sheet: FIRST.into(),
                refers_to: "=(A1:A2,B2)".into(),
                comment: None,
                scope: None,
                anchor: None,
            },
        })
        .unwrap();
    set(&mut workbook, "C1", "=SUM(SelectedAreas)");
    assert_eq!(value(&workbook, "C1"), n(6.0));
    set(&mut workbook, "B2", "4");
    assert_eq!(value(&workbook, "C1"), n(7.0));
}

#[test]
fn excel_limits_and_array_types() {
    // SHEETS-FORMULA-013
    each(&[
        ("=0^0", NUM),
        ("=POWER(0,0)", NUM),
        ("=LEN(REPT(\"a\",32767))", n(32767.0)),
        ("=LEN(REPT(\"a\",40000))", VALUE),
        ("=TYPE({1})", n(64.0)),
    ]);
}
