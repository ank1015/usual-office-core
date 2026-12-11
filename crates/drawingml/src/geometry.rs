//! Shape geometry (ECMA-376 Part 1, §20.1.9): a preset by name with its adjust values, or custom
//! geometry with its own guides, handles, connection sites, text rectangle and paths, and the
//! evaluation of either at a size.
//!
//! A preset is custom geometry the standard defines (`presetShapeDefinitions.xml`), so both are
//! evaluated by the same code: [`presets`] holds the definitions, read with
//! [`parse_definitions`].

#![allow(
    clippy::many_single_char_names,
    clippy::cast_precision_loss,
    clippy::cast_sign_loss,
    clippy::too_many_lines
)]

use crate::xml::Empty;
use crate::{xml_choice, xml_element};
#[cfg(feature = "geometry-data")]
use std::collections::BTreeMap;
#[cfg(feature = "geometry-data")]
use std::sync::OnceLock;

xml_element! {
    /// `a:gd`: a guide, `name` = `fmla`.
    pub struct Guide {
        attrs { name: String = "name", fmla: String = "fmla" }
        children {}
    }
}

xml_element! {
    /// `a:avLst`, `a:gdLst`.
    pub struct GuideList {
        attrs {}
        children { guides: Vec<Guide> = many "a:gd" }
    }
}

xml_element! {
    /// A point whose coordinates are numbers or guide names: `a:pt`, `a:pos`.
    pub struct AdjPoint {
        attrs { x: String = "x", y: String = "y" }
        children {}
    }
}

xml_element! {
    pub struct XyHandle {
        attrs {
            gd_ref_x: String = "gdRefX", min_x: String = "minX", max_x: String = "maxX",
            gd_ref_y: String = "gdRefY", min_y: String = "minY", max_y: String = "maxY",
        }
        children { pos: Option<Box<AdjPoint>> = one "a:pos" }
    }
}

xml_element! {
    pub struct PolarHandle {
        attrs {
            gd_ref_r: String = "gdRefR", min_r: String = "minR", max_r: String = "maxR",
            gd_ref_ang: String = "gdRefAng", min_ang: String = "minAng", max_ang: String = "maxAng",
        }
        children { pos: Option<Box<AdjPoint>> = one "a:pos" }
    }
}

xml_choice! {
    pub enum AdjustHandle {
        Xy(XyHandle) = "a:ahXY",
        Polar(PolarHandle) = "a:ahPolar",
    }
}

xml_element! {
    pub struct AdjustHandles {
        attrs {}
        children { handles: Vec<AdjustHandle> = choices }
    }
}

xml_element! {
    /// `a:cxn`: a connection site, its angle a guide or number (60,000ths of a degree).
    pub struct ConnectionSite {
        attrs { ang: String = "ang" }
        children { pos: Option<Box<AdjPoint>> = one "a:pos" }
    }
}

xml_element! {
    pub struct ConnectionSites {
        attrs {}
        children { sites: Vec<ConnectionSite> = many "a:cxn" }
    }
}

xml_element! {
    /// `a:rect`: the text rectangle, by guides.
    pub struct GeomRect {
        attrs { l: String = "l", t: String = "t", r: String = "r", b: String = "b" }
        children {}
    }
}

xml_element! {
    /// The points of `a:moveTo`, `a:lnTo`, `a:quadBezTo` and `a:cubicBezTo`.
    pub struct PathPoints {
        attrs {}
        children { pts: Vec<AdjPoint> = many "a:pt" }
    }
}

xml_element! {
    /// `a:arcTo`: radii, start angle and sweep, numbers or guides.
    pub struct ArcTo {
        attrs { w_r: String = "wR", h_r: String = "hR", st_ang: String = "stAng", sw_ang: String = "swAng" }
        children {}
    }
}

