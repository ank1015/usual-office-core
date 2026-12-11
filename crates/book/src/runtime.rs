//! Workbook runtime: owns [`Book`], lazily mounted tab engines, and an explicit workbook-scoped
//! [`Assets`] store, and executes single-pass atomic cross-engine [`Change`] batches directly in
//! Rust (decision 0037, `spec/changes/changes.md`).

use std::collections::{BTreeMap, BTreeSet};

use serde::Serialize;
use serde_json::value::RawValue;
use usual_base::bin::{BinReader, BinWriter, kind};
use usual_base::{
    ApplyCtx, Assets, Author, CheckpointDelta, ChunkedCheckpoint, Engine, FxHashMap, FxHashSet,
    ImageFormat, Time,
};

use crate::book::{Book, BookOp, GridSheet};
use crate::change::{Change, RawChange, RawPart};
use crate::error::{Error, Result};

/// Selects which parts of a [`Change`] are applied during partial replay (CHANGE-LOG-004).
#[derive(Debug, Clone)]
pub enum PartFilter {
    /// Apply only parts targeting a single engine (`"book"`, `"sheets"`, or a tab ID).
    Single(String),
    /// Apply only parts targeting any engine in this set.
    Set(FxHashSet<String>),
    /// Apply only parts whose target engine is currently mounted in the runtime.
    Mounted,
}

impl PartFilter {
    #[must_use]
    pub fn single(engine: impl Into<String>) -> Self {
        Self::Single(engine.into())
    }

    #[must_use]
    pub fn set<I, S>(engines: I) -> Self
    where
        I: IntoIterator<Item = S>,
        S: Into<String>,
    {
        Self::Set(engines.into_iter().map(Into::into).collect())
    }

    #[must_use]
    pub fn matches(&self, target: &str, runtime: &WorkbookRuntime) -> bool {
        match self {
            Self::Single(name) => name == target,
            Self::Set(set) => set.contains(target),
            Self::Mounted => runtime.is_mounted(target),
        }
    }
}

/// Options controlling how [`WorkbookRuntime::apply_change_json`] applies a change.
#[derive(Debug, Default)]
pub struct ApplyChangeOptions<'a> {
    /// Restricts execution to matching parts (partial replay for lazily mounted tabs).
    pub only: Option<PartFilter>,
    /// Marks the change as already accepted elsewhere: it was checked under its author's access
    /// where it was made, so `access` is ignored, sheet protection is not checked, and
    /// `ifRevision` checks on canvas/slides are omitted.
    pub accepted: bool,
    /// The applying person's access, by the part kind of the engine that reads it (for
    /// `sheets`, a `usual_sheets::Access`), passed to that engine as `ApplyCtx::access`.
    /// Ignored when `accepted` is `true`.
    pub access: &'a [(&'a str, &'a dyn std::any::Any)],
    /// Skips serializing and returning the reverse `Change` JSON envelope (useful for
    /// server/DO replay and catch-up where undo is not needed).
    pub no_reverse: bool,
}

impl<'a> ApplyChangeOptions<'a> {
    /// The applying person's access for the engine of part kind `kind`, unless the change was
    /// accepted elsewhere.
    fn access_for(&self, kind: &str) -> Option<&'a dyn std::any::Any> {
        if self.accepted {
            return None;
        }
        self.access
            .iter()
            .find(|(k, _)| *k == kind)
            .map(|(_, a)| *a)
    }
}

/// One reverse part produced by applying a change part.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ReversePart {
    pub kind: &'static str,
    pub tab: Option<String>,
    pub ops_json: String,
}

impl ReversePart {
    #[must_use]
    pub fn target(&self) -> &str {
        match self.tab.as_deref() {
            Some(tab) => tab,
            None => self.kind,
        }
    }
}

/// Result of an atomic [`WorkbookRuntime::apply_change_json`] call.
#[derive(Debug, Clone)]
pub struct AppliedChange {
    /// The reverse change ID (`"<id>:undo"`).
    pub reverse_id: String,
    /// The complete reverse `Change` envelope serialized as JSON (empty when `no_reverse` is true).
    pub reverse_json: String,
    /// The reverse parts in undo order (empty when `no_reverse` is true).
    pub reverse_parts: Vec<ReversePart>,
    /// Unique engine targets touched by this change (`"book"`, `"sheets"`, or tab IDs) in order.
    pub touched: Vec<String>,
}

/// Result of a batched [`WorkbookRuntime::apply_changes_batch_json`] replay call.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct AppliedBatch {
    /// Number of changes applied in the batch.
    pub applied: usize,
    /// Unique engine targets touched across the entire batch, in order of first touch.
    pub touched: Vec<String>,
}

/// Workbook-level runtime holding the workbook structure, lazily mounted tab engines, and an
/// explicit workbook-scoped binary asset store.
#[derive(Debug)]
pub struct WorkbookRuntime {
    book: Book,
    docs: FxHashMap<String, usual_docs::Document>,
    sheets: Option<usual_sheets::Sheets>,
    canvases: FxHashMap<String, usual_canvas::Canvas>,
    slides: FxHashMap<String, usual_slides::Deck>,
    assets: Assets,
}

