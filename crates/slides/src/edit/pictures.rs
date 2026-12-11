//! Pictures (SLIDES-SHAPE-011): the crop and transparency `updateShape` sets, and
//! `changePicture`.

#![allow(clippy::cast_possible_truncation)]

use super::{at, at_mut, locate, rels_mut};
use crate::Error;
use crate::model::Deck;
use crate::ops::{CropSpec, ShapeSet};
use crate::pml::ShapeChoice;
use usual_drawingml::props::{AlphaModFix, BlipEffect, Luminance, RelativeRect};

/// A fraction as `a:srcRect` holds it, in 1,000ths of a percent.
fn per(v: f64, what: &str) -> Result<Option<i64>, Error> {
    let v = crate::api::in_range(v, -10.0, 0.999, what)?;
    let n = (v * 100_000.0).round() as i64;
    Ok((n != 0).then_some(n))
}

/// Sets a picture's crop and adjustments from `updateShape`'s fields. `drawable` says whether
/// a relationship of the picture's place names a picture the painter can draw.
pub(crate) fn apply(
    s: &mut ShapeChoice,
    set: &ShapeSet,
    id: &str,
    drawable: &dyn Fn(&str) -> bool,
) -> Result<(), Error> {
    if set.crop.is_none() && set.adjust.is_none() {
        return Ok(());
    }
    let ShapeChoice::Picture(p) = s else {
        return Err(Error::invalid(format!("{id:?} is not a picture")));
    };
    let fill = p.blip_fill.get_or_insert_with(Box::default);
    if let Some(crop) = &set.crop {
        fill.src_rect = match crop {
            None => None,
            Some(CropSpec {
                left,
                top,
                right,
                bottom,
            }) => {
                if left + right >= 1.0 || top + bottom >= 1.0 {
                    return Err(Error::invalid("A crop leaves some of the picture"));
                }
                let r = RelativeRect {
                    l: per(*left, "crop.left")?,
                    t: per(*top, "crop.top")?,
                    r: per(*right, "crop.right")?,
                    b: per(*bottom, "crop.bottom")?,
                    ..RelativeRect::default()
                };
                (r != RelativeRect::default()).then(|| Box::new(r))
            }
        };
    }
    if let Some(adjust) = &set.adjust {
        corrections(fill.blip.get_or_insert_with(Box::default), adjust, drawable)?;
    }
    if let Some(adjust) = &set.adjust
        && let Some(t) = adjust.transparency
    {
        let blip = fill.blip.get_or_insert_with(Box::default);
        blip.effects
            .retain(|e| !matches!(e, BlipEffect::AlphaModFix(_)));
        if let Some(t) = t {
            let t = crate::api::in_range(t, 0.0, 1.0, "transparency")?;
            if t > 0.0 {
                blip.effects.insert(
                    0,
                    BlipEffect::AlphaModFix(AlphaModFix {
                        amt: Some(((1.0 - t) * 100_000.0).round() as i64),
                        ..AlphaModFix::default()
                    }),
                );
            }
        }
    }
    Ok(())
}

