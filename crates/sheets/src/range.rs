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
    /// The row-major map interval between the corners of a checked rectangle.
    /// Entries between its first and last rows still need a column check.
    pub(crate) fn cell_bounds(self) -> std::ops::RangeInclusive<CellRef> {
        CellRef {
            row: self.start_row,
            col: self.start_col,
        }..=CellRef {
            row: self.end_row,
            col: self.end_col,
        }
    }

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
#[derive(Debug, Clone, PartialEq)]
pub(crate) struct Regions<T>(pub(crate) Vec<Region<T>>);

impl<T> Default for Regions<T> {
    fn default() -> Self {
        Self(Vec::new())
    }
}

impl<T: Clone> Regions<T> {
    pub(crate) fn get(&self, at: CellRef) -> Option<&T> {
        let end = self.0.partition_point(|r| r.range.start_row <= at.row);
        self.0[..end]
            .iter()
            .rev()
            .find(|r| r.range.has(at))
            .map(|r| &r.value)
    }

    pub(crate) fn clip(&mut self, bounds: Range) {
        self.0.retain_mut(|r| {
            if let Some(inside) = r.range.intersection(bounds) {
                r.range = inside;
                true
            } else {
                false
            }
        });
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

    pub(crate) fn patch(&mut self, range: Range, patch: impl Fn(&T) -> Option<T>, fill: Option<T>) {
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
            self.0.extend(uncovered.into_iter().map(|range| Region {
                range,
                value: value.clone(),
            }));
            usual_ooxml::sort::sort_by_key(&mut self.0, |r| r.range);
        }
    }

    fn has_overlap(&self, range: Range) -> bool {
        let upper = self
            .0
            .partition_point(|r| r.range.start_row <= range.end_row);
        self.0[..upper]
            .iter()
            .rev()
            .any(|r| r.range.intersection(range).is_some())
    }

    fn insert_sorted(&mut self, region: Region<T>) {
        if self.0.last().is_none_or(|last| last.range <= region.range) {
            self.0.push(region);
        } else {
            let index = self.0.partition_point(|r| r.range < region.range);
            self.0.insert(index, region);
        }
    }

    fn edit(&mut self, range: Range, patch: impl Fn(&T) -> Option<T>, mut hit: impl FnMut(Range)) {
        let upper = self
            .0
            .partition_point(|r| r.range.start_row <= range.end_row);
        let tail = self.0.split_off(upper);
        let head = std::mem::take(&mut self.0);
        self.0.reserve(head.len() + tail.len());
        for region in head {
            let Some(inside) = region.range.intersection(range) else {
                self.0.push(region);
                continue;
            };
            hit(inside);
            self.0
                .extend(region.range.around(inside).map(|range| Region {
                    range,
                    value: region.value.clone(),
                }));
            if let Some(value) = patch(&region.value) {
                self.0.push(Region {
                    range: inside,
                    value,
                });
            }
        }
        usual_ooxml::sort::sort_by_key(&mut self.0, |r| r.range);
        self.0.extend(tail);
    }

    /// The rectangles a file wrote, each with the value these regions (the file's rectangles
    /// applied as operations, which check them) hold at its top-left: so that a workbook read
    /// from its file has the rectangles of the workbook that wrote it, not those the operations
    /// join or split. `None` when they overlap, or one holds nothing.
    pub(crate) fn as_written(&self, written: &[Range]) -> Option<Self> {
        let mut ranges = written.to_vec();
        usual_ooxml::sort::sort(&mut ranges);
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
        Some(Self(regions))
    }

    pub(crate) fn entries(&self) -> Vec<(CellRef, T)> {
        let mut entries = Vec::new();
        for Region { range, value } in &self.0 {
            for row in range.start_row..=range.end_row {
                for col in range.start_col..=range.end_col {
                    entries.push((CellRef { row, col }, value.clone()));
                }
            }
        }
        usual_ooxml::sort::sort_by_key(&mut entries, |(at, _)| *at);
        entries
    }
}

impl<T: Clone + PartialEq> Regions<T> {
    /// Like [`Self::patch`], then coalesces adjacent rectangles that hold the same value so
    /// cell-by-cell formatting stays compact in memory and in saved files.
    pub(crate) fn patch_merged(
        &mut self,
        range: Range,
        patch: impl Fn(&T) -> Option<T>,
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
            .0
            .partition_point(|r| r.range.start_row <= region.range.end_row.saturating_add(1));
        for i in (0..upper).rev() {
            let existing = &self.0[i];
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
                self.0[i].range = combined;
                if start_changed {
                    let item = self.0.remove(i);
                    self.insert_sorted(item);
                }
                return;
            }
        }
        // No adjacent match; insert in sorted order.
        self.insert_sorted(region);
    }
}
