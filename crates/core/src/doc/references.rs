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
            DocBlock::Toc(_) | DocBlock::Linked(_) => (),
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
            let range = crate::DocRange {
                from: crate::DocPlace {
                    paragraph: p.id.clone(),
                    at: 0,
                },
                to: crate::DocPlace {
                    paragraph: p.id.clone(),
                    at: super::text::paragraph_length(p),
                },
                deleted: false,
            };
            let text = p.runs.iter().map(|r| r.text.as_str()).collect();
            return Some(crate::ResolvedAnchor { range, text });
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

/// The paragraphs whose note references keep a note body. A reference elsewhere (a text
/// box or a section's margin) keeps none, so taking it out leaves the body.
fn keeping(doc: &Doc) -> impl Iterator<Item = &Paragraph> {
    doc.header
        .iter()
        .chain(body(doc))
        .chain(&doc.footer)
        .chain(doc.notes.iter().flat_map(|n| &n.paragraphs))
}

/// Whether a note reference in this paragraph keeps the note's body.
pub(super) fn keeps_notes(doc: &Doc, paragraph: &str) -> bool {
    matches!(
        doc.index().entries.get(paragraph),
        Some(super::index::IdEntry::Paragraph(super::index::ParaLoc {
            container: super::index::ContainerLoc::Body
                | super::index::ContainerLoc::Header
                | super::index::ContainerLoc::Footer
                | super::index::ContainerLoc::Note(_)
                | super::index::ContainerLoc::TableCell { .. },
            ..
        }))
    )
}

fn references(doc: &Doc) -> impl Iterator<Item = &str> {
    keeping(doc)
        .flat_map(|p| &p.runs)
        .filter_map(|r| match r.marks.object() {
            Some(DocObject::Note { note }) => Some(note.as_str()),
            _ => None,
        })
}

