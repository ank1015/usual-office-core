use super::{ParsedCells, invalid, read_cells};
use crate::range::Region;
use crate::{
    Border, BorderPatch, CellFormat, Change, Error, MergeHow, Op, Range, SheetLayout, Workbook,
};

pub(super) struct Grid {
    pub(super) id: String,
    pub(super) name: String,
    pub(super) color: Option<String>,
    pub(super) hidden: bool,
    pub(super) layout: SheetLayout,
    pub(super) cells: ParsedCells,
    pub(super) formats: Vec<Region<CellFormat>>,
    pub(super) horizontal: Vec<Region<Border>>,
    pub(super) vertical: Vec<Region<Border>>,
    pub(super) merges: Vec<Range>,
}

/// Adds a sheet and its grid state. A hidden sheet is hidden by the caller,
/// once every sheet is in (a workbook always has a visible one).
pub(super) fn read_sheet(
    workbook: &mut Workbook,
    data: Grid,
    hidden: &mut Vec<String>,
) -> Result<(), Error> {
    let id = data.id;
    workbook
        .apply_checked(Op::AddSheet {
            id: id.clone(),
            name: data.name,
        })
        .map_err(invalid)?;
    workbook
        .apply_checked(Op::SetSheetColor {
            sheet: id.clone(),
            color: data.color,
        })
        .map_err(invalid)?;
    if let Some(view) = data.layout.view {
        view.check().map_err(invalid)?;
        workbook.sheet_mut(&id)?.view = view;
    }
    let rows = data.layout.row_count;
    let columns = data.layout.column_count;
    if (rows, columns) != (crate::MAX_ROWS, crate::MAX_COLS) {
        return Err(invalid("a grid must have Excel's row and column counts"));
    }
    let bounds = Range::from_size(rows, columns);
    let horizontal = Range {
        end_row: rows,
        ..bounds
    };
    let vertical = Range {
        end_col: columns,
        ..bounds
    };
    if data.layout.frozen_rows > rows || data.layout.frozen_columns > columns {
        return Err(invalid(
            "more rows or columns are frozen than the sheet has",
        ));
    }
    if data
        .cells
        .fallback
        .iter()
        .any(|cell| cell.row >= rows || cell.col >= columns)
    {
        return Err(invalid("an input is outside the sheet"));
    }
    let written = (
        data.formats.iter().map(|r| r.range).collect::<Vec<_>>(),
        data.horizontal.iter().map(|r| r.range).collect::<Vec<_>>(),
        data.vertical.iter().map(|r| r.range).collect::<Vec<_>>(),
    );
    read_merges(workbook, &id, bounds, data.merges)?;
    // With the merges in place, an input in a covered cell is refused, not silently lost.
    read_cells(workbook, &id, data.cells)?;
    for Region { range, value } in data.formats {
        check_range(bounds, range)?;
        workbook
            .apply_checked(Op::SetFormat {
                sheet: id.clone(),
                range,
                format: value.into(),
            })
            .map_err(invalid)?;
    }
    read_layout(workbook, &id, data.layout)?;
    for region in data.horizontal {
        check_range(horizontal, region.range)?;
        read_lines(workbook, &id, region, false, rows)?;
    }
    for region in data.vertical {
        check_range(vertical, region.range)?;
        read_lines(workbook, &id, region, true, columns)?;
    }
    // Kept as the file has them: reading a file gives back the workbook that wrote it.
    let sheet = workbook.sheet_mut(&id).map_err(invalid)?;
    if let Some(formats) = sheet.formats.as_written(&written.0) {
        sheet.formats = formats;
    }
    if let Some(lines) = sheet.horizontal.as_written(&written.1) {
        sheet.horizontal = lines;
    }
    if let Some(lines) = sheet.vertical.as_written(&written.2) {
        sheet.vertical = lines;
    }
    if data.hidden {
        hidden.push(id);
    }
    Ok(())
}

fn check_range(bounds: Range, range: Range) -> Result<(), Error> {
    if range.start_row > range.end_row || range.start_col > range.end_col || !bounds.contains(range)
    {
        return Err(invalid("a range is reversed or outside the sheet"));
    }
    Ok(())
}

