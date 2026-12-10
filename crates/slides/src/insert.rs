//! Reads for the editor's Insert work: a table's structure and the built-in table styles
//! (SLIDES-TABLE-001, -004), a picture's crop and adjustments (SLIDES-SHAPE-011) and a chart's
//! spec and data (SLIDES-CHART-001).

#![allow(clippy::cast_precision_loss)]

use crate::api::{round2, to_px};
use crate::chart::{ChartLink, ChartSeriesView, ChartView};
use crate::model::{Deck, Owner, Rels, rel_target};
use crate::pml::ShapeChoice;
use serde::Serialize;
use usual_drawingml::props::{BlipEffect, FillMode};

/// The relationships of the part an object is on.
pub(crate) fn owner_rels<'a>(owner: &Owner<'a>) -> Option<&'a Rels> {
    Some(match owner {
        Owner::Slide(s) => &s.rels,
        Owner::Layout(_, l) => &l.rels,
        Owner::Master(m) => &m.rels,
        Owner::Notes(s) => &s.notes.as_ref()?.rels,
        Owner::NotesMaster(m) | Owner::HandoutMaster(m) => &m.rels,
    })
}

/// A table style as the gallery lists it.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Slides"))]
#[serde(rename_all = "camelCase")]
pub struct TableStyleView {
    pub id: String,
    pub name: String,
    /// `light`, `medium`, `dark` or `custom` (the file's own).
    pub group: String,
}

/// A cell of [`TableView`].
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Slides"))]
#[serde(rename_all = "camelCase")]
pub struct TableCellView {
    /// `<table>:<row>:<column>`.
    pub name: String,
    pub row: usize,
    pub column: usize,
    pub row_span: usize,
    pub column_span: usize,
    /// Covered by another cell's span.
    pub merged: bool,
    /// Its margins in px, `PowerPoint`'s defaults (0.1" and 0.05") when it has none.
    pub margins: CellMargins,
    /// `top`, `middle` or `bottom`.
    pub anchor: String,
    /// Its first paragraph's alignment: `left`, `center`, `right`, `justify` or `distributed`.
    pub align: String,
}

/// A cell's margins in px.
#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Slides"))]
pub struct CellMargins {
    pub left: f64,
    pub right: f64,
    pub top: f64,
    pub bottom: f64,
}

/// A table's structure (`deck.table`).
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Slides"))]
#[serde(rename_all = "camelCase")]
pub struct TableView {
    pub id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub style: Option<String>,
    pub options: crate::ops::TableOptions,
    /// Column ids and widths in px.
    pub columns: Vec<(String, f64)>,
    /// Row ids and heights in px.
    pub rows: Vec<(String, f64)>,
    pub cells: Vec<TableCellView>,
}

/// A picture's crop and adjustments (`deck.picture`).
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Slides"))]
#[serde(rename_all = "camelCase")]
pub struct PictureView {
    pub id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub asset: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub crop: Option<crate::ops::CropSpec>,
    /// `stretch` or `tile`.
    pub fit: String,
    pub transparency: f64,
    /// Picture Corrections: brightness and contrast -1 to 1, saturation 0 to 4 (1 for none).
    pub brightness: f64,
    pub contrast: f64,
    pub saturation: f64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub alt_text: Option<String>,
}

impl Deck {
    /// `PowerPoint`'s built-in table styles in its gallery's order, then the file's own others.
    pub fn table_styles(&self) -> Vec<TableStyleView> {
        let mut out: Vec<TableStyleView> = crate::edit::table_style_list()
            .into_iter()
            .map(|(id, name, group)| TableStyleView { id, name, group })
            .collect();
        if let Some(p) = &self.table_styles {
            for s in &p.xml.styles {
                let Some(id) = s.style_id.clone() else {
                    continue;
                };
                if out.iter().any(|o| o.id.eq_ignore_ascii_case(&id)) {
                    continue;
                }
                let name = s.style_name.clone().unwrap_or_else(|| id.clone());
                out.push(TableStyleView {
                    id,
                    name,
                    group: "custom".into(),
                });
            }
        }
        out
    }

