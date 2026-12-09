use crate::Error;
use serde::{Deserialize, Deserializer, Serialize, de};

/// Defines `pub enum Op` (internally tagged for `Serialize` and `Tsify`) alongside a private
/// externally-tagged `enum OpDe` (`Deserialize` only) and `From<OpDe> for Op`.
///
/// Avoiding `#[serde(tag = "type")]` on `Deserialize` eliminates `ContentDeserializer`
/// monomorphizations for every transitive document type, shrinking the WebAssembly binary.
macro_rules! define_op {
    (
        $(#[$enum_meta:meta])*
        pub enum Op {
            $($body:tt)*
        }
    ) => {
        $(#[$enum_meta])*
        pub enum Op {
            $($body)*
        }

        define_op!(@emit_de [] $($body)*);
        define_op!(@emit_from [] $($body)*);
    };

    (@emit_de [$($acc:tt)*]) => {
        #[derive(Deserialize)]
        #[serde(rename_all = "camelCase", rename_all_fields = "camelCase")]
        enum OpDe {
            $($acc)*
        }
    };
    // Single-flatten struct variants become tuple variants in `OpDe` to avoid `FlatMapDeserializer`.
    (@emit_de [$($acc:tt)*] $(#[$_vm:meta])* $v:ident { #[serde(flatten)] $f:ident : $ty:ty $(,)? }, $($rest:tt)*) => {
        define_op!(@emit_de [$($acc)* $v($ty),] $($rest)*);
    };
    (@emit_de [$($acc:tt)*] $(#[$_vm:meta])* $v:ident { $($fields:tt)* }, $($rest:tt)*) => {
        define_op!(@filter_fields [$($acc)*] $v [] [$($fields)*] $($rest)*);
    };

    (@filter_fields [$($acc:tt)*] $v:ident [$($facc:tt)*] [] $($rest:tt)*) => {
        define_op!(@emit_de [$($acc)* $v { $($facc)* },] $($rest)*);
    };
    (@filter_fields [$($acc:tt)*] $v:ident [$($facc:tt)*] [#[serde($($s:tt)*)] $($frest:tt)*] $($rest:tt)*) => {
        define_op!(@filter_fields [$($acc)*] $v [$($facc)* #[serde($($s)*)]] [$($frest)*] $($rest)*);
    };
    (@filter_fields [$($acc:tt)*] $v:ident [$($facc:tt)*] [#[$_other:meta] $($frest:tt)*] $($rest:tt)*) => {
        define_op!(@filter_fields [$($acc)*] $v [$($facc)*] [$($frest)*] $($rest)*);
    };
    (@filter_fields [$($acc:tt)*] $v:ident [$($facc:tt)*] [$f:ident : $ty:ty $(, $($frest:tt)*)?] $($rest:tt)*) => {
        define_op!(@filter_fields [$($acc)*] $v [$($facc)* $f : $ty,] [$($($frest)*)?] $($rest)*);
    };

    (@emit_from [$($arms:tt)*]) => {
        impl From<OpDe> for Op {
            #[allow(clippy::too_many_lines)]
            fn from(op: OpDe) -> Self {
                match op {
                    $($arms)*
                }
            }
        }
    };
    (@emit_from [$($arms:tt)*] $(#[$_vm:meta])* $v:ident { #[serde(flatten)] $f:ident : $_ty:ty $(,)? }, $($rest:tt)*) => {
        define_op!(@emit_from [$($arms)* OpDe::$v($f) => Self::$v { $f },] $($rest)*);
    };
    (@emit_from [$($arms:tt)*] $(#[$_vm:meta])* $v:ident { $($(#[$_fm:meta])* $f:ident : $_ty:ty),* $(,)? }, $($rest:tt)*) => {
        define_op!(@emit_from [$($arms)* OpDe::$v { $($f),* } => Self::$v { $($f),* },] $($rest)*);
    };
}

define_op! {
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Op {
    SetStyle {
        key: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "tsify", tsify(optional))]
        definition: Option<Box<crate::NamedStyle>>,
    },
    /// Puts text in a document's paragraph at `at` (UTF-16 code units from its start). With
    /// `marks` (every mark it sets, as a run gives them) the text has those; without, the marks
    /// of the text before `at`, or after it at the paragraph's start, or none in an empty one.
    InsertText {
        paragraph: String,
        #[serde(deserialize_with = "whole_number")]
        at: u32,
        text: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "tsify", tsify(optional))]
        marks: Option<crate::Marks>,
    },
    /// Takes out the text of a document's paragraph from `from` to `to`.
    DeleteText {
        paragraph: String,
        #[serde(deserialize_with = "whole_number")]
        from: u32,
        #[serde(deserialize_with = "whole_number")]
        to: u32,
    },
    /// Sets marks on the text of a document's paragraph from `from` to `to`: each a value, or
    /// `null` to take it out (back to the style's).
    FormatText {
        paragraph: String,
        #[serde(deserialize_with = "whole_number")]
        from: u32,
        #[serde(deserialize_with = "whole_number")]
        to: u32,
        marks: crate::MarkChanges,
    },
    /// Ends a document's paragraph at `at` (Enter): its text from there goes to a new paragraph
    /// `id` after it, with its style and what it sets. Split at the end of its text, a
    /// paragraph whose style has a next style gives the new one that style.
    SplitParagraph {
        paragraph: String,
        #[serde(deserialize_with = "whole_number")]
        at: u32,
        id: String,
    },
    /// Puts the text of the paragraph after `paragraph` at its end, with its marks, and takes
    /// that one out (Backspace at the next one's start).
    JoinParagraphs {
        paragraph: String,
    },
    /// Sets a document's paragraph's style, and what it sets apart from it: each a value, or
    /// `null` to take it out.
    SetParagraph {
        paragraph: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "tsify", tsify(optional))]
        style: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "tsify", tsify(optional))]
        settings: Option<crate::ParagraphChanges>,
    },
    /// Puts paragraphs (as `Document::view` gives them; a `label` is ignored) in a document after
    /// the paragraph `after`, or first when it is `null`.
    InsertParagraphs {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(
            feature = "tsify",
            tsify(optional, type = "DocAfter | null | undefined")
        )]
        after: Option<crate::DocAfter>,
        #[serde(rename = "in", default, skip_serializing_if = "Option::is_none")]
        container: Option<String>,
        #[serde(alias = "blocks", deserialize_with = "crate::doc::read_blocks")]
        #[cfg_attr(feature = "tsify", tsify(type = "(DocBlock | Paragraph)[]"))]
        paragraphs: Vec<crate::DocBlock>,
    },
    /// Takes paragraphs out of a document, which keeps at least one.
    RemoveParagraphs {
        paragraphs: Vec<String>,
    },
    /// Makes a document these paragraphs (at least one), its page as it was.
    SetDoc {
        #[serde(flatten)]
        paragraphs: crate::DocBody,
    },
    /// Sets the supplied page properties.
    SetDocPage {
        #[serde(flatten)]
        settings: crate::DocPageChanges,
    },
    /// Inserts a table in the body.
    InsertTable {
        #[serde(default)]
        #[cfg_attr(feature = "tsify", tsify(optional, type = "string | null"))]
        after: Option<String>,
        #[serde(deserialize_with = "crate::doc::table::read_table")]
        #[cfg_attr(
            feature = "tsify",
            tsify(type = "DocTable | Extract<DocBlock, { kind: 'table' }>")
        )]
        table: crate::DocTable,
    },
    /// Inserts a band of rows at a zero-based row boundary.
    InsertTableRows {
        table: String,
        at: usize,
        rows: Vec<crate::DocRow>,
    },
    /// Removes rows by their IDs.
    RemoveTableRows {
        table: String,
        rows: Vec<String>,
    },
    /// Inserts a band of columns with cells supplied in row order.
    InsertTableColumns {
        table: String,
        at: usize,
        widths: Vec<f64>,
        cells: Vec<Vec<crate::DocCell>>,
    },
    /// Removes a band of columns.
    RemoveTableColumns {
        table: String,
        at: usize,
        count: usize,
    },
    /// Joins the cells in a rectangle in reading order.
    MergeTableCells {
        table: String,
        from: String,
        to: String,
    },
    /// Replaces a span with individual cells.
    SplitTableCell {
        cell: String,
        ids: Vec<crate::SplitCellIds>,
    },
    /// Changes the given table settings.
    SetTable {
        table: String,
        settings: crate::DocTableChanges,
    },
    /// Changes the given cell settings.
    SetTableCell {
        cell: String,
        settings: crate::DocCellChanges,
    },
    /// Restores the structure and content of an existing table.
    RestoreDocTable {
        table: crate::DocTable,
    },
    SetLinkedTableStyle {
        block: String,
        style: Option<String>,
        look: Option<u16>,
    },
    SetLink {
        #[serde(flatten)]
        target: crate::LinkTarget,
        link: crate::LinkReference,
    },
    RefreshLink {
        #[serde(flatten)]
        target: crate::LinkTarget,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "tsify", tsify(optional))]
        cached: Option<crate::LinkValue>,
        checked: f64,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "tsify", tsify(optional))]
        error: Option<crate::LinkError>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "tsify", tsify(optional))]
        shown: Option<String>,
    },
    RestoreLink {
        #[serde(flatten)]
        target: crate::LinkTarget,
        state: crate::LinkState,
    },
    BreakLink {
        #[serde(flatten)]
        target: crate::LinkTarget,
    },
    UpdateField {
        paragraph: String,
        at: u32,
        value: String,
    },
    SetNoteOptions {
        kind: crate::NoteKind,
        options: Option<crate::NoteOptions>,
    },
    SetBookmarkRange {
        id: String,
        range: crate::DocRange,
    },
    /// Sets every bookmark at once. Kept so older edits still load; edits use the operations
    /// on one bookmark below (CHANGE-OP-001).
    SetBookmarks {
        bookmarks: Vec<crate::Bookmark>,
    },
    /// Adds a bookmark, at `at` in the list or at its end.
    AddBookmark {
        bookmark: crate::Bookmark,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "tsify", tsify(optional))]
        at: Option<usize>,
    },
    RemoveBookmark {
        id: String,
    },
    RenameBookmark {
        id: String,
        name: String,
    },
    /// Selects the heading levels in a table of contents.
    SetToc {
        #[serde(default, skip_serializing_if = "crate::Change::is_keep")]
        #[cfg_attr(feature = "tsify", tsify(optional, type = "TocOptions | null"))]
        options: crate::Change<crate::TocOptions>,
        toc: String,
        levels: u8,
    },
    /// Inserts a note reference and its body as one edit.
    InsertNote {
        paragraph: String,
        at: u32,
        note: crate::DocNote,
    },
    /// Puts back a note body removed along with its reference.
    RestoreDocNote {
        id: String,
        at: usize,
        note: Option<crate::DocNote>,
    },
    /// Restores page properties from a file predating the current page setup limits.
    RestoreDocPage {
        #[serde(flatten)]
        settings: crate::DocPageChanges,
    },
    /// Replaces the header or footer, clearing it when the list is empty.
    SetDocPart {
        part: crate::DocPart,
        paragraphs: Vec<crate::Paragraph>,
    },
    /// Applies the selected insertions and deletions, or every suggestion when IDs are omitted.
    AcceptSuggestions {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        ids: Option<Vec<String>>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "tsify", tsify(optional))]
        category: Option<crate::RevisionCategory>,
    },
    /// Discards the selected suggestions, or every suggestion when IDs are omitted.
    RejectSuggestions {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        ids: Option<Vec<String>>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "tsify", tsify(optional))]
        category: Option<crate::RevisionCategory>,
    },
    /// Restores only the anchor of an existing thread after undo restores its text.
    SetCommentRange {
        thread: String,
        #[serde(flatten)]
        range: crate::DocRange,
    },
    /// Starts a comment thread at a cell, or on an element of a page, `id` its first message's
    /// and the thread's.
    AddComment {
        #[serde(flatten)]
        anchor: crate::DocRange,
        id: String,
        author: String,
        text: String,
        /// Milliseconds since 1970.
        at: f64,
    },
    /// Adds a reply to a thread. A resolved thread is reopened.
    ReplyComment {
        thread: String,
        id: String,
        author: String,
        text: String,
        /// Milliseconds since 1970.
        at: f64,
    },
    /// Changes a comment's text, noting when (`at`, milliseconds since 1970).
    EditComment {
        id: String,
        text: String,
        at: f64,
    },
    /// Deletes a reply, or, given a thread's ID (its first message's), the whole thread.
    DeleteComment {
        id: String,
    },
    /// Resolves a thread, or reopens it.
    ResolveThread {
        thread: String,
        resolved: bool,
    },
    /// Sets every thread at once. Kept so older edits still load; reverses use `restoreThread`
    /// (CHANGE-OP-002).
    RestoreComments {
        comments: Vec<crate::CommentThread>,
    },
    /// Puts one thread back as it was, at `at` among the threads, or removes it (`value` null).
    RestoreThread {
        thread: String,
        at: usize,
        #[cfg_attr(feature = "tsify", tsify(type = "CommentThread | null"))]
        value: Option<crate::CommentThread>,
    },
}
}

