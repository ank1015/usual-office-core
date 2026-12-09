//! Inserting and deleting rows, columns and cells: everything on the sheet moves with its
//! cells. Work is done on rows; columns are the rows of the transposed sheet.

use crate::range::{Region, Regions};
use crate::sheet::Sheet;
use crate::{CellRef, Error, MAX_COLS, MAX_ROWS, Range};

/// Rows (or columns) put in or taken out.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Shift {
    /// `count` new ones before `at`.
    Insert { at: u32, count: u32 },
    /// From `start` to `end`, both included.
    Delete { start: u32, end: u32 },
}

impl Shift {
    /// Where one at `index` goes, or `None` when it is deleted. Past the limits after an
    /// insertion is the caller's to check.
    pub(crate) fn index(self, index: u32) -> Option<u32> {
        match self {
            Self::Insert { at, count } => Some(if index >= at { index + count } else { index }),
            Self::Delete { start, end } => {
                if index < start {
                    Some(index)
                } else if index > end {
                    Some(index - (end - start + 1))
                } else {
                    None
                }
            }
        }
    }

    /// Where the span from `first` to `last` goes: it grows when the insertion is inside it,
    /// shrinks when some of it is deleted, and is `None` when all of it is.
    pub(crate) fn span(self, first: u32, last: u32) -> Option<(u32, u32)> {
        match self {
            Self::Insert { at, count } => Some(if first >= at {
                (first + count, last + count)
            } else if last >= at {
                (first, last + count)
            } else {
                (first, last)
            }),
            Self::Delete { start, end } => {
                let n = end - start + 1;
                if last < start {
                    Some((first, last))
                } else if first > end {
                    Some((first - n, last - n))
                } else if first >= start && last <= end {
                    None
                } else {
                    Some((
                        if first < start { first } else { start },
                        if last > end { last - n } else { start - 1 },
                    ))
                }
            }
        }
    }

    /// The first row that moves or goes.
    fn first(self) -> u32 {
        match self {
            Self::Insert { at, .. } => at,
            Self::Delete { start, .. } => start,
        }
    }
}

/// A structural change: rows (or, with `columns`, columns) shift. With `band`, only the cells in
/// those columns (or rows) move, as when cells are inserted or deleted.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct Move {
    pub(crate) columns: bool,
    pub(crate) shift: Shift,
    pub(crate) band: Option<(u32, u32)>,
}

impl Move {
    fn orient(self, range: Range) -> Range {
        if self.columns {
            range.transpose()
        } else {
            range
        }
    }

    fn limit(self) -> u32 {
        if self.columns { MAX_COLS } else { MAX_ROWS }
    }

    /// Whether a range (oriented) covers every row: whole columns stay whole, as a column's
    /// format or rule does in Excel, whatever rows come in or go.
    pub(crate) fn spans_axis(self, oriented: Range) -> bool {
        oriented.start_row == 0 && oriented.end_row >= self.limit() - 1
    }

    fn in_band(self, lo: u32, hi: u32) -> bool {
        self.band
            .is_none_or(|(start, end)| start <= lo && hi <= end)
    }

    /// Where a cell goes, or `None` when it is deleted or pushed past the grid.
    pub(crate) fn cell(self, at: CellRef) -> Option<CellRef> {
        let (row, col) = if self.columns {
            (at.col, at.row)
        } else {
            (at.row, at.col)
        };
        if !self.in_band(col, col) {
            return Some(at);
        }
        let row = self.shift.index(row).filter(|&row| row < self.limit())?;
        Some(if self.columns {
            CellRef {
                row: at.row,
                col: row,
            }
        } else {
            CellRef { row, col: at.col }
        })
    }

    /// Where a merge goes: `Ok(None)` when it goes (wholly deleted, or down to one cell).
    fn merge(self, merge: Range) -> Result<Option<Range>, Error> {
        let r = self.orient(merge);
        if !self.in_band(r.start_col, r.end_col) {
            // A merge partly in the cells that move would be split.
            let (start, end) = self.band.unwrap_or((0, 0));
            if r.start_col <= end && start <= r.end_col && r.end_row >= self.shift.first() {
                return Err(Error::InvalidMerge);
            }
            return Ok(Some(merge));
        }
        let Some((start_row, end_row)) = self.shift.span(r.start_row, r.end_row) else {
            return Ok(None);
        };
        if end_row >= self.limit() {
            return Err(Error::CellsOffSheet);
        }
        let moved = Range {
            start_row,
            end_row,
            ..r
        };
        Ok((!moved.is_single_cell()).then(|| self.orient(moved)))
    }

