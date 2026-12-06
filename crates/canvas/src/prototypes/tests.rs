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

/// Applies the attributes a write computes to a list of attributes.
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

/// Applies an operation to an element's attributes and checks that its reverse puts every
/// interaction attribute back.
fn run(element: &mut Vec<(String, String)>, value: serde_json::Value) -> AttributeWrite {
    let written = apply_to_element(&op(value), element, false).expect("applies");
    let before = element.clone();
    write(element, &written.set);
    let mut undone = element.clone();
    for reverse in &written.reverse {
        let back = apply_to_element(reverse, &undone, false).expect("reverse applies");
        write(&mut undone, &back.set);
    }
    let mut a = undone.clone();
    let mut b = before.clone();
    a.sort();
    b.sort();
    assert_eq!(a, b, "the reverse restores the attributes");
    written
}

fn names(element: &[(String, String)]) -> Vec<&str> {
    let mut names: Vec<&str> = element.iter().map(|(n, _)| n.as_str()).collect();
    names.sort_unstable();
    names
}

#[test]
fn canvas_proto_001_attribute_form_reads_first_then_json() {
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
    assert_eq!(list[1].id.as_deref(), Some("j"));
}

#[test]
fn canvas_proto_001_at_most_20_are_read() {
    let entries: Vec<serde_json::Value> = (0..21)
        .map(|i| json!({ "id": format!("i{i}"), "on": "click", "action": "back" }))
        .collect();
    let element = attrs(&[(
        "data-uo-interactions",
        &serde_json::to_string(&entries).unwrap(),
    )]);
    let list = parse_attributes(&element);
    assert_eq!(list.len(), 20);
    assert_eq!(list[19].id.as_deref(), Some("i19"));
    let single = attrs(&[(
        "data-uo-interactions",
        r#"{"on":"click","action":"close-overlay"}"#,
    )]);
    assert_eq!(parse_attributes(&single).len(), 1);
}

#[test]
fn canvas_proto_002_triggers() {
    let read = |on: &str| {
        parse_attributes(&attrs(&[("data-uo-on", on), ("data-uo-action", "back")])).pop()
    };
    assert_eq!(read("delay:900000").unwrap().delay, Some(600_000));
    assert_eq!(read("delay:12345678"), None);
    assert_eq!(read("delay:"), None);
    assert_eq!(read("key:Space").unwrap().key.as_deref(), Some(" "));
    assert_eq!(read("key:Space").unwrap().trigger_text(), "key:Space");
    assert_eq!(read(&format!("key:{}", "a".repeat(33))), None);
    assert_eq!(read("press").unwrap().trigger, Trigger::Press);
    assert_eq!(read("hover").unwrap().trigger, Trigger::Hover);
}

#[test]
fn canvas_proto_003_actions() {
    let read = |action: &str| {
        parse_attributes(&attrs(&[
            ("data-uo-on", "click"),
            ("data-uo-action", action),
        ]))
        .pop()
    };
    assert_eq!(read("url:javascript:alert(1)"), None);
    assert_eq!(read(&format!("navigate:{}", "a".repeat(65))), None);
    assert!(read(&format!("navigate:{}", "a".repeat(64))).is_some());
    assert_eq!(read("navigate:../../x"), None);
    assert_eq!(
        read("url: https://example.com/a?b ")
            .unwrap()
            .target
            .as_deref(),
        Some("https://example.com/a?b")
    );
    assert_eq!(read("url:https://"), None);
    assert_eq!(read("scroll-to:   "), None);
    assert_eq!(
        read("scroll-to: #pricing ").unwrap().target.as_deref(),
        Some("#pricing")
    );
    assert_eq!(
        read("swap-overlay:menu").unwrap().action,
        Action::SwapOverlay
    );
    assert_eq!(read("close-overlay").unwrap().action, Action::CloseOverlay);
    assert_eq!(read("wiggle:x"), None);
}

