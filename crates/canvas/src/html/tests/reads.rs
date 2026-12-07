//! The reads: the element tree, one element, bounded HTML reads, the outline, search and
//! selectors, against their acceptance criteria.

use std::fmt::Write;

use super::ops::{doc, el};
use crate::html::{
    ChildNode, Form, FrameDoc, HtmlError, OutlineOptions, ReadHtml, ReadHtmlOptions, SearchIn,
    Selector,
};

fn node(d: &FrameDoc, id: &str) -> u32 {
    d.node(id).unwrap()
}

fn agent(d: &FrameDoc) -> String {
    d.frame_html(Form::Agent, true, None)
}

fn utf16_slice(s: &str, start: usize, len: usize) -> String {
    let u: Vec<u16> = s.encode_utf16().collect();
    String::from_utf16(&u[start..start + len]).unwrap()
}

#[test]
fn canvas_edit_041_layer_kinds() {
    let d = doc(concat!(
        "<body><div data-uo-drawing=\"ellipse\" style=\"border-radius:50%\"></div>",
        "<div data-uo-drawing=\"group\" data-uo-name=\"Logo\"><i></i></div>",
        "<div data-uo-name=\"Group\"><i></i></div>",
        "<div data-uo-name=\"Frame\"><i></i></div>",
        "<div data-uo-drawing=\"group\" data-uo-name=\"Frame\" style=\"position:absolute\"><i></i></div>",
        "<div data-uo-name=\"Frame\" style=\"display: flex; gap: 8px\"><i></i></div>",
        "<div data-uo-drawing=\"group\" style=\"display:FLEX !important;flex-direction:column\"><i></i></div>",
        "<div data-uo-drawing=\"rectangle\"></div><div style=\"display:block\"></div></body>"
    ));
    let kinds: Vec<String> = d.layers(false).into_iter().map(|l| l.kind).collect();
    assert_eq!(
        kinds,
        [
            "ellipse",
            "group",
            "group",
            "frame",
            "frame",
            "autoLayout",
            "autoLayoutColumn",
            "box",
            "box"
        ]
    );
}

#[test]
fn canvas_edit_041_layers() {
    let d = doc("<body><h1>Hi</h1><script>x()</script></body>");
    let l = d.layers(false);
    assert_eq!(l.len(), 1);
    assert_eq!(l[0].label, "Hi");
    assert_eq!(l[0].kind, "text");
    assert!(l[0].children.is_empty());

    let long = "word ".repeat(20);
    let d = doc(&format!(
        "<div class=\"card big\" data-uo-hidden=\"true\"><p id=\"x\">{long}</p><img src=\"a.png\"><svg><path d=\"M0 0\"/></svg><br><style>p{{}}</style><div data-uo-defs></div><section data-uo-name=\"Hero\" data-uo-instance=\"c1\"><span>a</span></section></div>"
    ));
    let l = d.layers(false);
    assert_eq!(l.len(), 1);
    let card = &l[0];
    assert_eq!(
        (
            card.label.as_str(),
            card.detail.as_deref(),
            card.kind.as_str()
        ),
        ("div", Some(".card"), "box")
    );
    assert!(card.hidden && !card.hidden_by_ancestor);
    let kids: Vec<&str> = card.children.iter().map(|c| c.kind.as_str()).collect();
    assert_eq!(kids, ["text", "image", "svg", "box"]);
    let p = &card.children[0];
    assert_eq!(p.label.chars().count(), 58);
    assert!(p.label.ends_with('…'));
    assert_eq!(p.detail.as_deref(), Some("#x"));
    assert!(p.hidden_by_ancestor);
    assert!(card.children[2].children.is_empty());
    let hero = &card.children[3];
    assert!(hero.named);
    assert_eq!(hero.label, "Hero");
    assert_eq!(
        hero.component.as_ref().map(|c| c.role.as_str()),
        Some("instance")
    );
    assert_eq!(hero.children[0].label, "a");
}

