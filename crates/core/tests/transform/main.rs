//! Moving an operation past another made at the same time (`Workbook::transform`).

mod blocks;
mod cases;
mod docs;
mod random;

use serde_json::{Value as Json, json};
use usual_core::{CellRef, Op, Workbook};

const ONE: &str = "sheet-1";
const TWO: &str = "sheet-2";
const PAGE: &str = "page-1";
const DOC: &str = "doc-1";

/// An operation from its JSON, as the app sends it.
fn op(value: Json) -> Op {
    let text = value.to_string();
    serde_json::from_value(value).unwrap_or_else(|e| panic!("{e}: {text}"))
}

fn at(address: &str) -> Json {
    let CellRef { row, col } = CellRef::from_a1(address).unwrap();
    json!({ "row": row, "col": col })
}

fn anchor(address: &str) -> Json {
    let CellRef { row, col } = CellRef::from_a1(address).unwrap();
    json!({ "row": row, "col": col, "dx": 0, "dy": 0 })
}

/// `A1:B3` (or `A1`) as a range.
fn area(a1: &str) -> Json {
    let (first, last) = a1.split_once(':').unwrap_or((a1, a1));
    let first = CellRef::from_a1(first).unwrap();
    let last = CellRef::from_a1(last).unwrap();
    json!({
        "startRow": first.row,
        "startCol": first.col,
        "endRow": last.row,
        "endCol": last.col,
    })
}

fn set(sheet: &str, address: &str, input: &str) -> Op {
    let CellRef { row, col } = CellRef::from_a1(address).unwrap();
    Op::SetCell {
        sheet: sheet.into(),
        row,
        col,
        input: input.into(),
    }
}

/// A workbook with something of every kind: two sheets (`Sheet1`, and `Data` with a table of
/// names and amounts), a table, a chart, a comment thread, a drawing, a pivot table and its
/// slicer, a component, a conditional rule, an outline group, a defined name, a filter, a
/// validation rule, a note and a link.
fn book() -> Workbook {
    let mut book = Workbook::new();
    let mut ops = vec![op(json!({ "type": "addSheet", "id": TWO, "name": "Data" }))];
    ops.push(set(TWO, "A1", "Name"));
    ops.push(set(TWO, "B1", "Amount"));
    for (row, (name, amount)) in [("Ann", 3), ("Bo", 5), ("Cy", 7), ("Di", 9), ("Ed", 11)]
        .into_iter()
        .enumerate()
    {
        ops.push(set(TWO, &format!("A{}", row + 2), name));
        ops.push(set(TWO, &format!("B{}", row + 2), &amount.to_string()));
    }
    // A page.
    ops.push(op(
        json!({ "type": "addTab", "id": PAGE, "name": "Report", "kind": "html" }),
    ));
    ops.push(op(json!({ "type": "setPage", "sheet": PAGE,
            "html": "<main><h1>Sales</h1><p class=\"amounts\"></p></main>" })));
    ops.push(op(
        json!({ "type": "allowDomain", "domain": "api.example.org" }),
    ));
    // A document: a heading `p1` and two paragraphs, `p2` (bold in part) and `p3`.
    ops.push(op(
        json!({ "type": "addTab", "id": DOC, "name": "Memo", "kind": "doc" }),
    ));
    ops.push(op(json!({ "type": "setDoc", "sheet": DOC, "paragraphs": [
        { "id": "p1", "style": "Heading 1", "runs": [{ "text": "Sales" }] },
        { "id": "p2", "style": "Normal",
            "runs": [{ "text": "Up " }, { "text": "ten", "bold": true }, { "text": " percent" }] },
        { "id": "p3", "style": "Normal", "runs": [{ "text": "More soon" }],
            "list": { "kind": "bullet", "level": 0 } },
    ] })));
    ops.push(op(json!({"type":"insertTable","sheet":DOC,"after":"p3","table":{"id":"grid","columns":[60,60],"rows":[{"id":"r1","cells":[{"id":"a1","paragraphs":[{"id":"p-a1","style":"Normal"}]},{"id":"b1","paragraphs":[{"id":"p-b1","style":"Normal"}]}]},{"id":"r2","cells":[{"id":"ca2","paragraphs":[{"id":"p-ca2","style":"Normal"}],"span":2}]}]}})));
    ops.push(op(json!({"type":"insertParagraphs","sheet":DOC,"paragraphs":[{"kind":"toc","id":"toc","levels":3},{"kind":"sheetTable","id":"linked","ref":"Data!A1:B3","formatting":true}]})));
    for row in 1..=10 {
        ops.push(set(ONE, &format!("A{row}"), &row.to_string()));
    }
    for (row, name) in ["Ann Lee", "Bo Kim", "Cy Fox", "Di Ray", "Ed Roe", "Flo Day"]
        .into_iter()
        .enumerate()
    {
        ops.push(set(ONE, &format!("C{}", row + 3), name));
    }
    ops.push(set(ONE, "D3", "Ann"));
    ops.push(set(ONE, "A11", "=SUM(A3:A10)"));
    ops.push(set(ONE, "B1", "=SUM(A1:A10)"));
    ops.push(set(ONE, "B2", "=Data!B2*2"));
    ops.push(set(ONE, "E1", "Item"));
    ops.push(set(ONE, "F1", "Price"));
    ops.extend(
        [
            json!({ "type": "addTable", "sheet": ONE, "id": "t1", "range": area("E1:F5"),
                "name": "Sales", "hasHeader": true }),
            json!({ "type": "addChart", "sheet": ONE, "id": "c1",
                "spec": { "kind": "column",
                    "labels": { "sheet": TWO, "range": area("A2:A6") },
                    "series": [{ "range": { "sheet": TWO, "range": area("B2:B6") } }] },
                "anchor": anchor("H2"), "width": 300, "height": 200 }),
            json!({ "type": "addComment", "sheet": ONE, "row": 2, "col": 1, "id": "th1",
                "author": "Sam", "text": "Check", "at": 0 }),
            json!({ "type": "replyComment", "thread": "th1", "id": "r1", "author": "Kim",
                "text": "Done", "at": 1 }),
            json!({ "type": "setDrawing", "sheet": ONE, "drawing": { "id": "d1",
                "placement": { "type": "overCells", "anchor": anchor("J10"),
                    "width": 50, "height": 50 },
                "content": { "type": "textBox", "text": "Hello" } } }),
            json!({ "type": "setPivotTable", "sheet": ONE, "pivot": { "id": "p1",
                "source": { "type": "range", "sheet": TWO, "range": area("A1:B6") },
                "anchor": at("L1"), "rows": [0], "columns": [],
                "measures": [{ "field": 1, "aggregate": "sum" }], "filters": [] } }),
            json!({ "type": "setSlicer", "sheet": ONE, "slicer": { "id": "s1",
                "pivots": ["p1"], "field": 0, "selected": [], "anchor": anchor("P20"),
                "width": 100, "height": 100 } }),
            json!({ "type": "setComponent", "sheet": ONE, "component": { "id": "k1",
                "title": "KPI", "placement": { "type": "inRange", "range": area("N2:O4") },
                "html": "<p>hi</p>" } }),
            json!({ "type": "setConditionalRule", "sheet": ONE, "rule": { "id": "cr1",
                "ranges": [area("A1:A20")], "anchor": at("A1"),
                "effect": { "type": "condition",
                    "condition": { "type": "customFormula", "formula": "=A1>B$1" },
                    "format": { "bold": true } } } }),
            json!({ "type": "addOutlineGroup", "sheet": ONE, "group": { "id": "g1",
                "axis": "rows", "start": 10, "end": 12, "collapsed": false } }),
            json!({ "type": "setDefinedName", "definition": { "id": "n1", "name": "Amounts",
                "sheet": TWO, "refersTo": "=Data!$B$2:$B$6" } }),
            json!({ "type": "setFilter", "sheet": TWO, "range": area("A1:B6") }),
            json!({ "type": "setFilterCriteria", "sheet": TWO, "column": 1,
                "criteria": { "condition": { "type": "greaterThan", "value": 4 } } }),
            json!({ "type": "setDataValidation", "sheet": ONE, "range": area("C1:C5"),
                "rule": { "criteria": { "type": "custom", "formula": "=C1<A1" },
                    "ignoreBlank": true } }),
            json!({ "type": "setNote", "sheet": ONE, "row": 3, "col": 3, "text": "A note" }),
            json!({ "type": "setLink", "sheet": ONE, "row": 4, "col": 3,
                "url": "https://example.com" }),
        ]
        .into_iter()
        .map(op),
    );
    for op in ops {
        book.apply(op.clone())
            .unwrap_or_else(|e| panic!("{e}: {op:?}"));
    }
    book
}

