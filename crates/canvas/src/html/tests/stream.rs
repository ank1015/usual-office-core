//! Streams on the HTML: identity by start tag place, the display document, and reverses.

use super::ops::check_reverse;
use crate::html::{Budget, Env, Form, FormContext, FrameDoc, InlineCheck, display_text};

fn append(d: &mut FrameDoc, chunk: &str) {
    let before = (
        d.source().to_string(),
        d.element_id_runs(),
        d.next_element_id(),
    );
    let mut b = Budget::new();
    let mut env = Env::new(&mut b);
    let a = d
        .append_stream("f", chunk, &mut env, InlineCheck::Skip)
        .unwrap();
    assert!(a.changed);
    let after = d.clone();
    check_reverse(d, &before, &a);
    *d = after;
}

fn id_of_tag(d: &FrameDoc, tag: &str, nth: usize) -> Option<String> {
    let t = d.tree();
    t.elements()
        .filter(|&n| t.el(n).name == tag)
        .nth(nth)
        .map(|n| d.id_of(n))
}

#[test]
fn canvas_agent_016_stream_identity_by_start_tag_place() {
    let mut d = FrameDoc::empty();
    let chunks = [
        "<!doctype html><html><head><style>",
        "p{color:red}</style></head><body><p>a</p><p>b",
        "</p><div cla",
        "ss=\"x\"><p>a</p></div>",
        "<p>a</p>",
    ];
    append(&mut d, chunks[0]);
    append(&mut d, chunks[1]);
    let p0 = id_of_tag(&d, "p", 0).unwrap();
    let p1 = id_of_tag(&d, "p", 1).unwrap();
    let body = id_of_tag(&d, "body", 0).unwrap();
    append(&mut d, chunks[2]);
    assert_eq!(
        id_of_tag(&d, "div", 0),
        None,
        "a half-written tag is no element yet"
    );
    append(&mut d, chunks[3]);
    let div = id_of_tag(&d, "div", 0).unwrap();
    append(&mut d, chunks[4]);
    assert_eq!(d.source(), chunks.concat());
    assert_eq!(id_of_tag(&d, "p", 0).unwrap(), p0);
    assert_eq!(id_of_tag(&d, "p", 1).unwrap(), p1);
    assert_eq!(id_of_tag(&d, "body", 0).unwrap(), body);
    assert_eq!(id_of_tag(&d, "div", 0).unwrap(), div);
    // A repeated chunk is new elements, never a shift of the old ones.
    let p3 = id_of_tag(&d, "p", 3).unwrap();
    assert_ne!(p3, id_of_tag(&d, "p", 2).unwrap());

    let mut b = Budget::new();
    let mut env = Env::new(&mut b);
    assert_eq!(
        d.append_stream("f", "", &mut env, InlineCheck::Skip)
            .unwrap_err()
            .code(),
        "invalid_value"
    );
    env.frame_locked = true;
    assert_eq!(
        d.append_stream("f", "x", &mut env, InlineCheck::Skip)
            .unwrap_err()
            .code(),
        "locked"
    );
    let big = "x".repeat(1_000_001);
    let mut env = Env::new(&mut b);
    assert_eq!(
        d.append_stream("f", &big, &mut env, InlineCheck::Skip)
            .unwrap_err()
            .code(),
        "too_large"
    );
    // CANVAS-AGENT-022: 1,000,000 bytes apply.
    let mut whole = d.clone();
    let mut env = Env::new(&mut b);
    whole
        .append_stream("f", &big[1..], &mut env, InlineCheck::Skip)
        .unwrap();
    // Inline data in the joined chunk is refused.
    let data = format!("<img src=\"data:image/png;base64,{}\">", "A".repeat(4000));
    let mut env = Env::new(&mut b);
    let e = d
        .append_stream(
            "f",
            &data,
            &mut env,
            InlineCheck::Stream {
                submitted: &data,
                held: &[],
            },
        )
        .unwrap_err();
    assert_eq!(e.code(), "inline_data");
}

#[test]
fn canvas_agent_017_display_document() {
    assert_eq!(display_text("<p>a</p><div cla"), "<p>a</p>");
    assert_eq!(display_text("<p>a</p><script>let a ="), "<p>a</p>");
    assert_eq!(
        display_text("<style>.a{color:red"),
        "<style>.a{color:red</style>"
    );
    let mut d = FrameDoc::empty();
    append(&mut d, "<body><p>a</p><style>.a{color:red}");
    append(&mut d, "</style><script>var s = 1;");
    let disp = d.display_doc();
    let ctx = FormContext {
        runtime: Some("<script data-uo-runtime></script>"),
        ..FormContext::default()
    };
    let render = disp.render(&ctx).html;
    assert!(!render.contains("var s"), "{render}");
    let p = id_of_tag(&d, "p", 0).unwrap();
    let agent = disp.frame_html(Form::Agent, true, None);
    assert!(
        agent.contains(&format!("<p data-uo-id=\"{p}\">")),
        "{agent}"
    );
    let style = id_of_tag(&d, "style", 0).unwrap();
    assert_eq!(id_of_tag(&disp, "style", 0).unwrap(), style);

    let mut d = FrameDoc::empty();
    append(&mut d, "<div><style>.a{");
    let disp = d.display_doc();
    assert!(disp.source().ends_with("</style>"));
    assert_eq!(
        id_of_tag(&disp, "div", 0).unwrap(),
        id_of_tag(&d, "div", 0).unwrap()
    );
}
