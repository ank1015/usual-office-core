//! Times the frame HTML engine on a large frame (about 3 MB and 100,000 elements): parsing,
//! opening with ids, the forms, the reads and representative element operations.
//!
//! `cargo run --release -p usual-canvas --example html_bench [-- <sections>]`

#![allow(clippy::too_many_lines, clippy::many_single_char_names)]

use std::fmt::Write;
use std::time::{Duration, Instant};

use serde_json::{Value, json};
use usual_canvas::html::{
    Budget, ElementOp, Env, Form, FormContext, FrameDoc, OutlineOptions, ReadHtmlOptions, SearchIn,
    parse_document,
};

/// A deterministic document of `sections` sections of 8 elements each.
fn document(sections: usize) -> String {
    let mut s = String::from(
        "<!doctype html><html><head><title>Bench</title><style>.s{margin:0}</style></head><body>",
    );
    for i in 0..sections {
        let _ = writeln!(
            s,
            "<section class=\"s{}\"><h2 id=\"h{i}\">Heading {i}</h2><p class=\"lead\">Row {i} has \
             <a href=\"/p/{i}\">a link</a> and <b>bold</b> &amp; more, with a few words.</p><ul><li>first</li>\
             <li>item {i}</li></ul></section>",
            i % 7
        );
    }
    s.push_str("</body></html>");
    s
}

fn time<R>(label: &str, f: impl FnOnce() -> R) -> R {
    let start = Instant::now();
    let r = f();
    report(label, start.elapsed());
    r
}

fn try_time<R, E: std::fmt::Display>(label: &str, f: impl FnOnce() -> Result<R, E>) -> R {
    time(label, f).unwrap_or_else(|e| panic!("{label}: {e}"))
}

fn report(label: &str, d: Duration) {
    println!("{label:<44} {:>10.2} ms", d.as_secs_f64() * 1000.0);
}

fn op(v: Value) -> ElementOp {
    let mut v = v;
    v["frame"] = json!("f");
    match usual_canvas::Op::route(v).expect("an operation") {
        usual_canvas::Op::Html(op) => *op,
        other => panic!("expected an element operation, got {other:?}"),
    }
}

/// Applies an operation and its reverse, timing the operation.
fn run(d: &mut FrameDoc, label: &str, v: Value) {
    let o = op(v);
    let mut b = Budget::new();
    let mut env = Env::new(&mut b);
    let start = Instant::now();
    let applied = d.apply(&o, &mut env);
    report(label, start.elapsed());
    let applied = applied.unwrap_or_else(|e| panic!("{label}: {e}"));
    let mut b = Budget::new();
    let mut env = Env::new(&mut b);
    let start = Instant::now();
    for r in &applied.reverse {
        d.apply(r, &mut env).expect("the reverse applies");
    }
    report(&format!("  reverse of {label}"), start.elapsed());
}