#[test]
fn canvas_proto_004_transitions_and_durations() {
    let one = parse_attributes(&attrs(&[
        ("data-uo-on", "click"),
        ("data-uo-action", "back"),
        ("data-uo-transition", "slide-left"),
        ("data-uo-duration", "9000"),
    ]))
    .pop()
    .unwrap();
    assert_eq!(one.transition, Transition::SlideLeft);
    assert_eq!(one.duration, 5000);
}

#[test]
fn canvas_proto_005_overlay_settings() {
    let read = |pairs: &[(&str, &str)]| {
        let mut all = vec![("data-uo-on", "click"), ("data-uo-action", "overlay:menu")];
        all.extend_from_slice(pairs);
        parse_attributes(&attrs(&all))
            .pop()
            .unwrap()
            .overlay
            .unwrap()
    };
    let top = read(&[("data-uo-overlay-position", "top-right")]);
    assert!(!top.backdrop);
    assert!(top.close_outside);
    let anchored = read(&[
        ("data-uo-overlay-position", "anchor"),
        ("data-uo-overlay-offset", "20,99999"),
    ]);
    assert_eq!(anchored.offset, Offset { x: 20, y: 10_000 });
    let centred = read(&[("data-uo-overlay-offset", "20,99999")]);
    assert_eq!(centred.offset, Offset::default());
    assert!(centred.backdrop);
    let bare = read(&[
        ("data-uo-overlay-position", "top-left"),
        ("data-uo-overlay-backdrop", ""),
        ("data-uo-overlay-close-outside", "false"),
    ]);
    assert!(bare.backdrop);
    assert!(!bare.close_outside);
    let json = parse_attributes(&attrs(&[(
        "data-uo-interactions",
        r#"[{"on":"click","action":"overlay:m","position":"anchor","offset":{"x":0,"y":40}},
            {"on":"click","action":"overlay:m","position":"anchor","offset":[1.5,-2.5]}]"#,
    )]));
    assert_eq!(json[0].overlay.unwrap().offset, Offset { x: 0, y: 40 });
    assert_eq!(json[1].overlay.unwrap().offset, Offset { x: 2, y: -2 });
    // Settings are read only for overlays.
    let nav = parse_attributes(&attrs(&[
        ("data-uo-on", "click"),
        ("data-uo-action", "navigate:f"),
        ("data-uo-overlay-position", "anchor"),
    ]));
    assert_eq!(nav[0].overlay, None);
}

#[test]
fn canvas_proto_006_bad_entries_are_dropped_bad_settings_default() {
    let list = parse_attributes(&attrs(&[(
        "data-uo-interactions",
        r#"[{"on":"wiggle","action":"back"},{"on":"click"},{"on":"click","action":"back","transition":"zoom","duration":"x"},{"on":"click","action":"overlay:m","position":"middle"}]"#,
    )]));
    assert_eq!(list.len(), 2);
    assert_eq!(list[0].transition, Transition::Instant);
    assert_eq!(list[0].duration, 300);
    assert_eq!(list[1].overlay.unwrap().position, Position::Center);
    assert!(parse_attributes(&attrs(&[("data-uo-interactions", "not json")])).is_empty());
}

#[test]
fn canvas_proto_006_ids_read_null_when_absent_bad_or_repeated() {
    let list = parse_attributes(&attrs(&[(
        "data-uo-interactions",
        r#"[{"on":"click","action":"back"},{"id":"a b","on":"click","action":"back"},{"id":"x","on":"hover","action":"back"},{"id":"x","on":"press","action":"back"}]"#,
    )]));
    let ids: Vec<Option<&str>> = list.iter().map(|i| i.id.as_deref()).collect();
    assert_eq!(ids, [None, None, Some("x"), None]);
    let read = serde_json::to_value(&list[0]).unwrap();
    assert_eq!(read["id"], serde_json::Value::Null);
}

#[test]
fn canvas_proto_007_one_interaction_writes_the_attribute_form() {
    let mut element = attrs(&[("class", "btn")]);
    run(
        &mut element,
        json!({ "type": "setInteractions", "frame": "f", "element": "e1",
                "interactions": [{ "id": "i1", "trigger": "click", "action": "navigate", "target": "f2" }] }),
    );
    assert_eq!(
        names(&element),
        [
            "class",
            "data-uo-action",
            "data-uo-interaction-id",
            "data-uo-on"
        ]
    );
}

