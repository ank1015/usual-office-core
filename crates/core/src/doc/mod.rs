//! A document: paragraphs of runs of text, laid out on pages
//! (decision 0029, `spec/docs/engine.md`).
//!
//! A place in a document is a paragraph's ID and an offset in its text, counted in UTF-16 code
//! units. Each edit is an operation on a paragraph, reversed by the edits that put back exactly
//! what it changed (`inverse`), not by the document put back whole: undoing it then changes
//! only that, whatever else changed in the document since.

mod anchors;
pub(crate) use anchors::shift_insert;
mod format_review;
pub mod links;
pub use format_review::{FormatProperty, FormatRevision};
mod blocks;

pub(crate) use blocks::read_blocks_str;
pub use blocks::{
    BandRevision, DocAfter, DocBlock, DocBody, DocCell, DocNote, DocPart, DocRow, DocTable,
    NoteKind, TableRevision, Toc, TocEntry, TocOptions,
};
#[cfg(feature = "files")]
pub use blocks::{TableCondition, WordTableStyle};
#[cfg(feature = "files")]
mod docx;
pub(crate) mod grid;
pub(crate) mod table;
pub use table::{DocCellChanges, DocTableChanges, DocTableStyle, SplitCellIds};
pub mod drawing;
mod page;
mod references;
pub(crate) use references::check_bookmarks;
pub(crate) mod review;
mod suggest;
mod table_bands;
mod table_review;
pub use drawing::{
    DrawingAnchor, DrawingAxis, DrawingShape, PictureBorder, PictureWrap, TextBoxStory,
};
pub use page::{
    CaptionLabel, DocBorder, DocBorderDisplay, DocBorderEffect, DocBorderSide, DocBorderStyle,
    DocColumns, DocLineNumbers, DocObject, DocPageChanges, LineNumberRestart, ReferenceDisplay,
};
mod paragraph;
pub use paragraph::{
    LineRule, ListLevel, ListNumbering, ParagraphBorders, TabAlignment, TabLeader, TabStop,
};
mod label;
mod model;
mod view_patch;
pub use view_patch::{ViewEntry, ViewPart};
pub(crate) mod styles;
pub(crate) mod text;

use std::collections::BTreeSet;

use crate::{Document, Error, Op};

#[cfg(feature = "files")]
pub use docx::{DocxLeftOut, DocxRead, doc_from_docx};
pub use model::{
    Bookmark, Doc, DocMargins, DocPage, DocPictureSize, DocPlace, DocRange, DocStyle, LETTER,
    MarginStory, MarginVariant, MarkChanges, Marks, NamedStyle, NoteFormat, NoteOptions,
    NotePlacement, NoteRestart, NumberingFormat, PageNumberFormat, Paragraph, ParagraphAlign,
    ParagraphChanges, ParagraphList, ResolvedAnchor, RevisionCategory, Run, SectionOptions,
    SectionStart, Suggestion, TextScript, UnderlineStyle,
};

/// The ID of a new document's one paragraph.
const FIRST_PARAGRAPH: &str = "p1";

/// The largest font size, in points, as Word's.
const MAX_FONT_SIZE: f64 = 1638.0;

impl Default for Doc {
    /// A new document: one empty paragraph of the `Normal` style, on Letter with 1 inch margins.
    fn default() -> Self {
        Self {
            styles: std::collections::BTreeMap::new(),
            style_defaults: None,
            bookmarks: Vec::new(),
            footnote_options: None,
            endnote_options: None,
            page: LETTER,
            header: Vec::new(),
            footer: Vec::new(),
            notes: Vec::new(),
            blocks: vec![DocBlock::Paragraph(Paragraph::new(
                FIRST_PARAGRAPH.to_owned(),
                styles::NORMAL.to_owned(),
            ))],
        }
    }
}

/// Every style a document has, as Word's built-in ones.
pub fn doc_styles() -> Vec<DocStyle> {
    styles::all()
}

impl Document {
    /// A document's content: its page, and its paragraphs, each list paragraph with its label.
    pub fn view(&self) -> Doc {
        let mut doc = self.doc.clone();
        let styles: std::collections::BTreeMap<_, _> = styles::resolved(&doc)
            .into_iter()
            .filter_map(|s| {
                let p = s.settings?.given();
                p.list.map(|list| (s.name, (list, p.numbering)))
            })
            .collect();
        let label = |labels: &mut label::Labels, p: &mut Paragraph| {
            if p.list.is_none()
                && p.suppress_style_list != Some(true)
                && let Some((list, numbering)) = styles.get(&p.style)
            {
                p.list = Some(list.clone());
                p.numbering.clone_from(numbering);
                labels.apply(p);
                p.list = None;
                p.numbering = None;
            } else {
                labels.apply(p);
            }
        };
        let mut body = label::Labels::default();
        for block in &mut doc.blocks {
            if let DocBlock::Paragraph(p) = block {
                label(&mut body, p);
            }
        }
        for boxes in [false, true] {
            for (_, list) in doc.lists_mut(boxes) {
                let mut labels = label::Labels::default();
                for p in list {
                    label(&mut labels, p);
                }
            }
        }
        references::labels(&mut doc);
        doc
    }

    /// Every style a document has (DOCS-MODEL-003).
    pub fn doc_styles(&self) -> Vec<DocStyle> {
        styles::resolved(&self.doc)
    }

    /// Makes an edit to a document: whether it changed it. Everything is checked before
    /// anything changes.
    pub(crate) fn edit_doc(&mut self, op: Op) -> Result<bool, Error> {
        if let Op::SetCommentRange { thread, range, .. } = op {
            review::check_range(&self.doc, &range)?;
            let Some(t) = self.comments.iter_mut().find(|t| t.id == thread) else {
                return Ok(false);
            };
            if t.doc_range().as_ref() == Some(&range) {
                return Ok(false);
            }
            t.set_range(range);
            return Ok(true);
        }
        if self.comments.is_empty() {
            return edit(&mut self.doc, op, Some(&self.assets));
        }
        let mut ranges: Vec<_> = self
            .comments
            .iter()
            .filter_map(crate::CommentThread::doc_range)
            .collect();
        // apply_one edits the batch's private copy, including when a review decision expands to several edits.
        let changed = review::edit_anchored(&mut self.doc, &mut ranges, op, Some(&self.assets))?;
        if changed {
            for (thread, range) in self.comments.iter_mut().zip(ranges) {
                thread.set_range(range);
            }
        }
        Ok(changed)
    }

    /// The operations that undo an edit to a document exactly, applied in order after it:
    /// worked out before it. `None` when it would be refused.
    pub(crate) fn doc_inverse(&self, op: &Op) -> Option<Vec<Op>> {
        self.inverse_replaying(op, false)
    }

