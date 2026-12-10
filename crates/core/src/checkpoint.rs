//! Versioned chunked binary checkpointing for [`Document`].
//!
//! Layout:
//! - **Manifest** (`kind::DOC_MANIFEST`): page settings, named styles, style defaults,
//!   footnote/endnote options, deduplicated `ListNumbering` table, bookmarks, header/footer
//!   paragraphs, notes, comments, and total block-group chunk count.
//! - **Block-group chunks** (`d:g:{idx}`, `kind::DOC_BLOCK_GROUP`): 64 consecutive body
//!   [`DocBlock`]s per chunk (`Paragraph`, `Table`, `Toc`, `Linked`) with paragraph
//!   `ListNumbering` payloads deduplicated via indices into the manifest table.
//!   Tracks dirty block groups on localized edits so typing in 1 paragraph dirties ONLY 1 chunk!

use std::collections::{BTreeMap, BTreeSet};
use std::sync::{Arc, OnceLock};

use serde::{Deserialize, Serialize};
use usual_base::bin::{BinReader, BinWriter, kind};
use usual_base::{
    Assets, CheckpointDelta, ChunkedCheckpoint, Error as BaseError, Result as BaseResult,
};

use crate::{
    Bookmark, CommentThread, Doc, DocBlock, DocNote, DocObject, DocPage, DocTable, Document, Error,
    ListNumbering, NamedStyle, NoteOptions, Op, Paragraph,
};

/// Number of consecutive body blocks grouped into one checkpoint chunk.
pub(crate) const GROUP_SIZE: usize = 64;

fn group_key(idx: usize) -> String {
    format!("d:g:{idx}")
}

impl Document {
    #[inline]
    pub(crate) fn mark_body_block_dirty(&mut self, block_idx: usize) {
        if let Some(dirty) = &mut self.dirty_groups {
            dirty.insert(block_idx / GROUP_SIZE);
        }
    }

    #[inline]
    pub(crate) fn mark_all_groups_dirty(&mut self) {
        self.dirty_groups = None;
    }

    /// Wraps `edit_doc` with dirty-group tracking for incremental checkpoints.
    pub(crate) fn edit_doc_tracked(&mut self, op: Op) -> Result<bool, Error> {
        let localized = match &op {
            Op::InsertText { paragraph, .. }
            | Op::DeleteText { paragraph, .. }
            | Op::FormatText { paragraph, .. }
            | Op::SetParagraph { paragraph, .. } => Some(
                self.doc
                    .paragraph_loc(paragraph)
                    .and_then(|l| l.body_block_idx()),
            ),
            Op::SetDocPage { .. }
            | Op::RestoreDocPage { .. }
            | Op::SetNoteOptions { .. }
            | Op::AddBookmark { .. }
            | Op::RemoveBookmark { .. }
            | Op::RenameBookmark { .. }
            | Op::SetBookmarkRange { .. }
            | Op::SetBookmarks { .. } => Some(None),
            _ => None,
        };
        let before_len = self.doc.blocks.len();
        let changed = self.edit_doc(op)?;
        if changed {
            if self.doc.blocks.len() == before_len {
                match localized {
                    Some(Some(block_idx)) => self.mark_body_block_dirty(block_idx),
                    Some(None) => {} // manifest-only or header/footer/note edit
                    None => self.mark_all_groups_dirty(),
                }
            } else {
                self.mark_all_groups_dirty();
            }
        }
        Ok(changed)
    }
}

impl ChunkedCheckpoint for Document {
    fn checkpoint_full(&self) -> CheckpointDelta {
        let mut table: Vec<Arc<ListNumbering>> = Vec::new();
        let group_count = self.doc.blocks.len().div_ceil(GROUP_SIZE);
        let mut dirty = Vec::with_capacity(group_count);
        for g in 0..group_count {
            let start = g * GROUP_SIZE;
            let end = (start + GROUP_SIZE).min(self.doc.blocks.len());
            let bytes = encode_block_group(&self.doc.blocks[start..end], &mut table);
            dirty.push((group_key(g), bytes));
        }
        let manifest = encode_manifest(self, &table, group_count);
        CheckpointDelta {
            manifest,
            dirty,
            deleted: Vec::new(),
        }
    }

