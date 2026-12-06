//! Tests of the component work that writes frames, over real frame documents
//! (`html::FrameDoc` through `html::ComponentTree`). The helpers serve the prototype and token
//! tree tests too.

#![allow(clippy::too_many_lines, clippy::many_single_char_names)]

use std::collections::BTreeMap;

use serde_json::json;

use super::*;
use crate::html::{
    self, Budget, ComponentTree, ElementOp, Env, Form, FormContext, FrameDoc, HtmlError, HtmlParser,
};
use crate::tokens::Stamp;

// ----- helpers -----

pub(crate) fn stamp() -> Stamp {
    Stamp {
        by: "test".into(),
        at: 1.0,
    }
}

const CARD: &str = r#"<div class="card" data-uo-part="k1"><h2 data-uo-part="k2" data-uo-prop="title">Title</h2><p data-uo-part="k3" data-uo-prop="text">Body</p></div>"#;
const BUTTON: &str = r#"<button class="btn" data-uo-part="k1" data-uo-prop="label">Go</button>"#;
const SHELF: &str = r#"<div class="shelf" data-uo-part="k1"><uo-use component="button" data-uo-part="k2" label="Shelf"></uo-use></div>"#;
const BADGE: &str = r#"<span class="badge" data-uo-part="k1"><i data-uo-part="k2" data-uo-if="show-icon">*</i><b data-uo-part="k3" data-uo-prop="label">New</b></span>"#;

fn tone() -> Prop {
    Prop {
        name: "tone".into(),
        kind: PropKind::Enum,
        default: Some("primary".into()),
        options: Some(vec!["primary".into(), "ghost".into()]),
        description: None,
    }
}

fn show_icon() -> Prop {
    Prop {
        name: "show-icon".into(),
        kind: PropKind::Boolean,
        default: Some("true".into()),
        options: None,
        description: None,
    }
}

fn def(id: &str, name: &str, template: &str, declared: &[Prop]) -> ComponentDef {
    let mut d = ComponentDef::new(id, name, &stamp());
    d.template = template.to_owned();
    let (props, slots, _) =
        derive_props_and_slots(&HtmlParser.parse_fragment(template, "div"), declared);
    d.props = props;
    d.slots = slots;
    d.next_part = max_part_key(template) + 1;
    d
}

fn set_template(state: &mut Components, id: &str, template: &str) {
    let d = state.get_mut(id).expect("component");
    let declared = d.props.clone();
    let (props, slots, _) =
        derive_props_and_slots(&HtmlParser.parse_fragment(template, "div"), &declared);
    d.revise(
        Revise {
            template: Some(template.to_owned()),
            props: Some(props),
            slots: Some(slots),
            ..Revise::default()
        },
        &stamp(),
    );
    d.next_part = d.next_part.max(max_part_key(template) + 1);
}

fn tab() -> Components {
    let mut button = def("button", "Button", BUTTON, &[tone()]);
    button.css =
        r#".btn:where([data-uo-instance="button"], [data-uo-instance="button"] *){color:red}"#
            .into();
    button.raw_css = ".btn{color:red}".into();
    Components {
        components: vec![
            def("card", "Card", CARD, &[]),
            button,
            def("shelf", "Shelf", SHELF, &[]),
            def("badge", "Badge", BADGE, &[show_icon()]),
        ],
        publication: None,
    }
}

pub(crate) fn doc(html: &str) -> FrameDoc {
    let mut b = Budget::new();
    let mut env = Env::new(&mut b);
    FrameDoc::create(html, &mut env)
        .expect("the document parses")
        .0
}

pub(crate) fn page(body: &str) -> FrameDoc {
    doc(&format!(
        "<!doctype html><html><head></head><body>{body}</body></html>"
    ))
}

/// Runs a pass over `d` (consequential or not), checks its reverse restores the source and ids
/// exactly and that redoing it gives the same again, and returns what it did.
pub(crate) fn pass<R>(
    d: &mut FrameDoc,
    consequential: bool,
    f: impl FnOnce(&mut ComponentTree) -> R,
) -> (R, html::Applied) {
    let before = (d.source().to_owned(), d.element_id_runs());
    let mut b = Budget::new();
    let mut env = Env::new(&mut b);
    env.consequential = consequential;
    let mut t = ComponentTree::new(d, "f", env);
    let r = f(&mut t);
    let applied = t.finish().expect("the pass applies");
    let after = (d.source().to_owned(), d.element_id_runs());
    let mut b = Budget::new();
    let mut env = Env::new(&mut b);
    env.consequential = true;
    let mut redo = Vec::new();
    for op in applied.reverse.iter().rev() {
        redo.extend(d.apply(op, &mut env).expect("the reverse applies").reverse);
    }
    assert_eq!((d.source().to_owned(), d.element_id_runs()), before);
    for op in redo.iter().rev() {
        d.apply(op, &mut env).expect("the redo applies");
    }
    assert_eq!((d.source().to_owned(), d.element_id_runs()), after);
    (r, applied)
}

/// A pass that the tree refuses: its error, the document unchanged.
pub(crate) fn refused_pass(d: &mut FrameDoc, f: impl FnOnce(&mut ComponentTree)) -> HtmlError {
    let before = (d.source().to_owned(), d.element_id_runs());
    let mut b = Budget::new();
    let mut t = ComponentTree::new(d, "f", Env::new(&mut b));
    f(&mut t);
    let error = t.finish().expect_err("the pass is refused");
    assert_eq!((d.source().to_owned(), d.element_id_runs()), before);
    error
}

/// Reads a document through the component engine's tree.
pub(crate) fn view<R>(d: &mut FrameDoc, f: impl FnOnce(&ComponentTree) -> R) -> R {
    let mut b = Budget::new();
    let t = ComponentTree::new(d, "f", Env::new(&mut b));
    f(&t)
}

pub(crate) fn find_all(d: &FrameDoc, name: &str, value: &str) -> Vec<String> {
    let t = d.tree();
    t.elements()
        .filter(|&n| t.el(n).attr(name) == Some(value))
        .map(|n| d.id_of(n))
        .collect()
}

pub(crate) fn attr_of(d: &FrameDoc, id: &str, name: &str) -> Option<String> {
    let n = d.node(id).expect("the element");
    d.tree().el(n).attr(name).map(str::to_owned)
}

