//! Text (ECMA-376 Part 1, §21.1.2): a body's properties, its list style, and paragraphs of runs,
//! line breaks and fields, with character and paragraph properties.

use crate::color::{Color, ColorHolder};
use crate::geometry::GuideList;
use crate::props::{Blip, Effects, Fill, FillHolder, FlatText, Hyperlink, Line, Scene3d, Shape3d};
use crate::xml::{Empty, Text};
use crate::{xml_choice, xml_element};

xml_element! {
    /// `a:prstTxWarp`: one of the text warps, with its adjust values.
    pub struct TextWarp {
        attrs { prst: String = "prst" }
        children { av_lst: Option<Box<GuideList>> = one "a:avLst" }
    }
}

#[cfg(feature = "geometry-data")]
impl TextWarp {
    /// Its preset's definition (`textArchUp`, `textWave1`, …), when the engine has it.
    pub fn definition(&self) -> Option<&'static crate::geometry::CustomGeometry> {
        crate::geometry::text_warp(self.prst.as_deref()?)
    }
}

xml_element! {
    /// `a:normAutofit`: shrink on overflow, as last worked out.
    pub struct NormalAutofit {
        attrs { font_scale: i64 = "fontScale", ln_spc_reduction: i64 = "lnSpcReduction" }
        children {}
    }
}

xml_choice! {
    pub enum Autofit {
        None(Empty) = "a:noAutofit",
        Normal(NormalAutofit) = "a:normAutofit",
        Shape(Empty) = "a:spAutoFit",
    }
}

xml_element! {
    /// `a:bodyPr`: insets (EMU), anchor, wrap, columns, vertical text, `AutoFit` and warp.
    pub struct BodyProps {
        attrs {
            rot: i64 = "rot", spc_first_last_para: bool = "spcFirstLastPara",
            vert_overflow: String = "vertOverflow", horz_overflow: String = "horzOverflow",
            vert: String = "vert", wrap: String = "wrap",
            l_ins: i64 = "lIns", t_ins: i64 = "tIns", r_ins: i64 = "rIns", b_ins: i64 = "bIns",
            num_col: i32 = "numCol", spc_col: i64 = "spcCol", rtl_col: bool = "rtlCol",
            from_word_art: bool = "fromWordArt", anchor: String = "anchor",
            anchor_ctr: bool = "anchorCtr", force_aa: bool = "forceAA", upright: bool = "upright",
            compat_ln_spc: bool = "compatLnSpc",
        }
        children {
            warp: Option<Box<TextWarp>> = one "a:prstTxWarp",
            autofit: Option<Box<Autofit>> = choice,
            scene3d: Option<Box<Scene3d>> = one "a:scene3d",
            sp3d: Option<Box<Shape3d>> = one "a:sp3d",
            flat_tx: Option<Box<FlatText>> = one "a:flatTx",
        }
    }
}

xml_element! {
    /// `a:spcPct` (1,000ths of a percent) or `a:spcPts` (100ths of a point).
    pub struct SpacingValue {
        attrs { val: i64 = "val" }
        children {}
    }
}

xml_choice! {
    pub enum SpacingKind {
        Percent(SpacingValue) = "a:spcPct",
        Points(SpacingValue) = "a:spcPts",
    }
}

xml_element! {
    /// `a:lnSpc`, `a:spcBef`, `a:spcAft`.
    pub struct Spacing {
        attrs {}
        children { value: Option<Box<SpacingKind>> = choice }
    }
}

xml_choice! {
    pub enum BulletColor {
        FollowText(Empty) = "a:buClrTx",
        Color(ColorHolder) = "a:buClr",
    }
}

xml_element! {
    pub struct BulletSizeValue {
        attrs { val: i64 = "val" }
        children {}
    }
}

xml_choice! {
    pub enum BulletSize {
        FollowText(Empty) = "a:buSzTx",
        Percent(BulletSizeValue) = "a:buSzPct",
        Points(BulletSizeValue) = "a:buSzPts",
    }
}

xml_element! {
    /// `a:latin`, `a:ea`, `a:cs`, `a:sym`, `a:buFont`: a font by its family name, or a theme font
    /// (`+mj-lt`, `+mn-ea`, …).
    pub struct TextFont {
        attrs {
            typeface: String = "typeface", panose: String = "panose",
            pitch_family: i32 = "pitchFamily", charset: i32 = "charset",
        }
        children {}
    }
}

xml_choice! {
    pub enum BulletFont {
        FollowText(Empty) = "a:buFontTx",
        Font(TextFont) = "a:buFont",
    }
}

xml_element! {
    pub struct AutoNumber {
        attrs { kind: String = "type", start_at: i32 = "startAt" }
        children {}
    }
}

xml_element! {
    pub struct BulletChar {
        attrs { char: String = "char" }
        children {}
    }
}

xml_element! {
    pub struct BulletPicture {
        attrs {}
        children { blip: Option<Box<Blip>> = one "a:blip" }
    }
}

