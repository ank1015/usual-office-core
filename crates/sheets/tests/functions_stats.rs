//! The statistical functions, as Google Sheets computes them.

mod common;

use common::*;

const DATA: [(&str, &str); 7] = [
    ("A1", "1"),
    ("A2", "2"),
    ("A3", "text"),
    ("A4", "TRUE"),
    ("A6", "4"),
    ("A7", "'5"),
    ("A8", "2"),
];

#[test]
fn averages() {
    each_with(
        &DATA,
        &[
            ("=AVERAGE(A1:A8)", n(9.0 / 4.0)),
            ("=AVERAGE(TRUE, \"2\", 3)", n(2.0)),
            ("=AVERAGE(A3:A5)", DIV0),
            // Text counts as 0 and TRUE as 1: (1 + 2 + 0 + 1 + 4 + 0 + 2) / 7.
            ("=AVERAGEA(A1:A8)", n(10.0 / 7.0)),
            ("=AVERAGEA(A5)", DIV0),
        ],
    );
}

#[test]
fn counts() {
    each_with(
        &[
            ("A1", "1"),
            ("A2", "x"),
            ("A3", "=1/0"),
            ("A4", "=\"\""),
            ("A6", "TRUE"),
        ],
        &[
            ("=COUNT(A1:A6)", n(1.0)),
            ("=COUNT(1, \"2\", TRUE, A1)", n(2.0)),
            ("=COUNTA(A1:A6)", n(5.0)),
            ("=COUNTA(1, \"\", A5)", n(2.0)),
            ("=COUNTBLANK(A1:A6)", n(2.0)),
            ("=COUNTBLANK(B1:C2)", n(4.0)),
        ],
    );
}

#[test]
fn countif_and_countifs() {
    let inputs = [
        ("A1", "red"),
        ("A2", "Red"),
        ("A3", "blue"),
        ("A4", "10"),
        ("A5", "20"),
        ("B1", "1"),
        ("B2", "2"),
        ("B3", "3"),
        ("B4", "4"),
        ("B5", "5"),
    ];
    each_with(
        &inputs,
        &[
            ("=COUNTIF(A1:A5, \"red\")", n(2.0)),
            ("=COUNTIF(A1:A5, \"r*\")", n(2.0)),
            ("=COUNTIF(A1:A5, \"????\")", n(1.0)),
            ("=COUNTIF(A1:A5, \">=10\")", n(2.0)),
            ("=COUNTIF(A1:A5, 10)", n(1.0)),
            ("=COUNTIF(A1:A6, \"\")", n(1.0)),
            ("=COUNTIF(A1:A6, \"<>red\")", n(4.0)),
            ("=COUNTIF(A1:A5, \"<c\")", n(1.0)),
            ("=COUNTIF(A:A, \"\")", n(995.0)),
            ("=COUNTIFS(A1:A5, \"red\", B1:B5, \">1\")", n(1.0)),
            ("=COUNTIFS(A1:A5, \"<>blue\", B1:B5, \"<=4\")", n(3.0)),
            ("=COUNTIFS(A1:A5, \"red\", B1:B4, \">1\")", VALUE),
            ("=COUNTIFS(A1:A5)", NA),
        ],
    );
}

#[test]
fn conditional_averages_and_extremes() {
    let inputs = [
        ("A1", "a"),
        ("A2", "b"),
        ("A3", "a"),
        ("A4", "a"),
        ("B1", "10"),
        ("B2", "20"),
        ("B3", "30"),
        ("B4", "x"),
        ("C1", "1"),
        ("C2", "1"),
        ("C3", "2"),
        ("C4", "2"),
    ];
    each_with(
        &inputs,
        &[
            ("=AVERAGEIF(A1:A4, \"a\", B1:B4)", n(20.0)),
            ("=AVERAGEIF(B1:B4, \">15\")", n(25.0)),
            ("=AVERAGEIF(A1:A4, \"z\", B1:B4)", DIV0),
            ("=AVERAGEIFS(B1:B4, A1:A4, \"a\", C1:C4, 2)", n(30.0)),
            ("=MAXIFS(B1:B4, A1:A4, \"a\")", n(30.0)),
            ("=MINIFS(B1:B4, A1:A4, \"a\")", n(10.0)),
            ("=MINIFS(B1:B4, A1:A4, \"z\")", n(0.0)),
            ("=MAXIFS(B1:B4, A1:A4, \"a\", C1:C4, 1)", n(10.0)),
        ],
    );
}

#[test]
fn extremes() {
    each_with(
        &DATA,
        &[
            ("=MAX(A1:A8)", n(4.0)),
            ("=MIN(A1:A8)", n(1.0)),
            ("=MAX(A3:A5)", n(0.0)),
            ("=MAX(-1, \"-3\")", n(-1.0)),
            ("=MAXA(A3:A4)", n(1.0)),
            ("=MINA(A1:A8)", n(0.0)),
            ("=MIN(\"x\")", VALUE),
        ],
    );
}

