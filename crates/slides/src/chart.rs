//! Charts (SLIDES-CHART-001 to -003): a chart part held as its XML, read into a spec and data,
//! and written again from them.
//!
//! The spec is the slides engine's subset of the sheets one (`kind`, `stacking`, `markers`,
//! `title`, `legend`, `style`). The data is rows of values, the first row the series' names and
//! the first column the categories (a scatter chart's x values). A change writes the part's
//! `c:chart` again and keeps the rest of the part as it was.

#![allow(
    clippy::cast_precision_loss,
    clippy::cast_possible_truncation,
    clippy::cast_sign_loss,
    clippy::format_push_string,
    clippy::too_many_lines
)]

use crate::model::Rels;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use usual_drawingml::color::{Color, ColorHolder};
use usual_drawingml::xml::{Cx, XmlElement as _};
use usual_ooxml::tree::Node;

/// The content type of a chart part.
pub const CHART_TYPE: &str = "application/vnd.openxmlformats-officedocument.drawingml.chart+xml";
/// The relationship type from a slide to its chart.
pub const CHART_REL: &str =
    "http://schemas.openxmlformats.org/officeDocument/2006/relationships/chart";

/// A chart part: its XML as the file had it or as the engine wrote it, its relationships, and
/// the data link it follows.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase")]
pub struct ChartPart {
    pub path: String,
    /// The `c:chartSpace` element, as XML.
    pub xml: String,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[cfg_attr(feature = "schema", schemars(with = "Vec<crate::schema::Rel>"))]
    pub rels: Rels,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub link: Option<ChartLink>,
}

/// A range of a sheet tab in the same workbook that a chart's data follows.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Slides"))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ChartLink {
    /// The sheet tab's id in the workbook.
    pub tab: String,
    /// The range, as `Sheet1!A1:D5` or `A1:D5`.
    pub range: String,
}

/// A chart's spec, as `addShape` and `updateChart` give it. Every field may be left out.
#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Slides"))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ChartSpec {
    /// `column`, `bar`, `line`, `area`, `pie`, `doughnut` or `scatter`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub kind: Option<String>,
    /// `none`, `stacked` or `percent`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub stacking: Option<String>,
    /// A line chart's markers.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub markers: Option<bool>,
    /// The title; `null` (or empty) for none.
    #[serde(
        default,
        deserialize_with = "crate::api::nullable",
        skip_serializing_if = "Option::is_none"
    )]
    pub title: Option<Option<String>>,
    /// `none`, `top`, `bottom`, `left` or `right`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub legend: Option<String>,
    /// `colorful`, or `accent1` … `accent6` for one accent's shades.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub style: Option<String>,
    /// The data link; `null` takes it off, keeping the values.
    #[serde(
        default,
        deserialize_with = "crate::api::nullable",
        skip_serializing_if = "Option::is_none"
    )]
    pub link: Option<Option<ChartLink>>,
}

/// One series as read.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Slides"))]
#[serde(rename_all = "camelCase")]
pub struct ChartSeriesView {
    pub name: String,
    pub values: Vec<Option<f64>>,
    /// Worked out with the theme, `#rrggbb`; absent when the part gives none.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub color: Option<String>,
}

/// A chart as `deck.chart` reads it, and as the display list carries it (SLIDES-CHART-001).
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Slides"))]
#[serde(rename_all = "camelCase")]
pub struct ChartView {
    /// As the spec's, or `other` for a kind the engine does not model.
    pub kind: String,
    pub stacking: String,
    pub markers: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
    pub legend: String,
    pub style: String,
    pub categories: Vec<String>,
    pub series: Vec<ChartSeriesView>,
    /// The data as `setChartData` takes it.
    #[cfg_attr(feature = "tsify", tsify(type = "(string | number | null)[][]"))]
    pub data: Vec<Vec<Value>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub link: Option<ChartLink>,
    /// The theme's accents, `#rrggbb`, for series without a colour.
    pub accents: Vec<String>,
    /// The theme's body font and text colour.
    pub font: String,
    pub text_color: String,
    /// Columns' and bars' gap between categories and overlap of series, in percent of a
    /// column's width (`c:gapWidth`, 150 when absent; `c:overlap`, 0).
    pub gap_width: f64,
    pub overlap: f64,
    /// The value axis' gridlines carry no line of their own: `PowerPoint` draws them, and both
    /// axis lines, in the text colour.
    pub plain_lines: bool,
}

