//! Comment threads anchored to document text, a first message and replies, open
//! or resolved. IDs and times are the caller's: the engine reads no clock.

use serde::{Deserialize, Serialize};

use crate::{Comment, Document, Error};

/// A comment thread on a text range. Its ID is its first message's.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CommentThread {
    pub id: String,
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

pub(crate) fn check_comment(comment: &Comment) -> Result<(), Error> {
    check_message(Some(&comment.author), &comment.text, comment.at)
}

fn check_message(author: Option<&str>, text: &str, at: f64) -> Result<(), Error> {
    usual_base::validate::check_comment_message(
        author,
        text,
        at,
        "comment text exceeds 32767 characters",
    )
    .map_err(Error::InvalidComment)
}

/// Locate a message in the document’s comment threads.
struct Found {
    thread: usize,
    message: usize,
}

impl Document {
    fn find_comment(&self, id: &str) -> Option<Found> {
        self.comments.iter().enumerate().find_map(|(thread, t)| {
            t.messages
                .iter()
                .position(|m| m.id == id)
                .map(|message| Found { thread, message })
        })
    }
    fn comment_or_err(&self, id: &str) -> Result<Found, Error> {
        self.find_comment(id).ok_or_else(|| Error::UnknownObject {
            kind: "comment",
            id: id.to_owned(),
        })
    }

    pub(crate) fn check_new_comment_id(&self, id: &str) -> Result<(), Error> {
        crate::validate::check_id(id)?;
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
        range: crate::DocRange,
        message: Comment,
    ) -> Result<(), Error> {
        crate::doc::review::check_range(&self.doc, &range)?;
        self.check_new_comment_id(&message.id)?;
        crate::comments::check_comment(&message)?;
        self.comments.push(CommentThread {
            id: message.id.clone(),
            from: Some(range.from),
            to: Some(range.to),
            deleted: range.deleted,
            resolved: false,
            messages: vec![message],
        });
        Ok(())
    }

    pub(super) fn reply_comment(&mut self, thread: &str, message: Comment) -> Result<(), Error> {
        let found = self.thread(thread)?;
        self.check_new_comment_id(&message.id)?;
        crate::comments::check_comment(&message)?;
        let thread = &mut self.comments[found.thread];
        // Replying to a resolved thread reopens it.
        thread.resolved = false;
        thread.messages.push(message);
        Ok(())
    }

    pub(super) fn edit_comment(&mut self, id: &str, text: String, at: f64) -> Result<(), Error> {
        let found = self.comment_or_err(id)?;
        check_message(None, &text, at)?;
        let message = &mut self.comments[found.thread].messages[found.message];
        message.text = text;
        message.edited_at = Some(at);
        Ok(())
    }

    pub(super) fn delete_comment(&mut self, id: &str) -> Result<(), Error> {
        let found = self.comment_or_err(id)?;
        let comments = &mut self.comments;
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
        self.comments[found.thread].resolved = resolved;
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
}
