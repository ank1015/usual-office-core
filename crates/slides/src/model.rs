//! The deck (SLIDES-MODEL-001): its size, themes, masters with their layouts, slides, sections,
//! custom shows, notes and handout masters, assets, comments, show settings, properties, and
//! the parts it keeps without modelling them.
//!
//! Each slide, layout, master, theme and notes page holds its `PresentationML` element as the file
//! has it ([`crate::pml`]), with the relationships of its part. What the deck orders itself
//! (slides, layouts, masters, sections, custom shows) it holds as lists of ids, and writes the
//! file's lists again from them.

use crate::pml::{
    CommentAuthorListXml, CommentListXml, CorePropsXml, IdEntry, LayoutXml, MasterXml,
    NotesMasterXml, NotesXml, PresentationPropsXml, PresentationXml, ShapeChoice, SlideXml,
};
use crate::xml_serde::XmlRoot;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::sync::{Arc, OnceLock};
use usual_base::hash::FxBuildHasher;
use usual_base::{FxHashMap, FxHashSet};
use usual_drawingml::table::TableStyleList;
use usual_drawingml::theme::ThemeXml;
use usual_drawingml::xml::Kept;

/// A relationship of a part: its id in the part, its type, and the part it names (by part name)
/// or the address outside the package.
pub type Rel = usual_ooxml::opc::Relationship;

/// The relationships of a part, in their order.
pub type Rels = Vec<Rel>;

/// Relationship types, after `http://schemas.openxmlformats.org/officeDocument/2006/relationships/`.
pub const RT: &str = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/";

/// Whether a relationship is of a standard type, named by its last segment (`slideLayout`,
/// `image`, …). Others' types of the same name are not it: `PowerPoint`'s modern comments are
/// `…/office/2018/10/relationships/comments`, not the legacy `p:cmLst`.
pub fn rel_is(rel: &Rel, kind: &str) -> bool {
    [
        "http://purl.oclc.org/ooxml/officeDocument/relationships/",
        RT,
    ]
    .iter()
    .any(|ns| rel.kind.strip_prefix(ns) == Some(kind))
}

/// The id of a relationship to `target` of `kind` (a last segment), added when there is none.
pub fn rel_id(rels: &mut Rels, kind: &str, target: &str) -> String {
    if let Some(r) = rels
        .iter()
        .find(|r| !r.external && r.target == target && rel_is(r, kind))
    {
        return r.id.clone();
    }
    let mut n = rels.len() + 1;
    let taken = |n: usize, rels: &Rels| rels.iter().any(|r| r.id == format!("rId{n}"));
    while taken(n, rels) {
        n += 1;
    }
    let id = format!("rId{n}");
    rels.push(Rel {
        id: id.clone(),
        kind: format!("{RT}{kind}"),
        target: target.to_owned(),
        external: false,
        written: String::new(),
    });
    id
}

/// `PowerPoint`'s modern comments and their authors: relationship types outside the standard's.
pub const MODERN_COMMENTS: &str =
    "http://schemas.microsoft.com/office/2018/10/relationships/comments";
pub const MODERN_AUTHORS: &str =
    "http://schemas.microsoft.com/office/2018/10/relationships/authors";

/// The id of a relationship of a whole type URI to `target`, added when there is none.
pub fn rel_id_uri(rels: &mut Rels, uri: &str, target: &str) -> String {
    if let Some(r) = rels
        .iter()
        .find(|r| !r.external && r.target == target && r.kind == uri)
    {
        return r.id.clone();
    }
    let mut n = rels.len() + 1;
    while rels.iter().any(|r| r.id == format!("rId{n}")) {
        n += 1;
    }
    let id = format!("rId{n}");
    rels.push(Rel {
        id: id.clone(),
        kind: uri.to_owned(),
        target: target.to_owned(),
        external: false,
        written: String::new(),
    });
    id
}

/// The part a relationship of `rels` names by its id.
pub fn rel_target<'a>(rels: &'a Rels, id: &str) -> Option<&'a str> {
    rels.iter()
        .find(|r| r.id == id && !r.external)
        .map(|r| r.target.as_str())
}

