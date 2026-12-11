//! The display list (SLIDES-RENDER-001): a slide laid out into paths, pictures and positioned
//! text, back to front, for one painter to draw.

#![allow(
    clippy::many_single_char_names,
    clippy::too_many_lines,
    clippy::format_push_string,
    clippy::unnecessary_wraps,
    clippy::similar_names,
    clippy::large_enum_variant,
    clippy::float_cmp
)]
#![allow(clippy::cast_precision_loss)]

pub mod notes;
pub mod text;

use crate::Error;
use crate::api::to_px;
use crate::model::{Deck, Owner, Rels, rel_target};
use crate::pml::ShapeChoice;
use crate::resolve::{ResolvedShape, ResolvedText, Scope};
use serde::Serialize;
use text::{Cache, Font, Frame, Measurer, Numbering, Para, Piece, Spacing};
use usual_drawingml::color::Color;
use usual_drawingml::geometry::{Geometry, Segment};
use usual_drawingml::props::{
    Dash, Effects, Fill, FillMode, Line, LineEnd, LineJoin, Shade, Transform,
};
use usual_drawingml::text::{BulletColor, BulletFont, RunProps};

/// A 2D affine transform, `[a, b, c, d, e, f]` as a canvas's `setTransform` takes it: from an
/// item's own px to the slide's.
pub type Matrix = [f64; 6];

const IDENTITY: Matrix = [1.0, 0.0, 0.0, 1.0, 0.0, 0.0];

fn mul(m: Matrix, n: Matrix) -> Matrix {
    [
        m[0] * n[0] + m[2] * n[1],
        m[1] * n[0] + m[3] * n[1],
        m[0] * n[2] + m[2] * n[3],
        m[1] * n[2] + m[3] * n[3],
        m[0] * n[4] + m[2] * n[5] + m[4],
        m[1] * n[4] + m[3] * n[5] + m[5],
    ]
}

fn translate(x: f64, y: f64) -> Matrix {
    [1.0, 0.0, 0.0, 1.0, x, y]
}

fn rotate(deg: f64) -> Matrix {
    let (s, c) = deg.to_radians().sin_cos();
    [c, s, -s, c, 0.0, 0.0]
}

fn scale(x: f64, y: f64) -> Matrix {
    [x, 0.0, 0.0, y, 0.0, 0.0]
}

fn round(v: f64) -> f64 {
    (v * 100.0).round() / 100.0
}

/// What the display list is drawn for.
#[derive(Debug, Clone, Default)]
pub struct DisplayOptions {
    /// Draw empty placeholders' prompts, for the editor.
    pub prompts: bool,
    /// The time for date fields, in ms since 1970; without it they show their stored text.
    pub now: Option<i64>,
    /// The object whose text is being edited: drawn without its prompt, with a text item even
    /// when empty, for the caret.
    pub editing: Option<String>,
}

/// A colour or other fill, worked out.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Slides"))]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Paint {
    /// `#rrggbbaa`.
    Solid { color: String },
    /// `angle` in degrees, clockwise from left to right.
    Linear {
        angle: f64,
        scaled: bool,
        stops: Vec<Stop>,
    },
    /// `circle`, `rect` or `shape`, out from `focus` (left, top, right, bottom fractions).
    Path {
        path: String,
        focus: [f64; 4],
        stops: Vec<Stop>,
    },
    Pattern {
        pattern: String,
        foreground: String,
        background: String,
    },
    /// A picture asset, stretched to `stretch` (left, top, right, bottom insets as fractions) or
    /// tiled.
    Image {
        asset: Option<String>,
        crop: [f64; 4],
        #[serde(skip_serializing_if = "Option::is_none")]
        stretch: Option<[f64; 4]>,
        tile: bool,
        /// A tiled picture's tiles: their scale, offset in px, flip and where they start.
        #[serde(skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "tsify", tsify(optional))]
        tiling: Option<Tiling>,
    },
}

