//! Every operation is reversed exactly: applying a change gives back the operations that undo
//! it, and those, applied, give back the workbook's file and values as they were. The reverse
//! of the reverse (redo) gives back the change.

use serde_json::{Value as Json, json};
use usual_sheets::{Applied, Op, Range, Workbook, file};

const S: &str = "sheet-1";

fn op(value: Json) -> Op {
    let shown = value.to_string();
    serde_json::from_value(value).unwrap_or_else(|e| panic!("not an op: {shown}: {e}"))
}

fn range(start_row: u32, start_col: u32, end_row: u32, end_col: u32) -> Range {
    Range {
        start_row,
        start_col,
        end_row,
        end_col,
    }
}

fn r(start_row: u32, start_col: u32, end_row: u32, end_col: u32) -> Json {
    serde_json::to_value(range(start_row, start_col, end_row, end_col)).unwrap()
}

fn apply_all(workbook: &mut Workbook, ops: Vec<Json>) {
    for value in ops {
        let shown = value.to_string();
        workbook
            .apply(op(value))
            .unwrap_or_else(|e| panic!("{shown}: {e}"));
    }
}

/// A workbook with something of every kind: tables, names, charts, pivots, slicers, comments,
/// notes, links, rules, validation, a filter, outlines, drawings, merges, formats,
/// borders, page layout, frozen panes, and a hidden sheet.
#[allow(clippy::too_many_lines)]
fn rich() -> Workbook {
    let mut workbook = Workbook::new();
    // A picture names bytes added first (CHANGE-ASSET-001).
    let gif = workbook
        .add_asset(
            &usual_ooxml::asset::from_base64(
                "R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7",
            )
            .unwrap(),
            usual_sheets::ImageFormat::Gif,
        )
        .unwrap();
    let mut ops = Vec::new();
    for (row, cells) in [
        ["Name", "Amount", "Double", "Pick"],
        ["pear", "3", "=B2*2", "East"],
        ["apple", "1", "=B3*2", "West"],
        ["fig", "4", "=B4*2", ""],
        ["kiwi", "2", "=B5*2", ""],
        ["plum", "5", "=B6*2", ""],
    ]
    .iter()
    .enumerate()
    {
        for (col, input) in cells.iter().enumerate() {
            if !input.is_empty() {
                ops.push(
                    json!({"type": "setCell", "sheet": S, "row": row, "col": col, "input": input}),
                );
            }
        }
    }
    ops.extend([
        json!({"type": "setCell", "sheet": S, "row": 0, "col": 5, "input": "=SUM(B2:B6)"}),
        json!({"type": "setCell", "sheet": S, "row": 1, "col": 5, "input": "=Total*2"}),
        json!({"type": "setCell", "sheet": S, "row": 2, "col": 5, "input": "=SUM(Fruit[Amount])"}),
        json!({"type": "setCell", "sheet": S, "row": 8, "col": 0, "input": "a,b;c"}),
        json!({"type": "setCell", "sheet": S, "row": 9, "col": 0, "input": "x y"}),
        json!({"type": "addTable", "sheet": S, "id": "t1", "range": r(0, 0, 5, 3), "name": "Fruit", "hasHeader": true}),
        json!({"type": "setDefinedName", "definition": {"id": "total", "name": "Total", "sheet": S, "refersTo": "=SUM(Sheet1!$B$2:$B$6)"}}),
        json!({"type": "setDataLink", "link": {"link": {"file": "book", "part": "doc", "at": {"anchor": "a1"}, "shown": "Notes#Total"}, "cached": {"type": "value", "value": 3}, "checked": 1}}),
        json!({"type": "setCell", "sheet": S, "row": 60, "col": 9, "input": "=Notes#Total*2"}),
        json!({"type": "setFormat", "sheet": S, "range": r(0, 0, 0, 3), "format": {"bold": true, "fillColor": "#ffeeaa"}}),
        json!({"type": "setFormat", "sheet": S, "range": r(1, 1, 5, 1), "format": {"numberFormat": {"kind": "number"}}}),
        json!({"type": "setBorders", "sheet": S, "range": r(0, 0, 5, 3), "borders": {"top": {"style": "solid", "color": "#000000"}, "bottom": {"style": "solid", "color": "#000000"}}}),
        json!({"type": "merge", "sheet": S, "range": r(12, 0, 12, 2), "how": "all"}),
        json!({"type": "setColumnWidth", "sheet": S, "start": 0, "end": 0, "width": 120}),
        json!({"type": "setRowHeight", "sheet": S, "start": 3, "end": 4, "height": 30}),
        json!({"type": "freeze", "sheet": S, "rows": 1, "columns": 0}),
        json!({"type": "setNote", "sheet": S, "row": 1, "col": 1, "text": "Check"}),
        json!({"type": "setLink", "sheet": S, "row": 2, "col": 0, "url": "https://example.com", "text": null}),
        json!({"type": "addComment", "sheet": S, "row": 1, "col": 0, "id": "c1", "author": "Ana", "text": "Sure?", "at": 1_700_000_000_000.0_f64}),
        json!({"type": "replyComment", "thread": "c1", "id": "c2", "author": "Ben", "text": "Yes", "at": 1_700_000_001_000.0_f64}),
        json!({"type": "setConditionalRule", "sheet": S, "rule": {"id": "big", "ranges": [r(1, 1, 5, 1)], "border": {"style": "solid", "color": "#ff0000"}, "effect": {"type": "condition", "condition": {"type": "customFormula", "formula": "=B2>3"}, "format": {"italic": true}}}}),
        json!({"type": "setConditionalRule", "sheet": S, "rule": {"id": "bar", "ranges": [r(1, 2, 5, 2)], "effect": {"type": "dataBar", "color": "#AAAA00"}}}),
        json!({"type": "setDataValidation", "sheet": S, "range": r(1, 3, 5, 3), "rule": {"criteria": {"type": "list", "source": {"type": "values", "values": ["East", "West"]}}, "ignoreBlank": true}}),
        json!({"type": "addChart", "sheet": S, "id": "ch1", "spec": {"kind": "column", "labels": {"sheet": S, "range": r(1, 0, 5, 0)}, "series": [{"range": {"sheet": S, "range": r(1, 1, 5, 1)}, "rightAxis": false}]}, "anchor": {"row": 0, "col": 8, "dx": 0, "dy": 0}, "width": 300, "height": 200}),
        json!({"type": "setDrawing", "sheet": S, "drawing": {"id": "d1", "placement": {"type": "inCell", "cell": {"row": 14, "col": 0}}, "content": {"type": "picture", "format": "gif", "asset": gif, "altText": "Pixel"}}}),
        json!({"type": "setDrawing", "sheet": S, "drawing": {"id": "d2", "placement": {"type": "overCells", "anchor": {"row": 20, "col": 4, "dx": 0, "dy": 0}, "width": 80, "height": 40}, "content": {"type": "shape", "shape": "Line", "text": "Box"}}}),
        json!({"type": "addSheet", "id": "report", "name": "Report"}),
        json!({"type": "setPivotTable", "sheet": "report", "pivot": {"id": "p1", "source": {"type": "range", "sheet": S, "range": r(0, 0, 5, 1)}, "anchor": {"row": 1, "col": 1}, "rows": [0], "columns": [], "measures": [{"field": 1, "aggregate": "sum"}], "filters": []}}),
        json!({"type": "setSlicer", "sheet": "report", "slicer": {"id": "sl1", "pivots": ["p1"], "field": 0, "selected": [], "anchor": {"row": 0, "col": 6, "dx": 0, "dy": 0}, "width": 140, "height": 140}}),
        json!({"type": "setCell", "sheet": "report", "row": 0, "col": 0, "input": "=Sheet1!B2+1"}),
        json!({"type": "addSheet", "id": "list", "name": "List"}),
    ]);
    for (row, cells) in [
        ["Item", "Qty"],
        ["b", "2"],
        ["a", "3"],
        ["c", "1"],
        ["a", "3"],
        ["Total", "=SUM(B2:B5)"],
    ]
    .iter()
    .enumerate()
    {
        for (col, input) in cells.iter().enumerate() {
            ops.push(
                json!({"type": "setCell", "sheet": "list", "row": row, "col": col, "input": input}),
            );
        }
    }
    ops.extend([
        json!({"type": "setCell", "sheet": "list", "row": 1, "col": 2, "input": "B!"}),
        json!({"type": "setFilter", "sheet": "list", "range": r(0, 0, 4, 1)}),
        json!({"type": "setFilterCriteria", "sheet": "list", "column": 1, "criteria": {"condition": {"type": "greaterThan", "value": 1}}}),
        json!({"type": "addOutlineGroup", "sheet": "list", "group": {"id": "g1", "axis": "rows", "start": 1, "end": 2, "collapsed": false}}),
        json!({"type": "addOutlineGroup", "sheet": "list", "group": {"id": "g2", "axis": "columns", "start": 3, "end": 4, "collapsed": true}}),
        json!({"type": "setPrintAreas", "sheet": "list", "areas": [r(0, 0, 5, 1)]}),
        json!({"type": "setPageBreak", "sheet": "list", "row": 3, "enabled": true}),
        json!({"type": "setSheetColor", "sheet": "list", "color": "#ff0000"}),
        json!({"type": "addSheet", "id": "hidden", "name": "Hidden"}),
        json!({"type": "setCell", "sheet": "hidden", "row": 0, "col": 0, "input": "secret"}),
        json!({"type": "hideSheet", "sheet": "hidden"}),
    ]);
    apply_all(&mut workbook, ops);
    workbook
}

