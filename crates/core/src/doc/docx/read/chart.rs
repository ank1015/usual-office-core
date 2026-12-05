//! Use the chart's cached data when a Word figure has no fallback image.
use super::{Element, descendants, xml};
use std::fmt::Write;

const C: &str = "http://schemas.openxmlformats.org/drawingml/2006/chart";
const COLORS: [&str; 6] = [
    "#4472C4", "#ED7D31", "#A5A5A5", "#FFC000", "#5B9BD5", "#70AD47",
];

pub(super) fn preview(root: &Element) -> Option<Vec<u8>> {
    let chart = descendants(root).find(|n| n.is(C, "pieChart") || n.is(C, "barChart"))?;
    // A multi-series plot needs a grouped axis and legend.
    let mut series = chart.elements().filter(|n| n.is(C, "ser"));
    let ser = series.next()?;
    if series.next().is_some() {
        return None;
    }
    let points = |parent: &Element| {
        descendants(parent)
            .filter(|n| n.is(C, "pt"))
            .filter_map(|pt| {
                Some((
                    pt.attr("", "idx")?.parse::<u32>().ok()?,
                    pt.child(C, "v")?.text(),
                ))
            })
            .collect::<std::collections::BTreeMap<_, _>>()
    };
    let categories = points(ser.child(C, "cat")?);
    let data: Vec<_> = points(ser.child(C, "val")?)
        .into_iter()
        .map(|(i, s)| {
            let v = s
                .parse::<f64>()
                .ok()
                .filter(|n| n.is_finite() && *n >= 0.)?;
            Some((categories.get(&i)?.as_str(), v))
        })
        .collect::<Option<_>>()?;
    if data.is_empty() || data.len() > 32 {
        return None;
    }
    let total: f64 = data.iter().map(|(_, v)| v).sum();
    if !total.is_finite() || total <= 0. {
        return None;
    }
    let rows = f64::from(u32::try_from(data.len()).ok()?);
    let mut svg = String::from(
        r#"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 240"><rect width="600" height="240" fill="white"/><g font-family="sans-serif" font-size="13">"#,
    );
    let pie = chart.is(C, "pieChart");
    let max = data.iter().map(|(_, v)| *v).fold(0., f64::max);
    let mut angle = -std::f64::consts::FRAC_PI_2;
    for (i, (name, value)) in data.iter().enumerate() {
        let fill = COLORS[i % COLORS.len()];
        let y = 10. + f64::from(u32::try_from(i).ok()?) * 220. / rows;
        let name = xml::escape(name);
        if pie {
            let end = angle + value / total * std::f64::consts::TAU;
            let (x1, y1) = (180. + 100. * angle.cos(), 120. + 100. * angle.sin());
            let (x2, y2) = (180. + 100. * end.cos(), 120. + 100. * end.sin());
            if data.iter().filter(|(_, v)| *v > 0.).count() == 1 && *value > 0. {
                write!(svg, r#"<circle cx="180" cy="120" r="100" fill="{fill}"/>"#).ok()?;
            } else {
                write!(
                    svg,
                    r#"<path d="M180 120 L{x1} {y1} A100 100 0 {} 1 {x2} {y2} Z" fill="{fill}"/>"#,
                    u8::from(*value > total / 2.)
                )
                .ok()?;
            }
            angle = end;
            write!(svg,r#"<rect x="338" y="{y}" width="13" height="13" fill="{fill}"/><text x="360" y="{}">{name} ({value})</text>"#,y+12.).ok()?;
        } else {
            let width = 360. * value / max;
            write!(svg,r#"<text x="110" text-anchor="end" y="{}">{name}</text><rect x="120" y="{y}" width="{width}" height="{}" fill="{}"/><text x="{}" y="{}">{value}</text>"#,y+15.,(180./rows).max(1.),COLORS[0],128.+width,y+15.).ok()?;
        }
    }
    svg.push_str("</g></svg>");
    Some(svg.into_bytes())
}
