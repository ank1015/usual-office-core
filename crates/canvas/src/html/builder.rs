//! Tree construction (§13.2.6) with the scripting flag on, the current `select` rules (as
//! Chromium ships customizable `select`), and Chromium's depth rule (CANVAS-EL-003, -004).
//!
//! The tree builder and the tokenizer share one pass: the builder pulls a token, processes it,
//! and sets the tokenizer's state for raw-text elements. Every node records the source bytes it
//! came from. Nothing recurses.
//!
//! Where this differs from the standard (CANVAS-EL-004): no encoding sniffing, no scripts run,
//! and Chromium's rule that past 512 open elements a new element or comment goes into the
//! parent of the node it would have gone into. It also does not clone a selected `option` into
//! `selectedcontent` (a DOM step Chromium takes after parsing an option); and it keeps a text
//! node whole where Chromium splits text longer than 65,536 characters.

use std::collections::BTreeMap;

use super::names::{self, Scope};
use super::tokenizer::{CharClass, Doctype, Span, State, Tag, Token, Tokenizer};
use super::tree::{
    Attr, AttrSrc, DOCUMENT, Element, Namespace, NodeData, NodeId, Quirks, TagSrc, Tree,
};

/// Chromium's `kMaximumHTMLParserDOMTreeDepth`.
const MAX_DEPTH: usize = 512;

/// An index of the stack of open elements, so that no lookup walks it: each node's place on
/// it, and in stack order the open HTML elements of each name, the open elements that bound
/// each scope, and the open special elements.
#[derive(Debug, Default)]
struct OpenIndex {
    at: Vec<u32>,
    named: BTreeMap<String, Vec<NodeId>>,
    bounds: [Vec<NodeId>; 4],
    specials: Vec<NodeId>,
}

const OFF: u32 = u32::MAX;
const SCOPES: [Scope; 4] = [Scope::Default, Scope::ListItem, Scope::Button, Scope::Table];

fn scope_index(scope: Scope) -> usize {
    match scope {
        Scope::Default => 0,
        Scope::ListItem => 1,
        Scope::Button => 2,
        Scope::Table => 3,
    }
}

impl OpenIndex {
    fn place(&self, n: NodeId) -> Option<usize> {
        self.at
            .get(n as usize)
            .filter(|&&p| p != OFF)
            .map(|&p| p as usize)
    }

    fn set_place(&mut self, n: NodeId, p: Option<usize>) {
        let i = n as usize;
        if self.at.len() <= i {
            self.at.resize(i + 1, OFF);
        }
        self.at[i] = p.map_or(OFF, |p| u32::try_from(p).unwrap_or(OFF));
    }

    /// Adds (`add`) or removes `n`, at its place, to or from the lists `e` is on.
    fn list(&mut self, n: NodeId, e: &Element, add: bool) {
        let OpenIndex {
            at,
            named,
            bounds,
            specials,
        } = self;
        let p = at[n as usize];
        let update = |list: &mut Vec<NodeId>| {
            if add {
                if list.last().is_none_or(|&x| at[x as usize] < p) {
                    list.push(n);
                } else {
                    let k = list.partition_point(|&x| at[x as usize] < p);
                    list.insert(k, n);
                }
            } else if list.last() == Some(&n) {
                list.pop();
            } else {
                let k = list.partition_point(|&x| at[x as usize] < p);
                if list.get(k) == Some(&n) {
                    list.remove(k);
                }
            }
        };
        if e.ns == Namespace::Html {
            if let Some(list) = named.get_mut(&e.name) {
                update(list);
            } else if add {
                named.insert(e.name.clone(), vec![n]);
            }
        }
        for (scope, list) in SCOPES.iter().zip(bounds.iter_mut()) {
            if names::bounds_scope(*scope, e.ns, &e.name) {
                update(list);
            }
        }
        if names::is_special(e.ns, &e.name) {
            update(specials);
        }
    }

    fn last_named(&self, name: &str) -> Option<NodeId> {
        self.named.get(name).and_then(|v| v.last().copied())
    }

    /// Is `n` open with no element bounding `scope` above it?
    fn in_scope(&self, scope: Scope, n: NodeId) -> bool {
        let Some(p) = self.place(n) else {
            return false;
        };
        self.bounds[scope_index(scope)]
            .last()
            .and_then(|&b| self.place(b))
            .is_none_or(|b| b <= p)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Mode {
    Initial,
    BeforeHtml,
    BeforeHead,
    InHead,
    AfterHead,
    InBody,
    Text,
    InTable,
    InTableText,
    InCaption,
    InColumnGroup,
    InTableBody,
    InRow,
    InCell,
    InTemplate,
    AfterBody,
    InFrameset,
    AfterFrameset,
    AfterAfterBody,
    AfterAfterFrameset,
}

#[derive(Debug, Clone)]
enum Fmt {
    Marker,
    El(NodeId),
}

/// The element an HTML fragment is parsed in the context of (§13.4).
#[derive(Debug, Clone)]
pub struct FragmentContext {
    pub ns: Namespace,
    pub name: String,
    /// A `MathML` `annotation-xml` that is an HTML integration point.
    pub html_integration: bool,
    /// The context element or an ancestor is a `form`.
    pub in_form: bool,
    /// The quirks mode of the document the fragment goes into.
    pub quirks: Quirks,
}

enum Next {
    Done,
    /// Process the token again in this mode (the current mode was set first when the standard
    /// says to switch).
    Again(Mode, Token),
}

#[derive(Debug)]
struct Builder<'a> {
    tok: Tokenizer<'a>,
    src: &'a [u8],
    len: usize,
    tree: Tree,
    mode: Mode,
    orig_mode: Mode,
    template_modes: Vec<Mode>,
    open: Vec<NodeId>,
    index: OpenIndex,
    active: Vec<Fmt>,
    head: Option<NodeId>,
    form: Option<NodeId>,
    frameset_ok: bool,
    foster: bool,
    pending_table: Vec<(String, Span, CharClass)>,
    ignore_lf: bool,
    /// The fragment case's context element (a node outside the tree).
    context: Option<NodeId>,
    /// The current token's start and the next creation number.
    anchor: usize,
    seq: u32,
    /// The current end tag's name and span, for giving the element it closes its end tag.
    end_tag: Option<(String, Span)>,
    /// Elements made so far, and how many may be made before the parse stops.
    made: usize,
    cap: usize,
}

/// Parses a whole document.
pub fn parse_document(source: &str) -> Tree {
    parse_document_capped(source, usize::MAX).unwrap_or_default()
}

/// Parses a whole document, stopping as soon as it has made more than `cap` elements (`None`).
pub(crate) fn parse_document_capped(source: &str, cap: usize) -> Option<Tree> {
    let mut b = Builder::new(source);
    b.cap = cap;
    b.run();
    (b.made <= cap).then_some(b.tree)
}

/// Parses a fragment in the context of an element. The result's nodes are the children of the
/// root `html` element of the returned tree.
pub fn parse_fragment(source: &str, ctx: &FragmentContext) -> Tree {
    parse_fragment_capped(source, ctx, usize::MAX).unwrap_or_default()
}

/// [`parse_fragment`], stopping as [`parse_document_capped`] does.
pub(crate) fn parse_fragment_capped(
    source: &str,
    ctx: &FragmentContext,
    cap: usize,
) -> Option<Tree> {
    let mut b = Builder::new(source);
    b.cap = cap;
    b.tree.quirks = ctx.quirks;
    let context = b.tree.add(NodeData::Element(Box::new(Element {
        ns: ctx.ns,
        name: ctx.name.clone(),
        attrs: Vec::new(),
        id: 0,
        start: None,
        end: None,
        strays: Vec::new(),
        anchor: 0,
        seq: 0,
        closed_at: 0,
        html_integration: ctx.html_integration,
    })));
    b.context = Some(context);
    if ctx.ns == Namespace::Html {
        b.tok.state = match ctx.name.as_str() {
            "title" | "textarea" => State::Rcdata,
            "style" | "xmp" | "iframe" | "noembed" | "noframes" | "noscript" => State::Rawtext,
            "script" => State::ScriptData,
            "plaintext" => State::Plaintext,
            _ => State::Data,
        };
    }
    // No start tag has come from this tokenizer, so no end tag is appropriate: in a `script`
    // or `style` context, `</script>` is text (§13.2.5, "appropriate end tag").
    let root = b.create(Namespace::Html, "html".into(), None);
    b.tree.insert(DOCUMENT, None, root);
    b.open_push(root);
    if ctx.ns == Namespace::Html && ctx.name == "template" {
        b.template_modes.push(Mode::InTemplate);
    }
    if ctx.in_form {
        let form = b.create(Namespace::Html, "form".into(), None);
        b.form = Some(form);
    }
    b.reset_mode();
    b.run();
    (b.made <= cap).then_some(b.tree)
}

fn is_space_text(text: &str) -> bool {
    text.bytes()
        .all(|c| matches!(c, b'\t' | b'\n' | 0x0C | b'\r' | b' '))
}

impl<'a> Builder<'a> {
    fn new(source: &'a str) -> Self {
        Builder {
            tok: Tokenizer::new(source),
            src: source.as_bytes(),
            len: source.len(),
            tree: Tree::new(),
            mode: Mode::Initial,
            orig_mode: Mode::Initial,
            template_modes: Vec::new(),
            open: Vec::new(),
            index: OpenIndex::default(),
            active: Vec::new(),
            head: None,
            form: None,
            frameset_ok: true,
            foster: false,
            pending_table: Vec::new(),
            ignore_lf: false,
            context: None,
            anchor: 0,
            seq: 0,
            end_tag: None,
            made: 0,
            cap: usize::MAX,
        }
    }

