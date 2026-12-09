//! Moves cells and their references for both a border drag and a clipboard cut.

use crate::formula::retarget_moved_input;
use crate::sheet::Sheet;
use crate::{CellRef, Error, InsertShift, MAX_INPUT_LEN, Range, Workbook};

use super::clipboard::{Placement, destination};

impl Workbook {
    pub(crate) fn move_range(
        &mut self,
        source: &str,
        sources: &[Range],
        target: &str,
        at: CellRef,
        insert: Option<InsertShift>,
    ) -> Result<(), Error> {
        let from = self.sheet_index(source)?;
        let to = self.sheet_index(target)?;
        let (mut placements, area) = move_placements(sources, at, self.sheets[from].bounds())?;
        if !self.sheets[to].bounds().contains(area) {
            return Err(Error::Bounds("the move must fit on the destination sheet"));
        }
        if from == to && sources == [area] {
            return Ok(());
        }
        let mut next = self.clone();
        if let Some(shift) = insert {
            if from == to {
                for place in &mut placements {
                    place.source = source_after_insert(place.source, area, shift)?;
                }
            }
            next.shift_cells(target, area, shift == InsertShift::Right, true)?;
        }
        next.relocate_ranges(from, to, &placements, area)?;
        *self = next;
        Ok(())
    }

    fn relocate_ranges(
        &mut self,
        from: usize,
        to: usize,
        placements: &[Placement],
        area: Range,
    ) -> Result<(), Error> {
        let source = self.sheets[from].id.clone();
        let target = self.sheets[to].id.clone();
        let source_place = |at| {
            placements
                .iter()
                .find(|place| place.source.has(at))
                .map(|place| place.cell(at))
        };
        let merges = moved_merges(&self.sheets[from], placements)?;
        let source_contains =
            |merge| from == to && placements.iter().any(|place| place.source.contains(merge));
        let preserve = |merge: Range| {
            area.start_row == area.end_row
                && area.start_col == area.end_col
                && area.start_row == merge.start_row
                && area.start_col == merge.start_col
        };
        if self.sheets[to].merges.iter().any(|&merge| {
            area.intersection(merge).is_some()
                && !source_contains(merge)
                && !area.contains(merge)
                && !preserve(merge)
        }) {
            return Err(Error::InvalidMerge);
        }
        let source_headers = self.sheets[from].table_headers().any(|header| {
            placements
                .iter()
                .any(|place| place.source.intersection(header).is_some())
        });
        let target_headers = self.sheets[to]
            .table_headers()
            .any(|header| area.intersection(header).is_some());
        if source_headers || target_headers {
            return Err(Error::InvalidTable(
                "a range move cannot overwrite a table header",
            ));
        }

        let source_guarded = self.guarded(&self.sheets[from]);
        let target_guarded = self.guarded(&self.sheets[to]);
        let snapshots = placements
            .iter()
            .map(|place| self.copy_range(&source, place.source))
            .collect::<Result<Vec<_>, _>>()?;
        self.sheets[to]
            .merges
            .retain(|&merge| !area.contains(merge) || preserve(merge));
        for place in placements {
            self.sheets[from]
                .merges
                .retain(|&merge| !place.source.contains(merge));
            self.sheets[from].clear_moved_cells(place.source, source_guarded)?;
            self.set_data_validation(&source, place.source, None)?;
        }
        self.sheets[to].clear_moved_cells(area, target_guarded)?;
        self.set_data_validation(&target, area, None)?;
        self.sheets[to].merges.extend(merges);
        usual_ooxml::sort::sort(&mut self.sheets[to].merges);
        for (place, snapshot) in placements.iter().zip(snapshots) {
            self.paste_range_format(&target, &snapshot, place)?;
            for validation in snapshot.validations {
                self.set_data_validation(
                    &target,
                    place.range(validation.range),
                    Some(validation.rule),
                )?;
            }
            for cell in snapshot.cells {
                let at = place.cell(CellRef {
                    row: cell.row,
                    col: cell.col,
                });
                let sheet = &mut self.sheets[to];
                sheet.cells.insert(at, cell.input.into());
                if let Some(link) = cell.link {
                    sheet.objects.links.insert(at, link);
                }
            }
        }
        self.move_cell_annotations(from, to, area, source_place);
        if from == to {
            self.sheets[from]
                .objects
                .insert
                .relocate_pictures(|at| source_place(at).or_else(|| (!area.has(at)).then_some(at)));
        }
        self.retarget_move_references(from, to, placements, area)?;
        self.formulas.sheets_changed(&self.sheets);
        self.refresh_pivot_sources();
        Ok(())
    }

