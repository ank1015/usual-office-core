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

/// The best of three runs of `run` on `input`, in seconds.
fn best<T>(input: &T, run: &impl Fn(&T)) -> f64 {
    (0..3)
        .map(|_| {
            let t = std::time::Instant::now();
            run(input);
            t.elapsed().as_secs_f64()
        })
        .fold(f64::INFINITY, f64::min)
}

/// `run` grows about linearly: on four times the input it takes under eight times as long
/// (quadratic would be sixteen). Ratios, not wall time, so a loaded machine or a slow runner
/// doesn't fail it; times under 5 ms count as 5 ms so noise can't make a ratio. The 60 s
/// backstop only catches a hang. Returns the ratio.
fn linear<T>(what: &str, n: usize, make: impl Fn(usize) -> T, run: impl Fn(&T)) -> f64 {
    let start = std::time::Instant::now();
    let small = best(&make(n), &run).max(0.005);
    let large = best(&make(4 * n), &run).max(0.005);
    let ratio = large / small;
    eprintln!(
        "{what}: {small:.3} s at {n}, {large:.3} s at {}, {ratio:.1}x",
        4 * n
    );
    assert!(ratio < 8.0, "{what}: 4x the input took {ratio:.1}x as long");
    let total = start.elapsed().as_secs();
    assert!(total < 60, "{what}: {total} s");
    ratio
}

/// Duplicate attributes are found in one look past a few (CANVAS-EL-002).
#[test]
fn canvas_el_002_many_attributes_parse_in_linear_time() {
    let attributes = |n: usize| {
        let mut src = String::from("<p");
        for i in 0..n {
            write!(src, " a{i}").unwrap();
        }
        src.push_str(" a5>x</p>");
        (n, src)
    };
    linear("attributes", 50_000, attributes, |(n, src)| {
        let t = parse_document(src);
        let p = t.elements().find(|&e| t.el(e).is("p")).unwrap();
        assert_eq!(t.el(p).attrs.len(), *n);
    });
}

/// No lookup walks the stack of open elements (CANVAS-EL-003).
#[test]
fn canvas_el_003_deep_stacks_parse_in_linear_time() {
    type Source = fn(usize) -> String;
    let cases: [(&str, Source); 4] = [
        ("x<b> in a table", |n| {
            format!("<table>{}", "x<b>".repeat(n))
        }),
        ("<b><div></b>", |n| "<b><div></b>x".repeat(n)),
        ("<span><div> in a p", |n| {
            format!("<p>{}", "<span><div>".repeat(n / 2))
        }),
        ("unmatched </q>", |n| {
            format!("{}{}", "<span>".repeat(n), "</q>".repeat(n))
        }),
    ];
    for (what, make) in cases {
        linear(what, 25_000, make, |src| {
            parse_document(src);
        });
    }
}

