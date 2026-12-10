//! Colours (ECMA-376 Part 1, §20.1.2.3): the six colour models, the modifiers applied in order,
//! and working one out to red, green, blue and alpha in the context of a theme and colour map.

#![allow(
    clippy::many_single_char_names,
    clippy::cast_precision_loss,
    clippy::cast_sign_loss,
    clippy::too_many_lines
)]

use crate::xml::{Cx, Kept, Node, Out, XmlChoice, write_start};
use serde::{Deserialize, Serialize};
use std::borrow::Cow;

/// The base of a colour, as the file names it. HSL and scRGB values are kept as written.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ColorValue {
    /// `a:srgbClr`, `RRGGBB`.
    Rgb(String),
    /// `a:schemeClr`: `accent1`, `tx1`, `phClr`, …
    Scheme(String),
    /// `a:sysClr` with its last known value.
    System {
        val: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        last: Option<String>,
    },
    /// `a:prstClr`.
    Preset(String),
    /// `a:hslClr`: hue in 60,000ths of a degree, saturation and luminance in 1,000ths of a
    /// percent.
    Hsl {
        hue: String,
        sat: String,
        lum: String,
    },
    /// `a:scrgbClr`, linear components in 1,000ths of a percent.
    ScRgb { r: String, g: String, b: String },
}

/// One modifier: `lumMod`, `alpha`, `shade`, … with its value in `DrawingML`'s units, or none for
/// `comp`, `inv`, `gray`, `gamma` and `invGamma`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ColorMod {
    pub name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub val: Option<i64>,
    #[serde(default, skip_serializing_if = "Kept::is_empty")]
    pub kept: Kept,
}

/// A colour: its base and its modifiers.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Color {
    pub value: ColorValue,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub mods: Vec<ColorMod>,
    #[serde(default, skip_serializing_if = "Kept::is_empty")]
    pub kept: Kept,
}

pub const MODS: [&str; 28] = [
    "tint", "shade", "comp", "inv", "gray", "alpha", "alphaOff", "alphaMod", "hue", "hueOff",
    "hueMod", "sat", "satOff", "satMod", "lum", "lumOff", "lumMod", "red", "redOff", "redMod",
    "green", "greenOff", "greenMod", "blue", "blueOff", "blueMod", "gamma", "invGamma",
];
const A: &str = "http://schemas.openxmlformats.org/drawingml/2006/main";

impl Color {
    pub fn rgb(hex: &str) -> Self {
        Self {
            value: ColorValue::Rgb(hex.to_owned()),
            mods: Vec::new(),
            kept: Kept::default(),
        }
    }

    pub fn scheme(name: &str) -> Self {
        Self {
            value: ColorValue::Scheme(name.to_owned()),
            mods: Vec::new(),
            kept: Kept::default(),
        }
    }

    fn element(&self) -> &'static str {
        match self.value {
            ColorValue::Rgb(_) => "a:srgbClr",
            ColorValue::Scheme(_) => "a:schemeClr",
            ColorValue::System { .. } => "a:sysClr",
            ColorValue::Preset(_) => "a:prstClr",
            ColorValue::Hsl { .. } => "a:hslClr",
            ColorValue::ScRgb { .. } => "a:scrgbClr",
        }
    }
}

fn take(node: &Node, names: &[&str], kept: &mut Kept) -> Vec<Option<String>> {
    let mut out = vec![None; names.len()];
    for a in &node.attrs {
        if !a.is_declaration()
            && a.prefix.is_empty()
            && let Some(i) = names.iter().position(|n| *n == a.local)
            && out[i].is_none()
        {
            out[i] = Some(a.value.clone());
            continue;
        }
        kept.attr(a);
    }
    out
}

impl XmlChoice for Color {
    fn accepts(node: &Node) -> bool {
        node.ns == A
            && matches!(
                node.local.as_str(),
                "srgbClr" | "schemeClr" | "sysClr" | "prstClr" | "hslClr" | "scrgbClr"
            )
    }

