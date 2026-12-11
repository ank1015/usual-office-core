use super::*;

const CHANGE: &str = r#"{
  "id": "c1",
  "author": { "id": "u1", "kind": "person", "name": "Ana" },
  "time": { "unixMs": 1765190400000, "utcOffsetMinutes": 60 },
  "parts": [
    { "kind": "book", "ops": [{ "type": "renameTab", "id": "t1", "name": "Plan" }] },
    { "kind": "sheets", "ops": [{ "type": "renameSheet", "sheet": "s1", "name": "Plan" }] }
  ]
}"#;

#[test]
fn a_change_reads_its_parts() {
    let change = RawChange::from_json(CHANGE).unwrap();
    assert_eq!(change.parts.len(), 2);
    assert_eq!(change.id, "c1");
    assert_eq!(change.parts[0].kind(), "book");
    assert_eq!(change.parts[1].target(), "sheets");
    assert!(change.parts[1].ops_raw().get().starts_with('['));
}

#[test]
fn a_part_is_open_to_any_kind() {
    let part = RawPart::from_json_str(
        r#"{ "kind": "kanban", "tab": "k1", "ops": [{ "type": "move" }], "ifRevision": { "card1": 3 } }"#,
    )
    .unwrap();
    assert_eq!(part.kind(), "kanban");
    assert_eq!(part.target(), "k1");
    assert_eq!(part.if_revision.as_ref().unwrap()["card1"], 3);
    let bad = |json: &str| RawPart::from_json_str(json).is_err();
    assert!(bad(r#"{ "kind": "", "ops": [] }"#));
    assert!(bad(r#"{ "kind": "book", "tab": "t", "ops": [] }"#));
    assert!(bad(r#"{ "kind": "x", "ops": {} }"#));
    assert!(bad(r#"{ "kind": "x", "ops": [], "other": 1 }"#));
    assert!(bad(
        r#"{ "kind": "x", "ops": [], "ifRevision": { "a": 1.5 } }"#
    ));
}

#[test]
fn the_envelope_is_checked() {
    let bad = |from: &str, to: &str| RawChange::from_json(&CHANGE.replace(from, to)).unwrap_err();
    assert_eq!(bad(r#""id": "c1""#, r#""id": """#).code, "invalid_value");
    assert_eq!(bad("1765190400000", "1.5").code, "invalid_value");
    assert_eq!(
        bad(r#""utcOffsetMinutes": 60"#, r#""utcOffsetMinutes": 900"#).code,
        "invalid_value"
    );
    assert_eq!(
        bad(r#""name": "Ana""#, r#""name": """#).code,
        "invalid_value"
    );
    let none = r#"{"id":"c","author":{"id":"u","kind":"agent","name":"A"},"time":{"unixMs":0,"utcOffsetMinutes":0},"parts":[]}"#;
    assert_eq!(
        RawChange::from_json(none).unwrap_err().code,
        "invalid_value"
    );
}

/// Each engine's `TabEngine::KIND` is the kind of the part that carries its operations, as the
/// engines' conformance suites (`crates/*/tests/conformance.rs`) expect.
#[test]
fn each_engine_s_kind_is_its_part_s_kind() {
    use usual_base::TabEngine;
    let engines = [
        (usual_docs::Document::KIND, true),
        (usual_sheets::Sheets::KIND, false),
        (usual_canvas::Canvas::KIND, true),
        (usual_slides::Deck::KIND, true),
    ];
    for (kind, tab) in engines {
        let json = if tab {
            format!(r#"{{ "kind": "{kind}", "tab": "t1", "ops": [] }}"#)
        } else {
            format!(r#"{{ "kind": "{kind}", "ops": [] }}"#)
        };
        let part = RawPart::from_json_str(&json).unwrap();
        assert_eq!(part.kind(), kind);
    }
}
