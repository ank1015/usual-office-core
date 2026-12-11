//! The engine API's values (README, "Numbers and units"): pixels, points, degrees and
//! fractions, colours, fills, lines, effects and text properties as operations take them and
//! reads give them, converted to and from `DrawingML`'s.

// Lengths are EMU, at most about 5 × 10^7 (±5,376 px), far inside what an f64 holds exactly.
#![allow(clippy::cast_precision_loss)]

use crate::Error;
use crate::model::{Deck, Rels, rel_id, rel_target};
use serde::{Deserialize, Deserializer, Serialize};
use std::collections::BTreeMap;
use usual_drawingml::color::{Color, ColorHolder, ColorMod, ColorValue};
use usual_drawingml::props::{
    Blip, BlipFill, Dash, EffectList, Effects, Fill, FillMode, Glow, GradientFill, GradientStop,
    GradientStops, Line, LineEnd, LineJoin, LinearShade, Miter, OuterShadow, PathShade,
    PatternFill, PresetDash, Reflection, RelativeRect, Shade, SoftEdge, Stretch,
};
use usual_drawingml::text::{
    AutoNumber, Bullet, BulletChar, BulletFont, ParaProps, RunProps, Spacing, SpacingKind,
    SpacingValue, TabStop, TabStops, TextFont,
};
use usual_drawingml::xml::Empty;

/// EMU in a pixel.
pub const EMU: f64 = 9525.0;

/// A field of a `set`: absent leaves it, `null` clears it, a value sets it.
pub type Set<T> = Option<Option<T>>;

/// Reads `null` as `Some(None)`, which serde's default would take as absent.
///
/// # Errors
///
/// The value's own.
pub fn nullable<'de, D: Deserializer<'de>, T: Deserialize<'de>>(d: D) -> Result<Set<T>, D::Error> {
    Option::<T>::deserialize(d).map(Some)
}

/// # Errors
///
/// `invalid_value` for NaN or an infinity.
pub fn finite(v: f64, what: &str) -> Result<f64, Error> {
    if v.is_finite() {
        Ok(v)
    } else {
        Err(Error::invalid(format!("{what} must be a finite number")))
    }
}

/// # Errors
///
/// `invalid_value` outside `lo..=hi`.
pub fn in_range(v: f64, lo: f64, hi: f64, what: &str) -> Result<f64, Error> {
    finite(v, what)?;
    if (lo..=hi).contains(&v) {
        Ok(v)
    } else {
        Err(Error::invalid(format!(
            "{what} must be from {lo} to {hi}, not {v}"
        )))
    }
}

/// Pixels to EMU, within a slide's coordinates (±5,376 px).
///
/// # Errors
///
/// `invalid_value` out of range.
pub fn px(v: f64, what: &str) -> Result<i64, Error> {
    Ok((in_range(v, -5376.0, 5376.0, what)? * EMU).round() as i64)
}

/// A size in pixels to EMU: not negative.
///
/// # Errors
///
/// `invalid_value` out of range.
pub fn size(v: f64, what: &str) -> Result<i64, Error> {
    Ok((in_range(v, 0.0, 5376.0, what)? * EMU).round() as i64)
}

pub fn to_px(emu: i64) -> f64 {
    round2(emu as f64 / EMU)
}

/// A number to two decimals, as reads give lengths.
pub fn round2(v: f64) -> f64 {
    (v * 100.0).round() / 100.0
}

fn fraction(v: f64) -> i64 {
    (v * 100_000.0).round() as i64
}

/// A colour (SLIDES-THEME-002): `#rrggbb` or an object.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Slides"))]
#[serde(untagged)]
pub enum ColorSpec {
    Hex(String),
    Object(ColorObject),
}

impl<'de> Deserialize<'de> for ColorSpec {
    fn deserialize<D: serde::Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        usual_base::de::from_raw(d, |raw| {
            let trimmed = raw.trim_start();
            if trimmed.starts_with('"') {
                serde_json::from_str::<String>(raw).map(Self::Hex)
            } else {
                serde_json::from_str::<ColorObject>(raw).map(Self::Object)
            }
        })
    }
}

#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Slides"))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ColorObject {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub rgb: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub scheme: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub system: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub preset: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[cfg_attr(feature = "tsify", tsify(type = "Record<string, number | boolean>[]"))]
    pub mods: Vec<BTreeMap<String, serde_json::Value>>,
}

const SCHEME: [&str; 17] = [
    "dk1", "lt1", "dk2", "lt2", "accent1", "accent2", "accent3", "accent4", "accent5", "accent6",
    "hlink", "folHlink", "tx1", "bg1", "tx2", "bg2", "phClr",
];

fn hex(text: &str) -> Result<String, Error> {
    let h = text.strip_prefix('#').unwrap_or(text);
    if h.len() == 6 && h.bytes().all(|b| b.is_ascii_hexdigit()) {
        Ok(h.to_ascii_uppercase())
    } else {
        Err(Error::invalid(format!("{text:?} is not a colour #rrggbb")))
    }
}

/// Modifiers whose values are angles (degrees), not fractions.
fn is_angle(name: &str) -> bool {
    name == "hue" || name == "hueOff"
}

