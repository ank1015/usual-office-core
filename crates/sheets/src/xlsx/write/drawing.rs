use super::{
    Package, Relations, bit,
    print::{absolute, qualified},
};
use crate::{
    Chart, ChartAnchor, ChartKind, DataRange, DrawingContent, DrawingPlacement, Error, ImageFormat,
    LegendPosition, ObjectKind, Stacking, Workbook,
    xlsx::{
        Omissions,
        drawings::{CHART, DML, EMU, XDR},
    },
};
use usual_ooxml::xml::{REL, Writer};

fn start(xml: &mut Writer, at: ChartAnchor, width: u32, height: u32) {
    xml.open("xdr:oneCellAnchor", &[]);
    xml.open("xdr:from", &[]);
    for (tag, n) in [
        ("xdr:col", u64::from(at.col)),
        ("xdr:colOff", u64::from(at.dx) * u64::from(EMU)),
        ("xdr:row", u64::from(at.row)),
        ("xdr:rowOff", u64::from(at.dy) * u64::from(EMU)),
    ] {
        xml.leaf(tag, &[], &n.to_string());
    }
    xml.close("xdr:from");
    xml.empty(
        "xdr:ext",
        &[
            ("cx", &(u64::from(width) * u64::from(EMU)).to_string()),
            ("cy", &(u64::from(height) * u64::from(EMU)).to_string()),
        ],
    );
}
fn end(xml: &mut Writer) {
    xml.empty("xdr:clientData", &[]);
    xml.close("xdr:oneCellAnchor");
}
fn series_ref(
    xml: &mut Writer,
    book: &Workbook,
    tag: &str,
    r: &DataRange,
    numeric: bool,
    header: bool,
) -> Result<(), Error> {
    let mut range = r.range;
    if header {
        if range.end_row > range.start_row {
            range.start_row += 1;
        } else if range.end_col > range.start_col {
            range.start_col += 1;
        }
    }
    let inner = if numeric { "c:numRef" } else { "c:strRef" };
    xml.open(tag, &[]);
    xml.open(inner, &[]);
    xml.leaf(
        "c:f",
        &[],
        &qualified(&book.sheet(&r.sheet)?.name, &absolute(range)),
    );
    xml.close(inner);
    xml.close(tag);
    Ok(())
}
fn chart_xml(book: &Workbook, c: &Chart) -> Result<Option<Vec<u8>>, Error> {
    use ChartKind as K;
    let spec = &c.spec;
    let mut groups = Vec::<(ChartKind, bool, Vec<usize>)>::new();
    for (index, series) in spec.series.iter().enumerate() {
        let kind = if spec.kind == K::Combo {
            match series.kind.unwrap_or(if index == 0 {
                crate::SeriesKind::Column
            } else {
                crate::SeriesKind::Line
            }) {
                crate::SeriesKind::Line => K::Line,
                crate::SeriesKind::Column => K::Column,
                crate::SeriesKind::Area => K::Area,
            }
        } else {
            spec.kind
        };
        if chart_tag(kind).is_none() {
            return Ok(None);
        }
        if let Some(group) = groups
            .iter_mut()
            .find(|g| g.0 == kind && g.1 == series.right_axis)
        {
            group.2.push(index);
        } else {
            groups.push((kind, series.right_axis, vec![index]));
        }
    }
    let pie = matches!(spec.kind, K::Pie | K::Doughnut);
    let scatter = matches!(spec.kind, K::Scatter | K::Bubble);
    let mut xml = Writer::new();
    xml.open("c:chartSpace", &[("xmlns:c", CHART), ("xmlns:a", DML)]);
    xml.open("c:chart", &[]);
    let position = spec.appearance.as_ref().and_then(|a| a.title_position);
    if let Some(title) = spec
        .title
        .as_ref()
        .filter(|_| position != Some(crate::ChartTitlePosition::None))
    {
        chart_title(
            &mut xml,
            title,
            position.map_or_else(
                || spec.insert_options.as_ref().and_then(|o| o.overlay_title) == Some(true),
                |p| p == crate::ChartTitlePosition::Overlay,
            ),
        );
    }
    xml.open("c:plotArea", &[]);
    xml.empty("c:layout", &[]);
    for (kind, right, indices) in &groups {
        plot_group(&mut xml, book, spec, *kind, *right, indices)?;
    }
    if !pie {
        for right in [false, true] {
            if !groups.iter().any(|g| g.1 == right) {
                continue;
            }
            let (cat, val) = if right { ("3", "4") } else { ("1", "2") };
            for (id, cross, pos, axis) in [
                (cat, val, "b", if scatter { "c:valAx" } else { "c:catAx" }),
                (val, cat, if right { "r" } else { "l" }, "c:valAx"),
            ] {
                write_axis(&mut xml, spec, axis, id, cross, pos, id == cat);
            }
        }
    }
    if spec.appearance.as_ref().is_some_and(|a| a.data_table)
        || spec.insert_options.as_ref().and_then(|o| o.data_table) == Some(true)
    {
        xml.open("c:dTable", &[]);
        for k in ["c:showHorzBorder", "c:showVertBorder", "c:showOutline"] {
            xml.empty(k, &[("val", "1")]);
        }
        xml.close("c:dTable");
    }
    xml.close("c:plotArea");
    if spec.legend != LegendPosition::None {
        xml.open("c:legend", &[]);
        xml.empty(
            "c:legendPos",
            &[(
                "val",
                match spec.legend {
                    LegendPosition::Top => "t",
                    LegendPosition::Bottom => "b",
                    LegendPosition::Left => "l",
                    _ => "r",
                },
            )],
        );
        xml.close("c:legend");
    }
    xml.empty("c:plotVisOnly", &[("val", bit(!spec.include_hidden))]);
    xml.close("c:chart");
    xml.close("c:chartSpace");
    Ok(Some(xml.finish()))
}
fn write_axis(
    xml: &mut Writer,
    spec: &crate::ChartSpec,
    axis: &str,
    id: &str,
    cross: &str,
    pos: &str,
    category: bool,
) {
    xml.open(axis, &[]);
    xml.empty("c:axId", &[("val", id)]);
    xml.open("c:scaling", &[]);
    xml.empty("c:orientation", &[("val", "minMax")]);
    xml.close("c:scaling");
    let options = match pos {
        "b" => &spec.horizontal_axis,
        "r" => &spec.right_vertical_axis,
        _ => &spec.vertical_axis,
    };
    if options.hidden {
        xml.empty("c:delete", &[("val", "1")]);
    }
    xml.empty("c:axPos", &[("val", pos)]);
    if let Some(title) = if category {
        spec.x_axis_title.as_deref()
    } else {
        spec.y_axis_title.as_deref()
    } {
        chart_title(xml, title, false);
    }
    xml.empty("c:crossAx", &[("val", cross)]);
    xml.empty("c:crosses", &[("val", "autoZero")]);
    xml.close(axis);
}