/// What [`ChartView`] says of a chart's columns and lines: gap width, overlap and plain lines.
pub fn look(xml: &str) -> (f64, f64, bool) {
    let Ok(root) = usual_ooxml::tree::parse(xml) else {
        return (150.0, 0.0, false);
    };
    let plot = child(&root, "c:chart").and_then(|c| child(c, "c:plotArea"));
    let bars = plot.and_then(|p| {
        p.elements()
            .find(|e| e.is("c:barChart") || e.is("c:bar3DChart"))
    });
    let number = |name: &str, default: f64| {
        bars.and_then(|b| val(b, name))
            .and_then(|v| v.trim_end_matches('%').parse().ok())
            .unwrap_or(default)
    };
    let plain = plot
        .and_then(|p| p.elements().find(|e| e.is("c:valAx")))
        .and_then(|a| child(a, "c:majorGridlines"))
        .is_some_and(|g| child(g, "c:spPr").is_none());
    (number("c:gapWidth", 150.0), number("c:overlap", 0.0), plain)
}

/// A chart's model, as read from its part: the spec with every field given, and the data.
#[derive(Debug, Clone, PartialEq)]
pub struct Model {
    pub kind: String,
    pub stacking: String,
    pub markers: bool,
    pub title: Option<String>,
    pub legend: String,
    pub style: String,
    pub categories: Vec<String>,
    pub series: Vec<Series>,
}

/// A series: its name, values and colour.
pub type Series = (String, Vec<Option<f64>>, Option<Color>);

pub const KINDS: [&str; 7] = [
    "column", "bar", "line", "area", "pie", "doughnut", "scatter",
];

fn child<'a>(n: &'a Node, q: &str) -> Option<&'a Node> {
    n.child(q)
}

fn val<'a>(n: &'a Node, q: &str) -> Option<&'a str> {
    child(n, q)?.attr("val")
}

/// The texts of a cache or literal (`c:strCache`, `c:numCache`, `c:strLit`, `c:numLit`), by
/// point index.
fn points(n: Option<&Node>) -> Vec<String> {
    let Some(n) = n else { return Vec::new() };
    let cache = ["c:strRef", "c:numRef"]
        .iter()
        .find_map(|r| child(n, r))
        .and_then(|r| child(r, "c:strCache").or_else(|| child(r, "c:numCache")))
        .or_else(|| child(n, "c:strLit"))
        .or_else(|| child(n, "c:numLit"))
        .or_else(|| child(n, "c:multiLvlStrRef").and_then(|r| child(r, "c:multiLvlStrCache")));
    let Some(cache) = cache else {
        // A name given as text.
        return child(n, "c:v").map(|v| vec![v.text()]).unwrap_or_default();
    };
    let count = val(cache, "c:ptCount")
        .and_then(|v| v.parse::<usize>().ok())
        .unwrap_or(0);
    let mut out = vec![String::new(); count];
    let pts: Vec<&Node> = cache.elements().filter(|e| e.is("c:pt")).collect();
    for p in pts {
        let i = p
            .attr("idx")
            .and_then(|v| v.parse::<usize>().ok())
            .unwrap_or(0);
        if i >= 10_000 {
            continue;
        }
        if i >= out.len() {
            out.resize(i + 1, String::new());
        }
        out[i] = child(p, "c:v").map(Node::text).unwrap_or_default();
    }
    // A multi-level cache: its first level's points.
    if out.is_empty()
        && let Some(lvl) = cache.elements().find(|e| e.is("c:lvl"))
    {
        out = lvl
            .elements()
            .filter(|e| e.is("c:pt"))
            .map(|p| child(p, "c:v").map(Node::text).unwrap_or_default())
            .collect();
    }
    out
}

fn solid_color(sp: Option<&Node>, cx: &Cx<'_>, line: bool) -> Option<Color> {
    let sp = sp?;
    let fill = if line {
        child(sp, "a:ln").and_then(|l| child(l, "a:solidFill"))
    } else {
        child(sp, "a:solidFill")
    }?;
    ColorHolder::read(fill, cx).color.map(|c| *c)
}

