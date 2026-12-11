//! A new deck (SLIDES-MODEL-001) in the Usual theme (SLIDES-THEME-007): its parts are written
//! here as `PowerPoint` would write them, zipped, and opened like any file, so a new deck is
//! exactly what saving and opening it gives.

#![allow(
    clippy::too_many_lines,
    clippy::format_collect,
    clippy::struct_field_names
)]

use crate::Error;
use crate::model::{Deck, Layout, Master, NotesSize, Package, Part, Rel, Slide, SlideSize, Theme};
use crate::pml::{
    CorePropsXml, IdEntry, LayoutXml, MasterXml, PresentationPropsXml, PresentationXml, SlideXml,
};
use std::collections::BTreeMap;
use std::fmt::Write as _;
use std::sync::{Arc, OnceLock};
use usual_drawingml::table::TableStyleList;
use usual_drawingml::theme::ThemeXml;
use usual_drawingml::xml::{Cx, Kept, XmlElement};

/// The size of a new deck.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum NewSize {
    /// 1280 × 720 px, 16:9.
    Widescreen,
    /// 960 × 720 px, 4:3.
    Standard,
    /// Any size, in pixels.
    Custom { width: f64, height: f64 },
}

const A: &str = "http://schemas.openxmlformats.org/drawingml/2006/main";
const R: &str = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const P: &str = "http://schemas.openxmlformats.org/presentationml/2006/main";
const DECL: &str = "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\r\n";
const PML: &str = "xmlns:a=\"http://schemas.openxmlformats.org/drawingml/2006/main\" xmlns:r=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships\" xmlns:p=\"http://schemas.openxmlformats.org/presentationml/2006/main\"";
const RT: &str = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/";
const CT: &str = "application/vnd.openxmlformats-officedocument.presentationml.";

/// The slide size in EMU, a placement scaled from 16:9 to it.
struct Frame {
    cx: i64,
    cy: i64,
}

impl Frame {
    fn xfrm(&self, b: [i64; 4]) -> String {
        let sx = |v: i64| (i128::from(v) * i128::from(self.cx) / 12_192_000) as i64;
        let sy = |v: i64| (i128::from(v) * i128::from(self.cy) / 6_858_000) as i64;
        format!(
            "<a:xfrm><a:off x=\"{}\" y=\"{}\"/><a:ext cx=\"{}\" cy=\"{}\"/></a:xfrm>",
            sx(b[0]),
            sy(b[1]),
            sx(b[2]),
            sy(b[3])
        )
    }
}

fn theme(name: &str) -> String {
    let colors = [
        (
            "dk1",
            "<a:sysClr val=\"windowText\" lastClr=\"000000\"/>".to_owned(),
        ),
        (
            "lt1",
            "<a:sysClr val=\"window\" lastClr=\"FFFFFF\"/>".to_owned(),
        ),
        ("dk2", rgb("1F2A44")),
        ("lt2", rgb("EEF1F4")),
        ("accent1", rgb("2F6FB0")),
        ("accent2", rgb("E07A3F")),
        ("accent3", rgb("3E9C6E")),
        ("accent4", rgb("8A5CC2")),
        ("accent5", rgb("D4A72C")),
        ("accent6", rgb("C2475A")),
        ("hlink", rgb("1F6FD1")),
        ("folHlink", rgb("7A4E9E")),
    ];
    let mut scheme = String::new();
    for (n, c) in colors {
        let _ = write!(scheme, "<a:{n}>{c}</a:{n}>");
    }
    let fonts = |tag: &str, latin: &str, panose: &str, scripts: &[(&str, &str)]| {
        let mut s = format!(
            "<a:{tag}><a:latin typeface=\"{latin}\" panose=\"{panose}\"/><a:ea typeface=\"\"/><a:cs typeface=\"\"/>"
        );
        for (script, face) in scripts {
            let _ = write!(s, "<a:font script=\"{script}\" typeface=\"{face}\"/>");
        }
        let _ = write!(s, "</a:{tag}>");
        s
    };
    let major = fonts(
        "majorFont",
        "Calibri Light",
        "020F0302020204030204",
        &[
            ("Jpan", "游ゴシック Light"),
            ("Hang", "맑은 고딕"),
            ("Hans", "等线 Light"),
            ("Hant", "新細明體"),
            ("Arab", "Times New Roman"),
            ("Hebr", "Times New Roman"),
            ("Thai", "Angsana New"),
        ],
    );
    let minor = fonts(
        "minorFont",
        "Calibri",
        "020F0502020204030204",
        &[
            ("Jpan", "游ゴシック"),
            ("Hang", "맑은 고딕"),
            ("Hans", "等线"),
            ("Hant", "新細明體"),
            ("Arab", "Arial"),
            ("Hebr", "Arial"),
            ("Thai", "Cordia New"),
        ],
    );
    let ph = |mods: &str| format!("<a:schemeClr val=\"phClr\">{mods}</a:schemeClr>");
    let solid = |mods: &str| format!("<a:solidFill>{}</a:solidFill>", ph(mods));
    let grad = |a: &str, b: &str| {
        format!(
            "<a:gradFill rotWithShape=\"1\"><a:gsLst><a:gs pos=\"0\">{}</a:gs><a:gs pos=\"100000\">{}</a:gs></a:gsLst><a:lin ang=\"5400000\" scaled=\"0\"/></a:gradFill>",
            ph(a),
            ph(b)
        )
    };
    let line = |w: u32| {
        format!(
            "<a:ln w=\"{w}\" cap=\"flat\" cmpd=\"sng\" algn=\"ctr\">{}<a:prstDash val=\"solid\"/><a:miter lim=\"800000\"/></a:ln>",
            solid("")
        )
    };
    format!(
        "{DECL}<a:theme xmlns:a=\"{A}\" name=\"{name}\"><a:themeElements><a:clrScheme name=\"{name}\">{scheme}</a:clrScheme>\
         <a:fontScheme name=\"{name}\">{major}{minor}</a:fontScheme><a:fmtScheme name=\"{name}\">\
         <a:fillStyleLst>{}{}{}</a:fillStyleLst><a:lnStyleLst>{}{}{}</a:lnStyleLst>\
         <a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle>\
         <a:effectStyle><a:effectLst><a:outerShdw blurRad=\"38100\" dist=\"19050\" dir=\"5400000\" algn=\"ctr\" rotWithShape=\"0\"><a:srgbClr val=\"000000\"><a:alpha val=\"35000\"/></a:srgbClr></a:outerShdw></a:effectLst></a:effectStyle></a:effectStyleLst>\
         <a:bgFillStyleLst>{}{}{}</a:bgFillStyleLst></a:fmtScheme></a:themeElements><a:objectDefaults/><a:extraClrSchemeLst/></a:theme>",
        solid(""),
        grad(
            "<a:tint val=\"60000\"/><a:satMod val=\"110000\"/>",
            "<a:shade val=\"95000\"/>"
        ),
        grad(
            "<a:tint val=\"90000\"/>",
            "<a:shade val=\"70000\"/><a:satMod val=\"120000\"/>"
        ),
        line(9525),
        line(19050),
        line(28575),
        solid(""),
        solid("<a:tint val=\"92000\"/><a:satMod val=\"120000\"/>"),
        grad(
            "<a:tint val=\"95000\"/>",
            "<a:shade val=\"80000\"/><a:satMod val=\"120000\"/>"
        ),
    )
}

