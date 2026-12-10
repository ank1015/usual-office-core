//! Shape properties (ECMA-376 Part 1, §20.1.2.2 and §20.1.8): the transform, fills, lines,
//! effects and 3D, as `a:spPr` and `p:spPr` hold them.

use crate::color::{Color, ColorHolder};
use crate::geometry::Geometry;
use crate::xml::{Empty, Raw};
use crate::{xml_choice, xml_element};

xml_element! {
    /// A point in EMU: `a:off`, `a:chOff`.
    pub struct Point {
        attrs { x: i64 = "x", y: i64 = "y" }
        children {}
    }
}

xml_element! {
    /// A size in EMU: `a:ext`, `a:chExt`.
    pub struct Size {
        attrs { cx: i64 = "cx", cy: i64 = "cy" }
        children {}
    }
}

xml_element! {
    /// `a:xfrm`: the box, its rotation (60,000ths of a degree) and flips, and for a group the
    /// space of its children.
    pub struct Transform {
        attrs { rot: i64 = "rot", flip_h: bool = "flipH", flip_v: bool = "flipV" }
        children {
            off: Option<Box<Point>> = one "a:off",
            ext: Option<Box<Size>> = one "a:ext",
            ch_off: Option<Box<Point>> = one "a:chOff",
            ch_ext: Option<Box<Size>> = one "a:chExt",
        }
    }
}

xml_element! {
    /// A rectangle relative to a box, in 1,000ths of a percent of each side: `a:fillRect`,
    /// `a:srcRect`, `a:fillToRect`, `a:tileRect`.
    pub struct RelativeRect {
        attrs { l: i64 = "l", t: i64 = "t", r: i64 = "r", b: i64 = "b" }
        children {}
    }
}

xml_element! {
    /// `a:gs`: a gradient stop at `pos` (1,000ths of a percent).
    pub struct GradientStop {
        attrs { pos: i64 = "pos" }
        children { color: Option<Box<Color>> = choice }
    }
}

xml_element! {
    pub struct GradientStops {
        attrs {}
        children { stops: Vec<GradientStop> = many "a:gs" }
    }
}

xml_element! {
    /// `a:lin`: a linear gradient's angle.
    pub struct LinearShade {
        attrs { ang: i64 = "ang", scaled: bool = "scaled" }
        children {}
    }
}

xml_element! {
    /// `a:path`: a radial, rectangular or shape gradient.
    pub struct PathShade {
        attrs { path: String = "path" }
        children { fill_to_rect: Option<Box<RelativeRect>> = one "a:fillToRect" }
    }
}

xml_choice! {
    pub enum Shade {
        Linear(LinearShade) = "a:lin",
        Path(PathShade) = "a:path",
    }
}

xml_element! {
    /// `a:gradFill`.
    pub struct GradientFill {
        attrs { flip: String = "flip", rot_with_shape: bool = "rotWithShape" }
        children {
            gs_lst: Option<Box<GradientStops>> = one "a:gsLst",
            shade: Option<Box<Shade>> = choice,
            tile_rect: Option<Box<RelativeRect>> = one "a:tileRect",
        }
    }
}

xml_element! {
    pub struct AlphaModFix {
        attrs { amt: i64 = "amt" }
        children {}
    }
}

xml_element! {
    pub struct Threshold {
        attrs { thresh: i64 = "thresh" }
        children {}
    }
}

xml_element! {
    pub struct Luminance {
        attrs { bright: i64 = "bright", contrast: i64 = "contrast" }
        children {}
    }
}

xml_element! {
    pub struct HslEffect {
        attrs { hue: i64 = "hue", sat: i64 = "sat", lum: i64 = "lum" }
        children {}
    }
}

xml_element! {
    pub struct TintEffect {
        attrs { hue: i64 = "hue", amt: i64 = "amt" }
        children {}
    }
}

xml_element! {
    /// `a:duotone`: two colours.
    pub struct Duotone {
        attrs {}
        children { colors: Vec<Color> = choices }
    }
}

xml_element! {
    /// `a:clrChange`: one colour made another, or transparent.
    pub struct ColorChange {
        attrs { use_a: bool = "useA" }
        children {
            from: Option<Box<ColorHolder>> = one "a:clrFrom",
            to: Option<Box<ColorHolder>> = one "a:clrTo",
        }
    }
}

