//! Every operation `{ type, … }` of spec/canvas, as one `Op`.
//!
//! `Op` reads `type` and routes the operation to the part that owns it: `CanvasOp` for the
//! canvas's own (CANVAS-MODEL, the stream and approval operations of CANVAS-AGENT,
//! CANVAS-COMMENT, CANVAS-LINK, `setFlowStart`), and the `html`, `tokens`, `prototypes` and
//! `components` modules for theirs.

use std::collections::BTreeMap;
use std::sync::Arc;

use serde::{Deserialize, Deserializer, Serialize, Serializer};

use crate::comments::{CommentAnchor, Thread};
use crate::context::Author;
use crate::error::{Error, Result};
use crate::links::{Anchor, Link};
use crate::model::{Approval, Axis, FontFaceInput, FrameRecord};

/// Bytes in an operation (`addAsset`). From JavaScript they cross beside the operations' JSON
/// and are named in it as `{ "$bytes": index }`; an array of numbers is read too. In a change
/// kept in a workbook's log they are named by their asset ID, `{ "asset": "<SHA-256>" }`, the
/// bytes kept apart (CHANGE-ASSET-003); whoever applies it gives them first.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Bytes {
    Data(Arc<Vec<u8>>),
    Pending(usize),
    Asset(String),
}

impl Bytes {
    pub fn data(&self) -> &[u8] {
        match self {
            Self::Data(data) => data,
            Self::Pending(_) | Self::Asset(_) => &[],
        }
    }
}

impl From<Vec<u8>> for Bytes {
    fn from(data: Vec<u8>) -> Self {
        Self::Data(Arc::new(data))
    }
}

impl Serialize for Bytes {
    fn serialize<S: Serializer>(&self, s: S) -> std::result::Result<S::Ok, S::Error> {
        match self {
            Self::Data(data) => s.serialize_bytes(data),
            Self::Pending(index) => {
                use serde::ser::SerializeMap;
                let mut map = s.serialize_map(Some(1))?;
                map.serialize_entry("$bytes", index)?;
                map.end()
            }
            Self::Asset(id) => {
                use serde::ser::SerializeMap;
                let mut map = s.serialize_map(Some(1))?;
                map.serialize_entry("asset", id)?;
                map.end()
            }
        }
    }
}

impl<'de> Deserialize<'de> for Bytes {
    fn deserialize<D: Deserializer<'de>>(d: D) -> std::result::Result<Self, D::Error> {
        struct Visitor;
        impl<'de> serde::de::Visitor<'de> for Visitor {
            type Value = Bytes;
            fn expecting(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result {
                f.write_str("bytes")
            }
            fn visit_bytes<E: serde::de::Error>(self, v: &[u8]) -> std::result::Result<Bytes, E> {
                Ok(v.to_vec().into())
            }
            fn visit_byte_buf<E: serde::de::Error>(
                self,
                v: Vec<u8>,
            ) -> std::result::Result<Bytes, E> {
                Ok(v.into())
            }
            fn visit_seq<A: serde::de::SeqAccess<'de>>(
                self,
                mut seq: A,
            ) -> std::result::Result<Bytes, A::Error> {
                let mut out = Vec::with_capacity(seq.size_hint().unwrap_or(0));
                while let Some(b) = seq.next_element::<u8>()? {
                    out.push(b);
                }
                Ok(out.into())
            }
            fn visit_map<A: serde::de::MapAccess<'de>>(
                self,
                mut map: A,
            ) -> std::result::Result<Bytes, A::Error> {
                let mut index = None;
                let mut asset = None;
                while let Some(key) = map.next_key::<String>()? {
                    if key == "$bytes" {
                        index = Some(map.next_value::<usize>()?);
                    } else if key == "asset" {
                        asset = Some(map.next_value::<String>()?);
                    } else {
                        map.next_value::<serde::de::IgnoredAny>()?;
                    }
                }
                match (index, asset) {
                    (Some(index), _) => Ok(Bytes::Pending(index)),
                    (None, Some(asset)) if is_asset_id(&asset) => Ok(Bytes::Asset(asset)),
                    (None, Some(_)) => Err(serde::de::Error::custom(
                        "an asset ID is the lowercase hex SHA-256 of its bytes",
                    )),
                    (None, None) => Err(serde::de::Error::custom("bytes are a Uint8Array")),
                }
            }
        }
        d.deserialize_any(Visitor)
    }
}

