//! Round trips over the corpus: byte-exact sources, no-op agent-form writes, the render form's
//! parse, and random operations that must stay parse-stable and exactly reversible.

use serde_json::json;

use super::ops::{assert_parse_stable, check_reverse, try_apply};
use super::parity::corpus;
use crate::html::dump::dump;
use crate::html::{Budget, Form, FormContext, FrameDoc, NodeData, parse_document};

pub(super) fn open(src: &str) -> FrameDoc {
    let mut b = Budget::new();
    FrameDoc::open(src.to_string(), &[], 1, &mut b).unwrap().0
}

#[test]
fn canvas_el_008_corpus_set_document_is_byte_identical() {
    for (name, html, _) in corpus() {
        let mut d = open(&html);
        let a = try_apply(&mut d, json!({"type": "setDocument", "html": html})).unwrap();
        assert!(!a.changed, "{name}");
        assert_eq!(d.source(), html, "{name}");
    }
}

#[test]
fn canvas_el_010_corpus_agent_form_write_is_a_no_op() {
    for (name, html, _) in corpus() {
        let mut d = open(&html);
        let runs = d.element_id_runs();
        let agent = d.frame_html(Form::Agent, true, None);
        let a = try_apply(&mut d, json!({"type": "setDocument", "html": agent}))
            .unwrap_or_else(|e| panic!("{name}: {e}"));
        assert!(!a.changed, "{name}: {:?}", a.changes);
        assert_eq!(d.source(), html, "{name}");
        assert_eq!(d.element_id_runs(), runs, "{name}");
    }
}

#[test]
fn canvas_el_009_corpus_render_form_parses_to_the_tree_with_ids() {
    let ctx = FormContext {
        runtime: Some("<script data-uo-runtime></script>"),
        tokens_css: Some(":root{--a:1}"),
        component_head: Some("<style data-uo-component-css>.a{}</style>"),
        ..FormContext::default()
    };
    let mut differ: Vec<String> = Vec::new();
    for (name, html, _) in corpus() {
        let d = open(&html);
        let r = d.render(&ctx);
        let parsed = parse_document(&r.html);
        // Every element with a start tag carries its id; the unmarked ones are the rest.
        let unmarked: Vec<&str> = r.unmarked.iter().map(|u| u.element.as_str()).collect();
        let t = d.tree();
        let ours: Vec<String> = t.elements().map(|n| d.id_of(n)).collect();
        let theirs: Vec<Option<String>> = parsed
            .elements()
            .filter(|&n| {
                let e = parsed.el(n);
                ["data-uo-runtime", "data-uo-tokens", "data-uo-component-css"]
                    .iter()
                    .all(|a| e.attr(a).is_none())
            })
            .map(|n| parsed.el(n).attr("data-uo-id").map(str::to_string))
            .collect();
        if theirs.len() != ours.len() {
            differ.push(name.clone());
            continue;
        }
        for (o, t) in ours.iter().zip(&theirs) {
            // An implied copy of a formatting element copies its original's id in the browser.
            if !unmarked.contains(&o.as_str()) {
                assert_eq!(t.as_deref(), Some(o.as_str()), "{name}");
            }
        }
        // Without the runtime slot, the render form's tree is the source's plus ids.
        let plain = d.render(&FormContext::default());
        let p = parse_document(&plain.html);
        let mut stripped = p.clone();
        for n in stripped.elements().collect::<Vec<_>>() {
            stripped.el_mut(n).attrs.retain(|a| a.name != "data-uo-id");
        }
        assert_eq!(dump(&stripped), dump(t), "{name}");
    }
    assert!(
        differ.is_empty(),
        "the render form parses to another tree: {differ:?}"
    );
}

/// A deterministic pseudo-random sequence.
pub(super) struct Rng(pub(super) u64);

impl Rng {
    fn next(&mut self) -> usize {
        self.0 = self
            .0
            .wrapping_mul(6_364_136_223_846_793_005)
            .wrapping_add(1_442_695_040_888_963_407);
        (self.0 >> 33) as usize
    }

    pub(super) fn below(&mut self, n: usize) -> usize {
        if n == 0 { 0 } else { self.next() % n }
    }
}

const RESTACK: [&str; 4] = ["forward", "backward", "front", "back"];

const SNIPPETS: [&str; 8] = [
    "<p>new</p>",
    "<span class=\"x\">s</span> text",
    "<li>item",
    "<tr><td>c</td></tr>",
    "<div><b>bold<i>both</b>it</i></div>",
    "plain &amp; text",
    "<svg viewBox=\"0 0 1 1\"><rect/></svg>",
    "<!-- c --><img src=\"asset:a1\">",
];