/// Applies a change, then its reverse, then the reverse of that: the file must be as before,
/// then as after.
fn check(base: &Workbook, ops: Vec<Op>) -> Applied {
    let mut workbook = base.clone();
    let before = file::to_json(&workbook);
    let before_values = values(&workbook);
    let shown = format!("{ops:?}");
    let applied = workbook
        .apply_ops_with_reverse(ops)
        .unwrap_or_else(|e| panic!("refused: {shown}: {e}"));
    let after = file::to_json(&workbook);
    let redo = workbook
        .apply_ops_with_reverse(applied.reverse.clone())
        .unwrap_or_else(|e| panic!("its reverse refused: {shown}: {e}\n{:?}", applied.reverse));
    assert_eq!(
        file::to_json(&workbook),
        before,
        "the reverse of {shown} did not give back the file: {:?}",
        applied.reverse
    );
    if workbook.calculation_mode() == usual_sheets::CalculationMode::Automatic {
        assert_eq!(
            values(&workbook),
            before_values,
            "the values after undoing {shown}"
        );
    }
    workbook
        .apply_ops_with_reverse(redo.reverse)
        .unwrap_or_else(|e| panic!("redo refused: {shown}: {e}"));
    assert_eq!(file::to_json(&workbook), after, "redo of {shown}");
    applied
}

