//! Offsets in an ordinary edit advance as if deletions and joins had happened. While
//! suggesting, their text and breaks can still be present. Keep the surviving intervals
//! of each ordinary paragraph in the review copy as the edit progresses.
use std::collections::{BTreeMap, BTreeSet};

use super::{Doc, DocBlock, MarkChanges, ParagraphChanges, Suggestion, text};
use crate::{Change, Document, Error, Op};

#[derive(Clone)]
struct Span {
    paragraph: String,
    from: u32,
    to: u32,
}

impl Span {
    fn len(&self) -> u32 {
        self.to - self.from
    }
}

struct Suggesting<'a> {
    mark: &'a Suggestion,
    doc: Doc,
    spans: BTreeMap<String, Vec<Span>>,
    edits: Vec<Op>,
}

impl Document {
    /// Converts a sequence of ordinary edits into suggestions without modifying the document.
    ///
    /// # Errors
    ///
    /// A refused ordinary edit, a different target document, or invalid authorship.
    pub fn suggest_edits(&self, ops: &[Op], mark: &Suggestion) -> Result<Vec<Op>, Error> {
        super::review::check_suggestions([Some(mark), None])?;
        if ops.is_empty() {
            return Ok(Vec::new());
        }
        // Zero-clone fast path for a single plain InsertText (typing while suggesting).
        if let [
            Op::InsertText {
                paragraph,
                at,
                text,
                marks,
            },
        ] = ops
            && !text.contains('\u{fffc}')
            && marks
                .as_ref()
                .is_none_or(|m| m.object().is_none() && !m.legacy_literal())
        {
            let p = super::paragraph_of(&self.doc, paragraph)?;
            text::check_offset(p, *at)?;
            text::check_text(text)?;
            let mut m = match marks {
                Some(m) => super::checked_marks(m.clone())?,
                None => text::marks_at(p, *at),
            };
            super::page::check_object(text, &m, Some(self.assets()))?;
            m.set_inserted(Some(Box::new(mark.clone())));
            m.set_deleted(None);
            return Ok(vec![Op::InsertText {
                paragraph: paragraph.clone(),
                at: *at,
                text: text.clone(),
                marks: Some(m),
            }]);
        }

        // Clone `ordinary` at most ONCE across the entire batch (instead of once per op).
        // Capture the small pre-op fields `convert` reads from `ordinary`, then validate and
        // advance `ordinary` in place before converting.
        let mut ordinary = self.doc.clone();
        let mut state = Suggesting {
            mark,
            spans: BTreeMap::new(),
            doc: self.doc.clone(),
            edits: Vec::new(),
        };
        for op in ops {
            if matches!(op, Op::SetCommentRange { .. }) {
                return Err(Error::InvalidDoc(
                    "suggestEdits takes edits to one document".into(),
                ));
            }
            let pre = PreOpInfo::capture(&ordinary, op, &state.spans);
            super::edit(&mut ordinary, op.clone(), Some(self.assets()))?;
            state.convert_with_pre(pre, op)?;
        }
        Ok(state.edits)
    }
}

/// Tiny metadata captured from `ordinary` right before advancing it in place.
enum PreOpInfo {
    None,
    Insert {
        para_len: Option<u32>,
        marks_at: Option<super::Marks>,
    },
    SingleLen(Option<u32>),
    Join {
        para_len: Option<u32>,
        next_id: Option<String>,
        next_len: Option<u32>,
    },
    Remove {
        /// For each unique paragraph ID in the removal that was a paragraph in `ordinary`,
        /// its paragraph length (if not already tracked in `spans`).
        para_lens: usual_base::FxHashMap<String, Option<u32>>,
        all_paragraphs: bool,
    },
}

