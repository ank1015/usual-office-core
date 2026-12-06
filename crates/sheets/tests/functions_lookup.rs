//! The lookup and reference functions, as Google Sheets computes them, and the recalculation of
//! the references `INDIRECT` and `OFFSET` compute.

mod common;

use common::*;
use usual_sheets::{Op, Value};

const TABLE: [(&str, &str); 12] = [
    ("A1", "10"),
    ("A2", "20"),
    ("A3", "30"),
    ("A4", "40"),
    ("B1", "ten"),
    ("B2", "twenty"),
    ("B3", "thirty"),
    ("B4", "forty"),
    ("C1", "apple"),
    ("C2", "Banana"),
    ("C3", "cherry"),
    ("C4", "date"),
];

#[test]
fn vlookup_and_hlookup() {
    each_with(
        &TABLE,
        &[
            ("=VLOOKUP(20, A1:B4, 2, FALSE)", t("twenty")),
            ("=VLOOKUP(25, A1:B4, 2)", t("twenty")),
            ("=VLOOKUP(25, A1:B4, 2, TRUE)", t("twenty")),
            ("=VLOOKUP(5, A1:B4, 2, TRUE)", NA),
            ("=VLOOKUP(99, A1:B4, 2)", t("forty")),
            ("=VLOOKUP(25, A1:B4, 2, FALSE)", NA),
            ("=VLOOKUP(20, A1:B4, 3, FALSE)", REF),
            ("=VLOOKUP(20, A1:B4, 0, FALSE)", VALUE),
            ("=VLOOKUP(\"banana\", C1:C4, 1, FALSE)", t("Banana")),
            ("=VLOOKUP(\"ch*\", C1:C4, 1, FALSE)", t("cherry")),
            ("=VLOOKUP(\"20\", A1:B4, 2, FALSE)", NA),
            ("=VLOOKUP(30, A:B, 2, FALSE)", t("thirty")),
            ("=HLOOKUP(\"b\", {\"a\",\"b\";1,2}, 2, FALSE)", n(2.0)),
            ("=HLOOKUP(2.5, {1,2,3;\"x\",\"y\",\"z\"}, 2)", t("y")),
            ("=HLOOKUP(9, {1,2,3;\"x\",\"y\",\"z\"}, 3)", REF),
        ],
    );
}

#[test]
fn lookup_in_vectors_and_arrays() {
    each_with(
        &TABLE,
        &[
            ("=LOOKUP(25, A1:A4, B1:B4)", t("twenty")),
            ("=LOOKUP(40, A1:A4, C1:C4)", t("date")),
            ("=LOOKUP(1, A1:A4, B1:B4)", NA),
            ("=LOOKUP(35, A1:B4)", t("thirty")),
            ("=LOOKUP(2, {1,2,3;4,5,6})", n(5.0)),
        ],
    );
}

#[test]
fn match_and_index() {
    each_with(
        &TABLE,
        &[
            ("=MATCH(30, A1:A4, 0)", n(3.0)),
            ("=MATCH(35, A1:A4)", n(3.0)),
            ("=MATCH(35, A1:A4, 1)", n(3.0)),
            ("=MATCH(5, A1:A4, 1)", NA),
            ("=MATCH(\"B*\", C1:C4, 0)", n(2.0)),
            ("=MATCH(25, {40,30,20,10}, -1)", n(2.0)),
            ("=MATCH(30, A1:B4, 0)", NA),
            ("=MATCH(\"thirty\", A3:D3, 0)", n(2.0)),
            ("=INDEX(A1:C4, 2, 3)", t("Banana")),
            ("=INDEX(A1:A4, 3)", n(30.0)),
            ("=INDEX(A1:C1, 2)", t("ten")),
            ("=INDEX(A1:C4, 5, 1)", REF),
            ("=INDEX(A1:C4, -1, 1)", VALUE),
            ("=SUM(INDEX(A1:C4, 0, 1))", n(100.0)),
            ("=SUM(INDEX(A1:C4, 2, 0))", n(20.0)),
            ("=INDEX({1,2;3,4}, 2, 1)", n(3.0)),
            ("=INDEX(A1:B4, MATCH(\"thirty\", B1:B4, 0), 1)", n(30.0)),
            // A range ending in a function is not read yet.
            ("=SUM(A1:INDEX(A1:A4, 2))", VALUE),
        ],
    );
}

