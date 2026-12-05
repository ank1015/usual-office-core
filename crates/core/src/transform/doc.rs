//! A document's edit moved past another made at the same time to the same document
//! (DOCS-MODEL-007, `spec/docs/engine.md`).
//!
//! A place in a document is a paragraph's ID and an offset in its text. What the earlier edit
//! does to places is said once, as steps ([`Step`]): text put in or taken out of a paragraph, a
//! paragraph split or joined to the one before, a paragraph gone. A document written whole is
//! steps too: each paragraph it leaves out is gone, and each it keeps has the text that differs
//! between the two (between what they start and end with alike) taken out and put in. A point
//! and a span of text follow the steps in order; what is between paragraphs (where paragraphs
//! go, which are joined, which are taken out) is moved by kind, below.
//!
//! The aim is decision 0011's, and more: moved past each other, two edits end the document the
//! same in either order, its text, marks, settings and IDs (`tests/transform/docs.rs` checks
//! every pair). So an edit is sometimes made more of. Text typed without its marks is given
//! those it would have taken where it was typed; a split gives its new paragraph the style it
//! gave it as it was made; a join past paragraphs put between the two puts the second's text at
//! the end of the first instead; a document written whole has the other edit made in it, as a
//! page has (decision 0022).
//!
//! The workbook read is the one both were made on. One made on another (the second edit of a
//! change, moved past an edit with the first not applied) is moved as well as its places allow:
//! what is not found in the document is left as it is, for the engine.

mod blocks;
use std::collections::BTreeSet;

use crate::doc::{
    self, Doc, DocBlock, MarkChanges, Marks, Paragraph, ParagraphChanges, styles, text,
};
use crate::{Op, Workbook};

/// `op` moved past `past`, when both are edits to the same document; `None` for any other pair.
pub(super) fn transform(book: &Workbook, op: &Op, past: &Op, past_first: bool) -> Option<Vec<Op>> {
    let sheet = doc::sheet_of(past)?;
    if let Op::SetCommentRange { thread, .. } = past {
        if !past_first
            && matches!(op,Op::SetCommentRange{sheet:target,thread:ours,..} if target==sheet && ours==thread)
        {
            return Some(Vec::new());
        }
        return None;
    }
    if let Op::Restore(restore) = op {
        let mut moved = restore.clone();
        let parts = &mut moved.sheets.iter_mut().find(|s| s.sheet == sheet)?.parts;
        let threads = &mut parts.comments.as_mut()?.items;
        if parts.doc.is_some() || threads.is_empty() {
            return None;
        }
        let mut ranges: Vec<_> = threads
            .iter()
            .map(crate::CommentThread::doc_range)
            .collect::<Option<_>>()?;
        doc::review::edit_anchored(
            &mut book.doc_of(sheet).ok()?.clone(),
            &mut ranges,
            past.clone(),
        )
        .ok()?;
        for (t, r) in threads.iter_mut().zip(ranges) {
            t.set_range(r);
        }
        return Some(vec![Op::Restore(moved)]);
    }
    if let Some((target, range)) = comment_range(op) {
        if target != sheet {
            return None;
        }
        let mut range = range.clone();
        doc::review::edit_anchored(
            &mut book.doc_of(sheet).ok()?.clone(),
            std::slice::from_mut(&mut range),
            past.clone(),
        )
        .ok()?;
        let mut moved = op.clone();
        *comment_range_mut(&mut moved)? = range;
        return Some(vec![moved]);
    }
    if doc::sheet_of(op)? != sheet {
        return None;
    }
    let threads = &book.sheet(sheet).ok()?.objects.comments;
    if threads.is_empty() {
        return text_transform(book, sheet, op, past, past_first);
    }
    // Transform the text first. A collapsed anchor has lost its original extent, so
    // the optimistic replica may need an explicit anchor correction to reach room order.
    let mut plain = book.shadow();
    plain.sheet_mut(sheet).ok()?.objects.comments.clear();
    let mut direct = text_transform(&plain, sheet, op, past, past_first)?;
    if !past_first {
        let later = text_transform(&plain, sheet, past, op, true)?;
        let anchors = |first: &Op, rest: &[Op]| {
            let mut doc = book.doc_of(sheet).ok()?.clone();
            let mut ranges: Vec<_> = threads
                .iter()
                .map(crate::CommentThread::doc_range)
                .collect::<Option<_>>()?;
            for edit in std::iter::once(first).chain(rest) {
                doc::review::edit_anchored(&mut doc, &mut ranges, edit.clone()).ok()?;
            }
            Some(ranges)
        };
        if let (Some(have), Some(want)) = (anchors(past, &direct), anchors(op, &later)) {
            for ((thread, have), range) in threads.iter().zip(have).zip(want) {
                if have != range {
                    direct.push(Op::SetCommentRange {
                        sheet: sheet.into(),
                        thread: thread.id.clone(),
                        range,
                    });
                }
            }
        }
    }
    Some(direct)
}