/// Whether `id` is an asset ID: 64 lowercase hex digits (CHANGE-ASSET-001).
fn is_asset_id(id: &str) -> bool {
    id.len() == 64
        && id
            .bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

/// A place in a page's stack to move frames to.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
#[serde(rename_all = "camelCase")]
pub enum StackMove {
    Front,
    Back,
    Forward,
    Backward,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
#[serde(rename_all = "camelCase")]
pub struct FrameCopy {
    pub frame: String,
    pub id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub x: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub y: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub name: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub page: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
#[serde(rename_all = "snake_case")]
pub enum ApprovalChoice {
    ReadyForDev,
    Draft,
}

/// The canvas's own operations.
#[allow(
    clippy::option_option,
    reason = "updateFrame's rotation: null is 0, absent is unchanged"
)]
#[derive(Debug, Clone, Serialize)]
#[cfg_attr(test, derive(PartialEq))]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum CanvasOp {
    // CANVAS-MODEL-003 to -006: pages.
    AddPage {
        id: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "tsify", tsify(optional))]
        name: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "tsify", tsify(optional))]
        index: Option<usize>,
    },
    RenamePage {
        page: String,
        name: String,
    },
    MovePage {
        page: String,
        to: usize,
    },
    DeletePage {
        page: String,
    },
    DuplicatePage {
        page: String,
        id: String,
        #[cfg_attr(feature = "tsify", tsify(type = "Record<string, string>"))]
        frames: BTreeMap<String, String>,
        #[cfg_attr(feature = "tsify", tsify(type = "Record<string, string>"))]
        guides: BTreeMap<String, String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "tsify", tsify(optional))]
        name: Option<String>,
    },
    SetPageBackground {
        page: String,
        color: Option<String>,
    },
    /// CANVAS-PROTO-009, kept here because a flow start is a page's field (CANVAS-MODEL-006).
    SetFlowStart {
        page: String,
        frame: Option<String>,
    },
    // CANVAS-MODEL-007 to -014: frames.
    AddFrame {
        id: String,
        page: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "tsify", tsify(optional))]
        name: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "tsify", tsify(optional))]
        x: Option<f64>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "tsify", tsify(optional))]
        y: Option<f64>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "tsify", tsify(optional))]
        width: Option<f64>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "tsify", tsify(optional))]
        height: Option<f64>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "tsify", tsify(optional))]
        rotation: Option<f64>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "tsify", tsify(optional))]
        hidden: Option<bool>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "tsify", tsify(optional))]
        locked: Option<bool>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "tsify", tsify(optional))]
        standalone: Option<bool>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "tsify", tsify(optional))]
        html: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "tsify", tsify(optional))]
        index: Option<usize>,
    },
    UpdateFrame {
        frame: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "tsify", tsify(optional))]
        name: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "tsify", tsify(optional))]
        x: Option<f64>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "tsify", tsify(optional))]
        y: Option<f64>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "tsify", tsify(optional))]
        width: Option<f64>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "tsify", tsify(optional))]
        height: Option<f64>,
        /// `null` is 0.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "tsify", tsify(optional, type = "number | null"))]
        rotation: Option<Option<f64>>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "tsify", tsify(optional))]
        hidden: Option<bool>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "tsify", tsify(optional))]
        locked: Option<bool>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "tsify", tsify(optional))]
        standalone: Option<bool>,
    },
    DeleteFrame {
        frame: String,
    },
    RestoreFrame {
        frame: Box<FrameRecord>,
        index: usize,
    },
    DuplicateFrames {
        frames: Vec<FrameCopy>,
    },
    RestackFrames {
        frames: Vec<String>,
        r#move: StackMove,
    },
    PlaceFrames {
        frames: Vec<String>,
        index: usize,
    },
    MoveFramesToPage {
        frames: Vec<String>,
        page: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "tsify", tsify(optional))]
        x: Option<f64>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "tsify", tsify(optional))]
        y: Option<f64>,
    },
    // CANVAS-MODEL-015: guides.
    AddGuide {
        id: String,
        page: String,
        axis: Axis,
        at: f64,
        /// spec: not in CANVAS-MODEL-015. The guide's place in the canvas's list, so that the
        /// reverse of `removeGuide` and `deletePage` puts it back where it was.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "tsify", tsify(optional))]
        index: Option<usize>,
    },
    MoveGuide {
        guide: String,
        at: f64,
    },
    RemoveGuide {
        guide: String,
    },
    // CANVAS-MODEL-016, -017: assets and fonts.
    AddAsset {
        id: String,
        name: String,
        mime: String,
        #[cfg_attr(feature = "tsify", tsify(type = "Uint8Array"))]
        bytes: Bytes,
        /// A font's face; what it leaves out (or all of it) is read from the file.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "tsify", tsify(optional))]
        font: Option<FontFaceInput>,
        /// spec: not in CANVAS-MODEL-016. The asset's place in the list, for reverses.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "tsify", tsify(optional))]
        index: Option<usize>,
    },
    RenameAsset {
        asset: String,
        name: String,
    },
    RemoveAsset {
        asset: String,
    },
    // CANVAS-MODEL-018, -019: versions.
    SaveVersion {
        frame: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "tsify", tsify(optional))]
        label: Option<String>,
    },
    RestoreVersion {
        frame: String,
        version: String,
    },
    // CANVAS-AGENT-016 to -020: streams.
    BeginStream {
        frame: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "tsify", tsify(optional))]
        chunk: Option<String>,
    },
    AppendStream {
        frame: String,
        chunk: String,
    },
    EndStream {
        frame: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "tsify", tsify(optional))]
        chunk: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "tsify", tsify(optional))]
        if_last_at: Option<f64>,
    },
    // CANVAS-AGENT-025: approval.
    SetApproval {
        frame: String,
        status: ApprovalChoice,
        revision: u64,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "tsify", tsify(optional))]
        on_behalf_of: Option<Author>,
    },
    RestoreApproval {
        frame: String,
        approval: Option<Approval>,
    },
    // CANVAS-COMMENT-004.
    AddComment {
        id: String,
        anchor: CommentAnchor,
        text: String,
    },
    ReplyComment {
        comment: String,
        id: String,
        text: String,
    },
    EditComment {
        comment: String,
        text: String,
        /// spec: not in CANVAS-COMMENT-004. The text the message must have now, else
        /// `conflict`: the guard of an edit's reverse.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "tsify", tsify(optional))]
        expect: Option<String>,
    },
    DeleteComment {
        comment: String,
    },
    ResolveThread {
        comment: String,
        resolved: bool,
    },
    MoveComment {
        comment: String,
        anchor: CommentAnchor,
        /// spec: not in CANVAS-COMMENT-004. Where the thread must be now, else `conflict`: the
        /// guard of a move's reverse.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "tsify", tsify(optional))]
        expect: Option<CommentAnchor>,
    },
    /// spec: not in CANVAS-COMMENT-004. Puts one deleted reply back at `index` in its thread,
    /// the reverse of deleting it; `conflict` when its id is in use again.
    PutMessage {
        comment: String,
        index: usize,
        message: crate::comments::Message,
    },
    /// spec: not in CANVAS-COMMENT-004. Puts a thread's resolution back as it was, the reverse
    /// of `resolveThread` or of a reply that reopened it; `conflict` unless the thread is still
    /// `resolved` the other way.
    RestoreResolution {
        comment: String,
        resolved: bool,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "tsify", tsify(optional))]
        resolved_by: Option<crate::context::Author>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "tsify", tsify(optional))]
        resolved_at: Option<u64>,
    },
    RestoreComments {
        threads: Vec<Thread>,
        /// spec: not in CANVAS-COMMENT-004. Each thread's place among the threads, so that a
        /// reverse batch puts deleted threads back in the order they were started.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "tsify", tsify(optional))]
        indexes: Option<Vec<usize>>,
    },
    // CANVAS-LINK-003, -006.
    LinkElement {
        frame: String,
        element: String,
        link: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "tsify", tsify(optional, type = "unknown"))]
        reference: Option<serde_json::Value>,
    },
    SetLink {
        link: String,
        #[cfg_attr(feature = "tsify", tsify(type = "unknown"))]
        reference: serde_json::Value,
    },
    RefreshLink {
        link: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "tsify", tsify(optional, type = "unknown"))]
        cached: Option<serde_json::Value>,
        checked: u64,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "tsify", tsify(optional, type = "unknown"))]
        error: Option<serde_json::Value>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "tsify", tsify(optional))]
        shown: Option<String>,
        /// The bytes of a new picture (CANVAS-LINK-009): `cached` is `{ type: 'picture', asset,
        /// format, width, height, alt? }` and the asset `asset` is added with them in this
        /// batch.
        // spec: the bytes cross beside `cached` as the operation's own field, as `addAsset`'s do.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "tsify", tsify(optional, type = "Uint8Array"))]
        bytes: Option<Bytes>,
    },
    BreakLink {
        frame: String,
        element: String,
    },
    RestoreLink {
        link: String,
        state: Option<Link>,
        /// spec: not in CANVAS-LINK-003. The link's place in the list, for reverses.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "tsify", tsify(optional))]
        index: Option<usize>,
    },
    AddAnchor {
        id: String,
        frame: String,
        element: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "tsify", tsify(optional))]
        name: Option<String>,
    },
    RenameAnchor {
        anchor: String,
        name: String,
    },
    RemoveAnchor {
        anchor: String,
    },
    /// spec: not in CANVAS-LINK-006. Puts a removed anchor back as it was (its element may be
    /// gone), the reverse of `removeAnchor`.
    RestoreAnchor {
        anchor: Anchor,
        index: usize,
    },
    /// spec: not in the spec. Puts a frame's source back as a consequential rewrite left it
    /// before (a token or theme rename, CANVAS-TOKEN-009; a link refresh, CANVAS-LINK-003): the
    /// html module's guarded `restoreRegion` or `restoreAttributes` for the frame (`conflict`
    /// when the region changed since), reaching locked frames as the rewrite did, and no direct
    /// edit (no `updatedBy`, no approval drop).
    RestoreSource {
        frame: String,
        #[cfg_attr(
            feature = "tsify",
            tsify(
                type = "Extract<CanvasElementOp, { type: 'restoreRegion' | 'restoreAttributes' }>"
            )
        )]
        restore: Box<crate::html::ElementOp>,
        cause: crate::change::Cause,
    },
    /// spec: not in the spec. The reverse of a token or theme rename for a frame whose rewrite
    /// waited for its stream (CANVAS-AGENT-020): the opposite rename, carried now or, while the
    /// stream is still open, recorded on it.
    RenameInFrame {
        frame: String,
        #[cfg_attr(
            feature = "tsify",
            tsify(type = "{ kind: 'token' | 'theme'; from: string; to: string }")
        )]
        rename: crate::tokens::Rewrite,
    },
    /// spec: not in the spec. The reverse of a stream chunk (CANVAS-AGENT-019): `chunk` taken
    /// off the end of the source, the elements that stay keeping their ids; while the stream is
    /// open it goes on from there. Its guard is the chunk: a source that no longer ends with it
    /// refuses with `conflict`.
    TruncateSource {
        frame: String,
        chunk: String,
    },
    /// CANVAS-IO-018: the record of a Storybook import, added under its id or replacing the
    /// source of that id.
    SetStorybookSource {
        id: String,
        folder: String,
        imported_at: f64,
        components: Vec<StorybookComponent>,
        tokens: Vec<String>,
    },
    /// spec: not in the spec. The reverse of `setStorybookSource`: the source of that id put
    /// back as it was at `index`, or taken away when `source` is `null`.
    RestoreStorybookSource {
        id: String,
        #[cfg_attr(feature = "tsify", tsify(type = "unknown"))]
        source: Option<serde_json::Value>,
        index: usize,
    },
}

