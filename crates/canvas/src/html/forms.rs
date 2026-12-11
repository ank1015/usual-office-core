//! The three forms of a frame's HTML (CANVAS-EL-008 to -010, -033) and its asset references
//! (CANVAS-EL-009, CANVAS-AGENT-027). The agent and render forms are the source with a few
//! insertions and replacements, so every unchanged byte keeps its place relative to them.

use std::collections::{BTreeMap, BTreeSet};
use std::ops::Range;

use serde::{Deserialize, Serialize};

use super::builder::same_attrs;
use super::doc::{FrameDoc, element_id};
use super::error::HtmlError;
use super::ops::Form;
use super::serialize::{escape_attr, outer_html, outer_html_ids};
use super::tree::{NodeData, NodeId};

/// Collapses component instances in the agent form (CANVAS-COMP owns it).
pub trait AgentHook {
    /// The text the agent form writes in place of this element's outer HTML (an outermost
    /// component instance as its `<uo-use>` tag), or `None` to write it as it is. `ids` is the
    /// form's: without it the text carries no `data-uo-id`.
    fn collapse(&self, doc: &FrameDoc, element: NodeId, ids: bool) -> Option<String>;
}

/// What other files compose into the forms.
#[derive(Default, Clone, Copy)]
pub struct FormContext<'a> {
    /// `asset:<id>` → URL, for the render form.
    pub asset_urls: Option<&'a BTreeMap<String, String>>,
    /// The runtime slot's HTML (CANVAS-EL-009).
    pub runtime: Option<&'a str>,
    /// CSS text of further `@font-face` rules, at the font block's end.
    pub font_faces: Option<&'a str>,
    /// The token block's CSS (CANVAS-TOKEN-008), written as `<style data-uo-tokens>`.
    pub tokens_css: Option<&'a str>,
    /// The font block's CSS (CANVAS-MODEL-017), written as `<style data-uo-fonts>`.
    pub fonts_css: Option<&'a str>,
    /// Component CSS and head tags (CANVAS-COMP-014), markup written last in the head.
    pub component_head: Option<&'a str>,
    /// Collapses component instances in the agent form.
    pub hook: Option<&'a dyn AgentHook>,
}

impl std::fmt::Debug for FormContext<'_> {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("FormContext")
            .field("asset_urls", &self.asset_urls)
            .field("runtime", &self.runtime)
            .field("font_faces", &self.font_faces)
            .field("tokens_css", &self.tokens_css)
            .field("fonts_css", &self.fonts_css)
            .field("component_head", &self.component_head)
            .field("hook", &self.hook.is_some())
            .finish()
    }
}

/// An implied element of the render form (CANVAS-EL-009).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
pub struct Unmarked {
    pub element: String,
    pub parent: Option<String>,
    pub index: usize,
}

/// `renderFrame`'s result.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
#[serde(rename_all = "camelCase")]
pub struct Rendered {
    pub html: String,
    pub unmarked: Vec<Unmarked>,
    pub missing_assets: Vec<String>,
}

/// One `asset:<id>` the source names (CANVAS-AGENT-027).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
pub struct AssetRef {
    pub asset: String,
    pub element: String,
    /// `attr:<name>`, or `css` inside a `style` element.
    #[serde(rename = "where")]
    pub place: String,
    pub missing: bool,
}

/// A change the form makes to the source: `del` bytes at `at` become `ins`.
#[derive(Debug, Clone)]
pub(crate) struct FormEdit {
    pub at: usize,
    pub del: usize,
    pub ins: String,
    /// What the canvas supplies (the runtime slot, composed blocks).
    pub supplied: bool,
}

/// A form's text, with the edits that made it from the source.
#[derive(Debug, Clone)]
pub(crate) struct FormText {
    pub text: String,
    pub edits: Vec<FormEdit>,
}

