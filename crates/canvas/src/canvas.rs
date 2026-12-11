//! The canvas handle: batches, dry runs, units and the reads (README, CANVAS-AGENT-003 to -007).

use std::collections::{BTreeMap, BTreeSet};
use std::sync::Arc;

use crate::apply::Tx;
use crate::change::{Applied, Change, Checked};
use crate::context::Context;
use crate::error::{Error, Result};
use crate::model::{State, Stream};
use crate::op::Op;

/// An open unit (CANVAS-AGENT-006): its batches so far, and the streams as they were when it
/// opened.
#[derive(Debug, Clone)]
struct Unit {
    batches: Vec<(Applied, Context)>,
    streams: BTreeMap<String, Stream>,
}

/// One canvas tab.
#[derive(Debug, Clone, Default)]
pub struct Canvas {
    state: State,
    units: Vec<Unit>,
    /// `None` before the first `checkpoint_dirty` (all frames dirty); `Some` tracks dirty frame IDs.
    pub(crate) dirty_frames: Option<BTreeSet<String>>,
    /// Frame IDs removed since the last `checkpoint_dirty`.
    pub(crate) deleted_frames: BTreeSet<String>,
    /// Whether any manifest-level mutation occurred since the last `checkpoint_dirty`.
    pub(crate) manifest_dirty: bool,
}

/// Checks `cx.if_revision` against `state`.
fn check_if_revision(state: &State, cx: &Context) -> Result<()> {
    for frame in cx.if_revision.keys() {
        if state.frame(frame).is_none() {
            return Err(Error::not_found("frame", frame));
        }
    }
    let outdated: Vec<serde_json::Value> = cx
        .if_revision
        .iter()
        .filter_map(|(frame, &revision)| {
            let current = state.frame(frame)?.revision;
            (current != revision)
                .then(|| serde_json::json!({ "frame": frame, "revision": current }))
        })
        .collect();
    if !outdated.is_empty() {
        return Err(
            Error::conflict("a frame changed since it was read: read it again")
                .with_details(serde_json::json!({ "frames": outdated })),
        );
    }
    Ok(())
}

/// Runs a batch on a copy of `state`.
fn run(state: &State, ops: Vec<Op>, cx: &Context) -> Result<(State, Applied)> {
    if ops.len() > 1 && ops.iter().any(Op::is_stream) {
        // spec: a stream operation is alone in its batch, so that each chunk is one batch.
        return Err(Error::invalid("a stream operation is a batch of its own"));
    }
    check_if_revision(state, cx)?;
    for op in &ops {
        crate::page::check_op(state, op)?;
    }
    let mut tx = Tx::new(state.clone(), cx);
    for op in ops {
        tx.run(op)?;
    }
    tx.anchors_lost(state);
    let (mut next, applied) = tx.finish();
    crate::model::Retired::note(state, &mut next);
    Ok((next, applied))
}

impl Canvas {
    /// A canvas with one page, `p1`, named "Page 1" (CANVAS-MODEL-001).
    pub fn new() -> Self {
        Self::default()
    }

    /// Opens a native file (CANVAS-MODEL-002). `asset_data` gives the bytes of assets written
    /// without them.
    #[cfg(feature = "json-snapshots")]
    pub fn from_json(json: &str, asset_data: Option<&BTreeMap<String, Vec<u8>>>) -> Result<Self> {
        Ok(Self {
            state: crate::file::from_json(json, asset_data)?,
            units: Vec::new(),
            dirty_frames: None,
            deleted_frames: BTreeSet::new(),
            manifest_dirty: false,
        })
    }

    /// As `from_json`, taking a video whose bytes are not given as loading (CANVAS-MODEL-002):
    /// its bytes are filled in later with `fill_asset`.
    #[cfg(feature = "json-snapshots")]
    pub fn from_json_loading(
        json: &str,
        asset_data: Option<&BTreeMap<String, Vec<u8>>>,
    ) -> Result<Self> {
        Ok(Self {
            state: crate::file::from_json_loading(json, asset_data, true)?,
            units: Vec::new(),
            dirty_frames: None,
            deleted_frames: BTreeSet::new(),
            manifest_dirty: false,
        })
    }

