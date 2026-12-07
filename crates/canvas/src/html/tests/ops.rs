//! The element operations against their acceptance criteria, each with its reverse.

use serde_json::{Value, json};

use crate::html::{
    Applied, Budget, ElementOp, Env, Form, FormContext, FrameDoc, HtmlError, parse_document,
};

pub(super) fn doc(src: &str) -> FrameDoc {
    let mut b = Budget::new();
    let mut env = Env::new(&mut b);
    FrameDoc::create(src, &mut env).unwrap().0
}

pub(super) fn op(v: Value) -> ElementOp {
    let mut v = v;
    v["frame"] = json!("f");
    serde_json::from_value(v).unwrap()
}

pub(super) fn try_apply(d: &mut FrameDoc, v: Value) -> Result<Applied, HtmlError> {
    let mut b = Budget::new();
    let mut env = Env::new(&mut b);
    d.apply(&op(v), &mut env)
}

fn ids(d: &FrameDoc) -> Vec<[u32; 2]> {
    d.element_id_runs()
}

/// Applies an operation, checks its reverse restores bytes and ids exactly, and that the
/// reverse's reverse gives the result again. Returns what the first application did.
pub(super) fn apply(d: &mut FrameDoc, v: Value) -> Applied {
    let before = (d.source().to_string(), ids(d), d.next_element_id());
    let applied = try_apply(d, v.clone()).unwrap_or_else(|e| panic!("{v}: {e}"));
    check_reverse(d, &before, &applied);
    applied
}

pub(super) fn check_reverse(
    d: &mut FrameDoc,
    before: &(String, Vec<[u32; 2]>, u32),
    applied: &Applied,
) {
    let after = (d.source().to_string(), ids(d));
    assert_parse_stable(d);
    let mut b = Budget::new();
    let mut env = Env::new(&mut b);
    let mut again = Vec::new();
    for r in &applied.reverse {
        let a = d
            .apply(r, &mut env)
            .unwrap_or_else(|e| panic!("reverse {r:?}: {e}"));
        again.splice(0..0, a.reverse);
    }
    assert_eq!(d.source(), before.0, "the reverse restores the source");
    assert_eq!(ids(d), before.1, "the reverse restores the ids");
    for r in &again {
        d.apply(r, &mut env).unwrap();
    }
    assert_eq!(
        (d.source().to_string(), ids(d)),
        after,
        "the reverse's reverse redoes it"
    );
}

/// The source reparses to the tree (CANVAS-EL-014).
pub(super) fn assert_parse_stable(d: &FrameDoc) {
    let fresh = parse_document(d.source());
    assert_eq!(
        crate::html::dump::dump(&fresh),
        crate::html::dump::dump(d.tree()),
        "source reparses to the tree"
    );
}

/// The id of the `nth` element named `tag`.
pub(super) fn el(d: &FrameDoc, tag: &str, nth: usize) -> String {
    let t = d.tree();
    let n = t
        .elements()
        .filter(|&n| t.el(n).name == tag)
        .nth(nth)
        .unwrap_or_else(|| panic!("no {tag} #{nth}"));
    d.id_of(n)
}

fn code(r: Result<Applied, HtmlError>) -> &'static str {
    match r {
        Ok(_) => "ok",
        Err(e) => e.code(),
    }
}

#[test]
fn canvas_el_005_ids_from_the_counter() {
    let mut d = doc("<ul><li>a</li><li>b</li></ul>");
    assert_eq!(d.element_id_runs(), vec![[1, 6]]);
    let li = el(&d, "li", 0);
    apply(&mut d, json!({"type": "removeElements", "elements": [li]}));
    let a = apply(
        &mut d,
        json!({"type": "insertElements", "to": {"element": "e4", "place": "last"}, "html": "<li>c</li>"}),
    );
    assert_eq!(a.created, vec!["e7"]);
    // toJson/fromJson: the stored runs and counter reopen with every id.
    let mut b = Budget::new();
    let (reopened, reset) = FrameDoc::open(
        d.source().to_string(),
        &d.element_id_runs(),
        d.next_element_id(),
        &mut b,
    )
    .unwrap();
    assert!(!reset);
    assert_eq!(reopened.element_id_runs(), d.element_id_runs());
    assert_eq!(reopened.source(), d.source());
}

#[test]
fn canvas_el_006_owned_attributes() {
    let mut d = doc("<div>x</div>");
    let div = el(&d, "div", 0);
    let r = try_apply(
        &mut d,
        json!({"type": "setAttribute", "element": div, "name": "data-uo-locked", "value": "true"}),
    );
    assert_eq!(code(r), "invalid_value");
    for name in [
        "data-uo-id",
        "data-uo-rt-x",
        "data-uo-hidden",
        "data-uo-display",
        "data-uo-link",
        "data-uo-runtime",
        "data-uo-tokens",
    ] {
        let r = try_apply(
            &mut d,
            json!({"type": "setAttribute", "element": div, "name": name, "value": "1"}),
        );
        assert_eq!(code(r), "invalid_value", "{name}");
    }
    apply(
        &mut d,
        json!({"type": "setLocked", "elements": [div], "locked": true}),
    );
    assert!(d.source().contains("data-uo-locked=\"true\""));
    let mut d = doc("<div>x</div>");
    let r = try_apply(
        &mut d,
        json!({"type": "setAttribute", "element": div, "name": "data-uo-name", "value": "n".repeat(101)}),
    );
    assert_eq!(code(r), "invalid_value");
    apply(
        &mut d,
        json!({"type": "setAttribute", "element": div, "name": "data-uo-name", "value": "n".repeat(100)}),
    );
}