impl FormText {
    /// The ranges of the form text the canvas supplies.
    pub fn supplied_ranges(&self) -> Vec<Range<usize>> {
        let mut out = Vec::new();
        let mut shift: isize = 0;
        for e in &self.edits {
            let start = e.at.wrapping_add_signed(shift);
            if e.supplied {
                out.push(start..start + e.ins.len());
            }
            #[allow(clippy::cast_possible_wrap)]
            {
                shift += e.ins.len() as isize - e.del as isize;
            }
        }
        out
    }

    /// The form offsets of non-decreasing source offsets, past the edits before each (inside a
    /// replacement, its start), in one sweep over the edits.
    pub fn to_form_sweep(&self, offsets: &[usize]) -> Vec<usize> {
        let mut out = Vec::with_capacity(offsets.len());
        let mut shift: isize = 0;
        let mut i = 0;
        for &o in offsets {
            let mut inside = None;
            while let Some(e) = self.edits.get(i) {
                if e.at > o || (e.at == o && e.del == 0) {
                    break;
                }
                if e.del > 0 && o < e.at + e.del && o > e.at {
                    inside = Some(e.at.wrapping_add_signed(shift));
                    break;
                }
                #[allow(clippy::cast_possible_wrap)]
                {
                    shift += e.ins.len() as isize - e.del as isize;
                }
                i += 1;
            }
            out.push(inside.unwrap_or_else(|| o.wrapping_add_signed(shift)));
        }
        out
    }

    /// The source offsets non-decreasing form offsets come from (inside an insertion, where it
    /// was inserted), in one sweep.
    pub fn to_source_sweep(&self, offsets: &[usize]) -> Vec<usize> {
        let mut out = Vec::with_capacity(offsets.len());
        let mut shift: isize = 0;
        let mut i = 0;
        for &f in offsets {
            let mut inside = None;
            while let Some(e) = self.edits.get(i) {
                let start = e.at.wrapping_add_signed(shift);
                if f < start {
                    break;
                }
                if f < start + e.ins.len() {
                    inside = Some(e.at);
                    break;
                }
                #[allow(clippy::cast_possible_wrap)]
                {
                    shift += e.ins.len() as isize - e.del as isize;
                }
                i += 1;
            }
            out.push(inside.unwrap_or_else(|| f.wrapping_add_signed(-shift)));
        }
        out
    }
}

fn apply_edits(src: &str, edits: &[FormEdit]) -> String {
    let mut out = String::with_capacity(src.len() + edits.len() * 20);
    let mut from = 0;
    for e in edits {
        out.push_str(&src[from..e.at]);
        out.push_str(&e.ins);
        from = e.at + e.del;
    }
    out.push_str(&src[from..]);
    out
}

fn asset_id_len(b: &[u8]) -> usize {
    b.iter()
        .take(64)
        .take_while(|c| c.is_ascii_alphanumeric() || **c == b'_' || **c == b'-')
        .count()
}

/// `asset:<id>` references in CSS text: `(range of asset:<id>, id)`, offsets into `css`.
#[allow(clippy::many_single_char_names)]
pub(crate) fn css_asset_refs(css: &str) -> Vec<(Range<usize>, String)> {
    let b = css.as_bytes();
    let mut out = Vec::new();
    let mut i = 0;
    while i + 4 <= b.len() {
        if !b[i..i + 4].eq_ignore_ascii_case(b"url(") {
            i += 1;
            continue;
        }
        let mut j = i + 4;
        while j < b.len() && b[j].is_ascii_whitespace() {
            j += 1;
        }
        let quote = (j < b.len() && (b[j] == b'"' || b[j] == b'\'')).then(|| b[j]);
        if quote.is_some() {
            j += 1;
        }
        if b.len() - j >= 6 && &b[j..j + 6] == b"asset:" {
            let n = asset_id_len(&b[j + 6..]);
            let mut k = j + 6 + n;
            let ok_quote = match quote {
                Some(q) => k < b.len() && b[k] == q,
                None => true,
            };
            if n > 0 && ok_quote {
                if quote.is_some() {
                    k += 1;
                }
                while k < b.len() && b[k].is_ascii_whitespace() {
                    k += 1;
                }
                if k < b.len() && b[k] == b')' {
                    out.push((j..j + 6 + n, css[j + 6..j + 6 + n].to_string()));
                }
            }
        }
        i = j.max(i + 1);
    }
    out
}

