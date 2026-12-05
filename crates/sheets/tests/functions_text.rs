//! The text functions, as Google Sheets computes them.

mod common;

use common::*;
use usual_sheets::Value;

#[test]
fn joining() {
    let inputs = [("A1", "a"), ("A3", "c"), ("B1", "1"), ("B2", "TRUE")];
    each_with(
        &inputs,
        &[
            ("=CONCATENATE(\"x\", 2.5, TRUE)", t("x2.5TRUE")),
            ("=CONCATENATE(A1:A3, B1:B2)", t("ac1TRUE")),
            ("=CONCATENATE(0.1+0.2)", t("0.3")),
            ("=CONCAT(\"a\", 1)", t("a1")),
            ("=CONCAT(\"a\", \"b\", \"c\")", NA),
            ("=TEXTJOIN(\", \", TRUE, A1:A3)", t("a, c")),
            ("=TEXTJOIN(\"-\", FALSE, A1:A3)", t("a--c")),
            ("=TEXTJOIN(\"\", TRUE, A1:A3, \"d\", {1,2})", t("acd12")),
            ("=\"n=\"&10^21", t("n=1E+21")),
            ("=\"n=\"&1/3", t("n=0.333333333333333")),
            ("=\"n=\"&-0.00000000001", t("n=-1E-11")),
            ("=\"n=\"&0.0000000001", t("n=0.0000000001")),
            ("=\"n=\"&123456789012345", t("n=123456789012345")),
        ],
    );
}

#[test]
fn parts_of_text() {
    each(&[
        ("=LEFT(\"hello\", 2)", t("he")),
        ("=LEFT(\"hello\")", t("h")),
        ("=LEFT(\"hi\", 10)", t("hi")),
        ("=LEFT(\"hello\", -1)", VALUE),
        ("=RIGHT(\"hello\", 3)", t("llo")),
        ("=RIGHT(\"hello\")", t("o")),
        ("=RIGHT(12345, 2)", t("45")),
        ("=MID(\"hello\", 2, 3)", t("ell")),
        ("=MID(\"hello\", 10, 3)", t("")),
        ("=MID(\"hello\", 0, 3)", VALUE),
        ("=MID(\"héllo\", 2, 1)", t("é")),
        ("=LEN(\"héllo\")", n(5.0)),
        ("=LEN(123)", n(3.0)),
        ("=LEN(\"\")", n(0.0)),
    ]);
}

#[test]
fn case_and_spaces() {
    each(&[
        ("=LOWER(\"HeLLo\")", t("hello")),
        ("=UPPER(\"straße\")", t("STRASSE")),
        (
            "=PROPER(\"the QUICK brown-fox's 2nd\")",
            t("The Quick Brown-Fox'S 2Nd"),
        ),
        ("=TRIM(\"  a   b  c \")", t("a b c")),
        ("=CLEAN(\"a\"&CHAR(9)&\"b\"&CHAR(10))", t("ab")),
    ]);
}

#[test]
fn replacing() {
    each(&[
        ("=SUBSTITUTE(\"a-b-c\", \"-\", \"+\")", t("a+b+c")),
        ("=SUBSTITUTE(\"a-b-c\", \"-\", \"+\", 2)", t("a-b+c")),
        ("=SUBSTITUTE(\"a-b-c\", \"-\", \"+\", 3)", t("a-b-c")),
        ("=SUBSTITUTE(\"a-b-c\", \"-\", \"+\", 0)", VALUE),
        ("=SUBSTITUTE(\"abc\", \"\", \"x\")", t("abc")),
        ("=SUBSTITUTE(\"aaa\", \"aa\", \"b\")", t("ba")),
        ("=REPLACE(\"abcdef\", 2, 3, \"X\")", t("aXef")),
        ("=REPLACE(\"abc\", 5, 1, \"X\")", t("abcX")),
        ("=REPLACE(\"abc\", 0, 1, \"X\")", VALUE),
        ("=REPT(\"ab\", 3)", t("ababab")),
        ("=REPT(\"ab\", 0)", t("")),
        ("=REPT(\"ab\", -1)", VALUE),
        ("=REPT(\"ab\", 30000)", VALUE),
    ]);
}

#[test]
fn finding() {
    each(&[
        ("=FIND(\"b\", \"abcb\")", n(2.0)),
        ("=FIND(\"b\", \"abcb\", 3)", n(4.0)),
        ("=FIND(\"B\", \"abc\")", VALUE),
        ("=FIND(\"\", \"abc\", 2)", n(2.0)),
        ("=FIND(\"a\", \"abc\", 5)", VALUE),
        ("=SEARCH(\"B\", \"abc\")", n(2.0)),
        ("=SEARCH(\"cd\", \"ABCD\", 2)", n(3.0)),
        ("=SEARCH(\"x\", \"abc\")", VALUE),
        ("=EXACT(\"a\", \"a\")", b(true)),
        ("=EXACT(\"a\", \"A\")", b(false)),
        ("=EXACT(1, \"1\")", b(true)),
    ]);
}