/// `a:tile`: the picture at `sx`, `sy` of its size, moved by `tx`, `ty` px from the `align`
/// point of the box (`tl`, `ctr`, ...), every other tile mirrored by `flip` (`none`, `x`, `y`,
/// `xy`).
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Slides"))]
pub struct Tiling {
    pub sx: f64,
    pub sy: f64,
    pub tx: f64,
    pub ty: f64,
    pub flip: String,
    pub align: String,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Slides"))]
pub struct Stop {
    pub at: f64,
    pub color: String,
}

/// A line's end.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Slides"))]
pub struct End {
    /// `triangle`, `stealth`, `diamond`, `oval` or `arrow`.
    pub kind: String,
    /// `sm`, `med` or `lg`.
    pub width: String,
    pub length: String,
}

/// A line, worked out.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Slides"))]
#[serde(rename_all = "camelCase")]
pub struct Stroke {
    pub paint: Paint,
    /// In px.
    pub width: f64,
    /// Dash and gap lengths in px; empty for solid.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub dash: Vec<f64>,
    /// `butt`, `round` or `square`.
    pub cap: String,
    /// `round`, `bevel` or `miter`.
    pub join: String,
    /// `sng`, `dbl`, `thickThin`, `thinThick` or `tri`.
    pub compound: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub head: Option<End>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tail: Option<End>,
}

/// A shadow, worked out: lengths in px, the direction in degrees.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Slides"))]
pub struct Shadow {
    pub color: String,
    pub blur: f64,
    pub distance: f64,
    pub direction: f64,
    /// An outer shadow's own shape: the object scaled and skewed about a point of its box
    /// (a perspective shadow), when it has one.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub shape: Option<ShadowShape>,
}

/// A shadow scaled by `sx`, `sy` and skewed by `kx`, `ky` degrees about `align` of the box
/// (`tl`, `t`, `tr`, `l`, `ctr`, `r`, `bl`, `b`, `br`).
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Slides"))]
pub struct ShadowShape {
    pub sx: f64,
    pub sy: f64,
    pub kx: f64,
    pub ky: f64,
    pub align: String,
}

/// A 3D extrusion drawn flat: its depth in px, towards the lower right as the camera turns
/// it, and its colour (`None`: the object's own fill, darkened).
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Slides"))]
pub struct Extrusion {
    pub depth: f64,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub color: Option<String>,
    /// The turn's direction in degrees, clockwise from the right: where the sides show.
    pub direction: f64,
}

/// A reflection, worked out: its opacity at the top and the part of the object it shows (0 to
/// 1), then its blur and its gap under the object in px.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Slides"))]
pub struct ReflectionView {
    pub opacity: f64,
    pub size: f64,
    pub blur: f64,
    pub distance: f64,
}

/// Effects, worked out.
#[derive(Debug, Clone, PartialEq, Serialize, Default)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Slides"))]
#[serde(rename_all = "camelCase")]
pub struct EffectsView {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub shadow: Option<Shadow>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub inner_shadow: Option<Shadow>,
    /// Its colour and radius in px.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub glow: Option<(String, f64)>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub soft_edge: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reflection: Option<ReflectionView>,
    /// A top bevel's width in px, drawn as light on its upper left and shade on its lower right.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub bevel: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub extrusion: Option<Extrusion>,
    /// Effects the painter cannot draw (a preset shadow, a blur, an effect graph).
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub approximated: bool,
}

/// A run of glyphs on a line, in the text item's own px.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Slides"))]
#[serde(rename_all = "camelCase")]
pub struct GlyphRun {
    pub text: String,
    /// Its UTF-16 offsets into the body's plain text (0, 0 for a bullet).
    pub from: usize,
    pub to: usize,
    pub x: f64,
    pub width: f64,
    pub font: Font,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub fill: Option<Paint>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub outline: Option<Stroke>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub underline: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub strike: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub highlight: Option<String>,
    /// The underline's own colour (`a:uFill`), else the text's.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub underline_color: Option<String>,
    /// The run's shadow, glow and the like (SLIDES-RENDER-003).
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub effects: Option<EffectsView>,
    /// Up from the baseline, in px (superscript and subscript).
    #[serde(skip_serializing_if = "is_zero")]
    pub shift: f64,
    /// A picture bullet's asset (`a:buBlip`), empty when its file is not in the deck: drawn at
    /// `x`, a square `font.size` × 0.55 on a side, standing on the baseline.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub picture: Option<String>,
}

#[allow(clippy::trivially_copy_pass_by_ref)]
fn is_zero(v: &f64) -> bool {
    *v == 0.0
}

/// A line of text.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Slides"))]
pub struct TextLine {
    /// Its text's UTF-16 offsets in the body's plain text, from its first unit to after its
    /// last, a line break that ends it left out (equal on an empty line), for carets.
    pub from: usize,
    pub to: usize,
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
    pub baseline: f64,
    pub runs: Vec<GlyphRun>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub bullet: Option<GlyphRun>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Slides"))]
#[serde(rename_all = "camelCase")]
pub struct PathItem {
    pub id: String,
    pub transform: Matrix,
    /// SVG path data in the item's own px.
    pub d: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub fill: Option<Paint>,
    /// `lighten`, `lightenLess`, `darken` or `darkenLess`: the fill made lighter or darker.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub fill_mode: Option<String>,
    /// The fill laid over the whole slide, `[width, height]` in px, not over the path's box: a
    /// shape filled with the slide's background (`useBgFill`), which shows through it.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub fill_slide: Option<[f64; 2]>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub line: Option<Stroke>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub effects: Option<EffectsView>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Slides"))]
#[serde(rename_all = "camelCase")]
pub struct ImageItem {
    pub id: String,
    pub transform: Matrix,
    pub width: f64,
    pub height: f64,
    /// `None` when the file's picture is not in the deck.
    pub asset: Option<String>,
    /// Left, top, right and bottom, as fractions cut off (negative adds space).
    pub crop: [f64; 4],
    /// The outline it is clipped to, when its geometry is not a rectangle.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub clip: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub effects: Option<EffectsView>,
    /// Its opacity, 0 to 1, when the picture is made transparent (SLIDES-SHAPE-011).
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub alpha: Option<f64>,
    /// Picture Corrections, when it has some.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub corrections: Option<Corrections>,
    /// Its outline's width in px, when it has one: its shadow and glow take it in.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub outline: Option<f64>,
}

/// A picture's 3D camera turn drawn flat: the plane turned by `lat` and `lon` and seen square
/// on (no perspective), then turned by `rev`, about its centre.
fn camera_turn(
    props: Option<&usual_drawingml::props::ShapeProps>,
    w: f64,
    h: f64,
) -> Option<Matrix> {
    let rot = props?
        .scene3d
        .as_deref()?
        .camera
        .as_deref()?
        .rot
        .as_deref()?;
    let deg = |v: Option<i64>| (v.unwrap_or(0) as f64 / 60_000.0).to_radians();
    let (lat, lon, rev) = (deg(rot.lat), deg(rot.lon), -deg(rot.rev));
    if lat == 0.0 && lon == 0.0 && rev == 0.0 {
        return None;
    }
    let (s, c) = rev.sin_cos();
    let a = [
        c * lon.cos() - s * lon.sin() * lat.sin(),
        s * lon.cos() + c * lon.sin() * lat.sin(),
        -s * lat.cos(),
        c * lat.cos(),
        0.0,
        0.0,
    ];
    Some(mul(
        translate(w / 2.0, h / 2.0),
        mul(a, translate(-w / 2.0, -h / 2.0)),
    ))
}

fn bevel(props: Option<&usual_drawingml::props::ShapeProps>) -> Option<f64> {
    let b = props?.sp3d.as_deref()?.bevel_t.as_deref()?;
    Some(round(to_px(b.w.unwrap_or(76_200))))
}

/// A picture's brightness and contrast (-1 to 1) and saturation (0 to 4, 1 for none).
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Slides"))]
#[serde(rename_all = "camelCase")]
pub struct Corrections {
    pub brightness: f64,
    pub contrast: f64,
    pub saturation: f64,
    /// `a:grayscl`.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub grayscale: bool,
    /// `a:biLevel`: black below this luminance (0 to 1), white above.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub bi_level: Option<f64>,
    /// `a:duotone`: the luminance mapped from the first colour (dark) to the second (light).
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub duotone: Option<[String; 2]>,
    /// `a:clrChange`: pixels of the first colour made the second (`#rrggbbaa`, its alpha 0 for
    /// transparent).
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub color_change: Option<[String; 2]>,
}

fn corrections(
    scope: &Scope<'_>,
    blip: Option<&usual_drawingml::props::Blip>,
) -> Option<Corrections> {
    use usual_drawingml::props::BlipEffect;
    let blip = blip?;
    let mut c = Corrections {
        brightness: 0.0,
        contrast: 0.0,
        saturation: 1.0,
        grayscale: false,
        bi_level: None,
        duotone: None,
        color_change: None,
    };
    for e in &blip.effects {
        match e {
            BlipEffect::Luminance(l) => {
                c.brightness = fraction(l.bright).clamp(-1.0, 1.0);
                c.contrast = fraction(l.contrast).clamp(-1.0, 1.0);
            }
            BlipEffect::Hsl(h) => c.saturation = (1.0 + fraction(h.sat)).clamp(0.0, 2.0),
            BlipEffect::Grayscale(_) => c.grayscale = true,
            BlipEffect::BiLevel(t) => {
                c.bi_level = Some(t.thresh.map_or(0.5, |v| fraction(Some(v))));
            }
            BlipEffect::Duotone(d) => {
                let colors: Vec<String> = d
                    .colors
                    .iter()
                    .filter_map(|k| color(scope, Some(k)))
                    .collect();
                if let [a, b] = colors.as_slice() {
                    c.duotone = Some([a.clone(), b.clone()]);
                }
            }
            BlipEffect::ColorChange(k) => {
                let pick = |h: Option<&usual_drawingml::color::ColorHolder>| {
                    color(scope, h.and_then(|h| h.color.as_deref()))
                };
                if let (Some(from), Some(to)) = (pick(k.from.as_deref()), pick(k.to.as_deref())) {
                    c.color_change = Some([from, to]);
                }
            }
            _ => {}
        }
    }
    // Office's saturation, unless the picture is the one Office made with it done.
    if let Some((s, true)) = crate::edit::pictures::office_saturation(blip) {
        c.saturation = s.clamp(0.0, 4.0);
    }
    #[allow(clippy::float_cmp)]
    let changed = c.brightness != 0.0
        || c.contrast != 0.0
        || c.saturation != 1.0
        || c.grayscale
        || c.bi_level.is_some()
        || c.duotone.is_some()
        || c.color_change.is_some();
    changed.then_some(c)
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Slides"))]
#[serde(rename_all = "camelCase")]
pub struct TextItem {
    /// The object's id, or a cell's `<table>:<row>:<col>`.
    pub id: String,
    pub transform: Matrix,
    pub lines: Vec<TextLine>,
    /// Taller than its box, with `AutoFit` off.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub overflow: bool,
    /// An empty placeholder's prompt, drawn only with `prompts`.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub prompt: bool,
    /// Its body's text warp, when it has one with paths (SLIDES-TEXT-013).
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub warp: Option<WarpView>,
}

/// A text warp's paths, in the text item's space, each a polyline. An even number of paths
/// are bands, each two a band's top and bottom, the lines' glyphs stretched between them; an
/// odd number are each one band, the lines following it at their own size, the middle of their
/// em box on it. Lines go to the bands in order.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Slides"))]
pub struct WarpView {
    pub paths: Vec<Vec<[f64; 2]>>,
    /// The box the warp is worked out in.
    pub width: f64,
}

/// A body's warp worked out in its object's box: nothing for `textNoShape`, vertical text or a
/// warp the engine does not know.
fn warp_view(body: &usual_drawingml::text::BodyProps, w: f64, h: f64) -> Option<WarpView> {
    use usual_drawingml::geometry::Segment;
    let warp = body.warp.as_deref()?;
    if body.vert.as_deref().is_some_and(|v| v != "horz") || w <= 0.0 || h <= 0.0 {
        return None;
    }
    let evaluated = warp.definition()?.evaluate(w, h, warp.av_lst.as_deref());
    let mut paths = Vec::new();
    for outline in &evaluated.paths {
        let mut pts: Vec<[f64; 2]> = Vec::new();
        let mut at = [0.0, 0.0];
        let mut start = at;
        for seg in &outline.segments {
            match *seg {
                Segment::MoveTo(x, y) => {
                    at = [x, y];
                    start = at;
                    pts.push(at);
                }
                Segment::LineTo(x, y) => {
                    at = [x, y];
                    pts.push(at);
                }
                Segment::QuadTo(x1, y1, x, y) => {
                    for i in 1..=16 {
                        let t = f64::from(i) / 16.0;
                        let u = 1.0 - t;
                        pts.push([
                            u * u * at[0] + 2.0 * u * t * x1 + t * t * x,
                            u * u * at[1] + 2.0 * u * t * y1 + t * t * y,
                        ]);
                    }
                    at = [x, y];
                }
                Segment::CubicTo(x1, y1, x2, y2, x, y) => {
                    for i in 1..=16 {
                        let t = f64::from(i) / 16.0;
                        let u = 1.0 - t;
                        let (a, b, c, d) = (u * u * u, 3.0 * u * u * t, 3.0 * u * t * t, t * t * t);
                        pts.push([
                            a * at[0] + b * x1 + c * x2 + d * x,
                            a * at[1] + b * y1 + c * y2 + d * y,
                        ]);
                    }
                    at = [x, y];
                }
                Segment::Close => {
                    pts.push(start);
                    at = start;
                }
            }
        }
        pts.dedup();
        if pts.len() > 1 {
            paths.push(pts.into_iter().map(|[x, y]| [round(x), round(y)]).collect());
        }
    }
    (!paths.is_empty()).then_some(WarpView { paths, width: w })
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Slides"))]
pub struct GroupItem {
    pub id: String,
    pub items: Vec<Item>,
    /// A table's cells as laid out, rows grown to their text, for the editor to find them by
    /// (SLIDES-TABLE-006).
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub cells: Option<Vec<CellBox>>,
}

/// A table cell's box in the slide's px: its table's transform, then its place in the table.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Slides"))]
#[serde(rename_all = "camelCase")]
pub struct CellBox {
    /// `<table>:<row>:<column>`.
    pub name: String,
    pub row: usize,
    pub column: usize,
    pub row_span: usize,
    pub column_span: usize,
    pub transform: Matrix,
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

/// An object the engine does not draw itself: a chart (drawn by the sheets chart painter), or
/// a kept object, as its box.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Slides"))]
#[serde(rename_all = "camelCase")]
pub struct FrameItem {
    pub id: String,
    /// `chart`, `smartArt`, `ole`, `ink` or `kept`.
    pub kind: String,
    pub transform: Matrix,
    pub width: f64,
    pub height: f64,
    /// A chart's spec and data, to draw it by (SLIDES-CHART-004).
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub chart: Option<Box<crate::chart::ChartView>>,
    /// A kept object's picture, as the file carries it for readers that cannot draw the
    /// object (an OLE object's or an `mc:Fallback`'s `a:blip`, a 3D model's raster): drawn in
    /// its box, as `PowerPoint` draws it.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub picture: Option<String>,
}

/// One thing to draw. Every item carries its object's id.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Slides"))]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum Item {
    Path(PathItem),
    Image(ImageItem),
    Text(TextItem),
    Group(GroupItem),
    Chart(FrameItem),
    Frame(FrameItem),
}

impl Item {
    pub fn id(&self) -> &str {
        match self {
            Item::Path(p) => &p.id,
            Item::Image(i) => &i.id,
            Item::Text(t) => &t.id,
            Item::Group(g) => &g.id,
            Item::Chart(f) | Item::Frame(f) => &f.id,
        }
    }

    /// It and every item in it, in drawing order.
    pub fn flatten(&self) -> Vec<&Item> {
        let mut out = vec![self];
        if let Item::Group(g) = self {
            out.extend(g.items.iter().flat_map(Item::flatten));
        }
        out
    }
}

/// A slide's drawing (SLIDES-RENDER-001).
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Slides"))]
pub struct DisplayList {
    pub slide: String,
    pub width: f64,
    pub height: f64,
    /// Back to front: the background first (with the slide's id), then the master's and
    /// layout's objects, then the slide's.
    pub items: Vec<Item>,
}

struct Ctx<'a> {
    deck: &'a Deck,
    scope: Scope<'a>,
    cache: Cache<'a>,
    options: &'a DisplayOptions,
    /// The slide being drawn's number, for slide number fields.
    number: Option<i64>,
    /// The slide's background, for shapes filled with it (`useBgFill`), and the slide's size.
    background: Option<(Paint, [f64; 2])>,
}

fn no_measurer() -> Error {
    Error::invalid("no measurer")
}

impl Deck {
    /// A slide laid out to draw (SLIDES-RENDER-001). The measurer is the app's
    /// (SLIDES-RENDER-002).
    ///
    /// # Errors
    ///
    /// `not_found` for a missing slide; `invalid_value` ("no measurer") without a measurer.
    pub fn display_list(
        &self,
        slide: &str,
        options: &DisplayOptions,
        measurer: Option<&dyn Measurer>,
    ) -> Result<DisplayList, Error> {
        let measurer = measurer.ok_or_else(no_measurer)?;
        // A slide, or a layout or master for Slide Master view (SLIDES-EDIT-013).
        let owner = self
            .page(slide)
            .ok_or_else(|| Error::not_found("slide", slide))?;
        let r = self
            .resolved_slide(slide)
            .ok_or_else(|| Error::not_found("slide", slide))?;
        let number =
            self.slides.iter().position(|x| x.id == slide).map(|index| {
                i64::from(self.first_slide_number()) + i64::try_from(index).unwrap_or(0)
            });
        let scope = self.scope(owner);
        let (w, h) = (to_px(self.size.width), to_px(self.size.height));
        let background = r
            .background
            .as_ref()
            .and_then(|b| {
                let scope = scope.with_placeholder(b.placeholder_color.as_ref());
                let owner = self.owner_rels(&b.from).or_else(|| self.owner_rels(slide));
                b.fill.as_ref().and_then(|f| paint(self, &scope, owner, f))
            })
            .unwrap_or(Paint::Solid {
                color: "#ffffffff".into(),
            });
        let cx = Ctx {
            deck: self,
            scope,
            cache: Cache::new(measurer, &self.measure_cache),
            options,
            number,
            background: Some((background.clone(), [w, h])),
        };
        let mut items = Vec::new();
        items.push(Item::Path(PathItem {
            id: slide.to_owned(),
            transform: IDENTITY,
            d: rect_path(w, h),
            fill: Some(background),
            fill_mode: None,
            fill_slide: None,
            line: None,
            effects: None,
        }));
        for shape in &r.shapes {
            cx.shape(shape, IDENTITY, SAME, None, &mut items);
        }
        tidy(&mut items);
        Ok(DisplayList {
            slide: slide.to_owned(),
            width: w,
            height: h,
            items,
        })
    }

    /// A layout's own objects (not its placeholders), drawn as on its slides.
    ///
    /// # Errors
    ///
    /// As [`Deck::display_list`], for a layout.
    pub fn layout_layer(
        &self,
        layout: &str,
        options: &DisplayOptions,
        measurer: Option<&dyn Measurer>,
    ) -> Result<Vec<Item>, Error> {
        let measurer = measurer.ok_or_else(no_measurer)?;
        let (m, l) = self
            .layout(layout)
            .ok_or_else(|| Error::not_found("layout", layout))?;
        self.layer(Owner::Layout(m, l), options, measurer)
    }

    /// A master's own objects (not its placeholders), drawn as on its slides.
    ///
    /// # Errors
    ///
    /// As [`Deck::display_list`], for a master.
    pub fn master_layer(
        &self,
        master: &str,
        options: &DisplayOptions,
        measurer: Option<&dyn Measurer>,
    ) -> Result<Vec<Item>, Error> {
        let measurer = measurer.ok_or_else(no_measurer)?;
        let m = self
            .master(master)
            .ok_or_else(|| Error::not_found("master", master))?;
        self.layer(Owner::Master(m), options, measurer)
    }

    fn layer(
        &self,
        owner: Owner<'_>,
        options: &DisplayOptions,
        measurer: &dyn Measurer,
    ) -> Result<Vec<Item>, Error> {
        // Shapes filled with the background show the layout's (or master's) own.
        let scope = self.scope(owner);
        let background = self.background(owner).and_then(|b| {
            let scope = scope.with_placeholder(b.placeholder_color.as_ref());
            let rels = self.owner_rels(&b.from);
            b.fill.as_ref().and_then(|f| paint(self, &scope, rels, f))
        });
        let size = [to_px(self.size.width), to_px(self.size.height)];
        let cx = Ctx {
            deck: self,
            scope,
            cache: Cache::new(measurer, &self.measure_cache),
            options,
            number: None,
            background: background.map(|p| (p, size)),
        };
        let mut items = Vec::new();
        for s in owner.shapes().iter().filter(|s| s.placeholder().is_none()) {
            if let Some(r) = self.resolved_shape(s.id()) {
                cx.shape(&r, IDENTITY, SAME, None, &mut items);
            }
        }
        tidy(&mut items);
        Ok(items)
    }

    /// The operations that bring an object's `AutoFit` up to date with its text and box
    /// (SLIDES-TEXT-006): for `shrink`, the largest of `PowerPoint`'s steps (line spacing down by
    /// 10% and 20%, then the font by 7.5% steps to 25%) at which the text fits, set with
    /// `setBodyProperties`; for `resize`, the height the text takes (and the width, without
    /// wrapping), set with `updateShape`, growing as the anchor says. Nothing when it is up to
    /// date, or the object has no `AutoFit`. The editor applies them with the edit, in its undo
    /// step, so every copy of the deck gets them through the log.
    ///
    /// # Errors
    ///
    /// `not_found` for a missing object; `invalid_value` without a measurer.
    pub fn fit_text(
        &self,
        id: &str,
        measurer: Option<&dyn Measurer>,
    ) -> Result<Vec<crate::ops::Op>, Error> {
        use crate::ops::{BodySet, Op, ShapeSet};
        use usual_drawingml::text::{Autofit, NormalAutofit};
        let measurer = measurer.ok_or_else(no_measurer)?;
        let (owner, shape) = self
            .shape(id)
            .ok_or_else(|| Error::not_found("object", id))?;
        let Some(r) = self.resolved_shape(id) else {
            return Ok(Vec::new());
        };
        let (Some(text), Some(t)) = (r.text.as_ref(), r.transform.as_ref()) else {
            return Ok(Vec::new());
        };
        let options = DisplayOptions::default();
        let cx = Ctx {
            deck: self,
            scope: self.scope(owner),
            cache: Cache::new(measurer, &self.measure_cache),
            options: &options,
            number: None,
            background: None,
        };
        let own = placed(t, SAME);
        let (w, h) = (own.w, own.h);
        let rect = r
            .geometry
            .as_ref()
            .and_then(|g| g.evaluate(w, h))
            .map_or([0.0, 0.0, w, h], |e| e.text_rect);
        let lay = |autofit: Option<Autofit>| {
            let mut t = text.clone();
            t.body.autofit = autofit.map(Box::new);
            if t.paragraphs.is_empty() {
                return None;
            }
            cx.text(id, shape, &t, rect, IDENTITY, false)
        };
        let body = &text.body;
        let ins = |v: Option<i64>, d: i64| to_px(v.unwrap_or(d));
        // The text's height, and the room for it.
        let used = |item: &TextItem| {
            let top = item.lines.iter().map(|l| l.y).fold(f64::INFINITY, f64::min);
            let bottom = item
                .lines
                .iter()
                .map(|l| l.y + l.height)
                .fold(0.0, f64::max);
            if top.is_finite() { bottom - top } else { 0.0 }
        };
        let room = (rect[3] - rect[1]) - ins(body.t_ins, 45_720) - ins(body.b_ins, 45_720);
        match body.autofit.as_deref() {
            Some(Autofit::Normal(now)) => {
                let mut steps = vec![(1.0, 0.0), (1.0, 0.1), (1.0, 0.2)];
                let mut f = 0.925;
                while f > 0.2 {
                    steps.push((f, 0.2));
                    f -= 0.075;
                }
                let fits = |&(f, l): &(f64, f64)| {
                    let n = NormalAutofit {
                        font_scale: (f < 1.0).then(|| (f * 100_000.0).round() as i64),
                        ln_spc_reduction: (l > 0.0).then(|| (l * 100_000.0).round() as i64),
                        ..NormalAutofit::default()
                    };
                    lay(Some(Autofit::Normal(n))).is_none_or(|i| used(&i) <= room + 0.5)
                };
                let (f, l) = steps
                    .iter()
                    .copied()
                    .find(|s| fits(s))
                    .unwrap_or((0.25, 0.2));
                let want = (
                    (f < 1.0).then(|| (f * 100_000.0).round() as i64),
                    (l > 0.0).then(|| (l * 100_000.0).round() as i64),
                );
                let has = (
                    now.font_scale.filter(|v| *v != 100_000),
                    now.ln_spc_reduction.filter(|v| *v != 0),
                );
                if want == has {
                    return Ok(Vec::new());
                }
                let mut shrink = serde_json::Map::new();
                if let Some(v) = want.0 {
                    shrink.insert("fontScale".into(), (v as f64 / 100_000.0).into());
                }
                if let Some(v) = want.1 {
                    shrink.insert("lineSpacingReduction".into(), (v as f64 / 100_000.0).into());
                }
                Ok(vec![Op::SetBodyProperties {
                    target: id.to_owned(),
                    set: Box::new(BodySet {
                        autofit: Some(Some(serde_json::json!({ "shrink": shrink }))),
                        ..BodySet::default()
                    }),
                }])
            }
            Some(Autofit::Shape(_)) => {
                let Some(item) = lay(text.body.autofit.as_deref().cloned()) else {
                    return Ok(Vec::new());
                };
                let new_h = (used(&item)
                    + ins(body.t_ins, 45_720)
                    + ins(body.b_ins, 45_720)
                    + (h - (rect[3] - rect[1])))
                    .round();
                let mut set = ShapeSet::default();
                let mut changed = false;
                if (new_h - h).abs() >= 1.0 {
                    let grow = new_h - h;
                    let dy = match body.anchor.as_deref() {
                        Some("ctr") => grow / 2.0,
                        Some("b" | "just" | "dist") => grow,
                        _ => 0.0,
                    };
                    set.height = Some(Some(new_h));
                    if dy != 0.0 {
                        set.y = Some(Some((own.y - dy).round()));
                    }
                    changed = true;
                }
                if body.wrap.as_deref() == Some("none") {
                    let wide = item.lines.iter().map(|l| l.width).fold(0.0, f64::max);
                    let new_w = (wide
                        + ins(body.l_ins, 91_440)
                        + ins(body.r_ins, 91_440)
                        + (w - (rect[2] - rect[0])))
                        .ceil();
                    if (new_w - w).abs() >= 1.0 {
                        set.width = Some(Some(new_w));
                        changed = true;
                    }
                }
                Ok(if changed {
                    vec![Op::UpdateShape {
                        shape: id.to_owned(),
                        set: Box::new(set),
                    }]
                } else {
                    Vec::new()
                })
            }
            _ => Ok(Vec::new()),
        }
    }

    /// The relationships of the slide, layout or master an id names, or of the one holding
    /// the object it names.
    fn owner_rels(&self, id: &str) -> Option<&Rels> {
        if let Some(s) = self.slide(id) {
            return Some(&s.rels);
        }
        if let Some((_, l)) = self.layout(id) {
            return Some(&l.rels);
        }
        if let Some(m) = self.master(id) {
            return Some(&m.rels);
        }
        match self.shape(id)?.0 {
            Owner::Slide(s) => Some(&s.rels),
            Owner::Layout(_, l) => Some(&l.rels),
            Owner::Master(m) => Some(&m.rels),
            Owner::Notes(s) => s.notes.as_ref().map(|n| &n.rels),
            Owner::NotesMaster(n) | Owner::HandoutMaster(n) => Some(&n.rels),
        }
    }
}

/// Rounds every transform to 1/1,000,000 for the matrix and 1/100 px for the offsets.
fn tidy(items: &mut [Item]) {
    for item in items {
        let t = match item {
            Item::Path(p) => &mut p.transform,
            Item::Image(i) => &mut i.transform,
            Item::Text(t) => &mut t.transform,
            Item::Chart(f) | Item::Frame(f) => &mut f.transform,
            Item::Group(g) => {
                tidy(&mut g.items);
                continue;
            }
        };
        for (i, v) in t.iter_mut().enumerate() {
            *v = if i < 4 {
                (*v * 1e6).round() / 1e6
            } else {
                round(*v)
            };
            if *v == 0.0 {
                *v = 0.0;
            }
        }
    }
}

fn rect_path(w: f64, h: f64) -> String {
    let (w, h) = (fmt_n(w), fmt_n(h));
    format!("M0 0L{w} 0L{w} {h}L0 {h}Z")
}

fn fmt_n(v: f64) -> String {
    let r = round(v);
    if r == r.trunc() {
        format!("{}", r as i64)
    } else {
        format!("{r}")
    }
}

fn svg(segments: &[Segment]) -> String {
    let mut d = String::new();
    let p = |x: f64, y: f64| format!("{} {}", fmt_n(x), fmt_n(y));
    for s in segments {
        match *s {
            Segment::MoveTo(x, y) => d.push_str(&format!("M{}", p(x, y))),
            Segment::LineTo(x, y) => d.push_str(&format!("L{}", p(x, y))),
            Segment::QuadTo(a, b, x, y) => d.push_str(&format!("Q{} {}", p(a, b), p(x, y))),
            Segment::CubicTo(a, b, c, e, x, y) => {
                d.push_str(&format!("C{} {} {}", p(a, b), p(c, e), p(x, y)));
            }
            Segment::Close => d.push('Z'),
        }
    }
    d
}

/// Where a box is in its parent's px, and how it turns.
#[derive(Debug, Clone, Copy)]
struct Placed {
    x: f64,
    y: f64,
    w: f64,
    h: f64,
    rot: f64,
    flip_h: bool,
    flip_v: bool,
}

/// How a group's children's coordinates map to its own px: scales then offsets.
#[derive(Debug, Clone, Copy)]
struct Space {
    sx: f64,
    sy: f64,
    dx: f64,
    dy: f64,
}

const SAME: Space = Space {
    sx: 1.0,
    sy: 1.0,
    dx: 0.0,
    dy: 0.0,
};

/// A transform's box mapped through its parent's child space: a group's scale moves and sizes
/// its children, and leaves their lines and text as they are.
fn placed(t: &Transform, space: Space) -> Placed {
    let x = to_px(t.off.as_deref().and_then(|o| o.x).unwrap_or(0));
    let y = to_px(t.off.as_deref().and_then(|o| o.y).unwrap_or(0));
    let w = to_px(t.ext.as_deref().and_then(|e| e.cx).unwrap_or(0));
    let h = to_px(t.ext.as_deref().and_then(|e| e.cy).unwrap_or(0));
    Placed {
        x: x * space.sx + space.dx,
        y: y * space.sy + space.dy,
        w: w * space.sx,
        h: h * space.sy,
        rot: t.rot.unwrap_or(0) as f64 / 60_000.0,
        flip_h: t.flip_h == Some(true),
        flip_v: t.flip_v == Some(true),
    }
}

impl Placed {
    /// From the box's own px to its parent's.
    fn matrix(&self) -> Matrix {
        let fx = if self.flip_h { -1.0 } else { 1.0 };
        let fy = if self.flip_v { -1.0 } else { 1.0 };
        mul(
            translate(self.x + self.w / 2.0, self.y + self.h / 2.0),
            mul(
                rotate(self.rot),
                mul(scale(fx, fy), translate(-self.w / 2.0, -self.h / 2.0)),
            ),
        )
    }

    /// Text turns with its object but is not mirrored; a vertical flip turns it upside down.
    fn text_matrix(&self) -> Matrix {
        let rot = self.rot + if self.flip_v { 180.0 } else { 0.0 };
        mul(
            translate(self.x + self.w / 2.0, self.y + self.h / 2.0),
            mul(rotate(rot), translate(-self.w / 2.0, -self.h / 2.0)),
        )
    }
}

/// A group's children's coordinates to its own px.
fn child_space(t: &Transform, own: &Placed) -> Space {
    let cw = to_px(t.ch_ext.as_deref().and_then(|e| e.cx).unwrap_or(0));
    let ch = to_px(t.ch_ext.as_deref().and_then(|e| e.cy).unwrap_or(0));
    let sx = if cw > 0.0 { own.w / cw } else { 1.0 };
    let sy = if ch > 0.0 { own.h / ch } else { 1.0 };
    let cx = to_px(t.ch_off.as_deref().and_then(|o| o.x).unwrap_or(0));
    let cy = to_px(t.ch_off.as_deref().and_then(|o| o.y).unwrap_or(0));
    Space {
        sx,
        sy,
        dx: -cx * sx,
        dy: -cy * sy,
    }
}

fn color(scope: &Scope<'_>, c: Option<&Color>) -> Option<String> {
    c.map(|c| scope.color(c))
}

fn fraction(v: Option<i64>) -> f64 {
    v.unwrap_or(0) as f64 / 100_000.0
}

fn rect4(r: Option<&usual_drawingml::props::RelativeRect>) -> [f64; 4] {
    r.map_or([0.0; 4], |r| {
        [fraction(r.l), fraction(r.t), fraction(r.r), fraction(r.b)]
    })
}

/// A fill worked out with an owner's colours and relationships.
fn paint(deck: &Deck, scope: &Scope<'_>, rels: Option<&Rels>, fill: &Fill) -> Option<Paint> {
    Some(match fill {
        Fill::None(_) | Fill::Group(_) => return None,
        Fill::Solid(s) => Paint::Solid {
            color: color(scope, s.color.as_deref())?,
        },
        Fill::Gradient(g) => {
            let stops: Vec<Stop> = g
                .gs_lst
                .iter()
                .flat_map(|l| &l.stops)
                .filter_map(|s| {
                    Some(Stop {
                        at: fraction(s.pos),
                        color: color(scope, s.color.as_deref())?,
                    })
                })
                .collect();
            match g.shade.as_deref() {
                Some(Shade::Path(p)) => Paint::Path {
                    path: p.path.clone().unwrap_or_else(|| "circle".into()),
                    focus: rect4(p.fill_to_rect.as_deref()),
                    stops,
                },
                Some(Shade::Linear(l)) => Paint::Linear {
                    angle: round(l.ang.unwrap_or(0) as f64 / 60_000.0),
                    scaled: l.scaled == Some(true),
                    stops,
                },
                None => Paint::Linear {
                    angle: 0.0,
                    scaled: false,
                    stops,
                },
            }
        }
        Fill::Pattern(p) => Paint::Pattern {
            pattern: p.prst.clone().unwrap_or_else(|| "pct5".into()),
            foreground: color(scope, p.fg.as_deref().and_then(|c| c.color.as_deref()))
                .unwrap_or_else(|| "#000000ff".into()),
            background: color(scope, p.bg.as_deref().and_then(|c| c.color.as_deref()))
                .unwrap_or_else(|| "#ffffffff".into()),
        },
        Fill::Picture(b) => Paint::Image {
            asset: picture_asset(deck, rels, b),
            crop: rect4(b.src_rect.as_deref()),
            stretch: match b.mode.as_deref() {
                Some(FillMode::Stretch(s)) => Some(rect4(s.fill_rect.as_deref())),
                Some(FillMode::Tile(_)) => None,
                None => Some([0.0; 4]),
            },
            tile: matches!(b.mode.as_deref(), Some(FillMode::Tile(_))),
            tiling: match b.mode.as_deref() {
                Some(FillMode::Tile(t)) => Some(Tiling {
                    sx: t.sx.map_or(1.0, |v| v as f64 / 100_000.0),
                    sy: t.sy.map_or(1.0, |v| v as f64 / 100_000.0),
                    tx: round(to_px(t.tx.unwrap_or(0))),
                    ty: round(to_px(t.ty.unwrap_or(0))),
                    flip: t.flip.clone().unwrap_or_else(|| "none".into()),
                    align: t.algn.clone().unwrap_or_else(|| "tl".into()),
                }),
                _ => None,
            },
        },
    })
}

/// `a:blip`'s extension for an SVG picture.
const SVG_BLIP: &str = "{96DAC541-7B7A-43D3-8B79-37D633B846F1}";

fn picture_asset(
    deck: &Deck,
    rels: Option<&Rels>,
    b: &usual_drawingml::props::BlipFill,
) -> Option<String> {
    blip_asset(deck, rels, b.blip.as_deref()?)
}

/// The asset a blip's picture is in.
fn blip_asset(
    deck: &Deck,
    rels: Option<&Rels>,
    blip: &usual_drawingml::props::Blip,
) -> Option<String> {
    // An SVG picture is drawn from its SVG, as PowerPoint draws it; its PNG, if it has one,
    // is only for readers without SVG.
    let svg = blip.kept.extension(SVG_BLIP).and_then(|ext| {
        ext.elements()
            .find(|e| e.local == "svgBlip")
            .and_then(|e| e.attr("r:embed").map(str::to_owned))
    });
    let rid = svg.or_else(|| blip.embed.clone())?;
    let path = rel_target(rels?, &rid)?;
    deck.assets
        .iter()
        .find(|a| a.path == path)
        .map(|a| a.id.clone())
}

const DASHES: [(&str, &[f64]); 10] = [
    ("dash", &[4.0, 3.0]),
    ("dashDot", &[4.0, 3.0, 1.0, 3.0]),
    ("dot", &[1.0, 3.0]),
    ("lgDash", &[8.0, 3.0]),
    ("lgDashDot", &[8.0, 3.0, 1.0, 3.0]),
    ("lgDashDotDot", &[8.0, 3.0, 1.0, 3.0, 1.0, 3.0]),
    ("sysDash", &[3.0, 1.0]),
    ("sysDot", &[1.0, 1.0]),
    ("sysDashDot", &[3.0, 1.0, 1.0, 1.0]),
    ("sysDashDotDot", &[3.0, 1.0, 1.0, 1.0, 1.0, 1.0]),
];

fn end(e: Option<&LineEnd>) -> Option<End> {
    let e = e?;
    let kind = e.kind.clone().filter(|k| k != "none")?;
    Some(End {
        kind,
        width: e.w.clone().unwrap_or_else(|| "med".into()),
        length: e.len.clone().unwrap_or_else(|| "med".into()),
    })
}

fn stroke(deck: &Deck, scope: &Scope<'_>, rels: Option<&Rels>, line: &Line) -> Option<Stroke> {
    let paint = paint(deck, scope, rels, line.fill.as_deref()?)?;
    let width = to_px(line.w.unwrap_or(9525)).max(0.0);
    let unit = width.max(1.0);
    let dash = match line.dash.as_deref() {
        Some(Dash::Preset(p)) => {
            let name = p.val.as_deref().unwrap_or("solid");
            DASHES
                .iter()
                .find(|(n, _)| *n == name)
                .map_or_else(Vec::new, |(_, d)| d.iter().map(|v| v * unit).collect())
        }
        Some(Dash::Custom(c)) => c
            .stops
            .iter()
            .flat_map(|s| [fraction(s.d) * unit, fraction(s.sp) * unit])
            .collect(),
        None => Vec::new(),
    };
    Some(Stroke {
        paint,
        width: round(width),
        dash: dash.into_iter().map(round).collect(),
        cap: match line.cap.as_deref() {
            Some("rnd") => "round",
            Some("sq") => "square",
            _ => "butt",
        }
        .into(),
        join: match line.join.as_deref() {
            Some(LineJoin::Round(_)) => "round",
            Some(LineJoin::Bevel(_)) => "bevel",
            _ => "miter",
        }
        .into(),
        compound: line.cmpd.clone().unwrap_or_else(|| "sng".into()),
        head: end(line.head_end.as_deref()),
        tail: end(line.tail_end.as_deref()),
    })
}

fn effects_view(scope: &Scope<'_>, e: &Effects) -> Option<EffectsView> {
    let Effects::List(l) = e else {
        return Some(EffectsView {
            approximated: true,
            ..EffectsView::default()
        });
    };
    let shadow = |blur: Option<i64>, dist: Option<i64>, dir: Option<i64>, c: Option<&Color>| {
        Some(Shadow {
            color: color(scope, c)?,
            blur: round(to_px(blur.unwrap_or(0))),
            distance: round(to_px(dist.unwrap_or(0))),
            direction: round(dir.unwrap_or(0) as f64 / 60_000.0),
            shape: None,
        })
    };
    let outer = l.outer_shadow.as_deref().and_then(|s| {
        let mut v = shadow(s.blur_rad, s.dist, s.dir, s.color.as_deref())?;
        let pct = |v: Option<i64>| v.map_or(1.0, |v| v as f64 / 100_000.0);
        let deg = |v: Option<i64>| v.map_or(0.0, |v| round(v as f64 / 60_000.0));
        let (sx, sy, kx, ky) = (pct(s.sx), pct(s.sy), deg(s.kx), deg(s.ky));
        #[allow(clippy::float_cmp)]
        if sx != 1.0 || sy != 1.0 || kx != 0.0 || ky != 0.0 {
            v.shape = Some(ShadowShape {
                sx,
                sy,
                kx,
                ky,
                align: s.algn.clone().unwrap_or_else(|| "b".into()),
            });
        }
        Some(v)
    });
    // A preset shadow drawn as a plain one at its distance and direction.
    let preset = l.preset_shadow.as_deref().and_then(|s| {
        shadow(Some(0), s.dist, s.dir, s.color.as_deref()).or_else(|| {
            shadow(
                Some(0),
                s.dist,
                s.dir,
                Some(&usual_drawingml::color::Color::rgb("000000")),
            )
        })
    });
    let v = EffectsView {
        shadow: outer.or(preset),
        inner_shadow: l
            .inner_shadow
            .as_deref()
            .and_then(|s| shadow(s.blur_rad, s.dist, s.dir, s.color.as_deref())),
        glow: l.glow.as_deref().and_then(|g| {
            Some((
                color(scope, g.color.as_deref())?,
                round(to_px(g.rad.unwrap_or(0))),
            ))
        }),
        soft_edge: l
            .soft_edge
            .as_deref()
            .map(|s| round(to_px(s.rad.unwrap_or(0)))),
        reflection: l.reflection.as_deref().map(|r| ReflectionView {
            opacity: (r.st_a.unwrap_or(100_000) as f64 / 100_000.0).clamp(0.0, 1.0),
            size: (r.end_pos.unwrap_or(100_000) as f64 / 100_000.0).clamp(0.0, 1.0),
            blur: round(to_px(r.blur_rad.unwrap_or(0))),
            distance: round(to_px(r.dist.unwrap_or(0))),
        }),
        bevel: None,
        extrusion: None,
        approximated: l.preset_shadow.is_some() || l.blur.is_some(),
    };
    (v != EffectsView::default()).then_some(v)
}

/// The kinds of placeholder an empty one's prompt names.
fn prompt(kind: &str) -> &'static str {
    match kind {
        "title" | "ctrTitle" => "Click to add title",
        "subTitle" => "Click to add subtitle",
        "pic" => "Click icon to add picture",
        _ => "Click to add text",
    }
}

fn is_empty_text(t: Option<&ResolvedText>) -> bool {
    t.is_none_or(|t| {
        t.paragraphs
            .iter()
            .all(|p| p.runs.iter().all(|r| r.text.is_empty()))
    })
}

impl Ctx<'_> {
    /// A kept object's own picture: the first `blip` its XML names, which is its fallback's.
    fn fallback_picture(&self, r: &ResolvedShape, shape: &ShapeChoice) -> Option<String> {
        let mut out = usual_ooxml::tree::Out::bare();
        usual_drawingml::xml::XmlChoice::write(shape, &mut out);
        let xml = String::from_utf8(out.finish()).ok()?;
        let at = xml.find("blip r:embed=\"")? + "blip r:embed=\"".len();
        let rid = &xml[at..at + xml[at..].find('"')?];
        let path = rel_target(self.rels_of(r)?, rid)?;
        self.deck
            .assets
            .iter()
            .find(|a| a.path == path)
            .map(|a| a.id.clone())
    }

