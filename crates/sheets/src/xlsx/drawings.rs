use super::{
    Omissions, SpreadsheetElement,
    package::{part, relationships},
};
use crate::{
    AxisOptions, ChartAnchor, ChartKind, ChartSeries, ChartSpec, DataRange, Drawing,
    DrawingContent, DrawingDetails, DrawingPlacement, Error, ImageFormat, LegendPosition, Op,
    PieLabel, SeriesKind, Stacking, Workbook, parse_range,
};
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
fn reference(book: &Workbook, source: &Element) -> Option<DataRange> {
    let formula = descendant(source, CHART, "f")?.text();
    let (name, addr) = formula.rsplit_once('!')?;
    let name = name
        .strip_prefix('\'')
        .and_then(|n| n.strip_suffix('\''))
        .unwrap_or(name)
        .replace("''", "'");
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
}
fn val<'a>(el: &'a Element, tag: &str) -> Option<&'a str> {
    el.child(CHART, tag)?.a("val")
}
fn chart_kind(el: &Element) -> Option<ChartKind> {
    Some(match el.name.as_str() {
        "barChart" if val(el, "barDir") == Some("bar") => ChartKind::Bar,
        "barChart" => ChartKind::Column,
        "lineChart" => ChartKind::Line,
        "areaChart" => ChartKind::Area,
        "pieChart" => ChartKind::Pie,
        "doughnutChart" => ChartKind::Doughnut,
        "scatterChart" => ChartKind::Scatter,
        "radarChart" => ChartKind::Radar,
        "bubbleChart" => ChartKind::Bubble,
        _ => return None,
    })
}
fn series_kind(kind: ChartKind) -> Option<SeriesKind> {
    match kind {
        ChartKind::Column => Some(SeriesKind::Column),
        ChartKind::Line => Some(SeriesKind::Line),
        ChartKind::Area => Some(SeriesKind::Area),
        _ => None,
    }
}
fn title(el: &Element) -> Option<String> {
    el.child(CHART, "title")
        .and_then(|t| descendant(t, DML, "t"))
        .map(Element::text)
}
fn chart_options(
    chart: &Element,
    plot: &Element,
    bubble_sizes: Option<DataRange>,
) -> Option<crate::ChartOptions> {
    let overlay = chart
        .child(CHART, "title")
        .and_then(|t| val(t, "overlay"))
        .is_some_and(|v| matches!(v, "1" | "true"));
    let table = plot.child(CHART, "dTable").is_some();
    (overlay || table || bubble_sizes.is_some()).then_some(crate::ChartOptions {
        overlay_title: overlay.then_some(true),
        data_table: table.then_some(true),
        bubble_sizes,
        ..Default::default()
    })
}
struct ParsedSeries {
    series: Vec<ChartSeries>,
    labels: Option<crate::DataRange>,
    header: bool,
    bubble_sizes: Option<crate::DataRange>,
}

fn read_series(
    book: &Workbook,
    groups: &[&Element],
    combo: bool,
    right_axis: Option<&str>,
) -> Option<ParsedSeries> {
    let mut labels = None;
    let mut series = Vec::new();
    let mut header = false;
    let mut bubble_sizes = None;
    for &group in groups {
        let group_series_kind = if combo {
            match chart_kind(group) {
                Some(k) => Some(series_kind(k)?),
                None => None,
            }
        } else {
            None
        };
        let right = right_axis.is_some_and(|r| {
            group
                .elements()
                .any(|e| e.is(CHART, "axId") && e.a("val") == Some(r))
        });
        for ser in group.elements().filter(|e| e.is(CHART, "ser")) {
            let data = |key| ser.child(CHART, key).and_then(|e| reference(book, e));
            let mut range = data("val").or_else(|| data("yVal"))?;
            let mut category = data("cat").or_else(|| data("xVal"));
            if let Some(head) = data("tx")
                && head.sheet == range.sheet
            {
                let r = &mut range.range;
                if head.range.start_col == r.start_col
                    && head.range.start_row.checked_add(1) == Some(r.start_row)
                {
                    r.start_row -= 1;
                    if let Some(c) = &mut category {
                        c.range.start_row = c.range.start_row.saturating_sub(1);
                    }
                    header = true;
                } else if head.range.start_row == r.start_row
                    && head.range.start_col.checked_add(1) == Some(r.start_col)
                {
                    r.start_col -= 1;
                    if let Some(c) = &mut category {
                        c.range.start_col = c.range.start_col.saturating_sub(1);
                    }
                    header = true;
                }
            }
            if labels.is_none() {
                labels = category;
            }
            if bubble_sizes.is_none() {
                bubble_sizes = data("bubbleSize");
            }
            let color = ser
                .child(CHART, "spPr")
                .and_then(|p| descendant(p, DML, "srgbClr"))
                .and_then(|c| c.a("val"))
                .map(|v| format!("#{}", v.to_ascii_lowercase()));
            let index = val(ser, "order")
                .and_then(|v| v.parse::<usize>().ok())
                .unwrap_or(series.len());
            series.push((
                index,
                ChartSeries {
                    range,
                    name: None,
                    outline: None,
                    color,
                    kind: group_series_kind,
                    right_axis: right,
                    line_width: None,
                    point_size: None,
                    point_shape: None,
                    data_labels: None,
                    trendline: None,
                },
            ));
        }
    }
    usual_base::sort::sort_by_key(&mut series, |s| s.0);
    Some(ParsedSeries {
        series: series.into_iter().map(|(_, s)| s).collect(),
        labels,
        header,
        bubble_sizes,
    })
}

