//! Reads of a frame's elements (CANVAS-EL-028, -032, -033) and of its HTML for agents: bounded
//! reads (CANVAS-AGENT-009), the outline (CANVAS-AGENT-011) and search (CANVAS-AGENT-012).
//! Offsets into HTML text are UTF-16 code units.

use std::fmt::Write;
use std::ops::Range;

use serde::{Deserialize, Serialize};

use super::doc::FrameDoc;
use super::error::{HtmlError, limits};
use super::forms::FormContext;
use super::ops::Form;
use super::tokenizer::char_ref;
use super::tree::{Namespace, NodeData, NodeId, Tree};

/// One element of `elementTree` (CANVAS-EL-032).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
#[serde(rename_all = "camelCase")]
#[allow(clippy::struct_excessive_bools)]
pub struct TreeEntry {
    pub id: String,
    pub tag: String,
    pub namespace: Namespace,
    pub parent: Option<String>,
    pub depth: usize,
    pub child_count: usize,
    pub implied: bool,
    pub name: Option<String>,
    pub locked: bool,
    pub own_lock: bool,
    pub hidden: bool,
    pub hidden_by_ancestor: bool,
    pub drawing: Option<String>,
}

/// A main or an instance on a layer (CANVAS-COMP-035).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
pub struct LayerComponent {
    /// `main` or `instance`.
    pub role: String,
    /// The component id.
    pub id: String,
}

/// One layer of `layers` (CANVAS-EDIT-041).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
#[serde(rename_all = "camelCase")]
#[allow(clippy::struct_excessive_bools)]
pub struct LayerEntry {
    pub id: String,
    pub tag: String,
    pub label: String,
    /// The first class as `.x`, else the `#id`.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub detail: Option<String>,
    /// `svg`, `image`, `text`, `ellipse`, `group`, `frame`, `autoLayout` (a row),
    /// `autoLayoutColumn` or `box`.
    pub kind: String,
    pub hidden: bool,
    pub hidden_by_ancestor: bool,
    pub locked: bool,
    pub own_lock: bool,
    /// Whether the label is a `data-uo-name`.
    pub named: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub component: Option<LayerComponent>,
    pub children: Vec<LayerEntry>,
}

/// The value of one property in an inline `style`, lower case: the last that is set.
fn inline_value(style: &str, property: &str) -> Option<String> {
    style
        .split(';')
        .filter_map(|decl| decl.split_once(':'))
        .filter(|(p, _)| p.trim().eq_ignore_ascii_case(property))
        .map(|(_, v)| {
            v.trim()
                .trim_end_matches("!important")
                .trim()
                .to_ascii_lowercase()
        })
        .next_back()
}

/// A box layer's kind (CANVAS-EDIT-041): an auto layout (inline `display: flex`), an ellipse or
/// a group the editor drew, a frame or group the editor wrapped, else a box.
fn shape_kind(drawing: Option<&str>, name: Option<&str>, style: Option<&str>) -> &'static str {
    let display = style.and_then(|s| inline_value(s, "display"));
    if matches!(display.as_deref(), Some("flex" | "inline-flex")) {
        let direction = style.and_then(|s| inline_value(s, "flex-direction"));
        return if direction.is_some_and(|d| d.starts_with("column")) {
            "autoLayoutColumn"
        } else {
            "autoLayout"
        };
    }
    // spec: Frame Selection of absolute layers makes a canvas group (`data-uo-drawing="group"`)
    // named "Frame"; the name Option+Cmd+G gives decides, so it reads as the frame it made.
    match (drawing, name) {
        (Some("ellipse"), _) => "ellipse",
        (None | Some("group"), Some("Frame")) => "frame",
        (Some("group"), _) | (None, Some("Group")) => "group",
        _ => "box",
    }
}

/// Elements the layers panel leaves out (CANVAS-EDIT-041).
const NOT_LAYERS: [&str; 9] = [
    "script", "style", "link", "meta", "title", "noscript", "template", "br", "wbr",
];

/// A layer's text label: whitespace collapsed, at most 60 characters (57 and "…").
pub(crate) fn layer_text(text: &str) -> String {
    let collapsed = text.split_whitespace().collect::<Vec<_>>().join(" ");
    if collapsed.chars().count() <= 60 {
        return collapsed;
    }
    let mut cut: String = collapsed.chars().take(57).collect();
    cut.push('…');
    cut
}

/// An attribute as `element` reads it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
pub struct AttributeEntry {
    pub name: String,
    pub value: String,
}

/// `element` (CANVAS-EL-033).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(test, derive(Deserialize))]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
#[serde(rename_all = "camelCase")]
pub struct ElementEntry {
    #[serde(flatten)]
    pub entry: TreeEntry,
    pub attributes: Vec<AttributeEntry>,
    pub children: Vec<String>,
    pub index: usize,
    pub previous: Option<String>,
    pub next: Option<String>,
}

/// One child node (`childNodes`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(test, derive(Deserialize))]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum ChildNode {
    Element { id: String },
    Text { text: String },
    Comment { text: String },
}

/// One ancestor (`ancestors`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
pub struct Ancestor {
    pub id: String,
    pub tag: String,
    pub name: Option<String>,
}

