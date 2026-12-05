//! Inserting and deleting rows, columns and cells: what moves, and how formulas follow.

use usual_core::{
    Border, BorderPatch, BorderStyle, CellRef, Change, DeleteShift, Error, FormatPatch,
    FormulaError, InsertShift, MAX_COLS, MAX_ROWS, MergeHow, Op, Range, Value, Workbook,
    translate_formula,
};

const S: &str = "sheet-1";

fn at(address: &str) -> CellRef {
    CellRef::from_a1(address).unwrap()
}

fn range(text: &str) -> Range {
    let (a, b) = text.split_once(':').unwrap_or((text, text));
    let (a, b) = (at(a), at(b));
    Range {
        start_row: a.row,
        start_col: a.col,
        end_row: b.row,
        end_col: b.col,
    }
}

fn set(workbook: &mut Workbook, sheet: &str, address: &str, input: &str) {
    let CellRef { row, col } = at(address);
    workbook
        .apply(Op::SetCell {
            sheet: sheet.into(),
            row,
            col,
            input: input.into(),
        })
        .unwrap();
}

fn input(workbook: &Workbook, sheet: &str, address: &str) -> Option<String> {
    let CellRef { row, col } = at(address);
    workbook.cell(sheet, row, col).unwrap().map(|c| c.input)
}

fn value(workbook: &Workbook, sheet: &str, address: &str) -> Value {
    let CellRef { row, col } = at(address);
    workbook
        .cell(sheet, row, col)
        .unwrap()
        .map_or(Value::Empty, |c| c.value)
}

fn apply(workbook: &mut Workbook, op: Op) {
    let shown = format!("{op:?}");
    workbook
        .apply(op)
        .unwrap_or_else(|e| panic!("{shown}: {e}"));
}

fn insert_rows(at: u32, count: u32) -> Op {
    Op::InsertRows {
        sheet: S.into(),
        at,
        count,
    }
}

fn insert_columns(at: u32, count: u32) -> Op {
    Op::InsertColumns {
        sheet: S.into(),
        at,
        count,
    }
}

fn delete_rows(start: u32, end: u32) -> Op {
    Op::DeleteRows {
        sheet: S.into(),
        start,
        end,
    }
}

fn delete_columns(start: u32, end: u32) -> Op {
    Op::DeleteColumns {
        sheet: S.into(),
        start,
        end,
    }
}

/// The formula `input` becomes on a sheet where `op` is applied, written in A1.
fn after(formula: &str, op: Op) -> String {
    let mut workbook = Workbook::new();
    set(&mut workbook, S, "Z500", formula);
    apply(&mut workbook, op);
    let cells = workbook.cells(S).unwrap();
    assert_eq!(cells.len(), 1, "{cells:?}");
    cells[0].input.clone()
}

fn add_sheet(workbook: &mut Workbook, id: &str, name: &str) {
    apply(
        workbook,
        Op::AddSheet {
            id: id.into(),
            name: name.into(),
        },
    );
}

fn bold() -> FormatPatch {
    FormatPatch {
        bold: Change::Set(true),
        ..FormatPatch::default()
    }
}

fn solid() -> Border {
    Border {
        style: BorderStyle::Solid,
        color: "#000000".into(),
    }
}

// ─── Inputs and values ────────────────────────────────────────────────────────────────────

#[test]
fn inserted_rows_push_the_cells_below_down() {
    let mut workbook = Workbook::new();
    set(&mut workbook, S, "A1", "top");
    set(&mut workbook, S, "A2", "moves");
    set(&mut workbook, S, "C5", "also");
    apply(&mut workbook, insert_rows(1, 2));
    assert_eq!(input(&workbook, S, "A1").as_deref(), Some("top"));
    assert_eq!(input(&workbook, S, "A2"), None);
    assert_eq!(input(&workbook, S, "A3"), None);
    assert_eq!(input(&workbook, S, "A4").as_deref(), Some("moves"));
    assert_eq!(input(&workbook, S, "C7").as_deref(), Some("also"));
    // A sheet always has Excel's rows: the empty last ones go.
    assert_eq!(workbook.layout(S).unwrap().row_count, MAX_ROWS);
}

#[test]
fn rows_can_be_inserted_after_the_last_used_one() {
    let mut workbook = Workbook::new();
    set(&mut workbook, S, "A1000", "last");
    apply(&mut workbook, insert_rows(1000, 5));
    assert_eq!(workbook.layout(S).unwrap().row_count, MAX_ROWS);
    assert_eq!(input(&workbook, S, "A1000").as_deref(), Some("last"));
}

