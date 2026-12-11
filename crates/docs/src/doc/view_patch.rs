//! The resolved view after plain typing, from the view before it, without resolving the whole
//! document again (DOCS-PERF-BOUNDARY-001).
//!
//! `Document::view` derives list labels and numbering values, caption numbers, TOC entries and
//! note labels. None of them depends on the text of a paragraph whose objects stay the same,
//! except the TOC entry that shows that paragraph's text. So when a batch only inserts and
//! deletes text, and leaves every inline object as it was, the new view is the old one with
//! the edited paragraphs' runs replaced. Anything else is left to the full view.
use super::{Doc, DocBlock, DocCell, DocNote, DocObject, DocTable, Paragraph, ParagraphChanges};
use crate::{Document, Op};

/// Which list of the resolved view an entry belongs to.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ViewPart {
    Blocks,
    Header,
    Footer,
    Notes,
}

/// A top-level entry of the resolved view, as it is after a local edit.
#[derive(Debug, Clone, PartialEq)]
pub enum ViewEntry {
    Block(DocBlock),
    Margin(Paragraph),
    Note(DocNote),
}

/// What a batch touches when it can be patched incrementally into an existing resolved view
/// without re-resolving the whole document.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct ViewPatchPlan {
    text_paragraphs: Vec<String>,
    setting_paragraphs: Vec<String>,
    tables: Vec<String>,
    cells: Vec<String>,
}

fn non_structural_paragraph_settings(settings: Option<&ParagraphChanges>) -> bool {
    let Some(s) = settings else {
        return true;
    };
    s.list.is_keep()
        && s.numbering.is_keep()
        && s.suppress_style_list.is_keep()
        && s.section_end.is_keep()
        && s.section_break_after.is_keep()
        && s.inserted.is_keep()
        && s.joined.is_keep()
        && s.formatted.is_keep()
}