/// Reads a chart part's XML. `None` when it is not a chart.
pub fn read(xml: &str) -> Option<Model> {
    let root = usual_ooxml::tree::parse(xml).ok()?;
    let cx = Cx::new(xml);
    if !root.is("c:chartSpace") {
        return None;
    }
    let chart = child(&root, "c:chart")?;
    let plot = child(chart, "c:plotArea")?;
    let types: Vec<&Node> = plot
        .elements()
        .filter(|e| e.local.ends_with("Chart"))
        .collect();
    let first = types.first().copied();
    let (kind, line_series) = match first.map(|t| t.local.as_str()) {
        Some("barChart") => {
            let dir = first.and_then(|t| val(t, "c:barDir")).unwrap_or("col");
            (if dir == "bar" { "bar" } else { "column" }, false)
        }
        Some("lineChart") => ("line", true),
        Some("areaChart") => ("area", false),
        Some("pieChart") => ("pie", false),
        Some("doughnutChart") => ("doughnut", false),
        Some("scatterChart") => ("scatter", true),
        _ => ("other", false),
    };
    let grouping = first.and_then(|t| val(t, "c:grouping")).unwrap_or("");
    let stacking = match grouping {
        "stacked" => "stacked",
        "percentStacked" => "percent",
        _ => "none",
    };
    let mut categories: Vec<String> = Vec::new();
    let mut series = Vec::new();
    let mut markers = false;
    for t in &types {
        for s in t.elements().filter(|e| e.is("c:ser")) {
            let name = points(child(s, "c:tx")).join(" ");
            let (cat, values) = if kind == "scatter" {
                (child(s, "c:xVal"), child(s, "c:yVal"))
            } else {
                (child(s, "c:cat"), child(s, "c:val"))
            };
            let cats = points(cat);
            if cats.len() > categories.len() {
                categories = cats;
            }
            let values: Vec<Option<f64>> = points(values)
                .iter()
                .map(|v| v.trim().parse::<f64>().ok().filter(|f| f.is_finite()))
                .collect();
            let sp = child(s, "c:spPr");
            let color =
                solid_color(sp, &cx, line_series).or_else(|| solid_color(sp, &cx, !line_series));
            if kind == "line"
                && child(s, "c:marker")
                    .and_then(|m| val(m, "c:symbol"))
                    .is_none_or(|v| v != "none")
            {
                markers = true;
            }
            series.push((name, values, color));
        }
    }
    if kind == "line"
        && first
            .and_then(|t| val(t, "c:marker"))
            .is_some_and(|v| v == "0")
    {
        markers = false;
    }
    let title = child(chart, "c:title").map(|t| {
        let mut out = String::new();
        collect_text(t, &mut out);
        out
    });
    let deleted = val(chart, "c:autoTitleDeleted").is_some_and(|v| v == "1" || v == "true");
    let title = match title {
        Some(t) if !t.is_empty() => Some(t),
        // An automatic title: the only series' name, as PowerPoint shows it.
        Some(_) if !deleted => Some(if series.len() == 1 {
            series[0].0.clone()
        } else {
            "Chart Title".to_owned()
        }),
        _ => None,
    };
    let legend = child(chart, "c:legend").map_or("none", |l| match val(l, "c:legendPos") {
        Some("t") => "top",
        Some("l") => "left",
        Some("r" | "tr") => "right",
        _ => "bottom",
    });
    let style = style_of(&series);
    Some(Model {
        kind: kind.to_owned(),
        stacking: stacking.to_owned(),
        markers,
        title,
        legend: legend.to_owned(),
        style,
        categories,
        series,
    })
}

/// Which colour set the series' colours are: each accent in turn, or one accent's shades.
fn style_of(series: &[Series]) -> String {
    let scheme = |c: &Option<Color>| match c.as_ref().map(|c| &c.value) {
        Some(usual_drawingml::color::ColorValue::Scheme(s)) => Some(s.clone()),
        _ => None,
    };
    let names: Vec<Option<String>> = series.iter().map(|s| scheme(&s.2)).collect();
    if names.len() > 1
        && let Some(Some(first)) = names.first()
        && names.iter().all(|n| n.as_ref() == Some(first))
    {
        return first.clone();
    }
    "colorful".to_owned()
}