#[test]
fn canvas_el_007_identity_on_writes() {
    let src = "<!doctype html><html><head><title>T</title></head><body><h1>Old</h1><p>one</p><p>two</p></body></html>";
    let mut d = doc(src);
    let before = d.element_id_runs();
    let agent = d.frame_html(Form::Agent, true, None).replace("Old", "New");
    let a = apply(&mut d, json!({"type": "setDocument", "html": agent}));
    assert_eq!(d.element_id_runs(), before, "every element keeps its id");
    assert_eq!(a.changes.changed, vec![el(&d, "h1", 0)]);
    // The source form with a paragraph inserted in the middle.
    let mut d = doc(src);
    let with = src.replace("<p>one</p>", "<p>one</p><p>mid</p>");
    let a = apply(&mut d, json!({"type": "setDocument", "html": with}));
    assert_eq!(a.changes.added, vec!["e8"]);
    assert_eq!(el(&d, "p", 1), "e8");
    assert_eq!(el(&d, "p", 0), "e6");
    assert_eq!(el(&d, "p", 2), "e7");
    // replaceElement keeps the id of a same-named single root.
    let mut d = doc("<div><section class=a><p>x</p></section></div>");
    let sec = el(&d, "section", 0);
    apply(
        &mut d,
        json!({"type": "replaceElement", "element": sec, "html": "<section class=\"b\"><p>y</p></section>"}),
    );
    assert_eq!(el(&d, "section", 0), sec);
    // Two claims of one id: the first keeps it, the second is fresh, one issue.
    let mut d = doc("<div><p>a</p><p>b</p></div>");
    let div = el(&d, "div", 0);
    let p = el(&d, "p", 0);
    let a = apply(
        &mut d,
        json!({"type": "replaceChildren", "element": div, "html": format!("<p data-uo-id=\"{p}\">a</p><p data-uo-id=\"{p}\">c</p>")}),
    );
    assert_eq!(el(&d, "p", 0), p);
    assert_ne!(el(&d, "p", 1), p);
    assert_eq!(
        a.issues
            .iter()
            .filter(|i| i.code == "element_id_dropped")
            .count(),
        1
    );
    assert!(!d.source().contains("data-uo-id"));
}

#[test]
fn canvas_el_008_set_style_changes_only_the_start_tag() {
    let mut d = doc(
        "<!DOCTYPE html>\r\n<HTML><body>\n<P class='x'>Hello &amp; bye\n<p>two</P></body></HTML>",
    );
    let src = d.source().to_string();
    let p = el(&d, "p", 0);
    apply(
        &mut d,
        json!({"type": "setStyle", "element": p, "styles": {"color": "red"}}),
    );
    let start = src.find("<P class='x'").unwrap();
    let new = d.source();
    assert_eq!(&new[..start], &src[..start]);
    let after_tag = &src[start + "<P class='x'>".len()..];
    assert!(new.ends_with(after_tag));
    assert!(new.contains("<P class='x' style=\"color: red;\">"));
}

#[test]
fn canvas_el_011_writes_never_store_runtime_marks() {
    let src = "<!doctype html><html><head><title>t</title></head><body><img src=\"asset:a1\"><p class=x>y</p></body></html>";
    let mut d = doc(src);
    let ctx = FormContext {
        runtime: Some("<script data-uo-runtime>run()</script>"),
        tokens_css: Some(":root{--a:#fff}"),
        fonts_css: Some("@font-face{}"),
        ..FormContext::default()
    };
    let rendered = d.render(&ctx).html;
    assert!(rendered.contains("data-uo-runtime"));
    let a = try_apply(&mut d, json!({"type": "setDocument", "html": rendered})).unwrap();
    assert_eq!(d.source(), src);
    assert!(!a.changed);
    assert_eq!(
        a.issues
            .iter()
            .filter(|i| i.code == "supplied_block")
            .count(),
        2
    );
    // Inline data in inserted HTML.
    let body = el(&d, "body", 0);
    let r = try_apply(
        &mut d,
        json!({"type": "insertElements", "to": {"element": body, "place": "last"}, "html": "<img src=\"data:image/png;base64,iVBORw0KGgo=\">"}),
    );
    assert_eq!(code(r), "inline_data");
}