#[test]
fn canvas_proto_007_two_interactions_write_json_and_remove_the_attribute_form() {
    let mut element = attrs(&[("data-uo-on", "click"), ("data-uo-action", "back")]);
    let written = run(
        &mut element,
        json!({ "type": "addInteraction", "frame": "f", "element": "e1",
                "interaction": { "id": "i2", "trigger": "key", "key": "Escape", "action": "close-overlay", "transition": "dissolve" } }),
    );
    assert_eq!(names(&element), ["data-uo-interactions"]);
    assert_eq!(
        element[0].1,
        r#"[{"on":"click","action":"back"},{"id":"i2","on":"key:Escape","action":"close-overlay","transition":"dissolve"}]"#
    );
    assert_eq!(written.interactions.len(), 2);
    assert_eq!(
        written.changes,
        [Change {
            kind: "interaction.created",
            id: "i2".into()
        }]
    );
}

#[test]
fn canvas_proto_007_defaults_left_out_backdrop_at_its_positions_default() {
    let list = vec![
        interaction_from_input(
            &serde_json::from_value(json!({ "id": "a", "trigger": "click", "action": "overlay", "target": "m",
                "overlay": { "position": "anchor", "offset": { "x": 0, "y": 40 }, "backdrop": false } }))
            .unwrap(),
        )
        .unwrap(),
    ];
    let set: Vec<(&str, String)> = canonical_attributes(&list)
        .into_iter()
        .filter_map(|(n, v)| v.map(|v| (n, v)))
        .collect();
    assert_eq!(
        set,
        [
            ("data-uo-on", "click".to_owned()),
            ("data-uo-action", "overlay:m".to_owned()),
            ("data-uo-overlay-position", "anchor".to_owned()),
            ("data-uo-overlay-offset", "0,40".to_owned()),
            ("data-uo-interaction-id", "a".to_owned()),
        ]
    );
}

#[test]
fn canvas_proto_007_canonical_form_reads_back_the_same() {
    let mut element = Vec::new();
    run(
        &mut element,
        json!({ "type": "setInteractions", "frame": "f", "element": "e1", "interactions": [
            { "id": "a", "trigger": "delay", "delay": 900, "action": "swap-overlay", "target": "m", "duration": 120,
              "overlay": { "position": "bottom-left", "closeOutside": false, "backdrop": true } },
            { "id": "b", "trigger": "key", "key": " ", "action": "url", "target": "https://example.com" },
            { "id": null, "trigger": "press", "action": "scroll-to", "target": ".x" }
        ] }),
    );
    let list = parse_attributes(&element);
    let again = canonical_attributes(&list);
    let json = again
        .iter()
        .find(|(n, _)| *n == ATTR_INTERACTIONS)
        .unwrap()
        .1
        .clone()
        .unwrap();
    assert_eq!(json, element[0].1);
    assert_eq!(list[0].overlay.unwrap().position, Position::BottomLeft);
    assert!(list[0].overlay.unwrap().backdrop);
    assert_eq!(list[1].key.as_deref(), Some(" "));
}

#[test]
fn canvas_proto_008_remove_by_index_leaves_no_attributes() {
    let mut element = attrs(&[
        ("id", "x"),
        ("data-uo-on", "click"),
        ("data-uo-action", "back"),
    ]);
    let written = run(
        &mut element,
        json!({ "type": "removeInteraction", "frame": "f", "element": "e1", "at": { "index": 0 } }),
    );
    assert_eq!(names(&element), ["id"]);
    assert_eq!(written.changes[0].kind, "interaction.deleted");
    assert_eq!(written.changes[0].id, "e1#0");
}

#[test]
fn canvas_proto_008_locked_elements_are_refused() {
    let error = apply_to_element(
        &op(
            json!({ "type": "setInteractions", "frame": "f", "element": "e1", "interactions": [] }),
        ),
        &[],
        true,
    )
    .unwrap_err();
    assert_eq!(error.code(), "locked");
}