#[test]
fn canvas_el_032_element_tree() {
    let d = doc("<p>hi</p>");
    let t = d.element_tree(None, None, false);
    let tags: Vec<(&str, bool)> = t.iter().map(|e| (e.tag.as_str(), e.implied)).collect();
    assert_eq!(
        tags,
        [("html", true), ("head", true), ("body", true), ("p", false)]
    );
    assert_eq!(t[0].parent, None);
    assert_eq!(t[3].depth, 2);
    assert_eq!(t[2].child_count, 1);

    let d = doc(
        "<body><main data-uo-name=\"Main\" data-uo-locked=\"true\"><div data-uo-hidden=\"true\"><span><b>x</b></span></div><svg data-uo-drawing=\"pen\"></svg></main>",
    );
    let main = el(&d, "main", 0);
    let t = d.element_tree(Some(node(&d, &main)), Some(1), false);
    let tags: Vec<&str> = t.iter().map(|e| e.tag.as_str()).collect();
    assert_eq!(tags, ["main", "div", "svg"]);
    assert_eq!(t[0].name.as_deref(), Some("Main"));
    assert!(t[0].own_lock && t[0].locked);
    assert!(t[1].locked && !t[1].own_lock);
    assert!(t[1].hidden && !t[1].hidden_by_ancestor);
    assert_eq!(t[2].drawing.as_deref(), Some("pen"));
    let all = d.element_tree(Some(node(&d, &main)), None, false);
    let span = all.iter().find(|e| e.tag == "span").unwrap();
    assert!(!span.hidden && span.hidden_by_ancestor);
    // A locked frame locks every element.
    let t = d.element_tree(None, None, true);
    assert!(t.iter().all(|e| e.locked));
    let v = serde_json::to_value(&t[0]).unwrap();
    assert!(v.get("hiddenByAncestor").is_some() && v.get("childCount").is_some());
}

#[test]
fn canvas_el_033_element_child_nodes_ancestors() {
    let d = doc(
        "<ul><li>a</li><li id=\"x\" title=\"a &amp; b\" class=\"k\">b<!--c--><i>i</i></li><li>c</li></ul>",
    );
    let li = el(&d, "li", 1);
    let e = d.element(node(&d, &li), false);
    let attrs: Vec<(&str, &str)> = e
        .attributes
        .iter()
        .map(|a| (a.name.as_str(), a.value.as_str()))
        .collect();
    assert_eq!(attrs, [("id", "x"), ("title", "a & b"), ("class", "k")]);
    assert_eq!(e.index, 1);
    assert_eq!(e.previous, Some(el(&d, "li", 0)));
    assert_eq!(e.next, Some(el(&d, "li", 2)));
    assert_eq!(e.children, [el(&d, "i", 0)]);
    let first = d.element(node(&d, &el(&d, "li", 0)), false);
    assert_eq!(first.previous, None);
    let v = serde_json::to_value(&e).unwrap();
    assert_eq!(v["tag"], "li");
    assert_eq!(v["index"], 1);

    let kids = d.child_nodes(node(&d, &li));
    assert_eq!(
        kids,
        [
            ChildNode::Text { text: "b".into() },
            ChildNode::Comment { text: "c".into() },
            ChildNode::Element { id: el(&d, "i", 0) },
        ]
    );
    assert_eq!(
        serde_json::to_value(&kids[2]).unwrap(),
        serde_json::json!({"kind": "element", "id": el(&d, "i", 0)})
    );

    let a = d.ancestors(node(&d, &el(&d, "i", 0)));
    let tags: Vec<&str> = a.iter().map(|x| x.tag.as_str()).collect();
    assert_eq!(tags, ["html", "body", "ul", "li"]);
    assert_eq!(a[3].id, li);

    let n = node(&d, &li);
    let agent = d.element_html(n, Form::Agent, false, None).unwrap();
    assert!(agent.contains(&format!("data-uo-id=\"{li}\"")));
    assert!(agent.contains(&format!("data-uo-id=\"{}\"", el(&d, "i", 0))));
    let source = d.element_html(n, Form::Source, false, None).unwrap();
    assert!(!source.contains("data-uo-id"));
}

#[test]
fn canvas_el_028_hyperlink_read() {
    let d = doc("<a href=\"/x\" target=\"_blank\"><span>s</span></a><p>p</p>");
    let h = d.hyperlink(node(&d, &el(&d, "span", 0)));
    assert_eq!(h.element, Some(el(&d, "a", 0)));
    assert_eq!(h.href.as_deref(), Some("/x"));
    assert_eq!(h.target.as_deref(), Some("_blank"));
    let none = d.hyperlink(node(&d, &el(&d, "p", 0)));
    assert_eq!(none.element, None);
}

