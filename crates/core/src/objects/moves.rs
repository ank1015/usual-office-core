//! How a sheet's objects follow structural operations (inserting and deleting rows, columns and
//! cells), a sheet that shrinks, a sheet that goes, and a sheet that is duplicated.

use std::collections::BTreeSet;

use super::table::Table;
use super::{Chart, DataRange, Objects, derive_id};
use crate::structure::{Move, Shift};
use crate::{CellRef, Error, MAX_COLS, MAX_ROWS, Range, Workbook};

/// Where a range goes in a structural change.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Moved {
    /// Nothing moved it.
    Same,
    /// It moved, grew or shrank. Its end may be past the grid after an insertion.
    To(Range),
    /// All of it was deleted.
    Gone,
    /// Only some of its columns (or rows) are in the cells that move: it would be torn.
    Split,
}

fn orient(change: Move, range: Range) -> Range {
    if change.columns {
        range.transpose()
    } else {
        range
    }
}

fn limit(change: Move) -> u32 {
    if change.columns { MAX_COLS } else { MAX_ROWS }
}

fn first_moved(shift: Shift) -> u32 {
    match shift {
        Shift::Insert { at, .. } => at,
        Shift::Delete { start, .. } => start,
    }
}

/// Where a range goes. A range on every row (or column) stays as it is: see
/// [`Move::spans_axis`].
pub(crate) fn move_range(change: Move, range: Range) -> Moved {
    move_cells(change, range, true)
}

pub(crate) fn move_cells(change: Move, range: Range, keep_whole: bool) -> Moved {
    let r = orient(change, range);
    if r.end_row < first_moved(change.shift) {
        return Moved::Same;
    }
    if let Some((start, end)) = change.band {
        if r.end_col < start || r.start_col > end {
            return Moved::Same;
        }
        if r.start_col < start || r.end_col > end {
            return Moved::Split;
        }
    }
    if keep_whole && change.spans_axis(r) {
        return Moved::Same;
    }
    match change.shift.span(r.start_row, r.end_row) {
        None => Moved::Gone,
        Some((start_row, end_row)) => Moved::To(orient(
            change,
            Range {
                start_row,
                end_row,
                ..r
            },
        )),
    }
}

/// A moved range cut at the grid's end, `None` when all of it was pushed past.
fn clamp(change: Move, range: Range) -> Option<Range> {
    let mut r = orient(change, range);
    let last = limit(change) - 1;
    if r.start_row > last {
        return None;
    }
    r.end_row = r.end_row.min(last);
    Some(orient(change, r))
}

/// Where a cell-anchored range (a filter's, a chart's data) goes: `None` when it is gone.
pub(crate) fn moved_or_gone(change: Move, range: Range) -> Option<Range> {
    match move_range(change, range) {
        Moved::Same | Moved::Split => Some(range),
        Moved::Gone => None,
        Moved::To(r) => clamp(change, r),
    }
}

/// The remaining rectangles after a range moves, possibly in separate pieces.
pub(crate) fn moved_pieces(change: Move, range: Range) -> Vec<Range> {
    if move_range(change, range) != Moved::Split {
        return moved_or_gone(change, range).into_iter().collect();
    }
    let (start, end) = change.band.expect("only a band can split a range");
    let oriented = orient(change, range);
    let inside = Range {
        start_col: oriented.start_col.max(start),
        end_col: oriented.end_col.min(end),
        ..oriented
    };
    oriented
        .around(inside)
        .map(|piece| orient(change, piece))
        .chain(moved_or_gone(change, orient(change, inside)))
        .collect()
}

