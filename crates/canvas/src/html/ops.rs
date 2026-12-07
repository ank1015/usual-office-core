//! The element operations (CANVAS-EL-012 to -031, CANVAS-AGENT-015) and what applying one
//! returns.

use std::fmt;

use serde::de::{MapAccess, Visitor};
use serde::ser::SerializeMap;
use serde::{Deserialize, Deserializer, Serialize, Serializer};

use super::error::Issue;

/// An element named by id (`e12`), or, within a batch, the element the batch created `n`-th.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
#[serde(untagged)]
pub enum ElementRef {
    Id(String),
    New { new: usize },
}

impl From<&str> for ElementRef {
    fn from(id: &str) -> Self {
        ElementRef::Id(id.to_string())
    }
}

impl From<String> for ElementRef {
    fn from(id: String) -> Self {
        ElementRef::Id(id)
    }
}

/// Where a place is, relative to its element.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
#[serde(rename_all = "camelCase")]
pub enum PlaceKind {
    Before,
    After,
    First,
    Last,
}

/// `{ element, place }`: a sibling place (`before`, `after`) or a child place (`first`, `last`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
pub struct Place {
    pub element: ElementRef,
    pub place: PlaceKind,
}

/// How new elements' HTML `id` attributes are treated (CANVAS-EL-029).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
#[serde(rename_all = "camelCase")]
pub enum RenameIds {
    None,
    Clashes,
    All,
}

/// `reorderElements`' moves (CANVAS-EL-023).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
#[serde(rename_all = "camelCase")]
pub enum Restack {
    Forward,
    Backward,
    Front,
    Back,
}

/// The three forms of a frame's HTML (CANVAS-EL-008 to -010).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
#[serde(rename_all = "camelCase")]
pub enum Form {
    #[default]
    Source,
    Agent,
    Render,
}

/// A JSON object kept in its given order: `{ [name]: value }`.
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct OrderedMap<V>(pub Vec<(String, V)>);

impl<V: Serialize> Serialize for OrderedMap<V> {
    fn serialize<S: Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        let mut map = s.serialize_map(Some(self.0.len()))?;
        for (k, v) in &self.0 {
            map.serialize_entry(k, v)?;
        }
        map.end()
    }
}

impl<'de, V: Deserialize<'de>> Deserialize<'de> for OrderedMap<V> {
    fn deserialize<D: Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        struct V2<V>(std::marker::PhantomData<V>);
        impl<'de, V: Deserialize<'de>> Visitor<'de> for V2<V> {
            type Value = OrderedMap<V>;
            fn expecting(&self, f: &mut fmt::Formatter) -> fmt::Result {
                f.write_str("an object")
            }
            fn visit_map<A: MapAccess<'de>>(self, mut map: A) -> Result<Self::Value, A::Error> {
                let mut out = Vec::new();
                while let Some((k, v)) = map.next_entry::<String, V>()? {
                    out.push((k, v));
                }
                Ok(OrderedMap(out))
            }
        }
        d.deserialize_map(V2(std::marker::PhantomData))
    }
}

/// One replacement of source bytes: `length` bytes at `offset` (UTF-8 byte offsets into the
/// source as it is when the edit applies) become `text`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
pub struct SourceEdit {
    pub offset: usize,
    pub length: usize,
    pub text: String,
}

/// Deserializes a field that may be absent (outer `None`), `null` (`Some(None)`) or a value.
#[allow(clippy::option_option)]
fn nullable<'de, D: Deserializer<'de>, T: Deserialize<'de>>(
    d: D,
) -> Result<Option<Option<T>>, D::Error> {
    Option::<T>::deserialize(d).map(Some)
}

