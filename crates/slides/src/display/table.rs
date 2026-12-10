//! Tables in the display list (SLIDES-TABLE): each cell's fill, borders and text, with the
//! table style's parts applied as `PowerPoint` applies them.

#![allow(
    clippy::many_single_char_names,
    clippy::too_many_lines,
    clippy::format_push_string,
    clippy::unnecessary_wraps,
    clippy::similar_names
)]

use super::{Ctx, Item, Matrix, PathItem, round, stroke};
use crate::api::to_px;
use crate::pml::ShapeChoice;
use crate::resolve::ResolvedShape;
use usual_drawingml::props::{Fill, Line};
use usual_drawingml::table::{Table, TablePartStyle, TableStyle, ThemeableLine};
use usual_drawingml::text::{RunProps, TextFont};

/// The parts of a style that apply to a cell, lowest first.
fn parts<'a>(
    style: &'a TableStyle,
    t: &Table,
    row: usize,
    col: usize,
    rows: usize,
    cols: usize,
) -> Vec<&'a TablePartStyle> {
    let pr = t.tbl_pr.as_deref();
    let on =
        |f: fn(&usual_drawingml::table::TableProps) -> Option<bool>| pr.and_then(f) == Some(true);
    let (first_row, last_row) = (on(|p| p.first_row), on(|p| p.last_row));
    let (first_col, last_col) = (on(|p| p.first_col), on(|p| p.last_col));
    let mut out: Vec<&TablePartStyle> = Vec::new();
    let mut push = |p: Option<&'a TablePartStyle>| out.extend(p);
    push(style.whole.as_deref());
    if on(|p| p.band_col) {
        let k = col.wrapping_sub(usize::from(first_col));
        if (!first_col || col != 0) && (!last_col || col + 1 != cols) {
            push(if k % 2 == 0 {
                style.band1_v.as_deref()
            } else {
                style.band2_v.as_deref()
            });
        }
    }
    if on(|p| p.band_row) {
        let k = row.wrapping_sub(usize::from(first_row));
        if (!first_row || row != 0) && (!last_row || row + 1 != rows) {
            push(if k % 2 == 0 {
                style.band1_h.as_deref()
            } else {
                style.band2_h.as_deref()
            });
        }
    }
    if last_col && col + 1 == cols {
        push(style.last_col.as_deref());
    }
    if first_col && col == 0 {
        push(style.first_col.as_deref());
    }
    if last_row && row + 1 == rows {
        push(style.last_row.as_deref());
    }
    if first_row && row == 0 {
        push(style.first_row.as_deref());
    }
    out
}

/// A cell's border on one side: its own, or the last style part's.
fn border<'a>(
    own: Option<&'a Line>,
    parts: &[&'a TablePartStyle],
    pick: impl Fn(&'a usual_drawingml::table::CellBorders) -> Option<&'a ThemeableLine>,
) -> Option<&'a Line> {
    own.or_else(|| {
        parts
            .iter()
            .rev()
            .find_map(|p| p.cell.as_deref()?.borders.as_deref().and_then(&pick))
            .and_then(|b| b.ln.as_deref())
    })
}

