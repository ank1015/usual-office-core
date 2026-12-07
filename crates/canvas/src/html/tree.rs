//! The element tree (CANVAS-EL-001): an arena of DOM nodes with their source spans.
//!
//! Node 0 is the document. A `template` element's contents are its children here, which is how
//! every read and walk sees them. Walks use explicit stacks, never recursion.

use super::tokenizer::Span;

/// A node's index in its tree's arena.
pub type NodeId = u32;

/// The document node of every tree.
pub const DOCUMENT: NodeId = 0;

/// An element's namespace.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, serde::Serialize, serde::Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
#[serde(rename_all = "lowercase")]
pub enum Namespace {
    Html,
    Svg,
    Mathml,
}

impl Namespace {
    pub fn as_str(self) -> &'static str {
        match self {
            Namespace::Html => "html",
            Namespace::Svg => "svg",
            Namespace::Mathml => "mathml",
        }
    }
}

/// Where an attribute is written in the source.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AttrSrc {
    /// The start of the tag it is written in (a stray `html` or `body` tag for merged ones).
    pub tag: usize,
    /// From its name's start to its value's end, the closing quote included.
    pub span: Span,
    pub name_span: Span,
    /// Its value's bytes inside the quotes, `None` when written without a value.
    pub value_span: Option<Span>,
    /// `b'"'`, `b'\''` or 0.
    pub quote: u8,
}

/// An attribute: its name as the DOM has it (`viewBox`, `xlink:href`), its prefix for foreign
/// attributes, and its decoded value.
#[derive(Debug, Clone)]
pub struct Attr {
    pub name: String,
    pub prefix: Option<&'static str>,
    pub value: String,
    pub src: Option<AttrSrc>,
}

/// A start tag as written: from `<` to `>`, and where a new attribute goes.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TagSrc {
    pub span: Span,
    pub attrs_end: usize,
    pub self_closing: bool,
}

#[derive(Debug, Clone)]
pub struct Element {
    pub ns: Namespace,
    /// The local name, case-adjusted for SVG (`foreignObject`).
    pub name: String,
    pub attrs: Vec<Attr>,
    /// The element id number (`e<id>`), 0 until assigned.
    pub id: u32,
    /// The start tag that made it; `None` for an implied element.
    pub start: Option<TagSrc>,
    /// Its end tag, when one closed it.
    pub end: Option<Span>,
    /// Stray `html` or `body` start tags whose attributes were merged into it.
    pub strays: Vec<TagSrc>,
    /// The start of the token whose processing created it, and its place among the elements
    /// that token created: an implied element's identity across reparses.
    pub anchor: usize,
    pub seq: u32,
    /// Where the parser closed it: its end tag's start, or the start of the token that closed it
    /// implicitly (the source's length at the end).
    pub closed_at: usize,
    /// A `MathML` `annotation-xml` that is an HTML integration point.
    pub html_integration: bool,
}

impl Element {
    pub fn is(&self, name: &str) -> bool {
        self.ns == Namespace::Html && self.name == name
    }

    pub fn attr(&self, name: &str) -> Option<&str> {
        self.attrs
            .iter()
            .find(|a| a.name == name)
            .map(|a| a.value.as_str())
    }

    pub fn implied(&self) -> bool {
        self.start.is_none()
    }
}

#[derive(Debug, Clone)]
pub enum NodeData {
    Document,
    Doctype {
        name: String,
        public_id: String,
        system_id: String,
        span: Span,
    },
    Element(Box<Element>),
    /// Decoded text and the source ranges it was read from (usually one).
    Text {
        text: String,
        spans: Vec<Span>,
    },
    Comment {
        text: String,
        span: Option<Span>,
    },
}

#[derive(Debug, Clone)]
pub struct Node {
    pub parent: Option<NodeId>,
    pub children: Vec<NodeId>,
    pub data: NodeData,
}

/// The document's quirks mode, from its doctype.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum Quirks {
    #[default]
    NoQuirks,
    Limited,
    Quirks,
}

#[derive(Debug, Clone, Default)]
pub struct Tree {
    pub nodes: Vec<Node>,
    pub quirks: Quirks,
    /// Where the head was implied (no `head` start tag), for writing into it.
    pub head_implied_at: Option<usize>,
    /// Formatting elements a Noah's Ark removal found equal (the pushed one and those it
    /// counted): their kind keeps its ids out of the render form (CANVAS-EL-009).
    pub ark: Vec<NodeId>,
}