#[test]
fn numbers_from_text_and_codes() {
    each(&[
        ("=VALUE(\"12.5\")", n(12.5)),
        ("=VALUE(\"50%\")", n(0.5)),
        ("=VALUE(\"$1,234.50\")", n(1234.5)),
        ("=VALUE(\"1/2/2020\")", n(43832.0)),
        ("=VALUE(\"12:00\")", n(0.5)),
        ("=VALUE(\"\")", n(0.0)),
        ("=VALUE(\"abc\")", VALUE),
        ("=VALUE(7)", n(7.0)),
        ("=\"1,000\"+1", n(1001.0)),
        // An empty text is 0, as in Sheets.
        ("=\"\"+1", n(1.0)),
        ("=VALUE(\"1 1/4\")", n(1.25)),
        ("=\"2020-01-02\"+0", n(43832.0)),
        ("=CHAR(65)", t("A")),
        ("=CHAR(9731)", t("☃")),
        ("=CHAR(0)", VALUE),
        ("=CODE(\"A\")", n(65.0)),
        ("=CODE(\"☃x\")", n(9731.0)),
        ("=CODE(\"\")", VALUE),
    ]);
}

#[test]
fn text_formats_numbers() {
    each(&[
        ("=TEXT(1234.567, \"0.00\")", t("1234.57")),
        ("=TEXT(1234.567, \"#,##0\")", t("1,235")),
        ("=TEXT(1234567.891, \"#,##0.00\")", t("1,234,567.89")),
        ("=TEXT(0.256, \"0.0%\")", t("25.6%")),
        ("=TEXT(5, \"000\")", t("005")),
        ("=TEXT(0.5, \"#.##\")", t(".5")),
        ("=TEXT(2, \"0.0#\")", t("2.0")),
        ("=TEXT(-5, \"0.00\")", t("-5.00")),
        ("=TEXT(-5, \"0;(0)\")", t("(5)")),
        ("=TEXT(0, \"0;-0;\"\"zero\"\"\")", t("zero")),
        ("=TEXT(1234.5, \"$#,##0.00\")", t("$1,234.50")),
        ("=TEXT(12345, \"0.00E+00\")", t("1.23E+04")),
        ("=TEXT(0.00012, \"0.0E+0\")", t("1.2E-4")),
        ("=TEXT(1500000, \"0.0,,\\M\")", t("1.5M")),
        ("=TEXT(123456789, \"000-00-0000\")", t("123-45-6789")),
        ("=TEXT(\"abc\", \"0.00\")", t("abc")),
        ("=TEXT(\"abc\", \"\"\"<\"\"@\"\">\"\"\")", t("<abc>")),
        ("=TEXT(\"12\", \"0.0\")", t("12.0")),
    ]);
}

#[test]
fn text_formats_dates_and_times() {
    // 43832.75 is 2020-01-02 at 18:00, a Thursday.
    each(&[
        ("=TEXT(43832.75, \"yyyy-mm-dd\")", t("2020-01-02")),
        ("=TEXT(43832.75, \"m/d/yy\")", t("1/2/20")),
        (
            "=TEXT(43832.75, \"dddd, mmmm d, yyyy\")",
            t("Thursday, January 2, 2020"),
        ),
        ("=TEXT(43832.75, \"ddd mmm\")", t("Thu Jan")),
        ("=TEXT(43832.75, \"hh:mm\")", t("18:00")),
        ("=TEXT(43832.75, \"h:mm AM/PM\")", t("6:00 PM")),
        ("=TEXT(0.5 + 1/86400*5, \"h:mm:ss\")", t("12:00:05")),
        ("=TEXT(1.25, \"[h]:mm\")", t("30:00")),
        ("=TEXT(0.0000115740740740741, \"ss.00\")", t("01.00")),
        ("=TEXT(-1, \"yyyy-mm-dd\")", t("1899-12-29")),
    ]);
}

#[test]
fn split_divides_text() {
    let mut workbook = book(&[("A1", "=SPLIT(\"a,b,,3\", \",\")")]);
    assert_eq!(value(&workbook, "A1"), t("a"));
    assert_eq!(value(&workbook, "B1"), t("b"));
    // Empty parts are dropped, and a part that reads as a number is one.
    assert_eq!(value(&workbook, "C1"), n(3.0));
    assert_eq!(value(&workbook, "D1"), Value::Empty);
    set(&mut workbook, "A2", "=SPLIT(\"a,b;c\", \",;\")");
    assert_eq!(value(&workbook, "C2"), t("c"));
    set(&mut workbook, "A3", "=SPLIT(\"a,;b\", \",;\", FALSE)");
    assert_eq!(value(&workbook, "A3"), t("a"));
    assert_eq!(value(&workbook, "B3"), t("b"));
    set(&mut workbook, "A4", "=SPLIT(\"a,,b\", \",\", TRUE, FALSE)");
    assert_eq!(value(&workbook, "B4"), Value::Empty);
    assert_eq!(value(&workbook, "C4"), t("b"));
    each(&[
        ("=SPLIT(\"abc\", \"\")", VALUE),
        ("=COLUMNS(SPLIT(\"a b c\", \" \"))", n(3.0)),
    ]);
}