/// Which operation this is, by its place in `Op`. The match has no catch-all: a new operation
/// does not compile here until it has a sample in [`samples`].
#[allow(clippy::too_many_lines)]
fn variant(op: &Op) -> usize {
    match op {
        Op::SetCell { .. } => 0,
        Op::AddSheet { .. } => 1,
        Op::RenameSheet { .. } => 2,
        Op::RemoveSheet { .. } => 3,
        Op::ClearCells { .. } => 4,
        Op::SetFormat { .. } => 5,
        Op::ClearFormat { .. } => 6,
        Op::SetBorders { .. } => 7,
        Op::Merge { .. } => 8,
        Op::Unmerge { .. } => 9,
        Op::ClearSelection { .. } => 10,
        Op::SetNote { .. } => 11,
        Op::MergeAndCenter { .. } => 12,
        Op::ApplyBorderPreset { .. } => 13,
        Op::ApplyCellStyle { .. } => 14,
        Op::SetConditionalRule { .. } => 15,
        Op::RemoveConditionalRule { .. } => 16,
        Op::MoveConditionalRule { .. } => 17,
        Op::ClearConditionalRules { .. } => 18,
        Op::ClearFilterCriteria { .. } => 19,
        Op::SetFilterSort { .. } => 20,
        Op::ReapplyFilter { .. } => 21,
        Op::AddStyledTable { .. } => 22,
        Op::DeleteTableRows { .. } => 23,
        Op::DeleteTableColumns { .. } => 24,
        Op::PasteRange { .. } => 25,
        Op::InsertCopiedCells { .. } => 26,
        Op::PasteValidations { .. } => 27,
        Op::PasteSheet { .. } => 28,
        Op::SetCheckboxes { .. } => 29,
        Op::ToggleCheckboxes { .. } => 30,
        Op::SetDrawing { .. } => 31,
        Op::MoveDrawing { .. } => 32,
        Op::ReorderDrawing { .. } => 33,
        Op::RemoveDrawing { .. } => 34,
        Op::SetPivotTable { .. } => 35,
        Op::RemovePivotTable { .. } => 36,
        Op::SetSlicer { .. } => 37,
        Op::RemoveSlicer { .. } => 38,
        Op::SetComponent { .. } => 39,
        Op::MoveComponent { .. } => 40,
        Op::SetComponentFallback { .. } => 41,
        Op::RemoveComponent { .. } => 42,
        Op::SetPageSetup { .. } => 43,
        Op::SetSheetRightToLeft { .. } => 44,
        Op::SetPrintAreas { .. } => 45,
        Op::AddPrintArea { .. } => 46,
        Op::SetPageBreak { .. } => 47,
        Op::ResetPageBreaks { .. } => 48,
        Op::SetPrintTitles { .. } => 49,
        Op::SetHeaderFooter { .. } => 50,
        Op::SetDefinedName { .. } => 51,
        Op::RemoveDefinedName { .. } => 52,
        Op::SetCalculationMode { .. } => 53,
        Op::CalculateWorkbook => 54,
        Op::CalculateSheet { .. } => 55,
        Op::SortData { .. } => 56,
        Op::RemoveDuplicates { .. } => 57,
        Op::SetDataValidation { .. } => 58,
        Op::SplitTextToColumns { .. } => 59,
        Op::FlashFill { .. } => 60,
        Op::AddOutlineGroup { .. } => 61,
        Op::RemoveOutlineGroup { .. } => 62,
        Op::SetOutlineCollapsed { .. } => 63,
        Op::GroupLines { .. } => 64,
        Op::UngroupLines { .. } => 65,
        Op::ClearOutline { .. } => 66,
        Op::AutoOutline { .. } => 67,
        Op::SetOutlineLevel { .. } => 68,
        Op::SetColumnWidth { .. } => 69,
        Op::SetRowHeight { .. } => 70,
        Op::HideColumns { .. } => 71,
        Op::ShowColumns { .. } => 72,
        Op::HideRows { .. } => 73,
        Op::ShowRows { .. } => 74,
        Op::Freeze { .. } => 75,
        Op::SetSheetSize { .. } => 76,
        Op::SetSheetColor { .. } => 77,
        Op::HideSheet { .. } => 78,
        Op::ShowSheet { .. } => 79,
        Op::MoveSheet { .. } => 80,
        Op::DuplicateSheet { .. } => 81,
        Op::InsertRows { .. } => 82,
        Op::InsertColumns { .. } => 83,
        Op::DeleteRows { .. } => 84,
        Op::DeleteColumns { .. } => 85,
        Op::InsertCells { .. } => 86,
        Op::DeleteCells { .. } => 87,
        Op::SetLink { .. } => 88,
        Op::AddComment { .. } => 89,
        Op::ReplyComment { .. } => 90,
        Op::EditComment { .. } => 91,
        Op::DeleteComment { .. } => 92,
        Op::ResolveThread { .. } => 93,
        Op::SetFilter { .. } => 94,
        Op::SetFilterCriteria { .. } => 95,
        Op::SortRange { .. } => 96,
        Op::SortFilter { .. } => 97,
        Op::AddTable { .. } => 98,
        Op::RemoveTable { .. } => 99,
        Op::RenameTable { .. } => 100,
        Op::ResizeTable { .. } => 101,
        Op::SetTableColumn { .. } => 102,
        Op::SetTableStyle { .. } => 103,
        Op::AddChart { .. } => 104,
        Op::UpdateChart { .. } => 105,
        Op::MoveChart { .. } => 106,
        Op::RemoveChart { .. } => 107,
        Op::Restore(_) => 108,
        Op::ReplaceWorkbook { .. } => 109,
        Op::AddTab { .. } => 110,
        Op::SetPage { .. } => 111,
        Op::SetElementStyle { .. } => 112,
        Op::SetElementText { .. } => 113,
        Op::SetElementContent { .. } => 114,
        Op::SetElementAttribute { .. } => 115,
        Op::SetElementTag { .. } => 116,
        Op::InsertElement { .. } => 117,
        Op::RemoveElement { .. } => 118,
        Op::MoveElement { .. } => 119,
        Op::SetPageStyle { .. } => 120,
        Op::AllowDomain { .. } => 121,
        Op::RemoveDomain { .. } => 122,
        Op::InsertText { .. } => 123,
        Op::DeleteText { .. } => 124,
        Op::FormatText { .. } => 125,
        Op::SplitParagraph { .. } => 126,
        Op::JoinParagraphs { .. } => 127,
        Op::SetParagraph { .. } => 128,
        Op::InsertParagraphs { .. } => 129,
        Op::RemoveParagraphs { .. } => 130,
        Op::SetDoc { .. } => 131,
        Op::SetDocPart { .. } => 132,
        Op::SetDocPage { .. } => 133,
        Op::InsertTable { .. } => 134,
        Op::InsertTableRows { .. } => 135,
        Op::RemoveTableRows { .. } => 136,
        Op::InsertTableColumns { .. } => 137,
        Op::RemoveTableColumns { .. } => 138,
        Op::MergeTableCells { .. } => 139,
        Op::SplitTableCell { .. } => 140,
        Op::SetTable { .. } => 141,
        Op::SetTableCell { .. } => 142,
        Op::RestoreDocTable { .. } => 143,
        Op::SetSheetTable { .. } => 151,
        Op::ConvertSheetTable { .. } => 152,
        Op::SetToc { .. } => 144,
        Op::InsertNote { .. } => 145,
        Op::RestoreDocNote { .. } => 146,
        Op::RestoreDocPage { .. } => 147,
        Op::AcceptSuggestions { .. } => 148,
        Op::RejectSuggestions { .. } => 149,
        Op::SetCommentRange { .. } => 150,
        // Made before decision 0026, read and never made: it has no sample.
        Op::SetPageBinding {} => unreachable!("a page's binding is never made"),
    }
}

