//! A document: a tab of the workbook that is paragraphs of runs of text, laid out on pages
//! (decision 0029, `spec/docs/engine.md`).
//!
//! A place in a document is a paragraph's ID and an offset in its text, counted in UTF-16 code
//! units. Each edit is an operation on a paragraph, reversed by the edits that put back exactly
//! what it changed (`inverse`), not by the document put back whole: undoing it then changes
//! only that, whatever else changed in the document since.

mod blocks;
#[cfg(feature = "schema")]
pub(crate) use blocks::BlockInput;
pub(crate) use blocks::read_blocks;
pub use blocks::{
    DocAfter, DocBlock, DocBody, DocCell, DocNote, DocPart, DocRow, DocTable, NoteKind, Toc,
    TocEntry,
};
mod docx;
pub(crate) mod grid;
pub(crate) mod table;
pub use table::{DocCellChanges, DocTableChanges, DocTableStyle, SplitCellIds};
mod page;
mod references;
pub(crate) mod sheet_table;
pub use sheet_table::{SheetTable, SheetTableChanges};
pub(crate) mod review;
mod suggest;
pub use page::{DocBorder, DocBorderStyle, DocColumns, DocObject, DocPageChanges};
mod label;
mod model;
pub(crate) mod styles;
pub(crate) mod text;

use std::collections::BTreeSet;

use crate::{Error, Op, SheetKind, Workbook};

pub use docx::{DocxLeftOut, DocxRead, doc_from_docx};
pub use model::{
    Doc, DocMargins, DocPage, DocPictureSize, DocPlace, DocRange, DocStyle, LETTER, MarkChanges,
    Marks, NumberingFormat, Paragraph, ParagraphAlign, ParagraphChanges, ParagraphList, Run,
    Suggestion, TextScript,
};

/// The ID of a new document's one paragraph.
const FIRST_PARAGRAPH: &str = "p1";

/// The largest font size, in points, as Word's.
const MAX_FONT_SIZE: f64 = 1638.0;

