//! A local file holds one document and the threads anchored in its text.
use crate::{Comment, CommentThread, Doc, DocBlock, DocObject, DocRange, Error, Op, doc};
#[cfg(feature = "json-snapshots")]
use serde::{Deserialize, Serialize};
#[cfg(feature = "json-snapshots")]
use std::collections::BTreeMap;
use std::collections::BTreeSet;
use usual_base::asset::{self, Assets};

#[derive(Clone, Default)]
#[cfg_attr(
    feature = "json-snapshots",
    derive(Serialize, Deserialize),
    serde(deny_unknown_fields)
)]
pub struct Document {
    pub(crate) doc: Doc,
    #[cfg_attr(
        feature = "json-snapshots",
        serde(default, skip_serializing_if = "Vec::is_empty")
    )]
    pub(crate) comments: Vec<CommentThread>,
    /// The bytes it was given, by asset ID: beside the content, which names them
    /// (CHANGE-ASSET-001).
    #[cfg_attr(feature = "json-snapshots", serde(skip))]
    pub(crate) assets: Assets,
    /// `None` before the first `checkpoint_dirty` (all block groups dirty); `Some` tracks
    /// dirty 64-block group indices.
    #[cfg_attr(feature = "json-snapshots", serde(skip))]
    pub(crate) dirty_groups: Option<BTreeSet<usize>>,
    /// Number of block groups emitted by the previous `checkpoint_dirty` (for `deleted` tracking).
    #[cfg_attr(feature = "json-snapshots", serde(skip))]
    pub(crate) saved_group_count: usize,
    /// Append-only deduplicated `ListNumbering` table used by incremental checkpoints so
    /// unchanged block groups keep stable indices.
    #[cfg_attr(feature = "json-snapshots", serde(skip))]
    pub(crate) checkpoint_numberings: Vec<std::sync::Arc<crate::ListNumbering>>,
    /// Whether any manifest-level metadata or mutation occurred since the last `checkpoint_dirty`.
    #[cfg_attr(feature = "json-snapshots", serde(skip))]
    pub(crate) manifest_dirty: bool,
}

impl PartialEq for Document {
    fn eq(&self, other: &Self) -> bool {
        self.doc == other.doc && self.comments == other.comments
    }
}

// Debug and equality describe the document contents, independent of the typing cursor.
#[allow(clippy::missing_fields_in_debug)]
impl std::fmt::Debug for Document {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Document")
            .field("doc", &self.doc)
            .field("comments", &self.comments)
            .finish()
    }
}

/// A document's native file: one document and the comment threads anchored in its text, as
/// `Document::to_json` writes it and `Document::from_json` reads it.
#[cfg(feature = "json-snapshots")]
#[derive(Deserialize)]
#[cfg_attr(
    feature = "schema",
    derive(schemars::JsonSchema),
    schemars(rename = "DocumentFile")
)]
#[serde(deny_unknown_fields)]
pub(crate) struct File {
    /// Version 1: a newer one is refused as written by a newer app.
    #[cfg_attr(feature = "schema", schemars(extend("const" = 1)))]
    version: u32,
    doc: Doc,
    #[serde(default)]
    comments: Vec<CommentThread>,
    /// The bytes of the assets it names, as base64 by asset ID (the SHA-256 of the bytes), when
    /// written with them (`to_json_with_assets`).
    #[serde(default)]
    assets: BTreeMap<String, String>,
}

/// The assets a file was written with, each checked to be the bytes its ID names.
#[cfg(feature = "json-snapshots")]
fn written_assets(written: BTreeMap<String, String>, assets: &mut Assets) -> Result<(), Error> {
    for (id, text) in written {
        let bytes = asset::from_base64(&text)
            .filter(|bytes| asset::id(bytes) == id)
            .ok_or_else(|| Error::InvalidFile(format!("asset {id} is not its bytes")))?;
        assets.add(&bytes);
    }
    Ok(())
}