    fn run(&mut self) {
        loop {
            self.tok.allow_cdata = self
                .adjusted_current()
                .is_some_and(|n| self.tree.el(n).ns != Namespace::Html);
            let mut token = self.tok.next_token();
            self.anchor = match &token {
                Token::Doctype(d) => d.span.start,
                Token::StartTag(t) | Token::EndTag(t) => t.span.start,
                Token::Comment { span, .. } | Token::Chars { span, .. } => span.start,
                Token::Eof { at } => *at,
            };
            self.seq = 0;
            self.end_tag = match &token {
                Token::EndTag(t) => Some((t.name.clone(), t.span.clone())),
                _ => None,
            };
            if self.ignore_lf {
                self.ignore_lf = false;
                if let Token::Chars { text, span, class } = &mut token
                    && text.starts_with('\n')
                {
                    text.remove(0);
                    let src = self.src;
                    span.start += if src.get(span.start..span.start + 2) == Some(b"\r\n") {
                        2
                    } else {
                        1
                    };
                    if text.is_empty() {
                        continue;
                    }
                    let _ = class;
                }
            }
            let eof = matches!(token, Token::Eof { .. });
            self.dispatch(token);
            if eof || self.made > self.cap {
                break;
            }
        }
        // Stop parsing: everything still open closes at the end.
        while let Some(n) = self.open_pop() {
            self.tree.el_mut(n).closed_at = self.len;
        }
    }

    // ----- the stack and the tree -----

    fn current(&self) -> Option<NodeId> {
        self.open.last().copied()
    }

    fn adjusted_current(&self) -> Option<NodeId> {
        if self.open.len() == 1 && self.context.is_some() {
            return self.context;
        }
        self.current()
    }

    fn el(&self, n: NodeId) -> &Element {
        self.tree.el(n)
    }

    fn is(&self, n: NodeId, name: &str) -> bool {
        self.tree.is_html(n, name)
    }

    fn current_is(&self, name: &str) -> bool {
        self.current().is_some_and(|n| self.is(n, name))
    }

    fn current_is_any(&self, names: &[&str]) -> bool {
        self.current()
            .is_some_and(|n| names.iter().any(|x| self.is(n, x)))
    }

    fn create(&mut self, ns: Namespace, name: String, tag: Option<&Tag>) -> NodeId {
        self.made += 1;
        let mut attrs = Vec::new();
        let mut start = None;
        if let Some(tag) = tag {
            for a in &tag.attrs {
                attrs.push(Attr {
                    name: a.name.clone(),
                    prefix: None,
                    value: a.value.clone(),
                    src: Some(AttrSrc {
                        tag: tag.span.start,
                        span: a.span.clone(),
                        name_span: a.name_span.clone(),
                        value_span: a.value_span.clone(),
                        quote: a.quote,
                    }),
                });
            }
            start = Some(TagSrc {
                span: tag.span.clone(),
                attrs_end: tag.attrs_end,
                self_closing: tag.self_closing,
            });
        }
        let html_integration = ns == Namespace::Mathml
            && name == "annotation-xml"
            && attrs.iter().any(|a| {
                a.name == "encoding"
                    && (a.value.eq_ignore_ascii_case("text/html")
                        || a.value.eq_ignore_ascii_case("application/xhtml+xml"))
            });
        let seq = self.seq;
        self.seq += 1;
        self.tree.add(NodeData::Element(Box::new(Element {
            ns,
            name,
            attrs,
            id: 0,
            start,
            end: None,
            strays: Vec::new(),
            anchor: self.anchor,
            seq,
            closed_at: self.len,
            html_integration,
        })))
    }

    /// A copy of a formatting element, for reconstruction and the adoption agency algorithm:
    /// implied, with the attributes of the token that made the original.
    fn clone_element(&mut self, of: NodeId) -> NodeId {
        let e = self.el(of);
        let ns = e.ns;
        let name = e.name.clone();
        let attrs: Vec<Attr> = e
            .attrs
            .iter()
            .map(|a| Attr {
                src: None,
                ..a.clone()
            })
            .collect();
        let n = self.create(ns, name, None);
        self.tree.el_mut(n).attrs = attrs;
        n
    }

    /// The appropriate place for inserting a node (§13.2.6.1).
    fn place(&self, override_target: Option<NodeId>) -> (NodeId, Option<NodeId>, bool) {
        let target = override_target
            .or_else(|| self.current())
            .unwrap_or(DOCUMENT);
        if self.foster
            && ["table", "tbody", "tfoot", "thead", "tr"]
                .iter()
                .any(|t| self.is(target, t))
        {
            let last = |name| {
                self.index
                    .last_named(name)
                    .and_then(|n| self.index.place(n))
            };
            let (last_template, last_table) = (last("template"), last("table"));
            if let Some(t) = last_template
                && last_table.is_none_or(|tb| t > tb)
            {
                return (self.open[t], None, true);
            }
            let Some(tb) = last_table else {
                return (self.open[0], None, true);
            };
            let table = self.open[tb];
            if let Some(parent) = self.tree.node(table).parent {
                return (parent, Some(table), true);
            }
            return (self.open[tb - 1], None, true);
        }
        (target, None, false)
    }

    /// Inserts an element or comment at the appropriate place, with Chromium's depth rule.
    fn insert_node(&mut self, node: NodeId, override_target: Option<NodeId>) {
        let (mut parent, before, fostered) = self.place(override_target);
        if !fostered
            && before.is_none()
            && self.open.len() > MAX_DEPTH
            && let Some(up) = self.tree.node(parent).parent
        {
            parent = up;
        }
        self.tree.insert(parent, before, node);
    }

    fn insert_element(&mut self, ns: Namespace, name: String, tag: Option<&Tag>) -> NodeId {
        let n = self.create(ns, name, tag);
        self.insert_node(n, None);
        self.open_push(n);
        n
    }

    fn insert_html(&mut self, tag: &Tag) -> NodeId {
        self.insert_element(Namespace::Html, tag.name.clone(), Some(tag))
    }

    /// Inserts an implied HTML element (no tag of its own).
    fn insert_implied(&mut self, name: &str) -> NodeId {
        self.insert_element(Namespace::Html, name.to_string(), None)
    }

    fn insert_html_and_pop(&mut self, tag: &Tag) {
        self.insert_html(tag);
        self.pop();
    }

    fn insert_foreign(&mut self, ns: Namespace, tag: &Tag) -> NodeId {
        let name = if ns == Namespace::Svg {
            names::svg_tag_name(&tag.name).map_or_else(|| tag.name.clone(), str::to_string)
        } else {
            tag.name.clone()
        };
        let n = self.create(ns, name, Some(tag));
        adjust_foreign_attrs(self.tree.el_mut(n), ns);
        self.insert_node(n, None);
        self.open_push(n);
        n
    }

    fn insert_chars(&mut self, text: &str, span: &Span) {
        let (parent, before, _) = self.place(None);
        if parent == DOCUMENT {
            return;
        }
        let prev = match before {
            Some(b) => {
                let i = self.tree.index_in_parent(parent, b).unwrap_or(0);
                if i == 0 {
                    None
                } else {
                    Some(self.tree.node(parent).children[i - 1])
                }
            }
            None => self.tree.node(parent).children.last().copied(),
        };
        if let Some(p) = prev
            && let NodeData::Text { text: t, spans } = &mut self.tree.node_mut(p).data
        {
            t.push_str(text);
            match spans.last_mut() {
                Some(last) if last.end == span.start => last.end = span.end,
                _ => spans.push(span.clone()),
            }
            return;
        }
        let node = self.tree.add(NodeData::Text {
            text: text.to_string(),
            spans: vec![span.clone()],
        });
        self.tree.insert(parent, before, node);
    }

    fn insert_comment(&mut self, text: String, span: Span, at: Option<NodeId>) {
        let node = self.tree.add(NodeData::Comment {
            text,
            span: Some(span),
        });
        match at {
            Some(parent) => self.tree.insert(parent, None, node),
            None => self.insert_node(node, None),
        }
    }

    fn pop(&mut self) -> Option<NodeId> {
        let n = self.open_pop()?;
        self.closed(n);
        Some(n)
    }

    /// Records where an element popped while processing the current token closed.
    fn closed(&mut self, n: NodeId) {
        let anchor = self.anchor;
        let end_tag = self.end_tag.clone();
        let e = self.tree.el_mut(n);
        e.closed_at = anchor;
        if let Some((name, span)) = end_tag
            && e.end.is_none()
            && e.name.eq_ignore_ascii_case(&name)
        {
            e.end = Some(span);
            self.end_tag = None;
        }
    }

    fn pop_until(&mut self, pred: impl Fn(&Self, NodeId) -> bool) {
        while let Some(n) = self.pop() {
            if pred(self, n) {
                break;
            }
        }
    }

    fn pop_until_named(&mut self, name: &str) {
        self.pop_until(|b, n| b.is(n, name));
    }

    fn remove_from_stack(&mut self, node: NodeId) {
        if let Some(i) = self.index.place(node) {
            self.open_remove(i);
            self.closed(node);
        }
    }

    fn open_push(&mut self, n: NodeId) {
        self.index.set_place(n, Some(self.open.len()));
        self.index.list(n, self.tree.el(n), true);
        self.open.push(n);
    }

    fn open_pop(&mut self) -> Option<NodeId> {
        let n = *self.open.last()?;
        self.open_remove(self.open.len() - 1);
        Some(n)
    }

    fn open_remove(&mut self, i: usize) -> NodeId {
        let n = self.open[i];
        self.index.list(n, self.tree.el(n), false);
        self.index.set_place(n, None);
        self.open.remove(i);
        for (j, &m) in self.open.iter().enumerate().skip(i) {
            self.index.set_place(m, Some(j));
        }
        n
    }

