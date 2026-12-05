//! Offsets in an ordinary edit advance as if deletions and joins had happened. While
//! suggesting, their text and breaks can still be present. Keep the surviving intervals
//! of each ordinary paragraph in the review copy as the edit progresses.
use std::collections::BTreeMap;

use super::{Doc, MarkChanges, ParagraphChanges, Suggestion, text};
use crate::{Change, Error, Op, Workbook};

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
    sheet: &'a str,
    mark: &'a Suggestion,
    doc: Doc,
    spans: BTreeMap<String, Vec<Span>>,
    edits: Vec<Op>,
}

impl Workbook {
    /// Converts a sequence of ordinary edits into suggestions without modifying the workbook.
    ///
    /// # Errors
    ///
    /// A refused ordinary edit, a different target document, or invalid authorship.
    pub fn suggest_edits(
        &self,
        sheet: &str,
        ops: &[Op],
        mark: &Suggestion,
    ) -> Result<Vec<Op>, Error> {
        super::review::check_suggestions([Some(mark), None])?;
        let mut ordinary = self.doc_of(sheet)?.clone();
        let mut state = Suggesting {
            sheet,
            mark,
            spans: BTreeMap::new(),
            doc: ordinary.clone(),
            edits: Vec::new(),
        };
        for op in ops {
            if super::sheet_of(op) != Some(sheet) || matches!(op, Op::SetCommentRange { .. }) {
                return Err(Error::InvalidDoc(
                    "suggestEdits takes edits to one document".into(),
                ));
            }
            let previous = ordinary.clone();
            super::edit(&mut ordinary, op.clone())?;
            state.convert(&previous, op)?;
        }
        Ok(state.edits)
    }
}

impl Suggesting<'_> {
    fn emit(&mut self, op: Op) -> Result<(), Error> {
        super::edit(&mut self.doc, op.clone())?;
        self.edits.push(op);
        Ok(())
    }

    fn take(&mut self, ordinary: &Doc, id: &str) -> Result<Vec<Span>, Error> {
        if let Some(spans) = self.spans.remove(id) {
            return Ok(spans);
        }
        let p = super::paragraph_of(ordinary, id)?;
        Ok(vec![Span {
            paragraph: id.into(),
            from: 0,
            to: text::paragraph_length(p),
        }])
    }

    fn set(&mut self, p: &str, settings: ParagraphChanges) -> Result<(), Error> {
        self.emit(Op::SetParagraph {
            sheet: self.sheet.into(),
            paragraph: p.into(),
            style: None,
            settings: Some(settings),
        })
    }

    fn convert(&mut self, ordinary: &Doc, op: &Op) -> Result<(), Error> {
        match op {
            Op::InsertText {
                paragraph,
                at,
                text,
                marks,
                ..
            } => self.insert(ordinary, paragraph, *at, text, marks.as_ref()),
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
                let spans = self.take(ordinary, paragraph)?;
                let (left, rest) = split(&spans, *from);
                let (middle, right) = split(&rest, to - from);
                let mut kept = left;
                if let Op::FormatText { marks, .. } = op {
                    for s in middle.iter().filter(|s| s.len() > 0) {
                        self.emit(Op::FormatText {
                            sheet: self.sheet.into(),
                            paragraph: s.paragraph.clone(),
                            from: s.from,
                            to: s.to,
                            marks: marks.clone(),
                        })?;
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
                let spans = self.take(ordinary, paragraph)?;
                let (left, mut right) = split(&spans, *at);
                let last = left.last().expect("a split retains its endpoint");
                self.emit(Op::SplitParagraph {
                    sheet: self.sheet.into(),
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
                let next = ordinary.following(paragraph).expect("validated join");
                let mut left = self.take(ordinary, paragraph)?;
                let right = self.take(ordinary, &next.id)?;
                self.join(&left.last().expect("paragraph endpoint").paragraph)?;
                left.extend(right);
                self.spans.insert(paragraph.clone(), left);
                Ok(())
            }
            Op::RemoveParagraphs { paragraphs, .. }
                if paragraphs.iter().all(|id| ordinary.paragraph(id).is_some()) =>
            {
                self.remove_paragraphs(ordinary, paragraphs)
            }
            Op::SetParagraph { .. } => self.emit(op.clone()),
            _ => Err(Error::InvalidDoc(
                "suggestEdits expects text, paragraph breaks, a paragraph deletion or formatting"
                    .into(),
            )),
        }
    }

    fn insert(
        &mut self,
        ordinary: &Doc,
        paragraph: &str,
        at: u32,
        value: &str,
        marks: Option<&super::Marks>,
    ) -> Result<(), Error> {
        let mut spans = self.take(ordinary, paragraph)?;
        let (i, physical) = locate(&spans, at);
        let target = spans[i].paragraph.clone();
        let mut marks = marks.cloned().unwrap_or_else(|| {
            text::marks_at(
                ordinary.paragraph(paragraph).expect("validated insertion"),
                at,
            )
        });
        marks.inserted = Some(Box::new(self.mark.clone()));
        marks.deleted = None;
        self.emit(Op::InsertText {
            sheet: self.sheet.into(),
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

    fn remove_paragraphs(&mut self, ordinary: &Doc, paragraphs: &[String]) -> Result<(), Error> {
        for id in paragraphs {
            let spans = self.take(ordinary, id)?;
            self.delete(&spans, &mut [])?;
            let first = &spans[0].paragraph;
            let last = &spans.last().expect("paragraph endpoint").paragraph;
            let join = if self.doc.following(last).is_some() {
                Some(last.clone())
            } else {
                self.doc
                    .all_paragraphs()
                    .find(|p| self.doc.following(&p.id).is_some_and(|q| q.id == *first))
                    .map(|p| p.id.clone())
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
                    .inserted
                    .as_ref()
                    .is_some_and(|m| m.author == self.mark.author)
                {
                    self.emit(Op::DeleteText {
                        sheet: self.sheet.into(),
                        paragraph: paragraph.clone(),
                        from,
                        to,
                    })?;
                    let shift = |x: u32| x - (x.min(to).saturating_sub(from));
                    for s in kept.iter_mut().filter(|s| s.paragraph == *paragraph) {
                        s.from = shift(s.from);
                        s.to = shift(s.to);
                    }
                } else if run.marks.deleted.is_none() {
                    self.emit(Op::FormatText {
                        sheet: self.sheet.into(),
                        paragraph: paragraph.clone(),
                        from,
                        to,
                        marks: MarkChanges {
                            deleted: Change::Set(Box::new(self.mark.clone())),
                            ..Default::default()
                        },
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
