//! Resolve a displayed `PivotTable` against the same report and filters used by the grid.
use super::{Area, Book, Place, column_names, range_of};
use crate::insert::pivot::{Source, report_data};
use crate::{CellRef, PivotData, PivotSource, PivotTable, Range, Table};

impl Book<'_> {
    fn pivot_candidates(
        &self,
        place: Place,
    ) -> impl Iterator<Item = (&PivotTable, Area, Option<&Table>)> {
        self.sheets[place.sheet]
            .objects
            .insert
            .pivots
            .iter()
            .filter_map(move |pivot| {
                if place.at.row < pivot.anchor.row || place.at.col < pivot.anchor.col {
                    return None;
                }
                let (sheet, range, table) = match &pivot.source {
                    PivotSource::Missing => return None,
                    PivotSource::Range { sheet, range } => (
                        self.sheets.iter().position(|s| s.id == *sheet)?,
                        *range,
                        None,
                    ),
                    PivotSource::Table { table } => {
                        let (sheet, table) =
                            self.sheets.iter().enumerate().find_map(|(i, s)| {
                                s.objects
                                    .tables
                                    .iter()
                                    .find(|t| t.id == *table)
                                    .map(|t| (i, t))
                            })?;
                        (sheet, table.range, Some(table))
                    }
                };
                let Range {
                    start_row,
                    start_col,
                    end_row,
                    end_col,
                } = range;
                let area = self.limit(Area {
                    sheet,
                    first: CellRef {
                        row: start_row,
                        col: start_col,
                    },
                    last: CellRef {
                        row: end_row,
                        col: end_col,
                    },
                });
                Some((pivot, area, table))
            })
    }
    pub(in crate::formula) fn pivot_sources(&self, place: Place) -> impl Iterator<Item = Area> {
        self.pivot_candidates(place).map(|(_, area, _)| area)
    }
    pub(in crate::formula) fn pivot_report(
        &self,
        place: Place,
    ) -> Option<(&PivotTable, PivotData)> {
        self.pivot_candidates(place)
            .find_map(|(pivot, area, table)| {
                let read = |at| {
                    self.value(Place {
                        sheet: area.sheet,
                        at,
                    })
                };
                let range = range_of(area);
                let fields = table.map_or_else(
                    || {
                        (range.start_col..=range.end_col)
                            .map(|col| {
                                let label = crate::objects::value_text(&read(CellRef {
                                    row: range.start_row,
                                    col,
                                }));
                                if label.is_empty() {
                                    format!("Column {}", col - range.start_col + 1)
                                } else {
                                    label
                                }
                            })
                            .collect()
                    },
                    |table| column_names(table, &self.sheets[area.sheet], read),
                );
                let source = Source {
                    sheet: area.sheet,
                    range,
                    header: table.is_none_or(|t| t.has_header),
                    fields,
                };
                let data = report_data(self.sheets, pivot, source, read).ok()?;
                let cols = if pivot.columns.is_empty() {
                    usize::from(!pivot.rows.is_empty()) + pivot.measures.len()
                } else {
                    1 + (data.column_labels.len() + 1) * pivot.measures.len().max(1)
                };
                let rows = 2
                    + usize::from(!pivot.columns.is_empty())
                    + data.row_items.len()
                    + pivot.filters.len()
                    + usize::from(!pivot.filters.is_empty());
                (((place.at.col - pivot.anchor.col) as usize) < cols.max(2)
                    && ((place.at.row - pivot.anchor.row) as usize) < rows)
                    .then_some((pivot, data))
            })
    }
}