/// `hyperlink` (CANVAS-EL-028).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
pub struct Hyperlink {
    pub element: Option<String>,
    pub href: Option<String>,
    pub target: Option<String>,
}

/// Options of `readHtml` (CANVAS-AGENT-009); `revision` is the caller's.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
#[serde(rename_all = "camelCase")]
pub struct ReadHtmlOptions {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub element: Option<String>,
    #[serde(default)]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub inner: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub form: Option<Form>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub offset: Option<i64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub limit: Option<i64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub query: Option<String>,
    #[serde(default)]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub case_sensitive: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub max_matches: Option<i64>,
}

/// One match of a bounded read with a query.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
pub struct ReadMatch {
    pub offset: usize,
    pub length: usize,
    pub start: usize,
    pub end: usize,
    pub text: String,
}

/// `readHtml`'s result, without the caller's `revision`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(test, derive(Deserialize))]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
#[serde(untagged)]
pub enum ReadHtml {
    Slice {
        form: Form,
        length: usize,
        offset: usize,
        end: usize,
        next: Option<usize>,
        text: String,
    },
    Matches {
        form: Form,
        length: usize,
        total: usize,
        matches: Vec<ReadMatch>,
    },
}

/// Options of `outline` (CANVAS-AGENT-011).
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
#[serde(rename_all = "camelCase")]
pub struct OutlineOptions {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub root: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub depth: Option<i64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub max_nodes: Option<i64>,
}

/// `outline`'s result, without the caller's `revision`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
pub struct Outline {
    pub text: String,
    pub nodes: usize,
    pub total: usize,
    pub truncated: bool,
}

/// Where a search match is.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
pub struct SearchHit {
    pub element: Option<String>,
    pub offset: usize,
    pub length: usize,
    /// `markup`, `text` or `attr:<name>`.
    #[serde(rename = "where")]
    pub place: String,
}

/// Search's `in`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
#[serde(rename_all = "camelCase")]
pub enum SearchIn {
    #[default]
    Html,
    Text,
}

/// `v` when it is 1–`max`.
pub(crate) fn bounded(v: i64, max: usize) -> Option<usize> {
    usize::try_from(v).ok().filter(|u| (1..=max).contains(u))
}

const OUTLINE_ATTRS: [&str; 16] = [
    "id",
    "class",
    "role",
    "name",
    "type",
    "href",
    "src",
    "alt",
    "placeholder",
    "aria-label",
    "title",
    "data-uo-prop",
    "data-uo-if",
    "data-uo-slot",
    "data-uo-on",
    "data-uo-action",
];

fn is_ws(c: char) -> bool {
    matches!(c, ' ' | '\t' | '\n' | '\r' | '\x0c')
}

fn collapse(s: &str) -> String {
    s.split(is_ws)
        .filter(|w| !w.is_empty())
        .collect::<Vec<_>>()
        .join(" ")
}

fn cut(s: &str, max: usize) -> String {
    if s.chars().count() <= max {
        s.to_string()
    } else {
        let mut out: String = s.chars().take(max - 3).collect();
        out.push('…');
        out
    }
}

fn high_surrogate(u: u16) -> bool {
    (0xD800..0xDC00).contains(&u)
}

fn fold(u: u16) -> u16 {
    if (u16::from(b'A')..=u16::from(b'Z')).contains(&u) {
        u + 32
    } else {
        u
    }
}

/// Literal, non-overlapping matches of `q` in `t`, left to right, folding ASCII letters unless
/// case-sensitive: their starts.
pub(crate) fn find_all(t: &[u16], q: &[u16], case_sensitive: bool) -> Vec<usize> {
    let mut out = Vec::new();
    if q.is_empty() || q.len() > t.len() {
        return out;
    }
    let eq = |a: u16, b: u16| {
        if case_sensitive {
            a == b
        } else {
            fold(a) == fold(b)
        }
    };
    let mut i = 0;
    while i + q.len() <= t.len() {
        if t[i..i + q.len()].iter().zip(q).all(|(&a, &b)| eq(a, b)) {
            out.push(i);
            i += q.len();
        } else {
            i += 1;
        }
    }
    out
}

/// UTF-16 offsets of sorted byte offsets of `s`.
fn utf16_offsets(s: &str, bytes: &[usize]) -> Vec<usize> {
    let mut out = Vec::with_capacity(bytes.len());
    let (mut b, mut u) = (0usize, 0usize);
    let mut chars = s.chars();
    for &target in bytes {
        while b < target {
            match chars.next() {
                Some(c) => {
                    b += c.len_utf8();
                    u += c.len_utf16();
                }
                None => break,
            }
        }
        out.push(u);
    }
    out
}

struct Flags {
    locked: Vec<bool>,
    hidden: Vec<bool>,
    depth: Vec<usize>,
}