#[test]
fn canvas_proto_008_invalid_entries_are_refused() {
    let refuse = |interaction: serde_json::Value| {
        apply_to_element(
            &op(json!({ "type": "setInteractions", "frame": "f", "element": "e1", "interactions": [interaction] })),
            &[],
            false,
        )
        .unwrap_err()
    };
    assert_eq!(
        refuse(json!({ "id": "a", "trigger": "click", "action": "url", "target": "javascript:x" }))
            .code(),
        "invalid_value"
    );
    assert_eq!(
        refuse(json!({ "id": "a", "trigger": "delay", "action": "back" })).code(),
        "invalid_value"
    );
    assert_eq!(
        refuse(json!({ "id": "a b", "trigger": "click", "action": "back" })).code(),
        "invalid_value"
    );
    assert_eq!(
        refuse(json!({ "id": "a", "trigger": "click", "action": "back", "transition": "zoom" }))
            .code(),
        "invalid_value"
    );
    let two = apply_to_element(
        &op(json!({ "type": "setInteractions", "frame": "f", "element": "e1", "interactions": [
            { "id": "a", "trigger": "click", "action": "back" }, { "id": "a", "trigger": "hover", "action": "back" }] })),
        &[],
        false,
    )
    .unwrap_err();
    assert_eq!(two.code(), "invalid_value");
    let many: Vec<serde_json::Value> = (0..21)
        .map(|i| json!({ "id": format!("i{i}"), "trigger": "click", "action": "back" }))
        .collect();
    let error = apply_to_element(
        &op(json!({ "type": "setInteractions", "frame": "f", "element": "e1", "interactions": many })),
        &[],
        false,
    )
    .unwrap_err();
    assert_eq!(error.code(), "too_large");
    // A target frame need not exist.
    assert!(
        apply_to_element(
            &op(
                json!({ "type": "setInteractions", "frame": "f", "element": "e1", "interactions": [
                { "id": "a", "trigger": "click", "action": "navigate", "target": "nowhere" }] })
            ),
            &[],
            false,
        )
        .is_ok()
    );
}

#[test]
fn canvas_proto_008_change_and_connect() {
    let mut element = Vec::new();
    run(
        &mut element,
        json!({ "type": "setInteractions", "frame": "f", "element": "e1", "interactions": [
            { "id": "m", "trigger": "click", "action": "overlay", "target": "modal" },
            { "id": "k", "trigger": "key", "key": "Escape", "action": "back" }] }),
    );
    let written = run(
        &mut element,
        json!({ "type": "changeInteraction", "frame": "f", "element": "e1", "at": { "id": "m" },
                "overlay": { "position": "bottom-center" } }),
    );
    let modal = written.interactions[0].overlay.unwrap();
    assert_eq!(modal.position, Position::BottomCenter);
    assert!(
        !modal.backdrop,
        "a backdrop at its default follows the new position"
    );
    assert_eq!(
        written.changes,
        [Change {
            kind: "interaction.changed",
            id: "m".into()
        }]
    );
    let written = run(
        &mut element,
        json!({ "type": "connect", "frame": "f", "element": "e1", "target": "f9", "id": "c" }),
    );
    assert_eq!(written.interactions.len(), 3);
    assert_eq!(written.interactions[2].target.as_deref(), Some("f9"));
    let written = run(
        &mut element,
        json!({ "type": "connect", "frame": "f", "element": "e1", "target": "f8" }),
    );
    assert_eq!(written.interactions.len(), 3);
    assert_eq!(written.interactions[2].target.as_deref(), Some("f8"));
    let error = apply_to_element(
        &op(json!({ "type": "connect", "frame": "f", "element": "e1", "target": "f8" })),
        &[],
        false,
    )
    .unwrap_err();
    assert_eq!(error.code(), "invalid_value");
    let error = apply_to_element(
        &op(json!({ "type": "removeInteraction", "frame": "f", "element": "e1", "at": { "id": "zz" } })),
        &element,
        false,
    )
    .unwrap_err();
    assert_eq!(error.code(), "not_found");
}