fn read(d: &FrameDoc, o: ReadHtmlOptions) -> Result<ReadHtml, HtmlError> {
    d.read_html(&o, None)
}

#[test]
fn canvas_agent_009_bounded_reads() {
    let mut body = String::new();
    while body.len() < 50_000 {
        let _ = write!(body, "<p>row {} text</p>", body.len());
    }
    let d = doc(&body);
    let whole = agent(&d);
    let len = whole.encode_utf16().count();
    let ReadHtml::Slice {
        text: a,
        next,
        end,
        length,
        ..
    } = read(&d, ReadHtmlOptions::default()).unwrap()
    else {
        panic!()
    };
    assert_eq!((end, next, length), (20_000, Some(20_000), len));
    let mut joined = a;
    let mut at = 20_000;
    loop {
        let r = read(
            &d,
            ReadHtmlOptions {
                offset: Some(at as i64),
                limit: Some(30_000),
                ..ReadHtmlOptions::default()
            },
        )
        .unwrap();
        let ReadHtml::Slice { text, next, .. } = r else {
            panic!()
        };
        joined.push_str(&text);
        match next {
            Some(n) => at = n,
            None => break,
        }
    }
    assert_eq!(joined, whole);
    let e = read(
        &d,
        ReadHtmlOptions {
            limit: Some(30_001),
            ..ReadHtmlOptions::default()
        },
    )
    .unwrap_err();
    assert_eq!(e.code(), "invalid_value");

    // Seven matches: total 7, five listed, each text holding its match.
    let d = doc("<p>İ x Needle needle NEEDLE needle needle needle needle</p>");
    let r = read(
        &d,
        ReadHtmlOptions {
            query: Some("needle".into()),
            ..ReadHtmlOptions::default()
        },
    )
    .unwrap();
    let ReadHtml::Matches { total, matches, .. } = r else {
        panic!()
    };
    assert_eq!(total, 7);
    assert_eq!(matches.len(), 5);
    let form = agent(&d);
    for m in &matches {
        let inner = utf16_slice(&m.text, m.offset - m.start, m.length);
        assert!(inner.eq_ignore_ascii_case("needle"));
        assert!(utf16_slice(&form, m.offset, m.length).eq_ignore_ascii_case("needle"));
    }
    let r = read(
        &d,
        ReadHtmlOptions {
            query: Some("Needle".into()),
            case_sensitive: true,
            ..ReadHtmlOptions::default()
        },
    )
    .unwrap();
    let ReadHtml::Matches { total, .. } = r else {
        panic!()
    };
    assert_eq!(total, 1);
    let r = read(
        &d,
        ReadHtmlOptions {
            query: Some("absent".into()),
            ..ReadHtmlOptions::default()
        },
    )
    .unwrap();
    assert!(matches!(r, ReadHtml::Matches { total: 0, ref matches, .. } if matches.is_empty()));

    // A surrogate pair is never split.
    let d = doc("<p>a😀b</p>");
    let form = agent(&d);
    let start = form.find("a😀").unwrap();
    let units = form[..start].encode_utf16().count() + 2;
    let r = read(
        &d,
        ReadHtmlOptions {
            limit: Some(units as i64),
            ..ReadHtmlOptions::default()
        },
    )
    .unwrap();
    let ReadHtml::Slice { end, .. } = r else {
        panic!()
    };
    assert_eq!(end, units - 1);
}

