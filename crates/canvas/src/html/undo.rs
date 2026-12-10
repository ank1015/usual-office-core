//! Guarded reverses: `restoreRegion` and `restoreAttributes` are made here and
//! `restoreRegion` is applied here, so that a reverse applied after later writes to the frame
//! lands by element id or is refused with `conflict`, and never corrupts the source.

use std::collections::{BTreeMap, BTreeSet};

use super::doc::{
    Draft, Env, Finish, FrameDoc, InlineMode, check_count, check_source_size, common_ends,
    element_id, expand_runs, runs_of,
};
use super::error::HtmlError;
use super::ident::{self, parse_element_id};
use super::ops::{
    Applied, AttrRestore, Boundary, Edge, ElementOp, RegionGuard, SourceEdit, TagRestore,
};
use super::tree::{DOCUMENT, NodeData, NodeId, Tree};

/// The reverse of the write that took `before` to `after`: `restoreAttributes` when only start
/// tags changed, else `restoreRegion`.
pub fn reverse_of(frame: &str, before: &FrameDoc, after: &FrameDoc) -> ElementOp {
    let (bs, af) = (Shape::of(&before.tree), Shape::of(&after.tree));
    attributes_reverse(frame, before, after, &bs, &af)
        .unwrap_or_else(|| region_reverse(frame, before, after, &bs, &af))
}

/// An element as the comparisons around a region see it.
#[derive(Debug, Clone, Copy)]
struct El {
    node: NodeId,
    /// Where the parser made it (CANVAS-EL-007's place of an implied element).
    anchor: usize,
    seq: u32,
    id: u32,
    /// Its parent element's id (0: the document).
    parent: u32,
    start: Option<(usize, usize)>,
    end: Option<(usize, usize)>,
}

impl El {
    fn edge(&self, edge: Edge) -> Option<usize> {
        match edge {
            Edge::Open => self.start.map(|t| t.0),
            Edge::AfterOpen => self.start.map(|t| t.1),
            Edge::Close => self.end.map(|t| t.0),
            Edge::AfterClose => self.end.map(|t| t.1),
        }
    }
}

/// A tree in one walk: its elements and its text and comment ranges (kind 0 text, 1 comment;
/// start; end; parent's id), in tree order.
struct Shape {
    els: Vec<El>,
    texts: Vec<(u8, usize, usize, u32)>,
}

impl Shape {
    fn of(tree: &Tree) -> Shape {
        let mut els = Vec::with_capacity(tree.elements.len());
        let mut texts = Vec::with_capacity(tree.texts.len());
        for n in tree.descendants(DOCUMENT) {
            let node = tree.node(n);
            let parent = node
                .parent
                .and_then(|p| tree.element(p))
                .map_or(0, |e| e.id);
            match &node.data {
                NodeData::Element(ei) => {
                    let e = &tree.elements[*ei as usize];
                    els.push(El {
                        node: n,
                        anchor: e.anchor as usize,
                        seq: e.seq,
                        id: e.id,
                        parent,
                        start: e.start.map(|t| (t.span.start_usize(), t.span.end_usize())),
                        end: e.end().map(|s| (s.start_usize(), s.end_usize())),
                    });
                }
                NodeData::Text(ti) => {
                    texts.extend(
                        tree.texts[*ti as usize]
                            .spans
                            .iter()
                            .map(|s| (0, s.start_usize(), s.end_usize(), parent)),
                    );
                }
                NodeData::Comment(c) => {
                    if let Some(s) = c.span {
                        texts.push((1, s.start_usize(), s.end_usize(), parent));
                    }
                }
                _ => {}
            }
        }
        Shape { els, texts }
    }