    /// `doc_inverse`, which replays an edit and its reverse on a copy of the document only
    /// when no shortcut gives the same result. Tests compare the two.
    fn inverse_replaying(&self, op: &Op, always: bool) -> Option<Vec<Op>> {
        let restore = |thread: &crate::CommentThread| {
            Some(Op::SetCommentRange {
                thread: thread.id.clone(),
                range: thread.doc_range()?,
            })
        };
        if let Op::SetCommentRange { thread, .. } = op {
            return Some(
                self.comments
                    .iter()
                    .filter(|t| t.id == *thread)
                    .filter_map(restore)
                    .collect(),
            );
        }
        let doc = &self.doc;
        let mut back = inverse_with_notes(doc, op, always)?;
        let check_bookmarks = !doc.bookmarks.is_empty() && !op.is_bookmark_edit();
        if !self.comments.is_empty() || check_bookmarks {
            // A collapse loses information. Save only those anchors that reversing the
            // text itself cannot recover, leaving messages and concurrent replies alone.
            let mut ranges: Vec<_> = self
                .comments
                .iter()
                .filter_map(crate::CommentThread::doc_range)
                .collect();
            let mut marks: Vec<_> = if check_bookmarks {
                doc.bookmarks.iter().map(|b| b.range.clone()).collect()
            } else {
                Vec::new()
            };
            if always || !anchors::round_trip(doc, op, &back, &mut [&mut ranges, &mut marks]) {
                let mut cursor = self.doc.clone();
                review::edit_anchored(&mut cursor, &mut ranges, op.clone(), None).ok()?;
                for undo in &back {
                    review::edit_anchored(&mut cursor, &mut ranges, undo.clone(), None).ok()?;
                }
                marks = cursor.bookmarks.into_iter().map(|b| b.range).collect();
            }
            if check_bookmarks {
                back.extend(
                    doc.bookmarks
                        .iter()
                        .zip(&marks)
                        .filter(|(before, restored)| before.range != **restored)
                        .map(|(before, _)| Op::SetBookmarkRange {
                            id: before.id.clone(),
                            range: before.range.clone(),
                        }),
                );
            }
            back.extend(
                self.comments
                    .iter()
                    .zip(ranges)
                    .filter(|(t, r)| {
                        t.from.as_ref() != Some(&r.from)
                            || t.to.as_ref() != Some(&r.to)
                            || t.deleted != r.deleted
                    })
                    .filter_map(|(t, _)| restore(t)),
            );
        }
        Some(back)
    }
}

/// Makes an edit to a document: whether it changed it, or why it is refused (and then it
/// changed nothing).
pub(crate) fn edit(doc: &mut Doc, op: Op, assets: Option<&crate::Assets>) -> Result<bool, Error> {
    if let Some(edits) = review::decision(doc, &op) {
        let mut next = doc.clone();
        let mut changed = false;
        for edit_op in edits {
            changed |= edit(&mut next, edit_op, assets)?;
        }
        *doc = next;
        return Ok(changed);
    }
    if !doc.bookmarks.is_empty() && !op.is_bookmark_edit() {
        let before = anchors::before_edit(doc, &op);
        let mut ranges: Vec<_> = doc.bookmarks.iter().map(|b| b.range.clone()).collect();
        let changed = edit_unanchored(doc, op.clone(), assets)?;
        if changed {
            anchors::move_ranges(&before, doc, &op, &mut ranges);
            for (bookmark, range) in doc.bookmarks.iter_mut().zip(ranges) {
                bookmark.range = range;
            }
        }
        return Ok(changed);
    }
    edit_unanchored(doc, op, assets)
}

fn edit_unanchored(doc: &mut Doc, op: Op, assets: Option<&crate::Assets>) -> Result<bool, Error> {
    if doc.notes.is_empty() || !deletes_note_text(doc, &op) {
        return edit_inner(doc, op, assets);
    }
    let previous = references::referenced(doc);
    let changed = edit_inner(doc, op, assets)?;
    if changed {
        references::prune(doc, &previous);
    }
    Ok(changed)
}

fn deletes_note_text(doc: &Doc, op: &Op) -> bool {
    let Op::DeleteText {
        paragraph,
        from,
        to,
        ..
    } = op
    else {
        return false;
    };
    doc.paragraph(paragraph).is_some_and(|p| {
        let mut offset = 0;
        p.runs.iter().any(|run| {
            let at = offset;
            offset += text::length(&run.text);
            at >= *from && at < *to && matches!(run.marks.object, Some(DocObject::Note { .. }))
        })
    })
}

fn can_remove_reference(op: &Op) -> bool {
    matches!(
        op,
        Op::DeleteText { .. }
            | Op::RemoveParagraphs { .. }
            | Op::SetDoc { .. }
            | Op::SetDocPart { .. }
            | Op::RemoveTableRows { .. }
            | Op::RemoveTableColumns { .. }
            | Op::RestoreDocTable { .. }
            | Op::RestoreDocNote { .. }
    )
}