xml_choice! {
    /// An effect on a picture's pixels, in `a:blip`.
    pub enum BlipEffect {
        AlphaBiLevel(Threshold) = "a:alphaBiLevel",
        AlphaModFix(AlphaModFix) = "a:alphaModFix",
        BiLevel(Threshold) = "a:biLevel",
        ColorChange(ColorChange) = "a:clrChange",
        Duotone(Duotone) = "a:duotone",
        Grayscale(Empty) = "a:grayscl",
        Hsl(HslEffect) = "a:hsl",
        Luminance(Luminance) = "a:lum",
        Tint(TintEffect) = "a:tint",
    }
    other Other
}

xml_element! {
    /// `a:blip`: the picture (`r:embed`, a relationship of the part) and its effects.
    pub struct Blip {
        attrs { embed: String = "r:embed", link: String = "r:link", cstate: String = "cstate" }
        children { effects: Vec<BlipEffect> = choices }
    }
}

xml_element! {
    pub struct Tile {
        attrs {
            tx: i64 = "tx", ty: i64 = "ty", sx: i64 = "sx", sy: i64 = "sy",
            flip: String = "flip", algn: String = "algn",
        }
        children {}
    }
}

xml_element! {
    pub struct Stretch {
        attrs {}
        children { fill_rect: Option<Box<RelativeRect>> = one "a:fillRect" }
    }
}

xml_choice! {
    pub enum FillMode {
        Tile(Tile) = "a:tile",
        Stretch(Stretch) = "a:stretch",
    }
}

xml_element! {
    /// `a:blipFill` and `p:blipFill`: a picture fill.
    pub struct BlipFill {
        attrs { dpi: u32 = "dpi", rot_with_shape: bool = "rotWithShape" }
        children {
            blip: Option<Box<Blip>> = one "a:blip",
            src_rect: Option<Box<RelativeRect>> = one "a:srcRect",
            mode: Option<Box<FillMode>> = choice,
        }
    }
}

xml_element! {
    /// `a:pattFill`.
    pub struct PatternFill {
        attrs { prst: String = "prst" }
        children {
            fg: Option<Box<ColorHolder>> = one "a:fgClr",
            bg: Option<Box<ColorHolder>> = one "a:bgClr",
        }
    }
}

xml_choice! {
    /// A fill (`EG_FillProperties`).
    pub enum Fill {
        None(Empty) = "a:noFill",
        Solid(ColorHolder) = "a:solidFill",
        Gradient(GradientFill) = "a:gradFill",
        Picture(BlipFill) = "a:blipFill",
        Pattern(PatternFill) = "a:pattFill",
        Group(Empty) = "a:grpFill",
    }
}

xml_element! {
    /// An element holding one fill: `a:uFill`, a table style's `a:fill`, `a:fillOverlay`.
    pub struct FillHolder {
        attrs {}
        children { fill: Option<Box<Fill>> = choice }
    }
}

xml_element! {
    pub struct PresetDash {
        attrs { val: String = "val" }
        children {}
    }
}

xml_element! {
    /// `a:ds`: a dash and the space after it, in 1,000ths of a percent of the line width.
    pub struct DashStop {
        attrs { d: i64 = "d", sp: i64 = "sp" }
        children {}
    }
}

xml_element! {
    pub struct CustomDash {
        attrs {}
        children { stops: Vec<DashStop> = many "a:ds" }
    }
}

xml_choice! {
    pub enum Dash {
        Preset(PresetDash) = "a:prstDash",
        Custom(CustomDash) = "a:custDash",
    }
}

xml_element! {
    pub struct Miter {
        attrs { lim: i64 = "lim" }
        children {}
    }
}

xml_choice! {
    pub enum LineJoin {
        Round(Empty) = "a:round",
        Bevel(Empty) = "a:bevel",
        Miter(Miter) = "a:miter",
    }
}

xml_element! {
    /// `a:headEnd`, `a:tailEnd`.
    pub struct LineEnd {
        attrs { kind: String = "type", w: String = "w", len: String = "len" }
        children {}
    }
}

xml_element! {
    /// `a:ln`: a line, its width in EMU.
    pub struct Line {
        attrs { w: i64 = "w", cap: String = "cap", cmpd: String = "cmpd", algn: String = "algn" }
        children {
            fill: Option<Box<Fill>> = choice,
            dash: Option<Box<Dash>> = choice,
            join: Option<Box<LineJoin>> = choice,
            head_end: Option<Box<LineEnd>> = one "a:headEnd",
            tail_end: Option<Box<LineEnd>> = one "a:tailEnd",
        }
    }
}

xml_element! {
    pub struct Blur {
        attrs { rad: i64 = "rad", grow: bool = "grow" }
        children {}
    }
}

xml_element! {
    pub struct FillOverlay {
        attrs { blend: String = "blend" }
        children { fill: Option<Box<Fill>> = choice }
    }
}