    fn ids(&self) -> impl Iterator<Item = u32> + '_ {
        self.els.iter().map(|e| e.id)
    }

    /// The elements made outside `lo..hi`, ordered by where the parser made them, with that
    /// place (from `hi` on, shifted by `shift_to - hi`).
    fn outside(&self, lo: usize, hi: usize, shift_to: usize) -> Vec<(usize, El)> {
        let mut out: Vec<(usize, El)> = self
            .els
            .iter()
            .filter_map(|e| {
                if e.anchor < lo {
                    Some((e.anchor, *e))
                } else if e.anchor >= hi {
                    Some((e.anchor - hi + shift_to, *e))
                } else {
                    None
                }
            })
            .collect();
        crate::de::sort_by_key(&mut out, |&(a, e)| (a, e.seq));
        out
    }

    /// The elements made inside `lo..hi`, ordered by where the parser made them.
    fn inside(&self, lo: usize, hi: usize) -> Vec<El> {
        let mut out: Vec<El> = self
            .els
            .iter()
            .filter(|e| (lo..hi).contains(&e.anchor))
            .copied()
            .collect();
        crate::de::sort_by_key(&mut out, |e| (e.anchor, e.seq));
        out
    }

    /// The text and comments outside `lo..hi` (places shifted as in [`Shape::outside`]), ranges
    /// of one parent joined.
    fn outside_text(&self, lo: usize, hi: usize, shift_to: usize) -> Vec<(u8, usize, usize, u32)> {
        let mut out: Vec<(u8, usize, usize, u32)> = Vec::new();
        for &(kind, start, end, parent) in &self.texts {
            if start < lo {
                out.push((kind, start, end.min(lo), parent));
            }
            if end > hi {
                let from = start.max(hi);
                out.push((kind, from - hi + shift_to, end - hi + shift_to, parent));
            }
        }
        crate::de::sort_by_key(&mut out, |&(_, a, b, _)| (a, b));
        let mut joined: Vec<(u8, usize, usize, u32)> = Vec::with_capacity(out.len());
        for x in out {
            match joined.last_mut() {
                Some(y) if y.0 == x.0 && y.3 == x.3 && y.2 == x.1 => y.2 = x.2,
                _ => joined.push(x),
            }
        }
        joined
    }
}

/// A hash of the frame: its source and its element ids in tree order (FNV-1a over 64-bit words;
/// a change in one word always changes it).
fn fingerprint_of(source: &str, ids: impl Iterator<Item = u32>) -> String {
    let mut h =
        usual_base::hash::fnv1a64_word(usual_base::hash::FNV1A_64_OFFSET, source.len() as u64);
    let bytes = source.as_bytes();
    let mut words = bytes.chunks_exact(8);
    for w in &mut words {
        h = usual_base::hash::fnv1a64_word(h, u64::from_le_bytes(w.try_into().expect("8 bytes")));
    }
    h = usual_base::hash::fnv1a64_extend(h, words.remainder());
    for id in ids {
        h = usual_base::hash::fnv1a64_word(h, u64::from(id));
    }
    format!("{h:016x}")
}

/// [`fingerprint_of`] a document from its cached `id_runs` without walking the tree.
pub(crate) fn fingerprint_runs(source: &str, runs: &[[u32; 2]]) -> String {
    fingerprint_of(
        source,
        runs.iter()
            .flat_map(|&[start, count]| start..start.saturating_add(count)),
    )
}

/// Is `parsed` `current` but for the attributes of the `loose` elements (nodes of `current`)?
/// Then its elements take `current`'s ids, and the result pairs each loose node with its node
/// in `parsed`.
#[allow(clippy::many_single_char_names)]
pub(crate) fn same_but_attributes(
    current: &Tree,
    parsed: &mut Tree,
    loose: &BTreeSet<NodeId>,
) -> Option<Vec<(NodeId, NodeId)>> {
    let mut assign: Vec<(NodeId, u32)> = Vec::new();
    let mut pairs = Vec::new();
    {
        let mut a = current.descendants(DOCUMENT);
        let mut b = parsed.descendants(DOCUMENT);
        loop {
            let (x, y) = match (a.next(), b.next()) {
                (None, None) => break,
                (Some(x), Some(y)) => (x, y),
                _ => return None,
            };
            let (p, q) = (current.node(x), parsed.node(y));
            if p.children.len() != q.children.len() {
                return None;
            }
            let same = match (&p.data, &q.data) {
                (NodeData::Element(ei), NodeData::Element(fi)) => {
                    let e = &current.elements[*ei as usize];
                    let f = &parsed.elements[*fi as usize];
                    assign.push((y, e.id));
                    if loose.contains(&x) {
                        pairs.push((x, y));
                    }
                    let ea = current.el_attrs(e);
                    let fa = parsed.el_attrs(f);
                    e.ns == f.ns
                        && e.name == f.name
                        && (loose.contains(&x)
                            || ea.len() == fa.len()
                                && ea
                                    .iter()
                                    .zip(fa)
                                    .all(|(s, t)| s.name == t.name && s.value == t.value))
                }
                (NodeData::Text(ti), NodeData::Text(ui)) => {
                    current.texts[*ti as usize].text == parsed.texts[*ui as usize].text
                }
                (NodeData::Comment(s), NodeData::Comment(t)) => s.text == t.text,
                (NodeData::Doctype(d1), NodeData::Doctype(d2)) => {
                    d1.name == d2.name
                        && d1.public_id == d2.public_id
                        && d1.system_id == d2.system_id
                }
                (NodeData::Document, NodeData::Document) => true,
                _ => false,
            };
            if !same {
                return None;
            }
        }
    }
    for (n, id) in assign {
        parsed.el_mut(n).id = id;
    }
    Some(pairs)
}

