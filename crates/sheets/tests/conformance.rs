//! The engine conformance suite (docs/vision.md, Phase 1) on the sheets: every check of
//! `usual_base::conformance`, over batches of a realistic workbook's edits. Run alone with
//! `cargo test -p usual-sheets --test conformance`, so the engine builds with no other engine.

use serde_json::{Value, json};
use usual_base::conformance::{Batch, Fixture, LinkCase, Links, keep, run};
use usual_sheets::Sheets;

const S: &str = "sheet-1";

/// A one-pixel PNG.
const PNG: &str = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";

fn r(start_row: u32, start_col: u32, end_row: u32, end_col: u32) -> Value {
    json!({"startRow": start_row, "startCol": start_col, "endRow": end_row, "endCol": end_col})
}

fn cell(sheet: &str, row: u32, col: u32, input: &str) -> Value {
    json!({"type": "setCell", "sheet": sheet, "row": row, "col": col, "input": input})
}

/// Rows labelled `row 0`, `row 1`, … in column A of `sheet`, each with `formula(k)` in column
/// B, then sorted by column B: the labels' order shows the formulas' values in the file.
fn sorted_by(sheet: &str, at: u32, formula: impl Fn(u32) -> String) -> Vec<Value> {
    let mut ops = Vec::new();
    for k in 0..8 {
        ops.push(cell(sheet, at + k, 0, &format!("row {k}")));
        ops.push(cell(sheet, at + k, 1, &formula(k)));
    }
    ops.push(json!({"type": "sortRange", "sheet": sheet, "range": r(at, 0, at + 7, 1), "keys": [{"column": 1, "ascending": true}], "hasHeader": false}));
    ops
}

