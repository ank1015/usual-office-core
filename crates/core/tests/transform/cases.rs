//! Each structural change, past the operations it moves: what each becomes.

use serde_json::json;
use usual_core::{Op, Workbook};

use super::{ONE, TWO, anchor, area, at, book, op, set};

/// A workbook of two sheets, `Sheet1` and `Data`, with the given inputs on the first.
fn sheets(inputs: &[(&str, &str)]) -> Workbook {
    let mut book = Workbook::new();
    book.apply(op(json!({ "type": "addSheet", "id": TWO, "name": "Data" })))
        .unwrap();
    for (address, input) in inputs {
        book.apply(set(ONE, address, input)).unwrap();
    }
    book
}

fn rows(sheet: &str, at: u32, count: u32) -> Op {
    op(json!({ "type": "insertRows", "sheet": sheet, "at": at, "count": count }))
}

fn delete_rows(sheet: &str, start: u32, end: u32) -> Op {
    op(json!({ "type": "deleteRows", "sheet": sheet, "start": start, "end": end }))
}

fn columns(sheet: &str, at: u32, count: u32) -> Op {
    op(json!({ "type": "insertColumns", "sheet": sheet, "at": at, "count": count }))
}

fn delete_columns(sheet: &str, start: u32, end: u32) -> Op {
    op(json!({ "type": "deleteColumns", "sheet": sheet, "start": start, "end": end }))
}

/// `op` moved past `past`, both made on `book`; both are checked to be taken by the engine,
/// and the moved operations after `past`.
fn moved(book: &Workbook, op: &Op, past: &Op) -> Vec<Op> {
    book.clone().apply(op.clone()).expect("the operation");
    let mut after = book.clone();
    after.apply(past.clone()).expect("the change");
    let ops = book.transform(op, past);
    for moved in &ops {
        after
            .apply(moved.clone())
            .unwrap_or_else(|e| panic!("{e}: {moved:?}"));
    }
    ops
}

/// Moved past `past`, `op` ends the workbook as applying it first, and `past` after, does.
fn as_if_first(book: &Workbook, op: &Op, past: &Op) {
    let mut first = book.clone();
    first.apply(op.clone()).unwrap();
    first.apply(past.clone()).unwrap();
    let mut after = book.clone();
    after.apply(past.clone()).unwrap();
    for moved in book.transform(op, past) {
        after.apply(moved).unwrap();
    }
    assert_eq!(
        super::contents(&after),
        super::contents(&first),
        "{op:?} past {past:?}"
    );
}

#[test]
fn a_cell_moves_with_rows_inserted_above_and_stays_with_rows_below() {
    let book = sheets(&[]);
    let edit = set(ONE, "C5", "x");
    assert_eq!(moved(&book, &edit, &rows(ONE, 2, 3)), [set(ONE, "C8", "x")]);
    assert_eq!(moved(&book, &edit, &rows(ONE, 5, 3)), vec![edit.clone()]);
    // The row it is on is pushed down: the insertion is before it.
    assert_eq!(moved(&book, &edit, &rows(ONE, 4, 1)), [set(ONE, "C6", "x")]);
    // Rows inserted on another sheet move nothing here.
    assert_eq!(moved(&book, &edit, &rows(TWO, 0, 3)), [edit]);
}

#[test]
fn a_cell_in_a_deleted_row_is_dropped() {
    let book = sheets(&[]);
    let edit = set(ONE, "C5", "x");
    assert_eq!(moved(&book, &edit, &delete_rows(ONE, 4, 6)), []);
    assert_eq!(
        moved(&book, &edit, &delete_rows(ONE, 0, 1)),
        [set(ONE, "C3", "x")]
    );
    assert_eq!(moved(&book, &edit, &delete_columns(ONE, 2, 2)), []);
    assert_eq!(
        moved(&book, &edit, &delete_columns(ONE, 0, 0)),
        [set(ONE, "B5", "x")]
    );
    assert_eq!(
        moved(&book, &edit, &columns(ONE, 1, 2)),
        [set(ONE, "E5", "x")]
    );
}

#[test]
fn a_formula_typed_at_the_same_time_still_reads_the_cells_it_named() {
    let book = sheets(&[]);
    let edit = set(ONE, "D1", "=SUM(A1:A10)+A5+$B$7");
    assert_eq!(
        moved(&book, &edit, &delete_rows(ONE, 2, 3)),
        [set(ONE, "D1", "=SUM(A1:A8)+A3+$B$5")]
    );
    assert_eq!(
        moved(&book, &edit, &rows(ONE, 0, 1)),
        [set(ONE, "D2", "=SUM(A2:A11)+A6+$B$8")]
    );
    // A cell it named is deleted: as the engine writes a reference to one.
    assert_eq!(
        moved(&book, &set(ONE, "D1", "=A3*2"), &delete_rows(ONE, 2, 2)),
        [set(ONE, "D1", "=#REF!*2")]
    );
    // On another sheet, a reference to the changed one moves; its own do not.
    assert_eq!(
        moved(&book, &set(TWO, "A1", "=Sheet1!A5+A5"), &rows(ONE, 0, 2)),
        [set(TWO, "A1", "=Sheet1!A7+A5")]
    );
    as_if_first(&book, &edit, &columns(ONE, 0, 1));
}

