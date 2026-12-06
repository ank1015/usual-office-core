//! Tests for CANVAS-COMP. A small HTML parser and element tree stand in for the canvas's own.

#![allow(clippy::too_many_lines, clippy::many_single_char_names)]

use std::collections::BTreeMap;

use super::*;
use crate::tokens::{self, Stamp, TokenKind, TokenOp, TokenValue, Tokens};

// ----- test parser and tree -----

/// A forgiving HTML parser: elements, attributes, text, comments, void and raw-text elements,
/// `/>` on any element. An end tag closes up to its open element.
fn parse(html: &str) -> Fragment {
    let mut f = Fragment::default();
    let mut open: Vec<usize> = Vec::new();
    let len = html.len();
    let mut i = 0;
    let skip_ws = |j: &mut usize| {
        while *j < len && html.as_bytes()[*j].is_ascii_whitespace() {
            *j += 1;
        }
    };
    while i < len {
        let rest = &html[i..];
        if let Some(after) = rest.strip_prefix("<!--") {
            let end = after.find("-->").map_or(len, |e| i + 4 + e);
            f.push(
                open.last().copied(),
                NodeData::Comment(html[i + 4..end].to_owned()),
            );
            i = (end + 3).min(len);
            continue;
        }
        if rest.starts_with("</") {
            let end = rest.find('>').map_or(len, |e| i + e);
            let name = html[i + 2..end].trim().to_ascii_lowercase();
            if let Some(pos) = open.iter().rposition(|&n| f.tag(n) == Some(name.as_str())) {
                open.truncate(pos);
            }
            i = (end + 1).min(len);
            continue;
        }
        if rest.starts_with('<') && rest[1..].starts_with(|c: char| c.is_ascii_alphabetic()) {
            let after = &rest[1..];
            let name_end = after
                .find(|c: char| c.is_ascii_whitespace() || c == '>' || c == '/')
                .unwrap_or(after.len());
            let tag = after[..name_end].to_ascii_lowercase();
            let mut j = i + 1 + name_end;
            let mut attrs: Vec<(String, String)> = Vec::new();
            let mut self_close = false;
            loop {
                skip_ws(&mut j);
                if j >= len {
                    break;
                }
                let c = html.as_bytes()[j];
                if c == b'>' {
                    j += 1;
                    break;
                }
                if html[j..].starts_with("/>") {
                    self_close = true;
                    j += 2;
                    break;
                }
                if c == b'/' {
                    j += 1;
                    continue;
                }
                let n_end = html[j..]
                    .find(|c: char| c.is_ascii_whitespace() || c == '=' || c == '>' || c == '/')
                    .map_or(len, |e| j + e);
                let name = html[j..n_end].to_ascii_lowercase();
                j = n_end;
                skip_ws(&mut j);
                let mut value = String::new();
                if j < len && html.as_bytes()[j] == b'=' {
                    j += 1;
                    skip_ws(&mut j);
                    let q = html.as_bytes().get(j).copied();
                    if q == Some(b'"') || q == Some(b'\'') {
                        let q = q.unwrap_or(b'"') as char;
                        let end = html[j + 1..].find(q).map_or(len, |e| j + 1 + e);
                        value = decode_entities(&html[j + 1..end]);
                        j = (end + 1).min(len);
                    } else {
                        let end = html[j..]
                            .find(|c: char| c.is_ascii_whitespace() || c == '>')
                            .map_or(len, |e| j + e);
                        value = decode_entities(&html[j..end]);
                        j = end;
                    }
                }
                if !name.is_empty() && !attrs.iter().any(|(n, _)| *n == name) {
                    attrs.push((name, value));
                }
            }
            let node = f.element(open.last().copied(), &tag, attrs);
            i = j;
            if is_void(&tag) || self_close {
                continue;
            }
            if is_raw_text(&tag) {
                let close = format!("</{tag}");
                let end = html[i..].find(&close).map_or(len, |e| i + e);
                if end > i {
                    f.text(Some(node), &html[i..end]);
                }
                i = html[end..].find('>').map_or(len, |e| end + e + 1);
                continue;
            }
            open.push(node);
            continue;
        }
        let end = rest[1..].find('<').map_or(len, |e| i + 1 + e);
        f.text(open.last().copied(), &decode_entities(&html[i..end]));
        i = end;
    }
    f
}

#[derive(Debug)]
struct Parser;

impl ParseHtml for Parser {
    fn parse_fragment(&self, html: &str, _context: &str) -> Fragment {
        parse(html)
    }
}

/// An element tree over a fragment: ids live beside the nodes, never in the markup.
#[derive(Debug, Default)]
struct Tree {
    doc: Fragment,
    ids: Vec<Option<String>>,
    next: u32,
}

impl Tree {
    fn new(html: &str) -> Self {
        let mut tree = Tree::default();
        let parsed = parse(html);
        let tops = tree.graft(&parsed);
        tree.doc.roots = tops;
        tree
    }

    /// The source: the markup with no ids.
    fn source(&self) -> String {
        self.doc.html()
    }

    /// Copies a parsed fragment's nodes in, giving ids; returns the top nodes.
    fn graft(&mut self, parsed: &Fragment) -> Vec<usize> {
        let mut tops = Vec::new();
        for &root in &parsed.roots {
            let base = self.doc.nodes.len();
            let mut scratch = Fragment {
                nodes: std::mem::take(&mut self.doc.nodes),
                roots: Vec::new(),
            };
            let top = scratch.copy_from(parsed, root, None);
            self.doc.nodes = scratch.nodes;
            tops.push(top);
            self.ids.resize(self.doc.nodes.len(), None);
            for n in base..self.doc.nodes.len() {
                if !self.doc.is_element(n) {
                    continue;
                }
                let wanted = self.doc.attr(n, attr::ID).map(str::to_owned);
                self.doc.set_attr(n, attr::ID, None);
                let id = match wanted {
                    Some(w) if !self.ids.iter().any(|i| i.as_deref() == Some(w.as_str())) => w,
                    _ => {
                        self.next += 1;
                        format!("e{}", self.next)
                    }
                };
                self.ids[n] = Some(id);
            }
        }
        tops
    }

    fn node(&self, id: &str) -> usize {
        self.ids
            .iter()
            .position(|i| i.as_deref() == Some(id))
            .unwrap_or_else(|| panic!("no element {id}"))
    }

    fn id(&self, node: usize) -> String {
        self.ids[node].clone().unwrap_or_default()
    }

    fn parent(&self, node: usize) -> Option<usize> {
        self.doc
            .nodes
            .iter()
            .position(|n| n.children.contains(&node))
    }

    fn siblings(&mut self, parent: Option<usize>) -> &mut Vec<usize> {
        match parent {
            Some(p) => &mut self.doc.nodes[p].children,
            None => &mut self.doc.roots,
        }
    }

    fn forget(&mut self, node: usize) {
        for n in self.doc.descendants(node) {
            self.ids[n] = None;
        }
    }

    /// The id of the first element (in document order) with this attribute value.
    fn find(&self, name: &str, value: &str) -> String {
        self.find_all(name, value)
            .into_iter()
            .next()
            .unwrap_or_else(|| panic!("no element with {name}={value}"))
    }

    fn find_all(&self, name: &str, value: &str) -> Vec<String> {
        let mut out = Vec::new();
        for &root in &self.doc.roots {
            for n in self.doc.descendants(root) {
                if self.doc.attr(n, name) == Some(value) {
                    out.push(self.id(n));
                }
            }
        }
        out
    }

    fn outer(&self, id: &str) -> String {
        self.doc.outer_html(self.node(id))
    }

    fn attr_of(&self, id: &str, name: &str) -> Option<String> {
        self.doc.attr(self.node(id), name).map(str::to_owned)
    }
}

impl ElementTree for Tree {
    fn tag(&self, element: &str) -> Option<String> {
        let n = self
            .ids
            .iter()
            .position(|i| i.as_deref() == Some(element))?;
        self.doc.tag(n).map(str::to_owned)
    }

    fn attributes(&self, element: &str) -> Vec<(String, String)> {
        self.doc.attrs(self.node(element)).to_vec()
    }

    fn children(&self, parent: Option<&str>) -> Vec<TreeChild> {
        let list = match parent {
            Some(p) => self.doc.nodes[self.node(p)].children.clone(),
            None => self.doc.roots.clone(),
        };
        list.into_iter()
            .map(|n| match &self.doc.nodes[n].data {
                NodeData::Element { .. } => TreeChild::Element(self.id(n)),
                NodeData::Text(t) => TreeChild::Text(t.clone()),
                NodeData::Comment(t) => TreeChild::Comment(t.clone()),
            })
            .collect()
    }

    fn set_attribute(&mut self, element: &str, name: &str, value: Option<&str>) {
        let n = self.node(element);
        self.doc.set_attr(n, name, value);
    }

    fn insert(&mut self, parent: Option<&str>, index: usize, html: &str) -> Vec<String> {
        let p = parent.map(|p| self.node(p));
        let tops = self.graft(&parse(html));
        let list = self.siblings(p);
        let at = index.min(list.len());
        list.splice(at..at, tops.iter().copied());
        tops.into_iter()
            .filter(|&n| self.doc.is_element(n))
            .map(|n| self.id(n))
            .collect()
    }

    fn remove(&mut self, element: &str) {
        let n = self.node(element);
        let p = self.parent(n);
        self.forget(n);
        self.siblings(p).retain(|&c| c != n);
    }

    fn replace(&mut self, element: &str, html: &str) -> Vec<String> {
        let n = self.node(element);
        let p = self.parent(n);
        self.forget(n);
        let tops = self.graft(&parse(html));
        let list = self.siblings(p);
        let at = list.iter().position(|&c| c == n).unwrap_or(list.len());
        list.splice(
            at..=at.min(list.len().saturating_sub(1)),
            tops.iter().copied(),
        );
        tops.into_iter()
            .filter(|&n| self.doc.is_element(n))
            .map(|n| self.id(n))
            .collect()
    }
}

// ----- fixtures -----

fn stamp() -> Stamp {
    Stamp {
        by: "test".into(),
        at: 1.0,
    }
}

const CARD: &str = r#"<div class="card" data-uo-part="k1"><h2 data-uo-part="k2" data-uo-prop="title">Title</h2><p data-uo-part="k3" data-uo-prop="text">Body</p></div>"#;
const BUTTON: &str = r#"<button class="btn" data-uo-part="k1" data-uo-prop="label">Go</button>"#;

fn tone() -> Prop {
    Prop {
        name: "tone".into(),
        kind: PropKind::Enum,
        default: Some("primary".into()),
        options: Some(vec!["primary".into(), "ghost".into()]),
        description: None,
    }
}

/// A definition with its props and slots derived from its template.
fn def(id: &str, name: &str, template: &str, declared: &[Prop]) -> ComponentDef {
    let mut d = ComponentDef::new(id, name, &stamp());
    d.template = template.to_owned();
    let (props, slots, _) = derive_props_and_slots(&parse(template), declared);
    d.props = props;
    d.slots = slots;
    d.next_part = max_part_key(template) + 1;
    d
}

fn tab(defs: Vec<ComponentDef>) -> Components {
    Components {
        components: defs,
        publication: None,
    }
}

fn card_tab() -> Components {
    tab(vec![
        def("card", "Card", CARD, &[]),
        def("button", "Button", BUTTON, &[tone()]),
    ])
}

/// A template change as a fold would make it.
fn set_template(state: &mut Components, id: &str, template: &str) {
    let d = state.get_mut(id).expect("component");
    let declared = d.props.clone();
    let (props, slots, _) = derive_props_and_slots(&parse(template), &declared);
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

fn page(body: &str) -> Tree {
    Tree::new(&format!("<html><head></head><body>{body}</body></html>"))
}

/// Expands the `<uo-use>`s of a page, returning the tree and the issues.
fn expanded(components: &Components, body: &str) -> (Tree, Vec<Issue>) {
    let mut tree = page(body);
    let mut r = Renderer::new(components, &Parser);
    expand_uses(&mut tree, &mut r);
    (tree, r.issues)
}

fn codes(issues: &[Issue]) -> Vec<&'static str> {
    issues.iter().map(|i| i.code).collect()
}

fn ctx<'a>(tokens: &'a Tokens, libraries: &'a [Library], stamp: &'a Stamp) -> Context<'a> {
    Context {
        stamp,
        tokens,
        libraries,
    }
}

/// Applies an operation, checks its reverse restores the state exactly, and returns it applied.
fn run(
    state: &mut Components,
    op: &ComponentOp,
    tokens: &Tokens,
    libraries: &[Library],
) -> Applied {
    let s = stamp();
    let before = state.clone();
    let applied = apply(state, op, &ctx(tokens, libraries, &s)).expect("applies");
    let mut undone = state.clone();
    for reverse in &applied.reverse {
        apply(&mut undone, reverse, &ctx(tokens, libraries, &s)).expect("reverse applies");
    }
    assert_eq!(undone, before, "the reverse of {op:?} restores the state");
    applied
}

fn refused(state: &Components, op: &ComponentOp, tokens: &Tokens, libraries: &[Library]) -> Error {
    let s = stamp();
    let mut copy = state.clone();
    let error = apply(&mut copy, op, &ctx(tokens, libraries, &s)).expect_err("refused");
    assert_eq!(&copy, state, "a refused operation changes nothing");
    error
}

fn op(json: serde_json::Value) -> ComponentOp {
    serde_json::from_value(json).expect("an operation")
}

// ----- CANVAS-COMP-001: definitions -----

#[test]
fn canvas_comp_001_definition_fields_and_names() {
    let d = def("card", "Card", CARD, &[]);
    let json = serde_json::to_value(&d).expect("serializes");
    for field in [
        "id",
        "name",
        "description",
        "template",
        "css",
        "rawCss",
        "head",
        "props",
        "slots",
        "rev",
        "renderRev",
        "main",
        "code",
        "source",
        "status",
        "created",
        "updated",
        "revisions",
        "nextPart",
    ] {
        assert!(json.get(field).is_some(), "{field} is written");
    }
    assert_eq!(json["status"], "active");
    assert_eq!(json["nextPart"], 4);
    assert!(check_name("Card").is_ok());
    assert!(check_name("").is_err());
    assert!(check_name(" Card").is_err());
    assert!(check_name(&"x".repeat(81)).is_err());
    let props: Vec<&str> = d.props.iter().map(|p| p.name.as_str()).collect();
    assert_eq!(props, ["title", "text"]);
    assert_eq!(d.signature(), "Card(title: text, text: text)");
    let b = def("button", "Button", BUTTON, &[tone()]);
    assert_eq!(
        b.signature(),
        "Button(label: text, tone: primary|ghost = primary)"
    );
}

#[test]
fn canvas_comp_001_new_component_checks() {
    let state = card_tab();
    assert_eq!(
        state.check_new("card", "Other").unwrap_err().code(),
        "duplicate_id"
    );
    assert_eq!(
        state.check_new("x", "card").unwrap_err().code(),
        "invalid_value"
    );
    assert_eq!(
        state.check_new("bad id", "X").unwrap_err().code(),
        "invalid_value"
    );
    assert!(state.check_new("x", "X").is_ok());
    let mut full = Components::default();
    for n in 0..MAX_COMPONENTS {
        full.components
            .push(def(&format!("c{n}"), &format!("C{n}"), BUTTON, &[]));
    }
    assert_eq!(full.check_new("x", "X").unwrap_err().code(), "too_large");
}