#[test]
#[allow(clippy::too_many_lines)]
fn the_sheets_conform() {
    let mut fixture = Fixture::new("sheets");
    let png = fixture.asset(&usual_base::asset::from_base64(PNG).unwrap());
    let border = json!({"style": "solid", "color": "#112233"});
    let primes = [3, 5, 7, 11, 13, 17, 19, 23];

    let mut typed = Vec::new();
    for (row, cells) in [
        ["Region", "Sales", "Double", "Share"],
        ["East", "120", "=B2*2", "=B2/SUM($B$2:$B$6)"],
        ["West", "80", "=B3*2", "=B3/SUM($B$2:$B$6)"],
        ["North", "$45.50", "=B4*2", "=B4/SUM($B$2:$B$6)"],
        ["South", "10%", "=B5*2", "=B5/SUM($B$2:$B$6)"],
        ["Total", "=SUM(B2:B5)", "=AVERAGE(C2:C5)", "TRUE"],
    ]
    .iter()
    .enumerate()
    {
        for (col, input) in cells.iter().enumerate() {
            typed.push(cell(S, row as u32, col as u32, input));
        }
    }
    typed.push(cell(S, 8, 0, "a,b;c"));
    typed.push(cell(S, 9, 0, "=CONCATENATE(A2, \" \", TEXT(B2, \"0.00\"))"));

    let fixture = fixture
        .batch(Batch::new("typed values and formulas", Value::Array(typed)))
        .batch(Batch::new(
            "a second sheet with formulas reading the first",
            json!([
                {"type": "addSheet", "id": "report", "name": "Report"},
                cell("report", 0, 0, "=Sheet1!B2+1"),
                cell("report", 1, 0, "=SUM(Sheet1!B2:B5)"),
                cell("report", 2, 0, "=VLOOKUP(\"West\", Sheet1!A2:B5, 2, FALSE)"),
            ]),
        ))
        .batch(Batch::new(
            "rename the first sheet: formulas follow",
            json!([{"type": "renameSheet", "sheet": S, "name": "Data"}]),
        ))
        .batch(Batch::new(
            "move a sheet",
            json!([{"type": "moveSheet", "sheet": "report", "to": 0}]),
        ))
        .batch(Batch::new(
            "add a scratch sheet and fill it",
            json!([
                {"type": "addSheet", "id": "scratch", "name": "Scratch"},
                cell("scratch", 0, 0, "=Data!A2"),
                {"type": "setSheetColor", "sheet": "scratch", "color": "#ff0000"},
            ]),
        ))
        .batch(Batch::new(
            "duplicate a sheet",
            json!([{"type": "duplicateSheet", "sheet": "scratch", "id": "scratch-copy"}]),
        ))
        .batch(Batch::new(
            "insert rows",
            json!([{"type": "insertRows", "sheet": S, "at": 2, "count": 2}]),
        ))
        .batch(Batch::new(
            "delete rows",
            json!([{"type": "deleteRows", "sheet": S, "start": 2, "end": 3}]),
        ))
        .batch(Batch::new(
            "insert columns",
            json!([{"type": "insertColumns", "sheet": S, "at": 1, "count": 2}]),
        ))
        .batch(Batch::new(
            "delete columns",
            json!([{"type": "deleteColumns", "sheet": S, "start": 1, "end": 2}]),
        ))
        .batch(Batch::new(
            "insert and delete cells",
            json!([
                {"type": "insertCells", "sheet": S, "range": r(8, 0, 9, 0), "shift": "down"},
                {"type": "deleteCells", "sheet": S, "range": r(10, 0, 10, 0), "shift": "up"},
                {"type": "insertCells", "sheet": S, "range": r(12, 2, 12, 3), "shift": "right"},
            ]),
        ))
        .batch(Batch::new(
            "merges",
            json!([
                {"type": "merge", "sheet": S, "range": r(14, 0, 14, 2), "how": "all"},
                {"type": "merge", "sheet": S, "range": r(16, 0, 17, 1), "how": "horizontally"},
                {"type": "mergeAndCenter", "sheet": S, "range": r(19, 0, 19, 3)},
            ]),
        ))
        .batch(Batch::new(
            "unmerge",
            json!([{"type": "unmerge", "sheet": S, "range": r(14, 0, 14, 2)}]),
        ))
        .batch(Batch::new(
            "formats and borders",
            json!([
                {"type": "setFormat", "sheet": S, "range": r(0, 0, 0, 3), "format": {"bold": true, "fillColor": "#ffeeaa"}},
                {"type": "setFormat", "sheet": S, "range": r(1, 1, 5, 1), "format": {"numberFormat": {"kind": "number"}, "italic": true}},
                {"type": "setFormat", "sheet": S, "range": r(0, 0, 1_048_575, 0), "format": {"textColor": "#123456"}},
                {"type": "setBorders", "sheet": S, "range": r(0, 0, 5, 3), "borders": {"top": border, "bottom": border, "innerHorizontal": border}},
                {"type": "applyBorderPreset", "sheet": S, "range": r(1, 0, 3, 1), "preset": "thickOutside", "pen": border},
                {"type": "applyCellStyle", "sheet": S, "range": r(4, 0, 5, 1), "style": {"type": "good"}},
            ]),
        ))
        .batch(Batch::new(
            "clear a format",
            json!([{"type": "clearFormat", "sheet": S, "range": r(1, 1, 2, 1)}]),
        ))
        .batch(Batch::new(
            "layout: widths, heights, hidden lines, frozen panes",
            json!([
                {"type": "setColumnWidth", "sheet": S, "start": 0, "end": 0, "width": 120},
                {"type": "setRowHeight", "sheet": S, "start": 3, "end": 4, "height": 30},
                {"type": "hideColumns", "sheet": "scratch", "start": 1, "end": 2},
                {"type": "hideRows", "sheet": "scratch", "start": 2, "end": 3},
                {"type": "freeze", "sheet": S, "rows": 1, "columns": 1},
            ]),
        ))
        .batch(Batch::new(
            "defined names, and formulas that use them",
            json!([
                {"type": "setDefinedName", "definition": {"id": "total", "name": "Total", "sheet": S, "refersTo": "=Data!$B$2:$B$5"}},
                {"type": "setDefinedName", "definition": {"id": "rate", "name": "Rate", "sheet": S, "refersTo": "=0.5"}},
                cell(S, 22, 0, "=SUM(Total)*Rate"),
            ]),
        ))
        .batch(Batch::new(
            "rename and remove a defined name",
            json!([
                {"type": "setDefinedName", "definition": {"id": "rate", "name": "Factor", "sheet": S, "refersTo": "=0.25"}},
                cell(S, 23, 0, "=Factor*4"),
            ]),
        ))
        .batch(Batch::new(
            "data-link anchors: a hidden link name, a table, a link to another tab",
            json!([
                {"type": "setDefinedName", "definition": {"id": "h1", "name": "_Link1", "sheet": S, "refersTo": "=Data!$A$1:$B$3"}},
                {"type": "addTable", "sheet": "scratch", "id": "t1", "range": r(4, 0, 7, 1), "name": "Fruit", "hasHeader": true},
                cell("scratch", 4, 0, "Fruit"),
                cell("scratch", 4, 1, "Count"),
                cell("scratch", 5, 0, "pear"),
                cell("scratch", 5, 1, "3"),
                {"type": "setDataLink", "link": {"link": {"file": "book", "part": "doc", "at": {"anchor": "a1"}, "shown": "Notes#Total"}, "cached": {"type": "value", "value": 3}, "checked": 1}},
                cell(S, 24, 0, "=Notes#Total*2"),
            ]),
        ))
        .batch(
            Batch::new(
                "NOW() and TODAY(), sorted by NOW()",
                Value::Array(
                    [
                        cell(S, 26, 0, "=NOW()"),
                        cell(S, 26, 1, "=TODAY()"),
                        cell(S, 26, 2, "=TEXT(NOW(), \"yyyy-mm-dd hh:mm\")"),
                    ]
                    .into_iter()
                    .chain(sorted_by("scratch", 20, |k| {
                        format!("=MOD(ROUND(NOW()*1440, 0)*{}, 97)", primes[k as usize])
                    }))
                    .collect(),
                ),
            )
            .reads_time(),
        )
        .batch(
            Batch::new(
                "RAND(), sorted by it",
                Value::Array(sorted_by("scratch", 30, |_| "=RAND()".to_owned())),
            )
            .ids_from_change(),
        )
        .batch(
            Batch::new(
                "RANDBETWEEN(), sorted by it",
                Value::Array(sorted_by("scratch", 40, |_| {
                    "=RANDBETWEEN(1, 1000000)".to_owned()
                })),
            )
            .ids_from_change(),
        )
        .batch(Batch::new(
            "comments",
            json!([
                {"type": "addComment", "sheet": S, "row": 1, "col": 0, "id": "c1", "author": "Ana", "text": "Sure?", "at": 1_700_000_000_000.0_f64},
                {"type": "replyComment", "thread": "c1", "id": "c2", "author": "Ben", "text": "Yes", "at": 1_700_000_001_000.0_f64},
                {"type": "addComment", "sheet": S, "row": 3, "col": 3, "id": "c3", "author": "Ana", "text": "Here", "at": 1_700_000_002_000.0_f64},
            ]),
        ))
        .batch(Batch::new(
            "edit, resolve and delete comments",
            json!([
                {"type": "editComment", "id": "c2", "text": "Yes!", "at": 1_700_000_004_000.0_f64},
                {"type": "resolveThread", "thread": "c1", "resolved": true},
                {"type": "deleteComment", "id": "c3"},
            ]),
        ))
        .batch(Batch::new(
            "notes and links",
            json!([
                {"type": "setNote", "sheet": S, "row": 1, "col": 1, "text": "Check"},
                {"type": "setLink", "sheet": S, "row": 2, "col": 0, "url": "https://example.com", "text": null},
                {"type": "setLink", "sheet": S, "row": 6, "col": 6, "url": "https://example.org", "text": "Site"},
            ]),
        ))
        .batch(Batch::new(
            "conditional formats and validation",
            json!([
                {"type": "setConditionalRule", "sheet": S, "rule": {"id": "big", "ranges": [r(1, 1, 5, 1)], "border": {"style": "solid", "color": "#ff0000"}, "effect": {"type": "condition", "condition": {"type": "customFormula", "formula": "=B2>100"}, "format": {"italic": true}}}},
                {"type": "setConditionalRule", "sheet": S, "rule": {"id": "bar", "ranges": [r(1, 2, 5, 2)], "effect": {"type": "dataBar", "color": "#AAAA00"}}},
                {"type": "setDataValidation", "sheet": S, "range": r(1, 3, 5, 3), "rule": {"criteria": {"type": "list", "source": {"type": "values", "values": ["East", "West"]}}, "ignoreBlank": true}},
                {"type": "setCheckboxes", "sheet": "scratch", "ranges": [r(50, 0, 51, 0)], "enabled": true},
            ]),
        ))
        .batch(Batch::new(
            "a picture in a cell and a shape over the cells",
            json!([
                {"type": "setDrawing", "sheet": S, "drawing": {"id": "d1", "placement": {"type": "inCell", "cell": {"row": 30, "col": 0}}, "content": {"type": "picture", "format": "png", "asset": png, "altText": "Pixel"}}},
                {"type": "setDrawing", "sheet": S, "drawing": {"id": "d2", "placement": {"type": "overCells", "anchor": {"row": 20, "col": 4, "dx": 0, "dy": 0}, "width": 80, "height": 40}, "content": {"type": "shape", "shape": "Line", "text": "Box"}}},
            ]),
        ))
        .batch(Batch::new(
            "a chart",
            json!([
                {"type": "addChart", "sheet": S, "id": "ch1", "spec": {"kind": "column", "labels": {"sheet": S, "range": r(1, 0, 4, 0)}, "series": [{"range": {"sheet": S, "range": r(1, 1, 4, 1)}, "rightAxis": false}]}, "anchor": {"row": 0, "col": 8, "dx": 0, "dy": 0}, "width": 300, "height": 200},
            ]),
        ))
        .batch(Batch::new(
            "sort, filter and outline",
            json!([
                {"type": "sortRange", "sheet": S, "range": r(0, 0, 4, 3), "keys": [{"column": 1, "ascending": false}], "hasHeader": true},
                {"type": "setFilter", "sheet": "scratch", "range": r(19, 0, 27, 1)},
                {"type": "setFilterCriteria", "sheet": "scratch", "column": 1, "criteria": {"condition": {"type": "greaterThan", "value": 10}}},
                {"type": "addOutlineGroup", "sheet": "scratch", "group": {"id": "g1", "axis": "rows", "start": 30, "end": 33, "collapsed": false}},
            ]),
        ))
        .batch(Batch::new(
            "hide and show sheets",
            json!([
                {"type": "hideSheet", "sheet": "scratch-copy"},
                {"type": "setSheetColor", "sheet": "report", "color": "#00ff00"},
            ]),
        ))
        .batch(Batch::new(
            "remove a sheet that formulas read",
            json!([{"type": "removeSheet", "sheet": "scratch-copy"}]),
        ))
        .batch(Batch::new(
            "remove a defined name",
            json!([{"type": "removeDefinedName", "id": "rate"}]),
        ))
        // The sheets record the last change applied: its ID seeds `RAND()` when the file is
        // opened again. An undo is a change of its own, so it is the undo's ID afterwards.
        .edit_metadata(&["lastChange"])
        .links(Links::Source {
            part: Some(S.to_owned()),
            resolve: vec![
                LinkCase::anchor(Some(S), "h1"),
                LinkCase::anchor(Some(S), "total"),
                LinkCase::anchor(Some("scratch"), "t1"),
                LinkCase::range(Some(S), "B2"),
                LinkCase::range(Some(S), "A1:D5"),
                LinkCase::range(Some(S), "A:A"),
                LinkCase::range(Some("report"), "A1:A3"),
            ],
            missing: vec![
                LinkCase::range(Some("nowhere"), "A1"),
                LinkCase::range(None, "A1"),
                LinkCase::anchor(Some(S), "rate"),
                LinkCase::anchor(Some("scratch-copy"), "t1"),
                LinkCase::range(Some(S), "not a range"),
            ],
        });
    keep(&fixture, "sheets");
    run::<Sheets>(&fixture);
}