impl CanvasOp {
    pub(crate) fn type_name(&self) -> &'static str {
        match self {
            Self::AddPage { .. } => "addPage",
            Self::RenamePage { .. } => "renamePage",
            Self::MovePage { .. } => "movePage",
            Self::DeletePage { .. } => "deletePage",
            Self::DuplicatePage { .. } => "duplicatePage",
            Self::SetPageBackground { .. } => "setPageBackground",
            Self::SetFlowStart { .. } => "setFlowStart",
            Self::AddFrame { .. } => "addFrame",
            Self::UpdateFrame { .. } => "updateFrame",
            Self::DeleteFrame { .. } => "deleteFrame",
            Self::RestoreFrame { .. } => "restoreFrame",
            Self::DuplicateFrames { .. } => "duplicateFrames",
            Self::RestackFrames { .. } => "restackFrames",
            Self::PlaceFrames { .. } => "placeFrames",
            Self::MoveFramesToPage { .. } => "moveFramesToPage",
            Self::AddGuide { .. } => "addGuide",
            Self::MoveGuide { .. } => "moveGuide",
            Self::RemoveGuide { .. } => "removeGuide",
            Self::AddAsset { .. } => "addAsset",
            Self::RenameAsset { .. } => "renameAsset",
            Self::RemoveAsset { .. } => "removeAsset",
            Self::SaveVersion { .. } => "saveVersion",
            Self::RestoreVersion { .. } => "restoreVersion",
            Self::BeginStream { .. } => "beginStream",
            Self::AppendStream { .. } => "appendStream",
            Self::EndStream { .. } => "endStream",
            Self::SetApproval { .. } => "setApproval",
            Self::RestoreApproval { .. } => "restoreApproval",
            Self::AddComment { .. } => "addComment",
            Self::ReplyComment { .. } => "replyComment",
            Self::EditComment { .. } => "editComment",
            Self::DeleteComment { .. } => "deleteComment",
            Self::ResolveThread { .. } => "resolveThread",
            Self::MoveComment { .. } => "moveComment",
            Self::PutMessage { .. } => "putMessage",
            Self::RestoreResolution { .. } => "restoreResolution",
            Self::RestoreComments { .. } => "restoreComments",
            Self::LinkElement { .. } => "linkElement",
            Self::SetLink { .. } => "setLink",
            Self::RefreshLink { .. } => "refreshLink",
            Self::BreakLink { .. } => "breakLink",
            Self::RestoreLink { .. } => "restoreLink",
            Self::AddAnchor { .. } => "addAnchor",
            Self::RenameAnchor { .. } => "renameAnchor",
            Self::RemoveAnchor { .. } => "removeAnchor",
            Self::RestoreAnchor { .. } => "restoreAnchor",
            Self::RestoreSource { .. } => "restoreSource",
            Self::RenameInFrame { .. } => "renameInFrame",
            Self::TruncateSource { .. } => "truncateSource",
            Self::SetStorybookSource { .. } => "setStorybookSource",
            Self::RestoreStorybookSource { .. } => "restoreStorybookSource",
        }
    }

    pub(crate) fn from_json_kind(
        kind: &str,
        raw: &crate::de::RawObj<'_>,
    ) -> std::result::Result<Self, serde_json::Error> {
        use crate::de::de_map;
        match kind {
            "addPage" => de_map!(raw, Self, allow, {
                req "id" => id: String,
                opt "name" => name: String,
                opt "index" => index: usize
            }, Self::AddPage { id, name, index }),
            "renamePage" => de_map!(raw, Self, allow, {
                req "page" => page: String,
                req "name" => name: String
            }, Self::RenamePage { page, name }),
            "movePage" => de_map!(raw, Self, allow, {
                req "page" => page: String,
                req "to" => to: usize
            }, Self::MovePage { page, to }),
            "deletePage" => de_map!(raw, Self, allow, {
                req "page" => page: String
            }, Self::DeletePage { page }),
            "duplicatePage" => de_map!(raw, Self, allow, {
                req "page" => page: String,
                req "id" => id: String,
                req "frames" => frames: BTreeMap<String, String>,
                req "guides" => guides: BTreeMap<String, String>,
                opt "name" => name: String
            }, Self::DuplicatePage { page, id, frames, guides, name }),
            "setPageBackground" => de_map!(raw, Self, allow, {
                req "page" => page: String,
                opt "color" => color: String
            }, Self::SetPageBackground { page, color }),
            "setFlowStart" => de_map!(raw, Self, allow, {
                req "page" => page: String,
                opt "frame" => frame: String
            }, Self::SetFlowStart { page, frame }),
            "addFrame" => de_map!(raw, Self, allow, {
                req "id" => id: String,
                req "page" => page: String,
                opt "name" => name: String,
                opt "x" => x: f64,
                opt "y" => y: f64,
                opt "width" => width: f64,
                opt "height" => height: f64,
                opt "rotation" => rotation: f64,
                opt "hidden" => hidden: bool,
                opt "locked" => locked: bool,
                opt "standalone" => standalone: bool,
                opt "html" => html: String,
                opt "index" => index: usize
            }, Self::AddFrame { id, page, name, x, y, width, height, rotation, hidden, locked, standalone, html, index }),
            "updateFrame" => de_map!(raw, Self, allow, {
                req "frame" => frame: String,
                opt "name" => name: String,
                opt "x" => x: f64,
                opt "y" => y: f64,
                opt "width" => width: f64,
                opt "height" => height: f64,
                opt_null "rotation" => rotation: f64,
                opt "hidden" => hidden: bool,
                opt "locked" => locked: bool,
                opt "standalone" => standalone: bool
            }, Self::UpdateFrame { frame, name, x, y, width, height, rotation, hidden, locked, standalone }),
            "deleteFrame" => de_map!(raw, Self, allow, {
                req "frame" => frame: String
            }, Self::DeleteFrame { frame }),
            "restoreFrame" => de_map!(raw, Self, allow, {
                req "frame" => frame: Box<FrameRecord>,
                req "index" => index: usize
            }, Self::RestoreFrame { frame, index }),
            "duplicateFrames" => de_map!(raw, Self, allow, {
                req "frames" => frames: Vec<FrameCopy>
            }, Self::DuplicateFrames { frames }),
            "restackFrames" => de_map!(raw, Self, allow, {
                req "frames" => frames: Vec<String>,
                req "move" => r#move: StackMove
            }, Self::RestackFrames { frames, r#move }),
            "placeFrames" => de_map!(raw, Self, allow, {
                req "frames" => frames: Vec<String>,
                req "index" => index: usize
            }, Self::PlaceFrames { frames, index }),
            "moveFramesToPage" => de_map!(raw, Self, allow, {
                req "frames" => frames: Vec<String>,
                req "page" => page: String,
                opt "x" => x: f64,
                opt "y" => y: f64
            }, Self::MoveFramesToPage { frames, page, x, y }),
            "addGuide" => de_map!(raw, Self, allow, {
                req "id" => id: String,
                req "page" => page: String,
                req "axis" => axis: Axis,
                req "at" => at: f64,
                opt "index" => index: usize
            }, Self::AddGuide { id, page, axis, at, index }),
            "moveGuide" => de_map!(raw, Self, allow, {
                req "guide" => guide: String,
                req "at" => at: f64
            }, Self::MoveGuide { guide, at }),
            "removeGuide" => de_map!(raw, Self, allow, {
                req "guide" => guide: String
            }, Self::RemoveGuide { guide }),
            "addAsset" => de_map!(raw, Self, allow, {
                req "id" => id: String,
                req "name" => name: String,
                req "mime" => mime: String,
                req "bytes" => bytes: Bytes,
                opt "font" => font: FontFaceInput,
                opt "index" => index: usize
            }, Self::AddAsset { id, name, mime, bytes, font, index }),
            "renameAsset" => de_map!(raw, Self, allow, {
                req "asset" => asset: String,
                req "name" => name: String
            }, Self::RenameAsset { asset, name }),
            "removeAsset" => de_map!(raw, Self, allow, {
                req "asset" => asset: String
            }, Self::RemoveAsset { asset }),
            "saveVersion" => de_map!(raw, Self, allow, {
                req "frame" => frame: String,
                opt "label" => label: String
            }, Self::SaveVersion { frame, label }),
            "restoreVersion" => de_map!(raw, Self, allow, {
                req "frame" => frame: String,
                req "version" => version: String
            }, Self::RestoreVersion { frame, version }),
            "beginStream" => de_map!(raw, Self, allow, {
                req "frame" => frame: String,
                opt "chunk" => chunk: String
            }, Self::BeginStream { frame, chunk }),
            "appendStream" => de_map!(raw, Self, allow, {
                req "frame" => frame: String,
                req "chunk" => chunk: String
            }, Self::AppendStream { frame, chunk }),
            "endStream" => de_map!(raw, Self, allow, {
                req "frame" => frame: String,
                opt "chunk" => chunk: String,
                opt "ifLastAt" => if_last_at: f64
            }, Self::EndStream { frame, chunk, if_last_at }),
            "setApproval" => de_map!(raw, Self, allow, {
                req "frame" => frame: String,
                req "status" => status: ApprovalChoice,
                req "revision" => revision: u64,
                opt "onBehalfOf" => on_behalf_of: Author
            }, Self::SetApproval { frame, status, revision, on_behalf_of }),
            "restoreApproval" => de_map!(raw, Self, allow, {
                req "frame" => frame: String,
                opt "approval" => approval: Approval
            }, Self::RestoreApproval { frame, approval }),
            "addComment" => de_map!(raw, Self, allow, {
                req "id" => id: String,
                req "anchor" => anchor: CommentAnchor,
                req "text" => text: String
            }, Self::AddComment { id, anchor, text }),
            "replyComment" => de_map!(raw, Self, allow, {
                req "comment" => comment: String,
                req "id" => id: String,
                req "text" => text: String
            }, Self::ReplyComment { comment, id, text }),
            "editComment" => de_map!(raw, Self, allow, {
                req "comment" => comment: String,
                req "text" => text: String,
                opt "expect" => expect: String
            }, Self::EditComment { comment, text, expect }),
            "deleteComment" => de_map!(raw, Self, allow, {
                req "comment" => comment: String
            }, Self::DeleteComment { comment }),
            "resolveThread" => de_map!(raw, Self, allow, {
                req "comment" => comment: String,
                req "resolved" => resolved: bool
            }, Self::ResolveThread { comment, resolved }),
            "moveComment" => de_map!(raw, Self, allow, {
                req "comment" => comment: String,
                req "anchor" => anchor: CommentAnchor,
                opt "expect" => expect: CommentAnchor
            }, Self::MoveComment { comment, anchor, expect }),
            "putMessage" => de_map!(raw, Self, allow, {
                req "comment" => comment: String,
                req "index" => index: usize,
                req "message" => message: crate::comments::Message
            }, Self::PutMessage { comment, index, message }),
            "restoreResolution" => de_map!(raw, Self, allow, {
                req "comment" => comment: String,
                req "resolved" => resolved: bool,
                opt "resolvedBy" => resolved_by: crate::context::Author,
                opt "resolvedAt" => resolved_at: u64
            }, Self::RestoreResolution { comment, resolved, resolved_by, resolved_at }),
            "restoreComments" => de_map!(raw, Self, allow, {
                req "threads" => threads: Vec<Thread>,
                opt "indexes" => indexes: Vec<usize>
            }, Self::RestoreComments { threads, indexes }),
            "linkElement" => de_map!(raw, Self, allow, {
                req "frame" => frame: String,
                req "element" => element: String,
                req "link" => link: String,
                opt "reference" => reference: serde_json::Value
            }, Self::LinkElement { frame, element, link, reference }),
            "setLink" => de_map!(raw, Self, allow, {
                req "link" => link: String,
                req "reference" => reference: serde_json::Value
            }, Self::SetLink { link, reference }),
            "refreshLink" => de_map!(raw, Self, allow, {
                req "link" => link: String,
                opt "cached" => cached: serde_json::Value,
                req "checked" => checked: u64,
                opt "error" => error: serde_json::Value,
                opt "shown" => shown: String,
                opt "bytes" => bytes: Bytes
            }, Self::RefreshLink { link, cached, checked, error, shown, bytes }),
            "breakLink" => de_map!(raw, Self, allow, {
                req "frame" => frame: String,
                req "element" => element: String
            }, Self::BreakLink { frame, element }),
            "restoreLink" => de_map!(raw, Self, allow, {
                req "link" => link: String,
                opt "state" => state: Link,
                opt "index" => index: usize
            }, Self::RestoreLink { link, state, index }),
            "addAnchor" => de_map!(raw, Self, allow, {
                req "id" => id: String,
                req "frame" => frame: String,
                req "element" => element: String,
                opt "name" => name: String
            }, Self::AddAnchor { id, frame, element, name }),
            "renameAnchor" => de_map!(raw, Self, allow, {
                req "anchor" => anchor: String,
                req "name" => name: String
            }, Self::RenameAnchor { anchor, name }),
            "removeAnchor" => de_map!(raw, Self, allow, {
                req "anchor" => anchor: String
            }, Self::RemoveAnchor { anchor }),
            "restoreAnchor" => de_map!(raw, Self, allow, {
                req "anchor" => anchor: Anchor,
                req "index" => index: usize
            }, Self::RestoreAnchor { anchor, index }),
            "restoreSource" => de_map!(raw, Self, allow, {
                req "frame" => frame: String,
                raw "restore" => restore: Box<crate::html::ElementOp>, |s| crate::html::ElementOp::from_json_str(s).map(Box::new),
                req "cause" => cause: crate::change::Cause
            }, Self::RestoreSource { frame, restore, cause }),
            "renameInFrame" => de_map!(raw, Self, allow, {
                req "frame" => frame: String,
                req "rename" => rename: crate::tokens::Rewrite
            }, Self::RenameInFrame { frame, rename }),
            "truncateSource" => de_map!(raw, Self, allow, {
                req "frame" => frame: String,
                req "chunk" => chunk: String
            }, Self::TruncateSource { frame, chunk }),
            "setStorybookSource" => de_map!(raw, Self, allow, {
                req "id" => id: String,
                req "folder" => folder: String,
                req "importedAt" => imported_at: f64,
                req "components" => components: Vec<StorybookComponent>,
                req "tokens" => tokens: Vec<String>
            }, Self::SetStorybookSource { id, folder, imported_at, components, tokens }),
            "restoreStorybookSource" => de_map!(raw, Self, allow, {
                req "id" => id: String,
                opt "source" => source: serde_json::Value,
                req "index" => index: usize
            }, Self::RestoreStorybookSource { id, source, index }),
            other => Err(serde::de::Error::unknown_variant(other, &[])),
        }
    }
}

#[cfg(test)]
impl<'de> Deserialize<'de> for CanvasOp {
    fn deserialize<D: Deserializer<'de>>(d: D) -> std::result::Result<Self, D::Error> {
        let v = serde_json::Value::deserialize(d)?;
        let raw = v.to_string();
        let obj = crate::de::scan_object(&raw).map_err(serde::de::Error::custom)?;
        let kind = obj
            .kind()
            .ok_or_else(|| serde::de::Error::missing_field("type"))?;
        Self::from_json_kind(&kind, &obj).map_err(serde::de::Error::custom)
    }
}

