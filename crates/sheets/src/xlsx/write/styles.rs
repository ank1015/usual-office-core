use super::{Attributes, Xml, bit};
use crate::xlsx::{NS, styles::Style};
use crate::{
    Baseline, BorderPatch, BorderStyle, CellFormat, Change, HorizontalAlign, Rotation,
    VerticalAlign, Wrap,
};
use std::collections::HashMap;
use usual_ooxml::xml::Writer;

pub(super) fn argb(color: &str) -> String {
    format!("FF{}", color.trim_start_matches('#').to_uppercase())
}

#[derive(Default)]
pub(super) struct Catalog {
    indexes: HashMap<String, usize>,
    styles: Vec<Style>,
    last: Option<usize>,
    pub default_font: Option<CellFormat>,
    pub differential: Vec<Style>,
}
impl Catalog {
    pub fn index(&mut self, f: Style) -> usize {
        // Worksheets commonly reuse just a few styles across millions of cells: the last style
        // used, and for a small catalog a direct comparison, avoid serializing and hashing every
        // cell. Styles with a rotation or a zero font size are left to the key: 0.0 equals -0.0,
        // but the two are written, and so kept, apart.
        if f.format.rotation.is_none() && f.format.font_size.is_none_or(|size| size != 0.0) {
            if let Some(last) = self.last
                && self.styles[last] == f
            {
                return last;
            }
            if self.styles.len() <= 8
                && let Some(index) = self.styles.iter().position(|style| style == &f)
            {
                self.last = Some(index);
                return index;
            }
        }
        let key = serde_json::to_string(&(&f.format, &f.borders)).expect("serializable style");
        let next = self.styles.len();
        let index = *self.indexes.entry(key).or_insert_with(|| {
            self.styles.push(f);
            next
        });
        self.last = Some(index);
        index
    }
    pub fn differential(&mut self, f: &Style) -> usize {
        if let Some(i) = self.differential.iter().position(|d| d == f) {
            i
        } else {
            self.differential.push(f.clone());
            self.differential.len() - 1
        }
    }
    pub fn xml(&self) -> Vec<u8> {
        let mut w = Writer::new();
        w.open("styleSheet", &[("xmlns", NS)]);
        let mut numbers = Vec::<String>::new();
        let ids: Vec<_> = self
            .styles
            .iter()
            .map(|s| {
                s.format
                    .number_format
                    .as_ref()
                    .and_then(crate::numfmt::pattern_of)
                    .map_or(0, |code| {
                        if let Some(i) = numbers.iter().position(|n| n == &code) {
                            164 + i
                        } else {
                            numbers.push(code);
                            163 + numbers.len()
                        }
                    })
            })
            .collect();
        w.open("numFmts", &[("count", &numbers.len().to_string())]);
        for (i, code) in numbers.iter().enumerate() {
            w.empty(
                "numFmt",
                &[("numFmtId", &(164 + i).to_string()), ("formatCode", code)],
            );
        }
        w.close("numFmts");
        let count = self.styles.len().to_string();
        w.open("fonts", &[("count", &count)]);
        for (i, s) in self.styles.iter().enumerate() {
            let format = if i == 0 {
                self.default_font.as_ref().unwrap_or(&s.format)
            } else {
                &s.format
            };
            font(&mut w, format, false);
        }
        w.close("fonts");
        w.open("fills", &[("count", &(self.styles.len() + 1).to_string())]);
        fill(&mut w, None, "none");
        fill(&mut w, None, "gray125");
        for s in self.styles.iter().skip(1) {
            fill(&mut w, s.format.fill_color.as_deref(), "none");
        }
        w.close("fills");
        w.open("borders", &[("count", &count)]);
        for s in &self.styles {
            border(&mut w, &s.borders);
        }
        w.close("borders");
        w.open("cellStyleXfs", &[("count", "1")]);
        w.empty(
            "xf",
            &[
                ("numFmtId", "0"),
                ("fontId", "0"),
                ("fillId", "0"),
                ("borderId", "0"),
            ],
        );
        w.close("cellStyleXfs");
        cell_formats(&mut w, &self.styles, &ids);
        w.open("cellStyles", &[("count", "1")]);
        w.empty(
            "cellStyle",
            &[("name", "Normal"), ("xfId", "0"), ("builtinId", "0")],
        );
        w.close("cellStyles");
        w.open("dxfs", &[("count", &self.differential.len().to_string())]);
        for style in &self.differential {
            let f = &style.format;
            w.open("dxf", &[]);
            if has_font(f) {
                font(&mut w, f, true);
            }
            if let Some(n) = f.number_format.as_ref().and_then(crate::numfmt::pattern_of) {
                w.empty("numFmt", &[("numFmtId", "164"), ("formatCode", &n)]);
            }
            if let Some(c) = &f.fill_color {
                fill(&mut w, Some(c), "solid");
            }
            if style.borders != BorderPatch::default() {
                border(&mut w, &style.borders);
            }
            w.close("dxf");
        }
        w.close("dxfs");
        w.close("styleSheet");
        w.finish()
    }
}
fn has_font(f: &CellFormat) -> bool {
    f.font_family.is_some()
        || f.font_family_class.is_some()
        || f.font_outline.is_some()
        || f.font_shadow.is_some()
        || f.font_size.is_some()
        || f.bold.is_some()
        || f.italic.is_some()
        || f.strikethrough.is_some()
        || f.text_color.is_some()
        || f.underline.is_some()
        || f.double_underline.is_some()
        || f.baseline.is_some()
}
fn font(w: &mut Writer, f: &CellFormat, dxf: bool) {
    w.open("font", &[]);
    if !dxf && !has_font(f) {
        w.empty("name", &[("val", "Calibri")]);
        w.empty("sz", &[("val", "11")]);
    }
    if let Some(v) = &f.font_family {
        w.empty("name", &[("val", v)]);
    }
    if let Some(class) = f.font_family_class {
        w.empty("family", &[("val", &class.to_string())]);
    }
    for (tag, value) in [
        ("b", f.bold),
        ("i", f.italic),
        ("strike", f.strikethrough),
        ("outline", f.font_outline),
        ("shadow", f.font_shadow),
    ] {
        if let Some(v) = value {
            w.empty(tag, &[("val", bit(v))]);
        }
    }
    if let Some(c) = &f.text_color {
        w.empty("color", &[("rgb", &argb(c))]);
    }
    if let Some(v) = f.font_size {
        w.empty("sz", &[("val", &v.to_string())]);
    }
    if f.double_underline == Some(true) {
        w.empty("u", &[("val", "double")]);
    } else if let Some(v) = f.underline {
        w.empty("u", &[("val", if v { "single" } else { "none" })]);
    }
    if let Some(v) = f.baseline {
        w.empty(
            "vertAlign",
            &[(
                "val",
                match v {
                    Baseline::Subscript => "subscript",
                    Baseline::Superscript => "superscript",
                },
            )],
        );
    }
    w.close("font");
}
fn fill(w: &mut Writer, color: Option<&str>, pattern: &str) {
    w.open("fill", &[]);
    w.open(
        "patternFill",
        &[(
            "patternType",
            if color.is_some() { "solid" } else { pattern },
        )],
    );
    if let Some(c) = color {
        w.empty("fgColor", &[("rgb", &argb(c))]);
    }
    w.close("patternFill");
    w.close("fill");
}
fn border(w: &mut Writer, b: &BorderPatch) {
    w.open("border", &[]);
    for (tag, change) in [
        ("left", &b.left),
        ("right", &b.right),
        ("top", &b.top),
        ("bottom", &b.bottom),
    ] {
        if let Change::Set(v) = change {
            w.open(
                tag,
                &[(
                    "style",
                    match v.style {
                        BorderStyle::Hairline => "hair",
                        BorderStyle::Solid => "thin",
                        BorderStyle::SolidMedium => "medium",
                        BorderStyle::SolidThick => "thick",
                        BorderStyle::Dashed => "dashed",
                        BorderStyle::Dotted => "dotted",
                        BorderStyle::Double => "double",
                    },
                )],
            );
            w.empty("color", &[("rgb", &argb(&v.color))]);
            w.close(tag);
        } else {
            w.empty(tag, &[]);
        }
    }
    w.close("border");
}