xml_choice! {
    pub enum Bullet {
        None(Empty) = "a:buNone",
        Number(AutoNumber) = "a:buAutoNum",
        Char(BulletChar) = "a:buChar",
        Picture(BulletPicture) = "a:buBlip",
    }
}

xml_element! {
    /// `a:tab`: a tab stop at `pos` (EMU).
    pub struct TabStop {
        attrs { pos: i64 = "pos", algn: String = "algn" }
        children {}
    }
}

xml_element! {
    pub struct TabStops {
        attrs {}
        children { tabs: Vec<TabStop> = many "a:tab" }
    }
}

xml_choice! {
    pub enum UnderlineLine {
        FollowText(Empty) = "a:uLnTx",
        Line(Line) = "a:uLn",
    }
}

xml_choice! {
    pub enum UnderlineFill {
        FollowText(Empty) = "a:uFillTx",
        Fill(FillHolder) = "a:uFill",
    }
}

xml_element! {
    pub struct BoolValue {
        attrs { val: bool = "val" }
        children {}
    }
}

xml_element! {
    /// `a:rPr`, `a:defRPr`, `a:endParaRPr`: character properties. `sz` is in 100ths of a point,
    /// `spc` in 100ths of a point, `baseline` in 1,000ths of a percent.
    pub struct RunProps {
        attrs {
            kumimoji: bool = "kumimoji", lang: String = "lang", alt_lang: String = "altLang",
            sz: i64 = "sz", b: bool = "b", i: bool = "i", u: String = "u", strike: String = "strike",
            kern: i64 = "kern", cap: String = "cap", spc: i64 = "spc", normalize_h: bool = "normalizeH",
            baseline: i64 = "baseline", no_proof: bool = "noProof", dirty: bool = "dirty",
            err: bool = "err", smt_clean: bool = "smtClean", smt_id: u32 = "smtId", bmk: String = "bmk",
        }
        children {
            ln: Option<Box<Line>> = one "a:ln",
            fill: Option<Box<Fill>> = choice,
            effects: Option<Box<Effects>> = choice,
            highlight: Option<Box<ColorHolder>> = one "a:highlight",
            u_ln: Option<Box<UnderlineLine>> = choice,
            u_fill: Option<Box<UnderlineFill>> = choice,
            latin: Option<Box<TextFont>> = one "a:latin",
            ea: Option<Box<TextFont>> = one "a:ea",
            cs: Option<Box<TextFont>> = one "a:cs",
            sym: Option<Box<TextFont>> = one "a:sym",
            hlink_click: Option<Box<Hyperlink>> = one "a:hlinkClick",
            hlink_mouse_over: Option<Box<Hyperlink>> = one "a:hlinkMouseOver",
            rtl: Option<Box<BoolValue>> = one "a:rtl",
        }
    }
}

xml_element! {
    /// `a:pPr`, `a:lvl1pPr` to `a:lvl9pPr`, `a:defPPr`: paragraph properties, with the
    /// character properties of a level's runs in `def_rpr`. Lengths are EMU; `lvl` is 0 to 8.
    pub struct ParaProps {
        attrs {
            mar_l: i64 = "marL", mar_r: i64 = "marR", lvl: i32 = "lvl", indent: i64 = "indent",
            algn: String = "algn", def_tab_sz: i64 = "defTabSz", rtl: bool = "rtl",
            ea_ln_brk: bool = "eaLnBrk", font_algn: String = "fontAlgn",
            latin_ln_brk: bool = "latinLnBrk", hanging_punct: bool = "hangingPunct",
        }
        children {
            ln_spc: Option<Box<Spacing>> = one "a:lnSpc",
            spc_bef: Option<Box<Spacing>> = one "a:spcBef",
            spc_aft: Option<Box<Spacing>> = one "a:spcAft",
            bu_color: Option<Box<BulletColor>> = choice,
            bu_size: Option<Box<BulletSize>> = choice,
            bu_font: Option<Box<BulletFont>> = choice,
            bullet: Option<Box<Bullet>> = choice,
            tab_lst: Option<Box<TabStops>> = one "a:tabLst",
            def_rpr: Option<Box<RunProps>> = one "a:defRPr",
        }
    }
}

impl ParaProps {
    /// Takes what it does not set from `from`, and the character properties of its runs too.
    pub fn inherit_deep(&mut self, from: &Self) {
        let own = self.def_rpr.take();
        self.inherit(from);
        if let Some(mut own) = own {
            if let Some(f) = &from.def_rpr {
                own.inherit(f);
            }
            self.def_rpr = Some(own);
        }
    }
}

