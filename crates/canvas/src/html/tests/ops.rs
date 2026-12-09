//! Core HTML element editing, reverse/redo, and parse stability tests.

use serde_json::{Value, json};

use crate::html::{Applied, Budget, ElementOp, Env, FrameDoc, HtmlError, parse_document};

fn doc(src: &str) -> FrameDoc {
    let mut b = Budget::new();
    let mut env = Env::new(&mut b);
    FrameDoc::create(src, &mut env).unwrap().0
}

fn op(mut v: Value) -> ElementOp {
    v["frame"] = json!("f");
    serde_json::from_value(v).unwrap()
}

fn try_apply(d: &mut FrameDoc, v: Value) -> Result<Applied, HtmlError> {
    let mut b = Budget::new();
    let mut env = Env::new(&mut b);
    d.apply(&op(v), &mut env)
}

fn apply(d: &mut FrameDoc, v: Value) -> Applied {
    let before = (d.source().to_string(), d.element_id_runs());
    let applied = try_apply(d, v.clone()).unwrap_or_else(|e| panic!("{v}: {e}"));
    let after = (d.source().to_string(), d.element_id_runs());
    let fresh = parse_document(d.source());
    assert_eq!(
        crate::html::dump::dump(&fresh),
        crate::html::dump::dump(d.tree()),
        "source reparses to tree"
    );
    let mut b = Budget::new();
    let mut env = Env::new(&mut b);
    let mut redo = Vec::new();
    for r in &applied.reverse {
        let a = d.apply(r, &mut env).unwrap();
        redo.splice(0..0, a.reverse);
    }
    assert_eq!((d.source().to_string(), d.element_id_runs()), before);
    for r in &redo {
        d.apply(r, &mut env).unwrap();
    }
    assert_eq!((d.source().to_string(), d.element_id_runs()), after);
    applied
}

fn el(d: &FrameDoc, tag: &str, nth: usize) -> String {
    let t = d.tree();
    let n = t
        .elements()
        .filter(|&n| t.el(n).name == tag)
        .nth(nth)
        .unwrap();
    d.id_of(n)
}

#[test]
fn element_insert_edit_move_style_and_remove_reverse_cleanly() {
    let mut d = doc(
        "<!doctype html><html><head></head><body><section><h1>Hello</h1><p>Body</p></section></body></html>",
    );
    let section = el(&d, "section", 0);
    let h1 = el(&d, "h1", 0);
    let p = el(&d, "p", 0);

    apply(
        &mut d,
        json!({"type": "setText", "element": h1, "index": 0, "text": "Updated"}),
    );
    assert!(d.source().contains("<h1>Updated</h1>"));

    apply(
        &mut d,
        json!({"type": "setAttribute", "element": h1, "name": "class", "value": "title"}),
    );
    assert!(d.source().contains("class=\"title\""));

    apply(
        &mut d,
        json!({"type": "setStyle", "element": p, "styles": {"color": "red", "margin-top": "8px"}}),
    );
    assert!(d.source().contains("color: red"));

    apply(
        &mut d,
        json!({"type": "insertElements", "to": {"element": section, "place": "last"}, "html": "<footer>End</footer>"}),
    );
    assert!(d.source().contains("<footer>End</footer>"));

    let footer = el(&d, "footer", 0);
    apply(
        &mut d,
        json!({"type": "removeElements", "elements": [footer]}),
    );
    assert!(!d.source().contains("<footer>"));
}