#[test]
fn rows_or_columns_that_would_push_cells_off_the_sheet_are_refused() {
    let mut workbook = Workbook::new();
    set(&mut workbook, S, &format!("A{MAX_ROWS}"), "last");
    set(&mut workbook, S, "XFD1", "right");
    let before = workbook.clone();
    for op in [insert_rows(0, 1), insert_columns(0, 1)] {
        assert_eq!(workbook.apply(op).unwrap_err(), Error::CellsOffSheet);
        assert_eq!(workbook, before);
    }
    assert_eq!(Error::CellsOffSheet.code(), "cells_off_sheet");
    // With the last row empty, its row is the one that goes.
    set(&mut workbook, S, &format!("A{MAX_ROWS}"), "");
    apply(&mut workbook, insert_rows(0, 1));
    assert_eq!(input(&workbook, S, "XFD2").as_deref(), Some("right"));
    assert_eq!(workbook.cells(S).unwrap().len(), 1);
}

#[test]
fn deleted_rows_take_their_cells_and_pull_the_rest_up() {
    let mut workbook = Workbook::new();
    for (address, text) in [
        ("A1", "1"),
        ("A2", "2"),
        ("A3", "3"),
        ("A4", "4"),
        ("B4", "b"),
    ] {
        set(&mut workbook, S, address, text);
    }
    apply(&mut workbook, delete_rows(1, 2));
    assert_eq!(input(&workbook, S, "A1").as_deref(), Some("1"));
    assert_eq!(input(&workbook, S, "A2").as_deref(), Some("4"));
    assert_eq!(input(&workbook, S, "B2").as_deref(), Some("b"));
    assert_eq!(input(&workbook, S, "A3"), None);
    assert_eq!(workbook.cells(S).unwrap().len(), 3);
    // As many new rows come in at the end.
    assert_eq!(workbook.layout(S).unwrap().row_count, MAX_ROWS);
}

#[test]
fn columns_are_inserted_and_deleted_as_rows_are() {
    let mut workbook = Workbook::new();
    set(&mut workbook, S, "A1", "a");
    set(&mut workbook, S, "B1", "b");
    set(&mut workbook, S, "C3", "c");
    apply(&mut workbook, insert_columns(1, 3));
    assert_eq!(input(&workbook, S, "A1").as_deref(), Some("a"));
    assert_eq!(input(&workbook, S, "E1").as_deref(), Some("b"));
    assert_eq!(input(&workbook, S, "F3").as_deref(), Some("c"));
    assert_eq!(workbook.layout(S).unwrap().column_count, MAX_COLS);
    apply(&mut workbook, delete_columns(0, 1));
    assert_eq!(input(&workbook, S, "C1").as_deref(), Some("b"));
    assert_eq!(input(&workbook, S, "D3").as_deref(), Some("c"));
    assert_eq!(workbook.cells(S).unwrap().len(), 2);
    assert_eq!(workbook.layout(S).unwrap().column_count, MAX_COLS);
}

#[test]
fn deleting_every_row_and_column_empties_the_sheet_and_keeps_its_size() {
    let mut workbook = Workbook::new();
    set(&mut workbook, S, "B2", "x");
    apply(&mut workbook, delete_rows(0, MAX_ROWS - 1));
    apply(&mut workbook, delete_columns(0, MAX_COLS - 1));
    let layout = workbook.layout(S).unwrap();
    assert_eq!(
        (layout.row_count, layout.column_count),
        (MAX_ROWS, MAX_COLS)
    );
    assert!(workbook.cells(S).unwrap().is_empty());
}

// ─── Formulas ─────────────────────────────────────────────────────────────────────────────

#[test]
fn references_after_an_insertion_move_and_those_before_stay() {
    assert_eq!(after("=A1+A5", insert_rows(2, 3)), "=A1+A8");
    assert_eq!(after("=A2", insert_rows(1, 1)), "=A3");
    assert_eq!(after("=A2", insert_rows(2, 1)), "=A2");
    assert_eq!(after("=B1+D1", insert_columns(2, 2)), "=B1+F1");
    assert_eq!(after("=B1", insert_columns(1, 1)), "=C1");
}

#[test]
fn fixed_references_move_too() {
    assert_eq!(after("=$A$5+A$5+$A5", insert_rows(0, 1)), "=$A$6+A$6+$A6");
    assert_eq!(after("=$C$1", insert_columns(0, 2)), "=$E$1");
    assert_eq!(after("=$C$1", delete_columns(0, 0)), "=$B$1");
}

#[test]
fn ranges_spanning_an_insertion_grow() {
    assert_eq!(after("=SUM(A1:A10)", insert_rows(5, 2)), "=SUM(A1:A12)");
    // Inserted above its first row, the range moves; below its last, it stays.
    assert_eq!(after("=SUM(A3:A10)", insert_rows(2, 1)), "=SUM(A4:A11)");
    assert_eq!(after("=SUM(A3:A10)", insert_rows(10, 1)), "=SUM(A3:A10)");
    assert_eq!(after("=SUM(A1:D1)", insert_columns(2, 1)), "=SUM(A1:E1)");
    // Written backwards, each end still moves as the end it is.
    assert_eq!(after("=SUM(A10:A1)", insert_rows(5, 2)), "=SUM(A12:A1)");
}