fn spec(book: &Workbook, root: &Element) -> Option<ChartSpec> {
    let chart = root.child(CHART, "chart")?;
    let plot = chart.child(CHART, "plotArea")?;
    let groups: Vec<_> = plot
        .elements()
        .filter(|c| c.name.ends_with("Chart"))
        .collect();
    let first = *groups.first()?;
    let combo = groups.iter().any(|g| chart_kind(g) != chart_kind(first));
    let kind = if combo {
        ChartKind::Combo
    } else {
        chart_kind(first)?
    };
    let right_axis = plot
        .elements()
        .find(|e| e.is(CHART, "valAx") && val(e, "axPos") == Some("r"))
        .and_then(|e| val(e, "axId"));
    let ParsedSeries {
        series,
        labels,
        header,
        bubble_sizes,
    } = read_series(book, &groups, combo, right_axis)?;
    let axis = |positions: &[&str]| {
        plot.elements()
            .filter(|e| e.name.ends_with("Ax"))
            .find(|a| val(a, "axPos").is_some_and(|pos| positions.contains(&pos)))
    };
    let axis_title = |positions: &[&str]| axis(positions).and_then(title);
    let axis_options = |pos| AxisOptions {
        hidden: axis(&[pos])
            .and_then(|a| val(a, "delete"))
            .is_some_and(|v| matches!(v, "true" | "1")),
        ..Default::default()
    };
    let options = chart_options(chart, plot, bubble_sizes).map(Box::new);
    let legend = chart
        .child(CHART, "legend")
        .map_or(LegendPosition::None, |e| match val(e, "legendPos") {
            Some("b") => LegendPosition::Bottom,
            Some("t") => LegendPosition::Top,
            Some("l") => LegendPosition::Left,
            Some("r") => LegendPosition::Right,
            _ => LegendPosition::Auto,
        });
    let stacking = match val(first, "grouping") {
        Some("stacked") => Stacking::Stacked,
        Some("percentStacked") => Stacking::Percent,
        _ => Stacking::None,
    };
    Some(ChartSpec {
        kind,
        stacking,
        title: title(chart),
        subtitle: None,
        x_axis_title: axis_title(&["b", "t"]),
        y_axis_title: axis_title(&["l", "r"]),
        legend,
        labels,
        series,
        header,
        include_hidden: val(chart, "plotVisOnly") == Some("0"),
        background: None,
        font: None,
        border: None,
        horizontal_axis: axis_options("b"),
        vertical_axis: axis_options("l"),
        right_vertical_axis: axis_options("r"),
        pie_label: PieLabel::default(),
        hole: val(first, "holeSize").and_then(|v| v.parse::<u32>().ok()),
        insert_options: options,
        appearance: None,
    })
}
fn picture_details(e: &Element) -> DrawingDetails {
    DrawingDetails {
        name: descendant(e, XDR, "cNvPr")
            .and_then(|p| p.a("name"))
            .filter(|s| !s.trim().is_empty())
            .map(str::to_owned),
        alt_title: descendant(e, XDR, "cNvPr")
            .and_then(|p| p.a("title"))
            .unwrap_or_default()
            .into(),
        border: descendant(e, DML, "ln")
            .and_then(|p| descendant(p, DML, "srgbClr"))
            .and_then(|p| p.a("val"))
            .filter(|v| v.len() == 6 && v.bytes().all(|c| c.is_ascii_hexdigit()))
            .map(|v| format!("#{v}")),
        shadow: descendant(e, DML, "outerShdw").is_some(),
        crop: descendant(e, DML, "srcRect")
            .map(|p| {
                ["t", "r", "b", "l"].map(|a| {
                    p.a(a)
                        .and_then(|v| v.parse::<f64>().ok())
                        .unwrap_or_default()
                        / 1000.
                })
            })
            .filter(|[t, r, b, l]| {
                [t, r, b, l].iter().all(|v| (0.0..100.0).contains(*v))
                    && t + b < 100.
                    && l + r < 100.
            }),
        ..DrawingDetails::default()
    }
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
    for e in root.elements() {
        let Some(anchor) = e.child(XDR, "from").and_then(marker) else {
            omitted.insert("absolute drawing anchor".into());
            continue;
        };
        let (width, height) = size(e, anchor, book.sheet(id)?);
        let op = if let Some(blip) = descendant(e, DML, "blip") {
            let Some((format, bytes)) = picture_source(blip, &rels, zip, omitted)? else {
                continue;
            };
            let alt_text = descendant(e, XDR, "cNvPr")
                .and_then(|e| e.a("descr"))
                .unwrap_or("")
                .into();
            let transform = e
                .child(XDR, "pic")
                .and_then(|pic| pic.child(XDR, "spPr"))
                .and_then(|p| p.child(DML, "xfrm"));
            let drawing = Drawing {
                details: picture_details(e),
                id: format!(
                    "{id}-picture-{}",
                    book.sheet(id)?.objects.insert.drawings.len() + 1
                ),
                placement: DrawingPlacement::OverCells {
                    anchor,
                    width,
                    height,
                },
                content: DrawingContent::Picture {
                    format,
                    asset: book.assets.add(&bytes),
                    alt_text,
                },
                rotation: transform
                    .and_then(|x| x.a("rot")?.parse::<f64>().ok())
                    .unwrap_or(0.)
                    / 60_000.,
                flip_horizontal: transform.is_some_and(|x| x.flag("flipH")),
                flip_vertical: transform.is_some_and(|x| x.flag("flipV")),
                lock_aspect: descendant(e, DML, "picLocks")
                    .is_some_and(|e| e.flag("noChangeAspect")),
                // Put on top: anchors come bottom first.
                z: 0,
            };
            Op::SetDrawing {
                sheet: id.into(),
                drawing: Box::new(drawing),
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
            let chart_part = part(zip, &r.target)?;
            if [
                "trendline",
                "dLbls",
                "errBars",
                "marker",
                "view3D",
                "dispUnits",
            ]
            .iter()
            .any(|tag| descendant(&chart_part, CHART, tag).is_some())
            {
                omitted.insert("chart appearance, labels or trendlines".into());
            }
            let Some(spec) = spec(book, &chart_part) else {
                omitted.insert("chart kind or source".into());
                continue;
            };
            Op::AddChart {
                sheet: id.into(),
                id: format!("{id}-chart-{}", book.sheet(id)?.objects.charts.len() + 1),
                spec: Box::new(spec),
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

fn size(e: &Element, anchor: ChartAnchor, sheet: &crate::sheet::Sheet) -> (u32, u32) {
    let ext = e.child(XDR, "ext").or_else(|| descendant(e, DML, "ext"));
    let end = e.child(XDR, "to").and_then(marker);
    let size = |attr, delta: Option<u32>, fallback| {
        ext.and_then(|e| e.a(attr))
            .and_then(|s| s.parse::<u64>().ok())
            .and_then(|v| u32::try_from(v / u64::from(EMU)).ok())
            .filter(|v| *v > 0)
            .or(delta)
            .unwrap_or(fallback)
            .max(1)
    };
    let width = size(
        "cx",
        end.map(|v| {
            sheet
                .columns
                .visible_span(anchor.col, v.col, 64)
                .saturating_add(v.dx)
                .saturating_sub(anchor.dx)
        }),
        400,
    );
    let height = size(
        "cy",
        end.map(|v| {
            sheet
                .rows
                .visible_span(anchor.row, v.row, 20)
                .saturating_add(v.dy)
                .saturating_sub(anchor.dy)
        }),
        240,
    );
    (width, height)
}

fn picture_source(
    blip: &Element,
    rels: &super::Relationships,
    zip: &Archive<'_>,
    omitted: &mut Omissions,
) -> Result<Option<(ImageFormat, Vec<u8>)>, Error> {
    let Some(r) = blip
        .attr(REL, "embed")
        .and_then(|rid| rels.get(rid))
        .filter(|r| !r.external && r.kind == "image")
    else {
        omitted.insert("linked picture".into());
        return Ok(None);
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
            return Ok(None);
        }
    };
    let Some(bytes) = zip.read(&r.target).map_err(Error::InvalidFile)? else {
        omitted.insert("missing picture".into());
        return Ok(None);
    };
    Ok(Some((format, bytes)))
}
