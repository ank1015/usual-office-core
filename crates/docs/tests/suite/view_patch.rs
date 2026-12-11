//! DOCS-PERF-BOUNDARY-001: the view after plain typing, patched from the view before it,
//! equals the resolved view; anything that could change a derived value elsewhere declines.
use serde_json::{Value as Json, json};
use usual_docs::{Doc, Document, Op, ViewEntry, ViewPart};

fn paragraph(id: &str, text: &str) -> Json {
    json!({ "id": id, "style": "Normal", "runs": [{ "text": text }] })
}

fn document() -> Document {
    let doc: Doc = serde_json::from_value(json!({
        "page": { "width": 612, "height": 792, "margins": { "top": 72, "right": 72, "bottom": 72, "left": 72 } },
        "blocks": [
            { "kind": "toc", "id": "toc", "levels": 2 },
            { "kind": "paragraph", "id": "h1", "style": "Heading 1", "runs": [{ "text": "Introduction" }] },
            { "kind": "paragraph", "id": "l1", "style": "Normal", "list": { "kind": "number", "level": 0 }, "runs": [{ "text": "First" }] },
            { "kind": "paragraph", "id": "l2", "style": "Normal", "list": { "kind": "number", "level": 0 }, "runs": [{ "text": "Second" }] },
            { "kind": "paragraph", "id": "body", "style": "Normal", "runs": [
                { "text": "Text " },
                { "text": "\u{fffc}", "object": { "kind": "note", "note": "n1" } },
                { "text": " more" }
            ] },
            { "kind": "paragraph", "id": "cap", "style": "Caption", "runs": [
                { "text": "Figure " },
                { "text": "\u{fffc}", "object": { "kind": "sequence", "label": "Figure", "value": "" } }
            ] },
            { "kind": "table", "id": "t", "columns": [100], "rows": [
                { "id": "r", "cells": [{ "id": "c", "paragraphs": [paragraph("cell", "In a cell")] }] }
            ] }
        ],
        "header": [paragraph("head", "Header")],
        "footer": [],
        "notes": [{ "id": "n1", "kind": "foot", "paragraphs": [paragraph("np", "A note")] }]
    }))
    .unwrap();
    Document::from_doc(doc, vec![]).unwrap()
}

fn ops(value: Json) -> Vec<Op> {
    serde_json::from_value(value).unwrap()
}

/// Apply `batch`, and if the patch applies, check it against the full view: whether it did.
fn patched(batch: Json) -> bool {
    let mut book = document();
    let mut view = book.view();
    let batch = ops(batch);
    let targets = view.text_edit_targets(&batch);
    book.apply(batch).unwrap();
    let Some(entries) = targets.and_then(|t| book.text_edit_view(&view, &t)) else {
        return false;
    };
    for (part, index, entry) in entries {
        match (part, entry) {
            (ViewPart::Blocks, ViewEntry::Block(b)) => view.blocks[index] = b,
            (ViewPart::Header, ViewEntry::Margin(p)) => view.header[index] = p,
            (ViewPart::Footer, ViewEntry::Margin(p)) => view.footer[index] = p,
            (ViewPart::Notes, ViewEntry::Note(n)) => view.notes[index] = n,
            _ => panic!("an entry outside its part"),
        }
    }
    view.bookmarks.clone_from(&book.doc().bookmarks);
    assert_eq!(view, book.view());
    true
}

#[test]
fn typing_in_any_story_patches_only_its_entry() {
    for (paragraph, at) in [("l2", 3), ("body", 2), ("cell", 0), ("head", 6), ("np", 1)] {
        assert!(
            patched(json!([
                { "type": "insertText", "paragraph": paragraph, "at": at, "text": "ab" },
                { "type": "deleteText", "paragraph": paragraph, "from": at, "to": at + 1 }
            ])),
            "{paragraph}"
        );
    }
    // Deleting plain text after a note reference keeps the note's number.
    assert!(patched(
        json!([{ "type": "deleteText", "paragraph": "body", "from": 6, "to": 9 }])
    ));
}

#[test]
fn edits_that_can_change_derived_values_resolve_the_whole_view() {
    for batch in [
        // A heading's text is its TOC entry.
        json!([{ "type": "insertText", "paragraph": "h1", "at": 0, "text": "x" }]),
        // Removing a note reference renumbers notes.
        json!([{ "type": "deleteText", "paragraph": "body", "from": 4, "to": 6 }]),
        // A caption's number is derived.
        json!([{ "type": "insertText", "paragraph": "cap", "at": 0, "text": "x" }]),
        // An inserted object.
        json!([{ "type": "insertText", "paragraph": "l1", "at": 0, "text": "\u{fffc}",
                 "marks": { "object": { "kind": "sequence", "label": "Table", "value": "" } } }]),
        // Anything but text.
        json!([{ "type": "splitParagraph", "paragraph": "l1", "at": 2, "id": "l3" }]),
    ] {
        assert!(!patched(batch.clone()), "{batch}");
    }
}

