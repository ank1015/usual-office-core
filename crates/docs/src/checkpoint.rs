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
    Bookmark, CommentThread, Doc, DocBlock, DocNote, DocObject, DocPage, DocPlace, DocRange,
    DocTable, Document, Error, ListNumbering, NamedStyle, NoteFormat, NoteOptions, NotePlacement,
    NoteRestart, Op, Paragraph,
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

impl Document {
    /// Returns whether the document has unsaved mutations since creation or the last `checkpoint_dirty`.
    #[must_use]
    pub fn is_dirty(&self) -> bool {
        <Self as ChunkedCheckpoint>::is_dirty(self)
    }
}

impl ChunkedCheckpoint for Document {
    fn is_dirty(&self) -> bool {
        let group_count = self.doc.blocks.len().div_ceil(GROUP_SIZE);
        self.manifest_dirty
            || self.dirty_groups.as_ref().is_none_or(|g| !g.is_empty())
            || group_count != self.saved_group_count
    }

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
        self.manifest_dirty = false;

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

        let styles: BTreeMap<String, NamedStyle> =
            r.read_btree_map(BinReader::read_string, |r| {
                let s = r.read_str()?;
                serde_json::from_str(s).map_err(|e| BaseError::invalid_file(e.to_string()))
            })?;
        let style_defaults: Option<NamedStyle> = r.read_opt(|r| {
            let s = r.read_str()?;
            serde_json::from_str(s).map_err(|e| BaseError::invalid_file(e.to_string()))
        })?;
        let footnote_options = r.read_opt(read_note_options)?;
        let endnote_options = r.read_opt(read_note_options)?;
        let bookmarks = r.read_vec(read_bookmark)?;
        let page: DocPage = {
            let s = r.read_str()?;
            serde_json::from_str(s).map_err(|e| BaseError::invalid_file(e.to_string()))?
        };
        let header: Vec<Paragraph> = read_vec_json(&mut r)?;
        let footer: Vec<Paragraph> = read_vec_json(&mut r)?;
        let notes: Vec<DocNote> = read_vec_json(&mut r)?;
        let comments: Vec<CommentThread> = read_vec_json(&mut r)?;

        let numberings: Vec<Arc<ListNumbering>> = read_vec_json::<ListNumbering>(&mut r)?
            .into_iter()
            .map(Arc::new)
            .collect();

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
            styles,
            style_defaults,
            footnote_options,
            endnote_options,
            bookmarks,
            page,
            blocks,
            header,
            footer,
            notes,
            index: OnceLock::new(),
        };

        let mut document = Self {
            doc,
            comments,
            assets: Assets::default(),
            dirty_groups: Some(BTreeSet::new()),
            saved_group_count: group_count,
            checkpoint_numberings: numberings,
            manifest_dirty: false,
        };
        for id in document.asset_ids() {
            document.assets.name(&id);
        }
        Ok(document)
    }
}

fn write_note_options(w: &mut BinWriter, opts: NoteOptions) {
    w.write_u8(match opts.format {
        NoteFormat::Decimal => 0,
        NoteFormat::LowerLetter => 1,
        NoteFormat::LowerRoman => 2,
        NoteFormat::Symbol => 3,
    });
    w.write_u16(opts.start);
    w.write_u8(match opts.restart {
        NoteRestart::Continuous => 0,
        NoteRestart::EachSect => 1,
        NoteRestart::EachPage => 2,
    });
    w.write_u8(match opts.placement {
        NotePlacement::PageBottom => 0,
        NotePlacement::BeneathText => 1,
        NotePlacement::DocEnd => 2,
        NotePlacement::SectEnd => 3,
    });
}

