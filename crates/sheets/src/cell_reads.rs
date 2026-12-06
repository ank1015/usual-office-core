//! Narrow reads of a sheet's cells, for an app that keeps a copy of them in step with edits
//! instead of reading the whole sheet again: the cells of an area, and the cells whose values
//! formulas work out (the only ones that can change outside what an edit reports it changed).

use crate::formula::Place;
use crate::{CellRef, CellView, Error, Range, Workbook};

/// Up to this many rows, an area is read row by row; a taller one in one pass over its rows.
const ROW_BY_ROW: u32 = 4096;

impl Workbook {
    /// The cells of an area of a sheet as [`Workbook::cells`] gives them: those with an input
    /// and those showing a spilled value, in row and then column order.
    ///
    /// # Errors
    ///
    /// [`Error::UnknownSheet`] when no sheet has the ID.
    pub fn cells_in(&self, sheet: &str, area: Range) -> Result<Vec<CellView>, Error> {
        let index = self.sheet_index(sheet)?;
        let inputs = &self.sheets[index].cells;
        let mut cells = Vec::new();
        let mut take = |(&at, input): (&CellRef, &String)| {
            if at.col >= area.start_col && at.col <= area.end_col {
                cells.push(self.view(Place { sheet: index, at }, input));
            }
        };
        if area.end_row.saturating_sub(area.start_row) < ROW_BY_ROW {
            for row in area.start_row..=area.end_row {
                let first = CellRef {
                    row,
                    col: area.start_col,
                };
                let last = CellRef {
                    row,
                    col: area.end_col,
                };
                inputs.range(first..=last).for_each(&mut take);
            }
        } else {
            let first = CellRef {
                row: area.start_row,
                col: 0,
            };
            let last = CellRef {
                row: area.end_row,
                col: u32::MAX,
            };
            inputs.range(first..=last).for_each(&mut take);
        }
        self.add_spilled(index, Some(area), &mut cells);
        Ok(cells)
    }

    /// The cells of a sheet whose values formulas work out, as [`Workbook::cells`] gives them:
    /// those with a formula and those showing a spilled value, in row and then column order.
    /// An edit can change what these show anywhere; other cells change only where it says
    /// ([`crate::Changed`]).
    ///
    /// # Errors
    ///
    /// [`Error::UnknownSheet`] when no sheet has the ID.
    pub fn computed_cells(&self, sheet: &str) -> Result<Vec<CellView>, Error> {
        let index = self.sheet_index(sheet)?;
        let inputs = &self.sheets[index].cells;
        let mut cells: Vec<CellView> = self
            .formulas
            .formula_cells(index)
            .filter_map(|at| {
                let input = inputs.get(&at)?;
                Some(self.view(Place { sheet: index, at }, input))
            })
            .collect();
        self.add_spilled(index, None, &mut cells);
        Ok(cells)
    }

    /// Adds the spilled values (in `area`, when given) to cells in order, keeping the order.
    fn add_spilled(&self, sheet: usize, area: Option<Range>, cells: &mut Vec<CellView>) {
        let spilled = self.formulas.spilled_cells(sheet);
        let id = &self.sheets[sheet].id;
        let before = cells.len();
        cells.extend(
            spilled
                .into_iter()
                .filter(|(at, _)| area.is_none_or(|area| area.has(*at)))
                .filter_map(|(at, _)| self.cell(id, at.row, at.col).ok().flatten()),
        );
        if cells.len() > before {
            cells.sort_by_key(|cell| (cell.row, cell.col));
        }
    }
}