impl ColorSpec {
    /// # Errors
    ///
    /// `invalid_value` for an unknown name, a bad hex or a modifier out of shape.
    pub fn to_model(&self) -> Result<Color, Error> {
        let o = match self {
            ColorSpec::Hex(h) => return Ok(Color::rgb(&hex(h)?)),
            ColorSpec::Object(o) => o,
        };
        let value = match (&o.rgb, &o.scheme, &o.system, &o.preset) {
            (Some(h), None, None, None) => ColorValue::Rgb(hex(h)?),
            (None, Some(s), None, None) if SCHEME.contains(&s.as_str()) => {
                ColorValue::Scheme(s.clone())
            }
            (None, Some(s), None, None) => {
                return Err(Error::invalid(format!("{s:?} is not a theme colour")));
            }
            (None, None, Some(s), None) => ColorValue::System {
                val: s.clone(),
                last: None,
            },
            (None, None, None, Some(p)) => ColorValue::Preset(p.clone()),
            _ => {
                return Err(Error::invalid(
                    "A colour names one of rgb, scheme, system or preset",
                ));
            }
        };
        let mut mods = Vec::new();
        for m in &o.mods {
            let [(name, v)] = m.iter().collect::<Vec<_>>()[..] else {
                return Err(Error::invalid(
                    "Each colour modifier is one { name: value }",
                ));
            };
            if !usual_drawingml::color::MODS.contains(&name.as_str()) {
                return Err(Error::invalid(format!("{name:?} is not a colour modifier")));
            }
            let val = match name.as_str() {
                "comp" | "inv" | "gray" | "gamma" | "invGamma" => None,
                n => {
                    let f = v
                        .as_f64()
                        .filter(|f| f.is_finite())
                        .ok_or_else(|| Error::invalid(format!("{n} takes a number")))?;
                    Some(if is_angle(n) {
                        (f * 60_000.0).round() as i64
                    } else {
                        fraction(f)
                    })
                }
            };
            mods.push(ColorMod {
                name: name.clone(),
                val,
                kept: usual_drawingml::Kept::default(),
            });
        }
        Ok(Color {
            value,
            mods,
            kept: usual_drawingml::Kept::default(),
        })
    }

    pub fn from_model(c: &Color) -> ColorSpec {
        let mods: Vec<BTreeMap<String, serde_json::Value>> = c
            .mods
            .iter()
            .map(|m| {
                let v = m.val.map_or(serde_json::Value::Bool(true), |v| {
                    let f = if is_angle(&m.name) {
                        v as f64 / 60_000.0
                    } else {
                        v as f64 / 100_000.0
                    };
                    serde_json::json!(f)
                });
                BTreeMap::from([(m.name.clone(), v)])
            })
            .collect();
        let mut o = ColorObject {
            mods,
            ..ColorObject::default()
        };
        match &c.value {
            ColorValue::Rgb(h) if o.mods.is_empty() => {
                return ColorSpec::Hex(format!("#{}", h.to_ascii_lowercase()));
            }
            ColorValue::Rgb(h) => o.rgb = Some(format!("#{}", h.to_ascii_lowercase())),
            ColorValue::Scheme(s) => o.scheme = Some(s.clone()),
            ColorValue::System { val, .. } => o.system = Some(val.clone()),
            ColorValue::Preset(p) => o.preset = Some(p.clone()),
            ColorValue::Hsl { .. } | ColorValue::ScRgb { .. } => o.preset = Some("hsl".into()),
        }
        ColorSpec::Object(o)
    }
}

fn holder(c: &ColorSpec) -> Result<ColorHolder, Error> {
    Ok(ColorHolder {
        color: Some(Box::new(c.to_model()?)),
        ..ColorHolder::default()
    })
}

/// A gradient stop.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Slides"))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct StopSpec {
    pub at: f64,
    pub color: ColorSpec,
}

/// A fill (SLIDES-SHAPE-007).
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Slides"))]
#[serde(tag = "type", rename_all = "camelCase", deny_unknown_fields)]
pub enum FillSpec {
    None,
    Solid {
        color: ColorSpec,
    },
    #[serde(rename_all = "camelCase")]
    Gradient {
        stops: Vec<StopSpec>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        kind: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        angle: Option<f64>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        rotate_with_shape: Option<bool>,
    },
    Picture {
        asset: String,
    },
    Pattern {
        pattern: String,
        foreground: ColorSpec,
        background: ColorSpec,
    },
    Group,
    Background,
}

impl FillSpec {
    fn from_json_str(raw: &str) -> Result<Self, serde_json::Error> {
        let obj = usual_base::de::scan_object(raw)?;
        let kind = obj
            .kind()
            .ok_or_else(|| usual_base::de::missing_field("type"))?;
        match kind.as_str() {
            "none" => usual_base::de_map!(obj, Self, deny("type"), {}, Self::None),
            "solid" => usual_base::de_map!(
                obj,
                Self,
                deny("type"),
                { req "color" => color: ColorSpec },
                Self::Solid { color }
            ),
            "gradient" => usual_base::de_map!(
                obj,
                Self,
                deny("type"),
                {
                    req "stops" => stops: Vec<StopSpec>,
                    opt "kind" => kind: String,
                    opt "angle" => angle: f64,
                    opt "rotateWithShape" => rotate_with_shape: bool
                },
                Self::Gradient {
                    stops,
                    kind,
                    angle,
                    rotate_with_shape,
                }
            ),
            "picture" => usual_base::de_map!(
                obj,
                Self,
                deny("type"),
                { req "asset" => asset: String },
                Self::Picture { asset }
            ),
            "pattern" => usual_base::de_map!(
                obj,
                Self,
                deny("type"),
                {
                    req "pattern" => pattern: String,
                    req "foreground" => foreground: ColorSpec,
                    req "background" => background: ColorSpec
                },
                Self::Pattern {
                    pattern,
                    foreground,
                    background,
                }
            ),
            "group" => usual_base::de_map!(obj, Self, deny("type"), {}, Self::Group),
            "background" => usual_base::de_map!(obj, Self, deny("type"), {}, Self::Background),
            other => Err(serde::de::Error::unknown_variant(
                other,
                &[
                    "none",
                    "solid",
                    "gradient",
                    "picture",
                    "pattern",
                    "group",
                    "background",
                ],
            )),
        }
    }
}

impl<'de> Deserialize<'de> for FillSpec {
    fn deserialize<D: serde::Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        usual_base::de::from_raw(d, Self::from_json_str)
    }
}

/// `DrawingML`'s 54 preset patterns.
pub const PATTERNS: [&str; 54] = [
    "pct5",
    "pct10",
    "pct20",
    "pct25",
    "pct30",
    "pct40",
    "pct50",
    "pct60",
    "pct70",
    "pct75",
    "pct80",
    "pct90",
    "horz",
    "vert",
    "ltHorz",
    "ltVert",
    "dkHorz",
    "dkVert",
    "narHorz",
    "narVert",
    "dashHorz",
    "dashVert",
    "cross",
    "dnDiag",
    "upDiag",
    "ltDnDiag",
    "ltUpDiag",
    "dkDnDiag",
    "dkUpDiag",
    "wdDnDiag",
    "wdUpDiag",
    "dashDnDiag",
    "dashUpDiag",
    "diagCross",
    "smCheck",
    "lgCheck",
    "smGrid",
    "lgGrid",
    "dotGrid",
    "smConfetti",
    "lgConfetti",
    "horzBrick",
    "diagBrick",
    "solidDmnd",
    "openDmnd",
    "dotDmnd",
    "plaid",
    "sphere",
    "weave",
    "divot",
    "shingle",
    "wave",
    "trellis",
    "zigZag",
];

