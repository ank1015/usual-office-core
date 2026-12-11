//! The HTML fragment serialization algorithm, for nodes the engine makes and for implied
//! elements (CANVAS-EL-013, -033), and the escapes every write uses. No recursion.

use super::names::{is_raw_text, is_void};
use super::tree::{Namespace, NodeData, NodeId, Tree};

/// How text is written inside a parent (CANVAS-EL-013).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TextMode {
    /// `&`, `<`, `>` and U+00A0 escaped.
    Normal,
    /// `textarea` and `title`: `&` and `<` escaped.
    Rcdata,
    /// Raw-text parents: written as is.
    Raw,
}

/// The text mode of an element's children.
pub fn text_mode(tree: &Tree, parent: NodeId) -> TextMode {
    match tree.element(parent) {
        Some(e) if e.ns == Namespace::Html && is_raw_text(&e.name) => TextMode::Raw,
        Some(e) if e.ns == Namespace::Html && (e.name == "textarea" || e.name == "title") => {
            TextMode::Rcdata
        }
        _ => TextMode::Normal,
    }
}

/// An attribute value, escaped for double quotes.
pub fn escape_attr(value: &str) -> String {
    let mut out = String::with_capacity(value.len());
    for c in value.chars() {
        match c {
            '&' => out.push_str("&amp;"),
            '"' => out.push_str("&quot;"),
            '\u{a0}' => out.push_str("&nbsp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            c => out.push(c),
        }
    }
    out
}

/// Text, escaped for its parent.
pub fn escape_text(text: &str, mode: TextMode) -> String {
    if mode == TextMode::Raw {
        return text.to_string();
    }
    let mut out = String::with_capacity(text.len());
    for c in text.chars() {
        match c {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' if mode == TextMode::Normal => out.push_str("&gt;"),
            '\u{a0}' if mode == TextMode::Normal => out.push_str("&nbsp;"),
            c => out.push(c),
        }
    }
    out
}

/// A start tag for an element made by the engine: `<name a="v">`.
pub fn start_tag(name: &str, attrs: &[(String, String)]) -> String {
    let mut out = format!("<{name}");
    for (n, v) in attrs {
        out.push(' ');
        out.push_str(n);
        out.push_str("=\"");
        out.push_str(&escape_attr(v));
        out.push('"');
    }
    out.push('>');
    out
}

/// Does an element of this namespace and name get no end tag?
pub fn is_void_element(ns: Namespace, name: &str) -> bool {
    ns == Namespace::Html && is_void(name)
}

/// The node and its descendants, serialized.
pub fn outer_html(tree: &Tree, node: NodeId) -> String {
    outer_html_ids(tree, node, false)
}

/// The node and its descendants, serialized, with ` data-uo-id` on each element that has a
/// start tag in the source when `ids` is set (the agent and render forms of an implied element).
pub fn outer_html_ids(tree: &Tree, node: NodeId, ids: bool) -> String {
    let mut out = String::new();
    write_nodes(tree, &[node], parent_mode(tree, node), ids, &mut out);
    out
}

/// The node's children, serialized.
pub fn inner_html(tree: &Tree, node: NodeId) -> String {
    let mut out = String::new();
    let children = tree.node(node).children.clone();
    if needs_leading_newline(tree, node) {
        out.push('\n');
    }
    write_nodes(tree, &children, text_mode(tree, node), false, &mut out);
    out
}

fn parent_mode(tree: &Tree, node: NodeId) -> TextMode {
    tree.node(node)
        .parent
        .map_or(TextMode::Normal, |p| text_mode(tree, p))
}

/// `pre`, `textarea` and `listing` drop one newline right after their start tag, so a first
/// text child starting with one needs another to come back the same.
fn needs_leading_newline(tree: &Tree, node: NodeId) -> bool {
    let Some(e) = tree.element(node) else {
        return false;
    };
    if e.ns != Namespace::Html || !matches!(e.name.as_str(), "pre" | "textarea" | "listing") {
        return false;
    }
    tree.node(node)
        .children
        .first()
        .is_some_and(|&c| tree.text(c).is_some_and(|td| td.text.starts_with('\n')))
}

enum Step {
    Open(NodeId, TextMode),
    Close(NodeId),
}

fn write_nodes(tree: &Tree, nodes: &[NodeId], mode: TextMode, ids: bool, out: &mut String) {
    let mut stack: Vec<Step> = nodes.iter().rev().map(|&n| Step::Open(n, mode)).collect();
    while let Some(step) = stack.pop() {
        match step {
            Step::Close(n) => {
                let e = tree.el(n);
                out.push_str("</");
                out.push_str(&e.name);
                out.push('>');
            }
            Step::Open(n, mode) => match &tree.node(n).data {
                NodeData::Element(ei) => {
                    let e = &tree.elements[*ei as usize];
                    out.push('<');
                    out.push_str(&e.name);
                    for a in tree.el_attrs(e) {
                        out.push(' ');
                        out.push_str(&a.name);
                        out.push_str("=\"");
                        out.push_str(&escape_attr(&a.value));
                        out.push('"');
                    }
                    if ids && e.start.is_some() && e.id != 0 {
                        out.push_str(" data-uo-id=\"e");
                        out.push_str(&e.id.to_string());
                        out.push('"');
                    }
                    out.push('>');
                    if is_void_element(e.ns, &e.name) {
                        continue;
                    }
                    if needs_leading_newline(tree, n) {
                        out.push('\n');
                    }
                    stack.push(Step::Close(n));
                    let child_mode = text_mode(tree, n);
                    for &c in tree.node(n).children.iter().rev() {
                        stack.push(Step::Open(c, child_mode));
                    }
                }
                NodeData::Text(ti) => {
                    out.push_str(&escape_text(&tree.texts[*ti as usize].text, mode));
                }
                NodeData::Comment(c) => {
                    out.push_str("<!--");
                    out.push_str(&c.text);
                    out.push_str("-->");
                }
                NodeData::Doctype(d) => {
                    out.push_str("<!DOCTYPE ");
                    out.push_str(&d.name);
                    out.push('>');
                }
                NodeData::Document => {
                    for &c in tree.node(n).children.iter().rev() {
                        stack.push(Step::Open(c, TextMode::Normal));
                    }
                }
            },
        }
    }
}

#[cfg(test)]
mod tests {
    use super::super::builder::parse_document;
    use super::*;

    #[test]
    fn canvas_el_013_serializer_escapes_and_voids() {
        let src = "<p title='a\"b'>x &lt; y<br>z</p><svg viewBox='0 0 1 1'><foreignObject/></svg>";
        let tree = parse_document(src);
        let body = tree.root_child("body").unwrap();
        assert_eq!(
            inner_html(&tree, body),
            "<p title=\"a&quot;b\">x &lt; y<br>z</p><svg viewBox=\"0 0 1 1\"><foreignObject></foreignObject></svg>"
        );
        assert_eq!(escape_attr("a<b&\u{a0}"), "a&lt;b&amp;&nbsp;");
        assert_eq!(escape_text("a<b>&", TextMode::Rcdata), "a&lt;b>&amp;");
        assert_eq!(escape_text("a<b>&", TextMode::Raw), "a<b>&");
    }

    #[test]
    fn canvas_el_013_serializer_keeps_pre_newline() {
        let tree = parse_document("<pre>\n\nx</pre><style>a>b{}</style>");
        let html = outer_html(&tree, tree.root().unwrap());
        assert_eq!(
            html,
            "<html><head></head><body><pre>\n\nx</pre><style>a>b{}</style></body></html>"
        );
    }
}