#[test]
fn ranges_losing_rows_shrink() {
    assert_eq!(after("=SUM(A1:A10)", delete_rows(2, 3)), "=SUM(A1:A8)");
    assert_eq!(after("=SUM(A3:A10)", delete_rows(0, 3)), "=SUM(A1:A6)");
    assert_eq!(after("=SUM(A3:A10)", delete_rows(8, 11)), "=SUM(A3:A8)");
    assert_eq!(after("=SUM(A3:A10)", delete_rows(0, 1)), "=SUM(A1:A8)");
    assert_eq!(after("=SUM(B1:E1)", delete_columns(0, 2)), "=SUM(A1:B1)");
}

#[test]
fn a_reference_to_a_deleted_cell_is_ref() {
    assert_eq!(after("=A3+1", delete_rows(2, 2)), "=#REF!+1");
    assert_eq!(after("=SUM(A3:A5)", delete_rows(1, 6)), "=SUM(#REF!)");
    assert_eq!(after("=C1*2", delete_columns(1, 3)), "=#REF!*2");
    let mut workbook = Workbook::new();
    set(&mut workbook, S, "A3", "5");
    set(&mut workbook, S, "B1", "=A3+1");
    set(&mut workbook, S, "C1", "=B1*2");
    apply(&mut workbook, delete_rows(2, 2));
    assert_eq!(input(&workbook, S, "B1").as_deref(), Some("=#REF!+1"));
    assert_eq!(
        value(&workbook, S, "B1"),
        Value::Error(FormulaError::Reference)
    );
    assert_eq!(
        value(&workbook, S, "C1"),
        Value::Error(FormulaError::Reference)
    );
}

#[test]
fn whole_rows_and_columns_follow_their_own_axis() {
    assert_eq!(after("=SUM(A:A)", insert_rows(0, 5)), "=SUM(A:A)");
    assert_eq!(after("=SUM(B:C)", insert_columns(0, 1)), "=SUM(C:D)");
    assert_eq!(after("=SUM(B:D)", insert_columns(2, 1)), "=SUM(B:E)");
    assert_eq!(after("=SUM(3:4)", insert_rows(0, 1)), "=SUM(4:5)");
    assert_eq!(after("=SUM(3:4)", insert_columns(0, 1)), "=SUM(3:4)");
    assert_eq!(after("=SUM(3:4)", delete_rows(2, 3)), "=SUM(#REF!)");
    assert_eq!(after("=SUM(B:B)", delete_columns(1, 1)), "=SUM(#REF!)");
    // A range open at its far end keeps it open.
    assert_eq!(after("=SUM(A2:A)", insert_rows(0, 2)), "=SUM(A4:A)");
    assert_eq!(after("=SUM(A5:A)", delete_rows(2, 5)), "=SUM(A3:A)");
}

#[test]
fn values_are_kept_through_the_move() {
    let mut workbook = Workbook::new();
    set(&mut workbook, S, "A1", "1");
    set(&mut workbook, S, "A2", "2");
    set(&mut workbook, S, "A3", "=SUM(A1:A2)");
    apply(&mut workbook, insert_rows(1, 1));
    assert_eq!(input(&workbook, S, "A4").as_deref(), Some("=SUM(A1:A3)"));
    assert_eq!(value(&workbook, S, "A4"), Value::Number(3.0));
    set(&mut workbook, S, "A2", "10");
    assert_eq!(value(&workbook, S, "A4"), Value::Number(13.0));
    apply(&mut workbook, delete_rows(0, 0));
    assert_eq!(input(&workbook, S, "A3").as_deref(), Some("=SUM(A1:A2)"));
    assert_eq!(value(&workbook, S, "A3"), Value::Number(12.0));
}

#[test]
fn formulas_on_other_sheets_follow_by_name() {
    let mut workbook = Workbook::new();
    add_sheet(&mut workbook, "two", "My data");
    add_sheet(&mut workbook, "three", "Other");
    set(&mut workbook, "two", "A5", "7");
    set(&mut workbook, "three", "A5", "100");
    set(&mut workbook, S, "B1", "='My data'!A5+Other!A5+A5");
    set(&mut workbook, "two", "B1", "=A5*2+Sheet1!A5");
    set(&mut workbook, "three", "B1", "='MY DATA'!A1:A5");
    apply(
        &mut workbook,
        Op::InsertRows {
            sheet: "two".into(),
            at: 0,
            count: 2,
        },
    );
    // On Sheet1, only the reference to My data moves.
    assert_eq!(
        input(&workbook, S, "B1").as_deref(),
        Some("='My data'!A7+Other!A5+A5")
    );
    assert_eq!(value(&workbook, S, "B1"), Value::Number(107.0));
    // On My data, its own cells move with the formula; the reference to Sheet1 stays.
    assert_eq!(input(&workbook, "two", "B1"), None);
    assert_eq!(
        input(&workbook, "two", "B3").as_deref(),
        Some("=A7*2+Sheet1!A5")
    );
    assert_eq!(value(&workbook, "two", "B3"), Value::Number(14.0));
    assert_eq!(
        input(&workbook, "three", "B1").as_deref(),
        Some("='MY DATA'!A3:A7")
    );
    apply(
        &mut workbook,
        Op::DeleteRows {
            sheet: "two".into(),
            start: 6,
            end: 6,
        },
    );
    assert_eq!(
        input(&workbook, S, "B1").as_deref(),
        Some("=#REF!+Other!A5+A5")
    );
    assert_eq!(
        value(&workbook, S, "B1"),
        Value::Error(FormulaError::Reference)
    );
}