    fn open_insert(&mut self, i: usize, n: NodeId) {
        self.open.insert(i, n);
        for (j, &m) in self.open.iter().enumerate().skip(i) {
            self.index.set_place(m, Some(j));
        }
        self.index.list(n, self.tree.el(n), true);
    }

    fn open_set(&mut self, i: usize, n: NodeId) {
        let old = self.open[i];
        self.index.list(old, self.tree.el(old), false);
        self.index.set_place(old, None);
        self.open[i] = n;
        self.index.set_place(n, Some(i));
        self.index.list(n, self.tree.el(n), true);
    }

    /// Is an HTML element of this name open?
    fn html_open(&self, name: &str) -> bool {
        self.index.last_named(name).is_some()
    }

    fn in_scope(&self, scope: Scope, name: &str) -> bool {
        self.index
            .last_named(name)
            .is_some_and(|n| self.index.in_scope(scope, n))
    }

    fn template_on_stack(&self) -> bool {
        self.html_open("template")
    }

    fn generate_implied_end(&mut self, except: Option<&str>) {
        while let Some(n) = self.current() {
            let e = self.el(n);
            if e.ns == Namespace::Html
                && names::implied_end(&e.name)
                && except != Some(e.name.as_str())
            {
                self.pop();
            } else {
                break;
            }
        }
    }

    fn generate_implied_end_thorough(&mut self) {
        while let Some(n) = self.current() {
            let e = self.el(n);
            if e.ns == Namespace::Html && names::implied_end_thorough(&e.name) {
                self.pop();
            } else {
                break;
            }
        }
    }

    fn close_p(&mut self) {
        self.generate_implied_end(Some("p"));
        self.pop_until_named("p");
    }

    fn close_p_in_button_scope(&mut self) {
        if self.in_scope(Scope::Button, "p") {
            self.close_p();
        }
    }

    fn clear_to_marker(&mut self) {
        while let Some(entry) = self.active.pop() {
            if matches!(entry, Fmt::Marker) {
                break;
            }
        }
    }

    fn push_formatting(&mut self, node: NodeId) {
        // Noah's Ark: at most three equal elements after the last marker.
        let mut same = Vec::new();
        for (i, entry) in self.active.iter().enumerate().rev() {
            match entry {
                Fmt::Marker => break,
                Fmt::El(m) => {
                    let (a, b) = (self.el(*m), self.el(node));
                    if a.ns == b.ns && a.name == b.name && same_attrs(&a.attrs, &b.attrs) {
                        same.push(i);
                    }
                }
            }
        }
        if same.len() >= 3
            && let Some(&earliest) = same.last()
        {
            self.tree.ark.push(node);
            for &i in &same {
                if let Fmt::El(m) = &self.active[i] {
                    self.tree.ark.push(*m);
                }
            }
            self.active.remove(earliest);
        }
        self.active.push(Fmt::El(node));
    }

    fn active_position(&self, node: NodeId) -> Option<usize> {
        self.active
            .iter()
            .position(|e| matches!(e, Fmt::El(n) if *n == node))
    }

    fn reconstruct_formatting(&mut self) {
        let Some(last) = self.active.last() else {
            return;
        };
        match last {
            Fmt::Marker => return,
            Fmt::El(n) if self.index.place(*n).is_some() => return,
            Fmt::El(_) => {}
        }
        let mut i = self.active.len() - 1;
        while i > 0 {
            match &self.active[i - 1] {
                Fmt::Marker => break,
                Fmt::El(n) if self.index.place(*n).is_some() => break,
                Fmt::El(_) => i -= 1,
            }
        }
        while i < self.active.len() {
            let Fmt::El(old) = self.active[i] else { break };
            let new = self.clone_element(old);
            self.insert_node(new, None);
            self.open_push(new);
            self.active[i] = Fmt::El(new);
            i += 1;
        }
    }

    /// The adoption agency algorithm (§13.2.6.4.7). Returns false for "any other end tag".
    #[allow(clippy::too_many_lines)]
    fn adoption_agency(&mut self, subject: &str) -> bool {
        if let Some(cur) = self.current()
            && self.is(cur, subject)
            && self.active_position(cur).is_none()
        {
            self.pop();
            return true;
        }
        for _ in 0..8 {
            // The formatting element: the last one named `subject` after the last marker.
            let mut fe = None;
            for entry in self.active.iter().rev() {
                match entry {
                    Fmt::Marker => break,
                    Fmt::El(n) if self.is(*n, subject) => {
                        fe = Some(*n);
                        break;
                    }
                    Fmt::El(_) => {}
                }
            }
            let Some(fe) = fe else { return false };
            let Some(fe_index) = self.index.place(fe) else {
                if let Some(p) = self.active_position(fe) {
                    self.active.remove(p);
                }
                return true;
            };
            if !self.index.in_scope(Scope::Default, fe) {
                return true;
            }
            let specials = &self.index.specials;
            let furthest = specials
                .get(
                    specials
                        .partition_point(|&n| self.index.place(n).is_some_and(|p| p <= fe_index)),
                )
                .copied();
            let Some(furthest) = furthest else {
                while let Some(n) = self.open_pop() {
                    self.closed(n);
                    if n == fe {
                        break;
                    }
                }
                if let Some(p) = self.active_position(fe) {
                    self.active.remove(p);
                }
                return true;
            };
            let common = self.open[fe_index - 1];
            let mut bookmark = self.active_position(fe).unwrap_or(0);
            let mut last = furthest;
            let mut index = self.index.place(furthest).unwrap_or(0);
            let mut inner = 0;
            loop {
                inner += 1;
                index -= 1;
                let node = self.open[index];
                if node == fe {
                    break;
                }
                let mut in_active = self.active_position(node);
                if inner > 3
                    && let Some(p) = in_active
                {
                    self.active.remove(p);
                    if p < bookmark {
                        bookmark -= 1;
                    }
                    in_active = None;
                }
                let Some(p) = in_active else {
                    self.open_remove(index);
                    self.closed(node);
                    continue;
                };
                let new = self.clone_element(node);
                self.active[p] = Fmt::El(new);
                self.open_set(index, new);
                if last == furthest {
                    bookmark = p + 1;
                }
                self.tree.detach(last);
                self.tree.insert(new, None, last);
                last = new;
            }
            self.tree.detach(last);
            let (parent, before, _) = self.place(Some(common));
            self.tree.insert(parent, before, last);
            let new = self.clone_element(fe);
            let children = std::mem::take(&mut self.tree.node_mut(furthest).children);
            for &c in &children {
                self.tree.node_mut(c).parent = Some(new);
            }
            self.tree.node_mut(new).children = children;
            self.tree.insert(furthest, None, new);
            if let Some(p) = self.active_position(fe) {
                self.active.remove(p);
                if p < bookmark {
                    bookmark -= 1;
                }
            }
            let bookmark = bookmark.min(self.active.len());
            self.active.insert(bookmark, Fmt::El(new));
            if let Some(i) = self.index.place(fe) {
                self.open_remove(i);
                self.closed(fe);
            }
            let f = self.index.place(furthest).unwrap_or(self.open.len() - 1);
            self.open_insert(f + 1, new);
        }
        true
    }

    fn reset_mode(&mut self) {
        for i in (0..self.open.len()).rev() {
            let last = i == 0;
            let mut node = self.open[i];
            if last && let Some(c) = self.context {
                node = c;
            }
            let e = self.el(node);
            if e.ns == Namespace::Html {
                let mode = match e.name.as_str() {
                    "td" | "th" if !last => Some(Mode::InCell),
                    "tr" => Some(Mode::InRow),
                    "tbody" | "thead" | "tfoot" => Some(Mode::InTableBody),
                    "caption" => Some(Mode::InCaption),
                    "colgroup" => Some(Mode::InColumnGroup),
                    "table" => Some(Mode::InTable),
                    "template" => Some(*self.template_modes.last().unwrap_or(&Mode::InBody)),
                    "head" if !last => Some(Mode::InHead),
                    "body" => Some(Mode::InBody),
                    "frameset" => Some(Mode::InFrameset),
                    "html" => Some(if self.head.is_none() {
                        Mode::BeforeHead
                    } else {
                        Mode::AfterHead
                    }),
                    _ => None,
                };
                if let Some(mode) = mode {
                    self.mode = mode;
                    return;
                }
            }
            if last {
                self.mode = Mode::InBody;
                return;
            }
        }
        self.mode = Mode::InBody;
    }

    fn raw_text(&mut self, tag: &Tag, state: State) {
        self.insert_html(tag);
        self.tok.state = state;
        self.orig_mode = self.mode;
        self.mode = Mode::Text;
    }

    fn clear_to_context(&mut self, names: &[&str]) {
        while let Some(n) = self.current() {
            if names.iter().any(|x| self.is(n, x)) {
                break;
            }
            self.pop();
        }
    }

    // ----- dispatch -----

    fn dispatch(&mut self, mut token: Token) {
        let mut mode = self.mode;
        loop {
            let html_rules = match self.adjusted_current() {
                None => true,
                Some(n) => {
                    let e = self.el(n);
                    let text_point = e.ns == Namespace::Mathml
                        && matches!(e.name.as_str(), "mi" | "mo" | "mn" | "ms" | "mtext");
                    let html_point = e.html_integration
                        || (e.ns == Namespace::Svg
                            && matches!(e.name.as_str(), "foreignObject" | "desc" | "title"));
                    e.ns == Namespace::Html
                        || (text_point
                            && match &token {
                                Token::StartTag(t) => t.name != "mglyph" && t.name != "malignmark",
                                Token::Chars { .. } => true,
                                _ => false,
                            })
                        || (e.ns == Namespace::Mathml
                            && e.name == "annotation-xml"
                            && matches!(&token, Token::StartTag(t) if t.name == "svg"))
                        || (html_point && matches!(token, Token::StartTag(_) | Token::Chars { .. }))
                        || matches!(token, Token::Eof { .. })
                }
            };
            let next = if html_rules {
                self.step(mode, token)
            } else {
                self.foreign(token)
            };
            match next {
                Next::Done => return,
                Next::Again(m, t) => {
                    mode = m;
                    token = t;
                }
            }
        }
    }

