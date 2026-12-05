//! Pages: tabs of HTML of their own, which read the workbook's sheets (decisions 0020, 0021).

use serde_json::json;
use usual_core::{
    Author, Clock, ENGINE_VERSION, Envelope, Error, Op, SheetKind, SummaryItem, Value, Workbook,
};

const SHEET: &str = "sheet-1";
const PAGE: &str = "page-1";

fn op(value: serde_json::Value) -> Op {
    serde_json::from_value(value).unwrap()
}

fn range(start_row: u32, start_col: u32, end_row: u32, end_col: u32) -> serde_json::Value {
    json!({ "startRow": start_row, "startCol": start_col, "endRow": end_row, "endCol": end_col })
}

/// A change of these operations.
fn envelope(ops: Vec<Op>) -> Envelope {
    Envelope {
        id: "e1".into(),
        device: "d".into(),
        count: 0,
        time: Clock {
            unix_ms: 0.0,
            utc_offset_minutes: 0.0,
        },
        author: Author {
            id: "a".into(),
            name: "Ann".into(),
        },
        engine: ENGINE_VERSION.into(),
        ops,
        undo: false,
    }
}

/// A workbook with a sheet of figures (A1:B3) and a page.
fn book() -> Workbook {
    let mut book = Workbook::new();
    for (row, (label, value)) in [("Revenue", "1200"), ("Costs", "400"), ("Profit", "=B1-B2")]
        .into_iter()
        .enumerate()
    {
        let row = u32::try_from(row).unwrap();
        for (col, input) in [label, value].into_iter().enumerate() {
            book.apply(Op::SetCell {
                sheet: SHEET.into(),
                row,
                col: u32::try_from(col).unwrap(),
                input: input.into(),
            })
            .unwrap();
        }
    }
    book.apply(op(
        json!({ "type": "addTab", "id": PAGE, "name": "Report", "kind": "html" }),
    ))
    .unwrap();
    book.apply(op(json!({ "type": "setPage", "sheet": PAGE,
        "html": "<h1>Figures</h1><p class=\"figures\"></p>" })))
        .unwrap();
    book
}

#[test]
fn a_page_is_a_tab_with_its_html_and_no_cells() {
    let book = book();
    let tabs = book.sheets();
    assert_eq!(tabs[1].kind, SheetKind::Html);
    assert_eq!(tabs[1].name, "Report");
    let page = book.page(PAGE).unwrap();
    // Its elements have IDs (decision 0022).
    assert_eq!(
        page.html,
        "<h1 data-uid=\"u1\">Figures</h1><p data-uid=\"u2\" class=\"figures\"></p>"
    );
    assert!(book.cells(PAGE).unwrap().is_empty());
    // A new page is empty.
    let mut more = book.clone();
    more.apply(op(
        json!({ "type": "addTab", "id": "page-2", "name": "Page2", "kind": "html" }),
    ))
    .unwrap();
    assert_eq!(more.page("page-2").unwrap().html, "");
    // A sheet added as a tab is a sheet.
    more.apply(op(
        json!({ "type": "addTab", "id": "sheet-2", "name": "Sheet2", "kind": "sheet" }),
    ))
    .unwrap();
    assert_eq!(more.sheets()[3].kind, SheetKind::Sheet);
    assert!(matches!(more.page("sheet-2"), Err(Error::NotAPage(_))));
}