impl FrameDoc {
    fn flags(&self, frame_locked: bool) -> Flags {
        let tree = &self.tree;
        let locked = super::doc::locked_flags(tree, frame_locked);
        let mut hidden = vec![false; tree.nodes.len()];
        let mut depth = vec![0; tree.nodes.len()];
        for n in tree.elements() {
            let own = tree.attr(n, "data-uo-hidden") == Some("true");
            let parent = tree.parent_element(n);
            hidden[n as usize] = own || parent.is_some_and(|p| hidden[p as usize]);
            depth[n as usize] = parent.map_or(0, |p| depth[p as usize] + 1);
        }
        Flags {
            locked,
            hidden,
            depth,
        }
    }

    fn entry(&self, n: NodeId, f: &Flags) -> TreeEntry {
        let (locked, hidden) = (&f.locked, &f.hidden);
        let tree = &self.tree;
        let e = tree.el(n);
        let parent = tree.parent_element(n);
        TreeEntry {
            id: self.id_of(n),
            tag: e.name.clone(),
            namespace: e.ns,
            parent: parent.map(|p| self.id_of(p)),
            depth: f.depth[n as usize],
            child_count: tree.element_children(n).count(),
            implied: e.implied(),
            name: tree.attr(n, "data-uo-name").map(str::to_string),
            locked: locked[n as usize],
            own_lock: tree.attr(n, "data-uo-locked") == Some("true"),
            hidden: tree.attr(n, "data-uo-hidden") == Some("true"),
            hidden_by_ancestor: parent.is_some_and(|p| hidden[p as usize]),
            drawing: tree.attr(n, "data-uo-drawing").map(str::to_string),
        }
    }

    /// `elementTree` (CANVAS-EL-032): elements in tree order from `from` (default the root),
    /// down `depth` levels (default all).
    pub fn element_tree(
        &self,
        from: Option<NodeId>,
        depth: Option<usize>,
        frame_locked: bool,
    ) -> Vec<TreeEntry> {
        let tree = &self.tree;
        let Some(start) = from.or_else(|| tree.root()) else {
            return Vec::new();
        };
        let f = self.flags(frame_locked);
        let base = f.depth[start as usize];
        tree.elements_from(start)
            .filter(|&n| depth.is_none_or(|d| f.depth[n as usize] - base <= d))
            .map(|n| self.entry(n, &f))
            .collect()
    }

    /// `layers` (CANVAS-EDIT-041): the tree of `body`'s element descendants that are layers.
    pub fn layers(&self, frame_locked: bool) -> Vec<LayerEntry> {
        let tree = &self.tree;
        let Some(body) = tree.elements().find(|&n| {
            let e = tree.el(n);
            e.ns == Namespace::Html && e.name == "body"
        }) else {
            return Vec::new();
        };
        let f = self.flags(frame_locked);
        self.layer_children(body, &f)
    }

    fn layer_children(&self, n: NodeId, f: &Flags) -> Vec<LayerEntry> {
        let tree = &self.tree;
        tree.element_children(n)
            .filter(|&c| {
                let e = tree.el(c);
                !(e.ns == Namespace::Html && NOT_LAYERS.contains(&e.name.as_str()))
                    && tree.attr(c, "data-uo-defs").is_none()
            })
            .map(|c| self.layer(c, f))
            .collect()
    }

    fn layer(&self, n: NodeId, f: &Flags) -> LayerEntry {
        let tree = &self.tree;
        let e = tree.el(n);
        let texts: Vec<&str> = tree
            .node(n)
            .children
            .iter()
            .filter_map(|&c| tree.text(c).map(|td| td.text.as_str()))
            .collect();
        let own_text = texts.iter().any(|t| !t.trim().is_empty());
        let has_children = tree.element_children(n).next().is_some();
        let svg = e.ns == Namespace::Svg;
        let name = tree.attr(n, "data-uo-name").filter(|v| !v.is_empty());
        let text_label = || -> Option<String> {
            if has_children {
                return None;
            }
            let all: String = tree
                .descendants(n)
                .filter_map(|c| tree.text(c).map(|td| td.text.as_str()))
                .collect();
            let label = layer_text(&all);
            (!label.is_empty()).then_some(label)
        };
        let label = name
            .map(str::to_string)
            .or_else(text_label)
            .unwrap_or_else(|| e.name.clone());
        let detail = tree
            .attr(n, "class")
            .and_then(|c| c.split_whitespace().next())
            .map(|c| format!(".{c}"))
            .or_else(|| {
                tree.attr(n, "id")
                    .filter(|v| !v.is_empty())
                    .map(|v| format!("#{v}"))
            });
        let kind = if svg {
            "svg"
        } else if e.ns == Namespace::Html
            && matches!(e.name.as_str(), "img" | "picture" | "video" | "canvas")
        {
            "image"
        } else if own_text {
            "text"
        } else {
            shape_kind(tree.attr(n, "data-uo-drawing"), name, tree.attr(n, "style"))
        };
        let component = tree
            .attr(n, "data-uo-component")
            .map(|id| LayerComponent {
                role: "main".to_string(),
                id: id.to_string(),
            })
            .or_else(|| {
                tree.attr(n, "data-uo-instance").map(|id| LayerComponent {
                    role: "instance".to_string(),
                    id: id.to_string(),
                })
            });
        let parent = tree.parent_element(n);
        LayerEntry {
            id: self.id_of(n),
            tag: e.name.clone(),
            label,
            detail,
            kind: kind.to_string(),
            hidden: tree.attr(n, "data-uo-hidden") == Some("true"),
            hidden_by_ancestor: parent.is_some_and(|p| f.hidden[p as usize]),
            locked: f.locked[n as usize],
            own_lock: tree.attr(n, "data-uo-locked") == Some("true"),
            named: name.is_some(),
            component,
            children: if svg {
                Vec::new()
            } else {
                self.layer_children(n, f)
            },
        }
    }

