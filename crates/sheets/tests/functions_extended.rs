//! Excel function values and boundary cases.
mod common;
use common::*;

#[track_caller]
fn close(formula: &str, inputs: &[(&str, &str)], expected: f64) {
    let usual_sheets::Value::Number(actual) = eval(formula, inputs) else {
        panic!("{formula} should return a number");
    };
    assert!(
        (actual - expected).abs() <= 1e-10 * expected.abs().max(1.0),
        "{formula}: expected {expected}, got {actual}"
    );
}

// SHEETS-FORMULA-017
#[test]
fn array_layout() {
    close("=SUM(TAKE({1,2;3,4},-1))", &[], 7.0);
    close("=SUM(DROP({1,2;3,4},,1))", &[], 6.0);
    close("=INDEX(CHOOSECOLS({1,2;3,4},-1,1),2,1)", &[], 4.0);
    close("=INDEX(CHOOSEROWS({1;2;3},3,1),2)", &[], 1.0);
    assert_eq!(
        calc("=INDEX(HSTACK({1;2},3),2,2)"),
        NA,
        "INDEX(HSTACK({{1;2}},3),2,2)"
    );
    assert_eq!(
        calc("=INDEX(VSTACK({1,2},3),2,2)"),
        NA,
        "INDEX(VSTACK({{1,2}},3),2,2)"
    );
    close("=INDEX(TOCOL({1,2;3,4},0,TRUE),2)", &[], 3.0);
    close("=INDEX(TOROW({1,2;3,4}),1,3)", &[], 3.0);
    assert_eq!(
        calc("=INDEX(WRAPROWS({1,2,3},2),2,2)"),
        NA,
        "INDEX(WRAPROWS({{1,2,3}},2),2,2)"
    );
    close("=INDEX(WRAPCOLS({1,2,3},2,9),2,2)", &[], 9.0);
    close("=INDEX(EXPAND({1,2},2,3,8),2,3)", &[], 8.0);
    close("=INDEX(SORTBY({7;8;9},{1;1;2},1,{1;2;3},-1),1)", &[], 8.0);
    assert_eq!(
        calc("=INDEX(TEXTSPLIT(\"a,b;c\",\",\",\";\"),2,2)"),
        NA,
        "INDEX(TEXTSPLIT(\"a,b;c\",\",\",\";\"),2,2)"
    );
    assert_eq!(
        calc("=TEXTBEFORE(\"xx/Xx/x\",\"/\",-1)"),
        t("xx/Xx"),
        "TEXTBEFORE(\"xx/Xx/x\",\"/\",-1)"
    );
    assert_eq!(
        calc("=TEXTAFTER(\"aaBBcd\",\"bb\",1,1)"),
        t("cd"),
        "TEXTAFTER(\"aaBBcd\",\"bb\",1,1)"
    );
}

// SHEETS-FORMULA-018
#[test]
fn descriptive_statistics() {
    close("=STDEV.S(1,2,3)", &[], 1.0);
    close("=STDEV.P(0,2)", &[], 1.0);
    close("=VAR.S(1,3)", &[], 2.0);
    close("=VAR.P(1,3)", &[], 1.0);
    close("=MODE.SNGL(1,1,2)", &[], 1.0);
    close("=SUM(MODE.MULT(2,3,2,3,4))", &[], 5.0);
    close("=PERCENTILE.INC({1;2;3;4},0.25)", &[], 1.75);
    close("=QUARTILE.INC({1;2;3;4},1)", &[], 1.75);
    close("=PERCENTILE.EXC({1;2;3;4},0.25)", &[], 1.25);
    close("=QUARTILE.EXC({1;2;3;4},1)", &[], 1.25);
    close("=RANK.EQ(2,{1;2;2;4})", &[], 2.0);
    close("=RANK.AVG(2,{1;2;2;4})", &[], 2.5);
    close("=GEOMEAN(1,4)", &[], 2.0);
    close("=HARMEAN(1,2,4)", &[], 1.714_285_714_285_714_2);
    close("=SKEW(1,2,3)", &[], 0.0);
    close("=SKEW.P(1,2,3)", &[], 0.0);
    close("=KURT(1,2,3,4,5)", &[], -1.2);
    close("=DEVSQ(1,2,3)", &[], 2.0);
    close("=AVEDEV(2,4)", &[], 1.0);
    close("=PEARSON({3;5;7},{1;2;3})", &[], 1.0);
    close("=RSQ({3;5;7},{1;2;3})", &[], 1.0);
    close("=SLOPE({3;5;7},{1;2;3})", &[], 2.0);
    close("=INTERCEPT({3;5;7},{1;2;3})", &[], 1.0);
    close("=COVARIANCE.S({3;5;7},{1;2;3})", &[], 2.0);
    close(
        "=COVARIANCE.P({3;5;7},{1;2;3})",
        &[],
        1.333_333_333_333_333_3,
    );
    close("=STEYX({3;5;7},{1;2;3})", &[], 0.0);
    close("=FORECAST.LINEAR(4,{3;5;7},{1;2;3})", &[], 9.0);
    close("=FORECAST(4,{3;5;7},{1;2;3})", &[], 9.0);
    close("=INDEX(FREQUENCY({1;2;3;4},{2;3}),3)", &[], 1.0);
    close("=PROB({1;2;3},{0.2;0.3;0.5},2,3)", &[], 0.8);
    close("=VARA(1,3)", &[], 2.0);
    close("=VARPA(1,3)", &[], 1.0);
    close("=STDEVA(1,3)", &[], std::f64::consts::SQRT_2);
    close("=STDEVPA(1,3)", &[], 1.0);
}

