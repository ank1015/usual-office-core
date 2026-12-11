//! What a canvas holds (CANVAS-MODEL-001): pages with their stacks of frames, frames, ruler
//! guides, assets, and the sections other files own, plus the open streams.

use std::collections::BTreeMap;
use std::sync::Arc;

use serde::{Deserialize, Serialize};

use crate::comments::Thread;
use crate::context::Author;
use crate::doc::FrameDoc;
use crate::links::{Anchor, Link};
use crate::util::{is_false, is_zero, num};

pub const MAX_PAGES: usize = 100;
pub const MAX_FRAMES: usize = 5_000;
pub const MAX_GUIDES: usize = 500;
pub const MAX_ASSETS: usize = 2_000;
pub const MAX_ASSET_BYTES: usize = 500 * 1024 * 1024;
pub const MAX_VERSIONS: usize = 50;
pub const MAX_VERSION_BYTES: usize = 30_000_000;
pub const MAX_SOURCE_BYTES: usize = 3_000_000;

/// A page. Its frames' stack is kept beside it in the canvas.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
#[serde(rename_all = "camelCase")]
pub struct Page {
    pub id: String,
    pub name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub background: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub flow_start: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PageSlot {
    pub page: Page,
    /// Frame ids, back to front.
    pub stack: Vec<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "lowercase")]
pub enum Axis {
    Vertical,
    Horizontal,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
pub struct Guide {
    pub id: String,
    pub page: String,
    pub axis: Axis,
    #[serde(serialize_with = "num")]
    pub at: f64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "lowercase")]
pub enum FontStyle {
    Normal,
    Italic,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
pub struct FontFace {
    pub family: String,
    pub weight: String,
    pub style: FontStyle,
    /// The face's `font-variation-settings` (`"opsz" 36`): its axes' values wherever it is used.
    #[serde(
        rename = "variationSettings",
        default,
        skip_serializing_if = "Option::is_none"
    )]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub variation_settings: Option<String>,
}

/// `addAsset`'s font face: a part left out is read from the font file (CANVAS-MODEL-017).
#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
pub struct FontFaceInput {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub family: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub weight: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub style: Option<FontStyle>,
    /// Never read from the file: a face has none unless given.
    #[serde(
        rename = "variationSettings",
        default,
        skip_serializing_if = "Option::is_none"
    )]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub variation_settings: Option<String>,
}

impl From<FontFace> for FontFaceInput {
    fn from(face: FontFace) -> Self {
        FontFaceInput {
            family: Some(face.family),
            weight: Some(face.weight),
            style: Some(face.style),
            variation_settings: face.variation_settings,
        }
    }
}

/// An asset of another canvas tab's publication, supplied with `setLibraries` so that using
/// or pulling its components copies it (CANVAS-COMP-028). Not stored.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
pub struct LibraryAsset {
    /// The library's tab.
    pub tab: String,
    pub id: String,
    pub name: String,
    pub mime: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub font: Option<FontFace>,
    #[serde(skip)]
    #[cfg_attr(feature = "tsify", tsify(skip))]
    pub bytes: Arc<[u8]>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Asset {
    pub id: String,
    pub name: String,
    pub mime: String,
    pub font: Option<FontFace>,
    pub bytes: Arc<[u8]>,
    pub width: Option<u32>,
    pub height: Option<u32>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "lowercase")]
pub enum VersionReason {
    Replace,
    Stream,
    Restore,
    Saved,
}

/// An earlier state of a frame (CANVAS-MODEL-018).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase")]
pub struct Version {
    pub id: String,
    pub saved_at: u64,
    pub saved_by: Author,
    pub reason: VersionReason,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub label: Option<String>,
    #[serde(serialize_with = "num")]
    pub width: f64,
    #[serde(serialize_with = "num")]
    pub height: f64,
    pub html: String,
    pub element_ids: Vec<[u32; 2]>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "snake_case")]
pub enum ApprovalStatus {
    ReadyForDev,
    NeedsReview,
}

/// A person's sign-off (CANVAS-AGENT-025).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
pub struct Approval {
    pub status: ApprovalStatus,
    pub by: Author,
    pub via: Option<Author>,
    pub at: u64,
    pub revision: u64,
}

/// A frame: an HTML document shown as a box on a page (CANVAS-MODEL-007).
#[derive(Debug, Clone, PartialEq)]
pub struct Frame {
    pub id: String,
    pub page: String,
    pub name: String,
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
    pub rotation: f64,
    pub hidden: bool,
    pub locked: bool,
    pub standalone: bool,
    pub doc: FrameDoc,
    pub revision: u64,
    pub created_at: u64,
    pub created_by: Author,
    pub updated_at: u64,
    pub updated_by: Author,
    pub approval: Option<Approval>,
    pub versions: Vec<Arc<Version>>,
    pub next_version: u64,
}

