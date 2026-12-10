//! `WordArt` (SLIDES-TEXT-013): `insertWordArt` adds a text box whose text has one of the 20
//! `WordArt` styles' fill, outline and effects, in the theme's colours, at 54 pt.

#![allow(clippy::cast_precision_loss)]

use super::{at_mut, locate};
use crate::Error;
use crate::model::Deck;
use crate::ops::AddShape;
use crate::pml::ShapeChoice;
use usual_drawingml::text::{RunProps, TextRun};

fn solid(c: &str) -> String {
    format!("<a:solidFill><a:schemeClr val=\"{c}\"/></a:solidFill>")
}

fn outline(w: u32, c: &str) -> String {
    format!("<a:ln w=\"{w}\"><a:solidFill><a:schemeClr val=\"{c}\"/></a:solidFill></a:ln>")
}

const SHADOW: &str = "<a:effectLst><a:outerShdw blurRad=\"38100\" dist=\"38100\" dir=\"2700000\" algn=\"tl\"><a:srgbClr val=\"000000\"><a:alpha val=\"43137\"/></a:srgbClr></a:outerShdw></a:effectLst>";

fn glow(c: &str) -> String {
    format!(
        "<a:effectLst><a:glow rad=\"63500\"><a:schemeClr val=\"{c}\"><a:alpha val=\"40000\"/></a:schemeClr></a:glow></a:effectLst>"
    )
}

fn gradient(a: &str, b: &str) -> String {
    format!(
        "<a:gradFill><a:gsLst><a:gs pos=\"0\"><a:schemeClr val=\"{a}\"/></a:gs><a:gs pos=\"100000\"><a:schemeClr val=\"{b}\"/></a:gs></a:gsLst><a:lin ang=\"5400000\" scaled=\"1\"/></a:gradFill>"
    )
}

/// The 20 styles in the gallery's order: each its outline, fill and effects as `a:rPr` holds
/// them (`a:ln`, the fill, `a:effectLst`).
pub(crate) fn styles() -> Vec<String> {
    let s = |ln: String, fill: String, fx: &str| format!("{ln}{fill}{fx}");
    vec![
        s(String::new(), solid("tx1"), SHADOW),
        s(String::new(), solid("accent1"), SHADOW),
        s(String::new(), solid("accent2"), SHADOW),
        s(outline(12_700, "accent1"), solid("bg1"), SHADOW),
        s(String::new(), solid("accent4"), SHADOW),
        s(outline(12_700, "bg1"), solid("accent1"), SHADOW),
        s(outline(12_700, "bg1"), solid("accent2"), SHADOW),
        s(outline(12_700, "bg1"), solid("accent4"), SHADOW),
        s(outline(9525, "tx1"), solid("bg1"), ""),
        s(String::new(), gradient("accent1", "accent5"), ""),
        s(String::new(), gradient("accent2", "accent4"), ""),
        s(outline(12_700, "accent2"), solid("bg1"), ""),
        s(String::new(), solid("accent1"), &glow("accent1")),
        s(String::new(), solid("accent2"), &glow("accent2")),
        s(String::new(), solid("accent6"), &glow("accent6")),
        s(outline(19_050, "accent1"), "<a:noFill/>".into(), ""),
        s(outline(19_050, "accent2"), "<a:noFill/>".into(), ""),
        s(String::new(), solid("tx2"), SHADOW),
        s(outline(9525, "accent5"), solid("accent5"), SHADOW),
        s(String::new(), gradient("accent6", "accent3"), SHADOW),
    ]
}

/// `insertWordArt`.
pub(crate) fn insert(
    deck: &mut Deck,
    id: &str,
    on: &str,
    style: usize,
    text: &str,
    x: Option<f64>,
    y: Option<f64>,
) -> Result<(), Error> {
    let all = styles();
    let look = all
        .get(style)
        .ok_or_else(|| Error::invalid(format!("WordArt has 20 styles, 0 to 19, not {style}")))?;
    let lines = text.split('\n').count().max(1) as f64;
    let longest = text
        .split('\n')
        .map(|l| l.chars().count())
        .max()
        .unwrap_or(1) as f64;
    // About as wide and tall as 54 pt text: PowerPoint sizes the box to it.
    let width = (longest * 40.0).clamp(160.0, crate::api::to_px(deck.size.width) * 0.9);
    let height = lines * 88.0 + 10.0;
    let slide_w = crate::api::to_px(deck.size.width);
    let slide_h = crate::api::to_px(deck.size.height);
    super::shapes::add(
        deck,
        &AddShape {
            id: id.to_owned(),
            on: on.to_owned(),
            kind: "textBox".into(),
            text: Some(text.to_owned()),
            x: Some(x.unwrap_or(((slide_w - width) / 2.0).round())),
            y: Some(y.unwrap_or(((slide_h - height) / 2.0).round())),
            width: Some(width),
            height: Some(height),
            ..AddShape::default()
        },
    )?;
    let props: RunProps =
        super::element(&format!("<a:rPr lang=\"en-US\" sz=\"5400\">{look}</a:rPr>"));
    let loc = locate(deck, id)?;
    if let ShapeChoice::Shape(sp) = at_mut(deck, &loc)
        && let Some(body) = sp.tx_body.as_deref_mut()
    {
        for p in &mut body.paragraphs {
            for r in &mut p.runs {
                if let TextRun::Run(r) = r {
                    r.r_pr = Some(Box::new(props.clone()));
                }
            }
            p.end_para_rpr = Some(Box::new(props.clone()));
        }
    }
    Ok(())
}