fn read_merges(
    workbook: &mut Workbook,
    id: &str,
    bounds: Range,
    merges: Vec<Range>,
) -> Result<(), Error> {
    for (index, range) in merges.into_iter().enumerate() {
        check_range(bounds, range)?;
        workbook
            .apply_checked(Op::Merge {
                sheet: id.to_owned(),
                range,
                how: MergeHow::All,
            })
            .map_err(invalid)?;
        if workbook.sheet(id).map_err(invalid)?.merges.len() != index + 1 {
            return Err(invalid("the file has an overlapping or one-cell merge"));
        }
    }
    Ok(())
}

fn read_layout(workbook: &mut Workbook, id: &str, layout: SheetLayout) -> Result<(), Error> {
    for col in layout.columns {
        let end = col.end.unwrap_or(col.col);
        if end >= layout.column_count || end < col.col {
            return Err(invalid(
                "a column override is outside the sheet or reversed",
            ));
        }
        if col.automatic == Some(true) && col.width.is_none() {
            return Err(invalid("an automatic column width needs a width"));
        }
        if let Some(width) = col.width {
            workbook
                .apply_checked(Op::SetColumnWidth {
                    sheet: id.to_owned(),
                    start: col.col,
                    end,
                    width,
                    automatic: col.automatic,
                })
                .map_err(invalid)?;
        }
        if col.hidden == Some(true) {
            workbook
                .apply_checked(Op::HideColumns {
                    sheet: id.to_owned(),
                    start: col.col,
                    end,
                })
                .map_err(invalid)?;
        }
    }
    for row in layout.rows {
        let end = row.end.unwrap_or(row.row);
        if end >= layout.row_count || end < row.row {
            return Err(invalid("a row override is outside the sheet or reversed"));
        }
        if row.automatic == Some(true) {
            let height = row
                .height
                .ok_or_else(|| invalid("an automatic row height needs a height"))?;
            workbook
                .sheet_mut(id)
                .map_err(invalid)?
                .rows
                .edit(
                    row.row,
                    end,
                    crate::MAX_ROWS,
                    crate::layout::AxisEdit::ImportedSize(height),
                )
                .map_err(invalid)?;
        } else if let Some(height) = row.height {
            workbook
                .apply_checked(Op::SetRowHeight {
                    sheet: id.to_owned(),
                    start: row.row,
                    end,
                    height,
                })
                .map_err(invalid)?;
        }
        if row.hidden == Some(true) {
            workbook
                .apply_checked(Op::HideRows {
                    sheet: id.to_owned(),
                    start: row.row,
                    end,
                })
                .map_err(invalid)?;
        }
    }
    workbook
        .apply_checked(Op::Freeze {
            sheet: id.to_owned(),
            rows: layout.frozen_rows,
            columns: layout.frozen_columns,
        })
        .map_err(invalid)
}

fn read_lines(
    workbook: &mut Workbook,
    id: &str,
    region: Region<Border>,
    vertical: bool,
    count: u32,
) -> Result<(), Error> {
    let mut range = if vertical {
        region.range.transpose()
    } else {
        region.range
    };
    let mut patch = BorderPatch::default();
    let change = Change::Set(region.value);
    if range.start_row != range.end_row {
        // Multiple lines in one rectangle come only from inner borders.
        range.start_row = range
            .start_row
            .checked_sub(1)
            .ok_or_else(|| invalid("an inner border is on the first edge"))?;
        if vertical {
            patch.inner_vertical = change;
        } else {
            patch.inner_horizontal = change;
        }
    } else if range.start_row == count {
        range.start_row -= 1;
        range.end_row -= 1;
        if vertical {
            patch.right = change;
        } else {
            patch.bottom = change;
        }
    } else if vertical {
        patch.left = change;
    } else {
        patch.top = change;
    }
    if vertical {
        range = range.transpose();
    }
    workbook
        .apply_checked(Op::SetBorders {
            sheet: id.to_owned(),
            range,
            borders: patch,
        })
        .map_err(invalid)
}
