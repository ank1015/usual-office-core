//! Reads for agents and the editor (CANVAS-COMP-027): the catalog, a definition with its parts,
//! usages, revisions, the preview sheet, and candidates for new components.

use std::collections::BTreeMap;
use std::fmt::Write as _;

use serde::{Deserialize, Serialize};

use super::error::{Error, code};
use super::infer::{is_utility, own_name};
use super::markup::{Fragment, collapse, escape_attribute};
use super::merge::{parts_of, template_value};
use super::model::{
    ComponentDef, Components, MainRef, Prop, PropKind, Slot, Source, Status, attr, check_prop_value,
};
use super::render::{Ids, InstanceState, Renderer, read_marker};
use super::tree::{ElementTree, instances};
use crate::tokens::Stamp;

/// How many instances of each component a frame's source holds, by component id: counted from
/// the `data-uo-instance` markers in the text, without parsing it.
pub fn instance_counts(source: &str) -> BTreeMap<String, usize> {
    let needle = format!(" {}=\"", attr::INSTANCE);
    let mut counts = BTreeMap::new();
    let mut rest = source;
    while let Some(at) = rest.find(&needle) {
        let after = &rest[at + needle.len()..];
        let end = after.find('"').unwrap_or(after.len());
        *counts.entry(after[..end].to_owned()).or_insert(0) += 1;
        rest = &after[end..];
    }
    counts
}

/// A component's use across the tab's frames.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
pub struct Usage {
    pub instances: usize,
    pub frames: usize,
}

/// One entry of `canvas.components()`.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
pub struct CatalogEntry {
    pub id: String,
    pub name: String,
    pub description: String,
    pub signature: String,
    /// A ready `<uo-use>` with every prop at its default.
    #[serde(rename = "use")]
    pub use_: String,
    pub rev: u32,
    pub main: Option<MainRef>,
    pub source: Option<Source>,
    pub status: Status,
    pub usage: Usage,
}

/// The prop values an instance shows when it sets none: an enum's or boolean's default, else
/// the template's own content.
pub fn default_props(renderer: &mut Renderer<'_>, def: &ComponentDef) -> Vec<(String, String)> {
    let template = renderer.template(&def.template);
    let parts = parts_of(&template);
    def.props
        .iter()
        .filter_map(|p| {
            let value = match p.kind {
                PropKind::Enum | PropKind::Boolean => p.default.clone(),
                _ => template_value(&p.name, &parts, &template),
            }?;
            Some((p.name.clone(), value))
        })
        .collect()
}

/// `<uo-use component="Name" …>` with every prop at its default.
pub fn use_tag(renderer: &mut Renderer<'_>, def: &ComponentDef) -> String {
    let mut tag = format!(
        "<{} component=\"{}\"",
        super::model::USE_TAG,
        escape_attribute(&def.name)
    );
    for (name, value) in default_props(renderer, def) {
        let _ = write!(tag, " {name}=\"{}\"", escape_attribute(&collapse(&value)));
    }
    let _ = write!(tag, "></{}>", super::model::USE_TAG);
    tag
}

/// `canvas.components({ query?, status? })`: the catalog, in definition order. `query` matches
/// the name or description, ignoring case. `frames` holds each frame's
/// [`instance_counts`].
///
/// spec: with no `status`, the catalog lists the active components.
pub fn catalog(
    renderer: &mut Renderer<'_>,
    query: Option<&str>,
    status: Option<Status>,
    frames: &[BTreeMap<String, usize>],
) -> Vec<CatalogEntry> {
    let components = renderer.components;
    let wanted = status.unwrap_or(Status::Active);
    let query = query
        .map(|q| q.trim().to_lowercase())
        .filter(|q| !q.is_empty());
    let mut out = Vec::new();
    for def in &components.components {
        if def.status != wanted {
            continue;
        }
        if let Some(q) = &query
            && !def.name.to_lowercase().contains(q)
            && !def.description.to_lowercase().contains(q)
        {
            continue;
        }
        let usage = frames.iter().fold(Usage::default(), |mut u, counts| {
            if let Some(&n) = counts.get(&def.id)
                && n > 0
            {
                u.instances += n;
                u.frames += 1;
            }
            u
        });
        out.push(CatalogEntry {
            id: def.id.clone(),
            name: def.name.clone(),
            description: def.description.clone(),
            signature: def.signature(),
            use_: use_tag(renderer, def),
            rev: def.rev,
            main: def.main.clone(),
            source: def.source.clone(),
            status: def.status,
            usage,
        });
    }
    out
}

