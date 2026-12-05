use super::{Doc, DocBlock, Paragraph, text};
use crate::Op;
/// What an earlier edit does to the places of a document, one step after another.
#[derive(Debug)]
pub(super) enum Step {
    /// `len` code units of text put in a paragraph at `at`.
    Insert { p: String, at: u32, len: u32 },
    /// Its text from `from` to `to` taken out.
    Delete { p: String, from: u32, to: u32 },
    /// Split at `at`: its text from there is in the new paragraph `new`.
    Split { p: String, at: u32, new: String },
    /// `next` joined to `first`, whose text was `len` long: it is at the end of it.
    Join {
        first: String,
        next: String,
        len: u32,
    },
    /// A paragraph taken out.
    Gone { p: String },
}

/// At a tie (the place where text was put in, or a paragraph split), whether a point goes after
/// what the step made: after the text, into the new paragraph.
#[derive(Debug, Clone, Copy)]
struct Bias {
    insert: bool,
    split: bool,
}

fn changed_blocks(old: &Doc, new: &Doc) -> Vec<Step> {
    // `Doc::paragraph` scans the document. Look each one up in a sorted list of the same
    // paragraphs instead (IDs are unique), so a table edit is not quadratic in its size.
    let mut found: Vec<_> = new
        .paragraphs()
        .chain(new.lists().flat_map(|(_, ps)| ps))
        .map(|p| (p.id.as_str(), p))
        .collect();
    found.sort_unstable_by_key(|(id, _)| *id);
    let find = |id: &str| {
        found
            .binary_search_by_key(&id, |(id, _)| id)
            .ok()
            .map(|i| found[i].1)
    };
    old.all_paragraphs()
        .flat_map(|p| match find(&p.id) {
            None => vec![Step::Gone { p: p.id.clone() }],
            Some(q) if p.runs != q.runs => rewritten(p, q),
            _ => Vec::new(),
        })
        .collect()
}

pub(crate) fn shift_insert(
    from: &mut super::DocPlace,
    to: &mut super::DocPlace,
    paragraph: &str,
    at: u32,
    len: u32,
) {
    let point = from == to;
    if from.paragraph == paragraph && from.at >= at {
        from.at += len;
    }
    if to.paragraph == paragraph && (to.at > at || (point && to.at == at)) {
        to.at += len;
    }
}

fn through_delete(x: u32, from: u32, to: u32) -> u32 {
    if x >= to {
        x - (to - from)
    } else {
        x.min(from)
    }
}

/// What an edit does to the places of the document it was made on (`base`).
fn steps(base: Option<&Doc>, past: &Op, after: Option<&Doc>) -> Vec<Step> {
    match past {
        Op::InsertNote { paragraph, at, .. } => vec![Step::Insert {
            p: paragraph.clone(),
            at: *at,
            len: 1,
        }],
        Op::SetParagraph {
            settings: Some(settings),
            ..
        } if !settings.section_end.is_keep() => base
            .zip(after)
            .map(|(a, b)| changed_blocks(a, b))
            .unwrap_or_default(),
        Op::SetDocPage { settings } | Op::RestoreDocPage { settings }
            if !settings.section.is_keep() =>
        {
            base.zip(after)
                .map(|(a, b)| changed_blocks(a, b))
                .unwrap_or_default()
        }
        Op::SetDocPart { .. }
        | Op::RestoreDocTable { .. }
        | Op::RestoreDocNote { .. }
        | Op::RemoveTableRows { .. }
        | Op::RemoveTableColumns { .. } => base
            .zip(after)
            .map(|(old, new)| changed_blocks(old, new))
            .unwrap_or_default(),
        Op::InsertText {
            paragraph,
            at,
            text,
            ..
        } => {
            let len = text::length(text);
            if len == 0 {
                return Vec::new();
            }
            vec![Step::Insert {
                p: paragraph.clone(),
                at: *at,
                len,
            }]
        }
        Op::DeleteText {
            paragraph,
            from,
            to,
            ..
        } if from < to => vec![Step::Delete {
            p: paragraph.clone(),
            from: *from,
            to: *to,
        }],
        Op::SplitParagraph {
            paragraph, at, id, ..
        } => vec![Step::Split {
            p: paragraph.clone(),
            at: *at,
            new: id.clone(),
        }],
        Op::JoinParagraphs { paragraph, .. } => base
            .and_then(|base| {
                let first = base.paragraph(paragraph)?;
                let next = base.following(paragraph)?;
                Some(Step::Join {
                    first: paragraph.clone(),
                    next: next.id.clone(),
                    len: text::paragraph_length(first),
                })
            })
            .into_iter()
            .collect(),
        Op::RemoveParagraphs { paragraphs, .. } => paragraphs
            .iter()
            .map(|p| Step::Gone { p: p.clone() })
            .collect(),
        Op::SetDoc { .. } => base
            .zip(after)
            .map(|(old, new)| changed_blocks(old, new))
            .unwrap_or_default(),
        _ => Vec::new(),
    }
}