    fn read(node: &Node, cx: &Cx<'_>) -> Self {
        let mut kept = Kept::default();
        let value = match node.local.as_str() {
            "srgbClr" | "schemeClr" | "prstClr" => {
                let mut v = take(node, &["val"], &mut kept);
                let val = v[0].take().unwrap_or_default();
                match node.local.as_str() {
                    "srgbClr" => ColorValue::Rgb(val),
                    "schemeClr" => ColorValue::Scheme(val),
                    _ => ColorValue::Preset(val),
                }
            }
            "sysClr" => {
                let mut v = take(node, &["val", "lastClr"], &mut kept);
                ColorValue::System {
                    val: v[0].take().unwrap_or_default(),
                    last: v[1].take(),
                }
            }
            "hslClr" => {
                let mut v = take(node, &["hue", "sat", "lum"], &mut kept);
                ColorValue::Hsl {
                    hue: v[0].take().unwrap_or_default(),
                    sat: v[1].take().unwrap_or_default(),
                    lum: v[2].take().unwrap_or_default(),
                }
            }
            _ => {
                let mut v = take(node, &["r", "g", "b"], &mut kept);
                ColorValue::ScRgb {
                    r: v[0].take().unwrap_or_default(),
                    g: v[1].take().unwrap_or_default(),
                    b: v[2].take().unwrap_or_default(),
                }
            }
        };
        let mut mods = Vec::new();
        for child in &node.children {
            let n = match child {
                crate::xml::Child::Element(n) => n,
                crate::xml::Child::Text(t) => {
                    kept.text(mods.len() as u16, t);
                    continue;
                }
            };
            if n.ns == A && MODS.contains(&n.local.as_str()) && n.elements().next().is_none() {
                let mut mk = Kept::default();
                let mut val = None;
                for a in &n.attrs {
                    if a.prefix.is_empty()
                        && a.local == "val"
                        && val.is_none()
                        && let Some(v) = crate::xml::AttrValue::parse(&a.value)
                    {
                        val = Some(v);
                        continue;
                    }
                    mk.attr(a);
                }
                mods.push(ColorMod {
                    name: n.local.clone(),
                    val,
                    kept: mk,
                });
            } else {
                kept.child(mods.len() as u16, n, cx);
            }
        }
        Self { value, mods, kept }
    }

    fn write(&self, out: &mut Out) {
        let attrs: Vec<(&str, Cow<'_, str>)> = match &self.value {
            ColorValue::Rgb(v) | ColorValue::Scheme(v) | ColorValue::Preset(v) => {
                vec![("val", Cow::Borrowed(v.as_str()))]
            }
            ColorValue::System { val, last } => {
                let mut a = vec![("val", Cow::Borrowed(val.as_str()))];
                if let Some(l) = last {
                    a.push(("lastClr", Cow::Borrowed(l.as_str())));
                }
                a
            }
            ColorValue::Hsl { hue, sat, lum } => vec![
                ("hue", Cow::Borrowed(hue.as_str())),
                ("sat", Cow::Borrowed(sat.as_str())),
                ("lum", Cow::Borrowed(lum.as_str())),
            ],
            ColorValue::ScRgb { r, g, b } => vec![
                ("r", Cow::Borrowed(r.as_str())),
                ("g", Cow::Borrowed(g.as_str())),
                ("b", Cow::Borrowed(b.as_str())),
            ],
        };
        let name = self.element();
        write_start(out, name, &attrs, &self.kept);
        for (i, m) in self.mods.iter().enumerate() {
            self.kept.write_slot(i as u16, out);
            let q = format!("a:{}", m.name);
            let val = m.val.map(|v| v.to_string());
            let mut attrs: Vec<(&str, Cow<'_, str>)> = Vec::new();
            if let Some(v) = &val {
                attrs.push(("val", Cow::Borrowed(v.as_str())));
            }
            write_start(out, &q, &attrs, &m.kept);
            out.end(&q);
        }
        self.kept.write_slot(self.mods.len() as u16, out);
        out.end(name);
    }
}

crate::xml_element! {
    /// An element holding one colour: `a:solidFill`'s content, `a:fgClr`, `a:glow`'s colour, a
    /// theme's `a:accent1`, …
    pub struct ColorHolder {
        attrs {}
        children {
            color: Option<Box<Color>> = choice,
        }
    }
}

/// Red, green, blue and alpha, each from 0 to 1, in sRGB.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Rgba {
    pub r: f64,
    pub g: f64,
    pub b: f64,
    pub a: f64,
}

