//! Reverses applied after later writes to the same frame: each lands by element id, as if the
//! undone write had never happened, or is refused with `conflict`, and never corrupts.

use std::collections::{BTreeMap, BTreeSet};
use std::fmt::Write;

use serde_json::{Value, json};

use super::ops::{assert_parse_stable, doc, op, try_apply};
use crate::html::doc::common_ends;
use crate::html::{Applied, Budget, ElementOp, Env, FrameDoc, HtmlError, NodeData, NodeId};

const BASE: &str = "<!doctype html><html><head><title>T</title><style>p{color:red}</style></head><body>\n<section id=\"a\"><h1 class=\"t\">Title</h1><p class=\"lead\" title=\"old\">Draft</p><ul><li>one</li><li>two</li><li>three</li></ul></section>\n<section id=\"b\"><p class=\"x\">Other</p><div><span>s</span></div></section>\n</body></html>";

/// The id of the first element matching `tag` (and `class`, when given).
fn find(d: &FrameDoc, tag: &str, nth: usize) -> String {
    super::ops::el(d, tag, nth)
}

/// Applies the reverse in order on a copy; the copy only when every operation applies.
fn apply_all(d: &FrameDoc, ops: &[ElementOp]) -> Result<(FrameDoc, Vec<Applied>), HtmlError> {
    apply_retired(d, ops, &[])
}

/// [`apply_all`] with the frame's retired data (CANVAS-AGENT-021).
fn apply_retired(
    d: &FrameDoc,
    ops: &[ElementOp],
    retired: &[String],
) -> Result<(FrameDoc, Vec<Applied>), HtmlError> {
    let retired: Vec<&str> = retired.iter().map(String::as_str).collect();
    let mut copy = d.clone();
    let mut b = Budget::new();
    let mut env = Env::new(&mut b);
    env.retired = &retired;
    let mut out = Vec::new();
    for o in ops {
        out.push(copy.apply(o, &mut env)?);
    }
    Ok((copy, out))
}

/// Each element's outer source, by id.
fn outers(d: &FrameDoc) -> BTreeMap<u32, String> {
    let t = d.tree();
    t.elements()
        .map(|n| (t.el(n).id, d.source()[t.outer_range(n)].to_string()))
        .collect()
}

/// The ids of `ids`' elements and of their ancestors.
fn with_ancestors(d: &FrameDoc, ids: &BTreeSet<u32>) -> BTreeSet<u32> {
    let t = d.tree();
    let mut out = BTreeSet::new();
    for n in t.elements() {
        if ids.contains(&t.el(n).id) {
            let mut p: Option<NodeId> = Some(n);
            while let Some(x) = p {
                out.insert(t.el(x).id);
                p = t.parent_element(x);
            }
        }
    }
    out
}

/// The tree with each element's attributes sorted, ids left out.
fn canonical(d: &FrameDoc) -> String {
    let t = d.tree();
    let mut out = String::new();
    let mut stack: Vec<(NodeId, usize)> = vec![(0, 0)];
    while let Some((n, depth)) = stack.pop() {
        let line = match &t.node(n).data {
            NodeData::Element(e) => {
                let mut attrs: Vec<String> = e
                    .attrs
                    .iter()
                    .map(|a| format!("{}={:?}", a.name, a.value))
                    .collect();
                attrs.sort();
                format!("<{} {}>", e.name, attrs.join(" "))
            }
            NodeData::Text { text, .. } => format!("{text:?}"),
            NodeData::Comment { text, .. } => format!("<!--{text}-->"),
            _ => String::new(),
        };
        let _ = writeln!(out, "{}{line}", " ".repeat(depth));
        for &c in t.node(n).children.iter().rev() {
            stack.push((c, depth + 1));
        }
    }
    out
}

fn num(id: &str) -> u32 {
    id[1..].parse().unwrap()
}

#[derive(Debug, PartialEq)]
enum Outcome {
    Logical,
    Conflict,
}