#[test]
fn cells_inserted_or_deleted_move_only_their_columns_or_rows() {
    let book = sheets(&[]);
    let down = op(
        json!({ "type": "insertCells", "sheet": ONE, "range": area("B2:C3"),
        "shift": "down" }),
    );
    assert_eq!(
        moved(&book, &set(ONE, "B5", "x"), &down),
        [set(ONE, "B7", "x")]
    );
    assert_eq!(
        moved(&book, &set(ONE, "D5", "x"), &down),
        [set(ONE, "D5", "x")]
    );
    let right = op(
        json!({ "type": "insertCells", "sheet": ONE, "range": area("B2:C3"),
        "shift": "right" }),
    );
    assert_eq!(
        moved(&book, &set(ONE, "D3", "x"), &right),
        [set(ONE, "F3", "x")]
    );
    assert_eq!(
        moved(&book, &set(ONE, "D4", "x"), &right),
        [set(ONE, "D4", "x")]
    );
    let up = op(
        json!({ "type": "deleteCells", "sheet": ONE, "range": area("B2:C3"),
        "shift": "up" }),
    );
    assert_eq!(moved(&book, &set(ONE, "B3", "x"), &up), []);
    assert_eq!(
        moved(&book, &set(ONE, "C9", "x"), &up),
        [set(ONE, "C7", "x")]
    );
    let left = op(
        json!({ "type": "deleteCells", "sheet": ONE, "range": area("B2:C3"),
        "shift": "left" }),
    );
    assert_eq!(
        moved(&book, &set(ONE, "E2", "x"), &left),
        [set(ONE, "C2", "x")]
    );
    for past in [down, right, up, left] {
        as_if_first(&book, &set(ONE, "H9", "=B4+C2+E3"), &past);
    }
}

#[test]
fn a_format_grows_shrinks_splits_and_goes_with_its_cells() {
    let book = sheets(&[]);
    let format = |range: &str| {
        op(
            json!({ "type": "setFormat", "sheet": ONE, "range": area(range),
            "format": { "bold": true } }),
        )
    };
    let bold = format("B2:C6");
    // Rows inserted among its cells are in it, as they are in a format already there.
    assert_eq!(moved(&book, &bold, &rows(ONE, 3, 2)), [format("B2:C8")]);
    assert_eq!(
        moved(&book, &bold, &delete_rows(ONE, 4, 9)),
        [format("B2:C4")]
    );
    assert_eq!(moved(&book, &bold, &delete_rows(ONE, 0, 9)), []);
    // Cells of some of its rows pushed right: it is in two pieces.
    let right = op(
        json!({ "type": "insertCells", "sheet": ONE, "range": area("A5:B9"),
        "shift": "right" }),
    );
    assert_eq!(
        moved(&book, &bold, &right),
        [format("B2:C4"), format("D5:E6")]
    );
    for past in [rows(ONE, 3, 2), delete_rows(ONE, 4, 9), right] {
        as_if_first(&book, &bold, &past);
    }
}

#[test]
fn borders_merges_and_cell_styles_follow_their_cells() {
    let book = sheets(&[("B2", "keep"), ("C3", "x")]);
    let pen = json!({ "style": "solid", "color": "#000000" });
    for edit in [
        json!({ "type": "setBorders", "sheet": ONE, "range": area("B2:C6"),
            "borders": { "top": pen, "innerHorizontal": pen } }),
        json!({ "type": "applyBorderPreset", "sheet": ONE, "range": area("B2:C6"),
            "preset": "outside", "pen": pen }),
        json!({ "type": "merge", "sheet": ONE, "range": area("B2:C6"), "how": "all" }),
        json!({ "type": "mergeAndCenter", "sheet": ONE, "range": area("B2:C6") }),
        json!({ "type": "applyCellStyle", "sheet": ONE, "range": area("B2:C6"),
            "style": { "type": "good" } }),
    ] {
        let edit = op(edit);
        let borders = matches!(edit, Op::SetBorders { .. } | Op::ApplyBorderPreset { .. });
        for past in [rows(ONE, 0, 2), rows(ONE, 3, 2), delete_rows(ONE, 0, 0)] {
            as_if_first(&book, &edit, &past);
        }
        // Deleted first, the bottom of a range is a border's: deleted after, the line between
        // the deleted rows and the next is the next row's. So a border is moved past a
        // deletion of its range's last rows only as the rest of the range.
        if !borders {
            as_if_first(&book, &edit, &delete_rows(ONE, 4, 9));
        }
    }
    let merge = op(
        json!({ "type": "merge", "sheet": ONE, "range": area("B2:C6"),
        "how": "all" }),
    );
    assert_eq!(
        moved(&book, &merge, &delete_columns(ONE, 2, 9)),
        [op(
            json!({ "type": "merge", "sheet": ONE, "range": area("B2:B6"), "how": "all" })
        )]
    );
}

#[test]
fn a_validation_rule_is_written_for_its_first_cell_after_the_change() {
    let book = sheets(&[]);
    let rule = op(
        json!({ "type": "setDataValidation", "sheet": ONE, "range": area("C3:C8"),
        "rule": { "criteria": { "type": "custom", "formula": "=C3>A$1" },
            "ignoreBlank": true } }),
    );
    for past in [
        rows(ONE, 0, 2),
        rows(ONE, 4, 1),
        delete_rows(ONE, 2, 3),
        delete_rows(ONE, 0, 0),
        delete_columns(ONE, 0, 0),
    ] {
        as_if_first(&book, &rule, &past);
    }
    let moved = moved(&book, &rule, &delete_rows(ONE, 2, 2));
    assert_eq!(
        moved,
        [op(
            json!({ "type": "setDataValidation", "sheet": ONE, "range": area("C3:C7"),
            "rule": { "criteria": { "type": "custom", "formula": "=C3>A$1" },
                "ignoreBlank": true } })
        )]
    );
}

