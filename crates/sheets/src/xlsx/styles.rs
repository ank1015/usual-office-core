use super::{Omissions, SpreadsheetElement, grid::rgb};
use crate::{
    Baseline, Border, BorderPatch, BorderStyle, CellFormat, Change, FillPattern, GradientFill,
    GradientKind, GradientStop, HorizontalAlign, NumberFormat, NumberFormatKind, PatternStyle,
    Rotation, StackedRotation, VerticalAlign, Wrap,
};
use std::collections::{BTreeMap, BTreeSet};
use usual_ooxml::xml::Element;

#[derive(Clone, Default, PartialEq)]
pub(super) struct Style {
    pub format: CellFormat,
    pub borders: BorderPatch,
}

#[derive(Default)]
pub(super) struct Styles {
    pub cells: Vec<Style>,
    pub differential: Vec<Style>,
    pub default_font: CellFormat,
    pub using_default_font: BTreeSet<usize>,
}

impl Styles {
    /// The width of a digit in the Normal style's font, in pixels.
    pub fn digit_width(&self) -> f64 {
        digit_width(Some(&self.default_font))
    }
}

/// The width of a digit in a workbook's Normal style font (Calibri 11 when it has none), in
/// pixels: Excel counts column widths in these. Calibri 11 and Arial 10 have 7; Courier New 10
/// has 8.
pub(crate) fn digit_width(font: Option<&CellFormat>) -> f64 {
    let family = font
        .and_then(|f| f.font_family.as_deref())
        .unwrap_or("Calibri");
    let size = font.and_then(|f| f.font_size).unwrap_or(11.);
    // Each family's digit advance, as a fraction of its size.
    let em = match family.to_ascii_lowercase().as_str() {
        "calibri" | "carlito" => 0.507,
        "courier new" | "courier" | "liberation mono" | "cousine" | "lucida console" => 0.6,
        "consolas" => 0.55,
        "times new roman" | "times" | "liberation serif" | "tinos" => 0.5,
        "verdana" | "dejavu sans" => 0.636,
        "tahoma" => 0.546,
        "georgia" => 0.614,
        _ => 0.556,
    };
    (size * 4. / 3. * em).round().clamp(1., 100.)
}

fn font(el: &Element) -> CellFormat {
    let val = |name| el.child_s(name).and_then(|v| v.a("val"));
    let on = |name| {
        el.child_s(name)
            .map(|v| !matches!(v.a("val"), Some("0" | "false" | "none")))
    };
    CellFormat {
        font_family: val("name").map(str::to_owned),
        font_family_class: val("family")
            .and_then(|v| v.parse::<u8>().ok())
            .filter(|&n| n <= 5),
        font_outline: on("outline"),
        font_shadow: on("shadow"),
        font_size: val("sz")
            .and_then(|v| v.parse().ok())
            .filter(|s| (1.0..=400.0).contains(s)),
        text_color: el.child_s("color").and_then(rgb),
        bold: on("b"),
        italic: on("i"),
        strikethrough: on("strike"),
        underline: if matches!(val("u"), Some("double" | "doubleAccounting")) {
            None
        } else {
            on("u")
        },
        double_underline: matches!(val("u"), Some("double" | "doubleAccounting")).then_some(true),
        accounting_underline: matches!(val("u"), Some("singleAccounting" | "doubleAccounting"))
            .then_some(true),
        baseline: match val("vertAlign") {
            Some("superscript") => Some(Baseline::Superscript),
            Some("subscript") => Some(Baseline::Subscript),
            _ => None,
        },
        ..CellFormat::default()
    }
}

/// The OOXML names of the patterns, as `PatternStyle` lists them.
pub(super) const PATTERNS: [(&str, PatternStyle); 17] = [
    ("darkGray", PatternStyle::DarkGray),
    ("mediumGray", PatternStyle::MediumGray),
    ("lightGray", PatternStyle::LightGray),
    ("gray125", PatternStyle::Gray125),
    ("gray0625", PatternStyle::Gray0625),
    ("darkHorizontal", PatternStyle::DarkHorizontal),
    ("darkVertical", PatternStyle::DarkVertical),
    ("darkDown", PatternStyle::DarkDown),
    ("darkUp", PatternStyle::DarkUp),
    ("darkGrid", PatternStyle::DarkGrid),
    ("darkTrellis", PatternStyle::DarkTrellis),
    ("lightHorizontal", PatternStyle::LightHorizontal),
    ("lightVertical", PatternStyle::LightVertical),
    ("lightDown", PatternStyle::LightDown),
    ("lightUp", PatternStyle::LightUp),
    ("lightGrid", PatternStyle::LightGrid),
    ("lightTrellis", PatternStyle::LightTrellis),
];

