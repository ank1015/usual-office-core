//! Operations on document parts and table axes use the same base document as text offsets.
use super::{Bias, Mover, Step, doc};
use crate::{Doc, DocAfter, DocBlock, DocCell, Op, Paragraph};

pub(super) fn phase_three(op: &Op) -> bool {
    matches!(
        op,
        Op::RestoreDocPage { .. }
            | Op::SetDocPart { .. }
            | Op::SetDocPage { .. }
            | Op::InsertNote { .. }
            | Op::RestoreDocNote { .. }
            | Op::SetSheetTable { .. }
            | Op::ConvertSheetTable { .. }
            | Op::SetToc { .. }
            | Op::InsertTable { .. }
            | Op::RestoreDocTable { .. }
            | Op::InsertTableRows { .. }
            | Op::RemoveTableRows { .. }
            | Op::InsertTableColumns { .. }
            | Op::RemoveTableColumns { .. }
            | Op::MergeTableCells { .. }
            | Op::SplitTableCell { .. }
            | Op::SetTable { .. }
            | Op::SetTableCell { .. }
    )
}

pub(super) fn insertion(op: &Op) -> Option<Op> {
    let Op::InsertTable {
        sheet,
        after,
        table,
    } = op
    else {
        return None;
    };
    Some(Op::InsertParagraphs {
        sheet: sheet.clone(),
        after: after.clone().map(DocAfter::Id),
        container: None,
        paragraphs: vec![DocBlock::Table(table.clone())],
    })
}

/// Only fields present in the later patch win. A null is a supplied field.
pub(super) fn overlapping_settings(op: &Op, past: &Op) -> Option<Vec<Op>> {
    macro_rules! without {
        ($ours:ident,$later:ident,$($field:ident),+) => {
            $(if $later.$field != Default::default() { $ours.$field=Default::default(); })+
        };
    }
    let mut edit = op.clone();
    match (&mut edit, past) {
        (
            Op::SetDocPage { settings: ours, .. } | Op::RestoreDocPage { settings: ours, .. },
            Op::SetDocPage {
                settings: later, ..
            }
            | Op::RestoreDocPage {
                settings: later, ..
            },
        ) => {
            without!(
                ours,
                later,
                width,
                height,
                margins,
                color,
                border,
                columns,
                header_distance,
                footer_distance
            );
        }
        (
            Op::SetTable {
                table: a,
                settings: ours,
                ..
            },
            Op::SetTable {
                table: b,
                settings: later,
                ..
            },
        ) if a == b => {
            without!(ours, later, columns, align, indent, style);
        }
        (
            Op::SetTableCell {
                cell: a,
                settings: ours,
                ..
            },
            Op::SetTableCell {
                cell: b,
                settings: later,
                ..
            },
        ) if a == b => {
            without!(ours, later, shading, borders, v_align);
        }
        (
            Op::SetSheetTable {
                table: a,
                settings: ours,
                ..
            },
            Op::SetSheetTable {
                table: b,
                settings: later,
                ..
            },
        ) if a == b => {
            without!(ours, later, reference, formatting, style);
        }
        (Op::SetToc { toc: a, .. }, Op::SetToc { toc: b, .. }) if a == b => return Some(Vec::new()),
        _ => return None,
    }
    Some(vec![edit])
}

fn apply(doc: &Doc, ops: &[Op]) -> Option<Doc> {
    let mut result = doc.clone();
    for op in ops {
        doc::edit(&mut result, op.clone()).ok()?;
    }
    Some(result)
}

/// When overlapping structural edits cannot commute (for example two merges with different
/// corners), express the agreed order on the replica that has already applied the later edit.
/// Usually both direct transforms give the same result and only the local edit is sent.
pub(super) fn ordered(mover: &Mover<'_>, op: &Op, direct: Vec<Op>) -> Vec<Op> {
    let has_parts = mover.base.is_some_and(|d| {
        d.has_suggestions()
            || !d.header.is_empty()
            || !d.footer.is_empty()
            || !d.notes.is_empty()
            || d.blocks
                .iter()
                .any(|b| !matches!(b, DocBlock::Paragraph(_)))
    });
    if mover.past_first || !(phase_three(op) || phase_three(mover.past) || has_parts) {
        return direct;
    }
    let (Some(base), Some(after)) = (mover.base, mover.after.as_ref()) else {
        return direct;
    };
    let inserted = insertion(op);
    let first = Mover::new(
        mover.sheet,
        Some(base),
        inserted.as_ref().unwrap_or(op),
        true,
    );
    let Some(earlier) = &first.after else {
        return direct;
    };
    let later = first.taken(first.moved(mover.past));
    let target = apply(earlier, &later);
    if Some(after) == target.as_ref() {
        return Vec::new();
    }
    if apply(after, &direct) == target {
        return direct;
    }
    let Some(mut ops) = doc::inverse_with_notes(base, mover.past) else {
        return direct;
    };
    ops.push(op.clone());
    ops.extend(later);
    ops
}

