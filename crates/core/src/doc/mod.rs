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
pub(crate) mod index;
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
pub(crate) mod page;
#[cfg_attr(not(feature = "views"), allow(dead_code))]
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
#[cfg_attr(not(feature = "views"), allow(dead_code))]
mod label;
mod model;
#[cfg(feature = "views")]
mod view_patch;
#[cfg(feature = "views")]
pub use view_patch::{ViewEntry, ViewPart, ViewPatchPlan};
#[cfg_attr(not(feature = "views"), allow(dead_code))]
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
            index: std::sync::OnceLock::new(),
        }
    }
}

/// Every style a document has, as Word's built-in ones.
#[cfg(feature = "views")]
pub fn doc_styles() -> Vec<DocStyle> {
    styles::all()
}

impl Document {
    /// A document's content: its page, and its paragraphs, each list paragraph with its label.
    #[cfg(feature = "views")]
    pub fn view(&self) -> Doc {
        let mut doc = self.doc.clone();
        let styles = styles::list_styles(&doc);
        let label = |labels: &mut label::Labels, p: &mut Paragraph| {
            let has_own_list = p.props().list.is_some();
            let suppress = p.props().suppress_style_list == Some(true);
            if !has_own_list
                && !suppress
                && let Some((list, numbering)) = styles.get(&p.style)
            {
                {
                    let pr = p.props_mut();
                    pr.list = Some(list.clone());
                    pr.numbering.clone_from(numbering);
                }
                labels.apply(p);
                if let Some(pr) = p.props.as_deref_mut() {
                    pr.list = None;
                    pr.numbering = None;
                }
                p.compact_props();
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
            doc.for_each_list_mut(boxes, |_, list| {
                let mut labels = label::Labels::default();
                for p in list {
                    label(&mut labels, p);
                }
            });
        }
        references::labels(&mut doc);
        doc
    }

    /// Every style a document has (DOCS-MODEL-003).
    #[cfg(feature = "views")]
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
            if t.doc_range().as_ref() == Some(range.as_ref()) {
                return Ok(false);
            }
            t.set_range(*range);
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
                range: Box::new(thread.doc_range()?),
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
                            range: Box::new(before.range.clone()),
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
            at >= *from && at < *to && matches!(run.marks.object(), Some(DocObject::Note { .. }))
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
                        && !matches!(run.marks.object(), Some(DocObject::Picture { .. }))
                    {
                        return Err(Error::InvalidDoc(
                            "only an existing picture can be changed".into(),
                        ));
                    }
                    if let Some(drawing) = marks.drawing.as_deref()
                        && !matches!(
                            (run.marks.object(), drawing),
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
            if let Some(pp) = p.props.as_deref_mut() {
                pp.page_break_after = None;
                pp.section_end = None;
                let joined = pp.joined.take();
                let sba = pp.section_break_after.take();
                if let Some(np) = new.props.as_deref_mut() {
                    np.inserted = None;
                    np.joined = joined;
                    np.section_break_after = sba;
                } else if joined.is_some() || sba.is_some() {
                    let np = new.props_mut();
                    np.joined = joined;
                    np.section_break_after = sba;
                }
            }
            p.compact_props();
            new.compact_props();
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
            let np = next.props();
            if np.page_break_after.is_some()
                || np.section_end.is_some()
                || np.joined.is_some()
                || np.section_break_after.is_some()
                || p.props.is_some()
            {
                let pp = p.props_mut();
                pp.page_break_after = np.page_break_after;
                pp.section_end.clone_from(&np.section_end);
                pp.joined.clone_from(&np.joined);
                pp.section_break_after = np.section_break_after;
                p.compact_props();
            }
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
            let mut settings = settings.map(|s| *s).unwrap_or_default();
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
            mut paragraphs,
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
            let (in_body, in_box, is_cell) = match list.as_deref() {
                None => (true, false, false),
                Some("header" | "footer") => (false, false, false),
                Some(key) => match doc.index().entries.get(key) {
                    Some(index::IdEntry::Container(index::ContainerLoc::TextBox { .. })) => {
                        (false, true, false)
                    }
                    Some(index::IdEntry::Container(index::ContainerLoc::TableCell { .. })) => {
                        (false, false, true)
                    }
                    Some(index::IdEntry::Container(_)) => (false, false, false),
                    _ => return Err(Error::InvalidDoc(format!("no paragraph list {key:?}"))),
                },
            };
            if paragraphs.is_empty() {
                return Ok(false);
            }
            if !in_body {
                if !is_cell
                    && paragraphs
                        .iter()
                        .any(|b| !matches!(b, DocBlock::Paragraph(_)))
                {
                    return Err(Error::InvalidDoc(
                        "only a paragraph can go in this list".into(),
                    ));
                }
                if is_cell
                    && paragraphs
                        .iter()
                        .any(|b| matches!(b, DocBlock::Toc(_) | DocBlock::Linked(_)))
                {
                    return Err(Error::InvalidDoc(
                        "a cell contains paragraphs and tables".into(),
                    ));
                }
            }
            validate_new_blocks(doc, &mut paragraphs, in_body, in_box, assets)?;
            doc.splice(list.as_deref(), at, 0, paragraphs)?;
            Ok(true)
        }
        Op::RemoveParagraphs { paragraphs, .. } => {
            let ids: usual_base::FxHashSet<&str> = paragraphs.iter().map(String::as_str).collect();
            let mut all_body = true;
            for &id in &ids {
                match doc.index().entries.get(id) {
                    Some(
                        index::IdEntry::Paragraph(index::ParaLoc {
                            container: index::ContainerLoc::Body,
                            ..
                        })
                        | index::IdEntry::Table(index::TableLoc { nested: None, .. })
                        | index::IdEntry::Toc(_)
                        | index::IdEntry::Linked(_),
                    ) => {}
                    Some(index::IdEntry::Paragraph(_) | index::IdEntry::Table(_)) => {
                        all_body = false;
                    }
                    _ => return Err(Error::UnknownParagraph(id.to_owned())),
                }
            }
            if ids.is_empty() {
                return Ok(false);
            }
            if all_body {
                if ids.len() >= doc.blocks.len() {
                    return Err(Error::InvalidDoc(
                        "a document keeps at least one paragraph: removing all of them is refused"
                            .into(),
                    ));
                }
                let previous = (!doc.notes.is_empty() && removes_reference(doc, &paragraphs))
                    .then(|| references::referenced(doc));
                doc.blocks.retain(|b| !ids.contains(b.id()));
                doc.invalidate_index();
                if let Some(previous) = previous {
                    references::prune(doc, &previous);
                }
                return Ok(true);
            }
            structural(doc, assets, |d| {
                d.blocks.retain(|b| !ids.contains(b.id()));
                for b in &mut d.blocks {
                    if let DocBlock::Table(t) = b {
                        t.remove_nested(&ids)?;
                    }
                }
                let mut err: Option<Error> = None;
                for boxes in [false, true] {
                    d.for_each_list_mut(boxes, |key, list| {
                        if err.is_some() {
                            return;
                        }
                        let occupied = !list.is_empty();
                        list.retain(|p| !ids.contains(p.id.as_str()));
                        if occupied && list.is_empty() && matches!(key, "header" | "footer") {
                            err = Some(Error::InvalidDoc(
                                "a list keeps at least one paragraph".into(),
                            ));
                        }
                    });
                }
                if let Some(e) = err {
                    return Err(e);
                }
                Ok(())
            })
        }
        Op::SetStyle { key, definition } => {
            if let Some(style) = definition {
                if key.trim().is_empty() || style.name.trim().is_empty() {
                    return Err(Error::InvalidDoc("empty style name".into()));
                }
                check_settings(&style.paragraph.given())?;
                checked_paragraph_mark(style.run.given())?;
                if doc.styles.get(&key).is_some_and(|s| s == style.as_ref()) {
                    return Ok(false);
                }
                if style.character == Some(true) && style_used_in_doc(doc, &key) {
                    return Err(Error::UnknownStyle(key));
                }
                doc.styles.insert(key, *style);
                Ok(true)
            } else {
                if !doc.styles.contains_key(&key) {
                    return Ok(false);
                }
                if !styles::is_style(&key) && style_used_in_doc(doc, &key) {
                    return Err(Error::UnknownStyle(key));
                }
                doc.styles.remove(&key);
                Ok(true)
            }
        }
        Op::SetDocPage { settings } => set_page(doc, *settings, false, assets),
        Op::RestoreDocPage { settings } => set_page(doc, *settings, true, assets),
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
            if let Some(DocObject::Reference { value: old, .. }) = p.runs[i].marks.object_mut() {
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
            Ok(std::mem::replace(&mut b.range, *range) != b.range)
        }
        Op::SetBookmarks { bookmarks } => {
            references::check_bookmarks(doc, &bookmarks)?;
            let changed = std::mem::replace(&mut doc.bookmarks, bookmarks) != doc.bookmarks;
            if changed {
                doc.invalidate_index();
            }
            Ok(changed)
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
            next.insert(at, *bookmark);
            references::check_bookmarks(doc, &next)?;
            doc.bookmarks = next;
            doc.invalidate_index();
            Ok(true)
        }
        Op::RemoveBookmark { id } => {
            let before = doc.bookmarks.len();
            doc.bookmarks.retain(|b| b.id != id);
            let changed = doc.bookmarks.len() != before;
            if changed {
                doc.invalidate_index();
            }
            Ok(changed)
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
            match options {
                crate::Change::Keep => {}
                crate::Change::Clear => t.options = None,
                crate::Change::Set(v) => t.options = Some(*v),
            }
            let changed = t.levels != levels || t.options != previous || !t.manual_rows.is_empty();
            t.manual_rows.clear();
            t.levels = levels;
            Ok(changed)
        }
        Op::InsertNote {
            paragraph,
            at,
            note,
        } => references::insert(doc, paragraph, at, *note, assets),
        Op::RestoreDocNote { id, at, note, .. } => {
            references::set_note(doc, &id, at, note.map(|n| *n), assets)
        }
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
                    marks: Box::new(marks),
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
            let fp = first.props();
            if fp.joined.is_some()
                || fp.section_break_after.is_some()
                || fp.section_end.is_some()
                || fp.page_break_after.is_some()
            {
                back.push(Op::SetParagraph {
                    paragraph: paragraph.clone(),
                    style: None,
                    settings: Some(Box::new(ParagraphChanges {
                        page_break_after: fp
                            .page_break_after
                            .map_or(crate::Change::Keep, crate::Change::Set),
                        joined: fp
                            .joined
                            .clone()
                            .map_or(crate::Change::Keep, crate::Change::Set),
                        section_end: fp
                            .section_end
                            .clone()
                            .map_or(crate::Change::Keep, crate::Change::Set),
                        section_break_after: fp
                            .section_break_after
                            .map_or(crate::Change::Keep, crate::Change::Set),
                        ..Default::default()
                    })),
                });
            }
            let mut made = first.clone();
            let np = next.props();
            if made.props.is_some()
                || np.page_break_after.is_some()
                || np.section_end.is_some()
                || np.joined.is_some()
                || np.section_break_after.is_some()
            {
                let mp = made.props_mut();
                mp.inserted = None;
                mp.page_break_after = np.page_break_after;
                mp.section_end.clone_from(&np.section_end);
                mp.joined.clone_from(&np.joined);
                mp.section_break_after = np.section_break_after;
                made.compact_props();
            }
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
                    settings: (!settings.is_empty()).then(|| Box::new(settings)),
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
                .filter(|settings| !settings.is_empty())
                .map(Box::new);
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
                vec![Op::SetDocPage {
                    settings: Box::new(settings),
                }]
            } else {
                vec![Op::RestoreDocPage {
                    settings: Box::new(settings),
                }]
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
            // Clone ONLY the removed blocks/paragraphs (never the untouched document).
            let gone: usual_base::FxHashSet<&str> = paragraphs.iter().map(String::as_str).collect();
            let mut back: Vec<Op> = Vec::with_capacity(gone.len());
            let mut body_indices: Vec<usize> = Vec::new();
            let mut removed_tables: Vec<&index::TableLoc> = Vec::new();
            let mut other_touched = false;
            let idx = doc.index();
            for &id in &gone {
                match idx.entries.get(id) {
                    Some(index::IdEntry::Paragraph(loc)) => {
                        if matches!(loc.container, index::ContainerLoc::Body) {
                            body_indices.push(loc.index);
                        } else {
                            other_touched = true;
                        }
                    }
                    Some(index::IdEntry::Table(tloc)) => {
                        removed_tables.push(tloc);
                        if tloc.nested.is_none() {
                            body_indices.push(tloc.block_idx);
                        } else {
                            other_touched = true;
                        }
                    }
                    Some(index::IdEntry::Toc(i) | index::IdEntry::Linked(i)) => {
                        body_indices.push(*i);
                    }
                    _ => {}
                }
            }
            body_indices.sort_unstable();
            body_indices.dedup();
            let mut run_start = 0;
            while run_start < body_indices.len() {
                let mut run_end = run_start + 1;
                while run_end < body_indices.len()
                    && body_indices[run_end] == body_indices[run_end - 1] + 1
                {
                    run_end += 1;
                }
                let first = body_indices[run_start];
                let last = body_indices[run_end - 1];
                back.push(Op::InsertParagraphs {
                    container: None,
                    after: (first > 0).then(|| DocAfter::Id(doc.blocks[first - 1].id().to_owned())),
                    paragraphs: doc.blocks[first..=last].to_vec(),
                });
                run_start = run_end;
            }
            if other_touched {
                let mut removed_cells: usual_base::FxHashSet<&str> =
                    usual_base::FxHashSet::default();
                for tloc in removed_tables {
                    if let Some(table) = tloc.get(doc) {
                        for t in table.descendants() {
                            for r in &t.rows {
                                for c in &r.cells {
                                    removed_cells.insert(c.id.as_str());
                                }
                            }
                        }
                    }
                }
                doc.for_each_list(|key, list| {
                    if !removed_cells.is_empty() && removed_cells.contains(key) {
                        return;
                    }
                    if let Some(index::IdEntry::Container(
                        c @ index::ContainerLoc::TableCell { .. },
                    )) = idx.entries.get(key)
                        && let Some(cell) = c.cell(doc)
                        && !cell.tables_before.is_empty()
                    {
                        let mut after: Option<&str> = None;
                        for p in &cell.paragraphs {
                            if let Some(nested) = cell.tables_before.get(&p.id) {
                                for t in nested {
                                    let id = t.id.as_str();
                                    if gone.contains(id) {
                                        back.push(Op::InsertParagraphs {
                                            container: after.is_none().then(|| key.to_owned()),
                                            after: after.map(|a| DocAfter::Id(a.to_owned())),
                                            paragraphs: vec![DocBlock::Table(Box::new(t.clone()))],
                                        });
                                    }
                                    after = Some(id);
                                }
                            }
                            let id = p.id.as_str();
                            if gone.contains(id) {
                                back.push(Op::InsertParagraphs {
                                    container: after.is_none().then(|| key.to_owned()),
                                    after: after.map(|a| DocAfter::Id(a.to_owned())),
                                    paragraphs: vec![DocBlock::Paragraph(p.clone())],
                                });
                            }
                            after = Some(id);
                        }
                        return;
                    }
                    let mut after: Option<&str> = None;
                    for p in list {
                        let id = p.id.as_str();
                        if gone.contains(id) {
                            back.push(Op::InsertParagraphs {
                                container: after.is_none().then(|| key.to_owned()),
                                after: after.map(|a| DocAfter::Id(a.to_owned())),
                                paragraphs: vec![DocBlock::Paragraph(p.clone())],
                            });
                        }
                        after = Some(id);
                    }
                });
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
            state: Box::new(target.state(doc)?.clone()),
        }],
        Op::UpdateField { paragraph, at, .. } => {
            let p = doc.paragraph(paragraph)?;
            let Some(DocObject::Reference { value, .. }) =
                p.runs[references::reference_run(p, *at)?].marks.object()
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
                range: Box::new(b.range.clone()),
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
                bookmark: Box::new(doc.bookmarks[at].clone()),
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
                            .map_or(crate::Change::Clear, |o| crate::Change::Set(Box::new(o)))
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
                marks.as_ref().and_then(Marks::object),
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
    p.props().section_end.is_some()
        || p.runs.iter().any(|r| {
            matches!(
                r.marks.object(),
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
    let idx = doc.index();
    ids.iter().any(|id| match idx.entries.get(id.as_str()) {
        Some(index::IdEntry::Paragraph(loc)) => {
            loc.get(doc).is_some_and(paragraph_may_hold_reference)
        }
        Some(index::IdEntry::Table(tloc)) => tloc.get(doc).is_some_and(table_may_hold_reference),
        Some(index::IdEntry::Linked(_)) => true,
        _ => false,
    })
}

/// An edit to one paragraph, made on a copy of it, put in its place when it is taken: whether
/// it changed it.
fn one(
    doc: &mut Doc,
    id: &str,
    assets: Option<&crate::Assets>,
    change: impl FnOnce(&mut Paragraph) -> Result<(), Error>,
) -> Result<bool, Error> {
    let loc = doc
        .paragraph_loc(id)
        .ok_or_else(|| Error::UnknownParagraph(id.to_owned()))?;
    let old = loc.get(doc).expect("located paragraph");
    let mut p = old.clone();
    change(&mut p)?;
    if p == *old {
        return Ok(false);
    }
    // Adding or replacing a drawing story also changes the document-wide paragraph namespace.
    let had_stories = stories_in(old).next().is_some();
    if (had_stories || stories_in(&p).next().is_some()) && stories_in(old).ne(stories_in(&p)) {
        return structural(doc, assets, |d| {
            *loc.get_mut(d).expect("located paragraph") = p;
            Ok(())
        });
    }
    *loc.get_mut(doc).expect("located paragraph") = p;
    if had_stories {
        // Splitting or merging runs may shift a text box's `run_idx` in `DocIndex`.
        doc.invalidate_index();
    }
    Ok(true)
}

fn stories_in(p: &Paragraph) -> impl Iterator<Item = &TextBoxStory> {
    p.runs.iter().filter_map(|r| match r.marks.object() {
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
    for rev in p.props().formatted.iter().flatten() {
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
#[allow(clippy::too_many_lines)]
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
    let mut taken = usual_base::FxHashSet::default();
    let mut dup: Option<Error> = None;
    doc.for_each_id(|id| {
        if dup.is_some() {
            return;
        }
        if let Err(e) = crate::validate::check_id(id) {
            dup = Some(e);
            return;
        }
        if !taken.insert(id) {
            dup = Some(Error::DuplicateId {
                kind: "paragraph",
                id: id.to_owned(),
            });
        }
    });
    if let Some(e) = dup {
        return Err(e);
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
    let mut err: Option<Error> = None;
    for boxes in [false, true] {
        let mut index = 0usize;
        doc.for_each_list_mut(boxes, |key, list| {
            let i = index;
            index += 1;
            if err.is_some() {
                return;
            }
            if (boxes || i >= 2) && matches!(key, "header" | "footer") {
                err = Some(Error::InvalidDoc(format!(
                    "{key:?} already names a document part"
                )));
                return;
            }
            if list.is_empty() && (boxes || i >= 2) {
                err = Some(Error::InvalidDoc(
                    "a list keeps at least one paragraph".into(),
                ));
                return;
            }
            for p in list {
                if p.props().section_end.is_some() {
                    err = Some(Error::InvalidDoc("a section must end in the body".into()));
                    return;
                }
                if boxes && stories_in(p).next().is_some() {
                    err = Some(Error::InvalidDoc(
                        "a text box cannot contain another text box".into(),
                    ));
                    return;
                }
                if let Err(e) = normalize_paragraph(p, assets) {
                    err = Some(e);
                    return;
                }
            }
        });
        if let Some(e) = err {
            return Err(e);
        }
    }
    dedup_numbering(doc);
    doc.invalidate_index();
    Ok(())
}

fn style_used_in_doc(doc: &Doc, key: &str) -> bool {
    let mut used = false;
    doc.for_each_paragraph(|p| {
        if used {
            return;
        }
        if p.style == key
            || p.props().formatted.iter().flatten().any(|rev| {
                matches!(&rev.before, FormatProperty::Style(s) if s == key)
                    || matches!(&rev.after, FormatProperty::Style(s) if s == key)
            })
        {
            used = true;
        }
    });
    used
}

fn for_each_block_id<'a>(block: &'a DocBlock, f: &mut impl FnMut(&'a str)) {
    match block {
        DocBlock::Paragraph(p) => for_each_paragraph_id(p, f),
        DocBlock::Table(t) => for_each_table_id(t, f),
        DocBlock::Toc(t) => f(&t.id),
        DocBlock::Linked(l) => f(&l.id),
    }
}

fn for_each_paragraph_id<'a>(p: &'a Paragraph, f: &mut impl FnMut(&'a str)) {
    f(&p.id);
    if let Some(sec) = p
        .props()
        .section_end
        .as_deref()
        .and_then(|pg| pg.section.as_deref())
    {
        for s in &sec.stories {
            f(&s.id);
            for sp in &s.paragraphs {
                for_each_paragraph_id(sp, f);
            }
        }
    }
    for r in &p.runs {
        if let Some(DocObject::Shape(shape)) = r.marks.object()
            && let Some(s) = shape.story.as_deref()
        {
            f(&s.id);
            for bp in &s.paragraphs {
                f(&bp.id);
            }
        }
    }
}

pub(super) fn for_each_table_id<'a>(t: &'a DocTable, f: &mut impl FnMut(&'a str)) {
    f(&t.id);
    for r in &t.rows {
        f(&r.id);
        for c in &r.cells {
            f(&c.id);
            for p in &c.paragraphs {
                for_each_paragraph_id(p, f);
            }
            for nested in c.tables_before.values().flatten() {
                for_each_table_id(nested, f);
            }
        }
    }
}

fn validate_new_blocks(
    doc: &Doc,
    blocks: &mut [DocBlock],
    in_body: bool,
    in_box: bool,
    assets: Option<&crate::Assets>,
) -> Result<(), Error> {
    let mut seen = usual_base::FxHashSet::default();
    let mut id_err: Option<Error> = None;
    for b in blocks.iter() {
        for_each_block_id(b, &mut |id| {
            if id_err.is_some() {
                return;
            }
            if let Err(e) = crate::validate::check_id(id) {
                id_err = Some(e);
                return;
            }
            if doc.has_id(id) || !seen.insert(id.to_owned()) {
                id_err = Some(Error::DuplicateId {
                    kind: "paragraph",
                    id: id.to_owned(),
                });
            }
        });
    }
    if let Some(e) = id_err {
        return Err(e);
    }
    for b in blocks {
        match b {
            DocBlock::Paragraph(p) => {
                validate_new_paragraph(doc, p, in_body, in_box, assets)?;
            }
            DocBlock::Table(t) => {
                validate_table_contents(doc, t, assets)?;
            }
            DocBlock::Toc(t) => {
                if !(1..=9).contains(&t.levels) {
                    return Err(Error::InvalidDoc(
                        "a table of contents has 1 to 9 levels".into(),
                    ));
                }
                t.entries = None;
            }
            DocBlock::Linked(l) => {
                links::validate_link_state(&l.state)?;
            }
        }
    }
    Ok(())
}

fn validate_new_paragraph(
    doc: &Doc,
    p: &mut Paragraph,
    in_body: bool,
    in_box: bool,
    assets: Option<&crate::Assets>,
) -> Result<(), Error> {
    check_style(&p.style, &doc.styles)?;
    check_revision_styles(p, &doc.styles)?;
    if !in_body && p.props().section_end.is_some() {
        return Err(Error::InvalidDoc("a section must end in the body".into()));
    }
    if in_box && stories_in(p).next().is_some() {
        return Err(Error::InvalidDoc(
            "a text box cannot contain another text box".into(),
        ));
    }
    normalize_paragraph(p, assets)?;
    if let Some(sec) = p
        .props
        .as_deref_mut()
        .and_then(|pr| pr.section_end.as_deref_mut())
        .and_then(|pg| pg.section.as_deref_mut())
    {
        for s in &mut sec.stories {
            if matches!(s.id.as_str(), "header" | "footer") {
                return Err(Error::InvalidDoc(format!(
                    "{:?} already names a document part",
                    s.id
                )));
            }
            if s.paragraphs.is_empty() {
                return Err(Error::InvalidDoc(
                    "a list keeps at least one paragraph".into(),
                ));
            }
            for sp in &mut s.paragraphs {
                validate_new_paragraph(doc, sp, false, false, assets)?;
            }
        }
    }
    for r in &mut p.runs {
        if let Some(DocObject::Shape(shape)) = r.marks.object_mut()
            && let Some(s) = shape.story.as_deref_mut()
        {
            if matches!(s.id.as_str(), "header" | "footer") {
                return Err(Error::InvalidDoc(format!(
                    "{:?} already names a document part",
                    s.id
                )));
            }
            if s.paragraphs.is_empty() {
                return Err(Error::InvalidDoc(
                    "a list keeps at least one paragraph".into(),
                ));
            }
            for bp in &mut s.paragraphs {
                validate_new_paragraph(doc, bp, false, true, assets)?;
            }
        }
    }
    Ok(())
}

pub(super) fn validate_table_contents(
    doc: &Doc,
    t: &mut DocTable,
    assets: Option<&crate::Assets>,
) -> Result<(), Error> {
    table::validate(t, assets)?;
    validate_table_cells(doc, t, assets)
}

fn validate_table_cells(
    doc: &Doc,
    t: &mut DocTable,
    assets: Option<&crate::Assets>,
) -> Result<(), Error> {
    for r in &mut t.rows {
        for c in &mut r.cells {
            if matches!(c.id.as_str(), "header" | "footer") {
                return Err(Error::InvalidDoc(format!(
                    "{:?} already names a document part",
                    c.id
                )));
            }
            if c.paragraphs.is_empty() {
                return Err(Error::InvalidDoc(
                    "a list keeps at least one paragraph".into(),
                ));
            }
            for p in &mut c.paragraphs {
                validate_new_paragraph(doc, p, false, false, assets)?;
            }
            for nested in c.tables_before.values_mut().flatten() {
                validate_table_cells(doc, nested, assets)?;
            }
        }
    }
    Ok(())
}

/// Deduplicates identical `ListNumbering` definitions across paragraphs so list paragraphs share
/// one `Arc<ListNumbering>` allocation.
pub(crate) fn dedup_numbering(doc: &mut Doc) {
    let mut pool: usual_base::FxHashMap<String, Vec<std::sync::Arc<ListNumbering>>> =
        usual_base::FxHashMap::default();
    let mut intern = |p: &mut Paragraph| {
        if let Some(pr) = p.props.as_deref_mut()
            && let Some(num) = &mut pr.numbering
        {
            let bucket = pool.entry(num.id.clone()).or_default();
            if let Some(existing) = bucket.iter().find(|e| **e == *num) {
                *num = std::sync::Arc::clone(existing);
            } else {
                bucket.push(std::sync::Arc::clone(num));
            }
        }
    };
    for b in &mut doc.blocks {
        if let DocBlock::Paragraph(p) = b {
            intern(p);
        }
    }
    for boxes in [false, true] {
        doc.for_each_list_mut(boxes, |_, list| {
            for p in list {
                intern(p);
            }
        });
    }
}

fn normalize_paragraph(p: &mut Paragraph, assets: Option<&crate::Assets>) -> Result<(), Error> {
    check_settings(p)?;
    if let Some(pr) = p.props.as_deref_mut()
        && let Some(mark) = &mut pr.mark
    {
        **mark = checked_paragraph_mark(std::mem::take(mark.as_mut()))?;
    }
    for run in &mut p.runs {
        text::check_text(&run.text)?;
        page::check_object(&run.text, &run.marks, assets)?;
        run.marks = checked_marks(std::mem::take(&mut run.marks))?;
    }
    text::normalize(&mut p.runs);
    if let Some(pr) = p.props.as_deref_mut() {
        pr.label = None;
        if let Some(def) = &mut pr.numbering
            && !def.values.is_empty()
        {
            std::sync::Arc::make_mut(def).values.clear();
        }
        p.compact_props();
    }
    Ok(())
}

fn checked_paragraph_mark(mark: Marks) -> Result<Marks, Error> {
    if mark.object().is_some()
        || mark.link().is_some()
        || mark.inserted().is_some()
        || mark.deleted().is_some()
        || mark.legacy_literal()
    {
        return Err(Error::InvalidDoc(
            "a paragraph mark only has character formatting".into(),
        ));
    }
    checked_marks(mark)
}

/// Marks as they are kept: colours as `#RRGGBB`.
pub(crate) fn checked_marks(mut marks: Marks) -> Result<Marks, Error> {
    if !marks.has_extras() {
        return Ok(marks);
    }
    let invalid = |why: &str| Err(Error::InvalidDoc(why.to_owned()));
    let extras = marks.extras_opt_mut().expect("extras checked");
    format_review::validate(extras.formatted.as_ref(), true)?;
    review::check_suggestions([extras.inserted.as_deref(), extras.deleted.as_deref()])?;
    if let Some(link) = &extras.link {
        page::check_link(link)?;
    }
    if let Some(font) = &extras.font
        && font.trim().is_empty()
    {
        return invalid("a font's name is empty");
    }
    if let Some(size) = extras.size
        && !(1.0..=MAX_FONT_SIZE).contains(&size)
    {
        return Err(Error::InvalidDoc(format!(
            "a font size of {size} points is not one: it is 1 to {MAX_FONT_SIZE}"
        )));
    }
    for color in [
        &mut extras.color,
        &mut extras.highlight,
        &mut extras.underline_color,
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
    marks.compact();
    Ok(marks)
}

/// Refuses what a paragraph cannot set apart from its style.
fn check_settings(paragraph: &Paragraph) -> Result<(), Error> {
    let Some(props) = paragraph.props.as_deref() else {
        return Ok(());
    };
    format_review::validate(props.formatted.as_ref(), false)?;
    if props
        .section_end
        .as_ref()
        .is_some_and(|page| !is_page(page))
    {
        return Err(Error::InvalidDoc("invalid section page setup".into()));
    }
    review::check_suggestions([props.inserted.as_deref(), props.joined.as_deref()])?;
    let invalid = |why: String| Err(Error::InvalidDoc(why));
    for (name, value) in [
        ("indentLeft", props.indent_left),
        ("indentRight", props.indent_right),
        ("indentFirst", props.indent_first),
    ] {
        if value.is_some_and(|v| !v.is_finite()) {
            return invalid(format!("{name} is not a number of points"));
        }
    }
    for (name, value) in [
        ("spaceBefore", props.space_before),
        ("spaceAfter", props.space_after),
    ] {
        if value.is_some_and(|v| !v.is_finite() || v < 0.0) {
            return invalid(format!("{name} is not a number of points, 0 or more"));
        }
    }
    if props
        .line_spacing
        .is_some_and(|v| !v.is_finite() || v <= 0.0)
    {
        return invalid("lineSpacing is not a multiple of a line above 0".to_owned());
    }
    if props
        .tab_stops
        .as_ref()
        .is_some_and(|tabs| tabs.iter().any(|s| !s.position.is_finite()))
    {
        return invalid("tab positions must be finite".into());
    }
    if props
        .shading
        .as_deref()
        .is_some_and(|s| !crate::format::valid_color(s))
    {
        return invalid("invalid paragraph shading color".into());
    }
    if let Some(b) = &props.borders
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
    if let Some(def) = &props.numbering {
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
    match &props.list {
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
