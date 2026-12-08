//! A local file holds one document and the threads anchored in its text.
use crate::{Comment, CommentThread, Doc, DocRange, Error, Op, doc};
use serde::{Deserialize, Serialize};

#[derive(Clone, Default, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Document {
    pub(crate) doc: Doc,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub(crate) comments: Vec<CommentThread>,
    /// The last body paragraph typed in. Only consecutive insertions can reuse this slot.
    #[serde(skip)]
    typing_block: Option<usize>,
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

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct File {
    version: u32,
    doc: Doc,
    #[serde(default)]
    comments: Vec<CommentThread>,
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
        upgrade_cover_drawings(&mut doc);
        doc::normalize_doc(&mut doc)?;
        doc::check_bookmarks(&doc, &doc.bookmarks)?;
        let mut document = Self {
            doc,
            comments: vec![],
            typing_block: None,
        };
        document.restore_comments(comments)?;
        Ok(document)
    }

    /// Decode a current-version native file for validation with `from_doc`. Other
    /// versions and malformed envelopes use the version-aware diagnostics in `from_json`.
    pub fn decode_v1(json: &str) -> Option<(Doc, Vec<CommentThread>)> {
        let File {
            version: 1,
            doc,
            comments,
        } = serde_json::from_str(json).ok()?
        else {
            return None;
        };
        Some((doc, comments))
    }

    /// Opens a versioned JSON document.
    ///
    /// # Errors
    /// Malformed or unsupported files are refused.
    pub fn from_json(json: &str) -> Result<Self, Error> {
        #[derive(Deserialize)]
        struct Version {
            version: u32,
        }
        if let Some((doc, comments)) = Self::decode_v1(json) {
            return Self::from_doc(doc, comments);
        }
        let invalid = |e: serde_json::Error| Error::InvalidFile(e.to_string());
        let Version { version } = serde_json::from_str(json).map_err(invalid)?;
        if version > 1 {
            return Err(Error::NewerFile { version });
        }
        if version != 1 {
            return Err(Error::InvalidFile("unknown document version".into()));
        }
        let File { doc, comments, .. } = serde_json::from_str(json).map_err(invalid)?;
        Self::from_doc(doc, comments)
    }

    /// Serializes the native document, including its comment threads.
    ///
    /// # Panics
    /// If a future model type cannot be represented in JSON.
    #[must_use]
    pub fn to_json(&self) -> String {
        #[derive(Serialize)]
        struct Saved<'a> {
            version: u32,
            doc: &'a Doc,
            #[serde(skip_serializing_if = "<[CommentThread]>::is_empty")]
            comments: &'a [CommentThread],
        }
        serde_json::to_string(&Saved {
            version: 1,
            doc: &self.doc,
            comments: &self.comments,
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
                message.check()?;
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
        let mut cursor = self.doc.clone();
        for op in ops {
            doc::review::edit_anchored(&mut cursor, std::slice::from_mut(&mut range), op.clone())?;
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
        let reverse = self.apply_batch(ops)?;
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

    fn apply_batch(&mut self, mut ops: Vec<Op>) -> Result<Vec<Op>, Error> {
        let mut typing_block = None;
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
                .is_none_or(|m| m.object.is_none() && !m.legacy_literal)
        {
            if let Some(crate::DocBlock::Paragraph(p)) =
                self.typing_block.and_then(|i| self.doc.blocks.get_mut(i))
                && p.id == *paragraph
                && let Some(end) = at.checked_add(doc::text::length(text))
            {
                // An insertion cannot reorder paragraphs or collapse a range. Its deletion
                // restores both endpoints exactly, including a right-biased point at the cut.
                let marks = marks.take().map(doc::checked_marks).transpose()?;
                doc::text::insert(p, *at, std::mem::take(text), marks)?;
                for bookmark in &mut self.doc.bookmarks {
                    doc::shift_insert(
                        &mut bookmark.range.from,
                        &mut bookmark.range.to,
                        paragraph,
                        *at,
                        end - *at,
                    );
                }
                for thread in &mut self.comments {
                    if let (Some(from), Some(to)) = (&mut thread.from, &mut thread.to) {
                        doc::shift_insert(from, to, paragraph, *at, end - *at);
                    }
                }
                return Ok(vec![Op::DeleteText {
                    paragraph: std::mem::take(paragraph),
                    from: *at,
                    to: end,
                }]);
            }
            typing_block = self
                .doc
                .blocks
                .iter()
                .position(|b| b.paragraph().is_some_and(|p| p.id == *paragraph));
        }
        if let [op] = ops.as_slice()
            && edits_in_place(op)
            && let Some(reverse) = self.doc_inverse(op)
        {
            // These edits check everything before they change anything, so a refused one
            // leaves the document as it was without a copy to throw away.
            let op = ops.pop().expect("one edit");
            let changed = self.edit_doc(op)?;
            self.typing_block = typing_block;
            return Ok(if changed { reverse } else { Vec::new() });
        }
        let mut next = self.clone();
        next.typing_block = None;
        let mut inverse = Vec::new();
        for op in ops {
            inverse.push(next.apply_one(op)?);
        }
        next.typing_block = typing_block;
        *self = next;
        Ok(inverse.into_iter().rev().flatten().collect())
    }

    fn apply_one(&mut self, op: Op) -> Result<Vec<Op>, Error> {
        if let Op::BreakLink { target } = &op {
            return self.apply(target.break_ops(&self.doc)?);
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
                if !self.edit_doc(op)? {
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
                anchor,
                Comment {
                    id,
                    author,
                    text,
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
                    id,
                    author,
                    text,
                    at,
                    edited_at: None,
                },
            )?,
            Op::EditComment { id, text, at } => self.edit_comment(&id, text, at)?,
            Op::DeleteComment { id } => self.delete_comment(&id)?,
            Op::ResolveThread { thread, resolved } => self.resolve_thread(&thread, resolved)?,
            Op::RestoreComments { comments } => self.restore_comments(comments)?,
            Op::RestoreThread { thread, at, value } => self.restore_thread(&thread, at, value)?,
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
    let kept = |list: &[CommentThread], other: &[CommentThread]| -> Vec<String> {
        list.iter()
            .filter(|t| other.iter().any(|o| o.id == t.id))
            .map(|t| t.id.clone())
            .collect()
    };
    if kept(before, after) != kept(after, before) {
        return vec![Op::RestoreComments {
            comments: before.to_vec(),
        }];
    }
    let mut back: Vec<Op> = after
        .iter()
        .filter(|t| !before.iter().any(|b| b.id == t.id))
        .map(|t| Op::RestoreThread {
            thread: t.id.clone(),
            at: 0,
            value: None,
        })
        .collect();
    for (at, thread) in before.iter().enumerate() {
        if after.iter().find(|t| t.id == thread.id) != Some(thread) {
            back.push(Op::RestoreThread {
                thread: thread.id.clone(),
                at,
                value: Some(thread.clone()),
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
            | Op::InsertTable { .. }
            | Op::InsertTableRows { .. }
            | Op::InsertTableColumns { .. }
    )
}

/// Earlier version-one picture imports stored cover paragraphs in the default margin.
fn upgrade_cover_drawings(doc: &mut Doc) {
    use crate::{DocPart, MarginStory, MarginVariant};
    for (part, prefix) in [
        (DocPart::Header, "cover-header"),
        (DocPart::Footer, "cover-footer"),
    ] {
        if !part
            .paragraphs(doc)
            .iter()
            .any(|p| p.first_page_only == Some(true))
        {
            continue;
        }
        let taken = doc.ids();
        let mut id = prefix.to_owned();
        let mut suffix = 1;
        while taken.contains(&id.as_str()) {
            id = format!("{prefix}-{suffix}");
            suffix += 1;
        }
        let paragraphs = match part {
            DocPart::Header => &mut doc.header,
            DocPart::Footer => &mut doc.footer,
        }
        .extract_if(.., |p| p.first_page_only.take() == Some(true))
        .collect();
        let section = doc
            .blocks
            .iter_mut()
            .find_map(|block| match block {
                crate::DocBlock::Paragraph(p) => p.section_end.as_deref_mut(),
                _ => None,
            })
            .unwrap_or(&mut doc.page)
            .section
            .get_or_insert_with(Default::default);
        section.different_first = Some(true);
        section.stories.push(MarginStory {
            id,
            part,
            variant: MarginVariant::First,
            paragraphs,
        });
    }
}

impl Doc {
    /// JSON representation of an editor projection alongside its resolved review threads.
    ///
    /// # Panics
    /// If a document field cannot be represented in JSON.
    pub fn editor_json(&self, comments: &[CommentThread]) -> String {
        #[derive(Serialize)]
        struct View<'a> {
            doc: &'a Doc,
            comments: &'a [CommentThread],
        }
        serde_json::to_string(&View {
            doc: self,
            comments,
        })
        .expect("valid document view")
    }
}