#[test]
fn formatting_text_patches_only_its_entry() {
    for batch in [
        // A list paragraph's label stays as it is.
        json!([{ "type": "formatText", "paragraph": "l1", "from": 0, "to": 3, "marks": { "bold": true } }]),
        json!([{ "type": "formatText", "paragraph": "l2", "from": 0, "to": 6, "marks": { "bold": true } }]),
        // Across a note reference, which keeps its number.
        json!([{ "type": "formatText", "paragraph": "body", "from": 0, "to": 9,
                 "marks": { "italic": true, "color": "#FF0000" } }]),
        json!([{ "type": "formatText", "paragraph": "cell", "from": 0, "to": 2,
                 "marks": { "characterStyle": "Strong" } }]),
        // Formatting and typing in a header.
        json!([
            { "type": "formatText", "paragraph": "head", "from": 0, "to": 6, "marks": { "size": 20 } },
            { "type": "insertText", "paragraph": "head", "at": 0, "text": "x" }
        ]),
        json!([{ "type": "formatText", "paragraph": "np", "from": 0, "to": 1,
                 "marks": { "link": "https://example.com" } }]),
    ] {
        assert!(patched(batch.clone()), "{batch}");
    }
    // A heading's entry in the table of contents is resolved with the whole view.
    assert!(!patched(json!([
        { "type": "formatText", "paragraph": "h1", "from": 0, "to": 6, "marks": { "bold": true } }
    ])));
}

fn patched_plan(batch: Json) -> bool {
    let mut book = document();
    let mut view = book.view();
    let batch = ops(batch);
    let plan = view.view_patch_plan(&batch);
    book.apply(batch).unwrap();
    let Some(entries) = plan.and_then(|p| book.patch_view(&view, &p)) else {
        return false;
    };
    for (part, index, entry) in entries {
        match (part, entry) {
            (ViewPart::Blocks, ViewEntry::Block(b)) => view.blocks[index] = b,
            (ViewPart::Header, ViewEntry::Margin(p)) => view.header[index] = p,
            (ViewPart::Footer, ViewEntry::Margin(p)) => view.footer[index] = p,
            (ViewPart::Notes, ViewEntry::Note(n)) => view.notes[index] = n,
            _ => panic!("an entry outside its part"),
        }
    }
    view.page = book.doc().page.clone();
    view.bookmarks.clone_from(&book.doc().bookmarks);
    assert_eq!(view, book.view());
    true
}

#[test]
fn non_structural_paragraph_table_comment_and_settings_edits_patch_incrementally() {
    for batch in [
        // Paragraph layout formatting preserves list labels.
        json!([{ "type": "setParagraph", "paragraph": "l2", "settings": { "align": "center", "indentLeft": 36 } }]),
        // Local table & cell formatting.
        json!([{ "type": "setTable", "table": "t", "settings": { "align": "center", "columns": [200] } }]),
        json!([{ "type": "setTableCell", "cell": "c", "settings": { "shading": "#FFEEAA" } }]),
        // Comment ops don't need full Doc::view().
        json!([{
            "type": "addComment",
            "thread": "th1",
            "anchor": "body",
            "from": { "paragraph": "body", "at": 0 },
            "to": { "paragraph": "body", "at": 4 },
            "id": "c1",
            "author": "Alice",
            "at": 1000,
            "text": "Check this"
        }]),
        // Non-section page setup.
        json!([{ "type": "setDocPage", "settings": { "width": 595, "height": 842 } }]),
    ] {
        assert!(patched_plan(batch.clone()), "{batch}");
    }
    // Changing style or list still falls back to full view resolution.
    for batch in [
        json!([{ "type": "setParagraph", "paragraph": "body", "style": "Heading 1" }]),
        json!([{ "type": "setParagraph", "paragraph": "body", "settings": { "list": { "kind": "bullet", "level": 0 } } }]),
        json!([{ "type": "setNoteOptions", "kind": "foot", "options": { "format": "lowerRoman", "start": 1, "restart": "continuous", "placement": "pageBottom" } }]),
    ] {
        assert!(!patched_plan(batch.clone()), "{batch}");
    }
}
