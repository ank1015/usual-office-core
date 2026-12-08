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

/// Splits `s` at pseudo-random char boundaries into chunks of 1–`max` bytes.
fn chunks(s: &str, seed: u64, max: usize) -> Vec<&str> {
    let mut out = Vec::new();
    let mut x = seed;
    let mut at = 0;
    while at < s.len() {
        x = x
            .wrapping_mul(6_364_136_223_846_793_005)
            .wrapping_add(1_442_695_040_888_963_407);
        let step = 1 + usize::try_from(x >> 33).unwrap_or(0) % max;
        let mut end = (at + step).min(s.len());
        while !s.is_char_boundary(end) {
            end += 1;
        }
        out.push(&s[at..end]);
        at = end;
    }
    out
}

#[test]
fn canvas_agent_016_stream_doc_matches_parsing_every_chunk() {
    use crate::html::StreamDoc;
    for (i, (name, html, _)) in super::parity::corpus().into_iter().enumerate() {
        if html.len() > 40_000 {
            continue;
        }
        let parts = chunks(&html, i as u64 + 1, 64);
        // Parsing after every append is exactly append_stream.
        let mut eager = StreamDoc::new(FrameDoc::empty(), None);
        let mut lazy = StreamDoc::new(FrameDoc::empty(), None);
        let mut old = FrameDoc::empty();
        let mut seen: Vec<(String, usize)> = Vec::new();
        for (k, c) in parts.iter().enumerate() {
            eager.append(c, false, Some(&[])).unwrap();
            lazy.append(c, false, None).unwrap();
            let mut b = Budget::new();
            let mut env = Env::new(&mut b);
            old.append_stream("f", c, &mut env, InlineCheck::Skip)
                .unwrap();
            assert_eq!(eager.display_text(), display_text(eager.source()), "{name}");
            let e = eager.doc();
            assert_eq!(e.source(), old.source(), "{name}");
            assert_eq!(e.element_id_runs(), old.element_id_runs(), "{name}");
            assert_eq!(e.next_element_id(), old.next_element_id(), "{name}");
            // Now and then the lazy one is read; what it read keeps its id.
            if k % 7 == 3 {
                let d = lazy.doc();
                let t = d.tree();
                seen.extend(
                    t.elements()
                        .filter_map(|n| t.el(n).start.as_ref().map(|s| (d.id_of(n), s.span.start))),
                );
            }
        }
        let end = lazy.end();
        assert_eq!(end.source(), html, "{name}");
        assert_eq!(
            crate::html::dump::dump(end.tree()),
            crate::html::dump::dump(old.tree()),
            "{name}"
        );
        let t = end.tree();
        for (id, at) in seen {
            let n = end
                .node(&id)
                .unwrap_or_else(|_| panic!("{name}: {id} kept"));
            assert_eq!(
                t.el(n).start.as_ref().map(|s| s.span.start),
                Some(at),
                "{name}"
            );
        }
    }
}

#[test]
fn canvas_agent_017_stream_doc_display() {
    use crate::html::StreamDoc;
    let texts = [
        "<p>a</p><div cla",
        "<p>a</p><script>let a = '<style>'",
        "<style>.a{color:red",
        "<p>x<!-- note <style>",
        "<SCRIPT>1</ScRiPt><p>x</p><STYLE>p{}</style><!-- c --> tail <",
        "<script>a<script>b</script><style>",
        "<!--><p>ok",
    ];
    for t in texts {
        for max in [1, 2, 3, 5, 64] {
            let mut s = StreamDoc::new(FrameDoc::empty(), None);
            for c in chunks(t, max as u64, max) {
                s.append(c, false, None).unwrap();
                assert_eq!(s.display_text(), display_text(s.source()), "{t} / {max}");
            }
        }
    }
    let mut s = StreamDoc::new(FrameDoc::empty(), None);
    s.append("<body><p>a</p><style>.a{", false, None).unwrap();
    let disp = s.display_doc();
    assert!(disp.source().ends_with("</style>"));
    let p = id_of_tag(s.doc(), "p", 0).unwrap();
    assert_eq!(id_of_tag(&disp, "p", 0).unwrap(), p);
}

#[test]
fn canvas_agent_021_stream_doc_checks() {
    use crate::html::StreamDoc;
    let mut s = StreamDoc::new(FrameDoc::empty(), None);
    assert_eq!(
        s.append("", false, None).unwrap_err().code(),
        "invalid_value"
    );
    assert_eq!(s.append("x", true, None).unwrap_err().code(), "locked");
    let big = "x".repeat(1_000_001);
    assert_eq!(s.append(&big, false, None).unwrap_err().code(), "too_large");
    for _ in 0..3 {
        s.append(&big[1..], false, None).unwrap();
    }
    assert_eq!(s.source().len(), 3_000_000);
    assert_eq!(s.append("x", false, None).unwrap_err().code(), "too_large");
    // A data URI split across chunks is found in the tail and the chunk.
    let mut s = StreamDoc::new(FrameDoc::empty(), None);
    s.append("<p>x</p><img src=\"data:ima", false, Some(&[]))
        .unwrap();
    let e = s
        .append("ge/png;base64,AAAA\">", false, Some(&[]))
        .unwrap_err();
    assert_eq!(e.code(), "inline_data");
    assert_eq!(s.source(), "<p>x</p><img src=\"data:ima");
}
