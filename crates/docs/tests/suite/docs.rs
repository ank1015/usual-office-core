//! Core document model, UTF-16 text editing, styles, lists, tables, comments, suggestions, and undo.

use serde_json::json;
use usual_docs::{Document, Op, Suggestion};

fn ops(v: serde_json::Value) -> Vec<Op> {
    serde_json::from_value(v).unwrap()
}

#[test]
fn utf16_text_marks_split_join_and_undo() {
    let mut doc = Document::default();
    let initial = doc.to_json();
    let p1 = "p1";

    // Emoji takes 2 UTF-16 code units.
    let rev1 = doc
        .apply(ops(json!([
            {"type": "insertText", "paragraph": p1, "at": 0, "text": "Hi 😀 there"},
            {"type": "formatText", "paragraph": p1, "from": 3, "to": 5, "marks": {"bold": true}},
            {"type": "splitParagraph", "paragraph": p1, "at": 5, "id": "p2"}
        ])))
        .unwrap();
    assert_eq!(doc.view().blocks.len(), 2);

    let rev2 = doc
        .apply(ops(json!([
            {"type": "joinParagraphs", "paragraph": p1},
            {"type": "deleteText", "paragraph": p1, "from": 2, "to": 5}
        ])))
        .unwrap();
    assert_eq!(doc.view().blocks.len(), 1);

    doc.apply(rev2).unwrap();
    assert_eq!(doc.view().blocks.len(), 2);
    doc.apply(rev1).unwrap();
    assert_eq!(doc.to_json(), initial);
}

#[test]
fn tables_lists_comments_and_suggestions_roundtrip_and_undo() {
    let mut doc = Document::default();
    let initial = doc.to_json();
    let p1 = "p1";

    let rev = doc
        .apply(ops(json!([
            {"type": "insertText", "paragraph": p1, "at": 0, "text": "Item one"},
            {"type": "setParagraph", "paragraph": p1, "style": "Heading 1"},
            {"type": "insertTable", "after": p1, "table": {"id": "t1", "columns": [60], "rows": [{"id": "r1", "cells": [{"id": "c1", "paragraphs": [{"id": "tp1", "style": "Normal", "runs": []}]}]}]}},
            {"type": "addComment", "id": "cm1", "author": "Ada", "at": 1.0, "text": "Check", "from": {"paragraph": p1, "at": 0}, "to": {"paragraph": p1, "at": 4}}
        ])))
        .unwrap();
    assert_eq!(doc.view().blocks.len(), 2);
    assert_eq!(doc.comments().len(), 1);

    let mark = Suggestion {
        id: "s1".into(),
        author: "Ada".into(),
        time: 2.0,
    };
    let suggested = doc
        .suggest_edits(
            &ops(json!([{"type": "insertText", "paragraph": p1, "at": 8, "text": "!"}])),
            &mark,
        )
        .unwrap();
    let rev_s = doc.apply(suggested).unwrap();
    doc.apply(rev_s).unwrap();
    doc.apply(rev).unwrap();
    assert_eq!(doc.to_json(), initial);
}
