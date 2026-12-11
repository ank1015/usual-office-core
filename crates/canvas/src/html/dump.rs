//! A text dump of a tree in the html5lib test format, attributes in source order. The parity
//! tests compare it with the same dump of Chromium's DOM (spec/acceptance/fixtures/canvas-parse).

use std::fmt::Write;

use super::tree::{DOCUMENT, Namespace, NodeData, Tree};

/// The tree under the document, one node per line, adjacent text nodes joined.
pub fn dump(tree: &Tree) -> String {
    let mut out = String::new();
    let mut stack: Vec<(u32, usize, bool)> = tree
        .node(DOCUMENT)
        .children
        .iter()
        .rev()
        .map(|&c| (c, 0, false))
        .collect();
    let mut pending_text: Option<(String, usize)> = None;
    let flush = |out: &mut String, pending: &mut Option<(String, usize)>| {
        if let Some((text, depth)) = pending.take() {
            let _ = writeln!(out, "| {}\"{}\"", "  ".repeat(depth), text);
        }
    };
    while let Some((n, depth, content_line)) = stack.pop() {
        if content_line {
            flush(&mut out, &mut pending_text);
            let _ = writeln!(out, "| {}content", "  ".repeat(depth));
            continue;
        }
        let indent = "  ".repeat(depth);
        match &tree.node(n).data {
            NodeData::Text(ti) => {
                let text = &tree.texts[*ti as usize].text;
                match &mut pending_text {
                    Some((t, d)) if *d == depth => t.push_str(text),
                    _ => {
                        flush(&mut out, &mut pending_text);
                        pending_text = Some((text.clone(), depth));
                    }
                }
                continue;
            }
            _ => flush(&mut out, &mut pending_text),
        }
        match &tree.node(n).data {
            NodeData::Doctype(d) => {
                if d.public_id.is_empty() && d.system_id.is_empty() {
                    let _ = writeln!(out, "| {indent}<!DOCTYPE {}>", d.name);
                } else {
                    let _ = writeln!(
                        out,
                        "| {indent}<!DOCTYPE {} \"{}\" \"{}\">",
                        d.name, d.public_id, d.system_id
                    );
                }
            }
            NodeData::Comment(c) => {
                let _ = writeln!(out, "| {indent}<!-- {} -->", c.text);
            }
            NodeData::Element(ei) => {
                let e = &tree.elements[*ei as usize];
                let prefix = match e.ns {
                    Namespace::Html => "",
                    Namespace::Svg => "svg ",
                    Namespace::Mathml => "math ",
                };
                let _ = writeln!(out, "| {indent}<{prefix}{}>", e.name);
                for a in tree.el_attrs(e) {
                    let _ = writeln!(out, "| {indent}  {}=\"{}\"", a.name, a.value);
                }
                let children = &tree.node(n).children;
                if e.ns == Namespace::Html && e.name == "template" {
                    for &c in children.iter().rev() {
                        stack.push((c, depth + 2, false));
                    }
                    stack.push((n, depth + 1, true));
                } else {
                    for &c in children.iter().rev() {
                        stack.push((c, depth + 1, false));
                    }
                }
            }
            NodeData::Text(_) | NodeData::Document => {}
        }
    }
    flush(&mut out, &mut pending_text);
    out
}
