//! Derived outlines and note numbers. Neither is stored in the file.
use super::{Doc, DocBlock, DocNote, DocObject, NoteKind, Paragraph, TocEntry};
use crate::{Error, Op};
use std::collections::{BTreeMap, BTreeSet};

pub(super) fn body(doc: &Doc) -> impl DoubleEndedIterator<Item = &Paragraph> {
    let mut paragraphs = Vec::new();
    for block in &doc.blocks {
        match block {
            DocBlock::Table(t) => t.reading_order(&mut paragraphs),
            DocBlock::Paragraph(p) => paragraphs.push(p),
            DocBlock::Toc(_) => (),
        }
    }
    paragraphs.into_iter()
}

impl crate::Document {
    /// Resolves a file-local anchor against this document's current contents.
    /// Paragraph boundaries contribute a newline and inline objects occupy U+FFFC.
    #[must_use]
    pub fn resolve_anchor(&self, id: &str) -> Option<crate::ResolvedAnchor> {
        let doc = &self.doc;
        let range = if let Some(b) = doc.bookmarks.iter().find(|b| b.id == id) {
            b.range.clone()
        } else {
            let p = doc.paragraph(id)?;
            crate::DocRange {
                from: crate::DocPlace {
                    paragraph: p.id.clone(),
                    at: 0,
                },
                to: crate::DocPlace {
                    paragraph: p.id.clone(),
                    at: super::text::paragraph_length(p),
                },
                deleted: false,
            }
        };
        let mut text = String::new();
        for p in doc
            .all_paragraphs()
            .skip_while(|p| p.id != range.from.paragraph)
        {
            if p.id != range.from.paragraph {
                text.push('\n');
            }
            let from = if p.id == range.from.paragraph {
                range.from.at
            } else {
                0
            };
            let to = if p.id == range.to.paragraph {
                range.to.at
            } else {
                super::text::paragraph_length(p)
            };
            let content: String = p.runs.iter().map(|r| r.text.as_str()).collect();
            text.push_str(
                &content
                    [super::text::byte_at(&content, from)?..super::text::byte_at(&content, to)?],
            );
            if p.id == range.to.paragraph {
                return Some(crate::ResolvedAnchor { range, text });
            }
        }
        None
    }
}

fn references(doc: &Doc) -> impl Iterator<Item = &str> {
    doc.header
        .iter()
        .chain(body(doc))
        .chain(&doc.footer)
        .chain(doc.notes.iter().flat_map(|n| &n.paragraphs))
        .flat_map(|p| &p.runs)
        .filter_map(|r| match &r.marks.object {
            Some(DocObject::Note { note }) => Some(note.as_str()),
            _ => None,
        })
}

fn number_captions(doc: &mut Doc) {
    let mut counts = BTreeMap::new();
    let mut values = BTreeMap::new();
    for p in body(doc).chain(doc.box_paragraphs()) {
        for (i, run) in p.runs.iter().enumerate() {
            if let Some(DocObject::Sequence { label, .. }) = &run.marks.object {
                let count = counts.entry(*label).or_insert(0u64);
                *count += 1;
                values
                    .entry(p.id.clone())
                    .or_insert_with(Vec::new)
                    .push((i, count.to_string()));
            }
        }
    }
    if values.is_empty() {
        return;
    }
    let mut set = |p: &mut Paragraph| {
        for (i, number) in values.remove(&p.id).into_iter().flatten() {
            if let Some(DocObject::Sequence { value, .. }) = &mut p.runs[i].marks.object {
                *value = number;
            }
        }
    };
    for b in &mut doc.blocks {
        if let DocBlock::Paragraph(p) = b {
            set(p);
        }
    }
    for boxes in [false, true] {
        for (_, ps) in doc.lists_mut(boxes) {
            for p in ps {
                set(p);
            }
        }
    }
}

pub(super) fn reference_run(p: &Paragraph, at: u32) -> Option<usize> {
    let mut offset = 0;
    p.runs.iter().position(|r| {
        let start = offset;
        offset += super::text::length(&r.text);
        start == at && matches!(r.marks.object, Some(DocObject::Reference { .. }))
    })
}