/// One template element of a component, for `canvas.component(id)`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
pub struct PartRead {
    pub key: String,
    pub tag: String,
    /// Its `data-uo-prop` bindings as written, one `target:prop` (or bare prop) each.
    pub bindings: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub slot: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub condition: Option<String>,
}

/// `canvas.component(id)`: the definition plus its parts.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
pub struct ComponentRead {
    #[serde(flatten)]
    pub definition: ComponentDef,
    pub parts: Vec<PartRead>,
}

/// `canvas.component(id)`. spec: the kept revisions are left out (`componentRevisions` reads
/// them).
pub fn component_read(renderer: &mut Renderer<'_>, def: &ComponentDef) -> ComponentRead {
    let template = renderer.template(&def.template);
    let mut parts = Vec::new();
    if let Some(&root) = template.roots.first() {
        for el in template.descendants(root) {
            let Some(key) = template.attr(el, attr::PART) else {
                continue;
            };
            parts.push(PartRead {
                key: key.to_owned(),
                tag: template.tag(el).unwrap_or_default().to_owned(),
                bindings: template
                    .attr(el, attr::PROP)
                    .unwrap_or_default()
                    .split(',')
                    .map(str::trim)
                    .filter(|b| !b.is_empty())
                    .map(str::to_owned)
                    .collect(),
                slot: template.attr(el, attr::SLOT).map(|s| {
                    if s.trim().is_empty() {
                        "default".to_owned()
                    } else {
                        s.trim().to_owned()
                    }
                }),
                condition: template.attr(el, attr::IF).map(str::to_owned),
            });
        }
    }
    let mut definition = def.clone();
    definition.revisions.clear();
    ComponentRead { definition, parts }
}

/// One entry of `canvas.componentUsages(id)` and `canvas.instances(frame)`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
#[serde(rename_all = "camelCase")]
pub struct UsageRead {
    pub frame: String,
    pub page: String,
    pub component: String,
    /// The instance's root id.
    pub instance: String,
    /// Inside another instance?
    pub nested: bool,
    #[cfg_attr(feature = "tsify", tsify(type = "Record<string, string>"))]
    pub props: BTreeMap<String, String>,
    pub overridden_parts: Vec<String>,
    /// Is its component deleted (or not on the tab)?
    pub deleted: bool,
}

/// The instances of one frame, in document order, of `component` alone when given.
pub fn usages(
    tree: &dyn ElementTree,
    components: &Components,
    frame: &str,
    page: &str,
    component: Option<&str>,
) -> Vec<UsageRead> {
    instances(tree)
        .into_iter()
        .filter(|i| component.is_none_or(|c| c == i.component))
        .map(|i| {
            let marker = read_marker(&tree.attributes(&i.element));
            let state = marker.map(|m| m.state).unwrap_or_default();
            UsageRead {
                frame: frame.to_owned(),
                page: page.to_owned(),
                deleted: components
                    .get(&i.component)
                    .is_none_or(ComponentDef::is_deleted),
                component: i.component,
                instance: i.element,
                nested: i.nested,
                props: state.props,
                overridden_parts: state
                    .parts
                    .iter()
                    .filter(|(_, p)| !p.persisted().is_empty())
                    .map(|(k, _)| k.clone())
                    .collect(),
            }
        })
        .collect()
}

/// One entry of `canvas.componentRevisions(id, { full? })`.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
#[serde(rename_all = "camelCase")]
pub struct RevisionRead {
    pub rev: u32,
    pub render_rev: u32,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub template: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub raw_css: Option<String>,
    pub head: Vec<String>,
    pub props: Vec<Prop>,
    pub slots: Vec<Slot>,
    pub saved: Stamp,
}

