//! Excel function values and boundary cases.
mod common;
use common::*;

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
    close("=HARMEAN(1,2,4)", &[], 1.7142857142857142);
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
    close("=COVARIANCE.P({3;5;7},{1;2;3})", &[], 1.3333333333333333);
    close("=STEYX({3;5;7},{1;2;3})", &[], 0.0);
    close("=FORECAST.LINEAR(4,{3;5;7},{1;2;3})", &[], 9.0);
    close("=FORECAST(4,{3;5;7},{1;2;3})", &[], 9.0);
    close("=INDEX(FREQUENCY({1;2;3;4},{2;3}),3)", &[], 1.0);
    close("=PROB({1;2;3},{0.2;0.3;0.5},2,3)", &[], 0.8);
    close("=VARA(1,3)", &[], 2.0);
    close("=VARPA(1,3)", &[], 1.0);
    close("=STDEVA(1,3)", &[], 1.4142135623730951);
    close("=STDEVPA(1,3)", &[], 1.0);
}

// SHEETS-FORMULA-019
#[test]
fn probability_distributions() {
    close("=NORM.DIST(42,40,1.5,TRUE)", &[], 0.9087887802741321);
    close("=NORM.INV(0.975,0,1)", &[], 1.959963984540054);
    close("=NORM.S.DIST(-2,TRUE)", &[], 0.0227501319481792);
    close("=NORM.S.INV(0.025)", &[], -1.959963984540054);
    close("=PHI(0)", &[], 0.3989422804014327);
    close("=GAUSS(1)", &[], 0.3413447460685429);
    close("=STANDARDIZE(42,40,2)", &[], 1.0);
    close("=FISHER(0.5)", &[], 0.5493061443340548);
    close("=FISHERINV(0)", &[], 0.0);
    close("=LOGNORM.DIST(1,0,1,TRUE)", &[], 0.5);
    close("=LOGNORM.INV(0.5,0,1)", &[], 1.0);
    close("=EXPON.DIST(1,2,TRUE)", &[], 0.8646647167633873);
    close("=WEIBULL.DIST(2,3,2,TRUE)", &[], 0.6321205588285577);
    close("=GAMMA(0.5)", &[], 1.772453850905516);
    close("=GAMMALN(5)", &[], 3.1780538303479458);
    close("=GAMMALN.PRECISE(5)", &[], 3.1780538303479458);
    close("=GAMMA.DIST(2,2,1,TRUE)", &[], 0.5939941502901619);
    close("=GAMMA.INV(0.5939941502901619,2,1)", &[], 2.0);
    close("=BETA.DIST(0.5,2,3,TRUE)", &[], 0.6875);
    close("=BETA.INV(0.6875,2,3)", &[], 0.5);
    close("=T.DIST(1,1,TRUE)", &[], 0.75);
    close("=T.DIST.RT(1,1)", &[], 0.25);
    close("=T.DIST.2T(1,1)", &[], 0.5);
    close("=T.INV(0.975,10)", &[], 2.2281388519649385);
    close("=T.INV.2T(0.05,10)", &[], 2.2281388519649385);
    close("=CHISQ.DIST(2,2,TRUE)", &[], 0.6321205588285577);
    close("=CHISQ.DIST.RT(2,2)", &[], 0.36787944117144233);
    close("=CHISQ.INV(0.95,2)", &[], 5.991464547107982);
    close("=CHISQ.INV.RT(0.05,2)", &[], 5.991464547107982);
    close("=F.DIST(1,4,4,TRUE)", &[], 0.5);
    close("=F.DIST.RT(1,4,4)", &[], 0.5);
    close("=F.INV(0.5,4,4)", &[], 1.0);
    close("=F.INV.RT(0.5,4,4)", &[], 1.0);
    close("=BINOM.DIST(2,4,0.5,TRUE)", &[], 0.6875);
    close("=BINOM.DIST.RANGE(4,0.5,1,3)", &[], 0.875);
    close("=BINOM.INV(4,0.5,0.5)", &[], 2.0);
    close("=POISSON.DIST(2,1,TRUE)", &[], 0.9196986029286058);
    close("=CONFIDENCE.NORM(0.05,1,100)", &[], 0.1959963984540054);
    close("=CONFIDENCE.T(0.05,1,11)", &[], 0.6718091411619033);
}