/// `asset:<id>` references of one attribute's raw value: offsets into `raw`.
fn attr_asset_refs(name: &str, raw: &str) -> Vec<(Range<usize>, String)> {
    let whole = |s: &str, at: usize| -> Option<(Range<usize>, String)> {
        let id = s.strip_prefix("asset:")?;
        (!id.is_empty() && asset_id_len(id.as_bytes()) == id.len())
            .then(|| (at..at + s.len(), id.to_string()))
    };
    match name {
        "src" | "href" | "xlink:href" | "poster" => {
            let t = raw.trim_start_matches(|c: char| c.is_ascii_whitespace());
            let at = raw.len() - t.len();
            let t = t.trim_end_matches(|c: char| c.is_ascii_whitespace());
            whole(t, at).into_iter().collect()
        }
        "srcset" => {
            let mut out = Vec::new();
            let mut at = 0;
            for cand in raw.split(',') {
                let t = cand.trim_start_matches(|c: char| c.is_ascii_whitespace());
                let start = at + (cand.len() - t.len());
                let url = t
                    .split(|c: char| c.is_ascii_whitespace())
                    .next()
                    .unwrap_or("");
                out.extend(whole(url, start));
                at += cand.len() + 1;
            }
            out
        }
        "style" if raw.contains('&') => {
            // The value as the attribute reads it (`url(&quot;asset:a3&quot;)`), each
            // reference mapped back to the raw bytes it was read from.
            let (decoded, map) = decode_attr(raw);
            css_asset_refs(&decoded)
                .into_iter()
                .map(|(r, id)| (map[r.start].0..map[r.end - 1].1, id))
                .collect()
        }
        "style" => css_asset_refs(raw),
        _ => Vec::new(),
    }
}

/// An attribute's raw value decoded, with the raw range each decoded byte was read from.
fn decode_attr(raw: &str) -> (String, Vec<(usize, usize)>) {
    let b = raw.as_bytes();
    let mut out = String::with_capacity(raw.len());
    let mut map = Vec::with_capacity(raw.len());
    let mut i = 0;
    while i < b.len() {
        let reference = (b[i] == b'&')
            .then(|| super::tokenizer::char_ref(b, i + 1, true))
            .flatten();
        let (text, n) = if let Some((text, n)) = reference {
            (text, n + 1)
        } else {
            let c = raw[i..].chars().next().unwrap_or('\u{fffd}');
            (c.to_string(), c.len_utf8())
        };
        out.push_str(&text);
        map.extend(std::iter::repeat_n((i, i + n), text.len()));
        i += n;
    }
    (out, map)
}

/// An asset URL written into an attribute of the given quote.
fn escape_for_quote(value: &str, quote: u8) -> String {
    match quote {
        b'\'' => escape_attr(value).replace('\'', "&#39;"),
        _ => escape_attr(value),
    }
}

/// The references of one unquoted attribute value, with their URLs.
type Refs<'u> = Vec<(Range<usize>, &'u String)>;

struct Scan {
    /// Each reference: element, where, source range, id.
    refs: Vec<(NodeId, String, Range<usize>, String)>,
    /// For each reference, its attribute's value span and quote (none in CSS text).
    values: Vec<Option<(Range<usize>, u8)>>,
}