/// One or more changes of every kind of operation, on [`rich`].
#[allow(clippy::too_many_lines)]
fn samples(base: &Workbook) -> Vec<Vec<Op>> {
    let source = base.copy_range(S, range(0, 0, 2, 2)).unwrap();
    let validations = base.copy_range(S, range(1, 3, 2, 3)).unwrap().validations;
    let snapshot = base.copy_sheet("list").unwrap();
    let anchor = json!({"row": 30, "col": 2, "dx": 3, "dy": 4});
    let border = json!({"style": "solid", "color": "#112233"});
    let singles = vec![
        json!({"type": "setCell", "sheet": S, "row": 1, "col": 1, "input": "7"}),
        json!({"type": "setCell", "sheet": S, "row": 0, "col": 1, "input": "Price"}),
        json!({"type": "setCell", "sheet": S, "row": 30, "col": 30, "input": "$5"}),
        json!({"type": "setCell", "sheet": S, "row": 1, "col": 0, "input": ""}),
        json!({"type":"setSheetProtection","sheet":S,"protection":{"enabled":true}}),
        json!({"type":"protectWorkbook","enabled":true}),
        json!({"type": "addSheet", "id": "new", "name": "New"}),
        json!({"type": "renameSheet", "sheet": S, "name": "Data"}),
        json!({"type": "removeSheet", "sheet": S}),
        json!({"type": "removeSheet", "sheet": "list"}),
        json!({"type": "clearCells", "sheet": S, "ranges": [r(0, 0, 5, 3), r(14, 0, 14, 0)]}),
        json!({"type": "setFormat", "sheet": S, "range": r(0, 0, 10, 10), "format": {"italic": true, "bold": null}}),
        json!({"type": "setFormat", "sheet": S, "range": r(0, 0, 1_048_575, 0), "format": {"textColor": "#123456"}}),
        json!({"type": "clearFormat", "sheet": S, "range": r(0, 0, 3, 3)}),
        json!({"type": "setBorders", "sheet": S, "range": r(2, 1, 4, 2), "borders": {"left": border, "right": null, "innerHorizontal": border}}),
        json!({"type": "merge", "sheet": S, "range": r(7, 0, 8, 1), "how": "horizontally"}),
        json!({"type": "unmerge", "sheet": S, "range": r(12, 0, 12, 0)}),
        json!({"type": "clearSelection", "sheet": S, "ranges": [r(0, 0, 3, 3)], "mode": "all"}),
        json!({"type": "setNote", "sheet": S, "row": 1, "col": 1, "text": null}),
        json!({"type": "setNote", "sheet": S, "row": 4, "col": 4, "text": "New"}),
        json!({"type": "mergeAndCenter", "sheet": S, "range": r(9, 0, 9, 2)}),
        json!({"type": "applyBorderPreset", "sheet": S, "range": r(1, 0, 3, 1), "preset": "thickOutside", "pen": border}),
        json!({"type": "applyCellStyle", "sheet": S, "range": r(1, 0, 2, 1), "style": {"type": "good"}}),
        json!({"type": "setConditionalRule", "sheet": S, "rule": {"id": "big", "ranges": [r(1, 1, 3, 1)], "effect": {"type": "condition", "condition": {"type": "customFormula", "formula": "=B2>1"}, "format": {"bold": true}}}}),
        json!({"type": "removeConditionalRule", "sheet": S, "id": "big"}),
        json!({"type": "moveConditionalRule", "sheet": S, "id": "bar", "to": 1}),
        json!({"type": "clearConditionalRules", "sheet": S, "ranges": [r(1, 1, 2, 2)]}),
        json!({"type": "clearConditionalRules", "sheet": S}),
        json!({"type": "clearFilterCriteria", "sheet": "list"}),
        json!({"type": "setFilterSort", "sheet": "list", "sort": {"column": 0, "ascending": true}}),
        json!({"type": "setDataLink", "link": {"link": {"file": "book", "part": "doc", "at": {"anchor": "a1"}, "shown": "Notes#Sum"}, "cached": {"type": "value", "value": 8}, "checked": 2}}),
        json!({"type": "setDataLink", "link": {"link": {"file": "book", "part": "doc", "at": {"anchor": "a2"}, "shown": "Notes#Intro"}, "checked": 2, "error": "missingAddress"}}),
        json!({"type": "removeDataLink", "part": "doc", "anchor": "a1"}),
        json!({"type": "addStyledTable", "sheet": "list", "id": "t2", "range": r(10, 0, 12, 1), "name": "Second", "hasHeader": true, "style": {"preset": {"family": "dark", "index": 3}}}),
        json!({"type": "deleteTableRows", "table": "t1", "start": 2, "end": 3}),
        json!({"type": "deleteTableColumns", "table": "t1", "start": 2, "end": 2}),
        json!({"type": "moveRange", "sheet": S, "sourceSheet": S, "sources": [r(1, 4, 5, 4)], "at": {"row": 1, "col": 5}}),
        json!({"type": "moveRange", "sheet": S, "sourceSheet": S, "sources": [r(1, 4, 5, 4)], "at": {"row": 3, "col": 6}, "insert": "down"}),
        json!({"type": "moveRange", "sourceSheet": S, "sources": [r(1, 0, 2, 2)], "sheet": "list", "at": {"row": 7, "col": 4}}),
        json!({"type": "pasteRange", "sheet": S, "at": {"row": 7, "col": 4}, "source": source, "mode": "withSourceWidths"}),
        json!({"type": "pasteRange", "sheet": S, "at": {"row": 7, "col": 4}, "source": source, "mode": "linkToSource"}),
        json!({"type": "insertCopiedCells", "sheet": S, "at": {"row": 7, "col": 0}, "source": source, "shift": "down"}),
        json!({"type": "insertCopiedCells", "sheet": "list", "at": {"row": 0, "col": 5}, "source": source, "shift": "right"}),
        json!({"type": "pasteValidations", "sheet": S, "at": {"row": 10, "col": 6}, "source": r(1, 3, 2, 3), "validations": validations}),
        json!({"type": "pasteSheet", "id": "pasted", "snapshot": snapshot}),
        json!({"type": "setCheckboxes", "sheet": S, "ranges": [r(40, 0, 41, 0)], "enabled": true}),
        json!({"type": "moveDrawing", "sheet": S, "id": "d2", "placement": {"type": "overCells", "anchor": anchor, "width": 90, "height": 50}}),
        json!({"type": "reorderDrawing", "sheet": S, "id": "d1", "to": 1}),
        json!({"type": "reorderObject", "sheet": S, "object": {"kind": "chart", "id": "ch1"}, "to": 2}),
        json!({"type": "reorderObject", "sheet": S, "object": {"kind": "drawing", "id": "d2"}, "to": 0}),
        json!({"type": "removeDrawing", "sheet": S, "id": "d1"}),
        json!({"type": "setDrawing", "sheet": S, "drawing": {"id": "d2", "placement": {"type": "overCells", "anchor": {"row": 33, "col": 3, "dx": 1, "dy": 1}, "width": 20, "height": 20}, "content": {"type": "shape", "shape": "Line", "text": "Moved"}}}),
        json!({"type": "setPrintAreas", "sheet": "list", "areas": []}),
        json!({"type": "addOutlineGroup", "sheet": "list", "group": {"id": "g5", "axis": "rows", "start": 6, "end": 9, "collapsed": true}}),
        json!({"type": "setPivotTable", "sheet": "report", "pivot": {"id": "p1", "source": {"type": "range", "sheet": S, "range": r(0, 0, 5, 1)}, "anchor": {"row": 2, "col": 1}, "rows": [0], "columns": [], "measures": [{"field": 1, "aggregate": "average"}], "filters": []}}),
        json!({"type": "removePivotTable", "sheet": "report", "id": "p1"}),
        json!({"type": "setSlicer", "sheet": "report", "slicer": {"id": "sl1", "pivots": ["p1"], "field": 0, "selected": [{"type": "text", "value": "pear"}], "anchor": anchor, "width": 100, "height": 100}}),
        json!({"type": "removeSlicer", "sheet": "report", "id": "sl1"}),
        json!({"type": "setSheetRightToLeft", "sheet": "list", "enabled": true}),
        json!({"type": "addPrintArea", "sheet": "list", "area": r(8, 0, 9, 1)}),
        json!({"type": "setPageBreak", "sheet": "list", "column": 1, "enabled": true}),
        json!({"type": "resetPageBreaks", "sheet": "list"}),
        json!({"type": "setPrintTitles", "sheet": "list", "rows": {"start": 0, "end": 0}}),
        json!({"type": "setHeaderFooter", "sheet": "list", "headerFooter": {"header": {"left": "&D", "center": "Report", "right": ""}, "footer": {"left": "", "center": "&P", "right": ""}, "differentFirst": false, "firstHeader": {"left": "", "center": "", "right": ""}, "firstFooter": {"left": "", "center": "", "right": ""}}}),
        json!({"type": "setDefinedName", "definition": {"id": "rate", "name": "Rate", "sheet": S, "refersTo": "=0.5"}}),
        json!({"type": "setDefinedName", "definition": {"id": "total", "name": "Sum", "sheet": S, "refersTo": "=SUM(Sheet1!$B$2:$B$6)"}}),
        json!({"type": "removeDefinedName", "id": "total"}),
        json!({"type": "setCalculationMode", "mode": "manual"}),
        json!({"type": "calculateWorkbook"}),
        json!({"type": "calculateSheet", "sheet": S}),
        json!({"type": "sortData", "sheet": "list", "range": r(1, 0, 4, 1), "options": {"axis": "rows", "keys": [{"index": 0, "order": {"type": "values", "ascending": true}}]}}),
        json!({"type": "removeDuplicates", "sheet": "list", "range": r(0, 0, 4, 1), "columns": [0, 1], "hasHeader": true}),
        json!({"type": "setDataValidation", "sheet": S, "range": r(2, 3, 3, 3)}),
        json!({"type": "splitTextToColumns", "sheet": S, "range": r(8, 0, 9, 0), "delimiters": [{"type": "comma"}, {"type": "semicolon"}, {"type": "space"}], "overwrite": true}),
        json!({"type": "flashFill", "sheet": "list", "source": r(1, 0, 4, 0), "outputColumn": 2}),
        json!({"type": "removeOutlineGroup", "sheet": "list", "id": "g1"}),
        json!({"type": "setOutlineCollapsed", "sheet": "list", "id": "g2", "collapsed": false}),
        json!({"type": "setOutlineCollapsed", "sheet": "list", "id": "g1", "collapsed": true}),
        json!({"type": "groupLines", "sheet": "list", "axis": "rows", "start": 3, "end": 4, "id": "g3"}),
        json!({"type": "ungroupLines", "sheet": "list", "axis": "rows", "start": 1, "end": 1, "id": "g4"}),
        json!({"type": "clearOutline", "sheet": "list"}),
        json!({"type": "clearOutline", "sheet": "list", "axis": "columns"}),
        json!({"type": "autoOutline", "sheet": "list", "id": "auto"}),
        json!({"type": "setOutlineLevel", "sheet": "list", "axis": "rows", "level": 1}),
        json!({"type": "setColumnWidth", "sheet": S, "start": 0, "end": 3, "width": 50}),
        json!({"type": "setColumnWidth", "sheet": S, "start": 5, "end": 5, "width": 80, "automatic": true}),
        json!({"type": "setRowHeight", "sheet": S, "start": 0, "end": 10, "height": 25}),
        json!({"type": "hideColumns", "sheet": S, "start": 1, "end": 2}),
        json!({"type": "showColumns", "sheet": "list", "start": 3, "end": 4}),
        json!({"type": "hideRows", "sheet": S, "start": 2, "end": 3}),
        json!({"type": "showRows", "sheet": "list", "start": 0, "end": 10}),
        json!({"type":"setWorksheetView","sheet":S,"view":{"zoom":120,"gridlines":false}}),
        json!({"type": "freeze", "sheet": S, "rows": 2, "columns": 1}),
        json!({"type": "setSheetSize", "sheet": S, "rows": 1_048_576, "columns": 16_384}),
        json!({"type": "setSheetColor", "sheet": S, "color": "#00ff00"}),
        json!({"type": "setSheetColor", "sheet": "list", "color": null}),
        json!({"type": "hideSheet", "sheet": "list"}),
        json!({"type": "showSheet", "sheet": "hidden"}),
        json!({"type": "moveSheet", "sheet": S, "to": 2}),
        json!({"type": "duplicateSheet", "sheet": S, "id": "copy"}),
        json!({"type": "insertRows", "sheet": S, "at": 2, "count": 3}),
        json!({"type": "insertRows", "sheet": S, "at": 0, "count": 1}),
        json!({"type": "insertColumns", "sheet": S, "at": 1, "count": 2}),
        json!({"type": "deleteRows", "sheet": S, "start": 1, "end": 2}),
        json!({"type": "deleteRows", "sheet": S, "start": 0, "end": 0}),
        json!({"type": "deleteColumns", "sheet": S, "start": 1, "end": 1}),
        json!({"type": "deleteColumns", "sheet": "list", "start": 0, "end": 0}),
        json!({"type": "insertCells", "sheet": "list", "range": r(1, 0, 2, 0), "shift": "down"}),
        json!({"type": "insertCells", "sheet": S, "range": r(7, 0, 9, 1), "shift": "right"}),
        json!({"type": "deleteCells", "sheet": "list", "range": r(1, 1, 1, 1), "shift": "up"}),
        json!({"type": "deleteCells", "sheet": S, "range": r(8, 0, 9, 0), "shift": "left"}),
        json!({"type": "setLink", "sheet": S, "row": 2, "col": 0, "url": null}),
        json!({"type": "setLink", "sheet": S, "row": 6, "col": 6, "url": "https://example.org", "text": "Site"}),
        json!({"type": "addComment", "sheet": S, "row": 3, "col": 3, "id": "c3", "author": "Ana", "text": "Here", "at": 1_700_000_002_000.0_f64}),
        json!({"type": "replyComment", "thread": "c1", "id": "c4", "author": "Ana", "text": "Ok", "at": 1_700_000_003_000.0_f64}),
        json!({"type": "editComment", "id": "c2", "text": "Yes!", "at": 1_700_000_004_000.0_f64}),
        json!({"type": "deleteComment", "id": "c2"}),
        json!({"type": "deleteComment", "id": "c1"}),
        json!({"type": "resolveThread", "thread": "c1", "resolved": true}),
        json!({"type": "setFilter", "sheet": "list", "range": r(0, 0, 5, 1)}),
        json!({"type": "setFilter", "sheet": "list", "range": null}),
        json!({"type": "setFilterCriteria", "sheet": "list", "column": 0, "criteria": {"hiddenValues": ["a"]}}),
        json!({"type": "sortRange", "sheet": S, "range": r(0, 0, 5, 3), "keys": [{"column": 1, "ascending": true}], "hasHeader": true}),
        json!({"type": "sortFilter", "sheet": "list", "column": 1, "ascending": false}),
        json!({"type": "reapplyFilter", "sheet": "list"}),
        json!({"type": "addTable", "sheet": "list", "id": "t3", "range": r(10, 3, 12, 4), "name": "Third", "hasHeader": false}),
        json!({"type": "removeTable", "table": "t1"}),
        json!({"type": "renameTable", "table": "t1", "name": "Produce"}),
        json!({"type": "resizeTable", "table": "t1", "range": r(0, 0, 7, 3)}),
        json!({"type": "setTableColumn", "table": "t1", "column": 1, "name": "Count"}),
        json!({"type": "setTableColumn", "table": "t1", "column": 1, "columnType": {"type": "number"}}),
        json!({"type":"setTableHeader", "table":"t1", "hasHeader":false}),
        json!({"type": "setTableStyle", "table": "t1", "style": {"color": "#336699"}}),
        json!({"type": "addChart", "sheet": "list", "id": "ch2", "spec": {"kind": "line", "series": [{"range": {"sheet": "list", "range": r(1, 1, 4, 1)}, "rightAxis": false}]}, "anchor": anchor, "width": 200, "height": 100}),
        json!({"type": "updateChart", "chart": "ch1", "spec": {"kind": "bar", "title": "Fruit", "series": [{"range": {"sheet": S, "range": r(1, 1, 5, 1)}, "rightAxis": false}]}}),
        json!({"type": "moveChart", "chart": "ch1", "anchor": anchor, "width": 310, "height": 210}),
        json!({"type": "removeChart", "chart": "ch1"}),
        json!({"type": "deleteRows", "sheet": S, "start": 0, "end": 5}),
        json!({"type": "replaceWorkbook", "file": file::to_json(&Workbook::new())}),
    ];
    let mut samples: Vec<Vec<Op>> = singles.into_iter().map(|value| vec![op(value)]).collect();
    // Checkbox toggling needs checkboxes first; a page setup starts from the sheet's own.
    let mut boxed = base.clone();
    boxed
        .apply(op(json!({"type": "setCheckboxes", "sheet": S, "ranges": [r(40, 0, 41, 0)], "enabled": true})))
        .unwrap();
    samples.push(vec![
        op(json!({"type": "setCheckboxes", "sheet": S, "ranges": [r(40, 0, 41, 0)], "enabled": true})),
        op(json!({"type": "toggleCheckboxes", "sheet": S, "ranges": [r(40, 0, 41, 0)]})),
    ]);
    let mut setup = serde_json::to_value(base.page_layout("list").unwrap().setup).unwrap();
    setup["orientation"] = json!("landscape");
    samples.push(vec![op(
        json!({"type": "setPageSetup", "sheet": "list", "setup": setup}),
    )]);
    // Several at once, one change: typing a column, and a sheet added and filled.
    samples.push(
        (0..20)
            .map(|row| op(json!({"type": "setCell", "sheet": "list", "row": 20 + row, "col": 0, "input": row.to_string()})))
            .collect(),
    );
    samples.push(vec![
        op(json!({"type": "addSheet", "id": "more", "name": "More"})),
        op(json!({"type": "setCell", "sheet": "more", "row": 0, "col": 0, "input": "=Sheet1!B2"})),
        op(json!({"type": "insertRows", "sheet": "more", "at": 0, "count": 1})),
        op(json!({"type": "setCell", "sheet": S, "row": 50, "col": 0, "input": "x"})),
    ]);
    samples
}

