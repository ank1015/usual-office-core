//! Maintained O(1) ID and paragraph-location index on [`Doc`].
//!
//! Built lazily on first lookup via `OnceLock<Box<DocIndex>>`, ignored by `Serialize`/`Deserialize`,
//! `PartialEq`, `Debug`, and `Clone` (cloning a `Doc` starts with an empty cell). Structural
//! mutations invalidate the cell via `Doc::invalidate_index()`, while in-place text/formatting
//! edits that do not change IDs or text-box run indices keep the index valid.

use usual_base::FxHashMap;

#[cfg(feature = "views")]
use super::ViewPart;
use super::{Doc, DocBlock, DocCell, DocObject, DocTable, Paragraph};

/// Nested table traversal path: `(row_idx, cell_idx, para_idx, nested_table_idx)` per level.
pub(crate) type NestedTableSteps = Vec<(usize, usize, usize, usize)>;

/// Path to a [`DocTable`] within `Doc::blocks`.
///
/// Top-level tables have `nested: None` (zero heap allocation). Nested tables store the
/// `(row_idx, cell_idx, para_idx, nested_table_idx)` chain from the root body table.
#[derive(Debug, Clone)]
pub(crate) struct TableLoc {
    pub(crate) block_idx: usize,
    pub(crate) nested: Option<Box<NestedTableSteps>>,
}

impl TableLoc {
    #[inline]
    pub(crate) fn top(block_idx: usize) -> Self {
        Self {
            block_idx,
            nested: None,
        }
    }

    pub(crate) fn child(
        &self,
        row_idx: usize,
        cell_idx: usize,
        para_idx: usize,
        nested_idx: usize,
    ) -> Self {
        let mut steps = self
            .nested
            .as_deref()
            .cloned()
            .unwrap_or_else(|| Vec::with_capacity(1));
        steps.push((row_idx, cell_idx, para_idx, nested_idx));
        Self {
            block_idx: self.block_idx,
            nested: Some(Box::new(steps)),
        }
    }

    pub(crate) fn get<'a>(&self, doc: &'a Doc) -> Option<&'a DocTable> {
        let DocBlock::Table(root) = doc.blocks.get(self.block_idx)? else {
            return None;
        };
        let Some(steps) = self.nested.as_deref() else {
            return Some(root);
        };
        resolve_nested_ref(root, steps)
    }

    pub(crate) fn get_mut<'a>(&self, doc: &'a mut Doc) -> Option<&'a mut DocTable> {
        let DocBlock::Table(root) = doc.blocks.get_mut(self.block_idx)? else {
            return None;
        };
        let Some(steps) = self.nested.as_deref() else {
            return Some(root);
        };
        resolve_nested_mut(root, steps)
    }
}

fn resolve_nested_ref<'a>(
    mut cur: &'a DocTable,
    steps: &[(usize, usize, usize, usize)],
) -> Option<&'a DocTable> {
    for &(r, c, p_idx, n_idx) in steps {
        let cell = cur.rows.get(r)?.cells.get(c)?;
        let p = cell.paragraphs.get(p_idx)?;
        cur = cell.tables_before.get(&p.id)?.get(n_idx)?;
    }
    Some(cur)
}

fn resolve_nested_mut<'a>(
    mut cur: &'a mut DocTable,
    steps: &[(usize, usize, usize, usize)],
) -> Option<&'a mut DocTable> {
    for &(r, c, p_idx, n_idx) in steps {
        let cell = cur.rows.get_mut(r)?.cells.get_mut(c)?;
        let pid = cell.paragraphs.get(p_idx)?.id.clone();
        cur = cell.tables_before.get_mut(&pid)?.get_mut(n_idx)?;
    }
    Some(cur)
}