xml_element! {
    /// `a:lstStyle`, `p:titleStyle`, `p:bodyStyle`, `p:otherStyle`, `p:notesStyle`,
    /// `p:defaultTextStyle`: paragraph properties by level.
    pub struct ListStyle {
        attrs {}
        children {
            def: Option<Box<ParaProps>> = one "a:defPPr",
            lvl1: Option<Box<ParaProps>> = one "a:lvl1pPr",
            lvl2: Option<Box<ParaProps>> = one "a:lvl2pPr",
            lvl3: Option<Box<ParaProps>> = one "a:lvl3pPr",
            lvl4: Option<Box<ParaProps>> = one "a:lvl4pPr",
            lvl5: Option<Box<ParaProps>> = one "a:lvl5pPr",
            lvl6: Option<Box<ParaProps>> = one "a:lvl6pPr",
            lvl7: Option<Box<ParaProps>> = one "a:lvl7pPr",
            lvl8: Option<Box<ParaProps>> = one "a:lvl8pPr",
            lvl9: Option<Box<ParaProps>> = one "a:lvl9pPr",
        }
    }
}

impl ListStyle {
    /// The properties of a level, 1 to 9.
    pub fn level(&self, level: u8) -> Option<&ParaProps> {
        match level {
            1 => self.lvl1.as_deref(),
            2 => self.lvl2.as_deref(),
            3 => self.lvl3.as_deref(),
            4 => self.lvl4.as_deref(),
            5 => self.lvl5.as_deref(),
            6 => self.lvl6.as_deref(),
            7 => self.lvl7.as_deref(),
            8 => self.lvl8.as_deref(),
            9 => self.lvl9.as_deref(),
            _ => None,
        }
    }
}

xml_element! {
    /// `a:r`: a run of text.
    pub struct RunElement {
        attrs {}
        children {
            r_pr: Option<Box<RunProps>> = one "a:rPr",
            t: Option<Box<Text>> = one "a:t",
        }
    }
}

xml_element! {
    /// `a:br`: a line break.
    pub struct BreakElement {
        attrs {}
        children { r_pr: Option<Box<RunProps>> = one "a:rPr" }
    }
}

xml_element! {
    /// `a:fld`: a field (`slidenum`, `datetime1`, …) with its stored text.
    pub struct FieldElement {
        attrs { id: String = "id", kind: String = "type" }
        children {
            r_pr: Option<Box<RunProps>> = one "a:rPr",
            p_pr: Option<Box<ParaProps>> = one "a:pPr",
            t: Option<Box<Text>> = one "a:t",
        }
    }
}

xml_choice! {
    pub enum TextRun {
        Run(RunElement) = "a:r",
        Break(BreakElement) = "a:br",
        Field(Box<FieldElement>) = "a:fld",
    }
    other Other
}

xml_element! {
    /// `a:p`.
    pub struct Paragraph {
        attrs {}
        children {
            p_pr: Option<Box<ParaProps>> = one "a:pPr",
            runs: Vec<TextRun> = choices,
            end_para_rpr: Option<Box<RunProps>> = one "a:endParaRPr",
        }
    }
}

xml_element! {
    /// `p:txBody`, `a:txBody`.
    pub struct TextBody {
        attrs {}
        children {
            body_pr: Option<Box<BodyProps>> = one "a:bodyPr",
            lst_style: Option<Box<ListStyle>> = one "a:lstStyle",
            paragraphs: Vec<Paragraph> = many "a:p",
        }
    }
}

/// A line break in plain text.
pub const LINE_BREAK: char = '\u{000b}';
/// A field in plain text.
pub const FIELD: char = '\u{fffc}';

impl Paragraph {
    /// Its level, 1 to 9.
    pub fn level(&self) -> u8 {
        self.p_pr
            .as_ref()
            .and_then(|p| p.lvl)
            .map_or(1, |l| u8::try_from(l.clamp(0, 8) + 1).unwrap_or(1))
    }

    /// Its plain text: line breaks as U+000B and each field as U+FFFC.
    pub fn plain_text(&self) -> String {
        let mut out = String::new();
        for r in &self.runs {
            match r {
                TextRun::Run(r) => {
                    if let Some(t) = &r.t {
                        out.push_str(&t.text);
                    }
                }
                TextRun::Break(_) => out.push(LINE_BREAK),
                TextRun::Field(_) => out.push(FIELD),
                TextRun::Other(_) => {}
            }
        }
        out
    }
}

impl TextBody {
    /// Its plain text, paragraphs joined by `\n`.
    pub fn plain_text(&self) -> String {
        self.paragraphs
            .iter()
            .map(Paragraph::plain_text)
            .collect::<Vec<_>>()
            .join("\n")
    }

    /// Whether it has no text at all.
    pub fn is_empty(&self) -> bool {
        self.paragraphs.iter().all(|p| {
            p.runs.iter().all(|r| match r {
                TextRun::Run(r) => r.t.as_ref().is_none_or(|t| t.text.is_empty()),
                _ => false,
            })
        })
    }
}

/// A colour of text: its fill's solid colour, when it has one.
pub fn solid_color(props: &RunProps) -> Option<&Color> {
    match props.fill.as_deref() {
        Some(Fill::Solid(h)) => h.color.as_deref(),
        _ => None,
    }
}