fn conflict(message: impl Into<String>) -> HtmlError {
    HtmlError::new("conflict", message)
}

/// Where an element's tag edge is now, if it has that tag.
fn edge_at(tree: &Tree, node: NodeId, edge: Edge) -> Option<usize> {
    let e = tree.el(node);
    match edge {
        Edge::Open => e.start.map(|t| t.span.start_usize()),
        Edge::AfterOpen => e.start.map(|t| t.span.end_usize()),
        Edge::Close => e.end().map(super::tree::Span::start_usize),
        Edge::AfterClose => e.end().map(super::tree::Span::end_usize),
    }
}

const EDGES: [Edge; 4] = [Edge::Open, Edge::AfterOpen, Edge::Close, Edge::AfterClose];

/// The nearest tag edge before `a` (none: the source's start), and the nearest after `b` (none:
/// the source's end). An edge at `a` or `b` counts on its own side only: the end of a tag
/// belongs to what precedes it, its start to what follows, so that a later insert next to the
/// region stays on its side.
type Side<'a> = (usize, Option<(&'a El, Edge)>);

fn region_edges(shape: &Shape, len: usize, a: usize, b: usize) -> (Side<'_>, Side<'_>) {
    let mut left: Side = (0, None);
    let mut right: Side = (len, None);
    for e in &shape.els {
        for edge in EDGES {
            let Some(at) = e.edge(edge) else {
                continue;
            };
            let ends = matches!(edge, Edge::AfterOpen | Edge::AfterClose);
            let before = if ends { at <= a } else { at < a };
            if before && (left.1.is_none() || at > left.0) {
                left = (at, Some((e, edge)));
            }
            let after = if ends { at > b } else { at >= b };
            if after && (right.1.is_none() || at < right.0) {
                right = (at, Some((e, edge)));
            }
        }
    }
    (left, right)
}

/// The element a place at `edge` of `e` is in (0: the document).
fn place_parent(id: u32, parent: u32, edge: Edge) -> u32 {
    match edge {
        Edge::AfterOpen | Edge::Close => id,
        Edge::Open | Edge::AfterClose => parent,
    }
}

fn boundary(side: Option<(&El, Edge)>) -> Option<Boundary> {
    side.map(|(e, edge)| {
        let parent = place_parent(e.id, e.parent, edge);
        Boundary {
            element: element_id(e.id),
            edge,
            parent: (parent != 0).then(|| element_id(parent)),
        }
    })
}

/// Where two sorted lists differ (by `key`'s place), each entry of one missing from the other.
#[allow(clippy::many_single_char_names)]
fn differ<T: PartialEq>(a: &[T], b: &[T], key: impl Fn(&T) -> (usize, usize)) -> Vec<usize> {
    let (mut i, mut j) = (0, 0);
    let mut out = Vec::new();
    loop {
        match (a.get(i), b.get(j)) {
            (None, None) => break,
            (Some(x), Some(y)) if key(x) == key(y) => {
                if x != y {
                    out.push(key(x).0);
                }
                i += 1;
                j += 1;
            }
            (Some(x), Some(y)) if key(x) < key(y) => {
                out.push(key(x).0);
                i += 1;
            }
            (Some(x), None) => {
                out.push(key(x).0);
                i += 1;
            }
            (_, Some(y)) => {
                out.push(key(y).0);
                j += 1;
            }
        }
    }
    out
}