#[test]
fn a_formula_naming_its_own_sheet_follows_too() {
    assert_eq!(
        after("=Sheet1!A5+sheet1!B9", insert_rows(0, 1)),
        "=Sheet1!A6+sheet1!B10"
    );
}

#[test]
fn a_formula_in_deleted_rows_goes_with_them() {
    let mut workbook = Workbook::new();
    set(&mut workbook, S, "A1", "4");
    set(&mut workbook, S, "B2", "=A1");
    set(&mut workbook, S, "B3", "=B2");
    apply(&mut workbook, delete_rows(1, 1));
    assert_eq!(input(&workbook, S, "B2").as_deref(), Some("=#REF!"));
    assert_eq!(workbook.cells(S).unwrap().len(), 2);
}

#[test]
fn text_and_names_that_look_like_references_are_left_alone() {
    assert_eq!(after("=\"A5\"&A5", insert_rows(0, 1)), "=\"A5\"&A6");
    assert_eq!(
        after("=LEN(\"B2:B3\")", insert_rows(0, 1)),
        "=LEN(\"B2:B3\")"
    );
    // A function's name is not a column.
    assert_eq!(after("=LOG10(A1)", insert_columns(0, 1)), "=LOG10(B1)");
    // Not a formula: kept as typed.
    assert_eq!(after("A5", insert_rows(0, 1)), "A5");
    assert_eq!(after("'=A5", insert_rows(0, 1)), "'=A5");
}

#[test]
fn a_formula_that_does_not_parse_still_has_its_references_moved() {
    assert_eq!(after("=A5+", insert_rows(0, 1)), "=A6+");
}

#[test]
fn spacing_and_case_around_references_are_kept() {
    assert_eq!(
        after("= a5 + SUM( b1 : b3 )", insert_rows(0, 1)),
        "= A6 + SUM( B2 : B4 )"
    );
}

#[test]
fn a_reference_pushed_past_the_last_row_is_ref() {
    assert_eq!(after(&format!("=A{MAX_ROWS}"), insert_rows(0, 1)), "=#REF!");
    // A range's far end stops at the last row.
    assert_eq!(
        after(&format!("=SUM(A1:A{MAX_ROWS})"), insert_rows(0, 1)),
        format!("=SUM(A2:A{MAX_ROWS})")
    );
}

#[test]
fn references_past_the_grid_are_left_as_written() {
    assert_eq!(after("=A0+XFE1+A2", insert_rows(0, 1)), "=A0+XFE1+A3");
}

#[test]
fn ref_literals_parse_and_give_ref() {
    let mut workbook = Workbook::new();
    set(&mut workbook, S, "A1", "=#REF!+1");
    set(&mut workbook, S, "A2", "=SUM(#REF!)");
    set(&mut workbook, S, "A3", "=#n/a");
    set(&mut workbook, S, "A4", "=#DIV/0!");
    set(&mut workbook, S, "A5", "=#NOPE!");
    let error = |code| Value::Error(code);
    assert_eq!(value(&workbook, S, "A1"), error(FormulaError::Reference));
    assert_eq!(value(&workbook, S, "A2"), error(FormulaError::Reference));
    assert_eq!(value(&workbook, S, "A3"), error(FormulaError::NotAvailable));
    assert_eq!(value(&workbook, S, "A4"), error(FormulaError::DivideByZero));
    assert_eq!(value(&workbook, S, "A5"), error(FormulaError::Parse));
}

#[test]
fn a_rewrite_too_long_for_a_cell_is_refused() {
    let mut workbook = Workbook::new();
    // 9 characters per term: each grows by one when row 9 becomes row 10.
    let terms = (usual_core::MAX_INPUT_LEN - 1) / 3;
    let formula = format!("={}", vec!["A9"; terms].join("+"));
    let formula: String = formula.chars().take(usual_core::MAX_INPUT_LEN).collect();
    let formula = formula.trim_end_matches('+').to_owned();
    set(&mut workbook, S, "B1", &formula);
    let before = workbook.clone();
    assert!(matches!(
        workbook.apply(insert_rows(0, 1)),
        Err(Error::InputTooLong { .. })
    ));
    assert_eq!(workbook, before);
}