impl FrameDoc {
    fn scan_assets(&self) -> Scan {
        let mut refs = Vec::new();
        let mut values = Vec::new();
        if !self.source.contains("asset:") {
            return Scan { refs, values };
        }
        let tree = &self.tree;
        for n in tree.elements() {
            let e = tree.el(n);
            for a in tree.el_attrs(e) {
                let Some(s) = a.src else { continue };
                let Some(v) = s.value_span() else { continue };
                let vr = v.range();
                let raw = &self.source[vr.clone()];
                for (r, id) in attr_asset_refs(&a.name, raw) {
                    refs.push((
                        n,
                        format!("attr:{}", a.name),
                        vr.start + r.start..vr.start + r.end,
                        id,
                    ));
                    values.push(Some((vr.clone(), s.quote_byte())));
                }
            }
            if e.is("style") {
                for &c in &tree.node(n).children {
                    if let Some(td) = tree.text(c) {
                        for &sp in &td.spans {
                            let spr = sp.range();
                            for (r, id) in css_asset_refs(&self.source[spr.clone()]) {
                                refs.push((
                                    n,
                                    "css".into(),
                                    spr.start + r.start..spr.start + r.end,
                                    id,
                                ));
                                values.push(None);
                            }
                        }
                    }
                }
            }
        }
        Scan { refs, values }
    }

    /// Every `asset:<id>` the source names (CANVAS-AGENT-027); `has_asset` says whether the
    /// canvas has the asset.
    pub fn asset_refs(&self, has_asset: &dyn Fn(&str) -> bool) -> Vec<AssetRef> {
        self.scan_assets()
            .refs
            .into_iter()
            .map(|(n, place, _, id)| AssetRef {
                missing: !has_asset(&id),
                asset: id,
                element: self.id_of(n),
                place,
            })
            .collect()
    }

    /// Where the runtime slot and the composed blocks go: first in the head.
    fn head_start_slot(&self) -> usize {
        let tree = &self.tree;
        if let Some(head) = tree.root_child("head")
            && let Some(t) = tree.el(head).start
        {
            return t.span.end_usize();
        }
        // spec: with the head implied, the slot goes where the parser implies it (the start of
        // the token that does), not right after the `html` start tag or the doctype: there it
        // would pull the comments and whitespace before that token into the head, and the
        // render form would no longer parse to the source's tree plus the slot.
        if let Some(at) = tree.head_implied_at {
            return at as usize;
        }
        if let Some(root) = tree.root()
            && let Some(t) = tree.el(root).start
        {
            return t.span.end_usize();
        }
        for &c in &tree.node(super::tree::DOCUMENT).children {
            if let NodeData::Doctype(d) = &tree.node(c).data {
                return d.span.end_usize();
            }
        }
        0
    }

    /// Where component CSS and head tags go: last in the head.
    ///
    /// spec: when an element inside the head is still open there (a head the source never
    /// closes, ending in an unclosed `template` or raw text), markup written there would land
    /// inside that element, so the blocks go first in the head after the composed blocks.
    fn head_end_slot(&self) -> usize {
        let tree = &self.tree;
        let Some(head) = tree.root_child("head") else {
            return self.source.len();
        };
        let e = tree.el(head);
        let at = match e.end() {
            Some(end) => end.start_usize(),
            None => (e.closed_at as usize).max(tree.content_end(head)),
        };
        let open_inside = tree.elements_from(head).skip(1).any(|n| {
            let d = tree.el(n);
            d.end().is_none()
                && !super::serialize::is_void_element(d.ns, &d.name)
                && !(d.ns != super::tree::Namespace::Html
                    && d.start.is_some_and(|t| t.self_closing))
                && (d.closed_at as usize) >= at
        });
        if open_inside {
            self.head_start_slot()
        } else {
            at
        }
    }