fn ids_below(d: &mut FrameDoc, root: &str) -> Vec<String> {
    let mut b = Budget::new();
    let t = ComponentTree::new(d, "f", Env::new(&mut b));
    let f = read_fragment(&t, root);
    f.descendants(f.roots[0])
        .into_iter()
        .filter_map(|n| f.attr(n, attr::ID).map(str::to_owned))
        .collect()
}

/// A page with its `<uo-use>`s expanded.
fn expanded(state: &Components, body: &str) -> FrameDoc {
    let mut d = page(body);
    pass(&mut d, true, |t| {
        let mut r = Renderer::new(state, &HtmlParser);
        expand_uses(t, &mut r);
    });
    d
}

fn insert(
    d: &mut FrameDoc,
    state: &Components,
    component: &str,
    props: &[(&str, &str)],
    to: Option<serde_json::Value>,
) -> Result<Inserted, Error> {
    let props: BTreeMap<String, String> = props
        .iter()
        .map(|(k, v)| ((*k).to_owned(), (*v).to_owned()))
        .collect();
    let to = to.map(|v| InstancePlace::from_value(&v)).transpose()?;
    let mut b = Budget::new();
    let mut t = ComponentTree::new(d, "f", Env::new(&mut b));
    let mut r = Renderer::new(state, &HtmlParser);
    let result = insert_instance(&mut t, &mut r, component, Some(&props), to.as_ref());
    t.finish().expect("nothing refused in the tree");
    result
}

fn change(
    d: &mut FrameDoc,
    state: &Components,
    memory: &mut FrameMemory,
    changes: &[serde_json::Value],
) -> ChangedInstances {
    pass(d, false, |t| {
        let mut r = Renderer::new(state, &HtmlParser);
        change_instances(t, &mut r, changes, memory).expect("the changes apply")
    })
    .0
}

fn change_refused(d: &mut FrameDoc, state: &Components, changes: &[serde_json::Value]) -> Error {
    let before = d.source().to_owned();
    let mut b = Budget::new();
    let mut t = ComponentTree::new(d, "f", Env::new(&mut b));
    let mut r = Renderer::new(state, &HtmlParser);
    let e =
        change_instances(&mut t, &mut r, changes, &mut FrameMemory::new()).expect_err("refused");
    t.finish().expect("nothing written");
    assert_eq!(d.source(), before);
    e
}

// ----- CANVAS-COMP-020: insert an instance -----

