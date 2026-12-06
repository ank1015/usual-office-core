use super::{Omissions, SpreadsheetElement, grid::rgb};
use crate::{
    Baseline, Border, BorderPatch, BorderStyle, CellFormat, Change, HorizontalAlign, NumberFormat,
    NumberFormatKind, Rotation, StackedRotation, VerticalAlign, Wrap,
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
        underline: if val("u") == Some("double") {
            None
        } else {
            on("u")
        },
        double_underline: (val("u") == Some("double")).then_some(true),
        baseline: match val("vertAlign") {
            Some("superscript") => Some(Baseline::Superscript),
            Some("subscript") => Some(Baseline::Subscript),
            _ => None,
        },
        ..CellFormat::default()
    }
}

fn fill(el: &Element) -> Option<String> {
    let p = el.child_s("patternFill")?;
    if p.a("patternType") == Some("none") {
        return None;
    }
    p.child_s("fgColor")
        .or_else(|| p.child_s("bgColor"))
        .and_then(rgb)
}

fn borders(el: &Element) -> BorderPatch {
    let edge = |name| {
        let Some(side) = el.child_s(name) else {
            return Change::Keep;
        };
        let style = match side.a("style") {
            None | Some("none") => return Change::Keep,
            Some("medium") => BorderStyle::SolidMedium,
            Some("thick") => BorderStyle::SolidThick,
            Some("dotted") => BorderStyle::Dotted,
            Some("hair") => BorderStyle::Hairline,
            Some("double") => BorderStyle::Double,
            Some("thin") => BorderStyle::Solid,
            _ => BorderStyle::Dashed,
        };
        Change::Set(Border {
            style,
            color: side
                .child_s("color")
                .and_then(rgb)
                .unwrap_or_else(|| "#000000".into()),
        })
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
        _ => None,
    };
    f.vertical_align = match el.a("vertical") {
        Some("top") => Some(VerticalAlign::Top),
        Some("center") => Some(VerticalAlign::Middle),
        Some("bottom") => Some(VerticalAlign::Bottom),
        _ => None,
    };
    f.wrap = el.a("wrapText").map(|_| {
        if el.flag("wrapText") {
            Wrap::Wrap
        } else {
            Wrap::Overflow
        }
    });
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
    let format = el.map_or_else(CellFormat::default, font);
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
    format.fill_color = dxf.child_s("fill").and_then(fill);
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
    for value in &fills {
        if value.child_s("gradientFill").is_some()
            || value
                .child_s("patternFill")
                .and_then(|p| p.a("patternType"))
                .is_some_and(|p| !matches!(p, "none" | "solid" | "gray125"))
        {
            omitted.insert("gradient or patterned fills".into());
        }
    }
    if lines
        .iter()
        .any(|e| e.flag("diagonalUp") || e.flag("diagonalDown"))
    {
        omitted.insert("diagonal borders".into());
    }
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
            format.fill_color = fills.get(index("fillId")).and_then(|e| fill(e));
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
