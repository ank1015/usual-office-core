//! Table geometry. The file omits covered cells. Edits use their actual top-left coordinates.
use super::table::{SplitCellIds, invalid};
use super::{DocCell, DocRow, DocTable, Paragraph};

use crate::Error;

#[derive(Clone)]
pub(super) struct Placed {
    pub row: usize,
    pub col: usize,
    pub cell: DocCell,
}
impl Placed {
    fn bottom(&self) -> usize {
        self.row + self.cell.row_span.unwrap_or(1)
    }
    fn right(&self) -> usize {
        self.col + self.cell.span.unwrap_or(1)
    }
}

/// The first row free in each column accounts for vertical spans without expanding rectangles.
pub(crate) fn walk(
    table: &DocTable,
    visit: &mut dyn FnMut(usize, usize, &DocCell),
) -> Result<(), Error> {
    let mut occupied = vec![0; table.columns.len()];
    for (r, row) in table.rows.iter().enumerate() {
        let mut c = 0;
        for cell in &row.cells {
            while occupied.get(c).is_some_and(|bottom| *bottom > r) {
                c += 1;
            }
            let right = c
                .checked_add(cell.span.unwrap_or(1))
                .filter(|&x| x > c && x <= occupied.len());
            let bottom = r
                .checked_add(cell.row_span.unwrap_or(1))
                .filter(|&x| x > r && x <= table.rows.len());
            let (Some(right), Some(bottom)) = (right, bottom) else {
                return Err(invalid("a cell span is outside the table"));
            };
            if occupied[c..right].iter().any(|n| *n > r) {
                return Err(invalid("table cell spans overlap"));
            }
            occupied[c..right].fill(bottom);
            visit(r, c, cell);
            c = right;
        }
        if occupied.iter().any(|&end| end <= r) {
            return Err(invalid("cells must cover every column of the table"));
        }
    }
    Ok(())
}

fn positions(table: &DocTable) -> Result<Vec<Placed>, Error> {
    let mut out = Vec::new();
    walk(table, &mut |row, col, cell| {
        out.push(Placed {
            row,
            col,
            cell: cell.clone(),
        });
    })?;
    Ok(out)
}

fn put(table: &mut DocTable, mut cells: Vec<Placed>) {
    for row in &mut table.rows {
        row.cells.clear();
    }
    usual_ooxml::sort::sort_by_key(&mut cells, |p| (p.row, p.col));
    for p in cells {
        table.rows[p.row].cells.push(p.cell);
    }
}

pub(crate) fn insert_rows(t: &mut DocTable, at: usize, rows: Vec<DocRow>) -> Result<(), Error> {
    if at > t.rows.len() {
        return Err(invalid("row insertion is outside the table"));
    }
    for p in positions(t)? {
        if p.row < at && p.bottom() > at {
            let cell = t.rows[p.row]
                .cells
                .iter_mut()
                .find(|c| c.id == p.cell.id)
                .expect("position belongs to row");
            cell.row_span = Some(p.bottom() - p.row + rows.len());
        }
    }
    t.rows.splice(at..at, rows);
    Ok(())
}

pub(crate) fn remove_rows(t: &mut DocTable, ids: &[String]) -> Result<(), Error> {
    let gone: std::collections::BTreeSet<_> = ids.iter().map(String::as_str).collect();
    let mut kept = vec![0];
    for row in &t.rows {
        kept.push(
            kept.last().copied().unwrap_or_default() + usize::from(!gone.contains(row.id.as_str())),
        );
    }
    let count = *kept.last().expect("initial zero");
    if count == 0 || t.rows.len() - count != gone.len() {
        return Err(invalid("remove existing rows and keep at least one row"));
    }
    let cells = positions(t)?
        .into_iter()
        .filter_map(|mut p| {
            let height = kept[p.bottom()] - kept[p.row];
            if height == 0 {
                return None;
            }
            if height != p.cell.row_span.unwrap_or(1) {
                p.cell.row_span = (height > 1).then_some(height);
            }
            p.row = kept[p.row];
            Some(p)
        })
        .collect();
    t.rows.retain(|r| !gone.contains(r.id.as_str()));
    put(t, cells);
    Ok(())
}

pub(crate) fn insert_columns(
    t: &mut DocTable,
    at: usize,
    widths: Vec<f64>,
    cells: Vec<Vec<DocCell>>,
) -> Result<(), Error> {
    if at > t.columns.len() || cells.len() != t.rows.len() {
        return Err(invalid(
            "give the new columns' cells one row at a time at a table column boundary",
        ));
    }
    let mut placed = positions(t)?;
    let end = at + widths.len();
    let mut covered = vec![0; widths.len()];
    for p in &mut placed {
        if p.col >= at {
            p.col += widths.len();
        } else if p.right() > at {
            p.cell.span = Some(p.cell.span.unwrap_or(1) + widths.len());
        }
    }
    for (row, items) in cells.into_iter().enumerate() {
        let crosses = placed
            .iter()
            .any(|p| p.col < at && p.right() > at && p.row <= row && p.bottom() > row);
        if crosses {
            if !items.is_empty() || covered.iter().any(|&bottom| bottom > row) {
                return Err(invalid("a spanning cell already covers the new columns"));
            }
            continue;
        }
        let mut col = at;
        for cell in items {
            while col < end && covered[col - at] > row {
                col += 1;
            }
            let right = col
                .checked_add(cell.span.unwrap_or(1))
                .filter(|&x| x > col && x <= end)
                .ok_or_else(|| invalid("too many cells in the inserted columns"))?;
            let bottom = row
                .checked_add(cell.row_span.unwrap_or(1))
                .filter(|&x| x > row && x <= t.rows.len())
                .ok_or_else(|| invalid("a new row span is outside the table"))?;
            if covered[col - at..right - at].iter().any(|&n| n > row) {
                return Err(invalid("new column cells overlap"));
            }
            covered[col - at..right - at].fill(bottom);
            placed.push(Placed { row, col, cell });
            col = right;
        }
        if covered.iter().any(|&n| n <= row) {
            return Err(invalid("new column cells leave a gap"));
        }
    }
    t.columns.splice(at..at, widths);
    put(t, placed);
    Ok(())
}

