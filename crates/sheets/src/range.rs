//! Inclusive, zero-based rectangles used by sheet operations and sparse regions.

use serde::{Deserialize, Serialize};

use crate::{CellRef, Error};

/// A rectangle of cells. Both ends are included.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Range {
    #[serde(deserialize_with = "crate::op::whole_number")]
    pub start_row: u32,
    #[serde(deserialize_with = "crate::op::whole_number")]
    pub start_col: u32,
    #[serde(deserialize_with = "crate::op::whole_number")]
    pub end_row: u32,
    #[serde(deserialize_with = "crate::op::whole_number")]
    pub end_col: u32,
}

impl Range {
    pub(crate) fn check(self) -> Result<(), Error> {
        CellRef::new(self.end_row, self.end_col)?;
        if self.start_row > self.end_row || self.start_col > self.end_col {
            return Err(Error::Bounds("a range must start before or at its end"));
        }
        Ok(())
    }

    pub(crate) fn from_size(rows: u32, cols: u32) -> Self {
        Self {
            start_row: 0,
            start_col: 0,
            end_row: rows - 1,
            end_col: cols - 1,
        }
    }

    pub(crate) fn has(self, at: CellRef) -> bool {
        (self.start_row..=self.end_row).contains(&at.row)
            && (self.start_col..=self.end_col).contains(&at.col)
    }

    pub(crate) fn contains(self, other: Self) -> bool {
        self.start_row <= other.start_row
            && self.start_col <= other.start_col
            && self.end_row >= other.end_row
            && self.end_col >= other.end_col
    }

    pub(crate) fn intersection(self, other: Self) -> Option<Self> {
        let inside = Self {
            start_row: self.start_row.max(other.start_row),
            start_col: self.start_col.max(other.start_col),
            end_row: self.end_row.min(other.end_row),
            end_col: self.end_col.min(other.end_col),
        };
        (inside.start_row <= inside.end_row && inside.start_col <= inside.end_col).then_some(inside)
    }

    pub(crate) fn is_single_cell(self) -> bool {
        self.start_row == self.end_row && self.start_col == self.end_col
    }

    pub(crate) fn transpose(self) -> Self {
        Self {
            start_row: self.start_col,
            start_col: self.start_row,
            end_row: self.end_col,
            end_col: self.end_row,
        }
    }

    /// Parts of this range outside `inside`, which must be its intersection with another range.
    pub(crate) fn around(self, inside: Self) -> impl Iterator<Item = Self> {
        [
            (self.start_row < inside.start_row).then(|| Self {
                end_row: inside.start_row - 1,
                ..self
            }),
            (inside.end_row < self.end_row).then(|| Self {
                start_row: inside.end_row + 1,
                ..self
            }),
            (self.start_col < inside.start_col).then(|| Self {
                start_row: inside.start_row,
                end_row: inside.end_row,
                end_col: inside.start_col - 1,
                ..self
            }),
            (inside.end_col < self.end_col).then(|| Self {
                start_row: inside.start_row,
                end_row: inside.end_row,
                start_col: inside.end_col + 1,
                ..self
            }),
        ]
        .into_iter()
        .flatten()
    }
}

/// A rectangle of cells (or of the lines between them) with one value, as a sheet keeps its
/// formats, borders and validation rules.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(deny_unknown_fields)]
pub struct Region<T> {
    pub range: Range,
    pub value: T,
}

/// Disjoint rectangles with one value each, sorted by top-left cell. An operation on a whole
/// sheet need not allocate a record per cell or edge. Only the public list reads expand them.
///
/// `prefix_max_end_row[i]` stores `max(items[0..=i].end_row)` so point and overlap queries stop
/// scanning backwards as soon as `prefix_max_end_row[i] < target_row` (O(log R) instead of O(R)).
#[derive(Debug, Clone)]
pub(crate) struct Regions<T> {
    items: Vec<Region<T>>,
    prefix_max_end_row: Vec<u32>,
}

impl<T: PartialEq> PartialEq for Regions<T> {
    fn eq(&self, other: &Self) -> bool {
        self.items == other.items
    }
}

impl<T> Default for Regions<T> {
    fn default() -> Self {
        Self {
            items: Vec::new(),
            prefix_max_end_row: Vec::new(),
        }
    }
}

impl<T> Regions<T> {
    pub(crate) fn from_sorted(items: Vec<Region<T>>) -> Self {
        let mut regions = Self {
            items,
            prefix_max_end_row: Vec::new(),
        };
        regions.rebuild_prefix();
        regions
    }

