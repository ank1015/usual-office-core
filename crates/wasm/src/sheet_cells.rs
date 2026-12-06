//! The cells of the sheet an editor has open, kept in step with edits. The app reads the whole
//! sheet once; after an edit only what changed on it crosses to JavaScript: the cells of the
//! areas the edit changed, and the formulas' cells (or spilled regions) whose results changed
//! anywhere on it.
use usual_sheets::{CellRef, CellView, Changed, Range, Workbook};

/// Past this many areas, they are read as the one rectangle around them.
const MAX_AREAS: usize = 64;

#[derive(Debug)]
pub struct OpenCells {
    sheet: String,
    /// Anything on the sheet may have changed: read it whole again.
    whole: bool,
    /// The areas whose inputs or formats changed since the last read.
    areas: Vec<Range>,
    /// Something changed since the last read, so formulas' results may have.
    recalculated: bool,
}

/// Outcome of reading incremental cell changes for the followed sheet.
pub enum ChangesRead {
    /// Nothing on the sheet changed since the last read.
    Unchanged,
    /// The sheet must be read whole again.
    Whole,
    /// Compact JSON payload `{ "areas": [...], "cells": [...compact], "removed": [...] }`.
    Delta(String),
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

impl OpenCells {
    /// Starts following a sheet. The caller must enable recalc tracking on the workbook first.
    pub fn new(sheet: &str) -> Self {
        Self {
            sheet: sheet.to_owned(),
            whole: false,
            areas: Vec::new(),
            recalculated: false,
        }
    }

    /// Notes what an applied change changed.
    pub fn changed(&mut self, changed: &Changed) {
        self.recalculated = true;
        for change in &changed.on {
            if change.sheet != self.sheet {
                continue;
            }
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

    /// Reads what changed since the last read, using the engine's incremental recalc log.
    ///
    /// # Errors
    ///
    /// When the sheet is gone.
    pub fn read(&mut self, book: &mut Workbook) -> Result<ChangesRead, usual_sheets::Error> {
        debug_assert!(!self.whole, "read whole");
        if !self.recalculated && self.areas.is_empty() {
            return Ok(ChangesRead::Unchanged);
        }
        let recalc = book.take_recalc_changes(&self.sheet)?;
        if recalc.all {
            self.whole = true;
            return Ok(ChangesRead::Whole);
        }
        let mut areas = std::mem::take(&mut self.areas);
        self.recalculated = false;
        areas.extend(recalc.spills);
        if areas.len() > MAX_AREAS
            && let Some(all) = areas.iter().copied().reduce(around)
        {
            areas = vec![all];
        }
        areas.sort_by_key(|a| (a.start_row, a.start_col, a.end_row, a.end_col));
        areas.dedup();
        let mut places = recalc.places;
        if areas.is_empty() && places.is_empty() {
            return Ok(ChangesRead::Unchanged);
        }
        let mut cells: Vec<CellView> = Vec::new();
        for area in &areas {
            cells.extend(book.cells_in(&self.sheet, *area)?);
        }
        let mut removed: Vec<CellRef> = Vec::new();
        if !places.is_empty() {
            places.sort_unstable();
            places.dedup();
            let inside = |at: CellRef| areas.iter().any(|area| contains(area, at));
            for at in places {
                if inside(at) {
                    continue;
                }
                match book.cell(&self.sheet, at.row, at.col)? {
                    Some(view) => cells.push(view),
                    None => removed.push(at),
                }
            }
        }
        if areas.is_empty() && cells.is_empty() && removed.is_empty() {
            return Ok(ChangesRead::Unchanged);
        }
        cells.sort_by_key(|cell| (cell.row, cell.col));
        cells.dedup_by_key(|cell| (cell.row, cell.col));
        let areas_json = serde_json::to_string(&areas).expect("areas json");
        let cells_json = Workbook::encode_cells_compact(&cells);
        let removed_json = serde_json::to_string(&removed).expect("removed json");
        let mut out =
            String::with_capacity(areas_json.len() + cells_json.len() + removed_json.len() + 32);
        out.push_str("{\"areas\":");
        out.push_str(&areas_json);
        out.push_str(",\"cells\":");
        out.push_str(&cells_json);
        out.push_str(",\"removed\":");
        out.push_str(&removed_json);
        out.push('}');
        Ok(ChangesRead::Delta(out))
    }
}
