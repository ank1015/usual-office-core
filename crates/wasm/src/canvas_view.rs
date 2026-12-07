//! Editor mirror snapshot, incremental change deltas, and bundled frame renders for the
//! canvas engine.
//!
//! Designed so the browser holds a lightweight reactive mirror of the canvas shell (metadata
//! only, never raw frame HTML or binary asset blobs) and updates it from compact deltas after
//! every batch — suitable both for local WASM and for a future hosted collaboration service.

use std::collections::BTreeMap;

use serde::Serialize;
use usual_canvas::change::{Change, ChangeKind};
use usual_canvas::comments::CommentCount;
use usual_canvas::components::{LibraryLink, LibraryUpdate, Publication, Status};
use usual_canvas::design::{CatalogEntry, ComponentsQuery, TokensQuery};
use usual_canvas::elements::RenderOptions;
use usual_canvas::html::Unmarked;
use usual_canvas::links::{Anchor, LinkView};
use usual_canvas::model::{Guide, State};
use usual_canvas::reads::{AssetEntry, FamilyUse, FontFamily, FrameEntry, PageEntry};
use usual_canvas::tokens::{Theme, Token};

/// Lightweight Tier 1 mirror of the canvas shell: read once on open or reload.
#[derive(Serialize, tsify::Tsify)]
#[serde(rename_all = "camelCase")]
#[tsify(type_prefix = "Canvas")]
pub struct EditorSnapshot {
    pub revision: u64,
    pub pages: Vec<PageEntry>,
    pub frames: Vec<FrameEntry>,
    pub guides: Vec<Guide>,
    pub assets: Vec<AssetEntry>,
    /// Fast 128-bit content hashes (hex) keyed by asset id, for zero-transfer deduplication.
    pub asset_hashes: BTreeMap<String, String>,
    pub fonts: Vec<FontFamily>,
    pub tokens: Vec<Token>,
    pub themes: Vec<Theme>,
    pub components: Vec<CatalogEntry>,
    pub deleted_components: Vec<CatalogEntry>,
    pub publication: Option<Publication>,
    pub library_links: Vec<LibraryLink>,
    pub library_updates: Vec<LibraryUpdate>,
    pub comment_counts: BTreeMap<String, CommentCount>,
    pub links: Vec<LinkView>,
    pub anchors: Vec<Anchor>,
}

/// Incremental patch applied to [`EditorSnapshot`] after a batch or library sync.
#[derive(Serialize, Default, tsify::Tsify)]
#[serde(rename_all = "camelCase")]
#[tsify(type_prefix = "Canvas")]
pub struct EditorDelta {
    pub revision: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[tsify(optional)]
    pub pages: Option<Vec<PageEntry>>,
    /// Full ordered frame list when frame order or membership changed.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[tsify(optional)]
    pub frames_all: Option<Vec<FrameEntry>>,
    /// Per-frame patches when only individual frames' metadata/HTML/versions changed.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[tsify(optional)]
    pub frames_patch: Option<Vec<FrameEntry>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[tsify(optional)]
    pub guides: Option<Vec<Guide>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[tsify(optional)]
    pub assets: Option<Vec<AssetEntry>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[tsify(optional)]
    pub asset_hashes: Option<BTreeMap<String, String>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[tsify(optional)]
    pub fonts: Option<Vec<FontFamily>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[tsify(optional)]
    pub tokens: Option<Vec<Token>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[tsify(optional)]
    pub themes: Option<Vec<Theme>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[tsify(optional)]
    pub components: Option<Vec<CatalogEntry>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[tsify(optional)]
    pub deleted_components: Option<Vec<CatalogEntry>>,
    #[serde(skip_serializing_if = "is_false")]
    #[tsify(optional)]
    pub publication_changed: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[tsify(optional)]
    pub publication: Option<Publication>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[tsify(optional)]
    pub library_links: Option<Vec<LibraryLink>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[tsify(optional)]
    pub library_updates: Option<Vec<LibraryUpdate>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[tsify(optional)]
    pub comment_counts: Option<BTreeMap<String, CommentCount>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[tsify(optional)]
    pub links: Option<Vec<LinkView>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[tsify(optional)]
    pub anchors: Option<Vec<Anchor>>,
    #[serde(skip_serializing_if = "is_false")]
    #[tsify(optional)]
    pub comments_dirty: bool,
    #[serde(skip_serializing_if = "is_false")]
    #[tsify(optional)]
    pub proto_dirty: bool,
}

