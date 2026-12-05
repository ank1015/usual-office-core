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

fn outline_level(doc: &Doc, p: &Paragraph) -> Option<u8> {
    let mut key = p.style.as_str();
    let mut seen = BTreeSet::new();
    while seen.insert(key) {
        let definition = doc.styles.get(key);
        if let Some(level) = definition.and_then(|s| s.outline_level) {
            return (level < 9).then(|| level + 1);
        }
        if let Some(level) = key
            .strip_prefix("Heading ")
            .and_then(|s| s.parse::<u8>().ok())
        {
            return Some(level);
        }
        key = definition?.based_on.as_deref()?;
    }
    None
}

fn contents(doc: &mut Doc) {
    let has_toc = doc.blocks.iter().any(|b| matches!(b, DocBlock::Toc(_)));
    if !has_toc {
        return;
    }
    let headings = body(doc)
        .map(|p| {
            (
                doc.styles
                    .get(&p.style)
                    .map_or_else(|| p.style.clone(), |s| s.name.clone()),
                outline_level(doc, p),
                TocEntry {
                    cached_page: None,
                    paragraph: p.id.clone(),
                    level: 0,
                    text: p.runs.iter().map(|r| r.text.as_str()).collect(),
                },
            )
        })
        .collect::<Vec<_>>();
    for block in &mut doc.blocks {
        if let DocBlock::Toc(t) = block {
            if !t.manual_rows.is_empty() {
                let mut rows = t.manual_rows.clone();
                for row in &mut rows {
                    let name = row.text.to_lowercase();
                    if let Some((_, Some(level), entry)) = headings.iter().find(|(_, level, h)| {
                        level.is_some()
                            && !h.text.is_empty()
                            && (h.text.eq_ignore_ascii_case(&row.text)
                                || name.ends_with(&format!(" {}", h.text.to_lowercase())))
                    }) {
                        row.paragraph.clone_from(&entry.paragraph);
                        row.level = *level;
                    }
                }
                t.entries = Some(rows);
                continue;
            }
            t.entries = Some(
                headings
                    .iter()
                    .filter_map(|(name, outline, entry)| {
                        let level = t
                            .style_levels
                            .iter()
                            .find(|(s, _)| s.eq_ignore_ascii_case(name))
                            .map(|(_, n)| *n)
                            .or_else(|| {
                                if t.mapped_only == Some(true) {
                                    None
                                } else {
                                    *outline
                                }
                            })?;
                        (level <= t.levels).then(|| TocEntry {
                            level,
                            ..entry.clone()
                        })
                    })
                    .collect(),
            );
        }
    }
}

pub(super) fn labels(doc: &mut Doc) {
    contents(doc);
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
    references(doc).map(str::to_owned).collect()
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
