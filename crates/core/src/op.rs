use crate::Error;
use serde::{Deserialize, Deserializer, Serialize, de};
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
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
