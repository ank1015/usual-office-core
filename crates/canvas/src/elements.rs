//! The canvas's reads of frame elements and HTML (CANVAS-EL-008 to -010, -032, -033,
//! CANVAS-AGENT-009 to -014, -027): the html module's reads, given the frame's revision, the
//! form the stream shows (CANVAS-AGENT-017) and the blocks the canvas composes.

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};

use crate::components::InstanceCollapse;
use crate::doc::{self, Meter};
use crate::error::{Error, Result};
use crate::html::{self, AssetRef, Form, FormContext, HtmlParser, NodeId, SearchHit, SearchIn};
#[cfg(feature = "views")]
use crate::html::{
    Ancestor, ChildNode, ElementEntry, Hyperlink, LayerEntry, Outline, OutlineOptions, ReadHtml,
    ReadHtmlOptions, Rendered, Selected, TreeEntry,
};
use crate::model::{Frame, State};

impl State {
    /// A parse budget for one read; what it parses is added to `parseCount`.
    pub fn meter(&self) -> Meter {
        Meter::new(&self.parsed)
    }

    /// A frame and its parsed document, for a read.
    pub fn read_doc<'a>(
        &'a self,
        frame: &str,
        meter: &mut Meter,
    ) -> Result<(&'a Frame, &'a html::FrameDoc)> {
        let f = self
            .frame(frame)
            .ok_or_else(|| Error::not_found("frame", frame))?;
        Ok((f, f.doc.get(&mut meter.budget)?))
    }

    /// The document the agent and render forms are built from: the display document while a
    /// stream is open (CANVAS-AGENT-017), else the frame's own.
    pub fn form_doc<'a>(
        &'a self,
        frame: &str,
        meter: &mut Meter,
    ) -> Result<(&'a Frame, &'a html::FrameDoc)> {
        let f = self
            .frame(frame)
            .ok_or_else(|| Error::not_found("frame", frame))?;
        if let Some((display, newly)) = f.doc.stream_display() {
            if newly {
                meter.budget.parsed += display.source().len() as u64;
            }
            return Ok((f, display));
        }
        Ok((f, f.doc.get(&mut meter.budget)?))
    }

    /// Runs `read` with the agent-form context (instance collapse only; skips composed blocks).
    pub fn with_agent_form<R>(&self, read: impl FnOnce(&FormContext<'_>) -> R) -> R {
        let collapse = InstanceCollapse::new(&self.components, &HtmlParser);
        let ctx = FormContext {
            hook: Some(&collapse),
            ..FormContext::default()
        };
        read(&ctx)
    }

    /// Runs `read` with the form context of a frame: its composed blocks, the instance collapse
    /// of the agent form (CANVAS-COMP-027) and what the caller gives for the render form.
    pub fn with_forms<R>(
        &self,
        frame: &str,
        render: &RenderOptions,
        read: impl FnOnce(&FormContext<'_>) -> R,
    ) -> R {
        let composed = self.composed(frame);
        let collapse = InstanceCollapse::new(&self.components, &HtmlParser);
        let ctx = FormContext {
            hook: Some(&collapse),
            ..composed.context(
                render.asset_urls.as_ref(),
                render.runtime.as_deref(),
                render.font_faces.as_deref(),
            )
        };
        read(&ctx)
    }

    /// An element of a frame.
    pub fn element_node<'a>(
        &'a self,
        frame: &str,
        element: &str,
        meter: &mut Meter,
    ) -> Result<(&'a Frame, &'a html::FrameDoc, NodeId)> {
        let (f, d) = self.read_doc(frame, meter)?;
        let node = d
            .node(element)
            .map_err(|_| Error::not_found("element", element))?;
        Ok((f, d, node))
    }

    /// Whether a frame has an element (parsing it if needed).
    pub fn has_element(&self, frame: &str, element: &str) -> bool {
        let mut meter = self.meter();
        self.element_node(frame, element, &mut meter).is_ok()
    }

    /// An element's label (CANVAS-PROTO-011), or `None` when it is not there.
    pub fn element_label(&self, frame: &str, element: &str) -> Option<String> {
        let mut meter = self.meter();
        let (_, d, node) = self.element_node(frame, element, &mut meter).ok()?;
        Some(doc::label(d, node))
    }
}

/// A read with the revision of the frame it read (CANVAS-AGENT-004).
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Revised<T> {
    pub revision: u64,
    #[serde(flatten)]
    pub value: T,
}

