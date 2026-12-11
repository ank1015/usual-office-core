//! Tracked text and paragraph breaks are resolved into the same edits a person would make.
use super::{Doc, DocRange, MarkChanges, Paragraph, ParagraphChanges, Suggestion, text};
use crate::{Change, Error, Op};

pub(crate) fn check_suggestions(marks: [Option<&Suggestion>; 2]) -> Result<(), Error> {
    for mark in marks.into_iter().flatten() {
        crate::validate::check_id(&mark.id)?;
        if mark.author.trim().is_empty() || !crate::validate::check_time(mark.time) {
            return Err(Error::InvalidDoc(
                "a suggestion needs an author and a time in milliseconds since 1970".into(),
            ));
        }
    }
    Ok(())
}

impl Doc {
    /// Zero-allocation visitor over every paragraph in reading order (body + cells, then
    /// section stories, text boxes, header, footer, notes).
    pub(crate) fn for_each_paragraph<'a>(&'a self, mut f: impl FnMut(&'a Paragraph)) {
        for block in &self.blocks {
            match block {
                super::DocBlock::Paragraph(p) => f(p),
                super::DocBlock::Table(t) => visit_table_paragraphs(t, &mut f),
                super::DocBlock::Toc(_) | super::DocBlock::Linked(_) => {}
            }
        }
        for block in &self.blocks {
            if let Some(sec) = block
                .paragraph()
                .and_then(|p| p.props().section_end.as_deref())
                .and_then(|pg| pg.section.as_deref())
            {
                for s in &sec.stories {
                    for p in &s.paragraphs {
                        f(p);
                    }
                }
            }
        }
        if let Some(sec) = self.page.section.as_deref() {
            for s in &sec.stories {
                for p in &s.paragraphs {
                    f(p);
                }
            }
        }
        self.for_each_box_list(|_, ps| {
            for p in ps {
                f(p);
            }
        });
        for p in &self.header {
            f(p);
        }
        for p in &self.footer {
            f(p);
        }
        for n in &self.notes {
            for p in &n.paragraphs {
                f(p);
            }
        }
    }

    /// Paragraphs in body reading order (including cells), then the other parts.
    pub(crate) fn all_paragraphs(&self) -> impl DoubleEndedIterator<Item = &Paragraph> {
        let mut out = Vec::with_capacity(self.blocks.len());
        self.for_each_paragraph(|p| out.push(p));
        out.into_iter()
    }
}

fn visit_table_paragraphs<'a>(t: &'a super::DocTable, f: &mut impl FnMut(&'a Paragraph)) {
    for row in &t.rows {
        for cell in &row.cells {
            for p in &cell.paragraphs {
                if !cell.tables_before.is_empty()
                    && let Some(nested) = cell.tables_before.get(&p.id)
                {
                    for nt in nested {
                        visit_table_paragraphs(nt, f);
                    }
                }
                f(p);
            }
        }
    }
}

pub(crate) fn check_range(doc: &Doc, range: &DocRange) -> Result<(), Error> {
    let empty = doc.index().paragraph_count == 0;
    check_endpoints(range, empty, |id| doc.paragraph_with_order(id))
}

/// Opening a file validates many independent ranges on one immutable paragraph order.
pub(crate) fn range_checker(doc: &Doc) -> impl Fn(&DocRange) -> Result<(), Error> + '_ {
    let empty = doc.index().paragraph_count == 0;
    move |range| check_endpoints(range, empty, |id| doc.paragraph_with_order(id))
}

fn check_endpoints<'a>(
    range: &DocRange,
    empty: bool,
    find: impl Fn(&str) -> Option<(usize, &'a Paragraph)>,
) -> Result<(), Error> {
    if range.deleted && range.from != range.to {
        return Err(Error::InvalidComment(
            "a deleted comment range is collapsed",
        ));
    }
    // A body can consist entirely of tables of contents. Keep the last known place
    // until there is a paragraph again.
    if range.deleted && empty && range.from.at == 0 {
        return Ok(());
    }
    let index = |place: &super::DocPlace| {
        let (i, p) = find(&place.paragraph)
            .ok_or_else(|| Error::UnknownParagraph(place.paragraph.clone()))?;
        text::check_offset(p, place.at)?;
        Ok::<_, Error>((i, place.at))
    };
    if index(&range.from)? > index(&range.to)? {
        return Err(Error::InvalidComment(
            "the end of a comment precedes its start",
        ));
    }
    Ok(())
}

fn selected_mark(mark: Option<&Suggestion>, ids: Option<&[String]>) -> bool {
    mark.is_some_and(|m| ids.is_none_or(|ids| ids.contains(&m.id)))
}