    fn rels_of(&self, r: &ResolvedShape) -> Option<&Rels> {
        self.deck
            .owner_rels(&r.id)
            .or_else(|| self.deck.owner_rels(&r.owner))
    }

    /// The relationships a property came from: its object's, or the one it inherits from.
    fn rels_from(&self, r: &ResolvedShape, from: &str) -> Option<&Rels> {
        if matches!(from, "own" | "theme") {
            self.rels_of(r)
        } else {
            self.deck.owner_rels(from).or_else(|| self.rels_of(r))
        }
    }

    fn shape(
        &self,
        r: &ResolvedShape,
        parent: Matrix,
        space: Space,
        group_fill: Option<&Paint>,
        out: &mut Vec<Item>,
    ) {
        let Some((owner, shape)) = self.deck.shape(&r.id) else {
            return;
        };
        if shape.non_visual().and_then(|n| n.hidden) == Some(true) {
            return;
        }
        let kind = crate::reads::object_kind(shape);
        let Some(t) = &r.transform else {
            return;
        };
        let own = placed(t, space);
        let (w, h) = (own.w, own.h);
        let m = mul(parent, own.matrix());
        let tm = mul(parent, own.text_matrix());
        match shape {
            ShapeChoice::Group(g) => {
                let inner = child_space(t, &own);
                let fill = g
                    .grp_sp_pr
                    .as_deref()
                    .and_then(|p| p.fill.as_deref())
                    .and_then(|f| paint(self.deck, &self.scope, self.rels_of(r), f))
                    .or_else(|| group_fill.cloned());
                let mut items = Vec::new();
                for c in &r.children {
                    self.shape(c, m, inner, fill.as_ref(), &mut items);
                }
                out.push(Item::Group(GroupItem {
                    id: r.id.clone(),
                    items,
                    cells: None,
                }));
            }
            ShapeChoice::Frame(_) if kind == "table" => self.table(r, shape, m, tm, out),
            ShapeChoice::Frame(_)
            | ShapeChoice::ContentPart(_)
            | ShapeChoice::Alternate(_)
            | ShapeChoice::Other(_) => {
                let item = FrameItem {
                    id: r.id.clone(),
                    kind: kind.to_owned(),
                    transform: m,
                    width: round(w),
                    height: round(h),
                    chart: (kind == "chart")
                        .then(|| self.deck.chart_view(owner, shape).map(Box::new))
                        .flatten(),
                    picture: (kind != "chart")
                        .then(|| self.fallback_picture(r, shape))
                        .flatten(),
                };
                out.push(if kind == "chart" {
                    Item::Chart(item)
                } else {
                    Item::Frame(item)
                });
            }
            ShapeChoice::Picture(p) => {
                let geometry = r.geometry.as_ref();
                let clip = geometry
                    .filter(
                        |g| !matches!(g, Geometry::Preset(p) if p.prst.as_deref() == Some("rect")),
                    )
                    .and_then(|g| g.evaluate(w, h))
                    .map(|e| {
                        svg(&e
                            .paths
                            .iter()
                            .flat_map(|p| p.segments.clone())
                            .collect::<Vec<_>>())
                    });
                let blip = p.blip_fill.as_deref();
                let props = p.sp_pr.as_deref();
                let turned = camera_turn(props, w, h);
                let m = turned.map_or(m, |t| mul(m, t));
                let bevel = bevel(props);
                let line = self.line(r);
                let mut effects = self.effects(r);
                if bevel.is_some() || turned.is_some() {
                    let e = effects.get_or_insert_with(EffectsView::default);
                    e.bevel = bevel;
                    e.approximated = true;
                }
                out.push(Item::Image(ImageItem {
                    id: r.id.clone(),
                    transform: m,
                    width: round(w),
                    height: round(h),
                    asset: blip.and_then(|b| picture_asset(self.deck, self.rels_of(r), b)),
                    crop: rect4(blip.and_then(|b| b.src_rect.as_deref())),
                    clip,
                    effects,
                    alpha: blip
                        .and_then(|b| b.blip.as_deref())
                        .and_then(|b| {
                            b.effects.iter().find_map(|e| match e {
                                usual_drawingml::props::BlipEffect::AlphaModFix(a) => a.amt,
                                _ => None,
                            })
                        })
                        .map(|amt| round((amt as f64 / 100_000.0).clamp(0.0, 1.0))),
                    corrections: corrections(&self.scope, blip.and_then(|b| b.blip.as_deref())),
                    outline: line.as_ref().map(|l| l.width),
                }));
                if let Some(line) = line {
                    let d = geometry.and_then(|g| g.evaluate(w, h)).map_or_else(
                        || rect_path(w, h),
                        |e| {
                            svg(&e
                                .paths
                                .iter()
                                .flat_map(|p| p.segments.clone())
                                .collect::<Vec<_>>())
                        },
                    );
                    out.push(Item::Path(PathItem {
                        id: r.id.clone(),
                        transform: m,
                        d,
                        fill: None,
                        fill_mode: None,
                        fill_slide: None,
                        line: Some(line),
                        effects: bevel.map(|b| EffectsView {
                            bevel: Some(b),
                            ..EffectsView::default()
                        }),
                    }));
                }
            }
            ShapeChoice::Shape(_) | ShapeChoice::Connector(_) => {
                let editing = self.options.editing.as_deref() == Some(r.id.as_str());
                let empty_ph = shape.placeholder().is_some() && is_empty_text(r.text.as_ref());
                if empty_ph && editing {
                    self.empty_text(r, w, h, tm, out);
                    return;
                }
                if empty_ph {
                    if self.options.prompts {
                        self.prompt_text(r, shape, w, h, tm, out);
                    }
                    return;
                }
                let geometry = r.geometry.clone().unwrap_or_else(|| {
                    Geometry::Preset(usual_drawingml::geometry::PresetGeometry {
                        prst: Some("rect".into()),
                        ..Default::default()
                    })
                });
                let evaluated = geometry.evaluate(w, h);
                // A shape filled with the slide's background shows the slide through it.
                let on_slide = match shape {
                    ShapeChoice::Shape(sp) if sp.use_bg_fill == Some(true) => {
                        self.background.as_ref()
                    }
                    _ => None,
                };
                let fill = match r.fill.as_ref().map(|f| &f.value) {
                    _ if on_slide.is_some() => on_slide.map(|(p, _)| p.clone()),
                    Some(Fill::Group(_)) => group_fill.cloned(),
                    Some(f) => {
                        let s = r.fill.as_ref().expect("a fill");
                        let scope = self.scope.with_placeholder(s.placeholder_color.as_ref());
                        paint(self.deck, &scope, self.rels_from(r, &s.from), f)
                    }
                    None => None,
                };
                let line = self.line(r);
                let mut effects = self.effects(r);
                // 3D drawn flat (SLIDES-SHAPE-009): the camera's turn, a top bevel and the
                // extrusion's sides.
                let props = shape.shape_props();
                let turned = camera_turn(props, w, h);
                let (m, tm) = turned.map_or((m, tm), |t| (mul(m, t), mul(tm, t)));
                let sp3d = props.and_then(|p| p.sp3d.as_deref());
                let extrusion = sp3d
                    .and_then(|d| d.extrusion_h)
                    .filter(|h| *h > 0)
                    .and_then(|h| {
                        let rot = props?
                            .scene3d
                            .as_deref()?
                            .camera
                            .as_deref()?
                            .rot
                            .as_deref()?;
                        let deg = |v: Option<i64>| (v.unwrap_or(0) as f64 / 60_000.0).to_radians();
                        let (dx, dy) = (deg(rot.lon).sin(), deg(rot.lat).sin());
                        let seen = to_px(h) * dx.hypot(dy);
                        (seen > 0.5).then(|| Extrusion {
                            depth: round(seen),
                            color: sp3d
                                .and_then(|d| d.extrusion_clr.as_deref())
                                .and_then(|c| color(&self.scope, c.color.as_deref())),
                            direction: round(dy.atan2(dx).to_degrees()),
                        })
                    });
                let bevelled = bevel(props);
                if bevelled.is_some() || extrusion.is_some() || turned.is_some() {
                    let e = effects.get_or_insert_with(EffectsView::default);
                    e.bevel = bevelled;
                    e.approximated |= extrusion.is_some() || turned.is_some();
                    e.extrusion = extrusion;
                }
                let paths = evaluated.as_ref().map_or_else(
                    || vec![(rect_path(w, h), true, true, None)],
                    |e| {
                        e.paths
                            .iter()
                            .map(|p| {
                                let mode = (!matches!(p.fill.as_str(), "norm" | "none"))
                                    .then(|| p.fill.clone());
                                (svg(&p.segments), p.fill != "none", p.stroke, mode)
                            })
                            .collect()
                    },
                );
                for (i, (d, fills, strokes, mode)) in paths.into_iter().enumerate() {
                    let fill = if fills { fill.clone() } else { None };
                    let line = if strokes { line.clone() } else { None };
                    if fill.is_none() && line.is_none() && effects.is_none() {
                        continue;
                    }
                    out.push(Item::Path(PathItem {
                        id: r.id.clone(),
                        transform: m,
                        d,
                        fill_slide: fill.as_ref().and(on_slide).map(|(_, size)| *size),
                        fill,
                        fill_mode: mode,
                        line,
                        effects: if i == 0 { effects.clone() } else { None },
                    }));
                }
                if let Some(text) = r.text.as_ref().filter(|t| !is_empty_text(Some(t))) {
                    let rect = evaluated.as_ref().map_or([0.0, 0.0, w, h], |e| e.text_rect);
                    if let Some(mut item) = self.text(&r.id, shape, text, rect, tm, false) {
                        item.warp = warp_view(&text.body, w, h);
                        out.push(Item::Text(item));
                    }
                } else if editing {
                    self.empty_text(r, w, h, tm, out);
                }
            }
        }
    }