#[test]
fn what_is_done_to_cells_is_refused_on_a_page() {
    let mut book = book();
    let before = book.clone();
    for refused in [
        json!({ "type": "setCell", "sheet": PAGE, "row": 0, "col": 0, "input": "x" }),
        json!({ "type": "insertRows", "sheet": PAGE, "at": 0, "count": 1 }),
        json!({ "type": "setFormat", "sheet": PAGE, "range": range(0, 0, 0, 0), "format": { "bold": true } }),
        json!({ "type": "setColumnWidth", "sheet": PAGE, "start": 0, "end": 0, "width": 90 }),
        json!({ "type": "addChart", "sheet": SHEET, "id": "c1", "spec": { "kind": "column",
            "series": [{ "range": { "sheet": PAGE, "range": range(0, 0, 3, 0) } }] },
            "anchor": { "row": 0, "col": 4, "dx": 0, "dy": 0 }, "width": 300, "height": 200 }),
    ] {
        let error = book.apply(op(refused.clone())).unwrap_err();
        assert_eq!(error.code(), "not_a_grid", "{refused}");
        assert_eq!(book, before);
    }
    // A page's content is set only on a page.
    let error = book
        .apply(op(
            json!({ "type": "setPage", "sheet": SHEET, "html": "<p></p>" }),
        ))
        .unwrap_err();
    assert_eq!(error.code(), "not_a_page");
    let error = book
        .apply(op(json!({ "type": "setPage", "sheet": PAGE,
            "html": "x".repeat(usual_core::MAX_PAGE_HTML_BYTES + 1) })))
        .unwrap_err();
    assert_eq!(error.code(), "invalid_page");
    assert_eq!(book, before);
}

#[test]
fn a_formula_that_names_a_page_gives_ref() {
    let mut book = book();
    book.apply(Op::SetCell {
        sheet: SHEET.into(),
        row: 5,
        col: 0,
        input: "=Report!A1".into(),
    })
    .unwrap();
    let cell = book
        .cells(SHEET)
        .unwrap()
        .into_iter()
        .find(|c| c.row == 5)
        .unwrap();
    assert!(matches!(cell.value, Value::Error(_)), "{:?}", cell.value);
}

#[test]
fn bindings_made_before_they_were_taken_out_are_dropped_as_they_are_read() {
    // A page written whole with bindings (decision 0026): its HTML is kept, its bindings
    // dropped, whatever they named.
    let mut book = book();
    book.apply(op(json!({ "type": "setPage", "sheet": PAGE, "html": "<p>Again</p>",
        "bindings": [{ "name": "figures", "source": { "sheet": "gone", "range": range(0, 1, 2, 1) } }] })))
        .unwrap();
    assert_eq!(
        book.page(PAGE).unwrap().html,
        "<p data-uid=\"u1\">Again</p>"
    );
    // A page's content kept with its bindings, as an undo kept from then puts it back.
    let kept: usual_core::Page = serde_json::from_value(json!({ "html": "<p>Kept</p>",
        "bindings": [{ "name": "figures", "source": { "sheet": SHEET, "range": range(0, 1, 2, 1) } }] }))
        .unwrap();
    assert_eq!(kept.html, "<p>Kept</p>");
    assert_eq!(
        serde_json::to_value(&kept).unwrap(),
        json!({ "html": "<p>Kept</p>" })
    );
    assert!(serde_json::from_value::<usual_core::Page>(json!({ "html": "", "other": 1 })).is_err());
    // A binding set on its own changes nothing, is said as nothing, and has nothing to undo.
    let before = book.clone();
    let summarized = book
        .apply_envelope_summarized(envelope(vec![op(json!({ "type": "setPageBinding",
            "sheet": PAGE, "name": "profit",
            "source": { "sheet": SHEET, "range": range(2, 1, 2, 1) } }))]))
        .unwrap();
    assert_eq!(book, before);
    assert!(summarized.applied.reverse.is_empty());
    assert!(summarized.summary.items.is_empty());
    book.apply(op(
        json!({ "type": "setPageBinding", "sheet": "gone", "name": "x", "source": null }),
    ))
    .unwrap();
    assert_eq!(book, before);
    // Moved past another change, it goes; another moved past it is as it was.
    let binding =
        op(json!({ "type": "setPageBinding", "sheet": PAGE, "name": "x", "source": null }));
    let past = op(json!({ "type": "insertRows", "sheet": SHEET, "at": 0, "count": 2 }));
    assert!(book.transform(&binding, &past).is_empty());
    assert_eq!(book.transform(&past, &binding), std::slice::from_ref(&past));
}