impl Document {
    /// Opens document content and its anchored comments.
    ///
    /// # Errors
    /// Returns the reason the document or its comments cannot be opened.
    pub fn from_doc(mut doc: Doc, comments: Vec<CommentThread>) -> Result<Self, Error> {
        if !doc::is_page(&doc.page) {
            return Err(Error::InvalidDoc("invalid page dimensions".into()));
        }
        doc::normalize_doc(&mut doc, None)?;
        doc::check_bookmarks(&doc, &doc.bookmarks)?;
        let mut document = Self {
            doc,
            comments: vec![],
            assets: Assets::default(),
            dirty_groups: None,
            saved_group_count: 0,
            checkpoint_numberings: Vec::new(),
            manifest_dirty: false,
        };
        document.restore_comments(comments)?;
        for id in document.asset_ids() {
            document.assets.name(&id);
        }
        Ok(document)
    }

    /// Decode a current-version native file for validation with `from_doc`. Other
    /// versions and malformed envelopes use the version-aware diagnostics in `from_json`.
    #[cfg(feature = "json-snapshots")]
    pub fn decode_v1(json: &str) -> Option<(Doc, Vec<CommentThread>, Assets)> {
        Self::parse_file(json).ok()
    }

    #[cfg(feature = "json-snapshots")]
    fn parse_file(json: &str) -> Result<(Doc, Vec<CommentThread>, Assets), Error> {
        let invalid = |e: serde_json::Error| Error::InvalidFile(e.to_string());
        match serde_json::from_str::<File>(json) {
            Ok(File {
                version: 1,
                doc,
                comments,
                assets,
            }) => {
                let mut met = Assets::default();
                written_assets(assets, &mut met)?;
                Ok((doc, comments, met))
            }
            Ok(File { version, .. }) if version > 1 => Err(Error::NewerFile { version }),
            Ok(_) => Err(Error::InvalidFile("unknown document version".into())),
            Err(first_err) => {
                // Only inspect the version header on error (e.g. a newer version with new fields).
                if let Ok(obj) = usual_base::de::scan_object(json)
                    && let Some(raw_v) = obj.get("version")
                    && let Ok(version) = usual_base::de::field::<u32>(raw_v)
                {
                    if version > 1 {
                        return Err(Error::NewerFile { version });
                    }
                    if version != 1 {
                        return Err(Error::InvalidFile("unknown document version".into()));
                    }
                }
                Err(invalid(first_err))
            }
        }
    }

    /// Opens a versioned JSON document.
    ///
    /// # Errors
    /// Malformed or unsupported files are refused.
    #[cfg(feature = "json-snapshots")]
    pub fn from_json(json: &str) -> Result<Self, Error> {
        let (doc, comments, assets) = Self::parse_file(json)?;
        Ok(Self::from_doc(doc, comments)?.with_assets(&assets))
    }

    /// The document, keeping these bytes too.
    #[must_use]
    pub fn with_assets(mut self, assets: &Assets) -> Self {
        self.keep_assets(assets);
        self
    }

    /// Keeps these bytes too, as another copy was given them.
    pub fn keep_assets(&mut self, assets: &Assets) {
        self.assets.extend(assets);
    }

    /// The bytes it keeps, by asset ID.
    #[must_use]
    pub fn assets(&self) -> &Assets {
        &self.assets
    }

    /// Keeps the bytes of an asset its content may then name, and returns its ID. Bytes for a
    /// picture are checked against its format and are at most 4 MB; an embedded part's,
    /// without a format, may be any bytes.
    ///
    /// # Errors
    /// When the bytes are not a picture of that format, or are more than 4 MB.
    pub fn add_asset(
        &mut self,
        bytes: &[u8],
        format: Option<crate::ImageFormat>,
    ) -> Result<String, Error> {
        if let Some(format) = format
            && (bytes.len() > 4 * 1024 * 1024 || !format.accepts(bytes))
        {
            return Err(Error::InvalidDoc(
                "the bytes are not a picture of that format, up to 4 MB".into(),
            ));
        }
        Ok(self.assets.add(bytes))
    }

    /// The asset IDs its content names: its pictures', their originals' and embedded parts'.
    #[must_use]
    pub fn asset_ids(&self) -> BTreeSet<String> {
        let mut out = BTreeSet::new();
        collect_doc_assets(&self.doc, &mut out);
        out
    }

    /// Serializes the native document, including its comment threads.
    ///
    /// # Panics
    /// If a future model type cannot be represented in JSON.
    #[cfg(feature = "json-snapshots")]
    #[must_use]
    pub fn to_json(&self) -> String {
        self.write(false)
    }