/// `renderFrame`'s options (CANVAS-EL-009).
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RenderOptions {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub asset_urls: Option<BTreeMap<String, String>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub runtime: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub font_faces: Option<String>,
}

/// `frameHtml`'s options (CANVAS-EL-008, -010).
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct FrameHtmlOptions {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub form: Option<Form>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub ids: Option<bool>,
}

/// `versionHtml`'s options (CANVAS-MODEL-019): `frameHtml`'s and `renderFrame`'s.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct VersionHtmlOptions {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub form: Option<Form>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub ids: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub asset_urls: Option<BTreeMap<String, String>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub runtime: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub font_faces: Option<String>,
}

/// `elementHtml`'s options (CANVAS-EL-033).
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ElementHtmlOptions {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub form: Option<Form>,
    #[serde(default)]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub inner: bool,
}

/// `elementTree`'s options (CANVAS-EL-032).
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct TreeOptions {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub from: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub depth: Option<usize>,
}

/// `select`'s and `selectMany`'s options (CANVAS-AGENT-014).
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SelectOptions {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub root: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub limit: Option<i64>,
}

/// One frame of `selectMany`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
pub struct FrameSelection {
    pub frame: String,
    pub revision: u64,
    pub elements: Vec<String>,
}

/// `selectMany`'s result.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
pub struct SelectedMany {
    pub results: Vec<FrameSelection>,
    pub total: usize,
    pub truncated: bool,
}

/// `search`'s options (CANVAS-AGENT-012).
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SearchOptions {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub frames: Option<Vec<String>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub page: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub form: Option<Form>,
    #[serde(rename = "in", default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub within: Option<SearchIn>,
    #[serde(default)]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub case_sensitive: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub max_results: Option<i64>,
}

/// `countText`'s options (CANVAS-AGENT-015).
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CountTextOptions {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub form: Option<Form>,
}

/// `countText`'s result: how many times `replaceText` would find the text, in which form.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
pub struct TextCount {
    pub count: usize,
    #[cfg_attr(feature = "tsify", tsify(type = "CanvasForm | null"))]
    pub form: Option<Form>,
}

/// One match of `search`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
pub struct SearchResult {
    pub frame: String,
    #[serde(flatten)]
    pub hit: SearchHit,
}

/// `search`'s result.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
pub struct Searched {
    pub results: Vec<SearchResult>,
    pub total: usize,
    pub truncated: bool,
    pub revisions: BTreeMap<String, u64>,
}

/// `frameAssets`'s result (CANVAS-AGENT-027).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
pub struct FrameAssets {
    pub revision: u64,
    pub refs: Vec<AssetRef>,
}

#[cfg(feature = "views")]
const MAX_SEARCH_FRAMES: usize = 10_000;
#[cfg(feature = "views")]
const MAX_RESULTS: usize = 1_000;
#[cfg(feature = "views")]
const DEFAULT_RESULTS: usize = 100;

#[cfg(feature = "views")]
fn html_error(e: html::HtmlError) -> Error {
    e
}

#[cfg(feature = "views")]
impl State {
    /// `frameHtml(frame, { form?, ids? })` (CANVAS-EL-008, -010): the source form (default) or
    /// the agent form; `render` is `renderFrame`'s.
    pub fn frame_html(&self, frame: &str, opts: &FrameHtmlOptions) -> Result<String> {
        let form = opts.form.unwrap_or(Form::Source);
        if form == Form::Source {
            return Ok(self
                .frame(frame)
                .ok_or_else(|| Error::not_found("frame", frame))?
                .doc
                .source()
                .to_owned());
        }
        let mut meter = self.meter();
        let (_, d) = self.form_doc(frame, &mut meter)?;
        if form == Form::Render {
            return Ok(self.with_forms(frame, &RenderOptions::default(), |ctx| d.render(ctx).html));
        }
        Ok(self.with_agent_form(|ctx| d.frame_html(form, opts.ids.unwrap_or(true), Some(ctx))))
    }

    /// `renderFrame(frame, { assetUrls?, runtime?, fontFaces? })` (CANVAS-EL-009).
    pub fn render_frame(&self, frame: &str, opts: &RenderOptions) -> Result<Rendered> {
        let mut meter = self.meter();
        let (_, d) = self.form_doc(frame, &mut meter)?;
        Ok(self.with_forms(frame, opts, |ctx| d.render(ctx)))
    }