    /// The assets whose bytes are still loading (CANVAS-MODEL-002).
    pub fn loading_assets(&self) -> Vec<String> {
        self.state
            .assets
            .iter()
            .filter(|a| a.bytes.is_empty())
            .map(|a| a.id.clone())
            .collect()
    }

    /// Gives a loading asset its bytes, checked as an added asset's are (CANVAS-MODEL-002).
    /// Refused with `not_found` for an unknown asset and `conflict` for one not loading. Not an
    /// edit: no change is made and nothing is undone.
    pub fn fill_asset(&mut self, id: &str, bytes: Vec<u8>) -> Result<()> {
        let at = self
            .state
            .assets
            .iter()
            .position(|a| a.id == id)
            .ok_or_else(|| Error::not_found("asset", id))?;
        let asset = &self.state.assets[at];
        if !asset.bytes.is_empty() {
            return Err(Error::conflict(format!("asset {id:?} is not loading")));
        }
        let (width, height) = crate::assets::check(&asset.mime, &bytes, asset.font.as_ref())?;
        let total: usize = self.state.assets.iter().map(|a| a.bytes.len()).sum();
        if total + bytes.len() > crate::model::MAX_ASSET_BYTES {
            return Err(Error::too_large(
                "a canvas's assets are at most 500 MiB together",
            ));
        }
        let asset = std::sync::Arc::make_mut(&mut self.state.assets[at]);
        asset.bytes = std::sync::Arc::from(bytes);
        asset.width = width;
        asset.height = height;
        self.manifest_dirty = true;
        Ok(())
    }

    /// Writes the native file. Refused with `conflict` while a unit is open, and with the
    /// assets' bytes while one is loading.
    #[cfg(feature = "json-snapshots")]
    pub fn to_json(&self, asset_data: bool) -> Result<String> {
        if !self.units.is_empty() {
            return Err(Error::conflict(
                "a unit is open: commit or roll it back before saving",
            ));
        }
        if asset_data && self.state.assets.iter().any(|a| a.bytes.is_empty()) {
            return Err(Error::conflict("an asset's bytes are still loading"));
        }
        Ok(crate::file::to_json(&self.state, asset_data))
    }

    pub fn state(&self) -> &State {
        &self.state
    }

    pub(crate) fn state_mut(&mut self) -> &mut State {
        &mut self.state
    }

    pub(crate) fn from_state(state: State) -> Self {
        Self {
            state,
            units: Vec::new(),
            dirty_frames: None,
            deleted_frames: BTreeSet::new(),
            manifest_dirty: false,
        }
    }

    pub(crate) fn from_clean_state(state: State) -> Self {
        Self {
            state,
            units: Vec::new(),
            dirty_frames: Some(BTreeSet::new()),
            deleted_frames: BTreeSet::new(),
            manifest_dirty: false,
        }
    }

    fn mark_frame_dirty(&mut self, frame: &str) {
        self.deleted_frames.remove(frame);
        if let Some(dirty) = &mut self.dirty_frames {
            dirty.insert(frame.to_owned());
        }
        self.manifest_dirty = true;
    }

    fn replace_state(&mut self, next: State) {
        if let Some(dirty) = &mut self.dirty_frames {
            for (id, new_frame) in &next.frames {
                if !self
                    .state
                    .frames
                    .get(id)
                    .is_some_and(|old| Arc::ptr_eq(old, new_frame))
                {
                    dirty.insert(id.clone());
                    self.deleted_frames.remove(id);
                }
            }
            for id in self.state.frames.keys() {
                if !next.frames.contains_key(id) {
                    dirty.remove(id);
                    self.deleted_frames.insert(id.clone());
                }
            }
        } else {
            for id in self.state.frames.keys() {
                if !next.frames.contains_key(id) {
                    self.deleted_frames.insert(id.clone());
                }
            }
        }
        self.state = next;
        self.manifest_dirty = true;
    }

    pub fn revision(&self) -> u64 {
        self.state.revision
    }

