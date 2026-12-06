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

// The earlier tests named their locals x, y, row, col, i and j, never R or C, and LET had at
// most two pairs; R and C were refused as local names, so the shapes Excel's own examples use
// (`LAMBDA(r,c,r*c)`, `LET(a,…,b,…,c,…,…)`) gave #VALUE!.
#[test]
fn let_binds_three_or_more_names_in_order() {
    each_with(
        &[("A1", "10"), ("A2", "4"), ("B1", "2")],
        &[
            ("=LET(a,2,b,3,c,a*b,c+A1)", n(16.)),
            ("=LET(a,1,b,2,c,3,a+b+c)", n(6.)),
            ("=LET(a,1,b,a+1,d,a+b,a+b+d)", n(6.)),
            ("=LET(r,A1,c,A2,r*c)", n(40.)),
            ("=LET(a,A1,b,a*B1,c,b-A2,d,c/B1,a+b+c+d)", n(54.)),
            (
                "=LET(first,A1,second,first+A2,third,first+second,fourth,second+third,fourth-B1)",
                n(36.),
            ),
            ("=LET(a,1,b,a+1,c,a+b,d,b+c,e,c+d,e)", n(8.)),
            ("=LET(a,A1:A2,b,B1,c,SUM(a)*b,c)", n(28.)),
            // A LET's name is the cell's own column letter only as a reference: C1 stays a cell.
            ("=LET(c,5,C1+c)", n(5.)),
        ],
    );
}

#[test]
fn inline_lambda_arguments_name_their_parameters_r_and_c() {
    each_with(
        &[("A1", "1"), ("B1", "2"), ("A2", "3"), ("B2", "4")],
        &[
            ("=INDEX(BYROW(A1:B2,LAMBDA(r,SUM(r))),2)", n(7.)),
            ("=INDEX(BYCOL(A1:B2,LAMBDA(c,MAX(c))),1,2)", n(4.)),
            ("=INDEX(MAKEARRAY(2,3,LAMBDA(r,c,r*10+c)),2,3)", n(23.)),
            ("=SUM(MAP(A1:B2,LAMBDA(c,c*2)))", n(20.)),
            ("=REDUCE(0,A1:B2,LAMBDA(r,c,r+c))", n(10.)),
            ("=LET(f,LAMBDA(r,c,r+c),f(A1,B2))", n(5.)),
            ("=LET(n,2,INDEX(BYROW(A1:B2,LAMBDA(r,SUM(r)*n)),1))", n(6.)),
            ("=LAMBDA(r,c,r-c)(A2,B1)", n(1.)),
        ],
    );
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