#[test]
fn canvas_proto_008_writing_the_same_list_changes_nothing() {
    let mut element = Vec::new();
    run(
        &mut element,
        json!({ "type": "setInteractions", "frame": "f", "element": "e1", "interactions": [
            { "id": "a", "trigger": "click", "action": "back" }] }),
    );
    let written = run(
        &mut element,
        json!({ "type": "setInteractions", "frame": "f", "element": "e1", "interactions": [
            { "id": "a", "trigger": "click", "action": "back" }] }),
    );
    assert!(written.set.is_empty());
    assert!(written.changes.is_empty());
    assert!(written.reverse.is_empty());
}

fn frame(id: &str, x: f64, y: f64, hidden: bool) -> FlowFrame<'_> {
    FlowFrame {
        id,
        name: id,
        x,
        y,
        hidden,
    }
}

#[test]
fn canvas_proto_009_flow_start() {
    let frames = [
        frame("a", 500.0, 0.0, false),
        frame("b", 0.0, 0.0, false),
        frame("c", 0.0, -10.0, true),
    ];
    assert_eq!(
        flow_start(&frames, None),
        Some(FlowStart {
            frame: "b".into(),
            explicit: false
        })
    );
    assert_eq!(
        flow_start(&frames, Some("a")),
        Some(FlowStart {
            frame: "a".into(),
            explicit: true
        })
    );
    assert_eq!(flow_start(&frames, Some("c")).unwrap().frame, "b");
    assert_eq!(flow_start(&[frame("x", 0.0, 0.0, true)], None), None);
}

#[test]
fn canvas_proto_009_set_flow_start() {
    let written = set_flow_start(
        &op(json!({ "type": "setFlowStart", "page": "p", "frame": "a" })),
        None,
        &["a", "b"],
    )
    .unwrap();
    assert_eq!(written.flow_start.as_deref(), Some("a"));
    assert_eq!(written.changes[0].kind, "flow.changed");
    let back = set_flow_start(&written.reverse[0], Some("a"), &["a", "b"]).unwrap();
    assert_eq!(back.flow_start, None);
    let same = set_flow_start(
        &op(json!({ "type": "setFlowStart", "page": "p", "frame": "a" })),
        Some("a"),
        &["a"],
    )
    .unwrap();
    assert!(same.changes.is_empty() && same.reverse.is_empty());
    let error = set_flow_start(
        &op(json!({ "type": "setFlowStart", "page": "p", "frame": "z" })),
        None,
        &["a"],
    )
    .unwrap_err();
    assert_eq!(error.code(), "invalid_value");
}

#[test]
fn canvas_proto_010_copies_remap_targets_inside_the_copy() {
    let element = attrs(&[
        ("data-uo-action", "navigate:f1"),
        (
            "data-uo-interactions",
            r#"[{"on":"click","action":"swap-overlay:f2"},{"on":"hover","action":"overlay:other"},{"on":"press","action":"navigate:f1x"}]"#,
        ),
        ("title", "navigate:f1"),
    ]);
    let map = |id: &str| match id {
        "f1" => Some("g1".to_owned()),
        "f2" => Some("g2".to_owned()),
        _ => None,
    };
    let remapped = remap_targets(&element, map);
    assert_eq!(
        remapped,
        [
            ("data-uo-action".to_owned(), "navigate:g1".to_owned()),
            (
                "data-uo-interactions".to_owned(),
                r#"[{"on":"click","action":"swap-overlay:g2"},{"on":"hover","action":"overlay:other"},{"on":"press","action":"navigate:f1x"}]"#
                    .to_owned()
            ),
        ]
    );
    assert_eq!(remap_value("back", map), None);
}