/// A review decision may comprise several edits. If moving the sequences in opposite
/// directions found different outcomes, replay the common order just as for table edits.
pub(super) fn ordered_review(
    base: &Doc,
    op: &Op,
    past: &Op,
    direct: Vec<Op>,
    later: &[Op],
) -> Vec<Op> {
    let Some(after) = apply(base, std::slice::from_ref(past)) else {
        return direct;
    };
    let Some(earlier) = apply(base, std::slice::from_ref(op)) else {
        return direct;
    };
    if apply(&after, &direct) == apply(&earlier, later) {
        return direct;
    }
    let Some(mut replay) = doc::inverse_with_notes(base, past) else {
        return direct;
    };
    replay.push(op.clone());
    replay.extend_from_slice(later);
    replay
}

pub(super) fn note(m: &Mover<'_>, op: &Op) -> Vec<Op> {
    let Op::InsertNote {
        sheet,
        paragraph,
        at,
        note,
    } = op
    else {
        unreachable!()
    };
    let Some((p, at)) = m.point(
        paragraph,
        *at,
        Bias {
            insert: m.past_first,
            split: true,
        },
    ) else {
        return Vec::new();
    };
    vec![Op::InsertNote {
        sheet: sheet.clone(),
        paragraph: p,
        at,
        note: note.clone(),
    }]
}

pub(super) fn steps(old: &Doc, new: &Doc) -> Vec<Step> {
    old.all_paragraphs()
        .flat_map(|p| match new.paragraph(&p.id) {
            None => vec![Step::Gone { p: p.id.clone() }],
            Some(q) if p.runs != q.runs => super::rewritten(p, q),
            _ => Vec::new(),
        })
        .collect()
}

fn same_scope(a: &Op, b: &Op) -> bool {
    match (a, b) {
        (Op::SetDocPart { part: a, .. }, Op::SetDocPart { part: b, .. }) => a == b,
        (Op::RestoreDocTable { table: a, .. }, Op::RestoreDocTable { table: b, .. }) => {
            a.id == b.id
        }
        (Op::RestoreDocNote { id: a, .. }, Op::RestoreDocNote { id: b, .. }) => a == b,
        _ => false,
    }
}

/// A part written whole carries edits to surviving paragraphs, just as a body written whole does.
pub(super) fn replacement(m: &Mover<'_>, op: &Op) -> Vec<Op> {
    if same_scope(op, m.past) {
        return if m.past_first {
            vec![op.clone()]
        } else {
            Vec::new()
        };
    }
    let Some(base) = m.base else {
        return vec![op.clone()];
    };
    if matches!(
        m.past,
        Op::SetDocPart { .. }
            | Op::RestoreDocTable { .. }
            | Op::RestoreDocNote { .. }
            | Op::SetDoc { .. }
    ) {
        return vec![op.clone()];
    }
    let other = Mover::new(m.sheet, Some(base), op, !m.past_first);
    let Some(written) = &other.after else {
        return vec![op.clone()];
    };
    let Some(result) = apply(written, &other.taken(other.moved(m.past))) else {
        return vec![op.clone()];
    };
    let sheet = m.sheet.to_owned();
    match op {
        Op::SetDocPart { part, .. } => vec![Op::SetDocPart {
            sheet,
            part: *part,
            paragraphs: part.paragraphs(&result).to_vec(),
        }],
        Op::RestoreDocTable { .. } => doc::table::table_of(&result, op)
            .map(|t| Op::RestoreDocTable {
                sheet,
                table: t.clone(),
            })
            .into_iter()
            .collect(),
        Op::RestoreDocNote { id, at, .. } => vec![Op::RestoreDocNote {
            sheet,
            id: id.clone(),
            at: *at,
            note: result.notes.into_iter().find(|n| n.id == *id),
        }],
        _ => unreachable!(),
    }
}
use crate::doc::table::table_of;
use crate::{Change, DocTable};
use std::collections::BTreeSet;