fn chart_title(xml: &mut Writer, title: &str, overlay: bool) {
    xml.open("c:title", &[]);
    xml.open("c:tx", &[]);
    xml.open("c:rich", &[]);
    xml.empty("a:bodyPr", &[]);
    xml.empty("a:lstStyle", &[]);
    xml.open("a:p", &[]);
    xml.open("a:r", &[]);
    xml.leaf("a:t", &[], title);
    xml.close("a:r");
    xml.close("a:p");
    xml.close("c:rich");
    xml.close("c:tx");
    if overlay {
        xml.empty("c:overlay", &[("val", "1")]);
    }
    xml.close("c:title");
}
fn chart_tag(kind: ChartKind) -> Option<&'static str> {
    use ChartKind as K;
    Some(match kind {
        K::Bar | K::Column => "c:barChart",
        K::Line => "c:lineChart",
        K::Area => "c:areaChart",
        K::Pie => "c:pieChart",
        K::Doughnut => "c:doughnutChart",
        K::Scatter => "c:scatterChart",
        K::Radar => "c:radarChart",
        K::Bubble => "c:bubbleChart",
        _ => return None,
    })
}
fn plot_group(
    xml: &mut Writer,
    book: &Workbook,
    spec: &crate::ChartSpec,
    kind: ChartKind,
    right: bool,
    indices: &[usize],
) -> Result<(), Error> {
    use ChartKind as K;
    let tag = chart_tag(kind).expect("validated chart group");
    let pie = matches!(kind, K::Pie | K::Doughnut);
    let scatter = matches!(kind, K::Scatter | K::Bubble);
    xml.open(tag, &[]);
    if tag == "c:barChart" {
        xml.empty(
            "c:barDir",
            &[("val", if kind == K::Bar { "bar" } else { "col" })],
        );
    }
    if matches!(kind, K::Bar | K::Column | K::Area | K::Line) {
        let grouping = match spec.stacking {
            Stacking::Percent => "percentStacked",
            Stacking::Stacked => "stacked",
            Stacking::None if tag == "c:barChart" => "clustered",
            Stacking::None => "standard",
        };
        xml.empty("c:grouping", &[("val", grouping)]);
    }
    if kind == K::Scatter {
        xml.empty("c:scatterStyle", &[("val", "marker")]);
    }
    if kind == K::Radar {
        xml.empty("c:radarStyle", &[("val", "standard")]);
    }
    series(xml, book, spec, scatter, indices, kind)?;
    if kind == K::Doughnut {
        xml.empty(
            "c:holeSize",
            &[("val", &spec.hole.unwrap_or(50).to_string())],
        );
    }
    if !pie {
        for n in if right { ["3", "4"] } else { ["1", "2"] } {
            xml.empty("c:axId", &[("val", n)]);
        }
    }
    xml.close(tag);
    Ok(())
}
pub(super) fn write(
    xml: &mut Writer,
    book: &Workbook,
    index: usize,
    package: &mut Package,
    sheet_rels: &mut Relations,
    omitted: &mut Omissions,
) -> Result<(), Error> {
    let sheet = &book.sheets[index];
    let mut rels = Relations::new();
    let mut drawing_xml = Writer::new();
    drawing_xml.open(
        "xdr:wsDr",
        &[
            ("xmlns:xdr", XDR),
            ("xmlns:a", DML),
            ("xmlns:r", REL),
            ("xmlns:c", CHART),
        ],
    );
    // Anchors in the sheet's stacking order, bottom first, as Excel reads them.
    for object in book.object_order(&sheet.id)? {
        let c = match object.kind {
            ObjectKind::Drawing => {
                if let Some(d) = sheet
                    .objects
                    .insert
                    .drawings
                    .iter()
                    .find(|d| d.id == object.id)
                {
                    picture(&mut drawing_xml, d, book, package, &mut rels, omitted);
                }
                continue;
            }
            ObjectKind::Chart => {
                let Some(c) = sheet.objects.charts.iter().find(|c| c.id == object.id) else {
                    continue;
                };
                c
            }
        };
        let Some(bytes) = chart_xml(book, c)? else {
            omitted.insert(format!("{:?} chart", c.spec.kind));
            continue;
        };
        chart_omissions(&c.spec, omitted);
        package.charts += 1;
        let file = format!("charts/chart{}.xml", package.charts);
        package.add(
            &format!("xl/{file}"),
            "application/vnd.openxmlformats-officedocument.drawingml.chart+xml",
            &bytes,
        );
        let rid = rels.add("chart", format!("../{file}"), false);
        start(&mut drawing_xml, c.anchor, c.width, c.height);
        drawing_xml.open("xdr:graphicFrame", &[]);
        drawing_xml.open("xdr:nvGraphicFramePr", &[]);
        drawing_xml.empty(
            "xdr:cNvPr",
            &[("id", &rels.0.len().to_string()), ("name", &c.id)],
        );
        drawing_xml.empty("xdr:cNvGraphicFramePr", &[]);
        drawing_xml.close("xdr:nvGraphicFramePr");
        drawing_xml.open("xdr:xfrm", &[]);
        drawing_xml.empty("a:off", &[("x", "0"), ("y", "0")]);
        drawing_xml.empty("a:ext", &[("cx", "0"), ("cy", "0")]);
        drawing_xml.close("xdr:xfrm");
        drawing_xml.open("a:graphic", &[]);
        drawing_xml.open("a:graphicData", &[("uri", CHART)]);
        drawing_xml.empty("c:chart", &[("r:id", &rid)]);
        drawing_xml.close("a:graphicData");
        drawing_xml.close("a:graphic");
        drawing_xml.close("xdr:graphicFrame");
        end(&mut drawing_xml);
    }
    if rels.0.is_empty() {
        return Ok(());
    }
    drawing_xml.close("xdr:wsDr");
    let file = format!("drawing{}.xml", index + 1);
    package.add(
        &format!("xl/drawings/{file}"),
        "application/vnd.openxmlformats-officedocument.drawing+xml",
        &drawing_xml.finish(),
    );
    package
        .zip
        .add(&format!("xl/drawings/_rels/{file}.rels"), &rels.xml());
    let id = sheet_rels.add("drawing", format!("../drawings/{file}"), false);
    xml.empty("drawing", &[("r:id", &id)]);
    Ok(())
}