    pub(crate) fn as_slice(&self) -> &[Region<T>] {
        &self.items
    }

    pub(crate) fn len(&self) -> usize {
        self.items.len()
    }

    pub(crate) fn is_empty(&self) -> bool {
        self.items.is_empty()
    }

    pub(crate) fn iter(&self) -> std::slice::Iter<'_, Region<T>> {
        self.items.iter()
    }

    pub(crate) fn into_vec(self) -> Vec<Region<T>> {
        self.items
    }

    pub(crate) fn replace_sorted(&mut self, items: Vec<Region<T>>) {
        self.items = items;
        self.rebuild_prefix();
    }

    pub(crate) fn mutate_sorted(&mut self, f: impl FnOnce(&mut Vec<Region<T>>)) {
        f(&mut self.items);
        self.rebuild_prefix();
    }

    fn rebuild_prefix(&mut self) {
        self.prefix_max_end_row.clear();
        self.prefix_max_end_row.reserve(self.items.len());
        let mut max_end = 0u32;
        for r in &self.items {
            max_end = max_end.max(r.range.end_row);
            self.prefix_max_end_row.push(max_end);
        }
    }

    fn push_tail(&mut self, region: Region<T>) {
        let prev = self.prefix_max_end_row.last().copied().unwrap_or(0);
        self.prefix_max_end_row.push(prev.max(region.range.end_row));
        self.items.push(region);
    }

    /// Returns all regions intersecting any rectangle in `area`, using `prefix_max_end_row` to
    /// skip earlier regions in O(log R).
    pub(crate) fn touching(&self, area: &[Range]) -> Vec<Region<T>>
    where
        T: Clone,
    {
        if self.items.is_empty() || area.is_empty() {
            return Vec::new();
        }
        let max_end_row = area.iter().map(|r| r.end_row).max().unwrap_or(0);
        let min_start_row = area.iter().map(|r| r.start_row).min().unwrap_or(0);
        let upper = self
            .items
            .partition_point(|r| r.range.start_row <= max_end_row);
        let mut indices = Vec::new();
        let mut i = upper;
        while i > 0 {
            i -= 1;
            if self.prefix_max_end_row[i] < min_start_row {
                break;
            }
            let r = &self.items[i];
            if area.iter().any(|a| a.intersection(r.range).is_some()) {
                indices.push(i);
            }
        }
        indices.reverse();
        indices
            .into_iter()
            .map(|idx| self.items[idx].clone())
            .collect()
    }
}

impl<T: Clone> Regions<T> {
    pub(crate) fn get(&self, at: CellRef) -> Option<&T> {
        let end = self.items.partition_point(|r| r.range.start_row <= at.row);
        let mut i = end;
        while i > 0 {
            i -= 1;
            if self.prefix_max_end_row[i] < at.row {
                break;
            }
            if self.items[i].range.has(at) {
                return Some(&self.items[i].value);
            }
        }
        None
    }

    pub(crate) fn clip(&mut self, bounds: Range) {
        self.items.retain_mut(|r| {
            if let Some(inside) = r.range.intersection(bounds) {
                r.range = inside;
                true
            } else {
                false
            }
        });
        self.rebuild_prefix();
    }

    pub(crate) fn set(&mut self, range: Range, value: Option<T>) {
        if !self.has_overlap(range) {
            if let Some(value) = value {
                self.insert_sorted(Region { range, value });
            }
            return;
        }
        self.edit(range, |_| None, |_| {});
        if let Some(value) = value {
            self.insert_sorted(Region { range, value });
        }
    }

    pub(crate) fn patch(
        &mut self,
        range: Range,
        patch: impl FnMut(&T) -> Option<T>,
        fill: Option<T>,
    ) {
        if !self.has_overlap(range) {
            if let Some(value) = fill {
                self.insert_sorted(Region { range, value });
            }
            return;
        }
        let mut uncovered = if fill.is_some() { vec![range] } else { vec![] };
        let mut remainder = Vec::new();
        self.edit(range, patch, |inside| {
            for region in uncovered.drain(..) {
                if let Some(overlap) = region.intersection(inside) {
                    remainder.extend(region.around(overlap));
                } else {
                    remainder.push(region);
                }
            }
            std::mem::swap(&mut uncovered, &mut remainder);
        });
        if let Some(value) = fill {
            self.items.extend(uncovered.into_iter().map(|range| Region {
                range,
                value: value.clone(),
            }));
            usual_base::sort::sort_by_key(&mut self.items, |r| r.range);
            self.rebuild_prefix();
        }
    }