xml_choice! {
    pub enum PathCommand {
        Close(Empty) = "a:close",
        MoveTo(PathPoints) = "a:moveTo",
        LineTo(PathPoints) = "a:lnTo",
        ArcTo(ArcTo) = "a:arcTo",
        QuadBezTo(PathPoints) = "a:quadBezTo",
        CubicBezTo(PathPoints) = "a:cubicBezTo",
    }
}

xml_element! {
    /// `a:path`: one path of a geometry, in its own `w` × `h` space when given.
    pub struct Path {
        attrs {
            w: i64 = "w", h: i64 = "h", fill: String = "fill", stroke: bool = "stroke",
            extrusion_ok: bool = "extrusionOk",
        }
        children { commands: Vec<PathCommand> = choices }
    }
}

xml_element! {
    pub struct PathList {
        attrs {}
        children { paths: Vec<Path> = many "a:path" }
    }
}

xml_element! {
    /// `a:custGeom`, and each preset's definition.
    pub struct CustomGeometry {
        attrs {}
        children {
            av_lst: Option<Box<GuideList>> = one "a:avLst",
            gd_lst: Option<Box<GuideList>> = one "a:gdLst",
            ah_lst: Option<Box<AdjustHandles>> = one "a:ahLst",
            cxn_lst: Option<Box<ConnectionSites>> = one "a:cxnLst",
            rect: Option<Box<GeomRect>> = one "a:rect",
            path_lst: Option<Box<PathList>> = one "a:pathLst",
        }
    }
}

xml_element! {
    /// `a:prstGeom`: a preset by name, with its adjust values.
    pub struct PresetGeometry {
        attrs { prst: String = "prst" }
        children { av_lst: Option<Box<GuideList>> = one "a:avLst" }
    }
}

xml_choice! {
    pub enum Geometry {
        Custom(CustomGeometry) = "a:custGeom",
        Preset(PresetGeometry) = "a:prstGeom",
    }
}

/// One segment of an evaluated path, in the shape's own coordinates (its box from 0, 0).
#[cfg(feature = "geometry-data")]
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Segment {
    MoveTo(f64, f64),
    LineTo(f64, f64),
    QuadTo(f64, f64, f64, f64),
    CubicTo(f64, f64, f64, f64, f64, f64),
    Close,
}

/// An evaluated path.
#[cfg(feature = "geometry-data")]
#[derive(Debug, Clone, PartialEq)]
pub struct Outline {
    /// `norm`, `lighten`, `lightenLess`, `darken`, `darkenLess` or `none`.
    pub fill: String,
    pub stroke: bool,
    pub segments: Vec<Segment>,
}

/// A geometry evaluated at a size.
#[cfg(feature = "geometry-data")]
#[derive(Debug, Clone, PartialEq)]
pub struct Evaluated {
    pub paths: Vec<Outline>,
    /// Left, top, right and bottom.
    pub text_rect: [f64; 4],
    /// Each site's point and angle in degrees.
    pub sites: Vec<(f64, f64, f64)>,
    /// Each adjust handle's point.
    pub handles: Vec<(f64, f64)>,
}

/// `DrawingML` angles are 60,000ths of a degree.
#[cfg(feature = "geometry-data")]
const DEG: f64 = 60_000.0;

/// The values of a geometry's guides at a size: built in, adjust values, then guides in order.
#[cfg(feature = "geometry-data")]
#[derive(Debug, Clone)]
pub struct Guides {
    values: BTreeMap<String, f64>,
}

