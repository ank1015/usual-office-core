//! A local file holds one document and the threads anchored in its text.
use crate::{Comment, CommentThread, Doc, DocRange, Error, Op, doc};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Document {
    pub(crate) doc: Doc,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub(crate) comments: Vec<CommentThread>,
}

#[derive(Serialize, Deserialize)]
struct File {
    version: u32,
    #[serde(flatten)]
    document: Document,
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
        };
        document.restore_comments(comments)?;
        Ok(document)
    }

    /// Decode a current-version native file for validation with `from_doc`. Other
    /// versions and malformed envelopes use the version-aware diagnostics in `from_json`.
    pub fn decode_v1(json: &str) -> Option<(Doc, Vec<CommentThread>)> {
        // The compatibility reader flattens Document into the envelope, which makes
        // serde buffer the entire tree before decoding it. Read known v1 fields directly.
        #[derive(Deserialize)]
        #[serde(deny_unknown_fields)]
        struct Native {
            version: u32,
            doc: Doc,
            #[serde(default)]
            comments: Vec<CommentThread>,
        }
        let Native {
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
        let invalid = |e: serde_json::Error| Error::InvalidFile(e.to_string());
        let Version { version } = serde_json::from_str(json).map_err(invalid)?;
        if version > 1 {
            return Err(Error::NewerFile { version });
        }
        if version != 1 {
            return Err(Error::InvalidFile("unknown document version".into()));
        }
        let File { document, .. } = serde_json::from_str(json).map_err(invalid)?;
        Self::from_doc(document.doc, document.comments)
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
            #[serde(flatten)]
            document: &'a Document,
        }
        serde_json::to_string(&Saved {
            version: 1,
            document: self,
        })
        .expect("valid document")
    }

    #[must_use]
    pub fn comments(&self) -> &[CommentThread] {
        &self.comments
    }

    fn restore_comments(&mut self, comments: Vec<CommentThread>) -> Result<(), Error> {
        let mut ids = std::collections::BTreeSet::new();
        for thread in &comments {
            let range = thread
                .doc_range()
                .ok_or(Error::InvalidComment("missing text range"))?;
            doc::review::check_range(&self.doc, &range)?;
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
        let mut next = self.clone();
        let mut inverse = Vec::new();
        for op in ops {
            let back = next.apply_one(op)?;
            inverse.push(back);
        }
        let reverse: Vec<Op> = inverse.into_iter().rev().flatten().collect();
        #[cfg(feature = "verify-reverse")]
        {
            let mut restored = next.clone();
            for op in &reverse {
                restored.apply_one(op.clone())?;
            }
            assert_eq!(&restored, self, "the reverse must restore the document");
        }
        *self = next;
        Ok(reverse)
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
            | Op::RestoreComments { .. } => self.comments.clone(),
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
            _ => unreachable!(),
        }
        Ok(if before == self.comments {
            vec![]
        } else {
            vec![Op::RestoreComments { comments: before }]
        })
    }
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
