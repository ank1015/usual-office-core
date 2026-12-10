//! The element tree (CANVAS-EL-001): a compact flat arena of DOM nodes with their source spans.
//!
//! Node 0 is the document. Elements, attributes, and text nodes live in contiguous flat vectors on
//! [`Tree`] (eliminating per-element `Box<Element>`, `Vec<Attr>`, and `Vec<TagSrc>` heap
//! allocations), and byte spans use compact 32-bit offsets (`MAX_SOURCE_BYTES = 3_000_000`).
//! A `template` element's contents are its children here, which is how every read and walk sees
//! them. Walks use explicit stacks, never recursion.

use std::ops::Range;

use usual_base::hash::SmallVec;

pub use super::tokenizer::Span;

/// A node's index in its tree's node arena.
pub type NodeId = u32;

/// An element's index in its tree's flat element arena.
pub type ElemId = u32;

/// A text node's index in its tree's flat text arena.
pub type TextId = u32;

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

/// The quote character around an attribute's value (niche-eligible so `Option<AttrSrc>` adds 0 B).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
#[repr(u8)]
pub enum AttrQuote {
    #[default]
    None = 0,
    Double = b'"',
    Single = b'\'',
}

impl AttrQuote {
    #[inline]
    pub const fn from_byte(b: u8) -> Self {
        match b {
            b'"' => Self::Double,
            b'\'' => Self::Single,
            _ => Self::None,
        }
    }

    #[inline]
    pub const fn as_byte(self) -> u8 {
        self as u8
    }
}

/// Foreign attribute prefix (`xlink`, `xml`, `xmlns`), packed into 1 byte.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
#[repr(u8)]
pub enum AttrPrefix {
    #[default]
    None = 0,
    Xlink = 1,
    Xml = 2,
    Xmlns = 3,
}

impl AttrPrefix {
    #[inline]
    pub fn from_opt(s: Option<&'static str>) -> Self {
        match s {
            Some("xlink") => Self::Xlink,
            Some("xml") => Self::Xml,
            Some("xmlns") => Self::Xmlns,
            _ => Self::None,
        }
    }

    #[inline]
    pub const fn as_str(self) -> Option<&'static str> {
        match self {
            Self::None => None,
            Self::Xlink => Some("xlink"),
            Self::Xml => Some("xml"),
            Self::Xmlns => Some("xmlns"),
        }
    }
}

/// Where an attribute is written in the source (28 B; `Option<AttrSrc>` is also 28 B).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct AttrSrc {
    /// The start of the tag it is written in (a stray `html` or `body` tag for merged ones).
    pub tag: u32,
    /// From its name's start to its value's end, the closing quote included.
    pub span: Span,
    /// End byte of the attribute name (`name_span` is `span.start..name_end`).
    pub name_end: u32,
    /// Its value's bytes inside the quotes, `Span::NONE` when written without a value.
    value_span: Span,
    /// `None`, `Double` (`"`), or `Single` (`'`).
    pub quote: AttrQuote,
}

impl AttrSrc {
    #[inline]
    pub const fn new(
        tag: u32,
        span: Span,
        name_span: Span,
        value_span: Option<Span>,
        quote: u8,
    ) -> Self {
        Self {
            tag,
            span,
            name_end: name_span.end,
            value_span: match value_span {
                Some(v) => v,
                None => Span::NONE,
            },
            quote: AttrQuote::from_byte(quote),
        }
    }

    #[inline]
    pub const fn name_span(self) -> Span {
        Span {
            start: self.span.start,
            end: self.name_end,
        }
    }

    #[inline]
    pub const fn value_span(self) -> Option<Span> {
        self.value_span.into_option()
    }

    #[inline]
    pub const fn quote_byte(self) -> u8 {
        self.quote.as_byte()
    }
}

/// An attribute: its name as the DOM has it (`viewBox`, `xlink:href`), its prefix for foreign
/// attributes, and its decoded value.
#[derive(Debug, Clone)]
pub struct Attr {
    pub name: String,
    pub value: String,
    pub src: Option<AttrSrc>,
    pub prefix: AttrPrefix,
}

/// A start tag as written: from `<` to `>`, and where a new attribute goes (16 B; `Option<TagSrc>`
/// is also 16 B).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct TagSrc {
    pub span: Span,
    pub attrs_end: u32,
    pub self_closing: bool,
}