#[test]
fn canvas_el_014_random_operations_stay_parse_stable_and_reversible() {
    let docs = corpus();
    let mut rng = Rng(7);
    let mut applied = 0;
    let mut refused = 0;
    for _ in 0..1200 {
        let (name, html, _) = &docs[rng.below(docs.len())];
        if html.len() > 20_000 {
            continue;
        }
        let mut d = open(html);
        let v = random_op(&d, &mut rng);
        let before = (
            d.source().to_string(),
            d.element_id_runs(),
            d.next_element_id(),
        );
        match try_apply(&mut d, v.clone()) {
            Ok(a) => {
                if a.changed {
                    applied += 1;
                    check_reverse(&mut d, &before, &a);
                } else {
                    assert_eq!(d.source(), before.0, "{name}: {v}");
                }
            }
            Err(e) => {
                refused += 1;
                assert!(
                    matches!(
                        e.code(),
                        "invalid_structure" | "invalid_value" | "locked" | "inline_data"
                    ),
                    "{name}: {v}: {e}"
                );
                assert_eq!(d.source(), before.0, "{name}: refused but changed");
                assert_eq!(d.element_id_runs(), before.1);
            }
        }
        assert_parse_stable(&d);
    }
    assert!(applied > 450, "applied {applied}, refused {refused}");
}

/// A random element operation on `d`'s elements.
pub(super) fn random_op(d: &FrameDoc, rng: &mut Rng) -> serde_json::Value {
    let places = ["before", "after", "first", "last"];
    let t = d.tree();
    let elements: Vec<String> = t.elements().map(|n| d.id_of(n)).collect();
    let pick = |rng: &mut Rng| elements[rng.below(elements.len())].clone();
    let e1 = pick(rng);
    let e2 = pick(rng);
    let place_i = rng.below(4);
    let place = places[place_i];
    let text_child = {
        let n = d.node(&e1).unwrap();
        t.node(n)
            .children
            .iter()
            .position(|&c| matches!(t.node(c).data, NodeData::Text { .. }))
    };
    let text_now = text_child.map_or(String::new(), |i| {
        match &t.node(t.node(d.node(&e1).unwrap()).children[i]).data {
            NodeData::Text { text, .. } => text.clone(),
            _ => String::new(),
        }
    });
    match rng.below(16) {
        // A text extension: what was there stays its start.
        14 => {
            json!({"type": "setText", "element": e1, "index": text_child.unwrap_or(0), "text": format!("{text_now}wide café")})
        }
        15 => {
            json!({"type": "moveElements", "elements": [e1], "to": {"element": e2, "place": places[rng.below(4)]}})
        }
        0 => {
            json!({"type": "setAttribute", "element": e1, "name": "title", "value": "a<\"b\"&c"})
        }
        1 => {
            json!({"type": "setStyle", "element": e1, "styles": {"color": "red", "margin": null}})
        }
        2 => {
            json!({"type": "setText", "element": e1, "index": text_child.unwrap_or(0), "text": "x & <y> é"})
        }
        3 => json!({"type": "removeElements", "elements": [e1, e2]}),
        4 => {
            json!({"type": "moveElements", "elements": [e1], "to": {"element": e2, "place": place}})
        }
        5 => json!({"type": "duplicateElements", "elements": [e1]}),
        6 => json!({"type": "wrapElements", "elements": [e1]}),
        7 => json!({"type": "unwrapElements", "elements": [e1]}),
        8 => {
            json!({"type": "insertElements", "to": {"element": e1, "place": place}, "html": SNIPPETS[rng.below(SNIPPETS.len())]})
        }
        9 => json!({"type": "setHidden", "elements": [e1, e2], "hidden": true}),
        10 => json!({"type": "reorderElements", "elements": [e1], "move": RESTACK[place_i]}),
        11 => json!({"type": "setClass", "element": e1, "add": ["k"], "remove": ["x"]}),
        12 => {
            let n = d.node(&e1).unwrap();
            let inner = d.element_html(n, Form::Agent, true, None).unwrap();
            json!({"type": "replaceChildren", "element": e1, "html": inner})
        }
        _ => json!({"type": "setHyperlink", "elements": [e1], "href": "/x"}),
    }
}

#[test]
fn canvas_el_009_noahs_ark_render_form_parses_to_the_source_tree() {
    let (_, html, _) = corpus()
        .into_iter()
        .find(|(n, _, _)| n == "017-noahs-ark.html")
        .expect("the corpus has it");
    for src in [
        html,
        "<p><b class=x><b class=x><b class=x><b class=x>t</p><p>u<b>v".to_string(),
    ] {
        let d = open(&src);
        let r = d.render(&FormContext::default());
        let mut parsed = parse_document(&r.html);
        let marked: Vec<String> = parsed
            .elements()
            .filter_map(|n| parsed.el(n).attr("data-uo-id").map(str::to_string))
            .collect();
        for n in parsed.elements().collect::<Vec<_>>() {
            parsed.el_mut(n).attrs.retain(|a| a.name != "data-uo-id");
        }
        assert_eq!(dump(&parsed), dump(d.tree()), "{src}");
        // Every element is marked or listed for the runtime.
        let unmarked: Vec<String> = r.unmarked.iter().map(|u| u.element.clone()).collect();
        let t = d.tree();
        for n in t.elements() {
            let id = d.id_of(n);
            assert!(
                marked.contains(&id) || unmarked.contains(&id),
                "{id} in {src}"
            );
        }
        // The agent form keeps every id.
        let agent = d.frame_html(Form::Agent, true, None);
        assert_eq!(
            agent.matches("data-uo-id").count(),
            t.elements().filter(|&n| !t.el(n).implied()).count()
        );
    }
}
