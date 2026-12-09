//! Tables (SLIDES-TABLE-001 to -003).

#![allow(
    clippy::format_push_string,
    clippy::format_collect,
    clippy::many_single_char_names,
    clippy::similar_names,
    clippy::too_many_lines
)]
// Lengths are EMU, at most about 5 × 10^7 (±5,376 px), far inside what an f64 holds exactly.
#![allow(clippy::cast_precision_loss)]

use super::{at, at_mut, locate, valid_id};
use crate::Error;
use crate::api::{FillSpec, size};
use crate::model::Deck;
use crate::ops::{AddShape, CellSet, ColumnSpec, RowSpec};
use crate::pml::ShapeChoice;
use std::collections::BTreeSet;
use usual_drawingml::table::{Table, TableCell};
use usual_drawingml::text::{Paragraph, TextBody};

/// `PowerPoint`'s limit for rows and columns it inserts.
const MAX_ROWS: usize = 75;
const MAX_COLUMNS: usize = 75;
/// A new row's height: 40 px.
const ROW: i64 = 381_000;
/// A new column's width when the table gives none: 160 px.
const COLUMN: f64 = 160.0;

pub(crate) fn table_of(s: &ShapeChoice) -> Option<&Table> {
    match s {
        ShapeChoice::Frame(f) => f.graphic.as_deref()?.data.as_deref()?.table.as_deref(),
        _ => None,
    }
}

pub(crate) fn table_mut(s: &mut ShapeChoice) -> Option<&mut Table> {
    match s {
        ShapeChoice::Frame(f) => f
            .graphic
            .as_deref_mut()?
            .data
            .as_deref_mut()?
            .table
            .as_deref_mut(),
        _ => None,
    }
}

fn check_ids<'a>(
    ids: impl Iterator<Item = &'a String>,
    taken: &mut BTreeSet<String>,
) -> Result<(), Error> {
    for id in ids {
        if !valid_id(id) {
            return Err(Error::invalid(format!("{id:?} is not an id")));
        }
        if !taken.insert(id.clone()) {
            return Err(Error::duplicate(id));
        }
    }
    Ok(())
}

const CELL: &str = "<a:tc><a:txBody><a:bodyPr/><a:lstStyle/><a:p><a:endParaRPr lang=\"en-US\" dirty=\"0\"/></a:p></a:txBody><a:tcPr/></a:tc>";

pub(crate) fn new_table_xml(
    deck: &Deck,
    a: &AddShape,
    n: u32,
    name: &str,
) -> Result<String, Error> {
    if a.rows.is_empty() || a.columns.is_empty() {
        return Err(Error::invalid("A table has rows and columns"));
    }
    if a.rows.len() > MAX_ROWS || a.columns.len() > MAX_COLUMNS {
        return Err(Error::new(
            "too_large",
            "A table has at most 75 rows and 75 columns",
        ));
    }
    check_ids(a.rows.iter().map(|r| &r.id), &mut BTreeSet::new())?;
    check_ids(a.columns.iter().map(|c| &c.id), &mut BTreeSet::new())?;
    let given = a.width.unwrap_or(COLUMN * a.columns.len() as f64);
    let open: Vec<&ColumnSpec> = a.columns.iter().filter(|c| c.width.is_none()).collect();
    let sized: f64 = a.columns.iter().filter_map(|c| c.width).sum();
    let share = if open.is_empty() {
        0.0
    } else {
        ((given - sized) / open.len() as f64).max(1.0)
    };
    let mut widths = Vec::new();
    for c in &a.columns {
        widths.push(size(c.width.unwrap_or(share), "A column's width")?);
    }
    let mut heights = Vec::new();
    for r in &a.rows {
        heights.push(r.height.map_or(Ok(ROW), |h| size(h, "A row's height"))?);
    }
    let (w, h): (i64, i64) = (widths.iter().sum(), heights.iter().sum());
    let x =
        a.x.map_or(Ok((deck.size.width - w) / 2), |x| crate::api::px(x, "x"))?;
    let y =
        a.y.map_or(Ok((deck.size.height - h) / 2), |y| crate::api::px(y, "y"))?;
    let grid: String = widths
        .iter()
        .map(|w| format!("<a:gridCol w=\"{w}\"/>"))
        .collect();
    let rows: String = heights
        .iter()
        .map(|h| format!("<a:tr h=\"{h}\">{}</a:tr>", CELL.repeat(widths.len())))
        .collect();
    Ok(format!(
        "<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id=\"{n}\" name=\"{name}\"/><p:cNvGraphicFramePr><a:graphicFrameLocks noGrp=\"1\"/></p:cNvGraphicFramePr><p:nvPr/></p:nvGraphicFramePr><p:xfrm><a:off x=\"{x}\" y=\"{y}\"/><a:ext cx=\"{w}\" cy=\"{h}\"/></p:xfrm><a:graphic><a:graphicData uri=\"http://schemas.openxmlformats.org/drawingml/2006/table\"><a:tbl><a:tblPr firstRow=\"1\" bandRow=\"1\"><a:tableStyleId>{{5C22544A-7EE6-4342-B048-85BDC9FD1C3A}}</a:tableStyleId></a:tblPr><a:tblGrid>{grid}</a:tblGrid>{rows}</a:tbl></a:graphicData></a:graphic></p:graphicFrame>"
    ))
}