/// Which paragraph list container holds a paragraph (or is itself addressed by key).
#[derive(Debug, Clone)]
pub(crate) enum ContainerLoc {
    Body,
    Header,
    Footer,
    Note(usize),
    TableCell {
        table: TableLoc,
        row_idx: usize,
        cell_idx: usize,
    },
    PageSectionStory(usize),
    BlockSectionStory {
        block_idx: usize,
        story_idx: usize,
    },
    TextBox {
        host: Box<ParaLoc>,
        run_idx: usize,
    },
}

/// Direct O(1) location of a [`Paragraph`] inside a [`Doc`].
#[derive(Debug, Clone)]
pub(crate) struct ParaLoc {
    pub(crate) container: ContainerLoc,
    /// Index in `doc.blocks` (for `Body`) or in the container's `Vec<Paragraph>`.
    pub(crate) index: usize,
    /// Reading-order ordinal matching `Doc::all_paragraphs()`.
    pub(crate) reading_order: usize,
}

impl ParaLoc {
    /// Body block index in `doc.blocks` that contains this paragraph, or `None` if it lives
    /// in a header, footer, note, or page-level section story.
    pub(crate) fn body_block_idx(&self) -> Option<usize> {
        match &self.container {
            ContainerLoc::Body => Some(self.index),
            ContainerLoc::TableCell { table, .. } => Some(table.block_idx),
            ContainerLoc::BlockSectionStory { block_idx, .. } => Some(*block_idx),
            ContainerLoc::TextBox { host, .. } => host.body_block_idx(),
            ContainerLoc::Header
            | ContainerLoc::Footer
            | ContainerLoc::Note(_)
            | ContainerLoc::PageSectionStory(_) => None,
        }
    }
}

/// What one globally-unique ID in a [`Doc`] refers to.
#[derive(Debug, Clone)]
pub(crate) enum IdEntry {
    Paragraph(ParaLoc),
    Table(TableLoc),
    Container(ContainerLoc),
    Row,
    Toc(usize),
    Linked(usize),
    Bookmark,
}

#[derive(Debug, Default)]
pub(crate) struct DocIndex {
    pub(crate) entries: FxHashMap<String, IdEntry>,
    pub(crate) paragraph_count: usize,
}