impl WorkbookRuntime {
    /// Creates a runtime with the given validated [`Book`] and no mounted tab engines.
    #[must_use]
    pub fn new(book: Book) -> Self {
        Self {
            book,
            docs: FxHashMap::default(),
            sheets: None,
            canvases: FxHashMap::default(),
            slides: FxHashMap::default(),
            assets: Assets::default(),
        }
    }

    /// Creates a runtime by parsing and validating a [`Book`] JSON payload.
    ///
    /// # Errors
    /// Returns an error if the JSON is invalid or violates CHANGE-BOOK-003.
    pub fn from_book_json(json: &str) -> Result<Self> {
        Ok(Self::new(Book::from_json(json)?))
    }

    /// Encodes the [`Book`] metadata into a versioned binary checkpoint.
    #[must_use]
    pub fn book_checkpoint(&self) -> Vec<u8> {
        let json = self.book.to_json();
        let mut w = BinWriter::with_capacity(16 + json.len());
        w.write_header(kind::BOOK_MANIFEST);
        w.write_str(&json);
        w.into_bytes()
    }

    /// Restores a runtime from a binary [`Book`] checkpoint produced by [`Self::book_checkpoint`].
    ///
    /// # Errors
    /// Returns `invalid_file` if the binary header or book metadata is malformed.
    pub fn from_book_checkpoint(bytes: &[u8]) -> Result<Self> {
        let mut r = BinReader::new(bytes);
        r.read_header(kind::BOOK_MANIFEST)?;
        let json = r.read_str()?;
        r.finish()?;
        let mut book = Book::from_json(json)?;
        book.clear_dirty();
        Ok(Self::new(book))
    }

    #[must_use]
    pub fn book(&self) -> &Book {
        &self.book
    }

    pub fn book_mut(&mut self) -> &mut Book {
        &mut self.book
    }

    // -------------------------------------------------------------------------
    // Lazy engine mounting / unmounting / inspection
    // -------------------------------------------------------------------------

    pub fn mount_doc(&mut self, tab: impl Into<String>, mut doc: usual_docs::Document) {
        self.assets.extend(doc.assets());
        if !self.assets.is_empty() {
            let ids = doc.asset_ids();
            let missing = self
                .assets
                .subset_missing(ids.iter().map(String::as_str), doc.assets());
            if !missing.is_empty() {
                doc.keep_assets(&missing);
            }
        }
        self.docs.insert(tab.into(), doc);
    }

    /// Mounts a fresh empty document tab.
    pub fn mount_new_doc(&mut self, tab: impl Into<String>) {
        self.mount_doc(tab, usual_docs::Document::default());
    }

    /// Parses and mounts a document tab from native JSON.
    ///
    /// # Errors
    /// Returns an error if the JSON is invalid.
    #[cfg(feature = "json-snapshots")]
    pub fn mount_doc_from_json(&mut self, tab: impl Into<String>, json: &str) -> Result<()> {
        let doc = usual_docs::Document::from_json(json).map_err(Error::from)?;
        self.mount_doc(tab, doc);
        Ok(())
    }

    /// Decodes and mounts a document tab from a packed binary checkpoint blob.
    ///
    /// # Errors
    /// Returns `invalid_file` if the binary checkpoint is corrupt.
    pub fn mount_doc_packed(&mut self, tab: impl Into<String>, bytes: &[u8]) -> Result<()> {
        let doc = usual_base::decode_checkpoint(bytes)?;
        self.mount_doc(tab, doc);
        Ok(())
    }

    pub fn unmount_doc(&mut self, tab: &str) -> Option<usual_docs::Document> {
        self.docs.remove(tab)
    }

    #[must_use]
    pub fn doc(&self, tab: &str) -> Option<&usual_docs::Document> {
        self.docs.get(tab)
    }

    pub fn doc_mut(&mut self, tab: &str) -> Option<&mut usual_docs::Document> {
        self.docs.get_mut(tab)
    }

    pub fn mount_sheets(&mut self, mut wb: usual_sheets::Sheets) {
        self.assets.extend(wb.assets());
        if !self.assets.is_empty() {
            let ids = wb.asset_ids();
            let missing = self
                .assets
                .subset_missing(ids.iter().map(String::as_str), wb.assets());
            if !missing.is_empty() {
                wb.keep_assets(&missing);
            }
        }
        self.sheets = Some(wb);
    }

    /// Mounts a fresh single-sheet workbook engine.
    pub fn mount_new_sheets(&mut self) {
        self.mount_sheets(usual_sheets::Sheets::new());
    }

    /// Parses and mounts the sheets engine from native JSON.
    ///
    /// # Errors
    /// Returns an error if the JSON is invalid.
    #[cfg(feature = "json-snapshots")]
    pub fn mount_sheets_from_json(&mut self, json: &str) -> Result<()> {
        let wb = usual_sheets::file::from_json(json).map_err(Error::from)?;
        self.mount_sheets(wb);
        Ok(())
    }