const VARIANTS: usize = 153;

/// The changes [`redo`] makes: something of every part a restore puts back, on both sheets,
/// and a sheet added.
fn many_changes() -> Vec<Op> {
    let pen = json!({ "style": "solid", "color": "#000000" });
    [
        json!({ "type": "setCell", "sheet": ONE, "row": 5, "col": 2, "input": "=A6+Data!B3" }),
        json!({ "type": "setCell", "sheet": ONE, "row": 6, "col": 3, "input": "x" }),
        json!({ "type": "setFormat", "sheet": ONE, "range": area("C3:D8"),
            "format": { "bold": true } }),
        json!({ "type": "setBorders", "sheet": ONE, "range": area("C3:D8"),
            "borders": { "top": pen, "bottom": pen } }),
        json!({ "type": "setDataValidation", "sheet": ONE, "range": area("C3:D8"),
            "rule": { "criteria": { "type": "custom", "formula": "=D3>A3" },
                "ignoreBlank": true } }),
        json!({ "type": "merge", "sheet": ONE, "range": area("C10:D11"), "how": "all" }),
        json!({ "type": "setRowHeight", "sheet": ONE, "start": 2, "end": 3, "height": 30 }),
        json!({ "type": "setNote", "sheet": ONE, "row": 6, "col": 3, "text": "Hi" }),
        json!({ "type": "setLink", "sheet": ONE, "row": 6, "col": 2,
            "url": "https://example.org" }),
        json!({ "type": "addComment", "sheet": ONE, "row": 6, "col": 2, "id": "th2",
            "author": "Sam", "text": "New", "at": 2 }),
        json!({ "type": "setConditionalRule", "sheet": ONE, "rule": { "id": "cr2",
            "ranges": [area("C3:D8")], "anchor": at("C3"),
            "effect": { "type": "condition",
                "condition": { "type": "customFormula", "formula": "=C3>A3" },
                "format": { "italic": true } } } }),
        json!({ "type": "moveDrawing", "sheet": ONE, "id": "d1",
            "placement": { "type": "overCells", "anchor": anchor("D12"),
                "width": 60, "height": 60 } }),
        json!({ "type": "moveComponent", "sheet": ONE, "id": "k1",
            "placement": { "type": "inRange", "range": area("N5:O8") } }),
        json!({ "type": "moveChart", "chart": "c1", "anchor": anchor("D12"), "width": 300,
            "height": 200 }),
        json!({ "type": "resizeTable", "table": "t1", "range": area("E1:F7") }),
        json!({ "type": "setPrintTitles", "sheet": ONE,
            "rows": { "start": 2, "end": 3 }, "columns": { "start": 2, "end": 3 } }),
        json!({ "type": "addOutlineGroup", "sheet": ONE, "group": { "id": "g2",
            "axis": "columns", "start": 2, "end": 3, "collapsed": false } }),
        json!({ "type": "setDefinedName", "definition": { "id": "n2", "name": "Here",
            "sheet": ONE, "refersTo": "=$C$3:$D$8+Data!B3", "anchor": at("C3") } }),
        json!({ "type": "setCell", "sheet": TWO, "row": 2, "col": 1, "input": "6" }),
        json!({ "type": "setFilterCriteria", "sheet": TWO, "column": 1,
            "criteria": { "hiddenValues": ["3"] } }),
        json!({ "type": "addSheet", "id": "sheet-3", "name": "More" }),
        json!({ "type": "setCell", "sheet": "sheet-3", "row": 0, "col": 0,
            "input": "=Sheet1!C5" }),
    ]
    .into_iter()
    .map(op)
    .collect()
}

/// A restore made on `book`, as redo makes one: the reverse of undoing [`many_changes`].
fn redo(book: &Workbook) -> Op {
    let mut changed = book.clone();
    let undo = changed
        .apply_ops_with_reverse(many_changes())
        .unwrap()
        .reverse;
    let redo = changed.apply_ops_with_reverse(undo).unwrap().reverse;
    let [restore @ Op::Restore(_)] = <[Op; 1]>::try_from(redo).unwrap() else {
        panic!("a redo is one restore");
    };
    restore
}