    /// The file with the bytes of every asset its content names that the document keeps, as
    /// base64 under `assets`, for a copy with nowhere else to find them (CHANGE-ASSET-001).
    ///
    /// # Panics
    /// If a future model type cannot be represented in JSON.
    #[cfg(feature = "json-snapshots")]
    #[must_use]
    pub fn to_json_with_assets(&self) -> String {
        self.write(true)
    }

    #[cfg(feature = "json-snapshots")]
    fn write(&self, with_assets: bool) -> String {
        #[derive(Serialize)]
        struct Saved<'a> {
            version: u32,
            doc: &'a Doc,
            #[serde(skip_serializing_if = "<[CommentThread]>::is_empty")]
            comments: &'a [CommentThread],
            #[serde(skip_serializing_if = "BTreeMap::is_empty")]
            assets: BTreeMap<String, String>,
        }
        let assets = if with_assets && !self.assets.is_empty() {
            self.asset_ids()
                .into_iter()
                .filter_map(|id| {
                    let bytes = asset::base64(self.assets.get(&id)?);
                    Some((id, bytes))
                })
                .collect()
        } else {
            BTreeMap::new()
        };
        serde_json::to_string(&Saved {
            version: 1,
            doc: &self.doc,
            comments: &self.comments,
            assets,
        })
        .expect("valid document")
    }

    #[must_use]
    pub fn comments(&self) -> &[CommentThread] {
        &self.comments
    }

    /// Puts one thread back at `at`, or removes it, checked as a whole list of threads is.
    fn restore_thread(
        &mut self,
        thread: &str,
        at: usize,
        value: Option<CommentThread>,
    ) -> Result<(), Error> {
        let mut next = self.comments.clone();
        next.retain(|t| t.id != thread);
        if let Some(value) = value {
            if value.id != thread {
                return Err(Error::InvalidComment(
                    "the thread's ID is not the one named",
                ));
            }
            if at > next.len() {
                return Err(Error::InvalidComment("no such place among the threads"));
            }
            next.insert(at, value);
        }
        self.restore_comments(next)
    }

    fn restore_comments(&mut self, comments: Vec<CommentThread>) -> Result<(), Error> {
        let mut ids = std::collections::BTreeSet::new();
        if comments.is_empty() {
            self.comments.clear();
            return Ok(());
        }
        let check_range = doc::review::range_checker(&self.doc);
        for thread in &comments {
            let range = thread
                .doc_range()
                .ok_or(Error::InvalidComment("missing text range"))?;
            check_range(&range)?;
            if thread.messages.first().is_none_or(|m| m.id != thread.id) {
                return Err(Error::InvalidComment("missing initial message"));
            }
            for message in &thread.messages {
                crate::validate::check_id(&message.id)?;
                crate::comments::check_comment(message)?;
                if message
                    .edited_at
                    .is_some_and(|t| !crate::validate::check_time(t))
                {
                    return Err(Error::InvalidComment("invalid edit time"));
                }
                if !ids.insert(&message.id) {
                    return Err(Error::DuplicateId {
                        kind: "comment",
                        id: message.id.clone(),
                    });
                }
            }
        }
        self.comments = comments;
        Ok(())
    }

    /// Moves a draft comment or caret through a local edit before it is applied.
    ///
    /// # Errors
    /// Returns the reason the edit was refused.
    pub fn range_after(&self, mut range: DocRange, ops: &[Op]) -> Result<DocRange, Error> {
        // Fast path: single plain text insertion without objects cannot reorder paragraphs
        // or collapse ranges; validate in O(1) without cloning the document.
        if let [
            Op::InsertText {
                paragraph,
                at,
                text,
                marks,
            },
        ] = ops
            && !text.contains('\u{fffc}')
            && marks
                .as_ref()
                .is_none_or(|m| m.object().is_none() && !m.legacy_literal())
        {
            let p = self
                .doc
                .paragraph(paragraph)
                .ok_or_else(|| Error::UnknownParagraph(paragraph.clone()))?;
            doc::text::check_offset(p, *at)?;
            doc::text::check_text(text)?;
            let checked = marks.clone().map(doc::checked_marks).transpose()?;
            let effective = checked.unwrap_or_else(|| doc::text::marks_at(p, *at));
            doc::page::check_object(text, &effective, Some(&self.assets))?;
            let len = doc::text::length(text);
            if len > 0 {
                doc::shift_insert(&mut range.from, &mut range.to, paragraph, *at, len);
            }
            return Ok(range);
        }
        let mut cursor = self.doc.clone();
        for op in ops {
            doc::review::edit_anchored(
                &mut cursor,
                std::slice::from_mut(&mut range),
                op.clone(),
                Some(&self.assets),
            )?;
        }
        Ok(range)
    }

    /// Applies a batch atomically and returns its reverse in undo order.
    ///
    /// # Panics
    /// Test builds assert that replaying the reverse restores the original document.
    ///
    /// # Errors
    /// If any operation is refused the original document is preserved.
    pub fn apply(&mut self, ops: Vec<Op>) -> Result<Vec<Op>, Error> {
        #[cfg(feature = "verify-reverse")]
        let before = self.clone();
        let non_empty = !ops.is_empty();
        let reverse = self.apply_batch(ops)?;
        if non_empty {
            self.manifest_dirty = true;
        }
        #[cfg(feature = "verify-reverse")]
        {
            let mut restored = self.clone();
            for op in &reverse {
                restored.apply_one(op.clone())?;
            }
            assert_eq!(restored, before, "the reverse must restore the document");
        }
        Ok(reverse)
    }

    #[allow(clippy::too_many_lines)]
    fn apply_batch(&mut self, mut ops: Vec<Op>) -> Result<Vec<Op>, Error> {
        // Fast path 1: single plain InsertText in ANY story via O(1) DocIndex.
        if let [
            Op::InsertText {
                paragraph,
                at,
                text,
                marks,
            },
        ] = ops.as_mut_slice()
            && !text.is_empty()
            && marks
                .as_ref()
                .is_none_or(|m| m.object().is_none() && !m.legacy_literal())
            && let Some(loc) = self.doc.paragraph_loc(paragraph)
            && let Some(end) = at.checked_add(doc::text::length(text))
        {
            let marks = marks.take().map(doc::checked_marks).transpose()?;
            let p = loc.get_mut(&mut self.doc).expect("indexed paragraph");
            doc::text::insert(p, *at, std::mem::take(text), marks, Some(&self.assets))?;
            let has_box = has_text_box(p);
            if has_box {
                self.doc.invalidate_index();
            }
            let len = end - *at;
            for bookmark in &mut self.doc.bookmarks {
                doc::shift_insert(
                    &mut bookmark.range.from,
                    &mut bookmark.range.to,
                    paragraph,
                    *at,
                    len,
                );
            }
            for thread in &mut self.comments {
                if let (Some(from), Some(to)) = (&mut thread.from, &mut thread.to) {
                    doc::shift_insert(from, to, paragraph, *at, len);
                }
            }
            if let Some(block_idx) = loc.body_block_idx() {
                self.mark_body_block_dirty(block_idx);
            }
            return Ok(vec![Op::DeleteText {
                paragraph: std::mem::take(paragraph),
                from: *at,
                to: end,
            }]);
        }

        // Fast path 2: single plain DeleteText (Backspace / Delete) in ANY story via O(1) DocIndex.
        if let [
            Op::DeleteText {
                paragraph,
                from,
                to,
            },
        ] = ops.as_mut_slice()
            && let Some(loc) = self.doc.paragraph_loc(paragraph)
        {
            let p = loc.get(&self.doc).expect("indexed paragraph");
            doc::text::check_span(p, *from, *to)?;
            if *from == *to {
                return Ok(Vec::new());
            }
            let touches_anchor = self.doc.bookmarks.iter().any(|b| {
                b.range.from.paragraph == *paragraph || b.range.to.paragraph == *paragraph
            }) || self.comments.iter().any(|t| {
                t.from.as_ref().is_some_and(|f| f.paragraph == *paragraph)
                    || t.to.as_ref().is_some_and(|e| e.paragraph == *paragraph)
            });
            if !touches_anchor && !span_has_object(p, *from, *to) {
                let pieces = doc::text::pieces(p, *from, *to).expect("checked span");
                let reverse: Vec<Op> = pieces
                    .into_iter()
                    .map(|(at, run)| Op::InsertText {
                        paragraph: paragraph.clone(),
                        at,
                        text: run.text,
                        marks: Some(run.marks),
                    })
                    .collect();
                let p = loc.get_mut(&mut self.doc).expect("indexed paragraph");
                let first = doc::text::cut(&mut p.runs, *from);
                let last = doc::text::cut(&mut p.runs, *to);
                p.runs.drain(first..last);
                doc::text::normalize(&mut p.runs);
                let has_box = has_text_box(p);
                if has_box {
                    self.doc.invalidate_index();
                }
                if let Some(block_idx) = loc.body_block_idx() {
                    self.mark_body_block_dirty(block_idx);
                }
                return Ok(reverse);
            }
        }

        // Fast path 3: AcceptSuggestions / RejectSuggestions resolved once without compounding Doc clones.
        if let [op @ (Op::AcceptSuggestions { .. } | Op::RejectSuggestions { .. })] = ops.as_slice()
        {
            let edits = doc::review::decision(&self.doc, op).expect("review decision");
            if edits.is_empty() {
                return Ok(Vec::new());
            }
            return self.apply_batch(edits);
        }

        if let [op] = ops.as_slice()
            && edits_in_place(op)
            && let Some(reverse) = self.doc_inverse(op)
        {
            // These edits check everything before they change anything, so a refused one
            // leaves the document as it was without a copy to throw away.
            let op = ops.pop().expect("one edit");
            let changed = self.edit_doc_tracked(op)?;
            return Ok(if changed { reverse } else { Vec::new() });
        }

        // Apply multi-op (or non-in-place) batches directly in place and roll back via collected
        // reverses if any op fails, avoiding unconditional full-Document clones.
        let mut inverse: Vec<Vec<Op>> = Vec::with_capacity(ops.len());
        for op in ops {
            match self.apply_one(op) {
                Ok(rev) => inverse.push(rev),
                Err(err) => {
                    for rev in inverse.into_iter().rev().flatten() {
                        let _ = self.apply_one(rev);
                    }
                    return Err(err);
                }
            }
        }
        Ok(inverse.into_iter().rev().flatten().collect())
    }

    fn apply_one(&mut self, op: Op) -> Result<Vec<Op>, Error> {
        if let Op::BreakLink { target } = &op {
            return self.apply_batch(target.break_ops(&self.doc)?);
        }
        if matches!(
            op,
            Op::AcceptSuggestions { .. } | Op::RejectSuggestions { .. }
        ) {
            let edits = doc::review::decision(&self.doc, &op).expect("review decision");
            if edits.is_empty() {
                return Ok(Vec::new());
            }
            return self.apply_batch(edits);
        }
        let before = match &op {
            Op::AddComment { .. }
            | Op::ReplyComment { .. }
            | Op::EditComment { .. }
            | Op::DeleteComment { .. }
            | Op::ResolveThread { .. }
            | Op::RestoreComments { .. }
            | Op::RestoreThread { .. } => self.comments.clone(),
            _ => {
                let reverse = self.doc_inverse(&op);
                if !self.edit_doc_tracked(op)? {
                    return Ok(Vec::new());
                }
                return reverse.ok_or(Error::InvalidRestore("could not reverse the document edit"));
            }
        };
        match op {
            Op::AddComment {
                anchor,
                id,
                author,
                text,
                at,
            } => self.add_comment(
                *anchor,
                Comment {
                    id: id.into_string(),
                    author: author.into_string(),
                    text: text.into_string(),
                    at,
                    edited_at: None,
                },
            )?,
            Op::ReplyComment {
                thread,
                id,
                author,
                text,
                at,
            } => self.reply_comment(
                &thread,
                Comment {
                    id: id.into_string(),
                    author: author.into_string(),
                    text: text.into_string(),
                    at,
                    edited_at: None,
                },
            )?,
            Op::EditComment { id, text, at } => self.edit_comment(&id, text, at)?,
            Op::DeleteComment { id } => self.delete_comment(&id)?,
            Op::ResolveThread { thread, resolved } => self.resolve_thread(&thread, resolved)?,
            Op::RestoreComments { comments } => self.restore_comments(comments)?,
            Op::RestoreThread { thread, at, value } => {
                self.restore_thread(&thread, at, value.map(|v| *v))?;
            }
            _ => unreachable!(),
        }
        Ok(threads_back(&before, &self.comments))
    }
}