    /// `element` (CANVAS-EL-033). O(depth + siblings), never walks the whole tree.
    pub fn element(&self, n: NodeId, frame_locked: bool) -> ElementEntry {
        let tree = &self.tree;
        let e = tree.el(n);
        let parent = tree.parent_element(n);
        let own_lock = tree.attr(n, "data-uo-locked") == Some("true");
        let hidden = tree.attr(n, "data-uo-hidden") == Some("true");
        let mut depth = 0usize;
        let mut locked = frame_locked || own_lock;
        let mut hidden_by_ancestor = false;
        let mut anc = parent;
        while let Some(a) = anc {
            depth += 1;
            if !locked && tree.attr(a, "data-uo-locked") == Some("true") {
                locked = true;
            }
            if !hidden_by_ancestor && tree.attr(a, "data-uo-hidden") == Some("true") {
                hidden_by_ancestor = true;
            }
            anc = tree.parent_element(a);
        }
        let siblings: Vec<NodeId> = match tree.node(n).parent {
            Some(p) => tree.element_children(p).collect(),
            None => vec![n],
        };
        let index = siblings.iter().position(|&s| s == n).unwrap_or(0);
        let entry = TreeEntry {
            id: self.id_of(n),
            tag: e.name.clone(),
            namespace: e.ns,
            parent: parent.map(|p| self.id_of(p)),
            depth,
            child_count: tree.element_children(n).count(),
            implied: e.implied(),
            name: tree.attr(n, "data-uo-name").map(str::to_string),
            locked,
            own_lock,
            hidden,
            hidden_by_ancestor,
            drawing: tree.attr(n, "data-uo-drawing").map(str::to_string),
        };
        ElementEntry {
            entry,
            attributes: tree
                .el_attrs(e)
                .iter()
                .map(|a| AttributeEntry {
                    name: a.name.clone(),
                    value: a.value.clone(),
                })
                .collect(),
            children: tree.element_children(n).map(|c| self.id_of(c)).collect(),
            index,
            previous: index.checked_sub(1).map(|i| self.id_of(siblings[i])),
            next: siblings.get(index + 1).map(|&s| self.id_of(s)),
        }
    }

    /// `childNodes` (CANVAS-EL-033).
    pub fn child_nodes(&self, n: NodeId) -> Vec<ChildNode> {
        let tree = &self.tree;
        tree.node(n)
            .children
            .iter()
            .filter_map(|&c| match &tree.node(c).data {
                NodeData::Element(_) => Some(ChildNode::Element { id: self.id_of(c) }),
                NodeData::Text(ti) => Some(ChildNode::Text {
                    text: tree.texts[*ti as usize].text.clone(),
                }),
                NodeData::Comment(cm) => Some(ChildNode::Comment {
                    text: cm.text.clone(),
                }),
                _ => None,
            })
            .collect()
    }

    /// `ancestors` (CANVAS-EL-033): from `html` down to the parent.
    pub fn ancestors(&self, n: NodeId) -> Vec<Ancestor> {
        let tree = &self.tree;
        let mut out = Vec::new();
        let mut p = tree.parent_element(n);
        while let Some(x) = p {
            let e = tree.el(x);
            out.push(Ancestor {
                id: self.id_of(x),
                tag: e.name.clone(),
                name: tree.attr(x, "data-uo-name").map(str::to_string),
            });
            p = tree.parent_element(x);
        }
        out.reverse();
        out
    }

    /// `hyperlink` (CANVAS-EL-028).
    pub fn hyperlink(&self, n: NodeId) -> Hyperlink {
        match self.hyperlink_of(n) {
            Some(a) => Hyperlink {
                element: Some(self.id_of(a)),
                href: self.tree.attr(a, "href").map(str::to_string),
                target: self.tree.attr(a, "target").map(str::to_string),
            },
            None => Hyperlink {
                element: None,
                href: None,
                target: None,
            },
        }
    }