    pub(crate) fn has_overlap(&self, range: Range) -> bool {
        let upper = self
            .items
            .partition_point(|r| r.range.start_row <= range.end_row);
        let mut i = upper;
        while i > 0 {
            i -= 1;
            if self.prefix_max_end_row[i] < range.start_row {
                break;
            }
            if self.items[i].range.intersection(range).is_some() {
                return true;
            }
        }
        false
    }

    fn insert_sorted(&mut self, region: Region<T>) {
        if self
            .items
            .last()
            .is_none_or(|last| last.range <= region.range)
        {
            self.push_tail(region);
        } else {
            let index = self.items.partition_point(|r| r.range < region.range);
            let new_end = region.range.end_row;
            self.items.insert(index, region);
            let prev = index
                .checked_sub(1)
                .map_or(0, |p| self.prefix_max_end_row[p]);
            let cur = prev.max(new_end);
            self.prefix_max_end_row.insert(index, cur);
            for slot in &mut self.prefix_max_end_row[index + 1..] {
                if *slot >= cur {
                    break;
                }
                *slot = cur;
            }
        }
    }

    fn edit(
        &mut self,
        range: Range,
        mut patch: impl FnMut(&T) -> Option<T>,
        mut hit: impl FnMut(Range),
    ) {
        let upper = self
            .items
            .partition_point(|r| r.range.start_row <= range.end_row);
        let tail = self.items.split_off(upper);
        let head = std::mem::take(&mut self.items);
        self.items.reserve(head.len() + tail.len());
        for region in head {
            let Some(inside) = region.range.intersection(range) else {
                self.items.push(region);
                continue;
            };
            hit(inside);
            self.items
                .extend(region.range.around(inside).map(|range| Region {
                    range,
                    value: region.value.clone(),
                }));
            if let Some(value) = patch(&region.value) {
                self.items.push(Region {
                    range: inside,
                    value,
                });
            }
        }
        usual_base::sort::sort_by_key(&mut self.items, |r| r.range);
        self.items.extend(tail);
        self.rebuild_prefix();
    }

    /// The rectangles a file wrote, each with the value these regions (the file's rectangles
    /// applied as operations, which check them) hold at its top-left: so that a workbook read
    /// from its file has the rectangles of the workbook that wrote it, not those the operations
    /// join or split. `None` when they overlap, or one holds nothing.
    pub(crate) fn as_written(&self, written: &[Range]) -> Option<Self> {
        let mut ranges = written.to_vec();
        usual_base::sort::sort(&mut ranges);
        let mut open: Vec<Range> = Vec::new();
        let mut regions = Vec::with_capacity(ranges.len());
        for range in ranges {
            open.retain(|r| r.end_row >= range.start_row);
            if open.iter().any(|r| r.intersection(range).is_some()) {
                return None;
            }
            open.push(range);
            let top_left = CellRef {
                row: range.start_row,
                col: range.start_col,
            };
            regions.push(Region {
                range,
                value: self.get(top_left)?.clone(),
            });
        }
        Some(Self::from_sorted(regions))
    }

    pub(crate) fn entries(&self) -> Vec<(CellRef, T)> {
        let mut entries = Vec::new();
        for Region { range, value } in &self.items {
            for row in range.start_row..=range.end_row {
                for col in range.start_col..=range.end_col {
                    entries.push((CellRef { row, col }, value.clone()));
                }
            }
        }
        usual_base::sort::sort_by_key(&mut entries, |(at, _)| *at);
        entries
    }
}

impl<T: Clone + PartialEq> Regions<T> {
    /// Like [`Self::patch`], then coalesces adjacent rectangles that hold the same value so
    /// cell-by-cell formatting stays compact in memory and in saved files.
    pub(crate) fn patch_merged(
        &mut self,
        range: Range,
        patch: impl FnMut(&T) -> Option<T>,
        fill: Option<T>,
    ) {
        if !self.has_overlap(range) {
            if let Some(value) = fill {
                self.insert_coalesced(Region { range, value });
            }
            return;
        }
        self.patch(range, patch, fill);
    }