/// The relationships of the part an object is on.
pub(crate) fn owner_rels<'a>(owner: &Owner<'a>) -> Option<&'a Rels> {
    Some(match owner {
        Owner::Slide(s) => &s.rels,
        Owner::Layout(_, l) => &l.rels,
        Owner::Master(m) => &m.rels,
        Owner::Notes(s) => &s.notes.as_ref()?.rels,
        Owner::NotesMaster(m) | Owner::HandoutMaster(m) => &m.rels,
    })
}

/// The kind an object is, as `addShape` and the change records name it (SLIDES-SHAPE-001):
/// `shape`, `textBox`, `picture`, `table`, `chart`, `group`, `connector`, `smartArt`, `ole`,
/// `ink` or `kept`.
pub fn object_kind(shape: &ShapeChoice) -> &'static str {
    match shape {
        ShapeChoice::Shape(s) => {
            let text_box =
                s.nv.as_deref()
                    .and_then(|n| n.c_nv_sp_pr.as_deref())
                    .and_then(|p| p.tx_box)
                    == Some(true);
            if text_box { "textBox" } else { "shape" }
        }
        ShapeChoice::Group(_) => "group",
        ShapeChoice::Connector(_) => "connector",
        ShapeChoice::Picture(_) => "picture",
        ShapeChoice::ContentPart(_) => "ink",
        ShapeChoice::Frame(f) => {
            let data = f.graphic.as_deref().and_then(|g| g.data.as_deref());
            if data.is_some_and(|d| d.table.is_some()) {
                return "table";
            }
            match data
                .and_then(|d| d.uri.as_deref())
                .and_then(|u| u.rsplit('/').next())
            {
                Some("chart") => "chart",
                Some("diagram") => "smartArt",
                Some("ole") => "ole",
                _ => "kept",
            }
        }
        ShapeChoice::Alternate(a) => a.chosen().first().map_or("kept", object_kind),
        ShapeChoice::Other(_) => "kept",
    }
}

/// A part the deck models: its name, its element and its relationships.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(
    rename_all = "camelCase",
    default,
    bound(serialize = "T: XmlRoot", deserialize = "T: XmlRoot + Default")
)]
pub struct Part<T> {
    pub path: String,
    #[serde(with = "crate::xml_serde::root")]
    pub xml: T,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub rels: Rels,
}