impl ComponentDef {
    /// `canvas.componentRevisions(id, { full? })`: the kept revisions newest first, `template`
    /// and `rawCss` only when `full`.
    pub fn revision_list(&self, full: bool) -> Vec<RevisionRead> {
        self.revisions
            .iter()
            .rev()
            .map(|r| RevisionRead {
                rev: r.rev,
                render_rev: r.render_rev,
                template: full.then(|| r.template.clone()),
                raw_css: full.then(|| r.raw_css.clone()),
                head: r.head.clone(),
                props: r.props.clone(),
                slots: r.slots.clone(),
                saved: r.saved.clone(),
            })
            .collect()
    }
}

/// A preview prop: a value, or values to compare side by side.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
#[serde(untagged)]
pub enum PreviewValue {
    One(String),
    Many(Vec<String>),
}

impl<'de> Deserialize<'de> for PreviewValue {
    fn deserialize<D: serde::Deserializer<'de>>(d: D) -> std::result::Result<Self, D::Error> {
        struct V;
        impl<'de> serde::de::Visitor<'de> for V {
            type Value = PreviewValue;
            fn expecting(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result {
                f.write_str("a string or array of strings")
            }
            fn visit_str<E: serde::de::Error>(
                self,
                v: &str,
            ) -> std::result::Result<PreviewValue, E> {
                Ok(PreviewValue::One(v.to_owned()))
            }
            fn visit_string<E: serde::de::Error>(
                self,
                v: String,
            ) -> std::result::Result<PreviewValue, E> {
                Ok(PreviewValue::One(v))
            }
            fn visit_seq<A: serde::de::SeqAccess<'de>>(
                self,
                mut seq: A,
            ) -> std::result::Result<PreviewValue, A::Error> {
                let mut out = Vec::with_capacity(seq.size_hint().unwrap_or(0));
                while let Some(item) = seq.next_element()? {
                    out.push(item);
                }
                Ok(PreviewValue::Many(out))
            }
        }
        d.deserialize_any(V)
    }
}

/// The most cells a preview sheet holds.
pub const MAX_PREVIEW_CELLS: usize = 12;

/// The prop values of each cell of `canvas.componentPreview(id, { props? })`: one cell per
/// combination of the values given, the first prop varying slowest; one cell at the defaults
/// when none is given. A value is checked as an operation checks it (CANVAS-COMP-006); more
/// than 12 cells is refused with `too_large`.
pub fn preview_cells(
    def: &ComponentDef,
    props: &BTreeMap<String, PreviewValue>,
) -> Result<Vec<BTreeMap<String, String>>, Error> {
    let mut cells: Vec<BTreeMap<String, String>> = vec![BTreeMap::new()];
    for (name, value) in props {
        let values: Vec<String> = match value {
            PreviewValue::One(v) => vec![v.clone()],
            PreviewValue::Many(vs) => vs.clone(),
        };
        if values.is_empty() {
            return Err(Error::invalid(format!("no value given for {name}")));
        }
        for v in &values {
            check_prop_value(def, name, v)?;
        }
        if cells.len() * values.len() > MAX_PREVIEW_CELLS {
            return Err(Error::new(
                code::TOO_LARGE,
                format!(
                    "a preview holds at most {MAX_PREVIEW_CELLS} cells; these values make {}",
                    cells.len() * values.len()
                ),
            ));
        }
        cells = cells
            .into_iter()
            .flat_map(|cell| {
                values.iter().map(move |v| {
                    let mut c = cell.clone();
                    c.insert(name.clone(), v.clone());
                    c
                })
            })
            .collect();
    }
    Ok(cells)
}

