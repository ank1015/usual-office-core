//! The contents and boundaries of a sheet. Only workbook operations can mutate it.

use std::collections::BTreeMap;

use crate::border::LineEdit;
use crate::cell::CellStr;
use crate::data::ValidationRegions;
use crate::layout::{Axis, MAX_FROZEN};
use crate::objects::Objects;
use crate::range::Regions;
use crate::{
    Border, BorderEdge, BorderLines, BorderPatch, CellFormat, CellRef, Change, Error, FormatPatch,
    FormattedCell, MAX_COLS, MAX_ROWS, MergeHow, PageLayout, Range, SheetLayout,
};

#[derive(Debug, Clone, PartialEq)]
pub(crate) struct Sheet {
    pub(crate) id: String,
    pub(crate) name: String,
    pub(crate) color: Option<String>,
    pub(crate) hidden: bool,
    pub(crate) protection: crate::Protection,
    pub(crate) cells: BTreeMap<CellRef, CellStr>,
    pub(crate) cached: BTreeMap<CellRef, crate::Value>,
    pub(crate) formats: Regions<CellFormat>,
    pub(crate) horizontal: Regions<Border>,
    pub(crate) vertical: Regions<Border>,
    pub(crate) merges: Vec<Range>,
    pub(crate) view: crate::layout::WorksheetView,
    pub(crate) rows: Axis,
    pub(crate) page_layout: PageLayout,
    pub(crate) outlines: Vec<crate::OutlineGroup>,
    pub(crate) validation: ValidationRegions,
    pub(crate) columns: Axis,
    /// Links, comments, the filter, tables and charts.
    pub(crate) objects: Objects,
}

impl Sheet {
    pub(crate) fn new(id: String, name: String) -> Self {
        Self {
            id,
            name,
            color: None,
            hidden: false,
            protection: crate::Protection::default(),
            cells: BTreeMap::new(),
            cached: BTreeMap::new(),
            formats: Regions::default(),
            horizontal: Regions::default(),
            vertical: Regions::default(),
            merges: Vec::new(),
            view: crate::layout::WorksheetView::default(),
            rows: Axis::new(MAX_ROWS),
            page_layout: PageLayout::default(),
            outlines: Vec::new(),
            validation: ValidationRegions::default(),
            columns: Axis::new(MAX_COLS),
            objects: Objects::default(),
        }
    }

    pub(crate) fn set_cell(&mut self, at: CellRef, input: String) -> Result<(), Error> {
        self.check_uncovered(at)?;
        self.cached.remove(&at);
        if input.trim().is_empty() {
            self.cells.remove(&at);
            self.objects.links.remove(&at);
        } else {
            self.cells.insert(at, CellStr::from(input));
        }
        Ok(())
    }

    /// A cell a merge covers, other than its first, holds nothing.
    pub(crate) fn check_uncovered(&self, at: CellRef) -> Result<(), Error> {
        if self
            .merges
            .iter()
            .any(|m| m.has(at) && (at.row, at.col) != (m.start_row, m.start_col))
        {
            return Err(Error::InvalidMerge);
        }
        Ok(())
    }

    pub(crate) fn clear_cells(&mut self, ranges: &[Range]) -> Result<(), Error> {
        for range in ranges {
            range.check()?;
        }
        if let [range] = ranges {
            self.cells
                .extract_if(range.cell_bounds(), |at, _| range.has(*at))
                .for_each(drop);
        } else {
            self.cells
                .retain(|&at, _| !ranges.iter().any(|range| range.has(at)));
        }
        self.cached.retain(|at, _| self.cells.contains_key(at));
        self.objects.insert.clear_pictures(ranges);
        // Clearing a cell takes its link off, as in Sheets.
        self.objects
            .links
            .retain(|&at, _| !ranges.iter().any(|range| range.has(at)));
        Ok(())
    }

    pub(crate) fn set_format(&mut self, range: Range, mut patch: FormatPatch) -> Result<(), Error> {
        range.check()?;
        patch.normalize()?;
        patch.solid_fill_replaces();
        if patch.is_empty() {
            return Ok(());
        }
        let fill = patch.patched(&CellFormat::default());
        if let Some(inside) = range.intersection(self.bounds()) {
            self.formats
                .patch_merged(inside, |format| patch.patched(format), fill);
        }
        Ok(())
    }

    pub(crate) fn clear_format(
        &mut self,
        range: Range,
        preserve_protection: bool,
    ) -> Result<(), Error> {
        range.check()?;
        if preserve_protection {
            self.formats.patch(
                range,
                |old| {
                    let kept = CellFormat {
                        locked: old.locked,
                        hidden: old.hidden,
                        ..Default::default()
                    };
                    (!kept.is_empty()).then_some(kept)
                },
                None,
            );
        } else {
            self.formats.set(range, None);
        }
        Ok(())
    }