// SHEETS-FORMULA-019
#[test]
fn probability_distributions() {
    close("=NORM.DIST(42,40,1.5,TRUE)", &[], 0.908_788_780_274_132_1);
    close("=NORM.INV(0.975,0,1)", &[], 1.959_963_984_540_054);
    close("=NORM.S.DIST(-2,TRUE)", &[], 0.022_750_131_948_179_2);
    close("=NORM.S.INV(0.025)", &[], -1.959_963_984_540_054);
    close("=PHI(0)", &[], 0.398_942_280_401_432_7);
    close("=GAUSS(1)", &[], 0.341_344_746_068_542_9);
    close("=STANDARDIZE(42,40,2)", &[], 1.0);
    close("=FISHER(0.5)", &[], 0.549_306_144_334_054_8);
    close("=FISHERINV(0)", &[], 0.0);
    close("=LOGNORM.DIST(1,0,1,TRUE)", &[], 0.5);
    close("=LOGNORM.INV(0.5,0,1)", &[], 1.0);
    close("=EXPON.DIST(1,2,TRUE)", &[], 0.864_664_716_763_387_3);
    close("=WEIBULL.DIST(2,3,2,TRUE)", &[], 0.632_120_558_828_557_7);
    close("=GAMMA(0.5)", &[], 1.772_453_850_905_516);
    close("=GAMMALN(5)", &[], 3.178_053_830_347_945_8);
    close("=GAMMALN.PRECISE(5)", &[], 3.178_053_830_347_945_8);
    close("=GAMMA.DIST(2,2,1,TRUE)", &[], 0.593_994_150_290_161_9);
    close("=GAMMA.INV(0.5939941502901619,2,1)", &[], 2.0);
    close("=BETA.DIST(0.5,2,3,TRUE)", &[], 0.6875);
    close("=BETA.INV(0.6875,2,3)", &[], 0.5);
    close("=T.DIST(1,1,TRUE)", &[], 0.75);
    close("=T.DIST.RT(1,1)", &[], 0.25);
    close("=T.DIST.2T(1,1)", &[], 0.5);
    close("=T.INV(0.975,10)", &[], 2.228_138_851_964_938_5);
    close("=T.INV.2T(0.05,10)", &[], 2.228_138_851_964_938_5);
    close("=CHISQ.DIST(2,2,TRUE)", &[], 0.632_120_558_828_557_7);
    close("=CHISQ.DIST.RT(2,2)", &[], 0.367_879_441_171_442_33);
    close("=CHISQ.INV(0.95,2)", &[], 5.991_464_547_107_982);
    close("=CHISQ.INV.RT(0.05,2)", &[], 5.991_464_547_107_982);
    close("=F.DIST(1,4,4,TRUE)", &[], 0.5);
    close("=F.DIST.RT(1,4,4)", &[], 0.5);
    close("=F.INV(0.5,4,4)", &[], 1.0);
    close("=F.INV.RT(0.5,4,4)", &[], 1.0);
    close("=BINOM.DIST(2,4,0.5,TRUE)", &[], 0.6875);
    close("=BINOM.DIST.RANGE(4,0.5,1,3)", &[], 0.875);
    close("=BINOM.INV(4,0.5,0.5)", &[], 2.0);
    close("=POISSON.DIST(2,1,TRUE)", &[], 0.919_698_602_928_605_8);
    close("=CONFIDENCE.NORM(0.05,1,100)", &[], 0.195_996_398_454_005_4);
    close("=CONFIDENCE.T(0.05,1,11)", &[], 0.671_809_141_161_903_3);
}