pub(super) fn labels(doc: &mut Doc) {
    number_captions(doc);
    let headings = body(doc)
        .filter_map(|p| {
            let level = p.style.strip_prefix("Heading ")?.parse().ok()?;
            Some(TocEntry {
                paragraph: p.id.clone(),
                level,
                text: p.runs.iter().map(|r| r.text.as_str()).collect(),
            })
        })
        .collect::<Vec<_>>();
    for block in &mut doc.blocks {
        if let DocBlock::Toc(t) = block {
            t.entries = Some(
                headings
                    .iter()
                    .filter(|h| h.level <= t.levels)
                    .cloned()
                    .collect(),
            );
        }
    }
    let mut section = 0;
    let mut ids = Vec::new();
    for p in doc
        .header
        .iter()
        .chain(body(doc))
        .chain(&doc.footer)
        .chain(doc.notes.iter().flat_map(|n| &n.paragraphs))
    {
        for r in &p.runs {
            if let Some(DocObject::Note { note }) = &r.marks.object {
                ids.push((section, note.clone()));
            }
        }
        if p.section_end.is_some() || p.section_break_after == Some(true) {
            section += 1;
        }
    }
    let mut lookup: BTreeMap<_, _> = doc.notes.iter_mut().map(|n| (n.id.clone(), n)).collect();
    let mut counters = BTreeMap::new();
    for (section, id) in ids {
        if let Some(n) = lookup.remove(&id) {
            let foot = n.kind == NoteKind::Foot;
            let options = if foot {
                doc.footnote_options
            } else {
                doc.endnote_options
            };
            let group = if options.is_some_and(|o| o.restart == crate::NoteRestart::EachSect) {
                section
            } else {
                0
            };
            let value = counters
                .entry((foot, group))
                .or_insert_with(|| u64::from(options.map_or(1, |o| o.start)));
            let format = options.map_or(
                if foot {
                    crate::NoteFormat::Decimal
                } else {
                    crate::NoteFormat::LowerRoman
                },
                |o| o.format,
            );
            n.label = Some(match format {
                crate::NoteFormat::LowerRoman if *value <= 3999 => super::label::roman(*value),
                crate::NoteFormat::LowerLetter if *value <= 3999 => super::label::letters(*value),
                crate::NoteFormat::Symbol if *value <= 3999 => ["*", "†", "‡", "§", "‖", "¶"]
                    [((*value - 1) % 6) as usize]
                    .repeat(((*value - 1) / 6 + 1) as usize),
                _ => value.to_string(),
            });
            *value += 1;
        }
    }
}

pub(super) fn insert(doc: &mut Doc, p: String, at: u32, note: DocNote) -> Result<bool, Error> {
    super::structural(doc, |d| {
        let id = note.id.clone();
        let mut marks = super::text::marks_at(super::paragraph_of(d, &p)?, at);
        d.notes.push(note);
        marks.object = Some(DocObject::Note { note: id.clone() });
        super::edit_inner(
            d,
            Op::InsertText {
                paragraph: p,
                at,
                text: "\u{fffc}".into(),
                marks: Some(marks),
            },
        )?;
        // Insert before the next referenced note so concurrent additions have a stable order.
        let next = references(d)
            .skip_while(|n| *n != id)
            .skip(1)
            .find(|n| *n != id)
            .map(str::to_owned);
        if let Some(index) = next.and_then(|id| d.notes.iter().position(|n| n.id == id)) {
            let note = d.notes.pop().expect("new note");
            d.notes.insert(index, note);
        }
        Ok(())
    })
}

pub(super) fn referenced(doc: &Doc) -> BTreeSet<String> {
    let retained = doc
        .blocks
        .iter()
        .filter_map(|b| match b {
            DocBlock::Table(t) => t.revision.as_ref()?.original.as_ref(),
            _ => None,
        })
        .flat_map(|t| &t.rows)
        .flat_map(|r| &r.cells)
        .flat_map(|c| &c.paragraphs)
        .flat_map(|p| &p.runs)
        .filter_map(|r| match &r.marks.object {
            Some(DocObject::Note { note }) => Some(note.as_str()),
            _ => None,
        });
    references(doc).chain(retained).map(str::to_owned).collect()
}

/// Dropping a note can also remove the last reference to a note inside it.
pub(super) fn prune(doc: &mut Doc, previous: &BTreeSet<String>) {
    loop {
        let live = referenced(doc);
        let size = doc.notes.len();
        doc.notes
            .retain(|n| !previous.contains(&n.id) || live.contains(&n.id));
        if size == doc.notes.len() {
            break;
        }
    }
}

pub(super) fn set_note(
    doc: &mut Doc,
    id: &str,
    at: usize,
    note: Option<DocNote>,
) -> Result<bool, Error> {
    super::structural(doc, |d| {
        d.notes.retain(|n| n.id != id);
        if let Some(note) = note {
            if note.id != id || at > d.notes.len() {
                return Err(Error::InvalidDoc(
                    "invalid note restoration position or ID".into(),
                ));
            }
            d.notes.insert(at, note);
        }
        Ok(())
    })
}

pub(super) fn restore(at: usize, n: &DocNote) -> Op {
    Op::RestoreDocNote {
        id: n.id.clone(),
        at,
        note: Some(n.clone()),
    }
}

pub(crate) fn check_bookmarks(doc: &Doc, bookmarks: &[crate::Bookmark]) -> Result<(), Error> {
    let old: BTreeSet<_> = doc.bookmarks.iter().map(|b| b.id.as_str()).collect();
    let mut ids: BTreeSet<_> = doc
        .ids()
        .into_iter()
        .filter(|id| !old.contains(id))
        .collect();
    let mut names = BTreeSet::new();
    for b in bookmarks {
        crate::validate::check_id(&b.id)?;
        if !ids.insert(&b.id) || b.name.trim().is_empty() || !names.insert(b.name.to_lowercase()) {
            return Err(Error::InvalidDoc(
                "duplicate bookmark ID or invalid bookmark name".into(),
            ));
        }
        super::review::check_range(doc, &b.range)?;
    }
    Ok(())
}