/// `a` on the base, then `b` (a later write by someone else), then `a`'s reverse. Checks the
/// result is `b` alone on the base (source, and the ids the base had) or a `conflict`; and in
/// every case that nothing is corrupt.
fn interleave(a: &Value, b: &Value) -> Option<Outcome> {
    let d0 = doc(BASE);
    let mut d1 = d0.clone();
    let ra = try_apply(&mut d1, a.clone()).unwrap_or_else(|e| panic!("{a}: {e}"));
    assert!(ra.changed, "{a} changes the frame");
    undo_after(&d0, &d1, &ra, b, &format!("{a} then {b}"))
}

/// `d1` is `d0` after a write that did `ra`; `b` is a later write. `None` when `b` does not
/// apply or changes nothing.
fn undo_after(
    d0: &FrameDoc,
    d1: &FrameDoc,
    ra: &Applied,
    b: &Value,
    what: &str,
) -> Option<Outcome> {
    let mut d2 = d1.clone();
    let Ok(rb) = try_apply(&mut d2, b.clone()) else {
        return None;
    };
    if !rb.changed {
        return None;
    }
    // What the frame held and lost on the way: a session's retired data.
    let mut retired = crate::html::retired_data(d0.source(), d1.source());
    retired.extend(crate::html::retired_data(d1.source(), d2.source()));
    match apply_retired(&d2, &ra.reverse, &retired) {
        // Undoing a duplicate of a locked element removes a locked element (CANVAS-EL-012),
        // later write or not.
        Err(e) if e.code() == "locked" => {
            assert_eq!(
                apply_retired(d1, &ra.reverse, &retired)
                    .map(|_| ())
                    .unwrap_err()
                    .code(),
                "locked",
                "{what}: {e}"
            );
            None
        }
        Err(e) => {
            assert_eq!(e.code(), "conflict", "{what}: {e}");
            Some(Outcome::Conflict)
        }
        Ok((d3, applied)) => {
            assert_parse_stable(&d3);
            // By id: the reverse removes only elements `a` made and brings back only ones it
            // removed.
            for x in &applied {
                for id in &x.changes.removed {
                    assert!(
                        ra.changes.added.contains(id),
                        "{what}: the reverse removes {id}"
                    );
                }
                for id in &x.changes.added {
                    assert!(
                        ra.changes.removed.contains(id),
                        "{what}: the reverse adds {id}"
                    );
                }
            }
            // Every element the reverse did not touch (wholly outside the bytes it changed, or
            // not changed by it at all) keeps its id and its bytes.
            let mut touched = BTreeSet::new();
            for x in &applied {
                for id in x
                    .changes
                    .added
                    .iter()
                    .chain(&x.changes.removed)
                    .chain(&x.changes.changed)
                {
                    touched.insert(num(id));
                }
            }
            let near = with_ancestors(&d2, &touched)
                .union(&with_ancestors(&d3, &touched))
                .copied()
                .collect::<BTreeSet<u32>>();
            let (p, s) = common_ends(d2.source(), d3.source());
            let end = d2.source().len() - s;
            let t2 = d2.tree();
            let o3 = outers(&d3);
            let t3 = d3.tree();
            let starts: BTreeMap<u32, &str> = t3
                .elements()
                .filter_map(|n| {
                    let e = t3.el(n);
                    e.start
                        .as_ref()
                        .map(|t| (e.id, &d3.source()[t.span.clone()]))
                })
                .collect();
            for n in t2.elements() {
                let e = t2.el(n);
                let r = t2.outer_range(n);
                let apart = r.end <= p || r.start >= end;
                if !apart || near.contains(&e.id) {
                    continue;
                }
                // An element closed by its own end tag keeps all its bytes; one whose end is
                // implied keeps its start tag (it may now reach over what the reverse put back).
                let closes = !matches!(e.name.as_str(), "html" | "head" | "body");
                if closes && e.end.as_ref().is_some_and(|t| t.end == r.end) {
                    assert_eq!(
                        o3.get(&e.id).map(String::as_str),
                        Some(&d2.source()[r]),
                        "{what}: e{} is untouched\nD2 {}\nD3 {}",
                        e.id,
                        d2.source(),
                        d3.source()
                    );
                } else if let Some(t) = e.start.as_ref().filter(|_| closes) {
                    assert_eq!(
                        starts.get(&e.id).copied(),
                        Some(&d2.source()[t.span.clone()]),
                        "{what}: e{} is untouched\nD2 {}\nD3 {}",
                        e.id,
                        d2.source(),
                        d3.source()
                    );
                }
            }
            // And its own reverse takes it back to the later write.
            let redo: Vec<ElementOp> = applied
                .iter()
                .rev()
                .flat_map(|x| x.reverse.clone())
                .collect();
            retired.extend(crate::html::retired_data(d2.source(), d3.source()));
            let (d4, _) =
                apply_retired(&d3, &redo, &retired).unwrap_or_else(|e| panic!("{what}: redo: {e}"));
            assert_eq!(d4.source(), d2.source(), "{what}: redo");
            assert_eq!(
                d4.element_id_runs(),
                d2.element_id_runs(),
                "{what}: redo ids"
            );
            // Logically, as if `a` had never been: `b` alone on the base.
            // (Only for writes whose meaning does not depend on content `a` changed: not for
            // one that writes an element's whole content, copies it or moves it; and not when
            // the two writes meet, where which comes first is a choice.)
            let (pb, sb) = common_ends(d1.source(), d2.source());
            let (p3, s3) = common_ends(d2.source(), d3.source());
            let len2 = d2.source().len();
            let meet = pb <= len2 - s3 && p3 <= len2 - sb;
            let touched_by_a: BTreeSet<&String> = ra
                .changes
                .added
                .iter()
                .chain(&ra.changes.removed)
                .chain(&ra.changes.changed)
                .collect();
            // A structural write on, or next to, an element `a` changed depends on that change.
            let structural = !matches!(
                b["type"].as_str(),
                Some(
                    "setAttribute"
                        | "setClass"
                        | "setStyle"
                        | "setText"
                        | "setHidden"
                        | "setLocked"
                )
            );
            let named: Vec<&str> = b["to"]["element"]
                .as_str()
                .into_iter()
                .chain(b["element"].as_str())
                .chain(
                    b["elements"]
                        .as_array()
                        .into_iter()
                        .flatten()
                        .filter_map(Value::as_str),
                )
                .collect();
            let place_moved = structural
                && named.iter().any(|x| {
                    let parent = d1
                        .node(x)
                        .ok()
                        .and_then(|n| d1.tree().parent_element(n))
                        .map(|p| d1.id_of(p));
                    touched_by_a.contains(&(*x).to_string())
                        || parent.is_some_and(|p| touched_by_a.contains(&p))
                        // or around one: its extent may be what `a` changed
                        || [d0, d1].iter().any(|d| {
                            d.node(x).is_ok_and(|n| {
                                d.tree()
                                    .descendants(n)
                                    .filter(|&c| d.tree().element(c).is_some())
                                    .any(|c| touched_by_a.contains(&d.id_of(c)))
                            })
                        })
                });
            let local = !meet
                && !place_moved
                && !matches!(
                    b["type"].as_str(),
                    Some(
                        "replaceChildren"
                            | "replaceElement"
                            | "moveElements"
                            | "reorderElements"
                            | "duplicateElements"
                    )
                );
            // (And only when `b` does the same on the base as after `a`.)
            let mut d0b = d0.clone();
            let logical = local
                && try_apply(&mut d0b, b.clone()).is_ok_and(|x| {
                    x.changed
                        && x.changes.changed == rb.changes.changed
                        && x.changes.removed == rb.changes.removed
                });
            if !logical {
                return Some(Outcome::Logical);
            }
            // Byte for byte, but for where a restored attribute goes in its tag, or where the
            // later write's own bytes depend on what was around them.
            if d3.source() != d0b.source() {
                assert_eq!(
                    canonical(&d3),
                    canonical(&d0b),
                    "{what}: as if undone first\nD0 {}\nD1 {}\nD2 {}\nD3 {}\nD0B {}",
                    d0.source(),
                    d1.source(),
                    d2.source(),
                    d3.source(),
                    d0b.source()
                );
            }
            let old = d0.next_element_id();
            let t3 = d3.tree();
            let tb = d0b.tree();
            for (n, m) in t3.elements().zip(tb.elements()) {
                let (x, y) = (t3.el(n).id, tb.el(m).id);
                if x < old || y < old {
                    assert_eq!(x, y, "{what}: the base's ids");
                }
            }
            Some(Outcome::Logical)
        }
    }
}