#[allow(clippy::too_many_lines)] // One arm for each operation.
fn edit_inner(doc: &mut Doc, op: Op, assets: Option<&crate::Assets>) -> Result<bool, Error> {
    match op {
        Op::InsertText {
            paragraph,
            at,
            text,
            marks,
            ..
        } => {
            let marks = marks.map(checked_marks).transpose()?;
            one(doc, &paragraph, assets, |p| {
                text::insert(p, at, text, marks, assets)
            })
        }
        Op::DeleteText {
            paragraph,
            from,
            to,
            ..
        } => one(doc, &paragraph, assets, |p| {
            text::check_span(p, from, to)?;
            let first = text::cut(&mut p.runs, from);
            let last = text::cut(&mut p.runs, to);
            p.runs.drain(first..last);
            text::normalize(&mut p.runs);
            Ok(())
        }),
        Op::FormatText {
            paragraph,
            from,
            to,
            marks,
            ..
        } => {
            let given = checked_marks(marks.given())?;
            let marks = marks.with_values(given);
            if marks.picture_size.is_some_and(|size| !size.valid()) {
                return Err(Error::InvalidDoc(
                    "a picture needs positive dimensions".into(),
                ));
            }
            one(doc, &paragraph, assets, |p| {
                text::check_span(p, from, to)?;
                let first = text::cut(&mut p.runs, from);
                let last = text::cut(&mut p.runs, to);
                for run in &mut p.runs[first..last] {
                    if marks.changes_picture()
                        && !matches!(run.marks.object, Some(DocObject::Picture { .. }))
                    {
                        return Err(Error::InvalidDoc(
                            "only an existing picture can be changed".into(),
                        ));
                    }
                    if let Some(drawing) = marks.drawing.as_deref()
                        && !matches!(
                            (&run.marks.object, drawing),
                            (Some(DocObject::Picture { .. }), DocObject::Picture { .. })
                                | (Some(DocObject::Shape(_)), DocObject::Shape(_))
                        )
                    {
                        return Err(Error::InvalidDoc(
                            "only an existing drawing of the same kind can be replaced".into(),
                        ));
                    }
                    marks.apply(&mut run.marks);
                    if marks.drawing.is_some() {
                        page::check_object(&run.text, &run.marks, assets)?;
                    }
                }
                text::normalize(&mut p.runs);
                Ok(())
            })
        }
        Op::SplitParagraph {
            paragraph, at, id, ..
        } => {
            let (list, index) = doc.location(&paragraph)?;
            crate::validate::check_id(&id)?;
            if doc.has_id(&id) {
                return Err(Error::DuplicateId {
                    kind: "paragraph",
                    id,
                });
            }
            let mut p = paragraph_of(doc, &paragraph)?.clone();
            text::check_offset(&p, at)?;
            let at_end = at == text::paragraph_length(&p);
            let cut = text::cut(&mut p.runs, at);
            let rest = p.runs.split_off(cut);
            text::normalize(&mut p.runs);
            let style = match styles::following(doc, &p.style) {
                Some(next) if at_end => next.to_owned(),
                _ => p.style.clone(),
            };
            let mut new = Paragraph::new(id, style).setting_as(&p);
            p.page_break_after = None;
            p.section_end = None;
            new.inserted = None;
            new.joined = p.joined.take();
            new.section_break_after = p.section_break_after.take();
            new.runs = rest;
            text::normalize(&mut new.runs);
            doc.splice(
                list.as_deref(),
                index,
                1,
                vec![DocBlock::Paragraph(p), DocBlock::Paragraph(new)],
            )?;
            Ok(true)
        }
        Op::JoinParagraphs { paragraph, .. } => {
            let (list, index) = doc.location(&paragraph)?;
            let mut p = paragraph_of(doc, &paragraph)?.clone();
            let next = doc.following(&paragraph).ok_or_else(|| {
                Error::InvalidDoc(format!(
                    "{paragraph:?} is the document's last paragraph: there is none after it to join"
                ))
            })?;
            p.page_break_after = next.page_break_after;
            p.section_end.clone_from(&next.section_end);
            p.joined.clone_from(&next.joined);
            p.section_break_after = next.section_break_after;
            p.runs.extend(next.runs.clone());
            text::normalize(&mut p.runs);
            doc.splice(list.as_deref(), index, 2, vec![DocBlock::Paragraph(p)])?;
            Ok(true)
        }
        Op::SetParagraph {
            paragraph,
            style,
            settings,
            ..
        } => {
            if let Some(style) = &style {
                check_style(style, &doc.styles)?;
            }
            let mut settings = settings.unwrap_or_default();
            if let crate::Change::Set(mark) = &mut settings.mark {
                **mark = checked_paragraph_mark(std::mem::take(mark.as_mut()))?;
            }
            let given = settings.given();
            check_revision_styles(&given, &doc.styles)?;
            check_settings(&given)?;
            if !settings.section_end.is_keep() {
                return structural(doc, assets, |d| {
                    let (list, index) = d.location(&paragraph)?;
                    if list.is_some() {
                        return Err(Error::InvalidDoc("a section must end in the body".into()));
                    }
                    let DocBlock::Paragraph(p) = &mut d.blocks[index] else {
                        return Err(Error::UnknownParagraph(paragraph));
                    };
                    if let Some(style) = style {
                        p.style = style;
                    }
                    settings.apply(p);
                    Ok(())
                });
            }
            one(doc, &paragraph, assets, |p| {
                if let Some(style) = &style {
                    p.style.clone_from(style);
                }
                settings.apply(p);
                Ok(())
            })
        }
        Op::InsertParagraphs {
            after,
            container,
            paragraphs,
            ..
        } => {
            let (list, at) = match (after, container) {
                (Some(_), Some(_)) => return Err(Error::InvalidDoc("give after or in".into())),
                (Some(DocAfter::Id(id)), None) => {
                    let (list, at) = doc.location(&id)?;
                    (list, at + 1)
                }
                (Some(DocAfter::Start { container }), None) => (Some(container), 0),
                (None, container) => (container, 0),
            };
            structural(doc, assets, |d| {
                d.splice(list.as_deref(), at, 0, paragraphs)
            })
        }
        Op::RemoveParagraphs { paragraphs, .. } => {
            let ids: BTreeSet<_> = paragraphs.iter().map(String::as_str).collect();
            for id in &ids {
                doc.location(id)?;
            }
            structural(doc, assets, |d| {
                d.blocks.retain(|b| !ids.contains(b.id()));
                for b in &mut d.blocks {
                    if let DocBlock::Table(t) = b {
                        t.remove_nested(&ids)?;
                    }
                }
                for boxes in [false, true] {
                    for (key, list) in d.lists_mut(boxes) {
                        let occupied = !list.is_empty();
                        list.retain(|p| !ids.contains(p.id.as_str()));
                        if occupied && list.is_empty() && matches!(key, "header" | "footer") {
                            return Err(Error::InvalidDoc(
                                "a list keeps at least one paragraph".into(),
                            ));
                        }
                    }
                }
                Ok(())
            })
        }
        Op::SetStyle { key, definition } => structural(doc, assets, |d| {
            if let Some(style) = definition {
                d.styles.insert(key, *style);
            } else {
                d.styles.remove(&key);
            }
            Ok(())
        }),
        Op::SetDocPage { settings } => set_page(doc, settings, false, assets),
        Op::RestoreDocPage { settings } => set_page(doc, settings, true, assets),
        Op::SetDocPart {
            part, paragraphs, ..
        } => structural(doc, assets, |d| {
            match part {
                DocPart::Header => d.header = paragraphs,
                DocPart::Footer => d.footer = paragraphs,
            }
            Ok(())
        }),
        Op::SetDoc { paragraphs, .. } => structural(doc, assets, |d| {
            d.blocks = paragraphs.into_blocks();
            Ok(())
        }),
        Op::SetLinkedTableStyle { block, style, look } => {
            let Some(DocBlock::Linked(b)) = doc.blocks.iter_mut().find(|b| b.id() == block) else {
                return Err(Error::InvalidDoc("missing linked table".into()));
            };
            if b.style == style && b.look == look {
                return Ok(false);
            }
            b.style = style;
            b.look = look;
            Ok(true)
        }
        op @ (Op::SetLink { .. } | Op::RefreshLink { .. } | Op::RestoreLink { .. }) => {
            links::change(doc, op)
        }
        Op::UpdateField {
            paragraph,
            at,
            value,
        } => one(doc, &paragraph, assets, |p| {
            let i = references::reference_run(p, at)
                .ok_or_else(|| Error::InvalidDoc("no cross-reference at this position".into()))?;
            if let Some(DocObject::Reference { value: old, .. }) = &mut p.runs[i].marks.object {
                *old = value;
            }
            Ok(())
        }),
        Op::SetNoteOptions { kind, options } => {
            if let Some(o) = options {
                o.check(kind)?;
            }
            let target = match kind {
                NoteKind::Foot => &mut doc.footnote_options,
                NoteKind::End => &mut doc.endnote_options,
            };
            Ok(std::mem::replace(target, options) != options)
        }
        Op::SetBookmarkRange { id, range } => {
            review::check_range(doc, &range)?;
            let Some(b) = doc.bookmarks.iter_mut().find(|b| b.id == id) else {
                return Ok(false);
            };
            Ok(std::mem::replace(&mut b.range, range) != b.range)
        }
        Op::SetBookmarks { bookmarks } => {
            references::check_bookmarks(doc, &bookmarks)?;
            Ok(std::mem::replace(&mut doc.bookmarks, bookmarks) != doc.bookmarks)
        }
        Op::AddBookmark { bookmark, at } => {
            let at = at.unwrap_or(doc.bookmarks.len());
            if at > doc.bookmarks.len() {
                return Err(Error::InvalidDoc(format!(
                    "a bookmark is added at 0 to {}",
                    doc.bookmarks.len()
                )));
            }
            let mut next = doc.bookmarks.clone();
            next.insert(at, bookmark);
            references::check_bookmarks(doc, &next)?;
            doc.bookmarks = next;
            Ok(true)
        }
        Op::RemoveBookmark { id } => {
            let before = doc.bookmarks.len();
            doc.bookmarks.retain(|b| b.id != id);
            Ok(doc.bookmarks.len() != before)
        }
        Op::RenameBookmark { id, name } => {
            let Some(at) = doc.bookmarks.iter().position(|b| b.id == id) else {
                return Ok(false);
            };
            if doc.bookmarks[at].name == name {
                return Ok(false);
            }
            let mut next = doc.bookmarks.clone();
            next[at].name = name;
            references::check_bookmarks(doc, &next)?;
            doc.bookmarks = next;
            Ok(true)
        }
        Op::SetToc {
            toc,
            levels,
            options,
        } => {
            if !(1..=9).contains(&levels) {
                return Err(Error::InvalidDoc(
                    "a table of contents has 1 to 9 levels".into(),
                ));
            }
            let t = doc
                .blocks
                .iter_mut()
                .find_map(|b| match b {
                    DocBlock::Toc(t) if t.id == toc => Some(t),
                    _ => None,
                })
                .ok_or_else(|| Error::InvalidDoc(format!("no table of contents {toc:?}")))?;
            let previous = t.options.clone();
            options.apply_to(&mut t.options);
            let changed = t.levels != levels || t.options != previous || !t.manual_rows.is_empty();
            t.manual_rows.clear();
            t.levels = levels;
            Ok(changed)
        }
        Op::InsertNote {
            paragraph,
            at,
            note,
        } => references::insert(doc, paragraph, at, note, assets),
        Op::RestoreDocNote { id, at, note, .. } => references::set_note(doc, &id, at, note, assets),
        _ => table::edit(doc, op, assets),
    }
}