/// A frame as the native file writes it (CANVAS-MODEL-002), and as `restoreFrame` takes it.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase")]
pub struct FrameRecord {
    pub id: String,
    pub page: String,
    pub name: String,
    #[serde(serialize_with = "num")]
    pub x: f64,
    #[serde(serialize_with = "num")]
    pub y: f64,
    #[serde(serialize_with = "num")]
    pub width: f64,
    #[serde(serialize_with = "num")]
    pub height: f64,
    #[serde(default, skip_serializing_if = "is_zero", serialize_with = "num")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub rotation: f64,
    #[serde(default, skip_serializing_if = "is_false")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub hidden: bool,
    #[serde(default, skip_serializing_if = "is_false")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub locked: bool,
    #[serde(default, skip_serializing_if = "is_false")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub standalone: bool,
    pub html: String,
    pub element_ids: Vec<[u32; 2]>,
    pub next_element_id: u32,
    pub revision: u64,
    pub created_at: u64,
    pub created_by: Author,
    pub updated_at: u64,
    pub updated_by: Author,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub approval: Option<Approval>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub versions: Vec<Version>,
    #[serde(default = "one", skip_serializing_if = "is_one")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub next_version: u64,
}

fn one() -> u64 {
    1
}

#[allow(clippy::trivially_copy_pass_by_ref)]
fn is_one(value: &u64) -> bool {
    *value == 1
}

impl Frame {
    pub fn record(&self) -> FrameRecord {
        FrameRecord {
            id: self.id.clone(),
            page: self.page.clone(),
            name: self.name.clone(),
            x: self.x,
            y: self.y,
            width: self.width,
            height: self.height,
            rotation: self.rotation,
            hidden: self.hidden,
            locked: self.locked,
            standalone: self.standalone,
            html: self.doc.source().to_owned(),
            element_ids: self.doc.runs(),
            next_element_id: self.doc.next_element_id(),
            revision: self.revision,
            created_at: self.created_at,
            created_by: self.created_by.clone(),
            updated_at: self.updated_at,
            updated_by: self.updated_by.clone(),
            approval: self.approval.clone(),
            versions: self.versions.iter().map(|v| (**v).clone()).collect(),
            next_version: self.next_version,
        }
    }

    /// A frame from its record, as it stands (checks are the caller's).
    pub fn from_record(record: FrameRecord) -> Self {
        Self {
            doc: FrameDoc::stored(record.html, record.element_ids, record.next_element_id),
            id: record.id,
            page: record.page,
            name: record.name,
            x: record.x,
            y: record.y,
            width: record.width,
            height: record.height,
            rotation: record.rotation,
            hidden: record.hidden,
            locked: record.locked,
            standalone: record.standalone,
            revision: record.revision,
            created_at: record.created_at,
            created_by: record.created_by,
            updated_at: record.updated_at,
            updated_by: record.updated_by,
            approval: record.approval,
            versions: record.versions.into_iter().map(Arc::new).collect(),
            next_version: record.next_version,
        }
    }

    pub fn source_bytes(&self) -> usize {
        self.doc.source().len()
    }
}

/// A Storybook source the canvas imported from (CANVAS-IO-018), kept as the file has it.
pub type StorybookSource = serde_json::Value;

/// What a consequential rewrite does to one frame's parsed document: the html module's result,
/// or a refusal.
pub type RewriteFn = dyn Fn(
        &mut crate::html::FrameDoc,
        &mut crate::html::Env,
    ) -> std::result::Result<crate::html::Applied, crate::html::HtmlError>
    + Send
    + Sync;

/// A deferred rewrite that is worked out when it runs (CANVAS-AGENT-020).
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Redo {
    /// Writes the link as it is then (CANVAS-LINK-003).
    Link(String),
    /// Renders the instances of these components again (CANVAS-COMP-015).
    Propagate(Vec<String>),
    /// Brings the component's main up to its definition (CANVAS-COMP-002).
    SyncMain(String),
    /// Moves the component's instance marks between render revisions (CANVAS-TOKEN-009).
    Marks(String, u32, u32),
}

/// A consequential rewrite of a frame's document, to run now or when its stream ends
/// (CANVAS-AGENT-020). The module that causes it supplies the rewrite.
#[derive(Clone)]
pub struct Rewrite {
    pub cause: crate::change::Cause,
    /// The token or theme rename it makes, when it is one: a later opposite rename cancels it.
    pub rename: Option<crate::tokens::Rewrite>,
    /// Work run again from the state as it is when the stream ends, in place of `run`.
    pub redo: Option<Redo>,
    pub run: Arc<RewriteFn>,
}

impl std::fmt::Debug for Rewrite {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Rewrite")
            .field("cause", &self.cause)
            .finish_non_exhaustive()
    }
}

