//! What a change did, said as a file's history lists it: cells from what to what, everything
//! else in Excel's words, bounded whatever the change.

use serde_json::{Value as Json, json};
use usual_core::{
    Author, CellChange, CellShown, Clock, ENGINE_VERSION, Envelope, Op, Range, Summary,
    SummaryItem, Touched, Workbook, file,
    history::{MAX_CELLS, MAX_TEXT},
};

const S: &str = "sheet-1";

fn op(value: Json) -> Op {
    let shown = value.to_string();
    serde_json::from_value(value).unwrap_or_else(|e| panic!("not an op: {shown}: {e}"))
}

fn r(start_row: u32, start_col: u32, end_row: u32, end_col: u32) -> Json {
    json!({"startRow": start_row, "startCol": start_col, "endRow": end_row, "endCol": end_col})
}

fn range(start_row: u32, start_col: u32, end_row: u32, end_col: u32) -> Range {
    Range {
        start_row,
        start_col,
        end_row,
        end_col,
    }
}

fn set(row: u32, col: u32, input: &str) -> Op {
    op(json!({"type": "setCell", "sheet": S, "row": row, "col": col, "input": input}))
}

fn envelope(ops: Vec<Op>) -> Envelope {
    Envelope {
        id: "change".into(),
        device: "device".into(),
        count: 0,
        time: Clock {
            unix_ms: 1_800_000_000_000.0,
            utc_offset_minutes: 0.0,
        },
        author: Author {
            id: "ana".into(),
            name: "Ana".into(),
        },
        engine: ENGINE_VERSION.into(),
        ops,
        undo: false,
    }
}

fn book(ops: Vec<Op>) -> Workbook {
    let mut workbook = Workbook::new();
    for op in ops {
        workbook.apply(op).unwrap();
    }
    workbook
}

fn summary(workbook: &mut Workbook, ops: Vec<Op>) -> Summary {
    workbook
        .apply_envelope_summarized(envelope(ops))
        .unwrap()
        .summary
}

fn shown(input: &str, display: &str) -> CellShown {
    CellShown {
        input: input.into(),
        display: display.into(),
    }
}

fn empty() -> CellShown {
    CellShown::default()
}

fn texts(summary: &Summary) -> Vec<String> {
    summary
        .items
        .iter()
        .map(|item| match item {
            SummaryItem::Other { text, .. } => text.clone(),
            SummaryItem::Cells {
                range,
                count,
                sheet_name,
                ..
            } => format!("cells {sheet_name} {range} ({count})"),
        })
        .collect()
}

#[test]
fn typing_in_a_cell_says_what_it_held_and_holds() {
    let mut workbook = Workbook::new();
    let said = summary(&mut workbook, vec![set(1, 1, "This is Cell B2")]);
    assert_eq!(
        said.items,
        vec![SummaryItem::Cells {
            sheet: S.into(),
            sheet_name: "Sheet1".into(),
            range: "B2".into(),
            count: 1,
            cells: vec![CellChange {
                address: "B2".into(),
                before: empty(),
                after: shown("This is Cell B2", "This is Cell B2"),
            }],
        }]
    );
    assert_eq!(
        said.touched,
        vec![Touched {
            sheet: S.into(),
            range: Some(range(1, 1, 1, 1)),
        }]
    );
    assert!(!said.undo && !said.restore);
}

#[test]
fn a_formula_replaced_shows_the_value_it_gave() {
    let mut workbook = book(vec![
        set(0, 0, "21"),
        set(1, 0, "=A1*2"),
        op(
            json!({"type": "setFormat", "sheet": S, "range": r(2, 0, 2, 0), "format": {"numberFormat": {"kind": "percent"}}}),
        ),
        set(2, 0, "0.5"),
    ]);
    let said = summary(&mut workbook, vec![set(1, 0, "7"), set(2, 0, "")]);
    let SummaryItem::Cells { cells, range, .. } = &said.items[0] else {
        panic!("{said:?}");
    };
    assert_eq!(range, "A2:A3");
    assert_eq!(
        cells,
        &vec![
            CellChange {
                address: "A2".into(),
                before: shown("=A1*2", "42"),
                after: shown("7", "7"),
            },
            CellChange {
                address: "A3".into(),
                before: shown("50%", "50.00%"),
                after: empty(),
            },
        ]
    );
}