#[test]
fn a_conditional_rule_keeps_its_cells_and_its_anchor() {
    let book = sheets(&[]);
    let rule = op(
        json!({ "type": "setConditionalRule", "sheet": ONE, "rule": { "id": "r",
        "ranges": [area("B2:B9"), area("D2:D3")], "anchor": at("B2"),
        "effect": { "type": "condition",
            "condition": { "type": "customFormula", "formula": "=B2>$A$1" },
            "format": { "bold": true } } } }),
    );
    for past in [
        rows(ONE, 0, 2),
        delete_rows(ONE, 1, 1),
        delete_columns(ONE, 1, 1),
        columns(ONE, 2, 1),
    ] {
        as_if_first(&book, &rule, &past);
    }
    // All of its cells deleted, so is the rule.
    assert_eq!(moved(&book, &rule, &delete_rows(ONE, 0, 20)), []);
}

#[test]
fn a_filter_and_its_columns_follow_the_columns() {
    let book = sheets(&[("A1", "Name"), ("B1", "Amount"), ("C1", "Kind")]);
    let mut filtered = book.clone();
    filtered
        .apply(op(
            json!({ "type": "setFilter", "sheet": ONE, "range": area("A1:C9") }),
        ))
        .unwrap();
    let criteria = op(
        json!({ "type": "setFilterCriteria", "sheet": ONE, "column": 2,
        "criteria": { "hiddenValues": ["x"] } }),
    );
    assert_eq!(
        moved(&filtered, &criteria, &columns(ONE, 1, 1)),
        [op(
            json!({ "type": "setFilterCriteria", "sheet": ONE, "column": 3,
            "criteria": { "hiddenValues": ["x"] } })
        )]
    );
    assert_eq!(moved(&filtered, &criteria, &delete_columns(ONE, 2, 2)), []);
    let sort = op(json!({ "type": "setFilterSort", "sheet": ONE,
        "sort": { "column": 2, "ascending": true } }));
    // Its column deleted, the filter has no sort.
    assert_eq!(
        moved(&filtered, &sort, &delete_columns(ONE, 2, 2)),
        [op(
            json!({ "type": "setFilterSort", "sheet": ONE, "sort": null })
        )]
    );
    let filter = op(json!({ "type": "setFilter", "sheet": ONE, "range": area("A1:C9") }));
    assert_eq!(
        moved(&book, &filter, &rows(ONE, 0, 1)),
        [op(
            json!({ "type": "setFilter", "sheet": ONE, "range": area("A2:C10") })
        )]
    );
    assert_eq!(
        moved(&book, &filter, &delete_rows(ONE, 0, 20)),
        [op(
            json!({ "type": "setFilter", "sheet": ONE, "range": null })
        )]
    );
    for past in [
        columns(ONE, 1, 1),
        delete_columns(ONE, 0, 0),
        rows(ONE, 3, 2),
    ] {
        as_if_first(&filtered, &criteria, &past);
        as_if_first(&book, &filter, &past);
    }
}

#[test]
fn a_table_its_columns_and_its_rows_follow_the_cells() {
    let mut book = sheets(&[("B2", "Item"), ("C2", "Price"), ("D2", "Kind")]);
    book.apply(op(
        json!({ "type": "addTable", "sheet": ONE, "id": "t", "range": area("B2:D9"),
        "name": "Sales", "hasHeader": true }),
    ))
    .unwrap();
    let add = op(
        json!({ "type": "addTable", "sheet": ONE, "id": "u", "range": area("F2:G4"),
        "name": "Other", "hasHeader": false }),
    );
    assert_eq!(
        moved(&book, &add, &columns(ONE, 0, 1)),
        [op(
            json!({ "type": "addTable", "sheet": ONE, "id": "u", "range": area("G2:H4"),
            "name": "Other", "hasHeader": false })
        )]
    );
    let column = op(json!({ "type": "setTableColumn", "table": "t", "column": 2,
        "name": "Type" }));
    assert_eq!(
        moved(&book, &column, &columns(ONE, 2, 1)),
        [op(
            json!({ "type": "setTableColumn", "table": "t", "column": 3, "name": "Type" })
        )]
    );
    assert_eq!(moved(&book, &column, &delete_columns(ONE, 3, 3)), []);
    let resize = op(json!({ "type": "resizeTable", "table": "t", "range": area("B2:E12") }));
    assert_eq!(
        moved(&book, &resize, &rows(ONE, 0, 1)),
        [op(
            json!({ "type": "resizeTable", "table": "t", "range": area("B3:E13") })
        )]
    );
    // Rows inserted among those deleted stay: the deletion is split around them.
    let delete = op(json!({ "type": "deleteTableRows", "table": "t", "start": 3, "end": 6 }));
    assert_eq!(
        moved(&book, &delete, &rows(ONE, 5, 2)),
        [
            op(json!({ "type": "deleteTableRows", "table": "t", "start": 7, "end": 8 })),
            op(json!({ "type": "deleteTableRows", "table": "t", "start": 3, "end": 4 })),
        ]
    );
    for past in [
        rows(ONE, 0, 1),
        columns(ONE, 2, 1),
        delete_columns(ONE, 3, 3),
    ] {
        as_if_first(&book, &column, &past);
        as_if_first(&book, &resize, &past);
    }
    // A table removed: its rows deleted are its cells deleted, and its name goes.
    let remove = op(json!({ "type": "removeTable", "table": "t" }));
    assert_eq!(
        moved(&book, &delete, &remove),
        [op(
            json!({ "type": "deleteCells", "sheet": ONE, "range": area("B4:D7"),
            "shift": "up" })
        )]
    );
    assert_eq!(moved(&book, &column, &remove), [set(ONE, "D2", "Type")]);
    let style = op(json!({ "type": "setTableStyle", "table": "t", "style": {} }));
    assert_eq!(moved(&book, &style, &remove), []);
    for past in [remove, delete_rows(ONE, 1, 20)] {
        assert_eq!(moved(&book, &style, &past), []);
    }
}