#[test]
fn xlookup_and_xmatch() {
    each_with(
        &TABLE,
        &[
            ("=XLOOKUP(30, A1:A4, B1:B4)", t("thirty")),
            ("=XLOOKUP(35, A1:A4, B1:B4)", NA),
            ("=XLOOKUP(35, A1:A4, B1:B4, \"none\")", t("none")),
            ("=XLOOKUP(35, A1:A4, B1:B4, , -1)", t("thirty")),
            ("=XLOOKUP(35, A1:A4, B1:B4, , 1)", t("forty")),
            ("=XLOOKUP(\"*an*\", C1:C4, A1:A4, , 2)", n(20.0)),
            ("=XLOOKUP(\"*an*\", C1:C4, A1:A4)", NA),
            ("=XLOOKUP(20, A1:A4, B1:B3)", VALUE),
            ("=XLOOKUP(5, A1:A4, B1:B4, , 0)", NA),
            ("=XLOOKUP(5, A1:A4, B1:B4, \"\", 0)", t("")),
            ("=XLOOKUP(\"ten\", B1:B4, A1:A4)", n(10.0)),
            ("=XMATCH(30, A1:A4)", n(3.0)),
            ("=XMATCH(35, A1:A4, 1)", n(4.0)),
            ("=XMATCH(35, A1:A4, -1)", n(3.0)),
            ("=XMATCH(\"c*\", C1:C4, 2)", n(3.0)),
            ("=XMATCH(5, {5,1,5}, 0, -1)", n(3.0)),
            ("=XMATCH(9, A1:A4)", NA),
        ],
    );
    // A whole row of the result range is given back, and spills.
    let mut workbook = book(&TABLE);
    set(&mut workbook, "E1", "=XLOOKUP(20, A1:A4, A1:C4)");
    assert_eq!(value(&workbook, "E1"), n(20.0));
    assert_eq!(value(&workbook, "F1"), t("twenty"));
    assert_eq!(value(&workbook, "G1"), t("Banana"));
}

#[test]
fn positions_and_sizes() {
    each(&[
        ("=ROW()", n(1000.0)),
        ("=COLUMN()", n(26.0)),
        ("=ROW(C5)", n(5.0)),
        ("=SUM(ROW(C5:D9))", n(35.0)),
        ("=SUM(COLUMN(C5:D9))", n(7.0)),
        ("=ROWS(C5:D9)", n(5.0)),
        ("=COLUMNS(C5:D9)", n(2.0)),
        ("=ROWS({1,2;3,4;5,6})", n(3.0)),
        ("=COLUMNS({1,2;3,4;5,6})", n(2.0)),
        ("=ROWS(A:A)", n(1_048_576.0)),
        ("=COLUMNS(1:1)", n(16_384.0)),
        ("=ROW(5)", VALUE),
        ("=ROW(Nowhere!A1)", REF),
        ("=SUM(ROW(A1:A3))", n(6.0)),
    ]);
    // ROW and ROWS do not read the cells they name: no loop with their own cell.
    let workbook = book(&[("A1", "=ROW(A1)+ROWS(A1:A3)")]);
    assert_eq!(value(&workbook, "A1"), n(4.0));
}

#[test]
fn addresses() {
    each(&[
        ("=ADDRESS(2, 3)", t("$C$2")),
        ("=ADDRESS(2, 3, 2)", t("C$2")),
        ("=ADDRESS(2, 3, 3)", t("$C2")),
        ("=ADDRESS(2, 3, 4)", t("C2")),
        ("=ADDRESS(2, 28, 4)", t("AB2")),
        ("=ADDRESS(2, 3, 1, FALSE)", t("R2C3")),
        ("=ADDRESS(2, 3, 4, FALSE)", t("R[2]C[3]")),
        ("=ADDRESS(1, 1, 1, TRUE, \"Sheet2\")", t("Sheet2!$A$1")),
        (
            "=ADDRESS(1, 1, 1, TRUE, \"My sheet\")",
            t("'My sheet'!$A$1"),
        ),
        ("=ADDRESS(0, 1)", VALUE),
        ("=ADDRESS(1, 1, 5)", VALUE),
    ]);
}