impl Rgba {
    pub const BLACK: Rgba = Rgba {
        r: 0.0,
        g: 0.0,
        b: 0.0,
        a: 1.0,
    };

    pub fn from_hex(hex: &str) -> Option<Self> {
        let hex = hex.trim_start_matches('#');
        if hex.len() != 6 {
            return None;
        }
        let v = u32::from_str_radix(hex, 16).ok()?;
        Some(Self {
            r: f64::from((v >> 16) & 0xff) / 255.0,
            g: f64::from((v >> 8) & 0xff) / 255.0,
            b: f64::from(v & 0xff) / 255.0,
            a: 1.0,
        })
    }

    /// `#rrggbbaa`.
    pub fn to_hex(&self) -> String {
        let c = |v: f64| (v.clamp(0.0, 1.0) * 255.0).round() as u8;
        format!(
            "#{:02x}{:02x}{:02x}{:02x}",
            c(self.r),
            c(self.g),
            c(self.b),
            c(self.a)
        )
    }
}

fn to_linear(c: f64) -> f64 {
    if c <= 0.04045 {
        c / 12.92
    } else {
        ((c + 0.055) / 1.055).powf(2.4)
    }
}

fn to_srgb(c: f64) -> f64 {
    let c = c.clamp(0.0, 1.0);
    if c <= 0.003_130_8 {
        c * 12.92
    } else {
        1.055 * c.powf(1.0 / 2.4) - 0.055
    }
}

fn to_hsl(c: Rgba) -> (f64, f64, f64) {
    let max = c.r.max(c.g).max(c.b);
    let min = c.r.min(c.g).min(c.b);
    let l = f64::midpoint(max, min);
    if (max - min).abs() < 1e-12 {
        return (0.0, 0.0, l);
    }
    let d = max - min;
    let s = if l > 0.5 {
        d / (2.0 - max - min)
    } else {
        d / (max + min)
    };
    let h = if (max - c.r).abs() < 1e-12 {
        (c.g - c.b) / d + if c.g < c.b { 6.0 } else { 0.0 }
    } else if (max - c.g).abs() < 1e-12 {
        (c.b - c.r) / d + 2.0
    } else {
        (c.r - c.g) / d + 4.0
    };
    (h * 60.0, s, l)
}

fn from_hsl(h: f64, s: f64, l: f64, a: f64) -> Rgba {
    let h = h.rem_euclid(360.0) / 360.0;
    let s = s.clamp(0.0, 1.0);
    let l = l.clamp(0.0, 1.0);
    if s == 0.0 {
        return Rgba {
            r: l,
            g: l,
            b: l,
            a,
        };
    }
    let q = if l < 0.5 {
        l * (1.0 + s)
    } else {
        l + s - l * s
    };
    let p = 2.0 * l - q;
    let f = |t: f64| {
        let t = t.rem_euclid(1.0);
        if t < 1.0 / 6.0 {
            p + (q - p) * 6.0 * t
        } else if t < 0.5 {
            q
        } else if t < 2.0 / 3.0 {
            p + (q - p) * (2.0 / 3.0 - t) * 6.0
        } else {
            p
        }
    };
    Rgba {
        r: f(h + 1.0 / 3.0),
        g: f(h),
        b: f(h - 1.0 / 3.0),
        a,
    }
}

/// What a colour is worked out against: the scheme colour a name gives (after the colour map),
/// and the colour that `phClr` stands for.
pub trait ColorContext {
    /// A scheme colour by its name in the file (`accent1`, `tx1`, `bg2`, …).
    fn scheme(&self, name: &str) -> Option<Rgba>;
    /// The colour a style reference supplies, for `phClr`.
    fn placeholder(&self) -> Option<Rgba> {
        None
    }
}

fn pct(text: &str) -> f64 {
    let t = text.trim();
    if let Some(p) = t.strip_suffix('%') {
        p.parse::<f64>().unwrap_or(0.0) / 100.0
    } else {
        t.parse::<f64>().unwrap_or(0.0) / 100_000.0
    }
}