impl DocIndex {
    #[allow(clippy::too_many_lines)] // Single-pass index build matching `all_paragraphs()` reading order.
    pub(crate) fn build(doc: &Doc) -> Self {
        // Estimate capacity to avoid rehashing on large documents.
        let est = doc.blocks.len() + doc.header.len() + doc.footer.len() + doc.bookmarks.len() + 8;
        let mut entries = FxHashMap::default();
        entries.reserve(est);
        let mut idx = Self {
            entries,
            paragraph_count: 0,
        };

        // 1. Body blocks in reading order (`references::body`).
        for (block_idx, block) in doc.blocks.iter().enumerate() {
            match block {
                DocBlock::Paragraph(p) => {
                    let ro = idx.paragraph_count;
                    idx.paragraph_count += 1;
                    idx.entries.insert(
                        p.id.clone(),
                        IdEntry::Paragraph(ParaLoc {
                            container: ContainerLoc::Body,
                            index: block_idx,
                            reading_order: ro,
                        }),
                    );
                }
                DocBlock::Table(t) => {
                    idx.index_table(t, &TableLoc::top(block_idx));
                }
                DocBlock::Toc(t) => {
                    idx.entries.insert(t.id.clone(), IdEntry::Toc(block_idx));
                }
                DocBlock::Linked(l) => {
                    idx.entries.insert(l.id.clone(), IdEntry::Linked(block_idx));
                }
            }
        }

        // 2. Section stories (body `section_end` in block order, then `doc.page.section`).
        for (block_idx, block) in doc.blocks.iter().enumerate() {
            if let DocBlock::Paragraph(p) = block
                && let Some(sec) = p
                    .props()
                    .section_end
                    .as_deref()
                    .and_then(|pg| pg.section.as_deref())
            {
                for (story_idx, story) in sec.stories.iter().enumerate() {
                    let container = ContainerLoc::BlockSectionStory {
                        block_idx,
                        story_idx,
                    };
                    idx.entries
                        .insert(story.id.clone(), IdEntry::Container(container.clone()));
                    for (p_idx, sp) in story.paragraphs.iter().enumerate() {
                        let ro = idx.paragraph_count;
                        idx.paragraph_count += 1;
                        idx.entries.insert(
                            sp.id.clone(),
                            IdEntry::Paragraph(ParaLoc {
                                container: container.clone(),
                                index: p_idx,
                                reading_order: ro,
                            }),
                        );
                    }
                }
            }
        }
        if let Some(sec) = doc.page.section.as_deref() {
            for (story_idx, story) in sec.stories.iter().enumerate() {
                let container = ContainerLoc::PageSectionStory(story_idx);
                idx.entries
                    .insert(story.id.clone(), IdEntry::Container(container.clone()));
                for (p_idx, sp) in story.paragraphs.iter().enumerate() {
                    let ro = idx.paragraph_count;
                    idx.paragraph_count += 1;
                    idx.entries.insert(
                        sp.id.clone(),
                        IdEntry::Paragraph(ParaLoc {
                            container: container.clone(),
                            index: p_idx,
                            reading_order: ro,
                        }),
                    );
                }
            }
        }

        // 3. Text box stories in `Doc::box_paragraphs()` order:
        //    body paragraphs, then outer_lists (header, footer, notes, tables, block sections, page section).
        for (block_idx, block) in doc.blocks.iter().enumerate() {
            if let DocBlock::Paragraph(p) = block {
                idx.index_boxes_in(p, || ParaLoc {
                    container: ContainerLoc::Body,
                    index: block_idx,
                    reading_order: 0,
                });
            }
        }
        for (p_idx, p) in doc.header.iter().enumerate() {
            idx.index_boxes_in(p, || ParaLoc {
                container: ContainerLoc::Header,
                index: p_idx,
                reading_order: 0,
            });
        }
        for (p_idx, p) in doc.footer.iter().enumerate() {
            idx.index_boxes_in(p, || ParaLoc {
                container: ContainerLoc::Footer,
                index: p_idx,
                reading_order: 0,
            });
        }
        for (note_idx, note) in doc.notes.iter().enumerate() {
            for (p_idx, p) in note.paragraphs.iter().enumerate() {
                idx.index_boxes_in(p, || ParaLoc {
                    container: ContainerLoc::Note(note_idx),
                    index: p_idx,
                    reading_order: 0,
                });
            }
        }
        for (block_idx, block) in doc.blocks.iter().enumerate() {
            match block {
                DocBlock::Table(t) => {
                    idx.index_table_boxes(t, TableLoc::top(block_idx));
                }
                DocBlock::Paragraph(p) => {
                    if let Some(sec) = p
                        .props()
                        .section_end
                        .as_deref()
                        .and_then(|pg| pg.section.as_deref())
                    {
                        for (story_idx, story) in sec.stories.iter().enumerate() {
                            for (p_idx, sp) in story.paragraphs.iter().enumerate() {
                                idx.index_boxes_in(sp, || ParaLoc {
                                    container: ContainerLoc::BlockSectionStory {
                                        block_idx,
                                        story_idx,
                                    },
                                    index: p_idx,
                                    reading_order: 0,
                                });
                            }
                        }
                    }
                }
                DocBlock::Toc(_) | DocBlock::Linked(_) => {}
            }
        }
        if let Some(sec) = doc.page.section.as_deref() {
            for (story_idx, story) in sec.stories.iter().enumerate() {
                for (p_idx, sp) in story.paragraphs.iter().enumerate() {
                    idx.index_boxes_in(sp, || ParaLoc {
                        container: ContainerLoc::PageSectionStory(story_idx),
                        index: p_idx,
                        reading_order: 0,
                    });
                }
            }
        }

        // 4. Header, footer, notes paragraphs (matching `all_paragraphs()`).
        for (p_idx, p) in doc.header.iter().enumerate() {
            let ro = idx.paragraph_count;
            idx.paragraph_count += 1;
            idx.entries.insert(
                p.id.clone(),
                IdEntry::Paragraph(ParaLoc {
                    container: ContainerLoc::Header,
                    index: p_idx,
                    reading_order: ro,
                }),
            );
        }
        for (p_idx, p) in doc.footer.iter().enumerate() {
            let ro = idx.paragraph_count;
            idx.paragraph_count += 1;
            idx.entries.insert(
                p.id.clone(),
                IdEntry::Paragraph(ParaLoc {
                    container: ContainerLoc::Footer,
                    index: p_idx,
                    reading_order: ro,
                }),
            );
        }
        for (note_idx, note) in doc.notes.iter().enumerate() {
            let container = ContainerLoc::Note(note_idx);
            idx.entries
                .insert(note.id.clone(), IdEntry::Container(container.clone()));
            for (p_idx, p) in note.paragraphs.iter().enumerate() {
                let ro = idx.paragraph_count;
                idx.paragraph_count += 1;
                idx.entries.insert(
                    p.id.clone(),
                    IdEntry::Paragraph(ParaLoc {
                        container: container.clone(),
                        index: p_idx,
                        reading_order: ro,
                    }),
                );
            }
        }

        // 5. Bookmarks.
        for bm in &doc.bookmarks {
            idx.entries.insert(bm.id.clone(), IdEntry::Bookmark);
        }

        idx
    }