/// The operations that undo an edit to a document, applied in order after it, worked out from
/// the document before it: `None` when it would be refused.
#[allow(clippy::too_many_lines)] // One arm for each operation.
fn inverse(doc: &Doc, op: &Op) -> Option<Vec<Op>> {
    let paragraph_of = |id: &str| doc.paragraph(id);
    Some(match op {
        Op::InsertText {
            paragraph,
            at,
            text,
            ..
        } => {
            if text.is_empty() {
                return Some(Vec::new());
            }
            vec![Op::DeleteText {
                paragraph: paragraph.clone(),
                from: *at,
                to: at.checked_add(text::length(text))?,
            }]
        }
        Op::DeleteText {
            paragraph,
            from,
            to,
            ..
        } => text::pieces(paragraph_of(paragraph)?, *from, *to)?
            .into_iter()
            .map(|(at, run)| Op::InsertText {
                paragraph: paragraph.clone(),
                at,
                text: run.text,
                marks: Some(run.marks),
            })
            .collect(),
        Op::FormatText {
            paragraph,
            from,
            to,
            marks,
            ..
        } => {
            let mut back: Vec<(u32, u32, MarkChanges)> = Vec::new();
            for (at, run) in text::pieces(paragraph_of(paragraph)?, *from, *to)? {
                let end = at + text::length(&run.text);
                let undo = marks.undoing(&run.marks);
                match back.last_mut() {
                    Some((_, last_end, last)) if *last == undo => *last_end = end,
                    _ => back.push((at, end, undo)),
                }
            }
            back.into_iter()
                .map(|(from, to, marks)| Op::FormatText {
                    paragraph: paragraph.clone(),
                    from,
                    to,
                    marks,
                })
                .collect()
        }
        Op::SplitParagraph { paragraph, .. } => vec![Op::JoinParagraphs {
            paragraph: paragraph.clone(),
        }],
        Op::JoinParagraphs { paragraph, .. } => {
            let first = paragraph_of(paragraph)?;
            let next = doc.following(paragraph)?;
            let mut back = vec![Op::SplitParagraph {
                paragraph: paragraph.clone(),
                at: text::paragraph_length(first),
                id: next.id.clone(),
            }];
            if first.joined.is_some()
                || first.section_break_after.is_some()
                || first.section_end.is_some()
                || first.page_break_after.is_some()
            {
                back.push(Op::SetParagraph {
                    paragraph: paragraph.clone(),
                    style: None,
                    settings: Some(ParagraphChanges {
                        page_break_after: first
                            .page_break_after
                            .map_or(crate::Change::Keep, crate::Change::Set),
                        joined: first
                            .joined
                            .clone()
                            .map_or(crate::Change::Keep, crate::Change::Set),
                        section_end: first
                            .section_end
                            .clone()
                            .map_or(crate::Change::Keep, crate::Change::Set),
                        section_break_after: first
                            .section_break_after
                            .map_or(crate::Change::Keep, crate::Change::Set),
                        ..Default::default()
                    }),
                });
            }
            let mut made = first.clone();
            made.inserted = None;
            made.page_break_after = next.page_break_after;
            made.section_end.clone_from(&next.section_end);
            made.joined.clone_from(&next.joined);
            made.section_break_after = next.section_break_after;
            if next.runs.is_empty()
                && let Some(style) = styles::following(doc, &first.style)
            {
                made.style = style.into();
            }
            let settings = ParagraphChanges::between(&made, next);
            if next.style != made.style || !settings.is_empty() {
                back.push(Op::SetParagraph {
                    paragraph: next.id.clone(),
                    style: (next.style != made.style).then(|| next.style.clone()),
                    settings: (!settings.is_empty()).then_some(settings),
                });
            }
            back
        }
        Op::SetParagraph {
            paragraph,
            style,
            settings,
            ..
        } => {
            let was = paragraph_of(paragraph)?;
            let style = style
                .as_ref()
                .filter(|style| **style != was.style)
                .map(|_| was.style.clone());
            let settings = settings
                .as_ref()
                .map(|settings| settings.undoing(was))
                .filter(|settings| !settings.is_empty());
            if style.is_none() && settings.is_none() {
                return Some(Vec::new());
            }
            vec![Op::SetParagraph {
                paragraph: paragraph.clone(),
                style,
                settings,
            }]
        }
        Op::SetStyle { key, .. } => vec![Op::SetStyle {
            key: key.clone(),
            definition: doc.styles.get(key).cloned().map(Box::new),
        }],
        Op::SetDocPage { settings, .. } | Op::RestoreDocPage { settings, .. } => {
            let settings = settings.undoing(&doc.page);
            if settings.clone().edit(&mut doc.page.clone(), false).is_ok() {
                vec![Op::SetDocPage { settings }]
            } else {
                vec![Op::RestoreDocPage { settings }]
            }
        }
        Op::SetDocPart { part, .. } => vec![Op::SetDocPart {
            part: *part,
            paragraphs: part.paragraphs(doc).to_vec(),
        }],
        Op::InsertParagraphs {
            paragraphs,
            after,
            container,
            ..
        } => {
            let key = match after {
                Some(DocAfter::Start { container }) => Some(container.as_str()),
                _ => container.as_deref(),
            };
            let empty_part = match key {
                Some("header") if doc.header.is_empty() => Some(DocPart::Header),
                Some("footer") if doc.footer.is_empty() => Some(DocPart::Footer),
                _ => None,
            };
            if let Some(part) = empty_part {
                return Some(vec![Op::SetDocPart {
                    part,
                    paragraphs: Vec::new(),
                }]);
            }
            if paragraphs.is_empty() {
                return Some(Vec::new());
            }
            vec![Op::RemoveParagraphs {
                paragraphs: paragraphs.iter().map(|p| p.id().to_owned()).collect(),
            }]
        }
        Op::RemoveParagraphs { paragraphs, .. } => {
            // Each run of paragraphs taken out side by side, put back after the one before it.
            let gone: BTreeSet<&str> = paragraphs.iter().map(String::as_str).collect();
            let mut back: Vec<Op> = Vec::new();
            let mut restore_list = |container: Option<&str>, blocks: Vec<DocBlock>| {
                let mut after = None;
                for b in blocks {
                    let id = b.id().to_owned();
                    if gone.contains(id.as_str()) {
                        back.push(Op::InsertParagraphs {
                            container: if after.is_none() {
                                container.map(str::to_owned)
                            } else {
                                None
                            },
                            after: after.clone().map(DocAfter::Id),
                            paragraphs: vec![b],
                        });
                    }
                    after = Some(id);
                }
            };
            restore_list(None, doc.blocks.clone());
            let removed_cells: BTreeSet<_> = doc
                .blocks
                .iter()
                .filter_map(|b| match b {
                    DocBlock::Table(t) => Some(t),
                    _ => None,
                })
                .flat_map(DocTable::descendants)
                .filter(|t| gone.contains(t.id.as_str()))
                .flat_map(DocTable::descendants)
                .flat_map(|t| &t.rows)
                .flat_map(|r| &r.cells)
                .map(|c| c.id.as_str())
                .collect();
            let nested: std::collections::BTreeMap<_, _> = doc
                .cells()
                .filter(|c| !c.tables_before.is_empty())
                .map(|c| (c.id.as_str(), c))
                .collect();
            for (key, list) in doc.lists().filter(|(k, _)| !removed_cells.contains(k)) {
                restore_list(
                    Some(key),
                    nested.get(key).map_or_else(
                        || list.iter().cloned().map(DocBlock::Paragraph).collect(),
                        |c| c.blocks(),
                    ),
                );
            }
            back
        }
        Op::SetDoc { .. } => vec![Op::SetDoc {
            paragraphs: DocBody::Blocks {
                blocks: doc.blocks.clone(),
            },
        }],
        Op::SetLinkedTableStyle { block, .. } => {
            let DocBlock::Linked(b) = doc.blocks.iter().find(|b| b.id() == block)? else {
                return None;
            };
            vec![Op::SetLinkedTableStyle {
                block: block.clone(),
                style: b.style.clone(),
                look: b.look,
            }]
        }
        Op::SetLink { target, .. }
        | Op::RefreshLink { target, .. }
        | Op::RestoreLink { target, .. } => vec![Op::RestoreLink {
            target: target.clone(),
            state: target.state(doc)?.clone(),
        }],
        Op::UpdateField { paragraph, at, .. } => {
            let p = doc.paragraph(paragraph)?;
            let Some(DocObject::Reference { value, .. }) =
                &p.runs[references::reference_run(p, *at)?].marks.object
            else {
                return None;
            };
            vec![Op::UpdateField {
                paragraph: paragraph.clone(),
                at: *at,
                value: value.clone(),
            }]
        }
        Op::SetNoteOptions { kind, .. } => vec![Op::SetNoteOptions {
            kind: *kind,
            options: match kind {
                NoteKind::Foot => doc.footnote_options,
                NoteKind::End => doc.endnote_options,
            },
        }],
        Op::SetBookmarkRange { id, .. } => doc
            .bookmarks
            .iter()
            .filter(|b| b.id == *id)
            .map(|b| Op::SetBookmarkRange {
                id: id.clone(),
                range: b.range.clone(),
            })
            .collect(),
        Op::SetBookmarks { .. } => vec![Op::SetBookmarks {
            bookmarks: doc.bookmarks.clone(),
        }],
        Op::AddBookmark { bookmark, .. } => vec![Op::RemoveBookmark {
            id: bookmark.id.clone(),
        }],
        Op::RemoveBookmark { id } => doc
            .bookmarks
            .iter()
            .position(|b| b.id == *id)
            .map(|at| Op::AddBookmark {
                bookmark: doc.bookmarks[at].clone(),
                at: Some(at),
            })
            .into_iter()
            .collect(),
        Op::RenameBookmark { id, .. } => doc
            .bookmarks
            .iter()
            .filter(|b| b.id == *id)
            .map(|b| Op::RenameBookmark {
                id: id.clone(),
                name: b.name.clone(),
            })
            .collect(),
        Op::SetToc { toc, options, .. } => {
            let t = doc.blocks.iter().find_map(|b| match b {
                DocBlock::Toc(t) if &t.id == toc => Some(t),
                _ => None,
            })?;
            if t.manual_rows.is_empty() {
                vec![Op::SetToc {
                    toc: toc.clone(),
                    levels: t.levels,
                    options: if options.is_keep() {
                        crate::Change::Keep
                    } else {
                        t.options
                            .clone()
                            .map_or(crate::Change::Clear, crate::Change::Set)
                    },
                }]
            } else {
                vec![Op::SetDoc {
                    paragraphs: DocBody::Blocks {
                        blocks: doc.blocks.clone(),
                    },
                }]
            }
        }
        Op::InsertNote {
            paragraph,
            at,
            note,
            ..
        } => {
            let mut undo = vec![Op::DeleteText {
                paragraph: paragraph.clone(),
                from: *at,
                to: at.checked_add(1)?,
            }];
            // An older standalone reference would otherwise keep the newly supplied body alive.
            // A reference in a text box or a section's margin keeps no body, so taking it out
            // leaves the body.
            if !references::keeps_notes(doc, paragraph)
                || references::referenced(doc).contains(&note.id)
            {
                undo.push(Op::RestoreDocNote {
                    id: note.id.clone(),
                    at: 0,
                    note: None,
                });
            }
            undo
        }
        Op::RestoreDocNote { id, .. } => vec![
            doc.notes
                .iter()
                .enumerate()
                .find(|(_, n)| &n.id == id)
                .map_or_else(
                    || Op::RestoreDocNote {
                        id: id.clone(),
                        at: 0,
                        note: None,
                    },
                    |(i, n)| references::restore(i, n),
                ),
        ],
        _ => return table::inverse(doc, op),
    })
}

