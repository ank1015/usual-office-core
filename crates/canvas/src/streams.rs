//! Streams (CANVAS-AGENT-016 to -020) and frame approval (CANVAS-AGENT-025).

use std::sync::Arc;

use crate::apply::Tx;
use crate::change::{Cause, ChangeKind, Issue};
use crate::context::{Author, AuthorKind};
use crate::doc::{element_id, from_runs};
use crate::error::{Error, Result};
use crate::html;
use crate::model::{Approval, ApprovalStatus, Stream, VersionReason};
use crate::op::{ApprovalChoice, CanvasOp, Op};

pub const MAX_CHUNK: usize = 1_000_000;

fn no_stream(frame: &str) -> Error {
    Error::new("no_stream", format!("frame {frame:?} has no open stream"))
}

impl Tx<'_> {
    /// The escaped-HTML decision for one chunk (CANVAS-AGENT-023): the first non-empty chunk
    /// decides for the stream.
    fn decoded_chunk(&mut self, frame: &str, chunk: &str) -> Result<String> {
        if chunk.len() > MAX_CHUNK {
            return Err(Error::too_large(format!(
                "a stream chunk is at most {MAX_CHUNK} bytes; send it in smaller chunks"
            )));
        }
        self.written_in(frame, chunk)?;
        let stream = self
            .s
            .streams
            .get_mut(frame)
            .ok_or_else(|| no_stream(frame))?;
        if stream.escaped.is_none() && !chunk.is_empty() {
            stream.escaped = Some(html::looks_escaped(chunk));
            if stream.escaped == Some(true) {
                self.issue(Issue {
                    frame: Some(frame.to_owned()),
                    ..Issue::new(
                        "escaped_html_repaired",
                        "the stream's HTML arrived escaped (&lt;div&gt; where <div> belongs) and is \
                         decoded; send raw markup",
                    )
                });
            }
        }
        let escaped = self.s.streams.get(frame).and_then(|s| s.escaped);
        Ok(if escaped == Some(true) {
            html::decode_escaped(chunk)
        } else {
            chunk.to_owned()
        })
    }

    pub fn begin_stream(&mut self, frame: &str, chunk: Option<&str>) -> Result<()> {
        let f = self
            .s
            .frame(frame)
            .ok_or_else(|| Error::not_found("frame", frame))?;
        if f.locked {
            return Err(crate::error::locked_frame(frame));
        }
        if let Some(stream) = self.s.streams.get(frame) {
            return Err(Error::conflict(format!(
                "{} is already streaming this frame",
                stream.owner.name
            )));
        }
        let page = f.page.clone();
        // The base's forms are what the stream's chunks are checked against (CANVAS-AGENT-021).
        let composed = self.s.composed(frame);
        let base = self.parsed(frame)?.clone();
        let mut held = vec![
            base.source().to_owned(),
            base.frame_html(html::Form::Agent, true, None),
            base.render(&composed.context(None, None, None)).html,
        ];
        held.extend(composed.held());
        self.s.streams.insert(
            frame.to_owned(),
            Stream {
                owner: self.cx.author.clone(),
                started_at: self.cx.at,
                last_at: self.cx.at,
                held: Arc::new(held),
                base_html: base.source().to_owned(),
                base_ids: base.element_id_runs(),
                len16: 0,
                escaped: None,
                pending: Vec::new(),
                ids: self
                    .cx
                    .change
                    .as_deref()
                    .map(|c| html::ChangeIds::stream(c, frame)),
            },
        );
        let chunk = self.decoded_chunk(frame, chunk.unwrap_or(""))?;
        self.save_version(frame, VersionReason::Replace, None);
        let change = self
            .change(ChangeKind::StreamStarted)
            .page(&page)
            .frame(frame);
        self.record(change);
        let stream_held = Arc::clone(&self.s.streams[frame].held);
        let edited = self.edit_doc(frame, None, true, None, |doc, env| {
            let held: Vec<&str> = stream_held.iter().map(String::as_str).collect();
            doc.write_document(
                frame,
                &chunk,
                None,
                env,
                &html::WriteOptions {
                    repair_escaped: false,
                    check_locks: false,
                    inline: html::InlineCheck::Stream {
                        submitted: &chunk,
                        held: &held,
                    },
                    report_fresh: false,
                },
            )
        })?;
        if edited.is_none() {
            // The chunk left the source as it was: the frame streams from here.
            let f = self.s.frame_mut(frame).expect("checked");
            let doc = f.doc.get(&mut self.meter.budget)?.clone();
            let key = self.s.streams[frame].ids;
            let f = self.s.frame_mut(frame).expect("checked");
            f.doc = crate::doc::FrameDoc::streaming(doc, key);
            let len16 = f.doc.source().encode_utf16().count();
            self.s.streams.get_mut(frame).expect("opened").len16 = len16;
        }
        Ok(())
    }

    fn owned_stream(&self, frame: &str) -> Result<&Stream> {
        self.s
            .frame(frame)
            .ok_or_else(|| Error::not_found("frame", frame))?;
        self.s.streams.get(frame).ok_or_else(|| no_stream(frame))
    }

    fn append_chunk(&mut self, frame: &str, chunk: &str) -> Result<()> {
        if self.s.frame(frame).is_some_and(|f| f.locked) {
            return Err(crate::error::locked_frame(frame));
        }
        let chunk = self.decoded_chunk(frame, chunk)?;
        let stream = self.s.streams.get(frame).ok_or_else(|| no_stream(frame))?;
        let held = Arc::clone(&stream.held);
        let before16 = stream.len16;
        let f = self
            .s
            .frame_mut(frame)
            .ok_or_else(|| Error::not_found("frame", frame))?;
        let locked = f.locked;
        let before = f.doc.source().len();
        // A frame whose document is not streaming has no stream to go on with.
        let doc = f.doc.stream_mut().ok_or_else(|| no_stream(frame))?;
        let held: Vec<&str> = held.iter().map(String::as_str).collect();
        doc.append(&chunk, locked, Some(&held))?;
        let stream = self
            .s
            .streams
            .get_mut(frame)
            .ok_or_else(|| no_stream(frame))?;
        stream.last_at = self.cx.at;
        stream.len16 = before16 + chunk.encode_utf16().count();
        self.appended(frame, before, before16);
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
            return Err(Error::invalid("a stream chunk is 1–1,000,000 bytes"));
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
        let owner = stream.owner.same(&self.cx.author);
        if let Some(last) = if_last_at {
            let last = crate::util::check_time(last)?;
            if last != stream.last_at {
                return Err(Error::conflict(
                    "a chunk arrived since: the stream is not idle",
                ));
            }
            // Closing an idle stream is not writing into it: only its owner adds a chunk.
            if !owner && chunk.is_some_and(|c| !c.is_empty()) {
                return Err(Error::conflict(format!(
                    "{} is streaming this frame; another author may close it, without a chunk",
                    stream.owner.name
                )));
            }
        } else if !owner {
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
        let f = self.s.frame_mut(frame).expect("a stream's frame");
        f.doc.settle();
        let count = f.doc.element_count();
        // The element limit is not checked per chunk: a stream that went past it has happened,
        // and the frame refuses further writes until it is smaller (CANVAS-EL-035).
        if count > html::limits::ELEMENTS {
            self.issue(Issue {
                frame: Some(frame.to_owned()),
                ..Issue::new(
                    "too_large",
                    format!(
                        "the streamed frame has {count} elements, over the limit of {}",
                        html::limits::ELEMENTS
                    ),
                )
            });
        }
        for rewrite in &stream.pending {
            if let Some(redo) = &rewrite.redo {
                self.redo(frame, rewrite.cause, redo)?;
                continue;
            }
            self.edit_doc(frame, Some(rewrite.cause), false, None, |doc, env| {
                (rewrite.run)(doc, env)
            })?;
        }
        // The whole-document work of a write: the short forms the stream wrote are expanded
        // (CANVAS-COMP-027).
        self.expand_written(frame)?;
        self.save_version(frame, VersionReason::Stream, None);
        let page = self.s.frame(frame).expect("checked").page.clone();
        let change = self
            .change(ChangeKind::StreamEnded)
            .page(&page)
            .frame(frame);
        self.record(change);
        let base_ids: Vec<String> = from_runs(&stream.base_ids)
            .into_iter()
            .map(element_id)
            .collect();
        // Guarded: refused unless the frame is still as the stream left it.
        let mut meter = self.s.meter();
        let guard = html::state_guard(frame, self.s.read_doc(frame, &mut meter)?.1);
        self.push_stream_reverse(Op::from(guard));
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
            return Err(crate::error::locked_frame(frame));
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

impl Tx<'_> {
    /// `truncateSource`: a stream chunk taken off again (the reverse of an append).
    /// `truncateSource`: a stream chunk taken off the end of the frame's source, only while
    /// the source still ends with exactly that chunk (`conflict` otherwise); never on a locked
    /// frame.
    pub fn truncate_source(&mut self, frame: &str, chunk: &str) -> Result<()> {
        let f = self
            .s
            .frame(frame)
            .ok_or_else(|| Error::not_found("frame", frame))?;
        if f.locked {
            return Err(crate::error::locked_frame(frame));
        }
        let source = f.doc.source();
        if chunk.is_empty() {
            return Ok(());
        }
        if !source.ends_with(chunk) {
            return Err(Error::conflict(
                "the frame no longer ends with the stream chunk this undo takes off",
            ));
        }
        let prefix = source[..source.len() - chunk.len()].to_owned();
        self.edit_doc(frame, Some(Cause::Stream), true, None, |doc, env| {
            crate::design::replace_source(doc, &prefix, env)
        })?;
        Ok(())
    }
}