/// One operation of every kind, each valid on [`book`], each naming something a change can
/// move: cells below row 2 and right of column B where it can.
#[allow(clippy::too_many_lines)]
fn samples(book: &Workbook) -> Vec<Op> {
    let clip = serde_json::to_value(
        book.copy_range(ONE, serde_json::from_value(area("A3:B4")).unwrap())
            .unwrap(),
    )
    .unwrap();
    let snapshot = book.copy_sheet(TWO).unwrap();
    let layout = book.page_layout(ONE).unwrap();
    let setup = serde_json::to_value(layout.setup).unwrap();
    let header_footer = serde_json::to_value(&layout.header_footer).unwrap();
    let chart = serde_json::to_value(&book.charts(ONE).unwrap()[0].spec).unwrap();
    let pivot = serde_json::to_value(&book.pivot_tables(ONE).unwrap()[0]).unwrap();
    let slicer = serde_json::to_value(&book.slicers(ONE).unwrap()[0]).unwrap();
    let component = serde_json::to_value(&book.components(ONE).unwrap()[0]).unwrap();
    let validation = json!({ "criteria": { "type": "custom", "formula": "=D3>A3" },
        "ignoreBlank": true });
    let pen = json!({ "style": "solid", "color": "#000000" });
    let rule = json!({ "id": "cr2", "ranges": [area("C3:D8")], "anchor": at("C3"),
        "effect": { "type": "condition",
            "condition": { "type": "customFormula", "formula": "=C3>A3" },
            "format": { "italic": true } } });
    let mut version = book.clone();
    version.apply(set(ONE, "C5", "Then")).unwrap();
    let mut samples: Vec<Op> = [
        json!({ "type": "setCell", "sheet": ONE, "row": 5, "col": 2, "input": "=A6+Data!B3" }),
        json!({ "type": "addSheet", "id": "sheet-3", "name": "More" }),
        json!({ "type": "addTab", "id": "page-2", "name": "Notes", "kind": "html" }),
        json!({ "type": "setPage", "sheet": PAGE, "html": "<h1>Sales</h1>" }),
        // The page's elements: main u1, its heading u2 and paragraph u3.
        json!({ "type": "setElementStyle", "sheet": PAGE, "element": "u2",
            "styles": { "color": "#c8571b", "margin": null } }),
        json!({ "type": "setElementText", "sheet": PAGE, "element": "u2", "text": "Revenue" }),
        json!({ "type": "setElementContent", "sheet": PAGE, "element": "u1",
            "html": "<h2>All</h2><p data-uid=\"u3\">Kept</p>" }),
        json!({ "type": "setElementAttribute", "sheet": PAGE, "element": "u3", "name": "title",
            "value": "Amounts" }),
        json!({ "type": "setElementTag", "sheet": PAGE, "element": "u2",
            "tag": "<h1 data-uid=\"u2\" class=\"big\">" }),
        json!({ "type": "insertElement", "sheet": PAGE, "id": "k1", "parent": "u1",
            "before": "u3", "html": "<p>New</p>" }),
        json!({ "type": "removeElement", "sheet": PAGE, "element": "u3" }),
        json!({ "type": "moveElement", "sheet": PAGE, "element": "u3", "parent": "u1",
            "before": "u2" }),
        json!({ "type": "setPageStyle", "sheet": PAGE, "styles": { "background": "#f6f7f9" } }),
        json!({ "type": "allowDomain", "domain": "cdn.jsdelivr.net" }),
        json!({ "type": "removeDomain", "domain": "api.example.org" }),
        json!({ "type": "insertText", "sheet": DOC, "paragraph": "p2", "at": 3,
            "text": "by " }),
        json!({ "type": "deleteText", "sheet": DOC, "paragraph": "p2", "from": 2, "to": 7 }),
        json!({ "type": "formatText", "sheet": DOC, "paragraph": "p2", "from": 0, "to": 6,
            "marks": { "italic": true, "bold": null } }),
        json!({ "type": "splitParagraph", "sheet": DOC, "paragraph": "p2", "at": 6,
            "id": "p9" }),
        json!({ "type": "joinParagraphs", "sheet": DOC, "paragraph": "p2" }),
        json!({ "type": "setParagraph", "sheet": DOC, "paragraph": "p3", "style": "Quote",
            "settings": { "align": "right", "list": null } }),
        json!({ "type": "insertParagraphs", "sheet": DOC, "after": "p1",
            "paragraphs": [{ "id": "p8", "style": "Normal", "runs": [{ "text": "New" }] }] }),
        json!({ "type": "removeParagraphs", "sheet": DOC, "paragraphs": ["p3"] }),
        json!({"type":"setDocPage","sheet":DOC,"color":"#AABBCC"}),
        json!({"type":"insertTable","sheet":DOC,"table":{"id":"extra","columns":[50],"rows":[{"id":"rx","cells":[{"id":"cx","paragraphs":[{"id":"p-cx","style":"Normal"}]}]}]}}),
        json!({"type":"insertTableRows","sheet":DOC,"table":"grid","at":1,"rows":[{"id":"rx","cells":[{"id":"ax","paragraphs":[{"id":"p-ax","style":"Normal"}]},{"id":"bx","paragraphs":[{"id":"p-bx","style":"Normal"}]}]}]}),
        json!({"type":"removeTableRows","sheet":DOC,"table":"grid","rows":["r1"]}),
        json!({"type":"insertTableColumns","sheet":DOC,"table":"grid","at":2,"widths":[30],"cells":[[{"id":"x1","paragraphs":[{"id":"p-x1","style":"Normal"}]}],[{"id":"x2","paragraphs":[{"id":"p-x2","style":"Normal"}]}]]}),
        json!({"type":"removeTableColumns","sheet":DOC,"table":"grid","at":1,"count":1}),
        json!({"type":"mergeTableCells","sheet":DOC,"table":"grid","from":"a1","to":"b1"}),
        json!({"type":"splitTableCell","sheet":DOC,"cell":"ca2","ids":[{"cell":"b2","paragraph":"p-b2"}]}),
        json!({"type":"setTable","sheet":DOC,"table":"grid","settings":{"indent":10}}),
        json!({"type":"setTableCell","sheet":DOC,"cell":"a1","settings":{"shading":"#FFCC00"}}),
        json!({"type":"restoreDocTable","sheet":DOC,"table":{"id":"grid","columns":[60,60],"rows":[{"id":"r1","cells":[{"id":"a1","paragraphs":[{"id":"p-a1","style":"Normal"}]},{"id":"b1","paragraphs":[{"id":"p-b1","style":"Normal"}]}]},{"id":"r2","cells":[{"id":"ca2","paragraphs":[{"id":"p-ca2","style":"Normal"}],"span":2}]}],"indent":15}}),
        json!({"type":"setSheetTable","sheet":DOC,"table":"linked","formatting":false}),
        json!({"type":"convertSheetTable","sheet":DOC,"block":{"kind":"table","id":"linked","columns":[50],"rows":[{"id":"rr","cells":[{"id":"cc","paragraphs":[{"id":"pp","style":"Normal"}]}]}]}}),
        json!({"type":"setToc","sheet":DOC,"toc":"toc","levels":2}),
        json!({"type":"insertNote","sheet":DOC,"paragraph":"p-a1","at":0,"note":{"id":"n","kind":"foot","paragraphs":[{"id":"nt","style":"Normal"}]}}),
        json!({"type":"restoreDocNote","sheet":DOC,"id":"old-note","at":0,"note":{"id":"old-note","kind":"end","paragraphs":[{"id":"endp","style":"Normal"}]}}),
        json!({"type":"acceptSuggestions","sheet":DOC}),
        json!({"type":"rejectSuggestions","sheet":DOC}),
        json!({"type":"setCommentRange","sheet":DOC,"thread":"review-thread","from":{"paragraph":"p1","at":0},"to":{"paragraph":"p1","at":0}}),
        json!({"type":"restoreDocPage","sheet":DOC,"width":1000}),
        json!({"type":"setDocPart","sheet":DOC,"part":"header","paragraphs":[{"id":"head","style":"Normal","runs":[]}]}),
        json!({ "type": "setDoc", "sheet": DOC,
            "paragraphs": [{ "id": "p1", "style": "Title", "runs": [{ "text": "Sales" }] }] }),
        json!({ "type": "renameSheet", "sheet": TWO, "name": "Numbers" }),
        json!({ "type": "removeSheet", "sheet": TWO }),
        json!({ "type": "clearCells", "sheet": ONE, "ranges": [area("A3:A5"), area("C4")] }),
        json!({ "type": "setFormat", "sheet": ONE, "range": area("C3:D8"),
            "format": { "bold": true } }),
        json!({ "type": "clearFormat", "sheet": ONE, "range": area("C3:D8") }),
        json!({ "type": "setBorders", "sheet": ONE, "range": area("C3:D8"),
            "borders": { "top": pen } }),
        json!({ "type": "merge", "sheet": ONE, "range": area("C3:D4"), "how": "all" }),
        json!({ "type": "unmerge", "sheet": ONE, "range": area("C3:D8") }),
        json!({ "type": "clearSelection", "sheet": ONE, "ranges": [area("C3:D8")],
            "mode": "all" }),
        json!({ "type": "setNote", "sheet": ONE, "row": 6, "col": 3, "text": "Hi" }),
        json!({ "type": "mergeAndCenter", "sheet": ONE, "range": area("C3:D4") }),
        json!({ "type": "applyBorderPreset", "sheet": ONE, "range": area("C3:D8"),
            "preset": "outside", "pen": pen }),
        json!({ "type": "applyCellStyle", "sheet": ONE, "range": area("C3:D8"),
            "style": { "type": "good" } }),
        json!({ "type": "setConditionalRule", "sheet": ONE, "rule": rule }),
        json!({ "type": "removeConditionalRule", "sheet": ONE, "id": "cr1" }),
        json!({ "type": "moveConditionalRule", "sheet": ONE, "id": "cr1", "to": 0 }),
        json!({ "type": "clearConditionalRules", "sheet": ONE, "ranges": [area("A3:A8")] }),
        json!({ "type": "clearFilterCriteria", "sheet": TWO }),
        json!({ "type": "setFilterSort", "sheet": TWO,
            "sort": { "column": 1, "ascending": false } }),
        json!({ "type": "reapplyFilter", "sheet": TWO }),
        json!({ "type": "addStyledTable", "sheet": ONE, "id": "t2", "range": area("R3:S8"),
            "name": "More", "hasHeader": true, "style": { "color": "#336699" } }),
        json!({ "type": "deleteTableRows", "table": "t1", "start": 2, "end": 3 }),
        json!({ "type": "deleteTableColumns", "table": "t1", "start": 5, "end": 5 }),
        json!({ "type": "pasteRange", "sheet": ONE, "at": at("C6"), "source": clip,
            "mode": "formulas" }),
        json!({ "type": "insertCopiedCells", "sheet": ONE, "at": at("C6"), "source": clip,
            "shift": "down" }),
        json!({ "type": "pasteValidations", "sheet": ONE, "at": at("D6"),
            "source": area("C1:C2"),
            "validations": [{ "range": area("C1:C2"), "rule": validation }] }),
        json!({ "type": "pasteSheet", "id": "sheet-4", "snapshot": snapshot }),
        json!({ "type": "setCheckboxes", "sheet": ONE, "ranges": [area("D3:D8")],
            "enabled": true }),
        json!({ "type": "toggleCheckboxes", "sheet": ONE, "ranges": [area("D3:D8")] }),
        json!({ "type": "setDrawing", "sheet": ONE, "drawing": { "id": "d2",
            "placement": { "type": "overCells", "anchor": anchor("C9"),
                "width": 40, "height": 40 },
            "content": { "type": "textBox", "text": "Two" } } }),
        json!({ "type": "moveDrawing", "sheet": ONE, "id": "d1",
            "placement": { "type": "overCells", "anchor": anchor("D12"),
                "width": 60, "height": 60 } }),
        json!({ "type": "reorderDrawing", "sheet": ONE, "id": "d1", "to": 0 }),
        json!({ "type": "removeDrawing", "sheet": ONE, "id": "d1" }),
        json!({ "type": "setPivotTable", "sheet": ONE, "pivot": pivot }),
        json!({ "type": "removePivotTable", "sheet": ONE, "id": "p1" }),
        json!({ "type": "setSlicer", "sheet": ONE, "slicer": slicer }),
        json!({ "type": "removeSlicer", "sheet": ONE, "id": "s1" }),
        json!({ "type": "setComponent", "sheet": ONE, "component": component }),
        json!({ "type": "moveComponent", "sheet": ONE, "id": "k1",
            "placement": { "type": "inRange", "range": area("N5:O8") } }),
        json!({ "type": "setComponentFallback", "sheet": ONE, "id": "k1",
            "fallback": { "altText": "KPI" } }),
        json!({ "type": "removeComponent", "sheet": ONE, "id": "k1" }),
        json!({ "type": "setPageSetup", "sheet": ONE, "setup": setup }),
        json!({ "type": "setSheetRightToLeft", "sheet": ONE, "enabled": true }),
        json!({ "type": "setPrintAreas", "sheet": ONE, "areas": [area("A3:D8")] }),
        json!({ "type": "addPrintArea", "sheet": ONE, "area": area("C3:D8") }),
        json!({ "type": "setPageBreak", "sheet": ONE, "row": 6, "column": 3,
            "enabled": true }),
        json!({ "type": "resetPageBreaks", "sheet": ONE }),
        json!({ "type": "setPrintTitles", "sheet": ONE,
            "rows": { "start": 2, "end": 3 }, "columns": { "start": 2, "end": 3 } }),
        json!({ "type": "setHeaderFooter", "sheet": ONE, "headerFooter": header_footer }),
        json!({ "type": "setDefinedName", "definition": { "id": "n2", "name": "Here",
            "sheet": ONE, "refersTo": "=$C$3:$D$8+Data!B3", "anchor": at("C3") } }),
        json!({ "type": "removeDefinedName", "id": "n1" }),
        json!({ "type": "setCalculationMode", "mode": "manual" }),
        json!({ "type": "calculateWorkbook" }),
        json!({ "type": "calculateSheet", "sheet": ONE }),
        json!({ "type": "sortData", "sheet": ONE, "range": area("C3:D8"),
            "options": { "axis": "rows",
                "keys": [{ "index": 3, "order": { "type": "values", "ascending": true } }] } }),
        json!({ "type": "removeDuplicates", "sheet": ONE, "range": area("C3:D8"),
            "columns": [3], "hasHeader": false }),
        json!({ "type": "setDataValidation", "sheet": ONE, "range": area("C3:D8"),
            "rule": validation }),
        json!({ "type": "splitTextToColumns", "sheet": ONE, "range": area("C3:C8"),
            "delimiters": [{ "type": "comma" }], "overwrite": true }),
        json!({ "type": "flashFill", "sheet": ONE, "source": area("C3:C8"),
            "outputColumn": 3 }),
        json!({ "type": "addOutlineGroup", "sheet": ONE, "group": { "id": "g2",
            "axis": "columns", "start": 2, "end": 3, "collapsed": false } }),
        json!({ "type": "removeOutlineGroup", "sheet": ONE, "id": "g1" }),
        json!({ "type": "setOutlineCollapsed", "sheet": ONE, "id": "g1", "collapsed": true }),
        json!({ "type": "groupLines", "sheet": ONE, "axis": "rows", "start": 3, "end": 5,
            "id": "g3" }),
        json!({ "type": "ungroupLines", "sheet": ONE, "axis": "rows", "start": 10, "end": 11,
            "id": "g4" }),
        json!({ "type": "clearOutline", "sheet": ONE }),
        json!({ "type": "autoOutline", "sheet": ONE, "range": area("A3:A11"), "id": "g5" }),
        json!({ "type": "setOutlineLevel", "sheet": ONE, "axis": "rows", "level": 1 }),
        json!({ "type": "setColumnWidth", "sheet": ONE, "start": 2, "end": 3, "width": 80 }),
        json!({ "type": "setRowHeight", "sheet": ONE, "start": 2, "end": 3, "height": 30 }),
        json!({ "type": "hideColumns", "sheet": ONE, "start": 2, "end": 3 }),
        json!({ "type": "showColumns", "sheet": ONE, "start": 2, "end": 3 }),
        json!({ "type": "hideRows", "sheet": ONE, "start": 2, "end": 3 }),
        json!({ "type": "showRows", "sheet": ONE, "start": 2, "end": 3 }),
        json!({ "type": "freeze", "sheet": ONE, "rows": 3, "columns": 3 }),
        json!({ "type": "setSheetSize", "sheet": ONE, "rows": 1_048_576, "columns": 16_384 }),
        json!({ "type": "setSheetColor", "sheet": ONE, "color": "#ff0000" }),
        json!({ "type": "hideSheet", "sheet": TWO }),
        json!({ "type": "showSheet", "sheet": TWO }),
        json!({ "type": "moveSheet", "sheet": ONE, "to": 1 }),
        json!({ "type": "duplicateSheet", "sheet": ONE, "id": "sheet-5" }),
        json!({ "type": "insertRows", "sheet": ONE, "at": 5, "count": 2 }),
        json!({ "type": "insertColumns", "sheet": ONE, "at": 3, "count": 2 }),
        json!({ "type": "deleteRows", "sheet": ONE, "start": 5, "end": 6 }),
        json!({ "type": "deleteColumns", "sheet": ONE, "start": 2, "end": 3 }),
        json!({ "type": "insertCells", "sheet": ONE, "range": area("C3:D4"), "shift": "down" }),
        json!({ "type": "deleteCells", "sheet": ONE, "range": area("C3:D4"), "shift": "up" }),
        json!({ "type": "setLink", "sheet": ONE, "row": 6, "col": 2,
            "url": "https://example.org" }),
        json!({ "type": "addComment", "sheet": ONE, "row": 6, "col": 2, "id": "th2",
            "author": "Sam", "text": "New", "at": 2 }),
        json!({ "type": "replyComment", "thread": "th1", "id": "r2", "author": "Sam",
            "text": "Again", "at": 3 }),
        json!({ "type": "editComment", "id": "r1", "text": "Edited", "at": 4 }),
        json!({ "type": "deleteComment", "id": "r1" }),
        json!({ "type": "resolveThread", "thread": "th1", "resolved": true }),
        json!({ "type": "setFilter", "sheet": TWO, "range": area("A1:B5") }),
        json!({ "type": "setFilterCriteria", "sheet": TWO, "column": 1,
            "criteria": { "hiddenValues": ["3"] } }),
        json!({ "type": "sortRange", "sheet": ONE, "range": area("C3:D8"),
            "keys": [{ "column": 3, "ascending": true }], "hasHeader": false }),
        json!({ "type": "sortFilter", "sheet": TWO, "column": 1, "ascending": true }),
        json!({ "type": "addTable", "sheet": ONE, "id": "t3", "range": area("U3:V8"),
            "name": "Other", "hasHeader": false }),
        json!({ "type": "removeTable", "table": "t1" }),
        json!({ "type": "renameTable", "table": "t1", "name": "Prices" }),
        json!({ "type": "resizeTable", "table": "t1", "range": area("E1:G8") }),
        json!({ "type": "setTableColumn", "table": "t1", "column": 1, "name": "Cost" }),
        json!({ "type": "setTableStyle", "table": "t1", "style": { "color": "#993333" } }),
        json!({ "type": "addChart", "sheet": ONE, "id": "c2", "spec": chart,
            "anchor": anchor("C10"), "width": 200, "height": 100 }),
        json!({ "type": "updateChart", "chart": "c1", "spec": chart }),
        json!({ "type": "moveChart", "chart": "c1", "anchor": anchor("D12"), "width": 300,
            "height": 200 }),
        json!({ "type": "removeChart", "chart": "c1" }),
        json!({ "type": "replaceWorkbook", "file": usual_core::file::to_json(&version) }),
    ]
    .into_iter()
    .map(op)
    .collect();
    samples.push(redo(book));
    samples
}