// SHEETS-FORMULA-020
#[test]
fn math_library() {
    close("=SINH(1)", &[], 1.175_201_193_643_801_4);
    close("=COSH(0)", &[], 1.0);
    close("=TANH(1)", &[], 0.761_594_155_955_764_9);
    close("=ASINH(1)", &[], 0.881_373_587_019_543);
    close("=ACOSH(1)", &[], 0.0);
    close("=ATANH(0.5)", &[], 0.549_306_144_334_054_8);
    close("=SEC(0)", &[], 1.0);
    close("=CSC(PI()/2)", &[], 1.0);
    close("=COT(PI()/4)", &[], 1.0);
    close("=SECH(0)", &[], 1.0);
    close("=CSCH(1)", &[], 0.850_918_128_239_321_6);
    close("=COTH(1)", &[], 1.313_035_285_499_331_2);
    close("=ACOT(-1)", &[], 2.356_194_490_192_345);
    close("=ACOTH(2)", &[], 0.549_306_144_334_054_8);
    close("=SUMSQ(3,4)", &[], 25.0);
    close("=SUMX2MY2({3;4},{1;2})", &[], 20.0);
    close("=SUMX2PY2({3;4},{1;2})", &[], 30.0);
    close("=SUMXMY2({3;4},{1;2})", &[], 8.0);
    close("=SQRTPI(1)", &[], 1.772_453_850_905_515_9);
    close("=FACTDOUBLE(7)", &[], 105.0);
    close("=COMBIN(6,2)", &[], 15.0);
    close("=COMBINA(3,2)", &[], 6.0);
    close("=MULTINOMIAL(2,3,4)", &[], 1260.0);
    close("=SERIESSUM(2,0,1,{1;2;3})", &[], 17.0);
    close("=CEILING.MATH(-4.3,2)", &[], -4.0);
    close("=FLOOR.MATH(-4.3,2)", &[], -6.0);
    close("=CEILING.PRECISE(-4.3,2)", &[], -4.0);
    close("=FLOOR.PRECISE(-4.3,2)", &[], -6.0);
    close("=ISO.CEILING(-4.3,2)", &[], -4.0);
    assert_eq!(calc("=BASE(31,16,4)"), t("001F"), "BASE(31,16,4)");
    close("=DECIMAL(\"FF\",16)", &[], 255.0);
    assert_eq!(calc("=ROMAN(499,4)"), t("ID"), "ROMAN(499,4)");
    close("=ARABIC(\"MCMXCIX\")", &[], 1999.0);
    close("=INDEX(MMULT({1,2;3,4},{5;6}),2)", &[], 39.0);
    close("=MDETERM({1,2;3,4})", &[], -2.0);
    close("=INDEX(MINVERSE({4,7;2,6}),1,1)", &[], 0.6);
    close("=SUM(MUNIT(3))", &[], 3.0);
    close("=SUM(RANDARRAY(2,2,3,3,TRUE))", &[], 12.0);
}

// SHEETS-FORMULA-021
#[test]
fn day_count() {
    close(
        "=YEARFRAC(DATE(2020,1,1),DATE(2020,7,1),1)",
        &[],
        0.497_267_759_562_841_5,
    );
    close("=DAYS360(DATE(2021,1,31),DATE(2021,2,28))", &[], 28.0);
    close("=ISOWEEKNUM(DATE(2021,1,1))", &[], 53.0);
    close(
        "=NETWORKDAYS.INTL(DATE(2024,1,1),DATE(2024,1,7),11)",
        &[],
        6.0,
    );
    close("=WORKDAY.INTL(DATE(2024,1,5),1)-DATE(2024,1,5)", &[], 3.0);
}

// SHEETS-FORMULA-022
#[test]
fn engineering_bessel() {
    for (formula, expected) in [
        ("=BESSELJ(1.9,2)", 0.329_925_828_669_785),
        ("=BESSELY(2.5,1)", 0.145_918_137_508_313),
        ("=BESSELI(1.5,1)", 0.981_666_428_475_166),
        ("=BESSELK(1.5,1)", 0.277_387_803_632_259),
    ] {
        let usual_sheets::Value::Number(actual) = calc(formula) else {
            panic!("{formula}")
        };
        assert!(
            (actual - expected).abs() < 1e-12,
            "{formula} returned {actual}"
        );
    }
}

// SHEETS-FORMULA-023
#[test]
fn financial_cashflows() {
    close("=IPMT(0.1,1,2,100)", &[], -10.0);
    close("=PPMT(0.1,1,2,100)", &[], -47.619_047_619_047_62);
    close("=CUMIPMT(0.1,2,100,1,2,0)", &[], -15.238_095_238_095_24);
    close("=CUMPRINC(0.1,2,100,1,2,0)", &[], -100.0);
    close("=SLN(30000,7500,10)", &[], 2250.0);
    close("=SYD(30000,7500,10,1)", &[], 4_090.909_090_909_091);
    close("=DB(1000000,100000,6,1,7)", &[], 186_083.333_333_333_34);
    close("=DDB(2400,300,10,1)", &[], 480.0);
    close("=VDB(2400,300,10,0,1)", &[], 480.0);
    close("=EFFECT(0.05,12)", &[], 0.051_161_897_881_733);
    close("=NOMINAL(0.051161897881733,12)", &[], 0.05);
    close("=XNPV(0.1,{-100;110},{43831;44196})", &[], 0.0);
    // Excel terminates its iterative search within 0.000_001 percent.
    common::close(
        "=XIRR({-100;110},{43831;44196})",
        &[],
        0.099_999_994_039_535_5,
    );
    close("=MIRR({-100;0;121},0.1,0.1)", &[], 0.1);
    close("=FVSCHEDULE(100,{0.1;0.2})", &[], 132.0);
    close("=RRI(2,100,121)", &[], 0.1);
    close("=PDURATION(0.1,100,121)", &[], 2.0);
    close("=DOLLARDE(1.02,16)", &[], 1.125);
    close("=DOLLARFR(1.125,16)", &[], 1.02);
}

