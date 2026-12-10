//! What a write never stores (CANVAS-EL-011) and which new elements are the old ones
//! (CANVAS-EL-007).

use std::collections::{BTreeMap, BTreeSet};
use std::ops::Range;

use super::builder::{
    FragmentContext, parse_document, parse_document_capped, parse_fragment_capped,
};
use super::error::{Budget, HtmlError, Issue, limits};
use super::tree::{Namespace, NodeId, Tree};

/// Attributes of the blocks the render form composes.
pub(crate) const COMPOSED_BLOCKS: [&str; 4] = [
    "data-uo-tokens",
    "data-uo-fonts",
    "data-uo-component-css",
    "data-uo-component-head",
];

/// Written HTML with what is never stored removed.
#[derive(Debug, Default)]
pub(crate) struct Stripped {
    pub text: String,
    /// `data-uo-id` values by the offset, in `text`, of the start tag that carried them.
    pub claims: BTreeMap<usize, String>,
    pub issues: Vec<Issue>,
    /// The parsed tree of `text` if `strip` already parsed the final text.
    pub tree: Option<Tree>,
}

/// Fast ASCII check for any attribute name `strip` actually removes (excluding stored markers
/// like `data-uo-name`, `data-uo-instance`, `data-uo-component`, `data-uo-hidden`, `data-uo-locked`,
/// `data-uo-on`, `data-uo-link`).
fn may_have_strippable(text: &str) -> bool {
    const NEEDLES: [&[u8]; 7] = [
        b"data-uo-id",
        b"data-uo-rt-",
        b"data-uo-runtime",
        b"data-uo-tokens",
        b"data-uo-fonts",
        b"data-uo-component-css",
        b"data-uo-component-head",
    ];
    let b = text.as_bytes();
    // Quick outer scan: almost every canvas HTML without `data-uo-` skips immediately.
    if !b.windows(8).any(|w| w.eq_ignore_ascii_case(b"data-uo-")) {
        return false;
    }
    NEEDLES
        .iter()
        .any(|n| b.windows(n.len()).any(|w| w.eq_ignore_ascii_case(n)))
}

fn is_html_space(c: u8) -> bool {
    matches!(c, b'\t' | b'\n' | 0x0C | b'\r' | b' ')
}

/// Parses `text` as a document, or as a fragment in `ctx`.
pub(crate) fn parse(
    text: &str,
    ctx: Option<&FragmentContext>,
    budget: &mut Budget,
) -> Result<Tree, HtmlError> {
    budget.parse(text.len())?;
    // Stops early past the element limit (CANVAS-EL-035). Elements made and then left out of
    // the tree (a fragment's context and form, a body a frameset replaces) are few: the margin
    // keeps the exact count to `check_count`.
    let cap = limits::ELEMENTS + 8;
    match ctx {
        Some(c) => parse_fragment_capped(text, c, cap),
        None => parse_document_capped(text, cap),
    }
    .ok_or_else(too_many)
}

/// Parses `text` as a document with no element limit (a stored frame opens whatever it holds).
pub(crate) fn parse_uncapped(text: &str, budget: &mut Budget) -> Result<Tree, HtmlError> {
    budget.parse(text.len())?;
    Ok(parse_document(text))
}

pub(crate) fn too_many() -> HtmlError {
    HtmlError::too_large("a frame may have at most 100,000 elements")
}

/// The top-level nodes of a fragment parse.
pub(crate) fn fragment_nodes(tree: &Tree) -> Vec<NodeId> {
    tree.root()
        .map(|r| tree.node(r).children.to_vec())
        .unwrap_or_default()
}

