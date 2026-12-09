//! Formula engine, dependency graph, dynamic arrays, lambdas, rewriting, and function coverage.

use super::common::{
    DIV0, FIRST, NA, NAME, NUM, VALUE, b, book, close, each, each_with, eval, n, set, set_on, t,
    value, value_on,
};
use usual_sheets::{CellRef, FormulaError, Op, Value, Workbook};

#[test]
fn core_math_logic_text_and_stats_functions() {
    each(&[
        ("=1+2*3", n(7.0)),
        ("=SUM(1,2,3,4)", n(10.0)),
        ("=ROUND(-1.005,2)", n(-1.01)),
        ("=MOD(10,3)", n(1.0)),
        ("=POWER(2,8)", n(256.0)),
        ("=SQRT(81)", n(9.0)),
        ("=IF(TRUE,10,20)", n(10.0)),
        ("=IFS(FALSE,1,TRUE,2)", n(2.0)),
        ("=SWITCH(2,1,\"a\",2,\"b\",\"c\")", t("b")),
        ("=AND(TRUE,1=1)", b(true)),
        ("=OR(FALSE,TRUE)", b(true)),
        ("=IFERROR(1/0,\"ok\")", t("ok")),
        ("=1/0", DIV0),
        ("=UNKNOWNFUNC()", NAME),
        ("=SQRT(-1)", NUM),
        ("=1+\"abc\"", VALUE),
        ("=LEFT(\"hello\",2)", t("he")),
        ("=RIGHT(\"hello\",2)", t("lo")),
        ("=MID(\"hello\",2,3)", t("ell")),
        ("=TRIM(\"  a   b  \")", t("a b")),
        ("=TEXTJOIN(\",\",TRUE,\"a\",\"\",\"b\")", t("a,b")),
        ("=SUBSTITUTE(\"a-b-c\",\"-\",\"/\")", t("a/b/c")),
        ("=REGEXEXTRACT(\"abc-123\",\"[0-9]+\")", t("123")),
        ("=REGEXTEST(\"abc123\",\"[0-9]+\")", b(true)),
        ("=AVERAGE(2,4,6)", n(4.0)),
        ("=MEDIAN(1,9,3)", n(3.0)),
        ("=MIN(5,2,8)", n(2.0)),
        ("=MAX(5,2,8)", n(8.0)),
        ("=COUNTA(\"a\",1,\"\")", n(3.0)),
    ]);
}

#[test]
fn lookup_date_financial_engineering_and_info_functions() {
    each_with(
        &[
            ("A1", "apple"),
            ("B1", "10"),
            ("A2", "banana"),
            ("B2", "20"),
            ("A3", "cherry"),
            ("B3", "30"),
        ],
        &[
            ("=VLOOKUP(\"banana\",A1:B3,2,FALSE)", n(20.0)),
            ("=XLOOKUP(\"cherry\",A1:A3,B1:B3)", n(30.0)),
            ("=XLOOKUP(\"missing\",A1:A3,B1:B3,\"none\")", t("none")),
            ("=XLOOKUP(\"missing\",A1:A3,B1:B3)", NA),
            ("=INDEX(B1:B3,MATCH(\"apple\",A1:A3,0))", n(10.0)),
            ("=SUMIF(A1:A3,\"banana\",B1:B3)", n(20.0)),
            ("=COUNTIFS(B1:B3,\">=20\")", n(2.0)),
            ("=ISNUMBER(B1)", b(true)),
            ("=ISTEXT(A1)", b(true)),
            ("=ISBLANK(C1)", b(true)),
        ],
    );
    each(&[
        ("=YEAR(DATE(2025,6,15))", n(2025.0)),
        ("=MONTH(DATE(2025,6,15))", n(6.0)),
        ("=DAY(DATE(2025,6,15))", n(15.0)),
        ("=EOMONTH(DATE(2024,2,10),0)-DATE(2024,2,1)", n(28.0)),
        ("=DEC2HEX(255)", t("FF")),
        ("=HEX2DEC(\"FF\")", n(255.0)),
        ("=COMPLEX(3,4)", t("3+4i")),
        ("=IMABS(\"3+4i\")", n(5.0)),
    ]);
    close("=PV(0.05,10,-100)", &[], 772.173_492_918_481_2);
    close("=FV(0.05,10,-100)", &[], 1_257.789_253_554_883_4);
    close("=NPV(0.1,100,100,100)", &[], 248.685_199_098_422_23);
    close("=NORM.S.DIST(0,TRUE)", &[], 0.5);
    assert_eq!(eval("=SUM(A1:A2)", &[("A1", "1"), ("A2", "2")]), n(3.0));
}