    /// Decodes and mounts the sheets engine from a packed binary checkpoint blob.
    ///
    /// # Errors
    /// Returns `invalid_file` if the binary checkpoint is corrupt.
    pub fn mount_sheets_packed(&mut self, bytes: &[u8]) -> Result<()> {
        let wb = usual_base::decode_checkpoint(bytes)?;
        self.mount_sheets(wb);
        Ok(())
    }

    pub fn unmount_sheets(&mut self) -> Option<usual_sheets::Sheets> {
        self.sheets.take()
    }

    #[must_use]
    pub fn sheets(&self) -> Option<&usual_sheets::Sheets> {
        self.sheets.as_ref()
    }

    pub fn sheets_mut(&mut self) -> Option<&mut usual_sheets::Sheets> {
        self.sheets.as_mut()
    }

    pub fn mount_canvas(&mut self, tab: impl Into<String>, canvas: usual_canvas::Canvas) {
        for asset in &canvas.state().assets {
            if !asset.bytes.is_empty() {
                self.assets.add(&asset.bytes);
            }
        }
        self.canvases.insert(tab.into(), canvas);
    }

    /// Mounts a fresh empty canvas tab.
    pub fn mount_new_canvas(&mut self, tab: impl Into<String>) {
        self.mount_canvas(tab, usual_canvas::Canvas::new());
    }

    /// Parses and mounts a canvas tab from native JSON.
    ///
    /// # Errors
    /// Returns an error if the JSON is invalid.
    #[cfg(feature = "json-snapshots")]
    pub fn mount_canvas_from_json(&mut self, tab: impl Into<String>, json: &str) -> Result<()> {
        let canvas = usual_canvas::Canvas::from_json(json, None)?;
        self.mount_canvas(tab, canvas);
        Ok(())
    }

    /// Decodes and mounts a canvas tab from a packed binary checkpoint blob.
    ///
    /// # Errors
    /// Returns `invalid_file` if the binary checkpoint is corrupt.
    pub fn mount_canvas_packed(&mut self, tab: impl Into<String>, bytes: &[u8]) -> Result<()> {
        let canvas = usual_base::decode_checkpoint(bytes)?;
        self.mount_canvas(tab, canvas);
        Ok(())
    }

    pub fn unmount_canvas(&mut self, tab: &str) -> Option<usual_canvas::Canvas> {
        self.canvases.remove(tab)
    }

    #[must_use]
    pub fn canvas(&self, tab: &str) -> Option<&usual_canvas::Canvas> {
        self.canvases.get(tab)
    }

    pub fn canvas_mut(&mut self, tab: &str) -> Option<&mut usual_canvas::Canvas> {
        self.canvases.get_mut(tab)
    }

    pub fn mount_slides(&mut self, tab: impl Into<String>, deck: usual_slides::Deck) {
        for asset in &deck.assets {
            if !asset.bytes.is_empty() {
                self.assets.add(&asset.bytes);
            }
        }
        self.slides.insert(tab.into(), deck);
    }

    /// Mounts a fresh blank widescreen slides deck tab directly without JSON or ZIP.
    ///
    /// # Errors
    /// Returns an error if the built-in blank template fails to construct.
    pub fn mount_new_slides(&mut self, tab: impl Into<String>) -> Result<()> {
        let deck = usual_slides::Deck::create(usual_slides::template::NewSize::Widescreen)?;
        self.mount_slides(tab, deck);
        Ok(())
    }

    /// Parses and mounts a slides tab from native JSON.
    ///
    /// # Errors
    /// Returns an error if the JSON is invalid.
    #[cfg(feature = "json-snapshots")]
    pub fn mount_slides_from_json(&mut self, tab: impl Into<String>, json: &str) -> Result<()> {
        let deck = usual_slides::Deck::from_json(json, None)?;
        self.mount_slides(tab, deck);
        Ok(())
    }

    /// Decodes and mounts a slides tab from a packed binary checkpoint blob.
    ///
    /// # Errors
    /// Returns `invalid_file` if the binary checkpoint is corrupt.
    pub fn mount_slides_packed(&mut self, tab: impl Into<String>, bytes: &[u8]) -> Result<()> {
        let deck = usual_base::decode_checkpoint(bytes)?;
        self.mount_slides(tab, deck);
        Ok(())
    }

    pub fn unmount_slides(&mut self, tab: &str) -> Option<usual_slides::Deck> {
        self.slides.remove(tab)
    }

    #[must_use]
    pub fn slides(&self, tab: &str) -> Option<&usual_slides::Deck> {
        self.slides.get(tab)
    }

    pub fn slides_mut(&mut self, tab: &str) -> Option<&mut usual_slides::Deck> {
        self.slides.get_mut(tab)
    }

    /// Returns whether `engine` (`"book"`, `"sheets"`, or a tab ID) is currently mounted.
    #[must_use]
    pub fn is_mounted(&self, engine: &str) -> bool {
        match engine {
            "book" => true,
            "sheets" => self.sheets.is_some(),
            tab => {
                self.docs.contains_key(tab)
                    || self.canvases.contains_key(tab)
                    || self.slides.contains_key(tab)
            }
        }
    }