#[test]
fn a_page_is_renamed_moved_coloured_hidden_copied_and_removed_as_a_sheet_is_and_undone() {
    let mut book = book();
    for change in [
        json!({ "type": "renameSheet", "sheet": PAGE, "name": "Summary" }),
        json!({ "type": "moveSheet", "sheet": PAGE, "to": 0 }),
        json!({ "type": "setSheetColor", "sheet": PAGE, "color": "#C8571B" }),
        json!({ "type": "hideSheet", "sheet": PAGE }),
        json!({ "type": "showSheet", "sheet": PAGE }),
        json!({ "type": "duplicateSheet", "sheet": PAGE, "id": "page-2" }),
    ] {
        book.apply(op(change)).unwrap();
    }
    let tabs = book.sheets();
    let names: Vec<_> = tabs.iter().map(|t| (t.name.as_str(), t.kind)).collect();
    assert_eq!(
        names,
        [
            ("Summary", SheetKind::Html),
            ("Copy of Summary", SheetKind::Html),
            ("Sheet1", SheetKind::Sheet)
        ]
    );
    assert_eq!(book.page("page-2").unwrap(), book.page(PAGE).unwrap());
    // A sheet's name is a page's too.
    let error = book
        .apply(op(
            json!({ "type": "addSheet", "id": "sheet-9", "name": "summary" }),
        ))
        .unwrap_err();
    assert_eq!(error.code(), "duplicate_sheet_name");
    // Removed, and put back as it was.
    let before = book.clone();
    let applied = book
        .apply_with_reverse(op(json!({ "type": "removeSheet", "sheet": PAGE })))
        .unwrap();
    assert!(book.page(PAGE).is_err());
    book.apply_ops_with_reverse(applied.reverse).unwrap();
    assert_eq!(
        usual_core::file::to_json(&book),
        usual_core::file::to_json(&before)
    );
}

#[test]
fn the_last_visible_tab_may_be_a_page() {
    let mut book = book();
    book.apply(op(json!({ "type": "removeSheet", "sheet": SHEET })))
        .unwrap();
    assert_eq!(book.sheets().len(), 1);
    let error = book
        .apply(op(json!({ "type": "hideSheet", "sheet": PAGE })))
        .unwrap_err();
    assert_eq!(error.code(), "last_visible_sheet");
}

#[test]
fn changes_to_a_page_are_said_as_a_page_s() {
    let book = book();
    let said = |ops: Vec<Op>| {
        let summarized = book
            .clone()
            .apply_envelope_summarized(envelope(ops))
            .unwrap();
        summarized
            .summary
            .items
            .into_iter()
            .map(|item| match item {
                SummaryItem::Other { text, .. } => text,
                SummaryItem::Cells { .. } => "cells".into(),
            })
            .collect::<Vec<_>>()
    };
    assert_eq!(
        said(vec![op(
            json!({ "type": "setPage", "sheet": PAGE, "html": "<p>Hi</p>" })
        )]),
        ["Changed the page Report"]
    );
    assert_eq!(
        said(vec![op(
            json!({ "type": "addTab", "id": "p2", "name": "Notes", "kind": "html" })
        )]),
        ["Inserted the page Notes"]
    );
    assert_eq!(
        said(vec![op(
            json!({ "type": "renameSheet", "sheet": PAGE, "name": "Sum" })
        )]),
        ["Renamed the page Report to Sum"]
    );
}

fn html(book: &Workbook) -> String {
    book.page(PAGE).unwrap().html
}