#[cfg(feature = "geometry-data")]
impl Guides {
    /// The built-in guides for a `w` × `h` box.
    pub fn new(w: f64, h: f64) -> Self {
        let ss = w.min(h);
        let ls = w.max(h);
        let mut v = BTreeMap::new();
        let mut set = |k: &str, x: f64| {
            v.insert(k.to_owned(), x);
        };
        set("w", w);
        set("h", h);
        set("l", 0.0);
        set("t", 0.0);
        set("r", w);
        set("b", h);
        set("hc", w / 2.0);
        set("vc", h / 2.0);
        set("ss", ss);
        set("ls", ls);
        set("cd2", 10_800_000.0);
        set("cd4", 5_400_000.0);
        set("cd8", 2_700_000.0);
        set("3cd4", 16_200_000.0);
        set("3cd8", 8_100_000.0);
        set("5cd8", 13_500_000.0);
        set("7cd8", 18_900_000.0);
        for d in [2, 3, 4, 5, 6, 8, 10, 12, 32] {
            set(&format!("wd{d}"), w / f64::from(d));
            set(&format!("hd{d}"), h / f64::from(d));
        }
        for d in [2, 4, 6, 8, 16, 32] {
            set(&format!("ssd{d}"), ss / f64::from(d));
        }
        Self { values: v }
    }

    /// A guide's value, or a number written in place of one.
    pub fn get(&self, name: &str) -> f64 {
        self.values
            .get(name)
            .copied()
            .or_else(|| name.parse::<f64>().ok())
            .unwrap_or(0.0)
    }

    pub fn set(&mut self, name: &str, value: f64) {
        if let Some(slot) = self.values.get_mut(name) {
            *slot = value;
        } else {
            self.values.insert(name.to_owned(), value);
        }
    }

    /// Works out a formula (§20.1.9.11) and gives the guide its value.
    pub fn define(&mut self, name: &str, formula: &str) {
        let value = self.eval(formula);
        self.set(name, value);
    }

    /// A formula's value.
    pub fn eval(&self, formula: &str) -> f64 {
        let mut parts = formula.split_whitespace();
        let op = parts.next().unwrap_or("val");
        let a: Vec<f64> = parts.map(|p| self.get(p)).collect();
        let x = a.first().copied().unwrap_or(0.0);
        let y = a.get(1).copied().unwrap_or(0.0);
        let z = a.get(2).copied().unwrap_or(0.0);
        let rad = |v: f64| (v / DEG).to_radians();
        match op {
            "*/" => {
                if z == 0.0 {
                    0.0
                } else {
                    x * y / z
                }
            }
            "+-" => x + y - z,
            "+/" => {
                if z == 0.0 {
                    0.0
                } else {
                    (x + y) / z
                }
            }
            "?:" => {
                if x > 0.0 {
                    y
                } else {
                    z
                }
            }
            "abs" => x.abs(),
            "at2" => y.atan2(x).to_degrees() * DEG,
            "cat2" => x * z.atan2(y).cos(),
            "cos" => x * rad(y).cos(),
            "max" => x.max(y),
            "min" => x.min(y),
            "mod" => (x * x + y * y + z * z).sqrt(),
            "pin" => {
                if y < x {
                    x
                } else if y > z {
                    z
                } else {
                    y
                }
            }
            "sat2" => x * z.atan2(y).sin(),
            "sin" => x * rad(y).sin(),
            "sqrt" => x.max(0.0).sqrt(),
            "tan" => x * rad(y).tan(),
            _ => x,
        }
    }
}

#[cfg(feature = "geometry-data")]
fn adjusts(list: Option<&GuideList>) -> impl Iterator<Item = &Guide> {
    list.into_iter().flat_map(|l| l.guides.iter())
}