// SHEETS-FORMULA-024
#[test]
fn bond_prices() {
    close("=COUPDAYBS(DATE(2024,1,1),DATE(2025,1,1),2)", &[], 0.0);
    close("=COUPDAYS(DATE(2024,1,1),DATE(2025,1,1),2)", &[], 180.0);
    close("=COUPDAYSNC(DATE(2024,1,1),DATE(2025,1,1),2)", &[], 180.0);
    close("=COUPNCD(DATE(2024,1,1),DATE(2025,1,1),2)", &[], 45_474.0);
    close("=COUPNUM(DATE(2024,1,1),DATE(2025,1,1),2)", &[], 2.0);
    close("=COUPPCD(DATE(2024,1,1),DATE(2025,1,1),2)", &[], 45_292.0);
    close(
        "=PRICE(DATE(2024,1,1),DATE(2025,1,1),0.06,0.06,100,2)",
        &[],
        100.0,
    );
    close(
        "=YIELD(DATE(2024,1,1),DATE(2025,1,1),0.06,100,100,2)",
        &[],
        0.06,
    );
    close(
        "=DURATION(DATE(2024,1,1),DATE(2025,1,1),0,0.06,2)",
        &[],
        1.0,
    );
    close(
        "=MDURATION(DATE(2024,1,1),DATE(2025,1,1),0,0.06,2)",
        &[],
        0.970_873_786_407_767,
    );
    close("=DISC(DATE(2024,1,1),DATE(2025,1,1),95,100)", &[], 0.05);
    close("=INTRATE(DATE(2024,1,1),DATE(2025,1,1),100,105)", &[], 0.05);
    close(
        "=RECEIVED(DATE(2024,1,1),DATE(2025,1,1),95,0.05)",
        &[],
        100.0,
    );
    close(
        "=PRICEDISC(DATE(2024,1,1),DATE(2025,1,1),0.05,100)",
        &[],
        95.0,
    );
    close(
        "=YIELDDISC(DATE(2024,1,1),DATE(2025,1,1),95,100)",
        &[],
        0.052_631_578_947_368_42,
    );
    close(
        "=ACCRINTM(DATE(2024,1,1),DATE(2025,1,1),0.05,1000)",
        &[],
        50.0,
    );
    close(
        "=ACCRINT(DATE(2024,1,1),DATE(2024,7,1),DATE(2024,4,1),0.06,1000,2)",
        &[],
        15.0,
    );
    close(
        "=PRICEMAT(DATE(2024,1,1),DATE(2025,1,1),DATE(2023,1,1),0.05,0.05)",
        &[],
        99.761_904_761_904_76,
    );
    close(
        "=YIELDMAT(DATE(2024,1,1),DATE(2025,1,1),DATE(2023,1,1),0.05,100)",
        &[],
        0.047_619_047_619_047_67,
    );
    close(
        "=TBILLPRICE(DATE(2024,1,1),DATE(2024,4,1),0.05)",
        &[],
        98.736_111_111_111_11,
    );
    close(
        "=TBILLYIELD(DATE(2024,1,1),DATE(2024,4,1),98)",
        &[],
        0.080_735_590_939_672_56,
    );
    close(
        "=TBILLEQ(DATE(2024,1,1),DATE(2024,4,1),0.05)",
        &[],
        0.051_343_367_562_245_04,
    );
}

// SHEETS-FORMULA-025
#[test]
fn text_conversions() {
    assert_eq!(calc("=FIXED(1234.56,1)"), t("1,234.6"), "FIXED(1234.56,1)");
    assert_eq!(
        calc("=DOLLAR(-1234.56,1)"),
        t("($1,234.6)"),
        "DOLLAR(-1234.56,1)"
    );
    close("=NUMBERVALUE(\"2.500,27\",\",\",\".\")", &[], 2500.27);
    close("=UNICODE(\"😀\")", &[], 128_512.0);
    assert_eq!(calc("=UNICHAR(128512)"), t("😀"), "UNICHAR(128512)");
    assert_eq!(
        calc("=VALUETOTEXT(\"abc\",1)"),
        t("\"abc\""),
        "VALUETOTEXT(\"abc\",1)"
    );
    assert_eq!(
        calc("=ARRAYTOTEXT({1,2;3,4},1)"),
        t("{1,2;3,4}"),
        "ARRAYTOTEXT({{1,2;3,4}},1)"
    );
}

// SHEETS-FORMULA-026
#[test]
fn information() {
    assert_eq!(calc("=ISFORMULA(A1)"), b(false), "ISFORMULA(A1)");
    assert_eq!(calc("=ISREF(A1:A3)"), b(true), "ISREF(A1:A3)");
    assert_eq!(calc("=ISNONTEXT(NA())"), b(true), "ISNONTEXT(NA())");
    close("=SHEET()", &[], 1.0);
    close("=SHEETS()", &[], 1.0);
    assert_eq!(
        calc("=CELL(\"address\",B5)"),
        t("$B$5"),
        "CELL(\"address\",B5)"
    );
}

