//! Engine cases for reference indexing and evaluation, beyond the acceptance tests.

use usual_sheets::{CellRef, FormulaError, MAX_ROWS, MergeHow, Op, Range, Value, Workbook};

const FIRST: &str = "sheet-1";

fn set(workbook: &mut Workbook, sheet: &str, address: &str, input: &str) {
    let CellRef { row, col } = CellRef::from_a1(address).unwrap();
    workbook
        .apply(Op::SetCell {
            sheet: sheet.into(),
            row,
            col,
            input: input.into(),
        })
        .unwrap();
}

fn value(workbook: &Workbook, sheet: &str, address: &str) -> Value {
    let CellRef { row, col } = CellRef::from_a1(address).unwrap();
    workbook.cell(sheet, row, col).unwrap().unwrap().value
}

fn add(workbook: &mut Workbook, id: &str, name: &str) {
    workbook
        .apply(Op::AddSheet {
            id: id.into(),
            name: name.into(),
        })
        .unwrap();
}

#[test]
fn every_member_of_an_active_loop_reads_as_zero_even_with_other_errors() {
    let mut workbook = Workbook::new();
    set(&mut workbook, FIRST, "A1", "=B1");
    set(&mut workbook, FIRST, "B1", "=A1");
    set(&mut workbook, FIRST, "C1", "=1/0+B1");
    // C1 is not (yet) part of the A1/B1 loop, so its first error wins.
    assert_eq!(
        value(&workbook, FIRST, "C1"),
        Value::Error(FormulaError::DivideByZero)
    );
    set(&mut workbook, FIRST, "A1", "=B1+C1");
    // B1 finishes its evaluation before C1 starts. C1 is still part of the loop via B1.
    for address in ["A1", "B1", "C1"] {
        assert_eq!(value(&workbook, FIRST, address), Value::Number(0.0));
    }
    set(&mut workbook, FIRST, "B1", "2");
    assert_eq!(
        value(&workbook, FIRST, "A1"),
        Value::Error(FormulaError::DivideByZero)
    );
}

#[test]
fn a_deep_chain_can_be_walked_from_its_first_dependent() {
    let mut workbook = Workbook::new();
    set(&mut workbook, FIRST, "A10000", "1");
    for row in (0..9_999).rev() {
        workbook
            .apply(Op::SetCell {
                sheet: FIRST.into(),
                row,
                col: 0,
                input: format!("=A{}+1", row + 2),
            })
            .unwrap();
    }
    set(&mut workbook, FIRST, "A10000", "11");
    // The first formula needs 9,999 other cells before it can finish.
    assert_eq!(value(&workbook, FIRST, "A1"), Value::Number(10_010.0));
}

#[test]
fn a_sparse_range_rebinds_across_sheet_removal_and_addition() {
    let mut workbook = Workbook::new();
    add(&mut workbook, "unused", "Unused");
    add(&mut workbook, "costs", "Costs");
    set(&mut workbook, FIRST, "A1", "=SUM(Costs!A:XFD)");
    set(&mut workbook, "costs", "XFD1048576", "9");
    assert_eq!(value(&workbook, FIRST, "A1"), Value::Number(9.0));
    workbook
        .apply(Op::RemoveSheet {
            sheet: "unused".into(),
        })
        .unwrap();
    set(&mut workbook, "costs", "XFD1048576", "4");
    assert_eq!(value(&workbook, FIRST, "A1"), Value::Number(4.0));
    workbook
        .apply(Op::RemoveSheet {
            sheet: "costs".into(),
        })
        .unwrap();
    assert_eq!(
        value(&workbook, FIRST, "A1"),
        Value::Error(FormulaError::Reference)
    );
    add(&mut workbook, "replacement", "COSTS");
    assert_eq!(value(&workbook, FIRST, "A1"), Value::Number(0.0));
    set(&mut workbook, "replacement", "B1", "=Sheet1!A1");
    // SHEETS-FORMULA-009: the replacement sheet participates in the cycle through the range.
    assert_eq!(value(&workbook, FIRST, "A1"), Value::Number(0.0));
    assert_eq!(value(&workbook, "replacement", "B1"), Value::Number(0.0));
    assert_eq!(
        workbook
            .circular_reference("replacement")
            .unwrap()
            .unwrap()
            .cell,
        CellRef::from_a1("B1").unwrap()
    );
    set(&mut workbook, "replacement", "B1", "");
    assert_eq!(value(&workbook, FIRST, "A1"), Value::Number(0.0));
    assert!(workbook.circular_reference(FIRST).unwrap().is_none());
}