    /// Applies a batch: every operation or none.
    pub fn apply(&mut self, ops: Vec<Op>, cx: &Context) -> Result<Applied> {
        if ops.len() == 1
            && let Op::Html(ref html_op) = ops[0]
            && let Some(res) = self.try_apply_fast_in_place(&ops[0], html_op, cx)
        {
            return res;
        }
        let (state, applied) = run(&self.state, ops, cx)?;
        #[cfg(test)]
        crate::tests::assert_guarded(&applied);
        self.replace_state(state);
        if let Some(unit) = self.units.last_mut() {
            unit.batches.push((applied.clone(), cx.clone()));
        }
        Ok(applied)
    }

    /// Zero-clone in-place fast path for single localized HTML ops on a uniquely owned frame
    /// without links, mains, interactions, inline data, or in-instance targets. Returns `None`
    /// to fall back to the general copy-on-write `run()` path.
    #[allow(clippy::too_many_lines)]
    fn try_apply_fast_in_place(
        &mut self,
        whole_op: &Op,
        op: &crate::html::ElementOp,
        cx: &Context,
    ) -> Option<Result<Applied>> {
        use crate::change::{ChangeKind, Issue};
        use crate::html::{ElementOp, ElementRef, Env};
        use crate::model::ApprovalStatus;
        use crate::op::CanvasOp;
        use std::sync::Arc;

        // Classify whether this op is eligible and extract its single target element ref (if any).
        let (frame, target_ref, reverse_form, may_inline): (&str, Option<&ElementRef>, bool, bool) =
            match op {
                ElementOp::SetAttribute {
                    frame,
                    element,
                    value,
                    ..
                } => (
                    frame.as_str(),
                    Some(element),
                    false,
                    value
                        .as_deref()
                        .is_some_and(crate::html::may_have_inline_data),
                ),
                ElementOp::SetClass {
                    frame,
                    element,
                    add,
                    ..
                } => (
                    frame.as_str(),
                    Some(element),
                    false,
                    add.iter().any(|s| crate::html::may_have_inline_data(s)),
                ),
                ElementOp::SetStyle {
                    frame,
                    element,
                    styles,
                    ..
                } => (
                    frame.as_str(),
                    Some(element),
                    false,
                    styles
                        .0
                        .iter()
                        .filter_map(|(_, v)| v.as_deref())
                        .any(crate::html::may_have_inline_data),
                ),
                ElementOp::SetText {
                    frame,
                    element,
                    text,
                    ..
                } => (
                    frame.as_str(),
                    Some(element),
                    false,
                    crate::html::may_have_inline_data(text),
                ),
                ElementOp::SetHidden {
                    frame, elements, ..
                }
                | ElementOp::SetLocked {
                    frame, elements, ..
                } if elements.len() == 1 => (frame.as_str(), Some(&elements[0]), false, false),
                ElementOp::RestoreAttributes {
                    frame, elements, ..
                } => (
                    frame.as_str(),
                    None,
                    true,
                    elements
                        .iter()
                        .any(|e| crate::html::may_have_inline_data(&e.tag)),
                ),
                ElementOp::RestoreRegion { frame, edit, .. } if self.state.comments.is_empty() => (
                    frame.as_str(),
                    None,
                    true,
                    crate::html::may_have_inline_data(&edit.text),
                ),
                _ => return None,
            };
        if may_inline || self.state.streams.contains_key(frame) {
            return None;
        }
        if let Err(e) = check_if_revision(&self.state, cx) {
            return Some(Err(e));
        }
        if let Err(e) = crate::page::check_op(&self.state, whole_op) {
            return Some(Err(e));
        }
        let Some(f_arc) = self.state.frames.get(frame) else {
            return Some(Err(Error::not_found("frame", frame)));
        };
        if f_arc.locked {
            return Some(Err(crate::error::locked_frame(frame)));
        }
        if Arc::strong_count(f_arc) != 1 {
            return None;
        }
        if self
            .state
            .components
            .components
            .iter()
            .any(|d| d.main.as_ref().is_some_and(|m| m.frame == frame))
        {
            return None;
        }

        let mut meter = self.state.meter();
        let flags = {
            let f = self.state.frames.get(frame)?;
            let doc = match f.doc.get(&mut meter.budget) {
                Ok(d) => d,
                Err(e) => return Some(Err(e)),
            };
            let flags = doc.source_flags();
            if flags.may_have_link()
                || flags.may_have_component()
                || flags.may_have_detached_css()
                || flags.may_have_interaction()
            {
                return None;
            }
            if !reverse_form && flags.may_have_instance() {
                // Only fall back when the targeted element actually lies inside an instance.
                let el_ref = target_ref?;
                if let Ok(mut node) = doc.resolve(el_ref, &[]) {
                    let t = doc.tree();
                    loop {
                        if t.attr(node, crate::components::attr::INSTANCE).is_some() {
                            return None;
                        }
                        let Some(p) = t.parent_element(node) else {
                            break;
                        };
                        node = p;
                    }
                }
            }
            flags
        };
        let _ = flags;

        // Verify unique ownership of the parsed FrameDoc before mutating in place.
        {
            let f = self.state.frame_mut(frame)?;
            if !f.doc.is_unique() {
                return None;
            }
        }

        let retired_arc = self.state.retired.frames.get(frame).cloned();
        let retired_refs: Vec<&str> = retired_arc
            .as_ref()
            .map(|s| s.iter().map(String::as_str).collect())
            .unwrap_or_default();
        let mut fresh = cx
            .change
            .as_deref()
            .map(|change| crate::html::ChangeIds::new(change, frame));
        let applied = {
            let f = self.state.frame_mut(frame)?;
            let doc = match f.doc.get_mut(&mut meter.budget) {
                Ok(d) => d,
                Err(e) => return Some(Err(e)),
            };
            let mut env = Env {
                budget: &mut meter.budget,
                created: &[],
                frame_locked: false,
                consequential: false,
                held: &[],
                held_extra: None,
                retired: &retired_refs,
                forms: None,
                fresh: fresh.as_mut(),
            };
            match doc.apply(op, &mut env) {
                Ok(a) => a,
                Err(e) => return Some(Err(e)),
            }
        };
        drop(meter);

        let mut issues: Vec<Issue> = applied
            .issues
            .iter()
            .map(|issue| Issue {
                frame: Some(issue.frame.clone().unwrap_or_else(|| frame.to_owned())),
                ..issue.clone()
            })
            .collect();
        if !applied.changed {
            let out = Applied {
                issues,
                ..Applied::default()
            };
            #[cfg(test)]
            crate::tests::assert_guarded(&out);
            if let Some(unit) = self.units.last_mut() {
                unit.batches.push((out.clone(), cx.clone()));
            }
            return Some(Ok(out));
        }

        if !applied.retired.is_empty() {
            Arc::make_mut(
                self.state
                    .retired
                    .frames
                    .entry(frame.to_owned())
                    .or_default(),
            )
            .extend(applied.retired);
        }

        // Unknown-token diagnostics (O(1) skip when the frame has no `var(`).
        if let Some(f) = self.state.frame(frame)
            && f.doc.may_have_var()
        {
            for name in self.state.tokens.unknown_tokens(f.doc.source()) {
                issues.push(Issue {
                    frame: Some(frame.to_owned()),
                    ..Issue::new(
                        "unknown_token",
                        format!("var({name}) names no token of this canvas"),
                    )
                });
            }
        }

        let mut reverse: Vec<Op> = applied.reverse.into_iter().map(Op::from).collect();
        let f = self.state.frame_mut(frame)?;
        f.revision += 1;
        f.updated_at = cx.at;
        f.updated_by = cx.author.clone();
        let rev = f.revision;
        let page = f.page.clone();

        let mut changes = vec![Change {
            elements: Some(applied.changes),
            size: applied.edit_size,
            cause: None,
            revision: Some(rev),
            ..Change::new(ChangeKind::FrameHtml, cx)
                .page(&page)
                .frame(frame)
        }];

        if let Some(approval) = f.approval.clone()
            && approval.status == ApprovalStatus::ReadyForDev
        {
            let mut dropped = approval.clone();
            dropped.status = ApprovalStatus::NeedsReview;
            f.approval = Some(dropped);
            reverse.push(Op::from(CanvasOp::RestoreApproval {
                frame: frame.to_owned(),
                approval: Some(approval),
            }));
            changes.push(Change {
                revision: Some(rev),
                ..Change::new(ChangeKind::FrameApproval, cx)
                    .page(&page)
                    .frame(frame)
            });
        }

        self.state.revision += 1;
        self.mark_frame_dirty(frame);

        let out = Applied {
            reverse,
            changes,
            issues,
            stream_reverse: None,
        };
        #[cfg(test)]
        crate::tests::assert_guarded(&out);
        if let Some(unit) = self.units.last_mut() {
            unit.batches.push((out.clone(), cx.clone()));
        }
        Some(Ok(out))
    }