    fn line(&self, r: &ResolvedShape) -> Option<Stroke> {
        let s = r.line.as_ref()?;
        let scope = self.scope.with_placeholder(s.placeholder_color.as_ref());
        stroke(self.deck, &scope, self.rels_from(r, &s.from), &s.value)
    }

    fn effects(&self, r: &ResolvedShape) -> Option<EffectsView> {
        let s = r.effects.as_ref()?;
        let scope = self.scope.with_placeholder(s.placeholder_color.as_ref());
        effects_view(&scope, &s.value)
    }

    fn prompt_text(
        &self,
        r: &ResolvedShape,
        shape: &ShapeChoice,
        w: f64,
        h: f64,
        m: Matrix,
        out: &mut Vec<Item>,
    ) {
        let Some(mut text) = r.text.clone().or_else(|| {
            let body = usual_drawingml::text::TextBody {
                paragraphs: vec![usual_drawingml::text::Paragraph::default()],
                ..Default::default()
            };
            self.deck.resolved_body(&r.id, &body)
        }) else {
            return;
        };
        let kind = shape.placeholder().map_or("body", |p| p.kind());
        text.paragraphs.truncate(1);
        if let Some(p) = text.paragraphs.first_mut() {
            p.runs = vec![crate::resolve::ResolvedRun {
                text: prompt(kind).into(),
                kind: "run".into(),
                props: p.end.clone(),
            }];
        }
        let rect = r
            .geometry
            .as_ref()
            .and_then(|g| g.evaluate(w, h))
            .map_or([0.0, 0.0, w, h], |e| e.text_rect);
        if let Some(mut item) = self.text(&r.id, shape, &text, rect, m, false) {
            item.prompt = true;
            out.push(Item::Text(item));
        }
    }

