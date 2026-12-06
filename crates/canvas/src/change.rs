//! What a batch returns: change records (CANVAS-AGENT-002), edit sizes (CANVAS-AGENT-005) and
//! write diagnostics (CANVAS-AGENT-024).

use serde::{Deserialize, Serialize};

use crate::context::{Author, Context};
use crate::op::Op;

/// Exactly one of the kinds of CANVAS-AGENT-002's table.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
pub enum ChangeKind {
    #[serde(rename = "canvas.changed")]
    CanvasChanged,
    #[serde(rename = "page.created")]
    PageCreated,
    #[serde(rename = "page.changed")]
    PageChanged,
    #[serde(rename = "page.moved")]
    PageMoved,
    #[serde(rename = "page.deleted")]
    PageDeleted,
    #[serde(rename = "frame.created")]
    FrameCreated,
    #[serde(rename = "frame.deleted")]
    FrameDeleted,
    #[serde(rename = "frame.meta")]
    FrameMeta,
    #[serde(rename = "frame.order")]
    FrameOrder,
    #[serde(rename = "frame.restored")]
    FrameRestored,
    #[serde(rename = "frame.html")]
    FrameHtml,
    #[serde(rename = "frame.approval")]
    FrameApproval,
    #[serde(rename = "stream.started")]
    StreamStarted,
    #[serde(rename = "stream.ended")]
    StreamEnded,
    #[serde(rename = "version.saved")]
    VersionSaved,
    #[serde(rename = "version.dropped")]
    VersionDropped,
    #[serde(rename = "guide.created")]
    GuideCreated,
    #[serde(rename = "guide.changed")]
    GuideChanged,
    #[serde(rename = "guide.deleted")]
    GuideDeleted,
    #[serde(rename = "asset.created")]
    AssetCreated,
    #[serde(rename = "asset.changed")]
    AssetChanged,
    #[serde(rename = "asset.deleted")]
    AssetDeleted,
    #[serde(rename = "font.created")]
    FontCreated,
    #[serde(rename = "font.changed")]
    FontChanged,
    #[serde(rename = "font.deleted")]
    FontDeleted,
    #[serde(rename = "component.created")]
    ComponentCreated,
    #[serde(rename = "component.changed")]
    ComponentChanged,
    #[serde(rename = "component.deleted")]
    ComponentDeleted,
    #[serde(rename = "component.restored")]
    ComponentRestored,
    #[serde(rename = "library.published")]
    LibraryPublished,
    #[serde(rename = "library.pulled")]
    LibraryPulled,
    #[serde(rename = "token.created")]
    TokenCreated,
    #[serde(rename = "token.changed")]
    TokenChanged,
    #[serde(rename = "token.renamed")]
    TokenRenamed,
    #[serde(rename = "token.deleted")]
    TokenDeleted,
    #[serde(rename = "theme.changed")]
    ThemeChanged,
    #[serde(rename = "interaction.created")]
    InteractionCreated,
    #[serde(rename = "interaction.changed")]
    InteractionChanged,
    #[serde(rename = "interaction.deleted")]
    InteractionDeleted,
    #[serde(rename = "flow.changed")]
    FlowChanged,
    #[serde(rename = "comment.created")]
    CommentCreated,
    #[serde(rename = "comment.changed")]
    CommentChanged,
    #[serde(rename = "comment.resolved")]
    CommentResolved,
    #[serde(rename = "comment.reopened")]
    CommentReopened,
    #[serde(rename = "comment.deleted")]
    CommentDeleted,
    #[serde(rename = "link.created")]
    LinkCreated,
    #[serde(rename = "link.changed")]
    LinkChanged,
    #[serde(rename = "link.deleted")]
    LinkDeleted,
    #[serde(rename = "anchor.created")]
    AnchorCreated,
    #[serde(rename = "anchor.changed")]
    AnchorChanged,
    #[serde(rename = "anchor.deleted")]
    AnchorDeleted,
}

impl ChangeKind {
    /// The kinds about a frame, which carry the frame's revision after the batch.
    pub fn is_frame_kind(self) -> bool {
        matches!(
            self,
            Self::FrameCreated
                | Self::FrameMeta
                | Self::FrameOrder
                | Self::FrameRestored
                | Self::FrameHtml
                | Self::FrameApproval
        )
    }
}

/// Why a source changed when it was not an ordinary edit.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
#[serde(rename_all = "lowercase")]
pub enum Cause {
    Token,
    Theme,
    Component,
    Library,
    Link,
    Stream,
    Restore,
}

#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
pub struct HtmlIdRename {
    pub from: String,
    pub to: String,
}