impl FillSpec {
    /// The fill in `DrawingML`; `background` is not a fill there but the shape's `useBgFill`,
    /// so it gives `None`. A picture names its asset through a relationship of the part.
    ///
    /// # Errors
    ///
    /// `invalid_value` for a fill out of shape, `not_found` for an unknown asset.
    pub fn to_model(&self, deck: &Deck, rels: &mut Rels) -> Result<Option<Fill>, Error> {
        Ok(Some(match self {
            FillSpec::None => Fill::None(Empty::default()),
            FillSpec::Solid { color } => Fill::Solid(holder(color)?),
            FillSpec::Gradient {
                stops,
                kind,
                angle,
                rotate_with_shape,
            } => {
                if !(2..=10).contains(&stops.len()) {
                    return Err(Error::invalid("A gradient has 2 to 10 stops"));
                }
                let mut gs = Vec::new();
                for s in stops {
                    in_range(s.at, 0.0, 1.0, "A stop's at")?;
                    gs.push(GradientStop {
                        pos: Some(fraction(s.at)),
                        color: Some(Box::new(s.color.to_model()?)),
                        ..GradientStop::default()
                    });
                }
                let shade = match kind.as_deref().unwrap_or("linear") {
                    "linear" => Shade::Linear(LinearShade {
                        ang: Some(
                            (finite(angle.unwrap_or(0.0), "angle")?.rem_euclid(360.0) * 60_000.0)
                                .round() as i64,
                        ),
                        scaled: Some(false),
                        ..LinearShade::default()
                    }),
                    k @ ("radial" | "rectangular" | "path") => Shade::Path(PathShade {
                        path: Some(
                            match k {
                                "radial" => "circle",
                                "rectangular" => "rect",
                                _ => "shape",
                            }
                            .into(),
                        ),
                        fill_to_rect: Some(Box::new(RelativeRect {
                            l: Some(50_000),
                            t: Some(50_000),
                            r: Some(50_000),
                            b: Some(50_000),
                            ..RelativeRect::default()
                        })),
                        ..PathShade::default()
                    }),
                    k => return Err(Error::invalid(format!("{k:?} is not a gradient kind"))),
                };
                Fill::Gradient(GradientFill {
                    rot_with_shape: Some(rotate_with_shape.unwrap_or(true)),
                    gs_lst: Some(Box::new(GradientStops {
                        stops: gs,
                        ..GradientStops::default()
                    })),
                    shade: Some(Box::new(shade)),
                    ..GradientFill::default()
                })
            }
            FillSpec::Picture { asset } => {
                let a = deck
                    .asset(asset)
                    .ok_or_else(|| Error::not_found("asset", asset))?;
                let rid = rel_id(rels, "image", &a.path);
                Fill::Picture(BlipFill {
                    rot_with_shape: Some(true),
                    blip: Some(Box::new(Blip {
                        embed: Some(rid),
                        ..Blip::default()
                    })),
                    mode: Some(Box::new(FillMode::Stretch(Stretch {
                        fill_rect: Some(Box::default()),
                        ..Stretch::default()
                    }))),
                    ..BlipFill::default()
                })
            }
            FillSpec::Pattern {
                pattern,
                foreground,
                background,
            } => {
                if !PATTERNS.contains(&pattern.as_str()) {
                    return Err(Error::invalid(format!(
                        "{pattern:?} is not a preset pattern"
                    )));
                }
                Fill::Pattern(PatternFill {
                    prst: Some(pattern.clone()),
                    fg: Some(Box::new(holder(foreground)?)),
                    bg: Some(Box::new(holder(background)?)),
                    ..PatternFill::default()
                })
            }
            FillSpec::Group => Fill::Group(Empty::default()),
            FillSpec::Background => return Ok(None),
        }))
    }

    pub fn from_model(f: &Fill, deck: &Deck, rels: &Rels) -> Option<FillSpec> {
        Some(match f {
            Fill::None(_) => FillSpec::None,
            Fill::Solid(h) => FillSpec::Solid {
                color: ColorSpec::from_model(h.color.as_deref()?),
            },
            Fill::Gradient(g) => FillSpec::Gradient {
                stops: g
                    .gs_lst
                    .as_deref()
                    .map(|l| {
                        l.stops
                            .iter()
                            .filter_map(|s| {
                                Some(StopSpec {
                                    at: s.pos.unwrap_or(0) as f64 / 100_000.0,
                                    color: ColorSpec::from_model(s.color.as_deref()?),
                                })
                            })
                            .collect()
                    })
                    .unwrap_or_default(),
                kind: match g.shade.as_deref() {
                    Some(Shade::Path(p)) => Some(
                        match p.path.as_deref() {
                            Some("circle") => "radial",
                            Some("rect") => "rectangular",
                            _ => "path",
                        }
                        .into(),
                    ),
                    _ => None,
                },
                angle: match g.shade.as_deref() {
                    Some(Shade::Linear(l)) => l.ang.map(|a| round2(a as f64 / 60_000.0)),
                    _ => None,
                },
                rotate_with_shape: g.rot_with_shape,
            },
            Fill::Picture(b) => {
                let rid = b.blip.as_deref()?.embed.as_deref()?;
                let path = rel_target(rels, rid)?;
                let asset = deck.assets.iter().find(|a| a.path == path)?;
                FillSpec::Picture {
                    asset: asset.id.clone(),
                }
            }
            Fill::Pattern(p) => FillSpec::Pattern {
                pattern: p.prst.clone().unwrap_or_else(|| "pct5".into()),
                foreground: ColorSpec::from_model(p.fg.as_deref()?.color.as_deref()?),
                background: ColorSpec::from_model(p.bg.as_deref()?.color.as_deref()?),
            },
            Fill::Group(_) => FillSpec::Group,
        })
    }
}

/// An arrowhead.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Slides"))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct EndSpec {
    #[serde(rename = "type")]
    pub kind: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub width: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub length: Option<String>,
}

