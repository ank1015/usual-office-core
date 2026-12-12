//! The tally in a workbook, natively: one change across a document and a tally, refused as a
//! whole, undone and linked to; and the engine conformance suite every built-in engine passes.

use usual_base::{LinkAddress, LinkScalar, LinkValue, TabEngine};
use usual_book::{ApplyChangeOptions, Book, EngineKind, EngineRegistry, WorkbookRuntime};
use usual_example_custom_engine::Tally;

const BOOK: &str = r#"{ "id": "w1", "name": "Votes", "timezone": "UTC", "tabs": [
  { "id": "d1", "kind": "document", "name": "Notes" },
  { "id": "t1", "kind": "tally", "name": "Votes" }
] }"#;

fn change(id: &str, parts: &str) -> String {
    format!(
        r#"{{ "id": "{id}", "author": {{ "id": "bot", "kind": "agent", "name": "Bot" }},
        "time": {{ "unixMs": 0, "utcOffsetMinutes": 0 }}, "parts": [{parts}] }}"#
    )
}

fn workbook() -> WorkbookRuntime {
    let registry = EngineRegistry::new()
        .with(EngineKind::with_json::<usual_docs::Document>())
        .with(EngineKind::with_json::<Tally>());
    let mut wb = WorkbookRuntime::new(Book::from_json(BOOK).unwrap(), registry);
    wb.mount_new("document", Some("d1")).unwrap();
    wb.mount_new(Tally::KIND, Some("t1")).unwrap();
    wb
}

#[test]
fn a_change_spans_a_document_and_a_tally() {
    let mut wb = workbook();
    let applied = wb
        .apply_change_json(
            &change(
                "c1",
                r#"{ "kind": "tally", "tab": "t1", "ops": [{ "type": "add", "counter": "yes", "by": 3 }] },
                   { "kind": "document", "tab": "d1", "ops": [{ "type": "insertText", "paragraph": "p1", "at": 0, "text": "Counted." }] }"#,
            ),
            &ApplyChangeOptions::default(),
        )
        .unwrap();
    assert_eq!(wb.engine::<Tally>(Some("t1")).unwrap().counters["yes"], 3);

    // A refused part leaves both as they were.
    let refused = wb.apply_change_json(
        &change(
            "c2",
            r#"{ "kind": "document", "tab": "d1", "ops": [{ "type": "insertText", "paragraph": "p1", "at": 0, "text": "More. " }] },
               { "kind": "tally", "tab": "t1", "ops": [{ "type": "add", "counter": "yes", "by": -10 }] }"#,
        ),
        &ApplyChangeOptions::default(),
    );
    assert!(refused.is_err());
    assert!(wb.tab_json("d1").unwrap().contains("Counted."));
    assert!(!wb.tab_json("d1").unwrap().contains("More."));

    // The reverse undoes both.
    wb.apply_change_json(&applied.reverse_json, &ApplyChangeOptions::default())
        .unwrap();
    assert!(wb.engine::<Tally>(Some("t1")).unwrap().counters.is_empty());
    assert!(!wb.tab_json("d1").unwrap().contains("Counted."));
}

#[test]
fn another_tab_links_to_a_count() {
    let mut wb = workbook();
    wb.apply_change_json(
        &change(
            "c1",
            r#"{ "kind": "tally", "tab": "t1", "ops": [{ "type": "set", "counter": "no", "value": 7 }] }"#,
        ),
        &ApplyChangeOptions::default(),
    )
    .unwrap();
    let value = wb
        .link_value(
            "t1",
            &LinkAddress::Anchor {
                anchor: "no".into(),
            },
        )
        .unwrap();
    assert!(
        matches!(value, LinkValue::Value { value: LinkScalar::Number(n), .. } if (n - 7.0).abs() < f64::EPSILON)
    );
}

#[test]
fn the_tally_conforms() {
    use serde_json::json;
    use usual_base::conformance::{Batch, Fixture, LinkCase, Links, run};
    let fixture = Fixture::new(Tally::KIND)
        .batch(Batch::new(
            "count",
            json!([{ "type": "add", "counter": "yes", "by": 2 }, { "type": "add", "counter": "no", "by": 1 }]),
        ))
        .batch(Batch::new(
            "reset",
            json!([{ "type": "set", "counter": "no", "value": null }, { "type": "add", "counter": "yes", "by": 5 }]),
        ))
        .links(Links::Source {
            part: None,
            resolve: vec![LinkCase::anchor(None, "yes")],
            missing: vec![LinkCase::anchor(None, "no")],
        });
    run::<Tally>(&fixture);
}