#[test]
fn canvas_el_012_locks() {
    let src = "<div id=outer><section><p>a</p><div data-uo-locked=\"true\"><span>locked</span></div></section><aside>x</aside></div>";
    let mut d = doc(src);
    let locked = el(&d, "div", 1);
    let span = el(&d, "span", 0);
    let section = el(&d, "section", 0);
    let aside = el(&d, "aside", 0);
    for v in [
        json!({"type": "setStyle", "element": locked, "styles": {"color": "red"}}),
        json!({"type": "setStyle", "element": span, "styles": {"color": "red"}}),
        json!({"type": "removeElements", "elements": [section]}),
        json!({"type": "setText", "element": span, "index": 0, "text": "x"}),
    ] {
        assert_eq!(code(try_apply(&mut d, v.clone())), "locked", "{v}");
        assert_eq!(d.source(), src);
    }
    // Moving the parent of a locked element: allowed, its bytes unchanged.
    apply(
        &mut d,
        json!({"type": "moveElements", "elements": [section], "to": {"element": aside, "place": "after"}}),
    );
    assert!(
        d.source()
            .contains("<div data-uo-locked=\"true\"><span>locked</span></div>")
    );
    // A whole-document write that keeps it unchanged succeeds; one changing it is refused.
    let mut d = doc(src);
    let agent = d.frame_html(Form::Agent, true, None);
    apply(
        &mut d,
        json!({"type": "setDocument", "html": agent.replace(">x<", ">y<")}),
    );
    let agent = d.frame_html(Form::Agent, true, None);
    let r = try_apply(
        &mut d,
        json!({"type": "setDocument", "html": agent.replace(">locked<", ">changed<")}),
    );
    assert_eq!(code(r), "locked");
    // Removing the lock attribute by a whole write is refused too.
    let r = try_apply(
        &mut d,
        json!({"type": "setDocument", "html": agent.replace(" data-uo-locked=\"true\"", "")}),
    );
    assert_eq!(code(r), "locked");
    // setLocked false: editable afterwards.
    apply(
        &mut d,
        json!({"type": "setLocked", "elements": [locked], "locked": false}),
    );
    apply(
        &mut d,
        json!({"type": "setStyle", "element": locked, "styles": {"color": "red"}}),
    );
    // A locked frame refuses everything but setLocked.
    let mut d = doc("<p>a</p>");
    let p = el(&d, "p", 0);
    let mut b = Budget::new();
    let mut env = Env::new(&mut b);
    env.frame_locked = true;
    assert_eq!(
        d.apply(
            &op(json!({"type": "setStyle", "element": p, "styles": {"color": "red"}})),
            &mut env
        )
        .unwrap_err()
        .code(),
        "locked"
    );
    d.apply(
        &op(json!({"type": "setLocked", "elements": [p], "locked": true})),
        &mut env,
    )
    .unwrap();
}

#[test]
fn canvas_el_013_writing_changed_nodes() {
    let mut d = doc("<p style=\"margin:0\">x</p>");
    let p = el(&d, "p", 0);
    apply(
        &mut d,
        json!({"type": "setStyle", "element": p, "styles": {"color": "red"}}),
    );
    assert_eq!(d.source(), "<p style=\"margin:0; color: red;\">x</p>");
    apply(
        &mut d,
        json!({"type": "setStyle", "element": p, "styles": {"margin": null}}),
    );
    assert_eq!(d.source(), "<p style=\"color: red;\">x</p>");
    apply(
        &mut d,
        json!({"type": "setStyle", "element": p, "styles": {"color": ""}}),
    );
    assert_eq!(d.source(), "<p>x</p>");
    apply(
        &mut d,
        json!({"type": "setAttribute", "element": p, "name": "title", "value": "a<b"}),
    );
    assert_eq!(d.source(), "<p title=\"a&lt;b\">x</p>");
    // Moving an li with no end tag writes one.
    let mut d = doc("<ul><li>one<li>two</ul>");
    let one = el(&d, "li", 0);
    let two = el(&d, "li", 1);
    apply(
        &mut d,
        json!({"type": "moveElements", "elements": [one], "to": {"element": two, "place": "after"}}),
    );
    assert_eq!(d.source(), "<ul><li>two<li>one</li></ul>");
}

#[test]
fn canvas_el_014_parse_stability() {
    let mut d = doc("<p>a</p><div>b</div><table><tbody><tr><td>1</td></tr></tbody></table>");
    let p = el(&d, "p", 0);
    let div = el(&d, "div", 0);
    let r = try_apply(
        &mut d,
        json!({"type": "moveElements", "elements": [div], "to": {"element": p, "place": "last"}}),
    );
    assert_eq!(code(r), "invalid_structure");
    let tbody = el(&d, "tbody", 0);
    apply(
        &mut d,
        json!({"type": "insertElements", "to": {"element": tbody, "place": "last"}, "html": "<tr><td>x</td></tr>"}),
    );
    let body = el(&d, "body", 0);
    assert_eq!(
        code(try_apply(
            &mut d,
            json!({"type": "removeElements", "elements": [body]})
        )),
        "invalid_structure"
    );
    // An a inside an a, a void element's child, an HTML element in SVG.
    let mut d = doc("<a href=x>link</a><img><svg><rect/></svg>");
    let a = el(&d, "a", 0);
    let r = try_apply(
        &mut d,
        json!({"type": "insertElements", "to": {"element": a, "place": "last"}, "html": "<a href=y>in</a>"}),
    );
    assert_eq!(code(r), "invalid_structure");
    let img = el(&d, "img", 0);
    let r = try_apply(
        &mut d,
        json!({"type": "insertElements", "to": {"element": img, "place": "last"}, "html": "<b>x</b>"}),
    );
    assert_eq!(code(r), "invalid_structure");
    let rect = el(&d, "rect", 0);
    let r = try_apply(
        &mut d,
        json!({"type": "moveElements", "elements": [a], "to": {"element": rect, "place": "after"}}),
    );
    assert_eq!(code(r), "invalid_structure");
}