/// Removes `data-uo-id` and `data-uo-rt-*` attributes, runtime elements and composed blocks
/// (CANVAS-EL-011), keeping the `data-uo-id` claims for identity.
pub(crate) fn strip(
    text: &str,
    ctx: Option<&FragmentContext>,
    budget: &mut Budget,
) -> Result<Stripped, HtmlError> {
    let mut out = Stripped {
        text: text.to_string(),
        ..Stripped::default()
    };
    if !may_have_strippable(text) {
        return Ok(out);
    }
    // Claims as offsets into the current text.
    let mut claims: Vec<(usize, String)> = Vec::new();
    for pass in 0..8 {
        let tree = parse(&out.text, ctx, budget)?;
        let src = out.text.as_bytes();
        let mut removals: Vec<Range<usize>> = Vec::new();
        let mut skip_under: Option<NodeId> = None;
        for n in tree.elements() {
            if let Some(s) = skip_under {
                if tree.contains(s, n) {
                    continue;
                }
                skip_under = None;
            }
            let e = tree.el(n);
            let attrs = tree.el_attrs(e);
            let whole = e.start.is_some()
                && attrs.iter().any(|a| {
                    a.name == "data-uo-runtime" || COMPOSED_BLOCKS.contains(&a.name.as_str())
                });
            if whole {
                let r = tree.start_of(n)..tree.end_of(n).max(tree.start_of(n));
                if pass == 0
                    && let Some(a) = attrs
                        .iter()
                        .find(|a| COMPOSED_BLOCKS.contains(&a.name.as_str()))
                {
                    out.issues.push(Issue::new(
                            "supplied_block",
                            format!(
                                "the written HTML held a block the canvas composes at render ({}); it was removed",
                                a.name
                            ),
                        ));
                }
                removals.push(r);
                skip_under = Some(n);
                continue;
            }
            for a in attrs {
                if a.name != "data-uo-id" && !a.name.starts_with("data-uo-rt-") {
                    continue;
                }
                let Some(s) = a.src else { continue };
                let mut from = s.span.start_usize();
                let tag_start = s.tag as usize;
                while from > tag_start && is_html_space(src[from - 1]) {
                    from -= 1;
                }
                removals.push(from..s.span.end_usize());
                if pass == 0
                    && a.name == "data-uo-id"
                    && let Some(t) = e.start
                    && t.span.start == s.tag
                {
                    claims.push((t.span.start_usize(), a.value.clone()));
                }
            }
        }
        if removals.is_empty() {
            out.tree = Some(tree);
            break;
        }
        crate::de::sort_by_key(&mut removals, |r| (r.start, r.end));
        let mut merged: Vec<Range<usize>> = Vec::new();
        for r in removals {
            match merged.last_mut() {
                Some(last) if r.start <= last.end => last.end = last.end.max(r.end),
                _ => merged.push(r),
            }
        }
        let mut text = String::with_capacity(out.text.len());
        let mut from = 0;
        for r in &merged {
            text.push_str(&out.text[from..r.start]);
            from = r.end;
        }
        text.push_str(&out.text[from..]);
        let removed: Vec<usize> = merged
            .iter()
            .scan(0, |sum, r| {
                *sum += r.end - r.start;
                Some(*sum)
            })
            .collect();
        claims = claims
            .into_iter()
            .filter_map(|(o, id)| map_offset(&merged, &removed, o).map(|o| (o, id)))
            .collect();
        out.text = text;
    }
    for (o, id) in claims {
        out.claims.entry(o).or_insert(id);
    }
    Ok(out)
}

/// An offset after the removals (sorted, disjoint; `removed[i]` the bytes the first `i + 1`
/// remove), or `None` inside one.
fn map_offset(removals: &[Range<usize>], removed: &[usize], o: usize) -> Option<usize> {
    let i = removals.partition_point(|r| r.start <= o);
    if i == 0 {
        return Some(o);
    }
    if o < removals[i - 1].end {
        return None;
    }
    Some(o - removed[i - 1])
}

/// Where an element stands in its text, for matching across a write.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
enum Key {
    /// Its start tag's offset.
    Tag(i64),
    /// An implied element: its creating token's offset and its place among what it created.
    Implied(i64, u32),
}

#[allow(clippy::cast_possible_wrap)]
fn rel(a: usize, b: usize) -> i64 {
    a as i64 - b as i64
}

