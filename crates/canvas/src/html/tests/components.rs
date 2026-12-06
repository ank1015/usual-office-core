//! The component engine's pipeline over a real frame document: expanding uses, rendering
//! again, propagation and detaching, each pass with an exact reverse.

use crate::components::{
    self, ComponentDef, Components, ElementTree, ParseHtml, Renderer, Revise, attr, detach,
    expand_uses, following, propagate, read_fragment, rerender,
};
use crate::html::{Applied, Budget, ComponentTree, Env, FrameDoc, HtmlParser};
use crate::tokens::Stamp;

const CARD: &str = r#"<div class="card" data-uo-part="k1"><h2 data-uo-part="k2" data-uo-prop="title">Title</h2><p data-uo-part="k3" data-uo-prop="text">Body</p></div>"#;
const BUTTON: &str = r#"<button class="btn" data-uo-part="k1" data-uo-prop="label">Go</button>"#;

fn stamp() -> Stamp {
    Stamp {
        by: "test".into(),
        at: 1.0,
    }
}

fn def(id: &str, name: &str, template: &str) -> ComponentDef {
    let mut d = ComponentDef::new(id, name, &stamp());
    d.template = template.to_owned();
    let (props, slots, _) =
        components::derive_props_and_slots(&HtmlParser.parse_fragment(template, "body"), &[]);
    d.props = props;
    d.slots = slots;
    d.next_part = components::max_part_key(template) + 1;
    d
}

fn set_template(state: &mut Components, id: &str, template: &str) {
    let d = state.get_mut(id).expect("component");
    let declared = d.props.clone();
    let (props, slots, _) =
        components::derive_props_and_slots(&HtmlParser.parse_fragment(template, "body"), &declared);
    d.revise(
        Revise {
            template: Some(template.to_owned()),
            props: Some(props),
            slots: Some(slots),
            ..Revise::default()
        },
        &stamp(),
    );
    d.next_part = d.next_part.max(components::max_part_key(template) + 1);
}

fn tab() -> Components {
    let shelf = r#"<div data-uo-part="k1"><uo-use component="button" data-uo-part="k2" label="Shelf"></uo-use></div>"#;
    Components {
        components: vec![
            def("card", "Card", CARD),
            def("button", "Button", BUTTON),
            def("shelf", "Shelf", shelf),
        ],
        publication: None,
    }
}

fn page(body: &str) -> FrameDoc {
    let mut b = Budget::new();
    let mut env = Env::new(&mut b);
    FrameDoc::create(
        &format!("<!doctype html><html><head></head><body>{body}</body></html>"),
        &mut env,
    )
    .unwrap()
    .0
}

/// Runs a component pass over `d` (consequential, as propagation is), checks its reverse
/// restores bytes and ids exactly and redoes it, and returns what it did.
fn pass<R>(d: &mut FrameDoc, f: impl FnOnce(&mut ComponentTree) -> R) -> (R, Applied) {
    let before = (d.source().to_string(), d.element_id_runs());
    let mut b = Budget::new();
    let mut env = Env::new(&mut b);
    env.consequential = true;
    let mut t = ComponentTree::new(d, "f", env);
    let r = f(&mut t);
    let applied = t.finish().expect("the pass applies");
    let after = (d.source().to_string(), d.element_id_runs());
    super::ops::assert_parse_stable(d);
    let mut b = Budget::new();
    let mut env = Env::new(&mut b);
    let mut redo = Vec::new();
    for op in applied.reverse.iter().rev() {
        redo.extend(d.apply(op, &mut env).unwrap().reverse);
    }
    assert_eq!((d.source().to_string(), d.element_id_runs()), before);
    for op in redo.iter().rev() {
        d.apply(op, &mut env).unwrap();
    }
    assert_eq!((d.source().to_string(), d.element_id_runs()), after);
    (r, applied)
}