#[derive(Debug, Clone)]
pub struct Element {
    /// The local name, case-adjusted for SVG (`foreignObject`).
    pub name: String,
    /// The start tag that made it; `None` for an implied element.
    pub start: Option<TagSrc>,
    /// Stray `html` or `body` start tags whose attributes were merged into it (absent for 99.99%
    /// of elements).
    pub strays: Option<Box<Vec<TagSrc>>>,
    /// Its end tag, when one closed it (`Span::NONE` when absent).
    end: Span,
    /// The element id number (`e<id>`), 0 until assigned.
    pub id: u32,
    /// Slice in `Tree.attrs`: `attrs_start..attrs_start + attrs_len`.
    pub attrs_start: u32,
    pub attrs_len: u32,
    /// The start of the token whose processing created it, and its place among the elements
    /// that token created: an implied element's identity across reparses.
    pub anchor: u32,
    pub seq: u32,
    /// Where the parser closed it: its end tag's start, or the start of the token that closed it
    /// implicitly (the source's length at the end).
    pub closed_at: u32,
    pub ns: Namespace,
    /// A `MathML` `annotation-xml` that is an HTML integration point.
    pub html_integration: bool,
}

impl Element {
    #[inline]
    pub fn new(
        ns: Namespace,
        name: String,
        start: Option<TagSrc>,
        anchor: u32,
        seq: u32,
        html_integration: bool,
    ) -> Self {
        Self {
            name,
            start,
            strays: None,
            end: Span::NONE,
            id: 0,
            attrs_start: 0,
            attrs_len: 0,
            anchor,
            seq,
            closed_at: 0,
            ns,
            html_integration,
        }
    }

    #[inline]
    pub fn is(&self, name: &str) -> bool {
        self.ns == Namespace::Html && self.name == name
    }

    #[inline]
    pub const fn end(&self) -> Option<Span> {
        self.end.into_option()
    }

    #[inline]
    pub fn set_end(&mut self, span: Option<Span>) {
        self.end = span.unwrap_or(Span::NONE);
    }

    #[inline]
    pub fn strays(&self) -> &[TagSrc] {
        self.strays.as_deref().map_or(&[], Vec::as_slice)
    }

    #[inline]
    pub fn has_strays(&self) -> bool {
        self.strays.as_ref().is_some_and(|v| !v.is_empty())
    }

    #[inline]
    pub fn push_stray(&mut self, tag: TagSrc) {
        self.strays
            .get_or_insert_with(|| Box::new(Vec::new()))
            .push(tag);
    }

    #[inline]
    pub fn implied(&self) -> bool {
        self.start.is_none()
    }
}

/// Decoded text and the source ranges it was read from (usually one, stored inline).
#[derive(Debug, Clone)]
pub struct TextData {
    pub text: String,
    pub spans: SmallVec<[Span; 2]>,
}

#[derive(Debug, Clone)]
pub struct DoctypeData {
    pub name: String,
    pub public_id: String,
    pub system_id: String,
    pub span: Span,
}

#[derive(Debug, Clone)]
pub struct CommentData {
    pub text: String,
    pub span: Option<Span>,
}

#[derive(Debug, Clone)]
pub enum NodeData {
    Document,
    Doctype(Box<DoctypeData>),
    Element(ElemId),
    Text(TextId),
    Comment(Box<CommentData>),
}

