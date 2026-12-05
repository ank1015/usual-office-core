//! The math functions, as Google Sheets computes them.

mod common;

use common::*;

#[test]
fn sum_and_product() {
    let inputs = [
        ("A1", "1"),
        ("A2", "2"),
        ("A3", "text"),
        ("A4", "TRUE"),
        ("A5", "'3"),
    ];
    each_with(
        &inputs,
        &[
            ("=SUM(A1:A5)", n(3.0)),
            ("=SUM(A1:A5, 10, \"5\", TRUE)", n(19.0)),
            ("=SUM(\"x\")", VALUE),
            ("=SUM(1,)", n(1.0)),
            ("=SUM({1,2;3,4})", n(10.0)),
            ("=PRODUCT(A1:A5)", n(2.0)),
            ("=PRODUCT(2, 3, \"4\")", n(24.0)),
            ("=PRODUCT(A3)", n(0.0)),
        ],
    );
    assert_eq!(eval("=SUM(A1:A2)", &[("A1", "1"), ("A2", "=1/0")]), DIV0);
}

#[test]
fn sumif_with_criteria_and_wildcards() {
    let inputs = [
        ("A1", "apple"),
        ("A2", "banana"),
        ("A3", "apricot"),
        ("A4", "5"),
        ("A5", "12"),
        ("B1", "1"),
        ("B2", "2"),
        ("B3", "3"),
        ("B4", "4"),
        ("B5", "5"),
    ];
    each_with(
        &inputs,
        &[
            ("=SUMIF(A1:A5, \"ap*\", B1:B5)", n(4.0)),
            ("=SUMIF(A1:A5, \"?anana\", B1:B5)", n(2.0)),
            ("=SUMIF(A1:A5, \">5\", B1:B5)", n(5.0)),
            ("=SUMIF(A1:A5, \">=5\", B1:B5)", n(9.0)),
            ("=SUMIF(A1:A5, \"<>apple\", B1:B5)", n(14.0)),
            ("=SUMIF(A1:A5, 5, B1:B5)", n(4.0)),
            ("=SUMIF(A1:A5, \"APPLE\", B1:B5)", n(1.0)),
            ("=SUMIF(A4:A5, \">1\")", n(17.0)),
            // A sum range of another shape is taken from its top left.
            ("=SUMIF(A1:A5, \"banana\", B1)", n(2.0)),
            ("=SUMIF(B1:B5, \"<3\")", n(3.0)),
        ],
    );
}

#[test]
fn sumif_matches_empty_cells_and_escaped_wildcards() {
    let inputs = [
        ("A1", "x"),
        ("A3", "a*b"),
        ("A4", "aXb"),
        ("B1", "1"),
        ("B2", "2"),
        ("B3", "4"),
        ("B4", "8"),
    ];
    each_with(
        &inputs,
        &[
            ("=SUMIF(A1:A4, \"\", B1:B4)", n(2.0)),
            ("=SUMIF(A1:A4, \"=\", B1:B4)", n(2.0)),
            ("=SUMIF(A1:A4, \"<>\", B1:B4)", n(13.0)),
            ("=SUMIF(A1:A4, \"a~*b\", B1:B4)", n(4.0)),
            ("=SUMIF(A1:A4, \"a*b\", B1:B4)", n(12.0)),
        ],
    );
}

#[test]
fn sumifs_with_several_criteria() {
    let inputs = [
        ("A1", "east"),
        ("A2", "west"),
        ("A3", "east"),
        ("A4", "east"),
        ("B1", "10"),
        ("B2", "20"),
        ("B3", "30"),
        ("B4", "40"),
        ("C1", "1"),
        ("C2", "2"),
        ("C3", "3"),
        ("C4", "4"),
    ];
    each_with(
        &inputs,
        &[
            ("=SUMIFS(C1:C4, A1:A4, \"east\", B1:B4, \">15\")", n(7.0)),
            ("=SUMIFS(C1:C4, A1:A4, \"east\")", n(8.0)),
            ("=SUMIFS(C1:C4, A1:A4, \"north\")", n(0.0)),
            ("=SUMIFS(C1:C4, A1:A3, \"east\")", VALUE),
            ("=SUMIFS(C1:C4, A1:A4)", NA),
            ("=SUMIFS(C:C, A:A, \"east\", B:B, \"<35\")", n(4.0)),
        ],
    );
}