    fn retarget_move_references(
        &mut self,
        from: usize,
        to: usize,
        placements: &[Placement],
        area: Range,
    ) -> Result<(), Error> {
        let source = &self.sheets[from].id;
        let target = &self.sheets[to].id;
        let references = placements
            .iter()
            .map(|place| {
                (
                    place.source,
                    CellRef {
                        row: place.target.start_row,
                        col: place.target.start_col,
                    },
                )
            })
            .collect::<Vec<_>>();
        let source_name = self.sheets[from].name.clone();
        let target_name = self.sheets[to].name.clone();
        let rewrite = |input: &str, before, after| {
            retarget_moved_input(
                input,
                &references,
                &source_name,
                &target_name,
                before,
                after,
            )
        };
        let names = self.names_after_reference_move(
            source,
            |definition| {
                rewrite(
                    &definition.refers_to,
                    definition.sheet == *source,
                    definition.sheet == *target,
                )
            },
            |at| {
                if from != to {
                    return None;
                }
                placements
                    .iter()
                    .find(|place| place.source.has(at))
                    .map(|place| place.cell(at))
            },
        )?;

        for (index, sheet) in self.sheets.iter_mut().enumerate() {
            for (&at, input) in sheet
                .cells
                .iter_mut()
                .filter(|(_, input)| input.starts_with('='))
            {
                let moved = index == to && area.has(at);
                if let Some(next) = rewrite(input, index == from || moved, index == to) {
                    let len = next.chars().count();
                    if len > MAX_INPUT_LEN {
                        return Err(Error::InputTooLong { len });
                    }
                    *input = next.into();
                }
            }
        }
        self.update_name_references(names);
        Ok(())
    }

    fn move_cell_annotations(
        &mut self,
        from: usize,
        to: usize,
        area: Range,
        place: impl Fn(CellRef) -> Option<CellRef>,
    ) {
        let source = &mut self.sheets[from].objects;
        let notes = source
            .notes
            .extract_if(.., |at, _| place(*at).is_some())
            .filter_map(|(at, text)| Some((place(at)?, text)))
            .collect::<Vec<_>>();
        let comments = source
            .comments
            .extract_if(.., |thread| {
                let Some(at) = place(CellRef {
                    row: thread.row,
                    col: thread.col,
                }) else {
                    return false;
                };
                thread.row = at.row;
                thread.col = at.col;
                true
            })
            .collect::<Vec<_>>();
        let target = &mut self.sheets[to].objects;
        target.notes.retain(|&at, _| !area.has(at));
        target.notes.extend(notes);
        target.comments.retain(|thread| {
            !area.has(CellRef {
                row: thread.row,
                col: thread.col,
            })
        });
        target.comments.extend(comments);
    }
}

impl Sheet {
    fn table_headers(&self) -> impl Iterator<Item = Range> + '_ {
        self.objects
            .tables
            .iter()
            .filter(|table| table.has_header)
            .map(|table| Range {
                end_row: table.range.start_row,
                ..table.range
            })
    }

    fn clear_moved_cells(&mut self, range: Range, protected: bool) -> Result<(), Error> {
        self.cells.retain(|&at, _| !range.has(at));
        self.cached.retain(|&at, _| !range.has(at));
        self.objects.links.retain(|&at, _| !range.has(at));
        self.clear_format(range, protected)?;
        self.set_borders(range, super::no_borders())
    }
}

pub(crate) fn move_destination(
    sources: &[Range],
    at: CellRef,
    bounds: Range,
) -> Result<Range, Error> {
    Ok(move_placements(sources, at, bounds)?.1)
}

/// Visible row bands keep their order and pack consecutively at the destination.
fn move_placements(
    sources: &[Range],
    at: CellRef,
    bounds: Range,
) -> Result<(Vec<Placement>, Range), Error> {
    let Some(first) = sources.first() else {
        return Err(Error::Bounds("a move must contain a range"));
    };
    let mut row = at.row;
    let mut previous_end = None;
    let mut placements = Vec::with_capacity(sources.len());
    for &source in sources {
        source.check()?;
        if !bounds.contains(source)
            || source.start_col != first.start_col
            || source.end_col != first.end_col
            || previous_end.is_some_and(|end| source.start_row <= end)
        {
            return Err(Error::Bounds(
                "the moved ranges must be ordered bands on the source sheet",
            ));
        }
        let target = destination(source, CellRef { row, col: at.col })?;
        placements.push(Placement { source, target });
        row = target.end_row + 1;
        previous_end = Some(source.end_row);
    }
    let area = Range {
        start_row: at.row,
        end_row: row - 1,
        ..placements[0].target
    };
    Ok((placements, area))
}

fn moved_merges(sheet: &Sheet, placements: &[Placement]) -> Result<Vec<Range>, Error> {
    sheet
        .merges
        .iter()
        .filter_map(|&merge| {
            placements
                .iter()
                .find(|place| place.source.intersection(merge).is_some())
                .map(|place| {
                    if place.source.contains(merge) {
                        Ok(place.range(merge))
                    } else {
                        Err(Error::InvalidMerge)
                    }
                })
        })
        .collect()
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
