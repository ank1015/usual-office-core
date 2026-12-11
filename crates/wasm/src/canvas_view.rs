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
    pub loading_assets: Vec<String>,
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
    #[serde(skip_serializing_if = "Option::is_none")]
    #[tsify(optional)]
    pub loading_assets: Option<Vec<String>>,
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

/// Tracks per-frame component instance counts, link uses, and anchors so `ChangeKind::FrameHtml`
/// only marks `components`, `links`, or `anchors` dirty when those structures actually changed.
#[derive(Debug, Default)]
pub struct MirrorTracker {
    anchors: Vec<Anchor>,
    instances_per_frame: BTreeMap<String, BTreeMap<String, usize>>,
    links_per_frame: BTreeMap<String, Vec<(String, String)>>,
}

fn frame_instance_counts(state: &State, frame_id: &str) -> BTreeMap<String, usize> {
    let mut counts = BTreeMap::new();
    let Some(frame) = state.frame(frame_id) else {
        return counts;
    };
    let src = frame.doc.source();
    if !src.contains(usual_canvas::components::attr::INSTANCE) {
        return counts;
    }
    for tag in frame.doc.tags() {
        if let Some(comp) = tag.attr(usual_canvas::components::attr::INSTANCE) {
            *counts.entry(comp.to_owned()).or_insert(0) += 1;
        }
    }
    counts
}

fn frame_link_uses(state: &State, frame_id: &str) -> Vec<(String, String)> {
    let Some(frame) = state.frame(frame_id) else {
        return Vec::new();
    };
    if state.links.is_empty() || !frame.doc.source().contains(usual_canvas::linked::ATTR) {
        return Vec::new();
    }
    let mut out = Vec::new();
    for view in state.links_read(Some(frame_id)) {
        for u in view.uses {
            out.push((view.id.clone(), u.element));
        }
    }
    out
}

impl MirrorTracker {
    pub fn snapshot(canvas: &usual_canvas::Canvas) -> Self {
        let state = canvas.state();
        let mut instances_per_frame = BTreeMap::new();
        let mut links_per_frame = BTreeMap::new();
        let has_comps = !state.components.components.is_empty();
        let has_links = !state.links.is_empty();
        if has_comps || has_links {
            for frame in state.frames_in_order() {
                if has_comps {
                    let counts = frame_instance_counts(state, &frame.id);
                    if !counts.is_empty() {
                        instances_per_frame.insert(frame.id.clone(), counts);
                    }
                }
                if has_links {
                    let uses = frame_link_uses(state, &frame.id);
                    if !uses.is_empty() {
                        links_per_frame.insert(frame.id.clone(), uses);
                    }
                }
            }
        }
        Self {
            anchors: canvas.anchors().to_vec(),
            instances_per_frame,
            links_per_frame,
        }
    }

    fn sync_frame_html(
        &mut self,
        canvas: &usual_canvas::Canvas,
        frame_id: &str,
        mask: &mut DeltaMask,
    ) {
        let state = canvas.state();
        // Anchors: exact compare against tracked anchors.
        if !mask.anchors && canvas.anchors() != self.anchors.as_slice() {
            mask.anchors = true;
            self.anchors = canvas.anchors().to_vec();
        }
        // Component instance counts: only dirty if this frame's instance counts changed.
        if !mask.components && !state.components.components.is_empty() {
            let next = frame_instance_counts(state, frame_id);
            let prev = self.instances_per_frame.get(frame_id);
            let changed = match prev {
                Some(p) => *p != next,
                None => !next.is_empty(),
            };
            if changed {
                mask.components = true;
                if next.is_empty() {
                    self.instances_per_frame.remove(frame_id);
                } else {
                    self.instances_per_frame.insert(frame_id.to_owned(), next);
                }
            }
        }
        // Link uses: only dirty if this frame's link uses changed.
        if !mask.links && !state.links.is_empty() {
            let next = frame_link_uses(state, frame_id);
            let prev = self.links_per_frame.get(frame_id);
            let changed = match prev {
                Some(p) => *p != next,
                None => !next.is_empty(),
            };
            if changed {
                mask.links = true;
                if next.is_empty() {
                    self.links_per_frame.remove(frame_id);
                } else {
                    self.links_per_frame.insert(frame_id.to_owned(), next);
                }
            }
        }
    }
}

impl DeltaMask {
    fn touch_frame(&mut self, id: &str) {
        if !self.frames_all && !self.touched_frames.iter().any(|f| f == id) {
            self.touched_frames.push(id.to_owned());
        }
    }

    #[allow(clippy::too_many_lines)]
    pub fn note(
        &mut self,
        changes: &[Change],
        canvas: &usual_canvas::Canvas,
        tracker: &mut MirrorTracker,
    ) {
        let state = canvas.state();
        if changes.is_empty() {
            return;
        }
        self.dirty = true;
        let mut frame_html_ids: Vec<&str> = Vec::new();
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
                        if !frame_html_ids.contains(&frame) {
                            frame_html_ids.push(frame);
                        }
                    }
                    self.comments_dirty = true;
                    self.proto_dirty = true;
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
        // Narrow check for FrameHtml: only mark components/links/anchors dirty if they actually changed.
        for frame_id in frame_html_ids {
            tracker.sync_frame_html(canvas, frame_id, self);
        }
        // Keep tracker in sync when structural changes touched components/links/anchors.
        if self.anchors {
            tracker.anchors = canvas.anchors().to_vec();
        }
        if self.components || self.links || self.frames_all {
            let refreshed = MirrorTracker::snapshot(canvas);
            if self.components || self.frames_all {
                tracker.instances_per_frame = refreshed.instances_per_frame;
            }
            if self.links || self.frames_all {
                tracker.links_per_frame = refreshed.links_per_frame;
            }
        }
    }
}

fn asset_hashes(state: &State) -> BTreeMap<String, String> {
    state
        .assets
        .iter()
        .map(|a| (a.id.clone(), usual_base::hash::fnv1a128_hex(&a.bytes)))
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
            loading_assets: canvas.loading_assets(),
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
            delta.loading_assets = Some(canvas.loading_assets());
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