/// An open stream (CANVAS-AGENT-016).
#[derive(Debug, Clone)]
pub struct Stream {
    pub owner: Author,
    pub started_at: u64,
    pub last_at: u64,
    /// The frame's source and ids before the stream began.
    pub base_html: String,
    pub base_ids: Vec<[u32; 2]>,
    /// The source's length in UTF-16 units, kept as chunks arrive.
    pub len16: usize,
    /// Whether the first non-empty chunk was escaped HTML (CANVAS-AGENT-023), once known.
    pub escaped: Option<bool>,
    /// The base's forms, joined, for the inline-data check of chunks (CANVAS-AGENT-021).
    pub held: Arc<Vec<String>>,
    /// Consequential rewrites waiting for the end (CANVAS-AGENT-020).
    pub pending: Vec<Rewrite>,
    /// The ids of the change that began the stream, which its elements take (CHANGE-ID-001).
    pub ids: Option<crate::html::ChangeIds>,
}

/// What a canvas file is: a design canvas, or the page of an HTML tab (HTML-MODEL-001).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
#[serde(rename_all = "camelCase")]
pub enum Kind {
    #[default]
    Canvas,
    Html,
}

impl Kind {
    pub fn is_canvas(self) -> bool {
        self == Self::Canvas
    }
}

/// Everything a canvas holds. Cheap to clone: frames, versions, assets and threads are shared
/// until changed, so a batch runs on a copy and replaces the canvas only when it succeeds.
#[derive(Debug, Clone)]
pub struct State {
    /// A canvas, or an HTML tab's page canvas (HTML-MODEL-001).
    pub kind: Kind,
    pub revision: u64,
    pub pages: Vec<PageSlot>,
    pub frames: BTreeMap<String, Arc<Frame>>,
    pub guides: Vec<Guide>,
    pub assets: Vec<Arc<Asset>>,
    /// The component definitions and the publication (CANVAS-COMP-033).
    pub components: Arc<crate::components::Components>,
    /// The tokens and themes (CANVAS-TOKEN-015).
    pub tokens: Arc<crate::tokens::Tokens>,
    /// The other canvas tabs' publications, as `setLibraries` supplied them. Not stored.
    pub libraries: Arc<Vec<crate::components::Library>>,
    /// The libraries' assets, as `setLibraries` supplied them. Not stored.
    pub library_assets: Arc<Vec<LibraryAsset>>,
    pub comments: Vec<Arc<Thread>>,
    pub links: Vec<Link>,
    pub anchors: Vec<Anchor>,
    /// The ids of removed anchors: never given again (CANVAS-LINK-006).
    pub removed_anchors: std::collections::BTreeSet<String>,
    pub storybook: Vec<StorybookSource>,
    pub streams: BTreeMap<String, Stream>,
    /// The bytes of frame HTML tokenized since the handle was made (CANVAS-EL-035), shared by
    /// the copies a batch runs on.
    pub parsed: Arc<std::sync::atomic::AtomicU64>,
    /// Each frame's instance id memory (CANVAS-COMP-003): in memory only, never in the file.
    pub memory: BTreeMap<String, Arc<crate::components::FrameMemory>>,
    /// The data each frame and component held and lost this session: in memory only.
    pub retired: Retired,
}

/// Data a frame or a component definition held and a later batch took out (CANVAS-AGENT-021):
/// held again for the reverses the engine made, so that undo is never refused for data that
/// was there, while data never held stays refused. In memory only: never in the file, empty
/// on open (undo history does not survive a reload), and copied with the state, so a copy
/// goes on from the same history and a new or duplicated frame starts with none.
#[derive(Debug, Clone, Default)]
pub struct Retired {
    pub frames: BTreeMap<String, Arc<std::collections::BTreeSet<String>>>,
    pub components: BTreeMap<String, Arc<std::collections::BTreeSet<String>>>,
}

impl Retired {
    pub fn frame(&self, id: &str) -> Vec<&str> {
        self.frames
            .get(id)
            .map(|s| s.iter().map(String::as_str).collect())
            .unwrap_or_default()
    }

    pub fn component(&self, id: &str) -> Vec<&str> {
        self.components
            .get(id)
            .map(|s| s.iter().map(String::as_str).collect())
            .unwrap_or_default()
    }