/// The slide size (SLIDES-MODEL-003), in EMU, with `PowerPoint`'s `type` as written.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase")]
pub struct SlideSize {
    pub width: i64,
    pub height: i64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub kind: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase")]
pub struct NotesSize {
    pub width: i64,
    pub height: i64,
}

/// Who made a batch: `kind` is `person` or `agent`, shared across engines.
pub use usual_base::{Author, AuthorKind};

/// A theme (SLIDES-THEME-001).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase")]
pub struct Theme {
    pub id: String,
    pub path: String,
    #[serde(with = "crate::xml_serde::root")]
    #[cfg_attr(feature = "schema", schemars(with = "crate::schema::Xml"))]
    pub xml: ThemeXml,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[cfg_attr(feature = "schema", schemars(with = "Vec<crate::schema::Rel>"))]
    pub rels: Rels,
}

/// A master (SLIDES-MODEL-004) with its layouts in order.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase")]
pub struct Master {
    pub id: String,
    pub path: String,
    /// Its entry in the presentation's list: `PowerPoint`'s number for it.
    #[serde(with = "crate::xml_serde::root")]
    #[cfg_attr(feature = "schema", schemars(with = "crate::schema::Xml"))]
    pub entry: IdEntry,
    pub theme: String,
    pub revision: u64,
    /// Who last changed it, and when (SLIDES-AGENT-001).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub updated_by: Option<Author>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub updated_at: Option<i64>,
    #[serde(with = "crate::xml_serde::root")]
    #[cfg_attr(feature = "schema", schemars(with = "crate::schema::Xml"))]
    pub xml: MasterXml,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[cfg_attr(feature = "schema", schemars(with = "Vec<crate::schema::Rel>"))]
    pub rels: Rels,
    pub layouts: Vec<Arc<Layout>>,
}

/// A layout (SLIDES-MODEL-005).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase")]
pub struct Layout {
    pub id: String,
    pub path: String,
    #[serde(with = "crate::xml_serde::root")]
    #[cfg_attr(feature = "schema", schemars(with = "crate::schema::Xml"))]
    pub entry: IdEntry,
    pub revision: u64,
    /// Who last changed it, and when (SLIDES-AGENT-001).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub updated_by: Option<Author>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub updated_at: Option<i64>,
    #[serde(with = "crate::xml_serde::root")]
    #[cfg_attr(feature = "schema", schemars(with = "crate::schema::Xml"))]
    pub xml: LayoutXml,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[cfg_attr(feature = "schema", schemars(with = "Vec<crate::schema::Rel>"))]
    pub rels: Rels,
}

/// A slide (SLIDES-MODEL-006).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase")]
pub struct Slide {
    pub id: String,
    pub path: String,
    /// Its entry in the presentation's list: `PowerPoint`'s slide id (256 or more).
    #[serde(with = "crate::xml_serde::root")]
    #[cfg_attr(feature = "schema", schemars(with = "crate::schema::Xml"))]
    pub entry: IdEntry,
    pub layout: String,
    pub revision: u64,
    /// Who last changed it, and when (SLIDES-AGENT-001).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub updated_by: Option<Author>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub updated_at: Option<i64>,
    #[serde(with = "crate::xml_serde::root")]
    #[cfg_attr(feature = "schema", schemars(with = "crate::schema::Xml"))]
    pub xml: SlideXml,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[cfg_attr(feature = "schema", schemars(with = "Vec<crate::schema::Rel>"))]
    pub rels: Rels,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub notes: Option<Part<NotesXml>>,
    /// Legacy comments (`p:cmLst`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub comments: Option<Part<CommentListXml>>,
    /// Modern comment threads (`p188:cmLst`, SLIDES-AGENT-012).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub threads: Option<Part<crate::pml::ModernCommentListXml>>,
}

/// The notes master or the handout master (SLIDES-MODEL-012).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase")]
pub struct NotesMaster {
    pub id: String,
    pub path: String,
    #[serde(with = "crate::xml_serde::root")]
    #[cfg_attr(feature = "schema", schemars(with = "crate::schema::Xml"))]
    pub entry: IdEntry,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub theme: Option<String>,
    #[serde(with = "crate::xml_serde::root")]
    #[cfg_attr(feature = "schema", schemars(with = "crate::schema::Xml"))]
    pub xml: NotesMasterXml,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[cfg_attr(feature = "schema", schemars(with = "Vec<crate::schema::Rel>"))]
    pub rels: Rels,
}

/// A section (SLIDES-MODEL-011), from its first slide's index.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase")]
pub struct Section {
    pub id: String,
    pub name: String,
    pub start: usize,
    /// `PowerPoint`'s GUID for it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub guid: Option<String>,
    #[serde(
        default,
        skip_serializing_if = "Kept::is_empty",
        with = "crate::xml_serde::kept"
    )]
    #[cfg_attr(feature = "schema", schemars(with = "crate::schema::Kept"))]
    pub kept: Kept,
}

/// A custom show (SLIDES-MODEL-014).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase")]
pub struct CustomShow {
    pub id: String,
    pub name: String,
    /// `PowerPoint`'s number for it.
    pub number: u32,
    pub slides: Vec<String>,
    #[serde(
        default,
        skip_serializing_if = "Kept::is_empty",
        with = "crate::xml_serde::kept"
    )]
    #[cfg_attr(feature = "schema", schemars(with = "crate::schema::Kept"))]
    pub kept: Kept,
}

/// Bytes the deck holds once (SLIDES-MODEL-015), at their part name.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase")]
pub struct Asset {
    pub id: String,
    pub path: String,
    /// Its content type.
    #[serde(rename = "type")]
    pub content_type: String,
    pub sha256: String,
    #[serde(skip)]
    pub bytes: Arc<[u8]>,
}

/// A part kept without modelling it (SLIDES-PPTX-004): its bytes are an asset.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase")]
pub struct KeptPart {
    pub path: String,
    #[serde(rename = "type")]
    pub content_type: String,
    pub asset: String,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[cfg_attr(feature = "schema", schemars(with = "Vec<crate::schema::Rel>"))]
    pub rels: Rels,
}