/// A fill's colour, pattern and gradient, as a cell's format keeps them.
#[derive(Default)]
pub(super) struct Fill {
    pub color: Option<String>,
    pub pattern: Option<FillPattern>,
    pub gradient: Option<GradientFill>,
}

impl Fill {
    fn apply(self, format: &mut CellFormat) {
        format.fill_color = self.color;
        format.fill_pattern = self.pattern;
        format.fill_gradient = self.gradient;
    }
}

fn fill(el: &Element, differential: bool) -> Fill {
    if let Some(gradient) = el.child_s("gradientFill") {
        return Fill {
            gradient: gradient_fill(gradient),
            ..Fill::default()
        };
    }
    let Some(p) = el.child_s("patternFill") else {
        return Fill::default();
    };
    let fg = p.child_s("fgColor").and_then(rgb);
    let bg = p.child_s("bgColor").and_then(rgb);
    match p.a("patternType") {
        Some("none") => Fill::default(),
        // A differential fill's solid colour is its background (Excel writes both).
        None if differential => Fill {
            color: bg.or(fg),
            ..Fill::default()
        },
        None | Some("solid") => Fill {
            color: fg.or(bg),
            ..Fill::default()
        },
        Some(name) => PATTERNS.iter().find(|(key, _)| *key == name).map_or_else(
            Fill::default,
            |&(_, style)| Fill {
                color: bg,
                pattern: Some(FillPattern {
                    style,
                    color: fg.unwrap_or_else(|| "#000000".into()),
                }),
                gradient: None,
            },
        ),
    }
}

/// The second fill is the reserved gray125 without colours, which a cell referring to it
/// shows as no fill, as it did before patterns were drawn.
fn reserved_gray(index: usize, el: &Element) -> bool {
    index == 1
        && el.child_s("patternFill").is_some_and(|p| {
            p.a("patternType") == Some("gray125") && p.child_s("fgColor").is_none()
        })
}

fn fraction(el: &Element, name: &str) -> f64 {
    el.a(name)
        .and_then(|v| v.parse::<f64>().ok())
        .filter(|v| (0.0..=1.0).contains(v))
        .unwrap_or(0.0)
}

fn gradient_fill(el: &Element) -> Option<GradientFill> {
    let mut stops: Vec<GradientStop> = el
        .children_s("stop")
        .filter_map(|stop| {
            Some(GradientStop {
                position: stop
                    .a("position")
                    .and_then(|v| v.parse::<f64>().ok())
                    .filter(|v| v.is_finite())?
                    .clamp(0.0, 1.0),
                color: stop.child_s("color").and_then(rgb)?,
            })
        })
        .collect();
    usual_base::sort::sort_by(&mut stops, |a, b| a.position.total_cmp(&b.position));
    (stops.len() >= 2).then(|| GradientFill {
        kind: if el.a("type") == Some("path") {
            GradientKind::Path
        } else {
            GradientKind::Linear
        },
        degree: el
            .a("degree")
            .and_then(|v| v.parse::<f64>().ok())
            .filter(|v| v.is_finite())
            .unwrap_or(0.0),
        left: fraction(el, "left"),
        right: fraction(el, "right"),
        top: fraction(el, "top"),
        bottom: fraction(el, "bottom"),
        stops,
    })
}

/// The OOXML names of the border styles.
pub(super) const BORDER_STYLES: [(&str, BorderStyle); 13] = [
    ("hair", BorderStyle::Hairline),
    ("thin", BorderStyle::Solid),
    ("medium", BorderStyle::SolidMedium),
    ("thick", BorderStyle::SolidThick),
    ("dashed", BorderStyle::Dashed),
    ("dotted", BorderStyle::Dotted),
    ("double", BorderStyle::Double),
    ("mediumDashed", BorderStyle::MediumDashed),
    ("dashDot", BorderStyle::DashDot),
    ("mediumDashDot", BorderStyle::MediumDashDot),
    ("dashDotDot", BorderStyle::DashDotDot),
    ("mediumDashDotDot", BorderStyle::MediumDashDotDot),
    ("slantDashDot", BorderStyle::SlantDashDot),
];

fn line(side: &Element) -> Option<Border> {
    let name = side.a("style")?;
    let style = BORDER_STYLES
        .iter()
        .find(|(key, _)| *key == name)
        .map(|&(_, style)| style)?;
    Some(Border {
        weight: None,
        style,
        color: side
            .child_s("color")
            .and_then(rgb)
            .unwrap_or_else(|| "#000000".into()),
    })
}