#[cfg(feature = "geometry-data")]
impl CustomGeometry {
    /// Evaluates it for a `w` × `h` box, with adjust values that replace its defaults.
    pub fn evaluate(&self, w: f64, h: f64, adjust: Option<&GuideList>) -> Evaluated {
        let mut g = Guides::new(w, h);
        for gd in adjusts(self.av_lst.as_deref()) {
            if let (Some(n), Some(f)) = (&gd.name, &gd.fmla) {
                g.define(n, f);
            }
        }
        for gd in adjusts(adjust) {
            if let (Some(n), Some(f)) = (&gd.name, &gd.fmla) {
                g.define(n, f);
            }
        }
        for gd in adjusts(self.gd_lst.as_deref()) {
            if let (Some(n), Some(f)) = (&gd.name, &gd.fmla) {
                g.define(n, f);
            }
        }
        let point = |p: &Option<Box<AdjPoint>>| match p.as_deref() {
            Some(p) => (
                g.get(p.x.as_deref().unwrap_or("0")),
                g.get(p.y.as_deref().unwrap_or("0")),
            ),
            None => (0.0, 0.0),
        };
        let text_rect = match &self.rect {
            Some(r) => [
                g.get(r.l.as_deref().unwrap_or("l")),
                g.get(r.t.as_deref().unwrap_or("t")),
                g.get(r.r.as_deref().unwrap_or("r")),
                g.get(r.b.as_deref().unwrap_or("b")),
            ],
            None => [0.0, 0.0, w, h],
        };
        let sites = self
            .cxn_lst
            .iter()
            .flat_map(|l| &l.sites)
            .map(|s| {
                let (x, y) = point(&s.pos);
                (x, y, g.get(s.ang.as_deref().unwrap_or("0")) / DEG)
            })
            .collect();
        let handles = self
            .ah_lst
            .iter()
            .flat_map(|l| &l.handles)
            .map(|h| match h {
                AdjustHandle::Xy(h) => point(&h.pos),
                AdjustHandle::Polar(h) => point(&h.pos),
            })
            .collect();
        let paths = self
            .path_lst
            .iter()
            .flat_map(|l| &l.paths)
            .map(|p| evaluate_path(p, &g, w, h))
            .collect();
        Evaluated {
            paths,
            text_rect,
            sites,
            handles,
        }
    }

    /// Builds the base guides (`Guides::new(w, h)` plus this geometry's default `av_lst`), which
    /// can be reused across many adjust samples.
    pub fn base_guides(&self, w: f64, h: f64) -> Guides {
        let mut g = Guides::new(w, h);
        for gd in adjusts(self.av_lst.as_deref()) {
            if let (Some(n), Some(f)) = (&gd.name, &gd.fmla) {
                g.define(n, f);
            }
        }
        g
    }

    /// Evaluates the geometry's guides starting from a pre-built `base` (built-in guides +
    /// default `av_lst`), overriding adjust values directly from `(name, value)` pairs without
    /// formatting or parsing `"val ..."` strings.
    pub fn evaluate_guides(&self, base: &Guides, adjust: &[(String, f64)]) -> Guides {
        let mut g = base.clone();
        for (name, val) in adjust {
            g.set(name, val.round());
        }
        for gd in adjusts(self.gd_lst.as_deref()) {
            if let (Some(n), Some(f)) = (&gd.name, &gd.fmla) {
                g.define(n, f);
            }
        }
        g
    }

    /// Evaluates a single adjust handle's `(x, y)` position without evaluating any paths or
    /// formatting `"val ..."` strings.
    pub fn evaluate_handle(
        &self,
        base: &Guides,
        adjust: &[(String, f64)],
        handle: usize,
    ) -> Option<(f64, f64)> {
        let h = self.ah_lst.as_deref()?.handles.get(handle)?;
        let g = self.evaluate_guides(base, adjust);
        let pos = match h {
            AdjustHandle::Xy(h) => h.pos.as_deref(),
            AdjustHandle::Polar(h) => h.pos.as_deref(),
        };
        Some(match pos {
            Some(p) => (
                g.get(p.x.as_deref().unwrap_or("0")),
                g.get(p.y.as_deref().unwrap_or("0")),
            ),
            None => (0.0, 0.0),
        })
    }
}