/// Brightness and contrast as `a:lum`, saturation as `a:hsl`'s up to 200% and as Office's
/// `a14:saturation` past it (Picture Corrections).
fn corrections(
    blip: &mut usual_drawingml::props::Blip,
    adjust: &crate::ops::AdjustSet,
    drawable: &dyn Fn(&str) -> bool,
) -> Result<(), Error> {
    let mut lum = blip.effects.iter().find_map(|e| match e {
        BlipEffect::Luminance(l) => Some(l.clone()),
        _ => None,
    });
    let fixed = |v: f64, what: &str| -> Result<Option<i64>, Error> {
        let v = crate::api::in_range(v, -1.0, 1.0, what)?;
        let n = (v * 100_000.0).round() as i64;
        Ok((n != 0).then_some(n))
    };
    if let Some(b) = adjust.brightness {
        let l = lum.get_or_insert_with(Luminance::default);
        l.bright = b.map(|b| fixed(b, "brightness")).transpose()?.flatten();
    }
    if let Some(c) = adjust.contrast {
        let l = lum.get_or_insert_with(Luminance::default);
        l.contrast = c.map(|c| fixed(c, "contrast")).transpose()?.flatten();
    }
    if adjust.brightness.is_some() || adjust.contrast.is_some() {
        let at = blip
            .effects
            .iter()
            .position(|e| matches!(e, BlipEffect::Luminance(_)));
        blip.effects
            .retain(|e| !matches!(e, BlipEffect::Luminance(_)));
        if let Some(l) = lum.filter(|l| l.bright.is_some() || l.contrast.is_some()) {
            let at = at.unwrap_or(blip.effects.len()).min(blip.effects.len());
            blip.effects.insert(at, BlipEffect::Luminance(l));
        }
    }
    if let Some(s) = adjust.saturation {
        let mut hsl = blip
            .effects
            .iter()
            .find_map(|e| match e {
                BlipEffect::Hsl(h) => Some(h.clone()),
                _ => None,
            })
            .unwrap_or_default();
        let s = s
            .map(|s| crate::api::in_range(s, 0.0, 4.0, "saturation"))
            .transpose()?;
        hsl.sat = s
            .filter(|s| *s <= 2.0)
            .map(|s| fixed(s - 1.0, "saturation"))
            .transpose()?
            .flatten();
        set_office_saturation(blip, s.filter(|s| *s > 2.0), drawable);
        blip.effects.retain(|e| !matches!(e, BlipEffect::Hsl(_)));
        if hsl.sat.is_some() || hsl.hue.is_some() || hsl.lum.is_some() {
            blip.effects.push(BlipEffect::Hsl(hsl));
        }
    }
    Ok(())
}

/// Office 2010's picture effects (`a14:imgProps`) in a blip's extension list.
const IMG_PROPS: &str = "{BEBA8EAE-BF5A-486C-A8C5-ECC9F3942E4B}";
const A14: &str = "http://schemas.microsoft.com/office/drawing/2010/main";
const A: &str = "http://schemas.openxmlformats.org/drawingml/2006/main";
const R: &str = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";

/// A picture's `a14:saturation` (1 for 100%), and whether its layer is the picture the blip
/// names: Office writes the picture with its effects done and names the original in the layer,
/// so only then are they still to be done.
#[cfg(feature = "views")]
pub(crate) fn office_saturation(blip: &usual_drawingml::props::Blip) -> Option<(f64, bool)> {
    let ext = blip.kept.extension(IMG_PROPS)?;
    let props = ext.elements().find(|e| e.local == "imgProps")?;
    let layer = props.elements().find(|e| e.local == "imgLayer")?;
    let sat = layer
        .elements()
        .filter(|e| e.local == "imgEffect")
        .flat_map(usual_drawingml::xml::Node::elements)
        .find(|e| e.local == "saturation")?;
    let v = sat
        .attr("sat")
        .and_then(|v| v.parse::<f64>().ok())
        .unwrap_or(100_000.0);
    let own = layer.attr("r:embed").is_none() || layer.attr("r:embed") == blip.embed.as_deref();
    Some((v / 100_000.0, own))
}