    pub(crate) fn set_borders(
        &mut self,
        range: Range,
        mut patch: BorderPatch,
    ) -> Result<(), Error> {
        range.check()?;
        patch.normalize()?;

        // Clip line coordinates, not cell coordinates: a line on the outer edge is shared
        // with the cell just outside the sheet and can be cleared from either side.
        let horizontal = self.horizontal_bounds();
        let vertical = self.vertical_bounds();
        for edit in patch.horizontal(range) {
            apply_line(&mut self.horizontal, horizontal, edit);
        }
        for edit in patch.vertical(range) {
            apply_line(&mut self.vertical, vertical, edit);
        }
        Ok(())
    }

    pub(crate) fn merge(&mut self, range: Range, how: MergeHow) -> Result<(), Error> {
        range.check()?;
        for &existing in &self.merges {
            if existing != range && existing.contains(range) {
                return Ok(());
            }
            if existing.intersection(range).is_some() && !range.contains(existing) {
                return Err(Error::InvalidMerge);
            }
        }
        // Replacing an old merge may yield only one-cell pieces, which are not merges.
        self.merges.retain(|&old| !range.contains(old));
        match how {
            MergeHow::All if !range.is_single_cell() => self.merges.push(range),
            MergeHow::Horizontally if range.start_col < range.end_col => {
                self.merges
                    .extend((range.start_row..=range.end_row).map(|row| Range {
                        start_row: row,
                        end_row: row,
                        ..range
                    }));
            }
            MergeHow::Vertically if range.start_row < range.end_row => {
                self.merges
                    .extend((range.start_col..=range.end_col).map(|col| Range {
                        start_col: col,
                        end_col: col,
                        ..range
                    }));
            }
            _ => return Ok(()),
        }
        usual_ooxml::sort::sort(&mut self.merges);
        self.cells.retain(|&at, _| {
            !range.has(at)
                || match how {
                    MergeHow::All => at.row == range.start_row && at.col == range.start_col,
                    MergeHow::Horizontally => at.col == range.start_col,
                    MergeHow::Vertically => at.row == range.start_row,
                }
        });
        self.cached.retain(|at, _| self.cells.contains_key(at));
        Ok(())
    }

    pub(crate) fn unmerge(&mut self, range: Range) -> Result<(), Error> {
        range.check()?;
        self.merges.retain(|m| m.intersection(range).is_none());
        Ok(())
    }

    pub(crate) fn freeze(&mut self, rows: u32, columns: u32) -> Result<(), Error> {
        if rows > self.rows.count.min(MAX_FROZEN) || columns > self.columns.count.min(MAX_FROZEN) {
            return Err(Error::Bounds(
                "freeze at most 100 rows and columns and no more than the sheet has",
            ));
        }
        self.rows.frozen = rows;
        self.columns.frozen = columns;
        Ok(())
    }

    /// A size an earlier file gave the sheet. Every sheet now has Excel's size, which holds
    /// whatever a smaller one did, so it is only checked.
    pub(crate) fn resize(rows: u32, columns: u32) -> Result<(), Error> {
        if !(1..=MAX_ROWS).contains(&rows) || !(1..=MAX_COLS).contains(&columns) {
            return Err(Error::Bounds(
                "sheet size must be positive and within the engine limits",
            ));
        }
        Ok(())
    }

    pub(crate) fn bounds(&self) -> Range {
        Range::from_size(self.rows.count, self.columns.count)
    }

    pub(crate) fn horizontal_bounds(&self) -> Range {
        Range {
            end_row: self.rows.count,
            ..self.bounds()
        }
    }

    pub(crate) fn vertical_bounds(&self) -> Range {
        Range {
            end_col: self.columns.count,
            ..self.bounds()
        }
    }

    pub(crate) fn formats(&self) -> Vec<FormattedCell> {
        self.formats
            .entries()
            .into_iter()
            .map(|(at, format)| FormattedCell {
                row: at.row,
                col: at.col,
                format,
            })
            .collect()
    }

    pub(crate) fn borders(&self) -> BorderLines {
        fn edges(regions: &Regions<Border>) -> Vec<BorderEdge> {
            regions
                .entries()
                .into_iter()
                .map(|(at, border)| BorderEdge {
                    row: at.row,
                    col: at.col,
                    border,
                })
                .collect()
        }
        BorderLines {
            horizontal: edges(&self.horizontal),
            vertical: edges(&self.vertical),
        }
    }

    pub(crate) fn layout(&self) -> SheetLayout {
        self.describe_layout(true)
    }
    pub(crate) fn manual_layout(&self) -> SheetLayout {
        self.describe_layout(false)
    }
    fn describe_layout(&self, outline: bool) -> SheetLayout {
        SheetLayout {
            view: (self.view != crate::layout::WorksheetView::default()).then_some(self.view),
            row_count: self.rows.count,
            column_count: self.columns.count,
            rows: self.rows.rows(outline),
            columns: self.columns.columns(outline),
            frozen_rows: self.rows.frozen,
            frozen_columns: self.columns.frozen,
        }
    }
}

fn apply_line(lines: &mut Regions<Border>, bounds: Range, edit: LineEdit<'_>) {
    if let Some(inside) = edit.edges.intersection(bounds) {
        match edit.change {
            Change::Keep => (),
            Change::Clear => lines.set(inside, None),
            Change::Set(border) => lines.set(inside, Some(border.clone())),
        }
    }
}