fn rgb(hex: &str) -> String {
    format!("<a:srgbClr val=\"{hex}\"/>")
}

/// A paragraph of prompt text, at a level from 1.
fn para(text: &str, level: u8) -> String {
    let ppr = if level > 1 {
        format!("<a:pPr lvl=\"{}\"/>", level - 1)
    } else {
        String::new()
    };
    if text.is_empty() {
        return format!("<a:p>{ppr}<a:endParaRPr lang=\"en-US\"/></a:p>");
    }
    format!("<a:p>{ppr}<a:r><a:rPr lang=\"en-US\"/><a:t>{text}</a:t></a:r></a:p>")
}

fn field(kind: &str, text: &str) -> String {
    format!(
        "<a:p><a:fld id=\"{}\" type=\"{kind}\"><a:rPr lang=\"en-US\"/><a:t>{text}</a:t></a:fld><a:endParaRPr lang=\"en-US\"/></a:p>",
        match kind {
            "slidenum" => "{B6F15528-21DE-4FAA-801E-634DDDAF4B2B}",
            _ => "{3FB5D7C8-9F0E-4E1F-9A53-5D6E25C1B0D2}",
        }
    )
}

const TITLE_PROMPT: &str = "Click to edit Master title style";
const TEXT_PROMPT: &str = "Click to edit Master text styles";

fn levels_prompt() -> String {
    [
        TEXT_PROMPT,
        "Second level",
        "Third level",
        "Fourth level",
        "Fifth level",
    ]
    .iter()
    .zip(1..)
    .map(|(t, l)| para(t, l))
    .collect()
}

/// A placeholder shape.
struct Ph<'a> {
    /// `p:ph`'s attributes.
    ph: &'a str,
    name: &'a str,
    xfrm: Option<[i64; 4]>,
    body: &'a str,
    levels: String,
    paras: String,
}

fn shape(id: u32, p: &Ph<'_>, frame: &Frame, geometry: bool) -> String {
    let xfrm = p.xfrm.map(|b| frame.xfrm(b)).unwrap_or_default();
    let geom = if geometry {
        "<a:prstGeom prst=\"rect\"><a:avLst/></a:prstGeom>"
    } else {
        ""
    };
    let lst = if p.levels.is_empty() {
        "<a:lstStyle/>".to_owned()
    } else {
        format!("<a:lstStyle>{}</a:lstStyle>", p.levels)
    };
    format!(
        "<p:sp><p:nvSpPr><p:cNvPr id=\"{id}\" name=\"{}\"/><p:cNvSpPr><a:spLocks noGrp=\"1\"/></p:cNvSpPr><p:nvPr><p:ph {}/></p:nvPr></p:nvSpPr>\
         <p:spPr>{xfrm}{geom}</p:spPr><p:txBody><a:bodyPr{}/>{lst}{}</p:txBody></p:sp>",
        p.name, p.ph, p.body, p.paras
    )
}

fn tree(shapes: &str) -> String {
    format!(
        "<p:spTree><p:nvGrpSpPr><p:cNvPr id=\"1\" name=\"\"/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x=\"0\" y=\"0\"/><a:ext cx=\"0\" cy=\"0\"/><a:chOff x=\"0\" y=\"0\"/><a:chExt cx=\"0\" cy=\"0\"/></a:xfrm></p:grpSpPr>{shapes}</p:spTree>"
    )
}

/// Levels 1 to 9 with the given sizes (points) and paragraph attributes, without bullets.
fn plain_levels(sizes: [u32; 4], ppr: &str, rpr_children: &str, bold: bool) -> String {
    let mut out = String::new();
    for i in 0..9u32 {
        let sz = sizes[(i as usize).min(3)] * 100;
        let b = if bold { " b=\"1\"" } else { "" };
        let _ = write!(
            out,
            "<a:lvl{n}pPr marL=\"{}\" indent=\"0\"{ppr}><a:buNone/><a:defRPr sz=\"{sz}\"{b}>{rpr_children}</a:defRPr></a:lvl{n}pPr>",
            i * 457_200,
            n = i + 1
        );
    }
    out
}

fn sized_levels(sizes: [u32; 4]) -> String {
    (0..9usize)
        .map(|i| {
            format!(
                "<a:lvl{n}pPr><a:defRPr sz=\"{}\"/></a:lvl{n}pPr>",
                sizes[i.min(3)] * 100,
                n = i + 1
            )
        })
        .collect()
}

fn one_level(ppr: &str, sz: u32) -> String {
    format!(
        "<a:lvl1pPr{ppr}><a:defRPr sz=\"{}\"/></a:lvl1pPr>",
        sz * 100
    )
}