#[test]
fn renaming_rewrites_only_sheet_qualifiers_including_inactive_ones() {
    let mut workbook = Workbook::new();
    add(&mut workbook, "x", "費用");
    set(&mut workbook, "x", "A1", "5");
    set(
        &mut workbook,
        FIRST,
        "A1",
        r#"=IF(B1, SUM(費用!$A$1:$A$2), "費用!A1")"#,
    );
    workbook
        .apply(Op::RenameSheet {
            sheet: "x".into(),
            name: "Coût d'achat".into(),
        })
        .unwrap();
    let cell = workbook.cell(FIRST, 0, 0).unwrap().unwrap();
    assert_eq!(
        cell.input,
        r#"=IF(B1, SUM('Coût d''achat'!$A$1:$A$2), "費用!A1")"#
    );
    assert_eq!(cell.value, Value::Text("費用!A1".into()));
    set(&mut workbook, FIRST, "B1", "TRUE");
    assert_eq!(value(&workbook, FIRST, "A1"), Value::Number(5.0));
}

#[test]
fn formulas_with_many_operators_and_groups_do_not_use_the_call_stack() {
    let mut workbook = Workbook::new();
    let formula = format!(
        "={}1{}{}",
        "(".repeat(5_000),
        ")".repeat(5_000),
        "+1".repeat(10_000)
    );
    set(&mut workbook, FIRST, "A1", &formula);
    assert_eq!(value(&workbook, FIRST, "A1"), Value::Number(10_001.0));
}