impl PreOpInfo {
    fn capture(ordinary: &Doc, op: &Op, spans: &BTreeMap<String, Vec<Span>>) -> Self {
        let len_if_needed = |id: &str| {
            if spans.contains_key(id) {
                None
            } else {
                ordinary.paragraph(id).map(text::paragraph_length)
            }
        };
        match op {
            Op::InsertText {
                paragraph,
                at,
                marks,
                ..
            } => Self::Insert {
                para_len: len_if_needed(paragraph),
                marks_at: if marks.is_none() {
                    ordinary
                        .paragraph(paragraph)
                        .map(|p| text::marks_at(p, *at))
                } else {
                    None
                },
            },
            Op::DeleteText { paragraph, .. }
            | Op::FormatText { paragraph, .. }
            | Op::SplitParagraph { paragraph, .. } => Self::SingleLen(len_if_needed(paragraph)),
            Op::JoinParagraphs { paragraph } => {
                let next = ordinary.following(paragraph);
                Self::Join {
                    para_len: len_if_needed(paragraph),
                    next_id: next.map(|n| n.id.clone()),
                    next_len: next.and_then(|n| {
                        if spans.contains_key(&n.id) {
                            None
                        } else {
                            Some(text::paragraph_length(n))
                        }
                    }),
                }
            }
            Op::RemoveParagraphs { paragraphs } => {
                let mut para_lens = usual_base::FxHashMap::default();
                let mut all_paragraphs = true;
                for id in paragraphs {
                    if let Some(p) = ordinary.paragraph(id) {
                        para_lens.entry(id.clone()).or_insert_with(|| {
                            (!spans.contains_key(id)).then(|| text::paragraph_length(p))
                        });
                    } else {
                        all_paragraphs = false;
                    }
                }
                Self::Remove {
                    para_lens,
                    all_paragraphs,
                }
            }
            _ => Self::None,
        }
    }
}