/// What puts the threads back from `after` to `before`, one thread at a time
/// (CHANGE-OP-002): the threads added are removed, then those changed or removed are put back
/// in their places. When the threads both had changed their order, the whole list is put back.
fn threads_back(before: &[CommentThread], after: &[CommentThread]) -> Vec<Op> {
    if before == after {
        return Vec::new();
    }
    let before_map: usual_base::FxHashMap<&str, &CommentThread> =
        before.iter().map(|t| (t.id.as_str(), t)).collect();
    let after_map: usual_base::FxHashMap<&str, &CommentThread> =
        after.iter().map(|t| (t.id.as_str(), t)).collect();
    let kept_before = before
        .iter()
        .filter(|t| after_map.contains_key(t.id.as_str()))
        .map(|t| t.id.as_str());
    let kept_after = after
        .iter()
        .filter(|t| before_map.contains_key(t.id.as_str()))
        .map(|t| t.id.as_str());
    if !kept_before.eq(kept_after) {
        return vec![Op::RestoreComments {
            comments: before.to_vec(),
        }];
    }
    let mut back: Vec<Op> = after
        .iter()
        .filter(|t| !before_map.contains_key(t.id.as_str()))
        .map(|t| Op::RestoreThread {
            thread: t.id.clone(),
            at: 0,
            value: None,
        })
        .collect();
    for (at, thread) in before.iter().enumerate() {
        if after_map.get(thread.id.as_str()).copied() != Some(thread) {
            back.push(Op::RestoreThread {
                thread: thread.id.clone(),
                at,
                value: Some(Box::new(thread.clone())),
            });
        }
    }
    back
}

