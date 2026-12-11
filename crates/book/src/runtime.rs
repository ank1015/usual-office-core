//! Workbook runtime: owns [`Book`], the tab engines mounted so far, and the workbook's
//! [`Assets`], and applies changes atomically across them (decisions 0037 and 0041,
//! `spec/changes/changes.md`). It knows no kind of engine by name: the [`EngineRegistry`] it is
//! made with says which there are.

use std::collections::BTreeSet;

use serde::Serialize;
use serde_json::value::RawValue;
use usual_base::bin::{BinReader, BinWriter, kind};
use usual_base::{
    ApplyCtx, Assets, Author, CheckpointDelta, FxHashMap, FxHashSet, ImageFormat, LinkAddress,
    LinkError, LinkValue, TabEngine, TabSpan, Time,
};

use crate::book::{Book, BookOp};
use crate::change::{BOOK, RawChange, RawPart, reverse_change_id};
use crate::engines::{EngineKind, EngineRegistry, Mounted};
use crate::error::{Error, Result};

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
/// A workbook as one process holds it: its structure, the engines mounted so far (by target: a
/// tab's ID, or a shared engine's kind as `sheets`), and the assets they share.
#[derive(Debug)]
pub struct WorkbookRuntime {
    book: Book,
    registry: EngineRegistry,
    engines: FxHashMap<String, Box<dyn Mounted>>,
    assets: Assets,
}

impl WorkbookRuntime {
    /// A workbook with no engine mounted yet, that can mount the kinds in `registry`.
    #[must_use]
    pub fn new(book: Book, registry: EngineRegistry) -> Self {
        Self {
            book,
            registry,
            engines: FxHashMap::default(),
            assets: Assets::default(),
        }
    }

    /// # Errors
    /// When the JSON is not a workbook's structure.
    pub fn from_book_json(json: &str, registry: EngineRegistry) -> Result<Self> {
        Ok(Self::new(Book::from_json(json)?, registry))
    }

    #[must_use]
    pub fn book_checkpoint(&self) -> Vec<u8> {
        let json = self.book.to_json();
        let mut w = BinWriter::with_capacity(16 + json.len());
        w.write_header(kind::BOOK_MANIFEST);
        w.write_str(&json);
        w.into_bytes()
    }

    /// # Errors
    /// When the bytes are not a book checkpoint.
    pub fn from_book_checkpoint(bytes: &[u8], registry: EngineRegistry) -> Result<Self> {
        let mut r = BinReader::new(bytes);
        r.read_header(kind::BOOK_MANIFEST)?;
        let json = r.read_str()?;
        r.finish()?;
        let mut book = Book::from_json(json)?;
        book.clear_dirty();
        Ok(Self::new(book, registry))
    }

    #[must_use]
    pub fn book(&self) -> &Book {
        &self.book
    }

    pub fn book_mut(&mut self) -> &mut Book {
        &mut self.book
    }

    /// The kinds of engine this workbook can mount.
    #[must_use]
    pub fn registry(&self) -> &EngineRegistry {
        &self.registry
    }

    // -------------------------------------------------------------------------
    // Mounting
    // -------------------------------------------------------------------------

    /// The registered kind `kind` and the target an engine of it mounts at: `tab` for an engine
    /// that backs one tab, the kind itself for one that backs every tab of its kinds.
    fn place(&self, kind: &str, tab: Option<&str>) -> Result<(EngineKind, String)> {
        let engine = *self.registry.get(kind).ok_or_else(|| {
            Error::invalid(format!("This workbook has no engine of the kind {kind}."))
        })?;
        let target = match (engine.span, tab) {
            (TabSpan::One, Some(tab)) => {
                if let Some(t) = self.book.tab(tab)
                    && !engine.tab_kinds.contains(&t.kind.as_str())
                {
                    return Err(Error::invalid(format!(
                        "The tab {tab} is a {} tab, not one the {kind} engine backs.",
                        t.kind
                    )));
                }
                tab.to_owned()
            }
            (TabSpan::One, None) => {
                return Err(Error::invalid(format!(
                    "The {kind} engine backs one tab: name it."
                )));
            }
            (TabSpan::Shared, None) => kind.to_owned(),
            (TabSpan::Shared, Some(_)) => {
                return Err(Error::invalid(format!(
                    "The {kind} engine backs every tab of its kind: name no tab."
                )));
            }
        };
        Ok((engine, target))
    }

    fn mount_boxed(&mut self, target: String, mut engine: Box<dyn Mounted>) {
        engine.share_assets(&mut self.assets);
        self.engines.insert(target, engine);
    }