/// A line (SLIDES-SHAPE-008).
#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Slides"))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct LineSpec {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub fill: Option<FillSpec>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub width: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub dash: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub compound: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cap: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub join: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub head: Option<EndSpec>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tail: Option<EndSpec>,
    /// `center` or `inset`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub align: Option<String>,
}

const DASHES: [&str; 11] = [
    "solid",
    "dot",
    "dash",
    "lgDash",
    "dashDot",
    "lgDashDot",
    "lgDashDotDot",
    "sysDash",
    "sysDot",
    "sysDashDot",
    "sysDashDotDot",
];
const COMPOUND: [(&str, &str); 5] = [
    ("single", "sng"),
    ("double", "dbl"),
    ("thickThin", "thickThin"),
    ("thinThick", "thinThick"),
    ("triple", "tri"),
];
const CAPS: [(&str, &str); 3] = [("flat", "flat"), ("round", "rnd"), ("square", "sq")];
const LINE_ALIGNS: [(&str, &str); 2] = [("center", "ctr"), ("inset", "in")];
const ENDS: [&str; 6] = ["none", "triangle", "stealth", "diamond", "oval", "arrow"];

fn pick<'a>(table: &[(&'a str, &'a str)], api: &str, what: &str) -> Result<&'a str, Error> {
    table
        .iter()
        .find(|(a, _)| *a == api)
        .map(|(_, f)| *f)
        .ok_or_else(|| Error::invalid(format!("{api:?} is not a {what}")))
}

fn unpick<'a>(table: &[(&'a str, &'a str)], file: &str) -> Option<&'a str> {
    table.iter().find(|(_, f)| *f == file).map(|(a, _)| *a)
}

fn end(e: &EndSpec) -> Result<LineEnd, Error> {
    if !ENDS.contains(&e.kind.as_str()) {
        return Err(Error::invalid(format!("{:?} is not an arrowhead", e.kind)));
    }
    for s in [&e.width, &e.length].into_iter().flatten() {
        if !["sm", "med", "lg"].contains(&s.as_str()) {
            return Err(Error::invalid(format!(
                "{s:?} is not an arrowhead size (sm, med, lg)"
            )));
        }
    }
    Ok(LineEnd {
        kind: Some(e.kind.clone()),
        w: e.width.clone(),
        len: e.length.clone(),
        ..LineEnd::default()
    })
}

impl LineSpec {
    /// Sets what it gives on a line, keeping the rest.
    ///
    /// # Errors
    ///
    /// `invalid_value` for a field out of range.
    pub fn apply(&self, line: &mut Line, deck: &Deck, rels: &mut Rels) -> Result<(), Error> {
        if let Some(f) = &self.fill {
            if matches!(
                f,
                FillSpec::Picture { .. } | FillSpec::Group | FillSpec::Background
            ) {
                return Err(Error::invalid(
                    "A line's fill is none, solid, gradient or pattern",
                ));
            }
            line.fill = f.to_model(deck, rels)?.map(Box::new);
        }
        if let Some(w) = self.width {
            line.w = Some((in_range(w, 0.0, 1584.0, "A line's width")? * 12_700.0).round() as i64);
        }
        if let Some(d) = &self.dash {
            if !DASHES.contains(&d.as_str()) {
                return Err(Error::invalid(format!("{d:?} is not a dash")));
            }
            line.dash = Some(Box::new(Dash::Preset(PresetDash {
                val: Some(d.clone()),
                ..PresetDash::default()
            })));
        }
        if let Some(c) = &self.compound {
            line.cmpd = Some(pick(&COMPOUND, c, "compound line")?.into());
        }
        if let Some(c) = &self.cap {
            line.cap = Some(pick(&CAPS, c, "line cap")?.into());
        }
        if let Some(j) = &self.join {
            line.join = Some(Box::new(match j.as_str() {
                "round" => LineJoin::Round(Empty::default()),
                "bevel" => LineJoin::Bevel(Empty::default()),
                "miter" => LineJoin::Miter(Miter {
                    lim: Some(800_000),
                    ..Miter::default()
                }),
                j => return Err(Error::invalid(format!("{j:?} is not a line join"))),
            }));
        }
        if let Some(h) = &self.head {
            line.head_end = Some(Box::new(end(h)?));
        }
        if let Some(t) = &self.tail {
            line.tail_end = Some(Box::new(end(t)?));
        }
        if let Some(a) = &self.align {
            line.algn = Some(pick(&LINE_ALIGNS, a, "line alignment")?.into());
        }
        Ok(())
    }

    pub fn from_model(l: &Line, deck: &Deck, rels: &Rels) -> LineSpec {
        let end = |e: &LineEnd| EndSpec {
            kind: e.kind.clone().unwrap_or_else(|| "none".into()),
            width: e.w.clone(),
            length: e.len.clone(),
        };
        LineSpec {
            fill: l
                .fill
                .as_deref()
                .and_then(|f| FillSpec::from_model(f, deck, rels)),
            width: l.w.map(|w| round2(w as f64 / 12_700.0)),
            dash: match l.dash.as_deref() {
                Some(Dash::Preset(p)) => p.val.clone(),
                Some(Dash::Custom(_)) => Some("custom".into()),
                None => None,
            },
            compound: l
                .cmpd
                .as_deref()
                .and_then(|c| unpick(&COMPOUND, c))
                .map(Into::into),
            cap: l
                .cap
                .as_deref()
                .and_then(|c| unpick(&CAPS, c))
                .map(Into::into),
            join: l.join.as_deref().map(|j| {
                match j {
                    LineJoin::Round(_) => "round",
                    LineJoin::Bevel(_) => "bevel",
                    LineJoin::Miter(_) => "miter",
                }
                .into()
            }),
            head: l.head_end.as_deref().map(end),
            tail: l.tail_end.as_deref().map(end),
            align: l
                .algn
                .as_deref()
                .and_then(|a| unpick(&LINE_ALIGNS, a))
                .map(Into::into),
        }
    }
}