fn footers(next: &mut u32, frame: &Frame) -> String {
    let mut out = String::new();
    for (ph, name, paras) in [
        (
            "type=\"dt\" sz=\"half\" idx=\"10\"",
            "Date Placeholder",
            field("datetimeFigureOut", "12/9/2026"),
        ),
        (
            "type=\"ftr\" sz=\"quarter\" idx=\"11\"",
            "Footer Placeholder",
            para("", 1),
        ),
        (
            "type=\"sldNum\" sz=\"quarter\" idx=\"12\"",
            "Slide Number Placeholder",
            field("slidenum", "‹#›"),
        ),
    ] {
        out.push_str(&shape(
            *next,
            &Ph {
                ph,
                name: &format!("{name} {}", *next - 1),
                xfrm: None,
                body: "",
                levels: String::new(),
                paras,
            },
            frame,
            false,
        ));
        *next += 1;
    }
    out
}

/// The eleven layouts: type, name, and their placeholders before the footers.
#[allow(clippy::too_many_lines)]
fn layout(index: usize, frame: &Frame) -> String {
    let title = || Ph {
        ph: "type=\"title\"",
        name: "Title",
        xfrm: None,
        body: "",
        levels: String::new(),
        paras: para(TITLE_PROMPT, 1),
    };
    let content = |ph: &'static str, xfrm: Option<[i64; 4]>| Ph {
        ph,
        name: "Content Placeholder",
        xfrm,
        body: "",
        levels: String::new(),
        paras: levels_prompt(),
    };
    let caption_title = || Ph {
        ph: "type=\"title\"",
        name: "Title",
        xfrm: Some([839_788, 457_200, 3_932_237, 1_600_200]),
        body: " anchor=\"b\"",
        levels: one_level("", 32),
        paras: para(TITLE_PROMPT, 1),
    };
    let caption_text = || Ph {
        ph: "type=\"body\" sz=\"half\" idx=\"2\"",
        name: "Text Placeholder",
        xfrm: Some([839_788, 2_057_400, 3_932_237, 3_811_588]),
        body: "",
        levels: plain_levels([16, 14, 12, 10], "", "", false),
        paras: para(TEXT_PROMPT, 1),
    };
    let head = |ph: &'static str, xfrm: [i64; 4]| Ph {
        ph,
        name: "Text Placeholder",
        xfrm: Some(xfrm),
        body: " anchor=\"b\"",
        levels: plain_levels([24, 20, 18, 16], "", "", true),
        paras: para(TEXT_PROMPT, 1),
    };
    let tint =
        "<a:solidFill><a:schemeClr val=\"tx1\"><a:tint val=\"75000\"/></a:schemeClr></a:solidFill>";
    let (kind, name, phs): (&str, &str, Vec<Ph<'_>>) = match index {
        0 => (
            "title",
            "Title Slide",
            vec![
                Ph {
                    ph: "type=\"ctrTitle\"",
                    name: "Title",
                    xfrm: Some([1_524_000, 1_122_363, 9_144_000, 2_387_600]),
                    body: " anchor=\"b\"",
                    levels: one_level(" algn=\"ctr\"", 60),
                    paras: para(TITLE_PROMPT, 1),
                },
                Ph {
                    ph: "type=\"subTitle\" idx=\"1\"",
                    name: "Subtitle",
                    xfrm: Some([1_524_000, 3_602_038, 9_144_000, 1_655_762]),
                    body: "",
                    levels: plain_levels([24, 20, 18, 16], " algn=\"ctr\"", "", false),
                    paras: para("Click to edit Master subtitle style", 1),
                },
            ],
        ),
        1 => (
            "obj",
            "Title and Content",
            vec![title(), content("idx=\"1\"", None)],
        ),
        2 => (
            "secHead",
            "Section Header",
            vec![
                Ph {
                    xfrm: Some([831_850, 1_709_738, 10_515_600, 2_852_737]),
                    body: " anchor=\"b\"",
                    levels: one_level("", 60),
                    ..title()
                },
                Ph {
                    ph: "type=\"body\" idx=\"1\"",
                    name: "Text Placeholder",
                    xfrm: Some([831_850, 4_589_463, 10_515_600, 1_500_187]),
                    body: "",
                    levels: plain_levels([24, 20, 18, 16], "", tint, false),
                    paras: para(TEXT_PROMPT, 1),
                },
            ],
        ),
        3 => (
            "twoObj",
            "Two Content",
            vec![
                title(),
                content(
                    "sz=\"half\" idx=\"1\"",
                    Some([838_200, 1_825_625, 5_181_600, 4_351_338]),
                ),
                content(
                    "sz=\"half\" idx=\"2\"",
                    Some([6_172_200, 1_825_625, 5_181_600, 4_351_338]),
                ),
            ],
        ),
        4 => (
            "twoTxTwoObj",
            "Comparison",
            vec![
                Ph {
                    xfrm: Some([839_788, 365_125, 10_515_600, 1_325_563]),
                    ..title()
                },
                head(
                    "type=\"body\" idx=\"1\"",
                    [839_788, 1_681_163, 5_157_787, 823_912],
                ),
                content(
                    "sz=\"half\" idx=\"2\"",
                    Some([839_788, 2_505_075, 5_157_787, 3_684_588]),
                ),
                head(
                    "type=\"body\" sz=\"quarter\" idx=\"3\"",
                    [6_172_200, 1_681_163, 5_183_188, 823_912],
                ),
                content(
                    "sz=\"quarter\" idx=\"4\"",
                    Some([6_172_200, 2_505_075, 5_183_188, 3_684_588]),
                ),
            ],
        ),
        5 => ("titleOnly", "Title Only", vec![title()]),
        6 => ("blank", "Blank", vec![]),
        7 => (
            "objTx",
            "Content with Caption",
            vec![
                caption_title(),
                Ph {
                    levels: sized_levels([32, 28, 24, 20]),
                    ..content(
                        "idx=\"1\"",
                        Some([5_183_188, 987_425, 6_172_200, 4_873_625]),
                    )
                },
                caption_text(),
            ],
        ),
        8 => (
            "picTx",
            "Picture with Caption",
            vec![
                caption_title(),
                Ph {
                    ph: "type=\"pic\" idx=\"1\"",
                    name: "Picture Placeholder",
                    xfrm: Some([5_183_188, 987_425, 6_172_200, 4_873_625]),
                    body: "",
                    levels: plain_levels([32, 28, 24, 20], "", "", false),
                    paras: para("", 1),
                },
                caption_text(),
            ],
        ),
        9 => (
            "vertTx",
            "Title and Vertical Text",
            vec![
                title(),
                Ph {
                    ph: "type=\"body\" orient=\"vert\" idx=\"1\"",
                    name: "Vertical Text Placeholder",
                    xfrm: None,
                    body: " vert=\"eaVert\"",
                    levels: String::new(),
                    paras: levels_prompt(),
                },
            ],
        ),
        _ => (
            "vertTitleAndTx",
            "Vertical Title and Text",
            vec![
                Ph {
                    ph: "type=\"title\" orient=\"vert\"",
                    name: "Vertical Title",
                    xfrm: Some([8_724_900, 365_125, 2_628_900, 5_811_838]),
                    body: " vert=\"eaVert\"",
                    levels: String::new(),
                    paras: para(TITLE_PROMPT, 1),
                },
                Ph {
                    ph: "type=\"body\" orient=\"vert\" idx=\"1\"",
                    name: "Vertical Text Placeholder",
                    xfrm: Some([838_200, 365_125, 7_734_300, 5_811_838]),
                    body: " vert=\"eaVert\"",
                    levels: String::new(),
                    paras: levels_prompt(),
                },
            ],
        ),
    };
    let mut shapes = String::new();
    let mut next = 2;
    for p in &phs {
        let numbered = format!("{} {}", p.name, next - 1);
        shapes.push_str(&shape(
            next,
            &Ph {
                name: &numbered,
                levels: p.levels.clone(),
                paras: p.paras.clone(),
                ..*p
            },
            frame,
            false,
        ));
        next += 1;
    }
    shapes.push_str(&footers(&mut next, frame));
    format!(
        "{DECL}<p:sldLayout {PML} type=\"{kind}\" preserve=\"1\"><p:cSld name=\"{name}\">{}</p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>",
        tree(&shapes)
    )
}

