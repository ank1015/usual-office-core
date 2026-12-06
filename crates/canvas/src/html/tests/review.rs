//! Regressions from the review of the module, by requirement.

use std::fmt::Write;

use serde_json::json;

use crate::html::builder::parse_document;

use super::ops::{doc, try_apply};
use crate::html::FrameDoc;

/// setDocument with `ids` is checked for inline data like any other (CANVAS-AGENT-021).
#[test]
fn canvas_agent_021_set_document_with_ids_is_checked() {
    let mut d = doc("<p>a</p><i>b</i>");
    let html = "<p>a</p><img src=\"data:image/png;base64,iVBORw0KGgo=\">";
    let ids: Vec<String> = d.tree().elements().map(|n| d.id_of(n)).collect();
    let e = try_apply(
        &mut d,
        json!({"type": "setDocument", "html": html, "ids": ids}),
    )
    .unwrap_err();
    assert_eq!(e.code(), "inline_data");
}

/// replaceText's `&lt;` in `find` matches a literal `<` in a quoted value (CANVAS-AGENT-015),
/// with no escape in the source.
#[test]
fn canvas_agent_015_escaped_find_matches_a_literal_angle() {
    let mut d = doc("<p title=\"a<b\">x</p>");
    try_apply(
        &mut d,
        json!({"type": "replaceText", "find": "title=\"a&lt;b\"", "replace": "title=\"c\""}),
    )
    .unwrap();
    assert_eq!(d.source(), "<p title=\"c\">x</p>");
}

/// Time for `f`, against a bound for release builds (debug builds get ten times as long).
fn timed(what: &str, release_ms: u128, f: impl FnOnce()) {
    let t = std::time::Instant::now();
    f();
    let ms = t.elapsed().as_millis();
    let bound = if cfg!(debug_assertions) {
        release_ms * 10
    } else {
        release_ms
    };
    assert!(ms < bound, "{what}: {ms} ms, over {bound} ms");
}

/// Duplicate attributes are found in one look past a few (CANVAS-EL-002).
#[test]
fn canvas_el_002_many_attributes_parse_in_linear_time() {
    let mut src = String::from("<p");
    for i in 0..200_000 {
        write!(src, " a{i}").unwrap();
    }
    src.push_str(" a5>x</p>");
    timed("200,000 attributes", 1000, || {
        let t = parse_document(&src);
        let p = t.elements().find(|&n| t.el(n).is("p")).unwrap();
        assert_eq!(t.el(p).attrs.len(), 200_000);
    });
}

/// No lookup walks the stack of open elements (CANVAS-EL-003).
#[test]
fn canvas_el_003_deep_stacks_parse_in_linear_time() {
    let cases = [
        format!("<table>{}", "x<b>".repeat(100_000)),
        "<b><div></b>x".repeat(100_000),
        format!("<p>{}", "<span><div>".repeat(50_000)),
        format!("{}{}", "<span>".repeat(100_000), "</q>".repeat(100_000)),
    ];
    for src in &cases {
        timed(&src[..12], 1000, || {
            parse_document(src);
        });
    }
}

/// The held text's data URIs are read once (CANVAS-AGENT-021).
#[test]
fn canvas_agent_021_many_data_uris_check_in_linear_time() {
    let mut held = String::new();
    for i in 0..156_000 {
        write!(
            held,
            "<i style=\"background:url(data:image/png;base64,Q{i:07})\"></i>"
        )
        .unwrap();
    }
    held.truncate(held.rfind("<i").unwrap());
    let submitted = held.clone();
    timed("156,000 held data URIs", 1000, || {
        assert!(crate::html::added_inline_data(&submitted, held.as_str()).is_empty());
    });
    // One held only as the start of a longer one is held; one not held is added.
    let held = "url(data:image/png;base64,QUJDRA==)";
    assert!(crate::html::added_inline_data("data:image/png;base64,QUJD\"", held).is_empty());
    assert_eq!(
        crate::html::added_inline_data("data:image/png;base64,QUJE", held).len(),
        1
    );
    assert_eq!(
        crate::html::added_inline_data("DATA:image/png;base64,QUJD", held).len(),
        1
    );
}

/// The element counter never wraps (CANVAS-EL-005).
#[test]
fn canvas_el_005_counter_never_wraps() {
    let mut b = crate::html::Budget::new();
    // A stored counter too high to number the elements: the file is refused.
    let e = FrameDoc::open("<p>x</p>".into(), &[], u32::MAX - 2, &mut b).unwrap_err();
    assert_eq!(e.code(), "invalid_file");
    // At the top, a write that makes an element is refused.
    let (mut d, reset) = FrameDoc::open("<p>x</p>".into(), &[[1, 4]], u32::MAX, &mut b).unwrap();
    assert!(!reset);
    let p = d.id_of(d.tree().elements().nth(3).unwrap());
    let e = try_apply(
        &mut d,
        json!({"type": "insertElements", "to": {"element": p, "place": "after"}, "html": "<i>y</i>"}),
    )
    .unwrap_err();
    assert_eq!(e.code(), "too_large");
    assert!(
        try_apply(
            &mut d,
            json!({"type": "setText", "element": p, "index": 0, "text": "z"})
        )
        .is_ok()
    );
}

/// The parse stops at the element limit (CANVAS-EL-035).
#[test]
fn canvas_el_035_element_limit_stops_the_parse() {
    let src = "<i>".repeat(1_000_000);
    let mut d = doc("<p>x</p>");
    timed("1,000,000 elements", 1000, || {
        let e = try_apply(&mut d, json!({"type": "setDocument", "html": src})).unwrap_err();
        assert_eq!(e.code(), "too_large");
    });
}