/// The writes undone, each with the element it is on (`None`: none in particular).
fn writes(d: &FrameDoc) -> Vec<(Value, Option<String>)> {
    let h1 = find(d, "h1", 0);
    let p = find(d, "p", 0);
    let ul = find(d, "ul", 0);
    let li1 = find(d, "li", 0);
    let li2 = find(d, "li", 1);
    let li3 = find(d, "li", 2);
    vec![
        (
            json!({"type": "setAttribute", "element": p, "name": "title", "value": "new"}),
            Some(p.clone()),
        ),
        (
            json!({"type": "setAttribute", "element": p, "name": "title", "value": null}),
            Some(p.clone()),
        ),
        (
            json!({"type": "setAttribute", "element": p, "name": "lang", "value": "fr"}),
            Some(p.clone()),
        ),
        (
            json!({"type": "setClass", "element": p, "add": ["big"], "remove": ["lead"]}),
            Some(p.clone()),
        ),
        (
            json!({"type": "setStyle", "element": p, "styles": {"color": "blue"}}),
            Some(p.clone()),
        ),
        (
            json!({"type": "setText", "element": p, "index": 0, "text": "Final"}),
            Some(p.clone()),
        ),
        (
            json!({"type": "setHidden", "elements": [p], "hidden": true}),
            Some(p.clone()),
        ),
        (
            json!({"type": "setLocked", "elements": [p], "locked": true}),
            Some(p.clone()),
        ),
        (
            json!({"type": "setHyperlink", "elements": [h1], "href": "https://example.com"}),
            Some(h1.clone()),
        ),
        (
            json!({"type": "replaceChildren", "element": ul, "html": "<li>new</li>"}),
            Some(ul.clone()),
        ),
        (
            json!({"type": "replaceElement", "element": h1, "html": "<h2>T</h2>"}),
            None,
        ),
        (
            json!({"type": "insertElements", "to": {"element": li1, "place": "after"}, "html": "<li>mid</li>"}),
            Some(li1.clone()),
        ),
        (json!({"type": "removeElements", "elements": [li2]}), None),
        (
            json!({"type": "moveElements", "elements": [li3], "to": {"element": li1, "place": "before"}}),
            Some(li3.clone()),
        ),
        (
            json!({"type": "reorderElements", "elements": [li1], "move": "forward"}),
            Some(li1.clone()),
        ),
        (
            json!({"type": "duplicateElements", "elements": [li1]}),
            Some(li1.clone()),
        ),
        (
            json!({"type": "wrapElements", "elements": [h1]}),
            Some(h1.clone()),
        ),
        (json!({"type": "unwrapElements", "elements": [ul]}), None),
        (
            json!({"type": "setHeadBlock", "html": "<style data-uo-carried>.a{}</style>"}),
            None,
        ),
        (
            json!({"type": "replaceText", "find": "Draft", "replace": "Final", "form": "source"}),
            Some(p.clone()),
        ),
        (
            json!({"type": "setDocument", "html": "<p>all new</p>"}),
            None,
        ),
    ]
}