impl Tree {
    /// Shifts every byte offset `>= cutoff` in the tree by `delta`.
    #[allow(clippy::cast_possible_wrap, clippy::cast_sign_loss)]
    pub(crate) fn shift_spans_from(&mut self, cutoff: usize, delta: isize) {
        if delta == 0 {
            return;
        }
        let shift = |o: &mut usize| {
            if *o >= cutoff {
                *o = (*o as isize + delta) as usize;
            }
        };
        let shift_span = |s: &mut Span| {
            shift(&mut s.start);
            shift(&mut s.end);
        };
        let shift_tag = |t: &mut TagSrc| {
            shift_span(&mut t.span);
            shift(&mut t.attrs_end);
        };
        if let Some(at) = &mut self.head_implied_at {
            shift(at);
        }
        for node in &mut self.nodes {
            match &mut node.data {
                NodeData::Document => {}
                NodeData::Doctype { span, .. } => shift_span(span),
                NodeData::Text { spans, .. } => {
                    for s in spans {
                        shift_span(s);
                    }
                }
                NodeData::Comment { span, .. } => {
                    if let Some(s) = span {
                        shift_span(s);
                    }
                }
                NodeData::Element(e) => {
                    if let Some(t) = &mut e.start {
                        shift_tag(t);
                    }
                    if let Some(end) = &mut e.end {
                        shift_span(end);
                    }
                    for stray in &mut e.strays {
                        shift_tag(stray);
                    }
                    shift(&mut e.anchor);
                    shift(&mut e.closed_at);
                    for a in &mut e.attrs {
                        if let Some(s) = &mut a.src {
                            shift(&mut s.tag);
                            shift_span(&mut s.span);
                            shift_span(&mut s.name_span);
                            if let Some(v) = &mut s.value_span {
                                shift_span(v);
                            }
                        }
                    }
                }
            }
        }
    }

    pub fn new() -> Self {
        Tree {
            nodes: vec![Node {
                parent: None,
                children: Vec::new(),
                data: NodeData::Document,
            }],
            quirks: Quirks::NoQuirks,
            head_implied_at: None,
            ark: Vec::new(),
        }
    }

    pub fn node(&self, id: NodeId) -> &Node {
        &self.nodes[id as usize]
    }

    pub fn node_mut(&mut self, id: NodeId) -> &mut Node {
        &mut self.nodes[id as usize]
    }

    pub fn element(&self, id: NodeId) -> Option<&Element> {
        match &self.nodes[id as usize].data {
            NodeData::Element(e) => Some(e),
            _ => None,
        }
    }

    pub fn element_mut(&mut self, id: NodeId) -> Option<&mut Element> {
        match &mut self.nodes[id as usize].data {
            NodeData::Element(e) => Some(e),
            _ => None,
        }
    }

    /// The element.
    ///
    /// # Panics
    ///
    /// On another node kind (callers check the kind first).
    pub fn el(&self, id: NodeId) -> &Element {
        self.element(id).expect("an element node")
    }

    /// The element, to change.
    ///
    /// # Panics
    ///
    /// On another node kind.
    pub fn el_mut(&mut self, id: NodeId) -> &mut Element {
        self.element_mut(id).expect("an element node")
    }

    pub fn is_element(&self, id: NodeId) -> bool {
        matches!(self.nodes[id as usize].data, NodeData::Element(_))
    }

    pub fn is_html(&self, id: NodeId, name: &str) -> bool {
        self.element(id).is_some_and(|e| e.is(name))
    }

    pub fn add(&mut self, data: NodeData) -> NodeId {
        let id = self.nodes.len() as NodeId;
        self.nodes.push(Node {
            parent: None,
            children: Vec::new(),
            data,
        });
        id
    }

    /// Inserts `child` (detached) into `parent`, before `before` or last.
    pub fn insert(&mut self, parent: NodeId, before: Option<NodeId>, child: NodeId) {
        let index = match before {
            Some(b) => self
                .index_in_parent(parent, b)
                .unwrap_or(self.node(parent).children.len()),
            None => self.node(parent).children.len(),
        };
        self.node_mut(parent).children.insert(index, child);
        self.node_mut(child).parent = Some(parent);
    }

    pub fn insert_at(&mut self, parent: NodeId, index: usize, child: NodeId) {
        self.node_mut(parent).children.insert(index, child);
        self.node_mut(child).parent = Some(parent);
    }

    pub fn detach(&mut self, child: NodeId) {
        if let Some(parent) = self.node(child).parent {
            if let Some(i) = self.index_in_parent(parent, child) {
                self.node_mut(parent).children.remove(i);
            }
            self.node_mut(child).parent = None;
        }
    }

    pub fn index_in_parent(&self, parent: NodeId, child: NodeId) -> Option<usize> {
        // From the end: a child is most often found among the last.
        self.node(parent).children.iter().rposition(|&c| c == child)
    }

    /// The `html` element.
    pub fn root(&self) -> Option<NodeId> {
        self.node(DOCUMENT)
            .children
            .iter()
            .copied()
            .find(|&c| self.is_element(c))
    }

    /// The `head` and `body` children of the root.
    pub fn root_child(&self, name: &str) -> Option<NodeId> {
        let root = self.root()?;
        self.node(root)
            .children
            .iter()
            .copied()
            .find(|&c| self.is_html(c, name))
    }