    fn index_table(&mut self, table: &DocTable, loc: &TableLoc) {
        self.entries
            .insert(table.id.clone(), IdEntry::Table(loc.clone()));
        for (row_idx, row) in table.rows.iter().enumerate() {
            self.entries.insert(row.id.clone(), IdEntry::Row);
            for (cell_idx, cell) in row.cells.iter().enumerate() {
                let container = ContainerLoc::TableCell {
                    table: loc.clone(),
                    row_idx,
                    cell_idx,
                };
                self.entries
                    .insert(cell.id.clone(), IdEntry::Container(container.clone()));
                for (para_idx, p) in cell.paragraphs.iter().enumerate() {
                    if !cell.tables_before.is_empty()
                        && let Some(nested) = cell.tables_before.get(&p.id)
                    {
                        for (nested_idx, nt) in nested.iter().enumerate() {
                            self.index_table(
                                nt,
                                &loc.child(row_idx, cell_idx, para_idx, nested_idx),
                            );
                        }
                    }
                    let ro = self.paragraph_count;
                    self.paragraph_count += 1;
                    self.entries.insert(
                        p.id.clone(),
                        IdEntry::Paragraph(ParaLoc {
                            container: container.clone(),
                            index: para_idx,
                            reading_order: ro,
                        }),
                    );
                }
            }
        }
    }