/// The package around the parts: content types by extension, the overrides the file gave (for
/// their order), the package's own relationships, and the order of the parts in the zip.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase", default)]
pub struct Package {
    pub defaults: Vec<(String, String)>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub overrides: Vec<(String, String)>,
    #[cfg_attr(feature = "schema", schemars(with = "Vec<crate::schema::Rel>"))]
    pub rels: Rels,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub order: Vec<String>,
}

/// Where an indexed object lives inside a [`Deck`].
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum OwnerLoc {
    Slide(usize),
    Notes(usize),
    Layout(usize, usize),
    Master(usize),
    NotesMaster,
    HandoutMaster,
}

/// Path of child indices from an owner's `spTree` root to a shape.
/// Top-level shapes (99% of cases) avoid heap allocation completely.
#[derive(Debug, Clone)]
pub(crate) enum ShapePath {
    Top(usize),
    Nested(Box<[usize]>),
}

impl ShapePath {
    pub(crate) fn as_slice(&self) -> &[usize] {
        match self {
            Self::Top(i) => std::slice::from_ref(i),
            Self::Nested(p) => p,
        }
    }

    pub(crate) fn to_vec(&self) -> Vec<usize> {
        self.as_slice().to_vec()
    }
}

/// O(1) location of a shape inside a [`Deck`].
#[derive(Debug, Clone)]
pub(crate) struct ShapeLoc {
    pub owner: OwnerLoc,
    pub path: ShapePath,
}

/// Lazily-built O(1) lookup index for a [`Deck`].
#[derive(Debug, Clone)]
pub(crate) struct DeckIndex {
    pub slides: FxHashMap<String, usize>,
    pub masters: FxHashMap<String, usize>,
    pub layouts: FxHashMap<String, (usize, usize)>,
    pub themes: FxHashMap<String, usize>,
    pub assets: FxHashMap<String, usize>,
    pub shapes: FxHashMap<String, ShapeLoc>,
    pub taken: FxHashSet<String>,
}

impl DeckIndex {
    fn index_shapes(
        shapes: &[ShapeChoice],
        owner: OwnerLoc,
        prefix: &mut Vec<usize>,
        out: &mut FxHashMap<String, ShapeLoc>,
        taken: &mut FxHashSet<String>,
    ) {
        for (i, s) in shapes.iter().enumerate() {
            let id = s.id();
            if !id.is_empty() {
                let path = if prefix.is_empty() {
                    ShapePath::Top(i)
                } else {
                    let mut p = Vec::with_capacity(prefix.len() + 1);
                    p.extend_from_slice(prefix);
                    p.push(i);
                    ShapePath::Nested(p.into_boxed_slice())
                };
                out.entry(id.to_owned()).or_insert(ShapeLoc { owner, path });
                taken.insert(id.to_owned());
            }
            let children = s.children();
            if !children.is_empty() {
                prefix.push(i);
                Self::index_shapes(children, owner, prefix, out, taken);
                prefix.pop();
            }
        }
    }