/// Later writes elsewhere in the frame.
fn elsewhere(d: &FrameDoc) -> Vec<Value> {
    let p = find(d, "p", 1);
    let div = find(d, "div", 0);
    let span = find(d, "span", 0);
    vec![
        json!({"type": "setStyle", "element": p, "styles": {"color": "red"}}),
        json!({"type": "setText", "element": p, "index": 0, "text": "Changed"}),
        json!({"type": "insertElements", "to": {"element": div, "place": "after"}, "html": "<p>added</p>"}),
        json!({"type": "removeElements", "elements": [span]}),
        json!({"type": "setAttribute", "element": div, "name": "data-x", "value": "1"}),
    ]
}

/// Later writes on the same element.
fn same(id: &str) -> Vec<Value> {
    vec![
        json!({"type": "setStyle", "element": id, "styles": {"margin": "0"}}),
        json!({"type": "setAttribute", "element": id, "name": "data-later", "value": "1"}),
        json!({"type": "setAttribute", "element": id, "name": "title", "value": "later"}),
    ]
}

#[test]
fn canvas_el_reverse_after_later_writes() {
    let d = doc(BASE);
    let mut table: Vec<(String, String, Outcome)> = Vec::new();
    for (a, on) in writes(&d) {
        let kind = a["type"].as_str().unwrap().to_string();
        for b in elsewhere(&d) {
            let Some(out) = interleave(&a, &b) else {
                continue;
            };
            // A write elsewhere never stops an undo, but replacing the whole document's.
            if kind == "setDocument" {
                assert_eq!(out, Outcome::Conflict, "{a} then {b}");
            } else {
                assert_eq!(out, Outcome::Logical, "{a} then {b}");
            }
        }
        if let Some(id) = on {
            for b in same(&id) {
                if let Some(out) = interleave(&a, &b) {
                    table.push((kind.clone(), b.to_string(), out));
                }
            }
        }
    }
    // An element-level write lands after a later write on another attribute of its element.
    let logical = |k: &str, later: &str| {
        table
            .iter()
            .any(|(a, b, o)| a == k && b.contains(later) && *o == Outcome::Logical)
    };
    for k in [
        "setAttribute",
        "setClass",
        "setText",
        "setHyperlink",
        "replaceChildren",
        "replaceText",
    ] {
        assert!(logical(k, "data-later"), "{k} after data-later: {table:?}");
    }
    for k in [
        "setStyle",
        "setText",
        "setClass",
        "setHidden",
        "insertElements",
        "replaceText",
    ] {
        assert!(logical(k, "\"title\""), "{k} after title: {table:?}");
    }
    // The same attribute changed since is refused.
    assert!(
        table
            .iter()
            .any(|(a, b, o)| a == "setStyle" && b.contains("margin") && *o == Outcome::Conflict)
    );
}