#[test]
fn middle_and_most_common() {
    each(&[
        ("=MEDIAN(1, 3, 2)", n(2.0)),
        ("=MEDIAN(1, 2, 3, 4)", n(2.5)),
        ("=MEDIAN(\"x\")", VALUE),
        ("=MODE(1, 2, 2, 3, 3)", n(2.0)),
        ("=MODE(1, 2, 3)", NA),
        ("=MODE({4,4,5,5,5})", n(5.0)),
    ]);
    assert_eq!(eval("=MEDIAN(A1:A3)", &[("A1", "x")]), NUM);
}

#[test]
fn ordered_statistics() {
    let inputs = [
        ("A1", "3"),
        ("A2", "1"),
        ("A3", "4"),
        ("A4", "1"),
        ("A5", "5"),
    ];
    each_with(
        &inputs,
        &[
            ("=LARGE(A1:A5, 1)", n(5.0)),
            ("=LARGE(A1:A5, 2)", n(4.0)),
            ("=LARGE(A1:A5, 6)", NUM),
            ("=LARGE(A1:A5, 0)", NUM),
            ("=SMALL(A1:A5, 2)", n(1.0)),
            ("=SMALL(A1:A5, 3)", n(3.0)),
            ("=RANK(4, A1:A5)", n(2.0)),
            ("=RANK(1, A1:A5)", n(4.0)),
            ("=RANK(1, A1:A5, 1)", n(1.0)),
            ("=RANK(5, A1:A5, 1)", n(5.0)),
            ("=RANK(2, A1:A5)", NA),
            ("=PERCENTILE(A1:A5, 0.5)", n(3.0)),
            ("=PERCENTILE(A1:A5, 0.25)", n(1.0)),
            ("=PERCENTILE(A1:A5, 0.9)", n(4.6)),
            ("=PERCENTILE(A1:A5, 1.5)", NUM),
            ("=QUARTILE(A1:A5, 0)", n(1.0)),
            ("=QUARTILE(A1:A5, 2)", n(3.0)),
            ("=QUARTILE(A1:A5, 4)", n(5.0)),
            ("=QUARTILE(A1:A5, 5)", NUM),
        ],
    );
}

#[test]
fn spread() {
    let inputs = [
        ("A1", "2"),
        ("A2", "4"),
        ("A3", "4"),
        ("A4", "4"),
        ("A5", "5"),
        ("A6", "5"),
        ("A7", "7"),
        ("A8", "9"),
    ];
    close("=STDEVP(A1:A8)", &inputs, 2.0);
    close("=VARP(A1:A8)", &inputs, 4.0);
    close("=VAR(A1:A8)", &inputs, 32.0 / 7.0);
    close("=STDEV(A1:A8)", &inputs, (32.0f64 / 7.0).sqrt());
    each(&[("=STDEV(1)", DIV0), ("=VAR(1)", DIV0), ("=VARP(1)", n(0.0))]);
}

#[test]
fn correlation() {
    let inputs = [
        ("A1", "1"),
        ("A2", "2"),
        ("A3", "3"),
        ("A4", "x"),
        ("B1", "2"),
        ("B2", "4"),
        ("B3", "7"),
        ("B4", "9"),
    ];
    close("=CORREL(A1:A3, B1:B3)", &inputs, 0.993_399_267_798_783);
    close("=CORREL(A1:A4, B1:B4)", &inputs, 0.993_399_267_798_783);
    each_with(
        &inputs,
        &[
            ("=CORREL(A1:A3, B1:B2)", NA),
            ("=CORREL(A1:A1, B1:B1)", DIV0),
        ],
    );
}

// SHEETS-RIBBON-008: each Excel Total Row aggregate and its hidden-row variant.
#[test]
fn subtotal_function_numbers_and_visibility() {
    use usual_sheets::Op;
    let inputs = [
        ("A1", "2"),
        ("A2", "4"),
        ("A3", "text"),
        ("A4", "=SUBTOTAL(9,A1:A2)"),
    ];
    for (i, expected) in [
        3.0,
        2.0,
        3.0,
        4.0,
        2.0,
        8.0,
        2_f64.sqrt(),
        1.0,
        6.0,
        2.0,
        1.0,
    ]
    .into_iter()
    .enumerate()
    {
        for base in [1, 101] {
            close(&format!("=SUBTOTAL({},A1:A4)", base + i), &inputs, expected);
        }
    }
    let mut w = book(&inputs);
    set(&mut w, "B1", "=SUBTOTAL(109,A1:A4)");
    set(&mut w, "C1", "=B1*2");
    w.apply(Op::HideRows {
        sheet: FIRST.into(),
        start: 0,
        end: 0,
    })
    .unwrap();
    assert_eq!(value(&w, "C1"), n(8.0));
    assert_eq!(value(&w, "A4"), n(6.0));
    w.apply(Op::ShowRows {
        sheet: FIRST.into(),
        start: 0,
        end: 0,
    })
    .unwrap();
    assert_eq!(value(&w, "C1"), n(12.0));
}