/// An outer shadow.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Slides"))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ShadowSpec {
    pub color: ColorSpec,
    #[serde(default)]
    pub blur: f64,
    #[serde(default)]
    pub distance: f64,
    #[serde(default)]
    pub angle: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Slides"))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct GlowSpec {
    pub color: ColorSpec,
    pub radius: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Slides"))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SoftEdgesSpec {
    pub radius: f64,
}

/// Effects (SLIDES-SHAPE-009): those the API sets; the others a file has are kept.
#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Slides"))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct EffectsSpec {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub shadow: Option<ShadowSpec>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub glow: Option<GlowSpec>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub soft_edges: Option<SoftEdgesSpec>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reflection: Option<ReflectionSpec>,
}

/// A reflection under the object, as Format Options sets it: `transparency` at its top and
/// `size` (the part of the object it shows) are 0 to 1; `blur` and `distance` px.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Slides"))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ReflectionSpec {
    #[serde(default)]
    pub transparency: f64,
    #[serde(default)]
    pub size: f64,
    #[serde(default)]
    pub blur: f64,
    #[serde(default)]
    pub distance: f64,
}

impl EffectsSpec {
    /// # Errors
    ///
    /// `invalid_value` for a field out of range.
    pub fn to_model(&self) -> Result<Effects, Error> {
        let mut list = EffectList::default();
        if let Some(g) = &self.glow {
            list.glow = Some(Box::new(Glow {
                rad: Some(size(g.radius, "A glow's radius")?),
                color: Some(Box::new(g.color.to_model()?)),
                ..Glow::default()
            }));
        }
        if let Some(s) = &self.shadow {
            list.outer_shadow = Some(Box::new(OuterShadow {
                blur_rad: Some(size(s.blur, "A shadow's blur")?),
                dist: Some(size(s.distance, "A shadow's distance")?),
                dir: Some((finite(s.angle, "angle")?.rem_euclid(360.0) * 60_000.0).round() as i64),
                algn: Some("tl".into()),
                rot_with_shape: Some(false),
                color: Some(Box::new(s.color.to_model()?)),
                ..OuterShadow::default()
            }));
        }
        if let Some(r) = &self.reflection {
            let transparency = in_range(r.transparency, 0.0, 1.0, "A reflection's transparency")?;
            let size = in_range(r.size, 0.0, 1.0, "A reflection's size")?;
            list.reflection = Some(Box::new(Reflection {
                blur_rad: Some(self::size(r.blur, "A reflection's blur")?),
                st_a: Some(((1.0 - transparency) * 100_000.0).round() as i64),
                st_pos: Some(0),
                end_a: Some(0),
                end_pos: Some((size * 100_000.0).round() as i64),
                dist: Some(self::size(r.distance, "A reflection's distance")?),
                dir: Some(5_400_000),
                sy: Some(-100_000),
                algn: Some("bl".into()),
                rot_with_shape: Some(false),
                ..Reflection::default()
            }));
        }
        if let Some(s) = &self.soft_edges {
            list.soft_edge = Some(Box::new(SoftEdge {
                rad: Some(size(s.radius, "A soft edge's radius")?),
                ..SoftEdge::default()
            }));
        }
        Ok(Effects::List(list))
    }

    pub fn from_model(e: &Effects) -> EffectsSpec {
        let Effects::List(l) = e else {
            return EffectsSpec::default();
        };
        EffectsSpec {
            shadow: l.outer_shadow.as_deref().and_then(|s| {
                Some(ShadowSpec {
                    color: ColorSpec::from_model(s.color.as_deref()?),
                    blur: to_px(s.blur_rad.unwrap_or(0)),
                    distance: to_px(s.dist.unwrap_or(0)),
                    angle: round2(s.dir.unwrap_or(0) as f64 / 60_000.0),
                })
            }),
            glow: l.glow.as_deref().and_then(|g| {
                Some(GlowSpec {
                    color: ColorSpec::from_model(g.color.as_deref()?),
                    radius: to_px(g.rad.unwrap_or(0)),
                })
            }),
            soft_edges: l.soft_edge.as_deref().map(|s| SoftEdgesSpec {
                radius: to_px(s.rad.unwrap_or(0)),
            }),
            reflection: l.reflection.as_deref().map(|r| ReflectionSpec {
                transparency: round2(1.0 - r.st_a.unwrap_or(100_000) as f64 / 100_000.0),
                size: round2(r.end_pos.unwrap_or(100_000) as f64 / 100_000.0),
                blur: to_px(r.blur_rad.unwrap_or(0)),
                distance: to_px(r.dist.unwrap_or(0)),
            }),
        }
    }
}

/// Character properties to set (SLIDES-TEXT-002); `null` clears one.
#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Slides"))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RunSet {
    #[serde(
        default,
        deserialize_with = "nullable",
        skip_serializing_if = "Option::is_none"
    )]
    pub font: Set<String>,
    #[serde(
        default,
        deserialize_with = "nullable",
        skip_serializing_if = "Option::is_none"
    )]
    pub east_asian_font: Set<String>,
    #[serde(
        default,
        deserialize_with = "nullable",
        skip_serializing_if = "Option::is_none"
    )]
    pub complex_font: Set<String>,
    #[serde(
        default,
        deserialize_with = "nullable",
        skip_serializing_if = "Option::is_none"
    )]
    pub symbol_font: Set<String>,
    #[serde(
        default,
        deserialize_with = "nullable",
        skip_serializing_if = "Option::is_none"
    )]
    pub kern: Set<f64>,
    #[serde(
        default,
        deserialize_with = "nullable",
        skip_serializing_if = "Option::is_none"
    )]
    pub size: Set<f64>,
    #[serde(
        default,
        deserialize_with = "nullable",
        skip_serializing_if = "Option::is_none"
    )]
    pub bold: Set<bool>,
    #[serde(
        default,
        deserialize_with = "nullable",
        skip_serializing_if = "Option::is_none"
    )]
    pub italic: Set<bool>,
    #[serde(
        default,
        deserialize_with = "nullable",
        skip_serializing_if = "Option::is_none"
    )]
    pub underline: Set<String>,
    #[serde(
        default,
        deserialize_with = "nullable",
        skip_serializing_if = "Option::is_none"
    )]
    pub strike: Set<String>,
    #[serde(
        default,
        deserialize_with = "nullable",
        skip_serializing_if = "Option::is_none"
    )]
    pub baseline: Set<f64>,
    #[serde(
        default,
        deserialize_with = "nullable",
        skip_serializing_if = "Option::is_none"
    )]
    pub caps: Set<String>,
    #[serde(
        default,
        deserialize_with = "nullable",
        skip_serializing_if = "Option::is_none"
    )]
    pub spacing: Set<f64>,
    #[serde(
        default,
        deserialize_with = "nullable",
        skip_serializing_if = "Option::is_none"
    )]
    pub color: Set<ColorSpec>,
    #[serde(
        default,
        deserialize_with = "nullable",
        skip_serializing_if = "Option::is_none"
    )]
    pub highlight: Set<ColorSpec>,
    #[serde(
        default,
        deserialize_with = "nullable",
        skip_serializing_if = "Option::is_none"
    )]
    pub language: Set<String>,
    /// Don't check spelling (Set Proofing Language).
    #[serde(
        default,
        deserialize_with = "nullable",
        skip_serializing_if = "Option::is_none"
    )]
    pub no_proof: Set<bool>,
}