impl Color {
    /// Works the colour out: its base, then each modifier in order.
    pub fn resolve(&self, cx: &dyn ColorContext) -> Rgba {
        let mut c = match &self.value {
            ColorValue::Rgb(hex) => Rgba::from_hex(hex).unwrap_or(Rgba::BLACK),
            ColorValue::Scheme(name) if name == "phClr" => cx.placeholder().unwrap_or(Rgba::BLACK),
            ColorValue::Scheme(name) => cx.scheme(name).unwrap_or(Rgba::BLACK),
            ColorValue::System { val, last } => last
                .as_deref()
                .and_then(Rgba::from_hex)
                .or_else(|| match val.as_str() {
                    "window" | "highlightText" | "btnHighlight" => Rgba::from_hex("FFFFFF"),
                    _ => None,
                })
                .unwrap_or(Rgba::BLACK),
            ColorValue::Preset(name) => preset(name).unwrap_or(Rgba::BLACK),
            ColorValue::Hsl { hue, sat, lum } => from_hsl(
                hue.parse::<f64>().unwrap_or(0.0) / 60_000.0,
                pct(sat),
                pct(lum),
                1.0,
            ),
            ColorValue::ScRgb { r, g, b } => Rgba {
                r: to_srgb(pct(r)),
                g: to_srgb(pct(g)),
                b: to_srgb(pct(b)),
                a: 1.0,
            },
        };
        for m in &self.mods {
            c = apply(c, m);
        }
        c
    }
}

fn apply(c: Rgba, m: &ColorMod) -> Rgba {
    let v = m.val.unwrap_or(0) as f64 / 100_000.0;
    let lin = |f: &dyn Fn(f64) -> f64| Rgba {
        r: to_srgb(f(to_linear(c.r))),
        g: to_srgb(f(to_linear(c.g))),
        b: to_srgb(f(to_linear(c.b))),
        a: c.a,
    };
    let hsl = |f: &dyn Fn(f64, f64, f64) -> (f64, f64, f64)| {
        let (h, s, l) = to_hsl(c);
        let (h, s, l) = f(h, s, l);
        from_hsl(h, s, l, c.a)
    };
    let channel = |which: usize, f: &dyn Fn(f64) -> f64| {
        let mut l = [to_linear(c.r), to_linear(c.g), to_linear(c.b)];
        l[which] = f(l[which]).clamp(0.0, 1.0);
        Rgba {
            r: to_srgb(l[0]),
            g: to_srgb(l[1]),
            b: to_srgb(l[2]),
            a: c.a,
        }
    };
    let deg = m.val.unwrap_or(0) as f64 / 60_000.0;
    match m.name.as_str() {
        "tint" => lin(&|x| x * v + (1.0 - v)),
        "shade" => lin(&|x| x * v),
        "comp" => hsl(&|h, s, l| (h + 180.0, s, l)),
        "inv" => Rgba {
            r: 1.0 - c.r,
            g: 1.0 - c.g,
            b: 1.0 - c.b,
            a: c.a,
        },
        "gray" => {
            let y = 0.3 * c.r + 0.59 * c.g + 0.11 * c.b;
            Rgba {
                r: y,
                g: y,
                b: y,
                a: c.a,
            }
        }
        "alpha" => Rgba { a: v, ..c },
        "alphaOff" => Rgba {
            a: (c.a + v).clamp(0.0, 1.0),
            ..c
        },
        "alphaMod" => Rgba {
            a: (c.a * v).clamp(0.0, 1.0),
            ..c
        },
        "hue" => hsl(&|_, s, l| (deg, s, l)),
        "hueOff" => hsl(&|h, s, l| (h + deg, s, l)),
        "hueMod" => hsl(&|h, s, l| (h * v, s, l)),
        "sat" => hsl(&|h, _, l| (h, v, l)),
        "satOff" => hsl(&|h, s, l| (h, s + v, l)),
        "satMod" => hsl(&|h, s, l| (h, s * v, l)),
        "lum" => hsl(&|h, s, _| (h, s, v)),
        "lumOff" => hsl(&|h, s, l| (h, s, l + v)),
        "lumMod" => hsl(&|h, s, l| (h, s, l * v)),
        "red" => channel(0, &|_| v),
        "redOff" => channel(0, &|x| x + v),
        "redMod" => channel(0, &|x| x * v),
        "green" => channel(1, &|_| v),
        "greenOff" => channel(1, &|x| x + v),
        "greenMod" => channel(1, &|x| x * v),
        "blue" => channel(2, &|_| v),
        "blueOff" => channel(2, &|x| x + v),
        "blueMod" => channel(2, &|x| x * v),
        "gamma" => Rgba {
            r: to_srgb(c.r),
            g: to_srgb(c.g),
            b: to_srgb(c.b),
            a: c.a,
        },
        "invGamma" => Rgba {
            r: to_linear(c.r),
            g: to_linear(c.g),
            b: to_linear(c.b),
            a: c.a,
        },
        _ => c,
    }
}