xml_element! {
    pub struct Glow {
        attrs { rad: i64 = "rad" }
        children { color: Option<Box<Color>> = choice }
    }
}

xml_element! {
    pub struct InnerShadow {
        attrs { blur_rad: i64 = "blurRad", dist: i64 = "dist", dir: i64 = "dir" }
        children { color: Option<Box<Color>> = choice }
    }
}

xml_element! {
    pub struct OuterShadow {
        attrs {
            blur_rad: i64 = "blurRad", dist: i64 = "dist", dir: i64 = "dir",
            sx: i64 = "sx", sy: i64 = "sy", kx: i64 = "kx", ky: i64 = "ky",
            algn: String = "algn", rot_with_shape: bool = "rotWithShape",
        }
        children { color: Option<Box<Color>> = choice }
    }
}

xml_element! {
    pub struct PresetShadow {
        attrs { prst: String = "prst", dist: i64 = "dist", dir: i64 = "dir" }
        children { color: Option<Box<Color>> = choice }
    }
}

xml_element! {
    pub struct Reflection {
        attrs {
            blur_rad: i64 = "blurRad", st_a: i64 = "stA", st_pos: i64 = "stPos",
            end_a: i64 = "endA", end_pos: i64 = "endPos", dist: i64 = "dist", dir: i64 = "dir",
            fade_dir: i64 = "fadeDir", sx: i64 = "sx", sy: i64 = "sy", kx: i64 = "kx",
            ky: i64 = "ky", algn: String = "algn", rot_with_shape: bool = "rotWithShape",
        }
        children {}
    }
}

xml_element! {
    pub struct SoftEdge {
        attrs { rad: i64 = "rad" }
        children {}
    }
}

xml_element! {
    /// `a:effectLst`: at most one of each effect, in this order.
    pub struct EffectList {
        attrs {}
        children {
            blur: Option<Box<Blur>> = one "a:blur",
            fill_overlay: Option<Box<FillOverlay>> = one "a:fillOverlay",
            glow: Option<Box<Glow>> = one "a:glow",
            inner_shadow: Option<Box<InnerShadow>> = one "a:innerShdw",
            outer_shadow: Option<Box<OuterShadow>> = one "a:outerShdw",
            preset_shadow: Option<Box<PresetShadow>> = one "a:prstShdw",
            reflection: Option<Box<Reflection>> = one "a:reflection",
            soft_edge: Option<Box<SoftEdge>> = one "a:softEdge",
        }
    }
}

xml_choice! {
    /// `EG_EffectProperties`: a list of effects, or a graph of them (kept as written).
    pub enum Effects {
        List(EffectList) = "a:effectLst",
        Dag(Raw) = "a:effectDag",
    }
}

xml_element! {
    /// `a:effect`: a table style's effects.
    pub struct EffectHolder {
        attrs {}
        children { effects: Option<Box<Effects>> = choice }
    }
}

xml_element! {
    /// `a:rot`: a 3D rotation.
    pub struct Rotation3d {
        attrs { lat: i64 = "lat", lon: i64 = "lon", rev: i64 = "rev" }
        children {}
    }
}

xml_element! {
    pub struct Camera {
        attrs { prst: String = "prst", fov: i64 = "fov", zoom: i64 = "zoom" }
        children { rot: Option<Box<Rotation3d>> = one "a:rot" }
    }
}

xml_element! {
    pub struct LightRig {
        attrs { rig: String = "rig", dir: String = "dir" }
        children { rot: Option<Box<Rotation3d>> = one "a:rot" }
    }
}

xml_element! {
    /// `a:scene3d`.
    pub struct Scene3d {
        attrs {}
        children {
            camera: Option<Box<Camera>> = one "a:camera",
            light_rig: Option<Box<LightRig>> = one "a:lightRig",
            backdrop: Option<Box<Raw>> = one "a:backdrop",
        }
    }
}

xml_element! {
    pub struct Bevel {
        attrs { w: i64 = "w", h: i64 = "h", prst: String = "prst" }
        children {}
    }
}

xml_element! {
    /// `a:sp3d`.
    pub struct Shape3d {
        attrs {
            z: i64 = "z", extrusion_h: i64 = "extrusionH", contour_w: i64 = "contourW",
            prst_material: String = "prstMaterial",
        }
        children {
            bevel_t: Option<Box<Bevel>> = one "a:bevelT",
            bevel_b: Option<Box<Bevel>> = one "a:bevelB",
            extrusion_clr: Option<Box<ColorHolder>> = one "a:extrusionClr",
            contour_clr: Option<Box<ColorHolder>> = one "a:contourClr",
        }
    }
}