#[test]
fn dynamic_arrays_spills_and_lambdas() {
    let mut wb = book(&[("A1", "3"), ("A2", "1"), ("A3", "2"), ("A4", "1")]);
    set(&mut wb, "C1", "=SORT(UNIQUE(A1:A4))");
    assert_eq!(value(&wb, "C1"), n(1.0));
    assert_eq!(value(&wb, "C2"), n(2.0));
    assert_eq!(value(&wb, "C3"), n(3.0));

    // Blocking a spill reports #SPILL! and clearing restores it.
    set(&mut wb, "C2", "block");
    assert_eq!(value(&wb, "C1"), Value::Error(FormulaError::Spill));
    set(&mut wb, "C2", "");
    assert_eq!(value(&wb, "C1"), n(1.0));
    assert_eq!(value(&wb, "C2"), n(2.0));

    each(&[
        ("=LET(x,5,y,x*2,y+1)", n(11.0)),
        ("=LAMBDA(a,b,a+b)(3,4)", n(7.0)),
        ("=SUM(MAP(SEQUENCE(4),LAMBDA(v,v*v)))", n(30.0)),
        ("=REDUCE(0,SEQUENCE(5),LAMBDA(acc,v,acc+v))", n(15.0)),
        ("=SUM(FILTER(SEQUENCE(5),SEQUENCE(5)>3))", n(9.0)),
    ]);
}

#[test]
fn dependency_graph_cycles_open_ranges_and_sheet_rewrites() {
    let mut wb = Workbook::new();
    set(&mut wb, "A1", "=B1");
    set(&mut wb, "B1", "=A1");
    assert!(wb.circular_reference(FIRST).unwrap().is_some());
    set(&mut wb, "B1", "5");
    assert_eq!(value(&wb, "A1"), n(5.0));

    // Open-ended ranges & cross-sheet rename rewriting.
    wb.apply(Op::AddSheet {
        id: "s2".into(),
        name: "Costs".into(),
    })
    .unwrap();
    set_on(&mut wb, "s2", "A1", "10");
    set_on(&mut wb, "s2", "A2", "20");
    set(&mut wb, "D1", "=SUM(Costs!A1:A)");
    assert_eq!(value(&wb, "D1"), n(30.0));
    wb.apply(Op::RenameSheet {
        sheet: "s2".into(),
        name: "My Costs".into(),
    })
    .unwrap();
    let CellRef { row, col } = CellRef::from_a1("D1").unwrap();
    assert_eq!(
        wb.cell(FIRST, row, col).unwrap().unwrap().input,
        "=SUM('My Costs'!A1:A)"
    );
    assert_eq!(value_on(&wb, FIRST, "D1"), n(30.0));

    // Deep chain without stack overflow.
    let mut chain = Workbook::new();
    set(&mut chain, "A500", "1");
    let ops: Vec<Op> = (0..499)
        .rev()
        .map(|r| Op::SetCell {
            sheet: FIRST.into(),
            row: r,
            col: 0,
            input: format!("=A{}+1", r + 2),
        })
        .collect();
    chain.apply_ops_with_reverse(ops).unwrap();
    assert_eq!(value(&chain, "A1"), n(500.0));
    assert!(!usual_sheets::function_catalog().is_empty());
    assert_eq!(
        usual_sheets::translate_formula("=A1+$B$2", 1, 2),
        "=C2+$B$2"
    );
}