    /// Switches to `mode` and reprocesses.
    fn switch(&mut self, mode: Mode, token: Token) -> Next {
        self.mode = mode;
        Next::Again(mode, token)
    }

    #[allow(clippy::too_many_lines)]
    fn step(&mut self, mode: Mode, token: Token) -> Next {
        match mode {
            Mode::Initial => self.initial(token),
            Mode::BeforeHtml => self.before_html(token),
            Mode::BeforeHead => self.before_head(token),
            Mode::InHead => self.in_head(token),
            Mode::AfterHead => self.after_head(token),
            Mode::InBody => self.in_body(token),
            Mode::Text => self.text(token),
            Mode::InTable => self.in_table(token),
            Mode::InTableText => self.in_table_text(token),
            Mode::InCaption => self.in_caption(token),
            Mode::InColumnGroup => self.in_column_group(token),
            Mode::InTableBody => self.in_table_body(token),
            Mode::InRow => self.in_row(token),
            Mode::InCell => self.in_cell(token),
            Mode::InTemplate => self.in_template(token),
            Mode::AfterBody => self.after_body(token),
            Mode::InFrameset => self.in_frameset(token),
            Mode::AfterFrameset => self.after_frameset(token),
            Mode::AfterAfterBody => self.after_after_body(token),
            Mode::AfterAfterFrameset => self.after_after_frameset(token),
        }
    }

    fn initial(&mut self, token: Token) -> Next {
        match token {
            Token::Chars {
                class: CharClass::Space,
                ..
            } => Next::Done,
            Token::Comment { text, span } => {
                self.insert_comment(text, span, Some(DOCUMENT));
                Next::Done
            }
            Token::Doctype(d) => {
                self.tree.quirks = quirks_of(&d);
                let node = self.tree.add(NodeData::Doctype {
                    name: d.name.clone().unwrap_or_default(),
                    public_id: d.public_id.clone().unwrap_or_default(),
                    system_id: d.system_id.clone().unwrap_or_default(),
                    span: d.span.clone(),
                });
                self.tree.insert(DOCUMENT, None, node);
                self.mode = Mode::BeforeHtml;
                Next::Done
            }
            token => {
                self.tree.quirks = Quirks::Quirks;
                self.switch(Mode::BeforeHtml, token)
            }
        }
    }

    fn before_html(&mut self, token: Token) -> Next {
        match token {
            Token::Doctype(_)
            | Token::Chars {
                class: CharClass::Space,
                ..
            } => Next::Done,
            Token::Comment { text, span } => {
                self.insert_comment(text, span, Some(DOCUMENT));
                Next::Done
            }
            Token::StartTag(t) if t.name == "html" => {
                let n = self.create(Namespace::Html, "html".into(), Some(&t));
                self.tree.insert(DOCUMENT, None, n);
                self.open_push(n);
                self.mode = Mode::BeforeHead;
                Next::Done
            }
            Token::EndTag(t) if !matches!(t.name.as_str(), "head" | "body" | "html" | "br") => {
                Next::Done
            }
            token => {
                let n = self.create(Namespace::Html, "html".into(), None);
                self.tree.insert(DOCUMENT, None, n);
                self.open_push(n);
                self.switch(Mode::BeforeHead, token)
            }
        }
    }

    fn before_head(&mut self, token: Token) -> Next {
        match token {
            Token::Chars {
                class: CharClass::Space,
                ..
            }
            | Token::Doctype(_) => Next::Done,
            Token::Comment { text, span } => {
                self.insert_comment(text, span, None);
                Next::Done
            }
            Token::StartTag(t) if t.name == "html" => self.in_body(Token::StartTag(t)),
            Token::StartTag(t) if t.name == "head" => {
                let n = self.insert_html(&t);
                self.head = Some(n);
                self.mode = Mode::InHead;
                Next::Done
            }
            Token::EndTag(t) if !matches!(t.name.as_str(), "head" | "body" | "html" | "br") => {
                Next::Done
            }
            token => {
                let n = self.insert_implied("head");
                self.tree.head_implied_at = Some(self.anchor);
                self.head = Some(n);
                self.switch(Mode::InHead, token)
            }
        }
    }

    fn in_head(&mut self, token: Token) -> Next {
        match token {
            Token::Chars {
                text,
                span,
                class: CharClass::Space,
            } => {
                self.insert_chars(&text, &span);
                Next::Done
            }
            Token::Comment { text, span } => {
                self.insert_comment(text, span, None);
                Next::Done
            }
            Token::Doctype(_) => Next::Done,
            Token::StartTag(t) => match t.name.as_str() {
                "html" => self.in_body(Token::StartTag(t)),
                "base" | "basefont" | "bgsound" | "link" | "meta" => {
                    self.insert_html_and_pop(&t);
                    Next::Done
                }
                "title" => {
                    self.raw_text(&t, State::Rcdata);
                    Next::Done
                }
                "noscript" | "noframes" | "style" => {
                    self.raw_text(&t, State::Rawtext);
                    Next::Done
                }
                "script" => {
                    self.raw_text(&t, State::ScriptData);
                    Next::Done
                }
                "template" => {
                    self.insert_html(&t);
                    self.active.push(Fmt::Marker);
                    self.frameset_ok = false;
                    self.mode = Mode::InTemplate;
                    self.template_modes.push(Mode::InTemplate);
                    Next::Done
                }
                "head" => Next::Done,
                _ => self.leave_head(Token::StartTag(t)),
            },
            Token::EndTag(t) => match t.name.as_str() {
                "head" => {
                    self.pop();
                    self.mode = Mode::AfterHead;
                    Next::Done
                }
                "body" | "html" | "br" => self.leave_head(Token::EndTag(t)),
                "template" => {
                    if self.template_on_stack() {
                        self.generate_implied_end_thorough();
                        self.pop_until_named("template");
                        self.clear_to_marker();
                        self.template_modes.pop();
                        self.reset_mode();
                    }
                    Next::Done
                }
                _ => Next::Done,
            },
            token => self.leave_head(token),
        }
    }

    fn leave_head(&mut self, token: Token) -> Next {
        self.pop();
        self.switch(Mode::AfterHead, token)
    }

    fn after_head(&mut self, token: Token) -> Next {
        match token {
            Token::Chars {
                text,
                span,
                class: CharClass::Space,
            } => {
                self.insert_chars(&text, &span);
                Next::Done
            }
            Token::Comment { text, span } => {
                self.insert_comment(text, span, None);
                Next::Done
            }
            Token::Doctype(_) => Next::Done,
            Token::StartTag(t) => match t.name.as_str() {
                "html" => self.in_body(Token::StartTag(t)),
                "body" => {
                    self.insert_html(&t);
                    self.frameset_ok = false;
                    self.mode = Mode::InBody;
                    Next::Done
                }
                "frameset" => {
                    self.insert_html(&t);
                    self.mode = Mode::InFrameset;
                    Next::Done
                }
                "base" | "basefont" | "bgsound" | "link" | "meta" | "noframes" | "script"
                | "style" | "template" | "title" => {
                    let head = self.head;
                    if let Some(h) = head {
                        self.open_push(h);
                    }
                    let r = self.in_head(Token::StartTag(t));
                    if let Some(h) = head
                        && let Some(i) = self.index.place(h)
                    {
                        self.open_remove(i);
                    }
                    r
                }
                "head" => Next::Done,
                _ => self.implied_body(Token::StartTag(t)),
            },
            Token::EndTag(t) => match t.name.as_str() {
                "template" => self.in_head(Token::EndTag(t)),
                "body" | "html" | "br" => self.implied_body(Token::EndTag(t)),
                _ => Next::Done,
            },
            token => self.implied_body(token),
        }
    }

    fn implied_body(&mut self, token: Token) -> Next {
        self.insert_implied("body");
        self.switch(Mode::InBody, token)
    }

    fn merge_attrs(&mut self, node: NodeId, tag: &Tag) {
        let mut added = Vec::new();
        {
            let e = self.tree.el(node);
            for a in &tag.attrs {
                if !e.attrs.iter().any(|x| x.name == a.name) {
                    added.push(Attr {
                        name: a.name.clone(),
                        prefix: None,
                        value: a.value.clone(),
                        src: Some(AttrSrc {
                            tag: tag.span.start,
                            span: a.span.clone(),
                            name_span: a.name_span.clone(),
                            value_span: a.value_span.clone(),
                            quote: a.quote,
                        }),
                    });
                }
            }
        }
        let e = self.tree.el_mut(node);
        e.attrs.extend(added);
        e.strays.push(TagSrc {
            span: tag.span.clone(),
            attrs_end: tag.attrs_end,
            self_closing: tag.self_closing,
        });
    }

    #[allow(clippy::too_many_lines)]
    fn in_body(&mut self, token: Token) -> Next {
        match token {
            Token::Chars {
                class: CharClass::Null,
                ..
            }
            | Token::Doctype(_) => Next::Done,
            Token::Chars { text, span, class } => {
                self.reconstruct_formatting();
                self.insert_chars(&text, &span);
                if class == CharClass::Other {
                    self.frameset_ok = false;
                }
                Next::Done
            }
            Token::Comment { text, span } => {
                self.insert_comment(text, span, None);
                Next::Done
            }
            Token::Eof { .. } => {
                if self.template_modes.is_empty() {
                    Next::Done
                } else {
                    self.in_template(token)
                }
            }
            Token::StartTag(t) => self.in_body_start(t),
            Token::EndTag(t) => self.in_body_end(t),
        }
    }