/// Edits to the document (not to comment threads, nor review decisions, which expand to many)
/// that change nothing when refused: `edit_doc` checks them whole first, or makes them on a
/// copy of what they change. Other single edits are made on a copy of the document.
fn edits_in_place(op: &Op) -> bool {
    matches!(
        op,
        Op::InsertText { .. }
            | Op::DeleteText { .. }
            | Op::FormatText { .. }
            | Op::SplitParagraph { .. }
            | Op::JoinParagraphs { .. }
            | Op::SetParagraph { .. }
            | Op::InsertParagraphs { .. }
            | Op::RemoveParagraphs { .. }
            | Op::SetStyle { .. }
            | Op::SetDocPage { .. }
            | Op::RestoreDocPage { .. }
            | Op::InsertTable { .. }
            | Op::InsertTableRows { .. }
            | Op::RemoveTableRows { .. }
            | Op::InsertTableColumns { .. }
            | Op::RemoveTableColumns { .. }
            | Op::MergeTableCells { .. }
            | Op::SplitTableCell { .. }
            | Op::SetTable { .. }
            | Op::SetTableCell { .. }
            | Op::RestoreDocTable { .. }
            | Op::SetLinkedTableStyle { .. }
            | Op::SetLink { .. }
            | Op::RefreshLink { .. }
            | Op::RestoreLink { .. }
            | Op::UpdateField { .. }
            | Op::SetNoteOptions { .. }
            | Op::SetBookmarkRange { .. }
            | Op::SetBookmarks { .. }
            | Op::AddBookmark { .. }
            | Op::RemoveBookmark { .. }
            | Op::RenameBookmark { .. }
            | Op::SetToc { .. }
    )
}