/// One component of a Storybook source (CANVAS-IO-018).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct StorybookComponent {
    /// The story title it came from.
    pub title: String,
    /// The story it was captured from.
    pub story: String,
    /// The component id it made.
    pub component: String,
    /// The captured content's hash.
    pub hash: String,
}

/// The operations of each module, by `type`, for routing.
const HTML: &[&str] = &[
    "setDocument",
    "setAttribute",
    "setClass",
    "setStyle",
    "setText",
    "replaceChildren",
    "replaceElement",
    "insertElements",
    "removeElements",
    "moveElements",
    "reorderElements",
    "duplicateElements",
    "wrapElements",
    "unwrapElements",
    "setHidden",
    "setLocked",
    "setHyperlink",
    "setHeadBlock",
    "replaceText",
    "restoreRegion",
    "restoreAttributes",
];
const TOKENS: &[&str] = &[
    "createToken",
    "setToken",
    "deleteToken",
    "createTheme",
    "renameTheme",
    "moveTheme",
    "deleteTheme",
    "setTheme",
    "restoreTokens",
    "restoreTheme",
];
const PROTOTYPES: &[&str] = &[
    "setInteractions",
    "addInteraction",
    "changeInteraction",
    "removeInteraction",
    "connect",
    "restoreInteractionAttributes",
];
const COMPONENTS: &[&str] = &[
    "createComponent",
    "updateComponent",
    "insertInstance",
    "changeInstances",
    "detachAllInstances",
    "deleteComponent",
    "restoreComponent",
    "restoreComponentVersion",
    "publishLibrary",
    "unpublishLibrary",
    "useLibraryComponent",
    "pullLibrary",
    "importComponents",
    "unlinkComponent",
    "putComponent",
    "putPublication",
];

