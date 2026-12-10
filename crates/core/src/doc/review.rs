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
    /// Paragraphs in body reading order (including cells), then the other parts.
    pub(crate) fn all_paragraphs(&self) -> impl DoubleEndedIterator<Item = &Paragraph> {
        let pages = self
            .blocks
            .iter()
            .filter_map(|b| b.paragraph()?.section_end.as_deref())
            .chain(std::iter::once(&self.page));
        super::references::body(self)
            .chain(
                pages
                    .filter_map(|page| page.section.as_ref())
                    .flat_map(|section| &section.stories)
                    .flat_map(|s| &s.paragraphs),
            )
            .chain(self.box_paragraphs())
            .chain(&self.header)
            .chain(&self.footer)
            .chain(self.notes.iter().flat_map(|n| &n.paragraphs))
    }
}

pub(crate) fn check_range(doc: &Doc, range: &DocRange) -> Result<(), Error> {
    let paragraphs: Vec<_> = doc.all_paragraphs().collect();
    check_endpoints(range, paragraphs.is_empty(), |id| {
        paragraphs
            .iter()
            .copied()
            .enumerate()
            .find(|(_, p)| p.id == id)
    })
}

/// Opening a file validates many independent ranges on one immutable paragraph order.
pub(crate) fn range_checker(doc: &Doc) -> impl Fn(&DocRange) -> Result<(), Error> + '_ {
    let paragraphs = by_id(doc.all_paragraphs().enumerate().collect());
    move |range| check_endpoints(range, paragraphs.is_empty(), |id| find_id(&paragraphs, id))
}

/// Paragraphs with their places, sorted by their (unique) IDs for `find_id`.
pub(crate) fn by_id(mut paragraphs: Vec<(usize, &Paragraph)>) -> Vec<(usize, &Paragraph)> {
    usual_base::sort::sort_by(&mut paragraphs, |a, b| a.1.id.cmp(&b.1.id));
    paragraphs
}

pub(crate) fn find_id<'a>(
    paragraphs: &[(usize, &'a Paragraph)],
    id: &str,
) -> Option<(usize, &'a Paragraph)> {
    let i = paragraphs
        .binary_search_by_key(&id, |(_, p)| p.id.as_str())
        .ok()?;
    Some(paragraphs[i])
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
    let selected = |mark: &Option<Box<Suggestion>>| {
        *category != Some(crate::RevisionCategory::Formatting)
            && selected_mark(mark.as_deref(), ids.as_deref())
    };
    // The paragraph after `p` in reading order. `Doc::following` is either that one or none,
    // so a join is looked up only when it could be one: `following` scans the document.
    let mut later: Option<&Paragraph> = None;
    for p in doc.all_paragraphs().rev() {
        let mut to = text::paragraph_length(p);
        for run in p.runs.iter().rev() {
            let from = to - text::length(&run.text);
            let inserted = selected(&run.marks.inserted);
            let deleted = selected(&run.marks.deleted);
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
                        run.marks.formatted.as_deref().unwrap_or_default(),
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
                        marks,
                    });
                }
            }
            to = from;
        }
        let inserted = selected(&p.inserted);
        let joined = selected(&p.joined);
        let mut changes = ParagraphChanges {
            inserted: cleared(inserted),
            joined: cleared(joined),
            ..Default::default()
        };
        let mut style = None;
        if *category != Some(crate::RevisionCategory::Content) {
            changes.formatted = super::format_review::resolve(
                p.formatted.as_deref().unwrap_or_default(),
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
                settings: Some(changes),
            });
        }
        let may_join = if accept {
            joined
        } else {
            later.is_some_and(|next| selected(&next.inserted))
        };
        if may_join
            && let Some(next) = doc.following(&p.id)
            && ((accept && joined) || (!accept && selected(&next.inserted)))
        {
            ops.push(Op::JoinParagraphs {
                paragraph: p.id.clone(),
            });
        }
        later = Some(p);
    }
    if !page.section.is_keep() {
        ops.push(Op::SetDocPage { settings: page });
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