/// The default table style's id: Medium Style 2 – Accent 1.
const DEFAULT_STYLE: &str = "{5C22544A-7EE6-4342-B048-85BDC9FD1C3A}";

/// Medium Style 2 – Accent 1 as `PowerPoint` writes it into the files that use it.
fn default_style_xml() -> String {
    let ln = |w: u32| {
        format!(
            "<a:ln w=\"{w}\" cmpd=\"sng\"><a:solidFill><a:schemeClr val=\"lt1\"/></a:solidFill></a:ln>"
        )
    };
    let text = |bold: bool, color: &str| {
        format!(
            "<a:tcTxStyle{}><a:fontRef idx=\"minor\"><a:prstClr val=\"black\"/></a:fontRef><a:schemeClr val=\"{color}\"/></a:tcTxStyle>",
            if bold { " b=\"on\"" } else { "" }
        )
    };
    let fill = |tint: Option<u32>| match tint {
        Some(t) => format!(
            "<a:fill><a:solidFill><a:schemeClr val=\"accent1\"><a:tint val=\"{t}\"/></a:schemeClr></a:solidFill></a:fill>"
        ),
        None => {
            "<a:fill><a:solidFill><a:schemeClr val=\"accent1\"/></a:solidFill></a:fill>".to_owned()
        }
    };
    let borders: String = ["left", "right", "top", "bottom", "insideH", "insideV"]
        .iter()
        .map(|b| format!("<a:{b}>{}</a:{b}>", ln(12_700)))
        .collect();
    let band = |name: &str, filled: bool| {
        format!(
            "<a:{name}><a:tcStyle><a:tcBdr/>{}</a:tcStyle></a:{name}>",
            if filled {
                fill(Some(40_000))
            } else {
                String::new()
            }
        )
    };
    let strong = |name: &str, border: &str| {
        let bdr = if border.is_empty() {
            "<a:tcBdr/>".to_owned()
        } else {
            format!("<a:tcBdr><a:{border}>{}</a:{border}></a:tcBdr>", ln(38_100))
        };
        format!(
            "<a:{name}>{}<a:tcStyle>{bdr}{}</a:tcStyle></a:{name}>",
            text(true, "lt1"),
            fill(None)
        )
    };
    format!(
        "<a:tblStyle styleId=\"{DEFAULT_STYLE}\" styleName=\"Medium Style 2 - Accent 1\"><a:wholeTbl>{}<a:tcStyle><a:tcBdr>{borders}</a:tcBdr>{}</a:tcStyle></a:wholeTbl>{}{}{}{}{}{}{}{}</a:tblStyle>",
        text(false, "dk1"),
        fill(Some(20_000)),
        band("band1H", true),
        band("band2H", false),
        band("band1V", true),
        band("band2V", false),
        strong("lastCol", ""),
        strong("firstCol", ""),
        strong("lastRow", "top"),
        strong("firstRow", "bottom"),
    )
}