/// The model builder's case: undoing `setText` after a later `setStyle` on the same element.
#[test]
fn canvas_el_reverse_set_text_after_set_style() {
    let mut d = doc("<p class=\"lead\">Draft</p>");
    let p = find(&d, "p", 0);
    let text = try_apply(
        &mut d,
        json!({"type": "setText", "element": p, "index": 0, "text": "Final"}),
    )
    .unwrap();
    try_apply(
        &mut d,
        json!({"type": "setStyle", "element": p, "styles": {"color": "red"}}),
    )
    .unwrap();
    let (d, _) = apply_all(&d, &text.reverse).unwrap();
    assert_eq!(
        d.source(),
        "<p class=\"lead\" style=\"color: red;\">Draft</p>"
    );
    // And the other way round.
    let mut d = doc("<p class=\"lead\">Draft</p>");
    let style = try_apply(
        &mut d,
        json!({"type": "setStyle", "element": p, "styles": {"color": "red"}}),
    )
    .unwrap();
    assert!(matches!(
        style.reverse[0],
        ElementOp::RestoreAttributes { .. }
    ));
    try_apply(
        &mut d,
        json!({"type": "setText", "element": p, "index": 0, "text": "Final"}),
    )
    .unwrap();
    try_apply(
        &mut d,
        json!({"type": "setAttribute", "element": p, "name": "id", "value": "x"}),
    )
    .unwrap();
    let (d, _) = apply_all(&d, &style.reverse).unwrap();
    assert_eq!(d.source(), "<p class=\"lead\" id=\"x\">Final</p>");
}

