//! The engine conformance suite (docs/vision.md, Phase 1) on the document engine: every batch
//! below is applied, reversed, redone, checkpointed and applied again on fresh copies, by
//! `usual_base::conformance`.
//!
//! A document takes nothing from a change's context: every ID it creates (paragraphs, tables,
//! rows, cells, bookmarks, comments, notes, suggestions) and every time it keeps (a comment's,
//! a suggestion's) is supplied in the operations (decision 0037). So no batch is marked as
//! creating IDs from the change's ID or reading its time, and the document keeps no edit
//! metadata of its own.

use serde_json::{Value, json};
use usual_base::conformance::{Batch, Fixture, LinkCase, Links, keep, run};
use usual_docs::Document;

/// A 1×1 GIF (the one `tests/suite/assets.rs` uses).
const GIF: &str = "R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";

fn paragraph(id: &str, style: &str, runs: &Value) -> Value {
    json!({ "kind": "paragraph", "id": id, "style": style, "runs": runs })
}

fn cell(id: &str, text: &str) -> Value {
    json!({ "id": id, "paragraphs": [{ "id": format!("{id}-p"), "style": "Normal", "runs": [{ "text": text }] }] })
}

/// A document with a table of contents, headings, a numbered list, a caption, a table, a
/// footnote, a cross-reference, a text box, bookmarks and comments.
fn start() -> String {
    let mut file: Value = serde_json::from_str(&Document::default().to_json()).unwrap();
    file["doc"]["blocks"] = json!([
        { "kind": "toc", "id": "contents", "levels": 3 },
        paragraph("h1", "Heading 1", &json!([{ "text": "Intro😀" }])),
        paragraph("p1", "Normal", &json!([{ "text": "Hello " }, { "text": "world", "bold": true }, { "text": " a😀b" }])),
        paragraph("l1", "Normal", &json!([{ "text": "First" }])),
        paragraph("l2", "Normal", &json!([{ "text": "Second" }])),
        paragraph("cap", "Caption", &json!([{ "text": "Figure " }, { "text": "\u{fffc}", "object": { "kind": "sequence", "label": "Figure", "value": "1" } }])),
        { "kind": "table", "id": "t0", "columns": [60, 60], "rows": [
            { "id": "t0-r", "header": true, "cells": [cell("t0-a", "Region"), cell("t0-b", "Sales")] },
            { "id": "t0-r2", "cells": [cell("t0-c", "North"), cell("t0-d", "7")] }
        ] },
        paragraph("h2", "Heading 2", &json!([{ "text": "More" }])),
        paragraph("p2", "Normal", &json!([{ "text": "Tail text " }, { "text": "\u{fffc}", "object": { "kind": "note", "note": "n0" } }, { "text": " end" }])),
        paragraph("ref", "Normal", &json!([{ "text": "See " }, { "text": "\u{fffc}", "object": { "kind": "reference", "anchor": "bm0", "display": "text", "value": "world" } }])),
        paragraph("host", "Normal", &json!([{ "text": "Box: " }, { "text": "\u{fffc}", "object": { "kind": "shape", "preset": "rect", "height": 72, "width": 144,
            "story": { "id": "box", "paragraphs": [{ "id": "inside", "style": "Normal", "runs": [{ "text": "Box text" }] }] } } }, { "text": " after" }])),
        paragraph("last", "Normal", &json!([{ "text": "The end." }]))
    ]);
    file["doc"]["blocks"][3]["list"] = json!({ "kind": "number", "level": 0 });
    file["doc"]["blocks"][4]["list"] = json!({ "kind": "number", "level": 0 });
    file["doc"]["notes"] = json!([{ "id": "n0", "kind": "foot", "paragraphs": [{ "id": "n0-p", "style": "Footnote Text", "runs": [{ "text": "Footnote" }] }] }]);
    file["doc"]["bookmarks"] = json!([
        { "id": "bm0", "name": "_Ref1", "range": { "from": { "paragraph": "p1", "at": 6 }, "to": { "paragraph": "p1", "at": 11 } } },
        { "id": "bm1", "name": "point", "range": { "from": { "paragraph": "p2", "at": 4 }, "to": { "paragraph": "p2", "at": 4 } } }
    ]);
    file["comments"] = json!([
        { "id": "c0", "from": { "paragraph": "p1", "at": 0 }, "to": { "paragraph": "p1", "at": 5 }, "resolved": false,
          "messages": [{ "id": "c0", "author": "Ann", "at": 1, "text": "Look" }] },
        { "id": "c1", "from": { "paragraph": "p1", "at": 11 }, "to": { "paragraph": "l2", "at": 3 }, "resolved": false,
          "messages": [{ "id": "c1", "author": "Ben", "at": 1, "text": "Span" }] }
    ]);
    file.to_string()
}