/// Review regression: non-ASCII text never splits a character, and only real frame targets are
/// rewritten (not selectors, URLs or other fields that look like one).
#[test]
fn canvas_proto_010_remap_is_char_safe_and_reads_only_actions() {
    let map = |id: &str| match id {
        "f1" => Some("g1".to_owned()),
        "x" => Some("y".to_owned()),
        _ => None,
    };
    assert_eq!(remap_value("scroll-to:.café", map), None);
    assert_eq!(remap_value("scroll-to:.overlay:x", map), None);
    assert_eq!(remap_value("url:https://a.b/?navigate:f1", map), None);
    assert_eq!(
        remap_value(" navigate: f1 ", map).as_deref(),
        Some(" navigate: g1 ")
    );
    let json = r#"[{"on":"click","action":"scroll-to:.café .overlay:x","note":"navigate:f1"},{"on":"key:é","action":"navigate:f1","offset":{"action":"navigate:f1"}},{"on":"click","action":"url:https://a.b/?navigate:f1"}]"#;
    let element = attrs(&[
        ("data-uo-interactions", json),
        ("data-uo-action", "scroll-to:#ç?overlay:x"),
    ]);
    let remapped = remap_targets(&element, map);
    assert_eq!(
        remapped,
        [(
            "data-uo-interactions".to_owned(),
            json.replacen(r#""action":"navigate:f1""#, r#""action":"navigate:g1""#, 1)
        )]
    );
    // An escaped action is read as JSON reads it.
    let escaped = attrs(&[(
        "data-uo-interactions",
        r#"{"on":"click","action":"navigate:\u0066\u0031"}"#,
    )]);
    assert_eq!(
        remap_targets(&escaped, map)[0].1,
        r#"{"on":"click","action":"navigate:g1"}"#
    );
}

#[test]
fn canvas_proto_010_missing_targets() {
    let list = parse_attributes(&attrs(&[(
        "data-uo-interactions",
        r#"[{"on":"click","action":"navigate:gone"},{"on":"hover","action":"overlay:here"},{"on":"press","action":"back"}]"#,
    )]));
    assert_eq!(missing_targets(&list, |id| id == "here"), ["gone"]);
}

#[test]
fn canvas_proto_011_prototype_read() {
    let pages = [FlowPage {
        id: "p1",
        name: "Page 1",
        flow_start: None,
        frames: vec![frame("f1", 0.0, 0.0, false), frame("f2", 400.0, 0.0, false)],
    }];
    let list = |pairs: &[(&str, &str)]| parse_attributes(&attrs(pairs));
    let elements = [
        ScannedElement {
            frame: "f1",
            element: "e3",
            label: label("button", None, "  Buy   now ", Some("btn primary")),
            interactions: list(&[("data-uo-on", "click"), ("data-uo-action", "navigate:f2")]),
        },
        ScannedElement {
            frame: "f1",
            element: "e4",
            label: label("a", Some("menu"), "Menu", None),
            interactions: list(&[
                ("data-uo-on", "click"),
                ("data-uo-action", "overlay:f2"),
                ("data-uo-overlay-position", "top-right"),
            ]),
        },
        ScannedElement {
            frame: "f2",
            element: "e9",
            label: label("div", None, "", Some("close x")),
            interactions: list(&[("data-uo-on", "click"), ("data-uo-action", "navigate:gone")]),
        },
    ];
    let read = prototype(&pages, &elements);
    assert_eq!(read.pages[0].start.as_deref(), Some("f1"));
    assert!(!read.pages[0].explicit);
    assert_eq!(read.interactions.len(), 3);
    assert_eq!(read.interactions[0].label, "\"Buy now\"");
    assert_eq!(read.interactions[0].target_name.as_deref(), Some("f2"));
    assert_eq!(read.interactions[1].label, "#menu");
    assert_eq!(
        serde_json::to_value(&read.interactions[1].overlay).unwrap(),
        json!({ "position": "top-right" })
    );
    assert_eq!(read.interactions[2].label, ".close");
    assert_eq!(
        read.interactions[2].problem.as_deref(),
        Some("target frame gone does not exist")
    );
    assert_eq!(label("section", None, "", None), "section");
    assert_eq!(label("p", None, &"x".repeat(50), None).chars().count(), 42);
}
