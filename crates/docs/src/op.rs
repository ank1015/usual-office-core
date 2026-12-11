use crate::Error;
use serde::{Deserialize, Deserializer, Serialize, de};

#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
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
        at: u32,
        text: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "tsify", tsify(optional))]
        marks: Option<crate::Marks>,
    },
    /// Takes out the text of a document's paragraph from `from` to `to`.
    DeleteText {
        paragraph: String,
        from: u32,
        to: u32,
    },
    /// Sets marks on the text of a document's paragraph from `from` to `to`: each a value, or
    /// `null` to take it out (back to the style's).
    FormatText {
        paragraph: String,
        from: u32,
        to: u32,
        marks: Box<crate::MarkChanges>,
    },
    /// Ends a document's paragraph at `at` (Enter): its text from there goes to a new paragraph
    /// `id` after it, with its style and what it sets. Split at the end of its text, a
    /// paragraph whose style has a next style gives the new one that style.
    SplitParagraph {
        paragraph: String,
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
        settings: Option<Box<crate::ParagraphChanges>>,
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
        #[cfg_attr(feature = "tsify", tsify(type = "(DocBlock | Paragraph)[]"))]
        #[cfg_attr(feature = "schema", schemars(with = "Vec<crate::schema::BlockInput>"))]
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
        settings: Box<crate::DocPageChanges>,
    },
    /// Inserts a table in the body.
    InsertTable {
        #[serde(default)]
        #[cfg_attr(feature = "tsify", tsify(optional, type = "string | null"))]
        after: Option<String>,
        #[cfg_attr(
            feature = "tsify",
            tsify(type = "DocTable | Extract<DocBlock, { kind: 'table' }>")
        )]
        #[cfg_attr(feature = "schema", schemars(with = "crate::schema::TableInput"))]
        table: Box<crate::DocTable>,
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
        settings: Box<crate::DocTableChanges>,
    },
    /// Changes the given cell settings.
    SetTableCell {
        cell: String,
        settings: Box<crate::DocCellChanges>,
    },
    /// Restores the structure and content of an existing table.
    RestoreDocTable {
        table: Box<crate::DocTable>,
    },
    SetLinkedTableStyle {
        block: String,
        style: Option<String>,
        look: Option<u16>,
    },
    SetLink {
        #[serde(flatten)]
        target: Box<crate::LinkTarget>,
        link: Box<crate::LinkReference>,
    },
    RefreshLink {
        #[serde(flatten)]
        target: Box<crate::LinkTarget>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "tsify", tsify(optional))]
        cached: Option<Box<crate::LinkValue>>,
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
        target: Box<crate::LinkTarget>,
        state: Box<crate::LinkState>,
    },
    BreakLink {
        #[serde(flatten)]
        target: Box<crate::LinkTarget>,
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
        range: Box<crate::DocRange>,
    },
    /// Sets every bookmark at once. Kept so older edits still load; edits use the operations
    /// on one bookmark below (CHANGE-OP-001).
    SetBookmarks {
        bookmarks: Vec<crate::Bookmark>,
    },
    /// Adds a bookmark, at `at` in the list or at its end.
    AddBookmark {
        bookmark: Box<crate::Bookmark>,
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
        #[cfg_attr(feature = "schema", schemars(default))]
        options: crate::Change<Box<crate::TocOptions>>,
        toc: String,
        levels: u8,
    },
    /// Inserts a note reference and its body as one edit.
    InsertNote {
        paragraph: String,
        at: u32,
        note: Box<crate::DocNote>,
    },
    /// Puts back a note body removed along with its reference.
    RestoreDocNote {
        id: String,
        at: usize,
        note: Option<Box<crate::DocNote>>,
    },
    /// Restores page properties from a file predating the current page setup limits.
    RestoreDocPage {
        #[serde(flatten)]
        settings: Box<crate::DocPageChanges>,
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
        range: Box<crate::DocRange>,
    },
    /// Starts a comment thread at a cell, or on an element of a page, `id` its first message's
    /// and the thread's.
    AddComment {
        #[serde(flatten)]
        anchor: Box<crate::DocRange>,
        id: Box<str>,
        author: Box<str>,
        text: Box<str>,
        /// Milliseconds since 1970.
        at: f64,
    },
    /// Adds a reply to a thread. A resolved thread is reopened.
    ReplyComment {
        thread: Box<str>,
        id: Box<str>,
        author: Box<str>,
        text: Box<str>,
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
        value: Option<Box<crate::CommentThread>>,
    },
}