fn series(
    xml: &mut Writer,
    book: &Workbook,
    spec: &crate::ChartSpec,
    scatter: bool,
    indices: &[usize],
    kind: ChartKind,
) -> Result<(), Error> {
    for &index in indices {
        let ser = &spec.series[index];
        xml.open("c:ser", &[]);
        xml.empty("c:idx", &[("val", &index.to_string())]);
        xml.empty("c:order", &[("val", &index.to_string())]);
        if spec.header {
            let mut head = ser.range.clone();
            head.range.end_row = head.range.start_row;
            head.range.end_col = head.range.start_col;
            series_ref(xml, book, "c:tx", &head, false, false)?;
        }
        if let Some(color) = &ser.color {
            xml.open("c:spPr", &[]);
            xml.open("a:solidFill", &[]);
            xml.empty("a:srgbClr", &[("val", color.trim_start_matches('#'))]);
            xml.close("a:solidFill");
            xml.close("c:spPr");
        }
        if let Some(labels) = &spec.labels {
            series_ref(
                xml,
                book,
                if scatter { "c:xVal" } else { "c:cat" },
                labels,
                scatter,
                spec.header,
            )?;
        }
        series_ref(
            xml,
            book,
            if scatter { "c:yVal" } else { "c:val" },
            &ser.range,
            true,
            spec.header,
        )?;
        if kind == ChartKind::Bubble
            && let Some(size) = spec
                .insert_options
                .as_ref()
                .and_then(|o| o.bubble_sizes.as_ref())
        {
            series_ref(xml, book, "c:bubbleSize", size, true, spec.header)?;
        }
        xml.close("c:ser");
    }
    Ok(())
}