fn push_unique(list: &mut Vec<String>, id: &str) {
    if !list.iter().any(|existing| existing == id) {
        list.push(id.to_owned());
    }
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
            let (Op::InsertText { paragraph, .. }
            | Op::DeleteText { paragraph, .. }
            | Op::FormatText { paragraph, .. }) = op
            else {
                return None;
            };
            push_unique(&mut targets, paragraph);
        }
        let listed = |id: &str| {
            self.blocks.iter().any(|b| match b {
                DocBlock::Toc(t) => t.entries.iter().flatten().any(|e| e.paragraph == id),
                _ => false,
            })
        };
        (!targets.is_empty() && !targets.iter().any(|id| listed(id))).then_some(targets)
    }

    /// Classifies a batch for incremental patching in [`Document::patch_view`], covering plain
    /// text/character formatting, non-structural paragraph formatting, local table/cell visual
    /// formatting, comment ops, bookmark ops, and non-section page settings.
    /// Returns `None` for any batch that may affect derived labels, TOC entries, captions,
    /// notes, or document structure.
    pub fn view_patch_plan(&self, ops: &[Op]) -> Option<ViewPatchPlan> {
        if ops.is_empty() {
            return Some(ViewPatchPlan::default());
        }
        let mut plan = ViewPatchPlan::default();
        for op in ops {
            match op {
                Op::InsertText { paragraph, .. }
                | Op::DeleteText { paragraph, .. }
                | Op::FormatText { paragraph, .. } => {
                    push_unique(&mut plan.text_paragraphs, paragraph);
                }
                Op::SetParagraph {
                    paragraph,
                    style: None,
                    settings,
                } if non_structural_paragraph_settings(settings.as_deref()) => {
                    push_unique(&mut plan.setting_paragraphs, paragraph);
                }
                Op::SetTable { table, .. } => {
                    push_unique(&mut plan.tables, table);
                }
                Op::SetTableCell { cell, .. } => {
                    push_unique(&mut plan.cells, cell);
                }
                Op::AddComment { .. }
                | Op::ReplyComment { .. }
                | Op::EditComment { .. }
                | Op::DeleteComment { .. }
                | Op::ResolveThread { .. }
                | Op::RestoreThread { .. }
                | Op::RestoreComments { .. }
                | Op::SetCommentRange { .. }
                | Op::AddBookmark { .. }
                | Op::RemoveBookmark { .. }
                | Op::RenameBookmark { .. }
                | Op::SetBookmarkRange { .. }
                | Op::SetBookmarks { .. } => {}
                Op::SetDocPage { settings } | Op::RestoreDocPage { settings }
                    if settings.section.is_keep() => {}
                _ => return None,
            }
        }
        if !plan.text_paragraphs.is_empty() {
            if self
                .blocks
                .iter()
                .any(|b| matches!(b, DocBlock::Toc(t) if !t.manual_rows.is_empty()))
            {
                return None;
            }
            let listed = |id: &str| {
                self.blocks.iter().any(|b| match b {
                    DocBlock::Toc(t) => t.entries.iter().flatten().any(|e| e.paragraph == id),
                    _ => false,
                })
            };
            if plan.text_paragraphs.iter().any(|id| listed(id)) {
                return None;
            }
        }
        Some(plan)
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
            let at = ensure_entry(&mut entries, view, part, index)?;
            let before = entry_paragraph(&mut entries[at].2, id)?;
            if !same_but_text(before, after) {
                return None;
            }
            before.runs.clone_from(&after.runs);
        }
        Some(entries)
    }

    /// Computes only the changed top-level entries of `view` for a batch classified by
    /// [`Doc::view_patch_plan`], avoiding a full `Document::view()` recomputation.
    pub fn patch_view(
        &self,
        view: &Doc,
        plan: &ViewPatchPlan,
    ) -> Option<Vec<(ViewPart, usize, ViewEntry)>> {
        let mut entries: Vec<(ViewPart, usize, ViewEntry)> = Vec::new();
        for id in &plan.text_paragraphs {
            let after = self.doc.paragraph(id)?;
            let (part, index) = locate(view, id)?;
            let at = ensure_entry(&mut entries, view, part, index)?;
            let before = entry_paragraph(&mut entries[at].2, id)?;
            // If the same batch also edited this paragraph's visual settings, allow those to differ.
            if plan.setting_paragraphs.iter().any(|s| s == id) {
                if !same_objects_without_derived(before, after) {
                    return None;
                }
                before.runs.clone_from(&after.runs);
            } else {
                if !same_but_text(before, after) {
                    return None;
                }
                before.runs.clone_from(&after.runs);
            }
        }
        for id in &plan.setting_paragraphs {
            let after = self.doc.paragraph(id)?;
            let (part, index) = locate(view, id)?;
            let at = ensure_entry(&mut entries, view, part, index)?;
            let before = entry_paragraph(&mut entries[at].2, id)?;
            // Preserve resolved view fields (`label`, `numbering` values, resolved `section_end`).
            let derived_label = before.props().label.clone();
            let derived_numbering = before.props().numbering.clone();
            let derived_section_end = before.props().section_end.clone();
            if before.style != after.style
                || before.props().list != after.props().list
                || before.props().suppress_style_list != after.props().suppress_style_list
                || before.props().section_break_after != after.props().section_break_after
                || before.props().inserted != after.props().inserted
                || before.props().joined != after.props().joined
                || before.props().formatted != after.props().formatted
            {
                return None;
            }
            before.props.clone_from(&after.props);
            if derived_label.is_some()
                || derived_numbering.is_some()
                || derived_section_end.is_some()
            {
                let pr = before.props_mut();
                pr.label = derived_label;
                pr.numbering = derived_numbering;
                pr.section_end = derived_section_end;
                before.compact_props();
            }
        }
        for table_id in &plan.tables {
            let after = self.doc.table(table_id)?;
            let super::index::IdEntry::Table(tloc) = view.index().entries.get(table_id.as_str())?
            else {
                return None;
            };
            let at = ensure_entry(&mut entries, view, ViewPart::Blocks, tloc.block_idx)?;
            let ViewEntry::Block(DocBlock::Table(root)) = &mut entries[at].2 else {
                return None;
            };
            let target = root.find_mut(table_id)?;
            target.columns.clone_from(&after.columns);
            target.style.clone_from(&after.style);
            target.word_style.clone_from(&after.word_style);
            target.align = after.align;
            target.indent = after.indent;
            target.revision.clone_from(&after.revision);
        }
        for cell_id in &plan.cells {
            let after = self.doc.cell(cell_id)?;
            let super::index::IdEntry::Container(super::index::ContainerLoc::TableCell {
                table,
                row_idx,
                cell_idx,
            }) = view.index().entries.get(cell_id.as_str())?
            else {
                return None;
            };
            let at = ensure_entry(&mut entries, view, ViewPart::Blocks, table.block_idx)?;
            let ViewEntry::Block(DocBlock::Table(root)) = &mut entries[at].2 else {
                return None;
            };
            let target = resolve_cell_mut(root, table, *row_idx, *cell_idx)?;
            target.shading.clone_from(&after.shading);
            target.borders.clone_from(&after.borders);
            target.v_align = after.v_align;
        }
        Some(entries)
    }
}