    /// `readHtml` (CANVAS-AGENT-009).
    ///
    /// # Errors
    ///
    /// `not_found` for an unknown element, `invalid_value` for options out of range.
    pub fn read_html(
        &self,
        opts: &ReadHtmlOptions,
        ctx: Option<&FormContext>,
    ) -> Result<ReadHtml, HtmlError> {
        let form = opts.form.unwrap_or(Form::Agent);
        let limit = match opts.limit {
            None => limits::READ_LIMIT_DEFAULT,
            Some(l) if bounded(l, limits::READ_LIMIT).is_some() => {
                bounded(l, limits::READ_LIMIT).unwrap_or(1)
            }
            Some(_) => return Err(HtmlError::invalid_value("limit must be 1–30,000")),
        };
        let ctx = ctx.copied().map(|c| FormContext {
            asset_urls: None,
            ..c
        });
        let text = match &opts.element {
            Some(id) => {
                let n = self.node(id)?;
                self.element_html(n, form, opts.inner, ctx.as_ref())?
            }
            None => match form {
                Form::Render => self.render(&ctx.unwrap_or_default()).html,
                _ => self.frame_html(form, true, ctx.as_ref()),
            },
        };
        let units: Vec<u16> = text.encode_utf16().collect();
        let length = units.len();
        let offset = usize::try_from(opts.offset.unwrap_or(0).max(0))
            .unwrap_or(0)
            .min(length);
        let Some(query) = &opts.query else {
            let mut end = length.min(offset + limit);
            // A slice ends on a whole character, and takes at least one.
            if end < length && end > offset && high_surrogate(units[end - 1]) {
                if end - 1 > offset {
                    end -= 1;
                } else {
                    end += 1;
                }
            }
            return Ok(ReadHtml::Slice {
                form,
                length,
                offset,
                end,
                next: (end < length).then_some(end),
                text: String::from_utf16_lossy(&units[offset..end]),
            });
        };
        let qc = query.chars().count();
        if qc == 0 || qc > limits::SEARCH_QUERY_CHARS {
            return Err(HtmlError::invalid_value("query must be 1–1,000 characters"));
        }
        let max = match opts.max_matches {
            None => 5,
            Some(m) if (1..=20).contains(&m) => usize::try_from(m).unwrap_or(5),
            Some(_) => return Err(HtmlError::invalid_value("maxMatches must be 1–20")),
        };
        let q: Vec<u16> = query.encode_utf16().collect();
        let found = find_all(&units, &q, opts.case_sensitive);
        let listed = found.len().min(max);
        let w = limit.checked_div(listed).map_or(1000, |x| x.max(1000));
        let matches = found
            .iter()
            .take(max)
            .map(|&at| {
                let mut start = at.saturating_sub(w / 2);
                let mut end = length.min(start + w);
                if start > 0 && start < length && (0xDC00..0xE000).contains(&units[start]) {
                    start -= 1;
                }
                if end < length && end > 0 && high_surrogate(units[end - 1]) {
                    end += 1;
                }
                ReadMatch {
                    offset: at,
                    length: q.len(),
                    start,
                    end,
                    text: String::from_utf16_lossy(&units[start..end]),
                }
            })
            .collect();
        Ok(ReadHtml::Matches {
            form,
            length,
            total: found.len(),
            matches,
        })
    }

    /// `outline` (CANVAS-AGENT-011).
    ///
    /// # Errors
    ///
    /// `not_found` for an unknown root, `invalid_value` for options out of range.
    #[allow(clippy::too_many_lines)]
    pub fn outline(
        &self,
        opts: &OutlineOptions,
        frame_locked: bool,
        ctx: Option<&FormContext>,
    ) -> Result<Outline, HtmlError> {
        let tree = &self.tree;
        let max_nodes = match opts.max_nodes {
            None => limits::OUTLINE_DEFAULT_NODES,
            Some(m) if bounded(m, limits::OUTLINE_MAX_NODES).is_some() => {
                bounded(m, limits::OUTLINE_MAX_NODES).unwrap_or(1)
            }
            Some(_) => return Err(HtmlError::invalid_value("maxNodes must be 1–2,000")),
        };
        let depth = match opts.depth {
            None => None,
            Some(d) if bounded(d, limits::OUTLINE_MAX_DEPTH).is_some() => {
                bounded(d, limits::OUTLINE_MAX_DEPTH)
            }
            Some(_) => return Err(HtmlError::invalid_value("depth must be 1–64")),
        };
        let root = match &opts.root {
            Some(id) => self.node(id)?,
            None => match tree.root() {
                Some(r) => r,
                None => {
                    return Ok(Outline {
                        text: String::new(),
                        nodes: 0,
                        total: 0,
                        truncated: false,
                    });
                }
            },
        };
        let locked = super::doc::locked_flags(tree, frame_locked);
        let sizes = subtree_sizes(tree);
        let total = sizes[root as usize];
        let mut text = String::new();
        let mut nodes = 0;
        // spec: `… N more elements` counts the elements the walk did not reach; those inside
        // collapsed lines are covered by their line's ` (N elements)`.
        let mut covered = 0;
        let mut truncated = false;
        let hook = ctx.and_then(|c| c.hook);
        let mut stack: Vec<(NodeId, usize)> = vec![(root, 0)];
        while let Some((n, level)) = stack.pop() {
            if nodes == max_nodes {
                truncated = true;
                break;
            }
            nodes += 1;
            let e = tree.el(n);
            let _ = write!(text, "{}{} ", "  ".repeat(level), self.id_of(n));
            let collapsed_use = hook.and_then(|h| h.collapse(self, n, false));
            if let Some(use_tag) = &collapsed_use {
                let tag = use_tag
                    .find('>')
                    .map_or(use_tag.as_str(), |i| &use_tag[..=i]);
                text.push_str(&collapse(tag));
            } else {
                let _ = write!(text, "<{}", e.name);
                for name in OUTLINE_ATTRS {
                    if let Some(v) = tree.attr(n, name) {
                        let v = collapse(v);
                        let v = if v.starts_with("asset:") {
                            v
                        } else {
                            cut(&v, 60)
                        };
                        let _ = write!(text, " {name}=\"{v}\"");
                    }
                }
                text.push('>');
            }
            if tree.attr(n, "data-uo-hidden") == Some("true") {
                text.push_str(" hidden");
            }
            if locked[n as usize] {
                text.push_str(" locked");
            }
            let inside = sizes[n as usize] - 1;
            let collapsed = collapsed_use.is_some()
                || (e.ns == Namespace::Html
                    && matches!(e.name.as_str(), "head" | "script" | "style" | "template"))
                || (e.name == "svg" && e.ns == Namespace::Svg)
                || (e.name == "math" && e.ns == Namespace::Mathml);
            let cut_by_depth = !collapsed && depth.is_some_and(|d| level >= d) && inside > 0;
            if collapsed || cut_by_depth {
                let _ = write!(text, " ({inside} elements)");
            }
            let own: String = tree
                .node(n)
                .children
                .iter()
                .filter_map(|&c| tree.text(c).map(|td| td.text.as_str()))
                .collect::<Vec<_>>()
                .join(" ");
            let own = collapse(&own);
            if !own.is_empty() && collapsed_use.is_none() {
                let _ = write!(text, " \"{}\"", cut(&own, 80).replace('"', "\\\""));
            }
            text.push('\n');
            covered += 1;
            if collapsed || cut_by_depth {
                covered += inside;
                continue;
            }
            for c in tree
                .element_children(n)
                .collect::<Vec<_>>()
                .into_iter()
                .rev()
            {
                stack.push((c, level + 1));
            }
        }
        if truncated {
            let _ = writeln!(text, "… {} more elements", total - covered);
        }
        Ok(Outline {
            text,
            nodes,
            total,
            truncated,
        })
    }