/// A paragraph's text written again, as steps: what differs between the two (between the text
/// they start with alike and the text they end with alike) taken out and put in.
fn rewritten(old: &Paragraph, new: &Paragraph) -> Vec<Step> {
    let old_text: String = old.runs.iter().map(|r| r.text.as_str()).collect();
    let new_text: String = new.runs.iter().map(|r| r.text.as_str()).collect();
    let (old_chars, new_chars): (Vec<char>, Vec<char>) =
        (old_text.chars().collect(), new_text.chars().collect());
    let start = old_chars
        .iter()
        .zip(&new_chars)
        .take_while(|(a, b)| a == b)
        .count();
    let end = old_chars[start..]
        .iter()
        .rev()
        .zip(new_chars[start..].iter().rev())
        .take_while(|(a, b)| a == b)
        .count();
    let units = |chars: &[char]| chars.iter().map(|c| c.len_utf16()).sum::<usize>();
    let units = |chars: &[char]| u32::try_from(units(chars)).unwrap_or(u32::MAX);
    let at = units(&old_chars[..start]);
    let out = units(&old_chars[start..old_chars.len() - end]);
    let put = units(&new_chars[start..new_chars.len() - end]);
    let mut steps = Vec::new();
    if out > 0 {
        steps.push(Step::Delete {
            p: old.id.clone(),
            from: at,
            to: at + out,
        });
    }
    if put > 0 {
        steps.push(Step::Insert {
            p: old.id.clone(),
            at,
            len: put,
        });
    }
    steps
}

fn point(steps: &[Step], p: &str, at: u32, bias: Bias) -> Option<(String, u32)> {
    let (mut p, mut x) = (p.to_owned(), at);
    for step in steps {
        match step {
            Step::Insert { p: q, at, len } if *q == p => {
                if x > *at || (x == *at && bias.insert) {
                    x += len;
                }
            }
            Step::Delete { p: q, from, to } if *q == p => x = through_delete(x, *from, *to),
            Step::Split { p: q, at, new } if *q == p => {
                if x > *at || (x == *at && bias.split) {
                    p.clone_from(new);
                    x -= at;
                }
            }
            Step::Join { first, next, len } if *next == p => {
                p.clone_from(first);
                x += len;
            }
            Step::Gone { p: q } if *q == p => return None,
            _ => {}
        }
    }
    Some((p, x))
}

/// What moving anchors through an edit needs from the document before it.
pub(super) enum Before {
    /// The edit keeps every paragraph, in order, bar the one a join takes in: the steps it
    /// takes places through. Anchors never need the document as it was.
    Steps(Vec<Step>),
    /// A copy, to find where anchors in paragraphs that go are moved to.
    Doc(Box<Doc>),
}

/// Whether an edit keeps every paragraph a document has, in reading order (a join's second
/// paragraph aside, whose places its step moves), worked out from the document before it.
/// Edits that may take out a note reference, a drawing or a section's stories do not.
fn keeps_paragraphs(doc: &Doc, op: &Op) -> bool {
    // A document without paragraphs keeps a collapsed anchor in a paragraph that is gone, which
    // only the fallback of `moved_range`, with the document as it was, moves again. Otherwise
    // every anchor is in a paragraph the document has, in order.
    if !doc
        .blocks
        .iter()
        .any(|b| matches!(b, DocBlock::Paragraph(_) | DocBlock::Table(_)))
    {
        return false;
    }
    match op {
        Op::InsertText { text, .. } => !text.contains('\u{fffc}'),
        Op::DeleteText {
            paragraph,
            from,
            to,
        } => doc.paragraph(paragraph).is_some_and(|p| {
            let mut at = 0;
            p.runs.iter().all(|run| {
                let start = at;
                at += text::length(&run.text);
                at <= *from || start >= *to || !run.text.contains('\u{fffc}')
            })
        }),
        Op::FormatText { marks, .. } => marks.drawing.is_none(),
        Op::SetParagraph { settings, .. } => {
            settings.as_ref().is_none_or(|s| s.section_end.is_keep())
        }
        Op::JoinParagraphs { paragraph } => doc
            .paragraph(paragraph)
            .is_some_and(|p| p.section_end.is_none()),
        Op::SplitParagraph { .. }
        | Op::InsertParagraphs { .. }
        | Op::SetStyle { .. }
        | Op::InsertTable { .. }
        | Op::InsertTableRows { .. }
        | Op::InsertTableColumns { .. } => true,
        _ => false,
    }
}