/// The held text's data URIs are read once (CANVAS-AGENT-021).
#[test]
fn canvas_agent_021_many_data_uris_check_in_linear_time() {
    let uris = |n: usize| {
        let mut held = String::new();
        for i in 0..n {
            write!(
                held,
                "<i style=\"background:url(data:image/png;base64,Q{i:07})\"></i>"
            )
            .unwrap();
        }
        held.truncate(held.rfind("<i").unwrap());
        (held.clone(), held)
    };
    linear("held data URIs", 39_000, uris, |(submitted, held)| {
        assert!(crate::html::added_inline_data(submitted, held.as_str()).is_empty());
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
    // Both sizes are past the 100,000-element limit, so a parse that stops there costs about
    // the same on either; one that read on would take about four times as long.
    let set = |src: &String| {
        let mut d = doc("<p>x</p>");
        let e = try_apply(&mut d, json!({"type": "setDocument", "html": src})).unwrap_err();
        assert_eq!(e.code(), "too_large");
    };
    let ratio = linear("past the element limit", 250_000, |n| "<i>".repeat(n), set);
    assert!(ratio < 2.0, "4x the input took {ratio:.1}x as long");
}

/// A source ending inside a doctype gets the render form's blocks after it, the doctype and
/// quirks mode kept (CANVAS-EL-009).
#[test]
fn canvas_el_009_blocks_after_an_unended_doctype() {
    use crate::html::{FormContext, NodeData};
    let doctype = |t: &crate::html::Tree| {
        t.node(0)
            .children
            .iter()
            .find_map(|&c| match &t.node(c).data {
                NodeData::Doctype {
                    name,
                    public_id,
                    system_id,
                    ..
                } => Some(format!("{name}|{public_id}|{system_id}")),
                _ => None,
            })
    };
    for src in [
        "<!DOCTYPE htm",
        "<!DOCTYPE html",
        "<!DOCTYPE html ",
        "<!DOCTYPE",
        "<!DOCTYPE html PUBLIC \"x",
        "<!DOCTYPE html SYSTEM 'y",
    ] {
        let d = doc(src);
        let ctx = FormContext {
            runtime: Some("<script data-uo-runtime></script>"),
            tokens_css: Some(":root{--a:1}"),
            ..FormContext::default()
        };
        let r = d.render(&ctx);
        let t = parse_document(&r.html);
        assert_eq!(t.quirks, d.tree().quirks, "{src} → {}", r.html);
        assert_eq!(doctype(&t), doctype(d.tree()), "{src} → {}", r.html);
        let script = t.elements().find(|&n| t.el(n).is("script"));
        assert!(
            script.is_some_and(|n| t.el(t.parent_element(n).unwrap()).is("head")),
            "{src} → {}",
            r.html
        );
    }
}

/// A slice of one unit at a surrogate pair takes the whole character (CANVAS-AGENT-009).
#[test]
fn canvas_agent_009_slice_takes_a_whole_character() {
    use crate::html::{ReadHtml, ReadHtmlOptions};
    let d = doc("<p>😀</p>");
    let form = d.frame_html(crate::html::Form::Agent, true, None);
    let at = form[..form.find('😀').unwrap()].encode_utf16().count();
    let r = d
        .read_html(
            &ReadHtmlOptions {
                offset: Some(at as i64),
                limit: Some(1),
                ..ReadHtmlOptions::default()
            },
            None,
        )
        .unwrap();
    let ReadHtml::Slice { text, next, .. } = r else {
        panic!()
    };
    assert_eq!(text, "😀");
    assert_eq!(next, Some(at + 2));
}

/// A text search hit covers whole character references (CANVAS-AGENT-012).
#[test]
fn canvas_agent_012_text_hits_cover_whole_references() {
    use crate::html::{Form, SearchIn};
    let d = doc("<p>a&NotEqualTilde;b</p>");
    let form = d.frame_html(Form::Agent, true, None);
    let units: Vec<u16> = form.encode_utf16().collect();
    for q in ["\u{2242}", "\u{338}", "\u{338}b", "a\u{2242}"] {
        let hits = d
            .search(q, Form::Agent, SearchIn::Text, true, None)
            .unwrap();
        assert_eq!(hits.len(), 1, "{q}");
        let h = &hits[0];
        let text = String::from_utf16(&units[h.offset..h.offset + h.length]).unwrap();
        assert!(text.contains("&NotEqualTilde;"), "{q}: {text}");
    }
}

/// setStyle values: no trailing backslash, no `;`, `{` or `}` outside strings and parentheses;
/// whitespace removes; an attribute left with no declaration goes (CANVAS-EL-016).
#[test]
fn canvas_el_016_style_values_and_removal() {
    let mut d = doc("<p style=\"margin: 0 ;;;\">x</p>");
    let p = d.id_of(d.tree().elements().nth(3).unwrap());
    for bad in ["red\\", "a{b}", "a}", "[a;b]", "{a:b}"] {
        let e = try_apply(
            &mut d,
            json!({"type": "setStyle", "element": p, "styles": {"color": bad}}),
        )
        .unwrap_err();
        assert_eq!(e.code(), "invalid_value", "{bad}");
    }
    for good in ["url(a;b{c}.png)", "\"a;{}\"", r"red\;x"] {
        let mut d = doc("<p>x</p>");
        try_apply(
            &mut d,
            json!({"type": "setStyle", "element": p, "styles": {"content": good}}),
        )
        .unwrap_or_else(|e| panic!("{good}: {e}"));
    }
    try_apply(
        &mut d,
        json!({"type": "setStyle", "element": p, "styles": {"margin": "  "}}),
    )
    .unwrap();
    assert_eq!(d.source(), "<p>x</p>");
}

/// References written with character references are mapped and listed; mapped URLs in unquoted
/// values are written quoted (CANVAS-AGENT-027, CANVAS-EL-009).
#[test]
fn canvas_agent_027_escaped_and_unquoted_references() {
    use std::collections::BTreeMap;

    use crate::html::FormContext;
    let src = "<p style=\"background:url(&quot;asset:a3&quot;)\">x</p><img src=asset:a1 alt=a><div style=background:url(asset:a2);x:\"y\">z</div>";
    let d = doc(src);
    let listed: Vec<String> = d
        .asset_refs(&|_| true)
        .into_iter()
        .map(|r| r.asset)
        .collect();
    assert_eq!(listed, ["a3", "a1", "a2"]);
    let urls: BTreeMap<String, String> = [
        ("a1", "https://x.test/a b.png?q=1&r='2'"),
        ("a2", "https://x.test/2.png"),
        ("a3", "https://x.test/3.png"),
    ]
    .into_iter()
    .map(|(a, b)| (a.to_string(), b.to_string()))
    .collect();
    let r = d.render(&FormContext {
        asset_urls: Some(&urls),
        ..FormContext::default()
    });
    assert!(
        r.html
            .contains("src=\"https://x.test/a b.png?q=1&amp;r='2'\""),
        "{}",
        r.html
    );
    let t = parse_document(&r.html);
    let attr = |tag: &str, name: &str| {
        let n = t.elements().find(|&n| t.el(n).is(tag)).unwrap();
        t.el(n).attr(name).unwrap().to_string()
    };
    assert_eq!(attr("img", "src"), urls["a1"]);
    assert_eq!(attr("img", "alt"), "a");
    assert_eq!(
        attr("p", "style"),
        "background:url(\"https://x.test/3.png\")"
    );
    assert_eq!(
        attr("div", "style"),
        "background:url(https://x.test/2.png);x:\"y\""
    );
}

/// The display text never leaves a script open (CANVAS-AGENT-017).
#[test]
fn canvas_agent_017_display_never_leaves_a_script_open() {
    use crate::html::{FrameDoc, StreamDoc, display_text};
    for (src, shown) in [
        ("<p>a</p><script>a<script>b", "<p>a</p>"),
        ("<p>a</p><script>x = \"<script\"", "<p>a</p>"),
        ("<p>a</p><script>a</scripts>b", "<p>a</p>"),
        ("<p>a</p><script><!--<script></script>x", "<p>a</p>"),
        ("<p>a</p><svg><script>alert(1", "<p>a</p><svg>"),
        ("<script>a</script><p>b", "<script>a</script><p>b"),
    ] {
        assert_eq!(display_text(src), shown, "{src}");
        let mut b = crate::html::Budget::new();
        let (d, _) = FrameDoc::open(String::new(), &[], 1, &mut b).unwrap();
        let mut s = StreamDoc::new(d, None);
        for c in src.chars() {
            s.append(&c.to_string(), false, None).unwrap();
        }
        assert_eq!(s.display_text(), shown, "{src}");
    }
}

/// In a quirks-mode document ids and classes match case-insensitively (CANVAS-AGENT-013).
#[test]
fn canvas_agent_013_quirks_mode_ids_and_classes() {
    let quirks = doc("<p id=Main class=\"Big x\">a</p>");
    let standard = doc("<!doctype html><p id=Main class=\"Big x\">a</p>");
    for sel in ["#main", ".big", "p#MAIN.BIG"] {
        assert_eq!(quirks.select(sel, None, None).unwrap().total, 1, "{sel}");
        assert_eq!(standard.select(sel, None, None).unwrap().total, 0, "{sel}");
    }
    assert_eq!(standard.select("#Main.Big", None, None).unwrap().total, 1);
    assert_eq!(quirks.select("[id=main]", None, None).unwrap().total, 0);
}

/// A stream's parse is counted in the budget, and its end reports the element limit
/// (CANVAS-EL-035).
#[test]
fn canvas_el_035_stream_end_is_budgeted_and_counted() {
    use crate::html::{Budget, StreamDoc};
    let mut b = Budget::new();
    let (d, _) = FrameDoc::open(String::new(), &[], 1, &mut b).unwrap();
    let mut s = StreamDoc::new(d, None);
    for _ in 0..3 {
        s.append(&"<i>".repeat(40_000), false, None).unwrap();
    }
    let mut small = Budget {
        parsed: 96_000_000 - 100,
        written: 0,
    };
    assert_eq!(
        s.clone().end_in(&mut small).unwrap_err().code(),
        "too_large"
    );
    let mut b = Budget::new();
    let (doc, over) = s.end_in(&mut b).unwrap();
    assert_eq!(b.parsed, 360_000);
    assert_eq!(doc.tree().elements().count(), 120_003);
    assert_eq!(over.unwrap().code(), "too_large");
}