/// Any operation of spec/canvas.
#[derive(Debug, Clone)]
#[cfg_attr(test, derive(PartialEq))]
pub enum Op {
    Canvas(CanvasOp),
    /// CANVAS-EL's operations, `replaceText` and the guarded restores.
    Html(crate::html::ElementOp),
    /// CANVAS-TOKEN's.
    Tokens(crate::tokens::TokenOp),
    /// CANVAS-PROTO's interaction operations (`setFlowStart` is a page's, in `CanvasOp`).
    Prototypes(crate::prototypes::ProtoOp),
    /// CANVAS-COMP's.
    Components(crate::components::ComponentOp),
}

impl From<CanvasOp> for Op {
    fn from(op: CanvasOp) -> Self {
        Self::Canvas(op)
    }
}

/// An operation that was not read: serde's reason, then the shape the operation takes, so a
/// caller can correct it (CANVAS-AGENT-024). `details.expected` holds the shape too.
fn shaped(kind: &str, reason: &str) -> Error {
    match shape(kind) {
        // Not led by `kind`: the typed wrapper capitalizes a message's first letter.
        Some(shape) => Error::invalid(format!(
            "the {kind} operation was not read: {reason}. {kind} takes {shape}"
        ))
        .with_details(serde_json::json!({ "expected": shape })),
        None => Error::invalid(format!("{kind}: {reason}")),
    }
}