#[cfg(feature = "geometry-data")]
fn evaluate_path(path: &Path, g: &Guides, w: f64, h: f64) -> Outline {
    // A path's own space, when it gives one, is scaled to the box.
    let sx = match path.w {
        Some(pw) if pw > 0 => w / pw as f64,
        _ => 1.0,
    };
    let sy = match path.h {
        Some(ph) if ph > 0 => h / ph as f64,
        _ => 1.0,
    };
    let pt = |p: &AdjPoint| {
        (
            g.get(p.x.as_deref().unwrap_or("0")) * sx,
            g.get(p.y.as_deref().unwrap_or("0")) * sy,
        )
    };
    let mut segments = Vec::new();
    let mut at = (0.0, 0.0);
    let mut start = (0.0, 0.0);
    for c in &path.commands {
        match c {
            PathCommand::MoveTo(p) => {
                if let Some(p) = p.pts.first() {
                    at = pt(p);
                    start = at;
                    segments.push(Segment::MoveTo(at.0, at.1));
                }
            }
            PathCommand::LineTo(p) => {
                if let Some(p) = p.pts.first() {
                    at = pt(p);
                    segments.push(Segment::LineTo(at.0, at.1));
                }
            }
            PathCommand::QuadBezTo(p) => {
                if let [a, b, ..] = p.pts.as_slice() {
                    let (a, b) = (pt(a), pt(b));
                    segments.push(Segment::QuadTo(a.0, a.1, b.0, b.1));
                    at = b;
                }
            }
            PathCommand::CubicBezTo(p) => {
                if let [a, b, c, ..] = p.pts.as_slice() {
                    let (a, b, c) = (pt(a), pt(b), pt(c));
                    segments.push(Segment::CubicTo(a.0, a.1, b.0, b.1, c.0, c.1));
                    at = c;
                }
            }
            PathCommand::ArcTo(a) => {
                let get = |v: &Option<String>| g.get(v.as_deref().unwrap_or("0"));
                let wr = get(&a.w_r) * sx;
                let hr = get(&a.h_r) * sy;
                let st = get(&a.st_ang) / DEG;
                let sw = get(&a.sw_ang) / DEG;
                at = arc(&mut segments, at, wr, hr, st, sw);
            }
            PathCommand::Close(_) => {
                segments.push(Segment::Close);
                at = start;
            }
        }
    }
    Outline {
        fill: path.fill.clone().unwrap_or_else(|| "norm".into()),
        stroke: path.stroke.unwrap_or(true),
        segments,
    }
}

/// The parametric angle of an ellipse that is at a visual angle (degrees) from its centre:
/// `DrawingML`'s arc angles are the visual ones.
#[cfg(feature = "geometry-data")]
fn parametric(angle: f64, wr: f64, hr: f64) -> f64 {
    let a = angle.to_radians();
    (wr * a.sin()).atan2(hr * a.cos())
}

/// Appends an arc as cubic Béziers of at most a quarter turn each; gives its end.
#[cfg(feature = "geometry-data")]
fn arc(
    segments: &mut Vec<Segment>,
    from: (f64, f64),
    wr: f64,
    hr: f64,
    start: f64,
    sweep: f64,
) -> (f64, f64) {
    if wr == 0.0 || hr == 0.0 {
        return from;
    }
    let t0 = parametric(start, wr, hr);
    let t1 = parametric(start + sweep, wr, hr);
    // The parametric sweep keeps the visual sweep's direction and whole turns.
    let mut dt = t1 - t0;
    let turns = (sweep / 360.0).trunc();
    let tau = std::f64::consts::TAU;
    if sweep > 0.0 {
        while dt <= 0.0 {
            dt += tau;
        }
    } else if sweep < 0.0 {
        while dt >= 0.0 {
            dt -= tau;
        }
    }
    if sweep.abs() >= 360.0 {
        dt = tau * turns.signum() * turns.abs().max(1.0);
    } else if sweep == 0.0 {
        dt = 0.0;
    }
    let cx = from.0 - wr * t0.cos();
    let cy = from.1 - hr * t0.sin();
    let pieces = (dt.abs() / (tau / 4.0)).ceil().max(1.0) as usize;
    let step = dt / pieces as f64;
    let k = 4.0 / 3.0 * (step / 4.0).tan();
    let mut t = t0;
    let mut end = from;
    for _ in 0..pieces {
        let (s0, c0) = t.sin_cos();
        let (s1, c1) = (t + step).sin_cos();
        let p1 = (cx + wr * (c0 - k * s0), cy + hr * (s0 + k * c0));
        let p2 = (cx + wr * (c1 + k * s1), cy + hr * (s1 - k * c1));
        end = (cx + wr * c1, cy + hr * s1);
        segments.push(Segment::CubicTo(p1.0, p1.1, p2.0, p2.1, end.0, end.1));
        t += step;
    }
    end
}

