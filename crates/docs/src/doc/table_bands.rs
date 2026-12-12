//! Independent changes to rows (or columns) can be decided out of order.
//! Identify a column by its first cell. Spanning cells require a whole-grid decision.
use super::{BandRevision, DocTable, TableRevision};
use crate::Suggestion;
use std::collections::HashSet;

#[derive(Clone, Copy, PartialEq)]
enum Axis {
    Rows,
    Columns,
}

impl Axis {
    fn of(description: &str) -> Option<Self> {
        match description {
            "Inserted row" | "Deleted row" => Some(Self::Rows),
            "Inserted column" | "Deleted column" => Some(Self::Columns),
            _ => None,
        }
    }
    fn ids(self, table: &DocTable) -> Vec<&str> {
        match self {
            Self::Rows => table.rows.iter().map(|r| r.id.as_str()).collect(),
            Self::Columns => table.rows[0].cells.iter().map(|c| c.id.as_str()).collect(),
        }
    }

    fn compatible(self, a: &DocTable, b: &DocTable) -> bool {
        if !plain(a) || !plain(b) {
            return false;
        }
        match self {
            Self::Rows => a.columns == b.columns,
            Self::Columns => a
                .rows
                .iter()
                .map(|r| &r.id)
                .eq(b.rows.iter().map(|r| &r.id)),
        }
    }

    fn changed<'a>(self, before: &'a DocTable, after: &'a DocTable) -> HashSet<&'a str> {
        let a: HashSet<_> = self.ids(before).into_iter().collect();
        let b = self.ids(after).into_iter().collect();
        a.symmetric_difference(&b).copied().collect()
    }
}

fn plain(table: &DocTable) -> bool {
    !table.rows.is_empty()
        && !table.columns.is_empty()
        && table.rows.iter().all(|r| {
            r.cells.len() == table.columns.len()
                && r.cells
                    .iter()
                    .all(|c| c.span.unwrap_or(1) == 1 && c.row_span.unwrap_or(1) == 1)
        })
}

pub(super) fn append(
    before: &DocTable,
    after: &DocTable,
    rev: &mut TableRevision,
    mark: &Suggestion,
    label: &str,
) -> bool {
    let Some(axis) = Axis::of(label) else {
        return false;
    };
    let Some(original) = &rev.original else {
        return false;
    };
    if Axis::of(&rev.description) != Some(axis)
        || !plain(original)
        || !plain(before)
        || !plain(after)
        || rev.deleted
    {
        return false;
    }
    let touched = axis.changed(before, after);
    let mut prev = original;
    for next in rev
        .bands
        .iter()
        .map(|s| &s.before)
        .chain(std::iter::once(before))
    {
        if !axis.compatible(prev, next) || !touched.is_disjoint(&axis.changed(prev, next)) {
            return false;
        }
        prev = next;
    }
    let mut snapshot = before.clone();
    snapshot.revision = None;
    rev.bands.push(BandRevision {
        mark: mark.clone(),
        description: label.into(),
        before: snapshot,
    });
    true
}