    /// Outer source ranges of every element, by node.
    #[allow(clippy::reversed_empty_ranges)]
    fn element_ranges(&self) -> Vec<Range<usize>> {
        let tree = &self.tree;
        let mut ranges = vec![usize::MAX..0; tree.nodes.len()];
        let order: Vec<NodeId> = tree.descendants(super::tree::DOCUMENT).collect();
        for &n in order.iter().rev() {
            let own = match &tree.node(n).data {
                NodeData::Element(ei) => {
                    let e = &tree.elements[*ei as usize];
                    let mut r = usize::MAX..0;
                    if let Some(t) = e.start {
                        r = t.span.range();
                    }
                    if let Some(end) = e.end() {
                        r = r.start.min(end.start_usize())..r.end.max(end.end_usize());
                    }
                    r
                }
                NodeData::Text(ti) => tree.texts[*ti as usize]
                    .spans
                    .iter()
                    .fold(usize::MAX..0, |r, s| {
                        r.start.min(s.start_usize())..r.end.max(s.end_usize())
                    }),
                NodeData::Comment(c) => c.span.map_or(usize::MAX..0, super::tree::Span::range),
                _ => usize::MAX..0,
            };
            let mut r = own;
            for &c in &tree.node(n).children {
                let cr = &ranges[c as usize];
                r = r.start.min(cr.start)..r.end.max(cr.end);
            }
            ranges[n as usize] = r;
        }
        ranges
    }