#[test]
fn a_paste_is_its_cells_and_its_formats_only_when_they_changed() {
    let mut workbook = book(vec![set(0, 0, "old")]);
    let paste = |format: bool| {
        let mut ops = vec![
            op(json!({"type": "clearCells", "sheet": S, "ranges": [r(0, 0, 1, 1)]})),
            op(json!({"type": "clearFormat", "sheet": S, "range": r(0, 0, 1, 1)})),
            op(
                json!({"type": "setBorders", "sheet": S, "range": r(0, 0, 1, 1), "borders": {"top": null, "bottom": null, "left": null, "right": null, "innerHorizontal": null, "innerVertical": null}}),
            ),
            set(0, 0, "a"),
            set(0, 1, "b"),
            set(1, 0, "c"),
            set(1, 1, "d"),
        ];
        if format {
            ops.push(op(
                json!({"type": "setFormat", "sheet": S, "range": r(0, 0, 0, 1), "format": {"bold": true}}),
            ));
            ops.push(op(
                json!({"type": "setFormat", "sheet": S, "range": r(1, 0, 1, 1), "format": {"italic": true}}),
            ));
        }
        ops
    };
    let said = summary(&mut workbook, paste(false));
    assert_eq!(texts(&said), ["cells Sheet1 A1:B2 (4)"]);
    let said = summary(&mut workbook, paste(true));
    // The values are as they were: only the formats changed.
    assert_eq!(texts(&said), ["Formatted Sheet1 A1:B2"]);
}

#[test]
fn a_change_of_a_million_cells_lists_twenty_and_counts_the_rest() {
    let mut workbook = Workbook::new();
    let rows = 1000_u32;
    let columns = 1000_u32;
    let cells: Vec<Op> = (0..rows)
        .flat_map(|row| (0..columns).map(move |col| set(row, col, &format!("{row}-{col}"))))
        .collect();
    for op in cells {
        workbook.apply(op).unwrap();
    }
    let said = summary(
        &mut workbook,
        vec![op(
            json!({"type": "clearCells", "sheet": S, "ranges": [r(0, 0, 1_048_575, 16_383)]}),
        )],
    );
    let [
        SummaryItem::Cells {
            count,
            cells,
            range,
            ..
        },
    ] = said.items.as_slice()
    else {
        panic!("{said:?}");
    };
    assert_eq!(*count, u64::from(rows * columns));
    assert_eq!(range, "A1:ALL1000");
    assert_eq!(cells.len(), MAX_CELLS);
    assert_eq!(cells[0].address, "A1");
    assert_eq!(cells[0].before, shown("0-0", "0-0"));
    assert_eq!(cells[19].address, "T1");
    assert_eq!(cells[19].after, empty());
}

#[test]
fn a_long_input_is_cut() {
    let mut workbook = Workbook::new();
    let long = "x".repeat(MAX_TEXT + 100);
    let said = summary(&mut workbook, vec![set(0, 0, &long)]);
    let SummaryItem::Cells { cells, .. } = &said.items[0] else {
        panic!("{said:?}");
    };
    assert_eq!(cells[0].after.input.chars().count(), MAX_TEXT + 1);
    assert!(cells[0].after.input.ends_with('…'));
}