fn collect_text(n: &Node, out: &mut String) {
    for e in n.elements() {
        if e.is("a:t") || e.is("c:v") {
            out.push_str(&e.text());
        } else {
            collect_text(e, out);
        }
    }
}

/// The data as `setChartData` takes it, from a model.
pub fn data_of(m: &Model) -> Vec<Vec<Value>> {
    let rows = m
        .categories
        .len()
        .max(m.series.iter().map(|s| s.1.len()).max().unwrap_or(0));
    let mut out = Vec::with_capacity(rows + 1);
    let mut head = vec![Value::String(String::new())];
    head.extend(m.series.iter().map(|s| Value::String(s.0.clone())));
    out.push(head);
    for r in 0..rows {
        let label = m.categories.get(r).cloned().unwrap_or_default();
        let mut row = vec![if m.kind == "scatter" {
            label
                .parse::<f64>()
                .ok()
                .and_then(serde_json::Number::from_f64)
                .map_or(Value::String(label.clone()), Value::Number)
        } else {
            Value::String(label)
        }];
        for s in &m.series {
            row.push(
                s.1.get(r)
                    .copied()
                    .flatten()
                    .and_then(serde_json::Number::from_f64)
                    .map_or(Value::Null, Value::Number),
            );
        }
        out.push(row);
    }
    out
}

fn text_of(v: &Value) -> String {
    match v {
        Value::String(s) => s.clone(),
        Value::Number(n) => n.to_string(),
        Value::Bool(b) => if *b { "TRUE" } else { "FALSE" }.to_owned(),
        _ => String::new(),
    }
}

fn number_of(v: &Value) -> Option<f64> {
    match v {
        Value::Number(n) => n.as_f64().filter(|f| f.is_finite()),
        Value::String(s) => s.trim().parse::<f64>().ok().filter(|f| f.is_finite()),
        _ => None,
    }
}

/// Puts data into a model: its categories and series, keeping each series' colour by place.
pub fn set_data(m: &mut Model, data: &[Vec<Value>]) {
    let head = data.first().cloned().unwrap_or_default();
    let columns = data.iter().map(Vec::len).max().unwrap_or(0).max(1);
    let colors: Vec<Option<Color>> = m.series.iter().map(|s| s.2.clone()).collect();
    m.categories = data
        .iter()
        .skip(1)
        .map(|r| r.first().map(text_of).unwrap_or_default())
        .collect();
    m.series = (1..columns)
        .map(|c| {
            let name = head.get(c).map(text_of).unwrap_or_default();
            let values = data
                .iter()
                .skip(1)
                .map(|r| r.get(c).and_then(number_of))
                .collect();
            (name, values, colors.get(c - 1).cloned().flatten())
        })
        .collect();
}

/// The column letters of a 0-based index.
fn column_name(mut i: usize) -> String {
    let mut out = Vec::new();
    loop {
        out.push(b'A' + (i % 26) as u8);
        if i < 26 {
            break;
        }
        i = i / 26 - 1;
    }
    out.reverse();
    String::from_utf8(out).unwrap_or_default()
}

fn esc(t: &str) -> String {
    crate::edit::escape(t)
}

fn str_ref(f: &str, values: &[String]) -> String {
    let mut out = format!(
        "<c:strRef><c:f>{f}</c:f><c:strCache><c:ptCount val=\"{}\"/>",
        values.len()
    );
    for (i, v) in values.iter().enumerate() {
        out.push_str(&format!("<c:pt idx=\"{i}\"><c:v>{}</c:v></c:pt>", esc(v)));
    }
    out.push_str("</c:strCache></c:strRef>");
    out
}

fn num_ref(f: &str, values: &[Option<f64>]) -> String {
    let mut out = format!(
        "<c:numRef><c:f>{f}</c:f><c:numCache><c:formatCode>General</c:formatCode><c:ptCount val=\"{}\"/>",
        values.len()
    );
    for (i, v) in values.iter().enumerate() {
        if let Some(v) = v {
            out.push_str(&format!("<c:pt idx=\"{i}\"><c:v>{v}</c:v></c:pt>"));
        }
    }
    out.push_str("</c:numCache></c:numRef>");
    out
}