const UNDERLINES: [&str; 18] = [
    "none",
    "sng",
    "dbl",
    "heavy",
    "dotted",
    "dottedHeavy",
    "dash",
    "dashHeavy",
    "dashLong",
    "dashLongHeavy",
    "dotDash",
    "dotDashHeavy",
    "dotDotDash",
    "dotDotDashHeavy",
    "wavy",
    "wavyHeavy",
    "wavyDbl",
    "words",
];
const STRIKES: [(&str, &str); 3] = [
    ("none", "noStrike"),
    ("single", "sngStrike"),
    ("double", "dblStrike"),
];
const CAPS_TEXT: [(&str, &str); 3] = [("none", "none"), ("small", "small"), ("all", "all")];

impl RunSet {
    /// Sets its fields on run properties.
    ///
    /// # Errors
    ///
    /// `invalid_value` for a value out of range.
    pub fn apply(&self, r: &mut RunProps) -> Result<(), Error> {
        let font = |v: &Option<String>| {
            v.as_ref().map(|f| {
                Box::new(TextFont {
                    typeface: Some(f.clone()),
                    ..TextFont::default()
                })
            })
        };
        if let Some(v) = &self.font {
            r.latin = font(v);
        }
        if let Some(v) = &self.east_asian_font {
            r.ea = font(v);
        }
        if let Some(v) = &self.complex_font {
            r.cs = font(v);
        }
        if let Some(v) = &self.symbol_font {
            r.sym = font(v);
        }
        if let Some(v) = self.kern {
            r.kern = v
                .map(|s| in_range(s, 0.0, 4000.0, "kern").map(|s| (s * 100.0).round() as i64))
                .transpose()?;
        }
        if let Some(v) = self.size {
            r.sz = v
                .map(|s| {
                    in_range(s, 1.0, 4000.0, "A font size").map(|s| (s * 100.0).round() as i64)
                })
                .transpose()?;
        }
        if let Some(v) = self.bold {
            r.b = v;
        }
        if let Some(v) = self.italic {
            r.i = v;
        }
        if let Some(v) = &self.underline {
            if let Some(u) = v
                && !UNDERLINES.contains(&u.as_str())
            {
                return Err(Error::invalid(format!("{u:?} is not an underline")));
            }
            r.u.clone_from(v);
        }
        if let Some(v) = &self.strike {
            r.strike = v
                .as_deref()
                .map(|s| pick(&STRIKES, s, "strike"))
                .transpose()?
                .map(Into::into);
        }
        if let Some(v) = self.baseline {
            r.baseline = v
                .map(|b| in_range(b, -1.0, 1.0, "A baseline").map(fraction))
                .transpose()?;
        }
        if let Some(v) = &self.caps {
            r.cap = v
                .as_deref()
                .map(|s| pick(&CAPS_TEXT, s, "caps"))
                .transpose()?
                .map(Into::into);
        }
        if let Some(v) = self.spacing {
            r.spc = v
                .map(|s| {
                    in_range(s, -4000.0, 4000.0, "Spacing").map(|s| (s * 100.0).round() as i64)
                })
                .transpose()?;
        }
        if let Some(v) = &self.color {
            r.fill = v
                .as_ref()
                .map(|c| holder(c).map(|h| Box::new(Fill::Solid(h))))
                .transpose()?;
        }
        if let Some(v) = &self.highlight {
            r.highlight = v.as_ref().map(holder).transpose()?.map(Box::new);
        }
        if let Some(v) = &self.language {
            r.lang.clone_from(v);
        }
        if let Some(v) = self.no_proof {
            r.no_proof = v.filter(|on| *on);
        }
        Ok(())
    }
}

/// Paragraph properties to set (SLIDES-TEXT-003); `null` clears one.
#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Slides"))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ParaSet {
    #[serde(
        default,
        deserialize_with = "nullable",
        skip_serializing_if = "Option::is_none"
    )]
    pub level: Set<u8>,
    #[serde(
        default,
        deserialize_with = "nullable",
        skip_serializing_if = "Option::is_none"
    )]
    pub align: Set<String>,
    #[serde(
        default,
        deserialize_with = "nullable",
        skip_serializing_if = "Option::is_none"
    )]
    pub margin_left: Set<f64>,
    #[serde(
        default,
        deserialize_with = "nullable",
        skip_serializing_if = "Option::is_none"
    )]
    pub indent: Set<f64>,
    #[serde(
        default,
        deserialize_with = "nullable",
        skip_serializing_if = "Option::is_none"
    )]
    pub line_spacing: Set<SpacingSpec>,
    #[serde(
        default,
        deserialize_with = "nullable",
        skip_serializing_if = "Option::is_none"
    )]
    pub space_before: Set<SpacingSpec>,
    #[serde(
        default,
        deserialize_with = "nullable",
        skip_serializing_if = "Option::is_none"
    )]
    pub space_after: Set<SpacingSpec>,
    #[serde(
        default,
        deserialize_with = "nullable",
        skip_serializing_if = "Option::is_none"
    )]
    pub bullet: Set<BulletSpec>,
    /// Right to left (Right To Left / Left To Right).
    #[serde(
        default,
        deserialize_with = "nullable",
        skip_serializing_if = "Option::is_none"
    )]
    pub rtl: Set<bool>,
    /// Left tab stops in px from the text's left, as the ruler sets them; `[]` clears them.
    #[serde(
        default,
        deserialize_with = "nullable",
        skip_serializing_if = "Option::is_none"
    )]
    pub tabs: Set<Vec<f64>>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Slides"))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SpacingSpec {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub percent: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub points: Option<f64>,
}

