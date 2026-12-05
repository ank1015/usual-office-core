//! Derived outlines and note numbers. Neither is stored in the file.
use super::{Doc, DocBlock, DocNote, DocObject, NoteKind, Paragraph, TocEntry};
use crate::{Error, Op};
use std::collections::{BTreeMap, BTreeSet};

pub(super) fn body(doc: &Doc) -> impl DoubleEndedIterator<Item = &Paragraph> {
    doc.blocks.iter().flat_map(|block| {
        block.paragraph().into_iter().chain(
            match block {
                DocBlock::Table(t) => t.rows.as_slice(),
                _ => &[],
            }
            .iter()
            .flat_map(|r| &r.cells)
            .flat_map(|c| &c.paragraphs),
        )
    })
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

pub(super) fn labels(doc: &mut Doc) {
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
    let ids = references(doc).map(str::to_owned).collect::<Vec<_>>();
    let mut lookup = doc
        .notes
        .iter_mut()
        .map(|n| (n.id.clone(), n))
        .collect::<BTreeMap<_, _>>();
    let (mut foot, mut end) = (0u64, 0u64);
    for id in ids {
        if let Some(n) = lookup.remove(&id) {
            n.label = Some(match n.kind {
                NoteKind::Foot => {
                    foot += 1;
                    foot.to_string()
                }
                NoteKind::End => {
                    end += 1;
                    super::label::roman(end)
                }
            });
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
