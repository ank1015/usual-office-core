//! Markup the component engine builds and reads: a small arena of nodes, its serializer, and
//! the string-level helpers templates need. Every walk uses an explicit stack.

use std::collections::BTreeMap;

/// A node's content.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum NodeData {
    /// An element: its local name and its attributes in order (values decoded).
    Element {
        tag: String,
        attrs: Vec<(String, String)>,
    },
    /// Decoded text.
    Text(String),
    Comment(String),
}

/// One node of a [`Fragment`]: its content and its children's indexes.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Node {
    pub data: NodeData,
    pub children: Vec<usize>,
}

/// A list of top-level nodes and everything below them, kept flat so that no input can
/// overflow the call stack. A `template` element's contents are its children.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Fragment {
    pub nodes: Vec<Node>,
    pub roots: Vec<usize>,
}

impl Fragment {
    /// Adds a node with no parent (not a root either), returning its index.
    pub fn add(&mut self, data: NodeData) -> usize {
        self.nodes.push(Node {
            data,
            children: Vec::new(),
        });
        self.nodes.len() - 1
    }

    /// Adds a node as the last child of `parent`, or as a root when `parent` is `None`.
    pub fn push(&mut self, parent: Option<usize>, data: NodeData) -> usize {
        let id = self.add(data);
        match parent {
            Some(parent) => self.nodes[parent].children.push(id),
            None => self.roots.push(id),
        }
        id
    }

    /// Adds an element.
    pub fn element(
        &mut self,
        parent: Option<usize>,
        tag: &str,
        attrs: Vec<(String, String)>,
    ) -> usize {
        self.push(
            parent,
            NodeData::Element {
                tag: tag.to_owned(),
                attrs,
            },
        )
    }

    /// Adds text.
    pub fn text(&mut self, parent: Option<usize>, text: &str) -> usize {
        self.push(parent, NodeData::Text(text.to_owned()))
    }

    /// The element's tag, or `None` for text and comments.
    pub fn tag(&self, id: usize) -> Option<&str> {
        match &self.nodes[id].data {
            NodeData::Element { tag, .. } => Some(tag),
            _ => None,
        }
    }

    /// The element's attributes (empty for text and comments).
    pub fn attrs(&self, id: usize) -> &[(String, String)] {
        match &self.nodes[id].data {
            NodeData::Element { attrs, .. } => attrs,
            _ => &[],
        }
    }

    /// An attribute's value.
    pub fn attr(&self, id: usize, name: &str) -> Option<&str> {
        self.attrs(id)
            .iter()
            .find(|(n, _)| n == name)
            .map(|(_, v)| v.as_str())
    }

    /// Sets an attribute (appended when new), or removes it with `None`.
    pub fn set_attr(&mut self, id: usize, name: &str, value: Option<&str>) {
        if let NodeData::Element { attrs, .. } = &mut self.nodes[id].data {
            let at = attrs.iter().position(|(n, _)| n == name);
            match (at, value) {
                (Some(at), Some(value)) => value.clone_into(&mut attrs[at].1),
                (Some(at), None) => {
                    attrs.remove(at);
                }
                (None, Some(value)) => attrs.push((name.to_owned(), value.to_owned())),
                (None, None) => {}
            }
        }
    }

    /// Renames an element.
    pub fn set_tag(&mut self, id: usize, new: &str) {
        if let NodeData::Element { tag, .. } = &mut self.nodes[id].data {
            new.clone_into(tag);
        }
    }

    /// Is the node an element?
    pub fn is_element(&self, id: usize) -> bool {
        matches!(self.nodes[id].data, NodeData::Element { .. })
    }

    /// The node's element children.
    pub fn element_children(&self, id: usize) -> Vec<usize> {
        self.nodes[id]
            .children
            .iter()
            .copied()
            .filter(|&c| self.is_element(c))
            .collect()
    }

    /// The top-level elements.
    pub fn root_elements(&self) -> Vec<usize> {
        self.roots
            .iter()
            .copied()
            .filter(|&c| self.is_element(c))
            .collect()
    }

    /// The node's direct text, runs of white space collapsed, trimmed.
    pub fn direct_text(&self, id: usize) -> String {
        let mut text = String::new();
        for &child in &self.nodes[id].children {
            if let NodeData::Text(t) = &self.nodes[child].data {
                text.push_str(t);
            }
        }
        collapse(&text)
    }