#[test]
fn a_chart_moves_with_its_cell_and_its_data() {
    let book = book();
    let chart = |at: &str| {
        op(
            json!({ "type": "moveChart", "chart": "c1", "anchor": anchor(at), "width": 300,
            "height": 200 }),
        )
    };
    assert_eq!(
        moved(&book, &chart("D12"), &rows(ONE, 0, 2)),
        [chart("D14")]
    );
    // Its cell deleted, it goes to the first one after: it is never dropped for its place.
    assert_eq!(
        moved(&book, &chart("D12"), &delete_rows(ONE, 10, 12)),
        [chart("D11")]
    );
    assert_eq!(
        moved(
            &book,
            &chart("D12"),
            &op(json!({ "type": "removeChart", "chart": "c1" }))
        ),
        []
    );
    let spec = serde_json::to_value(&book.charts(ONE).unwrap()[0].spec).unwrap();
    let add = op(
        json!({ "type": "addChart", "sheet": ONE, "id": "c2", "spec": spec,
        "anchor": anchor("C10"), "width": 200, "height": 100 }),
    );
    for past in [
        rows(TWO, 0, 1),
        delete_rows(TWO, 2, 3),
        delete_columns(TWO, 1, 1),
        rows(ONE, 0, 3),
        op(json!({ "type": "removeSheet", "sheet": TWO })),
    ] {
        as_if_first(&book, &add, &past);
        as_if_first(&book, &chart("D12"), &past);
    }
}

#[test]
fn a_comment_goes_with_its_cell_and_its_thread() {
    let book = book();
    let add = op(
        json!({ "type": "addComment", "sheet": ONE, "row": 6, "col": 2, "id": "c",
        "author": "Sam", "text": "New", "at": 2 }),
    );
    assert_eq!(
        moved(&book, &add, &rows(ONE, 0, 1)),
        [op(
            json!({ "type": "addComment", "sheet": ONE, "row": 7, "col": 2, "id": "c",
            "author": "Sam", "text": "New", "at": 2 })
        )]
    );
    let reply = op(json!({ "type": "replyComment", "thread": "th1", "id": "r9",
        "author": "Sam", "text": "Again", "at": 3 }));
    // The thread is on B3: deleted with its row, or deleted.
    assert_eq!(moved(&book, &reply, &delete_rows(ONE, 2, 2)), []);
    assert_eq!(
        moved(
            &book,
            &reply,
            &op(json!({ "type": "deleteComment", "id": "th1" }))
        ),
        []
    );
    assert_eq!(moved(&book, &reply, &rows(ONE, 0, 1)), vec![reply.clone()]);
    // A reply's edit goes with the reply, and with its thread.
    let edit = op(json!({ "type": "editComment", "id": "r1", "text": "Edited", "at": 4 }));
    assert_eq!(
        moved(
            &book,
            &edit,
            &op(json!({ "type": "deleteComment", "id": "r1" }))
        ),
        []
    );
    assert_eq!(
        moved(
            &book,
            &edit,
            &op(json!({ "type": "deleteComment", "id": "th1" }))
        ),
        []
    );
    let edit_thread = op(json!({ "type": "editComment", "id": "th1", "text": "E", "at": 4 }));
    assert_eq!(
        moved(
            &book,
            &edit_thread,
            &op(json!({ "type": "deleteComment", "id": "r1" }))
        ),
        [edit_thread]
    );
}

#[test]
fn a_pivot_table_follows_its_place_and_its_source() {
    let book = book();
    let pivot = serde_json::to_value(&book.pivot_tables(ONE).unwrap()[0]).unwrap();
    let set = op(json!({ "type": "setPivotTable", "sheet": ONE, "pivot": pivot }));
    for past in [
        rows(ONE, 0, 1),
        columns(ONE, 0, 1),
        columns(TWO, 1, 1),
        columns(TWO, 0, 1),
        delete_rows(TWO, 2, 3),
        delete_columns(TWO, 1, 1),
    ] {
        as_if_first(&book, &set, &past);
    }
    let Op::SetPivotTable { pivot, .. } = &moved(&book, &set, &columns(TWO, 0, 1))[0] else {
        unreachable!()
    };
    // Its source moved right a column; its fields are still the source's columns.
    assert_eq!(pivot.rows, [0]);
    assert_eq!(pivot.measures[0].field, 1);
    assert_eq!(
        serde_json::to_value(&pivot.source).unwrap()["range"],
        area("B1:C6")
    );
}

#[test]
fn a_defined_name_reads_the_same_cells() {
    let book = sheets(&[]);
    let name = op(
        json!({ "type": "setDefinedName", "definition": { "id": "n", "name": "Here",
        "sheet": ONE, "refersTo": "=$B$2:$C$9+Data!A1", "anchor": at("D4") } }),
    );
    assert_eq!(
        moved(&book, &name, &rows(ONE, 0, 1)),
        [op(
            json!({ "type": "setDefinedName", "definition": { "id": "n", "name": "Here",
            "sheet": ONE, "refersTo": "=$B$3:$C$10+Data!A1", "anchor": at("D5") } })
        )]
    );
    // A name of the sheet removed goes with it; one only reading it keeps `#REF!`.
    let remove = op(json!({ "type": "removeSheet", "sheet": TWO }));
    assert_eq!(
        moved(&book, &name, &remove),
        [op(
            json!({ "type": "setDefinedName", "definition": { "id": "n", "name": "Here",
            "sheet": ONE, "refersTo": "=$B$2:$C$9+#REF!", "anchor": at("D4") } })
        )]
    );
    let scoped = op(json!({ "type": "setDefinedName", "definition": { "id": "m",
        "name": "Mine", "sheet": TWO, "scope": TWO, "refersTo": "=A1" } }));
    assert_eq!(moved(&book, &scoped, &remove), []);
    for past in [
        rows(ONE, 0, 1),
        delete_rows(ONE, 3, 3),
        delete_columns(ONE, 2, 2),
        remove,
        op(json!({ "type": "renameSheet", "sheet": TWO, "name": "Figures" })),
    ] {
        as_if_first(&book, &name, &past);
    }
}