// SHEETS-FORMULA-026
#[test]
fn reference_lookup() {
    close("=AREAS((A1:B2,D4))", &[], 2.0);
    assert_eq!(calc("=FORMULATEXT(A1)"), NA, "FORMULATEXT(A1)");
}

// SHEETS-FORMULA-027
#[test]
fn regression_arrays() {
    close("=INDEX(LINEST({5;7;8;10},{1,0;2,0;1,1;2,1}),1,1)", &[], 3.0);
    close("=INDEX(LOGEST({2;4;8},{1;2;3}),1,1)", &[], 2.0);
    close(
        "=INDEX(TREND({5;7;8;10},{1,0;2,0;1,1;2,1},{3,2}),1)",
        &[],
        15.0,
    );
    close("=GROWTH({2;4;8},{1;2;3},4)", &[], 16.0);
}

// SHEETS-FORMULA-028
#[test]
fn statistical_tests() {
    close(
        "=T.TEST({1;2;3},{2;4;6},2,1)",
        &[],
        0.074_179_900_227_448_55,
    );
    close("=F.TEST({1;2;3},{2;4;6})", &[], 0.4);
    close("=CHISQ.TEST({10,10;10,10},{10,10;10,10})", &[], 1.0);
    close("=Z.TEST({1;2;3},2)", &[], 0.5);
    close("=NEGBINOM.DIST(2,3,0.5,FALSE)", &[], 0.1875);
    close("=HYPGEOM.DIST(1,2,3,5,FALSE)", &[], 0.6);
    close("=PERMUT(5,3)", &[], 60.0);
    close("=PERMUTATIONA(5,3)", &[], 125.0);
    close("=TRIMMEAN({1;2;3;8;100},0.4)", &[], 4.333_333_333_333_333);
    close("=PERCENTRANK.INC({1;2;3;4},2)", &[], 0.333);
    close("=PERCENTRANK.EXC({1;2;3;4},2)", &[], 0.4);
}

// SHEETS-FORMULA-029
#[test]
fn compatibility_distributions() {
    close("=NORMDIST(42,40,1.5,TRUE)", &[], 0.908_788_780_274_132_1);
    close("=NORMINV(0.975,0,1)", &[], 1.959_963_984_540_054);
    close("=NORMSINV(0.025)", &[], -1.959_963_984_540_054);
    close("=LOGINV(0.5,0,1)", &[], 1.0);
    close("=EXPONDIST(1,2,TRUE)", &[], 0.864_664_716_763_387_3);
    close("=WEIBULL(2,3,2,TRUE)", &[], 0.632_120_558_828_557_7);
    close("=GAMMADIST(2,2,1,TRUE)", &[], 0.593_994_150_290_161_9);
    close("=GAMMAINV(0.5939941502901619,2,1)", &[], 2.0);
    close("=BETAINV(0.6875,2,3)", &[], 0.5);
    close("=TINV(0.05,10)", &[], 2.228_138_851_964_938_5);
    close("=CHIDIST(2,2)", &[], 0.367_879_441_171_442_33);
    close("=CHIINV(0.05,2)", &[], 5.991_464_547_107_982);
    close("=FDIST(1,4,4)", &[], 0.5);
    close("=FINV(0.5,4,4)", &[], 1.0);
    close("=BINOMDIST(2,4,0.5,TRUE)", &[], 0.6875);
    close("=CRITBINOM(4,0.5,0.5)", &[], 2.0);
    close("=POISSON(2,1,TRUE)", &[], 0.919_698_602_928_605_8);
    close("=CONFIDENCE(0.05,1,100)", &[], 0.195_996_398_454_005_4);
    close("=TTEST({1;2;3},{2;4;6},2,1)", &[], 0.074_179_900_227_448_55);
    close("=FTEST({1;2;3},{2;4;6})", &[], 0.4);
    close("=CHITEST({10,10;10,10},{10,10;10,10})", &[], 1.0);
    close("=ZTEST({1;2;3},2)", &[], 0.5);
    close("=COVAR({3;5;7},{1;2;3})", &[], 1.333_333_333_333_333_3);
    close("=PERCENTRANK({1;2;3;4},2)", &[], 0.333);
    close("=NORMSDIST(0)", &[], 0.5);
    close("=LOGNORMDIST(1,0,1)", &[], 0.5);
    close("=BETADIST(0.5,2,3)", &[], 0.6875);
    close("=TDIST(1,1,2)", &[], 0.5);
    close("=NEGBINOMDIST(2,3,0.5)", &[], 0.1875);
    close("=HYPGEOMDIST(1,2,3,5)", &[], 0.6);
}