#[test]
fn an_element_is_edited_and_undone_by_itself() {
    let mut book = book();
    let applied = book
        .apply_with_reverse(op(
            json!({ "type": "setElementStyle", "sheet": PAGE, "element": "u1",
            "styles": { "color": "#0f7c41", "font-size": "32px" } }),
        ))
        .unwrap();
    assert_eq!(
        html(&book),
        "<h1 data-uid=\"u1\" style=\"color: #0f7c41; font-size: 32px\">Figures</h1><p data-uid=\"u2\" class=\"figures\"></p>"
    );
    // Undone by its element's tag put back, not the page.
    assert!(matches!(
        applied.reverse.as_slice(),
        [Op::SetElementTag { .. }]
    ));
    // An agent writes the page again, keeping the heading; undoing the style then changes only
    // the heading of the agent's page.
    book.apply(op(json!({ "type": "setPage", "sheet": PAGE,
        "html": "<h1 data-uid=\"u1\" style=\"color: #0f7c41; font-size: 32px\">Figures</h1><p>New</p>" })))
        .unwrap();
    book.apply_ops_with_reverse(applied.reverse).unwrap();
    assert_eq!(
        html(&book),
        "<h1 data-uid=\"u1\">Figures</h1><p data-uid=\"u2\">New</p>"
    );
}

#[test]
fn elements_are_inserted_moved_and_removed() {
    let mut book = book();
    book.apply(op(
        json!({ "type": "insertElement", "sheet": PAGE, "id": "k1", "before": "u2",
        "html": "<section><h2>More</h2></section>" }),
    ))
    .unwrap();
    book.apply(op(
        json!({ "type": "moveElement", "sheet": PAGE, "element": "u1", "parent": "k1" }),
    ))
    .unwrap();
    assert_eq!(
        html(&book),
        "<section data-uid=\"k1\"><h2 data-uid=\"k1-1\">More</h2><h1 data-uid=\"u1\">Figures</h1></section><p data-uid=\"u2\" class=\"figures\"></p>"
    );
    let before = book.clone();
    let applied = book
        .apply_with_reverse(op(
            json!({ "type": "removeElement", "sheet": PAGE, "element": "k1" }),
        ))
        .unwrap();
    assert_eq!(html(&book), "<p data-uid=\"u2\" class=\"figures\"></p>");
    book.apply_ops_with_reverse(applied.reverse).unwrap();
    assert_eq!(html(&book), html(&before));
    for refused in [
        json!({ "type": "setElementText", "sheet": PAGE, "element": "nope", "text": "x" }),
        json!({ "type": "setElementAttribute", "sheet": PAGE, "element": "u2", "name": "data-uid", "value": "x" }),
        json!({ "type": "setElementStyle", "sheet": PAGE, "element": "u2", "styles": { "color": "red; x" } }),
        json!({ "type": "insertElement", "sheet": PAGE, "id": "u2", "html": "<p></p>" }),
        json!({ "type": "setElementStyle", "sheet": SHEET, "element": "u1", "styles": {} }),
    ] {
        assert!(
            book.clone().apply(op(refused.clone())).is_err(),
            "{refused}"
        );
    }
}

#[test]
fn a_page_written_at_the_same_time_as_an_edit_keeps_the_edit() {
    let book = book();
    let edit =
        op(json!({ "type": "setElementText", "sheet": PAGE, "element": "u1", "text": "Revenue" }));
    let written = op(json!({ "type": "setPage", "sheet": PAGE,
        "html": "<h1 data-uid=\"u1\">Figures</h1><p data-uid=\"u2\">Rewritten</p>" }));
    // The edit placed first: the page, moved past it, has it too.
    let moved = book.transform(&written, &edit);
    let mut after = book.clone();
    after.apply(edit.clone()).unwrap();
    for op in moved {
        after.apply(op).unwrap();
    }
    assert_eq!(
        html(&after),
        "<h1 data-uid=\"u1\">Revenue</h1><p data-uid=\"u2\">Rewritten</p>"
    );
    // The page placed first: the edit is made in it, its element there.
    let mut other = book.clone();
    other.apply(written.clone()).unwrap();
    for op in book.transform(&edit, &written) {
        other.apply(op).unwrap();
    }
    assert_eq!(html(&other), html(&after));
    // An edit to an element removed at the same time is dropped.
    let removed = op(json!({ "type": "removeElement", "sheet": PAGE, "element": "u1" }));
    assert!(book.transform(&edit, &removed).is_empty());
}