xml_element! {
    /// `a:flatTx`.
    pub struct FlatText {
        attrs { z: i64 = "z" }
        children {}
    }
}

xml_element! {
    /// `p:spPr`, `a:spPr`: everything a shape draws with.
    pub struct ShapeProps {
        attrs { bw_mode: String = "bwMode" }
        children {
            xfrm: Option<Box<Transform>> = one "a:xfrm",
            geometry: Option<Box<Geometry>> = choice,
            fill: Option<Box<Fill>> = choice,
            ln: Option<Box<Line>> = one "a:ln",
            effects: Option<Box<Effects>> = choice,
            scene3d: Option<Box<Scene3d>> = one "a:scene3d",
            sp3d: Option<Box<Shape3d>> = one "a:sp3d",
        }
    }
}

xml_element! {
    /// `p:grpSpPr`: a group's transform, fill and effects.
    pub struct GroupProps {
        attrs { bw_mode: String = "bwMode" }
        children {
            xfrm: Option<Box<Transform>> = one "a:xfrm",
            fill: Option<Box<Fill>> = choice,
            effects: Option<Box<Effects>> = choice,
            scene3d: Option<Box<Scene3d>> = one "a:scene3d",
        }
    }
}

xml_element! {
    /// A reference into the theme's style matrix: `a:lnRef`, `a:fillRef`, `a:effectRef`.
    pub struct StyleRef {
        attrs { idx: u32 = "idx" }
        children { color: Option<Box<Color>> = choice }
    }
}

xml_element! {
    /// `a:fontRef`: `major`, `minor` or `none`.
    pub struct FontRef {
        attrs { idx: String = "idx" }
        children { color: Option<Box<Color>> = choice }
    }
}

xml_element! {
    /// `p:style`: a shape's references into the theme.
    pub struct ShapeStyle {
        attrs {}
        children {
            ln_ref: Option<Box<StyleRef>> = one "a:lnRef",
            fill_ref: Option<Box<StyleRef>> = one "a:fillRef",
            effect_ref: Option<Box<StyleRef>> = one "a:effectRef",
            font_ref: Option<Box<FontRef>> = one "a:fontRef",
        }
    }
}

xml_element! {
    /// The lock flags of `a:spLocks`, `a:picLocks`, `a:grpSpLocks`, `a:cxnSpLocks` and
    /// `a:graphicFrameLocks`.
    pub struct Locks {
        attrs {
            no_grp: bool = "noGrp", no_select: bool = "noSelect", no_rot: bool = "noRot",
            no_change_aspect: bool = "noChangeAspect", no_move: bool = "noMove",
            no_resize: bool = "noResize", no_edit_points: bool = "noEditPoints",
            no_adjust_handles: bool = "noAdjustHandles",
            no_change_arrowheads: bool = "noChangeArrowheads",
            no_change_shape_type: bool = "noChangeShapeType", no_text_edit: bool = "noTextEdit",
            no_crop: bool = "noCrop", no_ungrp: bool = "noUngrp", no_drilldown: bool = "noDrilldown",
        }
        children {}
    }
}

xml_element! {
    /// `a:snd`: a sound embedded in the part.
    pub struct Sound {
        attrs { embed: String = "r:embed", name: String = "name", built_in: bool = "builtIn" }
        children {}
    }
}

xml_element! {
    /// `a:hlinkClick`, `a:hlinkHover`, `a:hlinkMouseOver`: an action, its target a
    /// relationship (`r:id`) or an action URI (`ppaction://…`).
    pub struct Hyperlink {
        attrs {
            id: String = "r:id", invalid_url: String = "invalidUrl", action: String = "action",
            tgt_frame: String = "tgtFrame", tooltip: String = "tooltip", history: bool = "history",
            highlight_click: bool = "highlightClick", end_snd: bool = "endSnd",
        }
        children { snd: Option<Box<Sound>> = one "a:snd" }
    }
}

xml_element! {
    /// `p:cNvPr`, `a:cNvPr`: an object's `DrawingML` id, name, alt text and actions.
    pub struct NonVisual {
        attrs {
            id: u32 = "id", name: String = "name", descr: String = "descr", hidden: bool = "hidden",
            title: String = "title",
        }
        children {
            hlink_click: Option<Box<Hyperlink>> = one "a:hlinkClick",
            hlink_hover: Option<Box<Hyperlink>> = one "a:hlinkHover",
        }
    }
}

xml_element! {
    /// `a:stCxn`, `a:endCxn`: a connector's glue, by the shape's `DrawingML` id and its site.
    pub struct Connection {
        attrs { id: u32 = "id", idx: u32 = "idx" }
        children {}
    }
}