fn cell_formats(w: &mut Writer, styles: &[Style], ids: &[usize]) {
    let count = styles.len().to_string();
    w.open("cellXfs", &[("count", &count)]);
    for (i, (s, num)) in styles.iter().zip(ids).enumerate() {
        let f = &s.format;
        let idx = i.to_string();
        let font_id = if has_font(f) { idx.as_str() } else { "0" };
        w.open(
            "xf",
            &[
                ("xfId", "0"),
                ("fontId", font_id),
                (
                    "fillId",
                    &if f.fill_color.is_some() { i + 1 } else { 0 }.to_string(),
                ),
                (
                    "borderId",
                    &if s.borders == BorderPatch::default() {
                        0
                    } else {
                        i
                    }
                    .to_string(),
                ),
                ("numFmtId", &num.to_string()),
                (
                    "applyProtection",
                    bit(f.locked.is_some() || f.hidden.is_some()),
                ),
                ("applyNumberFormat", "1"),
                ("applyAlignment", "1"),
                ("applyFill", "1"),
                ("applyFont", "1"),
                ("applyBorder", "1"),
            ],
        );
        let mut a = Attributes::new();
        if let Some(h) = f.horizontal_align {
            a.push((
                "horizontal",
                match h {
                    HorizontalAlign::Left => "left",
                    HorizontalAlign::Center => "center",
                    HorizontalAlign::Right => "right",
                }
                .into(),
            ));
        }
        if let Some(v) = f.vertical_align {
            a.push((
                "vertical",
                match v {
                    VerticalAlign::Top => "top",
                    VerticalAlign::Middle => "center",
                    VerticalAlign::Bottom => "bottom",
                }
                .into(),
            ));
        }
        if let Some(v) = f.wrap {
            a.push(("wrapText", bit(v == Wrap::Wrap).into()));
        }
        if let Some(v) = f.indent {
            a.push(("indent", v.to_string()));
        }
        if let Some(v) = f.rotation {
            a.push((
                "textRotation",
                match v {
                    Rotation::Degrees(n) if n < 0. => (90. - n).round().to_string(),
                    Rotation::Degrees(n) => n.round().to_string(),
                    Rotation::Stacked(_) => "255".into(),
                },
            ));
        }
        if !a.is_empty() {
            w.empty_attrs("alignment", &a);
        }
        let mut protection = Attributes::new();
        if let Some(locked) = f.locked {
            protection.push(("locked", bit(locked).into()));
        }
        if let Some(hidden) = f.hidden {
            protection.push(("hidden", bit(hidden).into()));
        }
        if !protection.is_empty() {
            w.empty_attrs("protection", &protection);
        }
        w.close("xf");
    }
    w.close("cellXfs");
}