const LEVEL_PPR: &str =
    " defTabSz=\"914400\" rtl=\"0\" eaLnBrk=\"1\" latinLnBrk=\"0\" hangingPunct=\"1\"";
const TX1: &str = "<a:solidFill><a:schemeClr val=\"tx1\"/></a:solidFill>";

fn master(frame: &Frame) -> String {
    let body =
        " vert=\"horz\" lIns=\"91440\" tIns=\"45720\" rIns=\"91440\" bIns=\"45720\" rtlCol=\"0\"";
    let footer_rpr = |algn: &str| {
        format!(
            "<a:lvl1pPr algn=\"{algn}\"><a:defRPr sz=\"1200\"><a:solidFill><a:schemeClr val=\"tx1\"><a:tint val=\"75000\"/></a:schemeClr></a:solidFill></a:defRPr></a:lvl1pPr>"
        )
    };
    let phs = [
        Ph {
            ph: "type=\"title\"",
            name: "Title Placeholder 1",
            xfrm: Some([838_200, 365_125, 10_515_600, 1_325_563]),
            body: "",
            levels: String::new(),
            paras: para(TITLE_PROMPT, 1),
        },
        Ph {
            ph: "type=\"body\" idx=\"1\"",
            name: "Text Placeholder 2",
            xfrm: Some([838_200, 1_825_625, 10_515_600, 4_351_338]),
            body: "",
            levels: String::new(),
            paras: levels_prompt(),
        },
        Ph {
            ph: "type=\"dt\" sz=\"half\" idx=\"2\"",
            name: "Date Placeholder 3",
            xfrm: Some([838_200, 6_356_350, 2_743_200, 365_125]),
            body: "",
            levels: footer_rpr("l"),
            paras: field("datetimeFigureOut", "12/9/2026"),
        },
        Ph {
            ph: "type=\"ftr\" sz=\"quarter\" idx=\"3\"",
            name: "Footer Placeholder 4",
            xfrm: Some([4_038_600, 6_356_350, 4_114_800, 365_125]),
            body: "",
            levels: footer_rpr("ctr"),
            paras: para("", 1),
        },
        Ph {
            ph: "type=\"sldNum\" sz=\"quarter\" idx=\"4\"",
            name: "Slide Number Placeholder 5",
            xfrm: Some([8_610_600, 6_356_350, 2_743_200, 365_125]),
            body: "",
            levels: footer_rpr("r"),
            paras: field("slidenum", "‹#›"),
        },
    ];
    let bodies = [
        format!("{body} anchor=\"ctr\"><a:normAutofit/></a:bodyPr"),
        format!("{body}><a:normAutofit/></a:bodyPr"),
        format!("{body} anchor=\"ctr\""),
        format!("{body} anchor=\"ctr\""),
        format!("{body} anchor=\"ctr\""),
    ];
    let mut shapes = String::new();
    for (i, (p, b)) in phs.iter().zip(&bodies).enumerate() {
        let mut s = shape(
            i as u32 + 2,
            &Ph {
                body: b,
                levels: p.levels.clone(),
                paras: p.paras.clone(),
                ..*p
            },
            frame,
            true,
        );
        // A body with children closes itself in `bodies`.
        s = s.replace("</a:bodyPr/>", "</a:bodyPr>");
        shapes.push_str(&s);
    }
    let mn = "<a:latin typeface=\"+mn-lt\"/><a:ea typeface=\"+mn-ea\"/><a:cs typeface=\"+mn-cs\"/>";
    let mj = "<a:latin typeface=\"+mj-lt\"/><a:ea typeface=\"+mj-ea\"/><a:cs typeface=\"+mj-cs\"/>";
    let mut body_style = String::new();
    for i in 0..9u32 {
        let sz = [28, 24, 20, 20, 20, 20, 20, 20, 20][i as usize] * 100;
        let before = if i == 0 { 1000 } else { 500 };
        let _ = write!(
            body_style,
            "<a:lvl{n}pPr marL=\"{}\" indent=\"-228600\" algn=\"l\"{LEVEL_PPR}><a:lnSpc><a:spcPct val=\"90000\"/></a:lnSpc><a:spcBef><a:spcPts val=\"{before}\"/></a:spcBef><a:buFont typeface=\"Arial\" panose=\"020B0604020202020204\" pitchFamily=\"34\" charset=\"0\"/><a:buChar char=\"•\"/><a:defRPr sz=\"{sz}\" kern=\"1200\">{TX1}{mn}</a:defRPr></a:lvl{n}pPr>",
            228_600 + i * 457_200,
            n = i + 1
        );
    }
    let ids: String = (0..11)
        .map(|i| {
            format!(
                "<p:sldLayoutId id=\"{}\" r:id=\"rId{}\"/>",
                2_147_483_649u32 + i,
                i + 1
            )
        })
        .collect();
    format!(
        "{DECL}<p:sldMaster {PML}><p:cSld><p:bg><p:bgRef idx=\"1001\"><a:schemeClr val=\"bg1\"/></p:bgRef></p:bg>{}</p:cSld>\
         <p:clrMap bg1=\"lt1\" tx1=\"dk1\" bg2=\"lt2\" tx2=\"dk2\" accent1=\"accent1\" accent2=\"accent2\" accent3=\"accent3\" accent4=\"accent4\" accent5=\"accent5\" accent6=\"accent6\" hlink=\"hlink\" folHlink=\"folHlink\"/>\
         <p:sldLayoutIdLst>{ids}</p:sldLayoutIdLst><p:txStyles><p:titleStyle><a:lvl1pPr algn=\"l\"{LEVEL_PPR}><a:lnSpc><a:spcPct val=\"90000\"/></a:lnSpc><a:spcBef><a:spcPct val=\"0\"/></a:spcBef><a:buNone/><a:defRPr sz=\"4400\" kern=\"1200\">{TX1}{mj}</a:defRPr></a:lvl1pPr></p:titleStyle>\
         <p:bodyStyle>{body_style}</p:bodyStyle><p:otherStyle>{}</p:otherStyle></p:txStyles></p:sldMaster>",
        tree(&shapes),
        other_levels(mn)
    )
}