#[derive(Debug, Clone)]
pub struct Node {
    pub parent: Option<NodeId>,
    pub children: SmallVec<[NodeId; 4]>,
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
    pub elements: Vec<Element>,
    pub attrs: Vec<Attr>,
    pub texts: Vec<TextData>,
    /// Doctype and comment nodes with source spans, so `shift_spans_from` skips `nodes`.
    special_spans: SmallVec<[NodeId; 4]>,
    pub quirks: Quirks,
    /// Where the head was implied (no `head` start tag), for writing into it.
    pub head_implied_at: Option<u32>,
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
        let cutoff = cutoff as u32;
        let shift = |o: &mut u32| {
            if *o >= cutoff {
                *o = (*o as isize + delta) as u32;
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
        for e in &mut self.elements {
            if let Some(t) = &mut e.start {
                shift_tag(t);
            }
            if !e.end.is_none() {
                shift_span(&mut e.end);
            }
            if let Some(strays) = &mut e.strays {
                for stray in strays.iter_mut() {
                    shift_tag(stray);
                }
            }
            shift(&mut e.anchor);
            shift(&mut e.closed_at);
        }
        for a in &mut self.attrs {
            if let Some(s) = &mut a.src {
                shift(&mut s.tag);
                shift_span(&mut s.span);
                shift(&mut s.name_end);
                if !s.value_span.is_none() {
                    shift_span(&mut s.value_span);
                }
            }
        }
        for t in &mut self.texts {
            for s in &mut t.spans {
                shift_span(s);
            }
        }
        for &id in &self.special_spans {
            match &mut self.nodes[id as usize].data {
                NodeData::Doctype(d) => shift_span(&mut d.span),
                NodeData::Comment(c) => {
                    if let Some(s) = &mut c.span {
                        shift_span(s);
                    }
                }
                _ => {}
            }
        }
    }

    pub fn new() -> Self {
        Tree {
            nodes: vec![Node {
                parent: None,
                children: SmallVec::new(),
                data: NodeData::Document,
            }],
            elements: Vec::new(),
            attrs: Vec::new(),
            texts: Vec::new(),
            special_spans: SmallVec::new(),
            quirks: Quirks::NoQuirks,
            head_implied_at: None,
            ark: Vec::new(),
        }
    }

    /// Pre-allocates arena capacity estimated from the HTML input byte length.
    pub fn with_capacity_for_source(source_len: usize) -> Self {
        let est_els = (source_len / 28).min(110_000);
        let mut tree = Self::new();
        if est_els > 8 {
            tree.nodes.reserve(est_els * 2);
            tree.elements.reserve(est_els);
            tree.attrs.reserve(est_els);
            tree.texts.reserve(est_els);
        }
        tree
    }

    #[inline]
    pub fn node(&self, id: NodeId) -> &Node {
        &self.nodes[id as usize]
    }

    #[inline]
    pub fn node_mut(&mut self, id: NodeId) -> &mut Node {
        &mut self.nodes[id as usize]
    }

    #[inline]
    pub fn element(&self, id: NodeId) -> Option<&Element> {
        match self.nodes[id as usize].data {
            NodeData::Element(ei) => Some(&self.elements[ei as usize]),
            _ => None,
        }
    }

    #[inline]
    pub fn element_mut(&mut self, id: NodeId) -> Option<&mut Element> {
        match self.nodes[id as usize].data {
            NodeData::Element(ei) => Some(&mut self.elements[ei as usize]),
            _ => None,
        }
    }

    /// The element.
    ///
    /// # Panics
    ///
    /// On another node kind (callers check the kind first).
    #[inline]
    pub fn el(&self, id: NodeId) -> &Element {
        self.element(id).expect("an element node")
    }

    /// The element, to change.
    ///
    /// # Panics
    ///
    /// On another node kind.
    #[inline]
    pub fn el_mut(&mut self, id: NodeId) -> &mut Element {
        self.element_mut(id).expect("an element node")
    }

    /// The attributes of an [`Element`] stored in this tree's flat attribute arena.
    #[inline]
    pub fn el_attrs(&self, el: &Element) -> &[Attr] {
        let start = el.attrs_start as usize;
        let len = el.attrs_len as usize;
        &self.attrs[start..start + len]
    }

    /// The attributes of an element node.
    #[inline]
    pub fn attrs(&self, id: NodeId) -> &[Attr] {
        self.el_attrs(self.el(id))
    }

    /// Mutable slice of an element node's attributes.
    #[inline]
    pub fn attrs_mut(&mut self, id: NodeId) -> &mut [Attr] {
        let e = self.el(id);
        let start = e.attrs_start as usize;
        let len = e.attrs_len as usize;
        &mut self.attrs[start..start + len]
    }

    /// Looks up one attribute's value on an element node.
    #[inline]
    pub fn attr(&self, id: NodeId, name: &str) -> Option<&str> {
        self.attrs(id)
            .iter()
            .find(|a| a.name == name)
            .map(|a| a.value.as_str())
    }

    /// Replaces an element node's attributes, reusing its arena slice in place when it fits.
    pub fn set_el_attrs(&mut self, id: NodeId, new_attrs: impl IntoIterator<Item = Attr>) {
        let collected: SmallVec<[Attr; 4]> = new_attrs.into_iter().collect();
        let new_len = collected.len();
        let NodeData::Element(ei) = self.nodes[id as usize].data else {
            panic!("an element node");
        };
        let old_start = self.elements[ei as usize].attrs_start as usize;
        let old_len = self.elements[ei as usize].attrs_len as usize;
        if new_len <= old_len {
            for (slot, attr) in self.attrs[old_start..old_start + new_len]
                .iter_mut()
                .zip(collected)
            {
                *slot = attr;
            }
            self.elements[ei as usize].attrs_len = new_len as u32;
        } else {
            let start = self.attrs.len() as u32;
            self.attrs.extend(collected);
            let el = &mut self.elements[ei as usize];
            el.attrs_start = start;
            el.attrs_len = new_len as u32;
        }
    }

    /// Appends attributes to an element node.
    pub fn extend_el_attrs(&mut self, id: NodeId, extra: impl IntoIterator<Item = Attr>) {
        let extra: SmallVec<[Attr; 4]> = extra.into_iter().collect();
        if extra.is_empty() {
            return;
        }
        let NodeData::Element(ei) = self.nodes[id as usize].data else {
            panic!("an element node");
        };
        let old_start = self.elements[ei as usize].attrs_start as usize;
        let old_len = self.elements[ei as usize].attrs_len as usize;
        if old_len == 0 {
            let start = self.attrs.len() as u32;
            let len = extra.len() as u32;
            self.attrs.extend(extra);
            let el = &mut self.elements[ei as usize];
            el.attrs_start = start;
            el.attrs_len = len;
        } else if old_start + old_len == self.attrs.len() {
            // Tail of the arena: extend directly in place.
            let add = extra.len() as u32;
            self.attrs.extend(extra);
            self.elements[ei as usize].attrs_len += add;
        } else {
            let start = self.attrs.len() as u32;
            let mut moved = Vec::with_capacity(old_len + extra.len());
            moved.extend_from_slice(&self.attrs[old_start..old_start + old_len]);
            moved.extend(extra);
            let len = moved.len() as u32;
            self.attrs.extend(moved);
            let el = &mut self.elements[ei as usize];
            el.attrs_start = start;
            el.attrs_len = len;
        }
    }

    /// Retains only attributes of `id` matching `keep`, compacting in place with zero allocation.
    pub fn retain_el_attrs(&mut self, id: NodeId, mut keep: impl FnMut(&Attr) -> bool) {
        let NodeData::Element(ei) = self.nodes[id as usize].data else {
            panic!("an element node");
        };
        let start = self.elements[ei as usize].attrs_start as usize;
        let len = self.elements[ei as usize].attrs_len as usize;
        let mut write = 0usize;
        for read in 0..len {
            if keep(&self.attrs[start + read]) {
                if write != read {
                    self.attrs.swap(start + write, start + read);
                }
                write += 1;
            }
        }
        self.elements[ei as usize].attrs_len = write as u32;
    }

    /// Appends one attribute to an element node.
    pub fn push_el_attr(&mut self, id: NodeId, attr: Attr) {
        self.extend_el_attrs(id, std::iter::once(attr));
    }

    #[inline]
    pub fn text(&self, id: NodeId) -> Option<&TextData> {
        match self.nodes[id as usize].data {
            NodeData::Text(ti) => Some(&self.texts[ti as usize]),
            _ => None,
        }
    }

    #[inline]
    pub fn text_mut(&mut self, id: NodeId) -> Option<&mut TextData> {
        match self.nodes[id as usize].data {
            NodeData::Text(ti) => Some(&mut self.texts[ti as usize]),
            _ => None,
        }
    }

    #[inline]
    pub fn is_element(&self, id: NodeId) -> bool {
        matches!(self.nodes[id as usize].data, NodeData::Element(_))
    }

    #[inline]
    pub fn is_html(&self, id: NodeId, name: &str) -> bool {
        self.element(id).is_some_and(|e| e.is(name))
    }

    pub fn add(&mut self, data: NodeData) -> NodeId {
        let id = self.nodes.len() as NodeId;
        let track_special = matches!(data, NodeData::Doctype(_) | NodeData::Comment(_));
        self.nodes.push(Node {
            parent: None,
            children: SmallVec::new(),
            data,
        });
        if track_special {
            self.special_spans.push(id);
        }
        id
    }

    /// Adds an element with its attributes directly into the flat arenas.
    pub fn add_element(
        &mut self,
        mut el: Element,
        attrs: impl IntoIterator<Item = Attr>,
    ) -> NodeId {
        let start = self.attrs.len() as u32;
        self.attrs.extend(attrs);
        el.attrs_start = start;
        el.attrs_len = self.attrs.len() as u32 - start;
        let ei = self.elements.len() as ElemId;
        self.elements.push(el);
        self.add(NodeData::Element(ei))
    }

    /// Adds a text node directly into the flat text arena.
    pub fn add_text(&mut self, text: String, spans: SmallVec<[Span; 2]>) -> NodeId {
        let ti = self.texts.len() as TextId;
        self.texts.push(TextData { text, spans });
        self.add(NodeData::Text(ti))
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
            NodeData::Element(ei) => {
                let e = &self.elements[*ei as usize];
                if let Some(t) = &e.start {
                    return t.span.start_usize();
                }
                let mut best: Option<usize> = None;
                for &c in &self.node(node).children {
                    if let Some(s) = self.start_of_shallow(c) {
                        best = Some(best.map_or(s, |b: usize| b.min(s)));
                    }
                }
                best.unwrap_or(e.anchor as usize)
            }
            NodeData::Text(ti) => self.texts[*ti as usize]
                .spans
                .first()
                .map_or(0, |s| s.start_usize()),
            NodeData::Comment(c) => c.span.map_or(0, Span::start_usize),
            NodeData::Doctype(d) => d.span.start_usize(),
            NodeData::Document => 0,
        }
    }