fn band(p: usize, at: usize, count: usize) -> usize {
    p - p.saturating_sub(at).min(count)
}
fn removed_columns(sheet: &str, table: &str, at: usize, count: usize) -> Op {
    Op::RemoveTableColumns {
        sheet: sheet.into(),
        table: table.into(),
        at,
        count,
    }
}

/// Transform column boundaries and the cells supplied per row. Row removal already names rows
/// by ID. Disjoint pieces of a removed range are deleted right-to-left.
pub(super) fn axes(m: &Mover<'_>, op: &Op) -> Vec<Op> {
    let Some(base) = m.base else {
        return vec![op.clone()];
    };
    let Some(t) = table_of(base, op) else {
        return vec![op.clone()];
    };
    if table_of(base, m.past).is_none_or(|other| other.id != t.id) {
        return vec![op.clone()];
    }
    let sheet = m.sheet;
    let id = t.id.as_str();
    let mut moved = op.clone();
    match (&mut moved, m.past) {
        (Op::InsertTableRows { at, .. }, Op::InsertTableRows { at: p, rows, .. })
            if *at > *p || (*at == *p && m.past_first) =>
        {
            *at += rows.len();
        }
        (Op::InsertTableRows { at, .. }, Op::RemoveTableRows { rows, .. }) => {
            *at = t
                .rows
                .iter()
                .take(*at)
                .filter(|r| !rows.contains(&r.id))
                .count();
        }
        (Op::RemoveTableRows { rows, .. }, Op::RemoveTableRows { rows: gone, .. }) => {
            rows.retain(|id| !gone.contains(id));
        }
        (Op::InsertTableColumns { at, .. }, Op::InsertTableColumns { at: p, widths, .. })
            if *at > *p || (*at == *p && m.past_first) =>
        {
            *at += widths.len();
        }
        (Op::InsertTableColumns { at, .. }, Op::RemoveTableColumns { at: p, count, .. }) => {
            *at = band(*at, *p, *count);
        }
        (
            Op::RemoveTableColumns { at, count, .. },
            Op::RemoveTableColumns {
                at: p, count: n, ..
            },
        ) => {
            let end = band(at.saturating_add(*count), *p, *n);
            *at = band(*at, *p, *n);
            *count = end - *at;
        }
        (
            Op::RemoveTableColumns { at, count, .. },
            Op::InsertTableColumns { at: p, widths, .. },
        ) => {
            if *p <= *at {
                *at += widths.len();
            } else if *p < at.saturating_add(*count) {
                return vec![
                    removed_columns(sheet, id, *p + widths.len(), *at + *count - *p),
                    removed_columns(sheet, id, *at, *p - *at),
                ];
            }
        }
        (Op::InsertTableColumns { .. }, Op::RemoveTableRows { .. })
        | (Op::InsertTableRows { .. }, Op::RemoveTableColumns { .. }) => {
            // First materialize the original insertion. The perpendicular removal can
            // move the anchor of a span into the surviving part of the inserted band.
            if let Some(inserted) = apply(base, std::slice::from_ref(op))
                && let Some(trimmed) = apply(&inserted, std::slice::from_ref(m.past))
                && let Some(table) = table_of(&trimmed, op)
            {
                read_band(&mut moved, table);
            }
        }
        (Op::SetTable { settings, .. }, Op::InsertTableColumns { at, widths, .. }) => {
            if let Change::Set(cols) = &mut settings.columns
                && *at <= cols.len()
            {
                cols.splice(*at..*at, widths.clone());
            }
        }
        (Op::SetTable { settings, .. }, Op::RemoveTableColumns { at, count, .. }) => {
            if let Change::Set(cols) = &mut settings.columns
                && at.saturating_add(*count) <= cols.len()
            {
                cols.drain(*at..*at + *count);
            }
        }
        (Op::InsertTableRows { .. }, Op::InsertTableColumns { .. })
        | (Op::InsertTableColumns { .. }, Op::InsertTableRows { .. }) => {
            if let Some(table) = crossing(base, t, op, m.past) {
                read_band(&mut moved, &table);
            }
        }
        _ => {}
    }
    vec![moved]
}