#[allow(clippy::too_many_lines)] // One pass over the runs and breaks of every paragraph.
pub(crate) fn decision(doc: &Doc, op: &Op) -> Option<Vec<Op>> {
    let (ids, category, accept) = match op {
        Op::AcceptSuggestions { ids, category } => (ids, category, true),
        Op::RejectSuggestions { ids, category } => (ids, category, false),
        _ => return None,
    };
    let tables = if *category == Some(crate::RevisionCategory::Formatting) {
        Vec::new()
    } else {
        super::table_review::decision(doc, ids.as_ref(), accept)
    };
    let projected = projected_tables(doc, &tables);
    let doc = projected.as_ref().unwrap_or(doc);
    let mut ops = Vec::new();
    let mut page = crate::DocPageChanges::default();
    // Resolve nested content before a reference to it can disappear.
    let selected = |mark: Option<&Suggestion>| {
        *category != Some(crate::RevisionCategory::Formatting)
            && selected_mark(mark, ids.as_deref())
    };
    // The paragraph after `p` in reading order. `Doc::following` is either that one or none,
    // so a join is looked up only when it could be one: `following` scans the document.
    let mut later: Option<&Paragraph> = None;
    for p in doc.all_paragraphs().rev() {
        let mut to = text::paragraph_length(p);
        for run in p.runs.iter().rev() {
            let from = to - text::length(&run.text);
            let inserted = selected(run.marks.inserted());
            let deleted = selected(run.marks.deleted());
            if (accept && deleted) || (!accept && inserted) {
                ops.push(Op::DeleteText {
                    paragraph: p.id.clone(),
                    from,
                    to,
                });
            } else {
                let mut marks = MarkChanges {
                    inserted: cleared(inserted),
                    deleted: cleared(deleted),
                    ..Default::default()
                };
                if *category != Some(crate::RevisionCategory::Content) {
                    marks.formatted = super::format_review::resolve(
                        run.marks.formatted().map_or(&[], Vec::as_slice),
                        ids.as_ref(),
                        accept,
                        |v| marks.restore(v),
                    );
                }
                if marks != MarkChanges::default() {
                    ops.push(Op::FormatText {
                        paragraph: p.id.clone(),
                        from,
                        to,
                        marks: Box::new(marks),
                    });
                }
            }
            to = from;
        }
        let pp = p.props();
        let inserted = selected(pp.inserted.as_deref());
        let joined = selected(pp.joined.as_deref());
        let mut changes = ParagraphChanges {
            inserted: cleared(inserted),
            joined: cleared(joined),
            ..Default::default()
        };
        let mut style = None;
        if *category != Some(crate::RevisionCategory::Content) {
            changes.formatted = super::format_review::resolve(
                pp.formatted.as_deref().unwrap_or_default(),
                ids.as_ref(),
                accept,
                |v| match v {
                    super::FormatProperty::FinalSection(value) => {
                        page.section = value.map_or(crate::Change::Clear, crate::Change::Set);
                    }
                    other => changes.restore(other, &mut style),
                },
            );
        }
        if !changes.is_empty() || style.is_some() {
            ops.push(Op::SetParagraph {
                paragraph: p.id.clone(),
                style,
                settings: Some(Box::new(changes)),
            });
        }
        let may_join = if accept {
            joined
        } else {
            later.is_some_and(|next| selected(next.props().inserted.as_deref()))
        };
        if may_join
            && let Some(next) = doc.following(&p.id)
            && ((accept && joined) || (!accept && selected(next.props().inserted.as_deref())))
        {
            ops.push(Op::JoinParagraphs {
                paragraph: p.id.clone(),
            });
        }
        later = Some(p);
    }
    if !page.section.is_keep() {
        ops.push(Op::SetDocPage {
            settings: Box::new(page),
        });
    }
    Some(
        tables
            .into_iter()
            .chain(surviving_note_edits(doc, ops))
            .collect(),
    )
}

fn projected_tables(doc: &Doc, ops: &[Op]) -> Option<Doc> {
    if ops.is_empty() {
        return None;
    }
    let mut next = doc.clone();
    for op in ops {
        super::edit(&mut next, op.clone(), None).ok()?;
    }
    Some(next)
}

fn surviving_note_edits(doc: &Doc, ops: Vec<Op>) -> Vec<Op> {
    if !doc.notes.is_empty() && ops.iter().any(|op| super::deletes_note_text(doc, op)) {
        // Notes may themselves contain references. A removed body takes its suggestions
        // with it regardless of the order the file stores the notes in.
        let mut cursor = doc.clone();
        let mut kept = Vec::new();
        for op in &ops {
            let (Op::DeleteText { paragraph, .. }
            | Op::FormatText { paragraph, .. }
            | Op::SetParagraph { paragraph, .. }
            | Op::JoinParagraphs { paragraph, .. }) = op
            else {
                unreachable!("review changes text and breaks")
            };
            if cursor.paragraph(paragraph).is_some() {
                if super::edit(&mut cursor, op.clone(), None).is_err() {
                    return ops;
                }
                kept.push(op.clone());
            }
        }
        return kept;
    }
    ops
}

fn cleared<T>(clear: bool) -> Change<T> {
    if clear { Change::Clear } else { Change::Keep }
}

/// Move anchors through each constituent edit, so accepting several disjoint deletions
/// preserves the places between them. The caller owns this working document.
pub(crate) fn edit_anchored(
    doc: &mut Doc,
    ranges: &mut [DocRange],
    op: Op,
    assets: Option<&crate::Assets>,
) -> Result<bool, Error> {
    let edits = if let Op::BreakLink { target } = &op {
        target.break_ops(doc)?
    } else {
        decision(doc, &op).unwrap_or_else(|| vec![op])
    };
    let mut changed = false;
    for edit in edits {
        if ranges.is_empty() {
            changed |= super::edit(doc, edit, assets)?;
            continue;
        }
        let before = super::anchors::before_edit(doc, &edit);
        if super::edit(doc, edit.clone(), assets)? {
            super::anchors::move_ranges(&before, doc, &edit, ranges);
            changed = true;
        }
    }
    Ok(changed)
}