/// Copying the document is the costly part of moving anchors: only for edits that need it.
pub(super) fn before_edit(doc: &Doc, op: &Op) -> Before {
    if keeps_paragraphs(doc, op) {
        Before::Steps(steps(Some(doc), op, None))
    } else {
        Before::Doc(Box::new(doc.clone()))
    }
}

pub(crate) fn move_ranges(before: &Before, after: &Doc, op: &Op, ranges: &mut [crate::DocRange]) {
    match before {
        Before::Steps(steps) => move_through(after, steps, ranges.iter_mut()),
        Before::Doc(before) => {
            let steps = steps(Some(before), op, Some(after));
            for r in ranges {
                *r = moved_range(before, after, &steps, r);
            }
        }
    }
}

/// Moves anchors through steps that keep every paragraph in order. An anchor in paragraphs no
/// step names stays as it is: it is in order already, as each edit leaves them.
fn move_through<'a>(
    after: &Doc,
    steps: &[Step],
    ranges: impl Iterator<Item = &'a mut crate::DocRange>,
) {
    if steps.is_empty() {
        return;
    }
    for r in ranges {
        if steps
            .iter()
            .any(|s| s.names(&r.from.paragraph) || s.names(&r.to.paragraph))
        {
            *r = moved_range(after, after, steps, r);
        }
    }
}

impl Step {
    fn names(&self, paragraph: &str) -> bool {
        match self {
            Self::Insert { p, .. } | Self::Delete { p, .. } | Self::Gone { p } => p == paragraph,
            Self::Split { p, new, .. } => p == paragraph || new == paragraph,
            Self::Join { first, next, .. } => first == paragraph || next == paragraph,
        }
    }
}

/// Moves anchors through an edit and then its reverse as editing a copy of the document would,
/// without the copy: `false` when that needs one. `doc` is the document before the edit.
///
/// It takes edits that keep every paragraph in order. Each anchor is then found by its
/// paragraph ID, which the document before has in the same order, and nothing falls back to
/// where a paragraph was. The edits a reverse puts back exactly (text put in, a split, and
/// those that move no place) leave each anchor as it was, as does taking out paragraphs no
/// anchor is in and putting them back.
pub(super) fn round_trip(
    doc: &Doc,
    op: &Op,
    back: &[Op],
    ranges: &mut [&mut [crate::DocRange]],
) -> bool {
    if let Op::RemoveParagraphs { paragraphs } = op {
        return back
            .iter()
            .all(|b| matches!(b, Op::InsertParagraphs { .. }))
            && removed(doc, paragraphs).is_some_and(|gone| {
                ranges.iter().flat_map(|r| r.iter()).all(|r| {
                    !gone.contains(r.from.paragraph.as_str())
                        && !gone.contains(r.to.paragraph.as_str())
                })
            });
    }
    if !keeps_paragraphs(doc, op) {
        return false;
    }
    let exact = match op {
        Op::DeleteText { .. } | Op::JoinParagraphs { .. } => false,
        Op::SplitParagraph { paragraph, .. } => {
            matches!(back, [Op::JoinParagraphs { paragraph: p }] if p == paragraph)
        }
        _ => true,
    };
    if exact {
        return true;
    }
    if !back.iter().all(|undo| {
        matches!(
            undo,
            Op::InsertText { .. } | Op::SplitParagraph { .. } | Op::SetParagraph { .. }
        ) && keeps_paragraphs(doc, undo)
    }) {
        return false;
    }
    for edit in std::iter::once(op).chain(back) {
        // Only a join reads the document: the one before it, which `doc` is.
        let steps = steps(Some(doc), edit, None);
        move_through(doc, &steps, ranges.iter_mut().flat_map(|r| r.iter_mut()));
    }
    true
}

