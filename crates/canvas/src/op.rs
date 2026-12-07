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
/// and are named in it as `{ "$bytes": index }`; an array of numbers is read too.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Bytes {
    Data(Arc<Vec<u8>>),
    Pending(usize),
}

impl Bytes {
    pub fn data(&self) -> &[u8] {
        match self {
            Self::Data(data) => data,
            Self::Pending(_) => &[],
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
                while let Some(key) = map.next_key::<String>()? {
                    if key == "$bytes" {
                        index = Some(map.next_value::<usize>()?);
                    } else {
                        map.next_value::<serde::de::IgnoredAny>()?;
                    }
                }
                index
                    .map(Bytes::Pending)
                    .ok_or_else(|| serde::de::Error::custom("bytes are a Uint8Array"))
            }
        }
        d.deserialize_any(Visitor)
    }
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

/// `null` given for a field, told apart from the field left out.
#[allow(
    clippy::option_option,
    reason = "null and absent mean different things"
)]
fn some_or_null<'de, D: Deserializer<'de>, T: Deserialize<'de>>(
    d: D,
) -> std::result::Result<Option<Option<T>>, D::Error> {
    Option::<T>::deserialize(d).map(Some)
}

/// The canvas's own operations.
#[allow(
    clippy::option_option,
    reason = "updateFrame's rotation: null is 0, absent is unchanged"
)]
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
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
        #[serde(
            default,
            deserialize_with = "some_or_null",
            skip_serializing_if = "Option::is_none"
        )]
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
#[derive(Debug, Clone, PartialEq)]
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
    /// Routes an operation by its `type`.
    pub fn route(value: serde_json::Value) -> Result<Self> {
        let kind = value
            .get("type")
            .and_then(|t| t.as_str())
            .ok_or_else(|| Error::invalid("an operation has a string `type`"))?
            .to_owned();
        let read = |e: serde_json::Error| shaped(&kind, &e.to_string());
        if kind == "restoreHtml" {
            // Unguarded, so only the engine applies it, at once; reverses carry the guarded
            // `restoreRegion` and `restoreAttributes`.
            return Err(Error::invalid(
                "restoreHtml is the engine's own; undo with the reverse a batch returned",
            ));
        }
        if HTML.contains(&kind.as_str()) {
            return serde_json::from_value(value).map(Self::Html).map_err(read);
        }
        if TOKENS.contains(&kind.as_str()) {
            return serde_json::from_value(value)
                .map(Self::Tokens)
                .map_err(read);
        }
        if PROTOTYPES.contains(&kind.as_str()) {
            return serde_json::from_value(value)
                .map(Self::Prototypes)
                .map_err(read);
        }
        if COMPONENTS.contains(&kind.as_str()) {
            return serde_json::from_value(value)
                .map(Self::Components)
                .map_err(read);
        }
        serde_json::from_value::<CanvasOp>(value)
            .map(Self::Canvas)
            .map_err(|e| {
                let message = e.to_string();
                if message.starts_with("unknown variant") {
                    Error::invalid(format!("{kind:?} is not an operation"))
                } else {
                    shaped(&kind, &message)
                }
            })
    }

    /// The `type` of the operation.
    pub fn kind(&self) -> String {
        let value = match self {
            Self::Html(op) => return op.type_name().to_owned(),
            other => serde_json::to_value(other).ok(),
        };
        value
            .and_then(|v| v.get("type").and_then(|t| t.as_str()).map(str::to_owned))
            .unwrap_or_default()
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
}