fn image_type(format: ImageFormat) -> (&'static str, &'static str) {
    match format {
        ImageFormat::Png => ("png", "image/png"),
        ImageFormat::Jpeg => ("jpeg", "image/jpeg"),
        ImageFormat::Gif => ("gif", "image/gif"),
        ImageFormat::Webp => ("webp", "image/webp"),
        ImageFormat::Bmp => ("bmp", "image/bmp"),
        ImageFormat::Tiff => ("tiff", "image/tiff"),
        ImageFormat::Ico => ("ico", "image/x-icon"),
        ImageFormat::Svg => ("svg", "image/svg+xml"),
        ImageFormat::Emf => ("emf", "image/x-emf"),
        ImageFormat::Wmf => ("wmf", "image/x-wmf"),
    }
}

fn picture(
    drawing_xml: &mut Writer,
    d: &crate::Drawing,
    book: &Workbook,
    package: &mut Package,
    rels: &mut Relations,
    omitted: &mut Omissions,
) {
    let DrawingContent::Picture {
        format,
        asset,
        alt_text,
    } = &d.content
    else {
        let reason = match &d.content {
            DrawingContent::Ink { .. } => "ink strokes",
            _ => "shapes and text boxes",
        };
        omitted.insert(reason.into());
        return;
    };
    let Some(bytes) = book.assets.get(asset) else {
        omitted.insert("pictures whose bytes were not added".into());
        return;
    };
    let (ext, kind) = image_type(*format);
    package.images += 1;
    let file = format!("media/image{}.{ext}", package.images);
    package.add(&format!("xl/{file}"), kind, bytes);
    let rid = rels.add("image", format!("../{file}"), false);
    let (at, width, height) = match d.placement {
        DrawingPlacement::OverCells {
            anchor,
            width,
            height,
        } => (anchor, width, height),
        DrawingPlacement::InCell { cell } => {
            omitted.insert("in-cell placement (picture floats over the cell)".into());
            (
                ChartAnchor {
                    row: cell.row,
                    col: cell.col,
                    dx: 0,
                    dy: 0,
                },
                64,
                20,
            )
        }
    };
    start(drawing_xml, at, width, height);
    drawing_xml.open("xdr:pic", &[]);
    drawing_xml.open("xdr:nvPicPr", &[]);
    drawing_xml.empty(
        "xdr:cNvPr",
        &[
            ("id", &rels.0.len().to_string()),
            ("name", d.details.name.as_ref().unwrap_or(&d.id)),
            ("title", &d.details.alt_title),
            ("descr", alt_text),
        ],
    );
    drawing_xml.open("xdr:cNvPicPr", &[]);
    drawing_xml.empty("a:picLocks", &[("noChangeAspect", bit(d.lock_aspect))]);
    drawing_xml.close("xdr:cNvPicPr");
    drawing_xml.close("xdr:nvPicPr");
    drawing_xml.open("xdr:blipFill", &[]);
    drawing_xml.empty("a:blip", &[("r:embed", &rid)]);
    if let Some([t, r, b, l]) = d.details.crop {
        drawing_xml.empty(
            "a:srcRect",
            &[
                ("t", &(t * 1000.).round().to_string()),
                ("r", &(r * 1000.).round().to_string()),
                ("b", &(b * 1000.).round().to_string()),
                ("l", &(l * 1000.).round().to_string()),
            ],
        );
    }
    drawing_xml.open("a:stretch", &[]);
    drawing_xml.empty("a:fillRect", &[]);
    drawing_xml.close("a:stretch");
    drawing_xml.close("xdr:blipFill");
    drawing_xml.open("xdr:spPr", &[]);
    drawing_xml.open(
        "a:xfrm",
        &[
            ("rot", &(d.rotation * 60_000.).round().to_string()),
            ("flipH", bit(d.flip_horizontal)),
            ("flipV", bit(d.flip_vertical)),
        ],
    );
    drawing_xml.empty("a:off", &[("x", "0"), ("y", "0")]);
    drawing_xml.empty(
        "a:ext",
        &[
            ("cx", &(u64::from(width) * u64::from(EMU)).to_string()),
            ("cy", &(u64::from(height) * u64::from(EMU)).to_string()),
        ],
    );
    drawing_xml.close("a:xfrm");
    drawing_xml.open("a:prstGeom", &[("prst", "rect")]);
    drawing_xml.empty("a:avLst", &[]);
    drawing_xml.close("a:prstGeom");
    picture_effects(drawing_xml, &d.details);
    drawing_xml.close("xdr:spPr");
    drawing_xml.close("xdr:pic");
    end(drawing_xml);
}