/// The paragraphs taking these out takes with them, when that is all it takes: `None` when it
/// may take a section's or a text box's stories too.
fn removed<'a>(doc: &'a Doc, ids: &'a [String]) -> Option<std::collections::BTreeSet<&'a str>> {
    let mut gone: std::collections::BTreeSet<&str> = ids.iter().map(String::as_str).collect();
    let mut paragraphs: Vec<&Paragraph> = doc
        .all_paragraphs()
        .filter(|p| gone.contains(p.id.as_str()))
        .collect();
    for b in &doc.blocks {
        if let DocBlock::Table(t) = b {
            for t in t.descendants().filter(|t| gone.contains(t.id.as_str())) {
                t.reading_order(&mut paragraphs);
            }
        }
    }
    for p in paragraphs {
        if p.section_end.is_some()
            || p.runs
                .iter()
                .any(|r| matches!(r.marks.object, Some(super::DocObject::Shape(_))))
        {
            return None;
        }
        gone.insert(&p.id);
    }
    Some(gone)
}

fn moved_range(
    before: &Doc,
    after: &Doc,
    steps: &[Step],
    range: &crate::DocRange,
) -> crate::DocRange {
    use crate::{DocPlace, DocRange};
    let locate = |place: &DocPlace, right| {
        let (paragraph, at) = point(
            steps,
            &place.paragraph,
            place.at,
            Bias {
                insert: right,
                split: right,
            },
        )?;
        after
            .paragraph(&paragraph)
            .map(|_| DocPlace { paragraph, at })
    };
    let was_point = range.from == range.to;
    let mut start = locate(&range.from, true);
    let mut end = if was_point {
        start.clone()
    } else {
        locate(&range.to, false)
    };
    if start.is_none() || end.is_none() {
        let old: Vec<_> = before.all_paragraphs().collect();
        let first = old
            .iter()
            .position(|p| p.id == range.from.paragraph)
            .unwrap_or(0);
        let last = old
            .iter()
            .position(|p| p.id == range.to.paragraph)
            .unwrap_or(first);
        let in_range = old.get(first..=last).unwrap_or_default();
        let edge = |p: &Paragraph, at_end: bool| DocPlace {
            paragraph: p.id.clone(),
            at: if at_end { text::paragraph_length(p) } else { 0 },
        };
        if start.is_none() {
            start = in_range
                .iter()
                .find_map(|p| after.paragraph(&p.id))
                .map(|p| edge(p, false));
        }
        if end.is_none() {
            end = in_range
                .iter()
                .rev()
                .find_map(|p| after.paragraph(&p.id))
                .map(|p| edge(p, true));
        }
        if start.is_none() && end.is_none() {
            // All of the anchor's paragraphs went: the next surviving start, or the previous end.
            let place = old[first..]
                .iter()
                .find_map(|p| after.paragraph(&p.id))
                .map(|p| edge(p, false))
                .or_else(|| {
                    old[..first]
                        .iter()
                        .rev()
                        .find_map(|p| after.paragraph(&p.id))
                        .map(|p| edge(p, true))
                })
                .or_else(|| after.all_paragraphs().next().map(|p| edge(p, false)))
                .unwrap_or_else(|| DocPlace {
                    paragraph: range.from.paragraph.clone(),
                    at: 0,
                });
            return DocRange {
                from: place.clone(),
                to: place,
                deleted: true,
            };
        }
    }
    let mut from = start.or_else(|| end.clone()).expect("a surviving endpoint");
    let mut to = end.unwrap_or_else(|| from.clone());
    if from.paragraph == to.paragraph {
        // When a whole selection was rewritten its two inward-biased ends can cross.
        from.at = from.at.min(to.at);
    } else if after
        .all_paragraphs()
        .find(|p| p.id == from.paragraph || p.id == to.paragraph)
        .is_some_and(|p| p.id == to.paragraph)
    {
        std::mem::swap(&mut from, &mut to);
    }
    DocRange {
        deleted: range.deleted || (!was_point && from == to),
        from,
        to,
    }
}