    #[allow(clippy::unnecessary_box_returns, clippy::too_many_lines)]
    fn build(deck: &Deck) -> Box<Self> {
        let mut slides = FxHashMap::with_capacity_and_hasher(deck.slides.len(), FxBuildHasher);
        let mut masters = FxHashMap::with_capacity_and_hasher(deck.masters.len(), FxBuildHasher);
        let layout_count: usize = deck.masters.iter().map(|m| m.layouts.len()).sum();
        let mut layouts = FxHashMap::with_capacity_and_hasher(layout_count, FxBuildHasher);
        let mut themes = FxHashMap::with_capacity_and_hasher(deck.themes.len(), FxBuildHasher);
        let mut assets = FxHashMap::with_capacity_and_hasher(deck.assets.len(), FxBuildHasher);
        let mut shapes = FxHashMap::default();
        let mut taken = FxHashSet::default();
        let mut prefix = Vec::new();

        for (i, t) in deck.themes.iter().enumerate() {
            themes.entry(t.id.clone()).or_insert(i);
        }
        for (m_idx, m) in deck.masters.iter().enumerate() {
            masters.entry(m.id.clone()).or_insert(m_idx);
            taken.insert(m.id.clone());
            Self::index_shapes(
                Owner::Master(m).shapes(),
                OwnerLoc::Master(m_idx),
                &mut prefix,
                &mut shapes,
                &mut taken,
            );
            for (l_idx, l) in m.layouts.iter().enumerate() {
                layouts.entry(l.id.clone()).or_insert((m_idx, l_idx));
                taken.insert(l.id.clone());
                Self::index_shapes(
                    Owner::Layout(m, l).shapes(),
                    OwnerLoc::Layout(m_idx, l_idx),
                    &mut prefix,
                    &mut shapes,
                    &mut taken,
                );
            }
        }
        for (s_idx, s) in deck.slides.iter().enumerate() {
            slides.entry(s.id.clone()).or_insert(s_idx);
            taken.insert(s.id.clone());
            if s.xml.timing.is_some() {
                for e in crate::motion::effects(s) {
                    taken.insert(e.id);
                }
            }
            for c in s.comments.iter().flat_map(|c| c.xml.comments.iter()) {
                taken.insert(c.id.clone());
            }
            for c in s.threads.iter().flat_map(|c| c.xml.comments.iter()) {
                taken.insert(c.id.clone());
                for r in c.reply_lst.iter().flat_map(|l| l.replies.iter()) {
                    taken.insert(r.id.clone());
                }
            }
            Self::index_shapes(
                Owner::Slide(s).shapes(),
                OwnerLoc::Slide(s_idx),
                &mut prefix,
                &mut shapes,
                &mut taken,
            );
            if s.notes.is_some() {
                Self::index_shapes(
                    Owner::Notes(s).shapes(),
                    OwnerLoc::Notes(s_idx),
                    &mut prefix,
                    &mut shapes,
                    &mut taken,
                );
            }
        }
        if let Some(nm) = deck.notes_master.as_deref() {
            Self::index_shapes(
                Owner::NotesMaster(nm).shapes(),
                OwnerLoc::NotesMaster,
                &mut prefix,
                &mut shapes,
                &mut taken,
            );
        }
        if let Some(hm) = deck.handout_master.as_deref() {
            Self::index_shapes(
                Owner::HandoutMaster(hm).shapes(),
                OwnerLoc::HandoutMaster,
                &mut prefix,
                &mut shapes,
                &mut taken,
            );
        }
        for s in &deck.sections {
            taken.insert(s.id.clone());
        }
        for s in &deck.shows {
            taken.insert(s.id.clone());
        }
        for (i, a) in deck.assets.iter().enumerate() {
            assets.entry(a.id.clone()).or_insert(i);
            taken.insert(a.id.clone());
        }

        Box::new(Self {
            slides,
            masters,
            layouts,
            themes,
            assets,
            shapes,
            taken,
        })
    }
}

/// A deck.
#[derive(Debug)]
pub struct Deck {
    pub revision: u64,
    pub size: SlideSize,
    pub notes_size: NotesSize,
    pub themes: Vec<Arc<Theme>>,
    pub masters: Vec<Arc<Master>>,
    pub slides: Vec<Arc<Slide>>,
    pub sections: Vec<Section>,
    /// What the section list's extension keeps besides its sections.
    pub sections_kept: Kept,
    pub shows: Vec<CustomShow>,
    pub notes_master: Option<Arc<NotesMaster>>,
    pub handout_master: Option<Arc<NotesMaster>>,
    pub assets: Vec<Asset>,
    /// Comment authors (`commentAuthors.xml`); each slide holds its own comments.
    pub comment_authors: Option<Arc<Part<CommentAuthorListXml>>>,
    /// Modern comments' authors (`authors.xml`).
    pub authors: Option<Arc<Part<crate::pml::ModernAuthorListXml>>>,
    /// `presProps.xml`, with the show settings (SLIDES-SHOW-001).
    pub show_settings: Option<Arc<Part<PresentationPropsXml>>>,
    pub table_styles: Option<Arc<Part<TableStyleList>>>,
    /// `docProps/core.xml` (SLIDES-MODEL-017).
    pub properties: Option<Arc<Part<CorePropsXml>>>,
    pub presentation: Arc<Part<PresentationXml>>,
    pub kept: Vec<KeptPart>,
    /// Chart parts, held as their XML (SLIDES-CHART-001).
    pub charts: Vec<Arc<crate::chart::ChartPart>>,
    pub package: Arc<Package>,
    /// The bytes of each part as opened, while no batch has changed it: written back as they
    /// are (SLIDES-PPTX-004).
    pub(crate) unchanged: BTreeMap<String, Arc<[u8]>>,
    /// Lazily-populated O(1) lookup index; invalidated on structural mutations.
    pub(crate) index: OnceLock<Box<DeckIndex>>,
    /// `None` before the first `checkpoint_dirty` (all slides dirty); `Some` tracks dirty slide IDs.
    pub(crate) dirty_slides: Option<std::collections::BTreeSet<String>>,
    /// Slide IDs removed since the last `checkpoint_dirty`.
    pub(crate) deleted_slides: std::collections::BTreeSet<String>,
    /// Whether any manifest-level mutation occurred since the last `checkpoint_dirty`.
    pub(crate) manifest_dirty: bool,
    /// Persistent text-measurement cache across `display_list()` calls.
    #[cfg(feature = "views")]
    pub(crate) measure_cache: std::sync::Mutex<crate::display::text::MeasureCache>,
}