fn rewrite_tagged_raw(raw: &str) -> Result<String, serde_json::Error> {
    use serde::de::{MapAccess, Visitor};
    use serde_json::value::RawValue;
    use std::borrow::Cow;

    struct ScanVisitor;
    impl<'de> Visitor<'de> for ScanVisitor {
        type Value = (Option<&'de RawValue>, Vec<(Cow<'de, str>, &'de RawValue)>);
        fn expecting(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
            f.write_str("a JSON object")
        }
        fn visit_map<A: MapAccess<'de>>(self, mut map: A) -> Result<Self::Value, A::Error> {
            let mut tag = None;
            let mut fields = Vec::with_capacity(map.size_hint().unwrap_or(4));
            while let Some((k, v)) = map.next_entry::<Cow<'de, str>, &'de RawValue>()? {
                if k == "type" {
                    if tag.is_some() {
                        return Err(de::Error::duplicate_field("type"));
                    }
                    tag = Some(v);
                } else {
                    fields.push((k, v));
                }
            }
            Ok((tag, fields))
        }
    }

    let mut d = serde_json::Deserializer::from_str(raw);
    let (tag, fields) = d.deserialize_map(ScanVisitor)?;
    d.end()?;
    let tag_raw = tag.ok_or_else(|| de::Error::missing_field("type"))?;
    if !tag_raw.get().starts_with('"') {
        return Err(de::Error::custom("expected string for `type`"));
    }
    let mut out = String::with_capacity(raw.len() + 4);
    out.push('{');
    out.push_str(tag_raw.get());
    out.push_str(":{");
    for (i, (k, v)) in fields.iter().enumerate() {
        if i > 0 {
            out.push(',');
        }
        if k.bytes().any(|b| b < 0x20 || b == b'"' || b == b'\\') {
            out.push_str(&serde_json::to_string(k.as_ref())?);
        } else {
            out.push('"');
            out.push_str(k.as_ref());
            out.push('"');
        }
        out.push(':');
        out.push_str(v.get());
    }
    out.push_str("}}");
    Ok(out)
}