/// The structural changes, each valid on [`book`], that the samples are moved past.
fn changes() -> Vec<Op> {
    [
        // On the page: its heading taken out, and the page written again by another.
        json!({ "type": "removeElement", "sheet": PAGE, "element": "u2" }),
        json!({ "type": "setPage", "sheet": PAGE,
            "html": "<main data-uid=\"u1\"><p data-uid=\"u3\">Rewritten</p><p>More</p></main>" }),
        json!({ "type": "setElementStyle", "sheet": PAGE, "element": "u3",
            "styles": { "font-weight": "700" } }),
        json!({ "type": "insertRows", "sheet": ONE, "at": 0, "count": 2 }),
        json!({ "type": "insertRows", "sheet": ONE, "at": 4, "count": 3 }),
        json!({ "type": "deleteRows", "sheet": ONE, "start": 0, "end": 0 }),
        json!({ "type": "deleteRows", "sheet": ONE, "start": 3, "end": 4 }),
        json!({ "type": "insertColumns", "sheet": ONE, "at": 0, "count": 1 }),
        json!({ "type": "insertColumns", "sheet": ONE, "at": 3, "count": 2 }),
        json!({ "type": "deleteColumns", "sheet": ONE, "start": 0, "end": 0 }),
        json!({ "type": "deleteColumns", "sheet": ONE, "start": 2, "end": 2 }),
        json!({ "type": "insertCells", "sheet": ONE, "range": area("C1:D2"), "shift": "down" }),
        json!({ "type": "deleteCells", "sheet": ONE, "range": area("C1:D1"), "shift": "up" }),
        json!({ "type": "insertCells", "sheet": ONE, "range": area("A7:B9"),
            "shift": "right" }),
        json!({ "type": "deleteCells", "sheet": ONE, "range": area("A20:A30"),
            "shift": "left" }),
        json!({ "type": "insertRows", "sheet": TWO, "at": 1, "count": 1 }),
        json!({ "type": "deleteRows", "sheet": TWO, "start": 2, "end": 2 }),
        json!({ "type": "deleteColumns", "sheet": TWO, "start": 0, "end": 0 }),
        json!({ "type": "deleteTableRows", "table": "t1", "start": 1, "end": 1 }),
        json!({ "type": "removeSheet", "sheet": TWO }),
        json!({ "type": "renameSheet", "sheet": TWO, "name": "Figures" }),
        json!({ "type": "removeTable", "table": "t1" }),
        json!({ "type": "removeChart", "chart": "c1" }),
        json!({ "type": "deleteComment", "id": "th1" }),
    ]
    .into_iter()
    .map(op)
    .collect()
}