// ─── Inserting and deleting cells ─────────────────────────────────────────────────────────

#[test]
fn deleting_cells_and_shifting_up_moves_only_their_columns() {
    let mut workbook = Workbook::new();
    for (address, text) in [
        ("A1", "a1"),
        ("B1", "b1"),
        ("B2", "b2"),
        ("B3", "b3"),
        ("C3", "c3"),
    ] {
        set(&mut workbook, S, address, text);
    }
    set(&mut workbook, S, "D1", "=B3&C3&B2");
    apply(
        &mut workbook,
        Op::DeleteCells {
            sheet: S.into(),
            range: range("B1:B2"),
            shift: DeleteShift::Up,
        },
    );
    assert_eq!(input(&workbook, S, "A1").as_deref(), Some("a1"));
    assert_eq!(input(&workbook, S, "B1").as_deref(), Some("b3"));
    assert_eq!(input(&workbook, S, "B2"), None);
    assert_eq!(input(&workbook, S, "C3").as_deref(), Some("c3"));
    assert_eq!(input(&workbook, S, "D1").as_deref(), Some("=B1&C3&#REF!"));
    assert_eq!(workbook.layout(S).unwrap().row_count, MAX_ROWS);
}

#[test]
fn deleting_cells_and_shifting_left_moves_only_their_rows() {
    let mut workbook = Workbook::new();
    set(&mut workbook, S, "A2", "a2");
    set(&mut workbook, S, "D2", "d2");
    set(&mut workbook, S, "D3", "d3");
    set(&mut workbook, S, "A5", "=D2&D3");
    apply(
        &mut workbook,
        Op::DeleteCells {
            sheet: S.into(),
            range: range("B2:C2"),
            shift: DeleteShift::Left,
        },
    );
    assert_eq!(input(&workbook, S, "B2").as_deref(), Some("d2"));
    assert_eq!(input(&workbook, S, "D3").as_deref(), Some("d3"));
    assert_eq!(input(&workbook, S, "A5").as_deref(), Some("=B2&D3"));
}

#[test]
fn inserting_cells_pushes_their_columns_down() {
    let mut workbook = Workbook::new();
    set(&mut workbook, S, "B1", "b1");
    set(&mut workbook, S, "B1000", "last");
    set(&mut workbook, S, "C1", "c1");
    set(&mut workbook, S, "A1", "=B1&C1&SUM(B1:B3)&SUM(B1:C3)");
    apply(
        &mut workbook,
        Op::InsertCells {
            sheet: S.into(),
            range: range("B1:B2"),
            shift: InsertShift::Down,
        },
    );
    assert_eq!(input(&workbook, S, "B3").as_deref(), Some("b1"));
    assert_eq!(input(&workbook, S, "B1002").as_deref(), Some("last"));
    assert_eq!(input(&workbook, S, "C1").as_deref(), Some("c1"));
    // A range partly outside the moved columns is left as it was.
    assert_eq!(
        input(&workbook, S, "A1").as_deref(),
        Some("=B3&C1&SUM(B3:B5)&SUM(B1:C3)")
    );
    assert_eq!(workbook.layout(S).unwrap().row_count, MAX_ROWS);
}

#[test]
fn inserting_cells_and_shifting_right() {
    let mut workbook = Workbook::new();
    set(&mut workbook, S, "A1", "a1");
    set(&mut workbook, S, "B1", "b1");
    set(&mut workbook, S, "A2", "a2");
    set(&mut workbook, S, "C5", "=A1&B1&A2");
    apply(
        &mut workbook,
        Op::InsertCells {
            sheet: S.into(),
            range: range("A1"),
            shift: InsertShift::Right,
        },
    );
    assert_eq!(input(&workbook, S, "A1"), None);
    assert_eq!(input(&workbook, S, "B1").as_deref(), Some("a1"));
    assert_eq!(input(&workbook, S, "C1").as_deref(), Some("b1"));
    assert_eq!(input(&workbook, S, "A2").as_deref(), Some("a2"));
    assert_eq!(input(&workbook, S, "C5").as_deref(), Some("=B1&C1&A2"));
    // Nothing reached past the last column, so the sheet keeps its size.
    assert_eq!(workbook.layout(S).unwrap().column_count, MAX_COLS);
}

#[test]
fn shifting_cells_that_would_split_a_merge_is_refused() {
    let mut workbook = Workbook::new();
    apply(
        &mut workbook,
        Op::Merge {
            sheet: S.into(),
            range: range("A3:B4"),
            how: MergeHow::All,
        },
    );
    let before = workbook.clone();
    for op in [
        Op::DeleteCells {
            sheet: S.into(),
            range: range("B1"),
            shift: DeleteShift::Up,
        },
        Op::InsertCells {
            sheet: S.into(),
            range: range("A1"),
            shift: InsertShift::Down,
        },
    ] {
        assert_eq!(workbook.apply(op), Err(Error::InvalidMerge));
        assert_eq!(workbook, before);
    }
    // Wholly inside the moved columns, the merge moves with them.
    apply(
        &mut workbook,
        Op::InsertCells {
            sheet: S.into(),
            range: range("A1:B1"),
            shift: InsertShift::Down,
        },
    );
    assert_eq!(workbook.merges(S).unwrap(), [range("A4:B5")]);
    // Above it, cells shifting left leave it alone.
    apply(
        &mut workbook,
        Op::DeleteCells {
            sheet: S.into(),
            range: range("A1"),
            shift: DeleteShift::Left,
        },
    );
    assert_eq!(workbook.merges(S).unwrap(), [range("A4:B5")]);
}