#[test]
fn canvas_el_015_attributes_and_classes() {
    let mut d = doc("<svg></svg><div class=\"a  c\"></div>");
    let svg = el(&d, "svg", 0);
    let div = el(&d, "div", 0);
    apply(
        &mut d,
        json!({"type": "setAttribute", "element": svg, "name": "viewBox", "value": "0 0 1 1"}),
    );
    apply(
        &mut d,
        json!({"type": "setAttribute", "element": div, "name": "viewBox", "value": "0 0 1 1"}),
    );
    assert!(d.source().contains("<svg viewBox=\"0 0 1 1\">"));
    assert!(d.source().contains("viewbox=\"0 0 1 1\""));
    let mut d = doc("<div class=\"a  c\"></div>");
    let div = el(&d, "div", 0);
    apply(
        &mut d,
        json!({"type": "setClass", "element": div, "add": ["b"], "remove": ["a"]}),
    );
    assert_eq!(d.source(), "<div class=\"c b\"></div>");
    apply(
        &mut d,
        json!({"type": "setClass", "element": div, "remove": ["c", "b"]}),
    );
    assert_eq!(d.source(), "<div></div>");
    // Reverse restores the exact previous bytes, odd quoting included.
    let mut d = doc("<div TITLE='x &amp; y' data-x=1></div>");
    let div = el(&d, "div", 0);
    apply(
        &mut d,
        json!({"type": "setAttribute", "element": div, "name": "title", "value": "z"}),
    );
    assert_eq!(d.source(), "<div TITLE=\"z\" data-x=1></div>");
    apply(
        &mut d,
        json!({"type": "setAttribute", "element": div, "name": "data-x", "value": null}),
    );
    assert_eq!(d.source(), "<div TITLE=\"z\"></div>");
    // Unchanged: no record.
    let a = try_apply(
        &mut d,
        json!({"type": "setAttribute", "element": div, "name": "title", "value": "z"}),
    )
    .unwrap();
    assert!(!a.changed && a.reverse.is_empty());
    for bad in ["", "a b", "a=b", "a\"", "a/b"] {
        let r = try_apply(
            &mut d,
            json!({"type": "setAttribute", "element": div, "name": bad, "value": "1"}),
        );
        assert_eq!(code(r), "invalid_value", "{bad:?}");
    }
}

#[test]
fn canvas_el_016_inline_styles() {
    let mut d = doc("<div style=\"color:blue !important\"></div>");
    let div = el(&d, "div", 0);
    apply(
        &mut d,
        json!({"type": "setStyle", "element": div, "styles": {"translate": "12px 4px"}, "important": ["translate"]}),
    );
    assert!(d.source().contains("translate: 12px 4px !important;"));
    apply(
        &mut d,
        json!({"type": "setStyle", "element": div, "styles": {"color": "red"}}),
    );
    assert!(d.source().contains("color: red;") || d.source().contains("color: red "));
    assert!(!d.source().contains("red !important"));
    let r = try_apply(
        &mut d,
        json!({"type": "setStyle", "element": div, "styles": {"color": "red; display:none"}}),
    );
    assert_eq!(code(r), "invalid_value");
    apply(
        &mut d,
        json!({"type": "setStyle", "element": div, "styles": {"--Accent": "var(--brand)"}}),
    );
    assert!(d.source().contains("--Accent: var(--brand);"));
}

#[test]
fn canvas_el_017_set_text() {
    let mut d = doc("<p>a &amp; b</p><style>a{}</style>");
    let p = el(&d, "p", 0);
    apply(
        &mut d,
        json!({"type": "setText", "element": p, "index": 0, "text": "x < y"}),
    );
    assert!(d.source().starts_with("<p>x &lt; y</p>"));
    let style = el(&d, "style", 0);
    apply(
        &mut d,
        json!({"type": "setText", "element": style, "index": 0, "text": "a>b{color:red}"}),
    );
    assert!(d.source().contains("<style>a>b{color:red}</style>"));
    let r = try_apply(
        &mut d,
        json!({"type": "setText", "element": style, "index": 0, "text": "</STYLE>"}),
    );
    assert_eq!(code(r), "invalid_structure");
    let mut d = doc("<p>a<b>x</b></p>");
    let r = try_apply(
        &mut d,
        json!({"type": "setText", "element": p, "index": 1, "text": "y"}),
    );
    assert_eq!(code(r), "invalid_value");
    let r = try_apply(
        &mut d,
        json!({"type": "setText", "element": p, "index": 0, "text": ""}),
    );
    assert_eq!(code(r), "invalid_value");
}

#[test]
fn canvas_el_018_replace_children() {
    let mut d = doc("<p>Hello <b>world</b></p><ul></ul><img>");
    let p = el(&d, "p", 0);
    let b = el(&d, "b", 0);
    apply(
        &mut d,
        json!({"type": "replaceChildren", "element": p, "html": format!("Hello <b data-uo-id=\"{b}\">world</b>!")}),
    );
    assert_eq!(el(&d, "b", 0), b);
    let ul = el(&d, "ul", 0);
    apply(
        &mut d,
        json!({"type": "replaceChildren", "element": ul, "html": "<li>a<li>b"}),
    );
    assert_eq!(d.tree().element_children(d.node(&ul).unwrap()).count(), 2);
    let img = el(&d, "img", 0);
    let r = try_apply(
        &mut d,
        json!({"type": "replaceChildren", "element": img, "html": "x"}),
    );
    assert_eq!(code(r), "invalid_structure");
    apply(
        &mut d,
        json!({"type": "replaceChildren", "element": ul, "html": ""}),
    );
    assert!(d.source().contains("<ul></ul>"));
}

#[test]
fn canvas_el_019_replace_element() {
    let mut d = doc("<div><section>x</section></div>");
    let sec = el(&d, "section", 0);
    let a = apply(
        &mut d,
        json!({"type": "replaceElement", "element": sec, "html": "<h2>a</h2><p>b</p>"}),
    );
    assert_eq!(a.changes.removed, vec![sec.clone()]);
    assert_eq!(a.changes.added.len(), 2);
    let h2 = el(&d, "h2", 0);
    apply(
        &mut d,
        json!({"type": "replaceElement", "element": h2, "html": ""}),
    );
    assert!(d.source().contains("<div><p>b</p></div>"));
    let body = el(&d, "body", 0);
    let r = try_apply(
        &mut d,
        json!({"type": "replaceElement", "element": body, "html": "<body></body>"}),
    );
    assert_eq!(code(r), "invalid_structure");
}

