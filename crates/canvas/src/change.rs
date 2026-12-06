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

// The element records, edit sizes and issues are the html module's (CANVAS-EL-034,
// CANVAS-AGENT-005, -024), so that each crosses to TypeScript once.
pub use crate::html::{EditKind, EditSize, ElementChanges, Issue, RenamedId as HtmlIdRename};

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
        let size = crate::html::edit_size(&doc, &after);
        assert_eq!(size.kind, EditKind::Tweak);
        // The colours share their last `e`.
        assert_eq!(size.prefix + size.suffix, size.before - 5);

        let size = crate::html::edit_size(&"x".repeat(100), &("x".repeat(100) + &"y".repeat(1000)));
        assert_eq!((size.prefix, size.suffix), (100, 0));
        assert_eq!(size.kind, EditKind::Rewrite);

        let size = crate::html::edit_size("<p>one two three</p>", "<div>zzz yyy</div>");
        assert_eq!(size.kind, EditKind::Rewrite);
    }
}
