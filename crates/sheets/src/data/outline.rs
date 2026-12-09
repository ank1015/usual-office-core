use std::collections::{BTreeMap, BTreeSet};

use serde::{Deserialize, Serialize};

use crate::objects::check_id;
use crate::sheet::Sheet;
use crate::structure::Move;
use crate::{CellRef, Error, Range, Workbook};

const MAX_LEVEL: u8 = 8;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase")]
pub enum DataAxis {
    Rows,
    Columns,
}

impl DataAxis {
    pub(crate) fn orient(self, range: Range) -> Range {
        if self == Self::Columns {
            range.transpose()
        } else {
            range
        }
    }

    pub(crate) fn cell(self, row: u32, col: u32) -> CellRef {
        match self {
            Self::Rows => CellRef { row, col },
            Self::Columns => CellRef { row: col, col: row },
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct OutlineGroup {
    pub id: String,
    pub axis: DataAxis,
    pub start: u32,
    pub end: u32,
    pub collapsed: bool,
}

fn levels(groups: &[OutlineGroup], axis: DataAxis) -> Result<Vec<(usize, u8)>, Error> {
    let mut ordered: Vec<_> = groups
        .iter()
        .enumerate()
        .filter(|(_, group)| group.axis == axis)
        .collect();
    usual_ooxml::sort::sort_by_key(&mut ordered, |(_, group)| {
        (group.start, std::cmp::Reverse(group.end))
    });
    let mut open = Vec::new();
    let mut result = Vec::with_capacity(ordered.len());
    for (index, group) in ordered {
        while open.last().is_some_and(|&end| end < group.start) {
            open.pop();
        }
        if open.last().is_some_and(|&end| group.end > end) {
            return Err(Error::InvalidData(
                "outline groups must be disjoint or nested",
            ));
        }
        if open.len() >= usize::from(MAX_LEVEL) {
            return Err(Error::InvalidData(
                "outlines can have up to eight nested levels",
            ));
        }
        open.push(group.end);
        result.push((index, open.len() as u8));
    }
    Ok(result)
}

impl Sheet {
    pub(crate) fn refresh_outline(&mut self) {
        let collapsed = |axis| {
            self.outlines
                .iter()
                .filter(|group| group.axis == axis && group.collapsed)
                .map(|group| (group.start, group.end))
                .collect()
        };
        self.rows.set_outline_hidden(collapsed(DataAxis::Rows));
        self.columns
            .set_outline_hidden(collapsed(DataAxis::Columns));
    }

    pub(crate) fn clip_outline(&mut self) {
        self.outlines.retain_mut(|group| {
            let count = match group.axis {
                DataAxis::Rows => self.rows.count,
                DataAxis::Columns => self.columns.count,
            };
            group.end = group.end.min(count - 1);
            group.start <= group.end
        });
        self.refresh_outline();
    }

    pub(crate) fn move_outline(&mut self, change: Move) {
        if change.band.is_none() {
            let axis = if change.columns {
                DataAxis::Columns
            } else {
                DataAxis::Rows
            };
            self.outlines.retain_mut(|group| {
                if group.axis != axis {
                    return true;
                }
                let Some((start, end)) = change.shift.span(group.start, group.end) else {
                    return false;
                };
                group.start = start;
                group.end = end;
                true
            });
            self.clip_outline();
        }
    }
}

impl Workbook {
    /// The sheet's saved row and column groups.
    ///
    /// # Errors
    /// Returns an error for an unknown sheet.
    pub fn outline_groups(&self, sheet: &str) -> Result<&[OutlineGroup], Error> {
        Ok(&self.sheet(sheet)?.outlines)
    }

    pub(super) fn add_outline(&mut self, id: &str, group: OutlineGroup) -> Result<(), Error> {
        check_id(&group.id)?;
        let data = self.sheet_mut(id)?;
        let end = group.axis.orient(data.bounds()).end_row;
        if group.start > group.end || group.end > end {
            return Err(Error::Bounds(
                "an outline must cover existing rows or columns",
            ));
        }
        if data.outlines.iter().any(|existing| existing.id == group.id) {
            return Err(Error::DuplicateId {
                kind: "outline",
                id: group.id,
            });
        }
        let axis = group.axis;
        let mut groups = data.outlines.clone();
        groups.push(group);
        levels(&groups, axis)?;
        data.outlines = groups;
        data.refresh_outline();
        Ok(())
    }

    pub(super) fn edit_outline(
        &mut self,
        sheet: &str,
        id: &str,
        collapsed: Option<bool>,
    ) -> Result<(), Error> {
        let data = self.sheet_mut(sheet)?;
        let index = data
            .outlines
            .iter()
            .position(|group| group.id == id)
            .ok_or_else(|| Error::UnknownObject {
                kind: "outline",
                id: id.into(),
            })?;
        if let Some(collapsed) = collapsed {
            data.outlines[index].collapsed = collapsed;
        } else {
            data.outlines.remove(index);
        }
        data.refresh_outline();
        Ok(())
    }

    pub(super) fn outline_level(
        &mut self,
        sheet: &str,
        axis: DataAxis,
        level: u8,
    ) -> Result<(), Error> {
        if !(1..=MAX_LEVEL + 1).contains(&level) {
            return Err(Error::Bounds("an outline level must be from one to nine"));
        }
        let data = self.sheet_mut(sheet)?;
        for (index, depth) in levels(&data.outlines, axis)? {
            data.outlines[index].collapsed = depth >= level;
        }
        data.refresh_outline();
        Ok(())
    }

    pub(super) fn group_lines(
        &mut self,
        sheet: &str,
        axis: DataAxis,
        start: u32,
        end: u32,
        id: &str,
        change: i8,
    ) -> Result<(), Error> {
        check_id(id)?;
        let data = self.sheet(sheet)?;
        if start > end || end >= data.lines(axis) {
            return Err(Error::Bounds(
                "an outline must cover existing rows or columns",
            ));
        }
        let old = line_levels(&data.axis_groups(axis));
        let mut cuts: BTreeSet<u32> = old.iter().flat_map(|&(s, e, _)| [s, e + 1]).collect();
        cuts.insert(start);
        cuts.insert(end + 1);
        let cuts: Vec<u32> = cuts.into_iter().collect();
        let level_at = |line: u32| {
            old.iter()
                .find(|&&(s, e, _)| s <= line && line <= e)
                .map_or(0, |&(_, _, level)| level)
        };
        let mut runs = Vec::new();
        let mut touched = false;
        for pair in cuts.windows(2) {
            let (from, to) = (pair[0], pair[1] - 1);
            let mut level = level_at(from);
            if from >= start && to <= end {
                if change > 0 {
                    if level >= MAX_LEVEL {
                        return Err(Error::InvalidData(
                            "outlines can have up to eight nested levels",
                        ));
                    }
                    level += 1;
                } else if level > 0 {
                    touched = true;
                    level -= 1;
                }
            }
            if level > 0 {
                runs.push((from, to, level));
            }
        }
        if change < 0 && !touched {
            return Err(Error::InvalidData("there is no group there to ungroup"));
        }
        let grouped = named_groups(data, axis, &runs, id)?;
        self.sheet_mut(sheet)?.set_outline(axis, grouped);
        Ok(())
    }

    pub(super) fn clear_outline(
        &mut self,
        sheet: &str,
        axis: Option<DataAxis>,
    ) -> Result<(), Error> {
        let data = self.sheet_mut(sheet)?;
        data.outlines
            .retain(|group| axis.is_some_and(|axis| group.axis != axis));
        data.refresh_outline();
        Ok(())
    }

    pub(super) fn auto_outline(
        &mut self,
        sheet: &str,
        range: Option<Range>,
        id: &str,
    ) -> Result<(), Error> {
        check_id(id)?;
        let index = self.sheet_index(sheet)?;
        if let Some(range) = range {
            range.check()?;
        }
        let data = &self.sheets[index];
        let area = range.unwrap_or_else(|| data.bounds());
        let mut found: [Vec<(u32, u32)>; 2] = [Vec::new(), Vec::new()];
        for (&at, input) in &data.cells {
            if !input.starts_with('=') || !area.has(at) {
                continue;
            }
            let place = crate::formula::Place { sheet: index, at };
            for read in self.formulas.written_references(place) {
                // A summary right below the rows it reads, or right of the columns.
                if read.end_row + 1 == at.row
                    && read.start_row < read.end_row
                    && (read.start_col..=read.end_col).contains(&at.col)
                {
                    found[0].push((read.start_row, read.end_row));
                }
                if read.end_col + 1 == at.col
                    && read.start_col < read.end_col
                    && (read.start_row..=read.end_row).contains(&at.row)
                {
                    found[1].push((read.start_col, read.end_col));
                }
            }
        }
        if found.iter().all(Vec::is_empty) {
            return Err(Error::InvalidData("Cannot create an outline."));
        }
        let mut made = Vec::new();
        let mut taken = 0;
        for (axis, mut groups) in [DataAxis::Rows, DataAxis::Columns].into_iter().zip(found) {
            if groups.is_empty() {
                continue;
            }
            usual_ooxml::sort::sort(&mut groups);
            groups.dedup();
            let runs: Vec<_> = line_levels(&groups)
                .into_iter()
                .map(|(s, e, level)| (s, e, level.min(MAX_LEVEL)))
                .collect();
            let mut list = Vec::new();
            for (start, end, _) in level_groups(&runs) {
                taken += 1;
                let id = numbered(id, taken);
                check_id(&id)?;
                if data
                    .outlines
                    .iter()
                    .any(|group| group.id == id && group.axis != axis)
                {
                    return Err(Error::DuplicateId {
                        kind: "outline",
                        id,
                    });
                }
                list.push(OutlineGroup {
                    id,
                    axis,
                    start,
                    end,
                    collapsed: false,
                });
            }
            made.push((axis, list));
        }
        let data = &mut self.sheets[index];
        for (axis, list) in made {
            data.set_outline(axis, list);
        }
        Ok(())
    }
}

/// The `n`th ID made from an operation's: `id`, then `id-2`, `id-3`…
fn numbered(id: &str, n: usize) -> String {
    if n == 1 {
        id.to_owned()
    } else {
        format!("{id}-{n}")
    }
}

/// An outline's lines as Excel keeps them: runs of lines with their level, in order; lines
/// at level 0 left out.
fn line_levels(groups: &[(u32, u32)]) -> Vec<(u32, u32, u8)> {
    let mut changes = BTreeMap::<u32, i32>::new();
    for &(start, end) in groups {
        *changes.entry(start).or_default() += 1;
        *changes.entry(end + 1).or_default() -= 1;
    }
    let mut runs = Vec::new();
    let mut level = 0i32;
    let mut from = 0;
    for (&at, &change) in &changes {
        if level > 0 && at > from {
            runs.push((from, at - 1, u8::try_from(level).unwrap_or(u8::MAX)));
        }
        level += change;
        from = at;
    }
    runs
}

/// Each level's runs of lines at that level or deeper, by start then level: the groups.
fn level_groups(runs: &[(u32, u32, u8)]) -> Vec<(u32, u32, u8)> {
    let deepest = runs.iter().map(|&(_, _, level)| level).max().unwrap_or(0);
    let mut groups = Vec::new();
    for level in 1..=deepest {
        let mut open: Option<(u32, u32)> = None;
        for &(start, end, at) in runs {
            if at < level {
                if let Some((s, e)) = open.take() {
                    groups.push((s, e, level));
                }
                continue;
            }
            open = match open {
                Some((s, e)) if e + 1 == start => Some((s, end)),
                Some((s, e)) => {
                    groups.push((s, e, level));
                    Some((start, end))
                }
                None => Some((start, end)),
            };
        }
        if let Some((s, e)) = open {
            groups.push((s, e, level));
        }
    }
    usual_ooxml::sort::sort_by_key(&mut groups, |&(start, _, level)| (start, level));
    groups
}

/// The groups of `runs`, named: an old group's ID when one equals or lies in a new group at
/// its level (else one it overlaps there), new ones from `id`. A group keeps its collapsed
/// state only when it is unchanged.
fn named_groups(
    data: &Sheet,
    axis: DataAxis,
    runs: &[(u32, u32, u8)],
    id: &str,
) -> Result<Vec<OutlineGroup>, Error> {
    let old: Vec<(&OutlineGroup, u8)> = levels(&data.outlines, axis)?
        .into_iter()
        .map(|(index, level)| (&data.outlines[index], level))
        .collect();
    let mut used = vec![false; old.len()];
    let mut made = 0;
    let mut result = Vec::new();
    for (start, end, level) in level_groups(runs) {
        let pick = |test: &dyn Fn(&OutlineGroup, u8) -> bool, used: &[bool]| {
            old.iter()
                .enumerate()
                .filter(|&(at, &(group, depth))| !used[at] && test(group, depth))
                .min_by_key(|(_, (group, _))| group.start)
                .map(|(at, _)| at)
        };
        let found = pick(
            &|g, depth| depth == level && g.start >= start && g.end <= end,
            &used,
        )
        .or_else(|| pick(&|g, _| g.start == start && g.end == end, &used))
        .or_else(|| {
            pick(
                &|g, depth| depth == level && g.start <= end && start <= g.end,
                &used,
            )
        });
        if let Some(at) = found {
            used[at] = true;
            let (old, _) = old[at];
            result.push(OutlineGroup {
                id: old.id.clone(),
                axis,
                start,
                end,
                collapsed: old.collapsed && old.start == start && old.end == end,
            });
        } else {
            made += 1;
            let id = numbered(id, made);
            check_id(&id)?;
            if data.outlines.iter().any(|group| group.id == id) {
                return Err(Error::DuplicateId {
                    kind: "outline",
                    id,
                });
            }
            result.push(OutlineGroup {
                id,
                axis,
                start,
                end,
                collapsed: false,
            });
        }
    }
    Ok(result)
}

impl Sheet {
    fn axis_groups(&self, axis: DataAxis) -> Vec<(u32, u32)> {
        self.outlines
            .iter()
            .filter(|group| group.axis == axis)
            .map(|group| (group.start, group.end))
            .collect()
    }

    fn set_outline(&mut self, axis: DataAxis, groups: Vec<OutlineGroup>) {
        self.outlines.retain(|group| group.axis != axis);
        self.outlines.extend(groups);
        self.refresh_outline();
    }

    fn lines(&self, axis: DataAxis) -> u32 {
        match axis {
            DataAxis::Rows => self.rows.count,
            DataAxis::Columns => self.columns.count,
        }
    }
}