fn number_captions(doc: &mut Doc) {
    let mut counts = BTreeMap::new();
    let mut values = BTreeMap::new();
    for p in body(doc).chain(doc.box_paragraphs()) {
        for (i, run) in p.runs.iter().enumerate() {
            if let Some(DocObject::Sequence { label, .. }) = run.marks.object() {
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
            if let Some(DocObject::Sequence { value, .. }) = p.runs[i].marks.object_mut() {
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
        doc.for_each_list_mut(boxes, |_, ps| {
            for p in ps {
                set(p);
            }
        });
    }
}

pub(super) fn reference_run(p: &Paragraph, at: u32) -> Option<usize> {
    let mut offset = 0;
    p.runs.iter().position(|r| {
        let start = offset;
        offset += super::text::length(&r.text);
        start == at && matches!(r.marks.object(), Some(DocObject::Reference { .. }))
    })
}

fn outline_level(doc: &Doc, p: &Paragraph) -> Option<u8> {
    let mut key = p.style.as_str();
    let mut seen = BTreeSet::new();
    loop {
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
        if !seen.insert(key) {
            return None;
        }
        key = definition?.based_on.as_deref()?;
    }
}

/// Resolve authored TOC destinations once so subsequent edits to heading text retain the links.
#[cfg(feature = "files")]
pub(super) fn bind_contents(doc: &mut Doc) {
    if !doc
        .blocks
        .iter()
        .any(|b| matches!(b,DocBlock::Toc(t) if !t.manual_rows.is_empty()))
    {
        return;
    }
    contents(doc);
    for b in &mut doc.blocks {
        if let DocBlock::Toc(t) = b {
            for (row, bound) in t
                .manual_rows
                .iter_mut()
                .zip(t.entries.take().into_iter().flatten())
            {
                row.paragraph = bound.paragraph;
                row.level = bound.level;
            }
        }
    }
}

#[allow(clippy::too_many_lines)]
fn contents(doc: &mut Doc) {
    let mut tocs = doc
        .blocks
        .iter()
        .filter_map(|b| match b {
            DocBlock::Toc(t) => Some(t),
            _ => None,
        })
        .peekable();
    if tocs.peek().is_none() {
        return;
    }
    let all_candidates = tocs.any(|t| !t.manual_rows.is_empty() || !t.style_levels.is_empty());
    let headings = body(doc)
        .filter_map(|p| {
            let level = outline_level(doc, p);
            if level.is_none() && !all_candidates {
                return None;
            }
            Some((
                doc.styles
                    .get(&p.style)
                    .map_or_else(|| p.style.clone(), |s| s.name.clone()),
                level,
                TocEntry {
                    cached_page: None,
                    paragraph: p.id.clone(),
                    level: 0,
                    text: p.runs.iter().map(|r| r.text.as_str()).collect(),
                },
            ))
        })
        .collect::<Vec<_>>();
    let heading_ids: usual_base::FxHashSet<&str> = headings
        .iter()
        .map(|(_, _, entry)| entry.paragraph.as_str())
        .collect();
    let mut lower_headings: Option<Vec<(usize, u8, String)>> = None;
    let mut exact_lower: Option<usual_base::FxHashMap<String, usize>> = None;
    for block in &mut doc.blocks {
        if let DocBlock::Toc(t) = block {
            if !t.manual_rows.is_empty() {
                let lowered = lower_headings.get_or_insert_with(|| {
                    headings
                        .iter()
                        .enumerate()
                        .filter_map(|(i, (_, level, h))| {
                            let level = (*level)?;
                            (!h.text.is_empty()).then(|| (i, level, h.text.to_lowercase()))
                        })
                        .collect()
                });
                let exact = exact_lower.get_or_insert_with(|| {
                    let mut map = usual_base::FxHashMap::default();
                    map.reserve(lowered.len());
                    for (pos, (_, _, text)) in lowered.iter().enumerate() {
                        map.entry(text.clone()).or_insert(pos);
                    }
                    map
                });
                let mut rows = t.manual_rows.clone();
                for row in &mut rows {
                    if !row.paragraph.is_empty() {
                        if heading_ids.contains(row.paragraph.as_str()) {
                            continue;
                        }
                        row.paragraph.clear();
                    }
                    let name = row.text.to_lowercase();
                    let matched = exact
                        .get(&name)
                        .and_then(|&pos| {
                            let (i, level, _) = &lowered[pos];
                            headings[*i]
                                .2
                                .text
                                .eq_ignore_ascii_case(&row.text)
                                .then_some((*i, *level))
                        })
                        .or_else(|| {
                            lowered.iter().find_map(|(i, level, h_lower)| {
                                let h_text = &headings[*i].2.text;
                                let is_exact = h_text.eq_ignore_ascii_case(&row.text);
                                let is_suffix = !is_exact
                                    && name.len() > h_lower.len()
                                    && name.ends_with(h_lower.as_str())
                                    && name.as_bytes()[name.len() - h_lower.len() - 1] == b' ';
                                (is_exact || is_suffix).then_some((*i, *level))
                            })
                        });
                    if let Some((i, level)) = matched {
                        row.paragraph.clone_from(&headings[i].2.paragraph);
                        row.level = level;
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
                                    outline.filter(|level| {
                                        *level >= t.first_level.unwrap_or(1).min(t.levels)
                                    })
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
    number_captions(doc);
    contents(doc);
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
            if let Some(DocObject::Note { note }) = r.marks.object() {
                ids.push((section, note.clone()));
            }
        }
        if p.props().section_end.is_some() || p.props().section_break_after == Some(true) {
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

pub(super) fn insert(
    doc: &mut Doc,
    p: String,
    at: u32,
    note: DocNote,
    assets: Option<&crate::Assets>,
) -> Result<bool, Error> {
    super::structural(doc, assets, |d| {
        let id = note.id.clone();
        let mut marks = super::text::marks_at(super::paragraph_of(d, &p)?, at);
        d.notes.push(note);
        marks.set_object(Some(DocObject::Note { note: id.clone() }));
        super::edit_inner(
            d,
            Op::InsertText {
                paragraph: p,
                at,
                text: "\u{fffc}".into(),
                marks: Some(marks),
            },
            assets,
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
        .filter_map(|r| match r.marks.object() {
            Some(DocObject::Note { note }) => Some(note.as_str()),
            _ => None,
        });
    references(doc).chain(retained).map(str::to_owned).collect()
}

/// Dropping a note can also remove the last reference to a note inside it.
pub(super) fn prune(doc: &mut Doc, previous: &BTreeSet<String>) {
    let mut pruned = false;
    loop {
        let live = referenced(doc);
        let size = doc.notes.len();
        doc.notes
            .retain(|n| !previous.contains(&n.id) || live.contains(&n.id));
        if size == doc.notes.len() {
            break;
        }
        pruned = true;
    }
    if pruned {
        doc.invalidate_index();
    }
}

pub(super) fn set_note(
    doc: &mut Doc,
    id: &str,
    at: usize,
    note: Option<DocNote>,
    assets: Option<&crate::Assets>,
) -> Result<bool, Error> {
    super::structural(doc, assets, |d| {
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
        note: Some(Box::new(n.clone())),
    }
}

pub(crate) fn check_bookmarks(doc: &Doc, bookmarks: &[crate::Bookmark]) -> Result<(), Error> {
    if bookmarks.is_empty() {
        return Ok(());
    }
    let check_range = super::review::range_checker(doc);
    let old: usual_base::FxHashSet<&str> = doc.bookmarks.iter().map(|b| b.id.as_str()).collect();
    let mut seen_ids = usual_base::FxHashSet::default();
    let mut names = usual_base::FxHashSet::default();
    for b in bookmarks {
        crate::validate::check_id(&b.id)?;
        let collides_existing = !old.contains(b.id.as_str()) && doc.has_id(&b.id);
        if collides_existing
            || !seen_ids.insert(b.id.as_str())
            || b.name.trim().is_empty()
            || !names.insert(b.name.to_lowercase())
        {
            return Err(Error::InvalidDoc(
                "duplicate bookmark ID or invalid bookmark name".into(),
            ));
        }
        check_range(&b.range)?;
    }
    Ok(())
}