#[test]
fn canvas_edit_020_markup_not_read_as_written_is_refused() {
    let mut d = doc("<div><p class=\"a\">One</p></div>");
    let p = el(&d, "p", 0);
    let before = d.source().to_string();
    let r = try_apply(
        &mut d,
        json!({"type": "replaceElement", "element": p, "html": "<p class=\"a\"><div>Two</div></p>"}),
    );
    assert_eq!(code(r), "invalid_structure");
    let div = el(&d, "div", 0);
    let r = try_apply(
        &mut d,
        json!({"type": "replaceChildren", "element": div, "html": "<p><div>x</div></p>"}),
    );
    assert_eq!(code(r), "invalid_structure");
    let r = try_apply(
        &mut d,
        json!({"type": "insertElements", "to": {"element": div, "place": "last"}, "html": "<p><div>x</div></p>"}),
    );
    assert_eq!(code(r), "invalid_structure");
    assert_eq!(d.source(), before);
    // Several roots, optional end tags and table parts the parser adds are fine.
    apply(
        &mut d,
        json!({"type": "replaceChildren", "element": div, "html": "<ul><li>a<li>b</ul><table><tr><td>c</td></tr></table>"}),
    );
}

#[test]
fn canvas_el_020_insert_elements() {
    let mut d = doc("<ul><li>a</li><li>b</li></ul>");
    let a = el(&d, "li", 0);
    apply(
        &mut d,
        json!({"type": "insertElements", "to": {"element": a, "place": "after"}, "html": "<li>x</li>"}),
    );
    assert_eq!(d.source(), "<ul><li>a</li><li>x</li><li>b</li></ul>");
    // Remove, then its reverse: id, bytes and place back (checked by apply).
    let b = el(&d, "li", 2);
    apply(&mut d, json!({"type": "removeElements", "elements": [b]}));
    let html = el(&d, "html", 0);
    let r = try_apply(
        &mut d,
        json!({"type": "insertElements", "to": {"element": html, "place": "before"}, "html": "<p>x</p>"}),
    );
    assert_eq!(code(r), "invalid_structure");
    // ids for restoring: issued and unused.
    let mut d = doc("<div></div>");
    let div = el(&d, "div", 0);
    let r = try_apply(
        &mut d,
        json!({"type": "insertElements", "to": {"element": div, "place": "last"}, "html": "<p>x</p>", "ids": ["e9"]}),
    );
    assert_eq!(code(r), "invalid_value");
    let r = try_apply(
        &mut d,
        json!({"type": "insertElements", "to": {"element": div, "place": "last"}, "html": "<p>x</p>", "ids": ["e1"]}),
    );
    assert_eq!(code(r), "invalid_value");
    // Without ids, written data-uo-id is dropped with an issue.
    let a = apply(
        &mut d,
        json!({"type": "insertElements", "to": {"element": div, "place": "last"}, "html": "<p data-uo-id=\"e2\">x</p>"}),
    );
    assert_eq!(a.issues[0].code, "element_id_dropped");
    assert_eq!(a.created, vec!["e5"]);
    // Inserting after an element with no end tag closes it.
    let mut d = doc("<ul><li>a<li>b</ul>");
    let a = el(&d, "li", 0);
    apply(
        &mut d,
        json!({"type": "insertElements", "to": {"element": a, "place": "after"}, "html": "<b>x</b>"}),
    );
    assert_eq!(d.source(), "<ul><li>a</li><b>x</b><li>b</ul>");
}

#[test]
fn canvas_el_021_remove_elements() {
    let mut d = doc("<div><section><p>a</p></section> <p>b</p></div>");
    let sec = el(&d, "section", 0);
    let p = el(&d, "p", 0);
    let a = apply(
        &mut d,
        json!({"type": "removeElements", "elements": [sec, p]}),
    );
    assert_eq!(a.changes.removed, vec![sec, p]);
    assert_eq!(a.changes.changed, vec![el(&d, "div", 0)]);
    assert_eq!(d.source(), "<div> <p>b</p></div>");
    let mut d = doc("<div><p data-uo-locked=\"true\">a</p></div>");
    let div = el(&d, "div", 0);
    assert_eq!(
        code(try_apply(
            &mut d,
            json!({"type": "removeElements", "elements": [div]})
        )),
        "locked"
    );
}

#[test]
fn canvas_el_022_move_elements() {
    let mut d = doc("<div><p>3</p><p>4</p><p>5</p></div><section><h1>t</h1></section>");
    let p3 = el(&d, "p", 0);
    let p5 = el(&d, "p", 2);
    let sec = el(&d, "section", 0);
    apply(
        &mut d,
        json!({"type": "moveElements", "elements": [p5, p3], "to": {"element": sec, "place": "last"}}),
    );
    assert_eq!(
        d.source(),
        "<div><p>4</p></div><section><h1>t</h1><p>3</p><p>5</p></section>"
    );
    let r = try_apply(
        &mut d,
        json!({"type": "moveElements", "elements": [sec], "to": {"element": p3, "place": "after"}}),
    );
    assert_eq!(code(r), "invalid_structure");
    // A move that leaves everything in place changes nothing.
    let h1 = el(&d, "h1", 0);
    let a = try_apply(
        &mut d,
        json!({"type": "moveElements", "elements": [p3], "to": {"element": h1, "place": "after"}}),
    )
    .unwrap();
    assert!(!a.changed);
}