    fn index_table_boxes(&mut self, root: &DocTable, root_loc: TableLoc) {
        // Match `DocTable::descendants()` stack traversal order.
        let mut stack = vec![(root, root_loc)];
        while let Some((table, loc)) = stack.pop() {
            for (row_idx, row) in table.rows.iter().enumerate() {
                for (cell_idx, cell) in row.cells.iter().enumerate() {
                    for (para_idx, p) in cell.paragraphs.iter().enumerate() {
                        self.index_boxes_in(p, || ParaLoc {
                            container: ContainerLoc::TableCell {
                                table: loc.clone(),
                                row_idx,
                                cell_idx,
                            },
                            index: para_idx,
                            reading_order: 0,
                        });
                    }
                    if !cell.tables_before.is_empty() {
                        for (key, nested) in &cell.tables_before {
                            if let Some(para_idx) =
                                cell.paragraphs.iter().position(|p| p.id == *key)
                            {
                                for (nested_idx, nt) in nested.iter().enumerate() {
                                    stack.push((
                                        nt,
                                        loc.child(row_idx, cell_idx, para_idx, nested_idx),
                                    ));
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    #[inline]
    fn index_boxes_in(&mut self, p: &Paragraph, host_loc: impl Fn() -> ParaLoc) {
        // Fast path: skip paragraphs whose runs carry no boxed extras.
        let mut host: Option<Box<ParaLoc>> = None;
        for (run_idx, r) in p.runs.iter().enumerate() {
            if !r.marks.has_extras() {
                continue;
            }
            if let Some(DocObject::Shape(shape)) = r.marks.object()
                && let Some(story) = shape.story.as_deref()
            {
                let h = host.get_or_insert_with(|| Box::new(host_loc()));
                let container = ContainerLoc::TextBox {
                    host: h.clone(),
                    run_idx,
                };
                self.entries
                    .insert(story.id.clone(), IdEntry::Container(container.clone()));
                for (p_idx, bp) in story.paragraphs.iter().enumerate() {
                    let ro = self.paragraph_count;
                    self.paragraph_count += 1;
                    self.entries.insert(
                        bp.id.clone(),
                        IdEntry::Paragraph(ParaLoc {
                            container: container.clone(),
                            index: p_idx,
                            reading_order: ro,
                        }),
                    );
                }
            }
        }
    }
}

impl ContainerLoc {
    pub(crate) fn paragraphs<'a>(&self, doc: &'a Doc) -> Option<&'a [Paragraph]> {
        match self {
            Self::Body => None,
            Self::Header => Some(&doc.header),
            Self::Footer => Some(&doc.footer),
            Self::Note(i) => Some(&doc.notes.get(*i)?.paragraphs),
            Self::TableCell {
                table,
                row_idx,
                cell_idx,
            } => Some(
                &table
                    .get(doc)?
                    .rows
                    .get(*row_idx)?
                    .cells
                    .get(*cell_idx)?
                    .paragraphs,
            ),
            Self::PageSectionStory(s) => {
                Some(&doc.page.section.as_deref()?.stories.get(*s)?.paragraphs)
            }
            Self::BlockSectionStory {
                block_idx,
                story_idx,
            } => Some(
                &doc.blocks
                    .get(*block_idx)?
                    .paragraph()?
                    .props()
                    .section_end
                    .as_deref()?
                    .section
                    .as_deref()?
                    .stories
                    .get(*story_idx)?
                    .paragraphs,
            ),
            Self::TextBox { host, run_idx } => {
                let p = host.get(doc)?;
                let Some(DocObject::Shape(shape)) = p.runs.get(*run_idx)?.marks.object() else {
                    return None;
                };
                Some(&shape.story.as_deref()?.paragraphs)
            }
        }
    }

    pub(crate) fn paragraphs_mut<'a>(&self, doc: &'a mut Doc) -> Option<&'a mut Vec<Paragraph>> {
        match self {
            Self::Body => None,
            Self::Header => Some(&mut doc.header),
            Self::Footer => Some(&mut doc.footer),
            Self::Note(i) => Some(&mut doc.notes.get_mut(*i)?.paragraphs),
            Self::TableCell {
                table,
                row_idx,
                cell_idx,
            } => Some(
                &mut table
                    .get_mut(doc)?
                    .rows
                    .get_mut(*row_idx)?
                    .cells
                    .get_mut(*cell_idx)?
                    .paragraphs,
            ),
            Self::PageSectionStory(s) => Some(
                &mut doc
                    .page
                    .section
                    .as_deref_mut()?
                    .stories
                    .get_mut(*s)?
                    .paragraphs,
            ),
            Self::BlockSectionStory {
                block_idx,
                story_idx,
            } => {
                let DocBlock::Paragraph(p) = doc.blocks.get_mut(*block_idx)? else {
                    return None;
                };
                Some(
                    &mut p
                        .props
                        .as_deref_mut()?
                        .section_end
                        .as_deref_mut()?
                        .section
                        .as_deref_mut()?
                        .stories
                        .get_mut(*story_idx)?
                        .paragraphs,
                )
            }
            Self::TextBox { host, run_idx } => {
                let p = host.get_mut(doc)?;
                let Some(DocObject::Shape(shape)) = p.runs.get_mut(*run_idx)?.marks.object_mut()
                else {
                    return None;
                };
                Some(&mut shape.story.as_deref_mut()?.paragraphs)
            }
        }
    }

    pub(crate) fn key<'a>(&self, doc: &'a Doc) -> Option<&'a str> {
        match self {
            Self::Body => None,
            Self::Header => Some("header"),
            Self::Footer => Some("footer"),
            Self::Note(i) => Some(doc.notes.get(*i)?.id.as_str()),
            Self::TableCell {
                table,
                row_idx,
                cell_idx,
            } => Some(
                table
                    .get(doc)?
                    .rows
                    .get(*row_idx)?
                    .cells
                    .get(*cell_idx)?
                    .id
                    .as_str(),
            ),
            Self::PageSectionStory(s) => {
                Some(doc.page.section.as_deref()?.stories.get(*s)?.id.as_str())
            }
            Self::BlockSectionStory {
                block_idx,
                story_idx,
            } => Some(
                doc.blocks
                    .get(*block_idx)?
                    .paragraph()?
                    .props()
                    .section_end
                    .as_deref()?
                    .section
                    .as_deref()?
                    .stories
                    .get(*story_idx)?
                    .id
                    .as_str(),
            ),
            Self::TextBox { host, run_idx } => {
                let p = host.get(doc)?;
                let Some(DocObject::Shape(shape)) = p.runs.get(*run_idx)?.marks.object() else {
                    return None;
                };
                Some(shape.story.as_deref()?.id.as_str())
            }
        }
    }

    pub(crate) fn cell<'a>(&self, doc: &'a Doc) -> Option<&'a DocCell> {
        let Self::TableCell {
            table,
            row_idx,
            cell_idx,
        } = self
        else {
            return None;
        };
        table.get(doc)?.rows.get(*row_idx)?.cells.get(*cell_idx)
    }