impl Ctx<'_> {
    fn table_style(&self, t: &Table) -> Option<&TableStyle> {
        let list = &self.deck.table_styles.as_ref()?.xml;
        let id = t.style_id().or(list.def.as_deref())?;
        list.styles
            .iter()
            .find(|s| s.style_id.as_deref() == Some(id))
    }

    /// A cell's text props from the style, put under the runs' own.
    #[allow(clippy::unused_self)]
    fn styled_body(
        &self,
        body: &usual_drawingml::text::TextBody,
        parts: &[&TablePartStyle],
    ) -> usual_drawingml::text::TextBody {
        let mut style = RunProps::default();
        for p in parts {
            let Some(tx) = p.text.as_deref() else {
                continue;
            };
            match tx.b.as_deref() {
                Some("on") => style.b = Some(true),
                Some("off") => style.b = Some(false),
                _ => {}
            }
            match tx.i.as_deref() {
                Some("on") => style.i = Some(true),
                Some("off") => style.i = Some(false),
                _ => {}
            }
            let color = tx
                .color
                .as_deref()
                .or_else(|| tx.font_ref.as_deref().and_then(|f| f.color.as_deref()));
            if let Some(c) = color {
                style.fill = Some(Box::new(Fill::Solid(usual_drawingml::color::ColorHolder {
                    color: Some(Box::new(c.clone())),
                    ..Default::default()
                })));
            }
            if let Some(idx) = tx.font_ref.as_deref().and_then(|f| f.idx.as_deref()) {
                let face = match idx {
                    "major" => Some("+mj-lt"),
                    "minor" => Some("+mn-lt"),
                    _ => None,
                };
                if let Some(face) = face {
                    style.latin = Some(Box::new(TextFont {
                        typeface: Some(face.into()),
                        ..Default::default()
                    }));
                }
            }
        }
        let mut body = body.clone();
        let merge = |own: &mut Option<Box<RunProps>>| {
            let mut r = own.as_deref().cloned().unwrap_or_default();
            r.b = r.b.or(style.b);
            r.i = r.i.or(style.i);
            if r.fill.is_none() {
                r.fill.clone_from(&style.fill);
            }
            if r.latin.is_none() {
                r.latin.clone_from(&style.latin);
            }
            *own = Some(Box::new(r));
        };
        for p in &mut body.paragraphs {
            for run in &mut p.runs {
                match run {
                    usual_drawingml::text::TextRun::Run(r) => merge(&mut r.r_pr),
                    usual_drawingml::text::TextRun::Break(b) => merge(&mut b.r_pr),
                    usual_drawingml::text::TextRun::Field(f) => merge(&mut f.r_pr),
                    usual_drawingml::text::TextRun::Other(_) => {}
                }
            }
            merge(&mut p.end_para_rpr);
        }
        body
    }

    #[allow(clippy::too_many_lines)]
    pub(super) fn cells(
        &self,
        r: &ResolvedShape,
        shape: &ShapeChoice,
        t: &Table,
        m: Matrix,
        boxes: &mut Vec<super::CellBox>,
    ) -> Vec<Item> {
        let style = self.table_style(t);
        let widths: Vec<f64> = t
            .tbl_grid
            .iter()
            .flat_map(|g| &g.columns)
            .map(|c| to_px(c.w.unwrap_or(0)))
            .collect();
        let mut heights: Vec<f64> = t.rows.iter().map(|row| to_px(row.h.unwrap_or(0))).collect();
        let (rows, cols) = (t.rows.len(), widths.len());
        let margin = |v: Option<i64>, d: i64| to_px(v.unwrap_or(d));
        // Text first: a row is as tall as its tallest one-row cell's text.
        let mut texts = vec![vec![None; cols]; rows];
        for (ri, row) in t.rows.iter().enumerate() {
            for (ci, cell) in row.cells.iter().enumerate().take(cols) {
                if cell.h_merge == Some(true) || cell.v_merge == Some(true) {
                    continue;
                }
                let span_c = usize::try_from(cell.grid_span.unwrap_or(1).max(1)).unwrap_or(1);
                let span_r = usize::try_from(cell.row_span.unwrap_or(1).max(1)).unwrap_or(1);
                let w: f64 = widths[ci..(ci + span_c).min(cols)].iter().sum();
                let pr = cell.tc_pr.as_deref();
                let (ml, mr) = (
                    margin(pr.and_then(|p| p.mar_l), 91_440),
                    margin(pr.and_then(|p| p.mar_r), 91_440),
                );
                let (mt, mb) = (
                    margin(pr.and_then(|p| p.mar_t), 45_720),
                    margin(pr.and_then(|p| p.mar_b), 45_720),
                );
                let parts = style
                    .map(|s| parts(s, t, ri, ci, rows, cols))
                    .unwrap_or_default();
                let Some(body) = cell.tx_body.as_deref() else {
                    continue;
                };
                let body = self.styled_body(body, &parts);
                let Some(mut text) = self.deck.resolved_body(&r.id, &body) else {
                    continue;
                };
                // Measured from the top: in the measuring box a centred or bottom anchor
                // would put the text a long way down.
                text.body.anchor = None;
                text.body.autofit = None;
                let name = format!(
                    "{}:{}:{}",
                    r.id,
                    row.id,
                    t.tbl_grid
                        .as_deref()
                        .map_or("", |g| g.columns[ci].id.as_str())
                );
                let item = self.text(
                    &name,
                    shape,
                    &text,
                    [ml, mt, (w - mr).max(ml), 1e9],
                    super::IDENTITY,
                    true,
                );
                if let Some(item) = item {
                    let used = item
                        .lines
                        .iter()
                        .map(|l| l.y + l.height)
                        .fold(0.0, f64::max)
                        + mb;
                    // Text turned on its side runs down the cell: it leaves the row as it is.
                    let vert = pr.and_then(|p| p.vert.clone()).filter(|v| v != "horz");
                    if span_r == 1 && used > heights[ri] && vert.is_none() {
                        heights[ri] = used;
                    }
                    text.body.anchor = pr.and_then(|p| p.anchor.clone());
                    text.body.vert = vert;
                    texts[ri][ci] = Some((item, text, [ml, mt, mr, mb]));
                }
            }
        }
        let x_at = |c: usize| widths[..c.min(cols)].iter().sum::<f64>();
        let y_at = |r: usize| heights[..r.min(rows)].iter().sum::<f64>();
        let mut fills = Vec::new();
        let mut borders = Vec::new();
        let mut words = Vec::new();
        let rels = self.rels_of(r);
        for (ri, row) in t.rows.iter().enumerate() {
            for (ci, cell) in row.cells.iter().enumerate().take(cols) {
                if cell.h_merge == Some(true) || cell.v_merge == Some(true) {
                    continue;
                }
                let span_c = usize::try_from(cell.grid_span.unwrap_or(1).max(1)).unwrap_or(1);
                let span_r = usize::try_from(cell.row_span.unwrap_or(1).max(1)).unwrap_or(1);
                let (x0, y0) = (x_at(ci), y_at(ri));
                let (x1, y1) = (x_at(ci + span_c), y_at(ri + span_r));
                let cm = super::mul(m, super::translate(x0, y0));
                let (w, h) = (x1 - x0, y1 - y0);
                let pr = cell.tc_pr.as_deref();
                let parts = style
                    .map(|s| parts(s, t, ri, ci, rows, cols))
                    .unwrap_or_default();
                let fill = pr.and_then(|p| p.fill.as_deref()).cloned().or_else(|| {
                    parts.iter().rev().find_map(|p| {
                        let c = p.cell.as_deref()?;
                        c.fill
                            .as_deref()
                            .and_then(|f| f.fill.as_deref())
                            .cloned()
                            .or_else(|| {
                                let color = c.fill_ref.as_deref()?.color.as_deref()?.clone();
                                Some(Fill::Solid(usual_drawingml::color::ColorHolder {
                                    color: Some(Box::new(color)),
                                    ..Default::default()
                                }))
                            })
                    })
                });
                let name = format!(
                    "{}:{}:{}",
                    r.id,
                    row.id,
                    t.tbl_grid
                        .as_deref()
                        .map_or("", |g| g.columns[ci].id.as_str())
                );
                boxes.push(super::CellBox {
                    name: name.clone(),
                    row: ri,
                    column: ci,
                    row_span: span_r,
                    column_span: span_c,
                    transform: m,
                    x: round(x0),
                    y: round(y0),
                    width: round(w),
                    height: round(h),
                });
                if let Some(p) = fill
                    .as_ref()
                    .and_then(|f| super::paint(self.deck, &self.scope, rels, f))
                {
                    fills.push(Item::Path(PathItem {
                        id: name.clone(),
                        transform: cm,
                        d: super::rect_path(w, h),
                        fill: Some(p),
                        fill_mode: None,
                        fill_slide: None,
                        line: None,
                        effects: None,
                    }));
                }
                let last_c = ci + span_c >= cols;
                let last_r = ri + span_r >= rows;
                let sides = [
                    (
                        border(pr.and_then(|p| p.ln_l.as_deref()), &parts, |b| {
                            if ci == 0 {
                                b.left.as_deref()
                            } else {
                                b.inside_v.as_deref()
                            }
                        }),
                        (0.0, 0.0, 0.0, h),
                    ),
                    (
                        border(pr.and_then(|p| p.ln_r.as_deref()), &parts, |b| {
                            if last_c {
                                b.right.as_deref()
                            } else {
                                b.inside_v.as_deref()
                            }
                        }),
                        (w, 0.0, w, h),
                    ),
                    (
                        border(pr.and_then(|p| p.ln_t.as_deref()), &parts, |b| {
                            if ri == 0 {
                                b.top.as_deref()
                            } else {
                                b.inside_h.as_deref()
                            }
                        }),
                        (0.0, 0.0, w, 0.0),
                    ),
                    (
                        border(pr.and_then(|p| p.ln_b.as_deref()), &parts, |b| {
                            if last_r {
                                b.bottom.as_deref()
                            } else {
                                b.inside_h.as_deref()
                            }
                        }),
                        (0.0, h, w, h),
                    ),
                    (
                        border(pr.and_then(|p| p.ln_tl_to_br.as_deref()), &parts, |b| {
                            b.tl2br.as_deref()
                        }),
                        (0.0, 0.0, w, h),
                    ),
                    (
                        border(pr.and_then(|p| p.ln_bl_to_tr.as_deref()), &parts, |b| {
                            b.tr2bl.as_deref()
                        }),
                        (0.0, h, w, 0.0),
                    ),
                ];
                for (line, (a, b, c, d)) in sides {
                    if let Some(s) = line.and_then(|l| stroke(self.deck, &self.scope, rels, l)) {
                        let d = format!(
                            "M{} {}L{} {}",
                            super::fmt_n(a),
                            super::fmt_n(b),
                            super::fmt_n(c),
                            super::fmt_n(d)
                        );
                        borders.push(Item::Path(PathItem {
                            id: name.clone(),
                            transform: cm,
                            d,
                            fill: None,
                            fill_mode: None,
                            fill_slide: None,
                            line: Some(s),
                            effects: None,
                        }));
                    }
                }
                if let Some((_, text, [ml, mt, mr, mb])) = texts[ri][ci].take()
                    && let Some(item) = self.text(
                        &name,
                        shape,
                        &text,
                        [ml, mt, (w - mr).max(ml), (h - mb).max(mt)],
                        cm,
                        true,
                    )
                {
                    words.push(Item::Text(item));
                }
            }
        }
        let _ = round;
        fills.into_iter().chain(borders).chain(words).collect()
    }
}