    /// Mounts an engine made elsewhere, at `tab` or, for an engine that backs every tab of its
    /// kinds, at its kind. Its kind must be registered.
    ///
    /// # Errors
    /// When its kind is not registered, or `tab` does not fit it.
    pub fn mount<E: TabEngine + 'static>(&mut self, tab: Option<&str>, engine: E) -> Result<()> {
        let (kind, target) = self.place(E::KIND, tab)?;
        let engine = kind
            .wrap(Box::new(engine))
            .ok_or_else(|| Error::invalid(format!("The {} engine is another type.", E::KIND)))?;
        self.mount_boxed(target, engine);
        Ok(())
    }

    /// Mounts a new, empty engine of a kind ([`TabEngine::create`]).
    ///
    /// # Errors
    /// When the kind is not registered, `tab` does not fit it, or the engine cannot be made.
    pub fn mount_new(&mut self, kind: &str, tab: Option<&str>) -> Result<()> {
        let (kind, target) = self.place(kind, tab)?;
        let engine = kind.create()?;
        self.mount_boxed(target, engine);
        Ok(())
    }

    /// Mounts an engine from its native JSON file.
    ///
    /// # Errors
    /// When the kind is not registered with a JSON form, `tab` does not fit it, or the file is
    /// refused.
    pub fn mount_json(&mut self, kind: &str, tab: Option<&str>, json: &str) -> Result<()> {
        let (kind, target) = self.place(kind, tab)?;
        let engine = kind.read_json(json)?;
        self.mount_boxed(target, engine);
        Ok(())
    }

    /// Mounts an engine from a packed checkpoint (`pack_checkpoint`), lending it the workbook's
    /// assets.
    ///
    /// # Errors
    /// When the kind is not registered, `tab` does not fit it, or the checkpoint is refused.
    pub fn mount_packed(&mut self, kind: &str, tab: Option<&str>, bytes: &[u8]) -> Result<()> {
        let (kind, target) = self.place(kind, tab)?;
        let assets = &self.assets;
        let engine = usual_base::open_packed(bytes, |manifest, chunks| {
            kind.open(manifest, chunks, Some(assets))
        })?;
        self.mount_boxed(target, engine);
        Ok(())
    }

    /// Mounts an engine from a chunked checkpoint: its manifest and a way to read each chunk.
    ///
    /// # Errors
    /// When the kind is not registered, `tab` does not fit it, or the checkpoint is refused.
    pub fn mount_checkpoint<'a>(
        &mut self,
        kind: &str,
        tab: Option<&str>,
        manifest: &[u8],
        chunks: &(dyn Fn(&str) -> Option<&'a [u8]> + '_),
    ) -> Result<()> {
        let (kind, target) = self.place(kind, tab)?;
        let engine = kind.open(manifest, chunks, Some(&self.assets))?;
        self.mount_boxed(target, engine);
        Ok(())
    }

    /// The mounted engine of type `E` at `tab`, or at its kind when `tab` is none.
    #[must_use]
    pub fn engine<E: TabEngine + 'static>(&self, tab: Option<&str>) -> Option<&E> {
        self.engines
            .get(tab.unwrap_or(E::KIND))?
            .as_any()
            .downcast_ref()
    }

    /// The mounted engine of type `E` at `tab`, or at its kind when `tab` is none.
    pub fn engine_mut<E: TabEngine + 'static>(&mut self, tab: Option<&str>) -> Option<&mut E> {
        self.engines
            .get_mut(tab.unwrap_or(E::KIND))?
            .as_any_mut()
            .downcast_mut()
    }

    /// The engine mounted at a target, whatever its kind.
    #[must_use]
    pub fn mounted(&self, target: &str) -> Option<&dyn Mounted> {
        self.engines.get(target).map(AsRef::as_ref)
    }

    /// Returns whether `target` (`"book"`, a shared engine's kind, or a tab ID) is mounted.
    #[must_use]
    pub fn is_mounted(&self, target: &str) -> bool {
        target == BOOK || self.engines.contains_key(target)
    }

    /// Every mounted target: `"book"` first, then the others in order.
    #[must_use]
    pub fn mounted_engines(&self) -> Vec<String> {
        let mut targets: Vec<String> = self.engines.keys().cloned().collect();
        targets.sort();
        targets.insert(0, BOOK.to_owned());
        targets
    }

    /// Unmounts every engine that backs one tab no longer in the book. Returns how many.
    pub fn evict_unlisted_tabs(&mut self) -> usize {
        let live: FxHashSet<&str> = self.book.tabs.iter().map(|t| t.id.as_str()).collect();
        let registry = &self.registry;
        let before = self.engines.len();
        self.engines.retain(|target, engine| {
            let shared = registry
                .get(engine.kind())
                .is_some_and(|k| k.span == TabSpan::Shared);
            shared || live.contains(target.as_str())
        });
        before - self.engines.len()
    }

    /// Unmounts the engine at a target. Returns whether one was mounted.
    pub fn unmount_tab(&mut self, target: &str) -> bool {
        self.engines.remove(target).is_some()
    }

    /// The native JSON of `"book"` or of a mounted engine.
    ///
    /// # Errors
    /// When nothing is mounted at `target`, or its kind has no JSON form here.
    pub fn tab_json(&self, target: &str) -> Result<String> {
        if target == BOOK {
            return Ok(self.book.to_json());
        }
        self.get(target)?.to_json()
    }

    fn get(&self, target: &str) -> Result<&dyn Mounted> {
        self.mounted(target)
            .ok_or_else(|| Error::not_found("engine", target))
    }

    fn book_delta(&self) -> CheckpointDelta {
        CheckpointDelta {
            manifest: self.book_checkpoint(),
            dirty: Vec::new(),
            deleted: Vec::new(),
        }
    }

    // -------------------------------------------------------------------------
    // Checkpoints
    // -------------------------------------------------------------------------

    /// A full checkpoint of `"book"` or of a mounted engine.
    ///
    /// # Errors
    /// When nothing is mounted at `target`.
    pub fn checkpoint_tab_full(&self, target: &str) -> Result<CheckpointDelta> {
        if target == BOOK {
            return Ok(self.book_delta());
        }
        Ok(self.get(target)?.checkpoint_full())
    }

    /// What changed in `"book"` or a mounted engine since its last checkpoint, which it forgets.
    ///
    /// # Errors
    /// When nothing is mounted at `target`.
    pub fn checkpoint_tab_dirty(&mut self, target: &str) -> Result<CheckpointDelta> {
        if target == BOOK {
            self.book.clear_dirty();
            return Ok(self.book_delta());
        }
        Ok(self
            .engines
            .get_mut(target)
            .ok_or_else(|| Error::not_found("engine", target))?
            .checkpoint_dirty())
    }

    /// What changed in `"book"` and every mounted engine since their last checkpoints, skipping
    /// what is clean: `"book"` first, then the others in order.
    pub fn checkpoint_all_dirty(&mut self) -> Vec<(String, CheckpointDelta)> {
        let mut out = Vec::new();
        if self.book.is_dirty() {
            self.book.clear_dirty();
            out.push((BOOK.to_owned(), self.book_delta()));
        }
        let mut dirty: Vec<String> = self
            .engines
            .iter()
            .filter(|(_, e)| e.is_dirty())
            .map(|(target, _)| target.clone())
            .collect();
        dirty.sort();
        for target in dirty {
            if let Some(engine) = self.engines.get_mut(&target) {
                let delta = engine.checkpoint_dirty();
                out.push((target, delta));
            }
        }
        out
    }

    // -------------------------------------------------------------------------
    // Links between tabs
    // -------------------------------------------------------------------------

    /// The value at an address in another tab (DOCS-LINK, SHEETS data links): the tab's engine
    /// answers, given the part the tab shows when one engine backs every tab of its kind.
    ///
    /// # Errors
    /// `missingAddress` when there is no such tab or address, `wrongKind` when no engine here
    /// backs the tab's kind or it has no linkable values, `missingFile` when the tab's engine is
    /// not mounted.
    pub fn link_value(&self, tab: &str, at: &LinkAddress) -> Result<LinkValue, LinkError> {
        let tab = self.book.tab(tab).ok_or(LinkError::MissingAddress)?;
        let kind = self
            .registry
            .for_tab_kind(&tab.kind)
            .ok_or(LinkError::WrongKind)?;
        let (target, part) = match kind.span {
            TabSpan::One => (tab.id.as_str(), None),
            TabSpan::Shared => (kind.kind, tab.part.as_deref()),
        };
        self.mounted(target)
            .ok_or(LinkError::MissingFile)?
            .link_value(part, at)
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
        for engine in self.engines.values() {
            ids.extend(engine.asset_ids());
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
    // Applying changes
    // -------------------------------------------------------------------------

    /// Parses and applies a change atomically across the engines its parts name, each reading
    /// its own operations in one pass.
    ///
    /// On any error (including a shared engine's parts no longer matching the book's tabs, when
    /// `opts.only` is none), every part applied is undone in reverse order and each engine's
    /// latest change ID put back.
    ///
    /// # Errors
    /// A structured [`Error`] naming the failing part, or the envelope or tab check that failed.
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

        let mut applied: Vec<ReversePart> = Vec::with_capacity(selected.len());
        let mut touched: Vec<String> = Vec::with_capacity(selected.len());
        // Each engine's latest change before this one, to put back if it is refused.
        let mut before: Vec<(String, Option<String>)> = Vec::new();

        for (at, part) in selected.iter().enumerate() {
            let target = part.target().to_owned();
            if !touched.contains(&target) {
                if let Some(engine) = self.engines.get(&target) {
                    before.push((target.clone(), engine.last_change()));
                }
                touched.push(target);
            }
            match self.apply_raw_part(part, &change.id, &change.author, change.time, at, opts) {
                Ok(rev) => applied.push(rev),
                Err(err) => {
                    self.rollback(&applied, &change.author, change.time, &before);
                    return Err(annotate_part_error(at, err));
                }
            }
        }

        if opts.only.is_none()
            && let Err(err) = self.check_shared_parts(&touched)
        {
            self.rollback(&applied, &change.author, change.time, &before);
            return Err(err);
        }

        let reverse_id = reverse_change_id(&change.id);
        if opts.no_reverse {
            return Ok(AppliedChange {
                reverse_id,
                reverse_json: String::new(),
                reverse_parts: Vec::new(),
                touched,
            });
        }
        applied.reverse();
        let reverse_json =
            encode_reverse_change(&reverse_id, &change.author, change.time, &applied)?;
        Ok(AppliedChange {
            reverse_id,
            reverse_json,
            reverse_parts: applied,
            touched,
        })
    }

    /// Checks the book's tabs against each mounted engine that backs every tab of its kinds
    /// (CHANGE-BOOK-004): all of them when the book changed, else the ones the change touched.
    fn check_shared_parts(&self, touched: &[String]) -> Result<()> {
        let book_changed = touched.iter().any(|t| t == BOOK);
        for kind in self.registry.kinds() {
            if kind.span != TabSpan::Shared
                || !(book_changed || touched.iter().any(|t| t == kind.kind))
            {
                continue;
            }
            if let Some(engine) = self.engines.get(kind.kind) {
                self.book
                    .check_parts(kind.tab_kinds, &engine.shared_parts())?;
            }
        }
        Ok(())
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
        if part.kind == BOOK {
            let book_ops = BookOp::list_from_json_str(ops_json)
                .map_err(|e| Error::invalid(usual_base::validate::json_message(&e)))?;
            let reverse = self.book.apply(book_ops)?;
            let rev_json =
                serde_json::to_string(&reverse).map_err(|e| Error::invalid(e.to_string()))?;
            return Ok(ReversePart {
                kind: BOOK,
                tab: None,
                ops_json: rev_json,
            });
        }
        let Some(kind) = self.registry.get(&part.kind) else {
            return Err(Error::invalid(format!(
                "Part {} of the change is of the kind {}, which no engine here applies.",
                at + 1,
                part.kind
            )));
        };
        let kind_name = kind.kind;
        match (kind.span, &part.tab) {
            (TabSpan::One, None) => {
                return Err(Error::invalid(format!(
                    "Part {} of the change names no tab; a {kind_name} part names one.",
                    at + 1
                )));
            }
            (TabSpan::Shared, Some(_)) => {
                return Err(Error::invalid(format!(
                    "Part {} of the change names a tab; a {kind_name} part names none.",
                    at + 1
                )));
            }
            _ => {}
        }
        let target = part.target();
        let engine = self.engines.get_mut(target).ok_or_else(|| {
            let what = match &part.tab {
                Some(tab) => format!("the {kind_name} {tab}"),
                None => format!("the {kind_name}"),
            };
            missing_engine(at, &what)
        })?;
        let mut ctx = ApplyCtx::new(&self.assets)
            .with_time(time)
            .with_author(author)
            .with_change_id(change_id)
            .with_accepted(opts.accepted);
        if let Some(access) = opts.access_for(kind_name) {
            ctx = ctx.with_access(access);
        }
        if !opts.accepted
            && let Some(rev) = &part.if_revision
        {
            ctx = ctx.with_if_revision(rev);
        }
        let rev_json = engine.apply_raw_json(ops_json, &ctx)?;
        Ok(ReversePart {
            kind: kind_name,
            tab: part.tab.clone(),
            ops_json: rev_json,
        })
    }

    fn rollback(
        &mut self,
        applied: &[ReversePart],
        author: &Author,
        time: Time,
        before: &[(String, Option<String>)],
    ) {
        let last = |target: &str| {
            before
                .iter()
                .find(|(t, _)| t == target)
                .and_then(|(_, last)| last.as_deref())
        };
        for rev in applied.iter().rev() {
            if rev.kind == BOOK {
                if let Ok(ops) = BookOp::list_from_json_str(&rev.ops_json) {
                    let _ = self.book.apply(ops);
                }
                continue;
            }
            let target = rev.target();
            if let Some(engine) = self.engines.get_mut(target) {
                let mut ctx = ApplyCtx::new(&self.assets)
                    .with_time(time)
                    .with_author(author)
                    .with_accepted(true);
                if let Some(last) = last(target) {
                    ctx = ctx.with_change_id(last);
                }
                let _ = engine.apply_raw_json(&rev.ops_json, &ctx);
            }
        }
        for (target, last) in before {
            if let Some(engine) = self.engines.get_mut(target) {
                engine.set_last_change(last.as_deref());
            }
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