/// The cell's diagonal lines, up (from bottom left) and down (from top left).
fn diagonals(el: &Element) -> (Option<Border>, Option<Border>) {
    let Some(diagonal) = el.child_s("diagonal").and_then(line) else {
        return (None, None);
    };
    (
        el.flag("diagonalUp").then(|| diagonal.clone()),
        el.flag("diagonalDown").then_some(diagonal),
    )
}

fn borders(el: &Element) -> BorderPatch {
    let edge = |name| {
        el.child_s(name)
            .and_then(line)
            .map_or(Change::Keep, Change::Set)
    };
    BorderPatch {
        left: edge("left"),
        right: edge("right"),
        top: edge("top"),
        bottom: edge("bottom"),
        ..BorderPatch::default()
    }
}

fn alignment(f: &mut CellFormat, el: &Element) {
    f.horizontal_align = match el.a("horizontal") {
        Some("left") => Some(HorizontalAlign::Left),
        Some("center" | "centerContinuous") => Some(HorizontalAlign::Center),
        Some("right") => Some(HorizontalAlign::Right),
        Some("fill") => Some(HorizontalAlign::Fill),
        Some("justify") => Some(HorizontalAlign::Justify),
        Some("distributed") => Some(HorizontalAlign::Distributed),
        _ => None,
    };
    f.vertical_align = match el.a("vertical") {
        Some("top") => Some(VerticalAlign::Top),
        Some("center") => Some(VerticalAlign::Middle),
        Some("bottom") => Some(VerticalAlign::Bottom),
        Some("justify") => Some(VerticalAlign::Justify),
        Some("distributed") => Some(VerticalAlign::Distributed),
        _ => None,
    };
    f.wrap = if el.flag("wrapText") {
        Some(Wrap::Wrap)
    } else if el.flag("shrinkToFit") {
        Some(Wrap::Shrink)
    } else {
        el.a("wrapText")
            .or_else(|| el.a("shrinkToFit"))
            .map(|_| Wrap::Overflow)
    };
    f.indent = el
        .a("indent")
        .and_then(|n| n.parse().ok())
        .filter(|&n| n <= 250);
    f.rotation = el
        .a("textRotation")
        .and_then(|n| n.parse::<u8>().ok())
        .and_then(|n| match n {
            255 => Some(Rotation::Stacked(StackedRotation::Vertical)),
            0..=90 => Some(Rotation::Degrees(f64::from(n))),
            91..=180 => Some(Rotation::Degrees(90. - f64::from(n))),
            _ => None,
        });
}

const BUILTINS: &[(u32, &str)] = &[
    (1, "0"),
    (2, "0.00"),
    (3, "#,##0"),
    (4, "#,##0.00"),
    (5, "$#,##0;($#,##0)"),
    (6, "$#,##0;[Red]($#,##0)"),
    (7, "$#,##0.00;($#,##0.00)"),
    (8, "$#,##0.00;[Red]($#,##0.00)"),
    (9, "0%"),
    (10, "0.00%"),
    (11, "0.00E+00"),
    (12, "# ?/?"),
    (13, "# ??/??"),
    (14, "m/d/yy"),
    (15, "d-mmm-yy"),
    (16, "d-mmm"),
    (17, "mmm-yy"),
    (18, "h:mm AM/PM"),
    (19, "h:mm:ss AM/PM"),
    (20, "h:mm"),
    (21, "h:mm:ss"),
    (22, "m/d/yy h:mm"),
    (37, "#,##0;(#,##0)"),
    (38, "#,##0;[Red](#,##0)"),
    (39, "#,##0.00;(#,##0.00)"),
    (40, "#,##0.00;[Red](#,##0.00)"),
    (45, "mm:ss"),
    (46, "[h]:mm:ss"),
    (47, "mmss.0"),
    (48, "##0.0E+0"),
    (49, "@"),
];

pub(super) fn number(code: &str) -> NumberFormat {
    use NumberFormatKind as K;
    let kind = [
        K::Number,
        K::Percent,
        K::Scientific,
        K::Accounting,
        K::Financial,
        K::Currency,
        K::CurrencyRounded,
        K::Date,
        K::Time,
        K::DateTime,
        K::Duration,
        K::Text,
    ]
    .into_iter()
    .find(|&k| crate::numfmt::default_pattern(k) == Some(code))
    .unwrap_or(K::Custom);
    NumberFormat {
        kind,
        pattern: (kind == K::Custom).then(|| code.into()),
    }
}