    /// Replaces the node's children with one text node.
    pub fn set_text(&mut self, id: usize, text: &str) {
        let node = self.add(NodeData::Text(text.to_owned()));
        self.nodes[id].children = vec![node];
    }

    /// Copies `source`'s node `id` and everything below it into this fragment under `parent`,
    /// returning the copy's index.
    pub fn copy_from(&mut self, source: &Fragment, id: usize, parent: Option<usize>) -> usize {
        let top = self.push(parent, source.nodes[id].data.clone());
        let mut stack = vec![(id, top)];
        while let Some((from, to)) = stack.pop() {
            for &child in &source.nodes[from].children {
                let copy = self.push(Some(to), source.nodes[child].data.clone());
                stack.push((child, copy));
            }
        }
        top
    }

    /// Every element at or below `id`, in tree order.
    pub fn descendants(&self, id: usize) -> Vec<usize> {
        let mut out = Vec::new();
        let mut stack = vec![id];
        while let Some(at) = stack.pop() {
            if self.is_element(at) {
                out.push(at);
            }
            stack.extend(self.nodes[at].children.iter().rev().copied());
        }
        out
    }

    /// The node's markup.
    pub fn outer_html(&self, id: usize) -> String {
        let mut out = String::new();
        self.write(&mut out, &[id], None);
        out
    }

    /// The markup of the node's children.
    pub fn inner_html(&self, id: usize) -> String {
        let mut out = String::new();
        let raw = self.tag(id).is_some_and(is_raw_text);
        self.write(&mut out, &self.nodes[id].children, raw.then_some(()));
        out
    }

    /// The markup of the whole fragment.
    pub fn html(&self) -> String {
        let mut out = String::new();
        self.write(&mut out, &self.roots, None);
        out
    }

    /// HTML serialization of a list of sibling nodes. `raw` marks the children of a raw-text
    /// element, whose text is written as it is.
    fn write(&self, out: &mut String, nodes: &[usize], raw: Option<()>) {
        self.write_with(out, nodes, raw.is_some(), &mut |_| None, &[]);
    }

    /// The markup of the node's children, where `hook` may write an element's whole markup in
    /// its place, and attributes named in `skip` are left out.
    pub fn inner_html_with(
        &self,
        id: usize,
        hook: &mut dyn FnMut(usize) -> Option<String>,
        skip: &[&str],
    ) -> String {
        let mut out = String::new();
        let raw = self.tag(id).is_some_and(is_raw_text);
        self.write_with(&mut out, &self.nodes[id].children, raw, hook, skip);
        out
    }

    fn write_with(
        &self,
        out: &mut String,
        nodes: &[usize],
        raw: bool,
        hook: &mut dyn FnMut(usize) -> Option<String>,
        skip: &[&str],
    ) {
        enum Step {
            Open(usize, bool),
            Close(usize),
        }
        let mut stack: Vec<Step> = nodes.iter().rev().map(|&n| Step::Open(n, raw)).collect();
        while let Some(step) = stack.pop() {
            match step {
                Step::Close(id) => {
                    if let Some(tag) = self.tag(id) {
                        out.push_str("</");
                        out.push_str(tag);
                        out.push('>');
                    }
                }
                Step::Open(id, raw) => match &self.nodes[id].data {
                    NodeData::Text(text) => {
                        if raw {
                            out.push_str(text);
                        } else {
                            escape_text(out, text);
                        }
                    }
                    NodeData::Comment(text) => {
                        out.push_str("<!--");
                        out.push_str(text);
                        out.push_str("-->");
                    }
                    NodeData::Element { tag, attrs } => {
                        if let Some(markup) = hook(id) {
                            out.push_str(&markup);
                            continue;
                        }
                        out.push('<');
                        out.push_str(tag);
                        for (name, value) in attrs {
                            if skip.contains(&name.as_str()) {
                                continue;
                            }
                            out.push(' ');
                            out.push_str(name);
                            out.push_str("=\"");
                            escape_attr(out, value);
                            out.push('"');
                        }
                        out.push('>');
                        if is_void(tag) {
                            continue;
                        }
                        stack.push(Step::Close(id));
                        let inner_raw = is_raw_text(tag);
                        for &child in self.nodes[id].children.iter().rev() {
                            stack.push(Step::Open(child, inner_raw));
                        }
                    }
                },
            }
        }
    }
}

