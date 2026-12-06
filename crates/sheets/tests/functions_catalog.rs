//! The catalogue of functions the app lists, and that every function in it can be called.

mod common;

use common::*;
use usual_sheets::{FunctionCategory, Value, function_catalog};

const LIBRARY: [(FunctionCategory, &str); 11] = [
    (
        FunctionCategory::Database,
        "DSUM DAVERAGE DCOUNT DCOUNTA DMAX DMIN DPRODUCT DSTDEV DSTDEVP DVAR DVARP DGET",
    ),
    (
        FunctionCategory::Math,
        "SUBTOTAL SUM SUMIF SUMIFS SUMPRODUCT PRODUCT ROUND ROUNDUP ROUNDDOWN INT TRUNC MOD POWER SQRT ABS \
         SIGN MROUND EXP LN LOG LOG10 PI RAND RANDBETWEEN QUOTIENT GCD LCM FACT SIN COS TAN ASIN \
         ACOS ATAN ATAN2 DEGREES RADIANS EVEN ODD SEQUENCE SINH COSH TANH ASINH ACOSH ATANH SEC CSC COT SECH CSCH COTH ACOT ACOTH SUMSQ SUMX2MY2 SUMX2PY2 SUMXMY2 SQRTPI FACTDOUBLE COMBIN COMBINA MULTINOMIAL SERIESSUM CEILING.MATH FLOOR.MATH CEILING.PRECISE FLOOR.PRECISE ISO.CEILING BASE DECIMAL ROMAN ARABIC MMULT MDETERM MINVERSE MUNIT RANDARRAY AGGREGATE PERCENTOF",
    ),
    (
        FunctionCategory::Statistical,
        "AVERAGE AVERAGEA AVERAGEIF AVERAGEIFS COUNT COUNTA COUNTBLANK COUNTIF COUNTIFS MAX MAXA \
         MAXIFS MIN MINA MINIFS MEDIAN LARGE SMALL CORREL STDEV.S STDEV.P VAR.S VAR.P MODE.SNGL MODE.MULT PERCENTILE.INC QUARTILE.INC PERCENTILE.EXC QUARTILE.EXC RANK.EQ RANK.AVG GEOMEAN HARMEAN SKEW SKEW.P KURT DEVSQ AVEDEV PEARSON RSQ SLOPE INTERCEPT COVARIANCE.S COVARIANCE.P STEYX FORECAST.LINEAR FORECAST FREQUENCY PROB VARA VARPA STDEVA STDEVPA NORM.DIST NORM.INV NORM.S.DIST NORM.S.INV PHI GAUSS STANDARDIZE FISHER FISHERINV LOGNORM.DIST LOGNORM.INV EXPON.DIST WEIBULL.DIST GAMMA GAMMALN GAMMALN.PRECISE GAMMA.DIST GAMMA.INV BETA.DIST BETA.INV T.DIST T.DIST.RT T.DIST.2T T.INV T.INV.2T CHISQ.DIST CHISQ.DIST.RT CHISQ.INV CHISQ.INV.RT F.DIST F.DIST.RT F.INV F.INV.RT BINOM.DIST BINOM.DIST.RANGE BINOM.INV POISSON.DIST CONFIDENCE.NORM CONFIDENCE.T LINEST LOGEST TREND GROWTH T.TEST F.TEST CHISQ.TEST Z.TEST NEGBINOM.DIST HYPGEOM.DIST PERMUT PERMUTATIONA TRIMMEAN PERCENTRANK.INC PERCENTRANK.EXC",
    ),
    (
        FunctionCategory::Logical,
        "IF IFS IFERROR IFNA AND OR NOT XOR SWITCH TRUE FALSE LET LAMBDA MAP REDUCE SCAN BYROW BYCOL MAKEARRAY",
    ),
    (
        FunctionCategory::Text,
        "CONCATENATE CONCAT TEXTJOIN LEFT RIGHT MID LEN LOWER UPPER PROPER TRIM CLEAN SUBSTITUTE \
         REPLACE FIND SEARCH REPT EXACT VALUE TEXT CHAR CODE T TEXTBEFORE TEXTAFTER TEXTSPLIT FIXED DOLLAR NUMBERVALUE UNICODE UNICHAR VALUETOTEXT ARRAYTOTEXT REGEXTEST REGEXEXTRACT REGEXREPLACE LENB LEFTB RIGHTB MIDB REPLACEB FINDB SEARCHB ASC DBCS BAHTTEXT",
    ),
    (
        FunctionCategory::Lookup,
        "VLOOKUP HLOOKUP LOOKUP INDEX MATCH XLOOKUP XMATCH CHOOSE ROW COLUMN ROWS COLUMNS ADDRESS \
         INDIRECT OFFSET HYPERLINK UNIQUE SORT FILTER TRANSPOSE TAKE DROP CHOOSECOLS CHOOSEROWS HSTACK VSTACK TOCOL TOROW WRAPROWS WRAPCOLS EXPAND SORTBY AREAS FORMULATEXT GROUPBY PIVOTBY GETPIVOTDATA TRIMRANGE",
    ),
    (
        FunctionCategory::Date,
        "DATE TIME TODAY NOW YEAR MONTH DAY HOUR MINUTE SECOND WEEKDAY WEEKNUM EDATE EOMONTH \
         DATEDIF DAYS NETWORKDAYS WORKDAY DATEVALUE TIMEVALUE YEARFRAC DAYS360 ISOWEEKNUM NETWORKDAYS.INTL WORKDAY.INTL",
    ),
    (
        FunctionCategory::Info,
        "ISBLANK ISNUMBER ISTEXT ISLOGICAL ISERROR ISERR ISNA ISEVEN ISODD N NA TYPE ERROR.TYPE ISOMITTED ISFORMULA ISREF ISNONTEXT SHEET SHEETS CELL",
    ),
    (
        FunctionCategory::Financial,
        "PMT FV PV NPV IRR RATE NPER IPMT PPMT CUMIPMT CUMPRINC SLN SYD DB DDB VDB EFFECT NOMINAL XNPV XIRR MIRR FVSCHEDULE RRI PDURATION DOLLARDE DOLLARFR COUPDAYBS COUPDAYS COUPDAYSNC COUPNCD COUPNUM COUPPCD PRICE YIELD DURATION MDURATION DISC INTRATE RECEIVED PRICEDISC YIELDDISC ACCRINTM ACCRINT PRICEMAT YIELDMAT TBILLPRICE TBILLYIELD TBILLEQ AMORLINC ISPMT ODDFPRICE ODDFYIELD ODDLPRICE ODDLYIELD",
    ),
    (
        FunctionCategory::Engineering,
        "BIN2DEC BIN2HEX BIN2OCT BITAND BITLSHIFT BITOR BITRSHIFT BITXOR COMPLEX CONVERT DEC2BIN \
         DEC2HEX DEC2OCT DELTA ERF ERF.PRECISE ERFC ERFC.PRECISE GESTEP HEX2BIN HEX2DEC HEX2OCT \
         IMABS IMAGINARY IMARGUMENT IMCONJUGATE IMCOS IMCOSH IMCOT IMCSC IMCSCH IMDIV IMEXP IMLN \
         IMLOG10 IMLOG2 IMPOWER IMPRODUCT IMREAL IMSEC IMSECH IMSIN IMSINH IMSQRT IMSUB IMSUM IMTAN \
         OCT2BIN OCT2DEC OCT2HEX BESSELJ BESSELY BESSELI BESSELK",
    ),
    (
        FunctionCategory::Compatibility,
        "CEILING FLOOR MODE RANK STDEV STDEVP VAR VARP PERCENTILE QUARTILE NORMDIST NORMINV NORMSINV LOGINV EXPONDIST WEIBULL GAMMADIST GAMMAINV BETAINV TINV CHIDIST CHIINV FDIST FINV BINOMDIST CRITBINOM POISSON CONFIDENCE TTEST FTEST CHITEST ZTEST COVAR PERCENTRANK NORMSDIST LOGNORMDIST BETADIST TDIST NEGBINOMDIST HYPGEOMDIST",
    ),
];