    /// Runs a batch as `apply` would and keeps nothing (CANVAS-AGENT-007).
    pub fn check(&self, ops: Vec<Op>, cx: &Context) -> Checked {
        match run(&self.state, ops, cx) {
            Ok((_, applied)) => Checked::Ok {
                ok: true,
                changes: applied.changes,
                issues: applied.issues,
            },
            Err(e) => Checked::Refused {
                ok: false,
                code: e.code().to_owned(),
                message: e.message().to_owned(),
                details: e.details().cloned(),
            },
        }
    }

    pub fn begin_unit(&mut self) {
        self.units.push(Unit {
            batches: Vec::new(),
            streams: self.state.streams.clone(),
        });
    }

    /// Closes the innermost unit and returns its batches as one result.
    pub fn commit_unit(&mut self) -> Result<Applied> {
        let unit = self
            .units
            .pop()
            .ok_or_else(|| Error::invalid("no unit is open"))?;
        let mut combined = Applied::default();
        let mut stream_reverse = Vec::new();
        for (applied, _) in unit.batches.iter().rev() {
            combined.reverse.extend(applied.reverse.iter().cloned());
        }
        for (applied, _) in &unit.batches {
            combined.changes.extend(applied.changes.iter().cloned());
            combined.issues.extend(applied.issues.iter().cloned());
            stream_reverse.extend(applied.stream_reverse.iter().flatten().cloned());
        }
        combined.stream_reverse = (!stream_reverse.is_empty()).then_some(stream_reverse);
        // The outer unit keeps each batch with its own context.
        if let Some(outer) = self.units.last_mut() {
            outer.batches.extend(unit.batches);
        }
        Ok(combined)
    }