    fn start_of_shallow(&self, node: NodeId) -> Option<usize> {
        // An iterative walk for the first node with a source position.
        let mut best: Option<usize> = None;
        for n in self.descendants(node) {
            let s = match &self.node(n).data {
                NodeData::Element(ei) => self.elements[*ei as usize]
                    .start
                    .map(|t| t.span.start_usize()),
                NodeData::Text(ti) => self.texts[*ti as usize]
                    .spans
                    .first()
                    .map(|s| s.start_usize()),
                NodeData::Comment(c) => c.span.map(Span::start_usize),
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
                NodeData::Element(ei) => {
                    let el = &self.elements[*ei as usize];
                    let mut e = el.start.map_or(0, |t| t.span.end_usize());
                    if let Some(s) = el.end() {
                        e = e.max(s.end_usize());
                    }
                    e
                }
                NodeData::Text(ti) => self.texts[*ti as usize]
                    .spans
                    .iter()
                    .map(|s| s.end_usize())
                    .max()
                    .unwrap_or(0),
                NodeData::Comment(c) => c.span.map_or(0, Span::end_usize),
                NodeData::Doctype(d) => d.span.end_usize(),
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
        if let Some(end) = e.end() {
            return end.start_usize();
        }
        let mut end = e.start.map_or(e.anchor as usize, |t| t.span.end_usize());
        for &c in &self.node(node).children {
            end = end.max(self.end_of(c));
        }
        end
    }

    /// Where the element's content starts: after its start tag, else where it starts.
    pub fn content_start(&self, node: NodeId) -> usize {
        let e = self.el(node);
        match e.start {
            Some(t) => t.span.end_usize(),
            None => self.start_of(node),
        }
    }

    /// The node's outer range in the source.
    pub fn outer_range(&self, node: NodeId) -> Range<usize> {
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

#[cfg(test)]
mod size_tests {
    use super::*;
    use std::mem::size_of;

    #[test]
    fn struct_size_ceilings() {
        assert!(size_of::<Span>() <= 8, "Span: {}", size_of::<Span>());
        assert!(size_of::<TagSrc>() <= 16, "TagSrc: {}", size_of::<TagSrc>());
        assert!(
            size_of::<Option<TagSrc>>() <= 16,
            "Option<TagSrc>: {}",
            size_of::<Option<TagSrc>>()
        );
        assert!(
            size_of::<AttrSrc>() <= 28,
            "AttrSrc: {}",
            size_of::<AttrSrc>()
        );
        assert!(
            size_of::<Option<AttrSrc>>() <= 28,
            "Option<AttrSrc>: {}",
            size_of::<Option<AttrSrc>>()
        );
        assert!(size_of::<Attr>() <= 80, "Attr: {}", size_of::<Attr>());
        assert!(
            size_of::<Element>() <= 88,
            "Element: {}",
            size_of::<Element>()
        );
        assert!(
            size_of::<TextData>() <= 48,
            "TextData: {}",
            size_of::<TextData>()
        );
        assert!(
            size_of::<NodeData>() <= 16,
            "NodeData: {}",
            size_of::<NodeData>()
        );
        assert!(size_of::<Node>() <= 48, "Node: {}", size_of::<Node>());
        assert!(
            size_of::<crate::Op>() <= 32,
            "Op: {}",
            size_of::<crate::Op>()
        );
        assert!(
            size_of::<crate::html::ElementOp>() <= 128,
            "ElementOp: {}",
            size_of::<crate::html::ElementOp>()
        );
    }
}