fn other_levels(mn: &str) -> String {
    let mut out = "<a:defPPr><a:defRPr lang=\"en-US\"/></a:defPPr>".to_owned();
    for i in 0..9u32 {
        let _ = write!(
            out,
            "<a:lvl{n}pPr marL=\"{}\" algn=\"l\"{LEVEL_PPR}><a:defRPr sz=\"1800\" kern=\"1200\">{TX1}{mn}</a:defRPr></a:lvl{n}pPr>",
            i * 457_200,
            n = i + 1
        );
    }
    out
}

fn slide() -> String {
    let empty = |id: u32, name: &str, ph: &str| {
        format!(
            "<p:sp><p:nvSpPr><p:cNvPr id=\"{id}\" name=\"{name}\"/><p:cNvSpPr><a:spLocks noGrp=\"1\"/></p:cNvSpPr><p:nvPr><p:ph {ph}/></p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:endParaRPr lang=\"en-US\"/></a:p></p:txBody></p:sp>"
        )
    };
    format!(
        "{DECL}<p:sld {PML}><p:cSld>{}</p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>",
        tree(
            &(empty(2, "Title 1", "type=\"ctrTitle\"")
                + &empty(3, "Subtitle 2", "type=\"subTitle\" idx=\"1\""))
        )
    )
}

#[cfg(feature = "files")]
fn rels(list: &[(&str, &str)]) -> String {
    let mut out = format!(
        "{DECL}<Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\">"
    );
    for (i, (kind, target)) in list.iter().enumerate() {
        let full = if kind.starts_with("http") {
            (*kind).to_owned()
        } else {
            format!("{RT}{kind}")
        };
        let _ = write!(
            out,
            "<Relationship Id=\"rId{}\" Type=\"{full}\" Target=\"{target}\"/>",
            i + 1
        );
    }
    out.push_str("</Relationships>");
    out
}