const OP_VARIANTS: &[&str] = &[
    "setStyle",
    "insertText",
    "deleteText",
    "formatText",
    "splitParagraph",
    "joinParagraphs",
    "setParagraph",
    "insertParagraphs",
    "removeParagraphs",
    "setDoc",
    "setDocPage",
    "insertTable",
    "insertTableRows",
    "removeTableRows",
    "insertTableColumns",
    "removeTableColumns",
    "mergeTableCells",
    "splitTableCell",
    "setTable",
    "setTableCell",
    "restoreDocTable",
    "setLinkedTableStyle",
    "setLink",
    "refreshLink",
    "restoreLink",
    "breakLink",
    "updateField",
    "setNoteOptions",
    "setBookmarkRange",
    "setBookmarks",
    "addBookmark",
    "removeBookmark",
    "renameBookmark",
    "setToc",
    "insertNote",
    "restoreDocNote",
    "restoreDocPage",
    "setDocPart",
    "acceptSuggestions",
    "rejectSuggestions",
    "setCommentRange",
    "addComment",
    "replyComment",
    "editComment",
    "deleteComment",
    "resolveThread",
    "restoreComments",
    "restoreThread",
];

fn whole_number_str(raw: &str) -> Result<u32, serde_json::Error> {
    serde_json::from_str::<u32>(raw).map_err(|e| {
        de::Error::custom(format!(
            "[{}] expected a nonnegative whole number: {e}",
            Error::Bounds("").code()
        ))
    })
}

fn check_no_dup_keys(obj: &usual_base::de::RawObj<'_>) -> Result<(), serde_json::Error> {
    for (i, (k, _)) in obj.fields.iter().enumerate() {
        if obj.fields[i + 1..].iter().any(|(other, _)| other == k) {
            return Err(usual_base::de::custom_err(format!("duplicate field `{k}`")));
        }
    }
    Ok(())
}

fn target_from(
    object: Option<crate::DocPlace>,
    block: Option<String>,
) -> Result<crate::LinkTarget, serde_json::Error> {
    if let Some(object) = object {
        Ok(crate::LinkTarget::Object { object })
    } else if let Some(block) = block {
        Ok(crate::LinkTarget::Block { block })
    } else {
        Err(usual_base::de::custom_err(
            "data did not match any variant of untagged enum LinkTarget",
        ))
    }
}