impl Objects {
    /// The objects after a structural change of their sheet. Refused (a table torn or pushed
    /// off the grid), nothing is changed: the caller has not changed the sheet yet.
    pub(crate) fn moved(&self, change: Move) -> Result<Self, Error> {
        // A component pushed past the grid's end would be cut, its cells lost to it: refused,
        // as Excel refuses to push cells off the sheet.
        if matches!(change.shift, Shift::Insert { .. })
            && self.insert.components.iter().any(|component| {
                matches!(
                    move_range(change, component.placement.range()),
                    Moved::To(range) if orient(change, range).end_row >= limit(change)
                )
            })
        {
            return Err(Error::CellsOffSheet);
        }
        let mut tables = Vec::with_capacity(self.tables.len());
        for table in &self.tables {
            if let Some(table) = moved_table(change, table)? {
                tables.push(table);
            }
        }
        let links = self
            .links
            .iter()
            .filter_map(|(&at, url)| change.cell(at).map(|at| (at, url.clone())))
            .collect();
        let comments = self
            .comments
            .iter()
            .filter_map(|thread| {
                let at = change.cell(CellRef {
                    row: thread.row,
                    col: thread.col,
                })?;
                let mut thread = thread.clone();
                thread.row = at.row;
                thread.col = at.col;
                Some(thread)
            })
            .collect();
        let filter = self.filter.as_ref().and_then(|filter| {
            let moved = move_range(change, filter.range);
            let range = moved_or_gone(change, filter.range)?;
            let mut filter = filter.clone();
            filter.range = range;
            if change.columns && matches!(moved, Moved::To(_)) {
                filter.sort = filter.sort.and_then(|mut sort| {
                    sort.column = change.shift.index(sort.column)?;
                    (range.start_col..=range.end_col)
                        .contains(&sort.column)
                        .then_some(sort)
                });
                filter.criteria = filter
                    .criteria
                    .into_iter()
                    .filter_map(|mut c| {
                        c.column = change.shift.index(c.column)?;
                        (range.start_col..=range.end_col)
                            .contains(&c.column)
                            .then_some(c)
                    })
                    .collect();
            }
            Some(filter)
        });
        let charts = self
            .charts
            .iter()
            .map(|chart| {
                let mut chart = chart.clone();
                let at = CellRef {
                    row: chart.anchor.row,
                    col: chart.anchor.col,
                };
                let at = change.cell(at).unwrap_or_else(|| {
                    // Deleted: to the first row (or column) after the deleted ones. Pushed past
                    // the grid: to its last. Kept on the sheet by `clamp_anchors`.
                    let index = match change.shift {
                        Shift::Delete { start, .. } => start,
                        Shift::Insert { .. } => limit(change) - 1,
                    };
                    if change.columns {
                        CellRef { col: index, ..at }
                    } else {
                        CellRef { row: index, ..at }
                    }
                });
                chart.anchor.row = at.row;
                chart.anchor.col = at.col;
                chart
            })
            .collect();
        Ok(Self {
            links,
            comments,
            notes: self
                .notes
                .iter()
                .filter_map(|(&at, text)| change.cell(at).map(|at| (at, text.clone())))
                .collect(),
            conditional_rules: self.moved_conditional_rules(change),
            filter,
            tables,
            charts,
            insert: self.insert.moved(change),
        })
    }

    fn moved_conditional_rules(&self, change: Move) -> Vec<crate::ConditionalRule> {
        self.conditional_rules
            .iter()
            .cloned()
            .filter_map(|mut rule| {
                rule.ranges = rule
                    .ranges
                    .into_iter()
                    .flat_map(|range| moved_pieces(change, range))
                    .collect();
                let first = rule.ranges.first()?;
                rule.anchor = rule.anchor.map(|at| {
                    change.cell(at).unwrap_or(CellRef {
                        row: first.start_row,
                        col: first.start_col,
                    })
                });
                Some(rule)
            })
            .collect()
    }

    /// Keeps charts' anchors on a sheet of these bounds.
    pub(crate) fn clamp_anchors(&mut self, bounds: Range) {
        self.insert.clip(bounds);
        for chart in &mut self.charts {
            chart.anchor.row = chart.anchor.row.min(bounds.end_row);
            chart.anchor.col = chart.anchor.col.min(bounds.end_col);
        }
    }
}

fn moved_table(change: Move, table: &Table) -> Result<Option<Table>, Error> {
    // A table's rows are its cells': one on every row has no room for more.
    let range = match move_cells(change, table.range, false) {
        Moved::Same => return Ok(Some(table.clone())),
        Moved::Split => return Err(Error::InvalidTable("the change would split a table")),
        Moved::Gone => return Ok(None),
        Moved::To(range) => range,
    };
    if orient(change, range).end_row >= limit(change) {
        return Err(Error::CellsOffSheet);
    }
    let mut moved = table.clone();
    moved.range = range;
    if change.columns {
        // Its columns follow: deleted ones go, inserted ones come in where they were inserted.
        let old = table.range;
        moved.columns = table
            .columns
            .iter()
            .enumerate()
            .filter(|&(i, _)| change.shift.index(old.start_col + i as u32).is_some())
            .map(|(_, c)| c.clone())
            .collect();
        if let Shift::Insert { at, count } = change.shift
            && old.start_col < at
            && at <= old.end_col
        {
            let mut added = Vec::new();
            for _ in 0..count {
                let column = table.new_column(&added);
                added.push(column);
            }
            let at = (at - old.start_col) as usize;
            moved.columns.splice(at..at, added);
        }
    }
    Ok(Some(moved))
}

impl Workbook {
    /// Moves the data ranges, in every sheet's charts, that are on the sheet `id`.
    pub(crate) fn move_chart_ranges(&mut self, id: &str, change: Move) {
        self.edit_chart_ranges(id, |range| moved_or_gone(change, range));
    }