/// A bullet (SLIDES-TEXT-004).
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Slides"))]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
pub enum BulletSpec {
    None,
    Char {
        char: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        font: Option<String>,
    },
    Number {
        scheme: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        start_at: Option<i32>,
    },
}

impl BulletSpec {
    fn from_json_str(raw: &str) -> Result<Self, serde_json::Error> {
        let obj = usual_base::de::scan_object(raw)?;
        let kind = obj
            .kind()
            .ok_or_else(|| usual_base::de::missing_field("type"))?;
        match kind.as_str() {
            "none" => usual_base::de_map!(obj, Self, deny("type"), {}, Self::None),
            "char" => usual_base::de_map!(
                obj,
                Self,
                deny("type"),
                { req "char" => char: String, opt "font" => font: String },
                Self::Char { char, font }
            ),
            "number" => usual_base::de_map!(
                obj,
                Self,
                deny("type"),
                { req "scheme" => scheme: String, opt "startAt" => start_at: i32 },
                Self::Number { scheme, start_at }
            ),
            other => Err(serde::de::Error::unknown_variant(
                other,
                &["none", "char", "number"],
            )),
        }
    }
}

impl<'de> Deserialize<'de> for BulletSpec {
    fn deserialize<D: serde::Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        usual_base::de::from_raw(d, Self::from_json_str)
    }
}

/// `DrawingML`'s 41 numbering schemes.
pub const NUMBERINGS: [&str; 41] = [
    "alphaLcParenBoth",
    "alphaUcParenBoth",
    "alphaLcParenR",
    "alphaUcParenR",
    "alphaLcPeriod",
    "alphaUcPeriod",
    "arabicParenBoth",
    "arabicParenR",
    "arabicPeriod",
    "arabicPlain",
    "romanLcParenBoth",
    "romanUcParenBoth",
    "romanLcParenR",
    "romanUcParenR",
    "romanLcPeriod",
    "romanUcPeriod",
    "circleNumDbPlain",
    "circleNumWdBlackPlain",
    "circleNumWdWhitePlain",
    "arabicDbPeriod",
    "arabicDbPlain",
    "ea1ChsPeriod",
    "ea1ChsPlain",
    "ea1ChtPeriod",
    "ea1ChtPlain",
    "ea1JpnChsDbPeriod",
    "ea1JpnKorPlain",
    "ea1JpnKorPeriod",
    "arabic1Minus",
    "arabic2Minus",
    "hebrew2Minus",
    "thaiAlphaPeriod",
    "thaiAlphaParenR",
    "thaiAlphaParenBoth",
    "thaiNumPeriod",
    "thaiNumParenR",
    "thaiNumParenBoth",
    "hindiAlphaPeriod",
    "hindiNumPeriod",
    "hindiNumParenR",
    "hindiAlpha1Period",
];

const ALIGNS: [(&str, &str); 7] = [
    ("left", "l"),
    ("center", "ctr"),
    ("right", "r"),
    ("justify", "just"),
    ("justifyLow", "justLow"),
    ("distributed", "dist"),
    ("thaiDistributed", "thaiDist"),
];

fn spacing(s: &SpacingSpec) -> Result<Spacing, Error> {
    let kind = match (s.percent, s.points) {
        (Some(p), None) => SpacingKind::Percent(SpacingValue {
            val: Some(fraction(in_range(p, 0.0, 13.2, "A spacing's percent")?)),
            ..SpacingValue::default()
        }),
        (None, Some(p)) => SpacingKind::Points(SpacingValue {
            val: Some((in_range(p, 0.0, 1584.0, "A spacing's points")? * 100.0).round() as i64),
            ..SpacingValue::default()
        }),
        _ => return Err(Error::invalid("A spacing is { percent } or { points }")),
    };
    Ok(Spacing {
        value: Some(Box::new(kind)),
        ..Spacing::default()
    })
}

impl ParaSet {
    /// Sets its fields on paragraph properties.
    ///
    /// # Errors
    ///
    /// `invalid_value` for a value out of range.
    pub fn apply(&self, p: &mut ParaProps) -> Result<(), Error> {
        if let Some(v) = self.level {
            p.lvl = v
                .map(|l| {
                    if (1..=9).contains(&l) {
                        Ok(i32::from(l) - 1)
                    } else {
                        Err(Error::invalid("A level is 1 to 9"))
                    }
                })
                .transpose()?;
        }
        if let Some(v) = &self.align {
            p.algn = v
                .as_deref()
                .map(|a| pick(&ALIGNS, a, "alignment"))
                .transpose()?
                .map(Into::into);
        }
        if let Some(v) = self.margin_left {
            p.mar_l = v.map(|m| size(m, "A left margin")).transpose()?;
        }
        if let Some(v) = self.indent {
            p.indent = v.map(|m| px(m, "An indent")).transpose()?;
        }
        if let Some(v) = &self.line_spacing {
            p.ln_spc = v.as_ref().map(spacing).transpose()?.map(Box::new);
        }
        if let Some(v) = &self.space_before {
            p.spc_bef = v.as_ref().map(spacing).transpose()?.map(Box::new);
        }
        if let Some(v) = &self.space_after {
            p.spc_aft = v.as_ref().map(spacing).transpose()?.map(Box::new);
        }
        if let Some(v) = self.rtl {
            p.rtl = v;
        }
        if let Some(v) = &self.tabs {
            p.tab_lst = match v {
                Some(tabs) if !tabs.is_empty() => {
                    let mut stops = Vec::with_capacity(tabs.len());
                    for &pos in tabs {
                        stops.push(TabStop {
                            pos: Some(size(pos, "A tab stop")?),
                            algn: Some("l".into()),
                            ..TabStop::default()
                        });
                    }
                    stops.sort_by_key(|s| s.pos);
                    Some(Box::new(TabStops {
                        tabs: stops,
                        ..TabStops::default()
                    }))
                }
                _ => None,
            };
        }
        if let Some(v) = &self.bullet {
            p.bullet = None;
            p.bu_font = None;
            if let Some(b) = v {
                p.bullet = Some(Box::new(match b {
                    BulletSpec::None => Bullet::None(Empty::default()),
                    BulletSpec::Char { char, font } => {
                        if char.chars().count() != 1 {
                            return Err(Error::invalid("A bullet is one character"));
                        }
                        if let Some(f) = font {
                            p.bu_font = Some(Box::new(BulletFont::Font(TextFont {
                                typeface: Some(f.clone()),
                                ..TextFont::default()
                            })));
                        }
                        Bullet::Char(BulletChar {
                            char: Some(char.clone()),
                            ..BulletChar::default()
                        })
                    }
                    BulletSpec::Number { scheme, start_at } => {
                        if !NUMBERINGS.contains(&scheme.as_str()) {
                            return Err(Error::invalid(format!(
                                "{scheme:?} is not a numbering scheme"
                            )));
                        }
                        if let Some(n) = start_at
                            && !(1..=32_767).contains(n)
                        {
                            return Err(Error::invalid("startAt is 1 to 32,767"));
                        }
                        Bullet::Number(AutoNumber {
                            kind: Some(scheme.clone()),
                            start_at: *start_at,
                            ..AutoNumber::default()
                        })
                    }
                }));
            }
        }
        Ok(())
    }
}