/// The parts of a new deck.
#[cfg(feature = "files")]
fn parts(size: NewSize) -> Vec<(String, String)> {
    let (cx, cy, kind) = match size {
        NewSize::Widescreen => (12_192_000, 6_858_000, None),
        NewSize::Standard => (9_144_000, 6_858_000, Some("screen4x3")),
        NewSize::Custom { width, height } => (
            (width * 9525.0).round() as i64,
            (height * 9525.0).round() as i64,
            Some("custom"),
        ),
    };
    let frame = Frame { cx, cy };
    let kind = kind.map(|k| format!(" type=\"{k}\"")).unwrap_or_default();
    let mut parts = Vec::new();
    let mut overrides = String::new();
    let mut add = |path: String, content_type: Option<String>, xml: String| {
        if let Some(t) = content_type {
            let _ = write!(
                overrides,
                "<Override PartName=\"/{path}\" ContentType=\"{t}\"/>"
            );
        }
        parts.push((path, xml));
    };
    add(
        "_rels/.rels".into(),
        None,
        rels(&[
            ("officeDocument", "ppt/presentation.xml"),
            (
                "http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties",
                "docProps/core.xml",
            ),
        ]),
    );
    add(
        "docProps/core.xml".into(),
        Some("application/vnd.openxmlformats-package.core-properties+xml".into()),
        format!(
            "{DECL}<cp:coreProperties xmlns:cp=\"http://schemas.openxmlformats.org/package/2006/metadata/core-properties\" xmlns:dc=\"http://purl.org/dc/elements/1.1/\" xmlns:dcterms=\"http://purl.org/dc/terms/\" xmlns:dcmitype=\"http://purl.org/dc/dcmitype/\" xmlns:xsi=\"http://www.w3.org/2001/XMLSchema-instance\"><dc:title>PowerPoint Presentation</dc:title><cp:revision>1</cp:revision></cp:coreProperties>"
        ),
    );
    add(
        "ppt/presentation.xml".into(),
        Some(format!("{CT}presentation.main+xml")),
        format!(
            "{DECL}<p:presentation {PML} saveSubsetFonts=\"1\"><p:sldMasterIdLst><p:sldMasterId id=\"2147483648\" r:id=\"rId1\"/></p:sldMasterIdLst>\
             <p:sldIdLst><p:sldId id=\"256\" r:id=\"rId2\"/></p:sldIdLst><p:sldSz cx=\"{cx}\" cy=\"{cy}\"{kind}/><p:notesSz cx=\"6858000\" cy=\"9144000\"/>\
             <p:defaultTextStyle>{}</p:defaultTextStyle></p:presentation>",
            other_levels(
                "<a:latin typeface=\"+mn-lt\"/><a:ea typeface=\"+mn-ea\"/><a:cs typeface=\"+mn-cs\"/>"
            )
        ),
    );
    add(
        "ppt/_rels/presentation.xml.rels".into(),
        None,
        rels(&[
            ("slideMaster", "slideMasters/slideMaster1.xml"),
            ("slide", "slides/slide1.xml"),
            ("presProps", "presProps.xml"),
            ("theme", "theme/theme1.xml"),
            ("tableStyles", "tableStyles.xml"),
        ]),
    );
    add(
        "ppt/presProps.xml".into(),
        Some(format!("{CT}presProps+xml")),
        format!("{DECL}<p:presentationPr {PML}/>"),
    );
    add(
        "ppt/tableStyles.xml".into(),
        Some("application/vnd.openxmlformats-officedocument.presentationml.tableStyles+xml".into()),
        format!(
            "{DECL}<a:tblStyleLst xmlns:a=\"{A}\" def=\"{{5C22544A-7EE6-4342-B048-85BDC9FD1C3A}}\"/>"
        ),
    );
    add(
        "ppt/theme/theme1.xml".into(),
        Some("application/vnd.openxmlformats-officedocument.theme+xml".into()),
        theme("Usual"),
    );
    add(
        "ppt/slideMasters/slideMaster1.xml".into(),
        Some(format!("{CT}slideMaster+xml")),
        master(&frame),
    );
    let mut master_rels: Vec<(String, String)> = (1..=11)
        .map(|i| {
            (
                "slideLayout".to_owned(),
                format!("../slideLayouts/slideLayout{i}.xml"),
            )
        })
        .collect();
    master_rels.push(("theme".into(), "../theme/theme1.xml".into()));
    let mr: Vec<(&str, &str)> = master_rels
        .iter()
        .map(|(a, b)| (a.as_str(), b.as_str()))
        .collect();
    add(
        "ppt/slideMasters/_rels/slideMaster1.xml.rels".into(),
        None,
        rels(&mr),
    );
    for i in 0..11 {
        add(
            format!("ppt/slideLayouts/slideLayout{}.xml", i + 1),
            Some(format!("{CT}slideLayout+xml")),
            layout(i, &frame),
        );
        add(
            format!("ppt/slideLayouts/_rels/slideLayout{}.xml.rels", i + 1),
            None,
            rels(&[("slideMaster", "../slideMasters/slideMaster1.xml")]),
        );
    }
    add(
        "ppt/slides/slide1.xml".into(),
        Some(format!("{CT}slide+xml")),
        slide(),
    );
    add(
        "ppt/slides/_rels/slide1.xml.rels".into(),
        None,
        rels(&[("slideLayout", "../slideLayouts/slideLayout1.xml")]),
    );
    let types = format!(
        "{DECL}<Types xmlns=\"http://schemas.openxmlformats.org/package/2006/content-types\"><Default Extension=\"rels\" ContentType=\"application/vnd.openxmlformats-package.relationships+xml\"/><Default Extension=\"xml\" ContentType=\"application/xml\"/>{overrides}</Types>"
    );
    parts.insert(0, ("[Content_Types].xml".into(), types));
    let _ = (R, P);
    parts
}

/// The bytes of a new deck's .pptx.
#[cfg(feature = "files")]
pub fn new_pptx(size: NewSize) -> Vec<u8> {
    let mut zip = usual_ooxml::zip::Writer::default();
    for (path, xml) in parts(size) {
        zip.add(&path, xml.as_bytes());
    }
    zip.finish()
}

fn parse_xml<T: XmlElement>(xml: &str) -> T {
    let root = usual_ooxml::tree::parse(xml).expect("template XML is well-formed");
    T::read(&root, &Cx::new(xml))
}

fn make_rel(id: &str, kind: &str, target: &str, written: &str) -> Rel {
    let full = if kind.starts_with("http") {
        kind.to_owned()
    } else {
        format!("{RT}{kind}")
    };
    Rel {
        id: id.to_owned(),
        kind: full,
        target: target.to_owned(),
        external: false,
        written: written.to_owned(),
    }
}