/// Puts the default style's definition into the deck's table styles when it has none.
pub(crate) fn ensure_default_style(deck: &mut Deck) {
    if deck.table_styles.is_none() {
        crate::model::rel_id(
            &mut deck.presentation.rels,
            "tableStyles",
            "ppt/tableStyles.xml",
        );
    }
    let list = &mut deck
        .table_styles
        .get_or_insert_with(|| crate::model::Part {
            path: "ppt/tableStyles.xml".into(),
            xml: usual_drawingml::table::TableStyleList {
                def: Some(DEFAULT_STYLE.into()),
                ..Default::default()
            },
            rels: Vec::new(),
        })
        .xml;
    if !list
        .styles
        .iter()
        .any(|s| s.style_id.as_deref() == Some(DEFAULT_STYLE))
    {
        list.styles.push(super::element(&default_style_xml()));
    }
}

/// Gives a new table's rows and columns their ids.
pub(crate) fn name_rows_and_columns(s: &mut ShapeChoice, a: &AddShape) {
    if let Some(t) = table_mut(s) {
        if let Some(g) = t.tbl_grid.as_deref_mut() {
            for (c, spec) in g.columns.iter_mut().zip(&a.columns) {
                c.id.clone_from(&spec.id);
            }
        }
        for (r, spec) in t.rows.iter_mut().zip(&a.rows) {
            r.id.clone_from(&spec.id);
        }
    }
}

/// A cell's row and column index, by their ids.
pub(crate) fn cell_index(s: &ShapeChoice, row: &str, col: &str) -> Result<(usize, usize), Error> {
    let t = table_of(s).ok_or_else(|| Error::invalid(format!("{:?} is not a table", s.id())))?;
    let r = t
        .rows
        .iter()
        .position(|r| r.id == row)
        .ok_or_else(|| Error::not_found("row", row))?;
    let c = t
        .tbl_grid
        .as_deref()
        .and_then(|g| g.columns.iter().position(|c| c.id == col))
        .ok_or_else(|| Error::not_found("column", col))?;
    if c >= t.rows[r].cells.len() {
        return Err(Error::not_found("cell", &format!("{row}:{col}")));
    }
    Ok((r, c))
}

fn with_table<T>(
    deck: &mut Deck,
    table: &str,
    f: impl FnOnce(&mut Table) -> Result<T, Error>,
) -> Result<T, Error> {
    let loc = locate(deck, table)?;
    let s = at_mut(deck, &loc);
    let t = table_mut(s).ok_or_else(|| Error::invalid(format!("{table:?} is not a table")))?;
    let out = f(t)?;
    fit_frame(s);
    Ok(out)
}

/// The frame's size from its columns and rows.
fn fit_frame(s: &mut ShapeChoice) {
    let Some(t) = table_of(s) else { return };
    let w: i64 = t
        .tbl_grid
        .as_deref()
        .map_or(0, |g| g.columns.iter().filter_map(|c| c.w).sum());
    let h: i64 = t.rows.iter().filter_map(|r| r.h).sum();
    if let ShapeChoice::Frame(f) = s {
        let ext = f
            .xfrm
            .get_or_insert_with(Box::default)
            .ext
            .get_or_insert_with(Box::default);
        ext.cx = Some(w);
        ext.cy = Some(h);
    }
}

/// A cell like another, empty: its paragraph's and end mark's properties, no text, no span.
fn blank_like(c: &TableCell) -> TableCell {
    let mut n = c.clone();
    n.row_span = None;
    n.grid_span = None;
    n.h_merge = None;
    n.v_merge = None;
    n.id = None;
    if let Some(b) = n.tx_body.as_deref_mut() {
        let first = b.paragraphs.first().cloned().unwrap_or_default();
        let end = first.end_para_rpr.clone().or_else(|| {
            first.runs.iter().find_map(|r| match r {
                usual_drawingml::text::TextRun::Run(x) => x.r_pr.clone(),
                _ => None,
            })
        });
        b.paragraphs = vec![Paragraph {
            p_pr: first.p_pr,
            end_para_rpr: end,
            ..Paragraph::default()
        }];
    }
    n
}

/// The row of the cell that covers (r, c) from above.
fn origin_row(t: &Table, r: usize, c: usize) -> usize {
    let mut k = r;
    while k > 0
        && t.rows[k]
            .cells
            .get(c)
            .is_some_and(|x| x.v_merge == Some(true))
    {
        k -= 1;
    }
    k
}

fn origin_col(t: &Table, r: usize, c: usize) -> usize {
    let mut k = c;
    while k > 0
        && t.rows[r]
            .cells
            .get(k)
            .is_some_and(|x| x.h_merge == Some(true))
    {
        k -= 1;
    }
    k
}

