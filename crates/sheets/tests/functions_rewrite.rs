//! References inside the formulas the function library adds to (array literals, computed
//! references) under structural changes and copying.

mod common;

use common::*;
use usual_sheets::{Op, translate_formula};

#[test]
fn references_inside_array_literals_follow_structural_changes() {
    let mut workbook = book(&[
        ("A1", "1"),
        ("A2", "2"),
        ("B1", "3"),
        ("D1", "=SUM({A1, B1; 10, 20; A2:A2, $B$1})"),
    ]);
    assert_eq!(value(&workbook, "D1"), n(39.0));
    workbook
        .apply(Op::InsertRows {
            sheet: FIRST.into(),
            at: 1,
            count: 1,
        })
        .unwrap();
    let cell = workbook.cell(FIRST, 0, 3).unwrap().unwrap();
    assert_eq!(cell.input, "=SUM({A1, B1; 10, 20; A3:A3, $B$1})");
    assert_eq!(cell.value, n(39.0));
    workbook
        .apply(Op::DeleteColumns {
            sheet: FIRST.into(),
            start: 1,
            end: 1,
        })
        .unwrap();
    assert_eq!(
        workbook.cell(FIRST, 0, 2).unwrap().unwrap().input,
        "=SUM({A1, #REF!; 10, 20; A3:A3, #REF!})"
    );
}

#[test]
fn references_inside_array_literals_follow_a_copy() {
    assert_eq!(
        translate_formula("={A1, $B$2; C3:D4, 1}", 1, 1),
        "={B2, $B$2; D4:E5, 1}"
    );
    assert_eq!(
        translate_formula("=ERROR.TYPE(A1)+SUM({A1;A2})", 1, 0),
        "=ERROR.TYPE(A2)+SUM({A2;A3})"
    );
}

#[test]
fn a_spilled_array_moves_with_its_formula() {
    let mut workbook = book(&[("B2", "=SEQUENCE(2)"), ("D1", "=SUM(B2:B3)")]);
    assert_eq!(value(&workbook, "D1"), n(3.0));
    workbook
        .apply(Op::InsertRows {
            sheet: FIRST.into(),
            at: 0,
            count: 2,
        })
        .unwrap();
    assert_eq!(value(&workbook, "B4"), n(1.0));
    assert_eq!(value(&workbook, "B5"), n(2.0));
    assert_eq!(value(&workbook, "B3"), usual_sheets::Value::Empty);
    assert_eq!(value(&workbook, "D3"), n(3.0));
}

#[test]
fn clipboard_transpose_projects_relative_offsets_and_keeps_fixed_coordinates() {
    let from = usual_sheets::CellRef::new(5, 1).unwrap();
    let to = usual_sheets::CellRef::new(5, 5).unwrap();
    assert_eq!(
        usual_sheets::transpose_formula("=A6*2+$C$3+SUM(A5:A6)", from, to),
        "=F5*2+$C$3+SUM(E5:F5)"
    );
}

#[test]
fn clipboard_cut_crosses_sheets_and_undoes_anchors_and_formula_inputs_exactly() {
    use usual_sheets::{CellRef, file};

    let mut workbook = book(&[
        ("A1", "7"),
        ("B1", "=A1+D1"),
        ("D1", "3"),
        ("D2", "=$A$1+B1"),
        ("D3", "=SUM(A1:C1)"),
    ]);
    workbook
        .apply(Op::AddSheet {
            id: "other".into(),
            name: "Sam's Sheet".into(),
        })
        .unwrap();
    set_on(&mut workbook, "other", "A1", "=Sheet1!A1+Sheet1!B1");
    workbook
        .apply_ops_with_reverse(vec![
            Op::AddComment {
                sheet: FIRST.into(),
                row: 0,
                col: 0,
                id: "thread".into(),
                author: "Sam".into(),
                text: "Text".into(),
                at: 1.0,
            },
            Op::SetNote {
                sheet: FIRST.into(),
                row: 0,
                col: 1,
                text: Some("Note".into()),
            },
        ])
        .unwrap();
    let before = file::to_json(&workbook);
    let source = usual_sheets::parse_range("A1:B1").unwrap();
    let applied = workbook
        .apply_with_reverse(Op::MoveRange {
            source_sheet: FIRST.into(),
            sources: vec![source],
            sheet: "other".into(),
            at: CellRef { row: 3, col: 4 },
            insert: None,
        })
        .unwrap();
    assert_eq!(
        workbook.cell("other", 3, 5).unwrap().unwrap().input,
        "=E4+'Sheet1'!D1"
    );
    assert_eq!(
        workbook.cell("other", 0, 0).unwrap().unwrap().value,
        n(17.0)
    );
    assert_eq!(
        workbook.cell(FIRST, 1, 3).unwrap().unwrap().input,
        "='Sam''s Sheet'!$E$4+'Sam''s Sheet'!F4"
    );
    assert_eq!(
        workbook.cell(FIRST, 2, 3).unwrap().unwrap().input,
        "=SUM(A1:C1)"
    );
    assert!(workbook.comments(FIRST).unwrap().is_empty());
    assert_eq!(workbook.comments("other").unwrap()[0].id, "thread");
    assert_eq!(workbook.notes("other").unwrap()[0].col, 5);
    let after = file::to_json(&workbook);
    let redo = workbook
        .apply_ops_with_reverse(applied.reverse)
        .unwrap()
        .reverse;
    assert_eq!(file::to_json(&workbook), before);
    workbook.apply_ops_with_reverse(redo).unwrap();
    assert_eq!(file::to_json(&workbook), after);
}

#[test]
fn a_cut_packs_visible_bands_without_moving_a_partly_contained_reference() {
    // SHEETS-CLIP-001
    let mut workbook = book(&[
        ("A1", "1"),
        ("A2", "2"),
        ("A3", "3"),
        ("C1", "=A1+$A$3"),
        ("C2", "=SUM(A1:A3)"),
    ]);
    let before = usual_sheets::file::to_json(&workbook);
    let moved = workbook
        .apply_with_reverse(Op::MoveRange {
            source_sheet: FIRST.into(),
            sources: ["A1", "A3"]
                .map(|a| usual_sheets::parse_range(a).unwrap())
                .to_vec(),
            sheet: FIRST.into(),
            at: usual_sheets::CellRef { row: 0, col: 1 },
            insert: None,
        })
        .unwrap();
    assert_eq!(value(&workbook, "A2"), n(2.0));
    assert_eq!(value(&workbook, "B1"), n(1.0));
    assert_eq!(value(&workbook, "B2"), n(3.0));
    assert_eq!(
        workbook.cell(FIRST, 0, 2).unwrap().unwrap().input,
        "=B1+$B$2"
    );
    assert_eq!(
        workbook.cell(FIRST, 1, 2).unwrap().unwrap().input,
        "=SUM(A1:A3)"
    );
    workbook.apply_ops_with_reverse(moved.reverse).unwrap();
    assert_eq!(usual_sheets::file::to_json(&workbook), before);
}