#[test]
fn every_operation_has_a_sample_valid_on_the_book() {
    let book = book();
    let samples = samples(&book);
    let mut seen = [false; VARIANTS];
    for sample in &samples {
        assert!(!seen[variant(sample)], "two samples of {sample:?}");
        seen[variant(sample)] = true;
        let mut after = book.clone();
        after
            .apply(sample.clone())
            .unwrap_or_else(|e| panic!("{e}: {sample:?}"));
    }
    assert_eq!(samples.len(), VARIANTS);
    // Every kind there is: the schema's list is the engine's, which `tests/reverse.rs` also
    // checks every kind of.
    assert_eq!(VARIANTS, usual_core::schema::op_kinds().len());
}

#[test]
fn every_change_is_valid_on_the_book() {
    let book = book();
    for change in changes() {
        book.clone()
            .apply(change.clone())
            .unwrap_or_else(|e| panic!("{e}: {change:?}"));
    }
}

/// Every operation, moved past every change, is one the engine takes after it: what it acts
/// on is either still there, or it is dropped.
#[test]
fn every_operation_moved_past_every_change_is_taken() {
    let book = book();
    let mut refused = Vec::new();
    for change in changes() {
        let mut after = book.clone();
        after.apply(change.clone()).unwrap();
        for sample in samples(&book) {
            for moved in book.transform(&sample, &change) {
                if let Err(e) = after.clone().apply(moved.clone()) {
                    refused.push(format!(
                        "{e}\n  op:    {sample:?}\n  moved: {moved:?}\n  past:  {change:?}"
                    ));
                }
            }
        }
    }
    assert!(refused.is_empty(), "{}", refused.join("\n"));
}