    /// An empty body being edited: its empty lines, where the caret goes.
    fn empty_text(&self, r: &ResolvedShape, w: f64, h: f64, m: Matrix, out: &mut Vec<Item>) {
        let Some((_, shape)) = self.deck.shape(&r.id) else {
            return;
        };
        let Some(text) = r.text.clone().or_else(|| {
            let body = usual_drawingml::text::TextBody {
                paragraphs: vec![usual_drawingml::text::Paragraph::default()],
                ..Default::default()
            };
            self.deck.resolved_body(&r.id, &body)
        }) else {
            return;
        };
        let rect = r
            .geometry
            .as_ref()
            .and_then(|g| g.evaluate(w, h))
            .map_or([0.0, 0.0, w, h], |e| e.text_rect);
        if let Some(item) = self.text(&r.id, shape, &text, rect, m, false) {
            out.push(Item::Text(item));
        }
    }

    /// A run's font, size and colours.
    fn piece(
        &self,
        props: &RunProps,
        text: String,
        from: usize,
        to: usize,
        scale: f64,
        default_fill: Option<&Paint>,
    ) -> Piece {
        let theme = self.scope.theme.map(|t| &t.xml);
        let face = |f: Option<&usual_drawingml::text::TextFont>| {
            f.and_then(|f| f.typeface.as_deref())
                .map(|t| theme.map_or(t, |th| th.font_family(t)).to_owned())
        };
        let east_asian = text.chars().any(text::wide);
        let family = if east_asian {
            face(props.ea.as_deref()).filter(|f| !f.is_empty())
        } else {
            None
        }
        .or_else(|| face(props.latin.as_deref()))
        .unwrap_or_else(|| "Calibri".into());
        let pt = props.sz.unwrap_or(1800) as f64 / 100.0 * scale;
        let mut size = pt * 4.0 / 3.0;
        let caps = props.cap.as_deref();
        let text = match caps {
            Some("all") => text.to_uppercase(),
            Some("small") => {
                size *= 0.8;
                text.to_uppercase()
            }
            _ => text,
        };
        let shift = props.baseline.map_or(0.0, |b| b as f64 / 100_000.0 * size);
        // Superscript and subscript are drawn two thirds the size, as PowerPoint draws them.
        if props.baseline.is_some_and(|b| b != 0) {
            size *= 2.0 / 3.0;
        }
        let rels = None;
        Piece {
            text,
            from,
            to,
            font: Font {
                family,
                size: round(size),
                bold: props.b == Some(true),
                italic: props.i == Some(true),
                spacing: round(props.spc.unwrap_or(0) as f64 / 100.0 * 4.0 / 3.0),
                language: props.lang.clone(),
            },
            // A link is drawn in the theme's hyperlink colour (SLIDES-TEXT-010).
            fill: if props.hlink_click.is_some() {
                Some(Paint::Solid {
                    color: self
                        .scope
                        .color(&usual_drawingml::color::Color::scheme("hlink")),
                })
            } else {
                match props.fill.as_deref() {
                    // Outline only: nothing filled.
                    Some(Fill::None(_)) => Some(Paint::Solid {
                        color: "#00000000".into(),
                    }),
                    Some(f) => paint(self.deck, &self.scope, rels, f),
                    None => default_fill.cloned(),
                }
            },
            outline: props
                .ln
                .as_deref()
                .and_then(|l| stroke(self.deck, &self.scope, rels, l)),
            underline: props
                .u
                .clone()
                .or_else(|| props.hlink_click.is_some().then(|| "sng".into()))
                .filter(|u| u != "none"),
            strike: props.strike.clone().filter(|s| s != "noStrike"),
            highlight: color(
                &self.scope,
                props.highlight.as_deref().and_then(|h| h.color.as_deref()),
            ),
            underline_color: match props.u_fill.as_deref() {
                Some(usual_drawingml::text::UnderlineFill::Fill(h)) => match h.fill.as_deref() {
                    Some(Fill::Solid(s)) => color(&self.scope, s.color.as_deref()),
                    _ => None,
                },
                _ => None,
            },
            effects: props
                .effects
                .as_deref()
                .and_then(|e| effects_view(&self.scope, e)),
            shift: round(shift),
            line_break: false,
            picture: None,
        }
    }