/// What [`Shape::outside`] compares: place, order, id and parent.
fn marks(list: &[(usize, El)]) -> Vec<(usize, usize, u32, u32)> {
    list.iter()
        .map(|&(a, e)| (a, e.seq as usize, e.id, e.parent))
        .collect()
}

/// A `restoreRegion` that changes nothing, refused unless the whole frame's source is `doc`'s
/// (its ids may have been given again, as a stream's undone chunks do).
pub fn state_guard(frame: &str, doc: &FrameDoc) -> ElementOp {
    let shape = Shape::of(&doc.tree);
    let ids = runs_of(shape.inside(0, usize::MAX).into_iter().map(|e| e.id));
    ElementOp::RestoreRegion {
        frame: frame.to_string(),
        edit: SourceEdit {
            offset: 0,
            length: 0,
            text: String::new(),
        },
        ids: runs_of(shape.ids()),
        state: fingerprint_of(&doc.source, shape.ids()),
        region: Some(Box::new(RegionGuard {
            at: 0,
            from: None,
            to: None,
            text: doc.source.clone(),
            now: None,
            ids,
        })),
    }
}

/// The region's end for the parser's places: past the source's end when the region reaches
/// it, so that elements made at the end of input are the region's.
fn end_of(r: usize, len: usize) -> usize {
    if r == len { usize::MAX } else { r }
}

/// The `restoreRegion` that takes `after` back to `before`.
fn region_reverse(
    frame: &str,
    before: &FrameDoc,
    after: &FrameDoc,
    bs: &Shape,
    af: &Shape,
) -> ElementOp {
    let (prefix, suffix) = common_ends(&before.source, &after.source);
    let (prefix, suffix) = slide(before, after, af, prefix, suffix);
    let (blen, alen) = (before.source.len(), after.source.len());
    let edit = SourceEdit {
        offset: prefix,
        length: alen - prefix - suffix,
        text: before.source[prefix..blen - suffix].to_string(),
    };
    ElementOp::RestoreRegion {
        frame: frame.to_string(),
        edit,
        ids: runs_of(bs.ids()),
        state: fingerprint_of(&after.source, af.ids()),
        region: region_guard(before, after, bs, af, prefix, alen - suffix).map(Box::new),
    }
}

/// An insert or a removal can often be placed a little earlier with the same result
/// (`<a><b>` + `<b>` is `<a>` + `<b><b>`): it is moved back, a character at a time, to the
/// nearest tag edge within reach, so that its region starts and ends between tags.
fn slide(
    before: &FrameDoc,
    after: &FrameDoc,
    af: &Shape,
    prefix: usize,
    suffix: usize,
) -> (usize, usize) {
    let (lb, la) = (
        before.source.len() - prefix - suffix,
        after.source.len() - prefix - suffix,
    );
    if (lb == 0) == (la == 0) {
        return (prefix, suffix);
    }
    let (text, len) = if lb > 0 {
        (&before.source, lb)
    } else {
        (&after.source, la)
    };
    let edges: BTreeSet<usize> = af
        .els
        .iter()
        .flat_map(|e| EDGES.map(|edge| e.edge(edge)))
        .flatten()
        .filter(|&at| at <= prefix && at + 256 >= prefix)
        .collect();
    let mut q = prefix;
    while q + 256 >= prefix {
        if edges.contains(&q) {
            return (q, suffix + (prefix - q));
        }
        let Some(c) = after.source[..q].chars().next_back() else {
            break;
        };
        if !text[..q + len].ends_with(c) {
            break;
        }
        q -= c.len_utf8();
    }
    (prefix, suffix)
}

/// The guard of a region reverse, when applying it to the region alone gives `before` exactly:
/// every element made outside the region keeps its id and its parent, and all text and comments
/// outside it their parents. The region grows over what does not, a few times at most.
fn region_guard(
    before: &FrameDoc,
    after: &FrameDoc,
    bs: &Shape,
    af: &Shape,
    a: usize,
    b: usize,
) -> Option<RegionGuard> {
    let (blen, alen) = (before.source.len(), after.source.len());
    let (mut a, mut b) = (a, b);
    for _ in 0..8 {
        let ((l, from), (r, to)) = region_edges(af, alen, a, b);
        let rb = end_of(blen - (alen - r), blen);
        let ra = end_of(r, alen);
        let mut off = differ(
            &marks(&bs.outside(l, rb, ra)),
            &marks(&af.outside(l, ra, ra)),
            |x| (x.0, x.1),
        );
        off.extend(differ(
            &bs.outside_text(l, rb, ra),
            &af.outside_text(l, ra, ra),
            |x| (x.1, x.2),
        ));
        if off.is_empty() {
            return Some(RegionGuard {
                at: l,
                from: boundary(from),
                to: boundary(to),
                text: after.source[l..r].to_string(),
                now: Some(runs_of(af.inside(l, ra).into_iter().map(|e| e.id))),
                ids: runs_of(bs.inside(l, rb).into_iter().map(|e| e.id)),
            });
        }
        for x in off {
            a = a.min(x);
            b = b.max((x + 1).min(alen));
        }
    }
    None
}