/// Undoing twice, or undoing a write whose region was rewritten, is refused.
#[test]
fn canvas_el_reverse_refused_when_its_region_changed() {
    let mut d = doc("<ul><li>one</li><li>two</li></ul>");
    let li = find(&d, "li", 1);
    let removed = try_apply(&mut d, json!({"type": "removeElements", "elements": [li]})).unwrap();
    let (mut once, _) = apply_all(&d, &removed.reverse).unwrap();
    assert_eq!(once.source(), "<ul><li>one</li><li>two</li></ul>");
    let again = apply_all(&once, &removed.reverse).unwrap_err();
    assert_eq!(again.code(), "conflict");
    // A later insert at the same place: the removed element comes back right after the one
    // it followed.
    let li1 = find(&d, "li", 0);
    try_apply(
        &mut d,
        json!({"type": "insertElements", "to": {"element": li1, "place": "after"}, "html": "<li>new</li>"}),
    )
    .unwrap();
    let (back, _) = apply_all(&d, &removed.reverse).unwrap();
    assert_eq!(
        back.source(),
        "<ul><li>one</li><li>two</li><li>new</li></ul>"
    );
    assert_eq!(back.id_of(back.tree().elements().nth(5).unwrap()), li);
    // A later write over the same text.
    let mut t = doc("<p>one</p>");
    let p = find(&t, "p", 0);
    let set = try_apply(
        &mut t,
        json!({"type": "setText", "element": p, "index": 0, "text": "two"}),
    )
    .unwrap();
    try_apply(
        &mut t,
        json!({"type": "setText", "element": p, "index": 0, "text": "three"}),
    )
    .unwrap();
    assert_eq!(apply_all(&t, &set.reverse).unwrap_err().code(), "conflict");
    // The element the region starts at, removed.
    let ul = find(&once, "ul", 0);
    let (_, region) = (ul, removed.reverse.clone());
    let li1 = find(&once, "li", 0);
    try_apply(
        &mut once,
        json!({"type": "removeElements", "elements": [li1]}),
    )
    .unwrap();
    assert_eq!(apply_all(&once, &region).unwrap_err().code(), "conflict");
}

/// A component pass's reverse after a later write elsewhere.
#[test]
fn canvas_el_reverse_component_pass_after_later_write() {
    use crate::components::ElementTree;
    use crate::html::ComponentTree;
    let mut d = doc("<div><p>a</p></div><section><p>b</p></section>");
    let first = find(&d, "p", 0);
    let applied = {
        let mut b = Budget::new();
        let mut env = Env::new(&mut b);
        env.consequential = true;
        let mut t = ComponentTree::new(&mut d, "f", env);
        t.set_attribute(&first, "data-k", Some("1"));
        t.replace(&first, "<p>A</p>");
        t.finish().unwrap()
    };
    let second = find(&d, "p", 1);
    try_apply(
        &mut d,
        json!({"type": "setText", "element": second, "index": 0, "text": "B"}),
    )
    .unwrap();
    let (d3, _) = apply_all(&d, &applied.reverse).unwrap();
    assert_eq!(
        d3.source(),
        "<div><p>a</p></div><section><p>B</p></section>"
    );
    assert_parse_stable(&d3);
}

/// A reverse with a forged region is refused, not applied somewhere else.
#[test]
fn canvas_el_reverse_forged_region_is_refused() {
    let mut d = doc("<p>one</p><p>two</p>");
    let p = find(&d, "p", 0);
    let applied = try_apply(
        &mut d,
        json!({"type": "setText", "element": p, "index": 0, "text": "ONE"}),
    )
    .unwrap();
    let ElementOp::RestoreRegion {
        edit,
        ids,
        region: Some(mut region),
        ..
    } = applied.reverse[0].clone()
    else {
        panic!("{:?}", applied.reverse);
    };
    region.text = "zzz".into();
    let forged = op(json!({
        "type": "restoreRegion",
        "edit": edit,
        "ids": ids,
        "state": "0",
        "region": region,
    }));
    let mut b = Budget::new();
    let mut env = Env::new(&mut b);
    assert_eq!(d.apply(&forged, &mut env).unwrap_err().code(), "conflict");
}