    fn checkpoint_dirty(&mut self) -> CheckpointDelta {
        let group_count = self.doc.blocks.len().div_ceil(GROUP_SIZE);
        let dirty_indices: Vec<usize> = match self.dirty_groups.take() {
            None => (0..group_count).collect(),
            Some(set) => set.into_iter().filter(|&g| g < group_count).collect(),
        };

        let mut dirty = Vec::with_capacity(dirty_indices.len());
        for g in dirty_indices {
            let start = g * GROUP_SIZE;
            let end = (start + GROUP_SIZE).min(self.doc.blocks.len());
            let bytes = encode_block_group(
                &self.doc.blocks[start..end],
                &mut self.checkpoint_numberings,
            );
            dirty.push((group_key(g), bytes));
        }

        let deleted: Vec<String> = if group_count < self.saved_group_count {
            (group_count..self.saved_group_count)
                .map(group_key)
                .collect()
        } else {
            Vec::new()
        };

        let manifest = encode_manifest(self, &self.checkpoint_numberings, group_count);
        self.dirty_groups = Some(BTreeSet::new());
        self.saved_group_count = group_count;

        CheckpointDelta {
            manifest,
            dirty,
            deleted,
        }
    }

    fn from_checkpoint<'a>(
        manifest: &[u8],
        chunks: &(dyn Fn(&str) -> Option<&'a [u8]> + '_),
    ) -> BaseResult<Self> {
        let mut r = BinReader::new(manifest);
        r.read_header(kind::DOC_MANIFEST)?;

        let meta_str = r.read_str()?;
        let meta: ManifestMeta =
            serde_json::from_str(meta_str).map_err(|e| BaseError::invalid_file(e.to_string()))?;

        let numberings: Vec<Arc<ListNumbering>> = match r.read_u8()? {
            0 => Vec::new(),
            1 => {
                let s = r.read_str()?;
                serde_json::from_str::<Vec<ListNumbering>>(s)
                    .map_err(|e| BaseError::invalid_file(e.to_string()))?
                    .into_iter()
                    .map(Arc::new)
                    .collect()
            }
            other => {
                return Err(BaseError::invalid_file(format!(
                    "invalid numbering table tag {other}"
                )));
            }
        };

        let group_count = r.read_usize()?;
        r.finish()?;

        let mut blocks = Vec::with_capacity(group_count * GROUP_SIZE);
        for g in 0..group_count {
            let key = group_key(g);
            let bytes = chunks(&key).ok_or_else(|| {
                BaseError::invalid_file(format!("missing document chunk {key:?}"))
            })?;
            let group = decode_block_group(bytes, &numberings)?;
            blocks.extend(group);
        }

        let doc = Doc {
            styles: meta.styles,
            style_defaults: meta.style_defaults,
            footnote_options: meta.footnote_options,
            endnote_options: meta.endnote_options,
            bookmarks: meta.bookmarks,
            page: meta.page,
            blocks,
            header: meta.header,
            footer: meta.footer,
            notes: meta.notes,
            index: OnceLock::new(),
        };

        let mut document = Self {
            doc,
            comments: meta.comments,
            assets: Assets::default(),
            dirty_groups: Some(BTreeSet::new()),
            saved_group_count: group_count,
            checkpoint_numberings: numberings,
        };
        for id in document.asset_ids() {
            document.assets.name(&id);
        }
        Ok(document)
    }
}

#[derive(Serialize)]
struct ManifestMetaRef<'a> {
    styles: &'a BTreeMap<String, NamedStyle>,
    style_defaults: &'a Option<NamedStyle>,
    footnote_options: &'a Option<NoteOptions>,
    endnote_options: &'a Option<NoteOptions>,
    bookmarks: &'a [Bookmark],
    page: &'a DocPage,
    header: &'a [Paragraph],
    footer: &'a [Paragraph],
    notes: &'a [DocNote],
    comments: &'a [CommentThread],
}