/// The name of an operation's kind, as its `type` on the wire.
fn kind(op: &Op) -> String {
    serde_json::to_value(op).unwrap()["type"]
        .as_str()
        .unwrap()
        .to_owned()
}

#[test]
fn every_operation_is_reversed_exactly() {
    let base = rich();
    let mut kinds = std::collections::BTreeSet::new();
    for ops in samples(&base) {
        for op in &ops {
            kinds.insert(kind(op));
        }
        let applied = check(&base, ops);
        // A reverse of what changed nothing is nothing.
        if applied.reverse.is_empty() {
            assert!(applied.changed.on.is_empty() && !applied.changed.sheets);
        }
    }
    // The undo of an undo: a restore is reversed by a restore.
    let mut workbook = base.clone();
    let applied = workbook
        .apply_with_reverse(op(json!({"type": "sortRange", "sheet": S, "range": r(0, 0, 5, 3), "keys": [{"column": 1, "ascending": false}], "hasHeader": true})))
        .unwrap();
    kinds.insert("restore".into());
    check(&workbook, applied.reverse);
    let all = usual_sheets::schema::op_kinds();
    let missing: Vec<_> = all.iter().filter(|k| !kinds.contains(*k)).collect();
    assert!(missing.is_empty(), "no sample of {missing:?}");
}