/// Reads preset definitions as the standard publishes them (`presetShapeDefinitions.xml`): a
/// root whose children are each a preset by its name, holding custom geometry's elements.
///
/// # Errors
///
/// When the text is not XML.
#[cfg(feature = "geometry-data")]
pub fn parse_definitions(xml: &str) -> Result<BTreeMap<String, CustomGeometry>, String> {
    let root = usual_ooxml::tree::parse(xml)?;
    let cx = crate::xml::Cx::new(xml);
    Ok(root
        .elements()
        .map(|e| {
            (
                e.local.clone(),
                <CustomGeometry as crate::xml::XmlElement>::read(e, &cx),
            )
        })
        .collect())
}

mod packed {
    #![allow(clippy::unreadable_literal, dead_code)]
    include!(concat!(env!("OUT_DIR"), "/sizes.rs"));
    #[cfg(feature = "geometry-data")]
    pub const SHAPES: &[u8] = include_bytes!(concat!(env!("OUT_DIR"), "/shapes.deflate"));
    #[cfg(feature = "geometry-data")]
    pub const WARPS: &[u8] = include_bytes!(concat!(env!("OUT_DIR"), "/warps.deflate"));
}

/// Unpacks a deflated XML blob once into a static string.
#[cfg(feature = "geometry-data")]
fn inflate_xml(data: &[u8], size: usize) -> String {
    usual_base::inflate::inflate(data, size)
        .ok()
        .and_then(|b| String::from_utf8(b).ok())
        .unwrap_or_default()
}

#[cfg(feature = "geometry-data")]
fn shapes_xml() -> &'static str {
    static XML: OnceLock<String> = OnceLock::new();
    XML.get_or_init(|| inflate_xml(packed::SHAPES, packed::SHAPES_SIZE))
}

#[cfg(feature = "geometry-data")]
fn warps_xml() -> &'static str {
    static XML: OnceLock<String> = OnceLock::new();
    XML.get_or_init(|| inflate_xml(packed::WARPS, packed::WARPS_SIZE))
}

#[cfg(feature = "geometry-data")]
fn parse_single_preset(xml: &str, start: usize, end: usize) -> CustomGeometry {
    let slice = &xml[start..end];
    // Re-attach the DrawingML namespace that `build.rs` hoisted to the root element.
    let mut wrapped = String::with_capacity(slice.len() + 80);
    wrapped.push_str("<r xmlns=\"http://schemas.openxmlformats.org/drawingml/2006/main\">");
    wrapped.push_str(slice);
    wrapped.push_str("</r>");
    let Ok(root) = usual_ooxml::tree::parse(&wrapped) else {
        return CustomGeometry::default();
    };
    let cx = crate::xml::Cx::new(&wrapped);
    root.elements()
        .next()
        .map(|e| <CustomGeometry as crate::xml::XmlElement>::read(e, &cx))
        .unwrap_or_default()
}

/// Returns whether `name` is one of the 187 standard ECMA-376 preset geometries without inflating
/// or parsing any XML.
pub fn is_preset_name(name: &str) -> bool {
    packed::SHAPES_ENTRIES
        .binary_search_by_key(&name, |&(n, _, _)| n)
        .is_ok()
}

/// Returns whether `name` is one of the preset text warp names without inflating or parsing XML.
pub fn is_text_warp_name(name: &str) -> bool {
    packed::WARPS_ENTRIES
        .binary_search_by_key(&name, |&(n, _, _)| n)
        .is_ok()
}