/// A series' colour in a colour set: each accent in turn (darker past the sixth), or one
/// accent's shades from dark to light.
fn series_color(style: &str, i: usize, n: usize) -> String {
    if let Some(accent) = style
        .strip_prefix("accent")
        .and_then(|d| d.parse::<usize>().ok())
        && (1..=6).contains(&accent)
    {
        let step = if n > 1 { i * 100 / (n - 1) } else { 50 };
        // From a 65% shade to a 50% tint, through the accent itself.
        let mods = match step.cmp(&50) {
            std::cmp::Ordering::Less => format!("<a:shade val=\"{}\"/>", 65_000 + step * 700),
            std::cmp::Ordering::Greater => {
                format!("<a:tint val=\"{}\"/>", 100_000 - (step - 50) * 1000)
            }
            std::cmp::Ordering::Equal => String::new(),
        };
        return format!("<a:schemeClr val=\"accent{accent}\">{mods}</a:schemeClr>")
            .replace("\"></a:schemeClr>", "\"/>");
    }
    let accent = i % 6 + 1;
    if i < 6 {
        format!("<a:schemeClr val=\"accent{accent}\"/>")
    } else {
        format!("<a:schemeClr val=\"accent{accent}\"><a:lumMod val=\"60000\"/></a:schemeClr>")
    }
}

/// A colour as XML: an explicit one kept, else the set's.
fn color_xml(m: &Model, i: usize, n: usize, keep: bool) -> String {
    if keep && let Some(c) = &m.series.get(i).and_then(|s| s.2.clone()) {
        let mut out = usual_ooxml::tree::Out::bare();
        usual_drawingml::xml::XmlChoice::write(c, &mut out);
        return String::from_utf8(out.finish()).unwrap_or_default();
    }
    series_color(&m.style, i, n)
}