fn workbook_font(el: Option<&Element>) -> CellFormat {
    let mut format = el.map_or_else(CellFormat::default, font);
    // The Normal style's automatic or Text 1 colour is no colour of the cell's own: a table
    // style's text colour shows over it.
    if format.text_color.as_deref() == Some("#000000") {
        format.text_color = None;
    }
    let native = CellFormat {
        font_family: Some("Calibri".into()),
        font_size: Some(11.),
        ..CellFormat::default()
    };
    if format == native {
        CellFormat::default()
    } else {
        format
    }
}

fn cell_alignment(format: &mut CellFormat, xf: &Element, base: &[&Element]) {
    if matches!(xf.a("applyAlignment"), Some("0" | "false")) {
        if let Some(parent) = xf
            .a("xfId")
            .and_then(|id| id.parse::<usize>().ok())
            .and_then(|id| base.get(id))
            .and_then(|style| style.child_s("alignment"))
        {
            // Calc repeats the implicit defaults here, even when a cell has no alignment.
            let mut inherited = CellFormat::default();
            alignment(&mut inherited, parent);
            if inherited.horizontal_align.is_some()
                || matches!(
                    inherited.vertical_align,
                    Some(VerticalAlign::Top | VerticalAlign::Middle)
                )
                || inherited.wrap == Some(Wrap::Wrap)
                || inherited.indent.is_some_and(|n| n > 0)
                || inherited
                    .rotation
                    .is_some_and(|r| r != Rotation::Degrees(0.))
            {
                alignment(format, parent);
            }
        }
    } else if let Some(direct) = xf.child_s("alignment") {
        alignment(format, direct);
    }
}

fn differential_style(dxf: &Element) -> Style {
    let mut format = dxf.child_s("font").map_or_else(CellFormat::default, font);
    if let Some(el) = dxf.child_s("fill") {
        fill(el, true).apply(&mut format);
    }
    format.number_format = dxf
        .child_s("numFmt")
        .and_then(|n| n.a("formatCode"))
        .map(number);
    Style {
        format,
        borders: dxf
            .child_s("border")
            .map_or_else(BorderPatch::default, borders),
    }
}

pub(super) fn read(root: &Element, omitted: &mut Omissions) -> Styles {
    let list = |tag| {
        root.child_s(tag)
            .into_iter()
            .flat_map(Element::elements)
            .collect::<Vec<_>>()
    };
    let fonts = list("fonts");
    let default_font = workbook_font(fonts.first().copied());
    let fills = list("fills");
    let lines = list("borders");
    let mut numbers: BTreeMap<u32, &str> = BUILTINS.iter().copied().collect();
    for n in list("numFmts") {
        if let (Some(id), Some(code)) = (
            n.a("numFmtId").and_then(|v| v.parse().ok()),
            n.a("formatCode"),
        ) {
            numbers.insert(id, code);
        }
    }
    let base = list("cellStyleXfs");
    let mut using_default_font = BTreeSet::new();
    let cells = list("cellXfs")
        .into_iter()
        .enumerate()
        .map(|(style, xf)| {
            let index = |name| {
                xf.a(name)
                    .and_then(|s| s.parse::<usize>().ok())
                    .unwrap_or(0)
            };
            let mut format = if index("fontId") == 0 {
                if !default_font.is_empty() {
                    using_default_font.insert(style);
                }
                CellFormat::default()
            } else {
                fonts
                    .get(index("fontId"))
                    .map_or_else(CellFormat::default, |f| font(f))
            };
            if let Some(el) = fills.get(index("fillId"))
                && !reserved_gray(index("fillId"), el)
            {
                fill(el, false).apply(&mut format);
            }
            let id = xf
                .a("numFmtId")
                .and_then(|s| s.parse::<u32>().ok())
                .unwrap_or(0);
            if id != 0 {
                if let Some(code) = numbers.get(&id) {
                    // Calc assigns its own format ID to General, which needs no override.
                    if !code.eq_ignore_ascii_case("General") {
                        format.number_format = Some(number(code));
                    }
                } else {
                    omitted.insert(format!("built-in number format {id}"));
                }
            }
            if let Some(p) = xf.child_s("protection")
                && !matches!(xf.a("applyProtection"), Some("0" | "false"))
            {
                format.locked = p.a("locked").map(|_| p.flag("locked"));
                format.hidden = p.a("hidden").map(|_| p.flag("hidden"));
            }
            cell_alignment(&mut format, xf, &base);
            if let Some(el) = lines.get(index("borderId")) {
                (format.diagonal_up, format.diagonal_down) = diagonals(el);
            }
            Style {
                format,
                borders: lines
                    .get(index("borderId"))
                    .map_or_else(BorderPatch::default, |el| borders(el)),
            }
        })
        .collect();
    let differential = list("dxfs").into_iter().map(differential_style).collect();
    Styles {
        cells,
        differential,
        default_font,
        using_default_font,
    }
}
