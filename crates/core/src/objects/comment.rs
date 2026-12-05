//! Comment threads, as Sheets has them: anchored at a cell, a first message and replies, open
//! or resolved. IDs and times are the caller's: the engine reads no clock.

use serde::{Deserialize, Serialize};

use super::check_time;
use crate::{CellRef, Error, MAX_INPUT_LEN, Workbook};

/// One message of a thread: its first, or a reply.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Comment {
    /// Unique among all comments in the workbook.
    pub id: String,
    /// Who wrote it, as the app names people (a name, an email or a user ID).
    pub author: String,
    pub text: String,
    /// When it was written, in milliseconds since 1970 (JavaScript's `Date.now()`).
    pub at: f64,
    /// When its text was last edited, if it was.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub edited_at: Option<f64>,
}

impl Comment {
    pub(crate) fn check(&self) -> Result<(), Error> {
        check_message(Some(&self.author), &self.text, self.at)
    }
}

/// The stored cell address or text range on which a thread starts.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(untagged, deny_unknown_fields)]
pub enum CommentAnchor {
    Text(crate::DocRange),
    Cell {
        #[serde(deserialize_with = "crate::op::whole_number")]
        row: u32,
        #[serde(deserialize_with = "crate::op::whole_number")]
        col: u32,
    },
}

/// A comment thread at a cell. Its ID is its first message's.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CommentThread {
    pub id: String,
    pub row: u32,
    pub col: u32,
    /// On a page, the element it is on (its `data-uid`), at row 0, column 0 (decision 0024):
    /// kept when the element is taken out.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub element: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub from: Option<crate::DocPlace>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub to: Option<crate::DocPlace>,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub deleted: bool,
    pub resolved: bool,
    /// The first message, then the replies in the order they were added. Never empty.
    pub messages: Vec<Comment>,
}

impl CommentThread {
    pub(crate) fn doc_range(&self) -> Option<crate::DocRange> {
        Some(crate::DocRange {
            from: self.from.clone()?,
            to: self.to.clone()?,
            deleted: self.deleted,
        })
    }

    pub(crate) fn set_range(&mut self, range: crate::DocRange) {
        self.from = Some(range.from);
        self.to = Some(range.to);
        self.deleted = range.deleted;
    }
}

/// The longest author name a comment keeps.
const MAX_AUTHOR_LEN: usize = 256;

fn check_message(author: Option<&str>, text: &str, at: f64) -> Result<(), Error> {
    if let Some(author) = author
        && (author.trim().is_empty() || author.chars().count() > MAX_AUTHOR_LEN)
    {
        return Err(Error::InvalidComment(
            "a comment's author is 1 to 256 characters",
        ));
    }
    if text.trim().is_empty() {
        return Err(Error::InvalidComment("a comment's text is empty"));
    }
    if text.chars().count() > MAX_INPUT_LEN {
        return Err(Error::InvalidComment(
            "a comment's text is longer than a cell's input may be",
        ));
    }
    if !check_time(at) {
        return Err(Error::InvalidComment(
            "a comment's time is milliseconds since 1970, not negative",
        ));
    }
    Ok(())
}

/// Where a comment is: its sheet, its thread, and its place in the thread's messages.
struct Found {
    sheet: usize,
    thread: usize,
    message: usize,
}

impl Workbook {
    fn find_comment(&self, id: &str) -> Option<Found> {
        self.sheets.iter().enumerate().find_map(|(sheet, data)| {
            data.objects
                .comments
                .iter()
                .enumerate()
                .find_map(|(thread, t)| {
                    t.messages
                        .iter()
                        .position(|m| m.id == id)
                        .map(|message| Found {
                            sheet,
                            thread,
                            message,
                        })
                })
        })
    }

    fn comment_or_err(&self, id: &str) -> Result<Found, Error> {
        self.find_comment(id).ok_or_else(|| Error::UnknownObject {
            kind: "comment",
            id: id.to_owned(),
        })
    }

    pub(crate) fn check_new_comment_id(&self, id: &str) -> Result<(), Error> {
        super::check_id(id)?;
        if self.find_comment(id).is_some() {
            return Err(Error::DuplicateId {
                kind: "comment",
                id: id.to_owned(),
            });
        }
        Ok(())
    }