impl Op {
    /// Deserializes one operation directly from a JSON string without intermediate DOM trees.
    ///
    /// # Errors
    /// Returns any JSON syntax or operation schema error.
    pub fn from_json_str(raw: &str) -> Result<Self, serde_json::Error> {
        let wrapped = rewrite_tagged_raw(raw)?;
        serde_json::from_str::<OpDe>(&wrapped).map(Self::from)
    }

    /// Deserializes a JSON array of operations directly from a JSON string.
    ///
    /// # Errors
    /// Returns any JSON syntax or operation schema error.
    pub fn vec_from_json_str(raw: &str) -> Result<Vec<Self>, serde_json::Error> {
        let items: Vec<&serde_json::value::RawValue> = serde_json::from_str(raw)?;
        let mut ops = Vec::with_capacity(items.len());
        for item in items {
            ops.push(Self::from_json_str(item.get())?);
        }
        Ok(ops)
    }
}

impl<'de> Deserialize<'de> for Op {
    fn deserialize<D: Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        // The keys as given, repeats kept, so that a repeated field is refused as before.
        struct Fields;
        impl<'de> de::Visitor<'de> for Fields {
            type Value = (Option<String>, Vec<(String, serde_json::Value)>);
            fn expecting(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
                f.write_str("an operation")
            }
            fn visit_map<A: de::MapAccess<'de>>(self, mut map: A) -> Result<Self::Value, A::Error> {
                let mut tag = None;
                let mut fields = Vec::with_capacity(map.size_hint().unwrap_or(4));
                while let Some(key) = map.next_key::<String>()? {
                    if key == "type" {
                        if tag.is_some() {
                            return Err(de::Error::duplicate_field("type"));
                        }
                        tag = Some(map.next_value::<String>()?);
                    } else {
                        fields.push((key, map.next_value::<serde_json::Value>()?));
                    }
                }
                Ok((tag, fields))
            }
        }
        let (tag, fields) = d.deserialize_map(Fields)?;
        let tag = tag.ok_or_else(|| de::Error::missing_field("type"))?;
        let mut wrapped = String::with_capacity(16 + fields.len() * 16);
        wrapped.push('{');
        wrapped.push_str(&serde_json::to_string(&tag).map_err(de::Error::custom)?);
        wrapped.push_str(":{");
        for (i, (key, value)) in fields.iter().enumerate() {
            if i > 0 {
                wrapped.push(',');
            }
            wrapped.push_str(&serde_json::to_string(key).map_err(de::Error::custom)?);
            wrapped.push(':');
            wrapped.push_str(&serde_json::to_string(value).map_err(de::Error::custom)?);
        }
        wrapped.push_str("}}");
        serde_json::from_str::<OpDe>(&wrapped)
            .map(Self::from)
            .map_err(de::Error::custom)
    }
}
pub(crate) fn whole_number<'de, D: Deserializer<'de>>(d: D) -> Result<u32, D::Error> {
    u32::deserialize(d).map_err(|e| {
        de::Error::custom(format!(
            "[{}] expected a nonnegative whole number: {e}",
            Error::Bounds("").code()
        ))
    })
}

impl Op {
    /// Whether the operation edits the bookmarks themselves, rather than text they may hold.
    pub(crate) fn is_bookmark_edit(&self) -> bool {
        matches!(
            self,
            Self::SetBookmarks { .. }
                | Self::SetBookmarkRange { .. }
                | Self::AddBookmark { .. }
                | Self::RemoveBookmark { .. }
                | Self::RenameBookmark { .. }
        )
    }
}