    /// The innermost element whose source range holds `o`.
    fn element_at(&self, ranges: &[Range<usize>], o: usize) -> Option<NodeId> {
        let tree = &self.tree;
        let mut cur = tree.root().filter(|&r| ranges[r as usize].contains(&o))?;
        'down: loop {
            // Children usually lie in source order: try the one a binary search finds first.
            let kids = &tree.node(cur).children;
            let i = kids.partition_point(|&c| ranges[c as usize].start <= o);
            if let Some(&c) = i.checked_sub(1).map(|i| &kids[i])
                && tree.is_element(c)
                && ranges[c as usize].contains(&o)
            {
                cur = c;
                continue 'down;
            }
            for c in tree.element_children(cur) {
                if ranges[c as usize].contains(&o) {
                    cur = c;
                    continue 'down;
                }
            }
            return Some(cur);
        }
    }

    /// Search in one frame (CANVAS-AGENT-012), every match in order. The caller joins frames
    /// and applies `maxResults`.
    ///
    /// # Errors
    ///
    /// `invalid_value` for a query of 0 or more than 1,000 characters.
    pub fn search(
        &self,
        query: &str,
        form: Form,
        within: SearchIn,
        case_sensitive: bool,
        ctx: Option<&FormContext>,
    ) -> Result<Vec<SearchHit>, HtmlError> {
        let qc = query.chars().count();
        if qc == 0 || qc > limits::SEARCH_QUERY_CHARS {
            return Err(HtmlError::invalid_value("query must be 1–1,000 characters"));
        }
        let form = if form == Form::Source {
            Form::Source
        } else {
            Form::Agent
        };
        let tree = &self.tree;
        let ascii_query = query.is_ascii();
        let query_lower_bytes: Vec<u8> = if ascii_query && !case_sensitive {
            query.bytes().map(|b| b.to_ascii_lowercase()).collect()
        } else {
            Vec::new()
        };
        let find_ascii_bytes = |hay: &str| -> Vec<usize> {
            let mut out = Vec::new();
            let hb = hay.as_bytes();
            let qlen = query.len();
            if qlen == 0 || qlen > hb.len() {
                return out;
            }
            if case_sensitive {
                let mut from = 0;
                while let Some(pos) = hay[from..].find(query) {
                    let at = from + pos;
                    out.push(at);
                    from = at + qlen;
                }
            } else {
                let mut i = 0;
                let end = hb.len() - qlen;
                let first_lo = query_lower_bytes[0];
                let first_hi = first_lo.to_ascii_uppercase();
                while i <= end {
                    let b = hb[i];
                    if (b == first_lo || b == first_hi)
                        && hb[i..i + qlen].eq_ignore_ascii_case(query.as_bytes())
                    {
                        out.push(i);
                        i += qlen;
                    } else {
                        i += 1;
                    }
                }
            }
            out
        };
        let build_places = |shown_only: bool| -> Vec<(Range<usize>, String, bool, bool)> {
            let mut places: Vec<(Range<usize>, String, bool, bool)> = Vec::new();
            let excluded = excluded_text(tree);
            for n in tree.descendants(super::tree::DOCUMENT) {
                match &tree.node(n).data {
                    NodeData::Text(ti) => {
                        let shown = !excluded[n as usize];
                        if shown_only && !shown {
                            continue;
                        }
                        let raw = tree.node(n).parent.is_some_and(|p| {
                            super::serialize::text_mode(tree, p) == super::serialize::TextMode::Raw
                        });
                        for s in &tree.texts[*ti as usize].spans {
                            places.push((s.range(), "text".into(), shown, raw));
                        }
                    }
                    NodeData::Element(ei) => {
                        for a in tree.el_attrs(&tree.elements[*ei as usize]) {
                            let shown = matches!(
                                a.name.as_str(),
                                "alt" | "placeholder" | "aria-label" | "title"
                            );
                            if shown_only && !shown {
                                continue;
                            }
                            if let Some(v) = a.src.and_then(super::tree::AttrSrc::value_span) {
                                places.push((v.range(), format!("attr:{}", a.name), shown, false));
                            }
                        }
                    }
                    _ => {}
                }
            }
            crate::de::sort_by_key(&mut places, |p| p.0.start);
            places
        };
        let mut hits: Vec<(usize, usize, String, usize)> = Vec::new(); // (form byte start, form byte end, where, source)
        let ft = match within {
            SearchIn::Html => {
                let ft = self.form_text(form, true, ctx);
                let byte_pairs: Vec<usize> = if ascii_query && ft.text.is_ascii() {
                    let starts = find_ascii_bytes(&ft.text);
                    if starts.is_empty() {
                        return Ok(Vec::new());
                    }
                    starts
                        .into_iter()
                        .flat_map(|s| [s, s + query.len()])
                        .collect()
                } else {
                    let q: Vec<u16> = query.encode_utf16().collect();
                    let units: Vec<u16> = ft.text.encode_utf16().collect();
                    let starts = find_all(&units, &q, case_sensitive);
                    if starts.is_empty() {
                        return Ok(Vec::new());
                    }
                    utf16_to_bytes(
                        &ft.text,
                        &starts
                            .iter()
                            .flat_map(|&s| [s, s + q.len()])
                            .collect::<Vec<_>>(),
                    )
                };
                let places = build_places(false);
                let starts: Vec<usize> = byte_pairs.iter().step_by(2).copied().collect();
                let sources = ft.to_source_sweep(&starts);
                for (pair, &src) in byte_pairs.chunks(2).zip(&sources) {
                    let i = places.partition_point(|p| p.0.start <= src);
                    let place = i
                        .checked_sub(1)
                        .map(|i| &places[i])
                        .filter(|p| p.0.contains(&src) && (p.1 != "text" || p.2))
                        .map_or_else(|| "markup".to_string(), |p| p.1.clone());
                    hits.push((pair[0], pair[1], place, src));
                }
                ft
            }
            SearchIn::Text => {
                let places = build_places(true);
                let mut q_u16: Option<Vec<u16>> = None;
                for (span, place, _, raw_text) in &places {
                    let raw = &self.source[span.clone()];
                    if ascii_query && raw.is_ascii() && (*raw_text || !raw.contains('&')) {
                        for s in find_ascii_bytes(raw) {
                            hits.push((
                                span.start + s,
                                span.start + s + query.len(),
                                place.clone(),
                                span.start + s,
                            ));
                        }
                        continue;
                    }
                    let q = q_u16.get_or_insert_with(|| query.encode_utf16().collect());
                    let in_attr = place != "text";
                    let (decoded, map) = decode_with_map(raw, in_attr, *raw_text);
                    let units: Vec<u16> = decoded.encode_utf16().collect();
                    for s in find_all(&units, q, case_sensitive) {
                        // From the start of what the first unit was read from to the end of
                        // what the last was: whole characters and character references.
                        let ds = map[s].0;
                        let de = map[s + q.len() - 1].1;
                        hits.push((
                            span.start + ds,
                            span.start + de,
                            place.clone(),
                            span.start + ds,
                        ));
                    }
                }
                if hits.is_empty() {
                    return Ok(Vec::new());
                }
                let ft = self.form_text(form, true, ctx);
                // Source offsets into the form, swept in order (two hits in one character
                // reference both cover it whole, so the ends need not be in order).
                let points: Vec<usize> = hits.iter().flat_map(|h| [h.0, h.1]).collect();
                let mut order: Vec<usize> = (0..points.len()).collect();
                crate::de::sort_by_key(&mut order, |&k| points[k]);
                let swept = ft.to_form_sweep(&order.iter().map(|&k| points[k]).collect::<Vec<_>>());
                let mut forms = vec![0; points.len()];
                for (&k, &f) in order.iter().zip(&swept) {
                    forms[k] = f;
                }
                for (h, f) in hits.iter_mut().zip(forms.chunks(2)) {
                    h.0 = f[0];
                    h.1 = f[1];
                }
                crate::de::sort_by_key(&mut hits, |h| h.0);
                ft
            }
        };
        let ranges = self.element_ranges();
        let mut byte_points: Vec<usize> = hits.iter().flat_map(|h| [h.0, h.1]).collect();
        crate::de::sort(&mut byte_points);
        let u16s = if ft.text.is_ascii() {
            byte_points.clone()
        } else {
            utf16_offsets(&ft.text, &byte_points)
        };
        let to16 = |b: usize| u16s[byte_points.partition_point(|&x| x < b)];
        Ok(hits
            .into_iter()
            .map(|(a, b, place, src)| SearchHit {
                element: self.element_at(&ranges, src).map(|n| self.id_of(n)),
                offset: to16(a),
                length: to16(b) - to16(a),
                place,
            })
            .collect())
    }
}