#[test]
#[allow(clippy::too_many_lines)]
fn everything_else_is_said_in_excels_words() {
    let mut workbook = book(vec![set(0, 0, "a"), set(1, 1, "b")]);
    let cases: Vec<(Vec<Op>, &[&str])> = vec![
        (
            vec![op(
                json!({"type": "merge", "sheet": S, "range": r(1, 1, 9, 10), "how": "all"}),
            )],
            &["Merged Sheet1 B2:K10"],
        ),
        (
            vec![op(
                json!({"type": "unmerge", "sheet": S, "range": r(1, 1, 9, 10)}),
            )],
            &["Unmerged Sheet1 B2:K10"],
        ),
        (
            vec![op(
                json!({"type": "setFormat", "sheet": S, "range": r(0, 0, 0, 3), "format": {"bold": true}}),
            )],
            &["Formatted Sheet1 A1:D1"],
        ),
        (
            vec![op(
                json!({"type": "insertRows", "sheet": S, "at": 4, "count": 3}),
            )],
            &["Inserted 3 rows at row 5"],
        ),
        (
            vec![op(
                json!({"type": "deleteColumns", "sheet": S, "start": 2, "end": 2}),
            )],
            &["Deleted 1 column at column C"],
        ),
        (
            vec![op(
                json!({"type": "renameSheet", "sheet": S, "name": "Data"}),
            )],
            &["Renamed the sheet Sheet1 to Data"],
        ),
        (
            vec![op(json!({"type": "addSheet", "id": "s2", "name": "Two"}))],
            &["Inserted the sheet Two"],
        ),
        (
            vec![op(
                json!({"type": "duplicateSheet", "sheet": "s2", "id": "s3"}),
            )],
            &["Duplicated the sheet Two as Copy of Two"],
        ),
        (
            vec![op(
                json!({"type": "hideColumns", "sheet": S, "start": 1, "end": 3}),
            )],
            &["Hid Data B:D"],
        ),
        (
            vec![op(
                json!({"type": "addTable", "sheet": S, "id": "t", "range": r(0, 0, 3, 1), "name": "Fruit", "hasHeader": true}),
            )],
            &["Inserted the table Fruit in Data A1:B4"],
        ),
        (
            vec![op(
                json!({"type": "renameTable", "table": "t", "name": "Food"}),
            )],
            &["Renamed the table Fruit to Food"],
        ),
        (
            vec![op(
                json!({"type": "addComment", "sheet": S, "row": 2, "col": 2, "id": "c", "author": "Ana", "text": "Hm", "at": 1.0}),
            )],
            &["Inserted a comment in Data C3"],
        ),
        (
            vec![op(
                json!({"type": "resolveThread", "thread": "c", "resolved": true}),
            )],
            &["Resolved the comment in Data C3"],
        ),
        (
            vec![op(json!({"type": "removeSheet", "sheet": "s3"}))],
            &["Deleted the sheet Copy of Two"],
        ),
        (
            vec![op(
                json!({"type": "setDefinedName", "definition": {"id": "n", "name": "Rate", "sheet": S, "refersTo": "=0.5"}}),
            )],
            &["Defined the name Rate"],
        ),
        (
            vec![op(json!({"type": "setCalculationMode", "mode": "manual"}))],
            &["Set calculation to Manual"],
        ),
        (
            vec![op(
                json!({"type": "freeze", "sheet": S, "rows": 1, "columns": 0}),
            )],
            &["Froze panes on Data"],
        ),
    ];
    for (ops, expected) in cases {
        let shown = format!("{ops:?}");
        let said = summary(&mut workbook, ops);
        assert_eq!(texts(&said), expected, "{shown}");
    }
}

#[test]
fn rows_inserted_are_said_on_their_sheet_and_touch_those_rows() {
    let mut workbook = Workbook::new();
    let said = summary(
        &mut workbook,
        vec![op(
            json!({"type": "insertRows", "sheet": S, "at": 4, "count": 3}),
        )],
    );
    assert_eq!(
        said.items,
        vec![SummaryItem::Other {
            sheet: Some(S.into()),
            sheet_name: Some("Sheet1".into()),
            text: "Inserted 3 rows at row 5".into(),
        }]
    );
    assert_eq!(
        said.touched,
        vec![Touched {
            sheet: S.into(),
            range: Some(range(4, 0, 6, 16_383)),
        }]
    );
}

#[test]
fn a_sort_lists_the_cells_it_moved() {
    let mut workbook = book(vec![set(0, 0, "b"), set(1, 0, "a"), set(2, 0, "c")]);
    let said = summary(
        &mut workbook,
        vec![op(
            json!({"type": "sortRange", "sheet": S, "range": r(0, 0, 2, 0), "keys": [{"column": 0, "ascending": true}], "hasHeader": false}),
        )],
    );
    let [SummaryItem::Cells { cells, count, .. }] = said.items.as_slice() else {
        panic!("{said:?}");
    };
    assert_eq!(*count, 2);
    assert_eq!(cells[0].before, shown("b", "b"));
    assert_eq!(cells[0].after, shown("a", "a"));
}