    /// A table's structure: its style, options, rows, columns and cells.
    pub fn table(&self, id: &str) -> Option<TableView> {
        let (_, shape) = self.shape(id)?;
        let t = crate::edit::table_of(shape)?;
        let pr = t.tbl_pr.as_deref();
        let flag = |f: fn(&usual_drawingml::table::TableProps) -> Option<bool>| {
            pr.and_then(f).unwrap_or(false)
        };
        let options = crate::ops::TableOptions {
            first_row: Some(flag(|p| p.first_row)),
            last_row: Some(flag(|p| p.last_row)),
            first_col: Some(flag(|p| p.first_col)),
            last_col: Some(flag(|p| p.last_col)),
            band_row: Some(flag(|p| p.band_row)),
            band_col: Some(flag(|p| p.band_col)),
        };
        let columns: Vec<(String, f64)> = t
            .tbl_grid
            .as_deref()
            .map(|g| {
                g.columns
                    .iter()
                    .map(|c| (c.id.clone(), round2(to_px(c.w.unwrap_or(0)))))
                    .collect()
            })
            .unwrap_or_default();
        let rows: Vec<(String, f64)> = t
            .rows
            .iter()
            .map(|r| (r.id.clone(), round2(to_px(r.h.unwrap_or(0)))))
            .collect();
        let mut cells = Vec::new();
        for (r, row) in t.rows.iter().enumerate() {
            for (c, cell) in row.cells.iter().enumerate() {
                let Some((cid, _)) = columns.get(c) else {
                    continue;
                };
                let span = |v: Option<i32>| usize::try_from(v.unwrap_or(1).max(1)).unwrap_or(1);
                cells.push(TableCellView {
                    name: format!("{id}:{}:{cid}", row.id),
                    row: r,
                    column: c,
                    row_span: span(cell.row_span),
                    column_span: span(cell.grid_span),
                    merged: cell.h_merge == Some(true) || cell.v_merge == Some(true),
                    margins: cell_margins(cell.tc_pr.as_deref()),
                    anchor: match cell.tc_pr.as_deref().and_then(|p| p.anchor.as_deref()) {
                        Some("ctr") => "middle",
                        Some("b") => "bottom",
                        _ => "top",
                    }
                    .into(),
                    align: match cell
                        .tx_body
                        .as_deref()
                        .and_then(|b| b.paragraphs.first())
                        .and_then(|p| p.p_pr.as_deref())
                        .and_then(|p| p.algn.as_deref())
                    {
                        Some("ctr") => "center",
                        Some("r") => "right",
                        Some("just") => "justify",
                        Some("dist") => "distributed",
                        _ => "left",
                    }
                    .into(),
                });
            }
        }
        Some(TableView {
            id: id.to_owned(),
            style: t.style_id().map(str::to_owned),
            options,
            columns,
            rows,
            cells,
        })
    }

    /// The Picture Styles gallery's names, in its order (`setPictureStyle`'s 0 to 27).
    pub fn picture_styles(&self) -> Vec<String> {
        crate::edit::picture_styles::NAMES
            .iter()
            .map(|n| (*n).to_owned())
            .collect()
    }