/// The `c:chart` element of a model.
pub fn chart_xml(m: &Model, keep_colors: bool) -> String {
    let n = m.series.len();
    let rows = m.categories.len();
    let last_row = rows + 1;
    let cat_f = format!("Sheet1!$A$2:$A${last_row}");
    let mut sers = String::new();
    for (i, s) in m.series.iter().enumerate() {
        let col = column_name(i + 1);
        let tx = format!(
            "<c:tx>{}</c:tx>",
            str_ref(&format!("Sheet1!${col}$1"), std::slice::from_ref(&s.0))
        );
        let color = color_xml(m, i, n, keep_colors);
        let val_f = format!("Sheet1!${col}$2:${col}${last_row}");
        let mut values = s.1.clone();
        values.resize(rows, None);
        let head = format!("<c:idx val=\"{i}\"/><c:order val=\"{i}\"/>{tx}");
        sers.push_str("<c:ser>");
        match m.kind.as_str() {
            "line" => {
                sers.push_str(&format!(
                    "{head}<c:spPr><a:ln w=\"28575\" cap=\"rnd\"><a:solidFill>{color}</a:solidFill><a:round/></a:ln></c:spPr>{}<c:cat>{}</c:cat><c:val>{}</c:val><c:smooth val=\"0\"/>",
                    if m.markers {
                        format!("<c:marker><c:symbol val=\"circle\"/><c:size val=\"5\"/><c:spPr><a:solidFill>{color}</a:solidFill></c:spPr></c:marker>")
                    } else {
                        "<c:marker><c:symbol val=\"none\"/></c:marker>".to_owned()
                    },
                    str_ref(&cat_f, &m.categories),
                    num_ref(&val_f, &values)
                ));
            }
            "scatter" => {
                let xs: Vec<Option<f64>> = m
                    .categories
                    .iter()
                    .map(|c| c.trim().parse::<f64>().ok())
                    .collect();
                sers.push_str(&format!(
                    "{head}<c:spPr><a:ln w=\"25400\"><a:noFill/></a:ln></c:spPr><c:marker><c:symbol val=\"circle\"/><c:size val=\"5\"/><c:spPr><a:solidFill>{color}</a:solidFill></c:spPr></c:marker><c:xVal>{}</c:xVal><c:yVal>{}</c:yVal><c:smooth val=\"0\"/>",
                    num_ref(&cat_f, &xs),
                    num_ref(&val_f, &values)
                ));
            }
            "pie" | "doughnut" => {
                let mut points = String::new();
                for p in 0..rows {
                    points.push_str(&format!(
                        "<c:dPt><c:idx val=\"{p}\"/><c:bubble3D val=\"0\"/><c:spPr><a:solidFill>{}</a:solidFill><a:ln w=\"19050\"><a:solidFill><a:schemeClr val=\"lt1\"/></a:solidFill></a:ln></c:spPr></c:dPt>",
                        series_color(&m.style, p, rows)
                    ));
                }
                sers.push_str(&format!(
                    "{head}{points}<c:cat>{}</c:cat><c:val>{}</c:val>",
                    str_ref(&cat_f, &m.categories),
                    num_ref(&val_f, &values)
                ));
            }
            _ => {
                sers.push_str(&format!(
                    "{head}<c:spPr><a:solidFill>{color}</a:solidFill></c:spPr>{}<c:cat>{}</c:cat><c:val>{}</c:val>",
                    if m.kind == "area" { "" } else { "<c:invertIfNegative val=\"0\"/>" },
                    str_ref(&cat_f, &m.categories),
                    num_ref(&val_f, &values)
                ));
            }
        }
        sers.push_str("</c:ser>");
    }
    let grouping = |standard: &str| match m.stacking.as_str() {
        "stacked" => "stacked".to_owned(),
        "percent" => "percentStacked".to_owned(),
        _ => standard.to_owned(),
    };
    let ax = "<c:axId val=\"500000001\"/><c:axId val=\"500000002\"/>";
    let plot = match m.kind.as_str() {
        "line" => format!(
            "<c:lineChart><c:grouping val=\"{}\"/><c:varyColors val=\"0\"/>{sers}<c:marker val=\"1\"/>{ax}</c:lineChart>",
            grouping("standard")
        ),
        "area" => format!(
            "<c:areaChart><c:grouping val=\"{}\"/><c:varyColors val=\"0\"/>{sers}{ax}</c:areaChart>",
            grouping("standard")
        ),
        "pie" => format!(
            "<c:pieChart><c:varyColors val=\"1\"/>{sers}<c:firstSliceAng val=\"0\"/></c:pieChart>"
        ),
        "doughnut" => format!(
            "<c:doughnutChart><c:varyColors val=\"1\"/>{sers}<c:firstSliceAng val=\"0\"/><c:holeSize val=\"50\"/></c:doughnutChart>"
        ),
        "scatter" => format!(
            "<c:scatterChart><c:scatterStyle val=\"lineMarker\"/><c:varyColors val=\"0\"/>{sers}{ax}</c:scatterChart>"
        ),
        kind => {
            let stacked = m.stacking != "none";
            format!(
                "<c:barChart><c:barDir val=\"{}\"/><c:grouping val=\"{}\"/><c:varyColors val=\"0\"/>{sers}<c:gapWidth val=\"{}\"/><c:overlap val=\"{}\"/>{ax}</c:barChart>",
                if kind == "bar" { "bar" } else { "col" },
                grouping("clustered"),
                if stacked { 150 } else { 219 },
                if stacked { 100 } else { -27 },
            )
        }
    };
    let tick = "<c:majorTickMark val=\"none\"/><c:minorTickMark val=\"none\"/><c:tickLblPos val=\"nextTo\"/>";
    let text = "<c:spPr><a:noFill/><a:ln><a:noFill/></a:ln></c:spPr><c:txPr><a:bodyPr/><a:lstStyle/><a:p><a:pPr><a:defRPr sz=\"1197\"><a:solidFill><a:schemeClr val=\"tx1\"><a:lumMod val=\"65000\"/><a:lumOff val=\"35000\"/></a:schemeClr></a:solidFill></a:defRPr></a:pPr><a:endParaRPr lang=\"en-US\"/></a:p></c:txPr>";
    let grid = "<c:majorGridlines><c:spPr><a:ln w=\"9525\"><a:solidFill><a:schemeClr val=\"tx1\"><a:lumMod val=\"15000\"/><a:lumOff val=\"85000\"/></a:schemeClr></a:solidFill></a:ln></c:spPr></c:majorGridlines>";
    let (cat_pos, val_pos) = if m.kind == "bar" {
        ("l", "b")
    } else {
        ("b", "l")
    };
    let axes = match m.kind.as_str() {
        "pie" | "doughnut" => String::new(),
        "scatter" => format!(
            "<c:valAx><c:axId val=\"500000001\"/><c:scaling><c:orientation val=\"minMax\"/></c:scaling><c:delete val=\"0\"/><c:axPos val=\"b\"/><c:numFmt formatCode=\"General\" sourceLinked=\"1\"/>{tick}{text}<c:crossAx val=\"500000002\"/><c:crosses val=\"autoZero\"/><c:crossBetween val=\"midCat\"/></c:valAx><c:valAx><c:axId val=\"500000002\"/><c:scaling><c:orientation val=\"minMax\"/></c:scaling><c:delete val=\"0\"/><c:axPos val=\"l\"/>{grid}<c:numFmt formatCode=\"General\" sourceLinked=\"1\"/>{tick}{text}<c:crossAx val=\"500000001\"/><c:crosses val=\"autoZero\"/><c:crossBetween val=\"midCat\"/></c:valAx>"
        ),
        _ => format!(
            "<c:catAx><c:axId val=\"500000001\"/><c:scaling><c:orientation val=\"minMax\"/></c:scaling><c:delete val=\"0\"/><c:axPos val=\"{cat_pos}\"/><c:numFmt formatCode=\"General\" sourceLinked=\"1\"/>{tick}{text}<c:crossAx val=\"500000002\"/><c:crosses val=\"autoZero\"/><c:auto val=\"1\"/><c:lblAlgn val=\"ctr\"/><c:lblOffset val=\"100\"/><c:noMultiLvlLbl val=\"0\"/></c:catAx><c:valAx><c:axId val=\"500000002\"/><c:scaling><c:orientation val=\"minMax\"/></c:scaling><c:delete val=\"0\"/><c:axPos val=\"{val_pos}\"/>{grid}<c:numFmt formatCode=\"{}\" sourceLinked=\"1\"/>{tick}{text}<c:crossAx val=\"500000001\"/><c:crosses val=\"autoZero\"/><c:crossBetween val=\"between\"/></c:valAx>",
            if m.stacking == "percent" {
                "0%"
            } else {
                "General"
            }
        ),
    };
    let title = m.title.as_ref().filter(|t| !t.is_empty()).map_or_else(
        || "<c:autoTitleDeleted val=\"1\"/>".to_owned(),
        |t| {
            format!(
                "<c:title><c:tx><c:rich><a:bodyPr rot=\"0\" spcFirstLastPara=\"1\" vertOverflow=\"ellipsis\" vert=\"horz\" wrap=\"square\" anchor=\"ctr\" anchorCtr=\"1\"/><a:lstStyle/><a:p><a:pPr><a:defRPr sz=\"1862\" b=\"0\"><a:solidFill><a:schemeClr val=\"tx1\"><a:lumMod val=\"65000\"/><a:lumOff val=\"35000\"/></a:schemeClr></a:solidFill></a:defRPr></a:pPr><a:r><a:rPr lang=\"en-US\"/><a:t>{}</a:t></a:r></a:p></c:rich></c:tx><c:overlay val=\"0\"/></c:title><c:autoTitleDeleted val=\"0\"/>",
                esc(t)
            )
        },
    );
    let legend = match m.legend.as_str() {
        "none" => String::new(),
        pos => format!(
            "<c:legend><c:legendPos val=\"{}\"/><c:overlay val=\"0\"/>{text}</c:legend>",
            match pos {
                "top" => "t",
                "left" => "l",
                "right" => "r",
                _ => "b",
            }
        ),
    };
    format!(
        "<c:chart>{title}<c:plotArea><c:layout/>{plot}{axes}<c:spPr><a:noFill/><a:ln><a:noFill/></a:ln></c:spPr></c:plotArea>{legend}<c:plotVisOnly val=\"1\"/><c:dispBlanksAs val=\"gap\"/></c:chart>"
    )
}