#[test]
fn print_areas_page_breaks_and_titles_follow_their_lines() {
    let book = sheets(&[]);
    let areas = op(json!({ "type": "setPrintAreas", "sheet": ONE,
        "areas": [area("A1:D9"), area("F3:G4")] }));
    // All of them deleted, the sheet has none.
    assert_eq!(
        moved(&book, &areas, &delete_rows(ONE, 0, 20)),
        [op(
            json!({ "type": "setPrintAreas", "sheet": ONE, "areas": [] })
        )]
    );
    let page_break = op(json!({ "type": "setPageBreak", "sheet": ONE, "row": 6,
        "enabled": true }));
    assert_eq!(moved(&book, &page_break, &delete_rows(ONE, 6, 6)), []);
    let titles = op(json!({ "type": "setPrintTitles", "sheet": ONE,
        "rows": { "start": 0, "end": 1 } }));
    for past in [
        rows(ONE, 0, 2),
        rows(ONE, 1, 1),
        delete_rows(ONE, 3, 4),
        columns(ONE, 2, 1),
    ] {
        as_if_first(&book, &areas, &past);
        as_if_first(&book, &page_break, &past);
        as_if_first(&book, &titles, &past);
    }
}

#[test]
fn frozen_rows_count_those_inserted_among_them() {
    let book = sheets(&[]);
    let freeze = |rows: u32, columns: u32| {
        op(json!({ "type": "freeze", "sheet": ONE, "rows": rows, "columns": columns }))
    };
    assert_eq!(
        moved(&book, &freeze(3, 2), &rows(ONE, 1, 2)),
        [freeze(5, 2)]
    );
    assert_eq!(
        moved(&book, &freeze(3, 2), &rows(ONE, 3, 2)),
        [freeze(3, 2)]
    );
    assert_eq!(
        moved(&book, &freeze(3, 2), &delete_rows(ONE, 2, 6)),
        [freeze(2, 2)]
    );
    assert_eq!(
        moved(&book, &freeze(3, 2), &delete_columns(ONE, 0, 0)),
        [freeze(3, 1)]
    );
}

#[test]
fn outline_groups_grow_and_go_with_their_lines() {
    let mut book = sheets(&[]);
    book.apply(op(
        json!({ "type": "addOutlineGroup", "sheet": ONE, "group": { "id": "g",
        "axis": "rows", "start": 3, "end": 5, "collapsed": false } }),
    ))
    .unwrap();
    let group = op(
        json!({ "type": "groupLines", "sheet": ONE, "axis": "rows", "start": 10,
        "end": 12, "id": "h" }),
    );
    assert_eq!(
        moved(&book, &group, &rows(ONE, 11, 2)),
        [op(
            json!({ "type": "groupLines", "sheet": ONE, "axis": "rows", "start": 10,
            "end": 14, "id": "h" })
        )]
    );
    let collapse = op(
        json!({ "type": "setOutlineCollapsed", "sheet": ONE, "id": "g",
        "collapsed": true }),
    );
    assert_eq!(moved(&book, &collapse, &delete_rows(ONE, 2, 7)), []);
    assert_eq!(
        moved(&book, &collapse, &delete_rows(ONE, 4, 7)),
        vec![collapse.clone()]
    );
    for past in [rows(ONE, 0, 1), rows(ONE, 11, 2), delete_rows(ONE, 11, 11)] {
        as_if_first(&book, &group, &past);
        as_if_first(&book, &collapse, &past);
    }
}

#[test]
fn hidden_rows_and_sizes_are_not_given_to_rows_inserted_among_them() {
    let book = sheets(&[]);
    let hide = |start: u32, end: u32| {
        op(json!({ "type": "hideRows", "sheet": ONE, "start": start, "end": end }))
    };
    assert_eq!(
        moved(&book, &hide(3, 5), &rows(ONE, 4, 2)),
        [hide(3, 3), hide(6, 7)]
    );
    assert_eq!(moved(&book, &hide(3, 5), &rows(ONE, 3, 2)), [hide(5, 7)]);
    assert_eq!(
        moved(&book, &hide(3, 5), &delete_rows(ONE, 4, 9)),
        [hide(3, 3)]
    );
    assert_eq!(moved(&book, &hide(3, 5), &delete_rows(ONE, 0, 9)), []);
    let width = op(
        json!({ "type": "setColumnWidth", "sheet": ONE, "start": 1, "end": 4,
        "width": 30 }),
    );
    for past in [
        rows(ONE, 4, 2),
        columns(ONE, 2, 3),
        delete_columns(ONE, 0, 1),
    ] {
        as_if_first(&book, &hide(3, 5), &past);
        as_if_first(&book, &width, &past);
    }
}