    #[allow(clippy::too_many_lines)]
    fn in_body_start(&mut self, t: Tag) -> Next {
        match t.name.as_str() {
            "html" => {
                if !self.template_on_stack()
                    && let Some(&root) = self.open.first()
                {
                    self.merge_attrs(root, &t);
                }
            }
            "base" | "basefont" | "bgsound" | "link" | "meta" | "noframes" | "script" | "style"
            | "template" | "title" => return self.in_head(Token::StartTag(t)),
            "body" => {
                if self.open.len() > 1 && self.is(self.open[1], "body") && !self.template_on_stack()
                {
                    self.frameset_ok = false;
                    let body = self.open[1];
                    self.merge_attrs(body, &t);
                }
            }
            "frameset" => {
                if self.open.len() > 1 && self.is(self.open[1], "body") && self.frameset_ok {
                    let body = self.open[1];
                    self.tree.detach(body);
                    while self.open.len() > 1 {
                        self.pop();
                    }
                    self.insert_html(&t);
                    self.mode = Mode::InFrameset;
                }
            }
            "address" | "article" | "aside" | "blockquote" | "center" | "details" | "dialog"
            | "dir" | "div" | "dl" | "fieldset" | "figcaption" | "figure" | "footer" | "header"
            | "hgroup" | "main" | "menu" | "nav" | "ol" | "p" | "search" | "section"
            | "summary" | "ul" => {
                self.close_p_in_button_scope();
                self.insert_html(&t);
            }
            "h1" | "h2" | "h3" | "h4" | "h5" | "h6" => {
                self.close_p_in_button_scope();
                if self.current_is_any(&["h1", "h2", "h3", "h4", "h5", "h6"]) {
                    self.pop();
                }
                self.insert_html(&t);
            }
            "pre" | "listing" => {
                self.close_p_in_button_scope();
                self.insert_html(&t);
                self.ignore_lf = true;
                self.frameset_ok = false;
            }
            "form" => {
                let tpl = self.template_on_stack();
                if self.form.is_none() || tpl {
                    self.close_p_in_button_scope();
                    let n = self.insert_html(&t);
                    if !tpl {
                        self.form = Some(n);
                    }
                }
            }
            "li" | "dd" | "dt" => {
                self.frameset_ok = false;
                let targets: &[&str] = if t.name == "li" {
                    &["li"]
                } else {
                    &["dd", "dt"]
                };
                for i in (0..self.open.len()).rev() {
                    let node = self.open[i];
                    if let Some(&name) = targets.iter().find(|x| self.is(node, x)) {
                        self.generate_implied_end(Some(name));
                        self.pop_until_named(name);
                        break;
                    }
                    let e = self.el(node);
                    if names::is_special(e.ns, &e.name)
                        && !(e.ns == Namespace::Html
                            && matches!(e.name.as_str(), "address" | "div" | "p"))
                    {
                        break;
                    }
                }
                self.close_p_in_button_scope();
                self.insert_html(&t);
            }
            "plaintext" => {
                self.close_p_in_button_scope();
                self.insert_html(&t);
                self.tok.state = State::Plaintext;
            }
            "button" => {
                if self.in_scope(Scope::Default, "button") {
                    self.generate_implied_end(None);
                    self.pop_until_named("button");
                }
                self.reconstruct_formatting();
                self.insert_html(&t);
                self.frameset_ok = false;
            }
            "a" => {
                let mut existing = None;
                for entry in self.active.iter().rev() {
                    match entry {
                        Fmt::Marker => break,
                        Fmt::El(n) if self.is(*n, "a") => {
                            existing = Some(*n);
                            break;
                        }
                        Fmt::El(_) => {}
                    }
                }
                if let Some(a) = existing {
                    self.adoption_agency("a");
                    if let Some(p) = self.active_position(a) {
                        self.active.remove(p);
                    }
                    if let Some(i) = self.index.place(a) {
                        self.open_remove(i);
                        self.closed(a);
                    }
                }
                self.reconstruct_formatting();
                let n = self.insert_html(&t);
                self.push_formatting(n);
            }
            "b" | "big" | "code" | "em" | "font" | "i" | "s" | "small" | "strike" | "strong"
            | "tt" | "u" => {
                self.reconstruct_formatting();
                let n = self.insert_html(&t);
                self.push_formatting(n);
            }
            "nobr" => {
                self.reconstruct_formatting();
                if self.in_scope(Scope::Default, "nobr") {
                    // As the end tag: with no nobr after the last marker, "any other end tag".
                    if !self.adoption_agency("nobr") {
                        self.any_other_end("nobr");
                    }
                    self.reconstruct_formatting();
                }
                let n = self.insert_html(&t);
                self.push_formatting(n);
            }
            "applet" | "marquee" | "object" => {
                self.reconstruct_formatting();
                self.insert_html(&t);
                self.active.push(Fmt::Marker);
                self.frameset_ok = false;
            }
            "table" => {
                if self.tree.quirks != Quirks::Quirks {
                    self.close_p_in_button_scope();
                }
                self.insert_html(&t);
                self.frameset_ok = false;
                self.mode = Mode::InTable;
            }
            "area" | "br" | "embed" | "img" | "keygen" | "wbr" => {
                self.reconstruct_formatting();
                self.insert_html_and_pop(&t);
                self.frameset_ok = false;
            }
            "input" => {
                // In a fragment of a select, an input is ignored.
                if self.context.is_some_and(|c| self.is(c, "select")) {
                    return Next::Done;
                }
                if self.in_scope(Scope::Default, "select") {
                    self.pop_until_named("select");
                }
                let hidden = t
                    .attrs
                    .iter()
                    .any(|a| a.name == "type" && a.value.eq_ignore_ascii_case("hidden"));
                self.reconstruct_formatting();
                self.insert_html_and_pop(&t);
                if !hidden {
                    self.frameset_ok = false;
                }
            }
            "param" | "source" | "track" => self.insert_html_and_pop(&t),
            "hr" => {
                self.close_p_in_button_scope();
                if self.in_scope(Scope::Default, "select") {
                    self.generate_implied_end(None);
                }
                self.insert_html_and_pop(&t);
                self.frameset_ok = false;
            }
            "image" => {
                let mut t = t;
                t.name = "img".into();
                return Next::Again(self.mode, Token::StartTag(t));
            }
            "textarea" => {
                self.insert_html(&t);
                self.ignore_lf = true;
                self.tok.state = State::Rcdata;
                self.orig_mode = self.mode;
                self.frameset_ok = false;
                self.mode = Mode::Text;
            }
            "xmp" => {
                self.close_p_in_button_scope();
                self.reconstruct_formatting();
                self.frameset_ok = false;
                self.raw_text(&t, State::Rawtext);
            }
            "iframe" => {
                self.frameset_ok = false;
                self.raw_text(&t, State::Rawtext);
            }
            "noembed" | "noscript" => self.raw_text(&t, State::Rawtext),
            "select" => {
                let fragment_select = self.context.is_some_and(|c| self.is(c, "select"));
                if fragment_select {
                    // Ignored.
                } else if self.in_scope(Scope::Default, "select") {
                    self.pop_until_named("select");
                } else {
                    self.reconstruct_formatting();
                    self.insert_html(&t);
                    self.frameset_ok = false;
                }
            }
            "option" => {
                if self.in_scope(Scope::Default, "select") {
                    self.generate_implied_end(Some("optgroup"));
                } else if self.current_is("option") {
                    self.pop();
                }
                self.reconstruct_formatting();
                self.insert_html(&t);
            }
            "optgroup" => {
                if self.in_scope(Scope::Default, "select") {
                    self.generate_implied_end(None);
                } else if self.current_is("option") {
                    self.pop();
                }
                self.reconstruct_formatting();
                self.insert_html(&t);
            }
            "rb" | "rtc" => {
                if self.in_scope(Scope::Default, "ruby") {
                    self.generate_implied_end(None);
                }
                self.insert_html(&t);
            }
            "rp" | "rt" => {
                if self.in_scope(Scope::Default, "ruby") {
                    self.generate_implied_end(Some("rtc"));
                }
                self.insert_html(&t);
            }
            "math" | "svg" => {
                self.reconstruct_formatting();
                let ns = if t.name == "math" {
                    Namespace::Mathml
                } else {
                    Namespace::Svg
                };
                self.insert_foreign(ns, &t);
                if t.self_closing {
                    self.pop();
                }
            }
            "caption" | "col" | "colgroup" | "frame" | "head" | "tbody" | "td" | "tfoot" | "th"
            | "thead" | "tr" => {}
            _ => {
                self.reconstruct_formatting();
                self.insert_html(&t);
            }
        }
        Next::Done
    }