fn span(v: Option<i32>) -> i32 {
    v.unwrap_or(1).max(1)
}

fn set_span(v: i32) -> Option<i32> {
    (v > 1).then_some(v)
}

pub(crate) fn insert_rows(
    deck: &mut Deck,
    table: &str,
    at: usize,
    rows: &[RowSpec],
) -> Result<(), Error> {
    with_table(deck, table, |t| {
        if at > t.rows.len() {
            return Err(Error::invalid(format!("at {at} is past the last row")));
        }
        if t.rows.len() + rows.len() > MAX_ROWS {
            return Err(Error::new("too_large", "A table has at most 75 rows"));
        }
        let mut taken: BTreeSet<String> = t.rows.iter().map(|r| r.id.clone()).collect();
        check_ids(rows.iter().map(|r| &r.id), &mut taken)?;
        for (k, spec) in rows.iter().enumerate() {
            let i = at + k;
            let template = t.rows[if i > 0 { i - 1 } else { 0 }].clone();
            let mut row = template.clone();
            row.id.clone_from(&spec.id);
            row.h = Some(
                spec.height
                    .map_or(Ok(template.h.unwrap_or(ROW)), |h| size(h, "A row's height"))?,
            );
            for (c, cell) in row.cells.iter_mut().enumerate() {
                let mut n = blank_like(cell);
                n.grid_span = cell.grid_span;
                n.h_merge = cell.h_merge;
                // Inside a merge that goes on below: covered too, and the merge grows.
                if i > 0
                    && i < t.rows.len()
                    && t.rows[i]
                        .cells
                        .get(c)
                        .is_some_and(|x| x.v_merge == Some(true))
                {
                    n.v_merge = Some(true);
                    let o = origin_row(t, i - 1, c);
                    let oc = &mut t.rows[o].cells[c];
                    oc.row_span = set_span(span(oc.row_span) + 1);
                }
                *cell = n;
            }
            t.rows.insert(i, row);
        }
        Ok(())
    })
}

pub(crate) fn delete_rows(deck: &mut Deck, table: &str, rows: &[String]) -> Result<(), Error> {
    let left = with_table(deck, table, |t| {
        for id in rows {
            let r = t
                .rows
                .iter()
                .position(|x| &x.id == id)
                .ok_or_else(|| Error::not_found("row", id))?;
            for c in 0..t.rows[r].cells.len() {
                let cell = t.rows[r].cells[c].clone();
                if cell.v_merge == Some(true) {
                    let o = origin_row(t, r, c);
                    let oc = &mut t.rows[o].cells[c];
                    oc.row_span = set_span(span(oc.row_span) - 1);
                } else if span(cell.row_span) > 1 && r + 1 < t.rows.len() {
                    // The cell below takes the merge and the text.
                    let below = &mut t.rows[r + 1].cells[c];
                    below.v_merge = None;
                    below.row_span = set_span(span(cell.row_span) - 1);
                    below.grid_span = cell.grid_span;
                    below.tx_body.clone_from(&cell.tx_body);
                    below.tc_pr.clone_from(&cell.tc_pr);
                }
            }
            t.rows.remove(r);
        }
        Ok(t.rows.len())
    })?;
    if left == 0 {
        super::shapes::delete(deck, &[table.to_owned()])?;
    }
    Ok(())
}

fn columns_of(t: &mut Table) -> &mut Vec<usual_drawingml::table::GridColumn> {
    &mut t.tbl_grid.get_or_insert_with(Box::default).columns
}