#[derive(Deserialize)]
struct ManifestMeta {
    styles: BTreeMap<String, NamedStyle>,
    style_defaults: Option<NamedStyle>,
    footnote_options: Option<NoteOptions>,
    endnote_options: Option<NoteOptions>,
    bookmarks: Vec<Bookmark>,
    page: DocPage,
    header: Vec<Paragraph>,
    footer: Vec<Paragraph>,
    notes: Vec<DocNote>,
    comments: Vec<CommentThread>,
}

fn encode_manifest(
    document: &Document,
    numberings: &[Arc<ListNumbering>],
    group_count: usize,
) -> Vec<u8> {
    let mut w = BinWriter::with_capacity(512);
    w.write_header(kind::DOC_MANIFEST);

    let meta = ManifestMetaRef {
        styles: &document.doc.styles,
        style_defaults: &document.doc.style_defaults,
        footnote_options: &document.doc.footnote_options,
        endnote_options: &document.doc.endnote_options,
        bookmarks: &document.doc.bookmarks,
        page: &document.doc.page,
        header: &document.doc.header,
        footer: &document.doc.footer,
        notes: &document.doc.notes,
        comments: &document.comments,
    };
    let meta_json = serde_json::to_string(&meta).expect("doc manifest always serializes");
    w.write_str(&meta_json);

    if numberings.is_empty() {
        w.write_u8(0);
    } else {
        w.write_u8(1);
        let refs: Vec<&ListNumbering> = numberings.iter().map(AsRef::as_ref).collect();
        let json = serde_json::to_string(&refs).expect("numbering table always serializes");
        w.write_str(&json);
    }

    w.write_usize(group_count);
    w.into_bytes()
}

fn intern_numbering(table: &mut Vec<Arc<ListNumbering>>, n: &Arc<ListNumbering>) -> u32 {
    if let Some(idx) = table
        .iter()
        .position(|existing| Arc::ptr_eq(existing, n) || **existing == **n)
    {
        return idx as u32;
    }
    let idx = table.len() as u32;
    table.push(Arc::clone(n));
    idx
}

fn strip_paragraph_numberings(
    p: &mut Paragraph,
    table: &mut Vec<Arc<ListNumbering>>,
    ids: &mut Vec<Option<u32>>,
) {
    let id = p
        .props
        .as_deref_mut()
        .and_then(|pr| pr.numbering.take())
        .map(|n| intern_numbering(table, &n));
    ids.push(id);
    if id.is_some() {
        p.compact_props();
    }
    for run in &mut p.runs {
        if let Some(DocObject::Shape(shape)) = run.marks.object_mut()
            && let Some(story) = shape.story.as_deref_mut()
        {
            for inner in &mut story.paragraphs {
                strip_paragraph_numberings(inner, table, ids);
            }
        }
    }
}

fn strip_table_numberings(
    t: &mut DocTable,
    table: &mut Vec<Arc<ListNumbering>>,
    ids: &mut Vec<Option<u32>>,
) {
    for row in &mut t.rows {
        for cell in &mut row.cells {
            for p in &mut cell.paragraphs {
                strip_paragraph_numberings(p, table, ids);
            }
            for nested_list in cell.tables_before.values_mut() {
                for nested in nested_list {
                    strip_table_numberings(nested, table, ids);
                }
            }
        }
    }
}