    #[allow(clippy::too_many_lines)]
    fn in_body_end(&mut self, t: Tag) -> Next {
        match t.name.as_str() {
            "template" => return self.in_head(Token::EndTag(t)),
            "body" => {
                if self.in_scope(Scope::Default, "body") {
                    if let Some(&body) = self.open.get(1) {
                        let e = self.tree.el_mut(body);
                        if e.end.is_none() {
                            e.end = Some(t.span.clone());
                        }
                    }
                    self.mode = Mode::AfterBody;
                }
            }
            "html" => {
                if self.in_scope(Scope::Default, "body") {
                    return self.switch(Mode::AfterBody, Token::EndTag(t));
                }
            }
            "address" | "article" | "aside" | "blockquote" | "button" | "center" | "details"
            | "dialog" | "dir" | "div" | "dl" | "fieldset" | "figcaption" | "figure" | "footer"
            | "header" | "hgroup" | "listing" | "main" | "menu" | "nav" | "ol" | "pre"
            | "search" | "section" | "select" | "summary" | "ul" => {
                if self.in_scope(Scope::Default, &t.name) {
                    self.generate_implied_end(None);
                    self.pop_until_named(&t.name);
                }
            }
            "form" => {
                if self.template_on_stack() {
                    // As Chromium: inside a template `</form>` is "any other end tag" (the
                    // standard pops up to the form when one is in scope).
                    self.any_other_end("form");
                } else {
                    let node = self.form.take();
                    if let Some(node) = node
                        && self.index.in_scope(Scope::Default, node)
                    {
                        self.generate_implied_end(None);
                        self.remove_from_stack(node);
                    }
                }
            }
            "p" => {
                if !self.in_scope(Scope::Button, "p") {
                    self.insert_implied("p");
                }
                self.close_p();
            }
            "li" => {
                if self.in_scope(Scope::ListItem, "li") {
                    self.generate_implied_end(Some("li"));
                    self.pop_until_named("li");
                }
            }
            "dd" | "dt" => {
                if self.in_scope(Scope::Default, &t.name) {
                    self.generate_implied_end(Some(&t.name));
                    self.pop_until_named(&t.name);
                }
            }
            "h1" | "h2" | "h3" | "h4" | "h5" | "h6" => {
                let heading = |b: &Self, n: NodeId| {
                    ["h1", "h2", "h3", "h4", "h5", "h6"]
                        .iter()
                        .any(|h| b.is(n, h))
                };
                let top = ["h1", "h2", "h3", "h4", "h5", "h6"]
                    .iter()
                    .filter_map(|h| self.index.last_named(h))
                    .max_by_key(|&n| self.index.place(n));
                if top.is_some_and(|n| self.index.in_scope(Scope::Default, n)) {
                    self.generate_implied_end(None);
                    // The heading popped takes this end tag, whatever its level.
                    while let Some(n) = self.open_pop() {
                        let is_heading = heading(self, n);
                        if is_heading {
                            let span = t.span.clone();
                            let e = self.tree.el_mut(n);
                            e.closed_at = span.start;
                            if e.end.is_none() {
                                e.end = Some(span);
                            }
                            break;
                        }
                        self.closed(n);
                    }
                }
            }
            "a" | "b" | "big" | "code" | "em" | "font" | "i" | "nobr" | "s" | "small"
            | "strike" | "strong" | "tt" | "u" => {
                if !self.adoption_agency(&t.name) {
                    self.any_other_end(&t.name);
                }
            }
            "applet" | "marquee" | "object" => {
                if self.in_scope(Scope::Default, &t.name) {
                    self.generate_implied_end(None);
                    self.pop_until_named(&t.name);
                    self.clear_to_marker();
                }
            }
            "br" => {
                self.reconstruct_formatting();
                self.insert_implied("br");
                self.pop();
                self.frameset_ok = false;
            }
            _ => self.any_other_end(&t.name),
        }
        Next::Done
    }

    fn any_other_end(&mut self, name: &str) {
        // The walk below stops at the last element of this name, or at a special element
        // above it: with none open, at a special one or the stack's end, doing nothing.
        let Some(last) = self.index.last_named(name) else {
            return;
        };
        let at = self.index.place(last).unwrap_or(0);
        if self
            .index
            .specials
            .last()
            .and_then(|&n| self.index.place(n))
            .is_some_and(|p| p > at)
        {
            return;
        }
        for i in (0..self.open.len()).rev() {
            let node = self.open[i];
            if self.is(node, name) {
                self.generate_implied_end(Some(name));
                while let Some(n) = self.pop() {
                    if n == node {
                        break;
                    }
                }
                return;
            }
            let e = self.el(node);
            if names::is_special(e.ns, &e.name) {
                return;
            }
        }
    }

    fn text(&mut self, token: Token) -> Next {
        match token {
            Token::Chars { text, span, .. } => {
                self.insert_chars(&text, &span);
                Next::Done
            }
            Token::Eof { .. } => {
                self.pop();
                let mode = self.orig_mode;
                self.switch(mode, token)
            }
            _ => {
                self.pop();
                self.mode = self.orig_mode;
                Next::Done
            }
        }
    }

    fn table_anything_else(&mut self, token: Token) -> Next {
        self.foster = true;
        let r = self.in_body(token);
        self.foster = false;
        r
    }

    fn in_table(&mut self, token: Token) -> Next {
        match token {
            Token::Chars { .. }
                if self.current_is_any(&["table", "tbody", "template", "tfoot", "thead", "tr"]) =>
            {
                self.pending_table.clear();
                self.orig_mode = self.mode;
                self.switch(Mode::InTableText, token)
            }
            Token::Comment { text, span } => {
                self.insert_comment(text, span, None);
                Next::Done
            }
            Token::Doctype(_) => Next::Done,
            Token::StartTag(t) => match t.name.as_str() {
                "caption" => {
                    self.clear_to_context(&["table", "template", "html"]);
                    self.active.push(Fmt::Marker);
                    self.insert_html(&t);
                    self.mode = Mode::InCaption;
                    Next::Done
                }
                "colgroup" => {
                    self.clear_to_context(&["table", "template", "html"]);
                    self.insert_html(&t);
                    self.mode = Mode::InColumnGroup;
                    Next::Done
                }
                "col" => {
                    self.clear_to_context(&["table", "template", "html"]);
                    self.insert_implied("colgroup");
                    self.switch(Mode::InColumnGroup, Token::StartTag(t))
                }
                "tbody" | "tfoot" | "thead" => {
                    self.clear_to_context(&["table", "template", "html"]);
                    self.insert_html(&t);
                    self.mode = Mode::InTableBody;
                    Next::Done
                }
                "td" | "th" | "tr" => {
                    self.clear_to_context(&["table", "template", "html"]);
                    self.insert_implied("tbody");
                    self.switch(Mode::InTableBody, Token::StartTag(t))
                }
                "table" => {
                    if self.in_scope(Scope::Table, "table") {
                        self.pop_until_named("table");
                        self.reset_mode();
                        let mode = self.mode;
                        return Next::Again(mode, Token::StartTag(t));
                    }
                    Next::Done
                }
                "style" | "script" | "template" => self.in_head(Token::StartTag(t)),
                "input"
                    if t.attrs
                        .iter()
                        .any(|a| a.name == "type" && a.value.eq_ignore_ascii_case("hidden")) =>
                {
                    self.insert_html_and_pop(&t);
                    Next::Done
                }
                "form" => {
                    // As Chromium: inside a template the form is inserted (the standard ignores it).
                    let tpl = self.template_on_stack();
                    if tpl || self.form.is_none() {
                        let n = self.insert_html(&t);
                        if !tpl {
                            self.form = Some(n);
                        }
                        self.pop();
                    }
                    Next::Done
                }
                _ => self.table_anything_else(Token::StartTag(t)),
            },
            Token::EndTag(t) => match t.name.as_str() {
                "table" => {
                    if self.in_scope(Scope::Table, "table") {
                        self.pop_until_named("table");
                        self.reset_mode();
                    }
                    Next::Done
                }
                "body" | "caption" | "col" | "colgroup" | "html" | "tbody" | "td" | "tfoot"
                | "th" | "thead" | "tr" => Next::Done,
                "template" => self.in_head(Token::EndTag(t)),
                _ => self.table_anything_else(Token::EndTag(t)),
            },
            Token::Eof { .. } => self.in_body(token),
            token @ Token::Chars { .. } => self.table_anything_else(token),
        }
    }

    fn in_table_text(&mut self, token: Token) -> Next {
        match token {
            Token::Chars {
                class: CharClass::Null,
                ..
            } => Next::Done,
            Token::Chars { text, span, class } => {
                self.pending_table.push((text, span, class));
                Next::Done
            }
            token => {
                let pending = std::mem::take(&mut self.pending_table);
                if pending.iter().any(|(text, _, _)| !is_space_text(text)) {
                    for (text, span, class) in pending {
                        self.foster = true;
                        self.reconstruct_formatting();
                        self.insert_chars(&text, &span);
                        if class == CharClass::Other {
                            self.frameset_ok = false;
                        }
                        self.foster = false;
                    }
                } else {
                    for (text, span, _) in pending {
                        self.insert_chars(&text, &span);
                    }
                }
                let mode = self.orig_mode;
                self.switch(mode, token)
            }
        }
    }

    fn in_caption(&mut self, token: Token) -> Next {
        match token {
            Token::EndTag(t) if t.name == "caption" => {
                if self.in_scope(Scope::Table, "caption") {
                    self.generate_implied_end(None);
                    self.pop_until_named("caption");
                    self.clear_to_marker();
                    self.mode = Mode::InTable;
                }
                Next::Done
            }
            Token::StartTag(ref t)
                if matches!(
                    t.name.as_str(),
                    "caption"
                        | "col"
                        | "colgroup"
                        | "tbody"
                        | "td"
                        | "tfoot"
                        | "th"
                        | "thead"
                        | "tr"
                ) =>
            {
                self.close_caption(token)
            }
            Token::EndTag(ref t) if t.name == "table" => self.close_caption(token),
            Token::EndTag(ref t)
                if matches!(
                    t.name.as_str(),
                    "body"
                        | "col"
                        | "colgroup"
                        | "html"
                        | "tbody"
                        | "td"
                        | "tfoot"
                        | "th"
                        | "thead"
                        | "tr"
                ) =>
            {
                Next::Done
            }
            token => self.in_body(token),
        }
    }

    fn close_caption(&mut self, token: Token) -> Next {
        if !self.in_scope(Scope::Table, "caption") {
            return Next::Done;
        }
        self.generate_implied_end(None);
        self.pop_until_named("caption");
        self.clear_to_marker();
        self.switch(Mode::InTable, token)
    }