pub(crate) fn remove_columns(t: &mut DocTable, at: usize, count: usize) -> Result<(), Error> {
    let end = at
        .checked_add(count)
        .filter(|&end| end <= t.columns.len() && count < t.columns.len())
        .ok_or_else(|| invalid("remove existing columns and keep at least one column"))?;
    let through = |x: usize| x - x.saturating_sub(at).min(count);
    let cells = positions(t)?
        .into_iter()
        .filter_map(|mut p| {
            let width = through(p.right()) - through(p.col);
            if width == 0 {
                return None;
            }
            if width != p.cell.span.unwrap_or(1) {
                p.cell.span = (width > 1).then_some(width);
            }
            p.col = through(p.col);
            Some(p)
        })
        .collect();
    t.columns.drain(at..end);
    put(t, cells);
    Ok(())
}

pub(crate) fn merge(t: &mut DocTable, from: &str, to: &str) -> Result<(), Error> {
    let placed = positions(t)?;
    let find = |id: &str| {
        placed
            .iter()
            .find(|p| p.cell.id == id)
            .ok_or_else(|| invalid("a merge corner is not in the table"))
    };
    let (a, b) = (find(from)?, find(to)?);
    let (top, left, bottom, right) = (
        a.row.min(b.row),
        a.col.min(b.col),
        a.bottom().max(b.bottom()),
        a.right().max(b.right()),
    );
    // The top-left cell may have only two sides of an explicitly applied outline.
    // Take each edge from the cell that actually touched that edge before the merge.
    let mut outline = crate::BorderLines {
        horizontal: Vec::new(),
        vertical: Vec::new(),
    };
    let mut explicit = false;
    for p in placed
        .iter()
        .filter(|p| p.row >= top && p.col >= left && p.bottom() <= bottom && p.right() <= right)
    {
        if let Some(lines) = &p.cell.borders {
            explicit = true;
            for e in &lines.horizontal {
                if ((e.row == 0 && p.row == top) || (e.row == 1 && p.bottom() == bottom))
                    && !outline.horizontal.iter().any(|prev| prev.row == e.row)
                {
                    outline.horizontal.push(e.clone());
                }
            }
            for e in &lines.vertical {
                if ((e.col == 0 && p.col == left) || (e.col == 1 && p.right() == right))
                    && !outline.vertical.iter().any(|prev| prev.col == e.col)
                {
                    outline.vertical.push(e.clone());
                }
            }
        }
    }
    let mut anchor: Option<Placed> = None;
    let mut keep = Vec::new();
    for p in placed {
        if p.row >= bottom || p.col >= right || p.bottom() <= top || p.right() <= left {
            keep.push(p);
            continue;
        }
        if p.row < top || p.col < left || p.bottom() > bottom || p.right() > right {
            return Err(invalid("the merge rectangle cuts through a cell"));
        }
        if let Some(a) = &mut anchor {
            a.cell.tables_before.extend(p.cell.tables_before);
            a.cell.paragraphs.extend(p.cell.paragraphs);
        } else {
            anchor = Some(p);
        }
    }
    let mut a = anchor.expect("rectangle has a corner");
    if explicit {
        a.cell.borders = Some(outline);
    }
    a.cell.span = (right - left > 1).then_some(right - left);
    a.cell.row_span = (bottom - top > 1).then_some(bottom - top);
    keep.push(a);
    put(t, keep);
    Ok(())
}

pub(crate) fn split(t: &mut DocTable, id: &str, ids: Vec<SplitCellIds>) -> Result<(), Error> {
    let mut placed = positions(t)?;
    let index = placed
        .iter()
        .position(|p| p.cell.id == id)
        .ok_or_else(|| invalid("no such cell to split"))?;
    let p = &placed[index];
    let (top, left, bottom, right) = (p.row, p.col, p.bottom(), p.right());
    if (bottom - top).checked_mul(right - left) != ids.len().checked_add(1) {
        return Err(invalid(
            "give a cell ID and paragraph ID for each new cell in row order",
        ));
    }
    placed[index].cell.span = None;
    placed[index].cell.row_span = None;
    let mut ids = ids.into_iter();
    for row in top..bottom {
        for col in left..right {
            if (row, col) == (top, left) {
                continue;
            }
            let ids = ids.next().expect("one ID pair per new cell");
            placed.push(Placed {
                row,
                col,
                cell: DocCell {
                    id: ids.cell,
                    paragraphs: vec![Paragraph::new(ids.paragraph, "Normal".into())],
                    ..Default::default()
                },
            });
        }
    }
    put(t, placed);
    Ok(())
}