#[allow(clippy::trivially_copy_pass_by_ref)]
fn is_false(v: &bool) -> bool {
    !*v
}

/// Bundled render result: collapses `frameAssets`, `fontFamilies`, and `renderFrame` into 1 call.
#[derive(Serialize, tsify::Tsify)]
#[serde(rename_all = "camelCase")]
#[tsify(type_prefix = "Canvas")]
pub struct RenderBundle {
    pub html: String,
    pub unmarked: Vec<Unmarked>,
    pub missing_assets: Vec<String>,
    pub revision: u64,
    /// Distinct non-missing asset ids referenced by the frame's source or component CSS.
    pub assets: Vec<String>,
    /// Font families referenced by the frame's CSS.
    pub font_families: Vec<FamilyUse>,
}

/// Tracks which Tier 1 mirror slices were touched since the last delta was emitted.
#[derive(Debug, Default)]
#[allow(clippy::struct_excessive_bools)]
pub struct DeltaMask {
    pub dirty: bool,
    pub pages: bool,
    pub frames_all: bool,
    pub touched_frames: Vec<String>,
    pub guides: bool,
    pub assets: bool,
    pub tokens: bool,
    pub components: bool,
    pub publication: bool,
    pub libraries: bool,
    pub comment_counts: bool,
    pub links: bool,
    pub anchors: bool,
    pub comments_dirty: bool,
    pub proto_dirty: bool,
}

impl DeltaMask {
    fn touch_frame(&mut self, id: &str) {
        if !self.frames_all && !self.touched_frames.iter().any(|f| f == id) {
            self.touched_frames.push(id.to_owned());
        }
    }