/// A run's own properties as reads give them.
pub fn run_view(r: &RunProps) -> serde_json::Map<String, serde_json::Value> {
    let mut m = serde_json::Map::new();
    let mut put = |k: &str, v: serde_json::Value| {
        m.insert(k.into(), v);
    };
    if let Some(f) = r.latin.as_deref().and_then(|f| f.typeface.clone()) {
        put("font", f.into());
    }
    if let Some(s) = r.sz {
        put("size", serde_json::json!(s as f64 / 100.0));
    }
    if let Some(b) = r.b {
        put("bold", b.into());
    }
    if let Some(i) = r.i {
        put("italic", i.into());
    }
    if let Some(u) = &r.u {
        put("underline", u.clone().into());
    }
    if let Some(s) = r.strike.as_deref().and_then(|s| unpick(&STRIKES, s)) {
        put("strike", s.into());
    }
    if let Some(b) = r.baseline {
        put("baseline", serde_json::json!(b as f64 / 100_000.0));
    }
    if let Some(Fill::Solid(h)) = r.fill.as_deref()
        && let Some(c) = h.color.as_deref()
    {
        put(
            "color",
            serde_json::to_value(ColorSpec::from_model(c)).unwrap_or_default(),
        );
    }
    if let Some(l) = &r.lang {
        put("language", l.clone().into());
    }
    if r.no_proof == Some(true) {
        put("noProof", true.into());
    }
    m
}

/// A paragraph's own properties as reads give them.
pub fn para_view(p: &ParaProps) -> serde_json::Map<String, serde_json::Value> {
    let mut m = serde_json::Map::new();
    if let Some(l) = p.lvl {
        m.insert("level".into(), (l + 1).into());
    }
    if let Some(a) = p.algn.as_deref().and_then(|a| unpick(&ALIGNS, a)) {
        m.insert("align".into(), a.into());
    }
    if let Some(v) = p.mar_l {
        m.insert("marginLeft".into(), serde_json::json!(to_px(v)));
    }
    if let Some(v) = p.indent {
        m.insert("indent".into(), serde_json::json!(to_px(v)));
    }
    m
}

/// A reference into the theme's style matrix (SLIDES-SHAPE-010): 0 for none, 1 to 3.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Slides"))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct StyleRefSpec {
    pub index: u32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub color: Option<ColorSpec>,
}

/// The theme font a style gives text: `major`, `minor` or `none`, with its colour.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Slides"))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct FontRefSpec {
    pub index: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub color: Option<ColorSpec>,
}

/// An object's style: `DrawingML`'s `p:style` (SLIDES-SHAPE-010).
#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Slides"))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct StyleSpec {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub line: Option<StyleRefSpec>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub fill: Option<StyleRefSpec>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub effect: Option<StyleRefSpec>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub font: Option<FontRefSpec>,
}

impl StyleRefSpec {
    fn to_model(&self) -> Result<usual_drawingml::props::StyleRef, Error> {
        if self.index > 3 {
            return Err(Error::invalid(format!(
                "A style index is 0 to 3, not {}",
                self.index
            )));
        }
        Ok(usual_drawingml::props::StyleRef {
            idx: Some(self.index),
            color: self
                .color
                .as_ref()
                .map(ColorSpec::to_model)
                .transpose()?
                .map(Box::new),
            ..Default::default()
        })
    }
}

impl StyleSpec {
    /// # Errors
    ///
    /// `invalid_value` for an index out of range or a colour out of shape.
    pub fn to_model(&self) -> Result<usual_drawingml::props::ShapeStyle, Error> {
        let font = match &self.font {
            None => None,
            Some(f) => {
                if !["major", "minor", "none"].contains(&f.index.as_str()) {
                    return Err(Error::invalid(format!(
                        "A style's font is major, minor or none, not {:?}",
                        f.index
                    )));
                }
                Some(Box::new(usual_drawingml::props::FontRef {
                    idx: Some(f.index.clone()),
                    color: f
                        .color
                        .as_ref()
                        .map(ColorSpec::to_model)
                        .transpose()?
                        .map(Box::new),
                    ..Default::default()
                }))
            }
        };
        let r = |s: &Option<StyleRefSpec>| -> Result<_, Error> {
            Ok(match s {
                Some(s) => Some(Box::new(s.to_model()?)),
                None => Some(Box::new(
                    StyleRefSpec {
                        index: 0,
                        color: None,
                    }
                    .to_model()?,
                )),
            })
        };
        Ok(usual_drawingml::props::ShapeStyle {
            ln_ref: r(&self.line)?,
            fill_ref: r(&self.fill)?,
            effect_ref: r(&self.effect)?,
            font_ref: font.or_else(|| {
                Some(Box::new(usual_drawingml::props::FontRef {
                    idx: Some("minor".into()),
                    ..Default::default()
                }))
            }),
            ..Default::default()
        })
    }
}