    /// Lists every currently mounted engine target (`"book"`, `"sheets"`, and tab IDs).
    #[must_use]
    pub fn mounted_engines(&self) -> Vec<String> {
        let mut out = Vec::with_capacity(
            1 + usize::from(self.sheets.is_some())
                + self.docs.len()
                + self.canvases.len()
                + self.slides.len(),
        );
        out.push("book".to_owned());
        if self.sheets.is_some() {
            out.push("sheets".to_owned());
        }
        for id in self.docs.keys() {
            out.push(id.clone());
        }
        for id in self.canvases.keys() {
            out.push(id.clone());
        }
        for id in self.slides.keys() {
            out.push(id.clone());
        }
        out
    }

    /// Unmounts any tab engines whose IDs are no longer present in `self.book.tabs`.
    /// Returns the number of evicted engines.
    pub fn evict_unlisted_tabs(&mut self) -> usize {
        let live: FxHashSet<&str> = self.book.tabs.iter().map(|t| t.id.as_str()).collect();
        let before = self.docs.len() + self.canvases.len() + self.slides.len();
        self.docs.retain(|id, _| live.contains(id.as_str()));
        self.canvases.retain(|id, _| live.contains(id.as_str()));
        self.slides.retain(|id, _| live.contains(id.as_str()));
        before - (self.docs.len() + self.canvases.len() + self.slides.len())
    }

    /// Unmounts any mounted tab engine (or `"sheets"`). Returns `true` if something was mounted.
    pub fn unmount_tab(&mut self, target: &str) -> bool {
        if target == "sheets" {
            self.sheets.take().is_some()
        } else {
            self.docs.remove(target).is_some()
                || self.canvases.remove(target).is_some()
                || self.slides.remove(target).is_some()
        }
    }

    /// Serializes a mounted tab engine (or `"book"` / `"sheets"`) as native JSON.
    ///
    /// # Errors
    /// Returns `not_found` if `target` is not mounted.
    #[cfg(feature = "json-snapshots")]
    pub fn tab_json(&self, target: &str) -> Result<String> {
        if target == "book" {
            return Ok(self.book.to_json());
        }
        if target == "sheets" {
            let wb = self
                .sheets
                .as_ref()
                .ok_or_else(|| Error::not_found("engine", "sheets"))?;
            return Ok(usual_sheets::file::to_json(wb));
        }
        if let Some(doc) = self.docs.get(target) {
            return Ok(doc.to_json());
        }
        if let Some(canvas) = self.canvases.get(target) {
            return canvas.to_json(false);
        }
        if let Some(deck) = self.slides.get(target) {
            return Ok(deck.to_json(false));
        }
        Err(Error::not_found("engine", target))
    }

    // -------------------------------------------------------------------------
    // Chunked binary checkpoints (mount & incremental save)
    // -------------------------------------------------------------------------