// ─── Merges, formats, borders, sizes, frozen ──────────────────────────────────────────────

#[test]
fn merges_move_grow_shrink_and_go() {
    let mut workbook = Workbook::new();
    for r in ["A2:B4", "D1:D2", "F5:G5"] {
        apply(
            &mut workbook,
            Op::Merge {
                sheet: S.into(),
                range: range(r),
                how: MergeHow::All,
            },
        );
    }
    apply(&mut workbook, insert_rows(2, 1));
    assert_eq!(
        workbook.merges(S).unwrap(),
        [range("D1:D2"), range("A2:B5"), range("F6:G6")]
    );
    apply(&mut workbook, delete_rows(1, 3));
    // D1:D2 shrinks to one cell, which is no merge; A2:B5 keeps one row, F6:G6 moves up.
    assert_eq!(
        workbook.merges(S).unwrap(),
        [range("A2:B2"), range("F3:G3")]
    );
    apply(&mut workbook, delete_columns(5, 6));
    assert_eq!(workbook.merges(S).unwrap(), [range("A2:B2")]);
    apply(&mut workbook, insert_columns(1, 2));
    assert_eq!(workbook.merges(S).unwrap(), [range("A2:D2")]);
}

#[test]
fn formats_move_and_stretch_across_an_insertion() {
    let mut workbook = Workbook::new();
    apply(
        &mut workbook,
        Op::SetFormat {
            sheet: S.into(),
            range: range("A2:B3"),
            format: bold(),
        },
    );
    apply(
        &mut workbook,
        Op::SetFormat {
            sheet: S.into(),
            range: range("D5"),
            format: bold(),
        },
    );
    apply(&mut workbook, insert_rows(2, 1));
    let bold_at = |workbook: &Workbook| -> Vec<String> {
        workbook
            .formats(S)
            .unwrap()
            .iter()
            .map(|f| {
                CellRef {
                    row: f.row,
                    col: f.col,
                }
                .to_a1()
            })
            .collect()
    };
    assert_eq!(
        bold_at(&workbook),
        ["A2", "B2", "A3", "B3", "A4", "B4", "D6"]
    );
    apply(&mut workbook, delete_columns(0, 0));
    assert_eq!(bold_at(&workbook), ["A2", "A3", "A4", "C6"]);
    apply(&mut workbook, delete_rows(0, 2));
    assert_eq!(bold_at(&workbook), ["A1", "C3"]);
}

#[test]
fn borders_move_with_their_cells() {
    let mut workbook = Workbook::new();
    apply(
        &mut workbook,
        Op::SetBorders {
            sheet: S.into(),
            range: range("B2:C3"),
            borders: BorderPatch {
                top: Change::Set(solid()),
                bottom: Change::Set(solid()),
                left: Change::Set(solid()),
                right: Change::Set(solid()),
                ..BorderPatch::default()
            },
        },
    );
    let lines = |workbook: &Workbook| {
        let lines = workbook.borders(S).unwrap();
        let h: Vec<_> = lines.horizontal.iter().map(|e| (e.row, e.col)).collect();
        let v: Vec<_> = lines.vertical.iter().map(|e| (e.row, e.col)).collect();
        (h, v)
    };
    apply(&mut workbook, insert_rows(0, 1));
    assert_eq!(
        lines(&workbook),
        (
            vec![(2, 1), (2, 2), (4, 1), (4, 2)],
            vec![(2, 1), (2, 3), (3, 1), (3, 3)]
        )
    );
    // Inserted inside the box, the sides stretch across the new row.
    apply(&mut workbook, insert_rows(3, 1));
    assert_eq!(
        lines(&workbook),
        (
            vec![(2, 1), (2, 2), (5, 1), (5, 2)],
            vec![(2, 1), (2, 3), (3, 1), (3, 3), (4, 1), (4, 3)]
        )
    );
    apply(&mut workbook, insert_columns(0, 1));
    assert_eq!(
        lines(&workbook),
        (
            vec![(2, 2), (2, 3), (5, 2), (5, 3)],
            vec![(2, 2), (2, 4), (3, 2), (3, 4), (4, 2), (4, 4)]
        )
    );
}