fn find_all(d: &FrameDoc, name: &str, value: &str) -> Vec<String> {
    let t = d.tree();
    t.elements()
        .filter(|&n| t.el(n).attr(name) == Some(value))
        .map(|n| d.id_of(n))
        .collect()
}

fn subtree_ids(d: &mut FrameDoc, root: &str) -> Vec<String> {
    let mut b = Budget::new();
    let t = ComponentTree::new(d, "f", Env::new(&mut b));
    let f = read_fragment(&t, root);
    f.descendants(f.roots[0])
        .into_iter()
        .filter_map(|n| f.attr(n, attr::ID).map(str::to_owned))
        .collect()
}

#[test]
fn canvas_comp_003_expand_and_rerender_on_a_frame() {
    let mut state = tab();
    let mut d = page(r#"<uo-use component="Card" title="Hello"></uo-use><p>after</p>"#);
    let (roots, applied) = pass(&mut d, |t| {
        let mut r = Renderer::new(&state, &HtmlParser);
        let roots = expand_uses(t, &mut r);
        assert!(r.issues.is_empty(), "{:?}", r.issues);
        roots
    });
    assert_eq!(roots.len(), 1);
    assert!(!d.source().contains("uo-use"));
    assert!(
        d.source().contains("data-uo-instance=\"card\""),
        "{}",
        d.source()
    );
    assert!(d.source().contains(">Hello</h2>"));
    assert!(!d.source().contains("data-uo-id"));
    assert!(applied.changed);
    assert!(applied.changes.removed.len() <= 1);

    // Rendering an unchanged instance again writes nothing.
    let source = d.source().to_string();
    let ((), applied) = pass(&mut d, |t| {
        let mut r = Renderer::new(&state, &HtmlParser);
        for e in following(&*t, &state) {
            assert!(!rerender(t, &mut r, &e).unwrap().written);
        }
    });
    assert!(!applied.changed);
    assert_eq!(d.source(), source);

    // A template change re-renders in place, keeping every element id.
    let root = find_all(&d, attr::INSTANCE, "card")[0].clone();
    let ids = subtree_ids(&mut d, &root);
    set_template(&mut state, "card", &CARD.replace("Body", "Words"));
    let (done, applied) = pass(&mut d, |t| {
        let mut r = Renderer::new(&state, &HtmlParser);
        rerender(t, &mut r, &root).unwrap()
    });
    assert!(done.written);
    assert!(d.source().contains(">Words</p>"), "{}", d.source());
    assert_eq!(subtree_ids(&mut d, &root), ids);
    assert!(applied.changes.added.is_empty() && applied.changes.removed.is_empty());
    assert!(!applied.changes.changed.is_empty());
}

#[test]
fn canvas_comp_015_propagate_on_a_frame() {
    let mut state = tab();
    let mut d = page(r#"<uo-use component="Shelf"></uo-use><uo-use component="Button"></uo-use>"#);
    pass(&mut d, |t| {
        let mut r = Renderer::new(&state, &HtmlParser);
        expand_uses(t, &mut r);
    });
    assert_eq!(find_all(&d, attr::INSTANCE, "button").len(), 2);
    let buttons = find_all(&d, attr::INSTANCE, "button");
    set_template(&mut state, "button", &BUTTON.replace("btn", "btn new"));
    let (done, applied) = pass(&mut d, |t| {
        let mut r = Renderer::new(&state, &HtmlParser);
        propagate(t, &mut r, &["button".to_owned()])
    });
    assert_eq!(done.len(), 2);
    assert_eq!(d.source().matches("btn new").count(), 2);
    assert!(d.source().contains(">Shelf</button>"));
    assert_eq!(find_all(&d, attr::INSTANCE, "button"), buttons);
    assert!(applied.changes.added.is_empty());
    // Nothing related: nothing written.
    let (done, applied) = pass(&mut d, |t| {
        let mut r = Renderer::new(&state, &HtmlParser);
        propagate(t, &mut r, &["card".to_owned()])
    });
    assert!(done.is_empty() && !applied.changed);
}

#[test]
fn canvas_comp_022_detach_on_a_frame() {
    let mut state = tab();
    state.get_mut("card").unwrap().css =
        ".card:where([data-uo-instance=\"card\"]){padding:8px}".into();
    let mut d =
        page(r#"<uo-use component="Card" title="A"></uo-use><uo-use component="Card"></uo-use>"#);
    pass(&mut d, |t| {
        let mut r = Renderer::new(&state, &HtmlParser);
        expand_uses(t, &mut r);
    });
    let cards = find_all(&d, attr::INSTANCE, "card");
    let ids = subtree_ids(&mut d, &cards[0]);
    let (first, applied) = pass(&mut d, |t| detach(t, &state, &cards[0]).unwrap());
    assert_eq!(first.mark, "card.1");
    let sheet = first.stylesheet.clone().unwrap();
    assert_eq!(applied.created, [sheet.clone()]);
    assert!(d.source().contains(
        r#"<style data-uo-detached-css="card.1">.card:where([data-uo-detached-from="card.1"]){padding:8px}</style></head>"#
    ), "{}", d.source());
    assert_eq!(subtree_ids(&mut d, &cards[0]), ids);
    let (second, _) = pass(&mut d, |t| detach(t, &state, &cards[1]).unwrap());
    assert!(second.stylesheet.is_none());
    assert_eq!(d.source().matches("data-uo-detached-css").count(), 1);
    // A later change of the main does not reach the detached elements.
    set_template(&mut state, "card", &CARD.replace("Body", "New"));
    pass(&mut d, |t| {
        let mut r = Renderer::new(&state, &HtmlParser);
        propagate(t, &mut r, &["card".to_owned()]);
    });
    assert!(!d.source().contains("New"));
}

#[test]
fn canvas_comp_a_refused_pass_changes_nothing() {
    let state = tab();
    let mut d = page(
        r#"<uo-use component="Card"></uo-use><div data-uo-locked="true"><uo-use component="Button"></uo-use></div>"#,
    );
    let before = (d.source().to_string(), d.element_id_runs());
    let mut b = Budget::new();
    let env = Env::new(&mut b);
    let mut t = ComponentTree::new(&mut d, "f", env);
    let mut r = Renderer::new(&state, &HtmlParser);
    expand_uses(&mut t, &mut r);
    assert!(t.error().is_some());
    assert_eq!(t.finish().unwrap_err().code(), "locked");
    assert_eq!((d.source().to_string(), d.element_id_runs()), before);

    // Claims: a free issued id is given back, a held one is not, a never-issued one is not.
    let mut d = page("<p>a</p><p>b</p>");
    let t = d.tree();
    let ps: Vec<String> = t
        .elements()
        .filter(|&n| t.el(n).name == "p")
        .map(|n| d.id_of(n))
        .collect();
    let ((), _) = pass(&mut d, |t| t.remove(&ps[1]));
    let (put, _) = pass(&mut d, |t| {
        t.replace(
            &ps[0],
            &format!(
                r#"<p data-uo-id="{}">x</p><p data-uo-id="{}">y</p><p data-uo-id="e999">z</p>"#,
                ps[1], ps[1]
            ),
        )
    });
    assert_eq!(put[0], ps[1]);
    assert_ne!(put[1], ps[1]);
    assert_ne!(put[2], "e999");
    let (put, _) = pass(&mut d, |t| {
        t.insert(
            Some(&put[0]),
            0,
            &format!(r#"<b data-uo-id="{}">k</b>"#, put[1]),
        )
    });
    assert_ne!(put[0], ps[1]);
    // Insert counts text children.
    let p = ps[1].clone();
    let (put, _) = pass(&mut d, |t| {
        let kids = t.children(Some(&p));
        t.insert(Some(&p), kids.len(), "<i>end</i>")
    });
    assert!(
        d.source().contains("<i>end</i></p>"),
        "{} {put:?}",
        d.source()
    );
}