/// Note bodies live outside the edited text. A reverse also restores any bodies lost
/// when their last reference disappears, including when undo removes a newly added reference.
/// The edit and its reverse are replayed to find the lost notes only when it may lose one
/// (`always` replays them for every edit that can take out a reference, for tests).
fn inverse_with_notes(doc: &Doc, op: &Op, always: bool) -> Option<Vec<Op>> {
    if let Some(edits) = review::decision(doc, op) {
        let mut cursor = doc.clone();
        let mut back = Vec::new();
        for edit_op in edits {
            back.push(inverse_with_notes(&cursor, &edit_op, always)?);
            edit(&mut cursor, edit_op, None).ok()?;
        }
        return Some(back.into_iter().rev().flatten().collect());
    }
    let mut back = inverse(doc, op)?;
    if doc.notes.is_empty() || !(can_remove_reference(op) || back.iter().any(can_remove_reference))
    {
        return Some(back);
    }
    match op {
        Op::InsertText { marks, .. }
            if !matches!(
                marks.as_ref().and_then(|m| m.object.as_ref()),
                Some(DocObject::Note { .. })
            ) =>
        {
            return Some(back);
        }
        Op::DeleteText { .. } if !deletes_note_text(doc, op) => return Some(back),
        _ if always => {}
        Op::InsertParagraphs { paragraphs, .. } if !paragraphs.iter().any(may_hold_reference) => {
            return Some(back);
        }
        Op::RemoveParagraphs { paragraphs, .. } if !removes_reference(doc, paragraphs) => {
            return Some(back);
        }
        Op::InsertTable { table, .. } if !table_may_hold_reference(table) => return Some(back),
        Op::InsertTableRows { rows, .. }
            if !cells_may_hold_reference(rows.iter().flat_map(|r| &r.cells)) =>
        {
            return Some(back);
        }
        Op::InsertTableColumns { cells, .. }
            if !cells_may_hold_reference(cells.iter().flatten()) =>
        {
            return Some(back);
        }
        _ => {}
    }
    let mut after = doc.clone();
    edit(&mut after, op.clone(), None).ok()?;
    if matches!(op, Op::RemoveParagraphs { .. }) {
        // A removed note is restored with all its paragraphs, including any named
        // explicitly in the same removal. Its paragraph list no longer exists here.
        back.retain(|undo| {
            let Op::InsertParagraphs {
                after: anchor,
                container,
                ..
            } = undo
            else {
                return true;
            };
            let key = match anchor {
                Some(DocAfter::Id(id)) => doc.location(id).ok().and_then(|(key, _)| key),
                Some(DocAfter::Start { container }) => Some(container.clone()),
                None => container.clone(),
            };
            !key.is_some_and(|key| {
                doc.notes.iter().any(|n| n.id == key) && !after.notes.iter().any(|n| n.id == key)
            })
        });
    }
    for undo in &back {
        edit(&mut after, undo.clone(), None).ok()?;
    }
    for (at, note) in doc.notes.iter().enumerate() {
        if !after.notes.iter().any(|n| n.id == note.id) {
            back.push(references::restore(at, note));
        }
    }
    Some(back)
}