/// The replaced region of the old tree, ready to be matched.
#[derive(Debug, Default)]
pub(crate) struct Region {
    pub ids: BTreeSet<u32>,
    prefix: BTreeMap<Key, u32>,
    suffix: BTreeMap<Key, u32>,
    prefix_len: usize,
    suffix_len: usize,
}

fn common_prefix(a: &[u8], b: &[u8]) -> usize {
    a.iter().zip(b).take_while(|(x, y)| x == y).count()
}

fn common_suffix(a: &[u8], b: &[u8], max: usize) -> usize {
    a.iter()
        .rev()
        .zip(b.iter().rev())
        .take(max)
        .take_while(|(x, y)| x == y)
        .count()
}

impl Region {
    /// The region `range` of `old_src`, holding `elements`, to be replaced by `new_text`.
    #[allow(clippy::many_single_char_names)]
    pub fn new(
        old: &Tree,
        old_src: &str,
        range: Range<usize>,
        elements: &[NodeId],
        new_text: &str,
    ) -> Region {
        let o = &old_src.as_bytes()[range.clone()];
        let n = new_text.as_bytes();
        let mut p = common_prefix(o, n);
        let mut s = common_suffix(o, n, o.len().min(n.len()) - p);
        // The changed stretch slides left while the text before it repeats at its end, so an
        // inserted `<p>x</p>` after a `<p>` is read as inserted whole and the elements after it
        // keep their start tags in the suffix.
        while p > 0 {
            let (old_end, new_end) = (o.len() - s, n.len() - s);
            if old_end == p && new_end == p {
                break;
            }
            let old_ok = old_end == p || o[old_end - 1] == o[p - 1];
            let new_ok = new_end == p || n[new_end - 1] == n[p - 1];
            if !(old_ok && new_ok) {
                break;
            }
            p -= 1;
            s += 1;
        }
        let mut region = Region {
            prefix_len: p,
            suffix_len: s,
            ..Region::default()
        };
        let suffix_start = range.end - s;
        for &el in elements {
            let e = old.el(el);
            region.ids.insert(e.id);
            if let Some(t) = e.start {
                let (ts, te) = (t.span.start_usize(), t.span.end_usize());
                if te <= range.start + p {
                    region.prefix.insert(Key::Tag(rel(ts, range.start)), e.id);
                } else if ts >= suffix_start && te <= range.end {
                    region.suffix.insert(Key::Tag(rel(ts, range.end)), e.id);
                }
            } else {
                let anchor = e.anchor as usize;
                if anchor >= range.start && anchor < range.start + p {
                    region
                        .prefix
                        .insert(Key::Implied(rel(anchor, range.start), e.seq), e.id);
                } else if anchor >= suffix_start && anchor <= range.end {
                    region
                        .suffix
                        .insert(Key::Implied(rel(anchor, range.end), e.seq), e.id);
                }
            }
        }
        region
    }
}