#[test]
fn canvas_agent_010_subtree_reads() {
    // About 58,000 characters in the agent form, ids included.
    let inner = "<p>words words words</p>".repeat(1350);
    let d = doc(&format!(
        "<div><section class=\"s\">{inner}</section></div>"
    ));
    let s = el(&d, "section", 0);
    let form = agent(&d);
    let r = read(
        &d,
        ReadHtmlOptions {
            element: Some(s.clone()),
            limit: Some(30_000),
            ..ReadHtmlOptions::default()
        },
    )
    .unwrap();
    let ReadHtml::Slice {
        text: first,
        next,
        length,
        ..
    } = r
    else {
        panic!()
    };
    assert!(length > 55_000 && length <= 60_000, "{length}");
    let start = form.find("<section").unwrap();
    let end = form.find("</section>").unwrap() + "</section>".len();
    assert_eq!(length, form[start..end].encode_utf16().count());
    let r = read(
        &d,
        ReadHtmlOptions {
            element: Some(s.clone()),
            offset: next.map(|n| n as i64),
            limit: Some(30_000),
            ..ReadHtmlOptions::default()
        },
    )
    .unwrap();
    let ReadHtml::Slice {
        text: second, next, ..
    } = r
    else {
        panic!()
    };
    assert_eq!(next, None);
    assert_eq!(first + &second, form[start..end]);
    assert_eq!(
        d.element_selector(node(&d, &s)),
        format!("[data-uo-id=\"{s}\"]")
    );
    let e = read(
        &d,
        ReadHtmlOptions {
            element: Some("e99999".into()),
            ..ReadHtmlOptions::default()
        },
    )
    .unwrap_err();
    assert_eq!(e.code(), "not_found");
}

#[test]
fn canvas_agent_011_outline() {
    let d = doc(
        "<html><head><title>T</title><style>p{}</style></head><body><div><button class=\"btn primary\" data-x=\"1\">Sign up</button></div></body></html>",
    );
    let o = d.outline(&OutlineOptions::default(), false, None).unwrap();
    let b = el(&d, "button", 0);
    assert!(
        o.text.contains(&format!(
            "\n      {b} <button class=\"btn primary\"> \"Sign up\"\n"
        )),
        "{}",
        o.text
    );
    assert!(o.text.contains("<head> (2 elements)\n"), "{}", o.text);
    assert!(!o.text.contains("<title>"));
    assert_eq!(o.total, 7);
    assert!(!o.truncated);

    let mut many = String::new();
    for i in 0..997 {
        let _ = write!(many, "<p>{i}</p>");
    }
    let d = doc(&many);
    let o = d.outline(&OutlineOptions::default(), false, None).unwrap();
    assert_eq!(o.total, 1000);
    assert_eq!(o.nodes, 400);
    assert!(o.truncated);
    assert!(
        o.text.ends_with("… 600 more elements\n"),
        "{}",
        &o.text[o.text.len() - 60..]
    );
    assert_eq!(o.text.lines().count(), 401);

    let mut svg = String::from("<svg>");
    for _ in 0..40 {
        svg.push_str("<rect/>");
    }
    svg.push_str("</svg>");
    let d = doc(&svg);
    let o = d.outline(&OutlineOptions::default(), false, None).unwrap();
    let line = o.text.lines().find(|l| l.contains("<svg>")).unwrap();
    assert!(line.ends_with(" (40 elements)"), "{line}");

    // Depth, long values, quotes, flags, asset URLs.
    let long = "x".repeat(100);
    let d = doc(&format!(
        "<div title=\"{long}\" data-uo-hidden=\"true\"><p>say \"hi\"</p><img src=\"asset:{long}\"></div>"
    ));
    let o = d
        .outline(
            &OutlineOptions {
                depth: Some(2),
                ..OutlineOptions::default()
            },
            true,
            None,
        )
        .unwrap();
    let div = o.text.lines().find(|l| l.contains("<div")).unwrap();
    assert!(
        div.contains(&format!("title=\"{}…\"", "x".repeat(57))),
        "{div}"
    );
    assert!(div.ends_with("> hidden locked (2 elements)"), "{div}");
    let o = d.outline(&OutlineOptions::default(), false, None).unwrap();
    assert!(o.text.contains("\"say \\\"hi\\\"\""), "{}", o.text);
    assert!(o.text.contains(&format!("src=\"asset:{long}\"")));
    let e = d
        .outline(
            &OutlineOptions {
                max_nodes: Some(2001),
                ..OutlineOptions::default()
            },
            false,
            None,
        )
        .unwrap_err();
    assert_eq!(e.code(), "invalid_value");
    // The same after a save and open.
    let reopened = {
        let mut b = crate::html::Budget::new();
        FrameDoc::open(
            d.source().to_string(),
            &d.element_id_runs(),
            d.next_element_id(),
            &mut b,
        )
        .unwrap()
        .0
    };
    assert_eq!(
        reopened
            .outline(&OutlineOptions::default(), false, None)
            .unwrap(),
        d.outline(&OutlineOptions::default(), false, None).unwrap()
    );
}