    /// Notes what a batch took out, from the state before it to the state after.
    pub fn note(before: &State, after: &mut State) {
        let mut retired = std::mem::take(&mut after.retired);
        let add = |map: &mut BTreeMap<String, Arc<std::collections::BTreeSet<String>>>,
                   id: &str,
                   items: Vec<String>| {
            if !items.is_empty() {
                Arc::make_mut(map.entry(id.to_owned()).or_default()).extend(items);
            }
        };
        for (id, old) in &before.frames {
            let new = after.frames.get(id);
            if new.is_some_and(|n| Arc::ptr_eq(n, old)) {
                continue;
            }
            let was = old.doc.source();
            let now = new.map_or("", |n| n.doc.source());
            if !(was.len() == now.len() && std::ptr::eq(was.as_ptr(), now.as_ptr())) {
                add(&mut retired.frames, id, crate::html::retired_data(was, now));
            }
        }
        if !Arc::ptr_eq(&before.components, &after.components) {
            for old in &before.components.components {
                let new = after.components.get(&old.id);
                let unchanged = new.is_some_and(|n| {
                    n.template == old.template
                        && n.css == old.css
                        && n.raw_css == old.raw_css
                        && n.head == old.head
                });
                if unchanged {
                    continue;
                }
                let old_slices = [
                    old.template.as_str(),
                    old.css.as_str(),
                    old.raw_css.as_str(),
                ];
                let new_slices =
                    new.map(|n| [n.template.as_str(), n.css.as_str(), n.raw_css.as_str()]);
                let held_in_new = |item: &str| {
                    new_slices.is_some_and(|s| s.iter().any(|x| x.contains(item)))
                        || new.is_some_and(|n| n.head.iter().any(|h| h.contains(item)))
                };
                let items: Vec<String> = old_slices
                    .into_iter()
                    .chain(old.head.iter().map(String::as_str))
                    .flat_map(|w| crate::html::retired_data(w, ""))
                    .filter(|item| !held_in_new(item.as_str()))
                    .collect();
                add(&mut retired.components, &old.id, items);
            }
        }
        after.retired = retired;
    }
}

impl Default for State {
    fn default() -> Self {
        Self {
            kind: Kind::Canvas,
            revision: 0,
            pages: vec![PageSlot {
                page: Page {
                    id: "p1".into(),
                    name: "Page 1".into(),
                    background: None,
                    flow_start: None,
                },
                stack: Vec::new(),
            }],
            frames: BTreeMap::new(),
            guides: Vec::new(),
            assets: Vec::new(),
            components: Arc::default(),
            tokens: Arc::default(),
            libraries: Arc::new(Vec::new()),
            library_assets: Arc::new(Vec::new()),
            comments: Vec::new(),
            links: Vec::new(),
            anchors: Vec::new(),
            removed_anchors: std::collections::BTreeSet::new(),
            storybook: Vec::new(),
            streams: BTreeMap::new(),
            parsed: Arc::default(),
            memory: BTreeMap::new(),
            retired: Retired::default(),
        }
    }
}

impl State {
    pub fn page_index(&self, id: &str) -> Option<usize> {
        self.pages.iter().position(|p| p.page.id == id)
    }

    pub fn page(&self, id: &str) -> Option<&PageSlot> {
        self.pages.iter().find(|p| p.page.id == id)
    }

    pub fn page_mut(&mut self, id: &str) -> Option<&mut PageSlot> {
        self.pages.iter_mut().find(|p| p.page.id == id)
    }

    pub fn frame(&self, id: &str) -> Option<&Frame> {
        self.frames.get(id).map(AsRef::as_ref)
    }

    pub fn frame_mut(&mut self, id: &str) -> Option<&mut Frame> {
        self.frames.get_mut(id).map(Arc::make_mut)
    }

    /// The frame's place in its page's stack.
    pub fn stack_index(&self, frame: &str) -> Option<usize> {
        let page = &self.frame(frame)?.page;
        self.page(page)?.stack.iter().position(|f| f == frame)
    }

    pub fn asset(&self, id: &str) -> Option<&Asset> {
        self.assets.iter().find(|a| a.id == id).map(AsRef::as_ref)
    }

    /// Frames in page order, back to front within each page.
    pub fn frames_in_order(&self) -> impl Iterator<Item = &Frame> {
        self.pages
            .iter()
            .flat_map(|p| p.stack.iter())
            .filter_map(|id| self.frame(id))
    }

    /// Whether a caller-supplied id is used anywhere in the canvas (README).
    pub fn id_in_use(&self, id: &str) -> bool {
        let raw_id = |v: &serde_json::Value| v.get("id").and_then(|x| x.as_str()) == Some(id);
        self.pages.iter().any(|p| p.page.id == id)
            || self.frames.contains_key(id)
            || self.guides.iter().any(|g| g.id == id)
            || self.assets.iter().any(|a| a.id == id)
            || self
                .comments
                .iter()
                .any(|t| t.messages.iter().any(|m| m.id == id))
            || self.links.iter().any(|l| l.id == id)
            || self.anchors.iter().any(|a| a.id == id)
            || self.removed_anchors.contains(id)
            || self.components.components.iter().any(|c| c.id == id)
            || self.tokens.tokens.iter().any(|t| t.id == id)
            || self.tokens.themes.iter().any(|t| t.id == id)
            || self.storybook.iter().any(raw_id)
    }
}