/// The preview sheet's render-form document: one cell per entry of `cells`, 720 px wide, cells
/// 170 px high and growing to fit, laid out by the browser, which posts its laid-out size as
/// `uo:preview-size`. `head` is the token and component blocks of the render form
/// (CANVAS-TOKEN, [`component_blocks`](super::component_blocks)).
pub fn preview_document(
    renderer: &mut Renderer<'_>,
    def: &ComponentDef,
    cells: &[BTreeMap<String, String>],
    head: &str,
) -> String {
    let mut body = String::new();
    for (i, props) in cells.iter().enumerate() {
        let state = InstanceState {
            props: props.clone(),
            parts: BTreeMap::new(),
        };
        let mut out = Fragment::default();
        let mut no_ids = Ids::default();
        let markup = renderer
            .render(&mut out, None, def.current(), &state, None, &mut no_ids)
            .map(|root| out.outer_html(root))
            .unwrap_or_default();
        let _ = write!(body, "<div data-uo-cell=\"{i}\">{markup}</div>");
    }
    format!(
        "<!DOCTYPE html><html><head><meta charset=\"utf-8\">{head}<style data-uo-preview>\
         html,body{{margin:0}}body{{width:720px;display:grid;\
         grid-template-columns:repeat(auto-fit,minmax(220px,1fr))}}\
         [data-uo-cell]{{min-height:170px;box-sizing:border-box;padding:16px;display:flex;\
         align-items:center;justify-content:center}}</style></head><body>{body}\
         <script data-uo-preview>new ResizeObserver(function(){{var d=document.documentElement;\
         parent.postMessage({{type:'uo:preview-size',width:d.scrollWidth,height:d.scrollHeight}},'*')\
         }}).observe(document.body)</script></body></html>"
    )
}

/// What `canvas.componentCandidates()` looks for.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
#[serde(rename_all = "camelCase", default)]
pub struct CandidateOptions {
    pub limit: usize,
    pub min_occurrences: usize,
    pub min_frames: usize,
}

impl Default for CandidateOptions {
    fn default() -> Self {
        CandidateOptions {
            limit: 12,
            min_occurrences: 2,
            min_frames: 1,
        }
    }
}

/// Where one occurrence of a candidate is.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
pub struct CandidateExample {
    pub frame: String,
    pub element: String,
}

/// A repeated structure worth making a component.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
#[serde(rename_all = "camelCase")]
pub struct Candidate {
    pub suggested_name: String,
    pub occurrences: usize,
    pub frames: usize,
    pub elements_each: usize,
    pub sample_text: String,
    pub example: CandidateExample,
    /// Its shape, cut to 160 characters.
    pub shape: String,
}

/// A shape, its size, and its occurrences as (frame index, node).
type Group = (String, usize, Vec<(usize, usize)>);

/// The largest structure a shape is taken of.
const MAX_SHAPE_ELEMENTS: usize = 200;

fn suggested_name(f: &Fragment, el: usize) -> String {
    let class = f
        .attr(el, "data-name")
        .map(str::to_owned)
        .or_else(|| {
            f.attr(el, "class")?
                .split_ascii_whitespace()
                .rev()
                .find(|c| !is_utility(c))
                .map(str::to_owned)
        })
        .or_else(|| own_name(f, el))
        .unwrap_or_else(|| f.tag(el).unwrap_or("block").to_owned());
    class
        .split(['-', '_', ' '])
        .filter(|w| !w.is_empty())
        .map(|w| {
            let mut chars = w.chars();
            chars.next().map_or_else(String::new, |c| {
                c.to_uppercase().collect::<String>() + chars.as_str()
            })
        })
        .collect::<Vec<_>>()
        .join(" ")
}

fn sample_text(f: &Fragment, el: usize) -> String {
    let mut texts = Vec::new();
    let mut stack = vec![el];
    while let Some(at) = stack.pop() {
        match &f.nodes[at].data {
            super::markup::NodeData::Text(t) => texts.push(t.clone()),
            super::markup::NodeData::Element { tag, .. } if tag == "style" || tag == "script" => {}
            _ => stack.extend(f.nodes[at].children.iter().rev().copied()),
        }
    }
    let text = collapse(&texts.join(" "));
    let text = text.trim();
    if text.chars().count() > 80 {
        format!("{}…", text.chars().take(80).collect::<String>())
    } else {
        text.to_owned()
    }
}

