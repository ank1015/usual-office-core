//! One batch (README, CANVAS-AGENT-001 to -005): the operations run in order on a copy of the
//! canvas; when every one succeeds the batch's change records, revisions, authors, approval drops
//! and reverse are worked out and the copy becomes the canvas. A refusal drops the copy.

use std::collections::{BTreeMap, BTreeSet};

use crate::change::{Applied, Cause, Change, ChangeKind, EditSize, Issue};
use crate::context::{AuthorKind, Context};
use crate::doc::{self, FrameDoc, element_id};
use crate::error::{Error, Result};
use crate::model::{ApprovalStatus, MAX_SOURCE_BYTES, Rewrite, State, VersionReason};
use crate::op::{CanvasOp, Op, Pending};

/// The HTML one batch may write, all operations together (CANVAS-EL-035).
pub const MAX_BATCH_HTML: usize = 16_000_000;

/// What a batch notes about one frame.
#[derive(Debug, Default)]
struct FrameTx {
    /// The `frame.html` record's place, and the source and ids before the batch.
    html: Option<HtmlSlot>,
    touched: bool,
    direct: bool,
    size_changed: bool,
    approval_set: bool,
}

#[derive(Debug)]
struct HtmlSlot {
    index: usize,
    before: String,
    before_ids: Vec<u64>,
    cause: Option<Cause>,
    direct: bool,
}

/// A batch being applied.
#[derive(Debug)]
pub(crate) struct Tx<'c> {
    pub s: State,
    pub cx: &'c Context,
    changes: Vec<Option<Change>>,
    frames: BTreeMap<String, FrameTx>,
    /// Frames this batch made: they start at revision 1 and get no `frame.html` record.
    created: BTreeSet<String>,
    /// The `frame.meta` record of each frame, which later field changes join.
    meta: BTreeMap<String, usize>,
    /// Each operation's reverse, in the order to apply it.
    groups: Vec<Vec<Op>>,
    /// Reverses that run after all others (approvals put back).
    trailing: Vec<Op>,
    pub issues: Vec<Issue>,
    stream_reverse: Vec<Op>,
    written: usize,
}

/// The canonical order of frame fields in `frame.meta` records (CANVAS-AGENT-002).
const FRAME_FIELDS: [&str; 10] = [
    "name",
    "page",
    "x",
    "y",
    "width",
    "height",
    "rotation",
    "hidden",
    "locked",
    "standalone",
];

impl<'c> Tx<'c> {
    pub fn new(s: State, cx: &'c Context) -> Self {
        Self {
            s,
            cx,
            changes: Vec::new(),
            frames: BTreeMap::new(),
            created: BTreeSet::new(),
            meta: BTreeMap::new(),
            groups: Vec::new(),
            trailing: Vec::new(),
            issues: Vec::new(),
            stream_reverse: Vec::new(),
            written: 0,
        }
    }

    pub fn change(&self, kind: ChangeKind) -> Change {
        Change::new(kind, self.cx)
    }

    pub fn record(&mut self, change: Change) {
        self.changes.push(Some(change));
    }

    pub fn issue(&mut self, issue: Issue) {
        self.issues.push(issue);
    }

    /// Adds a step to the current operation's reverse. Steps an operation takes later are
    /// undone first, so each goes in front of the ones before it.
    pub fn undo(&mut self, op: impl Into<Op>) {
        self.undo_all(vec![op.into()]);
    }

    /// Adds several steps, in the order they are to be applied, in front of the reverse so far.
    pub fn undo_all(&mut self, ops: Vec<Op>) {
        if let Some(group) = self.groups.last_mut() {
            group.splice(0..0, ops);
        }
    }

    pub fn created(&mut self, frame: &str) {
        self.created.insert(frame.to_owned());
    }

    /// The frame changed in a way that moves its revision.
    pub fn touch(&mut self, frame: &str, direct: bool) {
        let entry = self.frames.entry(frame.to_owned()).or_default();
        entry.touched = true;
        entry.direct |= direct;
    }

    pub fn size_changed(&mut self, frame: &str) {
        self.frames
            .entry(frame.to_owned())
            .or_default()
            .size_changed = true;
    }

    pub fn approval_set(&mut self, frame: &str) {
        self.frames
            .entry(frame.to_owned())
            .or_default()
            .approval_set = true;
    }