/// Whether a block may hold what keeps a note: a reference, a text box (whose story may hold
/// one), a section's stories, or a table's tracked original. Moving blocks without any keeps
/// every note, so their reverse puts no note bodies back.
fn may_hold_reference(block: &DocBlock) -> bool {
    match block {
        DocBlock::Paragraph(p) => paragraph_may_hold_reference(p),
        DocBlock::Table(t) => table_may_hold_reference(t),
        DocBlock::Toc(_) => false,
        DocBlock::Linked(_) => true,
    }
}

fn paragraph_may_hold_reference(p: &Paragraph) -> bool {
    p.section_end.is_some()
        || p.runs.iter().any(|r| {
            matches!(
                r.marks.object,
                Some(DocObject::Note { .. } | DocObject::Shape(_))
            )
        })
}

fn table_may_hold_reference(t: &DocTable) -> bool {
    let mut paragraphs = Vec::new();
    t.reading_order(&mut paragraphs);
    t.descendants().any(|t| t.revision.is_some())
        || paragraphs.into_iter().any(paragraph_may_hold_reference)
}

fn cells_may_hold_reference<'a>(mut cells: impl Iterator<Item = &'a DocCell>) -> bool {
    cells.any(|c| {
        c.paragraphs.iter().any(paragraph_may_hold_reference)
            || c.tables_before
                .values()
                .flatten()
                .any(table_may_hold_reference)
    })
}

/// Whether taking out these paragraphs or blocks may take what keeps a note with them.
fn removes_reference(doc: &Doc, ids: &[String]) -> bool {
    let ids: BTreeSet<_> = ids.iter().map(String::as_str).collect();
    doc.blocks
        .iter()
        .any(|b| ids.contains(b.id()) && may_hold_reference(b))
        || doc
            .blocks
            .iter()
            .filter_map(|b| match b {
                DocBlock::Table(t) => Some(t),
                _ => None,
            })
            .flat_map(DocTable::descendants)
            .any(|t| ids.contains(t.id.as_str()) && table_may_hold_reference(t))
        || doc
            .all_paragraphs()
            .any(|p| ids.contains(p.id.as_str()) && paragraph_may_hold_reference(p))
}

/// An edit to one paragraph, made on a copy of it, put in its place when it is taken: whether
/// it changed it.
fn one(
    doc: &mut Doc,
    id: &str,
    assets: Option<&crate::Assets>,
    change: impl FnOnce(&mut Paragraph) -> Result<(), Error>,
) -> Result<bool, Error> {
    let (list, index) = doc.location(id)?;
    let old = paragraph_of(doc, id)?;
    let mut p = old.clone();
    change(&mut p)?;
    if p == *old {
        return Ok(false);
    }
    // Adding or replacing a drawing story also changes the document-wide paragraph namespace.
    if stories_in(old).ne(stories_in(&p)) {
        return structural(doc, assets, |d| {
            d.splice(list.as_deref(), index, 1, vec![DocBlock::Paragraph(p)])
        });
    }
    doc.splice(list.as_deref(), index, 1, vec![DocBlock::Paragraph(p)])?;
    Ok(true)
}

