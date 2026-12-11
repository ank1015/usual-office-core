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
fn a_change_reads_and_writes_its_parts() {
    let change = Change::from_json(CHANGE).unwrap();
    assert_eq!(change.parts.len(), 2);
    let again = Change::from_json(&serde_json::to_string(&change).unwrap()).unwrap();
    assert_eq!(again.id, "c1");
    assert!(matches!(&again.parts[1], Part::Sheets { ops } if ops.len() == 1));
}

#[test]
fn the_envelope_is_checked() {
    let bad = |from: &str, to: &str| Change::from_json(&CHANGE.replace(from, to)).unwrap_err();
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
    assert_eq!(Change::from_json(none).unwrap_err().code, "invalid_value");
}

#[test]
fn the_reverse_runs_the_parts_backwards() {
    let change = Change::from_json(CHANGE).unwrap();
    let reverse = change.reversed(vec![
        Part::Book { ops: vec![] },
        Part::Sheets { ops: vec![] },
    ]);
    assert_eq!(reverse.id, "c1:undo");
    assert!(matches!(reverse.parts[0], Part::Sheets { .. }));
    assert_eq!(reverse.time, change.time);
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
