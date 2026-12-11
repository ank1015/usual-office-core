//! One batch (README, CANVAS-AGENT-001 to -005): the operations run in order on a copy of the
//! canvas; when every one succeeds the batch's change records, revisions, authors, approval drops
//! and reverse are worked out and the copy becomes the canvas. A refusal drops the copy.

use std::collections::{BTreeMap, BTreeSet};
use std::sync::Arc;

use crate::change::{Applied, Cause, Change, ChangeKind, HtmlIdRename, Issue};
use crate::context::{AuthorKind, Context};
use crate::doc::{FrameDoc, Meter};
use crate::error::{Error, Result};
use crate::html::{self, ElementOp, Env, FormContext, HtmlError};
use crate::model::{ApprovalStatus, MAX_SOURCE_BYTES, Rewrite, State, VersionReason};
use crate::op::{CanvasOp, Op};
use crate::util::check_id;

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
    /// What the frame's render form composed before the batch, held for the inline-data rule
    /// (CANVAS-AGENT-021).
    held: Option<Arc<Vec<String>>>,
    /// The element ids this batch created in the frame, in order: what `{ new: n }` names.
    new_ids: Vec<String>,
}

/// A frame's document before the batch's first write to it.
#[derive(Debug)]
enum Before {
    Doc(Arc<html::FrameDoc>),
    /// A stream chunk came first: the source was this many UTF-16 units long, and the batch
    /// only appended to it.
    Appended(usize),
}

#[derive(Debug)]
struct HtmlSlot {
    index: usize,
    before: Before,
    cause: Option<Cause>,
    direct: bool,
    renamed: Vec<HtmlIdRename>,
    /// Cached `element_changes` when the frame was edited exactly once in this batch.
    single_changes: Option<html::ElementChanges>,
    /// Cached `EditSize` when the frame was edited exactly once via a fast splice.
    single_edit_size: Option<html::EditSize>,
}

/// An edit made on a copy of a frame's document, not yet put in the frame.
#[derive(Debug)]
pub(crate) struct Edited {
    pub before: Arc<html::FrameDoc>,
    pub doc: html::FrameDoc,
    pub applied: html::Applied,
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
    /// Each frame whose metadata changed, as the batch found it, for what changed net.
    start: BTreeMap<String, Arc<crate::model::Frame>>,
    /// Each operation's reverse, in the order to apply it.
    groups: Vec<Vec<Op>>,
    /// Reverses that run after all others (approvals put back).
    trailing: Vec<Op>,
    pub issues: Vec<Issue>,
    stream_reverse: Vec<Op>,
    written: usize,
    /// The HTML the batch's operations wrote, by frame (CANVAS-AGENT-024).
    pub written_html: Vec<(String, String)>,
    /// The batch's parse and write budget (CANVAS-EL-035).
    pub meter: Meter,
    /// A main is being written into a new frame from its definition: the frame's mains are
    /// not reconciled (CANVAS-COMP-002).
    pub(crate) writing_main: bool,
    /// Components an element write folded, whose instances in other frames follow once the
    /// write is in (CANVAS-COMP-015).
    pub(crate) follow_written: Vec<String>,
    /// Where the element ids of the change the batch is part of stand, by frame (CHANGE-ID-001).
    fresh: BTreeMap<String, html::ChangeIds>,
}

/// What a guarded restore (`restoreRegion`, `restoreAttributes`) writes back, for the
/// inline-data rule (CANVAS-AGENT-021); `None` for any other operation.
pub(crate) fn restored_texts(op: &ElementOp) -> Option<Vec<&str>> {
    match op {
        ElementOp::RestoreRegion { edit, .. } => Some(vec![edit.text.as_str()]),
        ElementOp::RestoreAttributes { elements, .. } => {
            Some(elements.iter().map(|e| e.tag.as_str()).collect())
        }
        _ => None,
    }
}