    pub(crate) fn cell_mut<'a>(&self, doc: &'a mut Doc) -> Option<&'a mut DocCell> {
        let Self::TableCell {
            table,
            row_idx,
            cell_idx,
        } = self
        else {
            return None;
        };
        table
            .get_mut(doc)?
            .rows
            .get_mut(*row_idx)?
            .cells
            .get_mut(*cell_idx)
    }

    #[cfg(feature = "views")]
    pub(crate) fn view_part(&self) -> Option<(ViewPart, usize)> {
        match self {
            Self::Note(i) => Some((ViewPart::Notes, *i)),
            Self::TableCell { table, .. } => Some((ViewPart::Blocks, table.block_idx)),
            Self::BlockSectionStory { block_idx, .. } => Some((ViewPart::Blocks, *block_idx)),
            Self::TextBox { host, .. } => host.view_part(),
            Self::Body | Self::Header | Self::Footer | Self::PageSectionStory(_) => None,
        }
    }
}

impl ParaLoc {
    pub(crate) fn get<'a>(&self, doc: &'a Doc) -> Option<&'a Paragraph> {
        match &self.container {
            ContainerLoc::Body => doc.blocks.get(self.index)?.paragraph(),
            other => other.paragraphs(doc)?.get(self.index),
        }
    }

    pub(crate) fn get_mut<'a>(&self, doc: &'a mut Doc) -> Option<&'a mut Paragraph> {
        match &self.container {
            ContainerLoc::Body => match doc.blocks.get_mut(self.index)? {
                DocBlock::Paragraph(p) => Some(p),
                _ => None,
            },
            other => other.paragraphs_mut(doc)?.get_mut(self.index),
        }
    }

    #[cfg(feature = "views")]
    pub(crate) fn view_part(&self) -> Option<(ViewPart, usize)> {
        match &self.container {
            ContainerLoc::Body => Some((ViewPart::Blocks, self.index)),
            ContainerLoc::Header => Some((ViewPart::Header, self.index)),
            ContainerLoc::Footer => Some((ViewPart::Footer, self.index)),
            other => other.view_part(),
        }
    }
}