    #[allow(clippy::too_many_lines)]
    pub fn note(&mut self, changes: &[Change], state: &State) {
        if changes.is_empty() {
            return;
        }
        self.dirty = true;
        for c in changes {
            match c.kind {
                ChangeKind::CanvasChanged => {}
                ChangeKind::PageCreated | ChangeKind::PageChanged | ChangeKind::PageMoved => {
                    self.pages = true;
                    self.guides = true;
                    self.comment_counts = true;
                    self.comments_dirty = true;
                    self.proto_dirty = true;
                }
                ChangeKind::PageDeleted => {
                    self.pages = true;
                    self.frames_all = true;
                    self.guides = true;
                    self.comment_counts = true;
                    self.comments_dirty = true;
                    self.proto_dirty = true;
                    self.components = true;
                    self.links = true;
                    self.anchors = true;
                }
                ChangeKind::FrameCreated
                | ChangeKind::FrameDeleted
                | ChangeKind::FrameOrder
                | ChangeKind::FrameRestored => {
                    self.pages = true;
                    self.frames_all = true;
                    self.comment_counts = true;
                    self.comments_dirty = true;
                    self.proto_dirty = true;
                    if !state.components.components.is_empty() {
                        self.components = true;
                    }
                    if !state.links.is_empty()
                        || matches!(c.kind, ChangeKind::FrameDeleted | ChangeKind::FrameRestored)
                    {
                        self.links = true;
                    }
                    if !state.anchors.is_empty()
                        || matches!(c.kind, ChangeKind::FrameDeleted | ChangeKind::FrameRestored)
                    {
                        self.anchors = true;
                    }
                }
                ChangeKind::FrameMeta => {
                    let moved_page = c
                        .fields
                        .as_ref()
                        .is_some_and(|fs| fs.iter().any(|f| f == "page"));
                    if moved_page {
                        self.pages = true;
                        self.frames_all = true;
                        self.comment_counts = true;
                        self.comments_dirty = true;
                        self.proto_dirty = true;
                    } else {
                        if let Some(frame) = c.frame.as_deref().or(c.id.as_deref()) {
                            self.touch_frame(frame);
                        }
                        if c.fields
                            .as_ref()
                            .is_some_and(|fs| fs.iter().any(|f| f == "name"))
                        {
                            self.comments_dirty = true;
                        }
                        // A page's implicit flow start comes from its frames' places and
                        // whether they are hidden.
                        self.proto_dirty = true;
                    }
                }
                ChangeKind::FrameApproval
                | ChangeKind::StreamStarted
                | ChangeKind::StreamEnded
                | ChangeKind::VersionSaved
                | ChangeKind::VersionDropped => {
                    if let Some(frame) = c.frame.as_deref().or(c.id.as_deref()) {
                        self.touch_frame(frame);
                    }
                }
                ChangeKind::FrameHtml => {
                    if let Some(frame) = c.frame.as_deref().or(c.id.as_deref()) {
                        self.touch_frame(frame);
                    }
                    self.comments_dirty = true;
                    self.proto_dirty = true;
                    // An instance's marker can change with no element added or removed (a
                    // detach rewrites attributes only): the counts are read again.
                    if !state.components.components.is_empty() {
                        self.components = true;
                    }
                    if !state.links.is_empty() {
                        self.links = true;
                    }
                    if !state.anchors.is_empty() {
                        self.anchors = true;
                    }
                }
                ChangeKind::GuideCreated | ChangeKind::GuideChanged | ChangeKind::GuideDeleted => {
                    self.guides = true;
                }
                ChangeKind::AssetCreated
                | ChangeKind::AssetChanged
                | ChangeKind::AssetDeleted
                | ChangeKind::FontCreated
                | ChangeKind::FontChanged
                | ChangeKind::FontDeleted => {
                    self.assets = true;
                }
                ChangeKind::ComponentCreated
                | ChangeKind::ComponentChanged
                | ChangeKind::ComponentDeleted
                | ChangeKind::ComponentRestored
                | ChangeKind::LibraryPublished
                | ChangeKind::LibraryPulled => {
                    self.components = true;
                    self.publication = true;
                    self.libraries = true;
                }
                ChangeKind::TokenCreated
                | ChangeKind::TokenChanged
                | ChangeKind::TokenRenamed
                | ChangeKind::TokenDeleted
                | ChangeKind::ThemeChanged => {
                    self.tokens = true;
                }
                ChangeKind::InteractionCreated
                | ChangeKind::InteractionChanged
                | ChangeKind::InteractionDeleted => {
                    self.proto_dirty = true;
                    if let Some(frame) = c.frame.as_deref() {
                        self.touch_frame(frame);
                    }
                }
                ChangeKind::FlowChanged => {
                    self.pages = true;
                    self.proto_dirty = true;
                }
                ChangeKind::CommentCreated
                | ChangeKind::CommentChanged
                | ChangeKind::CommentResolved
                | ChangeKind::CommentReopened
                | ChangeKind::CommentDeleted => {
                    self.comment_counts = true;
                    self.comments_dirty = true;
                }
                ChangeKind::LinkCreated | ChangeKind::LinkChanged | ChangeKind::LinkDeleted => {
                    self.links = true;
                }
                ChangeKind::AnchorCreated
                | ChangeKind::AnchorChanged
                | ChangeKind::AnchorDeleted => {
                    self.anchors = true;
                }
            }
        }
    }
}

/// Fast 128-bit non-cryptographic content hash (hex) over `u64` chunks + byte length.
pub fn fast_asset_hash(bytes: &[u8]) -> String {
    let mut h1: u64 = 0xcbf2_9ce4_8422_2325 ^ (bytes.len() as u64);
    let mut h2: u64 = 0x9e37_79b9_7f4a_7c15 ^ ((bytes.len() as u64).rotate_left(32));
    let mut chunks = bytes.chunks_exact(8);
    for chunk in &mut chunks {
        let word = u64::from_le_bytes([
            chunk[0], chunk[1], chunk[2], chunk[3], chunk[4], chunk[5], chunk[6], chunk[7],
        ]);
        h1 = (h1 ^ word).wrapping_mul(0x100_0000_01b3);
        h2 = (h2.rotate_left(13) ^ word).wrapping_mul(0xbf58_476d_1ce4_e5b9);
    }
    let rem = chunks.remainder();
    if !rem.is_empty() {
        let mut tail = [0u8; 8];
        tail[..rem.len()].copy_from_slice(rem);
        let word = u64::from_le_bytes(tail);
        h1 = (h1 ^ word).wrapping_mul(0x100_0000_01b3);
        h2 = (h2.rotate_left(13) ^ word).wrapping_mul(0xbf58_476d_1ce4_e5b9);
    }
    h1 ^= h1 >> 33;
    h2 ^= h2 >> 33;
    format!("{h1:016x}{h2:016x}")
}