    /// A body laid out in its object's text rectangle (left, top, right, bottom).
    fn text(
        &self,
        id: &str,
        shape: &ShapeChoice,
        text: &ResolvedText,
        rect: [f64; 4],
        m: Matrix,
        cell: bool,
    ) -> Option<TextItem> {
        let body = &text.body;
        let ins = |v: Option<i64>, d: i64| to_px(v.unwrap_or(d));
        let (l, t, r, b) = if cell {
            (rect[0], rect[1], rect[2], rect[3])
        } else {
            (
                rect[0] + ins(body.l_ins, 91_440),
                rect[1] + ins(body.t_ins, 45_720),
                rect[2] - ins(body.r_ins, 91_440),
                rect[3] - ins(body.b_ins, 45_720),
            )
        };
        let (fscale, lscale, fits) = text::autofit(text);
        let default_fill = self.default_text_fill(shape);
        let mut numbering = Numbering::new();
        let mut offset = 0;
        let mut paras = Vec::new();
        for p in &text.paragraphs {
            let start = offset;
            let mut pieces = Vec::new();
            for run in &p.runs {
                let shown = match run.kind.as_str() {
                    "run" | "break" => run.text.clone(),
                    "slidenum" => self
                        .number
                        .map_or_else(|| run.text.clone(), |n| n.to_string()),
                    k if k.starts_with("datetime") => self
                        .options
                        .now
                        .map_or_else(|| run.text.clone(), |now| text::date(k, now)),
                    _ => run.text.clone(),
                };
                let units = if matches!(run.kind.as_str(), "run") {
                    run.text.encode_utf16().count()
                } else {
                    1
                };
                // Small caps shrink only the lowercase letters; capitals and the rest keep the
                // run's size, as PowerPoint draws them.
                if run.kind == "run" && run.props.cap.as_deref() == Some("small") {
                    let mut full = run.props.clone();
                    full.cap = None;
                    let mut at = offset;
                    for (lower, part) in small_caps_parts(&shown) {
                        let n = part.encode_utf16().count();
                        let props = if lower { &run.props } else { &full };
                        let piece =
                            self.piece(props, part, at, at + n, fscale, default_fill.as_ref());
                        at += n;
                        if !piece.text.is_empty() {
                            pieces.push(piece);
                        }
                    }
                    offset += units;
                    continue;
                }
                let mut piece = self.piece(
                    &run.props,
                    shown,
                    offset,
                    offset + units,
                    fscale,
                    default_fill.as_ref(),
                );
                piece.line_break = run.kind == "break";
                offset += units;
                if !piece.text.is_empty() || piece.line_break {
                    pieces.push(piece);
                }
            }
            offset += 1;
            let end = self.piece(&p.end, String::new(), 0, 0, fscale, None).font;
            let empty = pieces.is_empty();
            let bullet = numbering.next(p, empty).map(|shown| {
                let first = p.runs.first().map_or(&p.end, |r| &r.props);
                let mut props = first.clone();
                if let Some(BulletFont::Font(f)) = p.props.bu_font.as_deref() {
                    props.latin = Some(Box::new(f.clone()));
                    props.ea = None;
                }
                if let Some(s) = text::bullet_scale(p) {
                    props.sz = Some((props.sz.unwrap_or(1800) as f64 * s) as i64);
                }
                if let Some(BulletColor::Color(c)) = p.props.bu_color.as_deref() {
                    props.fill = Some(Box::new(Fill::Solid(c.clone())));
                }
                props.u = None;
                props.strike = None;
                let (chars, picture) = match shown {
                    text::Shown::Text(chars) => (chars, None),
                    // The picture from the part the bullet is set in, as its relationships
                    // name it: the object's, a placeholder's behind it, or a master's.
                    text::Shown::Picture(blip) => {
                        let part = match p.bullet_from.as_deref() {
                            Some(from) if from.starts_with("master:") => {
                                from.split(':').nth(1).unwrap_or_default()
                            }
                            Some("own") | None => id.split(':').next().unwrap_or(id),
                            Some(from) => from,
                        };
                        (
                            String::new(),
                            Some(
                                self.deck
                                    .owner_rels(part)
                                    .and_then(|rels| blip_asset(self.deck, Some(rels), blip)),
                            ),
                        )
                    }
                };
                let mut piece = self.piece(&props, chars, 0, 0, fscale, default_fill.as_ref());
                piece.text.push(' ');
                // A picture whose file is not in the deck still keeps its place.
                piece.picture = picture.map(Option::unwrap_or_default);
                piece
            });
            let pp = &p.props;
            paras.push(Para {
                pieces,
                start,
                end,
                margin_left: to_px(pp.mar_l.unwrap_or(0)),
                margin_right: to_px(pp.mar_r.unwrap_or(0)),
                indent: to_px(pp.indent.unwrap_or(0)),
                align: pp.algn.clone().unwrap_or_else(|| "l".into()),
                line: text::spacing(pp.ln_spc.as_deref(), Spacing::Lines(1.0), 1.0),
                before: text::spacing(pp.spc_bef.as_deref(), Spacing::Px(0.0), fscale),
                after: text::spacing(pp.spc_aft.as_deref(), Spacing::Px(0.0), fscale),
                bullet,
            });
        }
        let vertical = matches!(
            body.vert.as_deref(),
            Some(
                "vert" | "eaVert" | "wordArtVert" | "mongolianVert" | "vert270" | "wordArtVertRtl"
            )
        );
        let (fw, fh) = ((r - l).max(0.0), (b - t).max(0.0));
        let frame = if vertical {
            Frame {
                x: 0.0,
                y: 0.0,
                width: fh,
                height: fw,
            }
        } else {
            Frame {
                x: l,
                y: t,
                width: fw,
                height: fh,
            }
        };
        let laid = text::lay_out(
            &self.cache,
            &paras,
            frame,
            body.wrap.as_deref() != Some("none"),
            body.anchor.as_deref().unwrap_or("t"),
            body.anchor_ctr == Some(true),
            usize::try_from(body.num_col.unwrap_or(1)).unwrap_or(1),
            to_px(body.spc_col.unwrap_or(0)),
            lscale,
        );
        let transform = if vertical {
            let turn = if body.vert.as_deref() == Some("vert270") {
                mul(translate(l, b), rotate(-90.0))
            } else {
                mul(translate(r, t), rotate(90.0))
            };
            mul(m, turn)
        } else {
            m
        };
        let mut lines = laid.lines;
        for line in &mut lines {
            line.x = round(line.x);
            line.y = round(line.y);
            line.width = round(line.width);
            line.height = round(line.height);
            line.baseline = round(line.baseline);
            for run in line.runs.iter_mut().chain(line.bullet.as_mut()) {
                run.x = round(run.x);
                run.width = round(run.width);
            }
        }
        Some(TextItem {
            id: id.to_owned(),
            transform,
            lines,
            overflow: laid.overflow && !fits,
            prompt: false,
            warp: None,
        })
    }

