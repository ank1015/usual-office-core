//! Version 2 adds sheet properties and the state around each cell's input. Version 3 keeps
//! all of it, and writes it as this version does.

use serde::Deserialize;

use super::{CellV1 as Cell, empty_workbook, invalid, read_cells};
use crate::range::Region;
use crate::{
    Border, BorderPatch, CellFormat, Change, Error, MergeHow, Op, Range, SheetLayout, Workbook,
};

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct FileV2 {
    #[serde(rename = "format")]
    _format: String,
    #[serde(rename = "version")]
    _version: u32,
    sheets: Vec<SheetV2>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct SheetV2 {
    pub(super) id: String,
    pub(super) name: String,
    pub(super) color: Option<String>,
    pub(super) hidden: bool,
    pub(super) layout: SheetLayout,
    pub(super) cells: Vec<Cell>,
    pub(super) formats: Vec<Region<CellFormat>>,
    pub(super) horizontal: Vec<Region<Border>>,
    pub(super) vertical: Vec<Region<Border>>,
    pub(super) merges: Vec<Range>,
}

pub(super) fn read(json: &str) -> Result<Workbook, Error> {
    let file: FileV2 = serde_json::from_str(json).map_err(invalid)?;
    let mut workbook = empty_workbook(file.sheets.is_empty())?;
    workbook.formulas.set_defer_recalc(true);
    // Add all sheets visibly first; a hidden first sheet is valid if a later sheet is shown.
    let mut hidden = Vec::new();
    for sheet in file.sheets {
        if sheet
            .formats
            .iter()
            .any(|format| format.value.has_home_attributes() || format.value.checkbox.is_some())
        {
            return Err(invalid("a version 2 file cannot hold Home formatting"));
        }
        if has_runs(&sheet.layout) {
            return Err(invalid(
                "a version 2 file cannot hold runs of rows or columns",
            ));
        }
        read_sheet(&mut workbook, sheet, &mut hidden)?;
    }
    for sheet in hidden {
        workbook.apply(Op::HideSheet { sheet }).map_err(invalid)?;
    }
    workbook.formulas.set_defer_recalc(false);
    workbook.formulas.rebuild(&workbook.sheets);
    Ok(workbook)
}

/// Adds a sheet and everything a version 2 sheet holds. A hidden sheet is hidden by the caller,
/// once every sheet is in (a workbook always has a visible one).
pub(super) fn read_sheet(
    workbook: &mut Workbook,
    data: SheetV2,
    hidden: &mut Vec<String>,
) -> Result<(), Error> {
    let id = data.id;
    workbook
        .apply(Op::AddSheet {
            id: id.clone(),
            name: data.name,
        })
        .map_err(invalid)?;
    workbook
        .apply(Op::SetSheetColor {
            sheet: id.clone(),
            color: data.color,
        })
        .map_err(invalid)?;
    let rows = data.layout.row_count;
    let columns = data.layout.column_count;
    workbook
        .apply(Op::SetSheetSize {
            sheet: id.clone(),
            rows,
            columns,
        })
        .map_err(invalid)?;
    // The sheet has Excel's size, which holds the file's; what is in the file is still checked
    // against the size the file says, as when it was written.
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
            .apply(Op::SetFormat {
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
            .apply(Op::Merge {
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

/// Whether a layout has runs of more than one row or column, which only version 14 writes.
pub(super) fn has_runs(layout: &SheetLayout) -> bool {
    layout.rows.iter().any(|row| row.end.is_some())
        || layout.columns.iter().any(|col| col.end.is_some())
}

fn read_layout(workbook: &mut Workbook, id: &str, layout: SheetLayout) -> Result<(), Error> {
    for col in layout.columns {
        let end = col.end.unwrap_or(col.col);
        if end >= layout.column_count || end < col.col {
            return Err(invalid(
                "a column override is outside the sheet or reversed",
            ));
        }
        if let Some(width) = col.width {
            workbook
                .apply(Op::SetColumnWidth {
                    sheet: id.to_owned(),
                    start: col.col,
                    end,
                    width,
                })
                .map_err(invalid)?;
        }
        if col.hidden == Some(true) {
            workbook
                .apply(Op::HideColumns {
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
        if let Some(height) = row.height {
            workbook
                .apply(Op::SetRowHeight {
                    sheet: id.to_owned(),
                    start: row.row,
                    end,
                    height,
                })
                .map_err(invalid)?;
        }
        if row.hidden == Some(true) {
            workbook
                .apply(Op::HideRows {
                    sheet: id.to_owned(),
                    start: row.row,
                    end,
                })
                .map_err(invalid)?;
        }
    }
    workbook
        .apply(Op::Freeze {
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
        .apply(Op::SetBorders {
            sheet: id.to_owned(),
            range,
            borders: patch,
        })
        .map_err(invalid)
}