#[test]
fn canvas_el_023_restack() {
    let src = "<div><i>a</i> <i>b</i> <i>c</i> <i>d</i></div>";
    let names = |d: &FrameDoc| -> String {
        let t = d.tree();
        t.elements()
            .filter(|&n| t.el(n).name == "i")
            .map(|n| crate::html::inner_html(t, n))
            .collect()
    };
    let mut d = doc(src);
    let (a, b) = (el(&d, "i", 0), el(&d, "i", 1));
    apply(
        &mut d,
        json!({"type": "reorderElements", "elements": [a, b], "move": "forward"}),
    );
    assert_eq!(names(&d), "cabd");
    assert_eq!(d.source(), "<div><i>c</i> <i>a</i> <i>b</i> <i>d</i></div>");
    let mut d = doc(src);
    apply(
        &mut d,
        json!({"type": "reorderElements", "elements": [a, b], "move": "front"}),
    );
    assert_eq!(names(&d), "cdab");
    let mut d = doc(src);
    let x0 = el(&d, "i", 2);
    let x1 = el(&d, "i", 3);
    apply(
        &mut d,
        json!({"type": "reorderElements", "elements": [x0, x1], "move": "back"}),
    );
    assert_eq!(names(&d), "cdab");
    let mut d = doc(src);
    let x0 = el(&d, "i", 2);
    let x1 = el(&d, "i", 3);
    apply(
        &mut d,
        json!({"type": "reorderElements", "elements": [x0, x1], "move": "backward"}),
    );
    assert_eq!(names(&d), "acdb");
    let mut d = doc(src);
    let x0 = el(&d, "i", 2);
    let x1 = el(&d, "i", 3);
    let r = try_apply(
        &mut d,
        json!({"type": "reorderElements", "elements": [x0, x1], "move": "forward"}),
    )
    .unwrap();
    assert!(!r.changed);
}

#[test]
fn canvas_el_024_duplicate() {
    let mut d = doc("<main>\n  <div id=\"card\"><label for=\"card\">x</label></div>\n</main>");
    let card = el(&d, "div", 0);
    let a = apply(
        &mut d,
        json!({"type": "duplicateElements", "elements": [card]}),
    );
    assert_eq!(a.changes.added.len(), 2);
    assert_eq!(
        d.source(),
        "<main>\n  <div id=\"card\"><label for=\"card\">x</label></div>\n  <div id=\"card-copy\"><label for=\"card-copy\">x</label></div>\n</main>"
    );
    assert_eq!(a.changes.renamed_html_ids.len(), 1);
    let mut d = doc("<p>3</p><p>4</p><p>5</p>");
    let (p3, p5) = (el(&d, "p", 0), el(&d, "p", 2));
    let a = apply(
        &mut d,
        json!({"type": "duplicateElements", "elements": [p3, p5]}),
    );
    assert_eq!(a.created.len(), 2);
    assert_eq!(d.source(), "<p>3</p><p>3</p><p>4</p><p>5</p><p>5</p>");
}

#[test]
fn canvas_el_025_wrap() {
    let mut d = doc("<div><p>4</p><p>5</p><p>6</p></div>");
    let (p4, p6) = (el(&d, "p", 0), el(&d, "p", 2));
    let a = apply(
        &mut d,
        json!({"type": "wrapElements", "elements": [p4, p6], "attributes": {"data-uo-name": "Group"}}),
    );
    assert_eq!(
        d.source(),
        "<div><div data-uo-name=\"Group\"><p>4</p><p>6</p></div><p>5</p></div>"
    );
    assert_eq!(a.created.len(), 1);
    // A batch: wrap, then style { new: 0 }.
    let mut d = doc("<div><p>4</p></div>");
    let p4 = el(&d, "p", 0);
    let mut b = Budget::new();
    let mut env = Env::new(&mut b);
    let a = d
        .apply(
            &op(json!({"type": "wrapElements", "elements": [p4]})),
            &mut env,
        )
        .unwrap();
    let created = a.created.clone();
    env.created = &created;
    d.apply(
        &op(json!({"type": "setStyle", "element": {"new": 0}, "styles": {"gap": "4px"}})),
        &mut env,
    )
    .unwrap();
    assert_eq!(
        d.source(),
        "<div><div style=\"gap: 4px;\"><p>4</p></div></div>"
    );
    // Two li of a ul in a div.
    let mut d = doc("<ul><li>a</li><li>b</li></ul>");
    let x0 = el(&d, "li", 0);
    let x1 = el(&d, "li", 1);
    let r = try_apply(
        &mut d,
        json!({"type": "wrapElements", "elements": [x0, x1]}),
    );
    assert_eq!(code(r), "invalid_structure");
    let mut d = doc("<div><p>a</p></div><p>b</p>");
    let x0 = el(&d, "p", 0);
    let x1 = el(&d, "p", 1);
    let r = try_apply(
        &mut d,
        json!({"type": "wrapElements", "elements": [x0, x1]}),
    );
    assert_eq!(code(r), "invalid_value");
    // In SVG the wrapper is a g.
    let mut d = doc("<svg><rect/><circle/></svg>");
    let x0 = el(&d, "rect", 0);
    let x1 = el(&d, "circle", 0);
    apply(
        &mut d,
        json!({"type": "wrapElements", "elements": [x0, x1]}),
    );
    assert_eq!(d.source(), "<svg><g><rect/><circle/></g></svg>");
}

#[test]
fn canvas_el_026_unwrap() {
    let mut d = doc("<section><div><p>a</p> <p>b</p></div></section>");
    let (p1, p2) = (el(&d, "p", 0), el(&d, "p", 1));
    let div = el(&d, "div", 0);
    apply(&mut d, json!({"type": "unwrapElements", "elements": [div]}));
    assert_eq!(d.source(), "<section><p>a</p> <p>b</p></section>");
    assert_eq!((el(&d, "p", 0), el(&d, "p", 1)), (p1, p2));
    let body = el(&d, "body", 0);
    assert_eq!(
        code(try_apply(
            &mut d,
            json!({"type": "unwrapElements", "elements": [body]})
        )),
        "invalid_structure"
    );
}