/// Ids for the new elements (0 for a fresh one), by CANVAS-EL-007's rules, with the issues of
/// dropped `data-uo-id` claims. `new_len` is the length of the new text the tree's spans are
/// in; `same_root` is the replaced element's id, namespace and name, for `replaceElement`.
pub(crate) fn identify(
    tree: &Tree,
    elements: &[NodeId],
    claims: &BTreeMap<usize, String>,
    new_len: usize,
    region: &Region,
    same_root: Option<(u32, Namespace, &str)>,
) -> (Vec<u32>, Vec<Issue>) {
    let mut ids = vec![0u32; elements.len()];
    let mut taken: BTreeSet<u32> = BTreeSet::new();
    let mut issues = Vec::new();
    // 1. Id attributes.
    for (i, &el) in elements.iter().enumerate() {
        let Some(t) = tree.el(el).start else {
            continue;
        };
        let Some(claim) = claims.get(&t.span.start_usize()) else {
            continue;
        };
        match parse_element_id(claim) {
            Some(id) if region.ids.contains(&id) && !taken.contains(&id) => {
                ids[i] = id;
                taken.insert(id);
            }
            _ => issues.push(dropped_issue(claim)),
        }
    }
    // 2. and 3. The unchanged prefix, then the unchanged suffix.
    for pass in 0..2 {
        for (i, &el) in elements.iter().enumerate() {
            if ids[i] != 0 {
                continue;
            }
            let e = tree.el(el);
            let key = if pass == 0 {
                match e.start {
                    Some(t) if t.span.end_usize() <= region.prefix_len => {
                        Some(Key::Tag(rel(t.span.start_usize(), 0)))
                    }
                    None if (e.anchor as usize) < region.prefix_len => {
                        Some(Key::Implied(rel(e.anchor as usize, 0), e.seq))
                    }
                    _ => None,
                }
                .and_then(|k| region.prefix.get(&k))
            } else {
                let suffix_start = new_len - region.suffix_len;
                match e.start {
                    Some(t)
                        if t.span.start_usize() >= suffix_start
                            && t.span.end_usize() <= new_len =>
                    {
                        Some(Key::Tag(rel(t.span.start_usize(), new_len)))
                    }
                    None if (e.anchor as usize) >= suffix_start
                        && (e.anchor as usize) <= new_len =>
                    {
                        Some(Key::Implied(rel(e.anchor as usize, new_len), e.seq))
                    }
                    _ => None,
                }
                .and_then(|k| region.suffix.get(&k))
            };
            if let Some(&id) = key
                && !taken.contains(&id)
            {
                ids[i] = id;
                taken.insert(id);
            }
        }
    }
    // 4. The same root.
    if let Some((old_id, ns, name)) = same_root
        && let Some(top) = top_single(tree)
    {
        let e = tree.el(top);
        if !taken.contains(&old_id)
            && e.ns == ns
            && e.name == name
            && let Some(i) = elements.iter().position(|&n| n == top)
            && ids[i] == 0
        {
            ids[i] = old_id;
        }
    }
    (ids, issues)
}

/// The one element at the top level of a fragment parse, when there is exactly one.
fn top_single(tree: &Tree) -> Option<NodeId> {
    let tops: Vec<NodeId> = fragment_nodes(tree)
        .into_iter()
        .filter(|&n| tree.is_element(n))
        .collect();
    (tops.len() == 1).then(|| tops[0])
}

pub(crate) fn dropped_issue(claim: &str) -> Issue {
    let mut issue = Issue::new(
        "element_id_dropped",
        format!(
            "data-uo-id=\"{claim}\" names no element this write replaces, or names one twice; the element got a new id"
        ),
    );
    issue.element = Some(claim.to_string());
    issue
}

/// `e<n>` with no leading zeros, `n ≥ 1`.
pub fn parse_element_id(id: &str) -> Option<u32> {
    let digits = id.strip_prefix('e')?;
    if digits.is_empty() || digits.starts_with('0') || !digits.bytes().all(|c| c.is_ascii_digit()) {
        return None;
    }
    digits.parse().ok()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn canvas_el_011_strip_removes_ids_marks_runtime_and_blocks() {
        let mut b = Budget::new();
        let s = strip(
            "<html><head><script data-uo-runtime>x</script><style data-uo-tokens>:root{}</style></head><body><p data-uo-id=\"e4\" class=a data-uo-rt-sel>hi</p></body></html>",
            None,
            &mut b,
        )
        .unwrap();
        assert_eq!(
            s.text,
            "<html><head></head><body><p class=a>hi</p></body></html>"
        );
        assert_eq!(s.claims.get(&25).map(String::as_str), Some("e4"));
        assert_eq!(s.issues.len(), 1);
        assert_eq!(s.issues[0].code, "supplied_block");
        // A duplicate data-uo-id in one tag is removed too.
        let s = strip("<p data-uo-id=e1 data-uo-id=e2>x</p>", None, &mut b).unwrap();
        assert_eq!(s.text, "<p>x</p>");
        assert_eq!(s.claims.get(&0).map(String::as_str), Some("e1"));
    }

    #[test]
    fn canvas_el_005_element_id_syntax() {
        assert_eq!(parse_element_id("e12"), Some(12));
        assert_eq!(parse_element_id("e0"), None);
        assert_eq!(parse_element_id("e012"), None);
        assert_eq!(parse_element_id("x1"), None);
        assert_eq!(parse_element_id("e"), None);
    }
}