fn ensure_entry(
    entries: &mut Vec<(ViewPart, usize, ViewEntry)>,
    view: &Doc,
    part: ViewPart,
    index: usize,
) -> Option<usize> {
    if let Some(at) = entries
        .iter()
        .position(|(p, i, _)| *p == part && *i == index)
    {
        return Some(at);
    }
    entries.push((part, index, entry(view, part, index)?));
    Some(entries.len() - 1)
}

fn resolve_cell_mut<'a>(
    root: &'a mut DocTable,
    table: &super::index::TableLoc,
    row_idx: usize,
    cell_idx: usize,
) -> Option<&'a mut DocCell> {
    let mut cur = root;
    if let Some(steps) = table.nested.as_deref() {
        for &(r, c, p_idx, n_idx) in steps {
            let cell = cur.rows.get_mut(r)?.cells.get_mut(c)?;
            let pid = cell.paragraphs.get(p_idx)?.id.clone();
            cur = cell.tables_before.get_mut(&pid)?.get_mut(n_idx)?;
        }
    }
    cur.rows.get_mut(row_idx)?.cells.get_mut(cell_idx)
}

fn objects(p: &Paragraph) -> impl Iterator<Item = &DocObject> {
    p.runs.iter().filter_map(|r| r.marks.object())
}

fn same_objects_without_derived(view: &Paragraph, after: &Paragraph) -> bool {
    let derived = |p: &Paragraph| {
        p.runs.iter().any(|r| {
            matches!(r.marks.object(), Some(DocObject::Sequence { .. }))
                || matches!(r.marks.object(), Some(DocObject::Shape(s)) if s.story.is_some())
        })
    };
    !derived(view) && !derived(after) && objects(view).eq(objects(after))
}

/// Whether a paragraph changed only in its text: the same objects in the same order, and
/// nothing besides its runs, ignoring what the view derives on it.
fn same_but_text(view: &Paragraph, after: &Paragraph) -> bool {
    same_objects_without_derived(view, after) && view.same_non_runs(after)
}

fn locate(view: &Doc, id: &str) -> Option<(ViewPart, usize)> {
    view.view_part_of(id)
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

fn paragraph_mut<'a>(p: &'a mut Paragraph, id: &str) -> Option<&'a mut Paragraph> {
    if p.id == id {
        return Some(p);
    }
    let Paragraph { runs, props, .. } = p;
    let boxes = runs.iter_mut().filter_map(|r| match r.marks.object_mut() {
        Some(DocObject::Shape(s)) => s.story.as_deref_mut(),
        _ => None,
    });
    let margins = props
        .as_deref_mut()
        .into_iter()
        .filter_map(|pr| pr.section_end.as_deref_mut())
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