// SHEETS-FORMULA-030
#[test]
fn aggregate_options() {
    close("=AGGREGATE(14,6,{3;#N/A;5;2},2)", &[], 3.0);
}

// SHEETS-FORMULA-031
#[test]
fn irregular_coupons() {
    close(
        "=AMORLINC(1000,DATE(2024,1,1),DATE(2024,7,1),100,0,0.1,0)",
        &[],
        50.0,
    );
    close("=ISPMT(0.1,1,5,100)", &[], -8.0);
    close(
        "=ODDFPRICE(DATE(2024,1,1),DATE(2025,1,1),DATE(2023,10,1),DATE(2024,7,1),0,0,100,2,0)",
        &[],
        100.0,
    );
    close(
        "=ODDFYIELD(DATE(2024,1,1),DATE(2025,1,1),DATE(2023,10,1),DATE(2024,7,1),0,100,100,2,0)",
        &[],
        0.0,
    );
    close(
        "=ODDLPRICE(DATE(2024,1,1),DATE(2024,7,1),DATE(2023,7,1),0,0,100,2,0)",
        &[],
        100.0,
    );
    close(
        "=ODDLYIELD(DATE(2024,1,1),DATE(2024,7,1),DATE(2023,7,1),0,100,100,2,0)",
        &[],
        0.0,
    );
}

// SHEETS-FORMULA-032
#[test]
fn regular_expressions() {
    assert_eq!(
        calc("=REGEXTEST(\"Order AB-34\",\"^[a-z]+ [a-z]{2}-[0-9]+$\",1)"),
        b(true),
        "REGEXTEST(\"Order AB-34\",\"^[a-z]+ [a-z]{{2}}-[0-9]+$\",1)"
    );
    assert_eq!(
        calc("=REGEXEXTRACT(\"SKU: AB-34\",\"[A-Z]{2}-[0-9]+\")"),
        t("AB-34"),
        "REGEXEXTRACT(\"SKU: AB-34\",\"[A-Z]{{2}}-[0-9]+\")"
    );
    assert_eq!(
        calc("=REGEXREPLACE(\"a12b34\",\"([0-9]+)\",\"<$1>\",2)"),
        t("a12b<34>"),
        "REGEXREPLACE(\"a12b34\",\"([0-9]+)\",\"<$1>\",2)"
    );
}

// SHEETS-FORMULA-033
#[test]
fn international_text() {
    close("=LENB(\"abc\")", &[], 3.0);
    assert_eq!(calc("=LEFTB(\"abcd\",2)"), t("ab"), "LEFTB(\"abcd\",2)");
    assert_eq!(calc("=RIGHTB(\"abcd\",2)"), t("cd"), "RIGHTB(\"abcd\",2)");
    assert_eq!(calc("=MIDB(\"abcd\",2,2)"), t("bc"), "MIDB(\"abcd\",2,2)");
    assert_eq!(
        calc("=REPLACEB(\"abcd\",2,2,\"X\")"),
        t("aXd"),
        "REPLACEB(\"abcd\",2,2,\"X\")"
    );
    close("=FINDB(\"bc\",\"abcd\")", &[], 2.0);
    close("=SEARCHB(\"bc\",\"abcd\")", &[], 2.0);
    assert_eq!(
        calc("=ASC(\"ＡＢＣ１２\")"),
        t("ＡＢＣ１２"),
        "ASC(\"ＡＢＣ１２\")"
    );
    assert_eq!(calc("=DBCS(\"ABC12\")"), t("ABC12"), "DBCS(\"ABC12\")");
    assert_eq!(
        calc("=BAHTTEXT(21.25)"),
        t("ยี่สิบเอ็ดบาทยี่สิบห้าสตางค์"),
        "BAHTTEXT(21.25)"
    );
}

// SHEETS-FORMULA-034
#[test]
fn grouped_values() {
    close(
        "=INDEX(GROUPBY({\"b\";\"a\";\"b\"},{2;3;4},SUM,0,0),2,2)",
        &[],
        6.0,
    );
    close(
        "=INDEX(GROUPBY({\"b\";\"a\";\"b\"},{2;3;4},LAMBDA(x,MAX(x)-MIN(x)),0,0),2,2)",
        &[],
        2.0,
    );
    close(
        "=INDEX(PIVOTBY({\"a\";\"a\";\"b\"},{\"x\";\"y\";\"x\"},{2;3;4},SUM,0,0,,0),2,3)",
        &[],
        3.0,
    );
    close("=PERCENTOF({1;2},{1;2;3})", &[], 0.5);
    close("=INDEX(BYROW({1,2;3,4},SUM),2)", &[], 7.0);
}