/// Elements with no end tag.
pub fn is_void(tag: &str) -> bool {
    matches!(
        tag,
        "area"
            | "base"
            | "br"
            | "col"
            | "embed"
            | "hr"
            | "img"
            | "input"
            | "link"
            | "meta"
            | "source"
            | "track"
            | "wbr"
            | "basefont"
            | "bgsound"
            | "frame"
            | "keygen"
            | "param"
    )
}

/// Elements whose text is written without escaping.
pub fn is_raw_text(tag: &str) -> bool {
    matches!(
        tag,
        "style" | "script" | "xmp" | "iframe" | "noembed" | "noframes" | "plaintext"
    )
}

fn escape_text(out: &mut String, text: &str) {
    for ch in text.chars() {
        match ch {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '\u{a0}' => out.push_str("&nbsp;"),
            c => out.push(c),
        }
    }
}

/// An attribute value escaped for a double-quoted attribute.
/// CSS made safe to write as a `<style>` element's text: every `</style` (in any case) becomes
/// `<\/style`, which CSS reads the same and HTML does not read as the end tag.
pub fn escape_style_text(css: &str) -> String {
    let bytes = css.as_bytes();
    let mut out = String::with_capacity(css.len());
    let mut copied = 0;
    let mut at = 0;
    while let Some(found) = css[at..].find("</") {
        let start = at + found;
        let name = bytes.get(start + 2..start + 7);
        if name.is_some_and(|n| n.eq_ignore_ascii_case(b"style")) {
            out.push_str(&css[copied..start]);
            out.push_str("<\\/");
            copied = start + 2;
        }
        at = start + 2;
    }
    out.push_str(&css[copied..]);
    out
}

pub fn escape_attribute(text: &str) -> String {
    let mut out = String::new();
    escape_attr(&mut out, text);
    out
}