/// Builds a blank deck directly from the template XML without ZIP encoding or `pptx::read`.
fn build_deck(size: NewSize) -> Deck {
    let _ = (R, P);
    let (cx, cy, kind) = match size {
        NewSize::Widescreen => (12_192_000, 6_858_000, None),
        NewSize::Standard => (9_144_000, 6_858_000, Some("screen4x3")),
        NewSize::Custom { width, height } => (
            (width * 9525.0).round() as i64,
            (height * 9525.0).round() as i64,
            Some("custom"),
        ),
    };
    let frame = Frame { cx, cy };
    let kind_attr = kind.map(|k| format!(" type=\"{k}\"")).unwrap_or_default();

    let mut overrides: Vec<(String, String)> = Vec::with_capacity(18);
    let mut order: Vec<String> = Vec::with_capacity(30);
    order.push("[Content_Types].xml".into());
    order.push("_rels/.rels".into());

    let core_xml = format!(
        "{DECL}<cp:coreProperties xmlns:cp=\"http://schemas.openxmlformats.org/package/2006/metadata/core-properties\" xmlns:dc=\"http://purl.org/dc/elements/1.1/\" xmlns:dcterms=\"http://purl.org/dc/terms/\" xmlns:dcmitype=\"http://purl.org/dc/dcmitype/\" xmlns:xsi=\"http://www.w3.org/2001/XMLSchema-instance\"><dc:title>PowerPoint Presentation</dc:title><cp:revision>1</cp:revision></cp:coreProperties>"
    );
    overrides.push((
        "docProps/core.xml".into(),
        "application/vnd.openxmlformats-package.core-properties+xml".into(),
    ));
    order.push("docProps/core.xml".into());
    let properties = Some(Part {
        path: "docProps/core.xml".into(),
        xml: parse_xml::<CorePropsXml>(&core_xml),
        rels: Vec::new(),
    });

    let pres_xml_str = format!(
        "{DECL}<p:presentation {PML} saveSubsetFonts=\"1\"><p:sldMasterIdLst><p:sldMasterId id=\"2147483648\" r:id=\"rId1\"/></p:sldMasterIdLst>\
         <p:sldIdLst><p:sldId id=\"256\" r:id=\"rId2\"/></p:sldIdLst><p:sldSz cx=\"{cx}\" cy=\"{cy}\"{kind_attr}/><p:notesSz cx=\"6858000\" cy=\"9144000\"/>\
         <p:defaultTextStyle>{}</p:defaultTextStyle></p:presentation>",
        other_levels(
            "<a:latin typeface=\"+mn-lt\"/><a:ea typeface=\"+mn-ea\"/><a:cs typeface=\"+mn-cs\"/>"
        )
    );
    overrides.push((
        "ppt/presentation.xml".into(),
        format!("{CT}presentation.main+xml"),
    ));
    order.push("ppt/presentation.xml".into());
    order.push("ppt/_rels/presentation.xml.rels".into());
    let mut pres_xml = parse_xml::<PresentationXml>(&pres_xml_str);
    // Match `pptx::read`: slide/master id lists and sizes are owned by `Deck` fields.
    if let Some(l) = pres_xml.sld_master_id_lst.as_deref_mut() {
        l.entries.clear();
    }
    if let Some(l) = pres_xml.sld_id_lst.as_deref_mut() {
        l.entries.clear();
    }
    if let Some(s) = pres_xml.sld_sz.as_deref_mut() {
        s.cx = None;
        s.cy = None;
        s.kind = None;
    }
    if let Some(s) = pres_xml.notes_sz.as_deref_mut() {
        s.cx = None;
        s.cy = None;
    }
    let presentation = Part {
        path: "ppt/presentation.xml".into(),
        xml: pres_xml,
        rels: vec![
            make_rel(
                "rId1",
                "slideMaster",
                "ppt/slideMasters/slideMaster1.xml",
                "slideMasters/slideMaster1.xml",
            ),
            make_rel(
                "rId2",
                "slide",
                "ppt/slides/slide1.xml",
                "slides/slide1.xml",
            ),
            make_rel("rId3", "presProps", "ppt/presProps.xml", "presProps.xml"),
            make_rel("rId4", "theme", "ppt/theme/theme1.xml", "theme/theme1.xml"),
            make_rel(
                "rId5",
                "tableStyles",
                "ppt/tableStyles.xml",
                "tableStyles.xml",
            ),
        ],
    };

    let pres_props_str = format!("{DECL}<p:presentationPr {PML}/>");
    overrides.push(("ppt/presProps.xml".into(), format!("{CT}presProps+xml")));
    order.push("ppt/presProps.xml".into());
    let show_settings = Some(Part {
        path: "ppt/presProps.xml".into(),
        xml: parse_xml::<PresentationPropsXml>(&pres_props_str),
        rels: Vec::new(),
    });

    let tbl_styles_str = format!(
        "{DECL}<a:tblStyleLst xmlns:a=\"{A}\" def=\"{{5C22544A-7EE6-4342-B048-85BDC9FD1C3A}}\"/>"
    );
    overrides.push((
        "ppt/tableStyles.xml".into(),
        "application/vnd.openxmlformats-officedocument.presentationml.tableStyles+xml".into(),
    ));
    order.push("ppt/tableStyles.xml".into());
    let table_styles = Some(Part {
        path: "ppt/tableStyles.xml".into(),
        xml: parse_xml::<TableStyleList>(&tbl_styles_str),
        rels: Vec::new(),
    });

    let theme_str = theme("Usual");
    overrides.push((
        "ppt/theme/theme1.xml".into(),
        "application/vnd.openxmlformats-officedocument.theme+xml".into(),
    ));
    order.push("ppt/theme/theme1.xml".into());
    let themes = vec![Arc::new(Theme {
        id: "t1".into(),
        path: "ppt/theme/theme1.xml".into(),
        xml: parse_xml::<ThemeXml>(&theme_str),
        rels: Vec::new(),
    })];

    let master_str = master(&frame);
    overrides.push((
        "ppt/slideMasters/slideMaster1.xml".into(),
        format!("{CT}slideMaster+xml"),
    ));
    order.push("ppt/slideMasters/slideMaster1.xml".into());
    order.push("ppt/slideMasters/_rels/slideMaster1.xml.rels".into());
    let mut master_xml = parse_xml::<MasterXml>(&master_str);
    if let Some(l) = master_xml.sld_layout_id_lst.as_deref_mut() {
        l.entries.clear();
    }
    let mut master_rels = Vec::with_capacity(12);
    for i in 1..=11 {
        master_rels.push(make_rel(
            &format!("rId{i}"),
            "slideLayout",
            &format!("ppt/slideLayouts/slideLayout{i}.xml"),
            &format!("../slideLayouts/slideLayout{i}.xml"),
        ));
    }
    master_rels.push(make_rel(
        "rId12",
        "theme",
        "ppt/theme/theme1.xml",
        "../theme/theme1.xml",
    ));

    let mut layouts = Vec::with_capacity(11);
    for i in 0..11usize {
        let num = i + 1;
        let path = format!("ppt/slideLayouts/slideLayout{num}.xml");
        overrides.push((path.clone(), format!("{CT}slideLayout+xml")));
        order.push(path.clone());
        order.push(format!("ppt/slideLayouts/_rels/slideLayout{num}.xml.rels"));
        let l_xml = parse_xml::<LayoutXml>(&layout(i, &frame));
        layouts.push(Arc::new(Layout {
            id: format!("l{num}"),
            path,
            entry: IdEntry {
                name: "sldLayoutId".into(),
                id: Some(2_147_483_649 + i as u32),
                rel: None,
                kept: Kept::default(),
            },
            revision: 1,
            updated_by: None,
            updated_at: None,
            xml: l_xml,
            rels: vec![make_rel(
                "rId1",
                "slideMaster",
                "ppt/slideMasters/slideMaster1.xml",
                "../slideMasters/slideMaster1.xml",
            )],
        }));
    }

    let masters = vec![Arc::new(Master {
        id: "m1".into(),
        path: "ppt/slideMasters/slideMaster1.xml".into(),
        entry: IdEntry {
            name: "sldMasterId".into(),
            id: Some(2_147_483_648),
            rel: None,
            kept: Kept::default(),
        },
        theme: "t1".into(),
        revision: 1,
        updated_by: None,
        updated_at: None,
        xml: master_xml,
        rels: master_rels,
        layouts,
    })];

    let slide_str = slide();
    overrides.push(("ppt/slides/slide1.xml".into(), format!("{CT}slide+xml")));
    order.push("ppt/slides/slide1.xml".into());
    order.push("ppt/slides/_rels/slide1.xml.rels".into());
    let slides = vec![Arc::new(Slide {
        id: "s256".into(),
        path: "ppt/slides/slide1.xml".into(),
        entry: IdEntry {
            name: "sldId".into(),
            id: Some(256),
            rel: None,
            kept: Kept::default(),
        },
        layout: "l1".into(),
        revision: 1,
        updated_by: None,
        updated_at: None,
        xml: parse_xml::<SlideXml>(&slide_str),
        rels: vec![make_rel(
            "rId1",
            "slideLayout",
            "ppt/slideLayouts/slideLayout1.xml",
            "../slideLayouts/slideLayout1.xml",
        )],
        notes: None,
        comments: None,
        threads: None,
    })];

    let package = Package {
        defaults: vec![
            (
                "rels".into(),
                "application/vnd.openxmlformats-package.relationships+xml".into(),
            ),
            ("xml".into(), "application/xml".into()),
        ],
        overrides,
        rels: vec![
            make_rel(
                "rId1",
                "officeDocument",
                "ppt/presentation.xml",
                "ppt/presentation.xml",
            ),
            make_rel(
                "rId2",
                "http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties",
                "docProps/core.xml",
                "docProps/core.xml",
            ),
        ],
        order,
    };

    let mut deck = Deck {
        revision: 0,
        size: SlideSize {
            width: cx,
            height: cy,
            kind: kind.map(str::to_owned),
        },
        notes_size: NotesSize {
            width: 6_858_000,
            height: 9_144_000,
        },
        themes,
        masters,
        slides,
        sections: Vec::new(),
        sections_kept: Kept::default(),
        shows: Vec::new(),
        notes_master: None,
        handout_master: None,
        assets: Vec::new(),
        comment_authors: None,
        authors: None,
        show_settings: show_settings.map(Arc::new),
        table_styles: table_styles.map(Arc::new),
        properties: properties.map(Arc::new),
        presentation: Arc::new(presentation),
        kept: Vec::new(),
        charts: Vec::new(),
        package: Arc::new(package),
        unchanged: BTreeMap::new(),
        index: OnceLock::new(),
        dirty_slides: None,
        deleted_slides: std::collections::BTreeSet::new(),
        manifest_dirty: false,
        #[cfg(feature = "views")]
        measure_cache: std::sync::Mutex::new(crate::display::text::MeasureCache::default()),
    };
    crate::ids::assign_object_ids(&mut deck);
    let slide = deck.slide_mut(0);
    slide.id = "s1".into();
    let mut n = 0;
    if let Some(tree) = slide
        .xml
        .c_sld
        .as_deref_mut()
        .and_then(|c| c.sp_tree.as_deref_mut())
    {
        for s in &mut tree.shapes {
            n += 1;
            s.set_id(format!("s1-{n}"));
        }
    }
    deck
}