/// The TypeScript shape of the operation `kind`, read from the generated declarations, with
/// the declarations of the element types it names (`CanvasElementRef = …`).
#[cfg(feature = "tsify")]
fn shape(kind: &str) -> Option<String> {
    use tsify::Tsify as _;
    let decls = [
        CanvasOp::DECL,
        crate::html::ElementOp::DECL,
        crate::tokens::TokenOp::DECL,
        crate::prototypes::ProtoOp::DECL,
        crate::components::ComponentOp::DECL,
    ];
    let needle = format!("type: \"{kind}\"");
    let (decl, at) = decls
        .iter()
        .find_map(|d| d.find(&needle).map(|at| (*d, at)))?;
    let bytes = decl.as_bytes();
    // The `{` that opens the variant, then its matching `}`.
    let mut depth = 0i32;
    let mut start = at;
    loop {
        if start == 0 {
            return None;
        }
        start -= 1;
        match bytes[start] {
            b'}' => depth += 1,
            b'{' if depth == 0 => break,
            b'{' => depth -= 1,
            _ => {}
        }
    }
    let mut end = start;
    depth = 0;
    while end < bytes.len() {
        match bytes[end] {
            b'{' => depth += 1,
            b'}' => {
                depth -= 1;
                if depth == 0 {
                    break;
                }
            }
            _ => {}
        }
        end += 1;
    }
    let shape = decl.get(start..=end)?.to_owned();
    let named = [
        crate::html::ElementRef::DECL,
        crate::html::Place::DECL,
        crate::html::PlaceKind::DECL,
        crate::html::RenameIds::DECL,
        crate::html::Restack::DECL,
    ];
    // `export type N = …;` or `export interface N { … }`, as `N = …`.
    let entries: Vec<(&str, String)> = named
        .iter()
        .filter_map(|d| {
            // After any doc comment.
            let d = d.get(d.find("export ")? + 7..)?.trim();
            if let Some(rest) = d.strip_prefix("type ") {
                let (name, value) = rest.split_once(" = ")?;
                Some((name, value.trim_end_matches(';').to_owned()))
            } else {
                let rest = d.strip_prefix("interface ")?;
                let (name, body) = rest.split_once(' ')?;
                Some((name, body.split_whitespace().collect::<Vec<_>>().join(" ")))
            }
        })
        .collect();
    let mentions = |text: &str, name: &str| {
        text.match_indices(name).any(|(i, _)| {
            !text[i + name.len()..].starts_with(|c: char| c.is_ascii_alphanumeric() || c == '_')
        })
    };
    let mut glossary: Vec<String> = Vec::new();
    let mut said = shape.clone();
    for _ in 0..2 {
        for (name, value) in &entries {
            if mentions(&said, name) && !glossary.iter().any(|g| g.starts_with(&format!("{name} ")))
            {
                glossary.push(format!("{name} = {value}"));
            }
        }
        said = glossary.join("; ");
        said.push_str(&shape);
    }
    Some(if glossary.is_empty() {
        shape
    } else {
        format!("{shape}, where {}", glossary.join("; "))
    })
}