/// Every kind of operation is said, as its change is applied: what it did, in words or as the
/// cells it changed, and the change applied as it is without being said.
#[test]
fn every_operation_is_said() {
    let base = rich();
    let mut said = 0;
    for ops in samples(&base) {
        let shown = format!("{ops:?}");
        let mut plain = base.clone();
        let applied = plain
            .apply_ops_with_reverse(ops.clone())
            .unwrap_or_else(|e| panic!("refused: {shown}: {e}"));
        let mut workbook = base.clone();
        let summarized = workbook
            .apply_ops_summarized(ops.clone(), false)
            .unwrap_or_else(|e| panic!("refused: {shown}: {e}"));
        assert_eq!(summarized.applied, applied, "{shown}");
        assert_eq!(file::to_json(&workbook), file::to_json(&plain), "{shown}");
        let summary = &summarized.summary;
        let quiet = ops
            .iter()
            .all(|op| matches!(kind(op).as_str(), "calculateWorkbook" | "calculateSheet"));
        assert_eq!(
            summary.items.is_empty(),
            applied.reverse.is_empty() || quiet,
            "{shown}: {summary:?}"
        );
        for item in &summary.items {
            if let usual_sheets::SummaryItem::Other { text, .. } = item {
                assert!(!text.is_empty(), "{shown}");
            }
        }
        said += 1;
        // Its undo is said too.
        let reverse = workbook
            .apply_ops_summarized(applied.reverse.clone(), true)
            .unwrap_or_else(|e| panic!("its reverse refused: {shown}: {e}"));
        assert_eq!(
            reverse.summary.items.is_empty(),
            applied.reverse.is_empty() || quiet,
            "undoing {shown}: {:?}",
            reverse.summary
        );
    }
    assert!(said > 100);
}