impl Op {
    /// Deserializes one operation directly from a JSON string in a single pass without
    /// intermediate `serde_json::Value` DOM trees or `serde::__private::de::Content` buffering.
    ///
    /// # Errors
    /// Returns any JSON syntax or operation schema error.
    #[allow(clippy::too_many_lines)]
    pub fn from_json_str(raw: &str) -> Result<Self, serde_json::Error> {
        let obj = usual_base::de::scan_object(raw)?;
        check_no_dup_keys(&obj)?;
        let kind = obj
            .kind()
            .ok_or_else(|| usual_base::de::missing_field("type"))?;
        match kind.as_str() {
            "setStyle" => usual_base::de_map!(
                obj,
                Self,
                allow,
                {
                    req "key" => key: String,
                    opt "definition" => definition: Box<crate::NamedStyle>
                },
                Self::SetStyle { key, definition }
            ),
            "insertText" => usual_base::de_map!(
                obj,
                Self,
                allow,
                {
                    req "paragraph" => paragraph: String,
                    raw "at" => at: u32, whole_number_str,
                    req "text" => text: String,
                    opt "marks" => marks: crate::Marks
                },
                Self::InsertText { paragraph, at, text, marks }
            ),
            "deleteText" => usual_base::de_map!(
                obj,
                Self,
                allow,
                {
                    req "paragraph" => paragraph: String,
                    raw "from" => from: u32, whole_number_str,
                    raw "to" => to: u32, whole_number_str
                },
                Self::DeleteText { paragraph, from, to }
            ),
            "formatText" => usual_base::de_map!(
                obj,
                Self,
                allow,
                {
                    req "paragraph" => paragraph: String,
                    raw "from" => from: u32, whole_number_str,
                    raw "to" => to: u32, whole_number_str,
                    req "marks" => marks: Box<crate::MarkChanges>
                },
                Self::FormatText { paragraph, from, to, marks }
            ),
            "splitParagraph" => usual_base::de_map!(
                obj,
                Self,
                allow,
                {
                    req "paragraph" => paragraph: String,
                    raw "at" => at: u32, whole_number_str,
                    req "id" => id: String
                },
                Self::SplitParagraph { paragraph, at, id }
            ),
            "joinParagraphs" => usual_base::de_map!(
                obj,
                Self,
                allow,
                { req "paragraph" => paragraph: String },
                Self::JoinParagraphs { paragraph }
            ),
            "setParagraph" => usual_base::de_map!(
                obj,
                Self,
                allow,
                {
                    req "paragraph" => paragraph: String,
                    opt "style" => style: String,
                    opt "settings" => settings: Box<crate::ParagraphChanges>
                },
                Self::SetParagraph { paragraph, style, settings }
            ),
            "insertParagraphs" => {
                if obj.has("paragraphs") && obj.has("blocks") {
                    return Err(usual_base::de::duplicate_field("paragraphs"));
                }
                let mut after: Option<crate::DocAfter> = None;
                let mut container: Option<String> = None;
                let mut paragraphs: Option<Vec<crate::DocBlock>> = None;
                for (k, v) in &obj.fields {
                    match k.as_ref() {
                        "after" => after = usual_base::de::opt_field(v)?,
                        "in" => container = usual_base::de::opt_field(v)?,
                        "paragraphs" | "blocks" => {
                            paragraphs = Some(crate::doc::read_blocks_str(v.get())?);
                        }
                        _ => {}
                    }
                }
                let paragraphs =
                    paragraphs.ok_or_else(|| usual_base::de::missing_field("paragraphs"))?;
                Ok(Self::InsertParagraphs {
                    after,
                    container,
                    paragraphs,
                })
            }
            "removeParagraphs" => usual_base::de_map!(
                obj,
                Self,
                allow,
                { req "paragraphs" => paragraphs: Vec<String> },
                Self::RemoveParagraphs { paragraphs }
            ),
            "setDoc" => {
                let stripped = obj.without_key("type")?;
                let paragraphs = crate::DocBody::from_json_str(&stripped)?;
                Ok(Self::SetDoc { paragraphs })
            }
            "setDocPage" => {
                let stripped = obj.without_key("type")?;
                let settings: crate::DocPageChanges = serde_json::from_str(&stripped)?;
                Ok(Self::SetDocPage {
                    settings: Box::new(settings),
                })
            }
            "insertTable" => usual_base::de_map!(
                obj,
                Self,
                allow,
                {
                    opt "after" => after: String,
                    raw "table" => table: crate::DocTable, crate::doc::table::read_table_str
                },
                Self::InsertTable {
                    after,
                    table: Box::new(table),
                }
            ),
            "insertTableRows" => usual_base::de_map!(
                obj,
                Self,
                allow,
                {
                    req "table" => table: String,
                    req "at" => at: usize,
                    req "rows" => rows: Vec<crate::DocRow>
                },
                Self::InsertTableRows { table, at, rows }
            ),
            "removeTableRows" => usual_base::de_map!(
                obj,
                Self,
                allow,
                {
                    req "table" => table: String,
                    req "rows" => rows: Vec<String>
                },
                Self::RemoveTableRows { table, rows }
            ),
            "insertTableColumns" => usual_base::de_map!(
                obj,
                Self,
                allow,
                {
                    req "table" => table: String,
                    req "at" => at: usize,
                    req "widths" => widths: Vec<f64>,
                    req "cells" => cells: Vec<Vec<crate::DocCell>>
                },
                Self::InsertTableColumns { table, at, widths, cells }
            ),
            "removeTableColumns" => usual_base::de_map!(
                obj,
                Self,
                allow,
                {
                    req "table" => table: String,
                    req "at" => at: usize,
                    req "count" => count: usize
                },
                Self::RemoveTableColumns { table, at, count }
            ),
            "mergeTableCells" => usual_base::de_map!(
                obj,
                Self,
                allow,
                {
                    req "table" => table: String,
                    req "from" => from: String,
                    req "to" => to: String
                },
                Self::MergeTableCells { table, from, to }
            ),
            "splitTableCell" => usual_base::de_map!(
                obj,
                Self,
                allow,
                {
                    req "cell" => cell: String,
                    req "ids" => ids: Vec<crate::SplitCellIds>
                },
                Self::SplitTableCell { cell, ids }
            ),
            "setTable" => usual_base::de_map!(
                obj,
                Self,
                allow,
                {
                    req "table" => table: String,
                    req "settings" => settings: Box<crate::DocTableChanges>
                },
                Self::SetTable { table, settings }
            ),
            "setTableCell" => usual_base::de_map!(
                obj,
                Self,
                allow,
                {
                    req "cell" => cell: String,
                    req "settings" => settings: Box<crate::DocCellChanges>
                },
                Self::SetTableCell { cell, settings }
            ),
            "restoreDocTable" => usual_base::de_map!(
                obj,
                Self,
                allow,
                { req "table" => table: Box<crate::DocTable> },
                Self::RestoreDocTable { table }
            ),
            "setLinkedTableStyle" => usual_base::de_map!(
                obj,
                Self,
                allow,
                {
                    req "block" => block: String,
                    opt "style" => style: String,
                    opt "look" => look: u16
                },
                Self::SetLinkedTableStyle { block, style, look }
            ),
            "setLink" => {
                let (object, block, link) = usual_base::de_map!(
                    obj,
                    (
                        Option<crate::DocPlace>,
                        Option<String>,
                        Box<crate::LinkReference>,
                    ),
                    allow,
                    {
                        opt "object" => object: crate::DocPlace,
                        opt "block" => block: String,
                        req "link" => link: Box<crate::LinkReference>
                    },
                    (object, block, link)
                )?;
                Ok(Self::SetLink {
                    target: Box::new(target_from(object, block)?),
                    link,
                })
            }
            "refreshLink" => {
                let (object, block, cached, checked, error, shown) = usual_base::de_map!(
                    obj,
                    (
                        Option<crate::DocPlace>,
                        Option<String>,
                        Option<Box<crate::LinkValue>>,
                        f64,
                        Option<crate::LinkError>,
                        Option<String>,
                    ),
                    allow,
                    {
                        opt "object" => object: crate::DocPlace,
                        opt "block" => block: String,
                        opt "cached" => cached: Box<crate::LinkValue>,
                        req "checked" => checked: f64,
                        opt "error" => error: crate::LinkError,
                        opt "shown" => shown: String
                    },
                    (object, block, cached, checked, error, shown)
                )?;
                Ok(Self::RefreshLink {
                    target: Box::new(target_from(object, block)?),
                    cached,
                    checked,
                    error,
                    shown,
                })
            }
            "restoreLink" => {
                let (object, block, state) = usual_base::de_map!(
                    obj,
                    (
                        Option<crate::DocPlace>,
                        Option<String>,
                        Box<crate::LinkState>,
                    ),
                    allow,
                    {
                        opt "object" => object: crate::DocPlace,
                        opt "block" => block: String,
                        req "state" => state: Box<crate::LinkState>
                    },
                    (object, block, state)
                )?;
                Ok(Self::RestoreLink {
                    target: Box::new(target_from(object, block)?),
                    state,
                })
            }
            "breakLink" => {
                let (object, block) = usual_base::de_map!(
                    obj,
                    (Option<crate::DocPlace>, Option<String>),
                    allow,
                    {
                        opt "object" => object: crate::DocPlace,
                        opt "block" => block: String
                    },
                    (object, block)
                )?;
                Ok(Self::BreakLink {
                    target: Box::new(target_from(object, block)?),
                })
            }
            "updateField" => usual_base::de_map!(
                obj,
                Self,
                allow,
                {
                    req "paragraph" => paragraph: String,
                    req "at" => at: u32,
                    req "value" => value: String
                },
                Self::UpdateField { paragraph, at, value }
            ),
            "setNoteOptions" => usual_base::de_map!(
                obj,
                Self,
                allow,
                {
                    req "kind" => kind: crate::NoteKind,
                    opt "options" => options: crate::NoteOptions
                },
                Self::SetNoteOptions { kind, options }
            ),
            "setBookmarkRange" => usual_base::de_map!(
                obj,
                Self,
                allow,
                {
                    req "id" => id: String,
                    req "range" => range: Box<crate::DocRange>
                },
                Self::SetBookmarkRange { id, range }
            ),
            "setBookmarks" => usual_base::de_map!(
                obj,
                Self,
                allow,
                { req "bookmarks" => bookmarks: Vec<crate::Bookmark> },
                Self::SetBookmarks { bookmarks }
            ),
            "addBookmark" => usual_base::de_map!(
                obj,
                Self,
                allow,
                {
                    req "bookmark" => bookmark: Box<crate::Bookmark>,
                    opt "at" => at: usize
                },
                Self::AddBookmark { bookmark, at }
            ),
            "removeBookmark" => usual_base::de_map!(
                obj,
                Self,
                allow,
                { req "id" => id: String },
                Self::RemoveBookmark { id }
            ),
            "renameBookmark" => usual_base::de_map!(
                obj,
                Self,
                allow,
                { req "id" => id: String, req "name" => name: String },
                Self::RenameBookmark { id, name }
            ),
            "setToc" => usual_base::de_map!(
                obj,
                Self,
                allow,
                {
                    def "options" => options: crate::Change<Box<crate::TocOptions>>,
                    req "toc" => toc: String,
                    req "levels" => levels: u8
                },
                Self::SetToc { options, toc, levels }
            ),
            "insertNote" => usual_base::de_map!(
                obj,
                Self,
                allow,
                {
                    req "paragraph" => paragraph: String,
                    req "at" => at: u32,
                    req "note" => note: Box<crate::DocNote>
                },
                Self::InsertNote { paragraph, at, note }
            ),
            "restoreDocNote" => usual_base::de_map!(
                obj,
                Self,
                allow,
                {
                    req "id" => id: String,
                    req "at" => at: usize,
                    opt "note" => note: Box<crate::DocNote>
                },
                Self::RestoreDocNote { id, at, note }
            ),
            "restoreDocPage" => {
                let stripped = obj.without_key("type")?;
                let settings: crate::DocPageChanges = serde_json::from_str(&stripped)?;
                Ok(Self::RestoreDocPage {
                    settings: Box::new(settings),
                })
            }
            "setDocPart" => usual_base::de_map!(
                obj,
                Self,
                allow,
                {
                    req "part" => part: crate::DocPart,
                    req "paragraphs" => paragraphs: Vec<crate::Paragraph>
                },
                Self::SetDocPart { part, paragraphs }
            ),
            "acceptSuggestions" => usual_base::de_map!(
                obj,
                Self,
                allow,
                {
                    opt "ids" => ids: Vec<String>,
                    opt "category" => category: crate::RevisionCategory
                },
                Self::AcceptSuggestions { ids, category }
            ),
            "rejectSuggestions" => usual_base::de_map!(
                obj,
                Self,
                allow,
                {
                    opt "ids" => ids: Vec<String>,
                    opt "category" => category: crate::RevisionCategory
                },
                Self::RejectSuggestions { ids, category }
            ),
            "setCommentRange" => usual_base::de_map!(
                obj,
                Self,
                allow,
                {
                    req "thread" => thread: String,
                    req "from" => from: crate::DocPlace,
                    req "to" => to: crate::DocPlace,
                    def "deleted" => deleted: bool
                },
                Self::SetCommentRange {
                    thread,
                    range: Box::new(crate::DocRange { from, to, deleted })
                }
            ),
            "addComment" => usual_base::de_map!(
                obj,
                Self,
                allow,
                {
                    req "from" => from: crate::DocPlace,
                    req "to" => to: crate::DocPlace,
                    def "deleted" => deleted: bool,
                    req "id" => id: Box<str>,
                    req "author" => author: Box<str>,
                    req "text" => text: Box<str>,
                    req "at" => at: f64
                },
                Self::AddComment {
                    anchor: Box::new(crate::DocRange { from, to, deleted }),
                    id,
                    author,
                    text,
                    at
                }
            ),
            "replyComment" => usual_base::de_map!(
                obj,
                Self,
                allow,
                {
                    req "thread" => thread: Box<str>,
                    req "id" => id: Box<str>,
                    req "author" => author: Box<str>,
                    req "text" => text: Box<str>,
                    req "at" => at: f64
                },
                Self::ReplyComment { thread, id, author, text, at }
            ),
            "editComment" => usual_base::de_map!(
                obj,
                Self,
                allow,
                {
                    req "id" => id: String,
                    req "text" => text: String,
                    req "at" => at: f64
                },
                Self::EditComment { id, text, at }
            ),
            "deleteComment" => usual_base::de_map!(
                obj,
                Self,
                allow,
                { req "id" => id: String },
                Self::DeleteComment { id }
            ),
            "resolveThread" => usual_base::de_map!(
                obj,
                Self,
                allow,
                { req "thread" => thread: String, req "resolved" => resolved: bool },
                Self::ResolveThread { thread, resolved }
            ),
            "restoreComments" => usual_base::de_map!(
                obj,
                Self,
                allow,
                { req "comments" => comments: Vec<crate::CommentThread> },
                Self::RestoreComments { comments }
            ),
            "restoreThread" => usual_base::de_map!(
                obj,
                Self,
                allow,
                {
                    req "thread" => thread: String,
                    req "at" => at: usize,
                    opt "value" => value: Box<crate::CommentThread>
                },
                Self::RestoreThread { thread, at, value }
            ),
            other => Err(de::Error::unknown_variant(other, OP_VARIANTS)),
        }
    }

    /// Deserializes a JSON array of operations directly from a JSON string.
    ///
    /// # Errors
    /// Returns any JSON syntax or operation schema error.
    pub fn vec_from_json_str(raw: &str) -> Result<Vec<Self>, serde_json::Error> {
        usual_base::de::parse_array(raw, Self::from_json_str)
    }
}

impl<'de> Deserialize<'de> for Op {
    fn deserialize<D: Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        usual_base::de::from_raw(d, Self::from_json_str)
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