    /// Closes the innermost unit and undoes its batches, newest first. Revisions keep counting.
    /// spec: each batch's reverse is applied with that batch's own context.
    pub fn rollback_unit(&mut self) -> Result<Vec<Change>> {
        let unit = self
            .units
            .last()
            .ok_or_else(|| Error::invalid("no unit is open"))?;
        let mut state = self.state.clone();
        let mut changes = Vec::new();
        for (applied, cx) in unit.batches.iter().rev() {
            if applied.reverse.is_empty() {
                continue;
            }
            // A reverse is not a new edit against what its batch read: no `ifRevision`.
            let cx = Context {
                if_revision: std::collections::BTreeMap::new(),
                ..cx.clone()
            };
            let (next, undone) = run(&state, applied.reverse.clone(), &cx)?;
            state = next;
            changes.extend(undone.changes);
        }
        let unit = self
            .units
            .pop()
            .ok_or_else(|| Error::invalid("no unit is open"))?;
        // The streams open when the unit began are open again, each frame's document streaming
        // from where the rollback left it; one whose frame is gone, or does not read, is dropped.
        let mut streams = std::collections::BTreeMap::new();
        for (frame, mut stream) in unit.streams {
            let mut meter = state.meter();
            let Some(f) = state.frames.get(&frame) else {
                continue;
            };
            if !f.doc.is_streaming() {
                let Ok(doc) = f.doc.get(&mut meter.budget).cloned() else {
                    continue;
                };
                let f = state.frame_mut(&frame).expect("found above");
                f.doc = crate::doc::FrameDoc::streaming(doc, stream.ids);
            }
            stream.len16 = state.frames[&frame].doc.source().encode_utf16().count();
            streams.insert(frame, stream);
        }
        state.streams = streams;
        self.replace_state(state);
        Ok(changes)
    }