fn text_transform(
    book: &Workbook,
    sheet: &str,
    op: &Op,
    past: &Op,
    past_first: bool,
) -> Option<Vec<Op>> {
    if let Ok(base) = book.doc_of(sheet) {
        let ours = doc::review::decision(base, op);
        let theirs = doc::review::decision(base, past);
        if ours.is_some() || theirs.is_some() {
            // Resolve only suggestions visible at the common base, then move their
            // primitive edits exactly as if each author had made them directly.
            let ours = ours.as_deref().unwrap_or(std::slice::from_ref(op));
            let theirs = theirs.as_deref().unwrap_or(std::slice::from_ref(past));
            if past_first {
                return Some(book.transform_sequences(ours, theirs, true).ok()?.0);
            }
            let (later, direct) = book.transform_sequences(theirs, ours, true).ok()?;
            return Some(blocks::ordered_review(base, op, past, direct, &later));
        }
    }
    let inserted = blocks::insertion(past);
    let past = inserted.as_ref().unwrap_or(past);
    let mover = Mover::new(sheet, book.doc_of(sheet).ok(), past, past_first);
    let direct = mover.taken(mover.moved(op));
    Some(blocks::ordered(&mover, op, direct))
}

/// What an earlier edit does to the places of a document, one step after another.
#[derive(Debug)]
enum Step {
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

struct Mover<'a> {
    sheet: &'a str,
    /// The document both edits were made on, when it is there.
    base: Option<&'a Doc>,
    /// The document after the earlier edit, when it is taken there.
    after: Option<Doc>,
    past: &'a Op,
    past_first: bool,
    steps: Vec<Step>,
}

impl<'a> Mover<'a> {
    fn new(sheet: &'a str, base: Option<&'a Doc>, past: &'a Op, past_first: bool) -> Self {
        let after = base.and_then(|base| {
            let mut after = base.clone();
            doc::edit(&mut after, past.clone()).ok()?;
            Some(after)
        });
        let steps = steps(base, past, after.as_ref());
        Self {
            sheet,
            base,
            after,
            past,
            past_first,
            steps,
        }
    }

    /// Of the moved operations, those the document takes after the earlier edit, in order: all
    /// of them when that document is not known.
    fn taken(&self, ops: Vec<Op>) -> Vec<Op> {
        let Some(after) = &self.after else {
            return ops;
        };
        let mut doc = after.clone();
        ops.into_iter()
            .filter(|op| doc::edit(&mut doc, op.clone()).is_ok())
            .collect()
    }

