use super::{
    Package, Relations, bit,
    print::{absolute, qualified},
};
use crate::{
    Chart, ChartAnchor, ChartKind, DataRange, DrawingContent, DrawingPlacement, Error, ImageFormat,
    LegendPosition, Stacking, Workbook,
    xlsx::{
        Omissions,
        drawings::{CHART, DML, EMU, XDR},
    },
};
use usual_ooxml::xml::{REL, Writer};

fn start(w: &mut Writer, at: ChartAnchor, width: u32, height: u32) {
    w.open("xdr:oneCellAnchor", &[]);
    w.open("xdr:from", &[]);
    for (tag, n) in [
        ("xdr:col", u64::from(at.col)),
        ("xdr:colOff", u64::from(at.dx) * u64::from(EMU)),
        ("xdr:row", u64::from(at.row)),
        ("xdr:rowOff", u64::from(at.dy) * u64::from(EMU)),
    ] {
        w.leaf(tag, &[], &n.to_string());
    }
    w.close("xdr:from");
    w.empty(
        "xdr:ext",
        &[
            ("cx", &(u64::from(width) * u64::from(EMU)).to_string()),
            ("cy", &(u64::from(height) * u64::from(EMU)).to_string()),
        ],
    );
}
fn end(w: &mut Writer) {
    w.empty("xdr:clientData", &[]);
    w.close("xdr:oneCellAnchor");
}
fn series_ref(
    w: &mut Writer,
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
    w.open(tag, &[]);
    w.open(inner, &[]);
    w.leaf(
        "c:f",
        &[],
        &qualified(&book.sheet(&r.sheet)?.name, &absolute(range)),
    );
    w.close(inner);
    w.close(tag);
    Ok(())
}
fn chart_xml(book: &Workbook, c: &Chart) -> Result<Option<Vec<u8>>, Error> {
    use ChartKind as K;
    let spec = &c.spec;
    let tag = match spec.kind {
        K::Bar | K::Column => "c:barChart",
        K::Line => "c:lineChart",
        K::Area => "c:areaChart",
        K::Pie => "c:pieChart",
        K::Doughnut => "c:doughnutChart",
        K::Scatter => "c:scatterChart",
        K::Radar => "c:radarChart",
        _ => return Ok(None),
    };
    let pie = matches!(spec.kind, K::Pie | K::Doughnut);
    let scatter = spec.kind == K::Scatter;
    let mut w = Writer::new();
    w.open("c:chartSpace", &[("xmlns:c", CHART), ("xmlns:a", DML)]);
    w.open("c:chart", &[]);
    if let Some(title) = &spec.title {
        w.open("c:title", &[]);
        w.open("c:tx", &[]);
        w.open("c:rich", &[]);
        w.empty("a:bodyPr", &[]);
        w.empty("a:lstStyle", &[]);
        w.open("a:p", &[]);
        w.open("a:r", &[]);
        w.leaf("a:t", &[], title);
        w.close("a:r");
        w.close("a:p");
        w.close("c:rich");
        w.close("c:tx");
        w.close("c:title");
    }
    w.open("c:plotArea", &[]);
    w.empty("c:layout", &[]);
    w.open(tag, &[]);
    if tag == "c:barChart" {
        w.empty(
            "c:barDir",
            &[("val", if spec.kind == K::Bar { "bar" } else { "col" })],
        );
    }
    if matches!(spec.kind, K::Bar | K::Column | K::Area | K::Line) {
        let grouping = match spec.stacking {
            Stacking::Percent => "percentStacked",
            Stacking::Stacked => "stacked",
            Stacking::None if tag == "c:barChart" => "clustered",
            Stacking::None => "standard",
        };
        w.empty("c:grouping", &[("val", grouping)]);
    }
    if scatter {
        w.empty("c:scatterStyle", &[("val", "marker")]);
    }
    if spec.kind == K::Radar {
        w.empty("c:radarStyle", &[("val", "standard")]);
    }
    for (i, ser) in spec.series.iter().enumerate() {
        w.open("c:ser", &[]);
        w.empty("c:idx", &[("val", &i.to_string())]);
        w.empty("c:order", &[("val", &i.to_string())]);
        if spec.header {
            let mut head = ser.range.clone();
            head.range.end_row = head.range.start_row;
            head.range.end_col = head.range.start_col;
            series_ref(&mut w, book, "c:tx", &head, false, false)?;
        }
        if let Some(labels) = &spec.labels {
            series_ref(
                &mut w,
                book,
                if scatter { "c:xVal" } else { "c:cat" },
                labels,
                scatter,
                spec.header,
            )?;
        }
        series_ref(
            &mut w,
            book,
            if scatter { "c:yVal" } else { "c:val" },
            &ser.range,
            true,
            spec.header,
        )?;
        w.close("c:ser");
    }
    if spec.kind == K::Doughnut {
        w.empty(
            "c:holeSize",
            &[("val", &spec.hole.unwrap_or(50).to_string())],
        );
    }
    if !pie {
        for n in ["1", "2"] {
            w.empty("c:axId", &[("val", n)]);
        }
    }
    w.close(tag);
    if !pie {
        for (id, cross, pos, axis) in [
            ("1", "2", "b", if scatter { "c:valAx" } else { "c:catAx" }),
            ("2", "1", "l", "c:valAx"),
        ] {
            w.open(axis, &[]);
            w.empty("c:axId", &[("val", id)]);
            w.open("c:scaling", &[]);
            w.empty("c:orientation", &[("val", "minMax")]);
            w.close("c:scaling");
            w.empty("c:axPos", &[("val", pos)]);
            w.empty("c:crossAx", &[("val", cross)]);
            w.empty("c:crosses", &[("val", "autoZero")]);
            w.close(axis);
        }
    }
    w.close("c:plotArea");
    if spec.legend != LegendPosition::None {
        w.open("c:legend", &[]);
        w.empty(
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
        w.close("c:legend");
    }
    w.empty("c:plotVisOnly", &[("val", bit(!spec.include_hidden))]);
    w.close("c:chart");
    w.close("c:chartSpace");
    Ok(Some(w.finish()))
}
pub(super) fn write(
    w: &mut Writer,
    book: &Workbook,
    i: usize,
    p: &mut Package,
    sheet_rels: &mut Relations,
    omitted: &mut Omissions,
) -> Result<(), Error> {
    let s = &book.sheets[i];
    let mut rels = Relations::new();
    let mut x = Writer::new();
    x.open(
        "xdr:wsDr",
        &[
            ("xmlns:xdr", XDR),
            ("xmlns:a", DML),
            ("xmlns:r", REL),
            ("xmlns:c", CHART),
        ],
    );
    for d in &s.objects.insert.drawings {
        let DrawingContent::Picture {
            format,
            bytes,
            alt_text,
        } = &d.content
        else {
            omitted.insert("shapes and text boxes".into());
            continue;
        };
        let (ext, kind) = match format {
            ImageFormat::Png => ("png", "image/png"),
            ImageFormat::Jpeg => ("jpeg", "image/jpeg"),
            ImageFormat::Gif => ("gif", "image/gif"),
            ImageFormat::Webp => ("webp", "image/webp"),
            ImageFormat::Bmp => ("bmp", "image/bmp"),
            ImageFormat::Tiff => ("tiff", "image/tiff"),
            ImageFormat::Ico => ("ico", "image/x-icon"),
        };
        p.images += 1;
        let file = format!("media/image{}.{ext}", p.images);
        p.add(&format!("xl/{file}"), kind, bytes);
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
        start(&mut x, at, width, height);
        x.open("xdr:pic", &[]);
        x.open("xdr:nvPicPr", &[]);
        x.empty(
            "xdr:cNvPr",
            &[
                ("id", &rels.0.len().to_string()),
                ("name", &d.id),
                ("descr", alt_text),
            ],
        );
        x.open("xdr:cNvPicPr", &[]);
        x.empty("a:picLocks", &[("noChangeAspect", bit(d.lock_aspect))]);
        x.close("xdr:cNvPicPr");
        x.close("xdr:nvPicPr");
        x.open("xdr:blipFill", &[]);
        x.empty("a:blip", &[("r:embed", &rid)]);
        x.open("a:stretch", &[]);
        x.empty("a:fillRect", &[]);
        x.close("a:stretch");
        x.close("xdr:blipFill");
        x.open("xdr:spPr", &[]);
        x.open("a:prstGeom", &[("prst", "rect")]);
        x.empty("a:avLst", &[]);
        x.close("a:prstGeom");
        x.close("xdr:spPr");
        x.close("xdr:pic");
        end(&mut x);
    }
    for c in &s.objects.charts {
        let Some(bytes) = chart_xml(book, c)? else {
            omitted.insert(format!("{:?} chart", c.spec.kind));
            continue;
        };
        p.charts += 1;
        let file = format!("charts/chart{}.xml", p.charts);
        p.add(
            &format!("xl/{file}"),
            "application/vnd.openxmlformats-officedocument.drawingml.chart+xml",
            &bytes,
        );
        let rid = rels.add("chart", format!("../{file}"), false);
        start(&mut x, c.anchor, c.width, c.height);
        x.open("xdr:graphicFrame", &[]);
        x.open("xdr:nvGraphicFramePr", &[]);
        x.empty(
            "xdr:cNvPr",
            &[("id", &rels.0.len().to_string()), ("name", &c.id)],
        );
        x.empty("xdr:cNvGraphicFramePr", &[]);
        x.close("xdr:nvGraphicFramePr");
        x.open("xdr:xfrm", &[]);
        x.empty("a:off", &[("x", "0"), ("y", "0")]);
        x.empty("a:ext", &[("cx", "0"), ("cy", "0")]);
        x.close("xdr:xfrm");
        x.open("a:graphic", &[]);
        x.open("a:graphicData", &[("uri", CHART)]);
        x.empty("c:chart", &[("r:id", &rid)]);
        x.close("a:graphicData");
        x.close("a:graphic");
        x.close("xdr:graphicFrame");
        end(&mut x);
    }
    if rels.0.is_empty() {
        return Ok(());
    }
    x.close("xdr:wsDr");
    let file = format!("drawing{}.xml", i + 1);
    p.add(
        &format!("xl/drawings/{file}"),
        "application/vnd.openxmlformats-officedocument.drawing+xml",
        &x.finish(),
    );
    p.zip
        .add(&format!("xl/drawings/_rels/{file}.rels"), &rels.xml());
    let id = sheet_rels.add("drawing", format!("../drawings/{file}"), false);
    w.empty("drawing", &[("r:id", &id)]);
    Ok(())
}