impl Clone for Deck {
    fn clone(&self) -> Self {
        Self {
            revision: self.revision,
            size: self.size.clone(),
            notes_size: self.notes_size.clone(),
            themes: self.themes.clone(),
            masters: self.masters.clone(),
            slides: self.slides.clone(),
            sections: self.sections.clone(),
            sections_kept: self.sections_kept.clone(),
            shows: self.shows.clone(),
            notes_master: self.notes_master.clone(),
            handout_master: self.handout_master.clone(),
            assets: self.assets.clone(),
            comment_authors: self.comment_authors.clone(),
            authors: self.authors.clone(),
            show_settings: self.show_settings.clone(),
            table_styles: self.table_styles.clone(),
            properties: self.properties.clone(),
            presentation: self.presentation.clone(),
            kept: self.kept.clone(),
            charts: self.charts.clone(),
            package: self.package.clone(),
            unchanged: self.unchanged.clone(),
            index: OnceLock::new(),
            dirty_slides: self.dirty_slides.clone(),
            deleted_slides: self.deleted_slides.clone(),
            manifest_dirty: self.manifest_dirty,
            #[cfg(feature = "views")]
            measure_cache: std::sync::Mutex::new(crate::display::text::MeasureCache::default()),
        }
    }
}

fn arc_slice_eq<T: PartialEq>(a: &[Arc<T>], b: &[Arc<T>]) -> bool {
    a.len() == b.len()
        && a.iter()
            .zip(b)
            .all(|(x, y)| Arc::ptr_eq(x, y) || **x == **y)
}

fn arc_opt_eq<T: PartialEq>(a: Option<&Arc<T>>, b: Option<&Arc<T>>) -> bool {
    match (a, b) {
        (Some(x), Some(y)) => Arc::ptr_eq(x, y) || **x == **y,
        (None, None) => true,
        _ => false,
    }
}

impl PartialEq for Deck {
    fn eq(&self, other: &Self) -> bool {
        self.revision == other.revision
            && self.size == other.size
            && self.notes_size == other.notes_size
            && arc_slice_eq(&self.themes, &other.themes)
            && arc_slice_eq(&self.masters, &other.masters)
            && arc_slice_eq(&self.slides, &other.slides)
            && self.sections == other.sections
            && self.sections_kept == other.sections_kept
            && self.shows == other.shows
            && arc_opt_eq(self.notes_master.as_ref(), other.notes_master.as_ref())
            && arc_opt_eq(self.handout_master.as_ref(), other.handout_master.as_ref())
            && self.assets == other.assets
            && arc_opt_eq(
                self.comment_authors.as_ref(),
                other.comment_authors.as_ref(),
            )
            && arc_opt_eq(self.authors.as_ref(), other.authors.as_ref())
            && arc_opt_eq(self.show_settings.as_ref(), other.show_settings.as_ref())
            && arc_opt_eq(self.table_styles.as_ref(), other.table_styles.as_ref())
            && arc_opt_eq(self.properties.as_ref(), other.properties.as_ref())
            && (Arc::ptr_eq(&self.presentation, &other.presentation)
                || *self.presentation == *other.presentation)
            && self.kept == other.kept
            && arc_slice_eq(&self.charts, &other.charts)
            && (Arc::ptr_eq(&self.package, &other.package) || *self.package == *other.package)
            && self.unchanged == other.unchanged
    }
}