#[test]
fn pasted_cells_land_where_they_were_meant_to_with_their_formulas() {
    let book = sheets(&[
        ("A1", "1"),
        ("A2", "2"),
        ("B1", "=A1*2"),
        ("B2", "=A2+$A$1"),
    ]);
    let source = serde_json::to_value(
        book.copy_range(ONE, serde_json::from_value(area("A1:B2")).unwrap())
            .unwrap(),
    )
    .unwrap();
    let paste = op(json!({ "type": "pasteRange", "sheet": ONE, "at": at("D5"),
        "source": source, "mode": "formulas" }));
    let insert = op(
        json!({ "type": "insertCopiedCells", "sheet": ONE, "at": at("D5"),
        "source": source, "shift": "down" }),
    );
    for past in [
        rows(ONE, 0, 2),
        rows(ONE, 5, 1),
        delete_rows(ONE, 5, 5),
        delete_rows(ONE, 0, 0),
        columns(ONE, 4, 1),
        delete_columns(ONE, 0, 0),
    ] {
        as_if_first(&book, &paste, &past);
    }
    for past in [rows(ONE, 0, 2), columns(ONE, 0, 1), delete_rows(ONE, 0, 0)] {
        as_if_first(&book, &insert, &past);
    }
}

#[test]
fn ops_on_a_removed_sheet_are_dropped_and_its_renaming_rewrites_formulas() {
    let book = sheets(&[]);
    let remove = op(json!({ "type": "removeSheet", "sheet": TWO }));
    assert_eq!(moved(&book, &set(TWO, "A1", "x"), &remove), []);
    // A cell's formula keeps the name: it reads `#REF!`, as the engine keeps it.
    let reading = set(ONE, "A1", "=Data!A1");
    assert_eq!(moved(&book, &reading, &remove), vec![reading.clone()]);
    let rename = op(json!({ "type": "renameSheet", "sheet": TWO, "name": "My Figures" }));
    assert_eq!(
        moved(&book, &reading, &rename),
        [set(ONE, "A1", "='My Figures'!A1")]
    );
    // Moving or renaming a sheet changes nothing an operation names by ID.
    let edit = set(TWO, "B2", "y");
    assert_eq!(moved(&book, &edit, &rename), vec![edit.clone()]);
    let move_sheet = op(json!({ "type": "moveSheet", "sheet": TWO, "to": 0 }));
    assert_eq!(moved(&book, &edit, &move_sheet), [edit]);
    // A sheet's place is kept among the sheets that are left.
    let mut three = book.clone();
    three
        .apply(op(
            json!({ "type": "addSheet", "id": "sheet-3", "name": "Three" }),
        ))
        .unwrap();
    let last = op(json!({ "type": "moveSheet", "sheet": ONE, "to": 2 }));
    assert_eq!(
        moved(
            &three,
            &last,
            &op(json!({ "type": "removeSheet", "sheet": "sheet-3" }))
        ),
        [op(json!({ "type": "moveSheet", "sheet": ONE, "to": 1 }))]
    );
}

#[test]
fn an_object_removed_takes_the_operations_on_it_with_it() {
    let book = book();
    for (op_on, removal) in [
        (
            json!({ "type": "moveDrawing", "sheet": ONE, "id": "d1",
                "placement": { "type": "overCells", "anchor": anchor("D12"),
                    "width": 60, "height": 60 } }),
            json!({ "type": "removeDrawing", "sheet": ONE, "id": "d1" }),
        ),
        (
            json!({ "type": "setComponentFallback", "sheet": ONE, "id": "k1",
                "fallback": { "altText": "KPI" } }),
            json!({ "type": "removeComponent", "sheet": ONE, "id": "k1" }),
        ),
        (
            json!({ "type": "moveConditionalRule", "sheet": ONE, "id": "cr1", "to": 0 }),
            json!({ "type": "removeConditionalRule", "sheet": ONE, "id": "cr1" }),
        ),
        (
            json!({ "type": "setOutlineCollapsed", "sheet": ONE, "id": "g1",
                "collapsed": true }),
            json!({ "type": "removeOutlineGroup", "sheet": ONE, "id": "g1" }),
        ),
        (
            json!({ "type": "removeSlicer", "sheet": ONE, "id": "s1" }),
            json!({ "type": "removeSlicer", "sheet": ONE, "id": "s1" }),
        ),
        (
            json!({ "type": "removeDefinedName", "id": "n1" }),
            json!({ "type": "removeDefinedName", "id": "n1" }),
        ),
        (
            json!({ "type": "updateChart", "chart": "c1",
                "spec": serde_json::to_value(&book.charts(ONE).unwrap()[0].spec).unwrap() }),
            json!({ "type": "removeChart", "chart": "c1" }),
        ),
    ] {
        assert_eq!(
            moved(&book, &op(op_on.clone()), &op(removal)),
            [],
            "{op_on}"
        );
    }
    // Setting one replaces it whole: the later wins, and puts it back.
    let drawing = serde_json::to_value(&book.drawings(ONE).unwrap()[0]).unwrap();
    let set_drawing = op(json!({ "type": "setDrawing", "sheet": ONE, "drawing": drawing }));
    assert_eq!(
        moved(
            &book,
            &set_drawing,
            &op(json!({ "type": "removeDrawing", "sheet": ONE,
            "id": "d1" }))
        ),
        [set_drawing]
    );
}

#[test]
fn operations_that_move_nothing_pass_each_other_unchanged() {
    let book = book();
    let edit = set(ONE, "C5", "x");
    for past in [
        set(ONE, "C5", "y"),
        op(
            json!({ "type": "setFormat", "sheet": ONE, "range": area("A1:Z99"),
            "format": { "bold": true } }),
        ),
        op(
            json!({ "type": "sortRange", "sheet": ONE, "range": area("A1:D9"),
            "keys": [{ "column": 0, "ascending": false }], "hasHeader": false }),
        ),
        op(json!({ "type": "moveSheet", "sheet": ONE, "to": 1 })),
        op(json!({ "type": "hideRows", "sheet": ONE, "start": 0, "end": 9 })),
    ] {
        assert_eq!(book.transform(&edit, &past), vec![edit.clone()], "{past:?}");
    }
}