fn has_text_box(p: &crate::Paragraph) -> bool {
    p.runs.iter().any(|r| {
        r.marks.has_extras()
            && matches!(r.marks.object(), Some(DocObject::Shape(s)) if s.story.is_some())
    })
}

fn span_has_object(p: &crate::Paragraph, from: u32, to: u32) -> bool {
    let mut at = 0_u32;
    for r in &p.runs {
        let len = doc::text::length(&r.text);
        let end = at + len;
        if end > from && at < to && r.marks.has_extras() && r.marks.object().is_some() {
            return true;
        }
        at = end;
        if at >= to {
            break;
        }
    }
    false
}

fn push_asset(id: &str, out: &mut BTreeSet<String>) {
    if asset::is_id(id) {
        out.insert(id.to_owned());
    }
}

fn collect_section_assets(sec: &crate::SectionOptions, out: &mut BTreeSet<String>) {
    for story in &sec.stories {
        for p in &story.paragraphs {
            collect_paragraph_assets(p, out);
        }
    }
}

fn collect_paragraph_assets(p: &crate::Paragraph, out: &mut BTreeSet<String>) {
    for run in &p.runs {
        if !run.marks.has_extras() {
            continue;
        }
        match run.marks.object() {
            Some(DocObject::Picture {
                asset, original, ..
            }) => {
                push_asset(asset, out);
                if let Some(orig) = original {
                    push_asset(&orig.asset, out);
                }
            }
            Some(DocObject::Attachment { parts, .. }) => {
                for part in parts {
                    push_asset(&part.asset, out);
                }
            }
            Some(DocObject::Shape(shape)) => {
                if let Some(story) = shape.story.as_deref() {
                    for sp in &story.paragraphs {
                        collect_paragraph_assets(sp, out);
                    }
                }
            }
            _ => {}
        }
    }
    if let Some(props) = p.props.as_deref() {
        if let Some(sec) = props
            .section_end
            .as_deref()
            .and_then(|pg| pg.section.as_deref())
        {
            collect_section_assets(sec, out);
        }
        if let Some(revs) = &props.formatted {
            for rev in revs {
                for val in [&rev.before, &rev.after] {
                    match val {
                        crate::FormatProperty::SectionEnd(Some(pg)) => {
                            if let Some(sec) = pg.section.as_deref() {
                                collect_section_assets(sec, out);
                            }
                        }
                        crate::FormatProperty::FinalSection(Some(sec)) => {
                            collect_section_assets(sec, out);
                        }
                        _ => {}
                    }
                }
            }
        }
    }
}