#[test]
fn indirect_follows_text_and_recalculates() {
    let mut workbook = book(&[
        ("A1", "5"),
        ("A2", "7"),
        ("B1", "A1"),
        ("C1", "=INDIRECT(B1)*2"),
    ]);
    assert_eq!(value(&workbook, "C1"), n(10.0));
    // The cell INDIRECT reads changing reaches it, though no written reference names it.
    set(&mut workbook, "A1", "6");
    assert_eq!(value(&workbook, "C1"), n(12.0));
    set(&mut workbook, "B1", "A2");
    assert_eq!(value(&workbook, "C1"), n(14.0));
    // Only what it reads now counts: A1 no longer does.
    set(&mut workbook, "A2", "1");
    assert_eq!(value(&workbook, "C1"), n(2.0));
    set(&mut workbook, "A1", "100");
    assert_eq!(value(&workbook, "C1"), n(2.0));

    set(&mut workbook, "D1", "=SUM(INDIRECT(\"A1:A2\"))");
    assert_eq!(value(&workbook, "D1"), n(101.0));
    set(&mut workbook, "A2", "3");
    assert_eq!(value(&workbook, "D1"), n(103.0));
    set(&mut workbook, "D2", "=INDIRECT(\"R1C1\", FALSE)");
    assert_eq!(value(&workbook, "D2"), n(100.0));
    set(&mut workbook, "D3", "=INDIRECT(\"R[-2]C[-3]\", FALSE)");
    assert_eq!(value(&workbook, "D3"), n(100.0));
    set(&mut workbook, "D4", "=INDIRECT(\"nope\")");
    assert_eq!(value(&workbook, "D4"), REF);
    // INDIRECT reaching its own cell is a loop.
    set(&mut workbook, "D5", "=INDIRECT(\"D5\")");
    assert_eq!(value(&workbook, "D5"), n(0.0));
    assert!(workbook.circular_reference(FIRST).unwrap().is_some());
}

#[test]
fn indirect_to_another_sheet_by_name() {
    let mut workbook = book(&[("A1", "=INDIRECT(\"'My data'!B2\")")]);
    assert_eq!(value(&workbook, "A1"), REF);
    workbook
        .apply(Op::AddSheet {
            id: "data".into(),
            name: "My data".into(),
        })
        .unwrap();
    // An empty cell a formula gives is 0, as in Excel.
    assert_eq!(value(&workbook, "A1"), n(0.0));
    set_on(&mut workbook, "data", "B2", "42");
    assert_eq!(value(&workbook, "A1"), n(42.0));
}

#[test]
fn offset_moves_a_reference_and_recalculates() {
    let mut workbook = book(&[
        ("A1", "1"),
        ("A2", "2"),
        ("A3", "3"),
        ("B1", "10"),
        ("C1", "=OFFSET(A1, 1, 1)"),
        ("C2", "=SUM(OFFSET(A1, 0, 0, 3, 1))"),
        ("C3", "=SUM(OFFSET(A1, 1, 0, 2))"),
    ]);
    assert_eq!(value(&workbook, "C1"), n(0.0));
    assert_eq!(value(&workbook, "C2"), n(6.0));
    assert_eq!(value(&workbook, "C3"), n(5.0));
    set(&mut workbook, "B2", "20");
    assert_eq!(value(&workbook, "C1"), n(20.0));
    set(&mut workbook, "A3", "30");
    assert_eq!(value(&workbook, "C2"), n(33.0));
    each(&[
        ("=OFFSET(A1, -1, 0)", REF),
        ("=OFFSET(A1, 0, 0, 0, 1)", REF),
        ("=ROWS(OFFSET(A1, 0, 0, 4, 2))", n(4.0)),
        ("=OFFSET(1, 0, 0)", VALUE),
    ]);
}

#[test]
fn choose_works_out_only_its_choice() {
    each(&[
        ("=CHOOSE(2, \"a\", \"b\", \"c\")", t("b")),
        ("=CHOOSE(2.9, \"a\", \"b\", \"c\")", t("b")),
        ("=CHOOSE(1, 1, 1/0)", n(1.0)),
        ("=CHOOSE(4, \"a\", \"b\", \"c\")", VALUE),
        ("=CHOOSE(0, \"a\")", VALUE),
        ("=SUM(CHOOSE(2, A1:A2, B1:B3))", n(0.0)),
    ]);
}