/// Returns one preset geometry's definition, inflating and parsing ONLY that preset on first use.
#[cfg(feature = "geometry-data")]
pub fn preset(name: &str) -> Option<&'static CustomGeometry> {
    static CACHE: [OnceLock<CustomGeometry>; packed::SHAPES_COUNT] =
        [const { OnceLock::new() }; packed::SHAPES_COUNT];
    let idx = packed::SHAPES_ENTRIES
        .binary_search_by_key(&name, |&(n, _, _)| n)
        .ok()?;
    Some(CACHE[idx].get_or_init(|| {
        let (_, start, end) = packed::SHAPES_ENTRIES[idx];
        parse_single_preset(shapes_xml(), start, end)
    }))
}

/// Returns one preset text warp's definition, inflating and parsing ONLY that warp on first use.
#[cfg(feature = "geometry-data")]
pub fn text_warp(name: &str) -> Option<&'static CustomGeometry> {
    static CACHE: [OnceLock<CustomGeometry>; packed::WARPS_COUNT] =
        [const { OnceLock::new() }; packed::WARPS_COUNT];
    let idx = packed::WARPS_ENTRIES
        .binary_search_by_key(&name, |&(n, _, _)| n)
        .ok()?;
    Some(CACHE[idx].get_or_init(|| {
        let (_, start, end) = packed::WARPS_ENTRIES[idx];
        parse_single_preset(warps_xml(), start, end)
    }))
}

/// The 187 preset geometries of ECMA-376 (`presetShapeDefinitions.xml`, in `data/`), read once.
#[cfg(feature = "geometry-data")]
pub fn presets() -> &'static BTreeMap<String, CustomGeometry> {
    static PRESETS: OnceLock<BTreeMap<String, CustomGeometry>> = OnceLock::new();
    PRESETS.get_or_init(|| parse_definitions(shapes_xml()).unwrap_or_default())
}

/// The preset text warps (`presetTextWarpDefinitions.xml`), read once: each is a pair of paths,
/// the top and bottom lines text is bent between.
#[cfg(feature = "geometry-data")]
pub fn text_warps() -> &'static BTreeMap<String, CustomGeometry> {
    static WARPS: OnceLock<BTreeMap<String, CustomGeometry>> = OnceLock::new();
    WARPS.get_or_init(|| parse_definitions(warps_xml()).unwrap_or_default())
}

#[cfg(feature = "geometry-data")]
impl PresetGeometry {
    /// Its preset's definition, when the engine has it.
    pub fn definition(&self) -> Option<&'static CustomGeometry> {
        preset(self.prst.as_deref()?)
    }
}

#[cfg(feature = "geometry-data")]
impl Geometry {
    /// Evaluates it for a `w` × `h` box: `None` for a preset the engine does not have.
    pub fn evaluate(&self, w: f64, h: f64) -> Option<Evaluated> {
        match self {
            Geometry::Custom(c) => Some(c.evaluate(w, h, None)),
            Geometry::Preset(p) => Some(p.definition()?.evaluate(w, h, p.av_lst.as_deref())),
        }
    }
}

#[cfg(all(test, feature = "geometry-data"))]
mod tests {
    use super::*;