    /// The bytes of frame HTML the tokenizer has read since the handle was made (CANVAS-EL-035).
    pub fn parse_count(&self) -> u64 {
        self.state.parsed.load(std::sync::atomic::Ordering::Relaxed)
    }

    /// A frame's stored source (CANVAS-EL-008's source form).
    pub fn frame_source(&self, frame: &str) -> Result<&str> {
        self.state
            .frame(frame)
            .map(|f| f.doc.source())
            .ok_or_else(|| Error::not_found("frame", frame))
    }

    pub fn asset_bytes(&self, asset: &str) -> Result<&[u8]> {
        let found = self
            .state
            .asset(asset)
            .ok_or_else(|| Error::not_found("asset", asset))?;
        if found.bytes.is_empty() {
            return Err(Error::conflict(format!(
                "asset {asset:?}: its bytes are still loading"
            )));
        }
        Ok(&found.bytes)
    }

    pub fn asset_uses(&self, asset: &str) -> Result<crate::assets::AssetUses> {
        self.state
            .asset(asset)
            .ok_or_else(|| Error::not_found("asset", asset))?;
        Ok(crate::assets::uses(&self.state, asset))
    }

    pub fn comment(&self, id: &str) -> Result<crate::comments::ThreadView> {
        let index = self
            .state
            .thread_index(id)
            .ok_or_else(|| Error::not_found("comment", id))?;
        Ok(self.state.thread_view(&self.state.comments[index]))
    }

    pub fn anchors(&self) -> &[crate::links::Anchor] {
        &self.state.anchors
    }

    /// The publications of the workbook's other canvas tabs (CANVAS-COMP-029). Not an operation
    /// and not stored: kept as handle state until set again.
    pub fn set_libraries(&mut self, libraries: Vec<crate::components::Library>) {
        self.state.libraries = std::sync::Arc::new(libraries);
    }

    /// The libraries' assets with their bytes, copied when their components are used or pulled.
    pub fn set_library_assets(&mut self, assets: Vec<crate::model::LibraryAsset>) {
        self.state.library_assets = std::sync::Arc::new(assets);
    }

    /// Returns the SHA-256 asset IDs of all loaded assets held by this canvas.
    pub fn asset_ids(&self) -> std::collections::BTreeSet<String> {
        self.state
            .assets
            .iter()
            .filter(|a| !a.bytes.is_empty())
            .map(|a| usual_base::asset::id(&a.bytes))
            .collect()
    }
}

impl usual_base::Engine for Canvas {
    fn apply_raw_json(
        &mut self,
        ops_json: &str,
        ctx: &usual_base::ApplyCtx<'_>,
    ) -> usual_base::Result<String> {
        let raw_items: Vec<&serde_json::value::RawValue> = serde_json::from_str(ops_json)
            .map_err(|e| Error::invalid(usual_base::validate::json_message(&e)))?;
        let mut ops = Vec::with_capacity(raw_items.len());
        for item in raw_items {
            let mut op = Op::from_json_str(item.get())?;
            op.take_assets(|id| ctx.assets.get(id).map(<[u8]>::to_vec))?;
            ops.push(op);
        }
        let author = ctx
            .author
            .cloned()
            .ok_or_else(|| Error::invalid("canvas apply requires an author"))?;
        author.check()?;
        let time = ctx
            .time
            .ok_or_else(|| Error::invalid("canvas apply requires a time"))?;
        let at = crate::util::check_time(time.unix_ms)?;
        let mut context = Context::new(author, at);
        if !ctx.accepted
            && let Some(rev) = ctx.if_revision
        {
            context.if_revision = rev.clone();
        }
        if let Some(change) = ctx.change_id {
            if !(1..=64).contains(&change.chars().count()) {
                return Err(Error::invalid("a change's id is 1 to 64 characters"));
            }
            context.change = Some(change.to_owned());
        }
        let applied = self.apply(ops, &context)?;
        serde_json::to_string(&applied.reverse).map_err(|e| Error::invalid(e.to_string()))
    }

    fn asset_ids(&self) -> std::collections::BTreeSet<String> {
        Canvas::asset_ids(self)
    }
}