/// A new chart part's XML.
pub fn part_xml(m: &Model) -> String {
    format!(
        "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\n<c:chartSpace xmlns:c=\"http://schemas.openxmlformats.org/drawingml/2006/chart\" xmlns:a=\"http://schemas.openxmlformats.org/drawingml/2006/main\" xmlns:r=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships\"><c:date1904 val=\"0\"/><c:lang val=\"en-US\"/><c:roundedCorners val=\"0\"/>{}<c:spPr><a:noFill/><a:ln><a:noFill/></a:ln></c:spPr><c:txPr><a:bodyPr/><a:lstStyle/><a:p><a:pPr><a:defRPr/></a:pPr><a:endParaRPr lang=\"en-US\"/></a:p></c:txPr></c:chartSpace>",
        chart_xml(m, false)
    )
}

/// The part's XML with its `c:chart` written again from the model; the rest kept.
pub fn rewrite(xml: &str, m: &Model, keep_colors: bool) -> String {
    let start = xml.find("<c:chart>");
    let end = xml.find("</c:chart>");
    match (start, end) {
        (Some(a), Some(b)) if b > a => format!(
            "{}{}{}",
            &xml[..a],
            chart_xml(m, keep_colors),
            &xml[b + "</c:chart>".len()..]
        ),
        _ => part_xml(m),
    }
}