/// Where an object is: on a slide, layout or master, or a notes page or master.
#[derive(Debug, Clone, Copy)]
pub enum Owner<'a> {
    Slide(&'a Slide),
    Layout(&'a Master, &'a Layout),
    Master(&'a Master),
    Notes(&'a Slide),
    NotesMaster(&'a NotesMaster),
    HandoutMaster(&'a NotesMaster),
}

impl<'a> Owner<'a> {
    /// The id of the slide, layout or master, or the notes body's name.
    pub fn id(&self) -> String {
        match self {
            Owner::Slide(s) => s.id.clone(),
            Owner::Layout(_, l) => l.id.clone(),
            Owner::Master(m) => m.id.clone(),
            Owner::Notes(s) => format!("{}:notes", s.id),
            Owner::NotesMaster(m) | Owner::HandoutMaster(m) => m.id.clone(),
        }
    }

    /// The objects on it, back to front.
    pub fn shapes(&self) -> &'a [ShapeChoice] {
        let tree = match self {
            Owner::Slide(s) => s.xml.c_sld.as_deref().and_then(|c| c.sp_tree.as_deref()),
            Owner::Layout(_, l) => l.xml.c_sld.as_deref().and_then(|c| c.sp_tree.as_deref()),
            Owner::Master(m) => m.xml.c_sld.as_deref().and_then(|c| c.sp_tree.as_deref()),
            Owner::Notes(s) => s
                .notes
                .as_ref()
                .and_then(|n| n.xml.c_sld.as_deref())
                .and_then(|c| c.sp_tree.as_deref()),
            Owner::NotesMaster(m) | Owner::HandoutMaster(m) => {
                m.xml.c_sld.as_deref().and_then(|c| c.sp_tree.as_deref())
            }
        };
        tree.map_or(&[], |t| t.shapes.as_slice())
    }
}

/// Walks a shape tree, groups' children after their group.
pub fn walk<'a>(shapes: &'a [ShapeChoice], f: &mut dyn FnMut(&'a ShapeChoice)) {
    for s in shapes {
        f(s);
        walk(s.children(), f);
    }
}

impl Deck {
    #[inline]
    pub(crate) fn index(&self) -> &DeckIndex {
        self.index.get_or_init(|| DeckIndex::build(self))
    }

    #[inline]
    pub(crate) fn invalidate_index(&mut self) {
        if self.index.get().is_some() {
            self.index = OnceLock::new();
        }
    }

    #[inline]
    pub(crate) fn is_id_taken(&self, id: &str) -> bool {
        self.index().taken.contains(id)
    }

    #[inline]
    pub(crate) fn slide_mut(&mut self, i: usize) -> &mut Slide {
        Arc::make_mut(&mut self.slides[i])
    }

    #[inline]
    pub(crate) fn master_mut(&mut self, i: usize) -> &mut Master {
        Arc::make_mut(&mut self.masters[i])
    }

    #[inline]
    pub(crate) fn layout_mut(&mut self, m: usize, l: usize) -> &mut Layout {
        Arc::make_mut(&mut Arc::make_mut(&mut self.masters[m]).layouts[l])
    }

    pub fn slide(&self, id: &str) -> Option<&Slide> {
        self.index()
            .slides
            .get(id)
            .and_then(|&i| self.slides.get(i))
            .map(Arc::as_ref)
    }

    /// A layout and its master.
    pub fn layout(&self, id: &str) -> Option<(&Master, &Layout)> {
        let &(m, l) = self.index().layouts.get(id)?;
        let master = self.masters.get(m)?;
        let layout = master.layouts.get(l)?;
        Some((master.as_ref(), layout.as_ref()))
    }

    pub fn master(&self, id: &str) -> Option<&Master> {
        self.index()
            .masters
            .get(id)
            .and_then(|&i| self.masters.get(i))
            .map(Arc::as_ref)
    }

    pub fn theme(&self, id: &str) -> Option<&Theme> {
        self.index()
            .themes
            .get(id)
            .and_then(|&i| self.themes.get(i))
            .map(Arc::as_ref)
    }

    pub fn asset(&self, id: &str) -> Option<&Asset> {
        self.index()
            .assets
            .get(id)
            .and_then(|&i| self.assets.get(i))
    }

    /// Every slide, layout, master and notes page, with what is on it.
    pub fn owners(&self) -> Vec<Owner<'_>> {
        let mut out = Vec::new();
        for m in &self.masters {
            out.push(Owner::Master(m));
            for l in &m.layouts {
                out.push(Owner::Layout(m, l));
            }
        }
        for s in &self.slides {
            out.push(Owner::Slide(s));
            if s.notes.is_some() {
                out.push(Owner::Notes(s));
            }
        }
        if let Some(m) = self.notes_master.as_deref() {
            out.push(Owner::NotesMaster(m));
        }
        if let Some(m) = self.handout_master.as_deref() {
            out.push(Owner::HandoutMaster(m));
        }
        out
    }

    /// An object by its id, with where it is.
    pub fn shape(&self, id: &str) -> Option<(Owner<'_>, &ShapeChoice)> {
        let loc = self.index().shapes.get(id)?;
        let owner = match loc.owner {
            OwnerLoc::Slide(i) => Owner::Slide(self.slides.get(i)?),
            OwnerLoc::Notes(i) => Owner::Notes(self.slides.get(i)?),
            OwnerLoc::Layout(m, l) => {
                let master = self.masters.get(m)?;
                Owner::Layout(master, master.layouts.get(l)?)
            }
            OwnerLoc::Master(m) => Owner::Master(self.masters.get(m)?),
            OwnerLoc::NotesMaster => Owner::NotesMaster(self.notes_master.as_deref()?),
            OwnerLoc::HandoutMaster => Owner::HandoutMaster(self.handout_master.as_deref()?),
        };
        let mut shapes = owner.shapes();
        let path = loc.path.as_slice();
        let (&leaf, parents) = path.split_last()?;
        for &idx in parents {
            shapes = shapes.get(idx)?.children();
        }
        Some((owner, shapes.get(leaf)?))
    }

    /// The deck's first slide number (`firstSlideNum`, default 1).
    pub fn first_slide_number(&self) -> i32 {
        self.presentation.xml.first_slide_num.unwrap_or(1)
    }

    /// The section each slide index is in, by section id.
    pub fn section_of(&self, index: usize) -> Option<&Section> {
        self.sections.iter().rev().find(|s| s.start <= index)
    }

    /// Returns the smallest free `<prefix><n>` (`n >= 1`) not currently taken anywhere in the deck,
    /// using the O(1) `DeckIndex` taken-ID set.
    #[must_use]
    pub fn next_id(&self, prefix: &str) -> String {
        use std::fmt::Write as _;
        let taken = &self.index().taken;
        let mut n = 1usize;
        let mut candidate = String::with_capacity(prefix.len() + 8);
        loop {
            candidate.clear();
            candidate.push_str(prefix);
            let _ = write!(&mut candidate, "{n}");
            if !taken.contains(&candidate) {
                return candidate;
            }
            n += 1;
        }
    }

    /// Clears the persistent run-measurement cache (call when new web fonts finish loading).
    #[cfg(feature = "views")]
    pub fn clear_measure_cache(&self) {
        if let Ok(mut guard) = self.measure_cache.lock() {
            guard.clear();
        }
    }
}

#[cfg(test)]
mod size_tests {
    use std::mem::size_of;

    #[test]
    fn struct_size_ceilings() {
        use crate::ops::Op;
        use crate::pml::ShapeChoice;
        use usual_drawingml::text::TextRun;
        use usual_drawingml::xml::{Empty, Kept, Text};

        #[cfg(target_pointer_width = "64")]
        {
            assert!(size_of::<Kept>() <= 8, "Kept = {}", size_of::<Kept>());
            assert!(size_of::<Empty>() <= 8, "Empty = {}", size_of::<Empty>());
            assert!(size_of::<Text>() <= 32, "Text = {}", size_of::<Text>());
            assert!(
                size_of::<TextRun>() <= 32,
                "TextRun = {}",
                size_of::<TextRun>()
            );
            assert!(
                size_of::<ShapeChoice>() <= 32,
                "ShapeChoice = {}",
                size_of::<ShapeChoice>()
            );
            assert!(size_of::<Op>() <= 128, "Op = {}", size_of::<Op>());
        }
    }
}