#[cfg(not(feature = "tsify"))]
fn shape(_kind: &str) -> Option<String> {
    None
}

impl Op {
    /// Routes an operation directly from a raw JSON object string without building a
    /// `serde_json::Value` or buffering through `serde::__private::de::Content`.
    pub fn from_json_str(raw: &str) -> Result<Self> {
        let obj = crate::de::scan_object(raw)
            .map_err(|_| Error::invalid("an operation has a string `type`"))?;
        let kind = obj
            .kind()
            .ok_or_else(|| Error::invalid("an operation has a string `type`"))?;
        let read = |e: serde_json::Error| {
            let msg = e.to_string();
            let place = format!(" at line {} column {}", e.line(), e.column());
            shaped(&kind, msg.strip_suffix(&place).unwrap_or(&msg))
        };
        if kind == "restoreHtml" {
            return Err(Error::invalid(
                "restoreHtml is the engine's own; undo with the reverse a batch returned",
            ));
        }
        if HTML.contains(&kind.as_str()) {
            return crate::html::ElementOp::from_json_kind(&kind, &obj)
                .map(Self::Html)
                .map_err(read);
        }
        if TOKENS.contains(&kind.as_str()) {
            return crate::tokens::TokenOp::from_json_kind(&kind, &obj)
                .map(Self::Tokens)
                .map_err(read);
        }
        if PROTOTYPES.contains(&kind.as_str()) {
            return crate::prototypes::ProtoOp::from_json_kind(&kind, &obj)
                .map(Self::Prototypes)
                .map_err(read);
        }
        if COMPONENTS.contains(&kind.as_str()) {
            return crate::components::ComponentOp::from_json_kind(&kind, &obj)
                .map(Self::Components)
                .map_err(read);
        }
        CanvasOp::from_json_kind(&kind, &obj)
            .map(Self::Canvas)
            .map_err(|e| {
                let msg = e.to_string();
                let place = format!(" at line {} column {}", e.line(), e.column());
                let clean = msg.strip_suffix(&place).unwrap_or(&msg);
                if clean.starts_with("unknown variant") {
                    Error::invalid(format!("{kind:?} is not an operation"))
                } else {
                    shaped(&kind, clean)
                }
            })
    }

    /// Routes an operation by its `type`.
    #[allow(clippy::needless_pass_by_value)]
    pub fn route(value: serde_json::Value) -> Result<Self> {
        Self::from_json_str(&value.to_string())
    }

    /// The `type` of the operation.
    pub fn kind(&self) -> String {
        match self {
            Self::Canvas(op) => op.type_name(),
            Self::Html(op) => op.type_name(),
            Self::Tokens(op) => op.type_name(),
            Self::Prototypes(op) => op.type_name(),
            Self::Components(op) => op.type_name(),
        }
        .to_owned()
    }

    /// Takes the bytes that crossed beside the JSON for each `{ "$bytes": index }`.
    pub fn take_bytes(&mut self, side: &mut [Option<Vec<u8>>]) -> Result<()> {
        let bytes = match self {
            Self::Canvas(CanvasOp::AddAsset { bytes, .. }) => Some(bytes),
            Self::Canvas(CanvasOp::RefreshLink { bytes, .. }) => bytes.as_mut(),
            _ => None,
        };
        if let Some(bytes) = bytes
            && let Bytes::Pending(index) = *bytes
        {
            let data = side
                .get_mut(index)
                .and_then(Option::take)
                .ok_or_else(|| Error::invalid("an asset's bytes are missing"))?;
            *bytes = data.into();
        }
        Ok(())
    }

