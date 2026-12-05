//! The resolved view after plain typing, from the view before it, without resolving the whole
//! document again (DOCS-PERF-BOUNDARY-001).
//!
//! `Document::view` derives list labels and numbering values, caption numbers, TOC entries and
//! note labels. None of them depends on the text of a paragraph whose objects stay the same,
//! except the TOC entry that shows that paragraph's text. So when a batch only inserts and
//! deletes text, and leaves every inline object as it was, the new view is the old one with
//! the edited paragraphs' runs replaced. Anything else is left to the full view.
use super::{Doc, DocBlock, DocNote, DocObject, DocTable, Paragraph};
use crate::{Document, Op};

/// Which list of the resolved view an entry belongs to.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ViewPart {
    Blocks,
    Header,
    Footer,
    Notes,
}

/// A top-level entry of the resolved view, as it is after a text edit.
#[derive(Debug, Clone, PartialEq)]
pub enum ViewEntry {
    Block(DocBlock),
    Margin(Paragraph),
    Note(DocNote),
}

impl Doc {
    /// The paragraphs a batch of plain typing and deleting edits, when this resolved view and
    /// the batch qualify for `Document::text_edit_view`; `None` for any other batch.
    pub fn text_edit_targets(&self, ops: &[Op]) -> Option<Vec<String>> {
        // An authored TOC binds rows to headings by their text.
        if self
            .blocks
            .iter()
            .any(|b| matches!(b, DocBlock::Toc(t) if !t.manual_rows.is_empty()))
        {
            return None;
        }
        let mut targets: Vec<String> = Vec::new();
        for op in ops {
            let (Op::InsertText { paragraph, .. } | Op::DeleteText { paragraph, .. }) = op else {
                return None;
            };
            if !targets.contains(paragraph) {
                targets.push(paragraph.clone());
            }
        }
        let listed = |id: &str| {
            self.blocks.iter().any(|b| match b {
                DocBlock::Toc(t) => t.entries.iter().flatten().any(|e| e.paragraph == id),
                _ => false,
            })
        };
        (!targets.is_empty() && !targets.iter().any(|id| listed(id))).then_some(targets)
    }
}

impl Document {
    /// The document's own content, as stored: what `view` resolves.
    #[must_use]
    pub fn doc(&self) -> &Doc {
        &self.doc
    }

    /// The entries of `view`, the resolved view before a batch, that the batch changed, given
    /// the `targets` that `Doc::text_edit_targets` found in it; this document is after the
    /// batch. `None` when the edit might have changed a derived value: the caller then resolves
    /// the whole view.
    pub fn text_edit_view(
        &self,
        view: &Doc,
        targets: &[String],
    ) -> Option<Vec<(ViewPart, usize, ViewEntry)>> {
        let mut entries: Vec<(ViewPart, usize, ViewEntry)> = Vec::new();
        for id in targets {
            let after = self.doc.paragraph(id)?;
            let (part, index) = locate(view, id)?;
            let at = entries
                .iter()
                .position(|(p, i, _)| *p == part && *i == index);
            let at = if let Some(at) = at {
                at
            } else {
                entries.push((part, index, entry(view, part, index)?));
                entries.len() - 1
            };
            let before = entry_paragraph(&mut entries[at].2, id)?;
            if !same_but_text(before, after) {
                return None;
            }
            before.runs.clone_from(&after.runs);
        }
        Some(entries)
    }
}

fn objects(p: &Paragraph) -> impl Iterator<Item = &DocObject> {
    p.runs.iter().filter_map(|r| r.marks.object.as_ref())
}

/// Whether a paragraph changed only in its text: the same objects in the same order, and
/// nothing besides its runs, ignoring what the view derives on it.
fn same_but_text(view: &Paragraph, after: &Paragraph) -> bool {
    // A caption's number or a text box's labels would need deriving again.
    let derived = |p: &Paragraph| {
        p.runs.iter().any(|r| {
            matches!(&r.marks.object, Some(DocObject::Sequence { .. }))
                || matches!(&r.marks.object, Some(DocObject::Shape(s)) if s.story.is_some())
        })
    };
    if derived(view) || derived(after) || !objects(view).eq(objects(after)) {
        return false;
    }
    let mut changed = after.clone();
    changed.runs.clear();
    changed.label.clone_from(&view.label);
    changed.numbering.clone_from(&view.numbering);
    let mut unchanged = view.clone();
    unchanged.runs.clear();
    changed == unchanged
}