    fn moved(&self, op: &Op) -> Vec<Op> {
        if !self.past_first
            && let Some(ops) = blocks::overlapping_settings(op, self.past)
        {
            return ops;
        }
        let sheet = self.sheet.to_owned();
        match op {
            Op::InsertText {
                paragraph,
                at,
                text,
                marks,
                ..
            } => {
                let bias = Bias {
                    insert: self.past_first,
                    split: true,
                };
                let Some((p, at)) = self.point(paragraph, *at, bias) else {
                    return Vec::new();
                };
                let marks = marks.clone().or_else(|| self.marks_where_typed(op));
                vec![Op::InsertText {
                    sheet,
                    paragraph: p,
                    at,
                    text: text.clone(),
                    marks,
                }]
            }
            Op::DeleteText {
                paragraph,
                from,
                to,
                ..
            } => {
                // Right to left: taking out one piece does not move those before it.
                let pieces = self.span(paragraph, *from, *to);
                pieces
                    .into_iter()
                    .rev()
                    .map(|(p, from, to)| Op::DeleteText {
                        sheet: sheet.clone(),
                        paragraph: p,
                        from,
                        to,
                    })
                    .collect()
            }
            Op::FormatText {
                paragraph,
                from,
                to,
                marks,
                ..
            } => self.format(paragraph, *from, *to, marks),
            Op::SplitParagraph {
                paragraph, at, id, ..
            } => self.split(paragraph, *at, id),
            Op::JoinParagraphs { paragraph, .. } => self.join(paragraph),
            Op::SetParagraph {
                paragraph,
                style,
                settings,
                ..
            } => self.set_paragraph(paragraph, style.as_ref(), settings.as_ref()),
            Op::InsertParagraphs {
                after,
                container,
                paragraphs,
                ..
            } => self.insert_paragraphs(after.as_ref(), container.as_ref(), paragraphs),
            Op::RemoveParagraphs { paragraphs, .. } => self.remove_paragraphs(paragraphs),
            Op::InsertNote { .. } => blocks::note(self, op),
            Op::SetDocPart { .. } | Op::RestoreDocTable { .. } | Op::RestoreDocNote { .. } => {
                blocks::replacement(self, op)
            }
            Op::InsertTable { .. } => {
                self.moved(&blocks::insertion(op).expect("a table insertion"))
            }
            Op::InsertTableRows { .. }
            | Op::RemoveTableRows { .. }
            | Op::InsertTableColumns { .. }
            | Op::RemoveTableColumns { .. }
            | Op::SetTable { .. } => blocks::axes(self, op),
            Op::SetDoc { .. } => self.set_doc(op),
            _ => vec![op.clone()],
        }
    }

    // ─── Places ─────────────────────────────────────────────────────────────────────────────

    /// Where a point is after the earlier edit: `None` when its paragraph is gone.
    fn point(&self, p: &str, at: u32, bias: Bias) -> Option<(String, u32)> {
        point(&self.steps, p, at, bias)
    }

    /// Where a span of a paragraph's text is after the earlier edit, in pieces from left to
    /// right: none of what was taken out, nor of text put in inside it, which is not of it.
    fn span(&self, p: &str, from: u32, to: u32) -> Vec<(String, u32, u32)> {
        if from >= to {
            // It is no text: a point, where its start is.
            let bias = Bias {
                insert: true,
                split: true,
            };
            return self
                .point(p, from, bias)
                .map(|(p, at)| vec![(p, at, at)])
                .unwrap_or_default();
        }
        let mut pieces = vec![(p.to_owned(), from, to)];
        for step in &self.steps {
            pieces = pieces
                .into_iter()
                .flat_map(|(p, from, to)| match step {
                    Step::Insert { p: q, at, len } if *q == p => {
                        if *at <= from {
                            vec![(p, from + len, to + len)]
                        } else if *at < to {
                            vec![(p.clone(), from, *at), (p, at + len, to + len)]
                        } else {
                            vec![(p, from, to)]
                        }
                    }
                    Step::Delete {
                        p: q,
                        from: start,
                        to: end,
                    } if *q == p => vec![(
                        p,
                        through_delete(from, *start, *end),
                        through_delete(to, *start, *end),
                    )],
                    Step::Split { p: q, at, new } if *q == p => {
                        if *at <= from {
                            vec![(new.clone(), from - at, to - at)]
                        } else if *at < to {
                            vec![(p, from, *at), (new.clone(), 0, to - at)]
                        } else {
                            vec![(p, from, to)]
                        }
                    }
                    Step::Join { first, next, len } if *next == p => {
                        vec![(first.clone(), from + len, to + len)]
                    }
                    Step::Gone { p: q } if *q == p => Vec::new(),
                    _ => vec![(p, from, to)],
                })
                .filter(|(_, from, to)| from < to)
                .collect();
        }
        pieces
    }