fn suggestion(id: &str) -> Value {
    json!({ "id": id, "author": "Ada", "time": 1_765_000_000_000.0_f64 })
}

#[allow(clippy::too_many_lines)]
fn fixture() -> Fixture {
    let mut f = Fixture::new("document").start(start());
    let gif = usual_docs::asset::from_base64(GIF).unwrap();
    let picture = f.asset(&gif);
    f.batch(Batch::new("type text", json!([
        { "type": "insertText", "paragraph": "p1", "at": 15, "text": "!" },
        { "type": "insertText", "paragraph": "last", "at": 0, "text": "Really 😀 " }
    ])))
    .batch(Batch::new("insert text with its own marks", json!([
        { "type": "insertText", "paragraph": "l1", "at": 5, "text": " item", "marks": { "italic": true, "color": "#C00000" } }
    ])))
    .batch(Batch::new("delete text", json!([
        { "type": "deleteText", "paragraph": "last", "from": 0, "to": 7 }
    ])))
    .batch(Batch::new("replace a selection", json!([
        { "type": "deleteText", "paragraph": "h2", "from": 0, "to": 4 },
        { "type": "insertText", "paragraph": "h2", "at": 0, "text": "Details" }
    ])))
    .batch(Batch::new("format text", json!([
        { "type": "formatText", "paragraph": "p1", "from": 0, "to": 5, "marks": { "bold": true, "underline": true } },
        { "type": "formatText", "paragraph": "p1", "from": 6, "to": 11, "marks": { "bold": null, "size": 14.5, "font": "Georgia" } }
    ])))
    .batch(Batch::new("split a paragraph", json!([
        { "type": "splitParagraph", "paragraph": "p1", "at": 6, "id": "p1b" }
    ])))
    .batch(Batch::new("join paragraphs", json!([
        { "type": "joinParagraphs", "paragraph": "p1" }
    ])))
    .batch(Batch::new("paragraph style and settings", json!([
        { "type": "setParagraph", "paragraph": "p2", "style": "Heading 3" },
        { "type": "setParagraph", "paragraph": "last", "settings": { "align": "center", "spaceBefore": 12, "lineSpacing": 1.15, "indentFirst": 18 } }
    ])))
    .batch(Batch::new("lists", json!([
        { "type": "setParagraph", "paragraph": "l2", "settings": { "list": { "kind": "number", "level": 1 } } },
        { "type": "setParagraph", "paragraph": "last", "settings": { "list": { "kind": "bullet", "level": 0 } } },
        { "type": "setParagraph", "paragraph": "l1", "settings": { "list": null } }
    ])))
    .batch(Batch::new("insert paragraphs", json!([
        { "type": "insertParagraphs", "after": "p2", "paragraphs": [
            { "id": "i1", "style": "Heading 2", "runs": [{ "text": "Pasted heading" }] },
            { "id": "i2", "style": "Normal", "list": { "kind": "number", "level": 0 }, "runs": [{ "text": "Pasted item" }] },
            { "id": "i3", "style": "Normal", "runs": [{ "text": "Pasted " }, { "text": "text😀", "bold": true }] }
        ] }
    ])))
    .batch(Batch::new("remove paragraphs", json!([
        { "type": "removeParagraphs", "paragraphs": ["i1", "i3"] }
    ])))
    .batch(Batch::new("named style", json!([
        { "type": "setStyle", "key": "Custom", "definition": { "name": "Custom", "basedOn": "Normal", "outlineLevel": 2, "run": { "bold": true } } },
        { "type": "setParagraph", "paragraph": "i2", "style": "Custom" }
    ])))
    .batch(Batch::new("insert a table", json!([
        { "type": "insertTable", "after": "last", "table": { "id": "t1", "columns": [60, 60, 60], "rows": [
            { "id": "t1-r1", "cells": [cell("t1-a", "A1"), cell("t1-b", "B1"), cell("t1-c", "C1")] },
            { "id": "t1-r2", "cells": [cell("t1-d", "A2"), cell("t1-e", "B2"), cell("t1-f", "C2")] }
        ] } }
    ])))
    .batch(Batch::new("insert and remove table rows", json!([
        { "type": "insertTableRows", "table": "t1", "at": 1, "rows": [
            { "id": "t1-r3", "cells": [cell("t1-g", "A3"), cell("t1-h", "B3"), cell("t1-i", "C3")] }
        ] },
        { "type": "removeTableRows", "table": "t1", "rows": ["t1-r2"] }
    ])))
    .batch(Batch::new("insert table columns", json!([
        { "type": "insertTableColumns", "table": "t1", "at": 3, "widths": [40], "cells": [[cell("t1-j", "D1")], [cell("t1-k", "D3")]] }
    ])))
    .batch(Batch::new("remove table columns", json!([
        { "type": "removeTableColumns", "table": "t1", "at": 0, "count": 1 }
    ])))
    .batch(Batch::new("merge table cells", json!([
        { "type": "mergeTableCells", "table": "t1", "from": "t1-b", "to": "t1-c" }
    ])))
    .batch(Batch::new("split a table cell", json!([
        { "type": "splitTableCell", "cell": "t1-b", "ids": [{ "cell": "t1-m", "paragraph": "t1-m-p" }] }
    ])))
    .batch(Batch::new("table and cell settings", json!([
        { "type": "setTable", "table": "t1", "settings": { "columns": [80, 50, 50], "align": "center", "indent": 6 } },
        { "type": "setTableCell", "cell": "t1-h", "settings": { "shading": "#FFF2CC", "vAlign": "middle" } }
    ])))
    .batch(Batch::new("add, rename and move bookmarks", json!([
        { "type": "addBookmark", "bookmark": { "id": "bm2", "name": "intro", "range": { "from": { "paragraph": "h1", "at": 0 }, "to": { "paragraph": "h1", "at": 5 } } } },
        { "type": "renameBookmark", "id": "bm1", "name": "spot" },
        { "type": "setBookmarkRange", "id": "bm0", "range": { "from": { "paragraph": "p1", "at": 0 }, "to": { "paragraph": "p1", "at": 11 } } }
    ])))
    .batch(Batch::new("remove a bookmark", json!([
        { "type": "removeBookmark", "id": "bm1" }
    ])))
    .batch(Batch::new("add and reply to comments", json!([
        { "type": "addComment", "id": "c2", "from": { "paragraph": "last", "at": 0 }, "to": { "paragraph": "last", "at": 3 }, "author": "Ann", "text": "Why?", "at": 1_765_000_000_000.0_f64 },
        { "type": "replyComment", "thread": "c0", "id": "c0-r1", "author": "Ben", "text": "Agreed", "at": 1_765_000_060_000.0_f64 }
    ])))
    .batch(Batch::new("edit a comment and resolve a thread", json!([
        { "type": "editComment", "id": "c0-r1", "text": "Agreed, fixed", "at": 1_765_000_120_000.0_f64 },
        { "type": "resolveThread", "thread": "c1", "resolved": true }
    ])))
    .batch(Batch::new("delete a reply and a thread", json!([
        { "type": "deleteComment", "id": "c0-r1" },
        { "type": "deleteComment", "id": "c2" }
    ])))
    .batch(Batch::new("suggest an insertion, a deletion and a new paragraph", json!([
        { "type": "insertText", "paragraph": "p2", "at": 0, "text": "New ", "marks": { "inserted": suggestion("s1") } },
        { "type": "formatText", "paragraph": "l2", "from": 0, "to": 3, "marks": { "deleted": suggestion("s2") } },
        { "type": "splitParagraph", "paragraph": "h1", "at": 5, "id": "h1b" },
        { "type": "setParagraph", "paragraph": "h1b", "settings": { "inserted": suggestion("s3") } }
    ])))
    .batch(Batch::new("suggest formatting", json!([
        { "type": "formatText", "paragraph": "ref", "from": 0, "to": 3, "marks": {
            "formatted": [{ "mark": suggestion("s4"), "before": { "italic": null }, "after": { "italic": true } }], "italic": true } }
    ])))
    .batch(Batch::new("accept suggestions", json!([
        { "type": "acceptSuggestions", "ids": ["s1", "s3"] }
    ])))
    .batch(Batch::new("reject every other suggestion", json!([
        { "type": "rejectSuggestions" }
    ])))
    .batch(Batch::new("insert a picture", json!([
        { "type": "insertText", "paragraph": "last", "at": 0, "text": "\u{fffc}",
          "marks": { "object": { "kind": "picture", "format": "gif", "asset": picture, "width": 10, "height": 10 } } }
    ])))
    .batch(Batch::new("insert a footnote and an endnote", json!([
        { "type": "insertNote", "paragraph": "l1", "at": 2, "note": { "id": "n1", "kind": "foot",
            "paragraphs": [{ "id": "n1-p", "style": "Footnote Text", "runs": [{ "text": "Another note" }] }] } },
        { "type": "insertNote", "paragraph": "inside", "at": 3, "note": { "id": "n2", "kind": "end",
            "paragraphs": [{ "id": "n2-p", "style": "Endnote Text", "runs": [{ "text": "At the end" }] }] } }
    ])))
    .batch(Batch::new("note options", json!([
        { "type": "setNoteOptions", "kind": "foot", "options": { "format": "lowerRoman", "start": 3, "restart": "eachPage", "placement": "beneathText" } }
    ])))
    .batch(Batch::new("header and footer", json!([
        { "type": "setDocPart", "part": "header", "paragraphs": [{ "id": "hd1", "style": "Header", "runs": [{ "text": "Quarterly report" }] }] },
        { "type": "setDocPart", "part": "footer", "paragraphs": [{ "id": "ft1", "style": "Footer", "runs": [{ "text": "Confidential" }] }] }
    ])))
    .batch(Batch::new("page setup", json!([
        { "type": "setDocPage", "width": 595.3, "height": 841.9, "margins": { "top": 56.7, "right": 56.7, "bottom": 56.7, "left": 56.7 }, "color": "#FFFFF0" }
    ])))
    .batch(Batch::new("table of contents levels", json!([
        { "type": "setToc", "toc": "contents", "levels": 2 }
    ])))
    .batch(Batch::new("insert a data link", json!([
        { "type": "insertText", "paragraph": "ref", "at": 4, "text": "\u{fffc}", "marks": { "object": {
            "kind": "link", "link": { "file": "source", "at": { "anchor": "abc" }, "shown": "[Source]#Sales" },
            "cached": { "type": "text", "paragraphs": [{ "text": "Seven" }] }, "checked": 1.0 } } }
    ])))
    .batch(Batch::new("refresh, retarget and break a data link", json!([
        { "type": "refreshLink", "object": { "paragraph": "ref", "at": 4 }, "cached": { "type": "text", "paragraphs": [{ "text": "Eight" }] }, "checked": 2 },
        { "type": "setLink", "object": { "paragraph": "ref", "at": 4 }, "link": { "file": "other", "at": { "anchor": "b" }, "shown": "[Other]#B" } }
    ])))
    .batch(Batch::new("break a data link", json!([
        { "type": "breakLink", "object": { "paragraph": "ref", "at": 4 } }
    ])))
    .batch(Batch::new("delete the picture", json!([
        { "type": "deleteText", "paragraph": "last", "from": 0, "to": 1 }
    ])))
    .links(Links::Source {
        part: None,
        resolve: vec![
            LinkCase::anchor(None, "bm0"),
            LinkCase::anchor(None, "bm2"),
            LinkCase::anchor(None, "t0"),
            LinkCase::anchor(None, "t1"),
            LinkCase::anchor(None, "p1"),
            LinkCase::anchor(None, "inside"),
        ],
        missing: vec![
            // Removed by a batch above.
            LinkCase::anchor(None, "bm1"),
            LinkCase::anchor(None, "i1"),
            // A document has anchors, not addresses.
            LinkCase::range(None, "A1:B2"),
        ],
    })
}

#[test]
fn the_document_engine_conforms() {
    let fixture = fixture();
    keep(&fixture, "docs");
    run::<Document>(&fixture);
}
