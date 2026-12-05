use super::{
    Omissions, SpreadsheetElement,
    package::{part, relationships},
};
use crate::{
    ChartAnchor, ChartSpec, DataRange, Drawing, DrawingContent, DrawingPlacement, Error,
    ImageFormat, Op, Workbook, parse_range,
};
use serde_json::json;
use usual_ooxml::{
    xml::{Element, REL},
    zip::Archive,
};

pub(super) const XDR: &str = "http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing";
pub(super) const DML: &str = "http://schemas.openxmlformats.org/drawingml/2006/main";
pub(super) const CHART: &str = "http://schemas.openxmlformats.org/drawingml/2006/chart";
pub(super) const EMU: u32 = 9525;

fn descendant<'a>(e: &'a Element, ns: &str, name: &str) -> Option<&'a Element> {
    if e.is(ns, name) {
        return Some(e);
    }
    e.elements().find_map(|c| descendant(c, ns, name))
}
fn marker(e: &Element) -> Option<ChartAnchor> {
    let n = |name| e.child(XDR, name)?.text().parse::<u32>().ok();
    Some(ChartAnchor {
        row: n("row")?,
        col: n("col")?,
        dx: n("colOff").unwrap_or(0) / EMU,
        dy: n("rowOff").unwrap_or(0) / EMU,
    })
}
fn spec(book: &Workbook, root: &Element) -> Option<ChartSpec> {
    let plot = descendant(root, CHART, "plotArea")?;
    let chart = plot.elements().find(|c| c.name.ends_with("Chart"))?;
    let val = |e: &Element, tag| {
        e.child(CHART, tag)
            .and_then(|s| s.a("val"))
            .map(str::to_owned)
    };
    let kind = match chart.name.as_str() {
        "barChart" if val(chart, "barDir").as_deref() == Some("bar") => "bar",
        "barChart" => "column",
        "lineChart" => "line",
        "areaChart" => "area",
        "pieChart" => "pie",
        "doughnutChart" => "doughnut",
        "scatterChart" => "scatter",
        "radarChart" => "radar",
        "bubbleChart" => "bubble",
        _ => return None,
    };
    let reference = |s: &Element| {
        let formula = descendant(s, CHART, "f")?.text();
        let (name, addr) = formula.rsplit_once('!')?;
        let name = name.trim_matches('\'').replace("''", "'");
        let sheet = book
            .sheets
            .iter()
            .find(|s| s.name.eq_ignore_ascii_case(&name))?
            .id
            .clone();
        Some(DataRange {
            sheet,
            range: parse_range(addr).ok()?,
        })
    };
    let mut series = Vec::new();
    let mut labels = None;
    for ser in chart.elements().filter(|e| e.is(CHART, "ser")) {
        if labels.is_none() {
            labels = ser
                .child(CHART, "cat")
                .or_else(|| ser.child(CHART, "xVal"))
                .and_then(reference);
        }
        series.push(
            json!({"range":reference(ser.child(CHART,"val").or_else(||ser.child(CHART,"yVal"))?)?}),
        );
    }
    let title = descendant(root, CHART, "title")
        .and_then(|t| descendant(t, DML, "t"))
        .map(Element::text);
    let stacking = match val(chart, "grouping").as_deref() {
        Some("stacked") => "stacked",
        Some("percentStacked") => "percent",
        _ => "none",
    };
    serde_json::from_value(
        json!({"kind":kind,"series":series,"labels":labels,"title":title,"stacking":stacking}),
    )
    .ok()
}
pub(super) fn read(
    book: &mut Workbook,
    id: &str,
    zip: &Archive<'_>,
    path: &str,
    omitted: &mut Omissions,
) -> Result<(), Error> {
    let root = part(zip, path)?;
    let rels = relationships(zip, path)?;
    for (i, e) in root.elements().enumerate() {
        let Some(anchor) = e.child(XDR, "from").and_then(marker) else {
            omitted.insert("absolute drawing anchor".into());
            continue;
        };
        let ext = e.child(XDR, "ext").or_else(|| descendant(e, DML, "ext"));
        let end = e.child(XDR, "to").and_then(marker);
        let size = |attr, delta: Option<u32>, fallback| {
            ext.and_then(|e| e.a(attr))
                .and_then(|s| s.parse::<u64>().ok())
                .and_then(|v| u32::try_from(v / u64::from(EMU)).ok())
                .or(delta)
                .unwrap_or(fallback)
                .max(1)
        };
        let width = size(
            "cx",
            end.map(|v| {
                v.col
                    .saturating_sub(anchor.col)
                    .saturating_mul(64)
                    .saturating_add(v.dx)
                    .saturating_sub(anchor.dx)
            }),
            400,
        );
        let height = size(
            "cy",
            end.map(|v| {
                v.row
                    .saturating_sub(anchor.row)
                    .saturating_mul(20)
                    .saturating_add(v.dy)
                    .saturating_sub(anchor.dy)
            }),
            240,
        );
        let drawing_id = format!("{id}-drawing-{i}");
        let op = if let Some(blip) = descendant(e, DML, "blip") {
            let Some(r) = blip
                .attr(REL, "embed")
                .and_then(|rid| rels.get(rid))
                .filter(|r| !r.external && r.kind == "image")
            else {
                omitted.insert("linked picture".into());
                continue;
            };
            let format = match r
                .target
                .rsplit('.')
                .next()
                .unwrap_or("")
                .to_ascii_lowercase()
                .as_str()
            {
                "png" => ImageFormat::Png,
                "jpg" | "jpeg" => ImageFormat::Jpeg,
                "gif" => ImageFormat::Gif,
                "webp" => ImageFormat::Webp,
                "bmp" => ImageFormat::Bmp,
                "tif" | "tiff" => ImageFormat::Tiff,
                "ico" => ImageFormat::Ico,
                _ => {
                    omitted.insert("picture format".into());
                    continue;
                }
            };
            let Some(bytes) = zip.read(&r.target).map_err(Error::InvalidFile)? else {
                omitted.insert("missing picture".into());
                continue;
            };
            let alt_text = descendant(e, XDR, "cNvPr")
                .and_then(|e| e.a("descr"))
                .unwrap_or("")
                .into();
            let drawing = Drawing {
                id: drawing_id,
                placement: DrawingPlacement::OverCells {
                    anchor,
                    width,
                    height,
                },
                content: DrawingContent::Picture {
                    format,
                    bytes,
                    alt_text,
                },
                rotation: 0.,
                flip_horizontal: false,
                flip_vertical: false,
                lock_aspect: descendant(e, DML, "picLocks")
                    .is_some_and(|e| e.flag("noChangeAspect")),
            };
            Op::SetDrawing {
                sheet: id.into(),
                drawing,
            }
        } else if let Some(chart) = descendant(e, CHART, "chart") {
            let Some(r) = chart
                .attr(REL, "id")
                .and_then(|rid| rels.get(rid))
                .filter(|r| !r.external && r.kind == "chart")
            else {
                omitted.insert("missing chart".into());
                continue;
            };
            let Some(spec) = spec(book, &part(zip, &r.target)?) else {
                omitted.insert("chart kind or source".into());
                continue;
            };
            Op::AddChart {
                sheet: id.into(),
                id: drawing_id,
                spec,
                anchor,
                width,
                height,
            }
        } else {
            omitted.insert("drawing shape".into());
            continue;
        };
        if book.apply_op(op).is_err() {
            omitted.insert("drawing outside supported bounds".into());
        }
    }
    Ok(())
}