#[test]
fn canvas_agent_012_search() {
    let d = doc(
        "<p title=\"Sign Up\">İ then <b>Sign Up</b> &amp; Tom &amp; Jerry</p><script>var x = 'Tom & Jerry'</script>",
    );
    let form = agent(&d);
    let hits = d
        .search("sign up", Form::Agent, SearchIn::Html, false, None)
        .unwrap();
    assert_eq!(hits.len(), 2);
    for h in &hits {
        assert_eq!(utf16_slice(&form, h.offset, h.length), "Sign Up");
    }
    assert_eq!(hits[0].place, "attr:title");
    assert_eq!(hits[1].place, "text");
    assert_eq!(hits[1].element, Some(el(&d, "b", 0)));
    assert_eq!(hits[0].element, Some(el(&d, "p", 0)));

    let t = d
        .search("Tom & Jerry", Form::Agent, SearchIn::Text, false, None)
        .unwrap();
    assert_eq!(t.len(), 1);
    assert_eq!(t[0].length, 15);
    assert_eq!(
        utf16_slice(&form, t[0].offset, t[0].length),
        "Tom &amp; Jerry"
    );
    assert_eq!(t[0].place, "text");
    let h = d
        .search("Tom & Jerry", Form::Agent, SearchIn::Html, false, None)
        .unwrap();
    assert_eq!(h.len(), 1);
    assert_eq!(h[0].place, "markup");
    assert_eq!(h[0].element, Some(el(&d, "script", 0)));

    // "i" does not match "İ".
    let i = d
        .search("İ", Form::Agent, SearchIn::Html, false, None)
        .unwrap();
    assert_eq!(i.len(), 1);
    let hits = d
        .search("then", Form::Source, SearchIn::Html, false, None)
        .unwrap();
    assert_eq!(
        utf16_slice(d.source(), hits[0].offset, hits[0].length),
        "then"
    );
    let dots = d
        .search("i", Form::Agent, SearchIn::Text, true, None)
        .unwrap();
    assert!(
        dots.iter()
            .all(|h| utf16_slice(&form, h.offset, h.length) == "i")
    );

    // Markup and attributes outside the text list.
    let m = d
        .search("<b ", Form::Agent, SearchIn::Html, false, None)
        .unwrap();
    assert_eq!(m[0].place, "markup");
    let d2 = doc("<!-- x --><p class=\"wide\">a</p>");
    let c = d2
        .search("wide", Form::Agent, SearchIn::Html, false, None)
        .unwrap();
    assert_eq!(c[0].place, "attr:class");
    assert!(
        d2.search("wide", Form::Agent, SearchIn::Text, false, None)
            .unwrap()
            .is_empty()
    );
    let pre = d2
        .search("x", Form::Agent, SearchIn::Html, false, None)
        .unwrap();
    assert_eq!(pre[0].element, None, "before <html>");
    assert_eq!(
        d.search("", Form::Agent, SearchIn::Html, false, None)
            .unwrap_err()
            .code(),
        "invalid_value"
    );
}

fn select(d: &FrameDoc, s: &str) -> Vec<String> {
    d.select(s, None, None).unwrap().elements
}

fn tags(d: &FrameDoc, s: &str) -> Vec<String> {
    select(d, s)
        .iter()
        .map(|id| {
            let n = d.node(id).unwrap();
            let e = d.tree().el(n);
            match e.attr("id") {
                Some(i) => format!("{}#{i}", e.name),
                None => e.name.clone(),
            }
        })
        .collect()
}

fn err(s: &str) -> &'static str {
    Selector::parse(s).unwrap_err().code()
}