#[test]
fn deleting_rows_keeps_the_borders_around_them() {
    let mut workbook = Workbook::new();
    // A line under row 1 and one over row 4: deleting rows 2 and 3 joins the two edges.
    for (r, patch) in [
        (
            "A1",
            BorderPatch {
                bottom: Change::Set(solid()),
                ..BorderPatch::default()
            },
        ),
        (
            "B4",
            BorderPatch {
                top: Change::Set(solid()),
                ..BorderPatch::default()
            },
        ),
    ] {
        apply(
            &mut workbook,
            Op::SetBorders {
                sheet: S.into(),
                range: range(r),
                borders: patch,
            },
        );
    }
    apply(&mut workbook, delete_rows(1, 2));
    let horizontal: Vec<_> = workbook
        .borders(S)
        .unwrap()
        .horizontal
        .iter()
        .map(|e| (e.row, e.col))
        .collect();
    assert_eq!(horizontal, [(1, 0), (1, 1)]);
}

#[test]
fn sizes_and_hidden_rows_and_columns_move_with_them() {
    let mut workbook = Workbook::new();
    for op in [
        Op::SetRowHeight {
            sheet: S.into(),
            start: 2,
            end: 2,
            height: 50,
        },
        Op::HideRows {
            sheet: S.into(),
            start: 4,
            end: 4,
        },
        Op::SetColumnWidth {
            sheet: S.into(),
            start: 1,
            end: 1,
            width: 200,
        },
        Op::HideColumns {
            sheet: S.into(),
            start: 3,
            end: 3,
        },
    ] {
        apply(&mut workbook, op);
    }
    apply(&mut workbook, insert_rows(0, 2));
    apply(&mut workbook, delete_columns(0, 0));
    let layout = workbook.layout(S).unwrap();
    let rows: Vec<_> = layout
        .rows
        .iter()
        .map(|r| (r.row, r.height, r.hidden))
        .collect();
    assert_eq!(rows, [(4, Some(50), None), (6, None, Some(true))]);
    let columns: Vec<_> = layout
        .columns
        .iter()
        .map(|c| (c.col, c.width, c.hidden))
        .collect();
    assert_eq!(columns, [(0, Some(200), None), (2, None, Some(true))]);
    apply(&mut workbook, delete_rows(4, 4));
    let layout = workbook.layout(S).unwrap();
    assert_eq!(layout.rows.len(), 1);
    assert_eq!(layout.rows[0].row, 5);
}

#[test]
fn frozen_rows_and_columns_count_what_is_inserted_or_deleted_among_them() {
    let mut workbook = Workbook::new();
    apply(
        &mut workbook,
        Op::Freeze {
            sheet: S.into(),
            rows: 2,
            columns: 3,
        },
    );
    apply(&mut workbook, insert_rows(1, 2));
    apply(&mut workbook, insert_rows(4, 1)); // below the frozen rows
    apply(&mut workbook, delete_columns(2, 5));
    let layout = workbook.layout(S).unwrap();
    assert_eq!((layout.frozen_rows, layout.frozen_columns), (4, 2));
    apply(&mut workbook, delete_rows(0, 1));
    assert_eq!(workbook.layout(S).unwrap().frozen_rows, 2);
}

#[test]
fn a_structural_change_survives_the_file() {
    let mut workbook = Workbook::new();
    set(&mut workbook, S, "A1", "1");
    set(&mut workbook, S, "A2", "=A1*2");
    apply(
        &mut workbook,
        Op::Merge {
            sheet: S.into(),
            range: range("C2:D3"),
            how: MergeHow::All,
        },
    );
    apply(&mut workbook, insert_rows(0, 3));
    apply(&mut workbook, delete_columns(0, 0));
    let opened = usual_core::file::from_json(&usual_core::file::to_json(&workbook)).unwrap();
    assert_eq!(opened, workbook);
}

#[test]
fn refused_structural_changes_change_nothing() {
    let mut workbook = Workbook::new();
    set(&mut workbook, S, "A1", "=B5");
    let before = workbook.clone();
    let refused = [
        insert_rows(0, 0),
        insert_rows(MAX_ROWS, 1),
        insert_rows(0, MAX_ROWS),
        insert_columns(MAX_COLS, 1),
        insert_columns(0, MAX_COLS),
        delete_rows(5, 4),
        delete_rows(0, MAX_ROWS),
        delete_columns(MAX_COLS, MAX_COLS),
        Op::InsertRows {
            sheet: "nope".into(),
            at: 0,
            count: 1,
        },
        Op::DeleteCells {
            sheet: S.into(),
            range: Range {
                start_row: MAX_ROWS - 1,
                start_col: 0,
                end_row: MAX_ROWS,
                end_col: 0,
            },
            shift: DeleteShift::Up,
        },
        Op::InsertCells {
            sheet: S.into(),
            range: Range {
                start_row: 2,
                start_col: 0,
                end_row: 1,
                end_col: 0,
            },
            shift: InsertShift::Down,
        },
    ];
    for op in refused {
        assert!(workbook.apply(op.clone()).is_err(), "{op:?}");
        assert_eq!(workbook, before, "{op:?}");
    }
}

