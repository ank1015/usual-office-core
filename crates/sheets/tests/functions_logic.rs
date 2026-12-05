//! The logical and information functions, as Google Sheets computes them.

mod common;

use common::*;
use usual_sheets::FormulaError;

#[test]
fn if_and_ifs() {
    each(&[
        ("=IF(1>0, \"yes\", \"no\")", t("yes")),
        ("=IF(0, \"yes\")", b(false)),
        ("=IF(TRUE, 1, 1/0)", n(1.0)),
        ("=IF(\"x\", 1, 2)", VALUE),
        ("=IF(1/0, 1, 2)", DIV0),
        ("=IF(TRUE,,1)", Value::Empty),
        ("=IFS(1>2, \"a\", 2>1, \"b\")", t("b")),
        ("=IFS(FALSE, 1)", NA),
        ("=IFS(FALSE, 1/0, TRUE, 2)", n(2.0)),
        ("=IFS(TRUE)", NA),
        ("=IFS(\"x\", 1)", VALUE),
    ]);
}

use usual_sheets::Value;

#[test]
fn iferror_and_ifna() {
    each(&[
        ("=IFERROR(1/0, \"oops\")", t("oops")),
        ("=IFERROR(5, \"oops\")", n(5.0)),
        ("=IFERROR(1/0)", Value::Empty),
        ("=IFERROR(NA(), 1)", n(1.0)),
        ("=IFNA(NA(), \"none\")", t("none")),
        ("=IFNA(1/0, \"none\")", DIV0),
        ("=IFNA(3, 1/0)", n(3.0)),
    ]);
    assert_eq!(eval("=IFERROR(A1, 0)", &[("A1", "=1/0")]), n(0.0));
}

#[test]
fn and_or_xor_not() {
    let inputs = [("A1", "TRUE"), ("A2", "text"), ("A3", "0")];
    each_with(
        &inputs,
        &[
            ("=AND(TRUE, 1)", b(true)),
            ("=AND(TRUE, 0)", b(false)),
            ("=AND(A1:A2)", b(true)),
            ("=AND(A1:A3)", b(false)),
            ("=AND(A2)", VALUE),
            ("=AND(\"x\")", VALUE),
            ("=OR(FALSE, 0, 1)", b(true)),
            ("=OR(A3, FALSE)", b(false)),
            ("=OR(1/0, TRUE)", DIV0),
            ("=XOR(TRUE, FALSE)", b(true)),
            ("=XOR(TRUE, TRUE)", b(false)),
            ("=XOR(TRUE, TRUE, TRUE)", b(true)),
            ("=XOR(A1:A3)", b(true)),
            ("=NOT(0)", b(true)),
            ("=NOT(A1)", b(false)),
            ("=TRUE()", b(true)),
            ("=FALSE()", b(false)),
            ("=TRUE(1)", NA),
        ],
    );
}

#[test]
fn switch_picks_the_first_matching_case() {
    each(&[
        ("=SWITCH(2, 1, \"one\", 2, \"two\")", t("two")),
        ("=SWITCH(3, 1, \"one\", 2, \"two\", \"other\")", t("other")),
        ("=SWITCH(3, 1, \"one\", 2, \"two\")", NA),
        ("=SWITCH(\"B\", \"a\", 1, \"b\", 2)", n(2.0)),
        ("=SWITCH(1, \"1\", \"text\", 1, \"number\")", t("number")),
        ("=SWITCH(1, 1, \"one\", 1/0)", t("one")),
        ("=SWITCH(1/0, 1, 2)", DIV0),
    ]);
}

#[test]
fn what_kind_a_value_is() {
    let inputs = [
        ("A1", "1"),
        ("A2", "x"),
        ("A3", "=1/0"),
        ("A4", "TRUE"),
        ("A5", "=NA()"),
        ("A7", "=\"\""),
    ];
    each_with(
        &inputs,
        &[
            ("=ISBLANK(A6)", b(true)),
            ("=ISBLANK(A7)", b(false)),
            ("=ISBLANK(A1)", b(false)),
            ("=ISNUMBER(A1)", b(true)),
            ("=ISNUMBER(\"1\")", b(false)),
            ("=ISTEXT(A2)", b(true)),
            ("=ISTEXT(A1)", b(false)),
            ("=ISLOGICAL(A4)", b(true)),
            ("=ISLOGICAL(1)", b(false)),
            ("=ISERROR(A3)", b(true)),
            ("=ISERROR(A5)", b(true)),
            ("=ISERROR(A1)", b(false)),
            ("=ISERR(A3)", b(true)),
            ("=ISERR(A5)", b(false)),
            ("=ISNA(A5)", b(true)),
            ("=ISNA(A3)", b(false)),
            ("=ISEVEN(4)", b(true)),
            ("=ISEVEN(3.9)", b(false)),
            ("=ISODD(-3)", b(true)),
            ("=ISODD(\"x\")", VALUE),
            ("=ISEVEN(A3)", DIV0),
        ],
    );
}

#[test]
fn conversions_and_types() {
    let inputs = [("A1", "x"), ("A2", "=1/0")];
    each_with(
        &inputs,
        &[
            ("=N(5)", n(5.0)),
            ("=N(TRUE)", n(1.0)),
            ("=N(\"7\")", n(0.0)),
            ("=N(A2)", DIV0),
            ("=T(\"a\")", t("a")),
            ("=T(1)", t("")),
            ("=T(A1)", t("x")),
            ("=NA()", NA),
            ("=TYPE(1)", n(1.0)),
            ("=TYPE(\"a\")", n(2.0)),
            ("=TYPE(TRUE)", n(4.0)),
            ("=TYPE(A2)", n(16.0)),
            ("=TYPE(A1:A2)", n(64.0)),
            ("=TYPE({1,2})", n(64.0)),
            ("=ERROR.TYPE(A2)", n(2.0)),
            ("=ERROR.TYPE(NA())", n(7.0)),
            ("=ERROR.TYPE(#REF!)", n(4.0)),
            ("=ERROR.TYPE(#n/a)", n(7.0)),
            ("=ISERROR(#VALUE!)", b(true)),
            ("=#DIV/0!", DIV0),
            ("=ERROR.TYPE(#REF)", err(FormulaError::Parse)),
            ("=ERROR.TYPE(1)", NA),
            ("=error.type(FOO())", n(5.0)),
        ],
    );
    assert_eq!(calc("=ERROR.TYPE(1+)"), err(FormulaError::Parse));
}
