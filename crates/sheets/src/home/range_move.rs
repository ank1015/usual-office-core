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
        if let Some(shift) = insert {
            if from == to {
                for place in &mut placements {
                    place.source = source_after_insert(place.source, area, shift)?;
                }
            }
            // Validate post-insert merges/headers before mutating!
            let columns = shift == InsertShift::Right;
            let (start, end, band) = if columns {
                (area.start_col, area.end_col, (area.start_row, area.end_row))
            } else {
                (area.start_row, area.end_row, (area.start_col, area.end_col))
            };
            let change = crate::structure::Move {
                columns,
                shift: crate::structure::Shift::Insert {
                    at: start,
                    count: end - start + 1,
                },
                band: Some(band),
            };
            let mut post_to_merges = Vec::with_capacity(self.sheets[to].merges.len());
            for &merge in &self.sheets[to].merges {
                if let Some(m) = change.merge(merge)? {
                    post_to_merges.push(m);
                }
            }
            let post_from_merges: &[Range] = if from == to {
                &post_to_merges
            } else {
                &self.sheets[from].merges
            };
            validate_move_merges(
                from,
                to,
                post_from_merges,
                &post_to_merges,
                &placements,
                area,
            )?;
            let post_to_objects = self.sheets[to].objects.moved(change)?;
            let post_from_tables = if from == to {
                &post_to_objects.tables
            } else {
                &self.sheets[from].objects.tables
            };
            validate_move_headers(post_from_tables, &post_to_objects.tables, &placements, area)?;
            self.shift_cells(target, area, columns, true)?;
        }
        self.relocate_ranges(from, to, &placements, area)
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
        let merges = validate_move_merges(
            from,
            to,
            &self.sheets[from].merges,
            &self.sheets[to].merges,
            placements,
            area,
        )?;
        validate_move_headers(
            &self.sheets[from].objects.tables,
            &self.sheets[to].objects.tables,
            placements,
            area,
        )?;
        let preserve = |merge: Range| {
            area.start_row == area.end_row
                && area.start_col == area.end_col
                && area.start_row == merge.start_row
                && area.start_col == merge.start_col
        };

        let snapshots = placements
            .iter()
            .map(|place| self.copy_range(&source, place.source))
            .collect::<Result<Vec<_>, _>>()?;

        // Validate all formula & defined-name rewrites upfront before mutating any sheet!
        let (names, formula_updates) =
            self.plan_retarget_move_references(from, to, placements, area, &snapshots)?;

        let source_guarded = self.guarded(&self.sheets[from]);
        let target_guarded = self.guarded(&self.sheets[to]);
        self.sheets[to]
            .merges
            .retain(|&merge| !area.contains(merge) || preserve(merge));
        for place in placements {
            self.sheets[from]
                .merges
                .retain(|&merge| !place.source.contains(merge));
            self.sheets[from].clear_moved_cells(&mut self.styles, place.source, source_guarded)?;
            self.set_data_validation(&source, place.source, None)?;
        }
        self.sheets[to].clear_moved_cells(&mut self.styles, area, target_guarded)?;
        self.set_data_validation(&target, area, None)?;
        self.sheets[to].merges.extend(merges);
        usual_base::sort::sort(&mut self.sheets[to].merges);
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
                sheet.cells.insert(at, &cell.input);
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
        for (sheet_idx, at, next) in formula_updates {
            self.sheets[sheet_idx].cells.insert(at, &next);
        }
        self.update_name_references(names);
        self.formulas.sheets_changed(&self.sheets);
        self.refresh_pivot_sources();
        Ok(())
    }

    #[allow(clippy::type_complexity)]
    fn plan_retarget_move_references(
        &self,
        from: usize,
        to: usize,
        placements: &[Placement],
        area: Range,
        snapshots: &[super::clipboard::ClipboardRange],
    ) -> Result<
        (
            Vec<crate::formula::NameChange>,
            Vec<(usize, CellRef, String)>,
        ),
        Error,
    > {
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

        let mut updates = Vec::new();
        // Existing formulas that stay in place (not cleared from `from` source ranges or `to` area).
        for (index, sheet) in self.sheets.iter().enumerate() {
            for (at, input) in sheet.cells.formulas_iter() {
                if index == from && placements.iter().any(|p| p.source.has(at)) {
                    continue;
                }
                if index == to && area.has(at) {
                    continue;
                }
                if let Some(next) = rewrite(input, index == from, index == to) {
                    let len = next.chars().count();
                    if len > MAX_INPUT_LEN {
                        return Err(Error::InputTooLong { len });
                    }
                    updates.push((index, at, next));
                }
            }
        }
        // Formulas being moved into `to` (`area`).
        for (place, snapshot) in placements.iter().zip(snapshots) {
            for cell in &snapshot.cells {
                if !cell.input.starts_with('=') {
                    continue;
                }
                let at = place.cell(CellRef {
                    row: cell.row,
                    col: cell.col,
                });
                if let Some(next) = rewrite(&cell.input, true, true) {
                    let len = next.chars().count();
                    if len > MAX_INPUT_LEN {
                        return Err(Error::InputTooLong { len });
                    }
                    updates.push((to, at, next));
                }
            }
        }
        Ok((names, updates))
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
    fn clear_moved_cells(
        &mut self,
        styles: &mut crate::style_table::StyleTable,
        range: Range,
        protected: bool,
    ) -> Result<(), Error> {
        self.cells.clear_range(range);
        self.cached.retain(|&at, _| !range.has(at));
        self.objects.links.retain(|&at, _| !range.has(at));
        self.clear_format(styles, range, protected)?;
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

fn validate_move_merges(
    from: usize,
    to: usize,
    from_merges: &[Range],
    to_merges: &[Range],
    placements: &[Placement],
    area: Range,
) -> Result<Vec<Range>, Error> {
    let merges: Vec<Range> = from_merges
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
        .collect::<Result<_, _>>()?;
    let source_contains =
        |merge| from == to && placements.iter().any(|place| place.source.contains(merge));
    let preserve = |merge: Range| {
        area.start_row == area.end_row
            && area.start_col == area.end_col
            && area.start_row == merge.start_row
            && area.start_col == merge.start_col
    };
    if to_merges.iter().any(|&merge| {
        area.intersection(merge).is_some()
            && !source_contains(merge)
            && !area.contains(merge)
            && !preserve(merge)
    }) {
        return Err(Error::InvalidMerge);
    }
    Ok(merges)
}

fn validate_move_headers(
    from_tables: &[crate::Table],
    to_tables: &[crate::Table],
    placements: &[Placement],
    area: Range,
) -> Result<(), Error> {
    let header_of = |t: &crate::Table| {
        t.has_header.then_some(Range {
            end_row: t.range.start_row,
            ..t.range
        })
    };
    let source_headers = from_tables.iter().filter_map(header_of).any(|header| {
        placements
            .iter()
            .any(|place| place.source.intersection(header).is_some())
    });
    let target_headers = to_tables
        .iter()
        .filter_map(header_of)
        .any(|header| area.intersection(header).is_some());
    if source_headers || target_headers {
        return Err(Error::InvalidTable(
            "a range move cannot overwrite a table header",
        ));
    }
    Ok(())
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
