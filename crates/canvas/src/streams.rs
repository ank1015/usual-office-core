//! Streams (CANVAS-AGENT-016 to -020) and frame approval (CANVAS-AGENT-025).

use std::sync::Arc;

use crate::apply::Tx;
use crate::change::{Cause, ChangeKind, Issue};
use crate::context::{Author, AuthorKind};
use crate::doc::{self, element_id};
use crate::error::{Error, Result};
use crate::model::{Approval, ApprovalStatus, Stream, VersionReason};
use crate::op::{ApprovalChoice, CanvasOp, Op};

pub const MAX_CHUNK: usize = 1_000_000;

/// The last `n` characters of a text.
fn tail(text: &str, n: usize) -> &str {
    let mut start = text.len();
    for (count, (i, _)) in text.char_indices().rev().enumerate() {
        if count == n {
            break;
        }
        start = i;
    }
    &text[start..]
}

impl Tx<'_> {
    fn ids_of(&self, frame: &str) -> (String, Vec<String>) {
        let f = self.s.frame(frame).expect("checked by the caller");
        (
            f.doc.source().to_owned(),
            f.doc.ids().iter().map(|&n| element_id(n)).collect(),
        )
    }

    /// The escaped-HTML decision and the inline-data check for one chunk.
    fn stream_chunk(&mut self, frame: &str, chunk: &str) -> Result<String> {
        if chunk.len() > MAX_CHUNK {
            return Err(Error::too_large(format!(
                "a stream chunk is at most {MAX_CHUNK} bytes"
            )));
        }
        self.written(chunk)?;
        let source = self
            .s
            .frame(frame)
            .expect("checked")
            .doc
            .source()
            .to_owned();
        let stream = self.s.streams.get_mut(frame).expect("checked");
        if stream.escaped.is_none() && !chunk.is_empty() {
            stream.escaped = Some(doc::repair_escaped(chunk).is_some());
            if stream.escaped == Some(true) {
                self.issue(Issue {
                    frame: Some(frame.to_owned()),
                    ..Issue::new(
                        "escaped_html_repaired",
                        "the stream's HTML was escaped; it is decoded",
                    )
                });
            }
        }
        let stream = &self.s.streams[frame];
        let chunk = if stream.escaped == Some(true) {
            doc::decode_escaped(chunk)
        } else {
            chunk.to_owned()
        };
        let submitted = format!("{}{chunk}", tail(&source, 4096));
        doc::check_inline_data(&submitted, &stream.held)?;
        Ok(chunk)
    }

    pub fn begin_stream(&mut self, frame: &str, chunk: Option<&str>) -> Result<()> {
        let f = self
            .s
            .frame(frame)
            .ok_or_else(|| Error::not_found("frame", frame))?;
        if f.locked {
            return Err(Error::locked(frame));
        }
        if let Some(stream) = self.s.streams.get(frame) {
            return Err(Error::conflict(format!(
                "{} is already streaming this frame",
                stream.owner.name
            )));
        }
        let page = f.page.clone();
        let (base_html, base_ids) = self.ids_of(frame);
        let base_runs = f.doc.runs();
        self.s.streams.insert(
            frame.to_owned(),
            Stream {
                owner: self.cx.author.clone(),
                started_at: self.cx.at,
                last_at: self.cx.at,
                held: Arc::new(base_html.clone()),
                base_html: base_html.clone(),
                base_ids: base_runs,
                escaped: None,
                pending: Vec::new(),
            },
        );
        let chunk = self.stream_chunk(frame, chunk.unwrap_or(""))?;
        self.save_version(frame, VersionReason::Replace, None);
        let change = self
            .change(ChangeKind::StreamStarted)
            .page(&page)
            .frame(frame);
        self.record(change);
        self.edit_doc(frame, None, true, |doc| doc.set_document(&chunk, None))?;
        self.undo(Op::set_document(frame, &base_html, Some(base_ids)));
        Ok(())
    }

    fn owned_stream(&self, frame: &str) -> Result<&Stream> {
        self.s
            .frame(frame)
            .ok_or_else(|| Error::not_found("frame", frame))?;
        self.s
            .streams
            .get(frame)
            .ok_or_else(|| Error::new("no_stream", format!("frame {frame:?} has no open stream")))
    }

    fn append_chunk(&mut self, frame: &str, chunk: &str) -> Result<()> {
        if self.s.frame(frame).is_some_and(|f| f.locked) {
            return Err(Error::locked(frame));
        }
        let chunk = self.stream_chunk(frame, chunk)?;
        let (old_html, old_ids) = self.ids_of(frame);
        self.edit_doc(frame, Some(Cause::Stream), true, |doc| {
            doc.append(&chunk);
            Ok(())
        })?;
        self.s.streams.get_mut(frame).expect("checked").last_at = self.cx.at;
        self.undo(Op::set_document(frame, &old_html, Some(old_ids)));
        Ok(())
    }

    pub fn append_stream(&mut self, frame: &str, chunk: &str) -> Result<()> {
        let stream = self.owned_stream(frame)?;
        if !stream.owner.same(&self.cx.author) {
            return Err(Error::conflict(format!(
                "{} is streaming this frame",
                stream.owner.name
            )));
        }
        if chunk.is_empty() {
            return Err(Error::invalid("a stream chunk is 1 byte or more"));
        }
        self.append_chunk(frame, chunk)
    }

    pub fn end_stream(
        &mut self,
        frame: &str,
        chunk: Option<&str>,
        if_last_at: Option<f64>,
    ) -> Result<()> {
        let stream = self.owned_stream(frame)?;
        if let Some(last) = if_last_at {
            let last = crate::util::check_time(last)?;
            if last != stream.last_at {
                return Err(Error::conflict(
                    "a chunk arrived since: the stream is not idle",
                ));
            }
        } else if !stream.owner.same(&self.cx.author) {
            return Err(Error::conflict(format!(
                "{} is streaming this frame",
                stream.owner.name
            )));
        }
        if let Some(chunk) = chunk.filter(|c| !c.is_empty()) {
            self.append_chunk(frame, chunk)?;
        }
        self.close_stream(frame)
    }

    /// Settles and closes a frame's stream: deferred rewrites in the order recorded
    /// (CANVAS-AGENT-020), a version of what the stream made, `stream.ended`, and the batch
    /// that puts the base back (CANVAS-AGENT-019).
    pub fn close_stream(&mut self, frame: &str) -> Result<()> {
        let Some(stream) = self.s.streams.remove(frame) else {
            return Ok(());
        };
        let (pre_html, pre_ids) = self.ids_of(frame);
        for rewrite in &stream.pending {
            self.edit_doc(frame, Some(rewrite.cause), false, |doc| {
                (rewrite.run)(doc);
                Ok(())
            })?;
        }
        // SEAM: the whole-document work CANVAS-COMP and CANVAS-TOKEN do at the end of a write.
        self.save_version(frame, VersionReason::Stream, None);
        let page = self.s.frame(frame).expect("checked").page.clone();
        let change = self
            .change(ChangeKind::StreamEnded)
            .page(&page)
            .frame(frame);
        self.record(change);
        if self.s.frame(frame).expect("checked").doc.source() != pre_html {
            self.undo(Op::set_document(frame, &pre_html, Some(pre_ids)));
        }
        let base_ids: Vec<String> = doc::from_runs(&stream.base_ids)
            .into_iter()
            .map(element_id)
            .collect();
        self.push_stream_reverse(Op::set_document(frame, &stream.base_html, Some(base_ids)));
        Ok(())
    }

    // CANVAS-AGENT-025.
    pub fn set_approval(
        &mut self,
        frame: &str,
        status: ApprovalChoice,
        revision: u64,
        on_behalf_of: Option<Author>,
    ) -> Result<()> {
        let f = self
            .s
            .frame(frame)
            .ok_or_else(|| Error::not_found("frame", frame))?;
        if f.locked {
            return Err(Error::locked(frame));
        }
        if self.s.streams.contains_key(frame) {
            return Err(Error::conflict("the frame is being streamed"));
        }
        if f.revision != revision {
            return Err(Error::conflict(format!(
                "frame {frame:?} is at revision {}, not {revision}",
                f.revision
            ))
            .with_details(
                serde_json::json!({ "frames": [{ "frame": frame, "revision": f.revision }] }),
            ));
        }
        let (by, via) = match self.cx.author.kind {
            AuthorKind::Person => {
                if on_behalf_of.is_some() {
                    return Err(Error::invalid(
                        "a person approves for themselves: leave out onBehalfOf",
                    ));
                }
                (self.cx.author.clone(), None)
            }
            AuthorKind::Agent => {
                let person = on_behalf_of.ok_or_else(|| {
                    Error::invalid("an agent approves on behalf of a person: give onBehalfOf")
                })?;
                person.check()?;
                if person.kind != AuthorKind::Person {
                    return Err(Error::invalid("onBehalfOf is a person"));
                }
                (person, Some(self.cx.author.clone()))
            }
        };
        let approval = match status {
            ApprovalChoice::ReadyForDev => Some(Approval {
                status: ApprovalStatus::ReadyForDev,
                by,
                via,
                at: self.cx.at,
                revision,
            }),
            ApprovalChoice::Draft => None,
        };
        self.put_approval(frame, approval);
        Ok(())
    }

    pub fn restore_approval(&mut self, frame: &str, approval: Option<Approval>) -> Result<()> {
        self.s
            .frame(frame)
            .ok_or_else(|| Error::not_found("frame", frame))?;
        if let Some(a) = &approval {
            a.by.check()?;
            if let Some(via) = &a.via {
                via.check()?;
            }
        }
        self.put_approval(frame, approval);
        Ok(())
    }

    fn put_approval(&mut self, frame: &str, approval: Option<Approval>) {
        let f = self.s.frame_mut(frame).expect("checked");
        if f.approval == approval {
            return;
        }
        let old = std::mem::replace(&mut f.approval, approval);
        let page = f.page.clone();
        // spec: an approval is a direct change, which sets updatedBy and updatedAt.
        self.touch(frame, true);
        self.approval_set(frame);
        let change = self
            .change(ChangeKind::FrameApproval)
            .page(&page)
            .frame(frame);
        self.record(change);
        self.undo(CanvasOp::RestoreApproval {
            frame: frame.into(),
            approval: old,
        });
    }
}