pub(crate) fn insert_columns(
    deck: &mut Deck,
    table: &str,
    at: usize,
    columns: &[ColumnSpec],
) -> Result<(), Error> {
    let loc = locate(deck, table)?;
    let room = {
        let s = super::at(deck, &loc);
        let x = s
            .transform()
            .and_then(|t| t.off.as_deref())
            .and_then(|o| o.x)
            .unwrap_or(0);
        deck.size.width - x
    };
    with_table(deck, table, |t| {
        let n = columns_of(t).len();
        if at > n {
            return Err(Error::invalid(format!("at {at} is past the last column")));
        }
        if n + columns.len() > MAX_COLUMNS {
            return Err(Error::new("too_large", "A table has at most 75 columns"));
        }
        let mut taken: BTreeSet<String> = columns_of(t).iter().map(|c| c.id.clone()).collect();
        check_ids(columns.iter().map(|c| &c.id), &mut taken)?;
        let before: i64 = columns_of(t).iter().filter_map(|c| c.w).sum();
        for (k, spec) in columns.iter().enumerate() {
            let i = at + k;
            let tpl = if i > 0 { i - 1 } else { 0 };
            let mut col = columns_of(t)[tpl].clone();
            col.id.clone_from(&spec.id);
            if let Some(w) = spec.width {
                col.w = Some(size(w, "A column's width")?);
            }
            columns_of(t).insert(i, col);
            for r in 0..t.rows.len() {
                let template = t.rows[r].cells[tpl.min(t.rows[r].cells.len() - 1)].clone();
                let mut n = blank_like(&template);
                n.v_merge = template.v_merge;
                n.row_span = None;
                if i > 0 && i < t.rows[r].cells.len() && t.rows[r].cells[i].h_merge == Some(true) {
                    n.h_merge = Some(true);
                    let o = origin_col(t, r, i - 1);
                    let oc = &mut t.rows[r].cells[o];
                    oc.grid_span = set_span(span(oc.grid_span) + 1);
                }
                t.rows[r].cells.insert(i, n);
            }
        }
        // Past the slide, the table keeps its width.
        let after: i64 = columns_of(t).iter().filter_map(|c| c.w).sum();
        if after > room && before > 0 {
            for c in columns_of(t).iter_mut() {
                if let Some(w) = &mut c.w {
                    *w = (i128::from(*w) * i128::from(before) / i128::from(after)) as i64;
                }
            }
        }
        Ok(())
    })
}

pub(crate) fn delete_columns(
    deck: &mut Deck,
    table: &str,
    columns: &[String],
) -> Result<(), Error> {
    let left = with_table(deck, table, |t| {
        for id in columns {
            let c = columns_of(t)
                .iter()
                .position(|x| &x.id == id)
                .ok_or_else(|| Error::not_found("column", id))?;
            for r in 0..t.rows.len() {
                let cell = t.rows[r].cells[c].clone();
                if cell.h_merge == Some(true) {
                    let o = origin_col(t, r, c);
                    let oc = &mut t.rows[r].cells[o];
                    oc.grid_span = set_span(span(oc.grid_span) - 1);
                } else if span(cell.grid_span) > 1 && c + 1 < t.rows[r].cells.len() {
                    let right = &mut t.rows[r].cells[c + 1];
                    right.h_merge = None;
                    right.grid_span = set_span(span(cell.grid_span) - 1);
                    right.row_span = cell.row_span;
                    right.tx_body.clone_from(&cell.tx_body);
                    right.tc_pr.clone_from(&cell.tc_pr);
                }
                t.rows[r].cells.remove(c);
            }
            columns_of(t).remove(c);
        }
        Ok(columns_of(t).len())
    })?;
    if left == 0 {
        super::shapes::delete(deck, &[table.to_owned()])?;
    }
    Ok(())
}

pub(crate) fn column_width(
    deck: &mut Deck,
    table: &str,
    column: &str,
    width: f64,
) -> Result<(), Error> {
    with_table(deck, table, |t| {
        let c = columns_of(t)
            .iter_mut()
            .find(|c| c.id == column)
            .ok_or_else(|| Error::not_found("column", column))?;
        c.w = Some(size(width, "A column's width")?);
        Ok(())
    })
}

pub(crate) fn row_height(
    deck: &mut Deck,
    table: &str,
    row: &str,
    height: f64,
) -> Result<(), Error> {
    with_table(deck, table, |t| {
        let r = t
            .rows
            .iter_mut()
            .find(|r| r.id == row)
            .ok_or_else(|| Error::not_found("row", row))?;
        r.h = Some(size(height, "A row's height")?);
        Ok(())
    })
}

/// A cell named `<row>:<column>` or `<table>:<row>:<column>`.
fn cell_name(table: &str, name: &str) -> Result<(String, String), Error> {
    let parts: Vec<&str> = name.split(':').collect();
    match parts[..] {
        [r, c] => Ok((r.into(), c.into())),
        [t, r, c] if t == table => Ok((r.into(), c.into())),
        _ => Err(Error::invalid(format!(
            "{name:?} is not a cell of {table:?}"
        ))),
    }
}

