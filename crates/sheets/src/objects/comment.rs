//! Comment threads, as Sheets has them: anchored at a cell, a first message and replies, open
//! or resolved. IDs and times are the caller's: the engine reads no clock.

use serde::{Deserialize, Serialize};

use crate::{CellRef, Error, Workbook};
pub use usual_base::Comment;

/// A comment thread at a cell. Its ID is its first message's.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CommentThread {
    pub id: String,
    pub row: u32,
    pub col: u32,
    pub resolved: bool,
    /// The first message, then the replies in the order they were added. Never empty.
    pub messages: Vec<Comment>,
}

fn check_message(author: Option<&str>, text: &str, at: f64) -> Result<(), Error> {
    usual_base::validate::check_comment_message(
        author,
        text,
        at,
        "a comment's text is longer than a cell's input may be",
    )
    .map_err(Error::InvalidComment)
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
        at: CellRef,
        message: Comment,
    ) -> Result<(), Error> {
        let index = self.sheet_index(sheet)?;
        if !self.sheets[index].bounds().has(at) {
            return Err(Error::Bounds("a comment's cell must be on the sheet"));
        }
        self.check_new_comment_id(&message.id)?;
        check_message(Some(&message.author), &message.text, message.at)?;
        self.sheets[index].objects.comments.push(CommentThread {
            id: message.id.clone(),
            row: at.row,
            col: at.col,
            resolved: false,
            messages: vec![message],
        });
        Ok(())
    }

    pub(super) fn reply_comment(&mut self, thread: &str, message: Comment) -> Result<(), Error> {
        let found = self.thread(thread)?;
        self.check_new_comment_id(&message.id)?;
        check_message(Some(&message.author), &message.text, message.at)?;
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
        usual_base::sort::sort_by_key(&mut threads, |t| (t.row, t.col));
        Ok(threads)
    }
}