impl Suggesting<'_> {
    fn emit(&mut self, op: Op) -> Result<(), Error> {
        super::edit(&mut self.doc, op.clone(), None)?;
        self.edits.push(op);
        Ok(())
    }

    fn take_with_len(&mut self, id: &str, len: Option<u32>) -> Result<Vec<Span>, Error> {
        if let Some(spans) = self.spans.remove(id) {
            return Ok(spans);
        }
        let to = len.ok_or_else(|| Error::UnknownParagraph(id.to_owned()))?;
        Ok(vec![Span {
            paragraph: id.into(),
            from: 0,
            to,
        }])
    }

    fn set(&mut self, p: &str, settings: ParagraphChanges) -> Result<(), Error> {
        self.emit(Op::SetParagraph {
            paragraph: p.into(),
            style: None,
            settings: Some(Box::new(settings)),
        })
    }

    #[allow(clippy::too_many_lines)] // One arm for each operation.
    fn convert_with_pre(&mut self, pre: PreOpInfo, op: &Op) -> Result<(), Error> {
        match op {
            Op::InsertText {
                paragraph,
                at,
                text,
                marks,
                ..
            } => {
                let PreOpInfo::Insert { para_len, marks_at } = pre else {
                    unreachable!()
                };
                self.insert(paragraph, para_len, *at, text, marks.as_ref(), marks_at)
            }
            Op::DeleteText {
                paragraph,
                from,
                to,
                ..
            }
            | Op::FormatText {
                paragraph,
                from,
                to,
                ..
            } => {
                let PreOpInfo::SingleLen(para_len) = pre else {
                    unreachable!()
                };
                let spans = self.take_with_len(paragraph, para_len)?;
                let (left, rest) = split(&spans, *from);
                let (middle, right) = split(&rest, to - from);
                let mut kept = left;
                if let Op::FormatText { marks, .. } = op {
                    for s in middle.iter().filter(|s| s.len() > 0) {
                        self.format(s, marks)?;
                    }
                    self.spans.insert(paragraph.clone(), spans);
                } else {
                    kept.extend(right);
                    self.delete(&middle, &mut kept)?;
                    self.spans.insert(paragraph.clone(), kept);
                }
                Ok(())
            }
            Op::SplitParagraph {
                paragraph, at, id, ..
            } => {
                let PreOpInfo::SingleLen(para_len) = pre else {
                    unreachable!()
                };
                let spans = self.take_with_len(paragraph, para_len)?;
                let (left, mut right) = split(&spans, *at);
                let last = left.last().expect("a split retains its endpoint");
                self.emit(Op::SplitParagraph {
                    paragraph: last.paragraph.clone(),
                    at: last.to,
                    id: id.clone(),
                })?;
                for s in &mut right {
                    if s.paragraph == last.paragraph {
                        s.paragraph.clone_from(id);
                        s.from -= last.to;
                        s.to -= last.to;
                    }
                }
                self.spans.insert(paragraph.clone(), left);
                self.spans.insert(id.clone(), right);
                self.set(
                    id,
                    ParagraphChanges {
                        inserted: Change::Set(Box::new(self.mark.clone())),
                        ..Default::default()
                    },
                )
            }
            Op::JoinParagraphs { paragraph, .. } => {
                let PreOpInfo::Join {
                    para_len,
                    next_id,
                    next_len,
                } = pre
                else {
                    unreachable!()
                };
                let next_id = next_id.expect("validated join");
                let mut left = self.take_with_len(paragraph, para_len)?;
                let right = self.take_with_len(&next_id, next_len)?;
                self.join(&left.last().expect("paragraph endpoint").paragraph)?;
                left.extend(right);
                self.spans.insert(paragraph.clone(), left);
                Ok(())
            }
            Op::RemoveParagraphs { paragraphs, .. } => {
                let PreOpInfo::Remove {
                    para_lens,
                    all_paragraphs,
                } = pre
                else {
                    unreachable!()
                };
                self.remove(&para_lens, all_paragraphs, paragraphs)
            }
            Op::SetParagraph {
                paragraph,
                style,
                settings,
            } => {
                let p = super::paragraph_of(&self.doc, paragraph)?;
                let mut changes = settings.as_deref().cloned().unwrap_or_default();
                changes.track(p, style.as_ref(), self.mark);
                self.emit(Op::SetParagraph {
                    paragraph: paragraph.clone(),
                    style: style.clone(),
                    settings: Some(Box::new(changes)),
                })
            }
            Op::SetDocPage { settings } if !settings.section.is_keep() => self.section(op.clone()),
            _ => self.structure(None, op),
        }
    }

    fn section(&mut self, op: Op) -> Result<(), Error> {
        let before = self.doc.page.section.clone();
        self.emit(op)?;
        let after = self.doc.page.section.clone();
        let anchor = self.doc.all_paragraphs().next().map(|p| {
            (
                p.id.clone(),
                p.props().formatted.clone().unwrap_or_default(),
            )
        });
        if before != after
            && let Some((id, mut history)) = anchor
        {
            history.push(super::FormatRevision {
                mark: self.mark.clone(),
                before: super::FormatProperty::FinalSection(before),
                after: super::FormatProperty::FinalSection(after),
            });
            self.set(
                &id,
                ParagraphChanges {
                    formatted: Change::Set(history),
                    ..Default::default()
                },
            )?;
        }
        Ok(())
    }

    fn format(&mut self, s: &Span, marks: &MarkChanges) -> Result<(), Error> {
        let p = super::paragraph_of(&self.doc, &s.paragraph)?;
        for (from, run) in text::pieces(p, s.from, s.to).expect("mapped span") {
            let mut changes = marks.clone();
            changes.track(&run.marks, self.mark);
            self.emit(Op::FormatText {
                paragraph: s.paragraph.clone(),
                from,
                to: from + text::length(&run.text),
                marks: Box::new(changes),
            })?;
        }
        Ok(())
    }

    fn structure(
        &mut self,
        para_lens: Option<&usual_base::FxHashMap<String, Option<u32>>>,
        op: &Op,
    ) -> Result<(), Error> {
        match op {
            Op::InsertTable { after, table } => {
                let mut table = table.clone();
                super::table_review::inserted(&mut table, self.mark, &[]);
                self.emit(Op::InsertTable {
                    after: after.clone(),
                    table,
                })
            }
            Op::InsertParagraphs {
                after,
                container,
                paragraphs,
            } => {
                let mut paragraphs = paragraphs.clone();
                let empty: Vec<_> = paragraphs
                    .iter()
                    .filter_map(DocBlock::paragraph)
                    .filter(|p| p.runs.is_empty())
                    .map(|p| p.id.clone())
                    .collect();
                for b in &mut paragraphs {
                    if let DocBlock::Paragraph(p) = b
                        && p.style == "Caption"
                    {
                        let mark = Some(Box::new(self.mark.clone()));
                        p.props_mut().inserted.clone_from(&mark);
                        for run in &mut p.runs {
                            run.marks.set_inserted(mark.clone());
                        }
                    }
                    if let DocBlock::Table(table) = b {
                        super::table_review::inserted(table, self.mark, &empty);
                    }
                }
                self.emit(Op::InsertParagraphs {
                    after: after.clone(),
                    container: container.clone(),
                    paragraphs,
                })
            }
            Op::RemoveParagraphs { paragraphs } => {
                for id in paragraphs {
                    if let Some(before) = self.doc.table(id) {
                        let mut next = before.clone();
                        super::table_review::changed(
                            before,
                            &mut next,
                            self.mark,
                            "Deleted table",
                            true,
                        );
                        self.emit(Op::RestoreDocTable {
                            table: Box::new(next),
                        })?;
                    } else if let Some(lens) = para_lens
                        && lens.contains_key(id)
                    {
                        self.remove_paragraphs(lens, std::slice::from_ref(id))?;
                    } else {
                        self.emit(Op::RemoveParagraphs {
                            paragraphs: vec![id.clone()],
                        })?;
                    }
                }
                Ok(())
            }
            Op::InsertTableRows { .. }
            | Op::RemoveTableRows { .. }
            | Op::InsertTableColumns { .. }
            | Op::RemoveTableColumns { .. }
            | Op::MergeTableCells { .. }
            | Op::SplitTableCell { .. }
            | Op::RestoreDocTable { .. } => {
                let before = super::table::table_of(&self.doc, op)
                    .expect("validated table edit")
                    .clone();
                let mut proposed = self.doc.clone();
                super::table::edit(&mut proposed, op.clone(), None)?;
                let mut next = proposed
                    .table(&before.id)
                    .ok_or_else(|| Error::InvalidDoc("missing edited table".into()))?
                    .clone();
                let description = match op {
                    Op::InsertTableRows { .. } => "Inserted row",
                    Op::RemoveTableRows { .. } => "Deleted row",
                    Op::InsertTableColumns { .. } => "Inserted column",
                    Op::RemoveTableColumns { .. } => "Deleted column",
                    Op::MergeTableCells { .. } => "Merged cells",
                    Op::RestoreDocTable { .. } => "Changed table",
                    _ => "Split cell",
                };
                next.revision.clone_from(&before.revision);
                super::table_review::changed(&before, &mut next, self.mark, description, false);
                self.emit(Op::RestoreDocTable {
                    table: Box::new(next),
                })
            }
            _ => self.emit(op.clone()),
        }
    }

    fn insert(
        &mut self,
        paragraph: &str,
        para_len: Option<u32>,
        at: u32,
        value: &str,
        marks: Option<&super::Marks>,
        default_marks: Option<super::Marks>,
    ) -> Result<(), Error> {
        let mut spans = self.take_with_len(paragraph, para_len)?;
        let (i, physical) = locate(&spans, at);
        let target = spans[i].paragraph.clone();
        let mut marks = marks
            .cloned()
            .unwrap_or_else(|| default_marks.expect("validated insertion"));
        marks.set_inserted(Some(Box::new(self.mark.clone())));
        marks.set_deleted(None);
        self.emit(Op::InsertText {
            paragraph: target.clone(),
            at: physical,
            text: value.to_owned(),
            marks: Some(marks),
        })?;
        let len = text::length(value);
        spans[i].to += len;
        for s in &mut spans[i + 1..] {
            if s.paragraph == target {
                s.from += len;
                s.to += len;
            }
        }
        self.spans.insert(paragraph.into(), spans);
        Ok(())
    }

    /// An ordinary removal takes each paragraph once, however often it is named.
    fn remove(
        &mut self,
        para_lens: &usual_base::FxHashMap<String, Option<u32>>,
        all_paragraphs: bool,
        paragraphs: &[String],
    ) -> Result<(), Error> {
        let mut named = BTreeSet::new();
        let paragraphs: Vec<String> = paragraphs
            .iter()
            .filter(|id| named.insert(id.as_str()))
            .cloned()
            .collect();
        if all_paragraphs {
            self.remove_paragraphs(para_lens, &paragraphs)
        } else {
            self.structure(Some(para_lens), &Op::RemoveParagraphs { paragraphs })
        }
    }

    fn remove_paragraphs(
        &mut self,
        para_lens: &usual_base::FxHashMap<String, Option<u32>>,
        paragraphs: &[String],
    ) -> Result<(), Error> {
        for id in paragraphs {
            let len = para_lens.get(id).copied().flatten();
            let spans = self.take_with_len(id, len)?;
            self.delete(&spans, &mut [])?;
            let first = &spans[0].paragraph;
            let last = &spans.last().expect("paragraph endpoint").paragraph;
            let join = if self.doc.following(last).is_some() {
                Some(last.clone())
            } else {
                self.doc.preceding(first).map(|p| p.id.clone())
            };
            if let Some(join) = join {
                self.join(&join)?;
            }
        }
        Ok(())
    }

    fn join(&mut self, id: &str) -> Result<(), Error> {
        self.set(
            id,
            ParagraphChanges {
                joined: Change::Set(Box::new(self.mark.clone())),
                ..Default::default()
            },
        )
    }

    fn delete(&mut self, pieces: &[Span], kept: &mut [Span]) -> Result<(), Error> {
        for piece in pieces.iter().rev().filter(|p| p.len() > 0) {
            let paragraph = &piece.paragraph;
            let p = super::paragraph_of(&self.doc, paragraph)?;
            for (from, run) in text::pieces(p, piece.from, piece.to)
                .expect("mapped span")
                .into_iter()
                .rev()
            {
                let to = from + text::length(&run.text);
                if run
                    .marks
                    .inserted()
                    .is_some_and(|m| m.author == self.mark.author)
                {
                    self.emit(Op::DeleteText {
                        paragraph: paragraph.clone(),
                        from,
                        to,
                    })?;
                    let shift = |x: u32| x - (x.min(to).saturating_sub(from));
                    for s in kept.iter_mut().filter(|s| s.paragraph == *paragraph) {
                        s.from = shift(s.from);
                        s.to = shift(s.to);
                    }
                } else if run.marks.deleted().is_none() {
                    self.emit(Op::FormatText {
                        paragraph: paragraph.clone(),
                        from,
                        to,
                        marks: Box::new(MarkChanges {
                            deleted: Change::Set(Box::new(self.mark.clone())),
                            ..Default::default()
                        }),
                    })?;
                }
            }
        }
        Ok(())
    }
}

fn locate(spans: &[Span], mut at: u32) -> (usize, u32) {
    for (i, s) in spans.iter().enumerate() {
        if at <= s.len() {
            return (i, s.from + at);
        }
        at -= s.len();
    }
    unreachable!("offset checked on the ordinary paragraph")
}

fn split(spans: &[Span], at: u32) -> (Vec<Span>, Vec<Span>) {
    let (i, x) = locate(spans, at);
    let mut left = spans[..=i].to_vec();
    left[i].to = x;
    let mut right = spans[i..].to_vec();
    right[0].from = x;
    (left, right)
}