#[test]
fn inserting_cells_that_would_push_an_input_off_the_grid_is_refused() {
    let mut workbook = Workbook::new();
    apply(
        &mut workbook,
        Op::SetSheetSize {
            sheet: S.into(),
            rows: MAX_ROWS,
            columns: 26,
        },
    );
    set(&mut workbook, S, &format!("A{MAX_ROWS}"), "x");
    let before = workbook.clone();
    let op = Op::InsertCells {
        sheet: S.into(),
        range: range("A1"),
        shift: InsertShift::Down,
    };
    assert!(workbook.apply(op).is_err());
    assert_eq!(workbook, before);
}

// ─── Translating a formula ────────────────────────────────────────────────────────────────

#[test]
fn translating_moves_relative_references() {
    assert_eq!(translate_formula("=A1+B2", 1, 0), "=A2+B3");
    assert_eq!(translate_formula("=A1+B2", 0, 2), "=C1+D2");
    assert_eq!(translate_formula("=SUM(A1:B3)", 2, 1), "=SUM(B3:C5)");
    assert_eq!(translate_formula("=C3", -2, -2), "=A1");
    assert_eq!(translate_formula("=a1", 0, 0), "=a1");
}

#[test]
fn translating_keeps_fixed_parts() {
    assert_eq!(translate_formula("=$A$1+$A1+A$1", 3, 3), "=$A$1+$A4+D$1");
    assert_eq!(translate_formula("=SUM($A1:B$2)", 1, 1), "=SUM($A2:C$2)");
    assert_eq!(translate_formula("=SUM($B:C)", 5, 1), "=SUM($B:D)");
    assert_eq!(translate_formula("=SUM($2:3)", 1, 5), "=SUM($2:4)");
}

#[test]
fn translating_whole_rows_and_columns_moves_only_their_axis() {
    assert_eq!(translate_formula("=SUM(A:B)", 10, 1), "=SUM(B:C)");
    assert_eq!(translate_formula("=SUM(2:3)", 1, 10), "=SUM(3:4)");
    assert_eq!(translate_formula("=SUM(A2:A)", 1, 1), "=SUM(B3:B)");
}

#[test]
fn translating_off_the_sheet_gives_ref() {
    assert_eq!(translate_formula("=A1", -1, 0), "=#REF!");
    assert_eq!(translate_formula("=A1+B2", 0, -1), "=#REF!+A2");
    assert_eq!(translate_formula("=SUM(A1:B2)", -1, 0), "=SUM(#REF!)");
    assert_eq!(translate_formula("=Sheet2!A1*2", -1, 0), "=#REF!*2");
    assert_eq!(translate_formula(&format!("=A{MAX_ROWS}"), 1, 0), "=#REF!");
    assert_eq!(translate_formula("=XFD1", 0, 1), "=#REF!");
    // A fixed part never goes off.
    assert_eq!(translate_formula("=$A$1", -5, -5), "=$A$1");
}

#[test]
fn translating_keeps_sheets_text_and_functions() {
    assert_eq!(
        translate_formula("='My costs'!A1+Sheet2!B2:C3", 1, 1),
        "='My costs'!B2+Sheet2!C3:D4"
    );
    assert_eq!(
        translate_formula("=IF(A1>0,\"A1\",LOG10(B1))", 1, 0),
        "=IF(A2>0,\"A1\",LOG10(B2))"
    );
    assert_eq!(
        translate_formula("=TRUE+abc+#REF!", 1, 1),
        "=TRUE+abc+#REF!"
    );
}

#[test]
fn translating_leaves_other_inputs_as_they_are() {
    for text in ["A1", "42", "'=A1", "", "hello A1", "=\"unterminated A1"] {
        assert_eq!(translate_formula(text, 1, 1), text);
    }
}

#[test]
fn inserting_that_would_push_a_link_a_note_or_a_comment_off_the_sheet_is_refused() {
    let last = MAX_ROWS - 1;
    for op in [
        Op::SetLink {
            sheet: S.into(),
            row: last,
            col: 0,
            url: Some("example.com".into()),
            text: None,
        },
        Op::SetNote {
            sheet: S.into(),
            row: last,
            col: 0,
            text: Some("note".into()),
        },
        Op::AddComment {
            sheet: S.into(),
            anchor: usual_core::CommentAnchor::Cell { row: last, col: 0 },
            id: "c".into(),
            author: "Ana".into(),
            text: "comment".into(),
            at: 1.0,
            element: None,
        },
    ] {
        let mut workbook = Workbook::new();
        apply(&mut workbook, op);
        let before = workbook.clone();
        assert_eq!(
            workbook.apply(insert_rows(0, 1)).unwrap_err(),
            Error::CellsOffSheet
        );
        assert_eq!(workbook, before);
    }
}