fn locate(view: &Doc, id: &str) -> Option<(ViewPart, usize)> {
    if let Some(i) = view.blocks.iter().position(|b| block_has(b, id)) {
        return Some((ViewPart::Blocks, i));
    }
    for (part, list) in [
        (ViewPart::Header, &view.header),
        (ViewPart::Footer, &view.footer),
    ] {
        if let Some(i) = list.iter().position(|p| paragraph_has(p, id)) {
            return Some((part, i));
        }
    }
    let i = view
        .notes
        .iter()
        .position(|n| n.paragraphs.iter().any(|p| paragraph_has(p, id)))?;
    Some((ViewPart::Notes, i))
}

fn entry(view: &Doc, part: ViewPart, index: usize) -> Option<ViewEntry> {
    Some(match part {
        ViewPart::Blocks => ViewEntry::Block(view.blocks.get(index)?.clone()),
        ViewPart::Header => ViewEntry::Margin(view.header.get(index)?.clone()),
        ViewPart::Footer => ViewEntry::Margin(view.footer.get(index)?.clone()),
        ViewPart::Notes => ViewEntry::Note(view.notes.get(index)?.clone()),
    })
}

fn entry_paragraph<'a>(entry: &'a mut ViewEntry, id: &str) -> Option<&'a mut Paragraph> {
    match entry {
        ViewEntry::Block(DocBlock::Paragraph(p)) | ViewEntry::Margin(p) => paragraph_mut(p, id),
        ViewEntry::Block(DocBlock::Table(t)) => table_paragraph_mut(t, id),
        ViewEntry::Block(DocBlock::Toc(_) | DocBlock::Linked(_)) => None,
        ViewEntry::Note(n) => n.paragraphs.iter_mut().find_map(|p| paragraph_mut(p, id)),
    }
}

/// The paragraphs a paragraph holds: those of its text boxes and of its section's margins.
fn nested(p: &Paragraph) -> impl Iterator<Item = &Paragraph> {
    let boxes = p.runs.iter().filter_map(|r| match &r.marks.object {
        Some(DocObject::Shape(s)) => s.story.as_deref(),
        _ => None,
    });
    let margins = p
        .section_end
        .iter()
        .filter_map(|page| page.section.as_deref())
        .flat_map(|s| &s.stories)
        .map(|s| &s.paragraphs);
    boxes.map(|s| &s.paragraphs).chain(margins).flatten()
}

fn paragraph_has(p: &Paragraph, id: &str) -> bool {
    p.id == id || nested(p).any(|q| paragraph_has(q, id))
}

fn table_has(t: &DocTable, id: &str) -> bool {
    t.rows.iter().flat_map(|r| &r.cells).any(|c| {
        c.paragraphs.iter().any(|p| paragraph_has(p, id))
            || c.tables_before.values().flatten().any(|t| table_has(t, id))
    })
}

fn block_has(b: &DocBlock, id: &str) -> bool {
    match b {
        DocBlock::Paragraph(p) => paragraph_has(p, id),
        DocBlock::Table(t) => table_has(t, id),
        DocBlock::Toc(_) | DocBlock::Linked(_) => false,
    }
}

fn paragraph_mut<'a>(p: &'a mut Paragraph, id: &str) -> Option<&'a mut Paragraph> {
    if p.id == id {
        return Some(p);
    }
    let Paragraph {
        runs, section_end, ..
    } = p;
    let boxes = runs.iter_mut().filter_map(|r| match &mut r.marks.object {
        Some(DocObject::Shape(s)) => s.story.as_deref_mut(),
        _ => None,
    });
    let margins = section_end
        .iter_mut()
        .filter_map(|page| page.section.as_deref_mut())
        .flat_map(|s| &mut s.stories)
        .map(|s| &mut s.paragraphs);
    boxes
        .map(|s| &mut s.paragraphs)
        .chain(margins)
        .flatten()
        .find_map(|q| paragraph_mut(q, id))
}

fn table_paragraph_mut<'a>(t: &'a mut DocTable, id: &str) -> Option<&'a mut Paragraph> {
    t.rows.iter_mut().flat_map(|r| &mut r.cells).find_map(|c| {
        if let Some(p) = c.paragraphs.iter_mut().find_map(|p| paragraph_mut(p, id)) {
            return Some(p);
        }
        c.tables_before
            .values_mut()
            .flatten()
            .find_map(|t| table_paragraph_mut(t, id))
    })
}