fn read_band(op: &mut Op, table: &DocTable) {
    match op {
        Op::InsertTableRows { at, rows, .. } => *rows = table.rows[*at..*at + rows.len()].to_vec(),
        Op::InsertTableColumns {
            at, widths, cells, ..
        } => {
            *cells = vec![Vec::new(); table.rows.len()];
            crate::doc::grid::walk(table, |row, col, cell| {
                if (*at..*at + widths.len()).contains(&col) {
                    cells[row].push(cell.clone());
                }
            })
            .expect("validated table");
        }
        _ => unreachable!("a row or column insertion"),
    }
}

/// The caller could not supply IDs for a cell at the intersection of two concurrent
/// insertions. Allocate its two IDs in row order, excluding IDs from both changes.
fn crossing(base: &Doc, table: &DocTable, first: &Op, second: &Op) -> Option<DocTable> {
    let (rows, cols) = if matches!(first, Op::InsertTableRows { .. }) {
        (first, second)
    } else {
        (second, first)
    };
    let Op::InsertTableRows {
        at: row_at, rows, ..
    } = rows
    else {
        return None;
    };
    let Op::InsertTableColumns {
        at: column_at,
        widths,
        cells,
        ..
    } = cols
    else {
        return None;
    };
    let mut result = table.clone();
    crate::doc::grid::insert_rows(&mut result, *row_at, rows.clone()).ok()?;
    let mut taken = base
        .ids()
        .into_iter()
        .map(str::to_owned)
        .collect::<BTreeSet<_>>();
    for row in rows {
        taken.insert(row.id.clone());
    }
    for cell in rows
        .iter()
        .flat_map(|row_at| &row_at.cells)
        .chain(cells.iter().flatten())
    {
        taken.insert(cell.id.clone());
        taken.extend(cell.paragraphs.iter().map(|p| p.id.clone()));
    }
    let seed = cells
        .iter()
        .flatten()
        .next()
        .map_or(table.id.as_str(), |cell| cell.id.as_str());
    let column_seed = crate::envelope::fnv1a(seed);
    let mut additions = cells.clone();
    let mut combined = table.clone();
    crate::doc::grid::insert_columns(&mut combined, *column_at, widths.clone(), cells.clone())
        .ok()?;
    let mut occupied = vec![false; widths.len()];
    crate::doc::grid::walk(&combined, |row, col, cell| {
        if col >= *column_at
            && col < *column_at + widths.len()
            && row < *row_at
            && row + cell.row_span.unwrap_or(1) > *row_at
        {
            occupied[col - *column_at..col - *column_at + cell.span.unwrap_or(1)].fill(true);
            if let Some(added) = additions[row].iter_mut().find(|v| v.id == cell.id) {
                added.row_span = Some(cell.row_span.unwrap_or(1) + rows.len());
            }
        }
    })
    .ok()?;
    let mut crossed = vec![false; rows.len()];
    crate::doc::grid::walk(&result, |row, col, cell| {
        if col < *column_at && col + cell.span.unwrap_or(1) > *column_at {
            for y in row.max(*row_at)..(row + cell.row_span.unwrap_or(1)).min(*row_at + rows.len())
            {
                crossed[y - *row_at] = true;
            }
        }
    })
    .ok()?;
    let new = crossed.into_iter().zip(rows).map(|(covered, row)| {
        if covered {
            return Vec::new();
        }
        occupied
            .iter()
            .enumerate()
            .filter(|(_, v)| !**v)
            .map(|(col, _)| DocCell {
                id: intersection_id(&mut taken, &row.id, column_seed, col, "cell"),
                paragraphs: vec![Paragraph::new(
                    intersection_id(&mut taken, &row.id, column_seed, col, "paragraph"),
                    "Normal".into(),
                )],
                ..Default::default()
            })
            .collect()
    });
    additions.splice(*row_at..*row_at, new);
    crate::doc::grid::insert_columns(&mut result, *column_at, widths.clone(), additions).ok()?;
    Some(result)
}

fn intersection_id(
    taken: &mut BTreeSet<String>,
    row: &str,
    column_seed: u64,
    col: usize,
    kind: &str,
) -> String {
    let row_seed = crate::envelope::fnv1a(row);
    let prefix = format!("{kind}-{row_seed:x}-{column_seed:x}-{col}");
    if taken.insert(prefix.clone()) {
        return prefix;
    }
    (1..=taken.len() + 1)
        .map(|n| format!("{prefix}-{n}"))
        .find(|id| taken.insert(id.clone()))
        .expect("finite set of occupied IDs")
}