/// Sets or takes off a blip's `a14:saturation`, keeping the layer's other effects. A layer
/// of the picture as Office worked it out from another (its effects done) gives the blip that
/// other picture, when nothing else is done to it and the painter can draw it.
fn set_office_saturation(
    blip: &mut usual_drawingml::props::Blip,
    sat: Option<f64>,
    drawable: &dyn Fn(&str) -> bool,
) {
    use usual_drawingml::xml::{KeptChild, Raw};
    let k = blip
        .kept
        .children()
        .iter()
        .position(|c| c.raw.xml.starts_with("<a:extLst"));
    // The extension as it is: its span in the list, its prefix, layer and other effects.
    let mut found = None;
    if let Some(k) = k {
        let raw = &blip.kept.children()[k].raw;
        let text = raw.standalone();
        let shift = text.len().saturating_sub(raw.xml.len());
        if let Ok(list) = usual_ooxml::tree::parse(&text)
            && let Some(ext) = list.elements().find(|e| e.attr("uri") == Some(IMG_PROPS))
        {
            let props = ext.elements().find(|e| e.local == "imgProps");
            let prefix = props
                .map(usual_drawingml::xml::Node::qname)
                .and_then(|q| q.split_once(':').map(|(p, _)| p.to_owned()))
                .unwrap_or_else(|| "a14".into());
            let layer = props.and_then(|p| p.elements().find(|e| e.local == "imgLayer"));
            let embed = layer.and_then(|l| l.attr("r:embed")).map(str::to_owned);
            let others: String = layer
                .map(|l| {
                    l.elements()
                        .filter(|e| !e.elements().any(|x| x.local == "saturation"))
                        .map(|e| &raw.xml[e.span.start - shift..e.span.end - shift])
                        .collect()
                })
                .unwrap_or_default();
            found = Some((
                ext.span.start - shift..ext.span.end - shift,
                prefix,
                embed,
                others,
            ));
        }
    }
    if found.is_none() && sat.is_none() {
        return;
    }
    let (span, prefix, mut embed, others) =
        found.unwrap_or_else(|| (0..0, "a14".into(), None, String::new()));
    if let Some(e) = embed.clone()
        && Some(&e) != blip.embed.as_ref()
        && others.is_empty()
        && drawable(&e)
    {
        blip.embed = Some(e);
    }
    if others.is_empty() && embed.as_ref() == blip.embed.as_ref() {
        embed = None;
    }
    let ext = if sat.is_none() && others.is_empty() {
        String::new()
    } else {
        let layer = embed.or_else(|| blip.embed.clone()).unwrap_or_default();
        let effect = sat.map_or(String::new(), |s| {
            format!(
                "<{prefix}:imgEffect><{prefix}:saturation sat=\"{}\"/></{prefix}:imgEffect>",
                (s * 100_000.0).round() as i64
            )
        });
        format!(
            "<a:ext uri=\"{IMG_PROPS}\"><{prefix}:imgProps xmlns:{prefix}=\"{A14}\">\
             <{prefix}:imgLayer r:embed=\"{layer}\">{others}{effect}</{prefix}:imgLayer>\
             </{prefix}:imgProps></a:ext>"
        )
    };
    match k {
        Some(k) => {
            let children = blip.kept.children_mut();
            let raw = &mut children[k].raw;
            if span.is_empty() {
                match raw.xml.rfind("</a:extLst>") {
                    Some(at) => raw.xml.insert_str(at, &ext),
                    None => raw.xml = format!("<a:extLst>{ext}</a:extLst>"),
                }
            } else {
                raw.xml.replace_range(span, &ext);
            }
            if !ext.is_empty() && !raw.ns.iter().any(|(p, _)| p == "r") {
                raw.ns.push(("r".into(), R.into()));
            }
            if matches!(raw.xml.as_str(), "<a:extLst></a:extLst>" | "<a:extLst/>") {
                children.remove(k);
            }
        }
        None => blip.kept.children_mut().push(KeptChild {
            // After the effects: the extension list is last.
            slot: 1,
            raw: Raw {
                xml: format!("<a:extLst>{ext}</a:extLst>"),
                ns: vec![("a".into(), A.into()), ("r".into(), R.into())],
            },
        }),
    }
}

/// `changePicture`: the picture's blip names another asset; the rest stays.
pub(crate) fn change(deck: &mut Deck, shape: &str, asset: &str) -> Result<(), Error> {
    let found = deck
        .asset(asset)
        .ok_or_else(|| Error::not_found("asset", asset))?;
    if !found.content_type.starts_with("image/") {
        return Err(Error::invalid(format!("{asset:?} is not a picture")));
    }
    let path = found.path.clone();
    let loc = locate(deck, shape)?;
    if !matches!(at(deck, &loc), ShapeChoice::Picture(_)) {
        return Err(Error::invalid(format!("{shape:?} is not a picture")));
    }
    let rid = crate::model::rel_id(rels_mut(deck, loc.place), "image", &path);
    if let ShapeChoice::Picture(p) = at_mut(deck, &loc) {
        let blip = p
            .blip_fill
            .get_or_insert_with(Box::default)
            .blip
            .get_or_insert_with(Box::default);
        blip.embed = Some(rid);
    }
    Ok(())
}