fn asset_hashes(state: &State) -> BTreeMap<String, String> {
    state
        .assets
        .iter()
        .map(|a| (a.id.clone(), fast_asset_hash(&a.bytes)))
        .collect()
}

fn active_components(state: &State) -> Vec<CatalogEntry> {
    state.components_read(&ComponentsQuery::default())
}

fn deleted_components(state: &State) -> Vec<CatalogEntry> {
    state.components_read(&ComponentsQuery {
        query: None,
        status: Some(Status::Deleted),
    })
}

impl EditorSnapshot {
    pub fn read(canvas: &usual_canvas::Canvas) -> Self {
        let state = canvas.state();
        Self {
            revision: canvas.revision(),
            pages: state.pages_read(),
            frames: state.frames_read(None).unwrap_or_default(),
            guides: state.guides_read(None),
            assets: state.assets_read(),
            asset_hashes: asset_hashes(state),
            fonts: state.fonts_read(),
            tokens: state.tokens_read(&TokensQuery::default()),
            themes: state.token_themes(),
            components: active_components(state),
            deleted_components: deleted_components(state),
            publication: state.components.publication.clone(),
            library_links: state.components.library_links(),
            library_updates: state.library_updates(),
            comment_counts: state.comment_counts(),
            links: state.links_read(None),
            anchors: canvas.anchors().to_vec(),
        }
    }
}

impl EditorDelta {
    pub fn read(canvas: &usual_canvas::Canvas, mask: &DeltaMask) -> Self {
        let state = canvas.state();
        let mut delta = Self {
            revision: canvas.revision(),
            comments_dirty: mask.comments_dirty,
            proto_dirty: mask.proto_dirty,
            ..Self::default()
        };
        if mask.pages {
            delta.pages = Some(state.pages_read());
        }
        if mask.frames_all {
            delta.frames_all = Some(state.frames_read(None).unwrap_or_default());
        } else if !mask.touched_frames.is_empty() {
            let mut patches = Vec::with_capacity(mask.touched_frames.len());
            for id in &mask.touched_frames {
                if let Ok(entry) = state.frame_read(id) {
                    patches.push(entry);
                }
            }
            if !patches.is_empty() {
                delta.frames_patch = Some(patches);
            }
        }
        if mask.guides {
            delta.guides = Some(state.guides_read(None));
        }
        if mask.assets {
            delta.assets = Some(state.assets_read());
            delta.asset_hashes = Some(asset_hashes(state));
            delta.fonts = Some(state.fonts_read());
        }
        if mask.tokens {
            delta.tokens = Some(state.tokens_read(&TokensQuery::default()));
            delta.themes = Some(state.token_themes());
        }
        if mask.components {
            delta.components = Some(active_components(state));
            delta.deleted_components = Some(deleted_components(state));
        }
        if mask.publication {
            delta.publication_changed = true;
            delta.publication.clone_from(&state.components.publication);
        }
        if mask.libraries {
            delta.library_links = Some(state.components.library_links());
            delta.library_updates = Some(state.library_updates());
        }
        if mask.comment_counts {
            delta.comment_counts = Some(state.comment_counts());
        }
        if mask.links {
            delta.links = Some(state.links_read(None));
        }
        if mask.anchors {
            delta.anchors = Some(canvas.anchors().to_vec());
        }
        delta
    }
}

impl RenderBundle {
    pub fn read(state: &State, frame: &str, opts: &RenderOptions) -> usual_canvas::Result<Self> {
        let f = state
            .frame(frame)
            .ok_or_else(|| usual_canvas::Error::not_found("frame", frame))?;
        let revision = f.revision;
        let rendered = state.render_frame(frame, opts)?;
        let mut assets = Vec::new();
        if let Ok(fa) = state.frame_assets(frame) {
            for r in fa.refs {
                if !r.missing && !assets.iter().any(|id| id == &r.asset) {
                    assets.push(r.asset);
                }
            }
        }
        let font_families = state.font_families(Some(frame)).unwrap_or_default();
        Ok(Self {
            html: rendered.html,
            unmarked: rendered.unmarked,
            missing_assets: rendered.missing_assets,
            revision,
            assets,
            font_families,
        })
    }
}