// SHEETS-FORMULA-035
#[test]
fn database_fields() {
    close(
        "=DSUM({\"Name\",\"Sales\";\"Ann\",2;\"Ben\",4;\"Ann\",4},\"Sales\",{\"Name\";\"Ann\"})",
        &[],
        6.0,
    );
    close(
        "=DAVERAGE({\"Name\",\"Sales\";\"Ann\",2;\"Ben\",4;\"Ann\",4},\"Sales\",{\"Name\";\"Ann\"})",
        &[],
        3.0,
    );
    close(
        "=DCOUNT({\"Name\",\"Sales\";\"Ann\",2;\"Ben\",4;\"Ann\",4},\"Sales\",{\"Name\";\"Ann\"})",
        &[],
        2.0,
    );
    close(
        "=DCOUNTA({\"Name\",\"Sales\";\"Ann\",2;\"Ben\",4;\"Ann\",4},\"Sales\",{\"Name\";\"Ann\"})",
        &[],
        2.0,
    );
    close(
        "=DMAX({\"Name\",\"Sales\";\"Ann\",2;\"Ben\",4;\"Ann\",4},\"Sales\",{\"Name\";\"Ann\"})",
        &[],
        4.0,
    );
    close(
        "=DMIN({\"Name\",\"Sales\";\"Ann\",2;\"Ben\",4;\"Ann\",4},\"Sales\",{\"Name\";\"Ann\"})",
        &[],
        2.0,
    );
    close(
        "=DPRODUCT({\"Name\",\"Sales\";\"Ann\",2;\"Ben\",4;\"Ann\",4},\"Sales\",{\"Name\";\"Ann\"})",
        &[],
        8.0,
    );
    close(
        "=DSTDEV({\"Name\",\"Sales\";\"Ann\",2;\"Ben\",4;\"Ann\",4},\"Sales\",{\"Name\";\"Ann\"})",
        &[],
        std::f64::consts::SQRT_2,
    );
    close(
        "=DSTDEVP({\"Name\",\"Sales\";\"Ann\",2;\"Ben\",4;\"Ann\",4},\"Sales\",{\"Name\";\"Ann\"})",
        &[],
        1.0,
    );
    close(
        "=DVAR({\"Name\",\"Sales\";\"Ann\",2;\"Ben\",4;\"Ann\",4},\"Sales\",{\"Name\";\"Ann\"})",
        &[],
        2.0,
    );
    close(
        "=DVARP({\"Name\",\"Sales\";\"Ann\",2;\"Ben\",4;\"Ann\",4},\"Sales\",{\"Name\";\"Ann\"})",
        &[],
        1.0,
    );
    close(
        "=DGET({\"Name\",\"Sales\";\"Ann\",2;\"Ben\",4;\"Ann\",4},\"Sales\",{\"Name\";\"Ben\"})",
        &[],
        4.0,
    );
}

