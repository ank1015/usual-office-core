//! Tracked text and paragraph breaks are resolved into the same edits a person would make.
use super::{Doc, DocRange, MarkChanges, Paragraph, ParagraphChanges, Suggestion, text};
use crate::{Change, Error, Op};

pub(crate) fn check_suggestions(marks: [Option<&Suggestion>; 2]) -> Result<(), Error> {
    for mark in marks.into_iter().flatten() {
        crate::objects::check_id(&mark.id)?;
        if mark.author.trim().is_empty() || !crate::objects::check_time(mark.time) {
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
        super::references::body(self)
            .chain(&self.header)
            .chain(&self.footer)
            .chain(self.notes.iter().flat_map(|n| &n.paragraphs))
    }

    pub(crate) fn has_suggestions(&self) -> bool {
        self.all_paragraphs().any(|p| {
            p.inserted.is_some()
                || p.joined.is_some()
                || p.runs
                    .iter()
                    .any(|r| r.marks.inserted.is_some() || r.marks.deleted.is_some())
        })
    }
}

pub(crate) fn check_range(doc: &Doc, range: &DocRange) -> Result<(), Error> {
    if range.deleted && range.from != range.to {
        return Err(Error::InvalidComment(
            "a deleted comment range is collapsed",
        ));
    }
    let paragraphs: Vec<_> = doc.all_paragraphs().collect();
    // A body can consist entirely of tables of contents. Keep the last known place
    // until there is a paragraph again.
    if range.deleted && paragraphs.is_empty() && range.from.at == 0 {
        return Ok(());
    }
    let index = |place: &super::DocPlace| {
        let i = paragraphs
            .iter()
            .position(|p| p.id == place.paragraph)
            .ok_or_else(|| Error::UnknownParagraph(place.paragraph.clone()))?;
        text::check_offset(paragraphs[i], place.at)?;
        Ok::<_, Error>((i, place.at))
    };
    if index(&range.from)? > index(&range.to)? {
        return Err(Error::InvalidComment(
            "the end of a comment precedes its start",
        ));
    }
    Ok(())
}

pub(crate) fn decision(doc: &Doc, op: &Op) -> Option<Vec<Op>> {
    let (sheet, ids, accept) = match op {
        Op::AcceptSuggestions { sheet, ids } => (sheet, ids, true),
        Op::RejectSuggestions { sheet, ids } => (sheet, ids, false),
        _ => return None,
    };
    let selected = |mark: &Option<Box<Suggestion>>| {
        mark.as_ref()
            .is_some_and(|m| ids.as_ref().is_none_or(|ids| ids.contains(&m.id)))
    };
    let mut ops = Vec::new();
    // Resolve nested content before a reference to it can disappear.
    for p in doc.all_paragraphs().rev() {
        let mut to = text::paragraph_length(p);
        for run in p.runs.iter().rev() {
            let from = to - text::length(&run.text);
            let inserted = selected(&run.marks.inserted);
            let deleted = selected(&run.marks.deleted);
            if (accept && deleted) || (!accept && inserted) {
                ops.push(Op::DeleteText {
                    sheet: sheet.clone(),
                    paragraph: p.id.clone(),
                    from,
                    to,
                });
            } else if inserted || deleted {
                ops.push(Op::FormatText {
                    sheet: sheet.clone(),
                    paragraph: p.id.clone(),
                    from,
                    to,
                    marks: MarkChanges {
                        inserted: cleared(inserted),
                        deleted: cleared(deleted),
                        ..Default::default()
                    },
                });
            }
            to = from;
        }
        let inserted = selected(&p.inserted);
        let joined = selected(&p.joined);
        if inserted || joined {
            ops.push(settings(
                sheet,
                &p.id,
                ParagraphChanges {
                    inserted: cleared(inserted),
                    joined: cleared(joined),
                    ..Default::default()
                },
            ));
        }
        if let Some(next) = doc.following(&p.id)
            && ((accept && joined) || (!accept && selected(&next.inserted)))
        {
            ops.push(Op::JoinParagraphs {
                sheet: sheet.clone(),
                paragraph: p.id.clone(),
            });
        }
    }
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
                if super::edit(&mut cursor, op.clone()).is_err() {
                    return Some(ops);
                }
                kept.push(op.clone());
            }
        }
        return Some(kept);
    }
    Some(ops)
}

fn cleared<T>(clear: bool) -> Change<T> {
    if clear { Change::Clear } else { Change::Keep }
}

fn settings(sheet: &str, paragraph: &str, changes: ParagraphChanges) -> Op {
    Op::SetParagraph {
        sheet: sheet.into(),
        paragraph: paragraph.into(),
        style: None,
        settings: Some(changes),
    }
}

/// Move anchors through each constituent edit, so accepting several disjoint deletions
/// preserves the places between them. The caller owns this working document.
pub(crate) fn edit_anchored(doc: &mut Doc, ranges: &mut [DocRange], op: Op) -> Result<bool, Error> {
    let edits = decision(doc, &op).unwrap_or_else(|| vec![op]);
    let mut changed = false;
    for edit in edits {
        let before = doc.clone();
        if super::edit(doc, edit.clone())? {
            crate::transform::move_doc_ranges(&before, doc, &edit, ranges);
            changed = true;
        }
    }
    Ok(changed)
}