    /// Gives each asset named by its ID (`{ "asset": … }`) its bytes, from `bytes_of`.
    ///
    /// # Errors
    /// `not_found` when `bytes_of` has none for an asset named (CHANGE-ASSET-003).
    pub fn take_assets(&mut self, bytes_of: impl Fn(&str) -> Option<Vec<u8>>) -> Result<()> {
        let bytes = match self {
            Self::Canvas(CanvasOp::AddAsset { bytes, .. }) => Some(bytes),
            Self::Canvas(CanvasOp::RefreshLink { bytes, .. }) => bytes.as_mut(),
            _ => None,
        };
        if let Some(bytes) = bytes
            && let Bytes::Asset(id) = &*bytes
        {
            let data = bytes_of(id).ok_or_else(|| {
                Error::new(
                    "not_found",
                    format!("the bytes of asset {id} were not added before the operation"),
                )
            })?;
            *bytes = data.into();
        }
        Ok(())
    }

    /// The opposite of [`Op::take_bytes`]: an asset's bytes moved out to `side`, the operation
    /// naming them as `{ "$bytes": index }`.
    pub fn put_bytes(&mut self, side: &mut Vec<Arc<Vec<u8>>>) {
        let bytes = match self {
            Self::Canvas(CanvasOp::AddAsset { bytes, .. }) => Some(bytes),
            Self::Canvas(CanvasOp::RefreshLink { bytes, .. }) => bytes.as_mut(),
            _ => None,
        };
        if let Some(bytes) = bytes
            && let Bytes::Data(data) = bytes
        {
            side.push(Arc::clone(data));
            *bytes = Bytes::Pending(side.len() - 1);
        }
    }

    /// Whether the operation is one of a stream's (each its own batch).
    pub fn is_stream(&self) -> bool {
        matches!(
            self,
            Self::Canvas(
                CanvasOp::BeginStream { .. }
                    | CanvasOp::AppendStream { .. }
                    | CanvasOp::EndStream { .. }
            )
        )
    }

    /// `setDocument { frame, html, ids? }`.
    pub fn set_document(frame: &str, html: &str, ids: Option<Vec<String>>) -> Self {
        Self::Html(crate::html::ElementOp::SetDocument {
            frame: frame.to_owned(),
            html: html.to_owned(),
            ids,
        })
    }
}

impl Serialize for Op {
    fn serialize<S: Serializer>(&self, s: S) -> std::result::Result<S::Ok, S::Error> {
        match self {
            Self::Canvas(op) => op.serialize(s),
            Self::Html(op) => op.serialize(s),
            Self::Tokens(op) => op.serialize(s),
            Self::Prototypes(op) => op.serialize(s),
            Self::Components(op) => op.serialize(s),
        }
    }
}

impl<'de> Deserialize<'de> for Op {
    fn deserialize<D: Deserializer<'de>>(d: D) -> std::result::Result<Self, D::Error> {
        let value = serde_json::Value::deserialize(d)?;
        Op::route(value).map_err(|e| serde::de::Error::custom(e.message()))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn operations_route_by_type() {
        let op = Op::route(serde_json::json!({ "type": "addPage", "id": "p2" })).unwrap();
        assert!(matches!(op, Op::Canvas(CanvasOp::AddPage { .. })));
        let op = Op::route(serde_json::json!({
            "type": "createToken", "id": "t", "name": "--a", "kind": "color", "value": "#fff"
        }))
        .unwrap();
        assert!(matches!(op, Op::Tokens(_)));
        let err = Op::route(serde_json::json!({ "type": "createToken", "id": "t" })).unwrap_err();
        assert_eq!(err.code(), "invalid_value");
        let err = Op::route(serde_json::json!({ "type": "nope" })).unwrap_err();
        assert_eq!(err.code(), "invalid_value");
        let err = Op::route(serde_json::json!({ "type": "addPage" })).unwrap_err();
        assert_eq!(err.code(), "invalid_value");
    }

    #[test]
    fn rotation_null_is_kept_apart_from_absent() {
        let op: CanvasOp = serde_json::from_value(
            serde_json::json!({ "type": "updateFrame", "frame": "f", "rotation": null }),
        )
        .unwrap();
        assert!(matches!(
            op,
            CanvasOp::UpdateFrame {
                rotation: Some(None),
                ..
            }
        ));
        let op: CanvasOp =
            serde_json::from_value(serde_json::json!({ "type": "updateFrame", "frame": "f" }))
                .unwrap();
        assert!(matches!(op, CanvasOp::UpdateFrame { rotation: None, .. }));
    }

    #[test]
    fn bytes_cross_beside_the_json() {
        let mut op = Op::route(serde_json::json!({
            "type": "addAsset", "id": "a", "name": "a.png", "mime": "image/png",
            "bytes": { "$bytes": 0 }
        }))
        .unwrap();
        op.take_bytes(&mut [Some(vec![1, 2, 3])]).unwrap();
        let Op::Canvas(CanvasOp::AddAsset { bytes, .. }) = op else {
            panic!()
        };
        assert_eq!(bytes.data(), &[1, 2, 3]);
    }

    #[test]
    fn bytes_named_by_their_asset_come_from_whoever_applies() {
        let id = "a".repeat(64);
        let json = serde_json::json!({
            "type": "addAsset", "id": "a", "name": "a.png", "mime": "image/png",
            "bytes": { "asset": id }
        });
        let mut op = Op::route(json.clone()).unwrap();
        assert_eq!(serde_json::to_value(&op).unwrap(), json);
        assert_eq!(op.take_assets(|_| None).unwrap_err().code(), "not_found");
        op.take_assets(|asked| (asked == id).then(|| vec![1, 2, 3]))
            .unwrap();
        let Op::Canvas(CanvasOp::AddAsset { bytes, .. }) = op else {
            panic!()
        };
        assert_eq!(bytes.data(), &[1, 2, 3]);
        let bad = serde_json::json!({
            "type": "addAsset", "id": "a", "name": "a.png", "mime": "image/png",
            "bytes": { "asset": "A1" }
        });
        assert!(Op::route(bad).is_err());
    }
}