    /// `elementTree(frame, { from?, depth? })` (CANVAS-EL-032).
    pub fn element_tree(&self, frame: &str, opts: &TreeOptions) -> Result<Vec<TreeEntry>> {
        let mut meter = self.meter();
        let (f, d) = self.read_doc(frame, &mut meter)?;
        let from = match &opts.from {
            Some(id) => Some(d.node(id).map_err(|_| Error::not_found("element", id))?),
            None => None,
        };
        Ok(d.element_tree(from, opts.depth, f.locked))
    }

    /// `layers(frame)` (CANVAS-EDIT-041): the frame's layers, `body`'s element descendants.
    pub fn layers(&self, frame: &str) -> Result<Vec<LayerEntry>> {
        let mut meter = self.meter();
        let (f, d) = self.read_doc(frame, &mut meter)?;
        Ok(d.layers(f.locked))
    }

    /// `element(frame, element)` (CANVAS-EL-033).
    pub fn element_read(&self, frame: &str, element: &str) -> Result<ElementEntry> {
        let mut meter = self.meter();
        let (f, d, node) = self.element_node(frame, element, &mut meter)?;
        Ok(d.element(node, f.locked))
    }

    /// `childNodes(frame, element)` (CANVAS-EL-033).
    pub fn child_nodes(&self, frame: &str, element: &str) -> Result<Vec<ChildNode>> {
        let mut meter = self.meter();
        let (_, d, node) = self.element_node(frame, element, &mut meter)?;
        Ok(d.child_nodes(node))
    }

    /// `ancestors(frame, element)` (CANVAS-EL-033).
    pub fn ancestors(&self, frame: &str, element: &str) -> Result<Vec<Ancestor>> {
        let mut meter = self.meter();
        let (_, d, node) = self.element_node(frame, element, &mut meter)?;
        Ok(d.ancestors(node))
    }

    /// `hyperlink(frame, element)` (CANVAS-EL-028).
    pub fn hyperlink(&self, frame: &str, element: &str) -> Result<Hyperlink> {
        let mut meter = self.meter();
        let (_, d, node) = self.element_node(frame, element, &mut meter)?;
        Ok(d.hyperlink(node))
    }

    /// `elementSelector(frame, element)` (CANVAS-AGENT-010).
    pub fn element_selector(&self, frame: &str, element: &str) -> Result<String> {
        let mut meter = self.meter();
        let (_, d, node) = self.element_node(frame, element, &mut meter)?;
        Ok(d.element_selector(node))
    }

    /// `elementHtml(frame, element, { form?, inner? })` (CANVAS-EL-033).
    pub fn element_html(
        &self,
        frame: &str,
        element: &str,
        opts: &ElementHtmlOptions,
    ) -> Result<String> {
        let form = opts.form.unwrap_or(Form::Source);
        let mut meter = self.meter();
        let (_, d) = if form == Form::Source {
            self.read_doc(frame, &mut meter)?
        } else {
            self.form_doc(frame, &mut meter)?
        };
        let node = d
            .node(element)
            .map_err(|_| Error::not_found("element", element))?;
        if form == Form::Source {
            d.element_html(node, form, opts.inner, None)
        } else {
            self.with_agent_form(|ctx| d.element_html(node, form, opts.inner, Some(ctx)))
        }
        .map_err(html_error)
    }

    /// `readHtml(frame, { … })` (CANVAS-AGENT-009, -010).
    pub fn read_html(&self, frame: &str, opts: &ReadHtmlOptions) -> Result<Revised<ReadHtml>> {
        let mut meter = self.meter();
        let is_source = opts.form == Some(Form::Source);
        let (f, d) = if is_source {
            self.read_doc(frame, &mut meter)?
        } else {
            self.form_doc(frame, &mut meter)?
        };
        let value = if is_source {
            d.read_html(opts, None)
        } else {
            self.with_agent_form(|ctx| d.read_html(opts, Some(ctx)))
        }
        .map_err(html_error)?;
        Ok(Revised {
            revision: f.revision,
            value,
        })
    }

