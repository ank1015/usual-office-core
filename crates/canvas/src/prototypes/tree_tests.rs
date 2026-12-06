//! Interactions on real frame documents.

use serde_json::json;

use super::*;
use crate::components::frame_tests::{attr_of, find_all, page, pass, view};
use crate::html::FrameDoc;

fn op(value: serde_json::Value) -> ProtoOp {
    serde_json::from_value(value).expect("an operation")
}

fn button(d: &FrameDoc) -> String {
    find_all(d, "class", "btn")[0].clone()
}

#[test]
fn canvas_proto_007_operation_on_a_frame_element_and_its_reverse() {
    let mut d = page(r#"<button class="btn">Buy <b>now</b></button>"#);
    let b = button(&d);
    let (written, applied) = pass(&mut d, false, |t| {
        apply_interaction_op(
            t,
            &op(json!({ "type": "setInteractions", "frame": "f", "element": b,
                "interactions": [{ "id": "i1", "trigger": "click", "action": "navigate", "target": "f2" }] })),
            false,
        )
        .expect("applies")
    });
    assert!(applied.changed);
    assert_eq!(attr_of(&d, &b, ATTR_ACTION).as_deref(), Some("navigate:f2"));
    assert_eq!(written.interactions.len(), 1);
    assert_eq!(written.changes[0].kind, "interaction.created");
    let read = view(&mut d, |t| element_interactions(t, &b)).unwrap();
    assert_eq!(read, written.interactions);

    // The operation's own reverse restores the attributes and the reading.
    let source = d.source().to_owned();
    pass(&mut d, false, |t| {
        for reverse in &written.reverse {
            apply_interaction_op(t, reverse, false).expect("the reverse applies");
        }
    });
    assert_ne!(d.source(), source);
    assert_eq!(
        d.source(),
        r#"<!doctype html><html><head></head><body><button class="btn">Buy <b>now</b></button></body></html>"#
    );
    assert!(
        view(&mut d, |t| element_interactions(t, &b))
            .unwrap()
            .is_empty()
    );
}

#[test]
fn canvas_proto_008_refusals_on_a_frame() {
    let mut d = page(r#"<div data-uo-locked="true"><button class="btn">x</button></div>"#);
    let b = button(&d);
    let set = |element: &str| {
        op(
            json!({ "type": "setInteractions", "frame": "f", "element": element,
            "interactions": [{ "id": "i1", "trigger": "click", "action": "back" }] }),
        )
    };
    let before = d.source().to_owned();
    pass(&mut d, false, |t| {
        let e = apply_interaction_op(t, &set(&b), false).expect_err("locked");
        assert_eq!(e.code(), "locked");
    });
    assert_eq!(d.source(), before);
    let mut d = page(r#"<button class="btn">x</button>"#);
    let b = button(&d);
    pass(&mut d, false, |t| {
        assert_eq!(
            apply_interaction_op(t, &set("e999"), false)
                .unwrap_err()
                .code(),
            "not_found"
        );
        assert_eq!(
            apply_interaction_op(t, &set(&b), true).unwrap_err().code(),
            "locked"
        );
        assert_eq!(
            apply_interaction_op(
                t,
                &op(json!({ "type": "setFlowStart", "page": "p", "frame": null })),
                false
            )
            .unwrap_err()
            .code(),
            "invalid_value"
        );
    });
    assert!(view(&mut d, |t| element_interactions(t, "e999")).is_err());
}

#[test]
fn canvas_proto_011_wired_elements_and_labels_from_the_tree() {
    let mut d = page(
        r#"<button class="btn primary" data-uo-on="click" data-uo-action="navigate:f2">  Buy <span>now</span><style>.x{}</style></button>
<a id="menu" data-uo-on="click" data-uo-action="overlay:f3">Menu</a>
<div class="close x" data-uo-on="click" data-uo-action="close-overlay"></div>
<p>not wired</p>"#,
    );
    let wired = view(&mut d, |t| wired_elements(t));
    let labels: Vec<&str> = wired.iter().map(|w| w.label.as_str()).collect();
    assert_eq!(labels, ["\"Buy now\"", "#menu", ".close"]);
    assert!(wired.iter().all(|w| w.interactions.len() == 1));
    assert_eq!(wired[0].element, find_all(&d, "class", "btn primary")[0]);
    let long = "word ".repeat(30);
    let mut d = page(&format!(r#"<p class="long">{long}</p>"#));
    let p = find_all(&d, "class", "long")[0].clone();
    let label = view(&mut d, |t| element_label(t, &p)).unwrap();
    assert_eq!(
        label.chars().count(),
        42,
        "40 characters in quotes: {label}"
    );
    assert!(view(&mut d, |t| element_label(t, "e999")).is_none());
}

#[test]
fn canvas_proto_010_copies_point_at_the_copies() {
    let mut d = page(
        r#"<a data-uo-on="click" data-uo-action="navigate:f2">a</a><b data-uo-interactions='[{"on":"click","action":"overlay:f3"},{"on":"click","action":"navigate:other"}]'>b</b>"#,
    );
    let (written, _) = pass(&mut d, true, |t| {
        remap_frame_targets(t, |f| match f {
            "f2" => Some("f2-copy".to_owned()),
            "f3" => Some("f3-copy".to_owned()),
            _ => None,
        })
    });
    assert_eq!(written.len(), 2);
    assert!(d.source().contains(r#"data-uo-action="navigate:f2-copy""#));
    assert!(d.source().contains("overlay:f3-copy"));
    assert!(d.source().contains("navigate:other"));
}

#[test]
fn canvas_proto_011_source_scan_matches_the_tree() {
    let body = r#"<button class="btn primary" data-uo-on="click" data-uo-action="navigate:f2">  Buy <span>now</span><style>.x{}</style></button>
<a id="menu" data-uo-on="click" data-uo-action="overlay:f3">Menu</a>
<div class="close x" data-uo-on="click" data-uo-action="close-overlay"></div>
<ul><li data-uo-on="click" data-uo-action="navigate:f4">Caf&#233; <template>hidden</template>au lait<li>next</ul>
<img alt="" data-uo-on="click" data-uo-action="back">
<p>not wired</p>"#;
    let mut d = page(body);
    let tree: Vec<(String, Vec<Interaction>)> = view(&mut d, |t| wired_elements(t))
        .into_iter()
        .map(|w| (w.label, w.interactions))
        .collect();
    let source = d.source().to_owned();
    let scanned = wired_in_source(&source);
    let from_source: Vec<(String, Vec<Interaction>)> = scanned
        .iter()
        .map(|w| (w.label.clone(), w.interactions.clone()))
        .collect();
    assert_eq!(from_source, tree);
    assert_eq!(scanned[0].tag, "button");
    assert!(source[scanned[1].start..].starts_with("<a id=\"menu\""));
    assert_eq!(scanned[3].label, "\"Café au lait\"");
    assert!(wired_in_source("<p>none</p>").is_empty());
}

#[test]
fn canvas_proto_011_source_places_are_the_tree_ids() {
    for html in [
        r#"<style>.x{}</style><button data-uo-on="click" data-uo-action="back">Go</button><p><a data-uo-on="click" data-uo-action="back">x</a></p>"#,
        r#"<!doctype html><html><head><title>t</title></head><body><i data-uo-on="click" data-uo-action="back">i</i></body></html>"#,
        r#"Text first<meta charset="utf-8"><b data-uo-on="click" data-uo-action="back">b</b>"#,
    ] {
        let mut d = crate::components::frame_tests::doc(html);
        let tree: Vec<String> = view(&mut d, |t| wired_elements(t))
            .into_iter()
            .map(|w| w.element)
            .collect();
        let ids = crate::doc::from_runs(&d.element_id_runs());
        let source = d.source().to_owned();
        assert_eq!(source_elements(&source), Some(ids.len()), "{source}");
        let from_source: Vec<String> = wired_in_source(&source)
            .into_iter()
            .map(|w| crate::doc::element_id(ids[w.place.expect("a place")]))
            .collect();
        assert_eq!(from_source, tree, "{source}");
    }
    // Some of html, head and body written: no place.
    assert_eq!(source_elements("<body><p>x</p>"), None);
}