#[test]
fn sites_are_allowed_taken_out_and_undone_by_themselves() {
    let mut book = book();
    let allow = |domain: &str| op(json!({ "type": "allowDomain", "domain": domain }));
    let applied = book.apply_with_reverse(allow("CDN.jsdelivr.net.")).unwrap();
    assert!(applied.changed.workbook);
    book.apply(allow("*.example.com")).unwrap();
    book.apply(allow("cdn.jsdelivr.net")).unwrap();
    book.apply(allow("example.com")).unwrap();
    assert_eq!(
        book.allowed_domains(),
        ["cdn.jsdelivr.net", "example.com", "*.example.com"]
    );
    book.apply(op(
        json!({ "type": "removeDomain", "domain": "example.com" }),
    ))
    .unwrap();

    // Undoing the first leaves the site allowed since.
    book.apply_ops_with_reverse(applied.reverse).unwrap();
    assert_eq!(book.allowed_domains(), ["*.example.com"]);
    let taken = book
        .apply_with_reverse(op(
            json!({ "type": "removeDomain", "domain": "*.example.com" }),
        ))
        .unwrap();
    assert!(book.allowed_domains().is_empty());
    book.apply_ops_with_reverse(taken.reverse).unwrap();
    assert_eq!(book.allowed_domains(), ["*.example.com"]);

    for refused in [
        "localhost",
        "printer.local",
        "db.internal",
        "router.lan",
        "nas.home.arpa",
        "192.168.1.1",
        "[::1]",
        "*",
        "*.com",
        "com",
        "exa mple.com",
        "https://example.com",
    ] {
        let error = book.apply(allow(refused)).unwrap_err();
        assert_eq!(error.code(), "invalid_domain", "{refused}");
    }
    for n in 1..64 {
        book.apply(allow(&format!("s{n}.example.org"))).unwrap();
    }
    let error = book.apply(allow("one-more.example.org")).unwrap_err();
    assert_eq!(error.code(), "invalid_domain");
}

#[test]
fn a_comment_is_on_an_element_and_stays_when_it_is_taken_out() {
    let mut book = book();
    let add = |id: &str, element: &str| {
        op(
            json!({ "type": "addComment", "sheet": PAGE, "row": 0, "col": 0, "id": id,
            "author": "Ann", "text": "Bigger?", "at": 1.0, "element": element }),
        )
    };
    book.apply(add("c1", "u1")).unwrap();
    book.apply(op(
        json!({ "type": "replyComment", "thread": "c1", "id": "c2",
        "author": "Claude", "text": "Done", "at": 2.0 }),
    ))
    .unwrap();
    let threads = book.comments(PAGE).unwrap();
    assert_eq!(threads.len(), 1);
    assert_eq!(threads[0].element.as_deref(), Some("u1"));
    assert_eq!(threads[0].messages.len(), 2);

    // Not on an element the page has, nor on a cell of a page, nor on an element of a sheet.
    assert_eq!(
        book.clone().apply(add("c3", "bad id!")).unwrap_err().code(),
        "invalid_comment"
    );
    let on_cell = op(
        json!({ "type": "addComment", "sheet": PAGE, "row": 0, "col": 0, "id": "c4",
        "author": "Ann", "text": "x", "at": 1.0 }),
    );
    assert_eq!(
        book.clone().apply(on_cell).unwrap_err().code(),
        "not_a_grid"
    );
    let on_sheet = op(
        json!({ "type": "addComment", "sheet": SHEET, "row": 0, "col": 0, "id": "c5",
        "author": "Ann", "text": "x", "at": 1.0, "element": "u1" }),
    );
    assert_eq!(
        book.clone().apply(on_sheet).unwrap_err().code(),
        "not_a_page"
    );

    book.apply(op(
        json!({ "type": "removeElement", "sheet": PAGE, "element": "u1" }),
    ))
    .unwrap();
    assert_eq!(book.comments(PAGE).unwrap().len(), 1);
    // Kept in its file.
    let opened = usual_core::file::from_json(&usual_core::file::to_json(&book)).unwrap();
    assert_eq!(opened.comments(PAGE).unwrap(), book.comments(PAGE).unwrap());
}