/// The number of elements in each node's subtree, itself included.
fn subtree_sizes(tree: &Tree) -> Vec<usize> {
    let mut sizes = vec![0; tree.nodes.len()];
    let order: Vec<NodeId> = tree.descendants(super::tree::DOCUMENT).collect();
    for &n in order.iter().rev() {
        let own = usize::from(tree.is_element(n));
        sizes[n as usize] = own
            + tree
                .node(n)
                .children
                .iter()
                .map(|&c| sizes[c as usize])
                .sum::<usize>();
    }
    sizes
}

/// Text nodes inside `script`, `style` or `template`: not shown.
fn excluded_text(tree: &Tree) -> Vec<bool> {
    let mut out = vec![false; tree.nodes.len()];
    for n in tree.descendants(super::tree::DOCUMENT) {
        out[n as usize] = tree.node(n).parent.is_some_and(|p| {
            out[p as usize]
                || tree.element(p).is_some_and(|e| {
                    e.ns == Namespace::Html
                        && matches!(e.name.as_str(), "script" | "style" | "template")
                })
        });
    }
    out
}

/// Byte offsets of UTF-16 offsets (sorted) of `s`.
fn utf16_to_bytes(s: &str, units: &[usize]) -> Vec<usize> {
    let mut sorted: Vec<(usize, usize)> = units
        .iter()
        .copied()
        .enumerate()
        .map(|(i, u)| (u, i))
        .collect();
    crate::de::sort(&mut sorted);
    let mut out = vec![0; units.len()];
    let (mut b, mut u) = (0usize, 0usize);
    let mut chars = s.chars();
    for (target, i) in sorted {
        while u < target {
            match chars.next() {
                Some(c) => {
                    b += c.len_utf8();
                    u += c.len_utf16();
                }
                None => break,
            }
        }
        out[i] = b;
    }
    out
}

/// Raw text decoded as the tokenizer reads it, with the raw byte range each UTF-16 unit of the
/// result was read from (a character, a character reference or a line break).
fn decode_with_map(raw: &str, in_attr: bool, raw_text: bool) -> (String, Vec<(usize, usize)>) {
    let b = raw.as_bytes();
    let mut out = String::with_capacity(raw.len());
    let mut map = Vec::with_capacity(raw.len());
    let mut i = 0;
    let push =
        |out: &mut String, map: &mut Vec<(usize, usize)>, s: &str, from: usize, to: usize| {
            for c in s.chars() {
                out.push(c);
                for _ in 0..c.len_utf16() {
                    map.push((from, to));
                }
            }
        };
    while i < b.len() {
        if b[i] == b'&'
            && !raw_text
            && let Some((text, n)) = char_ref(b, i + 1, in_attr)
        {
            push(&mut out, &mut map, &text, i, i + 1 + n);
            i += 1 + n;
            continue;
        }
        if b[i] == b'\r' {
            let n = if b.get(i + 1) == Some(&b'\n') { 2 } else { 1 };
            push(&mut out, &mut map, "\n", i, i + n);
            i += n;
            continue;
        }
        let c = raw[i..].chars().next().unwrap_or('\u{fffd}');
        let mut tmp = [0u8; 4];
        push(
            &mut out,
            &mut map,
            c.encode_utf8(&mut tmp),
            i,
            i + c.len_utf8(),
        );
        i += c.len_utf8();
    }
    (out, map)
}