#[test]
fn of_two_insertions_at_one_place_the_later_in_the_order_goes_after() {
    let book = sheets(&[("A3", "below")]);
    let mine = rows(ONE, 2, 2);
    let theirs = rows(ONE, 2, 1);
    // Theirs is first in the order: mine goes below the row they inserted.
    assert_eq!(moved(&book, &mine, &theirs), [rows(ONE, 3, 2)]);
    // Mine is first, though theirs is applied first here: mine stays above theirs.
    assert_eq!(
        book.transform_ordered(&mine, &theirs, false),
        [rows(ONE, 2, 2)]
    );
    // Either way, both copies end the same.
    let mut a = book.clone();
    a.apply(theirs.clone()).unwrap();
    for op in book.transform(&mine, &theirs) {
        a.apply(op).unwrap();
    }
    a.apply(set(ONE, "A3", "theirs")).unwrap();
    let mut b = book.clone();
    b.apply(mine.clone()).unwrap();
    for op in book.transform_ordered(&theirs, &mine, false) {
        b.apply(op).unwrap();
    }
    b.apply(set(ONE, "A3", "theirs")).unwrap();
    assert_eq!(super::contents(&a), super::contents(&b));
    assert_eq!(
        book.transform_ordered(&theirs, &mine, false),
        [rows(ONE, 2, 1)]
    );
    // Cells too, and columns.
    let cells = |range: &str| {
        op(
            json!({ "type": "insertCells", "sheet": ONE, "range": area(range),
            "shift": "down" }),
        )
    };
    assert_eq!(
        moved(&book, &cells("B3:C4"), &cells("B3:C3")),
        [cells("B4:C5")]
    );
    assert_eq!(
        moved(&book, &columns(ONE, 1, 1), &columns(ONE, 1, 3)),
        [columns(ONE, 4, 1)]
    );
}

#[test]
fn an_insertion_and_a_deletion_at_the_same_place() {
    let book = sheets(&[]);
    // Inserted among rows deleted first: where they were.
    assert_eq!(
        moved(&book, &rows(ONE, 4, 2), &delete_rows(ONE, 3, 5)),
        [rows(ONE, 3, 2)]
    );
    assert_eq!(
        moved(&book, &rows(ONE, 9, 2), &delete_rows(ONE, 3, 5)),
        [rows(ONE, 6, 2)]
    );
    // Deleting rows among which others were inserted first: those stay.
    assert_eq!(
        moved(&book, &delete_rows(ONE, 3, 5), &rows(ONE, 4, 2)),
        [delete_rows(ONE, 6, 7), delete_rows(ONE, 3, 3)]
    );
    assert_eq!(
        moved(&book, &delete_rows(ONE, 3, 5), &rows(ONE, 3, 2)),
        [delete_rows(ONE, 5, 7)]
    );
    // Two deletions: what the first left of the second's.
    assert_eq!(
        moved(&book, &delete_rows(ONE, 3, 5), &delete_rows(ONE, 4, 8)),
        [delete_rows(ONE, 3, 3)]
    );
    assert_eq!(
        moved(&book, &delete_rows(ONE, 4, 5), &delete_rows(ONE, 3, 8)),
        []
    );
    assert_eq!(
        moved(
            &book,
            &delete_columns(ONE, 0, 3),
            &delete_columns(ONE, 2, 5)
        ),
        [delete_columns(ONE, 0, 1)]
    );
    // Whole lines on the two axes pass each other: both orders end the same.
    let pairs = [
        (rows(ONE, 2, 2), delete_rows(ONE, 1, 3)),
        (delete_rows(ONE, 1, 3), rows(ONE, 2, 2)),
        (delete_rows(ONE, 1, 3), delete_rows(ONE, 2, 6)),
        (rows(ONE, 2, 2), columns(ONE, 1, 1)),
        (delete_columns(ONE, 0, 2), delete_rows(ONE, 1, 1)),
    ];
    let book = sheets(&[
        ("A1", "1"),
        ("B2", "=A1+C3"),
        ("C3", "3"),
        ("D4", "=SUM(A1:C3)"),
    ]);
    for (first, second) in pairs {
        let mut a = book.clone();
        a.apply(first.clone()).unwrap();
        for op in book.transform(&second, &first) {
            a.apply(op).unwrap();
        }
        let mut b = book.clone();
        b.apply(second.clone()).unwrap();
        for op in book.transform_ordered(&first, &second, false) {
            b.apply(op).unwrap();
        }
        assert_eq!(
            super::contents(&a),
            super::contents(&b),
            "{first:?} then {second:?}"
        );
    }
}

/// What undoes `change` on `book`, which it applies: one restore.
fn undo(book: &mut Workbook, change: Op) -> Op {
    let reverse = book.apply_with_reverse(change).unwrap().reverse;
    let [restore @ Op::Restore(_)] = <[Op; 1]>::try_from(reverse).unwrap() else {
        panic!("undone by one restore");
    };
    restore
}