// ----- CANVAS-COMP-003: instances in markup -----

#[test]
fn canvas_comp_003_instance_markup_and_identity() {
    let mut state = card_tab();
    let (mut tree, issues) = expanded(
        &state,
        r#"<uo-use component="Card" title="Hello"></uo-use><uo-use component="card"></uo-use>"#,
    );
    assert!(issues.is_empty(), "{issues:?}");
    let source = tree.source();
    assert!(!source.contains("uo-use"));
    assert!(source.contains(
        r#"<div class="card" data-uo-part="k1" data-uo-instance="card" data-uo-rev="1" data-uo-props="{&quot;title&quot;:&quot;Hello&quot;}"><h2 data-uo-part="k2">Hello</h2><p data-uo-part="k3">Body</p></div>"#
    ), "{source}");
    // Re-rendering unchanged instances leaves the source byte for byte.
    let components = state.clone();
    let mut r = Renderer::new(&components, &Parser);
    for element in following(&tree, &components) {
        let done = rerender(&mut tree, &mut r, &element).expect("an instance");
        assert!(!done.written);
    }
    assert_eq!(tree.source(), source);
    // Changing the main's text keeps every element id.
    let roots = tree.find_all(attr::INSTANCE, "card");
    let ids_before: Vec<String> = roots
        .iter()
        .flat_map(|r| {
            let f = read_fragment(&tree, r);
            f.descendants(f.roots[0])
                .into_iter()
                .map(|n| f.attr(n, attr::ID).unwrap_or_default().to_owned())
                .collect::<Vec<_>>()
        })
        .collect();
    set_template(&mut state, "card", &CARD.replace("Body", "Words"));
    let components = state.clone();
    let mut r = Renderer::new(&components, &Parser);
    let done = propagate(&mut tree, &mut r, &["card".to_owned()]);
    assert_eq!(done.len(), 2);
    assert!(tree.source().contains("<p data-uo-part=\"k3\">Words</p>"));
    assert!(tree.source().contains("data-uo-rev=\"2\""));
    let ids_after: Vec<String> = roots
        .iter()
        .flat_map(|r| {
            let f = read_fragment(&tree, r);
            f.descendants(f.roots[0])
                .into_iter()
                .map(|n| f.attr(n, attr::ID).unwrap_or_default().to_owned())
                .collect::<Vec<_>>()
        })
        .collect();
    assert_eq!(ids_before, ids_after);
    // Adding an element gives each instance one new element; removing it removes it.
    let added = CARD.replace("</div>", r#"<small data-uo-part="k4">Note</small></div>"#);
    set_template(&mut state, "card", &added);
    let components = state.clone();
    let mut r = Renderer::new(&components, &Parser);
    propagate(&mut tree, &mut r, &["card".to_owned()]);
    let smalls = tree.find_all(attr::PART, "k4");
    assert_eq!(smalls.len(), 2);
    assert!(smalls.iter().all(|s| !ids_before.contains(s)));
    for r in &roots {
        let f = read_fragment(&tree, r);
        let ids: Vec<String> = f
            .descendants(f.roots[0])
            .into_iter()
            .map(|n| f.attr(n, attr::ID).unwrap_or_default().to_owned())
            .collect();
        assert_eq!(ids.len(), 4);
    }
    set_template(&mut state, "card", CARD);
    let components = state.clone();
    let mut r = Renderer::new(&components, &Parser);
    propagate(&mut tree, &mut r, &["card".to_owned()]);
    assert!(tree.find_all(attr::PART, "k4").is_empty());
}

// ----- CANVAS-COMP-004 to -007: props, conditions, enums, slots -----

#[test]
fn canvas_comp_004_bindings() {
    let template = r#"<a data-uo-part="k1" href="/x" data-uo-prop="href:link,style.color:ink,--accent:accent" style="color: red"><img data-uo-part="k2" data-uo-prop="photo" src="a.png"></a>"#;
    let state = tab(vec![def("tile", "Tile", template, &[])]);
    let props: Vec<(&str, PropKind)> = state.components[0]
        .props
        .iter()
        .map(|p| (p.name.as_str(), p.kind))
        .collect();
    assert_eq!(
        props,
        [
            ("link", PropKind::Link),
            ("ink", PropKind::Text),
            ("accent", PropKind::Text),
            ("photo", PropKind::Image)
        ]
    );
    let (tree, _) = expanded(
        &state,
        r##"<uo-use component="Tile" link="/y" ink="blue" accent="#f00" photo="b.png"></uo-use>"##,
    );
    let source = tree.source();
    assert!(source.contains(r#"href="/y""#), "{source}");
    assert!(source.contains("color: blue"), "{source}");
    assert!(source.contains("--accent: #f00"), "{source}");
    assert!(source.contains(r#"src="b.png""#), "{source}");
    // Unset props show the template's content.
    let (tree, _) = expanded(&state, r#"<uo-use component="Tile"></uo-use>"#);
    assert!(tree.source().contains(r#"src="a.png""#));
    // A prop named class is refused.
    let class = Prop {
        name: "class".into(),
        kind: PropKind::Text,
        default: None,
        options: None,
        description: None,
    };
    assert_eq!(check_prop(&class).unwrap_err().code(), "invalid_value");
    assert_eq!(
        declared_props(Some(&[class])).unwrap_err().code(),
        "invalid_value"
    );
    assert_eq!(to_prop_name("Hero Title!"), "hero-title");
    assert_eq!(to_prop_name("123"), "value");
}

#[test]
fn canvas_comp_004_unbound_prop_is_dropped_and_instances_keep_it() {
    let mut state = card_tab();
    let (mut tree, _) = expanded(&state, r#"<uo-use component="Card" title="Hi"></uo-use>"#);
    let without = r#"<div class="card" data-uo-part="k1"><h2 data-uo-part="k2">Title</h2><p data-uo-part="k3" data-uo-prop="text">Body</p></div>"#;
    let declared = state.get("card").expect("card").props.clone();
    let (props, _, issues) = derive_props_and_slots(&parse(without), &declared);
    assert_eq!(codes(&issues), ["prop_unbound"]);
    assert_eq!(props.len(), 1);
    set_template(&mut state, "card", without);
    let components = state.clone();
    let mut r = Renderer::new(&components, &Parser);
    propagate(&mut tree, &mut r, &["card".to_owned()]);
    let root = tree.find(attr::INSTANCE, "card");
    assert_eq!(
        tree.attr_of(&root, attr::PROPS).as_deref(),
        Some(r#"{"title":"Hi"}"#)
    );
}

#[test]
fn canvas_comp_005_conditions() {
    let show = Prop {
        name: "show-icon".into(),
        kind: PropKind::Boolean,
        default: Some("true".into()),
        options: None,
        description: None,
    };
    let template = r#"<div data-uo-part="k1"><i data-uo-part="k2" data-uo-if="show-icon">*</i><b data-uo-part="k3" data-uo-if="tone!=ghost">!</b><span data-uo-part="k4">x</span></div>"#;
    let mut state = tab(vec![def("chip", "Chip", template, &[show, tone()])]);
    let (mut tree, _) = expanded(&state, r#"<uo-use component="Chip"></uo-use>"#);
    assert!(tree.source().contains("<i data-uo-part=\"k2\">*</i>"));
    let root = tree.find(attr::INSTANCE, "chip");
    let icon = tree.find(attr::PART, "k2");
    // show-icon: false drops it; resetting brings it back.
    let components = state.clone();
    let mut r = Renderer::new(&components, &Parser);
    let set = |props: &[(&str, &str)]| {
        let props: BTreeMap<String, String> = props
            .iter()
            .map(|(k, v)| ((*k).to_owned(), (*v).to_owned()))
            .collect();
        move |s: &mut InstanceState| s.props = props
    };
    rerender_with(&mut tree, &mut r, &root, set(&[("show-icon", "false")]));
    assert!(!tree.source().contains("<i "));
    rerender_with(&mut tree, &mut r, &root, set(&[]));
    // Without memory it comes back with a new id (it was removed with its id).
    assert!(tree.source().contains("<i data-uo-part=\"k2\">*</i>"));
    assert_ne!(tree.find(attr::PART, "k2"), icon);
    // With the ids the canvas remembers, a reset brings it back with the same id.
    let mut memory = IdMemory::new();
    let icon = tree.find(attr::PART, "k2");
    rerender_remembering(
        &mut tree,
        &mut r,
        &root,
        &mut memory,
        set(&[("show-icon", "false")]),
    );
    assert!(!tree.source().contains("<i "));
    assert_eq!(memory.get("/k1/k2"), Some(&icon));
    rerender_remembering(&mut tree, &mut r, &root, &mut memory, set(&[]));
    assert_eq!(tree.find(attr::PART, "k2"), icon);
    // tone!=ghost.
    rerender_with(&mut tree, &mut r, &root, set(&[("tone", "ghost")]));
    assert!(!tree.source().contains("<b "));
    rerender_with(&mut tree, &mut r, &root, set(&[("tone", "primary")]));
    assert!(tree.source().contains("<b data-uo-part=\"k3\">!</b>"));
    let c = parse_condition("name!=value").expect("reads");
    assert!(c.negate && c.equals.as_deref() == Some("value"));
    assert!(parse_condition("9x").is_none());
    // Review regression: a leading `!` before a comparison is kept.
    let c = parse_condition("!tone=ghost").expect("reads");
    assert!(c.holds(Some("primary")) && !c.holds(Some("ghost")));
    let c = parse_condition("!tone!=ghost").expect("reads");
    assert!(c.holds(Some("ghost")) && !c.holds(Some("primary")));
    state.components.clear();
}

#[test]
fn canvas_comp_006_enum_variants() {
    let state = card_tab();
    let (tree, _) = expanded(
        &state,
        r#"<uo-use component="Button" tone="ghost"></uo-use><uo-use component="Button"></uo-use>"#,
    );
    let roots = tree.find_all(attr::INSTANCE, "button");
    assert_eq!(
        tree.attr_of(&roots[0], "data-tone").as_deref(),
        Some("ghost")
    );
    assert_eq!(
        tree.attr_of(&roots[1], "data-tone").as_deref(),
        Some("primary")
    );
    let button = state.get("button").expect("button");
    let error = check_prop_value(button, "tone", "pink").unwrap_err();
    assert_eq!(error.code(), "invalid_value");
    assert!(error.message().contains("primary | ghost"));
    assert_eq!(
        check_prop_value(button, "size", "x").unwrap_err().code(),
        "not_found"
    );
    let (_, issues) = expanded(
        &state,
        r#"<uo-use component="Button" tone="pink"></uo-use>"#,
    );
    assert_eq!(codes(&issues), ["invalid_prop_value"]);
}

#[test]
fn canvas_comp_007_slots() {
    let panel = r#"<section data-uo-part="k1"><h3 data-uo-part="k2">Head</h3><div data-uo-part="k3" data-uo-slot="" data-uo-slot-suggest="Button"><p>Empty</p></div></section>"#;
    let mut state = tab(vec![def("panel", "Panel", panel, &[])]);
    assert_eq!(state.components[0].slots[0].name, "default");
    assert_eq!(state.components[0].slots[0].suggested, ["Button"]);
    let (mut tree, _) = expanded(
        &state,
        r#"<uo-use component="Panel"><em>Mine</em></uo-use>"#,
    );
    assert!(tree.source().contains("<em>Mine</em>"));
    assert!(!tree.source().contains("slot-suggest"));
    assert!(!tree.source().contains("Empty"));
    set_template(&mut state, "panel", &panel.replace("Head", "Heading"));
    let components = state.clone();
    let mut r = Renderer::new(&components, &Parser);
    propagate(&mut tree, &mut r, &["panel".to_owned()]);
    let source = tree.source();
    assert!(
        source.contains("Heading") && source.contains("<em>Mine</em>"),
        "{source}"
    );
    // Clearing the slot shows the template's children again.
    let slot = tree.find(attr::PART, "k3");
    for child in tree.children(Some(&slot)) {
        if let TreeChild::Element(id) = child {
            tree.remove(&id);
        }
    }
    let root = tree.find(attr::INSTANCE, "panel");
    let marker = {
        let f = read_fragment(&tree, &root);
        Renderer::new(&components, &Parser)
            .reconcile(&f, f.roots[0])
            .expect("instance")
    };
    assert_eq!(marker.state.parts["k3"].slot.as_deref(), Some(""));
}

// ----- CANVAS-COMP-008: the use tag -----

#[test]
fn canvas_comp_008_use_tag() {
    let state = card_tab();
    let (tree, issues) = expanded(
        &state,
        r#"<uo-use component="Button" label="Buy" tone="ghost"></uo-use>"#,
    );
    assert!(issues.is_empty());
    let source = tree.source();
    assert!(source.contains(
        r#"data-uo-props="{&quot;label&quot;:&quot;Buy&quot;,&quot;tone&quot;:&quot;ghost&quot;}""#
    ), "{source}");
    assert!(!source.contains("uo-use"));
    let (tree, issues) = expanded(
        &state,
        r#"<uo-use component="Button" data-uo-if="x"></uo-use>"#,
    );
    assert_eq!(codes(&issues), ["ignored_attribute"]);
    assert!(tree.source().contains("data-uo-instance=\"button\""));
    let (tree, issues) = expanded(
        &state,
        r#"<p>Kept</p><uo-use component="Nope"></uo-use><p>Too</p>"#,
    );
    assert_eq!(codes(&issues), ["unknown_component"]);
    assert_eq!(
        tree.source(),
        "<html><head></head><body><p>Kept</p><p>Too</p></body></html>"
    );
    // Other attributes.
    let (tree, issues) = expanded(
        &state,
        r#"<uo-use component="Button" class="wide" style="margin: 4px" data-x="1" bogus="2"></uo-use>"#,
    );
    assert_eq!(codes(&issues), ["unknown_prop"]);
    assert!(issues[0].message.contains("label, tone"));
    let root = tree.find(attr::INSTANCE, "button");
    assert_eq!(tree.attr_of(&root, "class").as_deref(), Some("btn wide"));
    assert_eq!(tree.attr_of(&root, "style").as_deref(), Some("margin: 4px"));
    assert_eq!(tree.attr_of(&root, "data-x").as_deref(), Some("1"));
    // A use naming a deleted component is left out.
    let mut deleted = state.clone();
    deleted.get_mut("button").expect("button").status = Status::Deleted;
    let (_, issues) = expanded(&deleted, r#"<uo-use component="Button"></uo-use>"#);
    assert_eq!(codes(&issues), ["deleted_component"]);
    // data-uo-id keeps an element's identity.
    let (tree, _) = expanded(
        &state,
        r#"<uo-use component="Button" data-uo-id="keep"></uo-use>"#,
    );
    assert_eq!(tree.find(attr::INSTANCE, "button"), "keep");
    // Inside a comment, it is text.
    assert!(
        uses_in("<!-- <uo-use component=\"A\"> --><uo-use component=\"B\">").eq(&["B".to_owned()])
    );
}

// ----- CANVAS-COMP-009: rendering -----

#[test]
fn canvas_comp_009_self_nesting_renders_nothing() {
    let looping =
        r#"<div data-uo-part="k1"><uo-use component="Loop" data-uo-part="k2"></uo-use></div>"#;
    let state = tab(vec![def("loop", "Loop", looping, &[])]);
    let (tree, issues) = expanded(&state, r#"<uo-use component="Loop"></uo-use>"#);
    assert!(codes(&issues).contains(&"nesting_cycle"));
    assert_eq!(tree.find_all(attr::INSTANCE, "loop").len(), 1);
}

#[test]
fn canvas_comp_009_thirty_three_levels_render_thirty_two() {
    let boxed = r#"<div data-uo-part="k1" data-uo-slot=""></div>"#;
    let state = tab(vec![def("box", "Box", boxed, &[])]);
    let mut body = String::new();
    for _ in 0..33 {
        body.push_str(r#"<uo-use component="Box">"#);
    }
    for _ in 0..33 {
        body.push_str("</uo-use>");
    }
    let (tree, issues) = expanded(&state, &body);
    assert_eq!(tree.find_all(attr::INSTANCE, "box").len(), 32);
    assert!(codes(&issues).contains(&"too_deep"));
}

#[test]
fn canvas_comp_009_empty_template_and_template_parsed_once() {
    let state = tab(vec![
        def("hollow", "Hollow", "", &[]),
        def("card", "Card", CARD, &[]),
    ]);
    let (_, issues) = expanded(&state, r#"<uo-use component="Hollow"></uo-use>"#);
    assert_eq!(codes(&issues), ["empty_template"]);
    let mut tree = page(&r#"<uo-use component="Card"></uo-use>"#.repeat(5));
    let mut r = Renderer::new(&state, &Parser);
    expand_uses(&mut tree, &mut r);
    assert_eq!(r.parses, 1);
}

// ----- CANVAS-COMP-010 and -011: overrides and the merge -----

fn edited(state: &Components, edit: impl FnOnce(&mut Tree, &str)) -> (Tree, String) {
    let (mut tree, _) = expanded(state, r#"<uo-use component="Card"></uo-use>"#);
    let root = tree.find(attr::INSTANCE, "card");
    edit(&mut tree, &root);
    let mut r = Renderer::new(state, &Parser);
    rerender(&mut tree, &mut r, &root);
    (tree, root)
}

#[test]
fn canvas_comp_010_one_style_property_is_one_override() {
    let state = card_tab();
    let (tree, root) = edited(&state, |tree, _| {
        let h2 = tree.find(attr::PART, "k2");
        tree.set_attribute(&h2, "style", Some("color: red"));
    });
    assert_eq!(
        tree.attr_of(&root, attr::OVERRIDES).as_deref(),
        Some(r#"{"k2":{"style":{"color":"red"}}}"#)
    );
}

#[test]
fn canvas_comp_010_removed_element_stays_hidden() {
    let mut state = card_tab();
    let (mut tree, root) = edited(&state, |tree, _| {
        let p = tree.find(attr::PART, "k3");
        tree.remove(&p);
    });
    assert_eq!(
        tree.attr_of(&root, attr::OVERRIDES).as_deref(),
        Some(r#"{"k3":{"hidden":true}}"#)
    );
    set_template(&mut state, "card", &CARD.replace("Title", "Heading"));
    let mut r = Renderer::new(&state, &Parser);
    propagate(&mut tree, &mut r, &["card".to_owned()]);
    let source = tree.source();
    assert!(
        source.contains("Heading") && !source.contains("<p"),
        "{source}"
    );
}

#[test]
fn canvas_comp_010_moved_children_are_one_html_override() {
    let mut state = card_tab();
    let (mut tree, root) = edited(&state, |tree, root| {
        let p = tree.find(attr::PART, "k3");
        let markup = strip(&tree.outer(&p));
        tree.remove(&p);
        tree.insert(Some(root), 0, &markup);
    });
    let overrides = tree.attr_of(&root, attr::OVERRIDES).unwrap_or_default();
    assert!(overrides.starts_with(r#"{"k1":{"html":"#), "{overrides}");
    assert!(!overrides.contains("k2\":"), "{overrides}");
    // A change of the main elsewhere still reaches it: here the root's class.
    set_template(
        &mut state,
        "card",
        &CARD.replace("class=\"card\"", "class=\"card big\""),
    );
    let mut r = Renderer::new(&state, &Parser);
    propagate(&mut tree, &mut r, &["card".to_owned()]);
    assert_eq!(tree.attr_of(&root, "class").as_deref(), Some("card big"));
    let source = tree.source();
    assert!(
        source.find("<p").expect("p") < source.find("<h2").expect("h2"),
        "{source}"
    );
}

fn strip(markup: &str) -> String {
    markup.to_owned()
}

#[test]
fn canvas_comp_011_older_revision_pasted_unedited_has_no_overrides() {
    let mut state = card_tab();
    let (old, _) = expanded(&state, r#"<uo-use component="Card"></uo-use>"#);
    let old_root = old.find(attr::INSTANCE, "card");
    let old_markup = old.outer(&old_root);
    set_template(&mut state, "card", &CARD.replace("Body", "Words"));
    // Pasted unedited.
    let mut tree = page(&old_markup);
    let root = tree.find(attr::INSTANCE, "card");
    let mut r = Renderer::new(&state, &Parser);
    rerender(&mut tree, &mut r, &root);
    assert_eq!(tree.attr_of(&root, attr::REV).as_deref(), Some("2"));
    assert_eq!(tree.attr_of(&root, attr::OVERRIDES), None);
    assert!(tree.source().contains("Words"));
    // Pasted with one changed text: the current revision plus that one text override.
    let mut tree = page(&old_markup.replace("Title", "Mine"));
    let root = tree.find(attr::INSTANCE, "card");
    rerender(&mut tree, &mut r, &root);
    let source = tree.source();
    assert!(
        source.contains("Mine") && source.contains("Words"),
        "{source}"
    );
    assert!(
        tree.attr_of(&root, attr::PROPS).as_deref() == Some(r#"{"title":"Mine"}"#),
        "{source}"
    );
}

#[test]
fn canvas_comp_011_text_back_to_the_template_removes_the_override() {
    let state = tab(vec![def(
        "note",
        "Note",
        r#"<div data-uo-part="k1"><span data-uo-part="k2">Plain</span></div>"#,
        &[],
    )]);
    let (mut tree, _) = expanded(&state, r#"<uo-use component="Note"></uo-use>"#);
    let root = tree.find(attr::INSTANCE, "note");
    let span = tree.find(attr::PART, "k2");
    let mut r = Renderer::new(&state, &Parser);
    tree.replace(
        &span,
        &format!(r#"<span data-uo-part="k2" data-uo-id="{span}">Other</span>"#),
    );
    rerender(&mut tree, &mut r, &root);
    assert_eq!(
        tree.attr_of(&root, attr::OVERRIDES).as_deref(),
        Some(r#"{"k2":{"text":"Other"}}"#)
    );
    tree.replace(
        &span,
        &format!(r#"<span data-uo-part="k2" data-uo-id="{span}">Plain</span>"#),
    );
    rerender(&mut tree, &mut r, &root);
    assert_eq!(tree.attr_of(&root, attr::OVERRIDES), None);
    assert_eq!(tree.find(attr::PART, "k2"), span);
}

#[test]
fn canvas_comp_011_mark_older_than_every_kept_revision() {
    let mut state = card_tab();
    let (old, _) = expanded(&state, r#"<uo-use component="Card" text="Kept"></uo-use>"#);
    let old_markup = old.outer(&old.find(attr::INSTANCE, "card"));
    for n in 0..25 {
        set_template(&mut state, "card", &CARD.replace("Title", &format!("T{n}")));
    }
    let mut tree = page(&old_markup);
    let root = tree.find(attr::INSTANCE, "card");
    let mut r = Renderer::new(&state, &Parser);
    rerender(&mut tree, &mut r, &root);
    let source = tree.source();
    assert!(
        source.contains("T24") && source.contains("Kept"),
        "{source}"
    );
    assert_eq!(tree.attr_of(&root, attr::REV).as_deref(), Some("26"));
}

#[test]
fn canvas_comp_011_unknown_component_becomes_plain_markup() {
    let state = card_tab();
    let (tree, _) = expanded(&state, r#"<uo-use component="Card"></uo-use>"#);
    let markup = tree.outer(&tree.find(attr::INSTANCE, "card"));
    let empty = Components::default();
    let mut tree = page(&markup);
    let root = tree.find(attr::INSTANCE, "card");
    let mut r = Renderer::new(&empty, &Parser);
    rerender(&mut tree, &mut r, &root);
    assert_eq!(codes(&r.issues), ["unknown_component"]);
    let source = tree.source();
    assert!(!source.contains("data-uo-"), "{source}");
}

// ----- CANVAS-COMP-012: revisions -----

#[test]
fn canvas_comp_012_twenty_revisions_kept() {
    let mut state = card_tab();
    for n in 0..25 {
        set_template(&mut state, "card", &CARD.replace("Title", &format!("T{n}")));
    }
    let card = state.get("card").expect("card");
    assert_eq!(card.rev, 26);
    assert_eq!(card.revisions.len(), MAX_REVISIONS);
    assert_eq!(card.revisions[0].rev, 6);
    let tokens = Tokens::default();
    // Restoring a kept revision gives a new rev with its template, and propagates.
    let kept = card.revisions[1].clone();
    let applied = run(
        &mut state,
        &op(
            serde_json::json!({ "type": "restoreComponentVersion", "component": "card", "rev": kept.rev }),
        ),
        &tokens,
        &[],
    );
    let card = state.get("card").expect("card");
    assert_eq!(card.rev, 27);
    assert_eq!(card.template, kept.template);
    assert_eq!(applied.propagate, ["card"]);
    let error = refused(
        &state,
        &op(
            serde_json::json!({ "type": "restoreComponentVersion", "component": "card", "rev": 3 }),
        ),
        &tokens,
        &[],
    );
    assert_eq!(error.code(), "not_found");
    // A rules-only revision keeps the mark's span.
    let card = state.get_mut("card").expect("card");
    let render_rev = card.render_rev;
    card.revise(
        Revise {
            raw_css: Some(".card{}".into()),
            ..Revise::default()
        },
        &stamp(),
    );
    assert_eq!(card.render_rev, render_rev);
    assert!(card.at_rev(render_rev).is_some());
}

// ----- CANVAS-COMP-015: propagation -----

#[test]
fn canvas_comp_015_propagation_reaches_nested_and_skips_deleted() {
    let shelf = r#"<div data-uo-part="k1"><uo-use component="button" data-uo-part="k2" label="Shelf"></uo-use></div>"#;
    let mut state = card_tab();
    state.components.push(def("shelf", "Shelf", shelf, &[]));
    let (mut tree, _) = expanded(
        &state,
        r#"<uo-use component="Shelf"></uo-use><uo-use component="Button"></uo-use>"#,
    );
    assert_eq!(tree.find_all(attr::INSTANCE, "button").len(), 2);
    set_template(&mut state, "button", &BUTTON.replace("btn", "btn new"));
    let mut r = Renderer::new(&state, &Parser);
    let done = propagate(&mut tree, &mut r, &["button".to_owned()]);
    assert_eq!(done.len(), 2);
    assert!(done.iter().all(|d| d.written));
    assert_eq!(tree.source().matches("btn new").count(), 2);
    assert!(tree.source().contains(">Shelf</button>"));
    // An unrelated change writes nothing.
    let before = tree.source();
    let done = propagate(&mut tree, &mut r, &["card".to_owned()]);
    assert!(done.is_empty());
    assert_eq!(tree.source(), before);
    // A deleted component does not propagate.
    state.get_mut("button").expect("button").status = Status::Deleted;
    set_template(&mut state, "button", &BUTTON.replace("btn", "btn gone"));
    let mut r = Renderer::new(&state, &Parser);
    let standalone = tree.find_all(attr::INSTANCE, "button")[1].clone();
    let done = rerender(&mut tree, &mut r, &standalone).expect("instance");
    assert!(!done.written);
    assert!(!tree.source().contains("btn gone") || tree.source().matches("btn gone").count() == 1);
}

#[test]
fn canvas_comp_015_css_only_change_writes_no_frame() {
    let mut state = card_tab();
    let tokens = Tokens::default();
    set_template(&mut state, "card", CARD);
    let card = state.get_mut("card").expect("card");
    card.revise(
        Revise {
            raw_css: Some(".card{padding:8px}".into()),
            css: Some(".card:where([data-uo-instance=\"card\"]){padding:8px}".into()),
            ..Revise::default()
        },
        &stamp(),
    );
    let rev = card.rev;
    assert_eq!(card.render_rev, 1);
    // Restoring the first revision changes only the rules: restyle, no propagation.
    let applied = run(
        &mut state,
        &op(
            serde_json::json!({ "type": "restoreComponentVersion", "component": "card", "rev": 1 }),
        ),
        &tokens,
        &[],
    );
    assert!(applied.propagate.is_empty());
    assert_eq!(applied.restyle, ["card"]);
    assert_eq!(state.get("card").expect("card").rev, rev + 1);
}

// ----- CANVAS-COMP-019, -023: update -----

#[test]
fn canvas_comp_019_update_definition_fields() {
    let mut state = card_tab();
    let tokens = Tokens::default();
    let applied = run(
        &mut state,
        &op(
            serde_json::json!({ "type": "updateComponent", "component": "Card", "name": "Tile", "description": "A tile", "code": { "path": "src/Tile.tsx" } }),
        ),
        &tokens,
        &[],
    );
    let card = state.get("card").expect("card");
    assert_eq!((card.name.as_str(), card.rev), ("Tile", 1));
    assert_eq!(card.description, "A tile");
    assert_eq!(applied.changes[0].kind, "component.changed");
    assert!(applied.propagate.is_empty());
    run(
        &mut state,
        &op(serde_json::json!({ "type": "updateComponent", "component": "card", "code": null })),
        &tokens,
        &[],
    );
    assert_eq!(state.get("card").expect("card").code, None);
    let error = refused(
        &state,
        &op(
            serde_json::json!({ "type": "updateComponent", "component": "card", "name": "x", "expectedRev": 0 }),
        ),
        &tokens,
        &[],
    );
    assert_eq!(error.code(), "conflict");
    let error = refused(
        &state,
        &op(
            serde_json::json!({ "type": "updateComponent", "component": "card", "name": "button" }),
        ),
        &tokens,
        &[],
    );
    assert_eq!(error.code(), "invalid_value");
    let error = refused(
        &state,
        &op(
            serde_json::json!({ "type": "updateComponent", "component": "card", "html": "<div></div>" }),
        ),
        &tokens,
        &[],
    );
    assert_eq!(error.code(), "invalid_value");
    let error = refused(
        &state,
        &op(serde_json::json!({ "type": "updateComponent", "component": "nope", "name": "X" })),
        &tokens,
        &[],
    );
    assert_eq!(error.code(), "not_found");
    // An unchanged update records nothing.
    let applied = run(
        &mut state,
        &op(serde_json::json!({ "type": "updateComponent", "component": "card", "name": "Tile" })),
        &tokens,
        &[],
    );
    assert!(applied.changes.is_empty() && applied.reverse.is_empty());
}

#[test]
fn canvas_comp_023_rename_reverse_restores_the_name() {
    let mut state = card_tab();
    let tokens = Tokens::default();
    let s = stamp();
    let applied = apply(
        &mut state,
        &op(serde_json::json!({ "type": "updateComponent", "component": "card", "name": "Tile" })),
        &ctx(&tokens, &[], &s),
    )
    .expect("applies");
    for reverse in &applied.reverse {
        apply(&mut state, reverse, &ctx(&tokens, &[], &s)).expect("reverse");
    }
    assert_eq!(state.get("card").expect("card").name, "Card");
}

// ----- CANVAS-COMP-022: detach -----

#[test]
fn canvas_comp_022_detach() {
    let mut state = card_tab();
    state.get_mut("card").expect("card").css =
        ".card:where([data-uo-instance=\"card\"]){padding:8px}".into();
    state.get_mut("card").expect("card").head =
        vec![r#"<link rel="stylesheet" href="x.css">"#.into()];
    let shelf =
        r#"<div data-uo-part="k1"><uo-use component="button" data-uo-part="k2"></uo-use></div>"#;
    state.components.push(def("shelf", "Shelf", shelf, &[]));
    let (mut tree, _) = expanded(
        &state,
        r#"<uo-use component="Card" title="A"></uo-use><uo-use component="Card"></uo-use><uo-use component="Shelf"></uo-use>"#,
    );
    let cards = tree.find_all(attr::INSTANCE, "card");
    let first = detach(&mut tree, &state, &cards[0]).expect("detaches");
    assert_eq!(first.mark, "card.1");
    assert!(first.stylesheet.is_some());
    let second = detach(&mut tree, &state, &cards[1]).expect("detaches");
    assert!(second.stylesheet.is_none());
    let source = tree.source();
    assert_eq!(
        source.matches("data-uo-detached-css").count(),
        1,
        "{source}"
    );
    assert_eq!(source.matches("x.css").count(), 1, "{source}");
    assert!(source.contains(
        r#"<style data-uo-detached-css="card.1">.card:where([data-uo-detached-from="card.1"]){padding:8px}</style>"#
    ), "{source}");
    let detached = tree.outer(&cards[0]);
    assert!(detached.contains(">A</h2>"));
    for name in [attr::INSTANCE, attr::REV, attr::PROPS, attr::PART] {
        assert!(!detached.contains(name), "{detached}");
    }
    assert_eq!(
        tree.attr_of(&cards[0], attr::DETACHED_FROM).as_deref(),
        Some("card.1")
    );
    // Instances of other components inside stay instances.
    let shelf_root = tree.find(attr::INSTANCE, "shelf");
    detach(&mut tree, &state, &shelf_root).expect("detaches");
    let button = tree.find(attr::INSTANCE, "button");
    assert_eq!(tree.attr_of(&button, attr::PART), None);
    assert!(tree.attr_of(&button, attr::REV).is_some());
    // A change to the main after does not reach the detached elements.
    set_template(&mut state, "card", &CARD.replace("Body", "New"));
    let mut r = Renderer::new(&state, &Parser);
    propagate(&mut tree, &mut r, &["card".to_owned()]);
    assert!(!tree.source().contains("New"));
    // Not an instance.
    assert_eq!(
        detach(&mut tree, &state, &cards[0]).unwrap_err().code(),
        "invalid_value"
    );
    assert_eq!(
        detach(&mut tree, &state, "zzz").unwrap_err().code(),
        "not_found"
    );
    // The stylesheet goes once no element carries the mark.
    assert!(sweep_detached_css(&mut tree).is_empty());
    tree.remove(&cards[0]);
    tree.remove(&cards[1]);
    let swept = sweep_detached_css(&mut tree);
    assert_eq!(swept.len(), 1);
    // What the canvas needs to return `component.changed`.
    assert_eq!(swept[0].component, "card");
    assert!(swept[0].rev.is_some());
    assert_eq!(swept[0].mark, format!("card.{}", swept[0].rev.unwrap()));
    assert!(!tree.source().contains("data-uo-detached-css"));
}

// ----- CANVAS-COMP-024: soft delete and restore -----

#[test]
fn canvas_comp_024_delete_and_restore() {
    let mut state = card_tab();
    state.get_mut("card").expect("card").main = Some(MainRef {
        frame: "f1".into(),
        element: "e1".into(),
    });
    let tokens = Tokens::default();
    let applied = run(
        &mut state,
        &op(serde_json::json!({ "type": "deleteComponent", "component": "card" })),
        &tokens,
        &[],
    );
    assert_eq!(applied.changes[0].kind, "component.deleted");
    assert!(applied.propagate.is_empty() && applied.write_mains.is_empty());
    assert!(state.get("card").expect("card").is_deleted());
    assert_eq!(
        refused(
            &state,
            &op(serde_json::json!({ "type": "deleteComponent", "component": "card" })),
            &tokens,
            &[]
        )
        .code(),
        "deleted"
    );
    assert_eq!(
        refused(
            &state,
            &op(serde_json::json!({ "type": "updateComponent", "component": "card", "name": "X" })),
            &tokens,
            &[]
        )
        .code(),
        "deleted"
    );
    // Its name is free for a new component.
    assert!(state.check_new("card2", "Card").is_ok());
    state.components.push(def("card2", "Card", CARD, &[]));
    let applied = run(
        &mut state,
        &op(serde_json::json!({ "type": "restoreComponent", "component": "card" })),
        &tokens,
        &[],
    );
    assert_eq!(state.get("card").expect("card").name, "Card (restored)");
    assert_eq!(applied.changes[0].kind, "component.restored");
    assert_eq!(applied.propagate, ["card"]);
    // With no main, restoring needs one.
    let card = state.get_mut("card").expect("card");
    card.status = Status::Deleted;
    card.main = None;
    assert_eq!(
        refused(
            &state,
            &op(serde_json::json!({ "type": "restoreComponent", "component": "card" })),
            &tokens,
            &[]
        )
        .code(),
        "invalid_value"
    );
    let applied = run(
        &mut state,
        &op(
            serde_json::json!({ "type": "restoreComponent", "component": "card", "main": { "frame": "f9", "page": "p9" } }),
        ),
        &tokens,
        &[],
    );
    assert_eq!(applied.write_mains[0].place.frame, "f9");
}

// ----- CANVAS-COMP-025: nesting -----

#[test]
fn canvas_comp_025_nesting_limits() {
    let state = card_tab();
    let error = state
        .check_nesting(
            "card",
            r#"<div data-uo-part="k1"><uo-use component="Card"></uo-use></div>"#,
        )
        .unwrap_err();
    assert_eq!(error.code(), "nesting");
    // Through another component.
    let mut state = tab(vec![
        def(
            "a",
            "A",
            r#"<div><uo-use component="B"></uo-use></div>"#,
            &[],
        ),
        def("b", "B", "<div></div>", &[]),
    ]);
    assert_eq!(
        state
            .check_nesting("b", r#"<div><uo-use component="a"></uo-use></div>"#)
            .unwrap_err()
            .code(),
        "nesting"
    );
    // A chain of nine templates is refused; eight is not.
    state.components.clear();
    for n in 1..=8 {
        let template = if n < 8 {
            format!(r#"<div><uo-use component="c{}"></uo-use></div>"#, n + 1)
        } else {
            "<div></div>".to_owned()
        };
        state
            .components
            .push(def(&format!("c{n}"), &format!("C{n}"), &template, &[]));
    }
    assert!(
        state
            .check_nesting("c1", &state.get("c1").expect("c1").template.clone())
            .is_ok()
    );
    assert_eq!(
        state
            .check_nesting("c8", r#"<div><uo-use component="c9"></uo-use></div>"#)
            .map_err(|e| e.code()),
        Ok(())
    );
    state.components.push(def("c9", "C9", "<div></div>", &[]));
    assert_eq!(
        state
            .check_nesting("c8", r#"<div><uo-use component="c9"></uo-use></div>"#)
            .unwrap_err()
            .code(),
        "nesting"
    );
}

// ----- CANVAS-COMP-026, -027: issues and reads -----

#[test]
fn canvas_comp_026_unknown_prop_lists_the_props() {
    let state = card_tab();
    let (_, issues) = expanded(&state, r#"<uo-use component="Card" titel="x"></uo-use>"#);
    assert_eq!(codes(&issues), ["unknown_prop"]);
    assert!(
        issues[0].message.contains("title, text"),
        "{}",
        issues[0].message
    );
    assert_eq!(issues[0].id.as_deref(), Some("card"));
}

#[test]
fn canvas_comp_027_instances_and_the_agent_form() {
    let shelf =
        r#"<div data-uo-part="k1"><uo-use component="button" data-uo-part="k2"></uo-use></div>"#;
    let mut state = card_tab();
    state.components.push(def("shelf", "Shelf", shelf, &[]));
    let (tree, _) = expanded(
        &state,
        r#"<uo-use component="Shelf"></uo-use><uo-use component="Card" title="A"><b>x</b></uo-use><uo-use component="Button" tone="ghost"></uo-use>"#,
    );
    let all = instances(&tree);
    let summary: Vec<(&str, bool)> = all
        .iter()
        .map(|i| (i.component.as_str(), i.nested))
        .collect();
    assert_eq!(
        summary,
        [
            ("shelf", false),
            ("button", true),
            ("card", false),
            ("button", false)
        ]
    );
    assert_eq!(following(&tree, &state).len(), 3);
    // The agent form, written back unchanged, leaves the source byte for byte.
    let source = tree.source();
    let mut r = Renderer::new(&state, &Parser);
    let mut body = String::new();
    for root in following(&tree, &state) {
        body.push_str(&short_form(&tree, &mut r, &root).expect("an instance"));
    }
    assert!(
        body.contains(r#"<uo-use component="button" tone="ghost"></uo-use>"#),
        "{body}"
    );
    assert!(
        body.contains(r#"<uo-use component="card" title="A"></uo-use>"#),
        "{body}"
    );
    let (again, _) = expanded(&state, &body);
    assert_eq!(again.source(), source);
}

// ----- CANVAS-COMP-028 to -032: libraries -----

fn library_tab() -> (Components, Tokens) {
    let card = CARD
        .replace(
            "class=\"card\"",
            "class=\"card\" style=\"color: var(--color-ink)\"",
        )
        .replace(
            "</div>",
            r#"<uo-use component="button" data-uo-part="k4"></uo-use></div>"#,
        );
    let mut state = card_tab();
    set_template(&mut state, "card", &card);
    let mut tokens = Tokens::default();
    let s = stamp();
    for op in [
        TokenOp::CreateTheme {
            id: "dark".into(),
            name: "dark".into(),
            index: None,
        },
        TokenOp::CreateToken {
            id: "t1".into(),
            name: "--color-base".into(),
            kind: TokenKind::Color,
            value: TokenValue("#111111".into()),
            themes: Some(BTreeMap::from([(
                "dark".into(),
                TokenValue("#eeeeee".into()),
            )])),
            description: None,
            order: None,
        },
        TokenOp::CreateToken {
            id: "t2".into(),
            name: "--color-ink".into(),
            kind: TokenKind::Color,
            value: TokenValue("var(--color-base)".into()),
            themes: None,
            description: None,
            order: None,
        },
    ] {
        tokens::apply(&mut tokens, &op, &s).expect("token op");
    }
    (state, tokens)
}

#[test]
fn canvas_comp_028_publishing() {
    let (mut state, tokens) = library_tab();
    let applied = run(
        &mut state,
        &op(serde_json::json!({ "type": "publishLibrary" })),
        &tokens,
        &[],
    );
    assert_eq!(applied.changes[0].kind, "library.published");
    let publication = state.publication.clone().expect("published");
    assert_eq!(publication.version, 1);
    let names: Vec<&str> = publication.tokens.iter().map(|t| t.name.as_str()).collect();
    assert_eq!(names, ["--color-base", "--color-ink"]);
    assert_eq!(publication.tokens[0].themes["dark"], "#eeeeee");
    let card = publication
        .components
        .iter()
        .find(|s| s.id == "card")
        .expect("card");
    assert_eq!(
        card.nested,
        [NestedRef {
            component: "button".into(),
            library: None
        }]
    );
    // Twice with no change: nothing.
    let applied = run(
        &mut state,
        &op(serde_json::json!({ "type": "publishLibrary" })),
        &tokens,
        &[],
    );
    assert!(applied.changes.is_empty());
    assert_eq!(state.publication.as_ref().expect("published").version, 1);
    // One change raises the version and only that snapshot's.
    set_template(&mut state, "button", &BUTTON.replace("Go", "Run"));
    let (_, entries) = state.publish_plan(None);
    let changes: Vec<(&str, LibraryChange)> = entries
        .iter()
        .map(|e| (e.component.as_str(), e.change))
        .collect();
    assert_eq!(
        changes,
        [
            ("card", LibraryChange::Unchanged),
            ("button", LibraryChange::Changed)
        ]
    );
    run(
        &mut state,
        &op(serde_json::json!({ "type": "publishLibrary" })),
        &tokens,
        &[],
    );
    let publication = state.publication.clone().expect("published");
    assert_eq!(publication.version, 2);
    let versions: Vec<(&str, u32)> = publication
        .components
        .iter()
        .map(|s| (s.id.as_str(), s.version))
        .collect();
    assert_eq!(versions, [("card", 1), ("button", 2)]);
    // Naming one publishes it with what it is built from; deleting one and publishing all drops it.
    state.get_mut("card").expect("card").status = Status::Deleted;
    let (_, entries) = state.publish_plan(None);
    assert!(
        entries
            .iter()
            .any(|e| e.component == "card" && e.change == LibraryChange::Removed)
    );
    let applied = run(
        &mut state,
        &op(serde_json::json!({ "type": "unpublishLibrary" })),
        &tokens,
        &[],
    );
    assert_eq!(applied.reverse.len(), 1);
    assert_eq!(state.publication, None);
}

/// Review regression: a token change alone is published as a new version.
#[test]
fn canvas_comp_028_token_change_republishes() {
    let (mut state, mut tokens) = library_tab();
    run(
        &mut state,
        &op(serde_json::json!({ "type": "publishLibrary" })),
        &tokens,
        &[],
    );
    assert_eq!(state.token_republish(&tokens), None);
    tokens::apply(
        &mut tokens,
        &TokenOp::SetToken {
            token: "t1".into(),
            name: None,
            kind: None,
            value: Some(TokenValue("#222222".into())),
            themes: None,
            description: None,
            order: None,
        },
        &stamp(),
    )
    .expect("token op");
    let fresh = state.token_republish(&tokens).expect("the tokens changed");
    assert_eq!(fresh[0].value, "#222222");
    let applied = run(
        &mut state,
        &op(serde_json::json!({ "type": "publishLibrary" })),
        &tokens,
        &[],
    );
    assert_eq!(applied.changes[0].kind, "library.published");
    let publication = state.publication.as_ref().expect("published");
    assert_eq!(publication.version, 2);
    assert_eq!(publication.tokens[0].value, "#222222");
    assert!(publication.components.iter().all(|c| c.version == 1));
    assert_eq!(state.token_republish(&tokens), None);
}

fn published() -> Library {
    let (mut state, tokens) = library_tab();
    let s = stamp();
    apply(
        &mut state,
        &op(serde_json::json!({ "type": "publishLibrary" })),
        &ctx(&tokens, &[], &s),
    )
    .expect("publishes");
    Library {
        tab: "lib".into(),
        name: "Design".into(),
        publication: state.publication.expect("published"),
    }
}

#[test]
fn canvas_comp_029_using_a_library_component() {
    let libraries = [published()];
    let mut consumer = Components::default();
    let mut tokens = Tokens::default();
    let s = stamp();
    tokens::apply(
        &mut tokens,
        &TokenOp::CreateToken {
            id: "mine".into(),
            name: "--color-base".into(),
            kind: TokenKind::Color,
            value: TokenValue("#123456".into()),
            themes: None,
            description: None,
            order: None,
        },
        &s,
    )
    .expect("token");
    let applied = run(
        &mut consumer,
        &op(
            serde_json::json!({ "type": "useLibraryComponent", "library": "lib", "component": "Card" }),
        ),
        &tokens,
        &libraries,
    );
    let ids: Vec<&str> = consumer.components.iter().map(|d| d.id.as_str()).collect();
    assert_eq!(ids, ["button", "card"]);
    assert!(
        consumer
            .components
            .iter()
            .all(|d| d.is_library() && d.main.is_none() && d.rev == 1)
    );
    assert!(applied.write_mains.is_empty());
    // --color-ink travels; the existing --color-base keeps its value; the theme comes along.
    let names: Vec<String> = applied
        .token_ops
        .iter()
        .filter_map(|o| match o {
            TokenOp::CreateToken { name, .. } => Some(name.clone()),
            TokenOp::CreateTheme { name, .. } => Some(format!("theme {name}")),
            _ => None,
        })
        .collect();
    assert_eq!(names, ["--color-ink"]);
    for o in &applied.token_ops {
        tokens::apply(&mut tokens, o, &s).expect("travelling token");
    }
    assert_eq!(tokens.named("--color-base").expect("kept").value, "#123456");
    // Linked: read-only here.
    assert_eq!(
        refused(
            &consumer,
            &op(serde_json::json!({ "type": "updateComponent", "component": "card", "name": "X" })),
            &tokens,
            &libraries
        )
        .code(),
        "linked"
    );
    assert_eq!(
        refused(&consumer, &op(serde_json::json!({ "type": "restoreComponentVersion", "component": "card", "rev": 1 })), &tokens, &libraries).code(),
        "linked"
    );
    // A missing library, and an id clash.
    assert_eq!(
        refused(&consumer, &op(serde_json::json!({ "type": "useLibraryComponent", "library": "gone", "component": "Card" })), &tokens, &libraries).code(),
        "not_found"
    );
    let mut own = tab(vec![def("button", "Mine", BUTTON, &[])]);
    assert_eq!(
        refused(&own, &op(serde_json::json!({ "type": "useLibraryComponent", "library": "lib", "component": "Card" })), &tokens, &libraries).code(),
        "id_clash"
    );
    // A taken name gets " (library)".
    own.components[0].id = "b2".into();
    own.components[0].name = "Card".into();
    run(
        &mut own,
        &op(
            serde_json::json!({ "type": "useLibraryComponent", "library": "lib", "component": "card" }),
        ),
        &Tokens::default(),
        &libraries,
    );
    assert_eq!(own.get("card").expect("card").name, "Card (library)");
}

#[test]
fn canvas_comp_029_theme_not_added_past_the_limit() {
    let libraries = [published()];
    let mut tokens = Tokens::default();
    let s = stamp();
    for n in 0..tokens::MAX_THEMES {
        tokens::apply(
            &mut tokens,
            &TokenOp::CreateTheme {
                id: format!("th{n}"),
                name: format!("theme{n}"),
                index: None,
            },
            &s,
        )
        .expect("theme");
    }
    let mut consumer = Components::default();
    let applied = run(
        &mut consumer,
        &op(
            serde_json::json!({ "type": "useLibraryComponent", "library": "lib", "component": "card" }),
        ),
        &tokens,
        &libraries,
    );
    assert_eq!(codes(&applied.issues), ["theme_not_added"]);
    for o in &applied.token_ops {
        tokens::apply(&mut tokens, o, &s).expect("travelling token");
    }
    assert!(
        tokens
            .named("--color-base")
            .expect("created")
            .themes
            .is_empty()
    );
}

#[test]
fn canvas_comp_030_updates_and_pulling() {
    let first = published();
    let mut consumer = Components::default();
    let tokens = Tokens::default();
    run(
        &mut consumer,
        &op(
            serde_json::json!({ "type": "useLibraryComponent", "library": "lib", "component": "card" }),
        ),
        &tokens,
        std::slice::from_ref(&first),
    );
    let (mut tree, _) = expanded(&consumer, r#"<uo-use component="Card"></uo-use>"#);
    assert!(
        consumer
            .library_updates(std::slice::from_ref(&first))
            .is_empty()
    );
    assert_eq!(
        consumer.library_updates(&[]),
        [LibraryUpdate::Missing {
            library: "lib".into(),
            missing: true
        }]
    );
    assert_eq!(consumer.library_links().len(), 2);
    // The library publishes a change.
    let (mut lib_state, lib_tokens) = library_tab();
    lib_state.publication = Some(first.publication.clone());
    set_template(&mut lib_state, "button", &BUTTON.replace("Go", "Run"));
    let s = stamp();
    apply(
        &mut lib_state,
        &op(serde_json::json!({ "type": "publishLibrary" })),
        &ctx(&lib_tokens, &[], &s),
    )
    .expect("publishes");
    let second = Library {
        publication: lib_state.publication.clone().expect("published"),
        ..first
    };
    let libraries = [second];
    let updates = consumer.library_updates(&libraries);
    assert_eq!(
        updates,
        [LibraryUpdate::Behind {
            component: "button".into(),
            name: "Button".into(),
            library: "lib".into(),
            from: 1,
            to: 2
        }]
    );
    let before = consumer.clone();
    let applied = run(
        &mut consumer,
        &op(serde_json::json!({ "type": "pullLibrary", "library": "lib" })),
        &tokens,
        &libraries,
    );
    assert!(consumer.library_updates(&libraries).is_empty());
    assert_eq!(applied.propagate, ["button"]);
    assert!(applied.changes.iter().any(|c| c.kind == "library.pulled"));
    let button = consumer.get("button").expect("button");
    assert_eq!((button.rev, button.revisions.len()), (2, 1));
    let frame_before = tree.source();
    let mut r = Renderer::new(&consumer, &Parser);
    propagate(&mut tree, &mut r, &applied.propagate);
    assert!(tree.source().contains(">Run</button>"));
    // Undo restores the definitions (the frames' reverse is their own write).
    let mut undone = consumer.clone();
    for reverse in &applied.reverse {
        apply(&mut undone, reverse, &ctx(&tokens, &libraries, &s)).expect("reverse");
    }
    assert_eq!(undone, before);
    let mut r = Renderer::new(&undone, &Parser);
    propagate(&mut tree, &mut r, &["button".to_owned()]);
    assert_eq!(tree.source(), frame_before);
    // A link deleted here is frozen and skipped.
    let mut frozen = before.clone();
    frozen.get_mut("button").expect("button").status = Status::Deleted;
    run(
        &mut frozen,
        &op(serde_json::json!({ "type": "pullLibrary", "library": "lib" })),
        &tokens,
        &libraries,
    );
    assert_eq!(frozen.get("button").expect("button").rev, 1);
}

#[test]
fn canvas_comp_030_update_everywhere_pulls_only_behind_tabs() {
    let first = published();
    let (mut lib_state, lib_tokens) = library_tab();
    lib_state.publication = Some(first.publication.clone());
    let changed = lib_state
        .get("card")
        .expect("card")
        .template
        .replace("Body", "Text");
    set_template(&mut lib_state, "card", &changed);
    let s = stamp();
    apply(
        &mut lib_state,
        &op(serde_json::json!({ "type": "publishLibrary" })),
        &ctx(&lib_tokens, &[], &s),
    )
    .expect("publishes");
    let second = Library {
        publication: lib_state.publication.clone().expect("published"),
        ..first.clone()
    };
    let tokens = Tokens::default();
    let mut tabs: Vec<Components> = Vec::new();
    for n in 0..3 {
        let mut consumer = Components::default();
        let using = if n == 2 {
            second.clone()
        } else {
            first.clone()
        };
        run(
            &mut consumer,
            &op(
                serde_json::json!({ "type": "useLibraryComponent", "library": "lib", "component": "card" }),
            ),
            &tokens,
            &[using],
        );
        tabs.push(consumer);
    }
    let libraries = [second];
    let behind: Vec<usize> = (0..3)
        .filter(|&n| !tabs[n].library_updates(&libraries).is_empty())
        .collect();
    assert_eq!(behind, [0, 1]);
}

#[test]
fn canvas_comp_031_copy_import() {
    let library = published();
    let snapshots = library.publication.components.clone();
    let tokens = Tokens::default();
    let mut consumer = tab(vec![def("other", "Card", BUTTON, &[])]);
    let import = serde_json::json!({
        "type": "importComponents",
        "source": { "workbook": "Brand.uoffice", "tab": "Design" },
        "components": snapshots,
        "tokens": library.publication.tokens,
        "mains": { "card": { "frame": "m1", "page": "comp" }, "button": { "frame": "m2" } },
    });
    let error = refused(
        &consumer,
        &op(serde_json::json!({
            "type": "importComponents",
            "source": { "workbook": "Brand.uoffice", "tab": "Design" },
            "components": library.publication.components,
        })),
        &tokens,
        &[],
    );
    assert_eq!(error.code(), "invalid_value");
    let applied = run(&mut consumer, &op(import.clone()), &tokens, &[]);
    let card = consumer.get("card").expect("card");
    assert_eq!(card.name, "Card (imported)");
    assert!(!card.is_library());
    assert!(
        matches!(&card.source, Some(Source::Copy { workbook, tab, .. }) if workbook == "Brand.uoffice" && tab == "Design")
    );
    assert_eq!(applied.write_mains.len(), 2);
    assert!(
        applied
            .token_ops
            .iter()
            .any(|o| matches!(o, TokenOp::CreateToken { name, .. } if name == "--color-ink"))
    );
    assert!(consumer.library_updates(&[]).is_empty());
    assert!(consumer.library_links().is_empty());
    // Copies are editable.
    run(
        &mut consumer,
        &op(
            serde_json::json!({ "type": "updateComponent", "component": "card", "description": "Mine" }),
        ),
        &tokens,
        &[],
    );
    // Importing again from the same source updates as new revisions.
    let mut changed = import.clone();
    for snapshot in changed["components"].as_array_mut().expect("a list") {
        if snapshot["id"] == "card" {
            snapshot["template"] = serde_json::Value::String(CARD.replace("Body", "Again"));
        }
    }
    run(&mut consumer, &op(changed), &tokens, &[]);
    let card = consumer.get("card").expect("card");
    assert_eq!(card.rev, 2);
    assert!(card.template.contains("Again"));
    // An id that is this tab's own from elsewhere clashes.
    let mut clash = tab(vec![def("card", "Mine", CARD, &[])]);
    assert_eq!(
        refused(&clash, &op(import), &tokens, &[]).code(),
        "id_clash"
    );
    clash.components.clear();
}

#[test]
fn canvas_comp_032_unlinking() {
    let libraries = [published()];
    let mut consumer = Components::default();
    let tokens = Tokens::default();
    run(
        &mut consumer,
        &op(
            serde_json::json!({ "type": "useLibraryComponent", "library": "lib", "component": "button" }),
        ),
        &tokens,
        &libraries,
    );
    let applied = run(
        &mut consumer,
        &op(
            serde_json::json!({ "type": "unlinkComponent", "component": "button", "main": { "frame": "m1" } }),
        ),
        &tokens,
        &libraries,
    );
    assert_eq!(applied.write_mains[0].component, "button");
    assert!(consumer.library_links().is_empty());
    assert!(
        matches!(&consumer.get("button").expect("button").source, Some(Source::Copy { tab, .. }) if tab == "Design")
    );
    run(
        &mut consumer,
        &op(
            serde_json::json!({ "type": "updateComponent", "component": "button", "name": "Mine" }),
        ),
        &tokens,
        &libraries,
    );
}

#[test]
fn canvas_comp_033_round_trip() {
    let library = published();
    let (mut state, tokens) = library_tab();
    let s = stamp();
    apply(
        &mut state,
        &op(serde_json::json!({ "type": "publishLibrary" })),
        &ctx(&tokens, &[], &s),
    )
    .expect("publishes");
    apply(
        &mut state,
        &op(serde_json::json!({ "type": "deleteComponent", "component": "button" })),
        &ctx(&tokens, &[], &s),
    )
    .expect("deletes");
    let mut other = library.publication.components[0].clone();
    other.id = "linked".into();
    other.name = "Linked".into();
    let other_lib = Library {
        tab: "lib2".into(),
        name: "Other".into(),
        publication: Publication {
            components: vec![other],
            ..library.publication
        },
    };
    apply(
        &mut state,
        &op(serde_json::json!({ "type": "useLibraryComponent", "library": "lib2", "component": "linked" })),
        &ctx(&tokens, &[other_lib], &s),
    )
    .expect("uses");
    let json = serde_json::to_string(&state).expect("serializes");
    let back: Components = serde_json::from_str(&json).expect("reads");
    assert_eq!(back, state);
    assert_eq!(serde_json::to_string(&back).expect("serializes"), json);
    back.check().expect("valid");
}

#[test]
fn canvas_comp_operations_serialize_with_spec_names() {
    for (json, ty) in [
        (
            serde_json::json!({ "type": "deleteComponent", "component": "c" }),
            "deleteComponent",
        ),
        (
            serde_json::json!({ "type": "unpublishLibrary" }),
            "unpublishLibrary",
        ),
        (
            serde_json::json!({ "type": "pullLibrary", "library": "l" }),
            "pullLibrary",
        ),
        (
            serde_json::json!({ "type": "insertInstance", "frame": "f", "component": "c", "props": { "a": "b" }, "to": { "element": "e", "place": "after" } }),
            "insertInstance",
        ),
        (
            serde_json::json!({ "type": "createComponent", "id": "c", "name": "C", "from": { "frame": "f", "element": "e" }, "inferProps": false }),
            "createComponent",
        ),
    ] {
        let parsed = op(json.clone());
        let back = serde_json::to_value(&parsed).expect("serializes");
        assert_eq!(back["type"], ty);
        assert_eq!(back, json);
    }
    // Operations that need the frame tree are the canvas's.
    let state = card_tab();
    let error = refused(
        &state,
        &op(serde_json::json!({ "type": "insertInstance", "frame": "f", "component": "card" })),
        &Tokens::default(),
        &[],
    );
    assert_eq!(error.code(), "invalid_value");
}

#[test]
fn canvas_comp_put_component_reverses_exactly() {
    let mut state = card_tab();
    let tokens = Tokens::default();
    let mut gone = state.get("card").expect("card").clone();
    gone.name = "Renamed".into();
    run(
        &mut state,
        &ComponentOp::PutComponent {
            component: "card".into(),
            value: Some(Box::new(gone)),
            index: None,
        },
        &tokens,
        &[],
    );
    run(
        &mut state,
        &ComponentOp::PutComponent {
            component: "card".into(),
            value: None,
            index: None,
        },
        &tokens,
        &[],
    );
    assert!(state.get("card").is_none());
    let bad = def("x", "Button", BUTTON, &[]);
    let error = refused(
        &state,
        &ComponentOp::PutComponent {
            component: "x".into(),
            value: Some(Box::new(bad)),
            index: None,
        },
        &tokens,
        &[],
    );
    assert_eq!(error.code(), "invalid_value");
}

// ----- CANVAS-COMP-013: folding a main -----

#[test]
fn canvas_comp_013_fold_keys_copies_and_takes_the_template() {
    let mut state = card_tab();
    let (mut tree, _) = expanded(
        &state,
        r#"<div class="card" data-uo-component="card" data-uo-part="k1"><h2 data-uo-part="k2" data-uo-prop="title">Title</h2><h2 data-uo-part="k2" data-uo-prop="title">Title</h2><span>New</span><uo-use component="Button" label="Buy"></uo-use></div>"#,
    );
    let main = tree.find(attr::COMPONENT, "card");
    let fragment = read_fragment(&tree, &main);
    let components = state.clone();
    let mut r = Renderer::new(&components, &Parser);
    let folded = fold_main(
        &mut r,
        &fragment,
        fragment.roots[0],
        state.get("card").expect("card"),
    );
    let keys: Vec<&str> = folded.keys.iter().map(|(_, k)| k.as_str()).collect();
    // The copy of k2, the new span, and the nested instance's root (whose own k1 is taken).
    assert_eq!(keys, ["k4", "k5", "k6"]);
    assert_eq!(folded.next_part, 7);
    let template = folded.revise.template.clone().expect("a template");
    assert!(!template.contains(attr::COMPONENT), "{template}");
    assert!(!template.contains(attr::ID), "{template}");
    assert!(
        template.contains(r#"<uo-use component="button" data-uo-part="k6" label="Buy"></uo-use>"#),
        "{template}"
    );
    assert!(
        template.contains(r#"<span data-uo-part="k5">New</span>"#),
        "{template}"
    );
    for (id, key) in &folded.keys {
        tree.set_attribute(id, attr::PART, Some(key));
    }
    let card = state.get_mut("card").expect("card");
    assert!(card.revise(folded.revise.clone(), &stamp()));
    card.next_part = folded.next_part;
    assert_eq!((card.rev, card.render_rev), (2, 2));
    // Folding again changes nothing and hands out no key.
    let components = state.clone();
    let mut r = Renderer::new(&components, &Parser);
    let fragment = read_fragment(&tree, &main);
    let again = fold_main(
        &mut r,
        &fragment,
        fragment.roots[0],
        state.get("card").expect("card"),
    );
    assert!(again.keys.is_empty());
    assert!(
        !state
            .get_mut("card")
            .expect("card")
            .revise(again.revise, &stamp())
    );
}

#[test]
fn canvas_comp_013_fold_drops_an_unbound_prop() {
    let state = card_tab();
    let tree = page(
        r#"<div data-uo-component="card" data-uo-part="k1"><h2 data-uo-part="k2">Title</h2><p data-uo-part="k3" data-uo-prop="text">Body</p></div>"#,
    );
    let main = tree.find(attr::COMPONENT, "card");
    let fragment = read_fragment(&tree, &main);
    let mut r = Renderer::new(&state, &Parser);
    let folded = fold_main(
        &mut r,
        &fragment,
        fragment.roots[0],
        state.get("card").expect("card"),
    );
    assert_eq!(codes(&folded.issues), ["prop_unbound"]);
    assert_eq!(folded.revise.props.expect("props").len(), 1);
}

// ----- CANVAS-COMP-021: changing instances -----

#[test]
fn canvas_comp_021_changes_to_an_instance_state() {
    let mut state = InstanceState {
        props: BTreeMap::from([
            ("label".into(), "Buy".into()),
            ("tone".into(), "ghost".into()),
        ]),
        parts: BTreeMap::from([
            (
                "k2".into(),
                PartOverride {
                    text: Some("a".into()),
                    ..PartOverride::default()
                },
            ),
            (
                "k3".into(),
                PartOverride {
                    hidden: Some(true),
                    ..PartOverride::default()
                },
            ),
        ]),
    };
    state.change(
        Some(&BTreeMap::from([("label".into(), String::new())])),
        None,
        None,
    );
    assert_eq!(stable_json(&state.props), r#"{"tone":"ghost"}"#);
    state.change(None, None, Some(&Reset::Parts(vec!["k3".into()])));
    assert_eq!(state.parts.keys().collect::<Vec<_>>(), ["k2"]);
    let style = PartOverride {
        style: BTreeMap::from([("color".into(), Some("red".into()))]),
        ..PartOverride::default()
    };
    state.change(None, Some(&BTreeMap::from([("k2".into(), style)])), None);
    assert_eq!(
        stable_json(&state.parts),
        r#"{"k2":{"style":{"color":"red"},"text":"a"}}"#
    );
    state.change(None, None, Some(&Reset::All(true)));
    assert_eq!(state, InstanceState::default());
    // Through the tree: props and a reset re-render the instance in place.
    let components = card_tab();
    let (mut tree, _) = expanded(
        &components,
        r#"<uo-use component="Button" label="Buy"></uo-use>"#,
    );
    let root = tree.find(attr::INSTANCE, "button");
    let mut r = Renderer::new(&components, &Parser);
    rerender_with(&mut tree, &mut r, &root, |s| {
        s.change(
            Some(&BTreeMap::from([("label".into(), String::new())])),
            None,
            None,
        );
    });
    assert_eq!(tree.attr_of(&root, attr::PROPS), None);
    assert!(tree.source().contains(">Go</button>"));
    let reset: Reset = serde_json::from_value(serde_json::json!(["k3"])).expect("reads");
    assert_eq!(reset, Reset::Parts(vec!["k3".into()]));
}

// ----- CANVAS-COMP-014: the CSS reader -----

#[test]
fn canvas_comp_014_tokenizer_follows_css_syntax() {
    use css::{TokenKind as K, tokenize};
    let kinds = |text: &str| -> Vec<K> {
        tokenize(text)
            .into_iter()
            .map(|t| t.kind)
            .filter(|k| *k != K::Whitespace)
            .collect()
    };
    assert_eq!(
        kinds("a{color:#fff;width:10px;--x:50%}"),
        [
            K::Ident,
            K::OpenCurly,
            K::Ident,
            K::Colon,
            K::Hash { id: true },
            K::Semicolon,
            K::Ident,
            K::Colon,
            K::Dimension,
            K::Semicolon,
            K::Ident,
            K::Colon,
            K::Percentage,
            K::CloseCurly
        ]
    );
    let tokens = tokenize(r".hover\:bg-red");
    assert_eq!(tokens[1].value, "hover:bg-red");
    let tokens = tokenize(r".\31 0");
    assert_eq!(tokens[1].value, "10");
    let tokens = tokenize("url( a.png ) url(\"b.png\") url(a b)");
    assert_eq!(tokens[0].kind, K::Url);
    assert_eq!(tokens[0].value, "a.png");
    assert_eq!(tokens[2].kind, K::Function);
    assert_eq!(tokens.last().map(|t| t.kind), Some(K::BadUrl));
    assert_eq!(kinds("'a\nb'")[0], K::BadString);
    assert_eq!(kinds("'open")[0], K::String { closed: false });
    assert_eq!(
        kinds("/* x */ <!-- -->"),
        [K::Comment { closed: true }, K::Cdo, K::Cdc]
    );
    assert_eq!(
        kinds("@media -1.5e3 +.5"),
        [K::AtKeyword, K::Number, K::Number]
    );
    assert_eq!(kinds("#1a"), [K::Hash { id: false }]);
    // A `/*` inside a string is text.
    let (text, unclosed) = css::without_comments("a{content:'/*'}/* c */b{} /* open");
    assert_eq!(text, "a{content:'/*'}b{} ");
    assert_eq!(unclosed.as_deref(), Some("/* open"));
}

#[test]
fn canvas_comp_014_stylesheet_rules_and_groups() {
    use css::{AtBlock, Rule, parse_stylesheet};
    let sheet = parse_stylesheet(
        "@charset \"utf-8\";\n.a, .b > c { color: red }\n@media (min-width: 1px) { @supports (x: y) { .c{x:y} } }\n@keyframes k { from { opacity: 0 } }",
    );
    assert_eq!(sheet.unread, None);
    assert_eq!(sheet.rules.len(), 4);
    assert!(
        matches!(&sheet.rules[1], Rule::Style { selector, body } if selector == ".a, .b > c" && body == " color: red ")
    );
    let Rule::At(media) = &sheet.rules[2] else {
        panic!("an at-rule")
    };
    assert_eq!(media.prelude, "@media (min-width: 1px)");
    let Some(AtBlock::Rules(inner)) = &media.block else {
        panic!("a group")
    };
    let Rule::At(supports) = &inner[0] else {
        panic!("nested")
    };
    assert!(matches!(&supports.block, Some(AtBlock::Rules(r)) if r.len() == 1));
    let Rule::At(keyframes) = &sheet.rules[3] else {
        panic!("keyframes")
    };
    assert!(matches!(&keyframes.block, Some(AtBlock::Text(t)) if t.contains("opacity")));
    // Deep nesting reads without recursion, up to the limit; deeper groups are not read.
    let deep = |n: usize| "@media x{".repeat(n) + ".a{b:c}" + &"}".repeat(n);
    assert_eq!(parse_stylesheet(&deep(css::MAX_GROUP_DEPTH)).unread, None);
    assert!(parse_stylesheet(&deep(5000)).unread.is_some());
    // What does not read.
    let stray = parse_stylesheet(".a{x:y}\ncolor: red;\n.b{x:y}");
    assert_eq!(stray.unread.as_deref(), Some("color: red;\n.b{x:y}"));
    assert_eq!(stray.rules.len(), 2);
    assert_eq!(parse_stylesheet(".a{x:y").unread.as_deref(), Some(".a{x:y"));
    assert!(parse_stylesheet(".a{content:'x\n}").unread.is_some());
    assert_eq!(
        parse_stylesheet(".a{}/* never").unread.as_deref(),
        Some("/* never")
    );
    let long = parse_stylesheet(&format!("x {}", "y".repeat(300)));
    assert!(long.unread_excerpt().expect("unread").ends_with('…'));
}

#[test]
fn canvas_comp_014_declarations_and_selectors() {
    use css::{compounds, declarations, selector_list, split_pseudo_element};
    let d = declarations(" color: red ; bad ; width:calc(1px; 2px) !important; --x: {a} ; ");
    let pairs: Vec<(&str, &str)> = d
        .iter()
        .map(|d| (d.name.as_str(), d.value.as_str()))
        .collect();
    assert_eq!(
        pairs,
        [("color", "red"), ("width", "calc(1px; 2px) !important")]
    );
    assert_eq!(
        selector_list(".a, :is(.b, .c) > d,  e"),
        [".a", ":is(.b, .c) > d", "e"]
    );
    let c = compounds("div.card#x[data-a=\"b\" i]:hover > .t\\:x + p ~ :not(.y)");
    let texts: Vec<(&str, &str)> = c
        .iter()
        .map(|c| (c.combinator.as_str(), c.text.as_str()))
        .collect();
    assert_eq!(
        texts,
        [
            ("", "div.card#x[data-a=\"b\" i]:hover"),
            (">", ".t\\:x"),
            ("+", "p"),
            ("~", ":not(.y)")
        ]
    );
    let w = &c[0].wanted;
    assert_eq!(w.tag.as_deref(), Some("div"));
    assert!(w.classes.contains("card") && w.ids.contains("x") && w.pseudo);
    assert!(w.attrs[0].ignore_case && w.attrs[0].value == "b");
    assert!(c[1].wanted.classes.contains("t:x"));
    assert!(c[3].wanted.classes.is_empty());
    let attrs = vec![
        ("class".to_owned(), "card big".to_owned()),
        ("id".into(), "x".into()),
        ("data-a".into(), "B".into()),
    ];
    assert!(w.matches("DIV", &attrs));
    assert_eq!(
        split_pseudo_element(".a:hover::before"),
        (".a:hover", "::before")
    );
    assert_eq!(split_pseudo_element(".a:after"), (".a", ":after"));
    assert_eq!(
        split_pseudo_element(".a::part(x) .b"),
        (".a::part(x) .b", "")
    );
}

// ----- CANVAS-COMP-014: what a component keeps, scoped -----

fn main_css<'a>(fragment: &'a Fragment, ancestors: &'a [Ancestor]) -> MainCss<'a> {
    MainCss {
        fragment,
        root: fragment.roots[0],
        ancestors,
        variant_attrs: &[],
    }
}

#[test]
fn canvas_comp_014_own_css_kept_scoped_and_reported() {
    let main = parse(r#"<div class="card"><h2 class="title">T</h2></div>"#);
    let out = component_css(
        "card",
        &main_css(&main, &[]),
        "",
        ".card{padding:8px} .hero h1{color:red}",
    );
    assert_eq!(
        out.css,
        r#".card:where([data-uo-instance="card"], [data-uo-instance="card"] *) {padding:8px}"#
    );
    assert_eq!(out.raw_css, ".card {padding:8px}");
    assert_eq!(codes(&out.issues), ["css_not_kept"]);
    assert!(out.issues[0].message.contains(".hero h1"));
    // A state the main is not in yet is kept, by its subject.
    let main = parse(r#"<details class="faq-row"><summary>Q</summary></details>"#);
    let out = component_css(
        "faq",
        &main_css(&main, &[]),
        "",
        ".faq-row[open] .icon{rotate:90deg}\n.faq-row[open] summary::after{content:'-'}",
    );
    assert_eq!(codes(&out.issues), ["css_unmatched"]);
    let lines: Vec<&str> = out.css.lines().collect();
    assert_eq!(
        lines[0],
        r#":is(.faq-row[open] .icon):where([data-uo-instance="faq"], [data-uo-instance="faq"] *) {rotate:90deg}"#
    );
    assert_eq!(
        lines[1],
        r#".faq-row[open] summary:where([data-uo-instance="faq"], [data-uo-instance="faq"] *)::after {content:'-'}"#
    );
    // CSS that does not read.
    let out = component_css(
        "card",
        &main_css(&parse(r#"<div class="card"></div>"#), &[]),
        "",
        ".card{x:y} oops",
    );
    assert_eq!(codes(&out.issues), ["css_not_read"]);
    assert!(out.issues[0].message.contains("oops"));
    assert_eq!(out.issues[0].id.as_deref(), Some("card"));
}

#[test]
fn canvas_comp_014_groups_statements_and_at_rules() {
    let main = parse(r#"<div class="card"></div>"#);
    let own = "@import url(x.css);\n@media (min-width: 600px) { .card{a:b} .other{c:d} }\n@supports (x:y) { .nope{e:f} }\n@keyframes spin { to { rotate: 1turn } }\n@charset \"utf-8\";";
    let out = component_css("card", &main_css(&main, &[]), "", own);
    let lines: Vec<&str> = out.css.lines().collect();
    assert_eq!(lines[0], "@charset \"utf-8\";");
    assert_eq!(lines[1], "@import url(x.css);");
    assert_eq!(lines[2], "@keyframes spin { to { rotate: 1turn } }");
    assert_eq!(lines[3], "@media (min-width: 600px) {");
    assert!(lines[4].starts_with(".card:where("));
    assert_eq!(lines[5], "}");
    assert_eq!(lines.len(), 6, "{}", out.css);
    assert!(
        out.raw_css
            .contains("@media (min-width: 600px) {\n.card {a:b}\n}")
    );
}

/// Review regression: at-rules that could style elements outside the component never pass
/// through unscoped.
#[test]
fn canvas_comp_014_unknown_at_rules_are_dropped_not_leaked() {
    let main = parse(r#"<div class="card"></div>"#);
    let own = "@scope (body) { * { display: none } }\n@starting-style { body { opacity: 0 } }\n@page { margin: 0 }\n@-webkit-keyframes k { to { a: b } }\n@property --x { syntax: '*'; inherits: false }\n.card { a: b }";
    let out = component_css("card", &main_css(&main, &[]), "", own);
    assert!(!out.css.contains("@scope"), "{}", out.css);
    assert!(!out.css.contains("@starting-style"));
    assert!(!out.css.contains("@page"));
    assert!(!out.raw_css.contains("display: none"));
    assert!(out.css.contains("@-webkit-keyframes k"));
    assert!(out.css.contains("@property --x"));
    let dropped: Vec<&str> = out
        .issues
        .iter()
        .filter(|i| i.code == "css_not_kept")
        .map(|i| i.message.split_whitespace().next().unwrap_or_default())
        .collect();
    assert_eq!(dropped, ["@scope", "@starting-style", "@page"]);
    // From the page, nothing unknown is taken either.
    let out = component_css("card", &main_css(&main, &[]), own, "");
    assert!(!out.css.contains("@scope") && !out.css.contains("display: none"));
}

#[test]
fn canvas_comp_014_rules_taken_from_the_page() {
    let main = parse(
        r#"<div class="card" style="color: var(--ink)"><h2>T</h2><button class="btn" data-uo-instance="button"><span class="label">x</span></button></div>"#,
    );
    let ancestors: Vec<Ancestor> = vec![
        ("section".into(), vec![("class".into(), "login".into())]),
        ("body".into(), vec![]),
        ("html".into(), vec![]),
    ];
    let page = "\
:root { --ink: var(--base); --base: #111; --unused: 1px }
body { font-family: Inter; margin: 0 }
.login .card h2 { a: 1 }
.signup .card h2 { b: 2 }
.btn { c: 3 }
.card .btn { d: 4 }
[data-uo-theme=\"dark\"] .card { e: 5 }
.card::before { f: 6; animation: pulse 1s }
@keyframes pulse { to { opacity: 0 } }
@keyframes unused { to { opacity: 1 } }
@font-face { font-family: Inter; src: url(i.woff2) }
@font-face { font-family: Other; src: url(o.woff2) }";
    let out = component_css("card", &main_css(&main, &ancestors), page, "");
    let s = r#":where([data-uo-instance="card"], [data-uo-instance="card"] *)"#;
    let lines: Vec<&str> = out.css.lines().collect();
    assert_eq!(lines[0], "@keyframes pulse { to { opacity: 0 } }");
    assert_eq!(
        lines[1],
        "@font-face { font-family: Inter; src: url(i.woff2) }"
    );
    assert_eq!(
        lines[2],
        r#":where([data-uo-instance="card"]) {--ink: var(--base); --base: #111; font-family: Inter}"#
    );
    assert_eq!(lines[3], format!(".card h2{s} {{ a: 1 }}"));
    assert_eq!(lines[4], format!(".card .btn{s} {{ d: 4 }}"));
    assert_eq!(
        lines[5],
        format!("[data-uo-theme=\"dark\"] .card{s} {{ e: 5 }}")
    );
    assert_eq!(
        lines[6],
        format!(".card{s}::before {{ f: 6; animation: pulse 1s }}")
    );
    assert_eq!(lines.len(), 7, "{}", out.css);
    assert!(out.issues.is_empty());
    assert!(out.raw_css.contains(":root {--ink: var(--base)"));
    assert!(
        out.raw_css
            .contains("[data-uo-theme=\"dark\"] .card { e: 5 }")
    );
}

#[test]
fn canvas_comp_014_render_form_blocks_dependencies_first() {
    let mut state = card_tab();
    let card = state.get_mut("card").expect("card");
    card.template = CARD.replace(
        "</div>",
        r#"<uo-use component="button" data-uo-part="k4"></uo-use></div>"#,
    );
    card.css = ".card{}".into();
    card.head = vec![r#"<link rel="stylesheet" href="c.css">"#.into()];
    let button = state.get_mut("button").expect("button");
    button.css = ".btn{}".into();
    button.status = Status::Deleted;
    let blocks = component_blocks(&state, &["card".to_owned()]);
    assert_eq!(
        blocks,
        r#"<style data-uo-component-css="button">.btn{}</style><style data-uo-component-css="card">.card{}</style><link data-uo-component-head="card" rel="stylesheet" href="c.css">"#
    );
    // A frame's own stylesheets and head tags.
    let doc = parse(
        r#"<html><head><style>.a{}</style><style data-uo-component-css="x">.b{}</style><style data-uo-component-source="y">.c{}</style><link rel="stylesheet" href="f.css"><script src="https://cdn.tailwindcss.com"></script><link rel="icon" href="i"><link data-uo-component-head="z" rel="stylesheet" href="z.css"></head><body><style>.d{}</style></body></html>"#,
    );
    assert_eq!(frame_stylesheets(&doc), ".a{}\n.d{}");
    assert_eq!(
        frame_head_tags(&doc),
        [
            r#"<link rel="stylesheet" href="f.css">"#,
            r#"<script src="https://cdn.tailwindcss.com"></script>"#
        ]
    );
    // The ancestors of an element in a tree.
    let tree = page(r#"<main class="m"><div id="d"><p data-uo-id="p">x</p></div></main>"#);
    let chain = ancestors(&tree, "p");
    let tags: Vec<&str> = chain.iter().map(|(t, _)| t.as_str()).collect();
    assert_eq!(tags, ["div", "main", "body", "html"]);
}

// ----- CANVAS-COMP-018: inferred props -----

fn inferred(html: &str) -> Vec<(String, String)> {
    let f = parse(html);
    infer_props(&f, f.roots[0])
        .into_iter()
        .map(|i| (f.tag(i.node).unwrap_or_default().to_owned(), i.value))
        .collect()
}

#[test]
fn canvas_comp_018_a_card_gets_its_props() {
    let got = inferred(
        r#"<div class="card"><h2>Title</h2><p>Body</p><img src="a.png"><a href="/x">More</a><style>.x{}</style><svg><text>no</text></svg></div>"#,
    );
    assert_eq!(
        got,
        [
            ("h2".into(), "title".into()),
            ("p".into(), "text".into()),
            ("img".into(), "src:image".into()),
            ("a".into(), "href:link,label".into())
        ]
    );
    let f = parse(
        r#"<div class="card"><h2>A</h2><p>B</p><img src="a.png"><a href="/x">More</a></div>"#,
    );
    let mut keyed = f.clone();
    for i in infer_props(&f, f.roots[0]) {
        keyed.set_attr(i.node, attr::PROP, Some(&i.value));
    }
    let (props, _, _) = derive_props_and_slots(&keyed, &[]);
    let names: Vec<&str> = props.iter().map(|p| p.name.as_str()).collect();
    assert_eq!(names, ["title", "text", "image", "link", "label"]);
}

#[test]
fn canvas_comp_018_names_roles_and_limits() {
    let got = inferred(
        r#"<ul class="list"><li class="flex p-2 entry">One</li><li data-name="Second Item">Two</li><li>Three</li><li>Four</li><li><small>c</small></li><li><time>t</time></li><li><blockquote>q</blockquote></li></ul>"#,
    );
    let values: Vec<&str> = got.iter().map(|(_, v)| v.as_str()).collect();
    assert_eq!(
        values,
        [
            "entry",
            "second-item",
            "item",
            "item-2",
            "caption",
            "date",
            "quote"
        ]
    );
    // The main itself is a label; an element inside an instance, a slot or one already binding
    // is passed over.
    assert_eq!(
        inferred(r#"<button class="text-sm">Go</button>"#),
        [("button".into(), "label".into())]
    );
    assert!(inferred(r#"<div><p data-uo-prop="x">a</p><p>b</p></div>"#).is_empty());
    assert_eq!(
        inferred(
            r#"<div><div data-uo-instance="b"><p>no</p></div><div data-uo-slot=""><p>no</p></div><p>yes</p></div>"#
        ),
        [("p".into(), "text".into())]
    );
    // Twelve at most: a thirteenth candidate is not bound.
    let many = format!("<div>{}</div>", "<p>x</p>".repeat(13));
    let got = inferred(&many);
    assert_eq!(got.len(), MAX_INFERRED);
    assert_eq!(got[11].1, "text-12");
}

// ----- CANVAS-COMP-013 step 3: rewriting a main -----

fn rewrite(old_template: &str, html: &str, props: &[Prop]) -> (String, Vec<Issue>) {
    let old = parse(old_template);
    let mut new = parse(html);
    let root = new.roots[0];
    let issues = align_rewrite(&old, &mut new, root, props);
    (new.html(), issues)
}

#[test]
fn canvas_comp_013_rewrite_aligns_keys() {
    let card = def("card", "Card", CARD, &[]);
    // An element inserted before a keyed one: the keyed one keeps its key, the new one takes
    // none (the old element in its place has another tag), the one after takes its old key.
    let (html, _) = rewrite(
        CARD,
        r#"<div class="card"><span>New</span><h2 data-uo-prop="title">Title</h2><p data-uo-part="k3">Body</p></div>"#,
        &card.props,
    );
    assert_eq!(
        html,
        r#"<div class="card" data-uo-part="k1"><span>New</span><h2 data-uo-prop="title">Title</h2><p data-uo-part="k3" data-uo-prop="text">Body</p></div>"#
    );
    // A child that names a key matches the old element with that key, never by place.
    let (html, _) = rewrite(
        CARD,
        r#"<div><p data-uo-part="k3">B</p><p>new</p></div>"#,
        &card.props,
    );
    assert!(
        html.contains(r#"<p data-uo-part="k3" data-uo-prop="text">B</p><p>new</p>"#),
        "{html}"
    );
}

#[test]
fn canvas_comp_013_rewrite_carries_bindings() {
    let card = def("card", "Card", CARD, &[]);
    let (html, issues) = rewrite(
        CARD,
        r#"<div><h2>Heading</h2><p data-uo-prop="">Plain</p></div>"#,
        &card.props,
    );
    assert_eq!(
        html,
        r#"<div data-uo-part="k1"><h2 data-uo-part="k2" data-uo-prop="title">Heading</h2><p data-uo-part="k3">Plain</p></div>"#
    );
    assert_eq!(codes(&issues), ["binding_carried"]);
    // Not when the prop is bound elsewhere now, nor a text binding on an element holding
    // elements, nor a prop no longer declared.
    let (html, issues) = rewrite(
        CARD,
        r#"<div><h2><b>x</b></h2><p data-uo-prop="title">t</p></div>"#,
        &card.props,
    );
    assert!(issues.is_empty());
    assert!(!html.contains("data-uo-prop=\"text\""), "{html}");
    let (_, issues) = rewrite(CARD, "<div><h2>x</h2><p>y</p></div>", &[]);
    assert!(issues.is_empty());
}

// ----- CANVAS-COMP-027: reads -----

#[test]
fn canvas_comp_027_catalog_counts_and_use() {
    let mut state = card_tab();
    state.components.push({
        let mut d = def("old", "Old", BUTTON, &[]);
        d.status = Status::Deleted;
        d
    });
    let (one, _) = expanded(&state, &r#"<uo-use component="Card"></uo-use>"#.repeat(2));
    let (two, _) = expanded(
        &state,
        r#"<uo-use component="Card"></uo-use><uo-use component="Button"></uo-use>"#,
    );
    let counts = [
        instance_counts(&one.source()),
        instance_counts(&two.source()),
    ];
    assert_eq!(counts[0].get("card"), Some(&2));
    let mut r = Renderer::new(&state, &Parser);
    let all = catalog(&mut r, None, None, &counts);
    let names: Vec<&str> = all.iter().map(|e| e.name.as_str()).collect();
    assert_eq!(names, ["Card", "Button"]);
    assert_eq!(
        all[0].usage,
        Usage {
            instances: 3,
            frames: 2
        }
    );
    assert_eq!(
        all[1].usage,
        Usage {
            instances: 1,
            frames: 1
        }
    );
    assert_eq!(
        all[0].use_,
        r#"<uo-use component="Card" title="Title" text="Body"></uo-use>"#
    );
    assert_eq!(
        all[1].use_,
        r#"<uo-use component="Button" label="Go" tone="primary"></uo-use>"#
    );
    let json = serde_json::to_value(&all[0]).expect("serializes");
    assert!(json.get("use").is_some() && json["usage"]["frames"] == 2);
    assert_eq!(catalog(&mut r, Some("butt"), None, &counts).len(), 1);
    let deleted = catalog(&mut r, None, Some(Status::Deleted), &counts);
    assert_eq!(deleted[0].id, "old");
}

#[test]
fn canvas_comp_027_definition_usages_and_revisions() {
    let mut state = card_tab();
    let panel = r#"<section data-uo-part="k1"><h3 data-uo-part="k2" data-uo-if="tone=ghost" data-uo-prop="title">H</h3><div data-uo-part="k3" data-uo-slot="body"></div></section>"#;
    state
        .components
        .push(def("panel", "Panel", panel, &[tone()]));
    let mut r = Renderer::new(&state, &Parser);
    let read = component_read(&mut r, state.get("panel").expect("panel"));
    assert_eq!(read.parts.len(), 3);
    assert_eq!(read.parts[1].bindings, ["title"]);
    assert_eq!(read.parts[1].condition.as_deref(), Some("tone=ghost"));
    assert_eq!(read.parts[2].slot.as_deref(), Some("body"));
    let json = serde_json::to_value(&read).expect("serializes");
    assert_eq!(json["id"], "panel");
    assert!(json["parts"].is_array());
    // Usages.
    let (mut tree, _) = expanded(
        &state,
        r#"<uo-use component="Card" title="A"></uo-use><uo-use component="Panel"><uo-use component="Button"></uo-use></uo-use>"#,
    );
    let h2 = tree.find(attr::PART, "k2");
    tree.set_attribute(&h2, "style", Some("color: red"));
    let card = tree.find(attr::INSTANCE, "card");
    rerender(&mut tree, &mut Renderer::new(&state, &Parser), &card);
    let all = usages(&tree, &state, "f1", "p1", None);
    let summary: Vec<(&str, bool)> = all
        .iter()
        .map(|u| (u.component.as_str(), u.nested))
        .collect();
    assert_eq!(
        summary,
        [("card", false), ("panel", false), ("button", true)]
    );
    assert_eq!(all[0].overridden_parts, ["k2"]);
    assert_eq!(all[0].props["title"], "A");
    assert_eq!(usages(&tree, &state, "f1", "p1", Some("button")).len(), 1);
    // Revisions, newest first.
    set_template(&mut state, "card", &CARD.replace("Body", "B2"));
    set_template(&mut state, "card", &CARD.replace("Body", "B3"));
    let card = state.get("card").expect("card");
    let list = card.revision_list(false);
    assert_eq!(list.iter().map(|r| r.rev).collect::<Vec<_>>(), [2, 1]);
    assert!(list[0].template.is_none());
    assert!(
        card.revision_list(true)[0]
            .template
            .as_deref()
            .is_some_and(|t| t.contains("B2"))
    );
}

#[test]
fn canvas_comp_027_preview_cells_and_document() {
    let state = card_tab();
    let button = state.get("button").expect("button");
    let cells = preview_cells(
        button,
        &BTreeMap::from([(
            "tone".to_owned(),
            PreviewValue::Many(vec!["primary".into(), "ghost".into()]),
        )]),
    )
    .expect("cells");
    assert_eq!(cells.len(), 2);
    let mut r = Renderer::new(&state, &Parser);
    let doc = preview_document(&mut r, button, &cells, "<style data-uo-tokens></style>");
    assert_eq!(doc.matches("data-uo-cell=").count(), 2);
    assert!(doc.contains("data-tone=\"ghost\"") && doc.contains("uo:preview-size"));
    assert!(doc.contains("width:720px") && doc.contains("min-height:170px"));
    assert_eq!(
        preview_cells(button, &BTreeMap::new()).expect("one").len(),
        1
    );
    let refused = preview_cells(
        button,
        &BTreeMap::from([("tone".to_owned(), PreviewValue::One("pink".into()))]),
    );
    assert_eq!(refused.unwrap_err().code(), "invalid_value");
    let many: Vec<String> = (0..13).map(|n| n.to_string()).collect();
    let refused = preview_cells(
        button,
        &BTreeMap::from([("label".to_owned(), PreviewValue::Many(many))]),
    );
    assert_eq!(refused.unwrap_err().code(), "too_large");
}

#[test]
fn canvas_comp_027_candidates() {
    let card = r#"<div class="pricing-card p-4"><h3>Basic</h3><p>$9</p><button>Buy</button></div>"#;
    let one = page(&format!("<main>{card}<p>alone</p></main>"));
    let two = page(&format!(
        "<section>{}</section>",
        card.replace("Basic", "Pro")
    ));
    let body = |t: &Tree| {
        let html = t.children(None);
        let TreeChild::Element(html) = &html[0] else {
            panic!()
        };
        let TreeChild::Element(b) = &t.children(Some(html))[1] else {
            panic!()
        };
        read_fragment(t, b)
    };
    let (f1, f2) = (body(&one), body(&two));
    let found = candidates(
        &[("f1".into(), &f1), ("f2".into(), &f2)],
        CandidateOptions::default(),
    );
    assert_eq!(found.len(), 1, "{found:?}");
    let c = &found[0];
    assert_eq!((c.occurrences, c.frames, c.elements_each), (2, 2, 4));
    assert_eq!(c.suggested_name, "Pricing Card");
    assert_eq!(c.sample_text, "Basic $9 Buy");
    assert_eq!(c.shape, "div.p-4.pricing-card(h3,p,button)");
    assert_eq!(c.example.frame, "f1");
    assert_eq!(
        c.example.element,
        one.find_all("class", "pricing-card p-4")[0]
    );
    // Fewer frames than asked, and a limit.
    let opts = CandidateOptions {
        min_frames: 3,
        ..CandidateOptions::default()
    };
    assert!(candidates(&[("f1".into(), &f1), ("f2".into(), &f2)], opts).is_empty());
    let opts = CandidateOptions {
        limit: 0,
        ..CandidateOptions::default()
    };
    assert!(candidates(&[("f1".into(), &f1)], opts).is_empty());
    let opts: CandidateOptions =
        serde_json::from_value(serde_json::json!({ "minOccurrences": 1 })).expect("reads");
    assert_eq!(opts.limit, 12);
}

// ----- Review fixes: write checks (CANVAS-COMP-010, -029, -001, -002, -025, -014) -----

#[test]
fn canvas_comp_010_uses_closed_before_the_parse() {
    // Self-closing is complete.
    let closed = close_uses(r#"<div><uo-use component="button" label="Go" /><p>after</p></div>"#);
    assert_eq!(
        closed.html,
        r#"<div><uo-use component="button" label="Go" ></uo-use><p>after</p></div>"#
    );
    assert!(closed.issues.is_empty());
    // Never closed: taken as empty, reported; a closed one inside it pairs with its end tag.
    let closed =
        close_uses(r#"<uo-use component="card"><uo-use component="button">x</uo-use><p>é</p>"#);
    assert_eq!(
        closed.html,
        r#"<uo-use component="card"></uo-use><uo-use component="button">x</uo-use><p>é</p>"#
    );
    assert_eq!(closed.issues.len(), 1);
    assert_eq!(closed.issues[0].code, "unclosed_use");
    assert!(closed.issues[0].message.contains("card"));
    // As text, it is no tag; markup without uses comes back as it was.
    let text = r#"<p title="<uo-use component=x>">a</p><script>"<uo-use component=y>"</script><!-- <uo-use> -->"#;
    assert_eq!(close_uses(text).html, text);
    assert!(close_uses(text).issues.is_empty());
}

#[test]
fn canvas_comp_029_resolve_on_write() {
    let libraries = [published()];
    let consumer = Components::default();
    // By name, ignoring case, and by id; each adopted once.
    let resolved = resolve_uses(
        &consumer,
        &libraries,
        r#"<uo-use component="CARD"></uo-use><uo-use component="card"></uo-use><div data-uo-instance="button" data-uo-rev="1"></div>"#,
    );
    assert!(resolved.issues.is_empty());
    let adopt: Vec<serde_json::Value> = resolved
        .adopt
        .iter()
        .map(|o| serde_json::to_value(o).unwrap())
        .collect();
    assert_eq!(
        adopt,
        [
            serde_json::json!({"type": "useLibraryComponent", "library": "lib", "component": "card"}),
            serde_json::json!({"type": "useLibraryComponent", "library": "lib", "component": "button"}),
        ]
    );
    // Adopting through apply makes the use known.
    let mut consumer = consumer;
    let tokens = Tokens::default();
    let s = stamp();
    for op in &resolved.adopt {
        apply(&mut consumer, op, &ctx(&tokens, &libraries, &s)).expect("adopts");
    }
    assert!(consumer.get("card").is_some_and(ComponentDef::is_library));
    // A component of this tab wins the name: nothing to adopt.
    let mine = card_tab();
    assert_eq!(
        resolve_uses(&mine, &libraries, r#"<uo-use component="Card"></uo-use>"#),
        Resolved::default()
    );
    // Two libraries publish the name: ambiguous, nothing adopted.
    let mut second = published();
    second.tab = "lib2".into();
    second.name = "Brand".into();
    for snapshot in &mut second.publication.components {
        snapshot.id = format!("{}-2", snapshot.id);
    }
    let both = [published(), second];
    let resolved = resolve_uses(
        &Components::default(),
        &both,
        r#"<uo-use component="Card"></uo-use>"#,
    );
    assert!(resolved.adopt.is_empty());
    assert_eq!(resolved.issues.len(), 1);
    assert_eq!(resolved.issues[0].code, "library_ambiguous");
    assert!(resolved.issues[0].message.contains("Design and Brand"));
    // An id settles it.
    let resolved = resolve_uses(
        &Components::default(),
        &both,
        r#"<uo-use component="card-2"></uo-use>"#,
    );
    assert!(resolved.issues.is_empty());
    assert_eq!(resolved.adopt.len(), 1);
}

#[test]
fn canvas_comp_001_head_tags_checked() {
    let ok = [
        r#"<link rel="stylesheet" href="https://x.test/a.css">"#.to_owned(),
        r#"<script src="https://cdn.tailwindcss.com"></script>"#.to_owned(),
        r#"<LINK REL="preload stylesheet" HREF="/b.css" />"#.to_owned(),
    ];
    assert_eq!(check_head(&ok), Ok(()));
    for bad in [
        r"<script>alert(1)</script>",
        r#"<script src="a.js">alert(1)</script>"#,
        r#"<link rel="icon" href="a.png">"#,
        r#"<link rel="stylesheet">"#,
        r#"<link rel="stylesheet" href="a.css"><script src="b.js"></script>"#,
        "text",
        r"<style>p{}</style>",
    ] {
        assert_eq!(
            check_head(&[bad.to_owned()]).map_err(|e| e.code()),
            Err("invalid_value"),
            "{bad}"
        );
    }
    let long = format!(
        r#"<link rel="stylesheet" href="/{}.css">"#,
        "a".repeat(MAX_HEAD_TAG)
    );
    assert_eq!(check_head(&[long]).unwrap_err().code(), "invalid_value");
    let many = vec![ok[0].clone(); MAX_HEAD + 1];
    assert_eq!(check_head(&many).unwrap_err().code(), "invalid_value");
    assert_eq!(check_head(&many[..MAX_HEAD]), Ok(()));
}

#[test]
fn canvas_comp_002_what_a_marked_element_is() {
    let mut state = card_tab();
    let at = |element: &str| MainRef {
        frame: "f".into(),
        element: element.into(),
    };
    // No main: the marked element becomes it.
    assert_eq!(marker_fate(&state, "card", &at("e1")), MarkerFate::Main);
    state.get_mut("card").unwrap().main = Some(at("e1"));
    assert_eq!(marker_fate(&state, "card", &at("e1")), MarkerFate::Main);
    // A copy is an instance; so is a main pasted from elsewhere.
    assert_eq!(marker_fate(&state, "card", &at("e2")), MarkerFate::Instance);
    // Library components are changed on their library tab.
    state.get_mut("button").unwrap().source = Some(Source::Library {
        tab: "lib".into(),
        component: "button".into(),
        version: 1,
    });
    assert_eq!(
        marker_fate(&state, "button", &at("e3")),
        MarkerFate::Instance
    );
    // Unknown or deleted: ordinary markup.
    assert_eq!(marker_fate(&state, "nope", &at("e4")), MarkerFate::Plain);
    state.get_mut("card").unwrap().status = Status::Deleted;
    assert_eq!(marker_fate(&state, "card", &at("e1")), MarkerFate::Plain);
}

#[test]
fn canvas_comp_025_nesting_checked_on_create_and_update() {
    let state = tab(vec![
        def(
            "a",
            "A",
            r#"<div><uo-use component="b"></uo-use></div>"#,
            &[],
        ),
        def("b", "B", "<div></div>", &[]),
    ]);
    // Update: B's main written out holding an instance of A (which holds B).
    let main = r#"<div data-uo-component="b"><div data-uo-instance="a" data-uo-rev="1"><div></div></div></div>"#;
    assert_eq!(
        state.check_nesting("b", main).unwrap_err().code(),
        "nesting"
    );
    // Create: a new component whose main holds an instance of itself; its own marker does not count.
    assert_eq!(
        state
            .check_nesting(
                "new",
                r#"<div data-uo-component="new"><uo-use component="new"></uo-use></div>"#
            )
            .unwrap_err()
            .code(),
        "nesting"
    );
    assert_eq!(
        state.check_nesting(
            "new",
            r#"<div data-uo-component="new"><div data-uo-instance="a"></div></div>"#
        ),
        Ok(())
    );
}

#[test]
fn canvas_comp_014_style_text_escaped_in_any_case() {
    assert_eq!(
        escape_style_text("a{}</StYlE><script>x</script></style"),
        r"a{}<\/StYlE><script>x</script><\/style"
    );
    assert_eq!(escape_style_text("a{content:'<'}"), "a{content:'<'}");
    // The source style a main's frame keeps stays one element whatever rawCss holds.
    let mut d = card_tab();
    d.get_mut("card").unwrap().raw_css = ".card{}</STYLE><p id=x>escaped".into();
    let style = source_style(d.get("card").unwrap());
    assert!(
        !style.to_ascii_lowercase().contains("</style><p"),
        "{style}"
    );
    assert_eq!(style.to_ascii_lowercase().matches("</style").count(), 1);
    // The detached copy and the component blocks too.
    d.get_mut("card").unwrap().css = ".a{}</sTyLe><b>".into();
    let blocks = component_blocks(&d, &["card".to_owned()]);
    assert_eq!(
        blocks.to_ascii_lowercase().matches("</style").count(),
        1,
        "{blocks}"
    );
}

#[test]
fn canvas_comp_013_imported_templates_are_keyed() {
    assert_eq!(
        key_template(
            r#"<div class="a"><b data-uo-part="k4">x</b><img src="i.png"/><uo-use component="b"></uo-use></div>"#
        ),
        r#"<div class="a" data-uo-part="k5"><b data-uo-part="k4">x</b><img src="i.png" data-uo-part="k6"/><uo-use component="b" data-uo-part="k7"></uo-use></div>"#
    );
    // Keyed already: unchanged. Text that looks like a tag is not keyed.
    let keyed = r#"<p data-uo-part="k1" title="<i>">a &lt;b&gt;</p>"#;
    assert_eq!(key_template(keyed), keyed);
    // Used from a library: the linked definition's template is keyed.
    let mut library = published();
    library.publication.components[0].template = "<span class=\"btn\"><b>Go</b></span>".into();
    let mut tab = Components::default();
    let tokens = Tokens::default();
    let s = stamp();
    let id = library.publication.components[0].id.clone();
    apply(
        &mut tab,
        &op(
            serde_json::json!({ "type": "useLibraryComponent", "library": "lib", "component": id }),
        ),
        &ctx(&tokens, std::slice::from_ref(&library), &s),
    )
    .expect("adopts");
    let def = tab.get(&id).unwrap();
    assert_eq!(
        def.template,
        r#"<span class="btn" data-uo-part="k1"><b data-uo-part="k2">Go</b></span>"#
    );
    assert_eq!(def.next_part, 3);
}