fn has_text(b: Option<&TextBody>) -> bool {
    b.is_some_and(|b| !b.is_empty())
}

pub(crate) fn merge(deck: &mut Deck, table: &str, from: &str, to: &str) -> Result<(), Error> {
    let (fr, fc) = cell_name(table, from)?;
    let (tr, tc) = cell_name(table, to)?;
    let loc = locate(deck, table)?;
    let (r0, c0) = cell_index(at(deck, &loc), &fr, &fc)?;
    let (r1, c1) = cell_index(at(deck, &loc), &tr, &tc)?;
    let (r0, r1) = (r0.min(r1), r0.max(r1));
    let (c0, c1) = (c0.min(c1), c0.max(c1));
    with_table(deck, table, |t| {
        // No merged cell may cross the rectangle's edge.
        for r in 0..t.rows.len() {
            for c in 0..t.rows[r].cells.len() {
                let inside = (r0..=r1).contains(&r) && (c0..=c1).contains(&c);
                let cell = &t.rows[r].cells[c];
                let covered = cell.h_merge == Some(true) || cell.v_merge == Some(true);
                let (orow, ocol) = if covered {
                    (origin_row(t, r, origin_col(t, r, c)), origin_col(t, r, c))
                } else {
                    (r, c)
                };
                let origin_inside = (r0..=r1).contains(&orow) && (c0..=c1).contains(&ocol);
                if inside != origin_inside {
                    return Err(Error::invalid("The cells cut through a merged cell"));
                }
            }
        }
        let mut paragraphs = Vec::new();
        for r in r0..=r1 {
            for c in c0..=c1 {
                let cell = &mut t.rows[r].cells[c];
                if has_text(cell.tx_body.as_deref()) {
                    paragraphs.extend(
                        cell.tx_body
                            .as_deref()
                            .map(|b| b.paragraphs.clone())
                            .unwrap_or_default(),
                    );
                }
                if (r, c) != (r0, c0) {
                    *cell = TableCell {
                        tc_pr: cell.tc_pr.clone(),
                        ..blank_like(cell)
                    };
                    cell.h_merge = (c > c0).then_some(true);
                    cell.v_merge = (r > r0).then_some(true);
                }
            }
        }
        let origin = &mut t.rows[r0].cells[c0];
        // At most 1,000 rows and columns: these fit.
        origin.grid_span = set_span(i32::try_from(c1 - c0 + 1).unwrap_or(i32::MAX));
        origin.row_span = set_span(i32::try_from(r1 - r0 + 1).unwrap_or(i32::MAX));
        if !paragraphs.is_empty() {
            origin.tx_body.get_or_insert_with(Box::default).paragraphs = paragraphs;
        }
        Ok(())
    })
}

pub(crate) fn update_cells(deck: &mut Deck, cells: &[String], set: &CellSet) -> Result<(), Error> {
    for name in cells {
        let parts: Vec<&str> = name.split(':').collect();
        let [table, row, col] = parts[..] else {
            return Err(Error::invalid(format!(
                "{name:?} is not a cell: <table>:<row>:<column>"
            )));
        };
        let loc = locate(deck, table)?;
        let (r, c) = cell_index(at(deck, &loc), row, col)?;
        let place = loc.place;
        let mut rels = super::rels_mut(deck, place).clone();
        let fill = match &set.fill {
            Some(Some(FillSpec::Background | FillSpec::Group)) => {
                return Err(Error::invalid(
                    "A cell's fill is none, solid, gradient, picture or pattern",
                ));
            }
            Some(Some(f)) => Some(f.to_model(deck, &mut rels)?),
            Some(None) => Some(None),
            None => None,
        };
        *super::rels_mut(deck, place) = rels;
        let t = table_mut(at_mut(deck, &loc)).expect("a table");
        let pr = t.rows[r].cells[c].tc_pr.get_or_insert_with(Box::default);
        if let Some(f) = fill {
            pr.fill = f.map(Box::new);
        }
        if let Some(a) = &set.anchor {
            pr.anchor = match a.as_deref() {
                None => None,
                Some("top") => Some("t".into()),
                Some("middle") => Some("ctr".into()),
                Some("bottom") => Some("b".into()),
                Some(other) => {
                    return Err(Error::invalid(format!("{other:?} is not a cell anchor")));
                }
            };
        }
    }
    Ok(())
}