    /// Whether the earlier edit took out a paragraph, or joined it to the one before.
    fn gone(&self, p: &str) -> bool {
        self.base
            .zip(self.after.as_ref())
            .is_some_and(|(old, new)| old.location(p).is_ok() && new.location(p).is_err())
            || self.steps.iter().any(|step| match step {
                Step::Gone { p: q } | Step::Join { next: q, .. } => q == p,
                _ => false,
            })
    }

    /// The paragraph that the earlier edit joined `p` to.
    fn joined_to(&self, p: &str) -> Option<&str> {
        self.steps.iter().find_map(|step| match step {
            Step::Join { first, next, .. } if next == p => Some(first.as_str()),
            _ => None,
        })
    }

    /// Where paragraphs put after `p` go when the earlier edit took it out (or, with
    /// `leaving`, when those are taken out too): after the paragraph before it that is still
    /// there, or first (`None`). `p` is one of the document.
    fn still_before(&self, p: &str, leaving: &[String]) -> Option<String> {
        let base = self.base?;
        let (list, index) = base.location(p).ok()?;
        let before: Vec<_> = match list {
            Some(key) => base.lists().find(|(k, _)| *k == key)?.1[..index]
                .iter()
                .map(|q| q.id.as_str())
                .collect(),
            None => base.blocks[..index].iter().map(DocBlock::id).collect(),
        };
        for id in before.into_iter().rev() {
            if leaving.iter().any(|gone| gone == id) {
                continue;
            }
            if let Some(first) = self.joined_to(id) {
                return Some(first.to_owned());
            }
            if !self.gone(id) {
                return Some(id.to_owned());
            }
        }
        None
    }