/// The elements a `frame.html` record names.
#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
#[serde(rename_all = "camelCase")]
pub struct ElementChanges {
    pub added: Vec<String>,
    pub removed: Vec<String>,
    pub changed: Vec<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub renamed_html_ids: Vec<HtmlIdRename>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
#[serde(rename_all = "lowercase")]
pub enum EditKind {
    Tweak,
    Rewrite,
}

/// CANVAS-AGENT-005, in UTF-16 code units.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
pub struct EditSize {
    pub before: usize,
    pub after: usize,
    pub prefix: usize,
    pub suffix: usize,
    pub kind: EditKind,
}

impl EditSize {
    pub fn of(before: &str, after: &str) -> Self {
        let a: Vec<u16> = before.encode_utf16().collect();
        let b: Vec<u16> = after.encode_utf16().collect();
        let prefix = a.iter().zip(&b).take_while(|(x, y)| x == y).count();
        let suffix = a[prefix..]
            .iter()
            .rev()
            .zip(b[prefix..].iter().rev())
            .take_while(|(x, y)| x == y)
            .count();
        let kept = (prefix + suffix) * 2;
        let kind = if kept >= b.len() && kept >= a.len() {
            EditKind::Tweak
        } else {
            EditKind::Rewrite
        };
        Self {
            before: a.len(),
            after: b.len(),
            prefix,
            suffix,
            kind,
        }
    }
}

/// One change record.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
#[serde(rename_all = "camelCase")]
pub struct Change {
    pub kind: ChangeKind,
    pub at: u64,
    pub author: Author,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub page: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub frame: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub fields: Option<Vec<String>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub elements: Option<ElementChanges>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub size: Option<EditSize>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub cause: Option<Cause>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub revision: Option<u64>,
}

impl Change {
    pub fn new(kind: ChangeKind, context: &Context) -> Self {
        Self {
            kind,
            at: context.at,
            author: context.author.clone(),
            page: None,
            frame: None,
            id: None,
            fields: None,
            elements: None,
            size: None,
            cause: None,
            revision: None,
        }
    }

    #[must_use]
    pub fn page(mut self, page: &str) -> Self {
        self.page = Some(page.to_owned());
        self
    }

    #[must_use]
    pub fn frame(mut self, frame: &str) -> Self {
        self.frame = Some(frame.to_owned());
        self
    }

    #[must_use]
    pub fn id(mut self, id: &str) -> Self {
        self.id = Some(id.to_owned());
        self
    }

    #[must_use]
    pub fn fields(mut self, fields: Vec<String>) -> Self {
        self.fields = Some(fields);
        self
    }
}

/// A warning that did not refuse the batch.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
pub struct Issue {
    pub code: String,
    pub message: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub frame: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub element: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub id: Option<String>,
}

impl Issue {
    pub fn new(code: &str, message: impl Into<String>) -> Self {
        Self {
            code: code.to_owned(),
            message: message.into(),
            frame: None,
            element: None,
            id: None,
        }
    }
}

/// What a successful `apply` returns.
#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
#[serde(rename_all = "camelCase")]
pub struct Applied {
    pub reverse: Vec<Op>,
    pub changes: Vec<Change>,
    pub issues: Vec<Issue>,
    /// CANVAS-AGENT-019: the batch that puts a closed stream's frame back to its base.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub stream_reverse: Option<Vec<Op>>,
}

/// What `check` returns (CANVAS-AGENT-007): `{ ok: true, changes, issues }` or
/// `{ ok: false, code, message, details? }`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(untagged)]
pub enum Checked {
    Ok {
        ok: bool,
        changes: Vec<Change>,
        issues: Vec<Issue>,
    },
    Refused {
        ok: bool,
        code: String,
        message: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        details: Option<serde_json::Value>,
    },
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn canvas_agent_005_edit_sizes() {
        let doc = "a".repeat(5000) + "#2743ee" + &"b".repeat(5000);
        let after = "a".repeat(5000) + "#e8432e" + &"b".repeat(5000);
        let size = EditSize::of(&doc, &after);
        assert_eq!(size.kind, EditKind::Tweak);
        // The colours share their last `e`.
        assert_eq!(size.prefix + size.suffix, size.before - 5);

        let size = EditSize::of(&"x".repeat(100), &("x".repeat(100) + &"y".repeat(1000)));
        assert_eq!((size.prefix, size.suffix), (100, 0));
        assert_eq!(size.kind, EditKind::Rewrite);

        let size = EditSize::of("<p>one two three</p>", "<div>zzz yyy</div>");
        assert_eq!(size.kind, EditKind::Rewrite);
    }
}