#[test]
fn decimal_rounding_and_text_results_are_bounded() {
    let mut workbook = Workbook::new();
    set(&mut workbook, FIRST, "A1", "=ROUND(-1.005,2)");
    assert_eq!(value(&workbook, FIRST, "A1"), Value::Number(-1.01));
    set(&mut workbook, FIRST, "A2", &"a".repeat(25_000));
    set(&mut workbook, FIRST, "A3", "=LEN(A2&A2)");
    assert_eq!(
        value(&workbook, FIRST, "A3"),
        Value::Error(FormulaError::Value)
    );
    set(&mut workbook, FIRST, "A4", r#"=CONCATENATE(A2,A2,"!")"#);
    assert_eq!(
        value(&workbook, FIRST, "A4"),
        Value::Error(FormulaError::Value)
    );
}

#[test]
fn numeric_text_is_coerced_as_a_computed_argument_but_not_as_a_reference() {
    let mut workbook = Workbook::new();
    set(&mut workbook, FIRST, "A1", "'50%");
    set(&mut workbook, FIRST, "A2", "=SUM(A1)");
    set(&mut workbook, FIRST, "A3", "=SUM(IF(TRUE,A1,0))");
    assert_eq!(value(&workbook, FIRST, "A2"), Value::Number(0.0));
    assert_eq!(value(&workbook, FIRST, "A3"), Value::Number(0.5));
}

#[test]
fn open_ended_ranges_omit_one_bound_on_a_row_or_column() {
    let mut workbook = Workbook::new();
    add(&mut workbook, "totals", "Totals");
    for (address, input) in [("A1", "100"), ("A2", "2"), ("A3", "3"), ("B3", "7")] {
        set(&mut workbook, FIRST, address, input);
    }
    set(&mut workbook, FIRST, "C1", "=SUM(A2:A)");
    set(&mut workbook, FIRST, "C2", "=SUM(Sheet1!A2:A)");
    set(&mut workbook, "totals", "A1", "=SUM(Sheet1!$A$2:$B)");
    set(&mut workbook, "totals", "A2", "=SUM(Sheet1!B3:3)");
    set(&mut workbook, "totals", "A3", "=SUM(Sheet1!A:A2)");
    assert_eq!(value(&workbook, FIRST, "C1"), Value::Number(5.0));
    assert_eq!(value(&workbook, FIRST, "C2"), Value::Number(5.0));
    assert_eq!(value(&workbook, "totals", "A1"), Value::Number(12.0));
    assert_eq!(value(&workbook, "totals", "A2"), Value::Number(7.0));
    assert_eq!(value(&workbook, "totals", "A3"), Value::Number(102.0));

    set(&mut workbook, FIRST, "A1048576", "4");
    set(&mut workbook, FIRST, "XFD3", "8");
    assert_eq!(value(&workbook, FIRST, "C1"), Value::Number(9.0));
    assert_eq!(value(&workbook, FIRST, "C2"), Value::Number(9.0));
    assert_eq!(value(&workbook, "totals", "A1"), Value::Number(16.0));
    assert_eq!(value(&workbook, "totals", "A2"), Value::Number(15.0));
    assert_eq!(value(&workbook, "totals", "A3"), Value::Number(102.0));

    set(&mut workbook, "totals", "A4", "=SUM(Sheet1!A1048577:A)");
    assert_eq!(
        value(&workbook, "totals", "A4"),
        Value::Error(FormulaError::Reference)
    );
    set(&mut workbook, "totals", "A5", "=Sheet1!A2:A");
    assert_eq!(
        value(&workbook, "totals", "A5"),
        Value::Error(FormulaError::Value)
    );
}

#[test]
fn copying_and_moving_sheets_rebind_formulas_without_changing_inputs() {
    let mut workbook = Workbook::new();
    add(&mut workbook, "totals", "Totals");
    set(&mut workbook, FIRST, "A1", "5");
    set(&mut workbook, FIRST, "A2", "=A1+1");
    set(&mut workbook, FIRST, "A3", "=Sheet1!A1");
    set(&mut workbook, "totals", "A1", "=Sheet1!A2");

    workbook
        .apply(Op::DuplicateSheet {
            sheet: FIRST.into(),
            id: "copy".into(),
        })
        .unwrap();
    set(&mut workbook, "copy", "A1", "9");
    assert_eq!(value(&workbook, "copy", "A2"), Value::Number(10.0));
    assert_eq!(value(&workbook, "copy", "A3"), Value::Number(5.0));
    assert_eq!(value(&workbook, "totals", "A1"), Value::Number(6.0));

    workbook
        .apply(Op::MoveSheet {
            sheet: FIRST.into(),
            to: 2,
        })
        .unwrap();
    set(&mut workbook, FIRST, "A1", "7");
    assert_eq!(value(&workbook, "copy", "A2"), Value::Number(10.0));
    assert_eq!(value(&workbook, "copy", "A3"), Value::Number(7.0));
    assert_eq!(value(&workbook, "totals", "A1"), Value::Number(8.0));
    assert_eq!(workbook.cells("copy").unwrap()[2].input, "=Sheet1!A1");
}

#[test]
fn merging_and_deleting_recalculate_formulas_that_read_removed_cells() {
    let mut workbook = Workbook::new();
    add(&mut workbook, "totals", "Totals");
    set(&mut workbook, FIRST, "A1", "1");
    set(&mut workbook, FIRST, "B1", "=A1+2");
    set(&mut workbook, FIRST, "A2", "=A1+3");
    set(&mut workbook, "totals", "A1", "=SUM(Sheet1!B1)");
    set(&mut workbook, "totals", "A2", "=SUM(Sheet1!A2)");
    assert_eq!(value(&workbook, "totals", "A1"), Value::Number(3.0));
    assert_eq!(value(&workbook, "totals", "A2"), Value::Number(4.0));

    workbook
        .apply(Op::Merge {
            sheet: FIRST.into(),
            range: Range {
                start_row: 0,
                start_col: 0,
                end_row: 0,
                end_col: 1,
            },
            how: MergeHow::All,
        })
        .unwrap();
    assert_eq!(value(&workbook, "totals", "A1"), Value::Number(0.0));
    assert_eq!(value(&workbook, "totals", "A2"), Value::Number(4.0));
    workbook
        .apply(Op::DeleteRows {
            sheet: FIRST.into(),
            start: 1,
            end: MAX_ROWS - 1,
        })
        .unwrap();
    assert_eq!(
        value(&workbook, "totals", "A2"),
        Value::Error(FormulaError::Reference)
    );
    assert_eq!(workbook.cells(FIRST).unwrap().len(), 1);
}
