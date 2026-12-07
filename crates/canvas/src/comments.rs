//! Comment threads on elements, frames and pages (CANVAS-COMMENT).

use std::collections::BTreeMap;
use std::sync::Arc;

use serde::{Deserialize, Serialize};

use crate::apply::Tx;
use crate::change::{ChangeKind, Issue};
use crate::context::Author;
use crate::error::{Error, Result};
use crate::model::State;
use crate::op::{CanvasOp, Op};
use crate::util::{check_id, num, utf16_len};

pub const MAX_TEXT: usize = 4000;
const SNIPPET: usize = 400;

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
pub struct Point {
    #[serde(serialize_with = "num")]
    pub x: f64,
    #[serde(serialize_with = "num")]
    pub y: f64,
}

/// Where a thread is pinned (CANVAS-COMMENT-002).
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum CommentAnchor {
    Element {
        frame: String,
        element: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "tsify", tsify(optional))]
        point: Option<Point>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "tsify", tsify(optional))]
        origin: Option<Point>,
        /// The element's outer HTML when the anchor was set; the engine writes it.
        #[serde(default)]
        #[cfg_attr(feature = "tsify", tsify(optional))]
        snippet: String,
    },
    Frame {
        frame: String,
        #[serde(serialize_with = "num")]
        x: f64,
        #[serde(serialize_with = "num")]
        y: f64,
    },
    Page {
        page: String,
        #[serde(serialize_with = "num")]
        x: f64,
        #[serde(serialize_with = "num")]
        y: f64,
    },
}

impl<'de> Deserialize<'de> for CommentAnchor {
    fn deserialize<D: serde::Deserializer<'de>>(d: D) -> std::result::Result<Self, D::Error> {
        struct V;
        impl<'de> serde::de::Visitor<'de> for V {
            type Value = CommentAnchor;
            fn expecting(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result {
                f.write_str("a comment anchor")
            }
            fn visit_map<A: serde::de::MapAccess<'de>>(
                self,
                mut map: A,
            ) -> std::result::Result<CommentAnchor, A::Error> {
                fn req<T: serde::de::DeserializeOwned, E: serde::de::Error>(
                    v: Option<&serde_json::Value>,
                    name: &'static str,
                ) -> std::result::Result<T, E> {
                    let v = v.ok_or_else(|| E::missing_field(name))?;
                    T::deserialize(v).map_err(E::custom)
                }
                fn opt<T: serde::de::DeserializeOwned, E: serde::de::Error>(
                    v: Option<&serde_json::Value>,
                ) -> std::result::Result<Option<T>, E> {
                    match v {
                        None | Some(serde_json::Value::Null) => Ok(None),
                        Some(v) => T::deserialize(v).map(Some).map_err(E::custom),
                    }
                }
                // Every field as JSON first, then only the kind's own are read, as the tagged
                // derive did: another kind's fields are left alone.
                let mut fields: Vec<(String, serde_json::Value)> = Vec::new();
                while let Some(k) = map.next_key::<String>()? {
                    let v: serde_json::Value = map.next_value()?;
                    fields.retain(|(name, _)| *name != k);
                    fields.push((k, v));
                }
                let take = |name: &str| fields.iter().find(|(k, _)| k == name).map(|(_, v)| v);
                let kind: String = req(take("kind"), "kind")?;
                match kind.as_str() {
                    "element" => Ok(CommentAnchor::Element {
                        frame: req(take("frame"), "frame")?,
                        element: req(take("element"), "element")?,
                        point: opt(take("point"))?,
                        origin: opt(take("origin"))?,
                        snippet: opt(take("snippet"))?.unwrap_or_default(),
                    }),
                    "frame" => Ok(CommentAnchor::Frame {
                        frame: req(take("frame"), "frame")?,
                        x: req(take("x"), "x")?,
                        y: req(take("y"), "y")?,
                    }),
                    "page" => Ok(CommentAnchor::Page {
                        page: req(take("page"), "page")?,
                        x: req(take("x"), "x")?,
                        y: req(take("y"), "y")?,
                    }),
                    other => Err(serde::de::Error::unknown_variant(
                        other,
                        &["element", "frame", "page"],
                    )),
                }
            }
        }
        d.deserialize_map(V)
    }
}