/// Every operation that acts on a sheet is dropped when that sheet is removed first.
#[test]
fn every_operation_on_a_removed_sheet_is_dropped() {
    let mut book = book();
    // Everything of the samples, on the second sheet, by moving the first's away: the
    // samples name `sheet-1`, which is removed here.
    book.apply(op(
        json!({ "type": "addSheet", "id": "sheet-9", "name": "Spare" }),
    ))
    .unwrap();
    let remove = op(json!({ "type": "removeSheet", "sheet": ONE }));
    let on_workbook = |op: &Op| {
        matches!(
            op,
            Op::AddSheet { .. }
                | Op::PasteSheet { .. }
                | Op::SetCalculationMode { .. }
                | Op::CalculateWorkbook
                | Op::RemoveDefinedName { .. }
                | Op::SetDefinedName { .. }
        )
    };
    for sample in samples(&book) {
        let on_one = serde_json::to_value(&sample).unwrap()["sheet"] == ONE
            || matches!(
                &sample,
                Op::DeleteTableRows { .. }
                    | Op::DeleteTableColumns { .. }
                    | Op::RemoveTable { .. }
                    | Op::RenameTable { .. }
                    | Op::ResizeTable { .. }
                    | Op::SetTableColumn { .. }
                    | Op::SetTableStyle { .. }
                    | Op::UpdateChart { .. }
                    | Op::MoveChart { .. }
                    | Op::RemoveChart { .. }
                    | Op::ReplyComment { .. }
                    | Op::EditComment { .. }
                    | Op::DeleteComment { .. }
                    | Op::ResolveThread { .. }
            );
        let moved = book.transform(&sample, &remove);
        if on_one {
            assert_eq!(moved, vec![], "{sample:?}");
        } else if on_workbook(&sample) || serde_json::to_value(&sample).unwrap()["sheet"] == TWO {
            assert_eq!(moved.len(), 1, "{sample:?}");
        }
    }
}

fn structural(op: &Op) -> bool {
    matches!(
        op,
        Op::InsertRows { .. }
            | Op::InsertColumns { .. }
            | Op::DeleteRows { .. }
            | Op::DeleteColumns { .. }
            | Op::InsertCells { .. }
            | Op::DeleteCells { .. }
            | Op::InsertCopiedCells { .. }
            | Op::DeleteTableRows { .. }
            | Op::DeleteTableColumns { .. }
            | Op::RemoveSheet { .. }
            | Op::RenameSheet { .. }
    )
}

/// A change that moves only some cells of their rows (or columns).
fn moves_cells(op: &Op) -> bool {
    matches!(
        op,
        Op::InsertCells { .. }
            | Op::DeleteCells { .. }
            | Op::InsertCopiedCells { .. }
            | Op::DeleteTableRows { .. }
            | Op::DeleteTableColumns { .. }
    )
}

fn deletes(op: &Op) -> bool {
    matches!(
        op,
        Op::DeleteRows { .. }
            | Op::DeleteColumns { .. }
            | Op::DeleteCells { .. }
            | Op::DeleteTableRows { .. }
    )
}