/// `canvas.componentCandidates(options)` over the tab's frames, each read as a fragment (as
/// [`read_fragment`](super::read_fragment) reads it, from its `<body>`).
///
/// An element's shape is its tag, its sorted classes and its children's shapes (text ignored,
/// `style` and `script` skipped, none past 200 elements). Equal shapes group; groups rank by
/// size × count; an element inside a reported group is not reported again.
///
/// spec: an element alone is no candidate (a candidate has at least two elements), nor are
/// instances, mains, what is inside them, `html`, `head` and `body`.
#[allow(clippy::too_many_lines)] // shapes, groups, then the report
pub fn candidates(frames: &[(String, &Fragment)], options: CandidateOptions) -> Vec<Candidate> {
    // shape → its size and occurrences (frame index, node), in the order met.
    let mut groups: Vec<Group> = Vec::new();
    let mut index: BTreeMap<String, usize> = BTreeMap::new();
    for (fi, (_, f)) in frames.iter().enumerate() {
        let mut shapes: Vec<Option<(String, usize)>> = vec![None; f.nodes.len()];
        let mut order: Vec<usize> = Vec::new();
        for &root in &f.roots {
            order.extend(f.descendants(root));
        }
        for &el in order.iter().rev() {
            let tag = f.tag(el).unwrap_or_default();
            if tag == "style" || tag == "script" {
                continue;
            }
            let mut classes: Vec<&str> = f
                .attr(el, "class")
                .unwrap_or_default()
                .split_ascii_whitespace()
                .collect();
            crate::de::sort(&mut classes);
            let mut size = 1;
            let mut children = Vec::new();
            let mut whole = true;
            for child in f.element_children(el) {
                let ctag = f.tag(child).unwrap_or_default();
                if ctag == "style" || ctag == "script" {
                    continue;
                }
                match &shapes[child] {
                    Some((shape, n)) => {
                        size += n;
                        children.push(shape.clone());
                    }
                    None => whole = false,
                }
            }
            if !whole || size > MAX_SHAPE_ELEMENTS {
                continue;
            }
            let mut shape = tag.to_owned();
            for c in classes {
                shape.push('.');
                shape.push_str(c);
            }
            if !children.is_empty() {
                let _ = write!(shape, "({})", children.join(","));
            }
            shapes[el] = Some((shape, size));
        }
        // Candidate roots: not instances, mains or inside them, not html/head/body.
        let mut stack: Vec<usize> = f.roots.iter().rev().copied().collect();
        while let Some(el) = stack.pop() {
            if !f.is_element(el) {
                continue;
            }
            let tag = f.tag(el).unwrap_or_default();
            if tag == "head"
                || f.attr(el, attr::INSTANCE).is_some()
                || f.attr(el, attr::COMPONENT).is_some()
            {
                continue;
            }
            if !matches!(tag, "html" | "body")
                && let Some((shape, size)) = &shapes[el]
                && *size >= 2
            {
                let at = *index.entry(shape.clone()).or_insert_with(|| {
                    groups.push((shape.clone(), *size, Vec::new()));
                    groups.len() - 1
                });
                groups[at].2.push((fi, el));
            }
            stack.extend(f.element_children(el).into_iter().rev());
        }
    }
    let mut ranked: Vec<usize> = (0..groups.len()).collect();
    crate::de::sort_by_key(&mut ranked, |&g| {
        std::cmp::Reverse(groups[g].1 * groups[g].2.len())
    });
    let mut covered: Vec<Vec<bool>> = frames
        .iter()
        .map(|(_, f)| vec![false; f.nodes.len()])
        .collect();
    let mut out = Vec::new();
    for g in ranked {
        if out.len() >= options.limit {
            break;
        }
        let (shape, size, occurrences) = &groups[g];
        let open: Vec<(usize, usize)> = occurrences
            .iter()
            .copied()
            .filter(|&(fi, el)| !covered[fi][el])
            .collect();
        let mut in_frames: Vec<usize> = open.iter().map(|&(fi, _)| fi).collect();
        in_frames.dedup();
        if open.len() < options.min_occurrences.max(1) || in_frames.len() < options.min_frames {
            continue;
        }
        for &(fi, el) in &open {
            for d in frames[fi].1.descendants(el) {
                covered[fi][d] = true;
            }
        }
        let (fi, el) = open[0];
        let f = frames[fi].1;
        out.push(Candidate {
            suggested_name: suggested_name(f, el),
            occurrences: open.len(),
            frames: in_frames.len(),
            elements_each: *size,
            sample_text: sample_text(f, el),
            example: CandidateExample {
                frame: frames[fi].0.clone(),
                element: f.attr(el, attr::ID).unwrap_or_default().to_owned(),
            },
            shape: shape.chars().take(160).collect(),
        });
    }
    out
}