    /// `node` and its descendants in tree order.
    pub fn descendants(&self, node: NodeId) -> Descendants<'_> {
        Descendants {
            tree: self,
            stack: vec![node],
        }
    }

    /// The elements under `node` (itself included) in tree order.
    pub fn elements_from(&self, node: NodeId) -> impl Iterator<Item = NodeId> + '_ {
        self.descendants(node).filter(|&n| self.is_element(n))
    }

    /// Every element in tree order.
    pub fn elements(&self) -> impl Iterator<Item = NodeId> + '_ {
        self.elements_from(DOCUMENT)
    }

    pub fn element_children(&self, node: NodeId) -> impl Iterator<Item = NodeId> + '_ {
        self.node(node)
            .children
            .iter()
            .copied()
            .filter(|&c| self.is_element(c))
    }

    /// Is `a` an ancestor of `b` (or `b` itself)?
    pub fn contains(&self, a: NodeId, b: NodeId) -> bool {
        let mut n = Some(b);
        while let Some(x) = n {
            if x == a {
                return true;
            }
            n = self.node(x).parent;
        }
        false
    }

    /// The parent element, `None` under the document.
    pub fn parent_element(&self, node: NodeId) -> Option<NodeId> {
        self.node(node).parent.filter(|&p| self.is_element(p))
    }

    /// Depth from the root element (`html` = 0).
    pub fn depth(&self, node: NodeId) -> usize {
        let mut d = 0;
        let mut n = self.parent_element(node);
        while let Some(p) = n {
            d += 1;
            n = self.parent_element(p);
        }
        d
    }

    /// The node's start in the source: its start tag, first span, or (implied) its first
    /// descendant's start, else where it was implied.
    pub fn start_of(&self, node: NodeId) -> usize {
        match &self.node(node).data {
            NodeData::Element(e) => {
                if let Some(t) = &e.start {
                    return t.span.start;
                }
                let mut best: Option<usize> = None;
                for c in self.node(node).children.clone() {
                    let s = self.start_of_shallow(c);
                    if let Some(s) = s {
                        best = Some(best.map_or(s, |b: usize| b.min(s)));
                    }
                }
                best.unwrap_or(e.anchor)
            }
            NodeData::Text { spans, .. } => spans.first().map_or(0, |s| s.start),
            NodeData::Comment { span, .. } => span.as_ref().map_or(0, |s| s.start),
            NodeData::Doctype { span, .. } => span.start,
            NodeData::Document => 0,
        }
    }

    fn start_of_shallow(&self, node: NodeId) -> Option<usize> {
        // An iterative walk for the first node with a source position.
        let mut best: Option<usize> = None;
        for n in self.descendants(node) {
            let s = match &self.node(n).data {
                NodeData::Element(e) => e.start.as_ref().map(|t| t.span.start),
                NodeData::Text { spans, .. } => spans.first().map(|s| s.start),
                NodeData::Comment { span, .. } => span.as_ref().map(|s| s.start),
                _ => None,
            };
            if let Some(s) = s {
                best = Some(best.map_or(s, |b| b.min(s)));
            }
        }
        best
    }

    /// The node's end in the source: the furthest byte of it and its descendants.
    pub fn end_of(&self, node: NodeId) -> usize {
        let mut end = 0usize;
        for n in self.descendants(node) {
            let e = match &self.node(n).data {
                NodeData::Element(el) => {
                    let mut e = el.start.as_ref().map_or(0, |t| t.span.end);
                    if let Some(s) = &el.end {
                        e = e.max(s.end);
                    }
                    e
                }
                NodeData::Text { spans, .. } => spans.iter().map(|s| s.end).max().unwrap_or(0),
                NodeData::Comment { span, .. } => span.as_ref().map_or(0, |s| s.end),
                NodeData::Doctype { span, .. } => span.end,
                NodeData::Document => 0,
            };
            end = end.max(e);
        }
        end
    }

    /// Where the element's content ends: its end tag's start, else the end of its last
    /// descendant, else the end of its start tag (or where it was implied).
    pub fn content_end(&self, node: NodeId) -> usize {
        let e = self.el(node);
        if let Some(end) = &e.end {
            return end.start;
        }
        let mut end = e.start.as_ref().map_or(e.anchor, |t| t.span.end);
        for &c in &self.node(node).children {
            end = end.max(self.end_of(c));
        }
        end
    }

    /// Where the element's content starts: after its start tag, else where it starts.
    pub fn content_start(&self, node: NodeId) -> usize {
        let e = self.el(node);
        match &e.start {
            Some(t) => t.span.end,
            None => self.start_of(node),
        }
    }

    /// The node's outer range in the source.
    pub fn outer_range(&self, node: NodeId) -> Span {
        let start = self.start_of(node);
        let end = self.end_of(node).max(start);
        start..end
    }

    /// Is the element inside SVG or `MathML`, or itself foreign?
    pub fn ns(&self, node: NodeId) -> Option<Namespace> {
        self.element(node).map(|e| e.ns)
    }
}

/// A pre-order walk with an explicit stack.
#[derive(Debug)]
pub struct Descendants<'a> {
    tree: &'a Tree,
    stack: Vec<NodeId>,
}

impl Iterator for Descendants<'_> {
    type Item = NodeId;

    fn next(&mut self) -> Option<NodeId> {
        let n = self.stack.pop()?;
        let children = &self.tree.node(n).children;
        self.stack.extend(children.iter().rev().copied());
        Some(n)
    }
}