/// What an element holds, for structural matching: hashes of its whole subtree, its attributes
/// (without `data-uo-*`) and its text (whitespace collapsed).
#[derive(Debug, Clone, Copy, Default)]
struct Print {
    deep: u64,
    attrs: u64,
    text: u64,
    has_attrs: bool,
    has_text: bool,
}

fn hash_of(parts: impl std::hash::Hash) -> u64 {
    use std::hash::Hasher as _;
    let mut h = std::collections::hash_map::DefaultHasher::new();
    parts.hash(&mut h);
    h.finish()
}

/// Every element's [`Print`], by node, computed children first.
fn prints(tree: &Tree) -> Vec<Print> {
    use super::tree::{DOCUMENT, NodeData};
    let mut out = vec![Print::default(); tree.nodes.len()];
    // Post-order with an explicit stack (CANVAS-EL-001: walks never recurse).
    let mut stack: Vec<(NodeId, bool)> = vec![(DOCUMENT, false)];
    while let Some((n, done)) = stack.pop() {
        if !done {
            stack.push((n, true));
            for &c in tree.node(n).children.iter().rev() {
                stack.push((c, false));
            }
            continue;
        }
        let Some(e) = tree.element(n) else {
            continue;
        };
        let mut attrs: Vec<(&str, &str)> = tree
            .el_attrs(e)
            .iter()
            .filter(|a| !a.name.starts_with("data-uo-"))
            .map(|a| (a.name.as_str(), a.value.as_str()))
            .collect();
        crate::de::sort(&mut attrs);
        let mut deep: Vec<u64> = Vec::new();
        let mut text: Vec<u64> = Vec::new();
        for &c in &tree.node(n).children {
            match &tree.node(c).data {
                NodeData::Text(ti) => {
                    let t = &tree.texts[*ti as usize].text;
                    let words: Vec<&str> = t.split_ascii_whitespace().collect();
                    if !words.is_empty() {
                        let h = hash_of(&words);
                        deep.push(h);
                        text.push(h);
                    }
                }
                NodeData::Element(_) => {
                    let p = out[c as usize];
                    deep.push(p.deep);
                    if p.has_text {
                        text.push(p.text);
                    }
                }
                _ => {}
            }
        }
        let attrs_hash = hash_of(&attrs);
        out[n as usize] = Print {
            deep: hash_of((e.ns.as_str(), e.name.as_str(), attrs_hash, &deep)),
            attrs: attrs_hash,
            text: hash_of(&text),
            has_attrs: !attrs.is_empty(),
            has_text: !text.is_empty(),
        };
    }
    out
}

/// The most old × new children one parent's alignment compares; past it, children pair in
/// order by name.
const ALIGN_CELLS: usize = 1_000_000;