#[test]
fn canvas_comp_020_insert_after_an_element_with_props() {
    let state = tab();
    let mut d = page(r#"<p id="a">a</p><p>b</p>"#);
    let a = find_all(&d, "id", "a")[0].clone();
    let (inserted, applied) = pass(&mut d, false, |t| {
        let mut r = Renderer::new(&state, &HtmlParser);
        let to = InstancePlace::from_value(&json!({ "element": a, "place": "after" })).unwrap();
        let props: BTreeMap<String, String> = [("label", "Buy"), ("tone", "ghost")]
            .into_iter()
            .map(|(k, v)| (k.to_owned(), v.to_owned()))
            .collect();
        insert_instance(t, &mut r, "button", Some(&props), Some(&to)).expect("inserted")
    });
    assert!(inserted.issues.is_empty(), "{:?}", inserted.issues);
    assert_eq!(applied.created.first(), Some(&inserted.element));
    assert_eq!(applied.changes.added.first(), Some(&inserted.element));
    let source = d.source();
    let p = source.find("<p id=\"a\">a</p>").unwrap();
    let button = source.find("<button").unwrap();
    let b = source.find("<p>b</p>").unwrap();
    assert!(p < button && button < b, "{source}");
    assert_eq!(
        attr_of(&d, &inserted.element, attr::PROPS).as_deref(),
        Some(r#"{"label":"Buy","tone":"ghost"}"#)
    );
    assert_eq!(
        attr_of(&d, &inserted.element, "data-tone").as_deref(),
        Some("ghost")
    );
    assert!(source.contains(">Buy</button>"));
}

#[test]
fn canvas_comp_020_places_and_default() {
    let state = tab();
    let mut d = page(r#"<section id="s"><p>x</p></section><p>end</p>"#);
    let s = find_all(&d, "id", "s")[0].clone();
    let last = insert(&mut d, &state, "card", &[], None).unwrap();
    let first = insert(
        &mut d,
        &state,
        "button",
        &[],
        Some(json!({ "element": s, "place": "first" })),
    )
    .unwrap();
    let before = insert(
        &mut d,
        &state,
        "button",
        &[("label", "Before")],
        Some(json!({ "element": s, "place": "before" })),
    )
    .unwrap();
    let source = d.source().to_owned();
    // Without `to`, last in the body.
    assert!(source.ends_with("</div></body></html>"), "{source}");
    assert!(
        source.contains(r#"<section id="s"><button"#),
        "first in the section: {source}"
    );
    assert!(source.contains(">Before</button><section"), "{source}");
    for id in [&last.element, &first.element, &before.element] {
        assert!(d.node(id).is_ok());
    }
}

#[test]
fn canvas_comp_020_refusals() {
    let mut state = tab();
    let mut d = page("<p>a</p><img>");
    let head = find_all(&d, "data-none", "x");
    assert!(head.is_empty());
    let img = d.id_of(
        d.tree()
            .elements()
            .find(|&n| d.tree().el(n).name == "img")
            .unwrap(),
    );
    let head = d.id_of(
        d.tree()
            .elements()
            .find(|&n| d.tree().el(n).name == "head")
            .unwrap(),
    );
    let before = d.source().to_owned();
    let code = |r: Result<Inserted, Error>| r.expect_err("refused").code();
    assert_eq!(code(insert(&mut d, &state, "nope", &[], None)), "not_found");
    assert_eq!(
        code(insert(&mut d, &state, "button", &[("size", "x")], None)),
        "not_found"
    );
    let pink = insert(&mut d, &state, "button", &[("tone", "pink")], None).expect_err("pink");
    assert_eq!(pink.code(), "invalid_value");
    assert!(
        pink.message().contains("primary | ghost"),
        "{}",
        pink.message()
    );
    assert_eq!(
        code(insert(
            &mut d,
            &state,
            "button",
            &[],
            Some(json!({ "element": img, "place": "last" }))
        )),
        "invalid_value"
    );
    assert_eq!(
        code(insert(
            &mut d,
            &state,
            "button",
            &[],
            Some(json!({ "element": head, "place": "last" }))
        )),
        "invalid_value"
    );
    assert_eq!(
        code(insert(
            &mut d,
            &state,
            "button",
            &[],
            Some(json!({ "element": "e999", "place": "after" }))
        )),
        "not_found"
    );
    assert_eq!(
        code(insert(
            &mut d,
            &state,
            "button",
            &[],
            Some(json!({ "element": img, "place": "inside" }))
        )),
        "invalid_value"
    );
    state.get_mut("card").unwrap().status = Status::Deleted;
    assert_eq!(code(insert(&mut d, &state, "card", &[], None)), "deleted");
    assert_eq!(d.source(), before, "a refused insert writes nothing");
}

#[test]
fn canvas_comp_020_locked_parent_is_refused() {
    let state = tab();
    let mut d = page(r#"<div data-uo-locked="true" id="l"></div>"#);
    let l = find_all(&d, "id", "l")[0].clone();
    let error = refused_pass(&mut d, |t| {
        let mut r = Renderer::new(&state, &HtmlParser);
        let to = InstancePlace {
            element: l,
            place: Where::Last,
        };
        let _ = insert_instance(t, &mut r, "button", None, Some(&to));
    });
    assert_eq!(error.code(), "locked");
}

// ----- CANVAS-COMP-021: change instances -----

#[test]
fn canvas_comp_021_props_merge_and_clear() {
    let state = tab();
    let mut d = expanded(
        &state,
        r#"<uo-use component="button" label="Buy"></uo-use>"#,
    );
    let b = find_all(&d, attr::INSTANCE, "button")[0].clone();
    let mut memory = FrameMemory::new();
    let done = change(
        &mut d,
        &state,
        &mut memory,
        &[json!({ "instance": b, "props": { "tone": "ghost" } })],
    );
    assert_eq!(done.rendered.len(), 1);
    assert!(done.rendered[0].written);
    assert_eq!(
        attr_of(&d, &b, attr::PROPS).as_deref(),
        Some(r#"{"label":"Buy","tone":"ghost"}"#)
    );
    change(
        &mut d,
        &state,
        &mut memory,
        &[json!({ "instance": b, "props": { "label": "", "tone": "" } })],
    );
    assert_eq!(attr_of(&d, &b, attr::PROPS), None);
    assert!(d.source().contains(">Go</button>"), "{}", d.source());
}

#[test]
fn canvas_comp_021_reset_one_part_and_two_instances_one_reverse() {
    let state = tab();
    let mut d = expanded(
        &state,
        r#"<uo-use component="card"></uo-use><uo-use component="card"></uo-use>"#,
    );
    let cards = find_all(&d, attr::INSTANCE, "card");
    let mut memory = FrameMemory::new();
    let overrides = json!({ "k2": { "text": "X" }, "k3": { "text": "Y" } });
    let (_, applied) = pass(&mut d, false, |t| {
        let mut r = Renderer::new(&state, &HtmlParser);
        change_instances(
            t,
            &mut r,
            &[
                json!({ "instance": cards[0], "overrides": overrides }),
                json!({ "instance": cards[1], "overrides": overrides }),
            ],
            &mut memory,
        )
        .unwrap()
    });
    assert_eq!(applied.reverse.len(), 1, "one pass, one reverse");
    for card in &cards {
        assert_eq!(
            attr_of(&d, card, attr::OVERRIDES).as_deref(),
            Some(r#"{"k2":{"text":"X"},"k3":{"text":"Y"}}"#)
        );
    }
    change(
        &mut d,
        &state,
        &mut memory,
        &[json!({ "instance": cards[0], "reset": ["k3"] })],
    );
    assert_eq!(
        attr_of(&d, &cards[0], attr::OVERRIDES).as_deref(),
        Some(r#"{"k2":{"text":"X"}}"#)
    );
    change(
        &mut d,
        &state,
        &mut memory,
        &[json!({ "instance": cards[1], "reset": true })],
    );
    assert_eq!(attr_of(&d, &cards[1], attr::OVERRIDES), None);
}

#[test]
fn canvas_comp_021_innermost_first() {
    let state = tab();
    let mut d = expanded(&state, r#"<uo-use component="shelf"></uo-use>"#);
    let shelf = find_all(&d, attr::INSTANCE, "shelf")[0].clone();
    let button = find_all(&d, attr::INSTANCE, "button")[0].clone();
    let mut memory = FrameMemory::new();
    let done = change(
        &mut d,
        &state,
        &mut memory,
        &[
            json!({ "instance": shelf, "overrides": { "k1": { "attrs": { "title": "S" } } } }),
            json!({ "instance": button, "props": { "label": "Inner" } }),
        ],
    );
    assert_eq!(
        done.rendered[0].element, button,
        "the nested instance first"
    );
    assert_eq!(done.rendered[1].element, shelf);
    assert!(d.source().contains(">Inner</button>"), "{}", d.source());
    assert_eq!(attr_of(&d, &shelf, "title").as_deref(), Some("S"));
    assert!(d.node(&button).is_ok(), "the nested instance keeps its id");
}

#[test]
fn canvas_comp_021_refusals() {
    let mut state = tab();
    let mut d = expanded(
        &state,
        r#"<uo-use component="card"></uo-use><uo-use component="button"></uo-use><p id="p">x</p>"#,
    );
    let card = find_all(&d, attr::INSTANCE, "card")[0].clone();
    let button = find_all(&d, attr::INSTANCE, "button")[0].clone();
    let p = find_all(&d, "id", "p")[0].clone();
    let code =
        |d: &mut FrameDoc, s: &Components, v: serde_json::Value| change_refused(d, s, &[v]).code();
    assert_eq!(
        code(&mut d, &state, json!({ "instance": "e999" })),
        "not_found"
    );
    assert_eq!(code(&mut d, &state, json!({ "instance": p })), "not_found");
    assert_eq!(
        code(
            &mut d,
            &state,
            json!({ "instance": card, "props": { "size": "x" } })
        ),
        "not_found"
    );
    assert_eq!(
        code(
            &mut d,
            &state,
            json!({ "instance": button, "props": { "tone": "pink" } })
        ),
        "invalid_value"
    );
    let part = change_refused(
        &mut d,
        &state,
        &[json!({ "instance": card, "overrides": { "k9": { "text": "x" } } })],
    );
    assert_eq!(part.code(), "not_found");
    assert!(part.message().contains("k1, k2, k3"), "{}", part.message());
    assert_eq!(
        code(&mut d, &state, json!({ "instance": card, "colour": "x" })),
        "invalid_value"
    );
    assert_eq!(
        change_refused(
            &mut d,
            &state,
            &[json!({ "instance": card }), json!({ "instance": card })]
        )
        .code(),
        "invalid_value"
    );
    // A deleted component's instance takes only detach.
    state.get_mut("card").unwrap().status = Status::Deleted;
    assert_eq!(
        code(&mut d, &state, json!({ "instance": card, "props": {} })),
        "deleted"
    );
    let mut memory = FrameMemory::new();
    let done = change(
        &mut d,
        &state,
        &mut memory,
        &[json!({ "instance": card, "detach": true })],
    );
    assert_eq!(done.detached.len(), 1);
    assert_eq!(attr_of(&d, &card, attr::INSTANCE), None);
    assert_eq!(
        attr_of(&d, &card, attr::DETACHED_FROM).as_deref(),
        Some("card.1")
    );
}

#[test]
fn canvas_comp_021_locked_instance_is_refused() {
    let state = tab();
    let mut d = expanded(
        &state,
        r#"<div data-uo-locked="true"><uo-use component="button"></uo-use></div>"#,
    );
    let b = find_all(&d, attr::INSTANCE, "button")[0].clone();
    let error = refused_pass(&mut d, |t| {
        let mut r = Renderer::new(&state, &HtmlParser);
        let _ = change_instances(
            t,
            &mut r,
            &[json!({ "instance": b, "props": { "label": "x" } })],
            &mut FrameMemory::new(),
        );
    });
    assert_eq!(error.code(), "locked");
}

// ----- CANVAS-COMP-005: ids remembered across a condition -----

#[test]
fn canvas_comp_005_condition_brings_the_element_back_with_its_id() {
    let state = tab();
    let mut d = expanded(&state, r#"<uo-use component="badge"></uo-use>"#);
    let badge = find_all(&d, attr::INSTANCE, "badge")[0].clone();
    let icon = find_all(&d, attr::PART, "k2")[0].clone();
    let mut memory = FrameMemory::new();
    change(
        &mut d,
        &state,
        &mut memory,
        &[json!({ "instance": badge, "props": { "show-icon": "false" } })],
    );
    assert!(d.node(&icon).is_err(), "the element is gone with its id");
    assert!(!d.source().contains("<i "), "{}", d.source());
    change(
        &mut d,
        &state,
        &mut memory,
        &[json!({ "instance": badge, "reset": true })],
    );
    assert_eq!(find_all(&d, attr::PART, "k2"), vec![icon], "the same id");
}

// ----- CANVAS-COMP-015: propagation with the memory -----

#[test]
fn canvas_comp_015_propagation_keeps_ids_and_reverses_exactly() {
    let mut state = tab();
    let mut d = expanded(
        &state,
        r#"<uo-use component="card" title="One"></uo-use><uo-use component="shelf"></uo-use>"#,
    );
    let card = find_all(&d, attr::INSTANCE, "card")[0].clone();
    let ids = ids_below(&mut d, &card);
    set_template(
        &mut state,
        "card",
        r#"<div class="card" data-uo-part="k1"><h2 data-uo-part="k2" data-uo-prop="title">Title</h2><p data-uo-part="k3" data-uo-prop="text">Body text</p></div>"#,
    );
    set_template(
        &mut state,
        "button",
        r#"<button class="btn big" data-uo-part="k1" data-uo-prop="label">Go</button>"#,
    );
    let mut memory = FrameMemory::new();
    let (done, applied) = pass(&mut d, true, |t| {
        let mut r = Renderer::new(&state, &HtmlParser);
        propagate_remembering(t, &mut r, &["card".into(), "button".into()], &mut memory)
    });
    assert_eq!(done.len(), 2, "the card and the shelf, through its button");
    assert!(applied.changed);
    assert!(d.source().contains(">Body text</p>"));
    assert!(d.source().contains(r#"class="btn big""#));
    assert_eq!(ids_below(&mut d, &card), ids, "ids kept by path");
    // Nothing changed: nothing written.
    let source = d.source().to_owned();
    let (done, applied) = pass(&mut d, true, |t| {
        let mut r = Renderer::new(&state, &HtmlParser);
        propagate_remembering(t, &mut r, &["card".into()], &mut memory)
    });
    assert!(done.iter().all(|r| !r.written));
    assert!(!applied.changed);
    assert_eq!(d.source(), source);
}

#[test]
fn canvas_comp_015_instance_in_a_locked_frame_follows() {
    let mut state = tab();
    let mut d = expanded(&state, r#"<uo-use component="button"></uo-use>"#);
    set_template(
        &mut state,
        "button",
        r#"<button class="btn" data-uo-part="k1" data-uo-prop="label">Go now</button>"#,
    );
    let mut b = Budget::new();
    let mut env = Env::new(&mut b);
    env.frame_locked = true;
    env.consequential = true;
    let mut t = ComponentTree::new(&mut d, "f", env);
    let mut r = Renderer::new(&state, &HtmlParser);
    propagate_remembering(&mut t, &mut r, &["button".into()], &mut FrameMemory::new());
    t.finish()
        .expect("a consequential rewrite reaches a locked frame");
    assert!(d.source().contains(">Go now</button>"));
}

// ----- CANVAS-COMP-022: detach all -----

#[test]
fn canvas_comp_022_detach_all_in_a_frame() {
    let mut state = tab();
    let mut d = expanded(
        &state,
        r#"<uo-use component="button"></uo-use><uo-use component="button" label="Two"></uo-use><uo-use component="card"></uo-use>"#,
    );
    let buttons = find_all(&d, attr::INSTANCE, "button");
    let mut memory = FrameMemory::new();
    memory.insert(buttons[0].clone(), IdMemory::new());
    let (detached, _) = pass(&mut d, false, |t| {
        detach_all_instances(t, &state, "Button", &mut memory).unwrap()
    });
    assert_eq!(detached.len(), 2);
    assert_eq!(
        detached.iter().filter(|x| x.stylesheet.is_some()).count(),
        1,
        "one detached stylesheet per revision and frame"
    );
    assert!(memory.is_empty());
    let source = d.source().to_owned();
    assert_eq!(
        source.matches("data-uo-detached-css=\"button.1\"").count(),
        1
    );
    assert_eq!(source.matches("data-uo-instance=\"button\"").count(), 0);
    assert_eq!(source.matches("data-uo-instance=\"card\"").count(), 1);
    for b in &buttons {
        assert_eq!(
            attr_of(&d, b, attr::DETACHED_FROM).as_deref(),
            Some("button.1")
        );
    }
    // A change to the component does not reach them.
    set_template(
        &mut state,
        "button",
        r#"<button class="btn" data-uo-part="k1" data-uo-prop="label">Changed</button>"#,
    );
    pass(&mut d, true, |t| {
        let mut r = Renderer::new(&state, &HtmlParser);
        propagate_remembering(t, &mut r, &["button".into()], &mut FrameMemory::new())
    });
    assert!(!d.source().contains("Changed"));
    let mut b = Budget::new();
    let mut t = ComponentTree::new(&mut d, "f", Env::new(&mut b));
    let error = detach_all_instances(&mut t, &state, "nope", &mut FrameMemory::new());
    assert_eq!(error.unwrap_err().code(), "not_found");
}

// ----- CANVAS-COMP-002, -017, -019: mains written from templates -----

#[test]
fn canvas_comp_017_main_document() {
    let mut state = tab();
    state.get_mut("shelf").unwrap().head = vec![r#"<link rel="stylesheet" href="x.css">"#.into()];
    state.get_mut("shelf").unwrap().raw_css = ".shelf{gap:4px}".into();
    let shelf = state.get("shelf").unwrap().clone();
    let mut r = Renderer::new(&state, &HtmlParser);
    let (html, issues) = main_document(&mut r, &shelf).unwrap();
    assert!(issues.is_empty(), "{issues:?}");
    let d = doc(&html);
    let main = view(&mut doc(&html), |t| find_main(t, "shelf")).expect("the main");
    assert_eq!(attr_of(&d, &main, attr::PART).as_deref(), Some("k1"));
    assert!(html.contains(r#"<link rel="stylesheet" href="x.css"><style data-uo-component-source="shelf">.shelf{gap:4px}</style></head>"#), "{html}");
    assert!(html.contains(r#"<body style="margin:0;padding:24px;background:transparent">"#));
    // The nested use is written out as an instance with its part key.
    let nested = find_all(&d, attr::INSTANCE, "button");
    assert_eq!(nested.len(), 1);
    assert_eq!(attr_of(&d, &nested[0], attr::PART).as_deref(), Some("k2"));
    assert!(html.contains(">Shelf</button>"));
    assert!(!html.contains("uo-use"));

    // A row is placed inside the table markup it needs.
    let row = def(
        "row",
        "Row",
        r#"<tr data-uo-part="k1"><td data-uo-part="k2" data-uo-prop="cell">x</td></tr>"#,
        &[],
    );
    let state = Components {
        components: vec![row.clone()],
        publication: None,
    };
    let mut r = Renderer::new(&state, &HtmlParser);
    let (html, _) = main_document(&mut r, &row).unwrap();
    assert!(
        html.contains("<table><tbody><tr data-uo-part=\"k1\""),
        "{html}"
    );
    let d = doc(&html);
    assert_eq!(find_all(&d, attr::COMPONENT, "row").len(), 1);
}

#[test]
fn canvas_comp_002_main_follows_its_definition() {
    let mut state = tab();
    let card = state.get("card").unwrap().clone();
    let mut r = Renderer::new(&state, &HtmlParser);
    let (html, _) = main_document(&mut r, &card).unwrap();
    let mut d = doc(&html);
    let main = find_all(&d, attr::COMPONENT, "card")[0].clone();
    let ids = ids_below(&mut d, &main);

    // In step: nothing written.
    let source = d.source().to_owned();
    let (sync, _) = pass(&mut d, true, |t| {
        let mut r = Renderer::new(&state, &HtmlParser);
        sync_main(t, &mut r, state.get("card").unwrap())
    });
    assert_eq!(sync.main.as_deref(), Some(main.as_str()));
    assert!(!sync.main_written && !sync.style_written);
    assert_eq!(d.source(), source);

    // A template change made elsewhere (a find and replace, a revision restored) and new CSS.
    set_template(
        &mut state,
        "card",
        r#"<div class="card" data-uo-part="k1"><h2 data-uo-part="k2" data-uo-prop="title">Heading</h2><p data-uo-part="k3" data-uo-prop="text">Body</p></div>"#,
    );
    state.get_mut("card").unwrap().raw_css = ".card{padding:8px}".into();
    let (sync, _) = pass(&mut d, true, |t| {
        let mut r = Renderer::new(&state, &HtmlParser);
        sync_main(t, &mut r, state.get("card").unwrap())
    });
    assert!(sync.main_written && sync.style_written);
    assert!(d.source().contains(">Heading</h2>"));
    assert!(
        d.source()
            .contains(r#"<style data-uo-component-source="card">.card{padding:8px}</style>"#)
    );
    assert_eq!(
        ids_below(&mut d, &main),
        ids,
        "the main's elements keep their ids"
    );

    // A main edited and not folded yet is left alone.
    let mut d = doc(&html.replace(
        "<p data-uo-part=\"k3\"",
        "<em>new</em><p data-uo-part=\"k3\"",
    ));
    let (sync, applied) = pass(&mut d, true, |t| {
        let mut r = Renderer::new(&state, &HtmlParser);
        sync_main(t, &mut r, state.get("card").unwrap())
    });
    assert!(!sync.main_written);
    assert!(sync.style_written);
    assert!(applied.changed);
    assert!(d.source().contains("<em>new</em>"));
}

#[test]
fn canvas_comp_002_missing_source_style_is_added() {
    let mut state = tab();
    state.get_mut("card").unwrap().raw_css = ".card{color:blue}".into();
    let mut d = page(&CARD.replacen("<div ", "<div data-uo-component=\"card\" ", 1));
    let (sync, _) = pass(&mut d, true, |t| {
        let mut r = Renderer::new(&state, &HtmlParser);
        sync_main(t, &mut r, state.get("card").unwrap())
    });
    assert!(sync.style_written && !sync.main_written);
    assert!(d.source().contains(
        r#"<head><style data-uo-component-source="card">.card{color:blue}</style></head>"#
    ));
    // A frame without the main is left alone.
    let mut other = page("<p>x</p>");
    let (sync, applied) = pass(&mut other, true, |t| {
        let mut r = Renderer::new(&state, &HtmlParser);
        sync_main(t, &mut r, state.get("card").unwrap())
    });
    assert_eq!(sync, MainSync::default());
    assert!(!applied.changed);
}

#[test]
fn canvas_comp_014_css_scoped_again_from_raw_css() {
    let mut state = tab();
    state.get_mut("card").unwrap().raw_css = ".card h2{color:red}".into();
    let card = state.get("card").unwrap().clone();
    let mut d = page(&CARD.replacen("<div ", "<div data-uo-component=\"card\" ", 1));
    let scoped = view(&mut d, |t| scoped_css(t, &card)).expect("the frame holds the main");
    assert!(scoped.css.contains(&scope_of("card")), "{}", scoped.css);
    assert!(scoped.issues.is_empty(), "{:?}", scoped.issues);
    let mut r = Renderer::new(&state, &HtmlParser);
    assert_eq!(scoped_css_from_template(&mut r, &card).css, scoped.css);
    let mut other = page("<p>x</p>");
    assert!(view(&mut other, |t| scoped_css(t, &card)).is_none());
}

// ----- CANVAS-TOKEN-009: a rename moves the marks -----

#[test]
fn canvas_token_009_rename_moves_instance_marks() {
    let mut state = tab();
    state.get_mut("card").unwrap().template = CARD.replace("Title", "var(--a)");
    let d = expanded(
        &state,
        r#"<uo-use component="card"></uo-use><uo-use component="button"></uo-use>"#,
    );
    // The rename rewrote the source and the template; the definition is at a new revision.
    set_template(&mut state, "card", &CARD.replace("Title", "var(--b)"));
    let mut d = doc(&d.source().replace("var(--a)", "var(--b)"));
    let card = find_all(&d, attr::INSTANCE, "card")[0].clone();
    let button = find_all(&d, attr::INSTANCE, "button")[0].clone();
    let (moved, _) = pass(&mut d, true, |t| move_marks(t, "card", 1, 2));
    assert_eq!(moved, vec![card.clone()]);
    assert_eq!(attr_of(&d, &card, attr::REV).as_deref(), Some("2"));
    assert_eq!(attr_of(&d, &button, attr::REV).as_deref(), Some("1"));
    // Reconciled at the new revision, the renamed text is no override.
    let (done, _) = pass(&mut d, true, |t| {
        let mut r = Renderer::new(&state, &HtmlParser);
        propagate_remembering(t, &mut r, &["card".into()], &mut FrameMemory::new())
    });
    assert!(done.iter().all(|r| !r.written));
    assert_eq!(attr_of(&d, &card, attr::OVERRIDES), None);
    let (none, _) = pass(&mut d, true, |t| move_marks(t, "card", 2, 2));
    assert!(none.is_empty());
}

// ----- CANVAS-COMP-027: the agent form -----

#[test]
fn canvas_comp_027_agent_form_collapses_and_writes_back_unchanged() {
    let mut state = tab();
    let mut d = expanded(
        &state,
        r#"<p>x</p><uo-use component="card" title="Hi"></uo-use><uo-use component="shelf"></uo-use><uo-use component="badge"></uo-use>"#,
    );
    // An instance of a deleted component is written out.
    state.get_mut("badge").unwrap().status = Status::Deleted;
    let card = find_all(&d, attr::INSTANCE, "card")[0].clone();
    let before = (d.source().to_owned(), d.element_id_runs());
    let hook = InstanceCollapse::new(&state, &HtmlParser);
    let agent = d.frame_html(
        Form::Agent,
        true,
        Some(&FormContext {
            hook: Some(&hook),
            ..FormContext::default()
        }),
    );
    assert!(
        agent.contains(&format!(
            r#"<uo-use data-uo-id="{card}" component="card" title="Hi"></uo-use>"#
        )),
        "{agent}"
    );
    assert!(agent.contains(r#"component="shelf""#), "{agent}");
    assert!(!agent.contains("data-uo-instance=\"card\""));
    assert!(
        !agent.contains("data-uo-instance=\"button\""),
        "nested stays inside"
    );
    assert!(agent.contains("data-uo-instance=\"badge\""), "{agent}");
    // Without ids, the `<uo-use>` carries none either.
    let bare = d.frame_html(
        Form::Agent,
        false,
        Some(&FormContext {
            hook: Some(&hook),
            ..FormContext::default()
        }),
    );
    assert!(
        bare.contains(r#"<uo-use component="card" title="Hi"></uo-use>"#),
        "{bare}"
    );
    assert!(!bare.contains("data-uo-id"), "{bare}");

    // Writing it back: remember, write, expand with the memory.
    let mut memory = FrameMemory::new();
    {
        view(&mut d, |t| remember_instances(t, &mut memory));
    }
    let mut b = Budget::new();
    let mut env = Env::new(&mut b);
    d.apply(
        &ElementOp::SetDocument {
            frame: "f".into(),
            html: agent,
            ids: None,
        },
        &mut env,
    )
    .expect("the agent form writes");
    pass(&mut d, true, |t| {
        let mut r = Renderer::new(&state, &HtmlParser);
        expand_uses_remembering(t, &mut r, &mut memory)
    });
    assert_eq!((d.source().to_owned(), d.element_id_runs()), before);
    {
        view(&mut d, |t| prune_memory(t, &mut memory));
    }
    assert_eq!(memory.len(), 4, "card, shelf, the button in it, and badge");
}

// ----- review regressions -----

/// Instances nested 32 deep through slots reconcile in linear work (each once).
#[test]
fn canvas_comp_011_slot_nesting_32_deep_reconciles_once_each() {
    let boxed = def(
        "box",
        "Box",
        r#"<div class="box" data-uo-part="k1"><span data-uo-part="k2" data-uo-slot="">x</span></div>"#,
        &[],
    );
    let state = Components {
        components: vec![boxed],
        publication: None,
    };
    let depth = 32;
    let mut body = String::new();
    for _ in 0..depth {
        body.push_str(r#"<uo-use component="box">"#);
    }
    body.push_str("<em>core</em>");
    for _ in 0..depth {
        body.push_str("</uo-use>");
    }
    let mut d = expanded(&state, &body);
    let roots = find_all(&d, attr::INSTANCE, "box");
    assert_eq!(roots.len(), depth);
    let mut r = Renderer::new(&state, &HtmlParser);
    let (done, applied) = pass(&mut d, true, |t| rerender(t, &mut r, &roots[0]));
    assert!(!done.expect("an instance").written, "nothing changed");
    assert!(!applied.changed);
    assert!(
        r.reconciles <= 2 * depth,
        "{} reconciles for {depth} levels",
        r.reconciles
    );
    // Short form and propagation over the same nesting.
    let short = view(&mut d, |t| short_form(t, &mut r, &roots[0])).expect("short form");
    assert_eq!(short.matches("<uo-use").count(), depth);
}

// ----- Review fixes: reconciling after a write (CANVAS-COMP-002, -011, -013, PROTO-008) -----

/// The card's main written as a frame, recorded as the card's main.
fn card_main(state: &mut Components) -> (FrameDoc, String) {
    let card = state.get("card").unwrap().clone();
    let html = {
        let mut r = Renderer::new(state, &HtmlParser);
        main_document(&mut r, &card).unwrap().0
    };
    let d = doc(&html);
    let main = find_all(&d, attr::COMPONENT, "card")[0].clone();
    state.get_mut("card").unwrap().main = Some(MainRef {
        frame: "f".into(),
        element: main.clone(),
    });
    (d, main)
}

fn body_of(d: &mut FrameDoc) -> String {
    view(d, |t| {
        let html = t
            .children(None)
            .into_iter()
            .find_map(|c| match c {
                TreeChild::Element(id) => Some(id),
                _ => None,
            })
            .expect("an html element");
        super::tree::element_children(t, &html)
            .into_iter()
            .find(|c| t.tag(c).as_deref() == Some("body"))
            .expect("a body")
    })
}

/// A write made by `write` (which returns the ids it wrote), reconciled in the same pass.
fn write_then_reconcile(
    d: &mut FrameDoc,
    state: &mut Components,
    memory: &mut FrameMemory,
    write: impl FnOnce(&mut ComponentTree) -> Vec<String>,
) -> AfterWrite {
    pass(d, false, |t| {
        let written = write(t);
        reconcile_after_write(t, "f", &written, state, &HtmlParser, &stamp(), memory)
    })
    .0
}

fn put_back(state: &mut Components, reverse: &[ComponentOp]) {
    let tokens = crate::tokens::Tokens::default();
    let s = stamp();
    let ctx = Context {
        stamp: &s,
        tokens: &tokens,
        libraries: &[],
    };
    for op in reverse.iter().rev() {
        apply(state, op, &ctx).expect("the reverse applies");
    }
}

#[test]
fn canvas_comp_002_main_edit_folds_in_the_same_batch() {
    let mut state = tab();
    let (mut d, main) = card_main(&mut state);
    let instance = insert(&mut d, &state, "card", &[], None).unwrap().element;
    let mut memory = FrameMemory::new();
    let old = state.get("card").unwrap().clone();

    // An element added to the main: keyed, folded, followed.
    let out = write_then_reconcile(&mut d, &mut state, &mut memory, |t| {
        t.insert(Some(&main), 2, "<em>new</em>")
    });
    assert_eq!(out.folded, std::slice::from_ref(&main));
    assert_eq!(out.changed, ["card"]);
    assert_eq!(out.propagate, ["card"]);
    let card = state.get("card").unwrap().clone();
    assert_eq!(card.rev, old.rev + 1);
    assert_eq!(card.render_rev, card.rev);
    assert!(
        card.template.contains(r#"data-uo-part="k4""#) && card.template.contains(">new</em>"),
        "{}",
        card.template
    );
    assert_eq!(card.next_part, 5);
    assert_eq!(find_all(&d, attr::PART, "k4").len(), 2, "main and instance");
    assert_eq!(
        attr_of(&d, &instance, attr::REV),
        Some(card.render_rev.to_string())
    );
    match out.reverse.as_slice() {
        [
            ComponentOp::PutComponent {
                component,
                value: Some(value),
                ..
            },
        ] => {
            assert_eq!(component, "card");
            assert_eq!(**value, old);
        }
        other => panic!("{other:?}"),
    }

    // The text of a bound element: the template changes in the same batch, and the instance
    // (which never set the prop) shows it.
    let h2 = find_all(&d, attr::PART, "k2")[0].clone();
    let out = write_then_reconcile(&mut d, &mut state, &mut memory, |t| {
        t.replace(
            &h2,
            r#"<h2 data-uo-part="k2" data-uo-prop="title">Heading</h2>"#,
        )
    });
    assert_eq!(out.changed, ["card"]);
    assert!(
        state
            .get("card")
            .unwrap()
            .template
            .contains(">Heading</h2>")
    );
    assert_eq!(d.source().matches(">Heading</h2>").count(), 2);

    // Folded, the main is in step: a sync writes nothing.
    let (sync, _) = pass(&mut d, true, |t| {
        let mut r = Renderer::new(&state, &HtmlParser);
        sync_main(t, &mut r, state.get("card").unwrap())
    });
    assert!(!sync.main_written);

    // The reverse puts the definition back.
    let folded = state.get("card").unwrap().clone();
    put_back(&mut state, &out.reverse);
    assert_ne!(state.get("card").unwrap(), &folded);
    assert!(!state.get("card").unwrap().template.contains("Heading"));
}

#[test]
fn canvas_comp_002_removed_main_reads_null_and_comes_back() {
    let mut state = tab();
    let (mut d, main) = card_main(&mut state);
    let mut memory = FrameMemory::new();
    let out = write_then_reconcile(&mut d, &mut state, &mut memory, |t| {
        t.remove(&main);
        Vec::new()
    });
    assert_eq!(out.changed, ["card"]);
    assert_eq!(state.get("card").unwrap().main, None);
    // Undo: the reverse reads the main back at the same element.
    let mut undone = state.clone();
    put_back(&mut undone, &out.reverse);
    assert_eq!(
        undone.get("card").unwrap().main,
        Some(MainRef {
            frame: "f".into(),
            element: main.clone()
        })
    );
    // A later batch brings back an element with the marker: it becomes the main.
    let body = body_of(&mut d);
    let pasted = CARD.replacen("<div ", "<div data-uo-component=\"card\" ", 1);
    let rev = state.get("card").unwrap().rev;
    let out = write_then_reconcile(&mut d, &mut state, &mut memory, |t| {
        t.insert(Some(&body), 0, &pasted)
    });
    let back = find_all(&d, attr::COMPONENT, "card")[0].clone();
    assert_eq!(
        state.get("card").unwrap().main,
        Some(MainRef {
            frame: "f".into(),
            element: back.clone()
        })
    );
    assert_eq!(out.folded, [back]);
    assert_eq!(state.get("card").unwrap().rev, rev, "the same template");
    // Removing the marker counts as removing the main.
    let out = write_then_reconcile(&mut d, &mut state, &mut memory, |t| {
        let main = find_main(&*t, "card").unwrap();
        t.set_attribute(&main, attr::COMPONENT, None);
        vec![main]
    });
    assert_eq!(out.changed, ["card"]);
    assert_eq!(state.get("card").unwrap().main, None);
}

#[test]
fn canvas_comp_002_duplicated_main_becomes_an_instance() {
    let mut state = tab();
    let (mut d, main) = card_main(&mut state);
    let mut memory = FrameMemory::new();
    let body = body_of(&mut d);
    let copy = CARD
        .replacen("<div ", "<div data-uo-component=\"card\" ", 1)
        .replace(">Title<", ">Other<");
    let out = write_then_reconcile(&mut d, &mut state, &mut memory, |t| {
        t.insert(Some(&body), 2, &copy)
    });
    assert_eq!(out.instances_made.len(), 1);
    assert!(out.changed.is_empty() && out.reverse.is_empty());
    let made = &out.instances_made[0];
    assert_eq!(attr_of(&d, made, attr::INSTANCE).as_deref(), Some("card"));
    assert_eq!(attr_of(&d, made, attr::COMPONENT), None);
    // Its difference became a prop; no template attributes stay on it.
    assert_eq!(
        attr_of(&d, made, attr::PROPS).as_deref(),
        Some(r#"{"title":"Other"}"#)
    );
    assert_eq!(attr_of(&d, made, attr::OVERRIDES), None);
    assert_eq!(
        find_all(&d, attr::PROP, "title").len(),
        1,
        "the main's binding only"
    );
    assert_eq!(
        find_all(&d, attr::COMPONENT, "card"),
        std::slice::from_ref(&main)
    );
    assert_eq!(
        state
            .get("card")
            .unwrap()
            .main
            .as_ref()
            .map(|m| m.element.as_str()),
        Some(main.as_str())
    );

    // A main of a library component pasted here is made an instance too.
    state.get_mut("button").unwrap().source = Some(Source::Library {
        tab: "lib".into(),
        component: "button".into(),
        version: 1,
    });
    let pasted = BUTTON.replacen("<button ", "<button data-uo-component=\"button\" ", 1);
    let out = write_then_reconcile(&mut d, &mut state, &mut memory, |t| {
        t.insert(Some(&body), 0, &pasted)
    });
    assert_eq!(out.instances_made.len(), 1);
    assert!(state.get("button").unwrap().main.is_none());
    assert!(find_all(&d, attr::COMPONENT, "button").is_empty());
}

#[test]
fn canvas_comp_011_instance_edit_becomes_an_override() {
    let mut state = tab();
    let mut d = page("");
    let instance = insert(&mut d, &state, "card", &[], None).unwrap().element;
    let h2 = find_all(&d, attr::PART, "k2")[0].clone();
    let mut memory = FrameMemory::new();
    // An interaction set on an instance's part is an override (CANVAS-PROTO-008).
    let out = write_then_reconcile(&mut d, &mut state, &mut memory, |t| {
        t.set_attribute(&h2, "data-uo-on", Some("click"));
        t.set_attribute(&h2, "data-uo-action", Some("navigate:f2"));
        vec![h2.clone()]
    });
    assert_eq!(out.rendered.len(), 1);
    assert!(out.changed.is_empty());
    let overrides = attr_of(&d, &instance, attr::OVERRIDES).expect("overrides");
    assert!(
        overrides.contains("\"k2\"") && overrides.contains("navigate:f2"),
        "{overrides}"
    );
    // Written back to the template's value, the override goes.
    let out = write_then_reconcile(&mut d, &mut state, &mut memory, |t| {
        t.set_attribute(&h2, "data-uo-on", None);
        t.set_attribute(&h2, "data-uo-action", None);
        vec![h2.clone()]
    });
    assert_eq!(out.rendered.len(), 1);
    assert_eq!(attr_of(&d, &instance, attr::OVERRIDES), None);
}

#[test]
fn canvas_comp_002_sync_main_never_overwrites_unfolded_edits() {
    let mut state = tab();
    let card = state.get("card").unwrap().clone();
    let html = {
        let mut r = Renderer::new(&state, &HtmlParser);
        main_document(&mut r, &card).unwrap().0
    };
    // A text edit (no new element) not folded, then the definition changed elsewhere.
    let mut d = doc(&html.replace(">Title<", ">Edited<"));
    set_template(&mut state, "card", &CARD.replace(">Body<", ">Text<"));
    let (sync, _) = pass(&mut d, true, |t| {
        let mut r = Renderer::new(&state, &HtmlParser);
        sync_main(t, &mut r, state.get("card").unwrap())
    });
    assert!(!sync.main_written);
    assert!(d.source().contains(">Edited<") && d.source().contains(">Body<"));
}

#[test]
fn canvas_comp_002_source_style_edit_raises_rev_not_render_rev() {
    let mut state = tab();
    let (mut d, _) = card_main(&mut state);
    let style = find_all(&d, attr::COMPONENT_SOURCE, "card")[0].clone();
    let old = state.get("card").unwrap().clone();
    let mut memory = FrameMemory::new();
    let out = write_then_reconcile(&mut d, &mut state, &mut memory, |t| {
        t.replace(
            &style,
            r#"<style data-uo-component-source="card">.card{color:green}</style>"#,
        )
    });
    let card = state.get("card").unwrap();
    assert_eq!(out.changed, ["card"]);
    assert!(out.propagate.is_empty());
    assert_eq!(card.rev, old.rev + 1);
    assert_eq!(card.render_rev, old.render_rev);
    // As `updateComponent { css }` keeps it: the rules written out again.
    assert_eq!(card.raw_css, ".card {color:green}");
    assert!(card.css.contains("data-uo-instance"), "{}", card.css);
}