#[test]
fn canvas_agent_013_selector_grammar() {
    let d = doc(concat!(
        "<div class=\"card\" id=\"c1\"><h2 id=\"h\">t</h2><p id=\"p1\">a</p><p id=\"p2\">b</p></div>",
        "<ul><li id=\"l1\"></li><li id=\"l2\"></li><li id=\"l3\"></li></ul>",
        "<a id=\"a1\" href=\"HTTPS://x\">x</a><a id=\"a2\">y</a><a id=\"a3\" href=\"http://y\">z</a>",
        "<h1 id=\"t1\"></h1><h2 id=\"t2\"></h2>",
        "<span id=\"a>b\"></span>",
        "<section><div id=\"d1\"></div><div id=\"d2\"></div><div id=\"d3\"></div></section>",
        "<svg><foreignObject id=\"fo\"></foreignObject><rect viewBox=\"0\"/></svg>",
        "<p id=\"e\"><!-- c --></p><p id=\"lang\" lang=\"en-US\" data-k=\"a b\"></p>",
    ));
    assert_eq!(tags(&d, ".card > h2 + p"), ["p#p1"]);
    assert_eq!(tags(&d, ".card > h2 ~ p"), ["p#p1", "p#p2"]);
    assert_eq!(tags(&d, "ul li:nth-child(2n+1)"), ["li#l1", "li#l3"]);
    assert_eq!(tags(&d, "ul li:nth-child( 2n + 1 )"), ["li#l1", "li#l3"]);
    assert_eq!(tags(&d, "li:nth-child(-n+2)"), ["li#l1", "li#l2"]);
    assert_eq!(tags(&d, "li:nth-last-child(1)"), ["li#l3"]);
    assert_eq!(tags(&d, "[href^=\"https:\" i]"), ["a#a1"]);
    assert_eq!(tags(&d, "[href^=\"https:\"]"), Vec::<String>::new());
    assert_eq!(tags(&d, "a:not([href])"), ["a#a2"]);
    assert_eq!(
        tags(&d, ":is(h1, h2):first-of-type"),
        ["h2#h", "h1#t1", "h2#t2"]
    );
    assert_eq!(tags(&d, "#a\\>b"), ["span#a>b"]);
    assert_eq!(
        tags(&d, "div:nth-last-of-type(odd)"),
        ["div#c1", "div#d1", "div#d3"]
    );
    assert_eq!(tags(&d, "svg foreignObject"), ["foreignObject#fo"]);
    assert!(tags(&d, "svg FOREIGNOBJECT").is_empty());
    assert_eq!(tags(&d, "DIV.card"), ["div#c1"]);
    assert_eq!(tags(&d, "rect[viewBox]").len(), 1);
    assert!(tags(&d, "rect[viewbox]").is_empty());
    assert_eq!(tags(&d, "p:empty"), ["p#e", "p#lang"]);
    assert_eq!(tags(&d, ":root"), ["html"]);
    assert_eq!(tags(&d, "[lang|=en]"), ["p#lang"]);
    assert_eq!(tags(&d, "[data-k~=b]"), ["p#lang"]);
    assert_eq!(tags(&d, "[data-k*=\" \"]"), ["p#lang"]);
    assert_eq!(tags(&d, "[data-k$=b]"), ["p#lang"]);
    assert_eq!(tags(&d, "#\\31 23, #l2"), ["li#l2"]);
    assert_eq!(tags(&d, "section > :only-of-type"), Vec::<String>::new());
    assert_eq!(tags(&d, "h2:only-child"), Vec::<String>::new());
    assert_eq!(
        tags(&d, "ul > :where(#l1, #l3):not(:first-child)"),
        ["li#l3"]
    );
    assert_eq!(tags(&d, "section/**/>div:first-child"), ["div#d1"]);
    let p2 = select(&d, "#p2")[0].clone();
    assert_eq!(select(&d, &format!("[data-uo-id=\"{p2}\"]")), [p2.clone()]);
    assert_eq!(select(&d, &format!("p[data-uo-id={p2}]")), [p2]);
    // Positional paths a browser makes.
    assert_eq!(
        tags(
            &d,
            "body:nth-of-type(1) > section:nth-of-type(1) > div:nth-of-type(2)"
        ),
        ["div#d2"]
    );

    assert_eq!(err("a:hover"), "unsupported_selector");
    let e = Selector::parse("a:hover").unwrap_err();
    assert!(e.message().contains(":hover"));
    assert_eq!(err("p::before"), "unsupported_selector");
    assert_eq!(err("p:before"), "unsupported_selector");
    assert_eq!(err("div:has(p)"), "unsupported_selector");
    assert_eq!(err("li:nth-child(2 of .x)"), "unsupported_selector");
    assert_eq!(err("svg|rect"), "unsupported_selector");
    assert_eq!(err("[xlink|href]"), "unsupported_selector");
    assert_eq!(err("col || td"), "unsupported_selector");
    assert_eq!(err(":scope > p"), "unsupported_selector");
    assert_eq!(err("div >"), "invalid_selector");
    assert_eq!(err("div,"), "invalid_selector");
    assert_eq!(err("[a"), "invalid_selector");
    assert_eq!(err("#1a"), "invalid_selector");
    assert_eq!(err(":nth-child(2 n)"), "invalid_selector");
    assert_eq!(err(":nosuch"), "invalid_selector");
    assert_eq!(err("   "), "invalid_selector");
    assert_eq!(err(&"a".repeat(1001)), "invalid_value");
    assert!(Selector::parse(&"a".repeat(1000)).is_ok());
    assert_eq!(err(""), "invalid_value");
}