    /// `outline(frame, { root?, depth?, maxNodes? })` (CANVAS-AGENT-011).
    pub fn outline(&self, frame: &str, opts: &OutlineOptions) -> Result<Revised<Outline>> {
        let mut meter = self.meter();
        let (f, d) = self.form_doc(frame, &mut meter)?;
        let value = self
            .with_agent_form(|ctx| d.outline(opts, f.locked, Some(ctx)))
            .map_err(html_error)?;
        Ok(Revised {
            revision: f.revision,
            value,
        })
    }

    /// `search(query, { … })` (CANVAS-AGENT-012).
    pub fn search(&self, query: &str, opts: &SearchOptions) -> Result<Searched> {
        let max = match opts.max_results {
            None => DEFAULT_RESULTS,
            Some(m) => usize::try_from(m)
                .ok()
                .filter(|m| (1..=MAX_RESULTS).contains(m))
                .ok_or_else(|| Error::invalid("maxResults must be 1–1,000"))?,
        };
        let frames: Vec<String> = match (&opts.frames, &opts.page) {
            (Some(frames), _) => {
                if frames.len() > MAX_SEARCH_FRAMES {
                    return Err(Error::invalid("search at most 10,000 frames"));
                }
                for id in frames {
                    self.frame(id)
                        .ok_or_else(|| Error::not_found("frame", id))?;
                }
                frames.clone()
            }
            (None, Some(page)) => self
                .page(page)
                .ok_or_else(|| Error::not_found("page", page))?
                .stack
                .clone(),
            (None, None) => self.frames_in_order().map(|f| f.id.clone()).collect(),
        };
        let form = opts.form.unwrap_or(Form::Agent);
        let within = opts.within.unwrap_or_default();
        let mut out = Searched {
            results: Vec::new(),
            total: 0,
            truncated: false,
            revisions: BTreeMap::new(),
        };
        let mut meter = self.meter();
        for frame in frames {
            let (f, d) = if form == Form::Source {
                self.read_doc(&frame, &mut meter)?
            } else {
                self.form_doc(&frame, &mut meter)?
            };
            let hits = if form == Form::Source {
                d.search(query, form, within, opts.case_sensitive, None)
            } else {
                self.with_agent_form(|ctx| {
                    d.search(query, form, within, opts.case_sensitive, Some(ctx))
                })
            }
            .map_err(html_error)?;
            if hits.is_empty() {
                continue;
            }
            out.total += hits.len();
            out.revisions.insert(frame.clone(), f.revision);
            for hit in hits {
                if out.results.len() < max {
                    out.results.push(SearchResult {
                        frame: frame.clone(),
                        hit,
                    });
                } else {
                    out.truncated = true;
                }
            }
        }
        Ok(out)
    }

    /// `select(frame, selector, { root?, limit? })` (CANVAS-AGENT-014).
    pub fn select(
        &self,
        frame: &str,
        selector: &str,
        opts: &SelectOptions,
    ) -> Result<Revised<Selected>> {
        let mut meter = self.meter();
        let (f, d) = self.read_doc(frame, &mut meter)?;
        let root = match &opts.root {
            Some(id) => Some(d.node(id).map_err(|_| Error::not_found("element", id))?),
            None => None,
        };
        let value = d.select(selector, root, opts.limit).map_err(html_error)?;
        Ok(Revised {
            revision: f.revision,
            value,
        })
    }

    /// `countText(frame, find, { form? })` (CANVAS-AGENT-015): `replaceText`'s dry run.
    pub fn count_text(
        &self,
        frame: &str,
        find: &str,
        opts: &CountTextOptions,
    ) -> Result<Revised<TextCount>> {
        let mut meter = self.meter();
        let (f, d) = self.read_doc(frame, &mut meter)?;
        let (count, form) = self
            .with_forms(frame, &RenderOptions::default(), |ctx| {
                d.count_text(
                    find,
                    opts.form.unwrap_or(Form::Agent),
                    Some(ctx),
                    &mut meter.budget,
                )
            })
            .map_err(html_error)?;
        Ok(Revised {
            revision: f.revision,
            value: TextCount { count, form },
        })
    }