    pub(super) fn add_comment(
        &mut self,
        sheet: &str,
        anchor: CommentAnchor,
        element: Option<String>,
        message: Comment,
    ) -> Result<(), Error> {
        let index = self.sheet_index(sheet)?;
        let (at, range) = match anchor {
            CommentAnchor::Text(range) => {
                if element.is_some() {
                    return Err(Error::InvalidComment("a document comment is on text"));
                }
                crate::doc::review::check_range(self.doc_of(sheet)?, &range)?;
                (CellRef::new(0, 0)?, Some(range))
            }
            CommentAnchor::Cell { row, col } => (CellRef::new(row, col)?, None),
        };
        if let Some(element) = &element {
            // On a page: on one of its elements, at row 0, column 0 (decision 0024). The element
            // may be taken out later, and the thread stays: a file holds it so.
            self.page(sheet)?;
            if !crate::page::is_element_id(element) {
                return Err(Error::InvalidComment(
                    "an element's ID is 1 to 64 letters, digits, - and _",
                ));
            }
            if at != CellRef::new(0, 0)? {
                return Err(Error::InvalidComment(
                    "a comment on an element is at row 0, column 0",
                ));
            }
        } else if !self.sheets[index].bounds().has(at) {
            return Err(Error::Bounds("a comment's cell must be on the sheet"));
        }
        self.check_new_comment_id(&message.id)?;
        message.check()?;
        self.sheets[index].objects.comments.push(CommentThread {
            id: message.id.clone(),
            row: at.row,
            col: at.col,
            element,
            from: range.as_ref().map(|r| r.from.clone()),
            deleted: range.as_ref().is_some_and(|r| r.deleted),
            to: range.map(|r| r.to),
            resolved: false,
            messages: vec![message],
        });
        Ok(())
    }

    pub(super) fn reply_comment(&mut self, thread: &str, message: Comment) -> Result<(), Error> {
        let found = self.thread(thread)?;
        self.check_new_comment_id(&message.id)?;
        message.check()?;
        let thread = &mut self.sheets[found.sheet].objects.comments[found.thread];
        // Replying to a resolved thread reopens it, as in Sheets' comment history.
        thread.resolved = false;
        thread.messages.push(message);
        Ok(())
    }

    pub(super) fn edit_comment(&mut self, id: &str, text: String, at: f64) -> Result<(), Error> {
        let found = self.comment_or_err(id)?;
        check_message(None, &text, at)?;
        let message =
            &mut self.sheets[found.sheet].objects.comments[found.thread].messages[found.message];
        message.text = text;
        message.edited_at = Some(at);
        Ok(())
    }

    pub(super) fn delete_comment(&mut self, id: &str) -> Result<(), Error> {
        let found = self.comment_or_err(id)?;
        let comments = &mut self.sheets[found.sheet].objects.comments;
        if found.message == 0 {
            // A thread's first message is the thread: deleting it deletes the replies too.
            comments.remove(found.thread);
        } else {
            comments[found.thread].messages.remove(found.message);
        }
        Ok(())
    }

    pub(super) fn resolve_thread(&mut self, thread: &str, resolved: bool) -> Result<(), Error> {
        let found = self.thread(thread)?;
        self.sheets[found.sheet].objects.comments[found.thread].resolved = resolved;
        Ok(())
    }

    fn thread(&self, id: &str) -> Result<Found, Error> {
        match self.find_comment(id) {
            Some(found) if found.message == 0 => Ok(found),
            _ => Err(Error::UnknownObject {
                kind: "comment thread",
                id: id.to_owned(),
            }),
        }
    }

    /// The comment threads on a sheet, by their cells in row and then column order, threads
    /// at the same cell in the order they were added.
    ///
    /// # Errors
    ///
    /// [`Error::UnknownSheet`] when no sheet has the ID.
    pub fn comments(&self, sheet: &str) -> Result<Vec<CommentThread>, Error> {
        let mut threads = self.sheet(sheet)?.objects.comments.clone();
        threads.sort_by_key(|t| (t.row, t.col));
        Ok(threads)
    }
}