#[test]
fn canvas_agent_014_select_and_matches() {
    let d = doc(&"<p>x</p>".repeat(3000));
    let s = d.select("p", None, None).unwrap();
    assert_eq!((s.elements.len(), s.total, s.truncated), (1000, 3000, true));
    let s = d.select("p", None, Some(10_000)).unwrap();
    assert!(!s.truncated);
    assert_eq!(
        d.select("p", None, Some(0)).unwrap_err().code(),
        "invalid_value"
    );
    let p = node(&d, &el(&d, "p", 5));
    assert!(d.matches(p, "body *").unwrap());
    assert!(!d.matches(p, "head *").unwrap());

    // Under a root, the root itself can match; ancestors outside it still count.
    let d = doc("<div class=\"a\"><div class=\"b\"><span></span></div></div>");
    let b = node(&d, &el(&d, "div", 1));
    let s = d.select(".a div, .a span", Some(b), None).unwrap();
    assert_eq!(s.elements, [el(&d, "div", 1), el(&d, "span", 0)]);

    // Deep descendant chains stay fast.
    let deep = "<div>".repeat(2000);
    let d = doc(&deep);
    let s = d
        .select("span div div div div div div div div div", None, None)
        .unwrap();
    assert_eq!(s.total, 0);
    let s = d
        .select("div div div div div div div div div div", None, None)
        .unwrap();
    assert_eq!(s.total, 1991);
}

#[test]
fn canvas_el_001_decoded_text_and_spans() {
    let d = doc("<p>a &amp; b</p>");
    let p = node(&d, &el(&d, "p", 0));
    assert_eq!(
        d.child_nodes(p),
        [ChildNode::Text {
            text: "a & b".into()
        }]
    );
    let t = d.element_tree(None, None, false);
    assert!(t[0].implied && !t[3].implied);
}

#[test]
fn canvas_el_003_tree_construction_examples() {
    let shape = |src: &str| -> Vec<(String, usize, bool)> {
        let d = doc(src);
        d.element_tree(None, None, false)
            .into_iter()
            .skip(3)
            .map(|e| (e.tag, e.depth, e.implied))
            .collect()
    };
    let s = |t: &str, d: usize, i: bool| (t.to_string(), d, i);
    assert_eq!(
        shape("<table><tr><td>a</table>"),
        // The spec's acceptance calls `tr` implied too, but it has a start tag here.
        [
            s("table", 2, false),
            s("tbody", 3, true),
            s("tr", 4, false),
            s("td", 5, false)
        ]
    );
    assert_eq!(
        shape("<p><b>x<p>y"),
        [
            s("p", 2, false),
            s("b", 3, false),
            s("p", 2, false),
            s("b", 3, true)
        ]
    );
    let d = doc("<svg><foreignobject><div>a</div></foreignobject></svg>");
    let t = d.element_tree(None, None, false);
    let fo = t.iter().find(|e| e.tag == "foreignObject").unwrap();
    assert_eq!(fo.namespace, crate::html::Namespace::Svg);
    let div = t.iter().find(|e| e.tag == "div").unwrap();
    assert_eq!(div.namespace, crate::html::Namespace::Html);
    assert_eq!(div.parent.as_deref(), Some(fo.id.as_str()));
}