    fn in_column_group(&mut self, token: Token) -> Next {
        match token {
            Token::Chars {
                text,
                span,
                class: CharClass::Space,
            } => {
                self.insert_chars(&text, &span);
                Next::Done
            }
            Token::Comment { text, span } => {
                self.insert_comment(text, span, None);
                Next::Done
            }
            Token::Doctype(_) => Next::Done,
            Token::StartTag(t) if t.name == "html" => self.in_body(Token::StartTag(t)),
            Token::StartTag(t) if t.name == "col" => {
                self.insert_html_and_pop(&t);
                Next::Done
            }
            Token::EndTag(t) if t.name == "colgroup" => {
                if self.current_is("colgroup") {
                    self.pop();
                    self.mode = Mode::InTable;
                }
                Next::Done
            }
            Token::EndTag(t) if t.name == "col" => Next::Done,
            Token::StartTag(t) if t.name == "template" => self.in_head(Token::StartTag(t)),
            Token::EndTag(t) if t.name == "template" => self.in_head(Token::EndTag(t)),
            Token::Eof { .. } => self.in_body(token),
            token => {
                if !self.current_is("colgroup") {
                    return Next::Done;
                }
                self.pop();
                self.switch(Mode::InTable, token)
            }
        }
    }

    fn in_table_body(&mut self, token: Token) -> Next {
        const CTX: &[&str] = &["tbody", "tfoot", "thead", "template", "html"];
        match token {
            Token::StartTag(t) if t.name == "tr" => {
                self.clear_to_context(CTX);
                self.insert_html(&t);
                self.mode = Mode::InRow;
                Next::Done
            }
            Token::StartTag(t) if t.name == "th" || t.name == "td" => {
                self.clear_to_context(CTX);
                self.insert_implied("tr");
                self.switch(Mode::InRow, Token::StartTag(t))
            }
            Token::EndTag(t) if matches!(t.name.as_str(), "tbody" | "tfoot" | "thead") => {
                if self.in_scope(Scope::Table, &t.name) {
                    self.clear_to_context(CTX);
                    self.pop();
                    self.mode = Mode::InTable;
                }
                Next::Done
            }
            Token::StartTag(ref t)
                if matches!(
                    t.name.as_str(),
                    "caption" | "col" | "colgroup" | "tbody" | "tfoot" | "thead"
                ) =>
            {
                self.leave_table_body(token)
            }
            Token::EndTag(ref t) if t.name == "table" => self.leave_table_body(token),
            Token::EndTag(ref t)
                if matches!(
                    t.name.as_str(),
                    "body" | "caption" | "col" | "colgroup" | "html" | "td" | "th" | "tr"
                ) =>
            {
                Next::Done
            }
            token => self.in_table(token),
        }
    }

    fn leave_table_body(&mut self, token: Token) -> Next {
        let any = self.in_scope(Scope::Table, "tbody")
            || self.in_scope(Scope::Table, "thead")
            || self.in_scope(Scope::Table, "tfoot");
        if !any {
            return Next::Done;
        }
        self.clear_to_context(&["tbody", "tfoot", "thead", "template", "html"]);
        self.pop();
        self.switch(Mode::InTable, token)
    }

    fn in_row(&mut self, token: Token) -> Next {
        const CTX: &[&str] = &["tr", "template", "html"];
        match token {
            Token::StartTag(t) if t.name == "th" || t.name == "td" => {
                self.clear_to_context(CTX);
                self.insert_html(&t);
                self.mode = Mode::InCell;
                self.active.push(Fmt::Marker);
                Next::Done
            }
            Token::EndTag(t) if t.name == "tr" => {
                if self.in_scope(Scope::Table, "tr") {
                    self.clear_to_context(CTX);
                    self.pop();
                    self.mode = Mode::InTableBody;
                }
                Next::Done
            }
            Token::StartTag(ref t)
                if matches!(
                    t.name.as_str(),
                    "caption" | "col" | "colgroup" | "tbody" | "tfoot" | "thead" | "tr"
                ) =>
            {
                self.leave_row(token)
            }
            Token::EndTag(ref t) if t.name == "table" => self.leave_row(token),
            Token::EndTag(ref t) if matches!(t.name.as_str(), "tbody" | "tfoot" | "thead") => {
                if !self.in_scope(Scope::Table, &t.name) {
                    return Next::Done;
                }
                self.leave_row(token)
            }
            Token::EndTag(ref t)
                if matches!(
                    t.name.as_str(),
                    "body" | "caption" | "col" | "colgroup" | "html" | "td" | "th"
                ) =>
            {
                Next::Done
            }
            token => self.in_table(token),
        }
    }

    fn leave_row(&mut self, token: Token) -> Next {
        if !self.in_scope(Scope::Table, "tr") {
            return Next::Done;
        }
        self.clear_to_context(&["tr", "template", "html"]);
        self.pop();
        self.switch(Mode::InTableBody, token)
    }

    fn close_cell(&mut self) {
        self.generate_implied_end(None);
        self.pop_until(|b, n| b.is(n, "td") || b.is(n, "th"));
        self.clear_to_marker();
        self.mode = Mode::InRow;
    }

    fn in_cell(&mut self, token: Token) -> Next {
        match token {
            Token::EndTag(t) if t.name == "td" || t.name == "th" => {
                if self.in_scope(Scope::Table, &t.name) {
                    self.generate_implied_end(None);
                    self.pop_until_named(&t.name);
                    self.clear_to_marker();
                    self.mode = Mode::InRow;
                }
                Next::Done
            }
            Token::StartTag(ref t)
                if matches!(
                    t.name.as_str(),
                    "caption"
                        | "col"
                        | "colgroup"
                        | "tbody"
                        | "td"
                        | "tfoot"
                        | "th"
                        | "thead"
                        | "tr"
                ) =>
            {
                if !(self.in_scope(Scope::Table, "td") || self.in_scope(Scope::Table, "th")) {
                    return Next::Done;
                }
                self.close_cell();
                Next::Again(self.mode, token)
            }
            Token::EndTag(ref t)
                if matches!(
                    t.name.as_str(),
                    "body" | "caption" | "col" | "colgroup" | "html"
                ) =>
            {
                Next::Done
            }
            Token::EndTag(ref t)
                if matches!(
                    t.name.as_str(),
                    "table" | "tbody" | "tfoot" | "thead" | "tr"
                ) =>
            {
                if !self.in_scope(Scope::Table, &t.name) {
                    return Next::Done;
                }
                self.close_cell();
                Next::Again(self.mode, token)
            }
            token => self.in_body(token),
        }
    }

    fn in_template(&mut self, token: Token) -> Next {
        match token {
            Token::Chars { .. } | Token::Comment { .. } | Token::Doctype(_) => self.in_body(token),
            Token::StartTag(t) => {
                let mode = match t.name.as_str() {
                    // Chromium's list: `base`, `basefont`, `bgsound`, `noframes` and `title` switch
                    // the template to "in body" first (the standard keeps the mode for them).
                    "link" | "meta" | "script" | "style" | "template" => {
                        return self.in_head(Token::StartTag(t));
                    }
                    "caption" | "colgroup" | "tbody" | "tfoot" | "thead" => Mode::InTable,
                    "col" => Mode::InColumnGroup,
                    "tr" => Mode::InTableBody,
                    "td" | "th" => Mode::InRow,
                    _ => Mode::InBody,
                };
                self.template_modes.pop();
                self.template_modes.push(mode);
                self.switch(mode, Token::StartTag(t))
            }
            Token::EndTag(t) if t.name == "template" => self.in_head(Token::EndTag(t)),
            Token::EndTag(_) => Next::Done,
            Token::Eof { .. } => {
                if !self.template_on_stack() {
                    return Next::Done;
                }
                self.pop_until_named("template");
                self.clear_to_marker();
                self.template_modes.pop();
                self.reset_mode();
                let mode = self.mode;
                Next::Again(mode, token)
            }
        }
    }

    fn after_body(&mut self, token: Token) -> Next {
        match token {
            Token::Chars {
                class: CharClass::Space,
                ..
            } => self.in_body(token),
            Token::Comment { text, span } => {
                let root = self.open.first().copied();
                self.insert_comment(text, span, root);
                Next::Done
            }
            Token::Doctype(_) | Token::Eof { .. } => Next::Done,
            Token::StartTag(ref t) if t.name == "html" => self.in_body(token),
            Token::EndTag(t) if t.name == "html" => {
                if self.context.is_none() {
                    if let Some(&root) = self.open.first() {
                        let e = self.tree.el_mut(root);
                        if e.end.is_none() {
                            e.end = Some(t.span.clone());
                        }
                    }
                    self.mode = Mode::AfterAfterBody;
                }
                Next::Done
            }
            token => self.switch(Mode::InBody, token),
        }
    }

    fn in_frameset(&mut self, token: Token) -> Next {
        match token {
            Token::Chars {
                text,
                span,
                class: CharClass::Space,
            } => {
                self.insert_chars(&text, &span);
                Next::Done
            }
            Token::Comment { text, span } => {
                self.insert_comment(text, span, None);
                Next::Done
            }
            Token::StartTag(t) => match t.name.as_str() {
                "html" => self.in_body(Token::StartTag(t)),
                "frameset" => {
                    self.insert_html(&t);
                    Next::Done
                }
                "frame" => {
                    self.insert_html_and_pop(&t);
                    Next::Done
                }
                "noframes" => self.in_head(Token::StartTag(t)),
                _ => Next::Done,
            },
            Token::EndTag(t) if t.name == "frameset" => {
                if self.open.len() > 1 {
                    self.pop();
                    if self.context.is_none() && !self.current_is("frameset") {
                        self.mode = Mode::AfterFrameset;
                    }
                }
                Next::Done
            }
            _ => Next::Done,
        }
    }