    /// Takes out of every chart the ranges on a sheet that is gone.
    pub(crate) fn forget_chart_ranges(&mut self, id: &str) {
        self.edit_chart_ranges(id, |_| None);
    }

    /// Changes the chart ranges on the sheet `id`: a series whose range goes is taken out, a
    /// chart's labels whose range goes are dropped.
    fn edit_chart_ranges(&mut self, id: &str, edit: impl Fn(Range) -> Option<Range>) {
        let edit = |data: &mut DataRange| -> bool {
            if data.sheet != id {
                return true;
            }
            match edit(data.range) {
                Some(range) => {
                    data.range = range;
                    true
                }
                None => false,
            }
        };
        for sheet in &mut self.sheets {
            for chart in &mut sheet.objects.charts {
                if let Some(labels) = &mut chart.spec.labels
                    && !edit(labels)
                {
                    chart.spec.labels = None;
                }
                chart.spec.series.retain_mut(|s| edit(&mut s.range));
                if let Some(options) = &mut chart.spec.insert_options {
                    if let Some(data) = &mut options.bubble_sizes
                        && !edit(data)
                    {
                        options.bubble_sizes = None;
                    }
                    options.hierarchy.retain_mut(&edit);
                }
            }
        }
    }

    /// The objects of a copy of the sheet at `source`, whose ID is `copy`: the same, with
    /// IDs derived by [`derive_id`], table names made unique by `_2`, `_3`..., and chart data
    /// on the source sheet read from the copy instead.
    ///
    /// # Errors
    ///
    /// [`Error::DuplicateId`] or [`Error::InvalidId`] when a derived ID is taken or too long.
    pub(crate) fn duplicated_objects(
        &self,
        data: &crate::sheet::Sheet,
        copy: &str,
    ) -> Result<Objects, Error> {
        let from = data.id.as_str();
        let mut objects = data.objects.clone();
        let mut ids = BTreeSet::new();
        let mut unique = |kind: &'static str, id: &str| {
            if ids.insert((kind, id.to_owned())) {
                Ok(())
            } else {
                Err(Error::DuplicateId {
                    kind,
                    id: id.to_owned(),
                })
            }
        };
        for thread in &mut objects.comments {
            for message in &mut thread.messages {
                message.id = derive_id(from, copy, &message.id);
                self.check_new_comment_id(&message.id)?;
                unique("comment", &message.id)?;
            }
            thread.id = thread.messages[0].id.clone();
        }
        // Each name taken rules out at most one candidate, so one of these is free.
        let tables: usize = self.sheets.iter().map(|s| s.objects.tables.len()).sum();
        let mut names = BTreeSet::new();
        for table in &mut objects.tables {
            table.id = derive_id(from, copy, &table.id);
            self.check_new_table_id(&table.id)?;
            unique("table", &table.id)?;
            if self.table_name_taken(&table.name, None) {
                table.name = copy_table_name(self, data, &table.name, &names, tables);
            }
            names.insert(table.name.to_ascii_lowercase());
        }
        for chart in &mut objects.charts {
            chart.id = derive_id(from, copy, &chart.id);
            self.check_new_chart_id(&chart.id)?;
            unique("chart", &chart.id)?;
            redirect(chart, from, copy);
        }
        self.duplicate_insert_objects(data, copy, &mut objects)?;
        Ok(objects)
    }
}

fn copy_table_name(
    workbook: &Workbook,
    source: &crate::sheet::Sheet,
    original: &str,
    names: &BTreeSet<String>,
    count: usize,
) -> String {
    (2..=count + names.len() + source.objects.tables.len() + 2)
        .map(|n| {
            let suffix = format!("_{n}");
            let keep = 255 - suffix.len();
            let base: String = original.chars().take(keep).collect();
            format!("{base}{suffix}")
        })
        .find(|name| {
            !workbook.table_name_taken(name, None)
                && !source
                    .objects
                    .tables
                    .iter()
                    .any(|table| table.name.eq_ignore_ascii_case(name))
                && !names.contains(&name.to_ascii_lowercase())
        })
        .expect("a free table name")
}

fn redirect(chart: &mut Chart, from: &str, to: &str) {
    let ranges = chart
        .spec
        .labels
        .iter_mut()
        .chain(chart.spec.series.iter_mut().map(|s| &mut s.range));
    let ranges = ranges.chain(chart.spec.insert_options.iter_mut().flat_map(|options| {
        options
            .bubble_sizes
            .iter_mut()
            .chain(options.hierarchy.iter_mut())
    }));
    for data in ranges {
        if data.sheet == from {
            to.clone_into(&mut data.sheet);
        }
    }
}