fn escape_attr(out: &mut String, text: &str) {
    for ch in text.chars() {
        match ch {
            '&' => out.push_str("&amp;"),
            '"' => out.push_str("&quot;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '\u{a0}' => out.push_str("&nbsp;"),
            c => out.push(c),
        }
    }
}

/// Text with runs of white space made one space, trimmed.
pub fn collapse(text: &str) -> String {
    text.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// `a: b; c: url(x;y)` as an ordered list, leaving `;` inside parentheses and quotes alone.
/// Property names are lowercased, except custom properties.
pub fn parse_style(value: &str) -> Vec<(String, String)> {
    let mut styles: Vec<(String, String)> = Vec::new();
    let mut add = |piece: &str| {
        let Some(colon) = piece.find(':') else { return };
        let name = piece[..colon].trim();
        let body = piece[colon + 1..].trim();
        if name.is_empty() || body.is_empty() {
            return;
        }
        let name = if name.starts_with("--") {
            name.to_owned()
        } else {
            name.to_ascii_lowercase()
        };
        match styles.iter_mut().find(|(n, _)| *n == name) {
            Some(slot) => body.clone_into(&mut slot.1),
            None => styles.push((name, body.to_owned())),
        }
    };
    let mut depth = 0i32;
    let mut quote: Option<char> = None;
    let mut start = 0;
    let mut prev = '\0';
    for (i, ch) in value.char_indices() {
        if let Some(q) = quote {
            if ch == q && prev != '\\' {
                quote = None;
            }
        } else if ch == '"' || ch == '\'' {
            quote = Some(ch);
        } else if ch == '(' {
            depth += 1;
        } else if ch == ')' {
            depth -= 1;
        } else if ch == ';' && depth == 0 {
            add(&value[start..i]);
            start = i + 1;
        }
        prev = ch;
    }
    add(&value[start..]);
    styles
}

/// The style list as an attribute value: `a: b; c: d`.
pub fn serialize_style(styles: &[(String, String)]) -> String {
    styles
        .iter()
        .map(|(n, v)| format!("{n}: {v}"))
        .collect::<Vec<_>>()
        .join("; ")
}

/// Sets one style property in a style list, or removes it with `None`.
pub fn set_style(styles: &mut Vec<(String, String)>, name: &str, value: Option<&str>) {
    let at = styles.iter().position(|(n, _)| n == name);
    match (at, value) {
        (Some(at), Some(v)) => v.clone_into(&mut styles[at].1),
        (Some(at), None) => {
            styles.remove(at);
        }
        (None, Some(v)) => styles.push((name.to_owned(), v.to_owned())),
        (None, None) => {}
    }
}

/// Key-sorted JSON: identical state serializes identically.
///
/// Every type passed here (`BTreeMap`, `InstanceState`, `PartOverride`) stores its keys and
/// struct fields in lexicographical order, so direct serialization is already key-sorted without
/// building a `serde_json::Value`.
pub fn stable_json<T: serde::Serialize>(value: &T) -> String {
    serde_json::to_string(value).unwrap_or_default()
}

/// A JSON object of strings, as an instance's marker holds its props.
pub fn string_map(json: &str) -> BTreeMap<String, String> {
    let Ok(obj) = crate::de::scan_object(json) else {
        return BTreeMap::new();
    };
    let mut out = BTreeMap::new();
    for (k, v) in obj.fields {
        if let Ok(s) = serde_json::from_str::<String>(v.get()) {
            out.insert(k.into_owned(), s);
        }
    }
    out
}

/// The `component` attribute of every `<uo-use>` start tag in markup, in order. Comments, the
/// contents of `script`, `style`, `textarea` and `title`, and attribute values are skipped:
/// `<uo-use` there is text.
pub fn uses_in(markup: &str) -> Vec<String> {
    scan_tags(markup)
        .into_iter()
        .filter(|t| !t.closing && t.name == "uo-use")
        .filter_map(|t| t.attr("component").map(str::to_owned))
        .collect()
}

/// One tag of markup, as [`scan_tags`] reads it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct Tag {
    /// The tag name, lowercase.
    pub name: String,
    /// The attributes of a start tag, names lowercase, values decoded.
    pub attrs: Vec<(String, String)>,
    /// Where its `<` is.
    pub start: usize,
    /// Just after its `>` (or the end of the markup).
    pub end: usize,
    /// An end tag (`</name>`).
    pub closing: bool,
    /// A start tag written `<name … />`.
    pub self_closing: bool,
}

impl Tag {
    pub fn attr(&self, name: &str) -> Option<&str> {
        self.attrs
            .iter()
            .find(|(n, _)| n == name)
            .map(|(_, v)| v.as_str())
    }
}

/// The start and end tags of markup, in order, in one pass. Comments, doctypes and the contents
/// of `script`, `style`, `textarea` and `title` are skipped (their end tag is a tag); a `<` that
/// starts no tag is text.
pub(crate) fn scan_tags(markup: &str) -> Vec<Tag> {
    let bytes = markup.as_bytes();
    let mut out = Vec::new();
    let mut at = 0;
    while let Some(offset) = markup[at..].find('<') {
        let open = at + offset;
        if markup[open..].starts_with("<!--") {
            at = markup[open + 4..]
                .find("-->")
                .map_or(bytes.len(), |e| open + 4 + e + 3);
            continue;
        }
        if markup[open..].starts_with("<!") || markup[open..].starts_with("<?") {
            at = markup[open..]
                .find('>')
                .map_or(bytes.len(), |e| open + e + 1);
            continue;
        }
        let closing = bytes.get(open + 1) == Some(&b'/');
        let name_from = open + 1 + usize::from(closing);
        let name_end = name_from
            + bytes[name_from..]
                .iter()
                .position(|&b| !(b.is_ascii_alphanumeric() || b == b'-'))
                .unwrap_or(bytes.len() - name_from);
        if name_end == name_from || !bytes[name_from].is_ascii_alphabetic() {
            at = open + 1;
            continue;
        }
        let name = markup[name_from..name_end].to_ascii_lowercase();
        if closing {
            let end = markup[name_end..]
                .find('>')
                .map_or(bytes.len(), |e| name_end + e + 1);
            out.push(Tag {
                name,
                attrs: Vec::new(),
                start: open,
                end,
                closing: true,
                self_closing: false,
            });
            at = end;
            continue;
        }
        let (attrs, end) = read_tag_attrs(markup, name_end);
        let self_closing = end >= 2 && bytes.get(end - 1) == Some(&b'>') && bytes[end - 2] == b'/';
        at = end;
        let raw = matches!(name.as_str(), "script" | "style" | "textarea" | "title");
        out.push(Tag {
            name: name.clone(),
            attrs,
            start: open,
            end,
            closing: false,
            self_closing,
        });
        if raw {
            let close = format!("</{name}");
            at = find_ascii_ci(markup, &close, at).unwrap_or(bytes.len());
        }
    }
    out
}

/// The attributes of a start tag from just after its name, and the index after its `>`.
fn read_tag_attrs(markup: &str, from: usize) -> (Vec<(String, String)>, usize) {
    let bytes = markup.as_bytes();
    let mut attrs = Vec::new();
    let mut at = from;
    loop {
        while at < bytes.len() && (bytes[at].is_ascii_whitespace() || bytes[at] == b'/') {
            at += 1;
        }
        if at >= bytes.len() {
            return (attrs, at);
        }
        if bytes[at] == b'>' {
            return (attrs, at + 1);
        }
        let start = at;
        while at < bytes.len()
            && !bytes[at].is_ascii_whitespace()
            && !matches!(bytes[at], b'=' | b'>' | b'/')
        {
            at += 1;
        }
        let name = markup[start..at].to_ascii_lowercase();
        let mut value = String::new();
        let mut look = at;
        while look < bytes.len() && bytes[look].is_ascii_whitespace() {
            look += 1;
        }
        if look < bytes.len() && bytes[look] == b'=' {
            at = look + 1;
            while at < bytes.len() && bytes[at].is_ascii_whitespace() {
                at += 1;
            }
            if at < bytes.len() && (bytes[at] == b'"' || bytes[at] == b'\'') {
                let quote = bytes[at];
                let end = bytes[at + 1..]
                    .iter()
                    .position(|&b| b == quote)
                    .map_or(bytes.len(), |e| at + 1 + e);
                value = decode_entities(&markup[at + 1..end]);
                at = (end + 1).min(bytes.len());
            } else {
                let end = bytes[at..]
                    .iter()
                    .position(|&b| b.is_ascii_whitespace() || b == b'>')
                    .map_or(bytes.len(), |e| at + e);
                value = decode_entities(&markup[at..end]);
                at = end;
            }
        }
        if name.is_empty() {
            at += 1;
        } else {
            attrs.push((name, value));
        }
    }
}

fn find_ascii_ci(haystack: &str, needle: &str, from: usize) -> Option<usize> {
    let hay = haystack.as_bytes();
    let needle = needle.as_bytes();
    (from..hay.len().saturating_sub(needle.len() - 1))
        .find(|&i| hay[i..i + needle.len()].eq_ignore_ascii_case(needle))
}

/// The character references markup most often holds, decoded.
pub fn decode_entities(text: &str) -> String {
    if !text.contains('&') {
        return text.to_owned();
    }
    let mut out = String::new();
    let mut rest = text;
    while let Some(at) = rest.find('&') {
        out.push_str(&rest[..at]);
        rest = &rest[at..];
        let end = rest[1..].find(';').map(|e| e + 1);
        let decoded = end.and_then(|end| {
            let name = &rest[1..end];
            let ch = match name {
                "amp" => Some('&'),
                "lt" => Some('<'),
                "gt" => Some('>'),
                "quot" => Some('"'),
                "apos" => Some('\''),
                "nbsp" => Some('\u{a0}'),
                _ => name.strip_prefix('#').and_then(|num| {
                    let code = match num.strip_prefix(['x', 'X']) {
                        Some(hex) => u32::from_str_radix(hex, 16).ok(),
                        None => num.parse::<u32>().ok(),
                    };
                    code.and_then(char::from_u32)
                }),
            };
            ch.map(|c| (c, end))
        });
        if let Some((c, end)) = decoded {
            out.push(c);
            rest = &rest[end + 1..];
        } else {
            out.push('&');
            rest = &rest[1..];
        }
    }
    out.push_str(rest);
    out
}