// SHEETS-FORMULA-032
#[test]
fn regex_captures_and_zero_width_matches() {
    assert_eq!(calc(r#"=REGEXTEST("book","(.)\1")"#), b(true));
    assert_eq!(calc(r#"=REGEXEXTRACT("abcd","a.*?c")"#), t("abc"));
    assert_eq!(calc(r#"=REGEXEXTRACT("abcd","(?<=a)b(?=c)")"#), t("b"));
    assert_eq!(calc(r#"=REGEXREPLACE("abc","(?=.)",".")"#), t(".a.b.c"));
    assert_eq!(
        calc(r#"=REGEXREPLACE("one two","(\w+)","[$1]",-1)"#),
        t("one [two]")
    );
    assert_eq!(
        calc(r#"=REGEXTEST("book","(?<vowel>[aeiou])\k<vowel>")"#),
        b(true)
    );
    assert_eq!(
        calc(r#"=REGEXEXTRACT("123Ångström","\p{L}+")"#),
        t("Ångström")
    );
    assert_eq!(calc(r#"=REGEXTEST("é","\x{E9}")"#), b(true));
    assert_eq!(calc(r#"=REGEXTEST("x","[b-a]")"#), VALUE);
}

// SHEETS-FORMULA-026
#[test]
fn cell_reads_the_result_of_a_dependent_formula() {
    let mut workbook = book(&[
        ("A1", r#"=CELL("contents",B1)"#),
        ("B1", "=C1*2"),
        ("C1", "2"),
    ]);
    assert_eq!(value(&workbook, "A1"), n(4.0));
    set(&mut workbook, "C1", "5");
    assert_eq!(value(&workbook, "A1"), n(10.0));
}

// SHEETS-FORMULA-036
#[test]
fn pivot_reference_observes_report_and_source_changes() {
    use usual_sheets::{
        CellRef, Op, PivotAggregate, PivotMeasure, PivotShowAs, PivotSource, PivotTable, Range,
    };
    let mut wb = book(&[
        ("A1", "District"),
        ("B1", "Sales"),
        ("A2", "West"),
        ("B2", "10"),
        ("A3", "East"),
        ("B3", "=2*10"),
    ]);
    set(&mut wb, "Z1", r#"=GETPIVOTDATA("Sales",F1)"#);
    assert_eq!(value(&wb, "Z1"), REF);
    wb.apply(Op::SetPivotTable {
        sheet: FIRST.into(),
        pivot: PivotTable {
            id: "report".into(),
            anchor: CellRef::from_a1("F1").unwrap(),
            source: PivotSource::Range {
                sheet: FIRST.into(),
                range: Range {
                    start_row: 0,
                    start_col: 0,
                    end_row: 2,
                    end_col: 1,
                },
            },
            rows: vec![0],
            columns: vec![],
            filters: vec![],
            label_filters: vec![],
            value_filters: vec![],
            sort: None,
            measures: vec![PivotMeasure {
                field: 1,
                aggregate: PivotAggregate::Sum,
                show_as: PivotShowAs::Normal,
                base_field: None,
                base_item: None,
                name: None,
            }],
            name: None,
            design: None,
        },
    })
    .unwrap();
    assert_eq!(value(&wb, "Z1"), n(30.0));
    set(
        &mut wb,
        "Z2",
        r#"=GETPIVOTDATA("Sum of Sales",G2,"District","East")"#,
    );
    assert_eq!(value(&wb, "Z2"), n(20.0));
    set(&mut wb, "B3", "=3*10");
    assert_eq!(value(&wb, "Z2"), n(30.0));
    assert_eq!(value(&wb, "Z1"), n(40.0));
    set(
        &mut wb,
        "Z3",
        r#"=GETPIVOTDATA("Sales",F1,"District","North")"#,
    );
    assert_eq!(value(&wb, "Z3"), REF);
    wb.apply(Op::RemovePivotTable {
        sheet: FIRST.into(),
        id: "report".into(),
    })
    .unwrap();
    assert_eq!(value(&wb, "Z2"), REF);
}

// SHEETS-FORMULA-034
#[test]
fn percentages_use_the_requested_pivot_total() {
    close(
        r#"=INDEX(PIVOTBY({"A";"A";"B"},{"x";"y";"x"},{2;6;2},PERCENTOF,0,0,,0),2,2)"#,
        &[],
        0.5,
    );
    close(
        r#"=INDEX(PIVOTBY({"A";"A";"B"},{"x";"y";"x"},{2;6;2},PERCENTOF,0,0,,0,,,1),2,2)"#,
        &[],
        0.25,
    );
    close(
        r#"=INDEX(PIVOTBY({"A";"A";"B"},{"x";"y";"x"},{2;6;2},PERCENTOF,0,0,,0,,,2),2,2)"#,
        &[],
        0.2,
    );
}

// SHEETS-FORMULA-017
#[test]
fn trimrange_retains_reference_coordinates() {
    let inputs = [("C3", "5"), ("D5", "0")];
    assert_eq!(eval("=ROWS(TRIMRANGE(A1:F8))", &inputs), n(3.0));
    assert_eq!(eval("=COLUMNS(TRIMRANGE(A1:F8,3,1))", &inputs), n(4.0));
    assert_eq!(
        eval(r#"=CELL("address",TRIMRANGE(A1:F8))"#, &inputs),
        t("$C$3")
    );
    assert_eq!(eval("=ROWS(TRIMRANGE(A1:F8,2,0))", &inputs), n(5.0));
}

// SHEETS-FORMULA-032
#[test]
fn regex_flags_have_lexical_scope() {
    assert_eq!(calc(r#"=REGEXTEST("AbC","^(?i:ab)C$")"#), b(true));
    assert_eq!(calc(r#"=REGEXTEST("Abc","^(?i:ab)C$")"#), b(false));
    assert_eq!(calc(r#"=REGEXTEST("a"&CHAR(10)&"B","(?im)^b$")"#), b(true));
    assert_eq!(calc(r#"=REGEXTEST("a"&CHAR(10)&"b","(?s)^a.b$")"#), b(true));
}

// SHEETS-FORMULA-018, SHEETS-FORMULA-019, SHEETS-FORMULA-023
#[test]
fn invalid_distribution_parameters_and_statistical_coercion() {
    each(&[
        ("=NORM.S.INV(0)", NUM),
        ("=NORM.DIST(0,0,0,TRUE)", NUM),
        ("=BINOM.DIST(4,3,0.5,TRUE)", NUM),
        ("=CHISQ.DIST(-1,2,TRUE)", NUM),
        ("=PERCENTILE.EXC({1;2;3},0.1)", NUM),
        ("=FISHER(1)", NUM),
        ("=MODE.SNGL(1,2,3)", NA),
        ("=VAR.S(1)", DIV0),
        ("=VAR.S(1,TRUE,\"4\")", n(3.0)),
        ("=VAR.S({1;TRUE;\"4\";3})", n(2.0)),
        ("=VAR.S({1;#N/A;3})", NA),
        ("=XIRR({10;20},{40000;40365})", NUM),
        ("=MDETERM({1,2,3;4,5,6})", VALUE),
        ("=MINVERSE({1,2;2,4})", NUM),
    ]);
}

// SHEETS-FORMULA-034
#[test]
fn grouped_error_labels_are_distinct_from_numbers() {
    close(
        "=ROWS(GROUPBY({1;#N/A;2;#N/A;#DIV/0!},{1;1;1;1;1},SUM,0,0))",
        &[],
        4.0,
    );
}