/// A new model from a spec and data, with the defaults Insert › Chart gives.
pub fn new_model(spec: &ChartSpec, data: &[Vec<Value>]) -> Model {
    let mut m = Model {
        kind: "column".into(),
        stacking: "none".into(),
        markers: false,
        title: Some("Chart Title".into()),
        legend: "bottom".into(),
        style: "colorful".into(),
        categories: Vec::new(),
        series: Vec::new(),
    };
    apply_spec(&mut m, spec);
    set_data(&mut m, data);
    m
}

/// Sets a spec's given fields on a model.
pub fn apply_spec(m: &mut Model, spec: &ChartSpec) {
    if let Some(k) = &spec.kind {
        m.kind.clone_from(k);
    }
    if let Some(s) = &spec.stacking {
        m.stacking.clone_from(s);
    }
    if let Some(v) = spec.markers {
        m.markers = v;
    }
    if let Some(t) = &spec.title {
        m.title = t.clone().filter(|t| !t.is_empty());
    }
    if let Some(l) = &spec.legend {
        m.legend.clone_from(l);
    }
    if let Some(s) = &spec.style {
        m.style.clone_from(s);
        // A new colour set gives every series its colour from the set.
        for s in &mut m.series {
            s.2 = None;
        }
    }
}

/// Checks a spec's values.
///
/// # Errors
///
/// `invalid_value` for a value the spec does not have.
pub fn check_spec(spec: &ChartSpec) -> Result<(), crate::Error> {
    let bad = |what: &str, v: &str| {
        Err(crate::Error::invalid(format!(
            "{v:?} is not a chart's {what}"
        )))
    };
    if let Some(k) = &spec.kind
        && !KINDS.contains(&k.as_str())
    {
        return bad("kind", k);
    }
    if let Some(s) = &spec.stacking
        && !matches!(s.as_str(), "none" | "stacked" | "percent")
    {
        return bad("stacking", s);
    }
    if let Some(l) = &spec.legend
        && !matches!(l.as_str(), "none" | "top" | "bottom" | "left" | "right")
    {
        return bad("legend", l);
    }
    if let Some(s) = &spec.style
        && s != "colorful"
        && !matches!(
            s.strip_prefix("accent"),
            Some("1" | "2" | "3" | "4" | "5" | "6")
        )
    {
        return bad("style", s);
    }
    Ok(())
}

/// Checks data: rows of at most 1,000 values each, at most 4,000 rows.
///
/// # Errors
///
/// `too_large` past those, `invalid_value` for a value that is a list or an object.
pub fn check_data(data: &[Vec<Value>]) -> Result<(), crate::Error> {
    if data.len() > 4000 || data.iter().any(|r| r.len() > 1000) {
        return Err(crate::Error::new(
            "too_large",
            "A chart's data has at most 4,000 rows of 1,000 values",
        ));
    }
    if data
        .iter()
        .flatten()
        .any(|v| matches!(v, Value::Array(_) | Value::Object(_)))
    {
        return Err(crate::Error::invalid(
            "A chart's data holds numbers, text or null",
        ));
    }
    Ok(())
}