/// The one edit that makes `to` from `from`: what lies between their common ends.
pub(crate) fn source_edit(from: &str, to: &str) -> html::SourceEdit {
    let (prefix, suffix) = crate::html::common_ends(from, to);
    html::SourceEdit {
        offset: prefix,
        length: from.len() - prefix - suffix,
        text: to[prefix..to.len() - suffix].to_owned(),
    }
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

/// Whether two states of a frame have the same fields of a `frame.meta` record, and approval.
fn same_meta(a: &crate::model::Frame, b: &crate::model::Frame) -> bool {
    a.name == b.name
        && a.page == b.page
        && a.x.to_bits() == b.x.to_bits()
        && a.y.to_bits() == b.y.to_bits()
        && a.width.to_bits() == b.width.to_bits()
        && a.height.to_bits() == b.height.to_bits()
        && a.rotation.to_bits() == b.rotation.to_bits()
        && a.hidden == b.hidden
        && a.locked == b.locked
        && a.standalone == b.standalone
        && a.approval == b.approval
}

impl<'c> Tx<'c> {
    pub fn new(s: State, cx: &'c Context) -> Self {
        Self {
            cx,
            changes: Vec::new(),
            frames: BTreeMap::new(),
            created: BTreeSet::new(),
            meta: BTreeMap::new(),
            start: BTreeMap::new(),
            groups: Vec::new(),
            trailing: Vec::new(),
            issues: Vec::new(),
            stream_reverse: Vec::new(),
            written: 0,
            written_html: Vec::new(),
            meter: Meter::new(&s.parsed),
            writing_main: false,
            follow_written: Vec::new(),
            fresh: BTreeMap::new(),
            s,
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

    /// The ids this batch's operations created in a frame, for `{ new: n }` references.
    pub fn created_ids(&self, frame: &str) -> Vec<String> {
        self.frames
            .get(frame)
            .map(|f| f.new_ids.clone())
            .unwrap_or_default()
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

    /// Captures a frame's pre-batch state before its metadata is mutated (once per frame).
    pub fn capture_start(&mut self, frame: &str) {
        if !self.start.contains_key(frame)
            && let Some(f) = self.s.frames.get(frame)
        {
            self.start.insert(frame.to_owned(), Arc::clone(f));
        }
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
    /// [`Tx::written`] for HTML an operation writes into a frame, kept for the batch's
    /// diagnostics.
    pub fn written_in(&mut self, frame: &str, html: &str) -> Result<()> {
        self.written(html)?;
        if !html.is_empty() {
            self.written_html.push((frame.to_owned(), html.to_owned()));
        }
        Ok(())
    }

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

    /// A frame's parsed document, parsing it now if needed.
    pub fn parsed(&mut self, frame: &str) -> Result<&html::FrameDoc> {
        let f = self
            .s
            .frames
            .get(frame)
            .ok_or_else(|| Error::not_found("frame", frame))?;
        f.doc.get(&mut self.meter.budget)
    }

    /// The text the frame held before the batch besides its source: its render form's composed
    /// blocks (CANVAS-AGENT-021).
    fn held(&mut self, frame: &str) -> Arc<Vec<String>> {
        if self.created.contains(frame) {
            return Arc::default();
        }
        if let Some(held) = self.frames.get(frame).and_then(|f| f.held.clone()) {
            return held;
        }
        // An earlier edit of the batch changed the frame: what it held is read from the document
        // it had before the batch.
        let before = self
            .frames
            .get(frame)
            .and_then(|f| match f.html.as_ref()?.before {
                Before::Doc(ref doc) => Some(Arc::clone(doc)),
                Before::Appended(_) => None,
            });
        let held = Arc::new(match before {
            Some(doc) => self.s.composed_of(doc.source()).held(),
            None => self.s.composed(frame).held(),
        });
        self.frames.entry(frame.to_owned()).or_default().held = Some(Arc::clone(&held));
        held
    }

    /// Runs an edit on a copy of a frame's document. `cause` names a consequential rewrite
    /// (locks do not stop it) or a stream chunk. `None` when it changed nothing; its issues
    /// are kept either way.
    pub fn try_edit(
        &mut self,
        frame: &str,
        cause: Option<Cause>,
        forms: Option<&FormContext>,
        edit: impl FnOnce(&mut html::FrameDoc, &mut Env) -> Result<html::Applied, HtmlError>,
    ) -> Result<Option<Edited>> {
        self.try_edit_with_before(frame, cause, forms, |_, doc, env| edit(doc, env))
    }

    /// As [`Tx::try_edit`], also passing the shared pre-edit `Arc<html::FrameDoc>` so callers
    /// like `ComponentTree` avoid cloning it a second time.
    pub fn try_edit_with_before(
        &mut self,
        frame: &str,
        cause: Option<Cause>,
        forms: Option<&FormContext>,
        edit: impl FnOnce(
            &Arc<html::FrameDoc>,
            &mut html::FrameDoc,
            &mut Env,
        ) -> Result<html::Applied, HtmlError>,
    ) -> Result<Option<Edited>> {
        // Compute pre-batch composed blocks eagerly only when this frame was already edited
        // earlier in the same batch (so `self.s` may no longer match pre-batch); on the first
        // edit to a frame, pass a lazy closure that runs only if inline data is actually touched.
        let eager_held = if self.created.contains(frame) {
            Some(Arc::default())
        } else if let Some(h) = self.frames.get(frame).and_then(|f| f.held.clone()) {
            Some(h)
        } else if self.frames.get(frame).is_some_and(|f| f.html.is_some()) {
            Some(self.held(frame))
        } else {
            None
        };
        let current = self
            .s
            .frames
            .get(frame)
            .ok_or_else(|| Error::not_found("frame", frame))?;
        let locked = current.locked;
        let before = current.doc.shared(&mut self.meter.budget)?;
        let mut doc = (*before).clone();
        let created = self
            .frames
            .get(frame)
            .map(|f| f.new_ids.clone())
            .unwrap_or_default();
        let held: Vec<&str> = eager_held
            .as_ref()
            .map(|h| h.iter().map(String::as_str).collect())
            .unwrap_or_default();
        let lazy_held = || self.s.composed(frame).held();
        let retired = self
            .s
            .retired
            .frames
            .get(frame)
            .cloned()
            .unwrap_or_default();
        let retired: Vec<&str> = retired.iter().map(String::as_str).collect();
        let mut fresh = self.cx.change.as_deref().map(|change| {
            self.fresh
                .get(frame)
                .copied()
                .unwrap_or_else(|| html::ChangeIds::new(change, frame))
        });
        let mut env = Env {
            budget: &mut self.meter.budget,
            created: &created,
            frame_locked: locked,
            consequential: cause.is_some_and(|c| c != Cause::Stream),
            held: &held,
            held_extra: eager_held
                .is_none()
                .then_some(&lazy_held as &dyn Fn() -> Vec<String>),
            retired: &retired,
            forms,
            fresh: fresh.as_mut(),
        };
        let applied = edit(&before, &mut doc, &mut env);
        // The ids a refused edit passed stay passed: every copy refuses it alike.
        if let Some(fresh) = fresh {
            self.fresh.insert(frame.to_owned(), fresh);
        }
        let applied = applied?;
        for issue in &applied.issues {
            self.issues.push(Issue {
                frame: Some(issue.frame.clone().unwrap_or_else(|| frame.to_owned())),
                ..issue.clone()
            });
        }
        if !applied.changed {
            return Ok(None);
        }
        Ok(Some(Edited {
            before,
            doc,
            applied,
        }))
    }

    /// Puts an edit made by [`Tx::try_edit`] in its frame: the batch's `frame.html` record for
    /// it, its reverse, and the ids it created. `direct` edits set `updatedBy` and drop an
    /// approval.
    pub fn commit_edit(
        &mut self,
        frame: &str,
        cause: Option<Cause>,
        direct: bool,
        edited: Edited,
    ) -> html::Applied {
        let created = self.created.contains(frame);
        let entry = self.frames.entry(frame.to_owned()).or_default();
        if !created && entry.html.is_none() {
            entry.html = Some(HtmlSlot {
                index: self.changes.len(),
                before: Before::Doc(Arc::clone(&edited.before)),
                cause: None,
                direct: false,
                renamed: Vec::new(),
                single_changes: Some(edited.applied.changes.clone()),
                single_edit_size: edited.applied.edit_size,
            });
            self.changes.push(None);
        } else if let Some(slot) = entry.html.as_mut() {
            // Multiple edits to the same frame in one batch: compute net changes in finish().
            slot.single_changes = None;
            slot.single_edit_size = None;
        }
        let entry = self.frames.get_mut(frame).expect("made above");
        entry.touched = true;
        entry.direct |= direct;
        entry.new_ids.extend(edited.applied.created.iter().cloned());
        if let Some(slot) = entry.html.as_mut() {
            slot.direct |= direct;
            slot.renamed
                .extend(edited.applied.changes.renamed_html_ids.iter().cloned());
            // spec: a deferred rewrite's cause says more than the stream chunk that came with it.
            if let Some(cause) = cause
                && (slot.cause.is_none() || slot.cause == Some(Cause::Stream))
            {
                slot.cause = Some(cause);
            }
        }
        let consequential = cause.is_some_and(|c| c != Cause::Stream && c != Cause::Restore);
        let reverse = if cause == Some(Cause::Restore) {
            // CANVAS-MODEL-019: a version restore's reverse is `setDocument` with the old
            // source and ids.
            let ids: Vec<String> = crate::doc::from_runs(&edited.before.element_id_runs())
                .into_iter()
                .map(crate::doc::element_id)
                .collect();
            // Guarded: refused unless the frame is still as the restore left it.
            vec![
                Op::from(html::state_guard(frame, &edited.doc)),
                Op::set_document(frame, edited.before.source(), Some(ids)),
            ]
        } else if consequential {
            let restore = if edited.applied.reverse.len() == 1
                && matches!(
                    edited.applied.reverse[0],
                    html::ElementOp::RestoreRegion { .. }
                        | html::ElementOp::RestoreAttributes { .. }
                ) {
                let mut op = edited.applied.reverse[0].clone();
                match &mut op {
                    html::ElementOp::RestoreRegion { frame: f, .. }
                    | html::ElementOp::RestoreAttributes { frame: f, .. }
                        if f.is_empty() =>
                    {
                        frame.clone_into(f);
                    }
                    _ => {}
                }
                if op.frame() == frame {
                    op
                } else {
                    html::reverse_of(frame, &edited.before, &edited.doc)
                }
            } else {
                html::reverse_of(frame, &edited.before, &edited.doc)
            };
            vec![Op::from(CanvasOp::RestoreSource {
                frame: frame.to_owned(),
                restore: Box::new(restore),
                cause: cause.expect("consequential"),
            })]
        } else {
            edited
                .applied
                .reverse
                .iter()
                .cloned()
                .map(Op::from)
                .collect()
        };
        let streaming = self.s.streams.get(frame).map(|s| s.ids);
        let f = self.s.frame_mut(frame).expect("edited above");
        f.doc = if let Some(key) = streaming {
            FrameDoc::streaming(edited.doc, key)
        } else {
            FrameDoc::parsed(edited.doc)
        };
        if streaming.is_some() {
            let len16 = f.doc.source().encode_utf16().count();
            if let Some(stream) = self.s.streams.get_mut(frame) {
                stream.len16 = len16;
            }
        }
        self.undo_all(reverse);
        edited.applied
    }

    /// A stream chunk appended to a frame (CANVAS-AGENT-016): the batch's `frame.html` record for
    /// it without parsing, and its reverse, which takes the chunk off again.
    pub fn appended(&mut self, frame: &str, before_len: usize, before_len16: usize) {
        let created = self.created.contains(frame);
        let entry = self.frames.entry(frame.to_owned()).or_default();
        if !created && entry.html.is_none() {
            entry.html = Some(HtmlSlot {
                index: self.changes.len(),
                before: Before::Appended(before_len16),
                cause: Some(Cause::Stream),
                direct: true,
                renamed: Vec::new(),
                single_changes: None,
                single_edit_size: None,
            });
            self.changes.push(None);
        } else if let Some(slot) = entry.html.as_mut() {
            slot.single_changes = None;
            slot.single_edit_size = None;
        }
        let entry = self.frames.get_mut(frame).expect("made above");
        entry.touched = true;
        entry.direct = true;
        if let Some(slot) = entry.html.as_mut() {
            slot.direct = true;
        }
        let chunk = self
            .s
            .frame(frame)
            .and_then(|f| f.doc.source().get(before_len..))
            .unwrap_or("")
            .to_owned();
        self.undo(CanvasOp::TruncateSource {
            frame: frame.to_owned(),
            chunk,
        });
    }

    /// Changes a frame's document: [`Tx::try_edit`], then [`Tx::commit_edit`] when it changed.
    pub fn edit_doc(
        &mut self,
        frame: &str,
        cause: Option<Cause>,
        direct: bool,
        forms: Option<&FormContext>,
        edit: impl FnOnce(&mut html::FrameDoc, &mut Env) -> Result<html::Applied, HtmlError>,
    ) -> Result<Option<html::Applied>> {
        Ok(self
            .try_edit(frame, cause, forms, edit)?
            .map(|edited| self.commit_edit(frame, cause, direct, edited)))
    }

    /// A consequential rewrite of a frame (CANVAS-AGENT-001): applied now, or recorded on the
    /// frame's open stream and applied when it ends (CANVAS-AGENT-020). Locks do not stop it.
    pub fn rewrite(&mut self, frame: &str, rewrite: Rewrite) -> Result<()> {
        if let Some(stream) = self.s.streams.get_mut(frame) {
            stream.pending.push(rewrite);
            return Ok(());
        }
        self.edit_doc(frame, Some(rewrite.cause), false, None, |doc, env| {
            (rewrite.run)(doc, env)
        })?;
        Ok(())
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
            Op::Canvas(op) => self.canvas_op(*op),
            Op::Html(op) => self.html_op(&op),
            Op::Tokens(op) => self.tokens_op(&op),
            Op::Components(op) => self.components_op(&op),
            Op::Prototypes(op) => match *op {
                crate::prototypes::ProtoOp::SetFlowStart { page, frame } => {
                    self.flow_start_op(&page, frame)
                }
                op => self.interaction_op(&op),
            },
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
            C::EditComment {
                comment,
                text,
                expect,
            } => self.edit_comment(&comment, &text, expect.as_deref()),
            C::DeleteComment { comment } => self.delete_comment(&comment),
            C::ResolveThread { comment, resolved } => self.resolve_thread(&comment, resolved),
            C::MoveComment {
                comment,
                anchor,
                expect,
            } => self.move_comment(&comment, anchor, expect.as_ref()),
            C::PutMessage {
                comment,
                index,
                message,
            } => self.put_message(&comment, index, message),
            C::RestoreResolution {
                comment,
                resolved,
                resolved_by,
                resolved_at,
            } => self.restore_resolution(&comment, resolved, resolved_by, resolved_at),
            C::RestoreComments { threads, indexes } => {
                self.restore_comments(threads, indexes.as_deref())
            }
            C::LinkElement {
                frame,
                element,
                link,
                reference,
            } => self.link_element(&frame, &element, &link, reference),
            C::BreakLink { frame, element } => self.break_link(&frame, &element),
            C::SetLink { link, reference } => self.set_link(&link, reference),
            C::RefreshLink {
                link,
                cached,
                checked,
                error,
                shown,
                bytes,
            } => self.refresh_link(&link, cached, checked, error, shown, bytes.as_ref()),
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
                restore,
                cause,
            } => self.restore_source(&frame, *restore, cause),
            C::RenameInFrame { frame, rename } => self.rename_back_in_frame(&frame, &rename),
            C::TruncateSource { frame, chunk } => self.truncate_source(&frame, &chunk),
            C::SetStorybookSource {
                id,
                folder,
                imported_at,
                components,
                tokens,
            } => self.set_storybook_source(&id, &folder, imported_at, &components, &tokens),
            C::RestoreStorybookSource { id, source, index } => {
                self.restore_storybook_source(&id, source, index)
            }
        }
    }

    // CANVAS-IO-018: the Storybook record.
    fn set_storybook_source(
        &mut self,
        id: &str,
        folder: &str,
        imported_at: f64,
        components: &[crate::op::StorybookComponent],
        tokens: &[String],
    ) -> Result<()> {
        check_id(id)?;
        let at = self.storybook_index(id);
        if at.is_none() && self.s.id_in_use(id) {
            return Err(Error::duplicate_id(id));
        }
        check_storybook_fields(folder, imported_at, components, tokens)?;
        for c in components {
            if self.s.components.get(&c.component).is_none() {
                return Err(Error::not_found("component", &c.component));
            }
        }
        for t in tokens {
            if self.s.tokens.token(t).is_none() {
                return Err(Error::not_found("token", t));
            }
        }
        let record = serde_json::json!({
            "id": id,
            "folder": folder,
            "importedAt": imported_at,
            "components": components,
            "tokens": tokens,
        });
        self.put_storybook_source(id, Some(record), at.unwrap_or(self.s.storybook.len()));
        Ok(())
    }

    fn restore_storybook_source(
        &mut self,
        id: &str,
        source: Option<serde_json::Value>,
        index: usize,
    ) -> Result<()> {
        if let Some(record) = &source {
            // A source put back is one `setStorybookSource` could have written.
            let read: StorybookRecord = serde_json::from_value(record.clone())
                .map_err(|e| Error::invalid(format!("a Storybook source: {e}")))?;
            if read.id != id {
                return Err(Error::invalid("the source's id is the one named"));
            }
            check_id(&read.id)?;
            check_storybook_fields(
                &read.folder,
                read.imported_at,
                &read.components,
                &read.tokens,
            )?;
        }
        if self.storybook_index(id).is_none() && source.is_some() && self.s.id_in_use(id) {
            return Err(Error::duplicate_id(id));
        }
        self.put_storybook_source(id, source, index);
        Ok(())
    }

    fn storybook_index(&self, id: &str) -> Option<usize> {
        self.s
            .storybook
            .iter()
            .position(|v| v.get("id").and_then(|x| x.as_str()) == Some(id))
    }

    /// Puts a source at `index` (replacing the one of its id) or takes it away, recording
    /// `canvas.changed` and the reverse.
    fn put_storybook_source(&mut self, id: &str, source: Option<serde_json::Value>, index: usize) {
        let at = self.storybook_index(id);
        let old = at.map(|i| self.s.storybook[i].clone());
        if old == source {
            return;
        }
        match (at, source) {
            (Some(i), Some(record)) => self.s.storybook[i] = record,
            (Some(i), None) => {
                self.s.storybook.remove(i);
            }
            (None, Some(record)) => {
                let i = index.min(self.s.storybook.len());
                self.s.storybook.insert(i, record);
            }
            (None, None) => {}
        }
        let change = self.change(ChangeKind::CanvasChanged).id(id);
        self.record(change);
        self.undo(CanvasOp::RestoreStorybookSource {
            id: id.to_owned(),
            source: old,
            index: at.unwrap_or(index),
        });
    }

    /// The elements module's operations (CANVAS-EL-015 to -031), `replaceText`
    /// (CANVAS-AGENT-015) and `restoreHtml`.
    fn html_op(&mut self, op: &ElementOp) -> Result<()> {
        let frame = op.frame().to_owned();
        let f = self
            .s
            .frame(&frame)
            .ok_or_else(|| Error::not_found("frame", &frame))?;
        if f.locked {
            return Err(crate::error::locked_frame(&frame));
        }
        if let ElementOp::SetDocument { html, ids, .. } = op {
            if ids.is_some() {
                // With ids (a reverse's form) the html module takes the text as it was; the
                // inline-data rule still applies to it.
                self.inline_restored(&frame, &[html.as_str()])?;
            }
            return self.set_document(&frame, html, ids.as_deref());
        }
        if matches!(op, ElementOp::RestoreHtml { .. }) {
            return Err(Error::invalid("restoreHtml is the engine's own"));
        }
        if let Some(texts) = restored_texts(op) {
            self.inline_restored(&frame, &texts)?;
        }
        let text = match op {
            ElementOp::ReplaceChildren { html, .. }
            | ElementOp::ReplaceElement { html, .. }
            | ElementOp::InsertElements { html, .. }
            | ElementOp::SetHeadBlock {
                html: Some(html), ..
            } => Some(html.as_str()),
            ElementOp::ReplaceText { replace, .. } => Some(replace.as_str()),
            _ => None,
        };
        if let Some(text) = text {
            self.written_in(&frame, text)?;
        }
        self.claim_source(&frame, false)?;
        let composed;
        let components;
        let collapse;
        let forms;
        let context = if let ElementOp::ReplaceText { .. } = op {
            composed = self.s.composed(&frame);
            components = self.s.components.clone();
            collapse =
                crate::components::InstanceCollapse::new(&components, &crate::html::HtmlParser);
            forms = crate::html::FormContext {
                hook: Some(&collapse),
                ..composed.context(None, None, None)
            };
            Some(&forms)
        } else {
            None
        };
        let Some(edited) = self.element_write(&frame, context, op)? else {
            return Ok(());
        };
        // A reverse puts back what the batch it undoes wrote, linked content included.
        if restored_texts(op).is_none() {
            Self::check_linked(&edited)?;
        }
        self.commit_edit(&frame, None, true, edited);
        self.follow_write(&frame)
    }

    /// The inline-data rule (CANVAS-AGENT-021) for text a reverse puts back: data that the
    /// frame or what its forms compose does not hold now, and the frame never held this
    /// session (its retired data), is refused.
    fn inline_restored(&self, frame: &str, texts: &[&str]) -> Result<()> {
        let Some(f) = self.s.frame(frame) else {
            return Ok(());
        };
        let composed = self.s.composed(frame);
        let held_blocks = composed.held();
        let mut held: Vec<&str> = vec![f.doc.source()];
        held.extend(held_blocks.iter().map(String::as_str));
        held.extend(self.s.retired.frame(frame));
        html::check_inline_data(&texts.concat(), held.as_slice())?;
        Ok(())
    }

    /// A whole-document write (CANVAS-EL-031): a version of the replaced state first
    /// (CANVAS-MODEL-018), escaped HTML repaired (CANVAS-AGENT-023), inline data refused
    /// (CANVAS-AGENT-021). It ends a stream open on the frame (CANVAS-AGENT-018).
    pub fn set_document(&mut self, frame: &str, html: &str, ids: Option<&[String]>) -> Result<()> {
        self.written_in(frame, html)?;
        self.claim_source(frame, true)?;
        let op = ElementOp::SetDocument {
            frame: frame.to_owned(),
            html: html.to_owned(),
            ids: ids.map(<[String]>::to_vec),
        };
        let Some(edited) = self.element_write(frame, None, &op)? else {
            return Ok(());
        };
        let edited = self.keep_linked_content(frame, edited)?;
        self.save_version(frame, VersionReason::Replace, None);
        self.commit_edit(frame, None, true, edited);
        self.follow_write(frame)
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
        self.write_issues(&written);
        let frames = std::mem::take(&mut self.frames);
        let mut approvals = Vec::new();
        for (id, info) in &frames {
            let Some(frame) = self.s.frame(id) else {
                continue;
            };
            let mut source_changed = false;
            let changed = info.html.as_ref().is_some_and(|slot| match &slot.before {
                Before::Doc(before) => {
                    frame.doc.source() != before.source()
                        || frame.doc.runs() != before.element_id_runs()
                }
                Before::Appended(_) => true,
            });
            if let Some(slot) = &info.html
                && changed
            {
                source_changed = slot.direct;
                let (mut elements, size) =
                    match &slot.before {
                        Before::Doc(before) => {
                            // The edit's own record serves when it names one element: with
                            // more, the diff gives them in tree order.
                            let elements =
                                if let Some(cached) = slot.single_changes.as_ref().filter(|c| {
                                    c.added.len() + c.removed.len() + c.changed.len() <= 1
                                }) {
                                    cached.clone()
                                } else {
                                    let after = frame
                                        .doc
                                        .get(&mut self.meter.budget)
                                        .expect("an edited frame is parsed");
                                    html::element_changes(before, after)
                                };
                            let size = slot.single_edit_size.unwrap_or_else(|| {
                                crate::html::edit_size(before.source(), frame.doc.source())
                            });
                            (elements, size)
                        }
                        // spec: a batch whose first write is a stream chunk records no element
                        // changes (the stream's elements are parsed when something reads them, not
                        // per chunk); its size is the append.
                        &Before::Appended(before) => {
                            let after = self.s.streams.get(id).map_or_else(
                                || frame.doc.source().encode_utf16().count(),
                                |s| s.len16,
                            );
                            let kind = if 2 * before >= after {
                                html::EditKind::Tweak
                            } else {
                                html::EditKind::Rewrite
                            };
                            (
                                html::ElementChanges::default(),
                                html::EditSize {
                                    before,
                                    after,
                                    prefix: before.min(after),
                                    suffix: 0,
                                    kind,
                                },
                            )
                        }
                    };
                elements.renamed_html_ids.clone_from(&slot.renamed);
                let change = Change {
                    elements: Some(elements),
                    size: Some(size),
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
            self.trailing.push(Op::from(CanvasOp::RestoreApproval {
                frame: id.clone(),
                approval: Some(approval),
            }));
            let change = self
                .change(ChangeKind::FrameApproval)
                .page(&page)
                .frame(&id);
            self.record(change);
        }
        // A frame whose fields all came back to what they were (and whose source did not change)
        // changed nothing net: no `frame.meta` record, no new revision (CANVAS-AGENT-003).
        let mut unchanged = BTreeSet::new();
        for (id, info) in &frames {
            let html_recorded = info
                .html
                .as_ref()
                .is_some_and(|slot| self.changes[slot.index].is_some());
            let Some(&meta) = self.meta.get(id) else {
                continue;
            };
            // Only a frame whose one record is its `frame.meta`.
            let other = self.changes.iter().enumerate().any(|(i, c)| {
                i != meta
                    && c.as_ref()
                        .is_some_and(|c| c.frame.as_deref() == Some(id.as_str()))
            });
            if let (Some(now), Some(start)) = (self.s.frame(id), self.start.get(id))
                && !html_recorded
                && !other
                && !self.created.contains(id)
                && same_meta(now, start)
            {
                self.changes[meta] = None;
                unchanged.insert(id.clone());
            }
        }
        for (id, info) in &frames {
            if unchanged.contains(id) {
                continue;
            }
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

/// A Storybook source as the canvas file holds it (CANVAS-IO-018).
#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct StorybookRecord {
    id: String,
    folder: String,
    imported_at: f64,
    components: Vec<crate::op::StorybookComponent>,
    tokens: Vec<String>,
}

/// The most components and tokens one Storybook source names.
const MAX_STORYBOOK_ITEMS: usize = 5_000;

/// A Storybook source's fields: a folder name of at most 255 characters, a time, and at most
/// `MAX_STORYBOOK_ITEMS` components and tokens, each named once, with short texts.
fn check_storybook_fields(
    folder: &str,
    imported_at: f64,
    components: &[crate::op::StorybookComponent],
    tokens: &[String],
) -> Result<()> {
    if folder.trim().is_empty() {
        return Err(Error::invalid("a Storybook source names its folder"));
    }
    crate::util::check_text_len(folder, 255, "folder")?;
    if !imported_at.is_finite() {
        return Err(Error::invalid("importedAt is a time"));
    }
    if components.len() > MAX_STORYBOOK_ITEMS || tokens.len() > MAX_STORYBOOK_ITEMS {
        return Err(Error::too_large(format!(
            "a Storybook source names at most {MAX_STORYBOOK_ITEMS} components and tokens"
        )));
    }
    let mut seen = std::collections::BTreeSet::new();
    for c in components {
        check_id(&c.component)?;
        crate::util::check_text_len(&c.title, 1000, "story title")?;
        crate::util::check_text_len(&c.story, 1000, "story id")?;
        crate::util::check_text_len(&c.hash, 200, "hash")?;
        if !seen.insert(c.component.as_str()) {
            return Err(Error::invalid(format!(
                "component {:?} is named twice",
                c.component
            )));
        }
    }
    let mut seen = std::collections::BTreeSet::new();
    for t in tokens {
        check_id(t)?;
        if !seen.insert(t.as_str()) {
            return Err(Error::invalid(format!("token {t:?} is named twice")));
        }
    }
    Ok(())
}
