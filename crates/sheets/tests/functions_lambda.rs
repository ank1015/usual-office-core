//! SHEETS-FORMULA-016
mod common;
use common::*;
use usual_sheets::{DefinedName, FormulaError, Op};
#[test]
fn bindings_and_calls() {
    each(&[
        ("=LET(x,2,x*3)", n(6.0)),
        ("=LET(x,2,y,x+3,LET(x,7,x*y))", n(35.0)),
        ("=LAMBDA(x,x+1)(2)", n(3.0)),
        ("=LET(add,LAMBDA(x,LAMBDA(y,x+y)),add(2)(5))", n(7.0)),
        ("=LAMBDA(x,x)", err(FormulaError::Calc)),
        ("=LAMBDA(x,y,ISOMITTED(y))(4,)", b(true)),
        ("=LAMBDA(x,ISOMITTED(x))(0)", b(false)),
        ("=LAMBDA(x,x)(1,2)", VALUE),
    ]);
}
#[test]
fn named_lambda_reads_its_sheet() {
    let mut wb = book(&[("A1", "4")]);
    wb.apply(Op::SetDefinedName {
        definition: DefinedName {
            id: "id".into(),
            name: "PlusCell".into(),
            sheet: FIRST.into(),
            refers_to: "=LAMBDA(x,x+$A$1)".into(),
            anchor: None,
            scope: None,
            comment: None,
        },
    })
    .unwrap();
    set(&mut wb, "B1", "=PlusCell(3)");
    assert_eq!(value(&wb, "B1"), n(7.0));
    set(&mut wb, "A1", "5");
    assert_eq!(value(&wb, "B1"), n(8.0));
}
#[test]
fn lambda_array_helpers() {
    each(&[
        ("=INDEX(MAP({1,2},{3,4},LAMBDA(a,b,a+b)),1,2)", n(6.0)),
        ("=REDUCE(1,{2,3,4},LAMBDA(a,b,a*b))", n(24.0)),
        ("=INDEX(SCAN(0,{1;2;3},LAMBDA(a,b,a+b)),3)", n(6.0)),
        ("=INDEX(BYROW({1,2;3,4},LAMBDA(row,SUM(row))),2)", n(7.0)),
        ("=INDEX(BYCOL({1,2;3,4},LAMBDA(col,SUM(col))),1,2)", n(6.0)),
        ("=INDEX(MAKEARRAY(3,2,LAMBDA(i,j,i*j)),3,2)", n(6.0)),
    ]);
}

#[test]
fn named_recursion_stops_at_the_base_case_or_recursion_limit() {
    let mut wb = book(&[]);
    wb.apply(Op::SetDefinedName {
        definition: DefinedName {
            id: "fact".into(),
            name: "FactorialOf".into(),
            sheet: FIRST.into(),
            refers_to: "=LAMBDA(n,IF(n<2,1,n*FactorialOf(n-1)))".into(),
            anchor: None,
            scope: None,
            comment: None,
        },
    })
    .unwrap();
    set(&mut wb, "B2", "=FactorialOf(6)");
    assert_eq!(value(&wb, "B2"), n(720.0));
    set(&mut wb, "B2", "=FactorialOf(1000)");
    assert_eq!(value(&wb, "B2"), NUM);
}

#[test]
fn lambda_and_let_lift_arithmetic_over_referenced_cells() {
    let mut wb = book(&[("A1", "2"), ("A2", "3")]);
    set(&mut wb, "B1", "=LAMBDA(v,v*2)(A1:A2)");
    set(&mut wb, "C1", "=LET(v,A1:A2*3,v+1)");
    assert_eq!(value(&wb, "B1"), n(4.0));
    assert_eq!(value(&wb, "B2"), n(6.0));
    assert_eq!(value(&wb, "C1"), n(7.0));
    assert_eq!(value(&wb, "C2"), n(10.0));
}

#[test]
fn inline_helpers_spill_the_whole_result() {
    let wb = book(&[
        ("A1", "1"),
        ("B1", "2"),
        ("A2", "3"),
        ("B2", "4"),
        ("A3", "5"),
        ("B3", "6"),
        ("D1", "=BYROW(A1:B3,LAMBDA(r,SUM(r)))"),
        ("D5", "=BYCOL(A1:B3,LAMBDA(c,SUM(c)))"),
        ("D7", "=MAKEARRAY(3,2,LAMBDA(r,c,r*c))"),
    ]);
    for (at, expected) in [
        ("D1", 3.),
        ("D2", 7.),
        ("D3", 11.),
        ("D5", 9.),
        ("E5", 12.),
        ("D7", 1.),
        ("E7", 2.),
        ("D8", 2.),
        ("E8", 4.),
        ("D9", 3.),
        ("E9", 6.),
    ] {
        assert_eq!(value(&wb, at), n(expected), "{at}");
    }
}

#[test]
fn let_binds_three_or_more_names_in_order() {
    each(&[
        ("=LET(a,1,b,a+1,d,a+b,a+b+d)", n(6.)),
        (
            "=LET(first,1,second,first+1,third,first+second,fourth,second+third,first+fourth)",
            n(6.),
        ),
        ("=LET(a,1,b,a+1,d,a+b,e,b+d,f,d+e,g,e+f,g)", n(13.)),
        ("=LET(a,1,b,2,c,3,a+b+c)", VALUE),
    ]);
}

#[test]
fn bracketed_lambda_parameters_can_be_omitted() {
    each(&[
        ("=LAMBDA(x,[y],ISOMITTED(y))(4)", b(true)),
        ("=LAMBDA(x,[y],ISOMITTED(y))(4,)", b(true)),
        ("=LAMBDA(x,[y],ISOMITTED(y))(4,0)", b(false)),
        (
            "=LET(f,LAMBDA(x,[y],[z],IF(ISOMITTED(z),IF(ISOMITTED(y),x,y),z)),f(4,9))",
            n(9.),
        ),
        ("=LAMBDA(x,y,ISOMITTED(y))(4)", VALUE),
    ]);
}