/// Random writes over the corpus, each undone after a random later write (`CANVAS_UNDO_SEED` and `CANVAS_UNDO_N` to
/// run others).
#[test]
fn canvas_el_reverse_after_random_later_writes() {
    use super::parity::corpus;
    use super::roundtrip::{Rng, open, random_op};
    let docs = corpus();
    let held = (
        "held data".to_string(),
        format!(
            "<!doctype html><style>@font-face{{font-family:A;src:url(data:font/woff2;base64,{})}}</style><p>a <img src=\"data:image/png;base64,iVBORw0KGgo=\"> b</p><ul><li>one</li><li>two</li></ul>",
            "d09GMgABAAAA".repeat(400)
        ),
        String::new(),
    );
    let mut rng = Rng(std::env::var("CANVAS_UNDO_SEED").map_or(11, |s| s.parse().unwrap()));
    let (mut logical, mut conflicts) = (0, 0);
    for _ in 0..std::env::var("CANVAS_UNDO_N").map_or(3000, |s| s.parse().unwrap()) {
        // Now and then a frame holding data (a base64 font and image), as a file may.
        let (name, html, _) = if rng.below(8) == 0 {
            &held
        } else {
            &docs[rng.below(docs.len())]
        };
        if html.len() > 20_000 {
            continue;
        }
        let d0 = open(html);
        let a = random_op(&d0, &mut rng);
        let mut d1 = d0.clone();
        let Ok(ra) = try_apply(&mut d1, a.clone()) else {
            continue;
        };
        if !ra.changed {
            continue;
        }
        let b = random_op(&d1, &mut rng);
        match undo_after(&d0, &d1, &ra, &b, &format!("{name}: {a} then {b}")) {
            Some(Outcome::Logical) => logical += 1,
            Some(Outcome::Conflict) => conflicts += 1,
            None => {}
        }
    }
    assert!(logical > 340, "logical {logical}, conflicts {conflicts}");
}

/// A region whose start moved into another element (its text the same there) is refused.
#[test]
fn canvas_el_005_reverse_refused_when_its_start_moved() {
    let src = "<div><span>s</span>hello</div><p>world</p>";
    let mut d = doc(src);
    let div = find(&d, "div", 0);
    let a = try_apply(
        &mut d,
        json!({"type": "setText", "element": div, "index": 1, "text": "world"}),
    )
    .unwrap();
    let mut moved = d.clone();
    let (span, p) = (find(&d, "span", 0), find(&d, "p", 0));
    try_apply(
        &mut moved,
        json!({"type": "moveElements", "elements": [span], "to": {"element": p, "place": "first"}}),
    )
    .unwrap();
    assert_eq!(moved.source(), "<div>world</div><p><span>s</span>world</p>");
    assert_eq!(
        apply_all(&moved, &a.reverse).unwrap_err().code(),
        "conflict"
    );
    // Its end no longer a boundary: the text grew past it.
    let mut grown = d.clone();
    try_apply(
        &mut grown,
        json!({"type": "setText", "element": div, "index": 1, "text": "worldwide"}),
    )
    .unwrap();
    assert_eq!(
        apply_all(&grown, &a.reverse).unwrap_err().code(),
        "conflict"
    );
    // Untouched, it still applies.
    assert_eq!(apply_all(&d, &a.reverse).unwrap().0.source(), src);
}

/// A non-ASCII find in replaceText (CANVAS-AGENT-015) is walked by whole characters.
#[test]
fn canvas_agent_015_replace_text_non_ascii() {
    let mut d = doc("<p>café <b>x</b></p>");
    let r = try_apply(
        &mut d,
        json!({"type": "replaceText", "find": "café <b>", "replace": "thé <b>"}),
    )
    .unwrap();
    assert!(r.changed);
    assert_eq!(d.source(), "<p>thé <b>x</b></p>");
    for find in ["é<uo-use", "<template>é", "ü</template>"] {
        let mut d = doc("<p>é<uo-use x>ü</uo-use></p>");
        let _ = try_apply(
            &mut d,
            json!({"type": "replaceText", "find": find, "replace": "é"}),
        );
    }
}