    fn base_paragraph(&self, p: &str) -> Option<&'a Paragraph> {
        self.base?.paragraph(p)
    }

    // ─── Text ───────────────────────────────────────────────────────────────────────────────

    /// The marks text typed with none given takes where it was typed, when the earlier edit
    /// changes the text or marks around it: given, it takes those in either order.
    fn marks_where_typed(&self, op: &Op) -> Option<Marks> {
        let Op::InsertText { paragraph, at, .. } = op else {
            return None;
        };
        let touched = match self.past {
            Op::InsertText { paragraph: q, .. }
            | Op::DeleteText { paragraph: q, .. }
            | Op::FormatText { paragraph: q, .. }
            | Op::InsertNote { paragraph: q, .. }
            | Op::SplitParagraph { paragraph: q, .. } => q == paragraph,
            Op::JoinParagraphs { .. } => self.steps.iter().any(|step| {
                matches!(step, Step::Join { first, next, .. } if first == paragraph || next == paragraph)
            }),
            Op::SetDoc { .. }
            | Op::SetDocPart { .. }
            | Op::RestoreDocTable { .. }
            | Op::RestoreDocNote { .. } => true,
            _ => false,
        };
        if !touched {
            return None;
        }
        Some(text::marks_at(self.base_paragraph(paragraph)?, *at))
    }

    /// A format on the text that is left of its span, not on text put in inside it. Of two
    /// formats of the same text, the one placed later sets the marks both set.
    fn format(&self, paragraph: &str, from: u32, to: u32, marks: &MarkChanges) -> Vec<Op> {
        let mut pieces: Vec<(String, u32, u32, MarkChanges)> = self
            .span(paragraph, from, to)
            .into_iter()
            .map(|(p, from, to)| (p, from, to, marks.clone()))
            .collect();
        if let Op::FormatText {
            paragraph: q,
            from: start,
            to: end,
            marks: later,
            ..
        } = self.past
            && q == paragraph
            && !self.past_first
        {
            let (start, end) = (*start, *end);
            pieces = pieces
                .into_iter()
                .flat_map(|(p, from, to, marks)| {
                    let mut out = Vec::new();
                    if from < start.min(to) {
                        out.push((p.clone(), from, start.min(to), marks.clone()));
                    }
                    let (both_from, both_to) = (from.max(start), to.min(end));
                    let left = marks.without(later);
                    if both_from < both_to && !left.is_empty() {
                        out.push((p.clone(), both_from, both_to, left));
                    }
                    if end.max(from) < to {
                        out.push((p, end.max(from), to, marks));
                    }
                    out
                })
                .collect();
        }
        pieces
            .into_iter()
            .filter(|(_, from, to, _)| from < to)
            .map(|(p, from, to, marks)| Op::FormatText {
                sheet: self.sheet.to_owned(),
                paragraph: p,
                from,
                to,
                marks,
            })
            .collect()
    }

    // ─── Paragraphs ─────────────────────────────────────────────────────────────────────────

    /// A split where its place is, its new paragraph given the style and settings it gave it
    /// as made: those of its paragraph (as the earlier edit set them, if it did), and the next
    /// style when it split at the end of the text.
    fn split(&self, paragraph: &str, at: u32, id: &str) -> Vec<Op> {
        let bias = Bias {
            insert: false,
            split: self.past_first,
        };
        let Some((p, x)) = self.point(paragraph, at, bias) else {
            return Vec::new();
        };
        let split = Op::SplitParagraph {
            sheet: self.sheet.to_owned(),
            paragraph: p,
            at: x,
            id: id.to_owned(),
        };
        let mut ops = vec![split.clone()];
        if matches!(self.past, Op::SetDoc { .. }) {
            return ops;
        }
        let (Some(source), Some(after)) = (self.base_paragraph(paragraph), &self.after) else {
            return ops;
        };
        let mut meant = source.clone();
        if let Op::SetParagraph {
            paragraph: q,
            style,
            settings,
            ..
        } = self.past
            && q == paragraph
        {
            if let Some(style) = style {
                meant.style.clone_from(style);
            }
            if let Some(settings) = settings {
                settings.apply(&mut meant);
            }
        }
        meant.inserted = None;
        if at == text::paragraph_length(source)
            && let Some(next) = styles::next_of(&meant.style)
        {
            meant.style = next.to_owned();
        }
        let mut doc = after.clone();
        if doc::edit(&mut doc, split).is_err() {
            return ops;
        }
        let Some(made) = doc.paragraph(id) else {
            return ops;
        };
        let style = (made.style != meant.style).then(|| meant.style.clone());
        let settings = ParagraphChanges::between(made, &meant);
        if style.is_some() || !settings.is_empty() {
            ops.push(Op::SetParagraph {
                sheet: self.sheet.to_owned(),
                paragraph: id.to_owned(),
                style,
                settings: (!settings.is_empty()).then_some(settings),
            });
        }
        ops
    }

    /// A join of a paragraph and the one after it, both as they were.
    fn join(&self, q: &str) -> Vec<Op> {
        let join = |p: &str| {
            vec![Op::JoinParagraphs {
                sheet: self.sheet.to_owned(),
                paragraph: p.to_owned(),
            }]
        };
        let Some(base) = self.base else {
            return join(q);
        };
        let Some(first) = base.paragraph(q) else {
            return join(q);
        };
        let Some(next) = base.following(q) else {
            return join(q);
        };
        let len = text::paragraph_length(first);
        match self.past {
            // Both joined them.
            Op::JoinParagraphs { paragraph, .. } if paragraph == q => Vec::new(),
            // It was joined to the one before: that one is joined to the next.
            Op::JoinParagraphs { .. } if self.joined_to(q).is_some() => {
                join(self.joined_to(q).unwrap_or(q))
            }
            // Split: the second part is the one before the next.
            Op::SplitParagraph { paragraph, id, .. } if paragraph == q => join(id),
            // Paragraphs put between the two: the next's text goes to the end of the first.
            Op::InsertParagraphs {
                after: Some(crate::DocAfter::Id(after)),
                paragraphs,
                ..
            } if after == q && !paragraphs.is_empty() => {
                let mut ops = Vec::new();
                let mut at = len;
                for run in &next.runs {
                    ops.push(Op::InsertText {
                        sheet: self.sheet.to_owned(),
                        paragraph: q.to_owned(),
                        at,
                        text: run.text.clone(),
                        marks: Some(run.marks.clone()),
                    });
                    at += text::length(&run.text);
                }
                ops.push(Op::RemoveParagraphs {
                    sheet: self.sheet.to_owned(),
                    paragraphs: vec![next.id.clone()],
                });
                ops
            }
            // Either taken out: there is not the text to join.
            Op::RemoveParagraphs { paragraphs, .. }
                if paragraphs.iter().any(|p| p == q || *p == next.id) =>
            {
                Vec::new()
            }
            // Written whole: joined only while the two are still one after the other.
            Op::SetDoc { .. } | Op::SetDocPart { .. } | Op::RestoreDocTable { .. } => {
                let kept = self
                    .after
                    .as_ref()
                    .and_then(|d| d.following(q))
                    .is_some_and(|p| p.id == next.id);
                if kept { join(q) } else { Vec::new() }
            }
            _ => join(q),
        }
    }

    /// What a paragraph sets, on what is still it: both its parts when it was split. Of two
    /// set on one paragraph, the one placed later sets what both set.
    fn set_paragraph(
        &self,
        p: &str,
        style: Option<&String>,
        settings: Option<&ParagraphChanges>,
    ) -> Vec<Op> {
        let set = |paragraph: &str, style: Option<String>, settings: Option<ParagraphChanges>| {
            Op::SetParagraph {
                sheet: self.sheet.to_owned(),
                paragraph: paragraph.to_owned(),
                style,
                settings,
            }
        };
        if let Some(first) = self.joined_to(p) {
            // Only the joined paragraph's trailing break survives, at the first one's end.
            return settings
                .filter(|s| !s.joined.is_keep())
                .map(|s| {
                    vec![set(
                        first,
                        None,
                        Some(ParagraphChanges {
                            joined: s.joined.clone(),
                            ..Default::default()
                        }),
                    )]
                })
                .unwrap_or_default();
        }
        if self.gone(p) {
            return Vec::new();
        }
        let mut settings = settings.cloned();
        if let Op::JoinParagraphs { paragraph, .. } = self.past
            && paragraph == p
            && let Some(s) = &mut settings
        {
            s.joined = crate::Change::Keep;
        }
        let settings = settings.as_ref();
        match self.past {
            Op::SetParagraph {
                paragraph: q,
                style: later_style,
                settings: later,
                ..
            } if q == p && !self.past_first => {
                let style = if later_style.is_some() {
                    None
                } else {
                    style.cloned()
                };
                let settings = match (settings, later) {
                    (Some(settings), Some(later)) => Some(settings.without(later)),
                    (settings, _) => settings.cloned(),
                }
                .filter(|s| !s.is_empty());
                if style.is_none() && settings.is_none() {
                    Vec::new()
                } else {
                    vec![set(p, style, settings)]
                }
            }
            Op::SplitParagraph {
                paragraph: q,
                at,
                id,
                ..
            } if q == p => {
                // The new part takes the style as a split at the end gives it: the next one.
                let at_end = self
                    .base_paragraph(p)
                    .is_some_and(|source| *at == text::paragraph_length(source));
                let second = style.map(|style| match styles::next_of(style) {
                    Some(next) if at_end => next.to_owned(),
                    _ => style.clone(),
                });
                vec![
                    set(
                        p,
                        style.cloned(),
                        settings.cloned().map(|mut s| {
                            s.joined = crate::Change::Keep;
                            s
                        }),
                    ),
                    set(
                        id,
                        second,
                        settings.cloned().map(|mut s| {
                            s.inserted = crate::Change::Keep;
                            s
                        }),
                    ),
                ]
            }
            _ => vec![set(p, style.cloned(), settings.cloned())],
        }
    }

    /// Paragraphs put after one: after all of it when it was split, after what it was joined
    /// to, where it was when it was taken out; after those put at the same place by the earlier
    /// edit, when it was placed first.
    fn insert_paragraphs(
        &self,
        after: Option<&crate::DocAfter>,
        container: Option<&String>,
        paragraphs: &[DocBlock],
    ) -> Vec<Op> {
        let (mut after, mut container) = match after {
            Some(crate::DocAfter::Id(id)) => (Some(id.clone()), None),
            Some(crate::DocAfter::Start { container }) => (None, Some(container.clone())),
            None => (None, container.cloned()),
        };
        let mut paragraphs = paragraphs.to_vec();
        match self.past {
            Op::InsertParagraphs {
                after: theirs,
                container: theirs_in,
                paragraphs: put,
                ..
            } if self.past_first
                && match theirs {
                    Some(crate::DocAfter::Id(id)) => Some(id) == after.as_ref(),
                    Some(crate::DocAfter::Start { container: key }) => {
                        Some(key) == container.as_ref()
                    }
                    None => after.is_none() && theirs_in == &container,
                } =>
            {
                if let Some(last) = put.last() {
                    after = Some(last.id().to_owned());
                }
            }
            Op::SplitParagraph { paragraph, id, .. } if after.as_ref() == Some(paragraph) => {
                after = Some(id.clone());
            }
            Op::SetDoc {
                paragraphs: kept, ..
            } => {
                // A paragraph's ID is the document's once.
                let ids: BTreeSet<&str> = kept.iter().map(DocBlock::id).collect();
                paragraphs.retain(|p| !ids.contains(p.id()));
                if paragraphs.is_empty() {
                    return Vec::new();
                }
            }
            _ => {}
        }
        if let Some(p) = after.clone() {
            if let Some(first) = self.joined_to(&p) {
                after = Some(first.to_owned());
            } else if self.gone(&p) && self.base.is_some_and(|d| d.location(&p).is_ok()) {
                after = self.still_before(&p, &[]);
                container = self.base.and_then(|doc| doc.location(&p).ok()?.0);
            }
        }
        vec![Op::InsertParagraphs {
            sheet: self.sheet.to_owned(),
            container: if after.is_none() { container } else { None },
            after: after.map(crate::DocAfter::Id),
            paragraphs,
        }]
    }

    /// Paragraphs taken out: both parts of one split; what is still there of those joined; each
    /// once. Two that take out every paragraph between them leave one, empty.
    fn remove_paragraphs(&self, ids: &[String]) -> Vec<Op> {
        let mut seen = BTreeSet::new();
        let mut ids: Vec<String> = ids
            .iter()
            .filter(|id| seen.insert(id.as_str()))
            .cloned()
            .collect();
        let mut first_ops = Vec::new();
        let mut last_ops = Vec::new();
        match self.past {
            Op::SplitParagraph { paragraph, id, .. } if ids.contains(paragraph) => {
                ids.push(id.clone());
            }
            Op::JoinParagraphs { .. } => {
                if let Some(Step::Join { first, next, len }) = self.steps.first() {
                    let (has_first, has_next) = (ids.contains(first), ids.contains(next));
                    ids.retain(|id| id != next);
                    match (has_first, has_next, self.base_paragraph(next)) {
                        // The second's text is at the end of the first: it is taken out there.
                        (false, true, Some(second)) => last_ops.push(Op::DeleteText {
                            sheet: self.sheet.to_owned(),
                            paragraph: first.clone(),
                            from: *len,
                            to: len + text::paragraph_length(second),
                        }),
                        // The first is taken out, and the second put back where it was.
                        (true, false, Some(second)) => {
                            let mut second = second.clone();
                            second.label = None;
                            first_ops.push(Op::InsertParagraphs {
                                sheet: self.sheet.to_owned(),
                                container: None,
                                after: self.still_before(first, &ids).map(crate::DocAfter::Id),
                                paragraphs: vec![DocBlock::Paragraph(second)],
                            });
                        }
                        _ => {}
                    }
                }
            }
            Op::RemoveParagraphs {
                paragraphs: gone, ..
            } => {
                let every = self.base.is_some_and(|base| {
                    base.blocks
                        .iter()
                        .all(|p| ids.iter().chain(gone).any(|id| id == p.id()))
                });
                ids.retain(|id| !gone.contains(id));
                if ids.is_empty() {
                    return Vec::new();
                }
                if every && let Some(first) = self.base.and_then(|base| base.blocks.first()) {
                    return vec![Op::SetDoc {
                        sheet: self.sheet.to_owned(),
                        paragraphs: crate::DocBody::Blocks {
                            blocks: vec![DocBlock::Paragraph(Paragraph::new(
                                first.id().to_owned(),
                                styles::NORMAL.to_owned(),
                            ))],
                        },
                    }];
                }
            }
            Op::SetDoc { .. }
            | Op::SetDocPart { .. }
            | Op::RemoveTableRows { .. }
            | Op::RemoveTableColumns { .. }
            | Op::RestoreDocTable { .. } => {
                ids.retain(|id| !self.gone(id));
            }
            _ => {}
        }
        let mut ops = first_ops;
        if !ids.is_empty() {
            ops.push(Op::RemoveParagraphs {
                sheet: self.sheet.to_owned(),
                paragraphs: ids,
            });
        }
        ops.extend(last_ops);
        ops
    }

    /// A document written whole: past another document written whole, the one placed later is
    /// kept; past any other edit, that edit is made in it where its places still are.
    fn set_doc(&self, op: &Op) -> Vec<Op> {
        if matches!(self.past, Op::SetDoc { .. }) {
            return if self.past_first {
                vec![op.clone()]
            } else {
                Vec::new()
            };
        }
        let Some(base) = self.base else {
            return vec![op.clone()];
        };
        let theirs = Mover::new(self.sheet, Some(base), op, !self.past_first);
        let Some(written) = &theirs.after else {
            return vec![op.clone()];
        };
        let mut doc = written.clone();
        for edit in theirs.taken(theirs.moved(self.past)) {
            let _ = doc::edit(&mut doc, edit);
        }
        vec![Op::SetDoc {
            sheet: self.sheet.to_owned(),
            paragraphs: crate::DocBody::Blocks { blocks: doc.blocks },
        }]
    }
}