#[test]
fn an_undo_puts_back_what_it_kept_where_it_is_now() {
    let mut book = sheets(&[("C4", "1"), ("A9", "=SUM(C3:C5)")]);
    let bold = op(
        json!({ "type": "setFormat", "sheet": ONE, "range": area("C3:D5"),
        "format": { "bold": true } }),
    );
    let typed = set(ONE, "C4", "=A1+Data!A1");
    let formats = undo(&mut book, bold);
    let typing = undo(&mut book, typed);
    let lines = undo(
        &mut book,
        op(json!({ "type": "setRowHeight", "sheet": ONE, "start": 3, "end": 4, "height": 40 })),
    );
    for past in [
        rows(ONE, 0, 2),
        rows(ONE, 3, 1),
        delete_rows(ONE, 0, 1),
        columns(ONE, 0, 1),
        delete_columns(ONE, 3, 3),
        op(json!({ "type": "insertCells", "sheet": ONE, "range": area("C1:C2"), "shift": "down" })),
        op(json!({ "type": "renameSheet", "sheet": TWO, "name": "Figures" })),
    ] {
        for restore in [&formats, &typing, &lines] {
            moved(&book, restore, &past);
            as_if_first(&book, restore, &past);
        }
    }
    // Two rows inserted above: the bold to take out is where those cells are now.
    let [Op::Restore(moved)] = &moved(&book, &formats, &rows(ONE, 0, 2))[..] else {
        panic!("one restore");
    };
    let removed = &moved.sheets[0].parts.formats.as_ref().unwrap().removed;
    assert_eq!(removed, &[serde_json::from_value(area("C5:D7")).unwrap()]);
}

#[test]
fn an_undo_of_what_is_gone_is_dropped() {
    let mut book = sheets(&[("C4", "1")]);
    let typing = undo(&mut book, set(ONE, "C4", "2"));
    assert_eq!(moved(&book, &typing, &delete_rows(ONE, 3, 3)), []);
    let added = undo(
        &mut book,
        op(json!({ "type": "addSheet", "id": "sheet-3", "name": "More" })),
    );
    // Undoing a sheet added, past that sheet removed: there is nothing left to take out.
    let gone = op(json!({ "type": "removeSheet", "sheet": "sheet-3" }));
    assert_eq!(moved(&book, &added, &gone), []);
    // Past a workbook replaced, what it put back is of the workbook that was.
    let version = op(json!({ "type": "replaceWorkbook",
        "file": usual_core::file::to_json(&sheets(&[])) }));
    assert_eq!(book.transform(&typing, &version), []);
    // A workbook replaced names no place: it is moved past anything unchanged.
    assert_eq!(
        moved(&book, &version, &rows(ONE, 0, 2)),
        std::slice::from_ref(&version)
    );
    assert_eq!(moved(&book, &version, &typing), [version]);
}

#[test]
fn an_undo_the_change_cannot_follow_is_left_as_it_is() {
    let mut book = sheets(&[]);
    // Undoing an unmerge puts the merge back; cells inserted in one of its columns would cut
    // it, so applied first it would refuse them.
    book.apply(op(
        json!({ "type": "merge", "sheet": ONE, "range": area("C3:D4"), "how": "all" }),
    ))
    .unwrap();
    let merge = undo(
        &mut book,
        op(json!({ "type": "unmerge", "sheet": ONE, "range": area("C3:D4") })),
    );
    let cut = op(
        json!({ "type": "insertCells", "sheet": ONE, "range": area("C4"),
        "shift": "down" }),
    );
    assert_eq!(book.transform(&merge, &cut), [merge]);
}

/// A restore of `book` that takes away the second sheet, its table and its chart, as undoing
/// adding them would.
fn taking_away(book: &Workbook) -> Op {
    assert!(book.sheets().iter().any(|s| s.id == TWO));
    op(
        json!({ "type": "restore", "drop": [TWO], "sheets": [{ "sheet": ONE, "parts": {
        "tables": { "order": [], "items": [] }, "charts": { "order": [], "items": [] } } }] }),
    )
}

#[test]
fn what_an_undo_or_a_version_takes_away_takes_the_operations_on_it() {
    let book = book();
    let undo = taking_away(&book);
    let mut without = book.clone();
    without
        .apply(op(json!({ "type": "removeSheet", "sheet": TWO })))
        .unwrap();
    let version = op(json!({ "type": "replaceWorkbook",
        "file": usual_core::file::to_json(&without) }));
    for past in [&undo, &version] {
        assert_eq!(moved(&book, &set(TWO, "A1", "x"), past), []);
        assert_eq!(
            moved(&book, &set(ONE, "A1", "x"), past),
            [set(ONE, "A1", "x")]
        );
        let chart = op(json!({ "type": "removeChart", "chart": "c1" }));
        let renamed = op(json!({ "type": "renameTable", "table": "t1", "name": "Prices" }));
        let expected: &[Op] = if past == &undo {
            &[]
        } else {
            std::slice::from_ref(&chart)
        };
        assert_eq!(moved(&book, &chart, past), expected);
        let expected: &[Op] = if past == &undo {
            &[]
        } else {
            std::slice::from_ref(&renamed)
        };
        assert_eq!(moved(&book, &renamed, past), expected);
    }
    // Every operation of every kind moved past the undo is one the engine takes.
    let mut after = book.clone();
    after.apply(undo.clone()).unwrap();
    for sample in super::samples(&book) {
        for moved in book.transform(&sample, &undo) {
            after
                .clone()
                .apply(moved.clone())
                .unwrap_or_else(|e| panic!("{e}: {sample:?}"));
        }
    }
    // Past the version, those on the sheet it does not have are dropped. (What else it does
    // not have, it would take reading all of it to know: the engine refuses those.)
    for sample in super::samples(&book) {
        if serde_json::to_value(&sample).unwrap()["sheet"] == TWO {
            assert_eq!(book.transform(&sample, &version), [], "{sample:?}");
        }
    }
}