    /// Records frame field changes, joining the batch's `frame.meta` record for the frame.
    pub fn meta(&mut self, frame: &str, page: &str, fields: &[&str]) {
        if fields.is_empty() {
            return;
        }
        if let Some(&index) = self.meta.get(frame)
            && let Some(Some(change)) = self.changes.get_mut(index)
        {
            let old = change.fields.take().unwrap_or_default();
            let fields = FRAME_FIELDS
                .iter()
                .filter(|f| fields.contains(f) || old.iter().any(|o| o == *f))
                .map(|f| (*f).to_owned())
                .collect();
            change.fields = Some(fields);
            change.page = Some(page.to_owned());
            return;
        }
        let fields = FRAME_FIELDS
            .iter()
            .filter(|f| fields.contains(f))
            .map(|f| (*f).to_owned())
            .collect();
        self.meta.insert(frame.to_owned(), self.changes.len());
        let change = self
            .change(ChangeKind::FrameMeta)
            .page(page)
            .frame(frame)
            .fields(fields);
        self.record(change);
    }

    /// Counts HTML this batch writes against CANVAS-EL-035's limits.
    pub fn written(&mut self, html: &str) -> Result<()> {
        if html.len() > MAX_SOURCE_BYTES {
            return Err(Error::too_large(format!(
                "the HTML given to one operation is at most {MAX_SOURCE_BYTES} bytes"
            )));
        }
        self.written += html.len();
        if self.written > MAX_BATCH_HTML {
            return Err(Error::too_large(format!(
                "one batch writes at most {MAX_BATCH_HTML} bytes of HTML: make the change in \
                 smaller steps"
            )));
        }
        Ok(())
    }

    /// Changes a frame's document. `cause` names a consequential rewrite or a stream chunk;
    /// `direct` edits set `updatedBy` and drop an approval.
    pub fn edit_doc<R>(
        &mut self,
        frame: &str,
        cause: Option<Cause>,
        direct: bool,
        edit: impl FnOnce(&mut FrameDoc) -> Result<R>,
    ) -> Result<R> {
        let current = self
            .s
            .frame(frame)
            .ok_or_else(|| Error::not_found("frame", frame))?;
        let created = self.created.contains(frame);
        let slot_needed = !created && self.frames.get(frame).is_none_or(|f| f.html.is_none());
        if slot_needed {
            let slot = HtmlSlot {
                index: self.changes.len(),
                before: current.doc.source().to_owned(),
                before_ids: current.doc.ids().to_vec(),
                cause: None,
                direct: false,
            };
            self.changes.push(None);
            self.frames.entry(frame.to_owned()).or_default().html = Some(slot);
        }
        let entry = self.frames.entry(frame.to_owned()).or_default();
        entry.touched = true;
        entry.direct |= direct;
        if let Some(slot) = entry.html.as_mut() {
            slot.direct |= direct;
            // spec: a deferred rewrite's cause says more than the stream chunk that came with it.
            if let Some(cause) = cause
                && (slot.cause.is_none() || slot.cause == Some(Cause::Stream))
            {
                slot.cause = Some(cause);
            }
        }
        let frame_mut = self.s.frame_mut(frame).expect("the frame was found above");
        let result = edit(&mut frame_mut.doc)?;
        if frame_mut.doc.source().len() > MAX_SOURCE_BYTES {
            return Err(Error::too_large(format!(
                "a frame's source is at most {MAX_SOURCE_BYTES} bytes"
            )));
        }
        Ok(result)
    }

