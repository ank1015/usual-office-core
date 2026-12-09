use serde_json::json;

use super::*;

fn attrs(pairs: &[(&str, &str)]) -> Vec<(String, String)> {
    pairs
        .iter()
        .map(|(n, v)| ((*n).to_owned(), (*v).to_owned()))
        .collect()
}

fn op(value: serde_json::Value) -> ProtoOp {
    serde_json::from_value(value).expect("operation")
}

fn write(attrs: &mut Vec<(String, String)>, set: &[(String, Option<String>)]) {
    for (name, value) in set {
        match (attrs.iter().position(|(n, _)| n == name), value) {
            (Some(at), Some(v)) => attrs[at].1.clone_from(v),
            (Some(at), None) => {
                attrs.remove(at);
            }
            (None, Some(v)) => attrs.push((name.clone(), v.clone())),
            (None, None) => {}
        }
    }
}

#[test]
fn prototype_attributes_and_interaction_ops_reverse_cleanly() {
    let element = attrs(&[
        (
            "data-uo-interactions",
            r#"[{"id":"j","on":"hover","action":"back"}]"#,
        ),
        ("data-uo-on", "click"),
        ("data-uo-action", "navigate:f2"),
    ]);
    let list = parse_attributes(&element);
    assert_eq!(list.len(), 2);
    assert_eq!(list[0].trigger, Trigger::Click);
    assert_eq!(list[0].target.as_deref(), Some("f2"));

    let mut el = Vec::new();
    let written = apply_to_element(
        &op(json!({"type": "addInteraction", "frame": "f1", "element": "e1", "interaction": {"id": "i1", "trigger": "click", "action": "navigate", "target": "f2"}})),
        &el,
        false,
    )
    .unwrap();
    write(&mut el, &written.set);
    assert_eq!(parse_attributes(&el).len(), 1);
    for rev in &written.reverse {
        let back = apply_to_element(rev, &el, false).unwrap();
        write(&mut el, &back.set);
    }
    assert!(el.is_empty());
}