/// The `restoreAttributes` that takes `after` back to `before`, when the write changed only
/// explicit start tags and kept every id.
#[allow(clippy::many_single_char_names)]
fn attributes_reverse(
    frame: &str,
    before: &FrameDoc,
    after: &FrameDoc,
    bs: &Shape,
    af: &Shape,
) -> Option<ElementOp> {
    let (bt, at) = (&before.tree, &after.tree);
    if bs.els.len() != af.els.len() {
        return None;
    }
    let mut tags: Vec<(NodeId, NodeId)> = Vec::new();
    for (e, f) in bs.els.iter().zip(&af.els) {
        if e.id != f.id {
            return None;
        }
        match (e.start, f.start) {
            (Some(s), Some(t)) => {
                if before.source[s.0..s.1] != after.source[t.0..t.1] {
                    tags.push((e.node, f.node));
                }
            }
            (None, None) => {}
            _ => return None,
        }
    }
    if tags.is_empty() {
        return None;
    }
    crate::de::sort_by_key(&mut tags, |&(_, m)| {
        at.el(m).start.map_or(0, |t| t.span.start_usize())
    });
    // The tags alone must make the difference, and only through their own attributes.
    let mut a_from = 0usize;
    let mut b_from = 0usize;
    for &(n, m) in &tags {
        let (e, f) = (bt.el(n), at.el(m));
        let own = |tree: &Tree, el: &super::tree::Element| {
            let t = el.start.expect("explicit");
            !el.has_strays()
                && tree
                    .el_attrs(el)
                    .iter()
                    .all(|x| x.src.is_none_or(|s| s.tag == t.span.start))
        };
        if !own(bt, e) || !own(at, f) {
            return None;
        }
        let a_span = f.start.expect("explicit").span.range();
        let b_span = e.start.expect("explicit").span.range();
        if after.source[a_from..a_span.start] != before.source[b_from..b_span.start] {
            return None;
        }
        a_from = a_span.end;
        b_from = b_span.end;
    }
    if after.source[a_from..] != before.source[b_from..] {
        return None;
    }
    let elements = tags
        .into_iter()
        .map(|(n, m)| {
            let (e, f) = (bt.el(n), at.el(m));
            let old: BTreeMap<&str, &str> = bt
                .el_attrs(e)
                .iter()
                .map(|x| (x.name.as_str(), x.value.as_str()))
                .collect();
            let new: BTreeMap<&str, &str> = at
                .el_attrs(f)
                .iter()
                .map(|x| (x.name.as_str(), x.value.as_str()))
                .collect();
            let names: BTreeSet<&str> = old.keys().chain(new.keys()).copied().collect();
            let attributes = names
                .into_iter()
                .filter(|k| old.get(k) != new.get(k))
                .map(|k| AttrRestore {
                    name: k.to_string(),
                    now: new.get(k).map(|v| (*v).to_string()),
                    value: old.get(k).map(|v| (*v).to_string()),
                })
                .collect();
            TagRestore {
                element: element_id(e.id),
                now: after.source[f.start.expect("explicit").span.range()].to_string(),
                tag: before.source[e.start.expect("explicit").span.range()].to_string(),
                attributes,
            }
        })
        .collect();
    Some(ElementOp::RestoreAttributes {
        frame: frame.to_string(),
        elements,
    })
}