    /// A consequential rewrite of a frame (CANVAS-AGENT-001): applied now, or recorded on the
    /// frame's open stream and applied when it ends (CANVAS-AGENT-020). Locks do not stop it.
    #[cfg_attr(
        not(test),
        allow(dead_code, reason = "the tokens, components and links modules call it")
    )]
    pub fn rewrite(&mut self, frame: &str, rewrite: Rewrite) -> Result<()> {
        if let Some(stream) = self.s.streams.get_mut(frame) {
            stream.pending.push(rewrite);
            return Ok(());
        }
        self.edit_doc(frame, Some(rewrite.cause), false, |doc| {
            (rewrite.run)(doc);
            Ok(())
        })
    }

    pub fn push_stream_reverse(&mut self, op: Op) {
        self.stream_reverse.push(op);
    }

    /// Before an operation writes a frame's source directly: a stream open on it is the
    /// owner's to write; a person's write or a whole-document write ends it first; any other
    /// agent is refused (CANVAS-AGENT-018).
    pub fn claim_source(&mut self, frame: &str, whole: bool) -> Result<()> {
        let Some(stream) = self.s.streams.get(frame) else {
            return Ok(());
        };
        // spec: a whole-document write ends the stream first, the owner's own included.
        if whole || self.cx.author.kind == AuthorKind::Person {
            return self.close_stream(frame);
        }
        if stream.owner.same(&self.cx.author) {
            return Ok(());
        }
        Err(Error::conflict(format!(
            "{} is streaming this frame",
            stream.owner.name
        )))
    }

    /// Saves a frame's current state as a version (CANVAS-MODEL-018). Returns whether one was
    /// saved or labelled.
    pub fn save_version(
        &mut self,
        frame_id: &str,
        reason: VersionReason,
        label: Option<String>,
    ) -> bool {
        let cx = self.cx;
        let Some(frame) = self.s.frame_mut(frame_id) else {
            return false;
        };
        if frame.doc.source().is_empty() {
            return false;
        }
        let page = frame.page.clone();
        if let Some(newest) = frame.versions.last_mut()
            && newest.html == frame.doc.source()
            && newest.width == frame.width
            && newest.height == frame.height
        {
            // spec: labelling the newest version is recorded as `version.saved` of it.
            if let Some(label) = label {
                let newest = std::sync::Arc::make_mut(newest);
                if newest.label.as_deref() == Some(label.as_str()) {
                    return false;
                }
                newest.label = Some(label);
                let id = newest.id.clone();
                let change = self
                    .change(ChangeKind::VersionSaved)
                    .page(&page)
                    .frame(frame_id)
                    .id(&id);
                self.record(change);
                return true;
            }
            return false;
        }
        let id = format!("v{}", frame.next_version);
        frame.next_version += 1;
        frame
            .versions
            .push(std::sync::Arc::new(crate::model::Version {
                id: id.clone(),
                saved_at: cx.at,
                saved_by: cx.author.clone(),
                reason,
                label,
                width: frame.width,
                height: frame.height,
                html: frame.doc.source().to_owned(),
                element_ids: frame.doc.runs(),
            }));
        let mut dropped = Vec::new();
        loop {
            let total: usize = frame.versions.iter().map(|v| v.html.len()).sum();
            if frame.versions.len() > 1
                && (frame.versions.len() > crate::model::MAX_VERSIONS
                    || total > crate::model::MAX_VERSION_BYTES)
            {
                dropped.push(frame.versions.remove(0).id.clone());
            } else {
                break;
            }
        }
        let change = self
            .change(ChangeKind::VersionSaved)
            .page(&page)
            .frame(frame_id)
            .id(&id);
        self.record(change);
        for old in dropped {
            let change = self
                .change(ChangeKind::VersionDropped)
                .page(&page)
                .frame(frame_id)
                .id(&old);
            self.record(change);
        }
        true
    }

    /// Starts the reverse of the next step of the batch.
    pub fn begin_step(&mut self) {
        self.groups.push(Vec::new());
    }

    /// Runs one operation.
    pub fn run(&mut self, op: Op) -> Result<()> {
        self.begin_step();
        match op {
            Op::Canvas(op) => self.canvas_op(op),
            Op::Html(op) => self.html_op(&op),
            Op::Tokens(op) => self.tokens_op(&op),
            Op::Components(op) => self.components_op(&op),
            // spec: interaction operations write attributes on elements, which needs the element
            // tree; until it is merged they are refused with invalid_value.
            Op::Prototypes(op) => Err(Error::invalid(format!(
                "{} needs the element tree, which is not in this build yet",
                Op::Prototypes(op).kind()
            ))),
        }
    }

    fn canvas_op(&mut self, op: CanvasOp) -> Result<()> {
        use CanvasOp as C;
        match op {
            C::AddPage { id, name, index } => self.add_page(&id, name, index),
            C::RenamePage { page, name } => self.rename_page(&page, &name),
            C::MovePage { page, to } => self.move_page(&page, to),
            C::DeletePage { page } => self.delete_page(&page),
            C::DuplicatePage {
                page,
                id,
                frames,
                guides,
                name,
            } => self.duplicate_page(&page, &id, &frames, &guides, name),
            C::SetPageBackground { page, color } => {
                self.set_page_background(&page, color.as_deref())
            }
            C::SetFlowStart { page, frame } => self.flow_start_op(&page, frame),
            op @ C::AddFrame { .. } => self.add_frame(op),
            op @ C::UpdateFrame { .. } => self.update_frame(op),
            C::DeleteFrame { frame } => self.delete_frame(&frame),
            C::RestoreFrame { frame, index } => self.restore_frame(*frame, index),
            C::DuplicateFrames { frames } => self.duplicate_frames(&frames),
            C::RestackFrames { frames, r#move } => self.restack_frames(&frames, Some(r#move), 0),
            C::PlaceFrames { frames, index } => self.restack_frames(&frames, None, index),
            C::MoveFramesToPage { frames, page, x, y } => {
                self.move_frames_to_page(&frames, &page, x, y)
            }
            C::AddGuide {
                id,
                page,
                axis,
                at,
                index,
            } => self.add_guide(&id, &page, axis, at, index),
            C::MoveGuide { guide, at } => self.move_guide(&guide, at),
            C::RemoveGuide { guide } => self.remove_guide(&guide),
            C::AddAsset {
                id,
                name,
                mime,
                bytes,
                font,
                index,
            } => self.add_asset(&id, &name, &mime, &bytes, font, index),
            C::RenameAsset { asset, name } => self.rename_asset(&asset, &name),
            C::RemoveAsset { asset } => self.remove_asset(&asset),
            C::SaveVersion { frame, label } => self.save_version_op(&frame, label),
            C::RestoreVersion { frame, version } => self.restore_version(&frame, &version),
            C::BeginStream { frame, chunk } => self.begin_stream(&frame, chunk.as_deref()),
            C::AppendStream { frame, chunk } => self.append_stream(&frame, &chunk),
            C::EndStream {
                frame,
                chunk,
                if_last_at,
            } => self.end_stream(&frame, chunk.as_deref(), if_last_at),
            C::SetApproval {
                frame,
                status,
                revision,
                on_behalf_of,
            } => self.set_approval(&frame, status, revision, on_behalf_of),
            C::RestoreApproval { frame, approval } => self.restore_approval(&frame, approval),
            C::AddComment { id, anchor, text } => self.add_comment(&id, anchor, &text),
            C::ReplyComment { comment, id, text } => self.reply_comment(&comment, &id, &text),
            C::EditComment { comment, text } => self.edit_comment(&comment, &text),
            C::DeleteComment { comment } => self.delete_comment(&comment),
            C::ResolveThread { comment, resolved } => self.resolve_thread(&comment, resolved),
            C::MoveComment { comment, anchor } => self.move_comment(&comment, anchor),
            C::RestoreComments { threads, indexes } => {
                self.restore_comments(threads, indexes.as_deref())
            }
            C::LinkElement { .. } | C::BreakLink { .. } => Err(Error::invalid(
                "linking elements needs the element tree, which this build does not have yet",
            )),
            C::SetLink { link, reference } => self.set_link(&link, reference),
            C::RefreshLink {
                link,
                cached,
                checked,
                error,
                shown,
            } => self.refresh_link(&link, cached, checked, error, shown),
            C::RestoreLink { link, state, index } => self.restore_link(&link, state, index),
            C::AddAnchor {
                id,
                frame,
                element,
                name,
            } => self.add_anchor(&id, &frame, &element, name),
            C::RenameAnchor { anchor, name } => self.rename_anchor(&anchor, &name),
            C::RemoveAnchor { anchor } => self.remove_anchor(&anchor),
            C::RestoreAnchor { anchor, index } => self.restore_anchor(anchor, index),
            C::RestoreSource {
                frame,
                html,
                element_ids,
                cause,
            } => self.restore_source(&frame, &html, &element_ids, cause),
        }
    }

    /// SEAM: the elements module's operations. Until it is merged, only `setDocument` runs,
    /// on the seam's `FrameDoc`.
    fn html_op(&mut self, op: &Pending) -> Result<()> {
        if op.kind() != "setDocument" {
            return Err(Error::invalid(format!(
                "{} is not available in this build yet",
                op.kind()
            )));
        }
        let frame = op
            .str_field("frame")
            .ok_or_else(|| Error::invalid("setDocument names a frame"))?
            .to_owned();
        let html = op
            .str_field("html")
            .ok_or_else(|| Error::invalid("setDocument gives html"))?
            .to_owned();
        let ids: Option<Vec<String>> = match op.0.get("ids") {
            None | Some(serde_json::Value::Null) => None,
            Some(ids) => Some(
                serde_json::from_value(ids.clone())
                    .map_err(|_| Error::invalid("ids are element ids"))?,
            ),
        };
        self.set_document(&frame, html, ids.as_deref())
    }

    /// A whole-document write (CANVAS-EL-031): a version of the replaced state first
    /// (CANVAS-MODEL-018), escaped HTML repaired (CANVAS-AGENT-023), inline data refused
    /// (CANVAS-AGENT-021).
    pub fn set_document(
        &mut self,
        frame: &str,
        html: String,
        ids: Option<&[String]>,
    ) -> Result<()> {
        let current = self
            .s
            .frame(frame)
            .ok_or_else(|| Error::not_found("frame", frame))?;
        if current.locked {
            return Err(Error::locked(frame));
        }
        self.written(&html)?;
        let html = if ids.is_none()
            && let Some(repaired) = doc::repair_escaped(&html)
        {
            self.issue(Issue {
                frame: Some(frame.to_owned()),
                ..Issue::new(
                    "escaped_html_repaired",
                    "the HTML was escaped; it was decoded",
                )
            });
            repaired
        } else {
            html
        };
        let current = self.s.frame(frame).expect("found above");
        doc::check_inline_data(&html, current.doc.source())?;
        self.claim_source(frame, true)?;
        let current = self.s.frame(frame).expect("found above");
        let unchanged = html == current.doc.source()
            && ids.is_none_or(|ids| {
                ids.iter().map(String::as_str).eq(current
                    .doc
                    .ids()
                    .iter()
                    .map(|&n| element_id(n))
                    .collect::<Vec<_>>()
                    .iter()
                    .map(String::as_str))
            });
        if unchanged {
            return Ok(());
        }
        let old_html = current.doc.source().to_owned();
        let old_ids: Vec<String> = current.doc.ids().iter().map(|&n| element_id(n)).collect();
        self.save_version(frame, VersionReason::Replace, None);
        self.edit_doc(frame, None, true, |doc| doc.set_document(&html, ids))?;
        self.undo(Op::set_document(frame, &old_html, Some(old_ids)));
        Ok(())
    }

    /// Ends the batch: `frame.html` records, approval drops, revisions and authors.
    pub fn finish(mut self) -> (State, Applied) {
        let cx = self.cx;
        // The frames a write of this batch gave HTML: those it made, and those whose source it
        // changed directly, other than by a stream chunk.
        let written: Vec<String> = self
            .frames
            .iter()
            .filter(|(_, f)| {
                f.html
                    .as_ref()
                    .is_some_and(|h| h.direct && h.cause != Some(Cause::Stream))
            })
            .map(|(id, _)| id.clone())
            .chain(self.created.iter().cloned())
            .collect();
        self.unknown_token_issues(&written);
        let frames = std::mem::take(&mut self.frames);
        let mut approvals = Vec::new();
        for (id, info) in &frames {
            let Some(frame) = self.s.frame(id) else {
                continue;
            };
            let mut source_changed = false;
            if let Some(slot) = &info.html
                && frame.doc.source() != slot.before
            {
                source_changed = slot.direct;
                let change = Change {
                    elements: Some(doc::element_changes(&slot.before_ids, frame.doc.ids())),
                    size: Some(EditSize::of(&slot.before, frame.doc.source())),
                    cause: slot.cause,
                    ..Change::new(ChangeKind::FrameHtml, cx)
                        .page(&frame.page)
                        .frame(id)
                };
                self.changes[slot.index] = Some(change);
            }
            if (source_changed || info.size_changed)
                && !info.approval_set
                && let Some(approval) = &frame.approval
                && approval.status == ApprovalStatus::ReadyForDev
            {
                approvals.push((id.clone(), approval.clone()));
            }
        }
        for (id, approval) in approvals {
            let frame = self.s.frame_mut(&id).expect("checked above");
            let mut dropped = approval.clone();
            dropped.status = ApprovalStatus::NeedsReview;
            frame.approval = Some(dropped);
            let page = frame.page.clone();
            self.trailing.push(Op::Canvas(CanvasOp::RestoreApproval {
                frame: id.clone(),
                approval: Some(approval),
            }));
            let change = self
                .change(ChangeKind::FrameApproval)
                .page(&page)
                .frame(&id);
            self.record(change);
        }
        for (id, info) in &frames {
            let created = self.created.contains(id);
            let changed = info.touched
                || info
                    .html
                    .as_ref()
                    .is_some_and(|slot| self.changes[slot.index].is_some());
            if let Some(frame) = self.s.frame_mut(id)
                && !created
            {
                if changed {
                    frame.revision += 1;
                }
                if info.direct && changed {
                    frame.updated_at = cx.at;
                    frame.updated_by = cx.author.clone();
                }
            }
        }
        let mut changes: Vec<Change> = self.changes.into_iter().flatten().collect();
        for change in &mut changes {
            if change.kind.is_frame_kind()
                && let Some(frame) = change.frame.as_deref().and_then(|f| self.s.frame(f))
            {
                change.revision = Some(frame.revision);
            }
        }
        if !changes.is_empty() {
            self.s.revision += 1;
        }
        let mut reverse: Vec<Op> = self.groups.into_iter().rev().flatten().collect();
        reverse.extend(self.trailing);
        let applied = Applied {
            reverse,
            changes,
            issues: self.issues,
            stream_reverse: (!self.stream_reverse.is_empty()).then_some(self.stream_reverse),
        };
        (self.s, applied)
    }
}