/// Step 5, structure (CANVAS-EL-007): for a write that carries no `data-uo-id`, the new elements
/// still without an id are aligned, parent by parent from the matched ones down, to the old
/// region's unclaimed elements of the same namespace and name, in order, preferring the same
/// subtree, then the same attributes and text. Returns how many ids it kept.
pub(crate) fn match_structure(
    old: &Tree,
    new: &Tree,
    elements: &[NodeId],
    ids: &mut [u32],
    region: &BTreeSet<u32>,
) -> usize {
    use super::tree::DOCUMENT;
    let mut slot = vec![usize::MAX; new.nodes.len()];
    for (i, &n) in elements.iter().enumerate() {
        slot[n as usize] = i;
    }
    let mut by_id: BTreeMap<u32, NodeId> = BTreeMap::new();
    for n in old.elements() {
        by_id.insert(old.el(n).id, n);
    }
    let mut taken: BTreeSet<u32> = ids.iter().copied().filter(|&id| id != 0).collect();
    let (old_prints, new_prints) = (prints(old), prints(new));
    // Pairs whose children are aligned: the documents, then every element already matched.
    let mut stack: Vec<(NodeId, NodeId)> = vec![(DOCUMENT, DOCUMENT)];
    for (i, &n) in elements.iter().enumerate() {
        if let Some(&o) = by_id.get(&ids[i]).filter(|_| ids[i] != 0) {
            stack.push((o, n));
        }
    }
    let mut seen: BTreeSet<NodeId> = BTreeSet::new();
    let mut kept = 0;
    while let Some((o, n)) = stack.pop() {
        if !seen.insert(n) {
            continue;
        }
        let old_kids: Vec<NodeId> = old.element_children(o).collect();
        let new_kids: Vec<NodeId> = new.element_children(n).collect();
        if old_kids.is_empty() || new_kids.is_empty() {
            continue;
        }
        let score = |a: NodeId, b: NodeId| -> u32 {
            let (oe, ne) = (old.el(a), new.el(b));
            let i = slot[b as usize];
            if i == usize::MAX {
                return 0;
            }
            if ids[i] != 0 {
                return if ids[i] == oe.id { 8 } else { 0 };
            }
            if taken.contains(&oe.id)
                || !region.contains(&oe.id)
                || oe.ns != ne.ns
                || oe.name != ne.name
            {
                return 0;
            }
            let (op, np) = (old_prints[a as usize], new_prints[b as usize]);
            if op.deep == np.deep {
                return 4;
            }
            1 + u32::from(op.has_attrs && op.attrs == np.attrs)
                + u32::from(op.has_text && op.text == np.text)
        };
        let pairs = align(&old_kids, &new_kids, &score);
        for (a, b) in pairs {
            let i = slot[b as usize];
            let id = old.el(a).id;
            if ids[i] == 0 && !taken.contains(&id) {
                ids[i] = id;
                taken.insert(id);
                kept += 1;
            }
            if ids[i] == id {
                stack.push((a, b));
            }
        }
    }
    kept
}

/// The pairs of a best in-order alignment of `olds` and `news` by `score` (0: no pair).
fn align(
    olds: &[NodeId],
    news: &[NodeId],
    score: &dyn Fn(NodeId, NodeId) -> u32,
) -> Vec<(NodeId, NodeId)> {
    let (rows, cols) = (olds.len(), news.len());
    let mut pairs = Vec::new();
    if rows.saturating_mul(cols) > ALIGN_CELLS {
        let mut next = 0;
        for &old in olds {
            if let Some(k) = (next..cols).find(|&k| score(old, news[k]) > 0) {
                pairs.push((old, news[k]));
                next = k + 1;
            }
        }
        return pairs;
    }
    // best[r * width + c]: the best total over olds[r..] and news[c..].
    let width = cols + 1;
    let mut best = vec![0u32; (rows + 1) * width];
    for r in (0..rows).rev() {
        for c in (0..cols).rev() {
            let s = score(olds[r], news[c]);
            let take = if s > 0 {
                s + best[(r + 1) * width + c + 1]
            } else {
                0
            };
            best[r * width + c] = take
                .max(best[(r + 1) * width + c])
                .max(best[r * width + c + 1]);
        }
    }
    let (mut r, mut c) = (0, 0);
    while r < rows && c < cols {
        let s = score(olds[r], news[c]);
        if s > 0 && best[r * width + c] == s + best[(r + 1) * width + c + 1] {
            pairs.push((olds[r], news[c]));
            r += 1;
            c += 1;
        } else if best[r * width + c] == best[(r + 1) * width + c] {
            r += 1;
        } else {
            c += 1;
        }
    }
    pairs
}
