//! Transfers the contents of a cell range and rewrites references to its new location.

use crate::formula::relocated_input;
use crate::sheet::Sheet;
use crate::{CellRef, Error, InsertShift, MAX_INPUT_LEN, Range, Workbook};

use super::clipboard::{Placement, destination};

impl Workbook {
    /// Moves a rectangular snapshot, then rebuilds formulas with references to its new place.
    /// A tentative workbook keeps the change atomic, including a possible structural insertion.
    pub(crate) fn move_range(
        &mut self,
        id: &str,
        mut source: Range,
        at: CellRef,
        insert: Option<InsertShift>,
    ) -> Result<(), Error> {
        let target = destination(source, at)?;
        let index = self.sheet_index(id)?;
        if source == target {
            return Ok(());
        }
        let mut next = self.clone();
        if let Some(shift) = insert {
            source = source_after_insert(source, target, shift)?;
            next.shift_cells(id, target, shift == InsertShift::Right, true)?;
        }
        next.relocate_range(index, source, target)?;
        *self = next;
        Ok(())
    }

    fn relocate_range(&mut self, index: usize, source: Range, target: Range) -> Result<(), Error> {
        let id = self.sheets[index].id.clone();
        let name = self.sheets[index].name.to_lowercase();
        let place = Placement { source, target };
        let sheet = &self.sheets[index];
        if sheet.merges.iter().any(|merge| {
            !source.contains(*merge)
                && (source.intersection(*merge).is_some()
                    || (target.intersection(*merge).is_some() && !target.contains(*merge)))
        }) {
            return Err(Error::InvalidMerge);
        }
        if sheet
            .objects
            .tables
            .iter()
            .filter(|table| table.has_header)
            .any(|table| {
                let header = Range {
                    end_row: table.range.start_row,
                    ..table.range
                };
                source.intersection(header).is_some() || target.intersection(header).is_some()
            })
        {
            return Err(Error::InvalidTable(
                "a range move cannot overwrite a table header",
            ));
        }
        let snapshot = self.copy_range(&id, source)?;
        let names = self.names_after_reference_move(
            &id,
            |definition| {
                relocated_input(&definition.refers_to, source, target, |qualified| {
                    qualified.map_or(definition.sheet == id, |sheet| sheet == name)
                })
            },
            |anchor| {
                Some(if source.has(anchor) {
                    place.cell(anchor)
                } else {
                    anchor
                })
            },
        )?;
        self.sheets[index].clear_for_range_move(&place)?;
        self.paste_range_format(&id, &snapshot, &place)?;
        self.set_data_validation(&id, source, None)?;
        self.set_data_validation(&id, target, None)?;
        for validation in snapshot.validations {
            self.set_data_validation(&id, place.range(validation.range), Some(validation.rule))?;
        }
        for cell in snapshot.cells {
            let at = place.cell(CellRef {
                row: cell.row,
                col: cell.col,
            });
            let sheet = &mut self.sheets[index];
            sheet.cells.insert(at, cell.input);
            if let Some(link) = cell.link {
                sheet.objects.links.insert(at, link);
            }
        }
        for (sheet_index, sheet) in self.sheets.iter_mut().enumerate() {
            for input in sheet
                .cells
                .values_mut()
                .filter(|input| input.starts_with('='))
            {
                if let Some(next) = relocated_input(input, source, target, |qualified| {
                    qualified.map_or(sheet_index == index, |sheet| sheet == name)
                }) {
                    let len = next.chars().count();
                    if len > MAX_INPUT_LEN {
                        return Err(Error::InputTooLong { len });
                    }
                    *input = next;
                }
            }
        }
        self.update_name_references(names);
        self.formulas.sheets_changed(&self.sheets);
        self.refresh_pivot_sources();
        Ok(())
    }
}

impl Sheet {
    /// Clears the cells that the snapshot replaces and moves metadata with their addresses.
    fn clear_for_range_move(&mut self, place: &Placement) -> Result<(), Error> {
        let Placement { source, target } = *place;
        self.cells
            .retain(|&at, _| !source.has(at) && !target.has(at));
        self.objects
            .links
            .retain(|&at, _| !source.has(at) && !target.has(at));
        self.clear_format(source)?;
        self.set_borders(source, super::no_borders())?;
        self.merges.retain_mut(|merge| {
            if source.contains(*merge) {
                *merge = place.range(*merge);
                true
            } else {
                !target.contains(*merge)
            }
        });
        self.merges.sort_unstable();
        let keep = |at| {
            if source.has(at) {
                Some(place.cell(at))
            } else if target.has(at) {
                None
            } else {
                Some(at)
            }
        };
        self.objects.notes = std::mem::take(&mut self.objects.notes)
            .into_iter()
            .filter_map(|(at, text)| keep(at).map(|at| (at, text)))
            .collect();
        self.objects.comments.retain_mut(|thread| {
            let Some(at) = keep(CellRef {
                row: thread.row,
                col: thread.col,
            }) else {
                return false;
            };
            thread.row = at.row;
            thread.col = at.col;
            true
        });
        self.objects.insert.relocate_pictures(keep);
        Ok(())
    }
}

/// An insertion can shift all of the source, or leave it alone. It cannot split the source
/// rectangle, since the drop moves it as one unit.
fn source_after_insert(source: Range, target: Range, shift: InsertShift) -> Result<Range, Error> {
    let orient = |range: Range| {
        if shift == InsertShift::Right {
            range.transpose()
        } else {
            range
        }
    };
    let source = orient(source);
    let target = orient(target);
    if source.end_row < target.start_row
        || source.start_col > target.end_col
        || source.end_col < target.start_col
    {
        return Ok(orient(source));
    }
    if source.start_row < target.start_row
        || source.start_col < target.start_col
        || source.end_col > target.end_col
    {
        return Err(Error::Bounds("the insertion cannot split the moved cells"));
    }
    let distance = target.end_row - target.start_row + 1;
    let moved = orient(Range {
        start_row: source.start_row + distance,
        end_row: source.end_row + distance,
        ..source
    });
    moved.check().map_err(|_| Error::CellsOffSheet)?;
    Ok(moved)
}