    /// Restores and mounts a [`usual_docs::Document`] tab from a chunked binary checkpoint.
    ///
    /// # Errors
    /// Returns `invalid_file` if the manifest or any referenced chunk is missing or corrupt.
    pub fn mount_doc_from_checkpoint<'a>(
        &mut self,
        tab: impl Into<String>,
        manifest: &[u8],
        chunks: &(dyn Fn(&str) -> Option<&'a [u8]> + '_),
    ) -> Result<()> {
        let doc = usual_docs::Document::from_checkpoint(manifest, chunks)?;
        self.mount_doc(tab, doc);
        Ok(())
    }

    /// Restores and mounts the [`usual_sheets::Workbook`] engine from a chunked binary checkpoint.
    ///
    /// # Errors
    /// Returns `invalid_file` if the manifest or any referenced chunk is missing or corrupt.
    pub fn mount_sheets_from_checkpoint<'a>(
        &mut self,
        manifest: &[u8],
        chunks: &(dyn Fn(&str) -> Option<&'a [u8]> + '_),
    ) -> Result<()> {
        let wb = usual_sheets::Sheets::from_checkpoint(manifest, chunks)?;
        self.mount_sheets(wb);
        Ok(())
    }

    /// Restores and mounts a [`usual_canvas::Canvas`] tab from a chunked binary checkpoint,
    /// hydrating any assets already stored in the runtime's [`Assets`] store.
    ///
    /// # Errors
    /// Returns `invalid_file` if the manifest or any referenced chunk is missing or corrupt.
    pub fn mount_canvas_from_checkpoint<'a>(
        &mut self,
        tab: impl Into<String>,
        manifest: &[u8],
        chunks: &(dyn Fn(&str) -> Option<&'a [u8]> + '_),
    ) -> Result<()> {
        let canvas = usual_canvas::Canvas::from_checkpoint_with_assets(
            manifest,
            chunks,
            Some(&self.assets),
        )?;
        self.mount_canvas(tab, canvas);
        Ok(())
    }

    /// Restores and mounts a [`usual_slides::Deck`] tab from a chunked binary checkpoint,
    /// hydrating any assets already stored in the runtime's [`Assets`] store.
    ///
    /// # Errors
    /// Returns `invalid_file` if the manifest or any referenced chunk is missing or corrupt.
    pub fn mount_slides_from_checkpoint<'a>(
        &mut self,
        tab: impl Into<String>,
        manifest: &[u8],
        chunks: &(dyn Fn(&str) -> Option<&'a [u8]> + '_),
    ) -> Result<()> {
        let deck =
            usual_slides::Deck::from_checkpoint_with_assets(manifest, chunks, Some(&self.assets))?;
        self.mount_slides(tab, deck);
        Ok(())
    }

    /// Emits a full chunked binary checkpoint for `target` (`"book"`, `"sheets"`, or a mounted tab ID).
    ///
    /// # Errors
    /// Returns `not_found` if `target` is not currently mounted.
    pub fn checkpoint_tab_full(&self, target: &str) -> Result<CheckpointDelta> {
        if target == "book" {
            return Ok(CheckpointDelta {
                manifest: self.book_checkpoint(),
                dirty: Vec::new(),
                deleted: Vec::new(),
            });
        }
        if target == "sheets" {
            let wb = self
                .sheets
                .as_ref()
                .ok_or_else(|| Error::not_found("engine", "sheets"))?;
            return Ok(wb.checkpoint_full());
        }
        if let Some(doc) = self.docs.get(target) {
            return Ok(doc.checkpoint_full());
        }
        if let Some(canvas) = self.canvases.get(target) {
            return Ok(canvas.checkpoint_full());
        }
        if let Some(deck) = self.slides.get(target) {
            return Ok(deck.checkpoint_full());
        }
        Err(Error::not_found("engine", target))
    }

    /// Emits an incremental dirty chunked binary checkpoint for `target` (`"book"`, `"sheets"`,
    /// or a mounted tab ID) and clears its dirty flags.
    ///
    /// # Errors
    /// Returns `not_found` if `target` is not currently mounted.
    pub fn checkpoint_tab_dirty(&mut self, target: &str) -> Result<CheckpointDelta> {
        if target == "book" {
            self.book.clear_dirty();
            return Ok(CheckpointDelta {
                manifest: self.book_checkpoint(),
                dirty: Vec::new(),
                deleted: Vec::new(),
            });
        }
        if target == "sheets" {
            let wb = self
                .sheets
                .as_mut()
                .ok_or_else(|| Error::not_found("engine", "sheets"))?;
            return Ok(wb.checkpoint_dirty());
        }
        if let Some(doc) = self.docs.get_mut(target) {
            return Ok(doc.checkpoint_dirty());
        }
        if let Some(canvas) = self.canvases.get_mut(target) {
            return Ok(canvas.checkpoint_dirty());
        }
        if let Some(deck) = self.slides.get_mut(target) {
            return Ok(deck.checkpoint_dirty());
        }
        Err(Error::not_found("engine", target))
    }

    /// Emits incremental dirty checkpoints for `"book"` and every currently mounted engine that
    /// is actually dirty (skipping completely clean tabs), clearing their dirty flags.
    pub fn checkpoint_all_dirty(&mut self) -> Vec<(String, CheckpointDelta)> {
        let mut out = Vec::new();
        if self.book.is_dirty() {
            self.book.clear_dirty();
            out.push((
                "book".to_owned(),
                CheckpointDelta {
                    manifest: self.book_checkpoint(),
                    dirty: Vec::new(),
                    deleted: Vec::new(),
                },
            ));
        }
        if let Some(wb) = &mut self.sheets
            && wb.is_dirty()
        {
            out.push(("sheets".to_owned(), wb.checkpoint_dirty()));
        }
        let mut doc_ids: Vec<String> = self
            .docs
            .iter()
            .filter(|(_, d)| d.is_dirty())
            .map(|(id, _)| id.clone())
            .collect();
        doc_ids.sort();
        for id in doc_ids {
            if let Some(doc) = self.docs.get_mut(&id) {
                out.push((id, doc.checkpoint_dirty()));
            }
        }
        let mut canvas_ids: Vec<String> = self
            .canvases
            .iter()
            .filter(|(_, c)| c.is_dirty())
            .map(|(id, _)| id.clone())
            .collect();
        canvas_ids.sort();
        for id in canvas_ids {
            if let Some(canvas) = self.canvases.get_mut(&id) {
                out.push((id, canvas.checkpoint_dirty()));
            }
        }
        let mut slide_ids: Vec<String> = self
            .slides
            .iter()
            .filter(|(_, d)| d.is_dirty())
            .map(|(id, _)| id.clone())
            .collect();
        slide_ids.sort();
        for id in slide_ids {
            if let Some(deck) = self.slides.get_mut(&id) {
                out.push((id, deck.checkpoint_dirty()));
            }
        }
        out
    }

    // -------------------------------------------------------------------------
    // Explicit workbook-scoped assets
    // -------------------------------------------------------------------------

    #[must_use]
    pub fn assets(&self) -> &Assets {
        &self.assets
    }

    pub fn assets_mut(&mut self) -> &mut Assets {
        &mut self.assets
    }

    /// Stores raw bytes in the workbook asset store and returns their SHA-256 hex ID.
    pub fn add_asset(&mut self, bytes: &[u8]) -> String {
        self.assets.add(bytes)
    }

    /// Stores bytes after optionally validating image format and the 4 MB image size cap.
    ///
    /// # Errors
    /// Returns `invalid_value` if `format` is unknown or the bytes do not match that image format.
    pub fn add_validated_asset(&mut self, bytes: &[u8], format: Option<&str>) -> Result<String> {
        if let Some(format) = format {
            let Some(fmt) = ImageFormat::from_name(format) else {
                return Err(Error::invalid("not an image format"));
            };
            if bytes.len() > 4 * 1024 * 1024 || !fmt.accepts(bytes) {
                return Err(Error::invalid(
                    "the bytes are not a picture of that format, up to 4 MB",
                ));
            }
        }
        Ok(self.assets.add(bytes))
    }

    #[must_use]
    pub fn asset_bytes(&self, id: &str) -> Option<&[u8]> {
        self.assets.get(id)
    }

    /// Collects the union of all SHA-256 asset IDs referenced across every mounted engine.
    #[must_use]
    pub fn referenced_asset_ids(&self) -> BTreeSet<String> {
        let mut ids = BTreeSet::new();
        for doc in self.docs.values() {
            ids.extend(Engine::asset_ids(doc));
        }
        if let Some(wb) = &self.sheets {
            ids.extend(Engine::asset_ids(wb));
        }
        for canvas in self.canvases.values() {
            ids.extend(Engine::asset_ids(canvas));
        }
        for deck in self.slides.values() {
            ids.extend(Engine::asset_ids(deck));
        }
        ids
    }

    /// Retains only assets whose IDs satisfy `keep`. Returns the number of evicted asset entries.
    pub fn retain_assets(&mut self, keep: impl FnMut(&str) -> bool) -> usize {
        self.assets.retain(keep)
    }

    /// Evicts any stored asset bytes not referenced by any currently mounted engine.
    /// Returns the number of evicted asset entries.
    pub fn evict_unused_assets(&mut self) -> usize {
        let used = self.referenced_asset_ids();
        self.assets.retain(|id| used.contains(id))
    }

    // -------------------------------------------------------------------------
    // Single-pass atomic cross-engine Change execution
    // -------------------------------------------------------------------------

    /// Parses and applies a `Change` JSON envelope atomically across all targeted mounted engines
    /// in a single pass with zero double-parsing or intermediate `serde_json::Value` buffering.
    ///
    /// On any error (including `check_grids` mismatch when `opts.only.is_none()`), every
    /// previously applied part is rolled back in reverse order and `sheets.last_change()` is
    /// restored.
    ///
    /// # Errors
    /// Returns a structured [`Error`] naming the failing part (or envelope/grid check failure).
    pub fn apply_change_json(
        &mut self,
        json: &str,
        opts: &ApplyChangeOptions<'_>,
    ) -> Result<AppliedChange> {
        let change = RawChange::from_json(json)?;
        let selected: Vec<RawPart<'_>> = match &opts.only {
            Some(filter) => change
                .parts
                .into_iter()
                .filter(|part| filter.matches(part.target(), self))
                .collect(),
            None => change.parts,
        };

        let touches_sheets = selected.iter().any(|p| matches!(p, RawPart::Sheets { .. }));
        let touches_book_or_sheets =
            touches_sheets || selected.iter().any(|p| matches!(p, RawPart::Book { .. }));
        let saved_sheets_last_change = if touches_sheets {
            self.sheets
                .as_ref()
                .and_then(|wb| wb.last_change().map(str::to_owned))
        } else {
            None
        };

        let mut applied_reverses: Vec<ReversePart> = Vec::with_capacity(selected.len());
        let mut touched: Vec<String> = Vec::with_capacity(selected.len());

        for (at, part) in selected.iter().enumerate() {
            let target = part.target().to_owned();
            match self.apply_raw_part(part, &change.id, &change.author, change.time, at, opts) {
                Ok(rev) => {
                    applied_reverses.push(rev);
                    if !touched.contains(&target) {
                        touched.push(target);
                    }
                }
                Err(err) => {
                    self.rollback(
                        &applied_reverses,
                        &change.author,
                        change.time,
                        saved_sheets_last_change.as_deref(),
                        touches_sheets,
                    );
                    return Err(annotate_part_error(at, err));
                }
            }
        }

        if opts.only.is_none()
            && touches_book_or_sheets
            && let Some(wb) = &self.sheets
        {
            let grids: Vec<GridSheet> = wb
                .sheets()
                .into_iter()
                .map(|s| GridSheet {
                    id: s.id,
                    name: s.name,
                    color: s.color,
                    hidden: s.hidden,
                })
                .collect();
            if let Err(err) = self.book.check_grids(&grids) {
                self.rollback(
                    &applied_reverses,
                    &change.author,
                    change.time,
                    saved_sheets_last_change.as_deref(),
                    touches_sheets,
                );
                return Err(err);
            }
        }

        let reverse_id = Change::reverse_id(&change.id);
        if opts.no_reverse {
            return Ok(AppliedChange {
                reverse_id,
                reverse_json: String::new(),
                reverse_parts: Vec::new(),
                touched,
            });
        }
        applied_reverses.reverse();
        let reverse_json =
            encode_reverse_change(&reverse_id, &change.author, change.time, &applied_reverses)?;
        Ok(AppliedChange {
            reverse_id,
            reverse_json,
            reverse_parts: applied_reverses,
            touched,
        })
    }

    /// Replays a JSON array of `Change` envelopes in order in a single call with `no_reverse`
    /// enabled, returning the count of applied changes and the unique touched targets.
    ///
    /// # Errors
    /// Returns a structured [`Error`] if the array JSON is invalid or any change fails to apply.
    pub fn apply_changes_batch_json(
        &mut self,
        changes_json: &str,
        opts: &ApplyChangeOptions<'_>,
    ) -> Result<AppliedBatch> {
        let raw_changes = usual_base::de::scan_array(changes_json)
            .map_err(|e| Error::invalid(format!("changes array: {e}")))?;
        let batch_opts = ApplyChangeOptions {
            only: opts.only.clone(),
            accepted: opts.accepted,
            access: opts.access,
            no_reverse: true,
        };
        let mut touched: Vec<String> = Vec::new();
        for raw in &raw_changes {
            let applied = self.apply_change_json(raw.get(), &batch_opts)?;
            for target in applied.touched {
                if !touched.contains(&target) {
                    touched.push(target);
                }
            }
        }
        Ok(AppliedBatch {
            applied: raw_changes.len(),
            touched,
        })
    }

    #[allow(clippy::too_many_lines)]
    fn apply_raw_part(
        &mut self,
        part: &RawPart<'_>,
        change_id: &str,
        author: &Author,
        time: Time,
        at: usize,
        opts: &ApplyChangeOptions<'_>,
    ) -> Result<ReversePart> {
        let ops_json = part.ops_raw().get();
        match part {
            RawPart::Book { .. } => {
                let book_ops = BookOp::list_from_json_str(ops_json)
                    .map_err(|e| Error::invalid(usual_base::validate::json_message(&e)))?;
                let reverse = self.book.apply(book_ops)?;
                let rev_json =
                    serde_json::to_string(&reverse).map_err(|e| Error::invalid(e.to_string()))?;
                Ok(ReversePart {
                    kind: "book",
                    tab: None,
                    ops_json: rev_json,
                })
            }
            RawPart::Document { tab, .. } => {
                let doc = self
                    .docs
                    .get_mut(tab)
                    .ok_or_else(|| missing_engine(at, &format!("the document {tab}")))?;
                let ctx = ApplyCtx::new(&self.assets)
                    .with_time(time)
                    .with_author(author)
                    .with_change_id(change_id)
                    .with_accepted(opts.accepted);
                let rev_json = doc.apply_raw_json(ops_json, &ctx)?;
                Ok(ReversePart {
                    kind: "document",
                    tab: Some(tab.clone()),
                    ops_json: rev_json,
                })
            }
            RawPart::Sheets { .. } => {
                let wb = self
                    .sheets
                    .as_mut()
                    .ok_or_else(|| missing_engine(at, "the sheets"))?;
                let mut ctx = ApplyCtx::new(&self.assets)
                    .with_time(time)
                    .with_author(author)
                    .with_change_id(change_id)
                    .with_accepted(opts.accepted);
                if let Some(access) = opts.access_for("sheets") {
                    ctx = ctx.with_access(access);
                }
                let rev_json = wb.apply_raw_json(ops_json, &ctx)?;
                Ok(ReversePart {
                    kind: "sheets",
                    tab: None,
                    ops_json: rev_json,
                })
            }
            RawPart::Canvas {
                tab, if_revision, ..
            } => {
                let canvas = self
                    .canvases
                    .get_mut(tab)
                    .ok_or_else(|| missing_engine(at, &format!("the canvas {tab}")))?;
                let checked_rev = if opts.accepted {
                    None
                } else {
                    if_revision.as_ref().map(convert_revisions).transpose()?
                };
                let mut ctx = ApplyCtx::new(&self.assets)
                    .with_time(time)
                    .with_author(author)
                    .with_change_id(change_id)
                    .with_accepted(opts.accepted);
                if let Some(rev) = &checked_rev {
                    ctx = ctx.with_if_revision(rev);
                }
                let rev_json = canvas.apply_raw_json(ops_json, &ctx)?;
                Ok(ReversePart {
                    kind: "canvas",
                    tab: Some(tab.clone()),
                    ops_json: rev_json,
                })
            }
            RawPart::Slides {
                tab, if_revision, ..
            } => {
                let deck = self
                    .slides
                    .get_mut(tab)
                    .ok_or_else(|| missing_engine(at, &format!("the slides {tab}")))?;
                let mut ctx = ApplyCtx::new(&self.assets)
                    .with_time(time)
                    .with_author(author)
                    .with_change_id(change_id)
                    .with_accepted(opts.accepted);
                if !opts.accepted
                    && let Some(rev) = if_revision
                {
                    ctx = ctx.with_if_revision(rev);
                }
                let rev_json = deck.apply_raw_json(ops_json, &ctx)?;
                Ok(ReversePart {
                    kind: "slides",
                    tab: Some(tab.clone()),
                    ops_json: rev_json,
                })
            }
        }
    }

    fn rollback(
        &mut self,
        applied: &[ReversePart],
        author: &Author,
        time: Time,
        saved_sheets_last_change: Option<&str>,
        touches_sheets: bool,
    ) {
        for rev in applied.iter().rev() {
            match rev.kind {
                "book" => {
                    if let Ok(ops) = BookOp::list_from_json_str(&rev.ops_json) {
                        let _ = self.book.apply(ops);
                    }
                }
                "document" => {
                    if let Some(tab) = rev.tab.as_deref()
                        && let Some(doc) = self.docs.get_mut(tab)
                    {
                        let ctx = ApplyCtx::new(&self.assets)
                            .with_time(time)
                            .with_author(author)
                            .with_accepted(true);
                        let _ = doc.apply_raw_json(&rev.ops_json, &ctx);
                    }
                }
                "sheets" => {
                    if let Some(wb) = self.sheets.as_mut() {
                        let mut ctx = ApplyCtx::new(&self.assets)
                            .with_time(time)
                            .with_author(author)
                            .with_accepted(true);
                        if let Some(last) = saved_sheets_last_change {
                            ctx = ctx.with_change_id(last);
                        }
                        let _ = wb.apply_raw_json(&rev.ops_json, &ctx);
                    }
                }
                "canvas" => {
                    if let Some(tab) = rev.tab.as_deref()
                        && let Some(canvas) = self.canvases.get_mut(tab)
                    {
                        let ctx = ApplyCtx::new(&self.assets)
                            .with_time(time)
                            .with_author(author)
                            .with_accepted(true);
                        let _ = canvas.apply_raw_json(&rev.ops_json, &ctx);
                    }
                }
                "slides" => {
                    if let Some(tab) = rev.tab.as_deref()
                        && let Some(deck) = self.slides.get_mut(tab)
                    {
                        let ctx = ApplyCtx::new(&self.assets)
                            .with_time(time)
                            .with_author(author)
                            .with_accepted(true);
                        let _ = deck.apply_raw_json(&rev.ops_json, &ctx);
                    }
                }
                _ => {}
            }
        }
        if touches_sheets && let Some(wb) = self.sheets.as_mut() {
            wb.set_last_change(saved_sheets_last_change);
        }
    }
}