    /// A picture's asset, crop, fit, transparency, corrections and alt text.
    pub fn picture(&self, id: &str) -> Option<PictureView> {
        let (owner, shape) = self.shape(id)?;
        let ShapeChoice::Picture(p) = shape else {
            return None;
        };
        let fill = p.blip_fill.as_deref();
        let blip = fill.and_then(|f| f.blip.as_deref());
        let asset = blip
            .and_then(|b| b.embed.as_deref())
            .and_then(|rid| rel_target(owner_rels(&owner)?, rid))
            .and_then(|path| self.assets.iter().find(|a| a.path == path))
            .map(|a| a.id.clone());
        let crop = fill.and_then(|f| f.src_rect.as_deref()).map(|r| {
            let f = |v: Option<i64>| round2(v.unwrap_or(0) as f64 / 100_000.0 * 100.0) / 100.0;
            crate::ops::CropSpec {
                left: f(r.l),
                top: f(r.t),
                right: f(r.r),
                bottom: f(r.b),
            }
        });
        let transparency = blip
            .and_then(|b| {
                b.effects.iter().find_map(|e| match e {
                    BlipEffect::AlphaModFix(a) => a.amt,
                    _ => None,
                })
            })
            .map_or(0.0, |amt| round2(1.0 - amt as f64 / 100_000.0));
        let lum = blip.and_then(|b| {
            b.effects.iter().find_map(|e| match e {
                BlipEffect::Luminance(l) => Some(l),
                _ => None,
            })
        });
        let fixed = |v: Option<i64>| round2(v.unwrap_or(0) as f64 / 100_000.0);
        let office = blip.and_then(crate::edit::pictures::office_saturation);
        let saturation = office.map_or_else(
            || {
                blip.and_then(|b| {
                    b.effects.iter().find_map(|e| match e {
                        BlipEffect::Hsl(h) => h.sat,
                        _ => None,
                    })
                })
                .map_or(1.0, |s| round2(1.0 + s as f64 / 100_000.0))
            },
            |(s, _)| round2(s),
        );
        let fit = match fill.and_then(|f| f.mode.as_deref()) {
            Some(FillMode::Tile(_)) => "tile",
            _ => "stretch",
        };
        let alt_text = shape.non_visual().and_then(|nv| nv.descr.clone());
        Some(PictureView {
            id: id.to_owned(),
            asset,
            crop,
            fit: fit.into(),
            transparency,
            brightness: fixed(lum.and_then(|l| l.bright)),
            contrast: fixed(lum.and_then(|l| l.contrast)),
            saturation,
            alt_text,
        })
    }

    /// A chart's spec and data, its colours worked out with the theme of the place it is on.
    pub fn chart(&self, id: &str) -> Option<ChartView> {
        let (owner, shape) = self.shape(id)?;
        self.chart_view(owner, shape)
    }

    pub(crate) fn chart_view(&self, owner: Owner<'_>, shape: &ShapeChoice) -> Option<ChartView> {
        let rid = crate::edit::chart_rel(shape)?;
        let path = rel_target(owner_rels(&owner)?, &rid)?;
        let part = self.charts.iter().find(|c| c.path == path)?;
        let m = crate::chart::read(&part.xml)?;
        let (gap_width, overlap, plain_lines) = crate::chart::look(&part.xml);
        let scope = self.scope(owner);
        let hex = |c: &usual_drawingml::color::Color| scope.color(c)[..7].to_owned();
        let scheme = |name: &str| hex(&usual_drawingml::color::Color::scheme(name));
        let accents: Vec<String> = (1..=6).map(|i| scheme(&format!("accent{i}"))).collect();
        let font = scope
            .theme
            .and_then(|t| t.xml.fonts())
            .and_then(|f| f.minor.as_deref())
            .and_then(|m| m.latin.as_deref())
            .and_then(|l| l.typeface.clone())
            .unwrap_or_else(|| "Calibri".into());
        let data = crate::chart::data_of(&m);
        let series = m
            .series
            .iter()
            .map(|(name, values, color)| ChartSeriesView {
                name: name.clone(),
                values: values.clone(),
                color: color.as_ref().map(hex),
            })
            .collect();
        Some(ChartView {
            kind: m.kind,
            stacking: m.stacking,
            markers: m.markers,
            title: m.title,
            legend: m.legend,
            style: m.style,
            categories: m.categories,
            series,
            data,
            link: part.link.clone().map(|l: ChartLink| l),
            accents,
            font,
            text_color: scheme("tx1"),
            gap_width,
            overlap,
            plain_lines,
        })
    }
}

fn cell_margins(pr: Option<&usual_drawingml::table::CellProps>) -> CellMargins {
    let px = |v: Option<i64>, default: i64| round2(to_px(v.unwrap_or(default)));
    CellMargins {
        left: px(pr.and_then(|p| p.mar_l), 91_440),
        right: px(pr.and_then(|p| p.mar_r), 91_440),
        top: px(pr.and_then(|p| p.mar_t), 45_720),
        bottom: px(pr.and_then(|p| p.mar_b), 45_720),
    }
}