    /// The edits that make a form from the source, and the missing assets of the render form.
    #[allow(clippy::too_many_lines)]
    pub(crate) fn form_edits(
        &self,
        form: Form,
        ids: bool,
        ctx: Option<&FormContext>,
    ) -> (Vec<FormEdit>, Vec<String>) {
        let mut edits: Vec<(usize, u32, FormEdit)> = Vec::new();
        let mut missing: Vec<String> = Vec::new();
        if form == Form::Source {
            return (Vec::new(), missing);
        }
        let tree = &self.tree;
        let ctx = ctx.copied().unwrap_or_default();
        let mut collapsed: Vec<Range<usize>> = Vec::new();
        if form == Form::Agent
            && let Some(hook) = ctx.hook
        {
            let mut skip: Option<NodeId> = None;
            for n in tree.elements() {
                if skip.is_some_and(|s| tree.contains(s, n)) {
                    continue;
                }
                if let Some(text) = hook.collapse(self, n, ids) {
                    let r = tree.outer_range(n);
                    collapsed.push(r.clone());
                    edits.push((
                        r.start,
                        0,
                        FormEdit {
                            at: r.start,
                            del: r.end - r.start,
                            ins: text,
                            supplied: false,
                        },
                    ));
                    skip = Some(n);
                }
            }
        }
        let inside = |o: usize| collapsed.iter().any(|r| o >= r.start && o < r.end);
        let unmarked = if form == Form::Render {
            self.ark_unmarked()
        } else {
            BTreeSet::new()
        };
        if ids {
            for n in tree.elements() {
                let e = tree.el(n);
                if let Some(t) = e.start
                    && e.id != 0
                    && !inside(t.span.start_usize())
                    && !unmarked.contains(&n)
                {
                    let at = t.attrs_end as usize;
                    edits.push((
                        at,
                        1,
                        FormEdit {
                            at,
                            del: 0,
                            ins: format!(" data-uo-id=\"e{}\"", e.id),
                            supplied: false,
                        },
                    ));
                }
            }
        }
        if form == Form::Render {
            let urls = ctx.asset_urls;
            let rewrite_css = |css: &str, missing: &mut Vec<String>| -> String {
                let Some(urls) = urls else {
                    return css.to_string();
                };
                let mut out = String::new();
                let mut from = 0;
                for (r, id) in css_asset_refs(css) {
                    match urls.get(&id) {
                        Some(url) => {
                            out.push_str(&css[from..r.start]);
                            out.push_str(url);
                            from = r.end;
                        }
                        None => {
                            if !missing.contains(&id) {
                                missing.push(id);
                            }
                        }
                    }
                }
                out.push_str(&css[from..]);
                out
            };
            let mut head = String::new();
            if let Some(rt) = ctx.runtime {
                head.push_str(rt);
            }
            if let Some(css) = ctx.tokens_css {
                head.push_str("<style data-uo-tokens>");
                head.push_str(&rewrite_css(css, &mut missing));
                head.push_str("</style>");
            }
            if ctx.fonts_css.is_some() || ctx.font_faces.is_some() {
                head.push_str("<style data-uo-fonts>");
                head.push_str(&rewrite_css(ctx.fonts_css.unwrap_or(""), &mut missing));
                head.push_str(&rewrite_css(ctx.font_faces.unwrap_or(""), &mut missing));
                head.push_str("</style>");
            }
            if !head.is_empty() {
                let at = self.head_start_slot();
                edits.push((
                    at,
                    0,
                    FormEdit {
                        at,
                        del: 0,
                        ins: head,
                        supplied: true,
                    },
                ));
            }
            if let Some(markup) = ctx.component_head {
                let at = self.head_end_slot();
                let ins = rewrite_css(markup, &mut missing);
                edits.push((
                    at,
                    2,
                    FormEdit {
                        at,
                        del: 0,
                        ins,
                        supplied: true,
                    },
                ));
            }
            if let Some(urls) = urls {
                let scan = self.scan_assets();
                // Unquoted values with a mapped reference are written whole, quoted.
                let mut unquoted: BTreeMap<usize, (Range<usize>, Refs)> = BTreeMap::new();
                for ((_, _, r, id), value) in scan.refs.into_iter().zip(scan.values) {
                    let Some(url) = urls.get(&id) else {
                        if !missing.contains(&id) {
                            missing.push(id);
                        }
                        continue;
                    };
                    let ins = match value {
                        Some((v, 0)) => {
                            unquoted
                                .entry(v.start)
                                .or_insert_with(|| (v, Vec::new()))
                                .1
                                .push((r, url));
                            continue;
                        }
                        Some((_, quote)) => escape_for_quote(url, quote),
                        None => url.clone(),
                    };
                    edits.push((
                        r.start,
                        1,
                        FormEdit {
                            at: r.start,
                            del: r.end - r.start,
                            ins,
                            supplied: false,
                        },
                    ));
                }
                for (v, subs) in unquoted.into_values() {
                    let mut ins = String::from("\"");
                    let mut from = v.start;
                    for (r, url) in subs {
                        ins.push_str(&self.source[from..r.start].replace('"', "&quot;"));
                        ins.push_str(&escape_for_quote(url, b'"'));
                        from = r.end;
                    }
                    ins.push_str(&self.source[from..v.end].replace('"', "&quot;"));
                    ins.push('"');
                    edits.push((
                        v.start,
                        1,
                        FormEdit {
                            at: v.start,
                            del: v.end - v.start,
                            ins,
                            supplied: false,
                        },
                    ));
                }
            }
        }
        let len = self.source.len();
        if edits.iter().any(|e| e.0 == len && e.2.supplied)
            && let Some(closer) = self.doctype_closer()
        {
            edits.insert(
                0,
                (
                    len,
                    0,
                    FormEdit {
                        at: len,
                        del: 0,
                        ins: closer.to_string(),
                        supplied: true,
                    },
                ),
            );
        }
        crate::de::sort_by_key(&mut edits, |(at, order, _)| (*at, *order));
        (edits.into_iter().map(|(_, _, e)| e).collect(), missing)
    }

