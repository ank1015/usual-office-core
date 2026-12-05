use usual_sheets::{CellRef, DefinedName, Error, InsertShift, MergeHow, Op, Range, Workbook, file};

fn at(row: u32, col: u32) -> CellRef {
    CellRef { row, col }
}

const SOURCE: Range = Range {
    start_row: 1,
    end_row: 2,
    start_col: 1,
    end_col: 1,
};

#[test]
fn moving_a_range_rewrites_local_and_cross_sheet_references_and_reverses_exactly() {
    // SHEETS-GRID-011
    let mut book = Workbook::new();
    book.apply(Op::AddSheet {
        id: "other".into(),
        name: "Other".into(),
    })
    .unwrap();
    for (sheet, row, col, input) in [
        ("sheet-1", 0, 0, "10"),
        ("sheet-1", 1, 1, "=A1+1"),
        ("sheet-1", 2, 1, "=$B$2+1"),
        ("sheet-1", 0, 3, "=SUM(B2:B3)"),
        ("other", 0, 0, "=Sheet1!$B$2"),
        ("sheet-1", 1, 4, "999"),
    ] {
        book.apply(Op::SetCell {
            sheet: sheet.into(),
            row,
            col,
            input: input.into(),
        })
        .unwrap();
    }
    book.apply(Op::SetDefinedName {
        definition: DefinedName {
            id: "sales".into(),
            name: "Sales".into(),
            sheet: "sheet-1".into(),
            refers_to: "=Sheet1!$B$2:$B$3".into(),
            scope: None,
            comment: None,
            anchor: None,
        },
    })
    .unwrap();
    let before = file::to_json(&book);
    let moved = book
        .apply_with_reverse(Op::MoveRange {
            sheet: "sheet-1".into(),
            source_sheet: "sheet-1".into(),
            sources: vec![SOURCE],
            at: at(1, 4),
            insert: None,
        })
        .unwrap();
    let local = book.cells("sheet-1").unwrap();
    let input = |row, col| {
        local
            .iter()
            .find(|c| c.row == row && c.col == col)
            .map(|c| c.input.as_str())
    };
    assert_eq!(input(1, 1), None);
    assert_eq!(input(1, 4), Some("=A1+1"));
    assert_eq!(input(2, 4), Some("=$E$2+1"));
    assert_eq!(input(0, 3), Some("=SUM(E2:E3)"));
    assert_eq!(book.cells("other").unwrap()[0].input, "=Sheet1!$E$2");
    assert_eq!(book.defined_names()[0].refers_to, "=Sheet1!$E$2:$E$3");
    let after = file::to_json(&book);
    let undone = book.apply_ops_with_reverse(moved.reverse).unwrap();
    assert_eq!(file::to_json(&book), before);
    book.apply_ops_with_reverse(undone.reverse).unwrap();
    assert_eq!(file::to_json(&book), after);
}

#[test]
fn inserting_a_moved_range_shifts_the_destination_and_keeps_both_references() {
    // SHEETS-GRID-011
    let mut book = Workbook::new();
    for (row, col, input) in [(1, 1, "2"), (1, 4, "7"), (0, 0, "=B2+E2")] {
        book.apply(Op::SetCell {
            sheet: "sheet-1".into(),
            row,
            col,
            input: input.into(),
        })
        .unwrap();
    }
    book.apply(Op::MoveRange {
        sheet: "sheet-1".into(),
        source_sheet: "sheet-1".into(),
        sources: vec![SOURCE],
        at: at(1, 4),
        insert: Some(InsertShift::Down),
    })
    .unwrap();
    let cells = book.cells("sheet-1").unwrap();
    assert_eq!(
        cells.iter().map(|c| c.input.as_str()).collect::<Vec<_>>(),
        ["=E2+E4", "2", "7"]
    );
}

#[test]
fn moving_overlapping_cells_reads_the_entire_source_before_overwriting() {
    // SHEETS-GRID-011
    let mut book = Workbook::new();
    for (row, input) in [(1, "2"), (2, "3"), (3, "4")] {
        book.apply(Op::SetCell {
            sheet: "sheet-1".into(),
            row,
            col: 1,
            input: input.into(),
        })
        .unwrap();
    }
    book.apply(Op::MoveRange {
        sheet: "sheet-1".into(),
        source_sheet: "sheet-1".into(),
        sources: vec![SOURCE],
        at: at(2, 1),
        insert: None,
    })
    .unwrap();
    let cells = book.cells("sheet-1").unwrap();
    assert_eq!(
        cells
            .iter()
            .map(|c| (c.row, c.input.as_str()))
            .collect::<Vec<_>>(),
        [(2, "2"), (3, "3")]
    );
}

#[test]
fn the_source_merge_moves_and_a_partial_destination_merge_refuses_atomically() {
    // SHEETS-GRID-011
    let mut book = Workbook::new();
    let merge = |range| Op::Merge {
        sheet: "sheet-1".into(),
        range,
        how: MergeHow::All,
    };
    book.apply(merge(SOURCE)).unwrap();
    let obstacle = Range {
        start_row: 0,
        end_row: 2,
        start_col: 4,
        end_col: 4,
    };
    book.apply(merge(obstacle)).unwrap();
    let before = file::to_json(&book);
    let transfer = |col| Op::MoveRange {
        sheet: "sheet-1".into(),
        source_sheet: "sheet-1".into(),
        sources: vec![SOURCE],
        at: at(1, col),
        insert: None,
    };
    assert!(matches!(book.apply(transfer(4)), Err(Error::InvalidMerge)));
    assert_eq!(file::to_json(&book), before);
    let moved = book.apply_with_reverse(transfer(6)).unwrap();
    let expected = Range {
        start_col: 6,
        end_col: 6,
        ..SOURCE
    };
    assert_eq!(book.merges("sheet-1").unwrap(), [obstacle, expected]);
    book.apply_ops_with_reverse(moved.reverse).unwrap();
    assert_eq!(file::to_json(&book), before);
}