#[test]
fn sumproduct_multiplies_ranges_and_arrays() {
    let inputs = [
        ("A1", "1"),
        ("A2", "2"),
        ("A3", "3"),
        ("B1", "4"),
        ("B2", "5"),
        ("B3", "x"),
    ];
    each_with(
        &inputs,
        &[
            ("=SUMPRODUCT(A1:A3, B1:B3)", n(14.0)),
            ("=SUMPRODUCT(A1:A3)", n(6.0)),
            ("=SUMPRODUCT(A1:A3, B1:B2)", VALUE),
            ("=SUMPRODUCT({1,2},{3,4})", n(11.0)),
            // Its arguments are arrays, as inside ARRAYFORMULA.
            ("=SUMPRODUCT((A1:A3>1)*A1:A3)", n(5.0)),
            ("=SUMPRODUCT(A1:A3*2)", n(12.0)),
        ],
    );
}

#[test]
fn rounding() {
    each(&[
        ("=ROUND(2.5)", n(3.0)),
        ("=ROUND(-2.5)", n(-3.0)),
        ("=ROUND(1.005, 2)", n(1.01)),
        ("=ROUND(1234.5678, -2)", n(1200.0)),
        ("=ROUND(\"2.4\")", n(2.0)),
        ("=ROUND(\"x\")", VALUE),
        ("=ROUNDUP(1.21, 1)", n(1.3)),
        ("=ROUNDUP(-1.21, 1)", n(-1.3)),
        ("=ROUNDUP(0.1+0.2, 1)", n(0.3)),
        ("=ROUNDUP(1234, -2)", n(1300.0)),
        ("=ROUNDUP(0.001, 1)", n(0.1)),
        ("=ROUNDUP(5)", n(5.0)),
        ("=ROUNDDOWN(1.29, 1)", n(1.2)),
        ("=ROUNDDOWN(-1.29, 1)", n(-1.2)),
        ("=ROUNDDOWN(1299, -2)", n(1200.0)),
        ("=INT(2.7)", n(2.0)),
        ("=INT(-2.3)", n(-3.0)),
        ("=TRUNC(2.789, 2)", n(2.78)),
        ("=TRUNC(-2.7)", n(-2.0)),
        ("=TRUNC(1234, -2)", n(1200.0)),
    ]);
}

#[test]
fn ceiling_floor_and_mround() {
    each(&[
        ("=CEILING(2.1)", n(3.0)),
        ("=CEILING(2.1, 0.5)", n(2.5)),
        ("=CEILING(1.1, 0.1)", n(1.1)),
        ("=CEILING(-2.5, 1)", n(-2.0)),
        ("=CEILING(-2.5, -1)", n(-3.0)),
        ("=CEILING(2.5, -1)", NUM),
        ("=CEILING(2.5, 0)", n(0.0)),
        ("=FLOOR(2.9)", n(2.0)),
        ("=FLOOR(2.9, 0.5)", n(2.5)),
        ("=FLOOR(-2.5, 1)", n(-3.0)),
        ("=FLOOR(2.5, -1)", NUM),
        ("=FLOOR(2.5, 0)", DIV0),
        ("=MROUND(10, 3)", n(9.0)),
        ("=MROUND(11, 3)", n(12.0)),
        ("=MROUND(-10, -3)", n(-9.0)),
        ("=MROUND(10, -3)", NUM),
        ("=MROUND(1.3, 0.2)", n(1.4)),
        ("=EVEN(1.5)", n(2.0)),
        ("=EVEN(3)", n(4.0)),
        ("=EVEN(-1)", n(-2.0)),
        ("=EVEN(0)", n(0.0)),
        ("=ODD(1.5)", n(3.0)),
        ("=ODD(2)", n(3.0)),
        ("=ODD(-2)", n(-3.0)),
        ("=ODD(0)", n(1.0)),
    ]);
}