impl Default for Doc {
    /// A new document: one empty paragraph of the `Normal` style, on Letter with 1 inch margins.
    fn default() -> Self {
        Self {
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

/// The document an operation on one names, when it is one.
pub(crate) fn sheet_of(op: &Op) -> Option<&str> {
    match op {
        Op::InsertText { sheet, .. }
        | Op::DeleteText { sheet, .. }
        | Op::FormatText { sheet, .. }
        | Op::SplitParagraph { sheet, .. }
        | Op::JoinParagraphs { sheet, .. }
        | Op::SetParagraph { sheet, .. }
        | Op::InsertParagraphs { sheet, .. }
        | Op::RemoveParagraphs { sheet, .. }
        | Op::SetDocPage { sheet, .. }
        | Op::InsertTable { sheet, .. }
        | Op::InsertTableRows { sheet, .. }
        | Op::RemoveTableRows { sheet, .. }
        | Op::InsertTableColumns { sheet, .. }
        | Op::RemoveTableColumns { sheet, .. }
        | Op::MergeTableCells { sheet, .. }
        | Op::SplitTableCell { sheet, .. }
        | Op::SetTable { sheet, .. }
        | Op::SetTableCell { sheet, .. }
        | Op::RestoreDocTable { sheet, .. }
        | Op::SetSheetTable { sheet, .. }
        | Op::ConvertSheetTable { sheet, .. }
        | Op::SetToc { sheet, .. }
        | Op::InsertNote { sheet, .. }
        | Op::RestoreDocNote { sheet, .. }
        | Op::AcceptSuggestions { sheet, .. }
        | Op::RejectSuggestions { sheet, .. }
        | Op::SetCommentRange { sheet, .. }
        | Op::RestoreDocPage { sheet, .. }
        | Op::SetDocPart { sheet, .. }
        | Op::SetDoc { sheet, .. } => Some(sheet),
        _ => None,
    }
}

/// Every style a document has, as Word's built-in ones.
pub fn doc_styles() -> Vec<DocStyle> {
    styles::all()
}

impl Workbook {
    /// A document's content: its page, and its paragraphs, each list paragraph with its label.
    ///
    /// # Errors
    ///
    /// [`Error::UnknownSheet`] when no tab has the ID, [`Error::NotADoc`] when it is not a
    /// document.
    pub fn doc(&self, sheet: &str) -> Result<Doc, Error> {
        let mut doc = self.doc_of(sheet)?.clone();
        label::label(doc.blocks.iter_mut().filter_map(|block| match block {
            DocBlock::Paragraph(p) => Some(p),
            _ => None,
        }));
        for (_, list) in doc.lists_mut() {
            label::label(list);
        }
        references::labels(&mut doc);
        Ok(doc)
    }

    /// Every style a document has (DOCS-MODEL-003).
    pub fn doc_styles(&self) -> Vec<DocStyle> {
        doc_styles()
    }

    pub(crate) fn doc_of(&self, sheet: &str) -> Result<&Doc, Error> {
        let tab = self.sheet(sheet)?;
        tab.doc
            .as_ref()
            .ok_or_else(|| Error::NotADoc(tab.name.clone()))
    }

    fn doc_mut(&mut self, sheet: &str) -> Result<&mut Doc, Error> {
        let tab = self.sheet_mut(sheet)?;
        if tab.kind != SheetKind::Doc {
            return Err(Error::NotADoc(tab.name.clone()));
        }
        Ok(tab.doc.get_or_insert_with(Doc::default))
    }

    /// Makes an edit to a document: whether it changed it. Everything is checked before
    /// anything changes.
    pub(crate) fn edit_doc(&mut self, op: Op) -> Result<bool, Error> {
        let sheet = sheet_of(&op).expect("a document's operation").to_owned();
        let index = self.sheet_index(&sheet)?;
        self.check_sheet_table_sources(&op)?;
        let doc = self.doc_of(&sheet)?;
        if let Op::SetCommentRange { thread, range, .. } = op {
            review::check_range(doc, &range)?;
            let Some(t) = self.sheets[index]
                .objects
                .comments
                .iter_mut()
                .find(|t| t.id == thread)
            else {
                return Ok(false);
            };
            if t.doc_range().as_ref() == Some(&range) {
                return Ok(false);
            }
            t.set_range(range);
            return Ok(true);
        }
        if self.sheets[index].objects.comments.is_empty() {
            return edit(self.doc_mut(&sheet)?, op);
        }
        let mut cursor = doc.clone();
        let mut ranges: Vec<_> = self.sheets[index]
            .objects
            .comments
            .iter()
            .filter_map(crate::CommentThread::doc_range)
            .collect();
        let changed = review::edit_anchored(&mut cursor, &mut ranges, op)?;
        if changed {
            *self.doc_mut(&sheet)? = cursor;
            for (thread, range) in self.sheets[index].objects.comments.iter_mut().zip(ranges) {
                thread.set_range(range);
            }
        }
        Ok(changed)
    }

    pub(crate) fn load_doc(&mut self, sheet: String, mut doc: Doc) -> Result<(), Error> {
        normalize_doc(&mut doc)?;
        self.apply_op(Op::Restore(Box::new(crate::Restore {
            sheets: vec![crate::SheetRestore {
                sheet,
                parts: crate::SheetParts {
                    doc: Some(doc),
                    ..Default::default()
                },
            }],
            ..Default::default()
        })))
    }

    /// The operations that undo an edit to a document exactly, applied in order after it:
    /// worked out before it. `None` when it would be refused.
    pub(crate) fn doc_inverse(&self, op: &Op) -> Option<Vec<Op>> {
        let sheet = sheet_of(op)?;
        let tab = self.sheet(sheet).ok()?;
        let restore = |thread: &crate::CommentThread| {
            Some(Op::SetCommentRange {
                sheet: sheet.into(),
                thread: thread.id.clone(),
                range: thread.doc_range()?,
            })
        };
        if let Op::SetCommentRange { thread, .. } = op {
            return Some(
                tab.objects
                    .comments
                    .iter()
                    .filter(|t| t.id == *thread)
                    .filter_map(restore)
                    .collect(),
            );
        }
        let doc = tab.doc.as_ref()?;
        let mut back = inverse_with_notes(doc, op)?;
        if back
            .iter()
            .any(|undo| self.check_sheet_table_sources(undo).is_err())
        {
            // A document opened without its source may already contain a dangling address.
            // Restoring that body is valid even though inserting a new link to it is refused.
            let mut cursor = doc.clone();
            edit(&mut cursor, op.clone()).ok()?;
            for undo in &mut back {
                edit(&mut cursor, undo.clone()).ok()?;
                if self.check_sheet_table_sources(undo).is_err() {
                    *undo = Op::SetDoc {
                        sheet: sheet.into(),
                        paragraphs: DocBody::Blocks {
                            blocks: cursor.blocks.clone(),
                        },
                    };
                }
            }
        }
        if !tab.objects.comments.is_empty() {
            // A collapse loses information. Save only those anchors that reversing the
            // text itself cannot recover, leaving messages and concurrent replies alone.
            let mut cursor = tab.doc.clone()?;
            let mut ranges: Vec<_> = tab
                .objects
                .comments
                .iter()
                .filter_map(crate::CommentThread::doc_range)
                .collect();
            review::edit_anchored(&mut cursor, &mut ranges, op.clone()).ok()?;
            for undo in &back {
                review::edit_anchored(&mut cursor, &mut ranges, undo.clone()).ok()?;
            }
            back.extend(
                tab.objects
                    .comments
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
pub(crate) fn edit(doc: &mut Doc, op: Op) -> Result<bool, Error> {
    if let Some(edits) = review::decision(doc, &op) {
        let mut next = doc.clone();
        let mut changed = false;
        for edit_op in edits {
            changed |= edit(&mut next, edit_op)?;
        }
        *doc = next;
        return Ok(changed);
    }
    if doc.notes.is_empty() || !deletes_note_text(doc, &op) {
        return edit_inner(doc, op);
    }
    let previous = references::referenced(doc);
    let changed = edit_inner(doc, op)?;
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
fn edit_inner(doc: &mut Doc, op: Op) -> Result<bool, Error> {
    match op {
        Op::InsertText {
            paragraph,
            at,
            text,
            marks,
            ..
        } => {
            let marks = marks.map(checked_marks).transpose()?;
            one(doc, &paragraph, |p| {
                text::check_offset(p, at)?;
                text::check_text(&text)?;
                let marks = marks.unwrap_or_else(|| text::marks_at(p, at));
                page::check_object(&text, &marks)?;
                let at = text::cut(&mut p.runs, at);
                p.runs.insert(at, Run { text, marks });
                text::normalize(&mut p.runs);
                Ok(())
            })
        }
        Op::DeleteText {
            paragraph,
            from,
            to,
            ..
        } => one(doc, &paragraph, |p| {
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
            one(doc, &paragraph, |p| {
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
                    marks.apply(&mut run.marks);
                }
                text::normalize(&mut p.runs);
                Ok(())
            })
        }
        Op::SplitParagraph {
            paragraph, at, id, ..
        } => {
            let (list, index) = doc.location(&paragraph)?;
            crate::objects::check_id(&id)?;
            if doc.ids().contains(&id.as_str()) {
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
            let style = match styles::next_of(&p.style) {
                Some(next) if at_end => next.to_owned(),
                _ => p.style.clone(),
            };
            let mut new = Paragraph::new(id, style).setting_as(&p);
            new.inserted = None;
            new.joined = p.joined.take();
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
            p.joined.clone_from(&next.joined);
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
                check_style(style)?;
            }
            let settings = settings.unwrap_or_default();
            check_settings(&settings.given())?;
            one(doc, &paragraph, |p| {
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
            structural(doc, |d| d.splice(list.as_deref(), at, 0, paragraphs))
        }
        Op::RemoveParagraphs { paragraphs, .. } => {
            let ids: BTreeSet<_> = paragraphs.iter().map(String::as_str).collect();
            for id in &ids {
                doc.location(id)?;
            }
            structural(doc, |d| {
                d.blocks.retain(|b| !ids.contains(b.id()));
                for (key, list) in d.lists_mut() {
                    let occupied = !list.is_empty();
                    list.retain(|p| !ids.contains(p.id.as_str()));
                    if occupied && list.is_empty() && matches!(key, "header" | "footer") {
                        return Err(Error::InvalidDoc(
                            "a list keeps at least one paragraph".into(),
                        ));
                    }
                }
                Ok(())
            })
        }
        Op::SetDocPage { settings, .. } => settings.edit(&mut doc.page, false),
        Op::RestoreDocPage { settings, .. } => settings.edit(&mut doc.page, true),
        Op::SetDocPart {
            part, paragraphs, ..
        } => structural(doc, |d| {
            match part {
                DocPart::Header => d.header = paragraphs,
                DocPart::Footer => d.footer = paragraphs,
            }
            Ok(())
        }),
        Op::SetDoc { paragraphs, .. } => structural(doc, |d| {
            d.blocks = paragraphs.into_blocks();
            Ok(())
        }),
        Op::SetSheetTable {
            table, settings, ..
        } => structural(doc, |d| {
            let Some(DocBlock::SheetTable(link)) = d.blocks.iter_mut().find(|b| b.id() == table)
            else {
                return Err(Error::InvalidDoc(format!("no sheet table {table:?}")));
            };
            settings.apply(link);
            Ok(())
        }),
        Op::ConvertSheetTable { block, .. } => structural(doc, |d| {
            let old = d
                .blocks
                .iter_mut()
                .find(|b| b.id() == block.id())
                .ok_or_else(|| Error::InvalidDoc("no table to convert".into()))?;
            if !matches!(
                (&*old, &block),
                (DocBlock::Table(_), DocBlock::SheetTable(_))
                    | (DocBlock::SheetTable(_), DocBlock::Table(_))
            ) {
                return Err(Error::InvalidDoc(
                    "conversion exchanges a sheet table and an editable table".into(),
                ));
            }
            *old = block;
            Ok(())
        }),
        Op::SetToc { toc, levels, .. } => {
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
            let changed = t.levels != levels;
            t.levels = levels;
            Ok(changed)
        }
        Op::InsertNote {
            sheet,
            paragraph,
            at,
            note,
        } => references::insert(doc, sheet, paragraph, at, note),
        Op::RestoreDocNote { id, at, note, .. } => references::set_note(doc, &id, at, note),
        _ => table::edit(doc, op),
    }
}

/// The operations that undo an edit to a document, applied in order after it, worked out from
/// the document before it: `None` when it would be refused.
#[allow(clippy::too_many_lines)] // One arm for each operation.
fn inverse(doc: &Doc, op: &Op) -> Option<Vec<Op>> {
    let sheet = sheet_of(op)?.to_owned();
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
                sheet,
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
                sheet: sheet.clone(),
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
                    sheet: sheet.clone(),
                    paragraph: paragraph.clone(),
                    from,
                    to,
                    marks,
                })
                .collect()
        }
        Op::SplitParagraph { paragraph, .. } => vec![Op::JoinParagraphs {
            sheet,
            paragraph: paragraph.clone(),
        }],
        Op::JoinParagraphs { paragraph, .. } => {
            let first = paragraph_of(paragraph)?;
            let next = doc.following(paragraph)?;
            let mut back = vec![Op::SplitParagraph {
                sheet: sheet.clone(),
                paragraph: paragraph.clone(),
                at: text::paragraph_length(first),
                id: next.id.clone(),
            }];
            if first.joined.is_some() {
                back.push(Op::SetParagraph {
                    sheet: sheet.clone(),
                    paragraph: paragraph.clone(),
                    style: None,
                    settings: Some(ParagraphChanges {
                        joined: crate::Change::Set(first.joined.clone()?),
                        ..Default::default()
                    }),
                });
            }
            let mut made = first.clone();
            made.inserted = None;
            made.joined.clone_from(&next.joined);
            if next.runs.is_empty()
                && let Some(style) = styles::next_of(&first.style)
            {
                made.style = style.into();
            }
            let settings = ParagraphChanges::between(&made, next);
            if next.style != made.style || !settings.is_empty() {
                back.push(Op::SetParagraph {
                    sheet,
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
                sheet,
                paragraph: paragraph.clone(),
                style,
                settings,
            }]
        }
        Op::SetDocPage { settings, .. } | Op::RestoreDocPage { settings, .. } => {
            let settings = settings.undoing(&doc.page);
            if settings.clone().edit(&mut doc.page.clone(), false).is_ok() {
                vec![Op::SetDocPage { sheet, settings }]
            } else {
                vec![Op::RestoreDocPage { sheet, settings }]
            }
        }
        Op::SetDocPart { part, .. } => vec![Op::SetDocPart {
            sheet,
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
                    sheet,
                    part,
                    paragraphs: Vec::new(),
                }]);
            }
            if paragraphs.is_empty() {
                return Some(Vec::new());
            }
            vec![Op::RemoveParagraphs {
                sheet,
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
                            sheet: sheet.clone(),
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
                    DocBlock::Table(t) if gone.contains(t.id.as_str()) => Some(t),
                    _ => None,
                })
                .flat_map(|t| &t.rows)
                .flat_map(|r| &r.cells)
                .map(|c| c.id.as_str())
                .collect();
            for (key, list) in doc.lists().filter(|(k, _)| !removed_cells.contains(k)) {
                restore_list(
                    Some(key),
                    list.iter().cloned().map(DocBlock::Paragraph).collect(),
                );
            }
            back
        }
        Op::SetDoc { .. } => vec![Op::SetDoc {
            sheet,
            paragraphs: DocBody::Blocks {
                blocks: doc.blocks.clone(),
            },
        }],
        Op::SetSheetTable {
            table, settings, ..
        } => {
            let DocBlock::SheetTable(link) = doc.blocks.iter().find(|b| b.id() == table)? else {
                return None;
            };
            vec![Op::SetSheetTable {
                sheet,
                table: table.clone(),
                settings: settings.undoing(link),
            }]
        }
        Op::ConvertSheetTable { block, .. } => vec![Op::ConvertSheetTable {
            sheet,
            block: doc.blocks.iter().find(|b| b.id() == block.id())?.clone(),
        }],
        Op::SetToc { toc, .. } => vec![Op::SetToc {
            sheet,
            toc: toc.clone(),
            levels: doc.blocks.iter().find_map(|b| match b {
                DocBlock::Toc(t) if &t.id == toc => Some(t.levels),
                _ => None,
            })?,
        }],
        Op::InsertNote {
            paragraph,
            at,
            note,
            ..
        } => {
            let mut undo = vec![Op::DeleteText {
                sheet: sheet.clone(),
                paragraph: paragraph.clone(),
                from: *at,
                to: at.checked_add(1)?,
            }];
            // An older standalone reference would otherwise keep the newly supplied body alive.
            if references::referenced(doc).contains(&note.id) {
                undo.push(Op::RestoreDocNote {
                    sheet,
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
                        sheet: sheet.clone(),
                        id: id.clone(),
                        at: 0,
                        note: None,
                    },
                    |(i, n)| references::restore(&sheet, i, n),
                ),
        ],
        _ => return table::inverse(doc, op),
    })
}

/// Note bodies live outside the edited text. A reverse also restores any bodies lost
/// when their last reference disappears, including when undo removes a newly added reference.
pub(crate) fn inverse_with_notes(doc: &Doc, op: &Op) -> Option<Vec<Op>> {
    if let Some(edits) = review::decision(doc, op) {
        let mut cursor = doc.clone();
        let mut back = Vec::new();
        for edit_op in edits {
            back.push(inverse_with_notes(&cursor, &edit_op)?);
            edit(&mut cursor, edit_op).ok()?;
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
        _ => {}
    }
    let mut after = doc.clone();
    edit(&mut after, op.clone()).ok()?;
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
        edit(&mut after, undo.clone()).ok()?;
    }
    for (at, note) in doc.notes.iter().enumerate() {
        if !after.notes.iter().any(|n| n.id == note.id) {
            back.push(references::restore(sheet_of(op)?, at, note));
        }
    }
    Some(back)
}

/// An edit to one paragraph, made on a copy of it, put in its place when it is taken: whether
/// it changed it.
fn one(
    doc: &mut Doc,
    id: &str,
    change: impl FnOnce(&mut Paragraph) -> Result<(), Error>,
) -> Result<bool, Error> {
    let (list, index) = doc.location(id)?;
    let old = paragraph_of(doc, id)?;
    let mut p = old.clone();
    change(&mut p)?;
    if p == *old {
        return Ok(false);
    }
    doc.splice(list.as_deref(), index, 1, vec![DocBlock::Paragraph(p)])?;
    Ok(true)
}

fn paragraph_of<'a>(doc: &'a Doc, id: &str) -> Result<&'a Paragraph, Error> {
    doc.paragraph(id)
        .ok_or_else(|| Error::UnknownParagraph(id.to_owned()))
}

fn structural(
    doc: &mut Doc,
    change: impl FnOnce(&mut Doc) -> Result<(), Error>,
) -> Result<bool, Error> {
    let mut next = doc.clone();
    change(&mut next)?;
    if !doc.notes.is_empty() {
        references::prune(&mut next, &references::referenced(doc));
    }
    normalize_doc(&mut next)?;
    if *doc == next {
        return Ok(false);
    }
    *doc = next;
    Ok(true)
}

fn check_style(style: &str) -> Result<(), Error> {
    if styles::is_style(style) {
        Ok(())
    } else {
        Err(Error::UnknownStyle(style.to_owned()))
    }
}

/// Paragraphs given whole (pasted, or a document written whole), as they are kept: each
/// checked, its runs joined where their marks are the same, its label dropped. Their IDs are
/// unique among them, and (unless they replace the document's) not the document's.
pub(crate) fn normalize_doc(doc: &mut Doc) -> Result<(), Error> {
    if doc.blocks.is_empty() {
        return Err(Error::InvalidDoc(
            "a document keeps at least one paragraph: removing all of them is refused".into(),
        ));
    }
    let mut taken = BTreeSet::new();
    for id in doc.ids() {
        crate::objects::check_id(id)?;
        if !taken.insert(id) {
            return Err(Error::DuplicateId {
                kind: "paragraph",
                id: id.to_owned(),
            });
        }
    }
    for b in &mut doc.blocks {
        match b {
            DocBlock::Paragraph(p) => normalize_paragraph(p)?,
            DocBlock::Toc(t) if !(1..=9).contains(&t.levels) => {
                return Err(Error::InvalidDoc(
                    "a table of contents has 1 to 9 levels".into(),
                ));
            }
            DocBlock::SheetTable(t) => t.validate()?,
            DocBlock::Table(t) => table::validate(t)?,
            DocBlock::Toc(t) => t.entries = None,
        }
    }
    for n in &mut doc.notes {
        n.label = None;
    }
    for (index, (key, list)) in doc.lists_mut().enumerate() {
        if index >= 2 && matches!(key, "header" | "footer") {
            return Err(Error::InvalidDoc(format!(
                "{key:?} already names a document part"
            )));
        }
        if list.is_empty() && index >= 2 {
            return Err(Error::InvalidDoc(
                "a list keeps at least one paragraph".into(),
            ));
        }
        for p in list {
            normalize_paragraph(p)?;
        }
    }
    Ok(())
}

fn normalize_paragraph(p: &mut Paragraph) -> Result<(), Error> {
    check_style(&p.style)?;
    check_settings(p)?;
    for run in &mut p.runs {
        text::check_text(&run.text)?;
        page::check_object(&run.text, &run.marks)?;
        run.marks = checked_marks(std::mem::take(&mut run.marks))?;
    }
    text::normalize(&mut p.runs);
    p.label = None;
    Ok(())
}

/// Marks as they are kept: colours as `#RRGGBB`.
fn checked_marks(mut marks: Marks) -> Result<Marks, Error> {
    let invalid = |why: &str| Err(Error::InvalidDoc(why.to_owned()));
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
    for color in [&mut marks.color, &mut marks.highlight]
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

/// Refuses a document to put back (by a restore) that is not as a document is kept.
pub(crate) fn check_doc(doc: &Doc) -> Result<(), Error> {
    if !is_page(&doc.page) {
        return Err(Error::InvalidRestore(
            "a document's page to put back is not one",
        ));
    }
    let mut normalized = doc.clone();
    normalize_doc(&mut normalized)?;
    if normalized != *doc {
        return Err(Error::InvalidRestore(
            "a document to put back is not as a document keeps one",
        ));
    }
    Ok(())
}