fn picture_effects(xml: &mut Writer, details: &crate::DrawingDetails) {
    if let Some(color) = &details.border {
        xml.open("a:ln", &[("w", "19050")]);
        xml.open("a:solidFill", &[]);
        xml.empty("a:srgbClr", &[("val", &color[1..])]);
        xml.close("a:solidFill");
        xml.close("a:ln");
    }
    if details.shadow {
        xml.open("a:effectLst", &[]);
        xml.open(
            "a:outerShdw",
            &[("blurRad", "38100"), ("dist", "38100"), ("dir", "2700000")],
        );
        xml.open("a:srgbClr", &[("val", "000000")]);
        xml.empty("a:alpha", &[("val", "35000")]);
        xml.close("a:srgbClr");
        xml.close("a:outerShdw");
        xml.close("a:effectLst");
    }
}

fn chart_omissions(spec: &crate::ChartSpec, omitted: &mut Omissions) {
    if spec.subtitle.is_some()
        || spec.background.is_some()
        || spec.font.is_some()
        || spec.border.is_some()
        || spec.horizontal_axis != crate::AxisOptions::default()
        || spec.vertical_axis != crate::AxisOptions::default()
        || spec.right_vertical_axis != crate::AxisOptions::default()
        || spec.pie_label != crate::PieLabel::default()
        || spec.series.iter().any(|s| {
            s.line_width.is_some()
                || s.point_size.is_some()
                || s.point_shape.is_some()
                || s.data_labels.is_some()
                || s.trendline.is_some()
        })
        || spec
            .insert_options
            .as_ref()
            .is_some_and(|o| o.line.is_some() || o.markers.is_some() || o.filled_radar.is_some())
    {
        omitted.insert("chart appearance, labels or trendlines".into());
    }
}
