//! Both replicas must reach the same file, including note bodies, table geometry and settings.
use super::{DOC, book, op, samples};
use serde_json::json;
use usual_core::{Op, Workbook, file};

fn concurrent(base: &Workbook, first: &Op, later: &Op) {
    let mut ordered = base.clone();
    ordered.apply(first.clone()).unwrap();
    for change in base.transform(later, first) {
        ordered.apply(change).unwrap();
    }
    let mut optimistic = base.clone();
    optimistic.apply(later.clone()).unwrap();
    for change in base.transform_ordered(first, later, false) {
        optimistic
            .apply(change.clone())
            .unwrap_or_else(|e| panic!("{first:?} before {later:?}: {change:?}: {e}"));
    }
    assert_eq!(
        file::to_json(&ordered),
        file::to_json(&optimistic),
        "{first:?} before {later:?}"
    );
}

#[test]
fn every_document_operation_converges_with_every_other() {
    let mut base = book();
    for value in [
        json!({"type":"setDocPart","sheet":DOC,"part":"header","paragraphs":[{"id":"header-text","style":"Header"}]}),
        json!({"type":"insertNote","sheet":DOC,"at":0,"paragraph":"p-a1","note":{"id":"fn","kind":"foot","paragraphs":[{"id":"fn-text","style":"Normal"}]}}),
    ] {
        base.apply(op(value)).unwrap();
    }
    let mut edits: Vec<_> = samples(&base)
        .into_iter()
        .filter(|edit| {
            serde_json::to_value(edit).unwrap()["sheet"] == DOC
                && !matches!(edit, Op::RemoveSheet { .. })
        })
        .collect();
    for value in [
        json!({"type":"insertText","sheet":DOC,"paragraph":"p-a1","at":0,"text":"x"}),
        json!({"type":"insertText","sheet":DOC,"paragraph":"fn-text","at":0,"text":"x"}),
        json!({"type":"insertText","sheet":DOC,"paragraph":"header-text","at":0,"text":"x"}),
        json!({"type":"deleteText","sheet":DOC,"paragraph":"p-a1","from":0,"to":1}),
        json!({"type":"removeParagraphs","sheet":DOC,"paragraphs":["grid"]}),
        json!({"type":"setDocPage","sheet":DOC,"columns":{"count":2,"spacing":36}}),
        json!({"type":"setDocPage","sheet":DOC,"columns":null}),
        json!({"type":"setDocPage","sheet":DOC,"columns":{"count":3,"spacing":120,"line":true}}),
        json!({"type":"setDocPage","sheet":DOC,"width":300}),
        json!({"type":"setParagraph","sheet":DOC,"paragraph":"p-a1","settings":{"columnBreakBefore":true}}),
        json!({"type":"setDocPage","sheet":DOC,"color":"#0987AB","headerDistance":42}),
        json!({"type":"setTable","sheet":DOC,"table":"grid","settings":{"style":"Table Grid","indent":15}}),
        json!({"type":"setTableCell","sheet":DOC,"cell":"a1","settings":{"shading":"#AABBCC","vAlign":"bottom"}}),
    ] {
        edits.push(op(value));
    }
    for first in &edits {
        for later in &edits {
            concurrent(&base, first, later);
        }
    }
}

#[test]
fn linking_a_range_converges_with_moving_or_renaming_its_source() {
    let base = book();
    for edit in [
        json!({"type":"setSheetTable","sheet":DOC,"table":"linked","ref":"Data!A1:D4"}),
        json!({"type":"insertParagraphs","sheet":DOC,"after":"p2","paragraphs":[{"kind":"sheetTable","id":"new-link","ref":"Data!A1:D4","formatting":false}]}),
    ] {
        let edit = op(edit);
        let source = base.find_sheet("Data").unwrap();
        for change in [
            json!({"type":"insertRows","sheet":source,"at":2,"count":2}),
            json!({"type":"deleteColumns","sheet":source,"start":0,"end":3}),
            json!({"type":"renameSheet","sheet":source,"name":"A writer's data"}),
            json!({"type":"removeSheet","sheet":source}),
        ] {
            let change = op(change);
            concurrent(&base, &edit, &change);
            concurrent(&base, &change, &edit);
        }
    }
}