    /// `selectMany(frames | 'all', selector, { limit? })` (CANVAS-AGENT-014).
    pub fn select_many(
        &self,
        frames: Option<&[String]>,
        selector: &str,
        limit: Option<i64>,
    ) -> Result<SelectedMany> {
        let limit = match limit {
            None => html::limits::SELECT_DEFAULT_LIMIT,
            Some(l) => usize::try_from(l)
                .ok()
                .filter(|l| (1..=html::limits::SELECT_LIMIT).contains(l))
                .ok_or_else(|| Error::invalid("limit must be 1–10,000"))?,
        };
        let ids: Vec<String> = match frames {
            Some(frames) => frames.to_vec(),
            None => self.frames_in_order().map(|f| f.id.clone()).collect(),
        };
        let selector = html::Selector::parse(selector).map_err(html_error)?;
        let mut out = SelectedMany {
            results: Vec::new(),
            total: 0,
            truncated: false,
        };
        let mut meter = self.meter();
        let mut returned = 0usize;
        for frame in ids {
            let (f, d) = self.read_doc(&frame, &mut meter)?;
            let found = d.select_nodes(&selector, None);
            out.total += found.len();
            let room = limit.saturating_sub(returned);
            if found.len() > room {
                out.truncated = true;
            }
            let elements: Vec<String> = found.iter().take(room).map(|&n| d.id_of(n)).collect();
            returned += elements.len();
            if !found.is_empty() {
                out.results.push(FrameSelection {
                    frame: frame.clone(),
                    revision: f.revision,
                    elements,
                });
            }
        }
        Ok(out)
    }

    /// `matches(frame, element, selector)` (CANVAS-AGENT-014).
    pub fn matches(&self, frame: &str, element: &str, selector: &str) -> Result<bool> {
        let mut meter = self.meter();
        let (_, d, node) = self.element_node(frame, element, &mut meter)?;
        d.matches(node, selector).map_err(html_error)
    }

    /// Evaluates `selectors` against `elements` in `frame` in one call: returns, for each
    /// selector, the indices in `elements` that match it. Invalid or unsupported selectors yield
    /// an empty list.
    pub fn match_selectors(
        &self,
        frame: &str,
        elements: &[String],
        selectors: &[String],
    ) -> Result<Vec<Vec<usize>>> {
        let mut meter = self.meter();
        let (_, d) = self.read_doc(frame, &mut meter)?;
        let nodes: Vec<Option<NodeId>> = elements.iter().map(|id| d.node(id).ok()).collect();
        let mut out = Vec::with_capacity(selectors.len());
        for selector in selectors {
            let mut hits = Vec::new();
            if let Ok(parsed) = html::Selector::parse(selector) {
                for (i, node) in nodes.iter().enumerate() {
                    if let Some(n) = *node
                        && d.matches_parsed(n, &parsed)
                    {
                        hits.push(i);
                    }
                }
            }
            out.push(hits);
        }
        Ok(out)
    }

    /// `versionHtml(frame, version, options)` (CANVAS-MODEL-019) in any form.
    // spec: a version's agent and render forms compose the blocks of the frame as it is now
    // (its tokens, fonts and components), since versions keep only source and ids.
    pub fn version_form(
        &self,
        frame: &str,
        version: &str,
        opts: &VersionHtmlOptions,
    ) -> Result<String> {
        let f = self
            .frame(frame)
            .ok_or_else(|| Error::not_found("frame", frame))?;
        let v = f
            .versions
            .iter()
            .find(|v| v.id == version)
            .ok_or_else(|| Error::not_found("version", version))?;
        let form = opts.form.unwrap_or(Form::Source);
        if form == Form::Source {
            return Ok(v.html.clone());
        }
        let mut meter = self.meter();
        let next = doc::from_runs(&v.element_ids)
            .into_iter()
            .max()
            .unwrap_or(0)
            + 1;
        let (d, _) = html::FrameDoc::open(v.html.clone(), &v.element_ids, next, &mut meter.budget)?;
        let render = RenderOptions {
            asset_urls: opts.asset_urls.clone(),
            runtime: opts.runtime.clone(),
            font_faces: opts.font_faces.clone(),
        };
        Ok(self.with_forms(frame, &render, |ctx| {
            if form == Form::Render {
                d.render(ctx).html
            } else {
                d.frame_html(form, opts.ids.unwrap_or(true), Some(ctx))
            }
        }))
    }

    /// `frameAssets(frame)` (CANVAS-AGENT-027).
    pub fn frame_assets(&self, frame: &str) -> Result<FrameAssets> {
        let mut meter = self.meter();
        let (f, d) = self.read_doc(frame, &mut meter)?;
        Ok(FrameAssets {
            revision: f.revision,
            refs: d.asset_refs(&|id| self.asset(id).is_some()),
        })
    }
}