/// Where applying the moved operation after the change does not end as applying the operation
/// first does, by design (each is said in `docs/decisions/0011-moving-a-change-past-another.md`).
fn differs_by_design(op: &Op, change: &Op) -> bool {
    use Op as O;
    // A page written whole keeps an edit to it it did not see, and of two pages written, the one
    // placed later is kept; two attributes added to one element at once are written in the order
    // they are placed (docs/decisions/0022-editing-pages-as-shown.md).
    let page_op = |op: &Op| {
        matches!(
            op,
            O::SetPage { .. }
                | O::SetElementStyle { .. }
                | O::SetElementText { .. }
                | O::SetElementContent { .. }
                | O::SetElementAttribute { .. }
                | O::SetElementTag { .. }
                | O::InsertElement { .. }
                | O::RemoveElement { .. }
                | O::MoveElement { .. }
                | O::SetPageStyle { .. }
        )
    };
    if page_op(op) && matches!(change, O::SetPage { .. }) {
        return true;
    }
    if matches!(
        op,
        O::SetElementAttribute { .. } | O::SetElementStyle { .. }
    ) && matches!(
        change,
        O::SetElementAttribute { .. } | O::SetElementStyle { .. }
    ) {
        return true;
    }
    match op {
        // A copy of a sheet is of the sheet as it is when it is made; a workbook replaced
        // replaces what was done before it too.
        O::DuplicateSheet { .. } | O::PasteSheet { .. } | O::ReplaceWorkbook { .. } => true,
        // These read the cells to rearrange or fill them: moving cells first changes what
        // they read.
        O::SortData { .. }
        | O::SortRange { .. }
        | O::SortFilter { .. }
        | O::RemoveDuplicates { .. }
        | O::FlashFill { .. }
        | O::SplitTextToColumns { .. }
        | O::AutoOutline { .. } => !matches!(change, O::RemoveSheet { .. } | O::RenameSheet { .. }),
        // A merge keeps its top-left input: deleted first, the next one is kept, not none.
        O::Merge { .. } | O::MergeAndCenter { .. } => deletes(change),
        // Rows inserted among checkboxes get them, as they get the range's format.
        O::SetCheckboxes { .. } => matches!(change, O::InsertRows { .. }),
        // The rules already there that a new one cuts are each written for their piece's first
        // cell: cut before a deletion or after it, a reference of a piece can be to a deleted
        // cell in one order and not in the other.
        O::SetDataValidation { .. } => deletes(change) || moves_cells(change),
        // Copied cells are put down whole.
        O::InsertCopiedCells { .. } | O::PasteValidations { .. } => {
            deletes(change) || moves_cells(change)
        }
        // A table's header row deleted, the next row heads it.
        O::SetTableColumn { .. } => matches!(change, O::DeleteRows { .. }),
        // Borders on the edge of cells that move, and ranges torn by them, are not kept as
        // they were.
        O::SetBorders { .. } | O::ApplyBorderPreset { .. } => {
            moves_cells(change) || deletes(change)
        }
        O::ResizeTable { .. } => moves_cells(change),
        // Two structural changes: moving cells of some columns does not move whole rows, and
        // a formula naming a sheet that is gone keeps the name it had.
        _ if structural(op) => {
            moves_cells(op)
                || moves_cells(change)
                || matches!(op, O::RemoveSheet { .. } | O::RenameSheet { .. })
                || matches!(change, O::RemoveSheet { .. } | O::RenameSheet { .. })
        }
        _ => false,
    }
}

/// What a workbook holds: its file, with formats and borders cell by cell (a file keeps them
/// as rectangles, which the same cells can be cut into in more than one way).
fn contents(book: &Workbook) -> Json {
    let mut file: Json = serde_json::from_str(&usual_core::file::to_json(book)).unwrap();
    for sheet in file["sheets"].as_array_mut().unwrap() {
        let id = sheet["id"].as_str().unwrap().to_owned();
        sheet["formats"] = serde_json::to_value(book.formats(&id).unwrap()).unwrap();
        let borders = serde_json::to_value(book.borders(&id).unwrap()).unwrap();
        sheet["horizontal"] = borders["horizontal"].clone();
        sheet["vertical"] = borders["vertical"].clone();
    }
    file
}

fn apply_all(book: &Workbook, ops: &[Op]) -> Option<Workbook> {
    let mut book = book.clone();
    for op in ops {
        book.apply(op.clone()).ok()?;
    }
    Some(book)
}

/// Moved past a change, an operation does what it would have done had it been made first and
/// the change applied after it: the workbook ends the same, its whole file. (For a structural
/// operation, the change is moved past it in turn.)
#[test]
fn every_operation_moved_past_every_change_does_what_it_meant() {
    let book = book();
    let mut differ = Vec::new();
    let mut compared = 0;
    for change in changes() {
        for sample in samples(&book) {
            if differs_by_design(&sample, &change) {
                continue;
            }
            let moved = book.transform(&sample, &change);
            let mut first = vec![change.clone()];
            first.extend(moved.iter().cloned());
            let mut second = vec![sample.clone()];
            if structural(&sample) {
                second.extend(book.transform_ordered(&change, &sample, false));
            } else {
                second.push(change.clone());
            }
            let (Some(a), Some(b)) = (apply_all(&book, &first), apply_all(&book, &second)) else {
                continue;
            };
            compared += 1;
            let (ja, jb) = (contents(&a), contents(&b));
            if ja != jb {
                let mut paths = Vec::new();
                diff("", &ja, &jb, &mut paths);
                differ.push(format!(
                    "  op:    {sample:?}\n  moved: {moved:?}\n  past:  {change:?}\n  diff:  {}",
                    paths.join("\n         ")
                ));
            }
        }
    }
    assert!(
        differ.is_empty(),
        "{} differ:\n{}",
        differ.len(),
        differ.join("\n")
    );
    assert!(compared > 1500, "only {compared} compared");
}

/// Where two files differ, for the message.
fn diff(path: &str, before: &Json, after: &Json, out: &mut Vec<String>) {
    match (before, after) {
        (Json::Object(old), Json::Object(new)) => {
            for (key, value) in old {
                match new.get(key) {
                    Some(other) => diff(&format!("{path}.{key}"), value, other, out),
                    None => out.push(format!("{path}.{key}: {value} | -")),
                }
            }
            for (key, value) in new {
                if !old.contains_key(key) {
                    out.push(format!("{path}.{key}: - | {value}"));
                }
            }
        }
        (Json::Array(old), Json::Array(new)) if old.len() == new.len() => {
            for (i, (value, other)) in old.iter().zip(new).enumerate() {
                diff(&format!("{path}[{i}]"), value, other, out);
            }
        }
        _ if before != after => {
            let short = |json: &Json| json.to_string().chars().take(200).collect::<String>();
            out.push(format!("{path}: {} | {}", short(before), short(after)));
        }
        _ => {}
    }
}