fn restore_paragraph_numberings(
    p: &mut Paragraph,
    table: &[Arc<ListNumbering>],
    ids: &[Option<u32>],
    cursor: &mut usize,
) -> BaseResult<()> {
    let entry = *ids
        .get(*cursor)
        .ok_or_else(|| BaseError::invalid_file("document numbering index stream truncated"))?;
    *cursor += 1;
    if let Some(idx) = entry {
        let n = table
            .get(idx as usize)
            .ok_or_else(|| BaseError::invalid_file("document numbering index out of range"))?;
        p.props_mut().numbering = Some(Arc::clone(n));
    }
    for run in &mut p.runs {
        if let Some(DocObject::Shape(shape)) = run.marks.object_mut()
            && let Some(story) = shape.story.as_deref_mut()
        {
            for inner in &mut story.paragraphs {
                restore_paragraph_numberings(inner, table, ids, cursor)?;
            }
        }
    }
    Ok(())
}

fn restore_table_numberings(
    t: &mut DocTable,
    table: &[Arc<ListNumbering>],
    ids: &[Option<u32>],
    cursor: &mut usize,
) -> BaseResult<()> {
    for row in &mut t.rows {
        for cell in &mut row.cells {
            for p in &mut cell.paragraphs {
                restore_paragraph_numberings(p, table, ids, cursor)?;
            }
            for nested_list in cell.tables_before.values_mut() {
                for nested in nested_list {
                    restore_table_numberings(nested, table, ids, cursor)?;
                }
            }
        }
    }
    Ok(())
}

fn block_has_numbering(block: &DocBlock) -> bool {
    match block {
        DocBlock::Paragraph(p) => para_has_numbering(p),
        DocBlock::Table(t) => table_has_numbering(t),
        DocBlock::Toc(_) | DocBlock::Linked(_) => false,
    }
}

fn para_has_numbering(p: &Paragraph) -> bool {
    if p.props().numbering.is_some() {
        return true;
    }
    p.runs.iter().any(|r| {
        matches!(
            r.marks.object(),
            Some(DocObject::Shape(shape))
                if shape.story.as_deref().is_some_and(|s| s.paragraphs.iter().any(para_has_numbering))
        )
    })
}

fn table_has_numbering(t: &DocTable) -> bool {
    t.rows.iter().any(|row| {
        row.cells.iter().any(|cell| {
            cell.paragraphs.iter().any(para_has_numbering)
                || cell
                    .tables_before
                    .values()
                    .any(|list| list.iter().any(table_has_numbering))
        })
    })
}

fn encode_block_group(blocks: &[DocBlock], table: &mut Vec<Arc<ListNumbering>>) -> Vec<u8> {
    let has_any = blocks.iter().any(block_has_numbering);
    let mut w = BinWriter::with_capacity(64 + blocks.len() * 64);
    w.write_header(kind::DOC_BLOCK_GROUP);
    if has_any {
        let mut stripped = blocks.to_vec();
        let mut ids = Vec::new();
        for block in &mut stripped {
            match block {
                DocBlock::Paragraph(p) => strip_paragraph_numberings(p, table, &mut ids),
                DocBlock::Table(t) => strip_table_numberings(t, table, &mut ids),
                DocBlock::Toc(_) | DocBlock::Linked(_) => {}
            }
        }
        w.write_u8(1);
        w.write_slice(&ids, |w, opt| {
            w.write_opt(opt.as_ref(), |w, &idx| w.write_u32_var(idx));
        });
        let payload = serde_json::to_string(&stripped).expect("doc blocks always serialize");
        w.write_str(&payload);
    } else {
        w.write_u8(0);
        let payload = serde_json::to_string(blocks).expect("doc blocks always serialize");
        w.write_str(&payload);
    }
    w.into_bytes()
}

fn decode_block_group(bytes: &[u8], table: &[Arc<ListNumbering>]) -> BaseResult<Vec<DocBlock>> {
    let mut r = BinReader::new(bytes);
    r.read_header(kind::DOC_BLOCK_GROUP)?;
    let has_ids = r.read_u8()?;
    let ids = match has_ids {
        0 => None,
        1 => Some(r.read_vec(|r| r.read_opt(BinReader::read_u32_var))?),
        other => {
            return Err(BaseError::invalid_file(format!(
                "invalid block group numbering tag {other}"
            )));
        }
    };
    let payload = r.read_str()?;
    r.finish()?;
    let mut blocks: Vec<DocBlock> =
        serde_json::from_str(payload).map_err(|e| BaseError::invalid_file(e.to_string()))?;
    if let Some(ids) = ids {
        let mut cursor = 0;
        for block in &mut blocks {
            match block {
                DocBlock::Paragraph(p) => {
                    restore_paragraph_numberings(p, table, &ids, &mut cursor)?;
                }
                DocBlock::Table(t) => {
                    restore_table_numberings(t, table, &ids, &mut cursor)?;
                }
                DocBlock::Toc(_) | DocBlock::Linked(_) => {}
            }
        }
    }
    Ok(blocks)
}

