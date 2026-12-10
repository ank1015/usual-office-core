//! Keep one pending grid per table. Cell paragraphs retain their identity through merge/split.
use super::{Doc, DocBlock, DocTable, Suggestion, TableRevision};
use crate::Op;
use std::collections::{HashMap, HashSet};

pub(super) fn inserted(table: &mut DocTable, mark: &Suggestion, accompanying: &[String]) {
    table.revision = Some(Box::new(TableRevision {
        mark: mark.clone(),
        description: "Inserted table".into(),
        deleted: false,
        original: None,
        accompanying: accompanying.to_vec(),
        bands: Vec::new(),
    }));
}

pub(super) fn changed(
    before: &DocTable,
    after: &mut DocTable,
    mark: &Suggestion,
    description: &str,
    deleted: bool,
) {
    if let Some(mut pending) = after.revision.take() {
        if super::table_bands::append(before, after, &mut pending, mark, description) {
            after.revision = Some(pending);
            return;
        }
        pending.bands.clear();
        after.revision = Some(pending);
    }
    let revision = after.revision.get_or_insert_with(|| {
        Box::new(TableRevision {
            mark: mark.clone(),
            description: String::new(),
            deleted: false,
            original: Some(before.clone()),
            accompanying: Vec::new(),
            bands: Vec::new(),
        })
    });
    revision.description = description.into();
    revision.deleted = deleted;
}

pub(super) fn restore(original: &DocTable, live: &DocTable) -> DocTable {
    let mut restored = original.clone();
    let cells: HashMap<_, _> = live
        .rows
        .iter()
        .flat_map(|r| &r.cells)
        .map(|c| (&c.id, c))
        .collect();
    let paragraphs: HashMap<_, _> = cells
        .values()
        .flat_map(|c| &c.paragraphs)
        .map(|p| (&p.id, p))
        .collect();
    let original_ids: HashSet<_> = original
        .rows
        .iter()
        .flat_map(|r| &r.cells)
        .flat_map(|c| &c.paragraphs)
        .map(|p| &p.id)
        .collect();
    let nested_by_paragraph: HashMap<_, _> = cells
        .values()
        .flat_map(|cell| &cell.tables_before)
        .collect();
    for cell in restored.rows.iter_mut().flat_map(|r| &mut r.cells) {
        // A merge moves the other cells' paragraphs into the first cell.
        // Return them to their original cells with any subsequent text edits.
        for p in &mut cell.paragraphs {
            if let Some(current) = paragraphs.get(&p.id) {
                p.clone_from(current);
            }
        }
        if let Some(current) = cells.get(&cell.id) {
            let merged = current.paragraphs.iter().any(|p| {
                original_ids.contains(&p.id) && !cell.paragraphs.iter().any(|q| q.id == p.id)
            });
            let replaced = !cell
                .paragraphs
                .iter()
                .any(|p| current.paragraphs.iter().any(|q| q.id == p.id));
            if merged {
                cell.paragraphs.extend(
                    current
                        .paragraphs
                        .iter()
                        .filter(|p| !original_ids.contains(&p.id))
                        .cloned(),
                );
            } else if !replaced {
                cell.paragraphs.clone_from(&current.paragraphs);
            }
        }
        for p in &cell.paragraphs {
            if paragraphs.contains_key(&p.id) {
                if let Some(tables) = nested_by_paragraph.get(&p.id) {
                    cell.tables_before.insert(p.id.clone(), (*tables).clone());
                } else {
                    cell.tables_before.remove(&p.id);
                }
            }
        }
    }
    restored
}

pub(super) fn decision(doc: &Doc, ids: Option<&Vec<String>>, accept: bool) -> Vec<Op> {
    fn visit(
        doc: &Doc,
        table: &DocTable,
        ids: Option<&Vec<String>>,
        accept: bool,
        ops: &mut Vec<Op>,
    ) {
        let decision = table.revision.as_ref().and_then(|rev| {
            if !rev.bands.is_empty() {
                return super::table_bands::resolve(table, rev, ids, accept).map(|table| {
                    Op::RestoreDocTable {
                        table: Box::new(table),
                    }
                });
            }
            if ids.is_some_and(|ids| !ids.contains(&rev.mark.id)) {
                return None;
            }
            if (accept && rev.deleted) || (!accept && rev.original.is_none()) {
                let mut paragraphs = vec![table.id.clone()];
                if !accept {
                    paragraphs.extend(
                        rev.accompanying
                            .iter()
                            .filter(|id| doc.paragraph(id).is_some_and(|p| p.runs.is_empty()))
                            .cloned(),
                    );
                }
                Some(Op::RemoveParagraphs { paragraphs })
            } else {
                let mut next = if !accept && let Some(original) = &rev.original {
                    restore(original, table)
                } else {
                    table.clone()
                };
                next.revision = None;
                Some(Op::RestoreDocTable {
                    table: Box::new(next),
                })
            }
        });
        let mut nested_ops = Vec::new();
        let remaining = match &decision {
            Some(Op::RemoveParagraphs { .. }) => None,
            Some(Op::RestoreDocTable { table }) => Some(table.as_ref()),
            _ => Some(table),
        };
        if let Some(remaining) = remaining {
            for nested in remaining
                .rows
                .iter()
                .flat_map(|r| &r.cells)
                .flat_map(|c| c.tables_before.values().flatten())
            {
                visit(doc, nested, ids, accept, &mut nested_ops);
            }
        }
        ops.extend(decision);
        ops.extend(nested_ops);
    }
    let mut ops = Vec::new();
    for block in &doc.blocks {
        if let DocBlock::Table(t) = block {
            visit(doc, t, ids, accept, &mut ops);
        }
    }
    ops
}
