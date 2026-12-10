//! `updateTheme`, `applyTheme` (SLIDES-THEME-001, -007) and `setShapeStyle` (SLIDES-SHAPE-010).

use super::{at_mut, locate};
use crate::Error;
use crate::api::{ColorSpec, StyleSpec, ThemeFonts, ThemeSet};
use crate::builtin::built_in;
use crate::model::Deck;
use crate::pml::ShapeChoice;
use std::collections::BTreeMap;
use usual_drawingml::color::ColorHolder;
use usual_drawingml::text::TextFont;

const SCHEME: [&str; 12] = [
    "dk1", "lt1", "dk2", "lt2", "accent1", "accent2", "accent3", "accent4", "accent5", "accent6",
    "hlink", "folHlink",
];

pub(crate) fn update_theme(deck: &mut Deck, id: &str, set: &ThemeSet) -> Result<(), Error> {
    let k = deck
        .themes
        .iter()
        .position(|t| t.id == id)
        .ok_or_else(|| Error::not_found("theme", id))?;
    let mut holders = Vec::new();
    for (name, color) in set.colors.iter().flatten() {
        if !SCHEME.contains(&name.as_str()) {
            return Err(Error::invalid(format!(
                "{name:?} is not a scheme colour: {}",
                SCHEME.join(", ")
            )));
        }
        let holder = ColorHolder {
            color: Some(Box::new(color.to_model()?)),
            ..ColorHolder::default()
        };
        holders.push((name.clone(), holder));
    }
    let xml = &mut deck.themes[k].xml;
    if let Some(n) = &set.name {
        xml.name = Some(n.clone());
    }
    let elements = xml.elements.get_or_insert_with(Box::default);
    if !holders.is_empty() {
        let c = elements.colors.get_or_insert_with(Box::default);
        for (name, holder) in holders {
            let slot = match name.as_str() {
                "dk1" => &mut c.dk1,
                "lt1" => &mut c.lt1,
                "dk2" => &mut c.dk2,
                "lt2" => &mut c.lt2,
                "accent1" => &mut c.accent1,
                "accent2" => &mut c.accent2,
                "accent3" => &mut c.accent3,
                "accent4" => &mut c.accent4,
                "accent5" => &mut c.accent5,
                "accent6" => &mut c.accent6,
                "hlink" => &mut c.hlink,
                _ => &mut c.fol_hlink,
            };
            *slot = Some(Box::new(holder));
        }
        if let Some(n) = &set.name {
            c.name = Some(n.clone());
        }
    }
    if let Some(ThemeFonts { major, minor }) = &set.fonts {
        let f = elements.fonts.get_or_insert_with(Box::default);
        for (family, collection) in [(major, &mut f.major), (minor, &mut f.minor)] {
            let Some(family) = family else { continue };
            if family.trim().is_empty() {
                return Err(Error::invalid("A theme font has a name"));
            }
            let c = collection.get_or_insert_with(Box::default);
            c.latin = Some(Box::new(TextFont {
                typeface: Some(family.clone()),
                ..TextFont::default()
            }));
        }
        if let Some(n) = &set.name {
            f.name = Some(n.clone());
        }
    }
    Ok(())
}

pub(crate) fn apply_theme(
    deck: &mut Deck,
    masters: &[String],
    theme: &str,
    variant: Option<usize>,
) -> Result<(), Error> {
    let ids: Vec<String> = if masters.is_empty() {
        deck.masters.iter().map(|m| m.id.clone()).collect()
    } else {
        masters.to_vec()
    };
    let mut indexes = Vec::new();
    for id in &ids {
        let k = deck
            .masters
            .iter()
            .position(|m| &m.id == id)
            .ok_or_else(|| Error::not_found("master", id))?;
        indexes.push(k);
    }
    if deck.theme(theme).is_some() {
        if variant.is_some() {
            return Err(Error::invalid("Only a built-in theme has variants"));
        }
        for k in indexes {
            theme.clone_into(&mut deck.masters[k].theme);
        }
        return Ok(());
    }
    let built = built_in(theme).ok_or_else(|| Error::not_found("theme", theme))?;
    let v = variant.unwrap_or(0);
    let chosen = built.variants.get(v).ok_or_else(|| {
        Error::invalid(format!(
            "{} has variants 0 to {}",
            built.name,
            built.variants.len() - 1
        ))
    })?;
    let set = ThemeSet {
        name: Some(built.name.clone()),
        colors: Some(
            chosen
                .colors
                .iter()
                .map(|(n, c)| (n.clone(), ColorSpec::Hex(c.clone())))
                .collect::<BTreeMap<_, _>>(),
        ),
        fonts: Some(ThemeFonts {
            major: Some(built.major_font.clone()),
            minor: Some(built.minor_font.clone()),
        }),
    };
    let mut done = Vec::new();
    for k in indexes {
        let t = deck.masters[k].theme.clone();
        if !done.contains(&t) {
            update_theme(deck, &t, &set)?;
            done.push(t);
        }
        let map = deck.masters[k].xml.clr_map.get_or_insert_with(Box::default);
        let (bg, tx) = if chosen.dark {
            ("dk", "lt")
        } else {
            ("lt", "dk")
        };
        map.bg1 = Some(format!("{bg}1"));
        map.tx1 = Some(format!("{tx}1"));
        map.bg2 = Some(format!("{bg}2"));
        map.tx2 = Some(format!("{tx}2"));
    }
    Ok(())
}

pub(crate) fn set_shape_style(
    deck: &mut Deck,
    shapes: &[String],
    style: &StyleSpec,
) -> Result<(), Error> {
    let model = style.to_model()?;
    for id in shapes {
        let loc = locate(deck, id)?;
        match at_mut(deck, &loc) {
            ShapeChoice::Shape(sp) => {
                sp.style = Some(Box::new(model.clone()));
                sp.use_bg_fill = None;
                if let Some(p) = sp.sp_pr.as_deref_mut() {
                    p.fill = None;
                    p.ln = None;
                    p.effects = None;
                }
            }
            ShapeChoice::Connector(c) => {
                c.style = Some(Box::new(model.clone()));
                if let Some(p) = c.sp_pr.as_deref_mut() {
                    p.fill = None;
                    p.ln = None;
                    p.effects = None;
                }
            }
            _ => {
                return Err(Error::invalid(format!(
                    "{id} is not a shape or connector, which have styles"
                )));
            }
        }
    }
    Ok(())
}