#[test]
fn division_and_powers() {
    each(&[
        ("=MOD(10, 3)", n(1.0)),
        ("=MOD(-1, 3)", n(2.0)),
        ("=MOD(1, -3)", n(-2.0)),
        ("=MOD(5.5, 2)", n(1.5)),
        ("=MOD(1, 0)", DIV0),
        ("=QUOTIENT(7, 2)", n(3.0)),
        ("=QUOTIENT(-7, 2)", n(-3.0)),
        ("=QUOTIENT(1, 0)", DIV0),
        ("=POWER(2, 10)", n(1024.0)),
        ("=POWER(4, 0.5)", n(2.0)),
        ("=POWER(0, -1)", DIV0),
        ("=POWER(-8, 0.5)", NUM),
        ("=SQRT(16)", n(4.0)),
        ("=SQRT(-1)", NUM),
        ("=ABS(-3)", n(3.0)),
        ("=SIGN(-0.5)", n(-1.0)),
        ("=SIGN(0)", n(0.0)),
        ("=SIGN(3)", n(1.0)),
    ]);
}

#[test]
fn logarithms_and_exponentials() {
    close("=EXP(1)", &[], std::f64::consts::E);
    close("=LN(EXP(2))", &[], 2.0);
    close("=LOG(8, 2)", &[], 3.0);
    close("=LOG(1000)", &[], 3.0);
    close("=LOG10(0.01)", &[], -2.0);
    close("=PI()", &[], std::f64::consts::PI);
    each(&[
        ("=LN(0)", NUM),
        ("=LOG(-1)", NUM),
        ("=LOG(10, 1)", DIV0),
        ("=LOG10(0)", NUM),
        ("=EXP(1000)", NUM),
    ]);
}

#[test]
fn whole_number_functions() {
    each(&[
        ("=GCD(12, 18)", n(6.0)),
        ("=GCD(12.7, 18)", n(6.0)),
        ("=GCD(0, 5)", n(5.0)),
        ("=GCD(-1, 5)", NUM),
        ("=GCD({12,18,24})", n(6.0)),
        ("=LCM(4, 6)", n(12.0)),
        ("=LCM(4, 0)", n(0.0)),
        ("=LCM(2, 3, 4)", n(12.0)),
        ("=FACT(5)", n(120.0)),
        ("=FACT(0)", n(1.0)),
        ("=FACT(4.9)", n(24.0)),
        ("=FACT(-1)", NUM),
        ("=FACT(171)", NUM),
    ]);
}

#[test]
fn trigonometry() {
    close("=SIN(PI()/2)", &[], 1.0);
    close("=COS(0)", &[], 1.0);
    close("=TAN(PI()/4)", &[], 1.0);
    close("=ASIN(1)", &[], std::f64::consts::FRAC_PI_2);
    close("=ACOS(-1)", &[], std::f64::consts::PI);
    close("=ATAN(1)", &[], std::f64::consts::FRAC_PI_4);
    close("=ATAN2(1, 1)", &[], std::f64::consts::FRAC_PI_4);
    close("=ATAN2(-1, 0)", &[], std::f64::consts::PI);
    close("=DEGREES(PI())", &[], 180.0);
    close("=RADIANS(180)", &[], std::f64::consts::PI);
    each(&[
        ("=ASIN(2)", NUM),
        ("=ACOS(-2)", NUM),
        ("=ATAN2(0, 0)", DIV0),
    ]);
}

#[test]
fn random_numbers_stay_in_range() {
    let mut workbook = book(&[]);
    for row in 1..=50 {
        set(&mut workbook, &format!("A{row}"), "=RAND()");
        set(&mut workbook, &format!("B{row}"), "=RANDBETWEEN(3, 5)");
    }
    for row in 1..=50 {
        match value(&workbook, &format!("A{row}")) {
            usual_sheets::Value::Number(x) => assert!((0.0..1.0).contains(&x)),
            other => panic!("RAND gave {other:?}"),
        }
        match value(&workbook, &format!("B{row}")) {
            usual_sheets::Value::Number(x) => assert!([3.0, 4.0, 5.0].contains(&x)),
            other => panic!("RANDBETWEEN gave {other:?}"),
        }
    }
    each(&[
        ("=RANDBETWEEN(5, 3)", NUM),
        ("=RANDBETWEEN(2.2, 2.8)", NUM),
        ("=RANDBETWEEN(1.5, 2.5)", n(2.0)),
        ("=RAND(1)", NA),
    ]);
}