#[test]
fn typing_is_reversed_by_the_cells_it_changed_only() {
    let mut workbook = rich();
    let applied = workbook
        .apply_with_reverse(op(
            json!({"type": "setCell", "sheet": S, "row": 1, "col": 1, "input": "9"}),
        ))
        .unwrap();
    assert_eq!(
        serde_json::to_value(&applied.reverse).unwrap(),
        json!([{"type": "restore", "sheets": [{"sheet": S, "parts": {"cells": [{"row": 1, "col": 1, "input": "3"}]}}]}])
    );
    assert_eq!(
        serde_json::to_value(&applied.changed).unwrap(),
        json!({"sheets": false, "workbook": false, "on": [{"sheet": S, "all": false, "cells": r(1, 1, 1, 1), "layout": false, "parts": []}]})
    );
    // A currency typed gives its cell a format: put back too.
    let applied = workbook
        .apply_with_reverse(op(
            json!({"type": "setCell", "sheet": S, "row": 30, "col": 0, "input": "$5"}),
        ))
        .unwrap();
    let parts = &serde_json::to_value(&applied.reverse).unwrap()[0]["sheets"][0]["parts"];
    assert_eq!(
        parts["cells"],
        json!([{"row": 30, "col": 0, "input": null}])
    );
    assert!(
        parts["formats"]["removed"]
            .as_array()
            .is_some_and(|r| r.len() == 1)
    );
}

