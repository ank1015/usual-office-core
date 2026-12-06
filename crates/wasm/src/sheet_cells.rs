//! The cells of the sheet an editor has open, kept in step with edits. The app reads the whole
//! sheet once; after an edit only what changed on it crosses to JavaScript: the cells of the
//! areas the edit changed, and the formulas' cells whose results changed anywhere on it.
use std::collections::BTreeMap;

use serde::Serialize;
use usual_sheets::{CellRef, CellView, Changed, Range, Workbook};

/// Past this many areas, they are read as the one rectangle around them.
const MAX_AREAS: usize = 64;

#[derive(Debug)]
pub struct OpenCells {
    sheet: String,
    /// The formulas' cells (and spilled values) as last read, by place.
    computed: BTreeMap<CellRef, CellView>,
    /// Anything on the sheet may have changed: read it whole again.
    whole: bool,
    /// The areas whose inputs or formats changed since the last read.
    areas: Vec<Range>,
    /// Something changed since the last read, so formulas' results may have.
    recalculated: bool,
}

/// What changed on the open sheet since it was last read.
#[derive(Debug, Serialize)]
pub struct CellChanges {
    /// The cells of these areas are now `cells` in them, and only those.
    areas: Vec<Range>,
    /// The cells of `areas`, and the formulas' cells elsewhere that show something new, in row
    /// and then column order.
    cells: Vec<CellView>,
    /// Places outside `areas` that showed a value (a spilled one) and are now empty.
    removed: Vec<CellRef>,
}

fn contains(area: &Range, at: CellRef) -> bool {
    at.row >= area.start_row
        && at.row <= area.end_row
        && at.col >= area.start_col
        && at.col <= area.end_col
}

fn around(a: Range, b: Range) -> Range {
    Range {
        start_row: a.start_row.min(b.start_row),
        start_col: a.start_col.min(b.start_col),
        end_row: a.end_row.max(b.end_row),
        end_col: a.end_col.max(b.end_col),
    }
}

fn by_place(cells: Vec<CellView>) -> BTreeMap<CellRef, CellView> {
    cells
        .into_iter()
        .map(|cell| {
            let at = CellRef {
                row: cell.row,
                col: cell.col,
            };
            (at, cell)
        })
        .collect()
}

impl OpenCells {
    /// Starts following a sheet, given what its formulas' cells show now.
    pub fn new(sheet: &str, computed: Vec<CellView>) -> Self {
        Self {
            sheet: sheet.to_owned(),
            computed: by_place(computed),
            whole: false,
            areas: Vec::new(),
            recalculated: false,
        }
    }

    /// Notes what an applied change changed.
    pub fn changed(&mut self, changed: &Changed) {
        self.recalculated = true;
        for change in changed.on.iter().filter(|c| c.sheet == self.sheet) {
            // Protection hides formulas: every formula's cell may show its input differently.
            if change.all || change.parts.iter().any(|part| part == "protection") {
                self.whole = true;
            }
            if let Some(area) = change.cells {
                self.areas.push(area);
            }
        }
        if self.areas.len() > MAX_AREAS
            && let Some(all) = self.areas.iter().copied().reduce(around)
        {
            self.areas = vec![all];
        }
    }

    /// Formulas may give something new (the clock moved on).
    pub fn recalculated(&mut self) {
        self.recalculated = true;
    }

    /// Anything may have changed, by a means that does not say what.
    pub fn invalidate(&mut self) {
        self.whole = true;
    }

    /// Whether the sheet must be read whole again.
    pub fn whole(&self) -> bool {
        self.whole
    }

    /// What changed since the last read, or `None` when nothing could have. The sheet must not
    /// need reading whole (`whole`).
    ///
    /// # Errors
    ///
    /// When the sheet is gone.
    pub fn read(&mut self, book: &Workbook) -> Result<Option<CellChanges>, usual_sheets::Error> {
        debug_assert!(!self.whole, "read whole");
        if !self.recalculated && self.areas.is_empty() {
            return Ok(None);
        }
        let mut areas = std::mem::take(&mut self.areas);
        areas.sort_by_key(|a| (a.start_row, a.start_col, a.end_row, a.end_col));
        areas.dedup();
        let mut cells = Vec::new();
        for area in &areas {
            cells.extend(book.cells_in(&self.sheet, *area)?);
        }
        let inside = |at: CellRef| areas.iter().any(|area| contains(area, at));
        let now = by_place(book.computed_cells(&self.sheet)?);
        let removed = self
            .computed
            .keys()
            .copied()
            .filter(|at| !now.contains_key(at) && !inside(*at))
            .collect();
        cells.extend(
            now.iter()
                .filter(|(at, view)| !inside(**at) && self.computed.get(at) != Some(view))
                .map(|(_, view)| view.clone()),
        );
        cells.sort_by_key(|cell| (cell.row, cell.col));
        cells.dedup_by_key(|cell| (cell.row, cell.col));
        self.computed = now;
        self.recalculated = false;
        Ok(Some(CellChanges {
            areas,
            cells,
            removed,
        }))
    }
}
