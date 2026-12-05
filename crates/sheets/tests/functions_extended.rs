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