#[test]
fn inserting_rows_is_reversed_by_deleting_them() {
    let mut workbook = rich();
    let applied = workbook
        .apply_with_reverse(op(
            json!({"type": "insertRows", "sheet": S, "at": 2, "count": 3}),
        ))
        .unwrap();
    assert_eq!(
        applied.reverse.first(),
        Some(&op(
            json!({"type": "deleteRows", "sheet": S, "start": 2, "end": 4})
        ))
    );
    let applied = workbook
        .apply_with_reverse(op(
            json!({"type": "deleteRows", "sheet": S, "start": 2, "end": 4}),
        ))
        .unwrap();
    assert_eq!(
        applied.reverse.first(),
        Some(&op(
            json!({"type": "insertRows", "sheet": S, "at": 2, "count": 3})
        ))
    );
}

#[test]
fn a_refused_restore_changes_nothing() {
    let mut workbook = rich();
    let before = file::to_json(&workbook);
    for restore in [
        json!({"type": "restore", "sheets": [{"sheet": S, "parts": {"formats": {"removed": [r(90, 0, 90, 0)], "added": []}}}]}),
        json!({"type": "restore", "sheets": [{"sheet": S, "parts": {"cells": [{"row": 0, "col": 0, "input": " "}]}}]}),
        json!({"type": "restore", "sheets": [{"sheet": S, "parts": {"name": "List"}}]}),
        json!({"type": "restore", "drop": [S, "report", "list"]}),
        json!({"type": "restore", "order": [S]}),
        json!({"type": "restore", "sheets": [{"sheet": S, "parts": {"charts": {"order": ["nope"], "items": []}}}]}),
        json!({"type": "restore", "put": [{"id": S, "at": 0, "parts": {"name": "Again"}}]}),
        json!({"type": "replaceWorkbook", "file": "{}"}),
    ] {
        let shown = restore.to_string();
        assert!(workbook.apply(op(restore)).is_err(), "{shown}");
        assert_eq!(file::to_json(&workbook), before, "{shown}");
    }
}

/// An undo moved past a merge made at the same time would put an input under it, or the merge
/// back over one: the file could not be read again, so it is refused, as typing there is.
#[test]
fn a_restore_leaves_no_input_under_a_merge() {
    let mut workbook = Workbook::new();
    apply_all(
        &mut workbook,
        vec![
            json!({"type": "setCell", "sheet": S, "row": 0, "col": 0, "input": "top"}),
            json!({"type": "setCell", "sheet": S, "row": 5, "col": 5, "input": "kept"}),
        ],
    );
    let typed = workbook
        .apply_with_reverse(op(
            json!({"type": "setCell", "sheet": S, "row": 1, "col": 1, "input": "x"}),
        ))
        .unwrap();
    let unmerged = {
        apply_all(
            &mut workbook,
            vec![json!({"type": "merge", "sheet": S, "range": r(4, 4, 6, 6), "how": "all"})],
        );
        workbook
            .apply_with_reverse(op(
                json!({"type": "unmerge", "sheet": S, "range": r(4, 4, 6, 6)}),
            ))
            .unwrap()
    };
    // Merged at the same time as the typing was undone, and typed under the merge undone.
    apply_all(
        &mut workbook,
        vec![
            json!({"type": "merge", "sheet": S, "range": r(0, 0, 2, 2), "how": "all"}),
            json!({"type": "setCell", "sheet": S, "row": 5, "col": 5, "input": "typed"}),
        ],
    );
    let before = file::to_json(&workbook);
    let restore = json!({"type": "restore", "sheets": [{"sheet": S, "parts": {"cells": [{"row": 1, "col": 1, "input": "back"}]}}]});
    for refused in [restore, serde_json::to_value(&unmerged.reverse[0]).unwrap()] {
        let shown = refused.to_string();
        assert!(workbook.apply(op(refused)).is_err(), "{shown}");
        assert_eq!(file::to_json(&workbook), before, "{shown}");
    }
    // Taking an input away under a merge is not refused: it leaves none there.
    workbook.apply(typed.reverse[0].clone()).unwrap();
    file::from_json(&file::to_json(&workbook)).unwrap();
}