fn read_note_options(r: &mut BinReader<'_>) -> BaseResult<NoteOptions> {
    let format = match r.read_u8()? {
        0 => NoteFormat::Decimal,
        1 => NoteFormat::LowerLetter,
        2 => NoteFormat::LowerRoman,
        3 => NoteFormat::Symbol,
        other => {
            return Err(BaseError::invalid_file(format!(
                "invalid NoteFormat {other}"
            )));
        }
    };
    let start = r.read_u16()?;
    let restart = match r.read_u8()? {
        0 => NoteRestart::Continuous,
        1 => NoteRestart::EachSect,
        2 => NoteRestart::EachPage,
        other => {
            return Err(BaseError::invalid_file(format!(
                "invalid NoteRestart {other}"
            )));
        }
    };
    let placement = match r.read_u8()? {
        0 => NotePlacement::PageBottom,
        1 => NotePlacement::BeneathText,
        2 => NotePlacement::DocEnd,
        3 => NotePlacement::SectEnd,
        other => {
            return Err(BaseError::invalid_file(format!(
                "invalid NotePlacement {other}"
            )));
        }
    };
    Ok(NoteOptions {
        format,
        start,
        restart,
        placement,
    })
}

fn write_bookmark(w: &mut BinWriter, b: &Bookmark) {
    w.write_str(&b.id);
    w.write_str(&b.name);
    w.write_str(&b.range.from.paragraph);
    w.write_u32_var(b.range.from.at);
    w.write_str(&b.range.to.paragraph);
    w.write_u32_var(b.range.to.at);
    w.write_bool(b.range.deleted);
}

fn read_bookmark(r: &mut BinReader<'_>) -> BaseResult<Bookmark> {
    let id = r.read_string()?;
    let name = r.read_string()?;
    let from = DocPlace {
        paragraph: r.read_string()?,
        at: r.read_u32_var()?,
    };
    let to = DocPlace {
        paragraph: r.read_string()?,
        at: r.read_u32_var()?,
    };
    let deleted = r.read_bool()?;
    Ok(Bookmark {
        id,
        name,
        range: DocRange { from, to, deleted },
    })
}

fn write_vec_json<T: Serialize>(w: &mut BinWriter, items: &[T]) {
    if items.is_empty() {
        w.write_u8(0);
    } else {
        w.write_u8(1);
        let json = serde_json::to_string(items).expect("doc manifest list always serializes");
        w.write_str(&json);
    }
}

fn read_vec_json<T: for<'de> Deserialize<'de>>(r: &mut BinReader<'_>) -> BaseResult<Vec<T>> {
    match r.read_u8()? {
        0 => Ok(Vec::new()),
        1 => {
            let s = r.read_str()?;
            serde_json::from_str(s).map_err(|e| BaseError::invalid_file(e.to_string()))
        }
        other => Err(BaseError::invalid_file(format!(
            "invalid doc list tag {other}"
        ))),
    }
}

fn encode_manifest(
    document: &Document,
    numberings: &[Arc<ListNumbering>],
    group_count: usize,
) -> Vec<u8> {
    let mut w = BinWriter::with_capacity(512);
    w.write_header(kind::DOC_MANIFEST);

    w.write_btree_map(
        &document.doc.styles,
        |w, k| w.write_str(k),
        |w, v| {
            let s = serde_json::to_string(v).expect("named style always serializes");
            w.write_str(&s);
        },
    );
    w.write_opt(document.doc.style_defaults.as_ref(), |w, v| {
        let s = serde_json::to_string(v).expect("style defaults always serialize");
        w.write_str(&s);
    });
    w.write_opt(document.doc.footnote_options.as_ref(), |w, &o| {
        write_note_options(w, o);
    });
    w.write_opt(document.doc.endnote_options.as_ref(), |w, &o| {
        write_note_options(w, o);
    });
    w.write_slice(&document.doc.bookmarks, write_bookmark);
    let page_json = serde_json::to_string(&document.doc.page).expect("doc page always serializes");
    w.write_str(&page_json);
    write_vec_json(&mut w, &document.doc.header);
    write_vec_json(&mut w, &document.doc.footer);
    write_vec_json(&mut w, &document.doc.notes);
    write_vec_json(&mut w, &document.comments);

    let refs: Vec<&ListNumbering> = numberings.iter().map(AsRef::as_ref).collect();
    write_vec_json(&mut w, &refs);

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