/// A point past text taken out: those in it go to where it was.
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
        Op::SetDocPart { .. }
        | Op::RestoreDocTable { .. }
        | Op::RestoreDocNote { .. }
        | Op::RemoveTableRows { .. }
        | Op::RemoveTableColumns { .. } => base
            .zip(after)
            .map(|(old, new)| blocks::steps(old, new))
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
            .map(|(old, new)| blocks::steps(old, new))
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

fn comment_range(op: &Op) -> Option<(&str, &crate::DocRange)> {
    match op {
        Op::SetCommentRange { sheet, range, .. }
        | Op::AddComment {
            sheet,
            anchor: crate::CommentAnchor::Text(range),
            ..
        } => Some((sheet, range)),
        _ => None,
    }
}

fn comment_range_mut(op: &mut Op) -> Option<&mut crate::DocRange> {
    match op {
        Op::SetCommentRange { range, .. }
        | Op::AddComment {
            anchor: crate::CommentAnchor::Text(range),
            ..
        } => Some(range),
        _ => None,
    }
}

/// Both existing threads and incoming anchors follow the same steps.
pub(crate) fn move_ranges(before: &Doc, after: &Doc, op: &Op, ranges: &mut [crate::DocRange]) {
    let steps = steps(Some(before), op, Some(after));
    for r in ranges {
        *r = moved_range(before, after, &steps, r);
    }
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