#[test]
fn canvas_el_027_hide_and_show() {
    let mut d = doc("<div style=\"display:flex\">x</div><p>y</p>");
    let div = el(&d, "div", 0);
    apply(
        &mut d,
        json!({"type": "setHidden", "elements": [div], "hidden": true}),
    );
    assert_eq!(
        d.source(),
        "<div style=\"display: none !important\" data-uo-display=\"flex\" data-uo-hidden=\"true\">x</div><p>y</p>"
    );
    // Hiding again changes nothing.
    assert!(
        !try_apply(
            &mut d,
            json!({"type": "setHidden", "elements": [div], "hidden": true})
        )
        .unwrap()
        .changed
    );
    apply(
        &mut d,
        json!({"type": "setHidden", "elements": [div], "hidden": false}),
    );
    assert_eq!(d.source(), "<div style=\"display: flex\">x</div><p>y</p>");
    let p = el(&d, "p", 0);
    apply(
        &mut d,
        json!({"type": "setHidden", "elements": [p], "hidden": true}),
    );
    assert_eq!(
        d.source(),
        "<div style=\"display: flex\">x</div><p style=\"display: none !important;\" data-uo-hidden=\"true\">y</p>"
    );
    apply(
        &mut d,
        json!({"type": "setHidden", "elements": [p], "hidden": false}),
    );
    assert_eq!(d.source(), "<div style=\"display: flex\">x</div><p>y</p>");
}

#[test]
fn canvas_el_028_hyperlinks() {
    let mut d = doc("<p>Read <b>more</b></p><img src=x><div><a href=\"/old\">old</a> text</div>");
    let p = el(&d, "p", 0);
    apply(
        &mut d,
        json!({"type": "setHyperlink", "elements": [p], "href": "/x"}),
    );
    assert!(
        d.source()
            .starts_with("<p><a href=\"/x\">Read <b>more</b></a></p>")
    );
    let img = el(&d, "img", 0);
    apply(
        &mut d,
        json!({"type": "setHyperlink", "elements": [img], "href": "/i", "target": "_blank"}),
    );
    assert!(
        d.source()
            .contains("<a href=\"/i\" target=\"_blank\"><img src=x></a>")
    );
    assert_eq!(el(&d, "img", 0), img);
    apply(
        &mut d,
        json!({"type": "setHyperlink", "elements": [img], "href": null}),
    );
    assert!(d.source().contains("</p><img src=x><div>"));
    // A link among the moved children becomes a span.
    let div = el(&d, "div", 0);
    let old = el(&d, "a", 1);
    apply(
        &mut d,
        json!({"type": "setHyperlink", "elements": [div], "href": "/new"}),
    );
    assert!(
        d.source()
            .ends_with("<div><a href=\"/new\"><span>old</span> text</a></div>")
    );
    assert_eq!(el(&d, "span", 0), old);
    // Setting on a link's element changes the link; target null removes it.
    let mut d = doc("<a href=\"/a\" target=_top><span>s</span></a>");
    let span = el(&d, "span", 0);
    apply(
        &mut d,
        json!({"type": "setHyperlink", "elements": [span], "href": "/b", "target": null}),
    );
    assert_eq!(d.source(), "<a href=\"/b\"><span>s</span></a>");
    // Inside SVG: refused.
    let mut d = doc("<svg><rect/></svg>");
    let x0 = el(&d, "rect", 0);
    let r = try_apply(
        &mut d,
        json!({"type": "setHyperlink", "elements": [x0], "href": "/x"}),
    );
    assert_eq!(code(r), "invalid_structure");
}

#[test]
fn canvas_el_029_rename_ids() {
    let mut d = doc("<div id=\"g\"></div>");
    let body = el(&d, "body", 0);
    let a = apply(
        &mut d,
        json!({"type": "insertElements", "to": {"element": body, "place": "last"}, "renameIds": "clashes",
               "html": "<svg><defs><linearGradient id=\"g\"/></defs><rect fill=\"url(#g)\"/></svg>"}),
    );
    assert!(d.source().contains("id=\"g-copy\""));
    assert!(d.source().contains("fill=\"url(#g-copy)\""));
    assert_eq!(a.changes.renamed_html_ids[0].to, "g-copy");
    // A taken -copy gets -copy-2; a style element's selectors follow.
    let mut d = doc("<div id=\"a\"></div><div id=\"a-copy\"></div>");
    let body = el(&d, "body", 0);
    apply(
        &mut d,
        json!({"type": "insertElements", "to": {"element": body, "place": "last"}, "renameIds": "all",
               "html": "<style>#a{color:red} #ab{}</style><p id=\"a\"><a href=\"#a\">x</a></p>"}),
    );
    assert!(d.source().contains("<style>#a-copy-2{color:red} #ab{}</style><p id=\"a-copy-2\"><a href=\"#a-copy-2\">x</a></p>"));
}