#[test]
fn the_catalogue_lists_the_whole_library_by_category() {
    let catalog = function_catalog();
    let expected: Vec<(FunctionCategory, &str)> = LIBRARY
        .iter()
        .flat_map(|(category, names)| names.split_whitespace().map(|name| (*category, name)))
        .collect();
    let listed: Vec<(FunctionCategory, &str)> = catalog
        .iter()
        .map(|f| (f.category, f.name.as_str()))
        .collect();
    assert_eq!(listed, expected);
    for f in &catalog {
        assert!(f.syntax.starts_with(&format!("{}(", f.name)), "{}", f.name);
        assert!(f.syntax.ends_with(')'), "{}", f.name);
        assert!(f.description.ends_with('.'), "{}", f.name);
        assert!(!f.description.contains('\n'), "{}", f.name);
    }
}

#[test]
fn every_listed_function_is_known_to_formulas() {
    for f in function_catalog() {
        // Called with no arguments, a known function that needs some gives #N/A, not #NAME?.
        let lower = f.name.to_lowercase();
        let value = calc(&format!("={lower}()"));
        assert_ne!(value, NAME, "{}", f.name);
    }
    assert_eq!(calc("=NOSUCH(1)"), NAME);
    assert_eq!(calc("=SUM()"), NA);
}

#[test]
fn a_sum_of_nothing_is_zero_not_negative_zero() {
    for formula in ["=SUM(A1)", "=SUMIF(A1:A2, 1)", "=SUMIFS(A1:A2, A1:A2, 1)"] {
        let Value::Number(n) = calc(formula) else {
            panic!("{formula} is not a number");
        };
        assert!(n == 0.0 && n.is_sign_positive(), "{formula} gave {n}");
    }
}

#[test]
fn excel_catalog_uses_excel_arguments_and_hides_legacy_functions() {
    // SHEETS-FORMULA-014
    let catalog = function_catalog();
    let syntax = |name| {
        catalog
            .iter()
            .find(|f| f.name == name)
            .unwrap()
            .syntax
            .as_str()
    };
    assert_eq!(syntax("SUM"), "SUM(number1, [number2], …)");
    assert_eq!(syntax("ROUND"), "ROUND(number, num_digits)");
    assert_eq!(
        syntax("VLOOKUP"),
        "VLOOKUP(lookup_value, table_array, col_index_num, [range_lookup])"
    );
    assert_eq!(
        syntax("SORT"),
        "SORT(array, [sort_index], [sort_order], [by_col])"
    );
    assert!(
        !catalog
            .iter()
            .any(|f| matches!(f.name.as_str(), "SPLIT" | "ARRAYFORMULA"))
    );
    let name = err(usual_sheets::FormulaError::Name);
    each(&[
        ("=ARRAYFORMULA(1+2)", name.clone()),
        ("=SPLIT(\"a,b\",\",\")", name.clone()),
        ("=JOIN(\",\",A1:A3)", name.clone()),
        ("=QUERY(A1:A3,\"select *\")", name.clone()),
        ("=IMPORTRANGE(\"other\",\"A1\")", name),
    ]);
}