fn missing_engine(at: usize, what: &str) -> Error {
    crate::error::missing(format!(
        "Part {} of the change names {what}, not open here.",
        at + 1
    ))
}

fn annotate_part_error(at: usize, err: Error) -> Error {
    if err.message.starts_with("Part ") {
        return err;
    }
    let mut out = Error::new(
        err.code,
        format!("Part {} of the change: {}", at + 1, err.message),
    );
    if let Some(details) = err.details {
        out = out.with_details(details);
    }
    out
}

fn convert_revisions(input: &BTreeMap<String, f64>) -> Result<BTreeMap<String, u64>> {
    let mut out = BTreeMap::new();
    for (frame, &rev) in input {
        if !rev.is_finite() || rev < 0.0 || rev.fract() != 0.0 {
            return Err(Error::invalid("a revision is a whole number"));
        }
        #[allow(clippy::cast_sign_loss, clippy::cast_possible_truncation)]
        out.insert(frame.clone(), rev as u64);
    }
    Ok(out)
}

fn encode_reverse_change(
    id: &str,
    author: &Author,
    time: Time,
    parts: &[ReversePart],
) -> Result<String> {
    #[derive(Serialize)]
    struct WirePart<'a> {
        kind: &'static str,
        #[serde(skip_serializing_if = "Option::is_none")]
        tab: Option<&'a str>,
        ops: Box<RawValue>,
    }

    #[derive(Serialize)]
    struct WireChange<'a> {
        id: &'a str,
        author: &'a Author,
        time: Time,
        parts: Vec<WirePart<'a>>,
    }

    let mut wire_parts = Vec::with_capacity(parts.len());
    for part in parts {
        let ops = RawValue::from_string(part.ops_json.clone())
            .map_err(|e| Error::invalid(e.to_string()))?;
        wire_parts.push(WirePart {
            kind: part.kind,
            tab: part.tab.as_deref(),
            ops,
        });
    }
    serde_json::to_string(&WireChange {
        id,
        author,
        time,
        parts: wire_parts,
    })
    .map_err(|e| Error::invalid(e.to_string()))
}

#[cfg(test)]
mod tests;