fn stories_in(p: &Paragraph) -> impl Iterator<Item = &TextBoxStory> {
    p.runs.iter().filter_map(|r| match &r.marks.object {
        Some(DocObject::Shape(s)) => s.story.as_deref(),
        _ => None,
    })
}

fn paragraph_of<'a>(doc: &'a Doc, id: &str) -> Result<&'a Paragraph, Error> {
    doc.paragraph(id)
        .ok_or_else(|| Error::UnknownParagraph(id.to_owned()))
}

fn set_page(
    doc: &mut Doc,
    settings: DocPageChanges,
    restoring: bool,
    assets: Option<&crate::Assets>,
) -> Result<bool, Error> {
    if settings.section.is_keep() {
        return settings.edit(&mut doc.page, restoring);
    }
    structural(doc, assets, |d| {
        settings.edit(&mut d.page, restoring).map(|_| ())
    })
}

fn structural(
    doc: &mut Doc,
    assets: Option<&crate::Assets>,
    change: impl FnOnce(&mut Doc) -> Result<(), Error>,
) -> Result<bool, Error> {
    let mut next = doc.clone();
    change(&mut next)?;
    commit_structural(doc, next, assets)
}

fn commit_structural(
    doc: &mut Doc,
    mut next: Doc,
    assets: Option<&crate::Assets>,
) -> Result<bool, Error> {
    if !doc.notes.is_empty() {
        references::prune(&mut next, &references::referenced(doc));
    }
    normalize_doc(&mut next, assets)?;
    if *doc == next {
        return Ok(false);
    }
    *doc = next;
    Ok(true)
}

fn check_revision_styles(
    p: &Paragraph,
    styles: &std::collections::BTreeMap<String, NamedStyle>,
) -> Result<(), Error> {
    for rev in p.formatted.iter().flatten() {
        for value in [&rev.before, &rev.after] {
            if let FormatProperty::Style(name) = value {
                check_style(name, styles)?;
            }
        }
    }
    Ok(())
}

fn check_style(
    style: &str,
    named: &std::collections::BTreeMap<String, NamedStyle>,
) -> Result<(), Error> {
    if named
        .get(style)
        .map_or_else(|| styles::is_style(style), |s| s.character != Some(true))
    {
        Ok(())
    } else {
        Err(Error::UnknownStyle(style.to_owned()))
    }
}

/// Paragraphs given whole (pasted, or a document written whole), as they are kept: each
/// checked, its runs joined where their marks are the same, its label dropped. Their IDs are
/// unique among them, and (unless they replace the document's) not the document's.
pub(crate) fn normalize_doc(doc: &mut Doc, assets: Option<&crate::Assets>) -> Result<(), Error> {
    for (kind, options) in [
        (NoteKind::Foot, doc.footnote_options),
        (NoteKind::End, doc.endnote_options),
    ] {
        if let Some(options) = options {
            options.check(kind)?;
        }
    }
    if doc.blocks.is_empty() {
        return Err(Error::InvalidDoc(
            "a document keeps at least one paragraph: removing all of them is refused".into(),
        ));
    }
    let mut taken = BTreeSet::new();
    for id in doc.ids() {
        crate::validate::check_id(id)?;
        if !taken.insert(id) {
            return Err(Error::DuplicateId {
                kind: "paragraph",
                id: id.to_owned(),
            });
        }
    }
    for (key, style) in &doc.styles {
        if key.trim().is_empty() || style.name.trim().is_empty() {
            return Err(Error::InvalidDoc("empty style name".into()));
        }
        check_settings(&style.paragraph.given())?;
        checked_paragraph_mark(style.run.given())?;
    }
    for p in doc.all_paragraphs() {
        check_style(&p.style, &doc.styles)?;
        check_revision_styles(p, &doc.styles)?;
    }
    for b in &mut doc.blocks {
        match b {
            DocBlock::Paragraph(p) => normalize_paragraph(p, assets)?,
            DocBlock::Toc(t) if !(1..=9).contains(&t.levels) => {
                return Err(Error::InvalidDoc(
                    "a table of contents has 1 to 9 levels".into(),
                ));
            }
            DocBlock::Table(t) => table::validate(t, assets)?,
            DocBlock::Linked(l) => links::validate_link_state(&l.state)?,
            DocBlock::Toc(t) => t.entries = None,
        }
    }
    for n in &mut doc.notes {
        n.label = None;
    }
    for boxes in [false, true] {
        for (index, (key, list)) in doc.lists_mut(boxes).enumerate() {
            if (boxes || index >= 2) && matches!(key, "header" | "footer") {
                return Err(Error::InvalidDoc(format!(
                    "{key:?} already names a document part"
                )));
            }
            if list.is_empty() && (boxes || index >= 2) {
                return Err(Error::InvalidDoc(
                    "a list keeps at least one paragraph".into(),
                ));
            }
            for p in list {
                if p.section_end.is_some() {
                    return Err(Error::InvalidDoc("a section must end in the body".into()));
                }
                if boxes && stories_in(p).next().is_some() {
                    return Err(Error::InvalidDoc(
                        "a text box cannot contain another text box".into(),
                    ));
                }
                normalize_paragraph(p, assets)?;
            }
        }
    }
    Ok(())
}

fn normalize_paragraph(p: &mut Paragraph, assets: Option<&crate::Assets>) -> Result<(), Error> {
    check_settings(p)?;
    if let Some(mark) = &mut p.mark {
        **mark = checked_paragraph_mark(std::mem::take(mark.as_mut()))?;
    }
    for run in &mut p.runs {
        text::check_text(&run.text)?;
        page::check_object(&run.text, &run.marks, assets)?;
        run.marks = checked_marks(std::mem::take(&mut run.marks))?;
    }
    text::normalize(&mut p.runs);
    p.label = None;
    if let Some(def) = &mut p.numbering {
        def.values.clear();
    }
    Ok(())
}

fn checked_paragraph_mark(mark: Marks) -> Result<Marks, Error> {
    if mark.object.is_some()
        || mark.link.is_some()
        || mark.inserted.is_some()
        || mark.deleted.is_some()
        || mark.legacy_literal
    {
        return Err(Error::InvalidDoc(
            "a paragraph mark only has character formatting".into(),
        ));
    }
    checked_marks(mark)
}