impl Deck {
    /// A new deck (`Deck.create`): widescreen, the Usual theme `t1`, master `m1` with the eleven
    /// layouts `l1` to `l11`, and slide `s1` on Title Slide with an empty title `s1-1` and
    /// subtitle `s1-2`.
    ///
    /// # Errors
    ///
    /// `invalid_value` for a size outside a slide's limits (1 to 56 inches each way).
    pub fn create(size: NewSize) -> Result<Deck, Error> {
        match size {
            NewSize::Widescreen => {
                static WIDESCREEN: OnceLock<Deck> = OnceLock::new();
                Ok(WIDESCREEN
                    .get_or_init(|| build_deck(NewSize::Widescreen))
                    .clone())
            }
            NewSize::Standard => {
                static STANDARD: OnceLock<Deck> = OnceLock::new();
                Ok(STANDARD
                    .get_or_init(|| build_deck(NewSize::Standard))
                    .clone())
            }
            NewSize::Custom { width, height } => {
                if !(width.is_finite()
                    && height.is_finite()
                    && (96.0..=5376.0).contains(&width)
                    && (96.0..=5376.0).contains(&height))
                {
                    return Err(Error::invalid(
                        "A slide is 1 to 56 inches (96 to 5,376 px) each way",
                    ));
                }
                Ok(build_deck(size))
            }
        }
    }
}

#[cfg(all(test, feature = "files"))]
mod tests {
    use super::*;

    #[test]
    fn direct_create_matches_pptx_roundtrip_exactly() {
        for size in [
            NewSize::Widescreen,
            NewSize::Standard,
            NewSize::Custom {
                width: 800.0,
                height: 600.0,
            },
        ] {
            let direct = Deck::create(size).expect("direct create");
            let mut via_zip = crate::pptx::read(&new_pptx(size)).expect("zip read");
            let slide = via_zip.slide_mut(0);
            slide.id = "s1".into();
            if let Some(tree) = slide
                .xml
                .c_sld
                .as_deref_mut()
                .and_then(|c| c.sp_tree.as_deref_mut())
            {
                for (n, s) in tree.shapes.iter_mut().enumerate() {
                    s.set_id(format!("s1-{}", n + 1));
                }
            }
            via_zip.unchanged.clear();
            assert_eq!(
                direct, via_zip,
                "direct Deck::create matches pptx::read for {size:?}"
            );
        }
    }
}