    /// Moves regions of cells (or, with `edges`, of the lines between them along the moving
    /// axis). `widen` adds to the band's far side: the lines on both sides of a band of cells
    /// move with it.
    fn regions<T: Clone>(self, regions: &mut Regions<T>, edges: bool, widen: u32) {
        let band = self.band.map(|(start, end)| (start, end + widen));
        if edges && let Shift::Delete { start, end } = self.shift {
            // The line above the first deleted row and the one below the last become one: the
            // one below wins where both are set, as each belonged to a cell that stays.
            let line = |row| {
                self.orient(Range {
                    start_row: row,
                    end_row: row,
                    start_col: band.map_or(0, |b| b.0),
                    end_col: band.map_or(u32::MAX, |b| b.1),
                })
            };
            let above: Vec<_> = regions
                .0
                .iter()
                .filter_map(|r| {
                    r.range
                        .intersection(line(start))
                        .map(|inside| (inside, r.value.clone()))
                })
                .collect();
            for (inside, value) in above {
                let mut below = self.orient(inside);
                below.start_row = end + 1;
                below.end_row = end + 1;
                regions.patch(self.orient(below), |v| Some(v.clone()), Some(value));
            }
        }
        let mut moved = Vec::with_capacity(regions.0.len());
        for region in std::mem::take(&mut regions.0) {
            let r = self.orient(region.range);
            let mut inside = Some(r);
            if let Some((start, end)) = band {
                inside = r.intersection(Range {
                    start_col: start,
                    end_col: end,
                    ..r
                });
                let pieces: Vec<Range> = match inside {
                    Some(inner) => outside(r, inner),
                    None => vec![r],
                };
                moved.extend(pieces.into_iter().map(|range| Region {
                    range: self.orient(range),
                    value: region.value.clone(),
                }));
            }
            if let Some(inner) = inside
                && self.spans_axis(inner)
            {
                moved.push(Region {
                    range: self.orient(inner),
                    value: region.value,
                });
            } else if let Some(inner) = inside
                && let Some((start_row, end_row)) = self.shift.span(inner.start_row, inner.end_row)
            {
                moved.push(Region {
                    range: self.orient(Range {
                        start_row,
                        end_row,
                        ..inner
                    }),
                    value: region.value,
                });
            }
        }
        usual_ooxml::sort::sort_by_key(&mut moved, |r| r.range);
        regions.0 = moved;
    }
}

/// The columns of `range` left and right of `inner`, which spans all of its rows.
fn outside(range: Range, inner: Range) -> Vec<Range> {
    let mut pieces = Vec::new();
    if range.start_col < inner.start_col {
        pieces.push(Range {
            end_col: inner.start_col - 1,
            ..range
        });
    }
    if inner.end_col < range.end_col {
        pieces.push(Range {
            start_col: inner.end_col + 1,
            ..range
        });
    }
    pieces
}

impl Sheet {
    /// Moves everything on the sheet. Checked first: refused, it changes nothing.
    pub(crate) fn restructure(&mut self, change: Move) -> Result<(), Error> {
        let areas = self.page_layout.moved_areas(change)?;
        let mut ranges = Vec::new();
        for entry in &self.protection.ranges {
            let pieces = crate::objects::moves::moved_pieces(change, entry.range);
            match pieces.as_slice() {
                [] => {}
                [range] => ranges.push(crate::EditRange {
                    range: *range,
                    ..entry.clone()
                }),
                _ => {
                    return Err(Error::InvalidData(
                        "The shift would split an unlocked range.",
                    ));
                }
            }
        }
        let merges = self
            .merges
            .iter()
            .map(|&m| change.merge(m))
            .collect::<Result<Vec<_>, _>>()?;
        // What is on a cell pushed off the sheet would be lost: an input, a link, a note or a
        // comment. Excel refuses such an insertion.
        let pushed_off =
            |at: CellRef| matches!(change.shift, Shift::Insert { .. }) && change.cell(at).is_none();
        let objects = &self.objects;
        if self.cells.keys().copied().any(pushed_off)
            || objects.links.keys().copied().any(pushed_off)
            || objects.notes.keys().copied().any(pushed_off)
            || objects.comments.iter().any(|thread| {
                pushed_off(CellRef {
                    row: thread.row,
                    col: thread.col,
                })
            })
        {
            return Err(Error::CellsOffSheet);
        }
        let axis = if change.columns {
            &mut self.columns
        } else {
            &mut self.rows
        };
        if change.band.is_none() {
            match change.shift {
                Shift::Insert { at, count } => axis.insert(at, count),
                Shift::Delete { start, end } => axis.delete(start, end),
            }
        }
        self.cells = std::mem::take(&mut self.cells)
            .into_iter()
            .filter_map(|(at, input)| change.cell(at).map(|at| (at, input)))
            .collect();
        self.protection.ranges = ranges;
        self.cached = std::mem::take(&mut self.cached)
            .into_iter()
            .filter_map(|(at, v)| change.cell(at).map(|at| (at, v)))
            .collect();
        self.merges = merges.into_iter().flatten().collect();
        usual_ooxml::sort::sort(&mut self.merges);
        change.regions(&mut self.formats, false, 0);
        let (horizontal, vertical) = if change.columns {
            (&mut self.vertical, &mut self.horizontal)
        } else {
            (&mut self.horizontal, &mut self.vertical)
        };
        // Lines along the moving axis are edges between moving rows; the others are cells' sides.
        change.regions(horizontal, true, 0);
        change.regions(vertical, false, 1);
        let bounds = self.bounds();
        self.page_layout.restructure(change, bounds, areas);
        self.move_outline(change);
        self.formats.clip(bounds);
        self.horizontal.clip(self.horizontal_bounds());
        self.vertical.clip(self.vertical_bounds());
        Ok(())
    }
}