/// A small generator of numbers, so that random changes are the same on every run.
struct Random(u64);

impl Random {
    fn next(&mut self) -> u64 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        self.0
    }

    fn below(&mut self, n: u32) -> u32 {
        u32::try_from(self.next() % u64::from(n)).unwrap()
    }

    fn pick<'a, T>(&mut self, items: &'a [T]) -> &'a T {
        &items[self.below(u32::try_from(items.len()).unwrap()) as usize]
    }
}

/// A random change to a small workbook, of one of many kinds; it may be refused.
fn random_op(random: &mut Random, workbook: &Workbook) -> Op {
    let sheets: Vec<String> = workbook.sheets().into_iter().map(|s| s.id).collect();
    let sheet = random.pick(&sheets).clone();
    let (a, b) = (random.below(8), random.below(8));
    let (c, d) = (random.below(6), random.below(6));
    let area = r(a.min(b), c.min(d), a.max(b), c.max(d));
    let inputs = [
        "1",
        "2.5",
        "word",
        "=A1+1",
        "=SUM(A1:C5)",
        "=B2*2",
        "$3",
        "10%",
        "=NOW()",
        "=RAND()",
        "",
        "=Sheet1!A1",
        "TRUE",
    ];
    let input = *random.pick(&inputs);
    let value = match random.below(26) {
        0..=6 => json!({"type": "setCell", "sheet": sheet, "row": a, "col": c, "input": input}),
        7 => json!({"type": "clearCells", "sheet": sheet, "ranges": [area]}),
        8 => {
            json!({"type": "setFormat", "sheet": sheet, "range": area, "format": {"bold": true, "fillColor": *random.pick(&["#ff0000", "#00ff00"])}})
        }
        9 => {
            json!({"type": "setBorders", "sheet": sheet, "range": area, "borders": {"top": {"style": "solid", "color": "#000000"}, "innerVertical": {"style": "dashed", "color": "#123456"}}})
        }
        10 => json!({"type": "insertRows", "sheet": sheet, "at": a, "count": 1 + c}),
        11 => json!({"type": "deleteRows", "sheet": sheet, "start": a.min(b), "end": a.max(b)}),
        12 => json!({"type": "insertColumns", "sheet": sheet, "at": c, "count": 1 + a % 3}),
        13 => json!({"type": "deleteColumns", "sheet": sheet, "start": c.min(d), "end": c.max(d)}),
        14 => json!({"type": "merge", "sheet": sheet, "range": area, "how": "all"}),
        15 => {
            json!({"type": "sortRange", "sheet": sheet, "range": area, "keys": [{"column": c.min(d), "ascending": a % 2 == 0}], "hasHeader": false})
        }
        16 => {
            json!({"type": "addSheet", "id": format!("s{}", random.below(1000)), "name": format!("Sheet {}", random.below(1000))})
        }
        17 => json!({"type": "removeSheet", "sheet": sheet}),
        18 => {
            json!({"type": "setColumnWidth", "sheet": sheet, "start": c, "end": d.max(c), "width": 40 + a})
        }
        19 => json!({"type": "hideRows", "sheet": sheet, "start": a.min(b), "end": a.max(b)}),
        20 => {
            json!({"type": "addTable", "sheet": sheet, "id": format!("t{}", random.below(1000)), "range": area, "name": format!("Tab{}", random.below(1000)), "hasHeader": true})
        }
        21 => {
            json!({"type": "insertCells", "sheet": sheet, "range": area, "shift": *random.pick(&["down", "right"])})
        }
        22 => {
            json!({"type": "deleteCells", "sheet": sheet, "range": area, "shift": *random.pick(&["up", "left"])})
        }
        23 => {
            json!({"type": "setNote", "sheet": sheet, "row": a, "col": c, "text": *random.pick(&[json!("n"), json!(null)])})
        }
        24 => {
            json!({"type": "renameSheet", "sheet": sheet, "name": format!("Name {}", random.below(50))})
        }
        _ => {
            json!({"type": "setDefinedName", "definition": {"id": format!("n{}", random.below(5)), "name": format!("N{}", random.below(5)), "sheet": sheet, "refersTo": "=A1"}})
        }
    };
    op(value)
}

#[test]
fn random_changes_are_undone_back_to_the_start() {
    for seed in 1..=12_u64 {
        let mut random = Random(seed.wrapping_mul(0x9E37_79B9_7F4A_7C15));
        let mut workbook = Workbook::new();
        let start = file::to_json(&workbook);
        let mut undos: Vec<(Vec<Op>, String)> = Vec::new();
        for _ in 0..60 {
            let ops: Vec<Op> = (0..=random.below(3))
                .map(|_| random_op(&mut random, &workbook))
                .collect();
            let before = file::to_json(&workbook);
            match workbook.apply_ops_with_reverse(ops) {
                Ok(applied) => undos.push((applied.reverse, before)),
                // Refused: all or none.
                Err(_) => assert_eq!(file::to_json(&workbook), before),
            }
        }
        for (reverse, before) in undos.into_iter().rev() {
            workbook.apply_ops_with_reverse(reverse).unwrap();
            assert_eq!(file::to_json(&workbook), before, "seed {seed}");
        }
        assert_eq!(file::to_json(&workbook), start);
    }
}

fn values(workbook: &Workbook) -> Vec<Vec<usual_sheets::CellView>> {
    workbook
        .sheets()
        .iter()
        .map(|s| workbook.cells(&s.id).unwrap())
        .collect()
}