#[cfg(test)]
mod tests {
    use std::collections::BTreeMap;

    use usual_base::{ChunkedCheckpoint, decode_checkpoint, encode_checkpoint};

    use crate::{Document, Op};

    #[test]
    fn full_and_incremental_block_group_checkpoint_roundtrip() {
        let mut doc = Document::default();
        // Create 140 paragraphs across 3 block groups (0..64, 64..128, 128..140).
        let mut ops = Vec::new();
        let mut prev = "p1".to_owned();
        for i in 2..=140_u32 {
            let next = format!("p{i}");
            ops.push(Op::SplitParagraph {
                paragraph: prev,
                at: 0,
                id: next.clone(),
            });
            ops.push(Op::InsertText {
                paragraph: next.clone(),
                at: 0,
                text: format!("Paragraph {i}"),
                marks: None,
            });
            prev = next;
        }
        doc.apply(ops).unwrap();

        let packed = encode_checkpoint(&doc);
        let restored: Document = decode_checkpoint(&packed).unwrap();
        assert_eq!(doc, restored);

        let mut store = BTreeMap::new();
        let d0 = doc.checkpoint_dirty();
        assert_eq!(d0.dirty.len(), 3);
        for (k, v) in d0.dirty {
            store.insert(k, v);
        }

        // Edit 1 paragraph in group 1 (p70): must dirty ONLY d:g:1!
        doc.apply(vec![Op::InsertText {
            paragraph: "p70".into(),
            at: 0,
            text: "Edited ".into(),
            marks: None,
        }])
        .unwrap();
        let d1 = doc.checkpoint_dirty();
        assert_eq!(d1.dirty.len(), 1);
        assert_eq!(d1.dirty[0].0, "d:g:1");
        assert!(d1.deleted.is_empty());
        for (k, v) in d1.dirty {
            store.insert(k, v);
        }
        let r1 =
            Document::from_checkpoint(&d1.manifest, &|k| store.get(k).map(Vec::as_slice)).unwrap();
        assert_eq!(doc, r1);

        // Remove paragraphs p129..=p140 so group 2 empties: must emit d:g:2 in deleted!
        let to_remove: Vec<String> = (129..=140).map(|i| format!("p{i}")).collect();
        let rev = doc
            .apply(vec![Op::RemoveParagraphs {
                paragraphs: to_remove,
            }])
            .unwrap();
        let d2 = doc.checkpoint_dirty();
        assert_eq!(d2.deleted, vec!["d:g:2".to_owned()]);
        for k in &d2.deleted {
            store.remove(k);
        }
        for (k, v) in d2.dirty {
            store.insert(k, v);
        }
        let r2 =
            Document::from_checkpoint(&d2.manifest, &|k| store.get(k).map(Vec::as_slice)).unwrap();
        assert_eq!(doc, r2);

        // Undo removal: group 2 comes back in dirty and NOT in deleted!
        doc.apply(rev).unwrap();
        let d3 = doc.checkpoint_dirty();
        assert!(d3.dirty.iter().any(|(k, _)| k == "d:g:2"));
        assert!(d3.deleted.is_empty());
        for (k, v) in d3.dirty {
            store.insert(k, v);
        }
        let r3 =
            Document::from_checkpoint(&d3.manifest, &|k| store.get(k).map(Vec::as_slice)).unwrap();
        assert_eq!(doc, r3);
    }
}