    /// Text that sets no colour: the shape style's font colour, or the theme's first text colour.
    fn default_text_fill(&self, shape: &ShapeChoice) -> Option<Paint> {
        let style = match shape {
            ShapeChoice::Shape(s) => s.style.as_deref(),
            ShapeChoice::Connector(s) => s.style.as_deref(),
            _ => None,
        };
        let c = style
            .and_then(|s| s.font_ref.as_deref())
            .and_then(|f| f.color.as_deref())
            .cloned()
            .unwrap_or_else(|| Color::scheme("tx1"));
        Some(Paint::Solid {
            color: self.scope.color(&c),
        })
    }

    fn table(
        &self,
        r: &ResolvedShape,
        shape: &ShapeChoice,
        m: Matrix,
        _text_m: Matrix,
        out: &mut Vec<Item>,
    ) {
        let mut items = Vec::new();
        let mut boxes = Vec::new();
        if let Some(t) = crate::edit::table_of(shape) {
            for item in self.cells(r, shape, t, m, &mut boxes) {
                items.push(item);
            }
        }
        out.push(Item::Group(GroupItem {
            id: r.id.clone(),
            items,
            cells: Some(boxes),
        }));
    }
}

mod table;

/// A box's corners in the slide's px.
fn corners(m: Matrix, w: f64, h: f64) -> [(f64, f64); 4] {
    [(0.0, 0.0), (w, 0.0), (w, h), (0.0, h)]
        .map(|(x, y)| (m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]))
}

impl Deck {
    /// The issues of a slide, or of every slide (SLIDES-AGENT-009): `overflow`, `off_slide`,
    /// `missing_asset` and `approximated`.
    ///
    /// # Errors
    ///
    /// As [`Deck::display_list`].
    pub fn issues(
        &self,
        slide: Option<&str>,
        measurer: Option<&dyn Measurer>,
    ) -> Result<Vec<crate::ops::Issue>, Error> {
        let ids: Vec<&str> = match slide {
            Some(s) => vec![s],
            None => self.slides.iter().map(|s| s.id.as_str()).collect(),
        };
        let (sw, sh) = (to_px(self.size.width), to_px(self.size.height));
        let mut out = Vec::new();
        for id in ids {
            let list = self.display_list(id, &DisplayOptions::default(), measurer)?;
            let Some(slide) = self.slide(id) else {
                continue;
            };
            let own: std::collections::BTreeSet<&str> = {
                let mut v = Vec::new();
                crate::model::walk(Owner::Slide(slide).shapes(), &mut |s| v.push(s.id()));
                v.into_iter().collect()
            };
            let mut push = |code: &str, shape: &str, message: String| {
                let shape = shape.split(':').next().unwrap_or(shape);
                if own.contains(shape)
                    && !out.iter().any(|i: &crate::ops::Issue| {
                        i.code == code && i.shape.as_deref() == Some(shape)
                    })
                {
                    out.push(crate::ops::Issue {
                        code: code.into(),
                        slide: id.into(),
                        shape: Some(shape.into()),
                        message,
                    });
                }
            };
            for item in list.items.iter().skip(1).flat_map(Item::flatten) {
                let (m, w, h) = match item {
                    Item::Text(t) => {
                        if t.overflow {
                            push(
                                "overflow",
                                &t.id,
                                "The text does not fit its shape and AutoFit is off".into(),
                            );
                        }
                        continue;
                    }
                    Item::Path(p) => {
                        if let Some(Paint::Image { asset: None, .. }) = &p.fill {
                            push(
                                "missing_asset",
                                &p.id,
                                "The picture's bytes are not in the deck".into(),
                            );
                        }
                        if p.effects.as_ref().is_some_and(|e| e.approximated) {
                            push(
                                "approximated",
                                &p.id,
                                "An effect is drawn approximately".into(),
                            );
                        }
                        let (mut w, mut h) = (0.0f64, 0.0f64);
                        for n in
                            p.d.split(|c: char| c.is_ascii_alphabetic())
                                .flat_map(|seg| {
                                    let v: Vec<f64> = seg
                                        .split_whitespace()
                                        .filter_map(|x| x.parse().ok())
                                        .collect();
                                    v.chunks(2)
                                        .filter(|c| c.len() == 2)
                                        .map(|c| (c[0], c[1]))
                                        .collect::<Vec<_>>()
                                })
                        {
                            w = w.max(n.0);
                            h = h.max(n.1);
                        }
                        (p.transform, w, h)
                    }
                    Item::Image(i) => {
                        if i.asset.is_none() {
                            push(
                                "missing_asset",
                                &i.id,
                                "The picture's bytes are not in the deck".into(),
                            );
                        }
                        (i.transform, i.width, i.height)
                    }
                    Item::Chart(f) | Item::Frame(f) => (f.transform, f.width, f.height),
                    Item::Group(_) => continue,
                };
                let c = corners(m, w, h);
                let outside = c.iter().all(|p| p.0 < 0.0)
                    || c.iter().all(|p| p.0 > sw)
                    || c.iter().all(|p| p.1 < 0.0)
                    || c.iter().all(|p| p.1 > sh);
                if outside {
                    push(
                        "off_slide",
                        item.id(),
                        "The object lies wholly outside the slide".into(),
                    );
                }
            }
        }
        Ok(out)
    }
}

/// A small-caps run's text in parts, each marked whether it is lowercase letters.
fn small_caps_parts(text: &str) -> Vec<(bool, String)> {
    let mut parts: Vec<(bool, String)> = Vec::new();
    for c in text.chars() {
        let lower = c.is_lowercase();
        match parts.last_mut() {
            Some((l, part)) if *l == lower => part.push(c),
            _ => parts.push((lower, c.to_string())),
        }
    }
    parts
}