// Apply one band edit to an earlier choice of bands. A surviving neighbour fixes its position.
fn replay(base: &mut DocTable, before: &DocTable, after: &DocTable, axis: Axis, live: &DocTable) {
    let before_ids = axis.ids(before);
    let after_ids = axis.ids(after);
    let mut order = axis.ids(base);
    order.retain(|id| !before_ids.contains(id) || after_ids.contains(id));
    for (i, id) in after_ids.iter().enumerate() {
        if before_ids.contains(id) || order.contains(id) {
            continue;
        }
        let live_ids = axis.ids(live);
        let live_next = live_ids.iter().position(|v| v == id).and_then(|at| {
            live_ids[at + 1..]
                .iter()
                .find_map(|n| order.iter().position(|v| v == n))
        });
        let at = after_ids[i + 1..]
            .iter()
            .find_map(|n| order.iter().position(|v| v == n))
            .into_iter()
            .chain(live_next)
            .min()
            .unwrap_or(order.len());
        order.insert(at, id);
    }
    if axis == Axis::Rows {
        let rows = order
            .iter()
            .filter_map(|id| {
                base.rows
                    .iter()
                    .chain(&after.rows)
                    .find(|r| r.id == **id)
                    .cloned()
            })
            .collect();
        base.rows = rows;
        return;
    }
    let current = axis.ids(base);
    let columns: Vec<_> = order
        .iter()
        .map(|id| {
            let source = after_ids.iter().position(|v| v == id);
            let was = before_ids.iter().position(|v| v == id);
            let existing = current.iter().position(|v| v == id);
            let width = match (existing, was, source) {
                (Some(i), Some(j), Some(k))
                    if base.columns[i].to_bits() == before.columns[j].to_bits() =>
                {
                    after.columns[k]
                }
                (Some(i), Some(j), Some(k)) => {
                    base.columns[i] * (after.columns[k] / before.columns[j])
                }
                (Some(i), _, _) => base.columns[i],
                (_, _, Some(k)) => after.columns[k],
                _ => unreachable!("column belongs to one grid"),
            };
            (existing, source, width)
        })
        .collect();
    base.columns = columns.iter().map(|(_, _, width)| *width).collect();
    for (row, proposal) in base.rows.iter_mut().zip(&after.rows) {
        row.cells = columns
            .iter()
            .map(|(existing, source, _)| {
                existing.map_or_else(
                    || proposal.cells[source.expect("added column")].clone(),
                    |i| row.cells[i].clone(),
                )
            })
            .collect();
    }
}

pub(super) fn resolve(
    table: &DocTable,
    rev: &TableRevision,
    ids: Option<&Vec<String>>,
    accept: bool,
) -> Option<DocTable> {
    let axis = Axis::of(&rev.description)?;
    let original = rev.original.as_ref()?;
    let marks = std::iter::once((&rev.mark, &rev.description))
        .chain(rev.bands.iter().map(|r| (&r.mark, &r.description)));
    let before = std::iter::once(original).chain(rev.bands.iter().map(|r| &r.before));
    let after = rev
        .bands
        .iter()
        .map(|r| &r.before)
        .chain(std::iter::once(table));
    let steps: Vec<_> = marks.zip(before.zip(after)).collect();
    let selected = |m: &Suggestion| ids.is_none_or(|v| v.contains(&m.id));
    if !steps.iter().any(|((m, _), _)| selected(m)) {
        return None;
    }
    if steps.iter().all(|((m, _), _)| selected(m)) {
        let mut result = if accept {
            table.clone()
        } else {
            super::table_review::restore(original, table)
        };
        result.revision = None;
        return Some(result);
    }
    let mut result = original.clone();
    for &((mark, _), (from, to)) in &steps {
        if accept && selected(mark) {
            replay(&mut result, from, to, axis, table);
        }
    }
    let mut pending: Option<TableRevision> = None;
    for ((mark, label), (from, to)) in steps {
        if selected(mark) {
            continue;
        }
        if let Some(p) = &mut pending {
            p.bands.push(BandRevision {
                mark: mark.clone(),
                description: label.clone(),
                before: result.clone(),
            });
        } else {
            pending = Some(TableRevision {
                mark: mark.clone(),
                description: label.clone(),
                original: Some(result.clone()),
                deleted: false,
                accompanying: Vec::new(),
                bands: Vec::new(),
            });
        }
        replay(&mut result, from, to, axis, table);
    }
    let mut result = super::table_review::restore(&result, table);
    result.revision = pending.map(Box::new);
    Some(result)
}

pub(super) fn valid(table: &DocTable, rev: &TableRevision) -> bool {
    if rev.bands.is_empty() {
        return true;
    }
    let Some(axis) = Axis::of(&rev.description) else {
        return false;
    };
    let Some(mut prev) = rev.original.as_ref() else {
        return false;
    };
    for step in &rev.bands {
        if Axis::of(&step.description) != Some(axis) || !axis.compatible(prev, &step.before) {
            return false;
        }
        prev = &step.before;
    }
    axis.compatible(prev, table)
}