fn collect_table_assets(t: &crate::DocTable, out: &mut BTreeSet<String>) {
    if let Some(rev) = t.revision.as_deref() {
        if let Some(orig) = &rev.original {
            collect_table_assets(orig, out);
        }
        for band in &rev.bands {
            collect_table_assets(&band.before, out);
        }
    }
    for row in &t.rows {
        for cell in &row.cells {
            for p in &cell.paragraphs {
                collect_paragraph_assets(p, out);
            }
            for nested in cell.tables_before.values().flatten() {
                collect_table_assets(nested, out);
            }
        }
    }
}

fn collect_doc_assets(doc: &Doc, out: &mut BTreeSet<String>) {
    for block in &doc.blocks {
        match block {
            DocBlock::Paragraph(p) => collect_paragraph_assets(p, out),
            DocBlock::Table(t) => collect_table_assets(t, out),
            DocBlock::Toc(_) | DocBlock::Linked(_) => {}
        }
    }
    for p in &doc.header {
        collect_paragraph_assets(p, out);
    }
    for p in &doc.footer {
        collect_paragraph_assets(p, out);
    }
    for note in &doc.notes {
        for p in &note.paragraphs {
            collect_paragraph_assets(p, out);
        }
    }
    if let Some(sec) = doc.page.section.as_deref() {
        collect_section_assets(sec, out);
    }
}

impl usual_base::Engine for Document {
    fn apply_raw_json(
        &mut self,
        ops_json: &str,
        ctx: &usual_base::ApplyCtx<'_>,
    ) -> usual_base::Result<String> {
        let ops = Op::vec_from_json_str(ops_json)
            .map_err(|e| usual_base::Error::invalid(usual_base::validate::json_message(&e)))?;
        let lent = ctx.assets.lend_named(ops_json, &self.assets);
        if !lent.is_empty() {
            self.keep_assets(&lent);
        }
        let reverse = self.apply(ops).map_err(usual_base::Error::from)?;
        serde_json::to_string(&reverse).map_err(|e| usual_base::Error::invalid(e.to_string()))
    }

    fn asset_ids(&self) -> BTreeSet<String> {
        Document::asset_ids(self)
    }
}