impl CommentAnchor {
    pub fn frame_id(&self) -> Option<&str> {
        match self {
            Self::Element { frame, .. } | Self::Frame { frame, .. } => Some(frame),
            Self::Page { .. } => None,
        }
    }

    pub fn page_id(&self) -> Option<&str> {
        match self {
            Self::Page { page, .. } => Some(page),
            _ => None,
        }
    }

    /// The anchor with the parts the engine writes ignored, for comparing.
    fn same_place(&self, other: &Self) -> bool {
        match (self, other) {
            (
                Self::Element {
                    frame,
                    element,
                    point,
                    origin,
                    ..
                },
                Self::Element {
                    frame: f2,
                    element: e2,
                    point: p2,
                    origin: o2,
                    ..
                },
            ) => frame == f2 && element == e2 && point == p2 && origin == o2,
            _ => self == other,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
#[serde(rename_all = "camelCase")]
pub struct Message {
    pub id: String,
    pub author: Author,
    pub text: String,
    pub at: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub edited_at: Option<u64>,
}

/// A thread (CANVAS-COMMENT-001), as the file keeps it.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
#[serde(rename_all = "camelCase")]
pub struct Thread {
    pub id: String,
    pub anchor: CommentAnchor,
    pub resolved: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub resolved_by: Option<Author>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub resolved_at: Option<u64>,
    pub messages: Vec<Message>,
}

/// A thread as the reads give it: with its page, whether its element is gone, and a label.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
#[serde(rename_all = "camelCase")]
pub struct ThreadView {
    #[serde(flatten)]
    pub thread: Thread,
    pub page: Option<String>,
    pub detached: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub label: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
#[serde(rename_all = "lowercase")]
pub enum StatusFilter {
    #[default]
    All,
    Active,
    Resolved,
}

#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
pub struct CommentsQuery {
    #[serde(default)]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub page: Option<String>,
    #[serde(default)]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub frame: Option<String>,
    #[serde(default)]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub status: Option<StatusFilter>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
pub struct CommentCount {
    pub active: usize,
    pub resolved: usize,
}

pub(crate) fn check_text(text: &str) -> Result<()> {
    if text.trim().is_empty() {
        return Err(Error::invalid("a comment has text"));
    }
    if utf16_len(text) > MAX_TEXT {
        return Err(Error::invalid(format!(
            "a comment is at most {MAX_TEXT} characters"
        )));
    }
    Ok(())
}

fn check_point(p: Point) -> Result<()> {
    if !p.x.is_finite() || !p.y.is_finite() {
        return Err(Error::invalid("a point's coordinates are finite"));
    }
    Ok(())
}

/// A stored anchor's limits, as the file needs them: finite points, an element id, a snippet
/// of at most 400 characters.
pub(crate) fn check_stored_anchor(anchor: &CommentAnchor) -> Result<()> {
    match anchor {
        CommentAnchor::Element {
            element,
            point,
            origin,
            snippet,
            ..
        } => {
            if crate::html::parse_element_id(element).is_none() {
                return Err(Error::invalid(format!("{element:?} is not an element id")));
            }
            for p in point.iter().chain(origin) {
                check_point(*p)?;
            }
            if snippet.chars().count() > 400 {
                return Err(Error::invalid(
                    "an anchor's snippet is at most 400 characters",
                ));
            }
        }
        CommentAnchor::Frame { x, y, .. } | CommentAnchor::Page { x, y, .. } => {
            check_point(Point { x: *x, y: *y })?;
        }
    }
    Ok(())
}

/// The snippet of an element's outer HTML: 400 characters at most, 397 and `…` when cut.
pub fn snippet(html: &str) -> String {
    if utf16_len(html) <= SNIPPET {
        return html.to_owned();
    }
    crate::util::fit_with_suffix(html, "…", SNIPPET)
}

impl State {
    /// The page a thread is on: its frame's, or its own.
    pub fn thread_page(&self, thread: &Thread) -> Option<String> {
        match &thread.anchor {
            CommentAnchor::Page { page, .. } => Some(page.clone()),
            anchor => anchor
                .frame_id()
                .and_then(|f| self.frame(f))
                .map(|f| f.page.clone()),
        }
    }

    /// Whether an element thread's element is gone (CANVAS-COMMENT-003).
    pub fn detached(&self, thread: &Thread) -> bool {
        match &thread.anchor {
            CommentAnchor::Element { frame, element, .. } => self
                .frame(frame)
                .is_none_or(|f| !self.has_element(&f.id, element)),
            _ => false,
        }
    }

    pub fn thread_index(&self, message: &str) -> Option<usize> {
        self.comments
            .iter()
            .position(|t| t.messages.iter().any(|m| m.id == message))
    }

    pub fn thread_view(&self, thread: &Thread) -> ThreadView {
        let label = match &thread.anchor {
            CommentAnchor::Element { frame, element, .. } => self.element_label(frame, element),
            _ => None,
        };
        ThreadView {
            thread: thread.clone(),
            page: self.thread_page(thread),
            detached: self.detached(thread),
            label,
        }
    }

    pub fn comments_read(&self, query: &CommentsQuery) -> Vec<ThreadView> {
        let status = query.status.unwrap_or_default();
        self.comments
            .iter()
            .filter(|t| match status {
                StatusFilter::All => true,
                StatusFilter::Active => !t.resolved,
                StatusFilter::Resolved => t.resolved,
            })
            .filter(|t| {
                query
                    .frame
                    .as_deref()
                    .is_none_or(|f| t.anchor.frame_id() == Some(f))
            })
            .filter(|t| {
                query
                    .page
                    .as_deref()
                    .is_none_or(|p| self.thread_page(t).as_deref() == Some(p))
            })
            .map(|t| self.thread_view(t))
            .collect()
    }

    pub fn comment_counts(&self) -> BTreeMap<String, CommentCount> {
        let mut counts: BTreeMap<String, CommentCount> = BTreeMap::new();
        for thread in &self.comments {
            if let Some(page) = self.thread_page(thread) {
                let entry = counts.entry(page).or_default();
                if thread.resolved {
                    entry.resolved += 1;
                } else {
                    entry.active += 1;
                }
            }
        }
        counts
    }
}

impl Tx<'_> {
    /// Checks an anchor and writes its snippet.
    fn anchor(&self, anchor: CommentAnchor) -> Result<CommentAnchor> {
        Ok(match anchor {
            CommentAnchor::Element {
                frame,
                element,
                point,
                origin,
                ..
            } => {
                let mut meter = self.s.meter();
                let (_, d, node) = self.s.element_node(&frame, &element, &mut meter)?;
                if !crate::doc::in_body(d, node) {
                    return Err(Error::invalid(
                        "an element comment is on an element in the body; comment on the frame instead",
                    ));
                }
                for p in point.iter().chain(origin.iter()) {
                    check_point(*p)?;
                }
                let snippet = snippet(
                    &d.element_html(node, crate::html::Form::Source, false, None)
                        .unwrap_or_default(),
                );
                CommentAnchor::Element {
                    frame,
                    element,
                    point,
                    origin,
                    snippet,
                }
            }
            CommentAnchor::Frame { frame, x, y } => {
                self.s
                    .frame(&frame)
                    .ok_or_else(|| Error::not_found("frame", &frame))?;
                check_point(Point { x, y })?;
                CommentAnchor::Frame { frame, x, y }
            }
            CommentAnchor::Page { page, x, y } => {
                self.s
                    .page(&page)
                    .ok_or_else(|| Error::not_found("page", &page))?;
                check_point(Point { x, y })?;
                CommentAnchor::Page { page, x, y }
            }
        })
    }

    fn comment_change(&self, kind: ChangeKind, thread: &Thread) -> crate::change::Change {
        let mut change = self.change(kind).id(&thread.id);
        change.page = self.s.thread_page(thread);
        change.frame = thread.anchor.frame_id().map(str::to_owned);
        change
    }

    fn thread_of(&self, message: &str) -> Result<usize> {
        self.s
            .thread_index(message)
            .ok_or_else(|| Error::not_found("comment", message))
    }

    fn new_message_id(&self, id: &str) -> Result<()> {
        check_id(id)?;
        if self.s.id_in_use(id) {
            return Err(Error::duplicate_id(id));
        }
        Ok(())
    }

    /// The reverse of a change to a thread's resolution: it put back as it was.
    fn resolution_back(thread: &Thread) -> Op {
        Op::Canvas(CanvasOp::RestoreResolution {
            comment: thread.id.clone(),
            resolved: thread.resolved,
            resolved_by: thread.resolved_by.clone(),
            resolved_at: thread.resolved_at,
        })
    }

    pub fn add_comment(&mut self, id: &str, anchor: CommentAnchor, text: &str) -> Result<()> {
        self.new_message_id(id)?;
        check_text(text)?;
        let anchor = self.anchor(anchor)?;
        let thread = Thread {
            id: id.into(),
            anchor,
            resolved: false,
            resolved_by: None,
            resolved_at: None,
            messages: vec![Message {
                id: id.into(),
                author: self.cx.author.clone(),
                text: text.into(),
                at: self.cx.at,
                edited_at: None,
            }],
        };
        let change = self.comment_change(ChangeKind::CommentCreated, &thread);
        self.s.comments.push(Arc::new(thread));
        self.record(change);
        self.undo(CanvasOp::DeleteComment { comment: id.into() });
        Ok(())
    }

    pub fn reply_comment(&mut self, comment: &str, id: &str, text: &str) -> Result<()> {
        let index = self.thread_of(comment)?;
        if self.s.comments[index].id != comment {
            return Err(Error::not_found("comment", comment));
        }
        self.new_message_id(id)?;
        check_text(text)?;
        // The reverse takes off this reply only, and puts back a resolution it reopened.
        let mut undo = vec![Op::Canvas(CanvasOp::DeleteComment {
            comment: id.to_owned(),
        })];
        if self.s.comments[index].resolved {
            undo.push(Self::resolution_back(&self.s.comments[index]));
        }
        let thread = Arc::make_mut(&mut self.s.comments[index]);
        thread.messages.push(Message {
            id: id.into(),
            author: self.cx.author.clone(),
            text: text.into(),
            at: self.cx.at,
            edited_at: None,
        });
        let reopened = thread.resolved;
        thread.resolved = false;
        thread.resolved_by = None;
        thread.resolved_at = None;
        let thread = self.s.comments[index].clone();
        let change = self.comment_change(ChangeKind::CommentChanged, &thread);
        self.record(change);
        if reopened {
            let change = self.comment_change(ChangeKind::CommentReopened, &thread);
            self.record(change);
        }
        self.undo_all(undo);
        Ok(())
    }

    /// `editComment`; with `expect` (a reverse's guard), refused with `conflict` unless the
    /// message's text is that now.
    pub fn edit_comment(&mut self, comment: &str, text: &str, expect: Option<&str>) -> Result<()> {
        let index = self.thread_of(comment)?;
        check_text(text)?;
        let at = self.cx.at;
        let thread = Arc::make_mut(&mut self.s.comments[index]);
        let message = thread
            .messages
            .iter_mut()
            .find(|m| m.id == comment)
            .ok_or_else(|| Error::not_found("comment", comment))?;
        if let Some(expect) = expect
            && message.text != expect
        {
            return Err(Error::conflict(format!(
                "comment {comment:?} was edited since; its text is not what this undo replaces"
            )));
        }
        if message.text == text {
            return Ok(());
        }
        let undo = Op::Canvas(CanvasOp::EditComment {
            comment: comment.to_owned(),
            text: message.text.clone(),
            expect: Some(text.to_owned()),
        });
        message.text = text.into();
        message.edited_at = Some(at);
        let thread = self.s.comments[index].clone();
        let change = self.comment_change(ChangeKind::CommentChanged, &thread);
        self.record(change);
        self.undo(undo);
        Ok(())
    }

    pub fn delete_comment(&mut self, comment: &str) -> Result<()> {
        let index = self.thread_of(comment)?;
        let undo;
        if self.s.comments[index].id == comment {
            let thread = self.s.comments.remove(index);
            undo = Op::Canvas(CanvasOp::RestoreComments {
                threads: vec![(*thread).clone()],
                indexes: Some(vec![index]),
            });
            let change = self.comment_change(ChangeKind::CommentDeleted, &thread);
            self.record(change);
        } else {
            let thread = Arc::make_mut(&mut self.s.comments[index]);
            let at = thread
                .messages
                .iter()
                .position(|m| m.id == comment)
                .ok_or_else(|| Error::not_found("comment", comment))?;
            let message = thread.messages.remove(at);
            undo = Op::Canvas(CanvasOp::PutMessage {
                comment: thread.id.clone(),
                index: at,
                message,
            });
            let thread = self.s.comments[index].clone();
            let change = self.comment_change(ChangeKind::CommentChanged, &thread);
            self.record(change);
        }
        self.undo(undo);
        Ok(())
    }

    pub fn resolve_thread(&mut self, comment: &str, resolved: bool) -> Result<()> {
        let index = self.thread_of(comment)?;
        if self.s.comments[index].resolved == resolved {
            return Ok(());
        }
        let undo = Self::resolution_back(&self.s.comments[index]);
        let author = self.cx.author.clone();
        let at = self.cx.at;
        let thread = Arc::make_mut(&mut self.s.comments[index]);
        thread.resolved = resolved;
        thread.resolved_by = resolved.then_some(author);
        thread.resolved_at = resolved.then_some(at);
        let thread = self.s.comments[index].clone();
        let kind = if resolved {
            ChangeKind::CommentResolved
        } else {
            ChangeKind::CommentReopened
        };
        let change = self.comment_change(kind, &thread);
        self.record(change);
        self.undo(undo);
        Ok(())
    }

    /// `moveComment`; with `expect` (a reverse's guard), refused with `conflict` unless the
    /// thread is there now.
    pub fn move_comment(
        &mut self,
        comment: &str,
        anchor: CommentAnchor,
        expect: Option<&CommentAnchor>,
    ) -> Result<()> {
        let index = self.thread_of(comment)?;
        if let Some(expect) = expect
            && self.s.comments[index].anchor != *expect
        {
            return Err(Error::conflict(format!(
                "comment {comment:?} was moved since; it is not where this undo moves it from"
            )));
        }
        if self.s.comments[index].anchor.same_place(&anchor) {
            return Ok(());
        }
        let anchor = self.anchor(anchor)?;
        let undo = Op::Canvas(CanvasOp::MoveComment {
            comment: comment.to_owned(),
            anchor: self.s.comments[index].anchor.clone(),
            expect: Some(anchor.clone()),
        });
        Arc::make_mut(&mut self.s.comments[index]).anchor = anchor;
        let thread = self.s.comments[index].clone();
        let change = self.comment_change(ChangeKind::CommentChanged, &thread);
        self.record(change);
        self.undo(undo);
        Ok(())
    }

    /// Puts whole threads back as they were. A thread whose id is a thread of the canvas
    /// replaces it (spec: recorded as `comment.changed`); others are added, at `indexes` when
    /// given.
    pub fn restore_comments(
        &mut self,
        threads: Vec<Thread>,
        indexes: Option<&[usize]>,
    ) -> Result<()> {
        let mut undo = Vec::new();
        let mut added = Vec::new();
        for (n, thread) in threads.into_iter().enumerate() {
            if thread.messages.first().is_none_or(|m| m.id != thread.id) {
                return Err(Error::invalid("a thread's id is its first message's"));
            }
            for message in &thread.messages {
                check_text(&message.text)?;
                message.author.check()?;
            }
            match thread.anchor.frame_id() {
                Some(frame) if self.s.frame(frame).is_none() => {
                    return Err(Error::not_found("frame", frame));
                }
                _ => {}
            }
            if let Some(page) = thread.anchor.page_id()
                && self.s.page(page).is_none()
            {
                return Err(Error::not_found("page", page));
            }
            if let Some(i) = self.s.comments.iter().position(|t| t.id == thread.id) {
                if *self.s.comments[i] == thread {
                    continue;
                }
                // Putting a thread back never overwrites one that is there.
                return Err(Error::conflict(format!(
                    "thread {:?} is there again; it cannot be put back over it",
                    thread.id
                )));
            }
            for message in &thread.messages {
                self.new_message_id(&message.id)?;
            }
            let index = indexes
                .and_then(|ix| ix.get(n).copied())
                .unwrap_or(self.s.comments.len())
                .min(self.s.comments.len());
            let change = self.comment_change(ChangeKind::CommentCreated, &thread);
            added.push(thread.id.clone());
            self.s.comments.insert(index, Arc::new(thread));
            self.record(change);
        }
        for id in added.into_iter().rev() {
            undo.push(Op::Canvas(CanvasOp::DeleteComment { comment: id }));
        }
        self.undo_all(undo);
        Ok(())
    }

    /// `putMessage`: one deleted reply back in its thread.
    pub fn put_message(&mut self, comment: &str, index: usize, message: Message) -> Result<()> {
        let i = self
            .s
            .comments
            .iter()
            .position(|t| t.id == comment)
            .ok_or_else(|| Error::not_found("comment", comment))?;
        check_text(&message.text)?;
        message.author.check()?;
        if self.s.id_in_use(&message.id) {
            return Err(Error::conflict(format!(
                "{:?} is in use again; the reply cannot be put back",
                message.id
            )));
        }
        check_id(&message.id)?;
        let thread = Arc::make_mut(&mut self.s.comments[i]);
        let index = index.clamp(1, thread.messages.len());
        let id = message.id.clone();
        thread.messages.insert(index, message);
        let thread = self.s.comments[i].clone();
        let change = self.comment_change(ChangeKind::CommentChanged, &thread);
        self.record(change);
        self.undo(Op::Canvas(CanvasOp::DeleteComment { comment: id }));
        Ok(())
    }

    /// `restoreResolution`: a thread's resolution put back, if it is still the other way.
    pub fn restore_resolution(
        &mut self,
        comment: &str,
        resolved: bool,
        resolved_by: Option<Author>,
        resolved_at: Option<u64>,
    ) -> Result<()> {
        let i = self
            .s
            .comments
            .iter()
            .position(|t| t.id == comment)
            .ok_or_else(|| Error::not_found("comment", comment))?;
        if self.s.comments[i].resolved == resolved {
            return Err(Error::conflict(format!(
                "thread {comment:?} was {} since",
                if resolved { "resolved" } else { "reopened" }
            )));
        }
        if let Some(by) = &resolved_by {
            by.check()?;
        }
        let undo = Self::resolution_back(&self.s.comments[i]);
        let thread = Arc::make_mut(&mut self.s.comments[i]);
        thread.resolved = resolved;
        thread.resolved_by = if resolved { resolved_by } else { None };
        thread.resolved_at = if resolved { resolved_at } else { None };
        let thread = self.s.comments[i].clone();
        let kind = if resolved {
            ChangeKind::CommentResolved
        } else {
            ChangeKind::CommentReopened
        };
        let change = self.comment_change(kind, &thread);
        self.record(change);
        self.undo(undo);
        Ok(())
    }

    /// Removes the threads whose anchors match, recording `comment.deleted`, and returns the
    /// operation that puts them back (CANVAS-COMMENT-003).
    pub fn remove_threads(&mut self, matches: impl Fn(&CommentAnchor) -> bool) -> Option<Op> {
        let mut threads = Vec::new();
        let mut indexes = Vec::new();
        let mut i = 0;
        let mut original = 0;
        while i < self.s.comments.len() {
            if matches(&self.s.comments[i].anchor) {
                let change =
                    self.comment_change(ChangeKind::CommentDeleted, &self.s.comments[i].clone());
                self.record(change);
                threads.push((*self.s.comments.remove(i)).clone());
                indexes.push(original);
            } else {
                i += 1;
            }
            original += 1;
        }
        if threads.is_empty() {
            return None;
        }
        Some(Op::Canvas(CanvasOp::RestoreComments {
            threads,
            indexes: Some(indexes),
        }))
    }

    /// The issue a batch returns for each thread whose element it removed.
    pub fn anchors_lost(&mut self, before: &State) {
        let lost: Vec<(String, String)> = self
            .s
            .comments
            .iter()
            .filter(|t| {
                // Only element-anchored threads whose frame actually changed can lose their anchor.
                let Some(frame) = t.anchor.frame_id() else {
                    return false;
                };
                if let (Some(a), Some(b)) = (before.frames.get(frame), self.s.frames.get(frame))
                    && std::sync::Arc::ptr_eq(a, b)
                {
                    return false;
                }
                !before.detached(t) && self.s.detached(t)
            })
            .map(|t| (t.id.clone(), t.anchor.frame_id().unwrap_or("").to_owned()))
            .collect();
        for (id, frame) in lost {
            if self.s.frame(&frame).is_none() {
                continue;
            }
            self.issue(Issue {
                frame: Some(frame),
                id: Some(id.clone()),
                ..Issue::new(
                    "comment_anchor_lost",
                    format!("the element thread {id:?} is on was removed"),
                )
            });
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn canvas_comment_002_snippets_are_cut() {
        let long = format!("<p>{}</p>", "x".repeat(500));
        let s = snippet(&long);
        assert_eq!(utf16_len(&s), 400);
        assert!(s.ends_with('…'));
        assert_eq!(snippet("<b>a</b>"), "<b>a</b>");
    }
}