/// An element operation. Every one names its `frame`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
#[serde(tag = "type", rename_all = "camelCase")]
#[allow(clippy::option_option)]
pub enum ElementOp {
    /// CANVAS-EL-015: sets (`value` a string) or removes (`null`) one attribute.
    SetAttribute {
        frame: String,
        element: ElementRef,
        name: String,
        value: Option<String>,
    },
    /// CANVAS-EL-015: adds and removes class names.
    SetClass {
        frame: String,
        element: ElementRef,
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        #[cfg_attr(feature = "tsify", tsify(optional))]
        add: Vec<String>,
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        #[cfg_attr(feature = "tsify", tsify(optional))]
        remove: Vec<String>,
    },
    /// CANVAS-EL-016: edits inline style declarations (`null` or `''` removes one).
    SetStyle {
        frame: String,
        element: ElementRef,
        /// `style` is read as `styles` too (CANVAS-EL-016).
        #[serde(alias = "style")]
        #[cfg_attr(feature = "tsify", tsify(type = "Record<string, string | null>"))]
        styles: OrderedMap<Option<String>>,
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        #[cfg_attr(feature = "tsify", tsify(optional))]
        important: Vec<String>,
    },
    /// CANVAS-EL-017: replaces the text of the child node at `index`.
    SetText {
        frame: String,
        element: ElementRef,
        index: usize,
        text: String,
    },
    /// CANVAS-EL-018.
    ReplaceChildren {
        frame: String,
        element: ElementRef,
        html: String,
    },
    /// CANVAS-EL-019.
    ReplaceElement {
        frame: String,
        element: ElementRef,
        html: String,
    },
    /// CANVAS-EL-020.
    InsertElements {
        frame: String,
        to: Place,
        html: String,
        #[serde(rename = "renameIds", default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "tsify", tsify(optional))]
        rename_ids: Option<RenameIds>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "tsify", tsify(optional))]
        ids: Option<Vec<String>>,
    },
    /// CANVAS-EL-021.
    RemoveElements {
        frame: String,
        elements: Vec<ElementRef>,
    },
    /// CANVAS-EL-022.
    MoveElements {
        frame: String,
        elements: Vec<ElementRef>,
        to: Place,
    },
    /// CANVAS-EL-023.
    ReorderElements {
        frame: String,
        elements: Vec<ElementRef>,
        #[serde(rename = "move")]
        restack: Restack,
    },
    /// CANVAS-EL-024.
    DuplicateElements {
        frame: String,
        elements: Vec<ElementRef>,
        #[serde(rename = "renameIds", default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "tsify", tsify(optional))]
        rename_ids: Option<RenameIds>,
    },
    /// CANVAS-EL-025.
    WrapElements {
        frame: String,
        elements: Vec<ElementRef>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "tsify", tsify(optional))]
        tag: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "tsify", tsify(optional, type = "Record<string, string>"))]
        attributes: Option<OrderedMap<String>>,
    },
    /// CANVAS-EL-026.
    UnwrapElements {
        frame: String,
        elements: Vec<ElementRef>,
    },
    /// CANVAS-EL-027.
    SetHidden {
        frame: String,
        elements: Vec<ElementRef>,
        hidden: bool,
    },
    /// CANVAS-EL-012.
    SetLocked {
        frame: String,
        elements: Vec<ElementRef>,
        locked: bool,
    },
    /// CANVAS-EL-028: `href` a string sets a link, `null` removes it; `target` absent leaves
    /// it, `null` removes it.
    SetHyperlink {
        frame: String,
        elements: Vec<ElementRef>,
        href: Option<String>,
        #[serde(
            default,
            deserialize_with = "nullable",
            skip_serializing_if = "Option::is_none"
        )]
        #[cfg_attr(feature = "tsify", tsify(optional, type = "string | null"))]
        target: Option<Option<String>>,
    },
    /// CANVAS-EL-030: the carried CSS block, or `null` to remove it.
    SetHeadBlock { frame: String, html: Option<String> },
    /// CANVAS-EL-031.
    SetDocument {
        frame: String,
        html: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "tsify", tsify(optional))]
        ids: Option<Vec<String>>,
    },
    /// CANVAS-AGENT-015.
    ReplaceText {
        frame: String,
        find: String,
        replace: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "tsify", tsify(optional))]
        form: Option<Form>,
    },
    /// An unguarded restore, for writes applied at once: source edits applied in order, then
    /// the element ids of the whole frame, in tree order, as runs `[[start, count], …]`. It
    /// assumes the frame is as the caller saw it; reverses use `restoreRegion` instead.
    // spec: an engine-made restoring operation, so every reverse restores bytes and ids exactly.
    RestoreHtml {
        frame: String,
        edits: Vec<SourceEdit>,
        ids: Vec<[u32; 2]>,
    },
    /// The reverse of a write that changed a region of the source. When the frame is as the
    /// write left it (`state`), `edit` and the whole frame's `ids` restore it exactly. When it
    /// has changed since, `region` finds the written region by an element and its text: if the
    /// text is unchanged the edit applies there, its elements take `region.ids` and every other
    /// element keeps its id; otherwise it is refused with `conflict`.
    // spec: reverses are guarded so that one applied after later writes never corrupts.
    RestoreRegion {
        frame: String,
        edit: SourceEdit,
        ids: Vec<[u32; 2]>,
        state: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "tsify", tsify(optional))]
        region: Option<RegionGuard>,
    },
    /// The reverse of a write that changed only start tags: each element's start tag back, by
    /// element id. A tag changed since gets back only the attributes the write changed, and
    /// is refused with `conflict` when one of those changed since.
    RestoreAttributes {
        frame: String,
        elements: Vec<TagRestore>,
    },
}

/// Where a region of a frame's source starts: at an edge of an element's tags.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
#[serde(rename_all = "camelCase")]
pub enum Edge {
    /// The start of its start tag.
    Open,
    /// The end of its start tag.
    AfterOpen,
    /// The start of its end tag.
    Close,
    /// The end of its end tag.
    AfterClose,
}

/// An element's tag edge, and the element that place is in (`parent`: the element itself
/// inside its tags, else its parent; absent for the document).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
pub struct Boundary {
    pub element: String,
    pub edge: Edge,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub parent: Option<String>,
}

