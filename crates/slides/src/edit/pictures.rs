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

/// Sets a picture's crop and adjustments from `updateShape`'s fields.
pub(crate) fn apply(s: &mut ShapeChoice, set: &ShapeSet, id: &str) -> Result<(), Error> {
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
        corrections(fill.blip.get_or_insert_with(Box::default), adjust)?;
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

/// Brightness and contrast as `a:lum`, saturation as `a:hsl`'s (Picture Corrections).
fn corrections(
    blip: &mut usual_drawingml::props::Blip,
    adjust: &crate::ops::AdjustSet,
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
        hsl.sat = s
            .map(|s| {
                fixed(
                    crate::api::in_range(s, 0.0, 2.0, "saturation")? - 1.0,
                    "saturation",
                )
            })
            .transpose()?
            .flatten();
        blip.effects.retain(|e| !matches!(e, BlipEffect::Hsl(_)));
        if hsl.sat.is_some() || hsl.hue.is_some() || hsl.lum.is_some() {
            blip.effects.push(BlipEffect::Hsl(hsl));
        }
    }
    Ok(())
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
