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
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::sync::Arc;
use usual_drawingml::table::TableStyleList;
use usual_drawingml::theme::ThemeXml;
use usual_drawingml::xml::{Kept, is_default};

/// A relationship of a part: its id in the part, its type, and the part it names (by part name)
/// or the address outside the package.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Rel {
    pub id: String,
    /// The relationship type, the whole URI.
    pub kind: String,
    pub target: String,
    #[serde(default, skip_serializing_if = "is_default")]
    pub external: bool,
    /// The target as the file wrote it, written again while it names the same part.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub written: String,
}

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

/// A part the deck models: its name, its element and its relationships.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Part<T> {
    pub path: String,
    pub xml: T,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub rels: Rels,
}

/// The slide size (SLIDES-MODEL-003), in EMU, with `PowerPoint`'s `type` as written.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SlideSize {
    pub width: i64,
    pub height: i64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub kind: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NotesSize {
    pub width: i64,
    pub height: i64,
}

/// Who made a batch (CANVAS README): `kind` is `person` or `agent`.
#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Slides"))]
#[serde(rename_all = "camelCase")]
pub struct Author {
    pub id: String,
    pub kind: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub name: String,
}

/// A theme (SLIDES-THEME-001).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Theme {
    pub id: String,
    pub path: String,
    pub xml: ThemeXml,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub rels: Rels,
}

/// A master (SLIDES-MODEL-004) with its layouts in order.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Master {
    pub id: String,
    pub path: String,
    /// Its entry in the presentation's list: `PowerPoint`'s number for it.
    pub entry: IdEntry,
    pub theme: String,
    pub revision: u64,
    /// Who last changed it, and when (SLIDES-AGENT-001).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub updated_by: Option<Author>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub updated_at: Option<i64>,
    pub xml: MasterXml,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub rels: Rels,
    pub layouts: Vec<Layout>,
}

/// A layout (SLIDES-MODEL-005).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Layout {
    pub id: String,
    pub path: String,
    pub entry: IdEntry,
    pub revision: u64,
    /// Who last changed it, and when (SLIDES-AGENT-001).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub updated_by: Option<Author>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub updated_at: Option<i64>,
    pub xml: LayoutXml,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub rels: Rels,
}

/// A slide (SLIDES-MODEL-006).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Slide {
    pub id: String,
    pub path: String,
    /// Its entry in the presentation's list: `PowerPoint`'s slide id (256 or more).
    pub entry: IdEntry,
    pub layout: String,
    pub revision: u64,
    /// Who last changed it, and when (SLIDES-AGENT-001).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub updated_by: Option<Author>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub updated_at: Option<i64>,
    pub xml: SlideXml,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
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
#[serde(rename_all = "camelCase")]
pub struct NotesMaster {
    pub id: String,
    pub path: String,
    pub entry: IdEntry,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub theme: Option<String>,
    pub xml: NotesMasterXml,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub rels: Rels,
}

/// A section (SLIDES-MODEL-011), from its first slide's index.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Section {
    pub id: String,
    pub name: String,
    pub start: usize,
    /// `PowerPoint`'s GUID for it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub guid: Option<String>,
    #[serde(default, skip_serializing_if = "Kept::is_empty")]
    pub kept: Kept,
}

/// A custom show (SLIDES-MODEL-014).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CustomShow {
    pub id: String,
    pub name: String,
    /// `PowerPoint`'s number for it.
    pub number: u32,
    pub slides: Vec<String>,
    #[serde(default, skip_serializing_if = "Kept::is_empty")]
    pub kept: Kept,
}

/// Bytes the deck holds once (SLIDES-MODEL-015), at their part name.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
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
#[serde(rename_all = "camelCase")]
pub struct KeptPart {
    pub path: String,
    #[serde(rename = "type")]
    pub content_type: String,
    pub asset: String,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub rels: Rels,
}

/// The package around the parts: content types by extension, the overrides the file gave (for
/// their order), the package's own relationships, and the order of the parts in the zip.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Package {
    pub defaults: Vec<(String, String)>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub overrides: Vec<(String, String)>,
    pub rels: Rels,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub order: Vec<String>,
}

/// A deck.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Deck {
    pub revision: u64,
    pub size: SlideSize,
    pub notes_size: NotesSize,
    pub themes: Vec<Theme>,
    pub masters: Vec<Master>,
    pub slides: Vec<Slide>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub sections: Vec<Section>,
    /// What the section list's extension keeps besides its sections.
    #[serde(default, skip_serializing_if = "Kept::is_empty")]
    pub sections_kept: Kept,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub shows: Vec<CustomShow>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub notes_master: Option<NotesMaster>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub handout_master: Option<NotesMaster>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub assets: Vec<Asset>,
    /// Comment authors (`commentAuthors.xml`); each slide holds its own comments.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub comment_authors: Option<Part<CommentAuthorListXml>>,
    /// Modern comments' authors (`authors.xml`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub authors: Option<Part<crate::pml::ModernAuthorListXml>>,
    /// `presProps.xml`, with the show settings (SLIDES-SHOW-001).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub show_settings: Option<Part<PresentationPropsXml>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub table_styles: Option<Part<TableStyleList>>,
    /// `docProps/core.xml` (SLIDES-MODEL-017).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub properties: Option<Part<CorePropsXml>>,
    pub presentation: Part<PresentationXml>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub kept: Vec<KeptPart>,
    /// Chart parts, held as their XML (SLIDES-CHART-001).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub charts: Vec<crate::chart::ChartPart>,
    #[serde(default)]
    pub package: Package,
    /// The bytes of each part as opened, while no batch has changed it: written back as they
    /// are (SLIDES-PPTX-004).
    #[serde(skip)]
    pub(crate) unchanged: BTreeMap<String, Arc<[u8]>>,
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
    pub fn slide(&self, id: &str) -> Option<&Slide> {
        self.slides.iter().find(|s| s.id == id)
    }

    /// A layout and its master.
    pub fn layout(&self, id: &str) -> Option<(&Master, &Layout)> {
        self.masters
            .iter()
            .find_map(|m| m.layouts.iter().find(|l| l.id == id).map(|l| (m, l)))
    }

    pub fn master(&self, id: &str) -> Option<&Master> {
        self.masters.iter().find(|m| m.id == id)
    }

    pub fn theme(&self, id: &str) -> Option<&Theme> {
        self.themes.iter().find(|t| t.id == id)
    }

    pub fn asset(&self, id: &str) -> Option<&Asset> {
        self.assets.iter().find(|a| a.id == id)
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
        if let Some(m) = &self.notes_master {
            out.push(Owner::NotesMaster(m));
        }
        if let Some(m) = &self.handout_master {
            out.push(Owner::HandoutMaster(m));
        }
        out
    }

    /// An object by its id, with where it is.
    pub fn shape(&self, id: &str) -> Option<(Owner<'_>, &ShapeChoice)> {
        for owner in self.owners() {
            let mut found = None;
            walk(owner.shapes(), &mut |s| {
                if found.is_none() && s.id() == id {
                    found = Some(s);
                }
            });
            if let Some(s) = found {
                return Some((owner, s));
            }
        }
        None
    }

    /// The deck's first slide number (`firstSlideNum`, default 1).
    pub fn first_slide_number(&self) -> i32 {
        self.presentation.xml.first_slide_num.unwrap_or(1)
    }

    /// The section each slide index is in, by section id.
    pub fn section_of(&self, index: usize) -> Option<&Section> {
        self.sections.iter().rev().find(|s| s.start <= index)
    }
}