impl FrameDoc {
    /// Fast in-place path for `restoreRegion` when the region is the sole text child of an
    /// explicit normal HTML element (`from: AfterOpen(el)`, `to: Close(el)`, `now: Some([])`,
    /// `ids: []`) and the restored text is pure decoded characters.
    fn try_fast_restore_text_region(
        &mut self,
        frame: &str,
        edit: &SourceEdit,
        runs: &[[u32; 2]],
        state_matched: bool,
        g: &RegionGuard,
        env: &mut Env,
    ) -> Result<Option<Applied>, HtmlError> {
        if g.now.as_deref() != Some(&[]) || !g.ids.is_empty() {
            return Ok(None);
        }
        let (Some(from), Some(to)) = (&g.from, &g.to) else {
            return Ok(None);
        };
        if from.edge != Edge::AfterOpen
            || to.edge != Edge::Close
            || from.element != to.element
            || from.parent.as_deref() != Some(from.element.as_str())
            || to.parent.as_deref() != Some(from.element.as_str())
        {
            return Ok(None);
        }
        let Some(id) = parse_element_id(&from.element) else {
            return Ok(None);
        };
        let Some(&node) = self.by_id.get(&id) else {
            return Ok(None);
        };
        let e = self.tree.el(node);
        let (Some(start_tag), Some(end_tag)) = (e.start, e.end()) else {
            return Ok(None);
        };
        let children = &self.tree.node(node).children;
        if children.len() != 1 {
            return Ok(None);
        }
        let child = children[0];
        let Some(td) = self.tree.text(child) else {
            return Ok(None);
        };
        if td.spans.len() != 1 {
            return Ok(None);
        }
        let span = td.spans[0];
        if start_tag.span.end != span.start || end_tag.start != span.end {
            return Ok(None);
        }
        let Some(rel) = edit.offset.checked_sub(g.at) else {
            return Ok(None);
        };
        let Some(rel_end) = rel.checked_add(edit.length) else {
            return Ok(None);
        };
        if rel_end > g.text.len()
            || !g.text.is_char_boundary(rel)
            || !g.text.is_char_boundary(rel_end)
        {
            return Ok(None);
        }
        if self.source.get(span.range()) != Some(g.text.as_str()) {
            return Ok(None);
        }
        if state_matched && runs != self.id_runs_slice() {
            return Ok(None);
        }
        let mut new_raw = String::with_capacity(g.text.len() - edit.length + edit.text.len());
        new_raw.push_str(&g.text[..rel]);
        new_raw.push_str(&edit.text);
        new_raw.push_str(&g.text[rel_end..]);
        if new_raw == g.text {
            return Ok(Some(Applied::default()));
        }
        let Some(new_decoded) = super::edit::decode_pure_text(&new_raw) else {
            return Ok(None);
        };
        self.try_fast_text_edit_opts(
            frame,
            node,
            child,
            super::serialize::TextMode::Normal,
            span,
            &new_decoded,
            &new_raw,
            true,
            env,
        )
    }