    #[test]
    fn formulas_and_paths_are_worked_out_as_drawingml_defines_them() {
        let g = Guides::new(200.0, 100.0);
        assert!((g.eval("*/ w 1 2") - 100.0).abs() < 1e-9);
        assert!((g.eval("pin 0 150 100") - 100.0).abs() < 1e-9);
        assert!((g.eval("at2 1 1") - 2_700_000.0).abs() < 1e-6);
        assert!((g.eval("cos 100 cd2") + 100.0).abs() < 1e-9);
        let xml = r#"<custGeom xmlns="http://schemas.openxmlformats.org/drawingml/2006/main"><avLst><gd name="adj" fmla="val 25000"/></avLst><gdLst><gd name="x1" fmla="*/ w adj 100000"/></gdLst><rect l="x1" t="t" r="r" b="b"/><pathLst><path><moveTo><pt x="0" y="0"/></moveTo><lnTo><pt x="x1" y="0"/></lnTo><arcTo wR="50" hR="50" stAng="cd4" swAng="cd2"/><close/></path></pathLst></custGeom>"#;
        let root = usual_ooxml::tree::parse(xml).unwrap();
        let geom =
            <CustomGeometry as crate::xml::XmlElement>::read(&root, &crate::xml::Cx::new(xml));
        let e = geom.evaluate(400.0, 200.0, None);
        assert!(
            e.text_rect
                .iter()
                .zip([100.0, 0.0, 400.0, 200.0])
                .all(|(a, b)| (a - b).abs() < 1e-9)
        );
        let segs = &e.paths[0].segments;
        assert_eq!(segs[1], Segment::LineTo(100.0, 0.0));
        // A half turn from the bottom of a circle of radius 50 ends at its top.
        let Segment::CubicTo(.., x, y) = segs[3] else {
            panic!("{segs:?}")
        };
        assert!(
            (x - 100.0).abs() < 1e-6 && (y + 100.0).abs() < 1e-6,
            "{x} {y}"
        );
    }

    #[test]
    fn preset_definitions_are_read_as_the_standard_writes_them() {
        // The form of presetShapeDefinitions.xml: unprefixed shape elements, DrawingML's
        // namespace declared on each list.
        let ns = "xmlns=\"http://schemas.openxmlformats.org/drawingml/2006/main\"";
        let xml = format!(
            "<presetShapeDefinitons><plaque><avLst {ns}><gd name=\"adj\" fmla=\"val 16667\"/></avLst>\
             <gdLst {ns}><gd name=\"x1\" fmla=\"*/ ss adj 100000\"/></gdLst>\
             <pathLst {ns}><path><moveTo><pt x=\"x1\" y=\"t\"/></moveTo><lnTo><pt x=\"r\" y=\"b\"/></lnTo><close/></path></pathLst>\
             </plaque></presetShapeDefinitons>"
        );
        let defs = parse_definitions(&xml).unwrap();
        let plaque = &defs["plaque"];
        let e = plaque.evaluate(600.0, 300.0, None);
        // x1 is the shorter side times the adjust value: 300 × 16 667 / 100 000.
        let Segment::MoveTo(x, y) = e.paths[0].segments[0] else {
            panic!("a move first")
        };
        assert!((x - 50.001).abs() < 1e-9 && y.abs() < 1e-9);
    }

    #[test]
    fn every_preset_evaluates_to_paths() {
        let all = presets();
        assert_eq!(all.len(), 187);
        for (name, geometry) in all {
            let e = geometry.evaluate(200.0, 100.0, None);
            assert!(!e.paths.is_empty(), "{name} has paths");
            for p in &e.paths {
                for s in &p.segments {
                    let finite = match *s {
                        Segment::MoveTo(x, y) | Segment::LineTo(x, y) => {
                            x.is_finite() && y.is_finite()
                        }
                        Segment::QuadTo(a, b, c, d) => [a, b, c, d].iter().all(|v| v.is_finite()),
                        Segment::CubicTo(a, b, c, d, e, f) => {
                            [a, b, c, d, e, f].iter().all(|v| v.is_finite())
                        }
                        Segment::Close => true,
                    };
                    assert!(finite, "{name} evaluates to finite points");
                }
            }
        }
        assert!(text_warps().contains_key("textArchUp"));
        assert!(is_preset_name("rect"));
        assert!(!is_preset_name("notAShape"));
        for (name, geometry) in all {
            assert!(is_preset_name(name), "{name} in SHAPE_ENTRIES");
            assert_eq!(preset(name), Some(geometry), "{name} matches lazy parse");
        }
        for (name, warp) in text_warps() {
            assert!(is_text_warp_name(name), "{name} in WARP_ENTRIES");
            assert_eq!(
                text_warp(name),
                Some(warp),
                "{name} matches lazy warp parse"
            );
        }
    }
}