fn main() {
    let sections: usize = std::env::args()
        .nth(1)
        .and_then(|a| a.parse().ok())
        .unwrap_or(12_400);
    let html = document(sections);
    let tree = time("parse_document", || parse_document(&html));
    let count = tree.elements().count();
    println!("{} bytes, {count} elements", html.len());

    let mut b = Budget::new();
    let mut d = time("FrameDoc::open (parse, ids)", || {
        FrameDoc::open(html.clone(), &[], 1, &mut b)
            .expect("opens")
            .0
    });
    let runs = d.element_id_runs();
    let mut b = Budget::new();
    time("FrameDoc::open with saved ids", || {
        FrameDoc::open(html.clone(), &runs, d.next_element_id(), &mut b).expect("opens")
    });

    let agent = time("agent form", || d.frame_html(Form::Agent, true, None));
    let ctx = FormContext {
        runtime: Some("<script data-uo-runtime></script>"),
        tokens_css: Some(":root{--a:1}"),
        ..FormContext::default()
    };
    time("render form", || d.render(&ctx));
    time("element tree", || d.element_tree(None, None, false));
    try_time("outline (default)", || {
        d.outline(&OutlineOptions::default(), false, None)
    });
    try_time("readHtml slice at the middle", || {
        d.read_html(
            &ReadHtmlOptions {
                offset: Some(i64::try_from(agent.len() / 2).unwrap_or(0)),
                ..ReadHtmlOptions::default()
            },
            None,
        )
    });
    try_time("readHtml query", || {
        d.read_html(
            &ReadHtmlOptions {
                query: Some("Row 6000 ".into()),
                ..ReadHtmlOptions::default()
            },
            None,
        )
    });
    try_time("search html", || {
        d.search("item 1", Form::Agent, SearchIn::Html, false, None)
    });
    try_time("search text", || {
        d.search("bold & more", Form::Agent, SearchIn::Text, false, None)
    });
    try_time("select .lead a[href^='/p/1']", || {
        d.select(".lead a[href^='/p/1']", None, None)
    });
    try_time("select section:nth-of-type(2n) li + li", || {
        d.select("section:nth-of-type(2n) li + li", None, None)
    });

    let t = d.tree();
    let nth = |tag: &str, i: usize| -> String {
        let n = t
            .elements()
            .filter(|&n| t.el(n).name == tag)
            .nth(i)
            .expect("an element");
        d.id_of(n)
    };
    let mid = sections / 2;
    let (p, h2, ul, section, next) = (
        nth("p", mid),
        nth("h2", mid),
        nth("ul", mid),
        nth("section", mid),
        nth("section", mid + 1),
    );
    run(
        &mut d,
        "setAttribute",
        json!({"type": "setAttribute", "element": p, "name": "title", "value": "x"}),
    );
    run(
        &mut d,
        "setStyle",
        json!({"type": "setStyle", "element": p, "styles": {"color": "red"}}),
    );
    run(
        &mut d,
        "setText",
        json!({"type": "setText", "element": h2, "index": 0, "text": "New heading"}),
    );
    run(
        &mut d,
        "insertElements",
        json!({"type": "insertElements", "to": {"element": ul, "place": "last"}, "html": "<li>new</li>"}),
    );
    run(
        &mut d,
        "replaceChildren",
        json!({"type": "replaceChildren", "element": ul, "html": "<li>only</li>"}),
    );
    run(
        &mut d,
        "removeElements",
        json!({"type": "removeElements", "elements": [p]}),
    );
    run(
        &mut d,
        "moveElements",
        json!({"type": "moveElements", "elements": [section], "to": {"element": next, "place": "after"}}),
    );
    run(
        &mut d,
        "duplicateElements",
        json!({"type": "duplicateElements", "elements": [section]}),
    );
    run(
        &mut d,
        "wrapElements",
        json!({"type": "wrapElements", "elements": [h2]}),
    );
    run(
        &mut d,
        "setHidden",
        json!({"type": "setHidden", "elements": [section], "hidden": true}),
    );
    run(
        &mut d,
        "replaceText",
        json!({"type": "replaceText", "find": "Heading 3</h2>", "replace": "Heading three</h2>"}),
    );
    let mut edited = html.replacen("Heading", "Title", 1);
    edited.push_str("<!-- end -->");
    run(
        &mut d,
        "setDocument (two small changes)",
        json!({"type": "setDocument", "html": edited}),
    );

    let mut b = Budget::new();
    let mut s = FrameDoc::empty();
    let chunks: Vec<&str> = {
        let mut out = Vec::new();
        let mut at = 0;
        while at < html.len() {
            let mut end = (at + 100_000).min(html.len());
            while !html.is_char_boundary(end) {
                end += 1;
            }
            out.push(&html[at..end]);
            at = end;
        }
        out
    };
    let n = chunks.len();
    time(&format!("stream: {n} appends of 100 KB"), || {
        for c in chunks {
            let mut env = Env::new(&mut b);
            s.append_stream("f", c, &mut env, usual_canvas::html::InlineCheck::Skip)
                .expect("appends");
        }
    });
    time("display document mid-stream", || s.display_doc());

    // 1,000 chunks of 1 KB into a frame growing to 1 MB.
    let kb: Vec<&str> = {
        let mut out = Vec::new();
        let mut at = 0;
        while out.len() < 1000 {
            let mut end = (at + 1024).min(html.len());
            while !html.is_char_boundary(end) {
                end += 1;
            }
            out.push(&html[at..end]);
            at = end;
        }
        out
    };
    let mut sd = usual_canvas::html::StreamDoc::new(FrameDoc::empty(), None);
    time("StreamDoc: 1,000 appends of 1 KB", || {
        for c in &kb {
            sd.append(c, false, Some(&[])).expect("appends");
        }
    });
    time("StreamDoc: display text (1 MB)", || sd.display_text());
    time("StreamDoc: display document (1 MB)", || sd.display_doc());
    time("StreamDoc: end (one parse)", || sd.end());
    let mut old = FrameDoc::empty();
    time("append_stream: first 100 of those appends", || {
        for c in &kb[..100] {
            let mut env = Env::new(&mut b);
            old.append_stream("f", c, &mut env, usual_canvas::html::InlineCheck::Skip)
                .expect("appends");
        }
    });
}