/// The guard of a `restoreRegion`: the region the write left, from a tag edge (`from`; the
/// source's start when absent) at byte `at` to another (`to`; the source's end when absent),
/// its exact `text` and the ids of the elements made in it (`now`; absent when only the text
/// counts), and the ids of the elements the restored region makes (`ids`). Ids are runs,
/// ordered by where the parser made the elements.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
pub struct RegionGuard {
    pub at: usize,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub from: Option<Boundary>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub to: Option<Boundary>,
    pub text: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub now: Option<Vec<[u32; 2]>>,
    pub ids: Vec<[u32; 2]>,
}

/// One element of a `restoreAttributes`: its start tag as the write left it (`now`), the tag
/// to restore, and the attributes that differ (`now` the value the write left, `value` the
/// one to restore; `null` for absent).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
pub struct TagRestore {
    pub element: String,
    pub now: String,
    pub tag: String,
    pub attributes: Vec<AttrRestore>,
}

/// An attribute of a [`TagRestore`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
pub struct AttrRestore {
    pub name: String,
    pub now: Option<String>,
    pub value: Option<String>,
}

impl ElementOp {
    /// The operation's `type`, for messages.
    pub fn type_name(&self) -> &'static str {
        match self {
            ElementOp::SetAttribute { .. } => "setAttribute",
            ElementOp::SetClass { .. } => "setClass",
            ElementOp::SetStyle { .. } => "setStyle",
            ElementOp::SetText { .. } => "setText",
            ElementOp::ReplaceChildren { .. } => "replaceChildren",
            ElementOp::ReplaceElement { .. } => "replaceElement",
            ElementOp::InsertElements { .. } => "insertElements",
            ElementOp::RemoveElements { .. } => "removeElements",
            ElementOp::MoveElements { .. } => "moveElements",
            ElementOp::ReorderElements { .. } => "reorderElements",
            ElementOp::DuplicateElements { .. } => "duplicateElements",
            ElementOp::WrapElements { .. } => "wrapElements",
            ElementOp::UnwrapElements { .. } => "unwrapElements",
            ElementOp::SetHidden { .. } => "setHidden",
            ElementOp::SetLocked { .. } => "setLocked",
            ElementOp::SetHyperlink { .. } => "setHyperlink",
            ElementOp::SetHeadBlock { .. } => "setHeadBlock",
            ElementOp::SetDocument { .. } => "setDocument",
            ElementOp::ReplaceText { .. } => "replaceText",
            ElementOp::RestoreHtml { .. } => "restoreHtml",
            ElementOp::RestoreRegion { .. } => "restoreRegion",
            ElementOp::RestoreAttributes { .. } => "restoreAttributes",
        }
    }

    /// The frame the operation names.
    pub fn frame(&self) -> &str {
        match self {
            ElementOp::SetAttribute { frame, .. }
            | ElementOp::SetClass { frame, .. }
            | ElementOp::SetStyle { frame, .. }
            | ElementOp::SetText { frame, .. }
            | ElementOp::ReplaceChildren { frame, .. }
            | ElementOp::ReplaceElement { frame, .. }
            | ElementOp::InsertElements { frame, .. }
            | ElementOp::RemoveElements { frame, .. }
            | ElementOp::MoveElements { frame, .. }
            | ElementOp::ReorderElements { frame, .. }
            | ElementOp::DuplicateElements { frame, .. }
            | ElementOp::WrapElements { frame, .. }
            | ElementOp::UnwrapElements { frame, .. }
            | ElementOp::SetHidden { frame, .. }
            | ElementOp::SetLocked { frame, .. }
            | ElementOp::SetHyperlink { frame, .. }
            | ElementOp::SetHeadBlock { frame, .. }
            | ElementOp::SetDocument { frame, .. }
            | ElementOp::ReplaceText { frame, .. }
            | ElementOp::RestoreHtml { frame, .. }
            | ElementOp::RestoreRegion { frame, .. }
            | ElementOp::RestoreAttributes { frame, .. } => frame,
        }
    }
}

/// A renamed HTML `id` (CANVAS-EL-029).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
pub struct RenamedId {
    pub from: String,
    pub to: String,
}

/// The `elements` of a `frame.html` change record (CANVAS-EL-034, CANVAS-AGENT-002).
#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Canvas"))]
#[serde(rename_all = "camelCase")]
pub struct ElementChanges {
    pub added: Vec<String>,
    pub removed: Vec<String>,
    pub changed: Vec<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub renamed_html_ids: Vec<RenamedId>,
}

impl ElementChanges {
    pub fn is_empty(&self) -> bool {
        self.added.is_empty()
            && self.removed.is_empty()
            && self.changed.is_empty()
            && self.renamed_html_ids.is_empty()
    }
}

/// What applying one operation did.
#[derive(Debug, Clone, PartialEq, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Applied {
    /// The operations that undo it, in the order to apply them (empty when nothing changed).
    pub reverse: Vec<ElementOp>,
    /// Ids of the elements it created, in tree order: what `{ new: n }` counts.
    pub created: Vec<String>,
    /// Its element changes, by id.
    pub changes: ElementChanges,
    pub issues: Vec<Issue>,
    /// Whether the source changed.
    pub changed: bool,
}