/// Marks as they are kept: colours as `#RRGGBB`.
pub(crate) fn checked_marks(mut marks: Marks) -> Result<Marks, Error> {
    let invalid = |why: &str| Err(Error::InvalidDoc(why.to_owned()));
    format_review::validate(marks.formatted.as_ref(), true)?;
    review::check_suggestions([marks.inserted.as_deref(), marks.deleted.as_deref()])?;
    if let Some(link) = &marks.link {
        page::check_link(link)?;
    }
    if let Some(font) = &marks.font
        && font.trim().is_empty()
    {
        return invalid("a font's name is empty");
    }
    if let Some(size) = marks.size
        && !(1.0..=MAX_FONT_SIZE).contains(&size)
    {
        return Err(Error::InvalidDoc(format!(
            "a font size of {size} points is not one: it is 1 to {MAX_FONT_SIZE}"
        )));
    }
    for color in [
        &mut marks.color,
        &mut marks.highlight,
        &mut marks.underline_color,
    ]
    .into_iter()
    .flatten()
    {
        if crate::format::normalize_color(color).is_err() {
            return Err(Error::InvalidDoc(format!(
                "{color:?} is not a colour: one is written as #RRGGBB"
            )));
        }
        color.make_ascii_uppercase();
    }
    Ok(marks)
}

/// Refuses what a paragraph cannot set apart from its style.
fn check_settings(paragraph: &Paragraph) -> Result<(), Error> {
    format_review::validate(paragraph.formatted.as_ref(), false)?;
    if paragraph
        .section_end
        .as_ref()
        .is_some_and(|page| !is_page(page))
    {
        return Err(Error::InvalidDoc("invalid section page setup".into()));
    }
    review::check_suggestions([paragraph.inserted.as_deref(), paragraph.joined.as_deref()])?;
    let invalid = |why: String| Err(Error::InvalidDoc(why));
    for (name, value) in [
        ("indentLeft", paragraph.indent_left),
        ("indentRight", paragraph.indent_right),
        ("indentFirst", paragraph.indent_first),
    ] {
        if value.is_some_and(|v| !v.is_finite()) {
            return invalid(format!("{name} is not a number of points"));
        }
    }
    for (name, value) in [
        ("spaceBefore", paragraph.space_before),
        ("spaceAfter", paragraph.space_after),
    ] {
        if value.is_some_and(|v| !v.is_finite() || v < 0.0) {
            return invalid(format!("{name} is not a number of points, 0 or more"));
        }
    }
    if paragraph
        .line_spacing
        .is_some_and(|v| !v.is_finite() || v <= 0.0)
    {
        return invalid("lineSpacing is not a multiple of a line above 0".to_owned());
    }
    if paragraph
        .tab_stops
        .as_ref()
        .is_some_and(|tabs| tabs.iter().any(|s| !s.position.is_finite()))
    {
        return invalid("tab positions must be finite".into());
    }
    if paragraph
        .shading
        .as_deref()
        .is_some_and(|s| !crate::format::valid_color(s))
    {
        return invalid("invalid paragraph shading color".into());
    }
    if let Some(b) = &paragraph.borders
        && [&b.top, &b.left, &b.bottom, &b.right, &b.between]
            .into_iter()
            .flatten()
            .any(|e| {
                !(e.width.is_finite()
                    && e.width > 0.0
                    && e.offset.is_finite()
                    && e.offset >= 0.0
                    && crate::format::valid_color(&e.color))
            })
    {
        return invalid("invalid paragraph border".into());
    }
    if let Some(def) = &paragraph.numbering {
        let mut levels = BTreeSet::new();
        if def.id.is_empty()
            || def.levels.len() > usize::from(label::LEVELS)
            || def.levels.iter().any(|l| {
                l.list.level() >= label::LEVELS
                    || !levels.insert(l.list.level())
                    || [l.indent_left, l.indent_first]
                        .into_iter()
                        .flatten()
                        .any(|n| !n.is_finite())
            })
        {
            return invalid("invalid list level definition".into());
        }
    }
    match &paragraph.list {
        Some(list) if list.level() >= label::LEVELS => invalid(format!(
            "a list's level is 0 to {}, not {}",
            label::LEVELS - 1,
            list.level()
        )),
        Some(ParagraphList::Bullet {
            bullet: Some(bullet),
            ..
        }) if bullet.chars().count() != 1 || text::check_text(bullet).is_err() => invalid(format!(
            "{bullet:?} is not a bullet: one is a single character"
        )),
        _ => Ok(()),
    }
}

/// Whether a page can be a document's: its width and height above 0, its margins 0 or more and
/// leaving room between them. Every number finite.
pub(crate) fn is_page(page: &DocPage) -> bool {
    if !page::valid_decoration(page) {
        return false;
    }
    let margins = &page.margins;
    let lengths = [page.width, page.height];
    let edges = [margins.top, margins.right, margins.bottom, margins.left];
    lengths.iter().all(|v| v.is_finite() && *v > 0.0)
        && edges.iter().all(|v| v.is_finite() && *v >= 0.0)
        && margins.left + margins.right < page.width
        && margins.top + margins.bottom < page.height
}

#[cfg(test)]
mod tests {
    mod random_edits {
        include!(concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/tests/support/random_edits.rs"
        ));
    }

    use super::Document;
    use crate::Op;
    use random_edits::{Edits, Step};

    fn ops(values: Vec<serde_json::Value>) -> Option<Vec<Op>> {
        values
            .into_iter()
            .map(|v| serde_json::from_value(v).ok())
            .collect()
    }

    // DOCS-MODEL-004/006. Reverses worked out with shortcuts equal those found by replaying
    // each edit and its reverse on a copy of the document, for every edit that is taken.
    #[test]
    fn reverse_shortcuts_match_replaying_edits() {
        let base: serde_json::Value = serde_json::from_str(&Document::default().to_json()).unwrap();
        for start in random_edits::starts(&base) {
            for seed in 0..12 {
                let mut doc = Document::from_json(&start.to_string()).unwrap();
                let mut edits = Edits::new(seed);
                let mut undo: Vec<Vec<Op>> = Vec::new();
                for _ in 0..150 {
                    let file = serde_json::from_str(&doc.to_json()).unwrap();
                    let batch = match edits.step(&file) {
                        Step::Apply(values) => ops(values),
                        Step::Suggest(values, mark) => ops(values).and_then(|batch| {
                            let mark = serde_json::from_value(mark).unwrap();
                            doc.suggest_edits(&batch, &mark).ok()
                        }),
                        Step::Undo => undo.pop(),
                    };
                    let Some(batch) = batch else { continue };
                    let mut cursor = doc.clone();
                    for op in &batch {
                        let mut taken = cursor.clone();
                        if taken.apply(vec![op.clone()]).is_err() {
                            break;
                        }
                        assert_eq!(
                            cursor.inverse_replaying(op, false),
                            cursor.inverse_replaying(op, true),
                            "{op:?}"
                        );
                        cursor = taken;
                    }
                    if let Ok(back) = doc.apply(batch)
                        && !back.is_empty()
                    {
                        undo.push(back);
                    }
                }
            }
        }
    }
}