#[test]
fn an_undo_is_marked_and_says_what_it_put_back() {
    let mut workbook = book(vec![set(0, 0, "one")]);
    let applied = workbook
        .apply_envelope_summarized(envelope(vec![set(0, 0, "two")]))
        .unwrap()
        .applied;
    let mut undo = envelope(applied.reverse);
    undo.undo = true;
    let said = workbook.apply_envelope_summarized(undo).unwrap().summary;
    assert!(said.undo);
    let [SummaryItem::Cells { cells, .. }] = said.items.as_slice() else {
        panic!("{said:?}");
    };
    assert_eq!(cells[0].before, shown("two", "two"));
    assert_eq!(cells[0].after, shown("one", "one"));
    // Undoing an insertion deletes the rows again.
    let applied = workbook
        .apply_envelope_summarized(envelope(vec![op(
            json!({"type": "insertRows", "sheet": S, "at": 0, "count": 2}),
        )]))
        .unwrap()
        .applied;
    let said = summary(&mut workbook, applied.reverse);
    assert_eq!(texts(&said), ["Deleted 2 rows at row 1"]);
}

#[test]
fn an_undo_of_formats_and_a_sheet_says_them() {
    let mut workbook = Workbook::new();
    let applied = workbook
        .apply_envelope_summarized(envelope(vec![
            op(
                json!({"type": "setFormat", "sheet": S, "range": r(0, 0, 1, 1), "format": {"bold": true}}),
            ),
            op(json!({"type": "renameSheet", "sheet": S, "name": "Data"})),
        ]))
        .unwrap()
        .applied;
    let said = summary(&mut workbook, applied.reverse);
    assert_eq!(
        texts(&said),
        ["Formatted Data A1:B2", "Renamed the sheet Data to Sheet1"]
    );
}

#[test]
fn restoring_a_version_is_marked_and_touches_every_sheet() {
    let mut workbook = book(vec![set(0, 0, "x")]);
    let said = summary(
        &mut workbook,
        vec![op(
            json!({"type": "replaceWorkbook", "file": file::to_json(&Workbook::new())}),
        )],
    );
    assert!(said.restore);
    assert_eq!(texts(&said), ["Restored a previous version"]);
    assert_eq!(
        said.touched,
        vec![Touched {
            sheet: S.into(),
            range: Some(range(0, 0, 1_048_575, 16_383)),
        }]
    );
}

#[test]
fn a_change_that_changed_nothing_says_nothing() {
    let mut workbook = book(vec![set(0, 0, "same")]);
    let said = summary(&mut workbook, vec![set(0, 0, "same")]);
    assert_eq!(said, Summary::default());
}

#[test]
fn cells_typed_with_rows_inserted_are_said_in_order() {
    let mut workbook = Workbook::new();
    let said = summary(
        &mut workbook,
        vec![
            op(json!({"type": "insertRows", "sheet": S, "at": 0, "count": 1})),
            set(0, 0, "new"),
            op(json!({"type": "addSheet", "id": "s2", "name": "Two"})),
            op(json!({"type": "setCell", "sheet": "s2", "row": 0, "col": 0, "input": "x"})),
        ],
    );
    assert_eq!(
        texts(&said),
        [
            "Inserted 1 row at row 1",
            "cells Sheet1 A1 (1)",
            "Inserted the sheet Two",
            "cells Two A1 (1)"
        ]
    );
}

#[test]
fn a_sheet_grown_for_a_paste_is_not_said() {
    let mut workbook = Workbook::new();
    let said = summary(
        &mut workbook,
        vec![
            op(json!({"type": "setSheetSize", "sheet": S, "rows": 2000, "columns": 30})),
            set(1500, 0, "far"),
        ],
    );
    assert_eq!(texts(&said), ["cells Sheet1 A1501 (1)"]);
}

#[test]
fn a_change_says_what_the_engine_applies() {
    let mut a = book(vec![set(0, 0, "1")]);
    let mut b = a.clone();
    let ops = vec![
        set(0, 0, "2"),
        op(json!({"type": "insertRows", "sheet": S, "at": 0, "count": 1})),
    ];
    let applied = a.apply_envelope(envelope(ops.clone())).unwrap();
    let summarized = b.apply_envelope_summarized(envelope(ops)).unwrap();
    assert_eq!(summarized.applied, applied);
    assert_eq!(file::to_json(&a), file::to_json(&b));
}