/// `DrawingML`'s preset colours (`ST_PresetColorVal`): the CSS names, and their `dk`, `lt` and
/// `med` short forms.
fn preset(name: &str) -> Option<Rgba> {
    let long = if let Some(rest) = name.strip_prefix("dk") {
        format!("dark{rest}")
    } else if let Some(rest) = name.strip_prefix("lt") {
        format!("light{rest}")
    } else if let Some(rest) = name.strip_prefix("med") {
        format!("medium{rest}")
    } else {
        name.to_owned()
    }
    .to_ascii_lowercase();
    let hex = match long.as_str() {
        "aliceblue" => "F0F8FF",
        "antiquewhite" => "FAEBD7",
        "aqua" | "cyan" => "00FFFF",
        "aquamarine" => "7FFFD4",
        "azure" => "F0FFFF",
        "beige" => "F5F5DC",
        "bisque" => "FFE4C4",
        "black" => "000000",
        "blanchedalmond" => "FFEBCD",
        "blue" => "0000FF",
        "blueviolet" => "8A2BE2",
        "brown" => "A52A2A",
        "burlywood" => "DEB887",
        "cadetblue" => "5F9EA0",
        "chartreuse" => "7FFF00",
        "chocolate" => "D2691E",
        "coral" => "FF7F50",
        "cornflowerblue" => "6495ED",
        "cornsilk" => "FFF8DC",
        "crimson" => "DC143C",
        "darkblue" => "00008B",
        "darkcyan" => "008B8B",
        "darkgoldenrod" => "B8860B",
        "darkgray" | "darkgrey" => "A9A9A9",
        "darkgreen" => "006400",
        "darkkhaki" => "BDB76B",
        "darkmagenta" => "8B008B",
        "darkolivegreen" => "556B2F",
        "darkorange" => "FF8C00",
        "darkorchid" => "9932CC",
        "darkred" => "8B0000",
        "darksalmon" => "E9967A",
        "darkseagreen" => "8FBC8F",
        "darkslateblue" => "483D8B",
        "darkslategray" | "darkslategrey" => "2F4F4F",
        "darkturquoise" => "00CED1",
        "darkviolet" => "9400D3",
        "deeppink" => "FF1493",
        "deepskyblue" => "00BFFF",
        "dimgray" | "dimgrey" => "696969",
        "dodgerblue" => "1E90FF",
        "firebrick" => "B22222",
        "floralwhite" => "FFFAF0",
        "forestgreen" => "228B22",
        "fuchsia" | "magenta" => "FF00FF",
        "gainsboro" => "DCDCDC",
        "ghostwhite" => "F8F8FF",
        "gold" => "FFD700",
        "goldenrod" => "DAA520",
        "gray" | "grey" => "808080",
        "green" => "008000",
        "greenyellow" => "ADFF2F",
        "honeydew" => "F0FFF0",
        "hotpink" => "FF69B4",
        "indianred" => "CD5C5C",
        "indigo" => "4B0082",
        "ivory" => "FFFFF0",
        "khaki" => "F0E68C",
        "lavender" => "E6E6FA",
        "lavenderblush" => "FFF0F5",
        "lawngreen" => "7CFC00",
        "lemonchiffon" => "FFFACD",
        "lightblue" => "ADD8E6",
        "lightcoral" => "F08080",
        "lightcyan" => "E0FFFF",
        "lightgoldenrodyellow" => "FAFAD2",
        "lightgray" | "lightgrey" => "D3D3D3",
        "lightgreen" => "90EE90",
        "lightpink" => "FFB6C1",
        "lightsalmon" => "FFA07A",
        "lightseagreen" => "20B2AA",
        "lightskyblue" => "87CEFA",
        "lightslategray" | "lightslategrey" => "778899",
        "lightsteelblue" => "B0C4DE",
        "lightyellow" => "FFFFE0",
        "lime" => "00FF00",
        "limegreen" => "32CD32",
        "linen" => "FAF0E6",
        "maroon" => "800000",
        "mediumaquamarine" => "66CDAA",
        "mediumblue" => "0000CD",
        "mediumorchid" => "BA55D3",
        "mediumpurple" => "9370DB",
        "mediumseagreen" => "3CB371",
        "mediumslateblue" => "7B68EE",
        "mediumspringgreen" => "00FA9A",
        "mediumturquoise" => "48D1CC",
        "mediumvioletred" => "C71585",
        "midnightblue" => "191970",
        "mintcream" => "F5FFFA",
        "mistyrose" => "FFE4E1",
        "moccasin" => "FFE4B5",
        "navajowhite" => "FFDEAD",
        "navy" => "000080",
        "oldlace" => "FDF5E6",
        "olive" => "808000",
        "olivedrab" => "6B8E23",
        "orange" => "FFA500",
        "orangered" => "FF4500",
        "orchid" => "DA70D6",
        "palegoldenrod" => "EEE8AA",
        "palegreen" => "98FB98",
        "paleturquoise" => "AFEEEE",
        "palevioletred" => "DB7093",
        "papayawhip" => "FFEFD5",
        "peachpuff" => "FFDAB9",
        "peru" => "CD853F",
        "pink" => "FFC0CB",
        "plum" => "DDA0DD",
        "powderblue" => "B0E0E6",
        "purple" => "800080",
        "red" => "FF0000",
        "rosybrown" => "BC8F8F",
        "royalblue" => "4169E1",
        "saddlebrown" => "8B4513",
        "salmon" => "FA8072",
        "sandybrown" => "F4A460",
        "seagreen" => "2E8B57",
        "seashell" => "FFF5EE",
        "sienna" => "A0522D",
        "silver" => "C0C0C0",
        "skyblue" => "87CEEB",
        "slateblue" => "6A5ACD",
        "slategray" | "slategrey" => "708090",
        "snow" => "FFFAFA",
        "springgreen" => "00FF7F",
        "steelblue" => "4682B4",
        "tan" => "D2B48C",
        "teal" => "008080",
        "thistle" => "D8BFD8",
        "tomato" => "FF6347",
        "turquoise" => "40E0D0",
        "violet" => "EE82EE",
        "wheat" => "F5DEB3",
        "white" => "FFFFFF",
        "whitesmoke" => "F5F5F5",
        "yellow" => "FFFF00",
        "yellowgreen" => "9ACD32",
        _ => return None,
    };
    Rgba::from_hex(hex)
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Theme;
    impl ColorContext for Theme {
        fn scheme(&self, name: &str) -> Option<Rgba> {
            (name == "accent1").then(|| Rgba::from_hex("4472C4").unwrap())
        }
    }

    #[test]
    fn modifiers_work_as_drawingml_defines_them() {
        let mut c = Color::scheme("accent1");
        c.mods.push(ColorMod {
            name: "lumMod".into(),
            val: Some(75_000),
            kept: Kept::default(),
        });
        // PowerPoint's "Accent 1, Darker 25%" of 4472C4.
        assert_eq!(c.resolve(&Theme).to_hex(), "#2f5597ff");
        let mut c = Color::rgb("FF0000");
        c.mods.push(ColorMod {
            name: "alpha".into(),
            val: Some(50_000),
            kept: Kept::default(),
        });
        assert_eq!(c.resolve(&Theme).to_hex(), "#ff000080");
    }
}