    fn insert_coalesced(&mut self, region: Region<T>) {
        // Fast path: merge into an immediately adjacent matching region (above/below or left/right).
        let upper = self
            .items
            .partition_point(|r| r.range.start_row <= region.range.end_row.saturating_add(1));
        let mut i = upper;
        while i > 0 {
            i -= 1;
            if self.prefix_max_end_row[i].saturating_add(1) < region.range.start_row {
                break;
            }
            let existing = &self.items[i];
            if existing.value != region.value {
                continue;
            }
            let a = existing.range;
            let b = region.range;
            let merged = if a.start_col == b.start_col
                && a.end_col == b.end_col
                && (a.end_row.checked_add(1) == Some(b.start_row)
                    || b.end_row.checked_add(1) == Some(a.start_row))
            {
                Some(Range {
                    start_row: a.start_row.min(b.start_row),
                    end_row: a.end_row.max(b.end_row),
                    ..a
                })
            } else if a.start_row == b.start_row
                && a.end_row == b.end_row
                && (a.end_col.checked_add(1) == Some(b.start_col)
                    || b.end_col.checked_add(1) == Some(a.start_col))
            {
                Some(Range {
                    start_col: a.start_col.min(b.start_col),
                    end_col: a.end_col.max(b.end_col),
                    ..a
                })
            } else {
                None
            };
            if let Some(combined) = merged {
                let start_changed =
                    combined.start_row != a.start_row || combined.start_col != a.start_col;
                self.items[i].range = combined;
                if start_changed {
                    let item = self.items.remove(i);
                    let idx = self.items.partition_point(|r| r.range < item.range);
                    self.items.insert(idx, item);
                    self.rebuild_prefix();
                } else {
                    let new_end = combined.end_row;
                    for slot in &mut self.prefix_max_end_row[i..] {
                        if *slot >= new_end {
                            break;
                        }
                        *slot = new_end;
                    }
                }
                return;
            }
        }
        // No adjacent match; insert in sorted order.
        self.insert_sorted(region);
    }
}

/// A range's address: `B3` for one cell, `A1:D20`, `A:C` for whole columns, `2:4` for rows.
pub fn range_a1(range: Range) -> String {
    let whole_columns = range.start_row == 0 && range.end_row == crate::MAX_ROWS - 1;
    let whole_rows = range.start_col == 0 && range.end_col == crate::MAX_COLS - 1;
    if whole_columns && !whole_rows {
        return format!(
            "{}:{}",
            crate::cell::column_name(range.start_col),
            crate::cell::column_name(range.end_col)
        );
    }
    if whole_rows && !whole_columns {
        return format!("{}:{}", range.start_row + 1, range.end_row + 1);
    }
    let start = CellRef {
        row: range.start_row,
        col: range.start_col,
    }
    .to_a1();
    if range.is_single_cell() {
        return start;
    }
    let end = CellRef {
        row: range.end_row,
        col: range.end_col,
    }
    .to_a1();
    format!("{start}:{end}")
}

/// The range an address names: `B3`, `A1:D20` (either corner first), `A:C`, `2:4`, with or
/// without `$`.
///
/// # Errors
///
/// [`Error::InvalidAddress`] when it is not one, [`Error::OutOfBounds`] past the sheet's end.
pub fn parse_range(address: &str) -> Result<Range, Error> {
    let invalid = || Error::InvalidAddress(address.to_owned());
    let plain: String = address.trim().chars().filter(|&c| c != '$').collect();
    let (first, last) = plain.split_once(':').unwrap_or((&plain, &plain));
    let letters = |part: &str| !part.is_empty() && part.chars().all(|c| c.is_ascii_alphabetic());
    let digits = |part: &str| !part.is_empty() && part.chars().all(|c| c.is_ascii_digit());
    let (a, b) = if letters(first) && letters(last) && plain.contains(':') {
        let column = |part: &str| CellRef::from_a1(&format!("{part}1")).map(|at| at.col);
        let (a, b) = (
            column(first).map_err(|_| invalid())?,
            column(last).map_err(|_| invalid())?,
        );
        (
            CellRef { row: 0, col: a },
            CellRef {
                row: crate::MAX_ROWS - 1,
                col: b,
            },
        )
    } else if digits(first) && digits(last) && plain.contains(':') {
        let row = |part: &str| CellRef::from_a1(&format!("A{part}")).map(|at| at.row);
        let (a, b) = (
            row(first).map_err(|_| invalid())?,
            row(last).map_err(|_| invalid())?,
        );
        (
            CellRef { row: a, col: 0 },
            CellRef {
                row: b,
                col: crate::MAX_COLS - 1,
            },
        )
    } else {
        (CellRef::from_a1(first)?, CellRef::from_a1(last)?)
    };
    Ok(Range {
        start_row: a.row.min(b.row),
        start_col: a.col.min(b.col),
        end_row: a.row.max(b.row),
        end_col: a.col.max(b.col),
    })
}