    fn after_frameset(&mut self, token: Token) -> Next {
        match token {
            Token::Chars {
                text,
                span,
                class: CharClass::Space,
            } => {
                self.insert_chars(&text, &span);
                Next::Done
            }
            Token::Comment { text, span } => {
                self.insert_comment(text, span, None);
                Next::Done
            }
            Token::StartTag(t) if t.name == "html" => self.in_body(Token::StartTag(t)),
            Token::StartTag(t) if t.name == "noframes" => self.in_head(Token::StartTag(t)),
            Token::EndTag(t) if t.name == "html" => {
                self.mode = Mode::AfterAfterFrameset;
                Next::Done
            }
            _ => Next::Done,
        }
    }

    fn after_after_body(&mut self, token: Token) -> Next {
        match token {
            Token::Comment { text, span } => {
                self.insert_comment(text, span, Some(DOCUMENT));
                Next::Done
            }
            Token::Doctype(_)
            | Token::Chars {
                class: CharClass::Space,
                ..
            } => self.in_body(token),
            Token::StartTag(ref t) if t.name == "html" => self.in_body(token),
            Token::Eof { .. } => Next::Done,
            token => self.switch(Mode::InBody, token),
        }
    }

    fn after_after_frameset(&mut self, token: Token) -> Next {
        match token {
            Token::Comment { text, span } => {
                self.insert_comment(text, span, Some(DOCUMENT));
                Next::Done
            }
            Token::Doctype(_)
            | Token::Chars {
                class: CharClass::Space,
                ..
            } => self.in_body(token),
            Token::StartTag(ref t) if t.name == "html" => self.in_body(token),
            Token::StartTag(t) if t.name == "noframes" => self.in_head(Token::StartTag(t)),
            _ => Next::Done,
        }
    }

    /// The rules for parsing tokens in foreign content (§13.2.6.5).
    fn foreign(&mut self, token: Token) -> Next {
        match token {
            Token::Chars {
                span,
                class: CharClass::Null,
                text,
            } => {
                let replaced = "\u{FFFD}".repeat(text.len());
                self.insert_chars(&replaced, &span);
                Next::Done
            }
            Token::Chars { text, span, class } => {
                self.insert_chars(&text, &span);
                if class == CharClass::Other {
                    self.frameset_ok = false;
                }
                Next::Done
            }
            Token::Comment { text, span } => {
                self.insert_comment(text, span, None);
                Next::Done
            }
            Token::Doctype(_) => Next::Done,
            Token::StartTag(t)
                if names::is_breakout(&t.name)
                    || (t.name == "font"
                        && t.attrs
                            .iter()
                            .any(|a| matches!(a.name.as_str(), "color" | "face" | "size"))) =>
            {
                self.breakout(Token::StartTag(t))
            }
            Token::EndTag(ref t) if t.name == "br" || t.name == "p" => self.breakout(token),
            Token::StartTag(t) => {
                let ns = self
                    .adjusted_current()
                    .map_or(Namespace::Html, |n| self.el(n).ns);
                self.insert_foreign(ns, &t);
                if t.self_closing {
                    self.pop();
                }
                Next::Done
            }
            Token::EndTag(t) => {
                let mut i = self.open.len();
                while i > 0 {
                    i -= 1;
                    let node = self.open[i];
                    if i == 0 {
                        return Next::Done;
                    }
                    if self.el(node).name.eq_ignore_ascii_case(&t.name) {
                        while let Some(n) = self.pop() {
                            if n == node {
                                break;
                            }
                        }
                        return Next::Done;
                    }
                    if i > 0 && self.el(self.open[i - 1]).ns == Namespace::Html {
                        let mode = self.mode;
                        return self.step(mode, Token::EndTag(t));
                    }
                }
                Next::Done
            }
            Token::Eof { .. } => {
                let mode = self.mode;
                self.step(mode, token)
            }
        }
    }

    fn breakout(&mut self, token: Token) -> Next {
        while let Some(n) = self.current() {
            let e = self.el(n);
            let text_point = e.ns == Namespace::Mathml
                && matches!(e.name.as_str(), "mi" | "mo" | "mn" | "ms" | "mtext");
            let html_point = e.html_integration
                || (e.ns == Namespace::Svg
                    && matches!(e.name.as_str(), "foreignObject" | "desc" | "title"));
            if e.ns == Namespace::Html || text_point || html_point {
                break;
            }
            self.pop();
        }
        // By the rules of the insertion mode, not through the dispatcher again.
        let mode = self.mode;
        self.step(mode, token)
    }
}

pub(crate) fn same_attrs(a: &[Attr], b: &[Attr]) -> bool {
    a.len() == b.len()
        && a.iter()
            .all(|x| b.iter().any(|y| y.name == x.name && y.value == x.value))
}

fn adjust_foreign_attrs(e: &mut Element, ns: Namespace) {
    for a in &mut e.attrs {
        match ns {
            Namespace::Svg => {
                if let Some(fixed) = names::svg_attr_name(&a.name) {
                    a.name = fixed.to_string();
                }
            }
            Namespace::Mathml => {
                if a.name == "definitionurl" {
                    a.name = "definitionURL".to_string();
                }
            }
            Namespace::Html => {}
        }
        let (foreign, prefix) = names::foreign_attr_prefix(&a.name);
        if foreign {
            a.prefix = prefix;
        }
    }
}

/// The document's quirks mode from its doctype (§13.2.6.4.1).
fn quirks_of(d: &Doctype) -> Quirks {
    const PUBLIC_PREFIXES: &[&str] = &[
        "+//silmaril//dtd html pro v0r11 19970101//",
        "-//as//dtd html 3.0 aswedit + extensions//",
        "-//advasoft ltd//dtd html 3.0 aswedit + extensions//",
        "-//ietf//dtd html 2.0 level 1//",
        "-//ietf//dtd html 2.0 level 2//",
        "-//ietf//dtd html 2.0 strict level 1//",
        "-//ietf//dtd html 2.0 strict level 2//",
        "-//ietf//dtd html 2.0 strict//",
        "-//ietf//dtd html 2.0//",
        "-//ietf//dtd html 2.1e//",
        "-//ietf//dtd html 3.0//",
        "-//ietf//dtd html 3.2 final//",
        "-//ietf//dtd html 3.2//",
        "-//ietf//dtd html 3//",
        "-//ietf//dtd html level 0//",
        "-//ietf//dtd html level 1//",
        "-//ietf//dtd html level 2//",
        "-//ietf//dtd html level 3//",
        "-//ietf//dtd html strict level 0//",
        "-//ietf//dtd html strict level 1//",
        "-//ietf//dtd html strict level 2//",
        "-//ietf//dtd html strict level 3//",
        "-//ietf//dtd html strict//",
        "-//ietf//dtd html//",
        "-//metrius//dtd metrius presentational//",
        "-//microsoft//dtd internet explorer 2.0 html strict//",
        "-//microsoft//dtd internet explorer 2.0 html//",
        "-//microsoft//dtd internet explorer 2.0 tables//",
        "-//microsoft//dtd internet explorer 3.0 html strict//",
        "-//microsoft//dtd internet explorer 3.0 html//",
        "-//microsoft//dtd internet explorer 3.0 tables//",
        "-//netscape comm. corp.//dtd html//",
        "-//netscape comm. corp.//dtd strict html//",
        "-//o'reilly and associates//dtd html 2.0//",
        "-//o'reilly and associates//dtd html extended 1.0//",
        "-//o'reilly and associates//dtd html extended relaxed 1.0//",
        "-//sq//dtd html 2.0 hotmetal + extensions//",
        "-//softquad software//dtd hotmetal pro 6.0::19990601::extensions to html 4.0//",
        "-//softquad//dtd hotmetal pro 4.0::19971010::extensions to html 4.0//",
        "-//spyglass//dtd html 2.0 extended//",
        "-//sun microsystems corp.//dtd hotjava html//",
        "-//sun microsystems corp.//dtd hotjava strict html//",
        "-//w3c//dtd html 3 1995-03-24//",
        "-//w3c//dtd html 3.2 draft//",
        "-//w3c//dtd html 3.2 final//",
        "-//w3c//dtd html 3.2//",
        "-//w3c//dtd html 3.2s draft//",
        "-//w3c//dtd html 4.0 frameset//",
        "-//w3c//dtd html 4.0 transitional//",
        "-//w3c//dtd html experimental 19960712//",
        "-//w3c//dtd html experimental 970421//",
        "-//w3c//dtd w3 html//",
        "-//w3o//dtd w3 html 3.0//",
        "-//webtechs//dtd mozilla html 2.0//",
        "-//webtechs//dtd mozilla html//",
    ];
    if d.force_quirks || d.name.as_deref() != Some("html") {
        return Quirks::Quirks;
    }
    let public = d.public_id.as_deref().map(str::to_ascii_lowercase);
    let system = d.system_id.as_deref().map(str::to_ascii_lowercase);
    if let Some(p) = public.as_deref() {
        if p == "-//w3o//dtd w3 html strict 3.0//en//"
            || p == "-/w3c/dtd html 4.0 transitional/en"
            || p == "html"
        {
            return Quirks::Quirks;
        }
        if PUBLIC_PREFIXES.iter().any(|x| p.starts_with(x)) {
            return Quirks::Quirks;
        }
        let html401 = p.starts_with("-//w3c//dtd html 4.01 frameset//")
            || p.starts_with("-//w3c//dtd html 4.01 transitional//");
        if system.is_none() && html401 {
            return Quirks::Quirks;
        }
        if p.starts_with("-//w3c//dtd xhtml 1.0 frameset//")
            || p.starts_with("-//w3c//dtd xhtml 1.0 transitional//")
        {
            return Quirks::Limited;
        }
        if system.is_some() && html401 {
            return Quirks::Limited;
        }
    }
    if system.as_deref() == Some("http://www.ibm.com/data/dtd/v11/ibmxhtml1-transitional.dtd") {
        return Quirks::Quirks;
    }
    Quirks::NoQuirks
}