    /// spec: a source that ends inside a doctype (no `>`) would take blocks written after it
    /// into the doctype. The render form ends the doctype first, with what keeps the same
    /// doctype and quirks mode (`>` keeps a doctype missing its name or inside an identifier;
    /// ` x>` keeps one with a name forced into quirks, as the end of input forced it).
    fn doctype_closer(&self) -> Option<&'static str> {
        let tree = &self.tree;
        let doctype = |t: &super::tree::Tree| {
            t.node(super::tree::DOCUMENT)
                .children
                .iter()
                .find_map(|&c| match &t.node(c).data {
                    NodeData::Doctype(d) => Some((
                        d.name.clone(),
                        d.public_id.clone(),
                        d.system_id.clone(),
                        d.span.end_usize(),
                    )),
                    _ => None,
                })
        };
        let (name, public_id, system_id, end) = doctype(tree)?;
        if end != self.source.len() || self.source.ends_with('>') {
            return None;
        }
        [">", " x>"].into_iter().find(|closer| {
            let t = super::builder::parse_document(&format!("{}{closer}", self.source));
            t.quirks == tree.quirks
                && doctype(&t).is_some_and(|(n, p, s, _)| {
                    (n.as_str(), p.as_str(), s.as_str())
                        == (name.as_str(), public_id.as_str(), system_id.as_str())
                })
        })
    }

    /// A whole form with its edits.
    pub(crate) fn form_text(&self, form: Form, ids: bool, ctx: Option<&FormContext>) -> FormText {
        let (edits, _) = self.form_edits(form, ids, ctx);
        FormText {
            text: apply_edits(&self.source, &edits),
            edits,
        }
    }

    /// `frameHtml`: the source form (default) or the agent form, with or without ids
    /// (CANVAS-EL-008, -010). The render form is [`FrameDoc::render`].
    pub fn frame_html(&self, form: Form, ids: bool, ctx: Option<&FormContext>) -> String {
        match form {
            Form::Source => self.source.clone(),
            _ => self.form_text(form, ids, ctx).text,
        }
    }

    /// `renderFrame` (CANVAS-EL-009).
    pub fn render(&self, ctx: &FormContext) -> Rendered {
        let (edits, missing) = self.form_edits(Form::Render, true, Some(ctx));
        Rendered {
            html: apply_edits(&self.source, &edits),
            unmarked: self.unmarked(),
            missing_assets: missing,
        }
    }

    /// The elements with a start tag the render form writes without their id: every
    /// formatting element equal (same name and attributes) to ones the parser's Noah's Ark
    /// clause compared. With ids written they would no longer be equal, and the render form
    /// would parse to another tree (CANVAS-EL-009).
    fn ark_unmarked(&self) -> BTreeSet<NodeId> {
        let tree = &self.tree;
        if tree.ark.is_empty() {
            return BTreeSet::new();
        }
        let mut kinds: Vec<NodeId> = Vec::new();
        for &a in &tree.ark {
            let x = tree.el(a);
            if !kinds.iter().any(|&k| {
                let y = tree.el(k);
                x.ns == y.ns && x.name == y.name && same_attrs(tree.el_attrs(x), tree.el_attrs(y))
            }) {
                kinds.push(a);
            }
        }
        tree.elements()
            .filter(|&n| {
                let x = tree.el(n);
                x.start.is_some()
                    && kinds.iter().any(|&k| {
                        let y = tree.el(k);
                        x.ns == y.ns
                            && x.name == y.name
                            && same_attrs(tree.el_attrs(x), tree.el_attrs(y))
                    })
            })
            .collect()
    }

    /// The elements the render form writes without `data-uo-id`, in tree order, with their
    /// parents and places, for the runtime to set: the implied ones, and formatting elements the
    /// parser's Noah's Ark clause compares (see the render form).
    pub fn unmarked(&self) -> Vec<Unmarked> {
        let tree = &self.tree;
        let ark = self.ark_unmarked();
        tree.elements()
            .filter(|&n| tree.el(n).implied() || ark.contains(&n))
            .map(|n| {
                let parent = tree.parent_element(n);
                let index = match tree.node(n).parent {
                    Some(p) => tree.element_children(p).position(|c| c == n).unwrap_or(0),
                    None => 0,
                };
                Unmarked {
                    element: self.id_of(n),
                    parent: parent.map(|p| self.id_of(p)),
                    index,
                }
            })
            .collect()
    }

    /// `elementHtml` (CANVAS-EL-033): the element's outer HTML, or its inner HTML, in a form.
    /// The source form is the stored bytes; an implied element is serialized.
    ///
    /// # Errors
    ///
    /// None today; reserved for elements a form does not show.
    pub fn element_html(
        &self,
        node: NodeId,
        form: Form,
        inner: bool,
        ctx: Option<&FormContext>,
    ) -> Result<String, HtmlError> {
        let tree = &self.tree;
        let e = tree.el(node);
        if e.implied() && !inner {
            return Ok(if form == Form::Source {
                outer_html(tree, node)
            } else {
                outer_html_ids(tree, node, true)
            });
        }
        let range = if inner {
            let start = tree.content_start(node);
            start..tree.content_end(node).max(start)
        } else {
            tree.outer_range(node)
        };
        if form == Form::Source {
            return Ok(self.source[range].to_string());
        }
        if !inner
            && form == Form::Agent
            && let Some(hook) = ctx.and_then(|c| c.hook)
            && let Some(text) = hook.collapse(self, node, true)
        {
            return Ok(text);
        }
        let (edits, _) = self.form_edits(form, true, ctx);
        let inner_edits: Vec<FormEdit> = edits
            .into_iter()
            .filter(|ed| ed.at > range.start && ed.at + ed.del < range.end)
            .map(|ed| FormEdit {
                at: ed.at - range.start,
                ..ed
            })
            .collect();
        Ok(apply_edits(&self.source[range], &inner_edits))
    }

    /// The selector that finds the element in the agent and render forms and the live iframe.
    pub fn element_selector(&self, node: NodeId) -> String {
        format!("[data-uo-id=\"{}\"]", element_id(self.tree.el(node).id))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::html::error::Budget;

    fn doc(src: &str) -> FrameDoc {
        let mut b = Budget::new();
        FrameDoc::open(src.to_string(), &[], 1, &mut b).unwrap().0
    }

    #[test]
    fn canvas_el_010_agent_form_ids() {
        let d = doc("<p>a</p>");
        assert_eq!(
            d.frame_html(Form::Agent, true, None),
            "<p data-uo-id=\"e4\">a</p>"
        );
        assert_eq!(d.frame_html(Form::Agent, false, None), "<p>a</p>");
        let d = doc("<!doctype html><html><body class=x><img src=\"a.png\"/><svg><rect/></svg>");
        assert_eq!(
            d.frame_html(Form::Agent, true, None),
            "<!doctype html><html data-uo-id=\"e1\"><body class=x data-uo-id=\"e3\"><img src=\"a.png\" data-uo-id=\"e4\"/><svg data-uo-id=\"e5\"><rect data-uo-id=\"e6\"/></svg>"
        );
    }

    #[test]
    fn canvas_el_009_render_runtime_assets_unmarked() {
        let d = doc("<!doctype html><title>t</title><img src=\"asset:a1\"><img src='asset:a2'>");
        let mut urls = BTreeMap::new();
        urls.insert("a1".to_string(), "blob:x".to_string());
        let ctx = FormContext {
            asset_urls: Some(&urls),
            runtime: Some("<script data-uo-runtime></script>"),
            tokens_css: Some(":root{--a:1}"),
            ..FormContext::default()
        };
        let r = d.render(&ctx);
        assert_eq!(
            r.html,
            "<!doctype html><script data-uo-runtime></script><style data-uo-tokens>:root{--a:1}</style><title data-uo-id=\"e3\">t</title><img src=\"blob:x\" data-uo-id=\"e5\"><img src='asset:a2' data-uo-id=\"e6\">"
        );
        assert_eq!(r.missing_assets, vec!["a2".to_string()]);
        assert_eq!(
            r.unmarked,
            vec![
                Unmarked {
                    element: "e1".into(),
                    parent: None,
                    index: 0
                },
                Unmarked {
                    element: "e2".into(),
                    parent: Some("e1".into()),
                    index: 0
                },
                Unmarked {
                    element: "e4".into(),
                    parent: Some("e1".into()),
                    index: 1
                },
            ]
        );
        // With an explicit head, the runtime slot is its first child.
        let d = doc("<html><head><meta charset=utf-8></head><body></body></html>");
        let r = d.render(&FormContext {
            runtime: Some("<script data-uo-runtime></script>"),
            component_head: Some("<style data-uo-component-css=\"c1\">.a{}</style>"),
            ..FormContext::default()
        });
        assert!(r.html.starts_with(
            "<html data-uo-id=\"e1\"><head data-uo-id=\"e2\"><script data-uo-runtime></script><meta"
        ));
        assert!(
            r.html
                .contains("<style data-uo-component-css=\"c1\">.a{}</style></head>")
        );
    }

    #[test]
    fn canvas_agent_027_asset_refs() {
        let d = doc(
            "<img src=\"asset:a1\" srcset=\"asset:a3 1x, b.png 2x\"><style>.h{background:url(asset:a2)}</style><p style=\"background: url('asset:a4')\">",
        );
        let refs = d.asset_refs(&|id| id != "a2");
        let got: Vec<(&str, &str, &str, bool)> = refs
            .iter()
            .map(|r| {
                (
                    r.asset.as_str(),
                    r.element.as_str(),
                    r.place.as_str(),
                    r.missing,
                )
            })
            .collect();
        assert_eq!(
            got,
            vec![
                ("a1", "e4", "attr:src", false),
                ("a3", "e4", "attr:srcset", false),
                ("a2", "e5", "css", true),
                ("a4", "e6", "attr:style", false),
            ]
        );
    }
}