#[test]
fn canvas_el_030_head_block() {
    let mut d = doc("<!doctype html><html><head><title>t</title>\n</head><body></body></html>");
    apply(
        &mut d,
        json!({"type": "setHeadBlock", "html": "<style data-uo-carried>.a{}</style>"}),
    );
    apply(
        &mut d,
        json!({"type": "setHeadBlock", "html": "<style data-uo-carried>.b{}</style>"}),
    );
    assert_eq!(d.source().matches("data-uo-carried").count(), 1);
    assert!(d.source().contains(".b{}"));
    apply(&mut d, json!({"type": "setHeadBlock", "html": null}));
    assert_eq!(
        d.source(),
        "<!doctype html><html><head><title>t</title></head><body></body></html>"
    );
    let r = try_apply(
        &mut d,
        json!({"type": "setHeadBlock", "html": "<style>.a{}</style>"}),
    );
    assert_eq!(code(r), "invalid_value");
    // A head that is implied.
    let mut d = doc("<p>x</p>");
    apply(
        &mut d,
        json!({"type": "setHeadBlock", "html": "<style data-uo-carried>.a{}</style>"}),
    );
    assert_eq!(d.source(), "<style data-uo-carried>.a{}</style><p>x</p>");
}

#[test]
fn canvas_el_031_set_document() {
    let mut d = doc("<p>a</p>");
    apply(
        &mut d,
        json!({"type": "setDocument", "html": "<!doctype html><div>b</div>"}),
    );
    let a = apply(&mut d, json!({"type": "setDocument", "html": ""}));
    assert!(a.changed);
    assert_eq!(d.source(), "");
    let t = d.tree();
    let names: Vec<&str> = t.elements().map(|n| t.el(n).name.as_str()).collect();
    assert_eq!(names, ["html", "head", "body"]);
    assert!(t.elements().all(|n| t.el(n).implied()));
}

#[test]
fn canvas_el_034_change_records() {
    let mut d = doc("<p>3</p><p>4</p>");
    let p = el(&d, "p", 0);
    let a = apply(
        &mut d,
        json!({"type": "duplicateElements", "elements": [p]}),
    );
    assert_eq!(a.changes.added, vec!["e6"]);
    let a = apply(
        &mut d,
        json!({"type": "setStyle", "element": p, "styles": {"color": "red"}}),
    );
    assert_eq!(a.changes.changed, vec![p.clone()]);
    assert!(a.changes.added.is_empty() && a.changes.removed.is_empty());
}

#[test]
fn canvas_el_035_limits() {
    let mut d = doc("<p>a</p>");
    let big = format!("<p>{}</p>", "x".repeat(3_000_001 - 7));
    assert_eq!(big.len(), 3_000_001);
    let r = try_apply(&mut d, json!({"type": "setDocument", "html": big}));
    assert_eq!(code(r), "too_large");
    assert_eq!(d.source(), "<p>a</p>");
    let spans = "<span></span>".repeat(100_001);
    let r = try_apply(&mut d, json!({"type": "setDocument", "html": spans}));
    assert_eq!(code(r), "too_large");
    // 90,000 unclosed divs parse without overflow.
    let deep = "<div>".repeat(90_000);
    let t = parse_document(&deep);
    assert_eq!(t.elements().count(), 90_003);
    // The parse budget: a batch past 96,000,000 bytes is refused and changes nothing.
    let mut d = doc("<p>a</p>");
    let p = el(&d, "p", 0);
    let mut b = Budget::new();
    b.parsed = 96_000_000 - 4;
    let mut env = Env::new(&mut b);
    let r = d.apply(
        &op(json!({"type": "setStyle", "element": p, "styles": {"color": "red"}})),
        &mut env,
    );
    assert_eq!(r.unwrap_err().code(), "too_large");
    assert_eq!(d.source(), "<p>a</p>");
    // Listing more than 10,000 elements.
    let many: Vec<String> = (0..10_001).map(|_| p.clone()).collect();
    assert_eq!(
        code(try_apply(
            &mut d,
            json!({"type": "removeElements", "elements": many})
        )),
        "too_large"
    );
}

#[test]
fn canvas_agent_015_replace_text() {
    let mut d = doc("<div style=\"color: #2743EE\"><p title=\"a&lt;b\">x</p></div>");
    let div = el(&d, "div", 0);
    let before = d.element_id_runs();
    let a = apply(
        &mut d,
        json!({"type": "replaceText", "find": "#2743EE", "replace": "#e8432e"}),
    );
    assert_eq!(a.changes.changed, vec![div]);
    assert_eq!(d.element_id_runs(), before);
    let r = try_apply(
        &mut d,
        json!({"type": "replaceText", "find": "\"", "replace": "'"}),
    );
    let e = r.unwrap_err();
    assert_eq!(e.code(), "text_ambiguous");
    assert!(e.details.unwrap()["count"].as_u64().unwrap() > 1);
    assert_eq!(
        code(try_apply(
            &mut d,
            json!({"type": "replaceText", "find": "nowhere", "replace": "x"})
        )),
        "text_not_found"
    );
    // title="a<b" matches source title="a&lt;b".
    apply(
        &mut d,
        json!({"type": "replaceText", "find": "title=\"a<b\"", "replace": "title=\"c\""}),
    );
    assert!(d.source().contains("<p title=\"c\">"));
    // A replacement that drops a closing template tag.
    let mut d = doc("<template><p>x</p></template>");
    let r = try_apply(
        &mut d,
        json!({"type": "replaceText", "find": "<p>x</p></template>", "replace": "<p>y</p>"}),
    );
    assert_eq!(code(r), "invalid_structure");
    // Text found only in the render form's token block.
    let mut d = doc("<p>x</p>");
    let ctx = FormContext {
        tokens_css: Some(":root{--brand:#123456}"),
        ..FormContext::default()
    };
    let mut b = Budget::new();
    let mut env = Env::new(&mut b);
    env.forms = Some(&ctx);
    let r = d.apply(
        &op(json!({"type": "replaceText", "find": "#123456", "replace": "#654321"})),
        &mut env,
    );
    assert_eq!(r.unwrap_err().code(), "text_supplied");
}