    /// Applies `restoreRegion`.
    pub(crate) fn restore_region(
        &mut self,
        frame: &str,
        edit: &SourceEdit,
        runs: &[[u32; 2]],
        state: &str,
        region: Option<&RegionGuard>,
        env: &mut Env,
    ) -> Result<Applied, HtmlError> {
        if fingerprint_runs(&self.source, self.id_runs_slice()) == state {
            if edit.length == 0 && edit.text.is_empty() && runs == self.id_runs_slice() {
                return Ok(Applied::default());
            }
            if let Some(g) = region
                && let Some(applied) =
                    self.try_fast_restore_text_region(frame, edit, runs, true, g, env)?
            {
                return Ok(applied);
            }
            return self.restore(frame, std::slice::from_ref(edit), runs, true, env);
        }
        let changed = || {
            conflict(format!(
                "{frame} changed where this reverse writes since the write it undoes; it cannot be undone"
            ))
        };
        let Some(g) = region else {
            return Err(changed());
        };
        if let Some(applied) =
            self.try_fast_restore_text_region(frame, edit, runs, false, g, env)?
        {
            return Ok(applied);
        }
        let rel = edit.offset.checked_sub(g.at);
        let fits = rel
            .and_then(|rel| rel.checked_add(edit.length))
            .is_some_and(|end| {
                end <= g.text.len()
                    && g.text.is_char_boundary(end)
                    && g.text.is_char_boundary(end - edit.length)
            });
        if !fits {
            return Err(HtmlError::invalid_value(
                "restoreRegion's edit is not inside its region",
            ));
        }
        let rel = rel.unwrap_or(0);
        // Each end is where its tag edge is now, in the element it was in.
        let place = |b: &Option<Boundary>, none: usize| -> Result<usize, HtmlError> {
            let Some(b) = b else { return Ok(none) };
            let id_of = |s: &str| {
                parse_element_id(s)
                    .ok_or_else(|| HtmlError::invalid_value(format!("{s} is not an element id")))
            };
            let id = id_of(&b.element)?;
            let parent = b.parent.as_deref().map(id_of).transpose()?.unwrap_or(0);
            let n = *self.by_id.get(&id).ok_or_else(changed)?;
            let now = self
                .tree
                .node(n)
                .parent
                .and_then(|p| self.tree.element(p))
                .map_or(0, |e| e.id);
            if place_parent(id, now, b.edge) != parent {
                return Err(changed());
            }
            edge_at(&self.tree, n, b.edge).ok_or_else(changed)
        };
        let l = place(&g.from, 0)?;
        let r = l + g.text.len();
        if self.source.get(l..r) != Some(g.text.as_str()) {
            return Err(changed());
        }
        let cur = Shape::of(&self.tree);
        // The end is still a tag edge in the element it was in (another tag may have come to
        // stand there, as an insert next to the region does).
        let end_holds = match &g.to {
            None => r == self.source.len(),
            Some(to) => {
                let parent = match to.parent.as_deref() {
                    None => 0,
                    Some(id) => parse_element_id(id).ok_or_else(|| {
                        HtmlError::invalid_value(format!("{id} is not an element id"))
                    })?,
                };
                cur.els.iter().any(|e| {
                    EDGES.into_iter().any(|edge| {
                        e.edge(edge) == Some(r) && place_parent(e.id, e.parent, edge) == parent
                    })
                })
            }
        };
        if !end_holds {
            return Err(changed());
        }
        if let Some(now) = &g.now
            && &runs_of(
                cur.inside(l, end_of(r, self.source.len()))
                    .into_iter()
                    .map(|e| e.id),
            ) != now
        {
            return Err(changed());
        }
        let mut source = String::with_capacity(self.source.len() + edit.text.len());
        source.push_str(&self.source[..l]);
        source.push_str(&g.text[..rel]);
        source.push_str(&edit.text);
        source.push_str(&g.text[rel + edit.length..]);
        let new_r = source.len();
        source.push_str(&self.source[r..]);
        check_source_size(&source)?;
        let mut tree = ident::parse(&source, None, env.budget)?;
        check_count(&tree)?;
        // Every element made outside the region keeps its place, its id and its parent, and
        // all text and comments outside it their parents.
        let (r, new_r) = (end_of(r, self.source.len()), end_of(new_r, source.len()));
        let now = cur.outside(l, r, new_r);
        let parsed = Shape::of(&tree);
        let made = parsed.outside(l, new_r, new_r);
        if now.len() != made.len()
            || now
                .iter()
                .zip(&made)
                .any(|(x, y)| (x.0, x.1.seq) != (y.0, y.1.seq))
        {
            return Err(changed());
        }
        let kept: BTreeSet<u32> = now.iter().map(|x| x.1.id).collect();
        let fresh = parsed.inside(l, new_r);
        let Some(ids) = expand_runs(&g.ids, fresh.len(), self.next_id) else {
            return Err(changed());
        };
        if ids.iter().any(|id| kept.contains(id)) {
            return Err(changed());
        }
        for (x, y) in now.iter().zip(&made) {
            tree.el_mut(y.1.node).id = x.1.id;
        }
        for (e, id) in fresh.into_iter().zip(ids) {
            tree.el_mut(e.node).id = id;
        }
        let restored = Shape::of(&tree);
        if marks(&now) != marks(&restored.outside(l, new_r, new_r))
            || cur.outside_text(l, r, new_r) != restored.outside_text(l, new_r, new_r)
        {
            return Err(changed());
        }
        self.finish(
            frame,
            Draft {
                source,
                tree,
                issues: Vec::new(),
                renamed: Vec::new(),
            },
            env,
            Finish {
                // Routable: checked like any write (CANVAS-AGENT-021), as a reverse.
                inline: InlineMode::Restore,
                lock_attr_exempt: true,
                ..Finish::default()
            },
        )
    }
}
