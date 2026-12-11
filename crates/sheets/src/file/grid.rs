use super::{ParsedCells, invalid, read_cells};
use crate::format::normalize_color;
use crate::layout::AxisEdit;
use crate::range::{Region, Regions};
use crate::{
    Border, BorderPatch, CellFormat, Change, Error, FormatPatch, Op, Range, SheetLayout, Workbook,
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

/// Adds a sheet and its grid state by validating and bulk-loading directly into the sheet's
/// `CellStore`, `StyleTable`, `Regions`, `merges`, and `Axis` structures without per-entry
/// `apply_checked` + `as_written` rebuild overhead.
pub(super) fn read_sheet(
    workbook: &mut Workbook,
    data: Grid,
    hidden: &mut Vec<String>,
) -> Result<(), Error> {
    let id = data.id;
    workbook.add_sheet(id.clone(), data.name).map_err(invalid)?;
    if data.color.is_some() {
        workbook
            .apply_checked(Op::SetSheetColor {
                sheet: id.clone(),
                color: data.color,
            })
            .map_err(invalid)?;
    }
    let index = workbook.sheet_index(&id).map_err(invalid)?;
    if let Some(view) = data.layout.view {
        view.check().map_err(invalid)?;
        workbook.sheets[index].view = view;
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

    // Bulk-validate and load merges directly.
    read_merges(&mut workbook.sheets[index].merges, bounds, data.merges)?;
    // With the merges in place, an input in a covered cell is refused, not silently lost.
    read_cells(workbook, &id, data.cells)?;

    // Bulk-validate and load format regions directly into `StyleTable` + `Regions<StyleId>`.
    read_formats(workbook, index, bounds, data.formats)?;
    // Bulk-load layout directly into `sheet.columns` and `sheet.rows`.
    read_layout(&mut workbook.sheets[index], data.layout)?;
    // Bulk-validate and load border regions directly into `sheet.horizontal` / `sheet.vertical`.
    read_border_regions(
        workbook,
        index,
        &id,
        horizontal,
        data.horizontal,
        false,
        rows,
    )?;
    read_border_regions(workbook, index, &id, vertical, data.vertical, true, columns)?;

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

fn read_merges(target: &mut Vec<Range>, bounds: Range, merges: Vec<Range>) -> Result<(), Error> {
    if merges.is_empty() {
        return Ok(());
    }
    let mut list = Vec::with_capacity(merges.len());
    for range in merges {
        check_range(bounds, range)?;
        if range.is_single_cell() {
            return Err(invalid("the file has an overlapping or one-cell merge"));
        }
        list.push(range);
    }
    usual_base::sort::sort(&mut list);
    for (i, a) in list.iter().enumerate() {
        for b in &list[i + 1..] {
            if b.start_row > a.end_row {
                break;
            }
            if a.intersection(*b).is_some() {
                return Err(invalid("the file has an overlapping or one-cell merge"));
            }
        }
    }
    *target = list;
    Ok(())
}

fn is_sorted_disjoint<T>(regions: &[Region<T>]) -> bool {
    for (i, a) in regions.iter().enumerate() {
        if let Some(next) = regions.get(i + 1)
            && a.range >= next.range
        {
            return false;
        }
        for b in &regions[i + 1..] {
            if b.range.start_row > a.range.end_row {
                break;
            }
            if a.range.intersection(b.range).is_some() {
                return false;
            }
        }
    }
    true
}

fn read_formats(
    workbook: &mut Workbook,
    index: usize,
    bounds: Range,
    formats: Vec<Region<CellFormat>>,
) -> Result<(), Error> {
    if formats.is_empty() {
        return Ok(());
    }
    let mut normalized = Vec::with_capacity(formats.len());
    let mut written = Vec::with_capacity(formats.len());
    for Region { range, value } in formats {
        check_range(bounds, range)?;
        written.push(range);
        let mut patch = FormatPatch::from(value);
        patch.normalize().map_err(invalid)?;
        patch.solid_fill_replaces();
        if let Some(fmt) = patch.patched(&CellFormat::default()) {
            normalized.push(Region { range, value: fmt });
        }
    }
    if is_sorted_disjoint(&normalized) {
        let regions: Vec<_> = normalized
            .into_iter()
            .map(|Region { range, value }| Region {
                range,
                value: workbook.styles.intern(value),
            })
            .collect();
        workbook.sheets[index].formats = Regions::from_sorted(regions);
        return Ok(());
    }
    // Fallback for files with overlapping/unsorted format regions.
    for Region { range, value } in normalized {
        workbook.sheets[index]
            .set_format(&mut workbook.styles, range, FormatPatch::from(value))
            .map_err(invalid)?;
    }
    if let Some(kept) = workbook.sheets[index].formats.as_written(&written) {
        workbook.sheets[index].formats = kept;
    }
    Ok(())
}

fn read_border_regions(
    workbook: &mut Workbook,
    index: usize,
    id: &str,
    bounds: Range,
    regions: Vec<Region<Border>>,
    vertical: bool,
    count: u32,
) -> Result<(), Error> {
    if regions.is_empty() {
        return Ok(());
    }
    let mut validated = Vec::with_capacity(regions.len());
    let mut written = Vec::with_capacity(regions.len());
    for Region { range, mut value } in regions {
        check_range(bounds, range)?;
        let oriented = if vertical { range.transpose() } else { range };
        if oriented.start_row != oriented.end_row && oriented.start_row == 0 {
            return Err(invalid("an inner border is on the first edge"));
        }
        normalize_color(&mut value.color).map_err(invalid)?;
        written.push(range);
        validated.push(Region { range, value });
    }
    if is_sorted_disjoint(&validated) {
        let target = if vertical {
            &mut workbook.sheets[index].vertical
        } else {
            &mut workbook.sheets[index].horizontal
        };
        *target = Regions::from_sorted(validated);
        return Ok(());
    }
    for region in validated {
        read_lines(workbook, id, region, vertical, count)?;
    }
    let target = if vertical {
        &mut workbook.sheets[index].vertical
    } else {
        &mut workbook.sheets[index].horizontal
    };
    if let Some(kept) = target.as_written(&written) {
        *target = kept;
    }
    Ok(())
}

fn read_layout(sheet: &mut crate::sheet::Sheet, layout: SheetLayout) -> Result<(), Error> {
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
            let edit = if col.automatic == Some(true) {
                AxisEdit::Grow(width)
            } else {
                AxisEdit::Resize(width)
            };
            sheet
                .columns
                .edit(col.col, end, crate::MAX_COLS, edit)
                .map_err(invalid)?;
        }
        if col.hidden == Some(true) {
            sheet
                .columns
                .edit(col.col, end, crate::MAX_COLS, AxisEdit::Hide)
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
            sheet
                .rows
                .edit(
                    row.row,
                    end,
                    crate::MAX_ROWS,
                    AxisEdit::ImportedSize(height),
                )
                .map_err(invalid)?;
        } else if let Some(height) = row.height {
            sheet
                .rows
                .edit(row.row, end, crate::MAX_ROWS, AxisEdit::Resize(height))
                .map_err(invalid)?;
        }
        if row.hidden == Some(true) {
            sheet
                .rows
                .edit(row.row, end, crate::MAX_ROWS, AxisEdit::Hide)
                .map_err(invalid)?;
        }
    }
    sheet
        .freeze(layout.frozen_rows, layout.frozen_columns)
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
            borders: Box::new(patch),
        })
        .map_err(invalid)
}
