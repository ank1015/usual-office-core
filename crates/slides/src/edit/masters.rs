//! Masters (SLIDES-MODEL-004) and layouts (SLIDES-MODEL-005).

use super::slides::new_path;
use super::{element, take_id, taken_ids};
use crate::Error;
use crate::model::{Deck, Layout, Master, Rels, Theme, rel_is};
use crate::ops::{LayoutSet, MasterSet};
use crate::pml::{IdEntry, LayoutXml};

/// `DrawingML`'s slide layout types.
const KINDS: &[&str] = &[
    "title",
    "tx",
    "twoColTx",
    "tbl",
    "txAndChart",
    "chartAndTx",
    "dgm",
    "chart",
    "txAndClipArt",
    "clipArtAndTx",
    "titleOnly",
    "blank",
    "txAndObj",
    "objAndTx",
    "objOnly",
    "obj",
    "txAndMedia",
    "mediaAndTx",
    "objOverTx",
    "txOverObj",
    "txAndTwoObj",
    "twoObjAndTx",
    "twoObjOverTx",
    "fourObj",
    "vertTx",
    "clipArtAndVertTx",
    "vertTitleAndTx",
    "vertTitleAndTxOverChart",
    "twoObj",
    "objAndTwoObj",
    "twoObjAndObj",
    "cust",
    "secHead",
    "twoTxTwoObj",
    "objTx",
    "picTx",
];

fn check_kind(kind: &str) -> Result<(), Error> {
    if KINDS.contains(&kind) {
        Ok(())
    } else {
        Err(Error::invalid(format!(
            "{kind:?} is not a slide layout type"
        )))
    }
}

/// The next id of the masters' and layouts' shared list (2^31 and up).
fn next_entry(deck: &Deck) -> u32 {
    deck.masters
        .iter()
        .flat_map(|m| std::iter::once(m.entry.id).chain(m.layouts.iter().map(|l| l.entry.id)))
        .flatten()
        .max()
        .map_or(2_147_483_648, |n| n + 1)
}

fn entry(name: &str, id: u32) -> IdEntry {
    IdEntry {
        name: name.into(),
        id: Some(id),
        ..IdEntry::default()
    }
}

/// A part path free in the deck and among `chosen`.
fn free_path(deck: &Deck, prefix: &str, chosen: &[String]) -> String {
    let mut p = new_path(deck, prefix);
    while chosen.contains(&p) {
        let n = crate::ids::part_number(&p).unwrap_or(1) + 1;
        p = format!("{prefix}{n}.xml");
    }
    p
}

fn set_name(c_sld: &mut Option<Box<crate::pml::CommonSlideData>>, name: &str) {
    c_sld.get_or_insert_with(Box::default).name = Some(name.to_owned());
}

/// A layout copied as `id` at `path`: its own relationships but none to its old master.
fn copy_layout(src: &Layout, id: &str, path: String, number: u32) -> Layout {
    let mut l = src.clone();
    id.clone_into(&mut l.id);
    l.path = path;
    l.entry = entry("sldLayoutId", number);
    l.revision = 1;
    l.updated_by = None;
    l.updated_at = None;
    l.rels.retain(|r| !rel_is(r, "slideMaster"));
    crate::ids::tree_ids(
        l.xml
            .c_sld
            .as_deref_mut()
            .and_then(|c| c.sp_tree.as_deref_mut()),
        id,
    );
    l
}

/// `addMaster`.
pub(crate) fn add_master(
    deck: &mut Deck,
    id: &str,
    name: &str,
    theme: Option<&str>,
    from: Option<&str>,
    layout_ids: &[String],
) -> Result<(), Error> {
    let mut taken = taken_ids(deck);
    take_id(&mut taken, id)?;
    for l in layout_ids {
        take_id(&mut taken, l)?;
    }
    // The master to copy, with its theme: one of the deck's, or a new deck's.
    let (src, src_theme): (Master, Theme) = match from {
        Some(f) => {
            let m = deck
                .master(f)
                .ok_or_else(|| Error::not_found("master", f))?
                .clone();
            let t = deck
                .theme(&m.theme)
                .cloned()
                .ok_or_else(|| Error::not_found("theme", &m.theme))?;
            (m, t)
        }
        None => new_master(deck)?,
    };
    let theme = match theme {
        Some(t) => deck
            .theme(t)
            .cloned()
            .ok_or_else(|| Error::not_found("theme", t))?,
        None => src_theme,
    };
    if layout_ids.len() != src.layouts.len() {
        return Err(Error::invalid(format!(
            "layoutIds names {} layouts; the master has {}",
            layout_ids.len(),
            src.layouts.len()
        )));
    }
    let theme_path = free_path(deck, "ppt/theme/theme", &[]);
    let mut theme_id = format!("t{}", crate::ids::part_number(&theme_path).unwrap_or(1));
    while deck.themes.iter().any(|t| t.id == theme_id) {
        theme_id.push('x');
    }
    let master_path = free_path(deck, "ppt/slideMasters/slideMaster", &[]);
    let mut number = next_entry(deck);
    let mut m = src;
    id.clone_into(&mut m.id);
    m.path = master_path;
    m.entry = entry("sldMasterId", number);
    m.theme.clone_from(&theme_id);
    m.revision = 1;
    m.updated_by = None;
    m.updated_at = None;
    m.rels
        .retain(|r| !rel_is(r, "slideLayout") && !rel_is(r, "theme"));
    set_name(&mut m.xml.c_sld, name);
    crate::ids::tree_ids(
        m.xml
            .c_sld
            .as_deref_mut()
            .and_then(|c| c.sp_tree.as_deref_mut()),
        id,
    );
    let mut chosen = Vec::new();
    let layouts = std::mem::take(&mut m.layouts);
    for (l, lid) in layouts.iter().zip(layout_ids) {
        number += 1;
        let path = free_path(deck, "ppt/slideLayouts/slideLayout", &chosen);
        chosen.push(path.clone());
        m.layouts.push(copy_layout(l, lid, path, number));
    }
    deck.themes.push(Theme {
        id: theme_id,
        path: theme_path,
        xml: theme.xml,
        rels: theme.rels,
    });
    deck.masters.push(m);
    Ok(())
}

/// A new deck's master and theme, at this deck's size.
#[cfg(feature = "files")]
fn new_master(deck: &Deck) -> Result<(Master, Theme), Error> {
    let size = crate::template::NewSize::Custom {
        width: crate::api::to_px(deck.size.width),
        height: crate::api::to_px(deck.size.height),
    };
    let mut new = Deck::create(size)?;
    let m = new.masters.remove(0);
    let t = new
        .themes
        .iter()
        .find(|t| t.id == m.theme)
        .cloned()
        .ok_or_else(|| Error::not_found("theme", &m.theme))?;
    Ok((m, t))
}

#[cfg(not(feature = "files"))]
fn new_master(_: &Deck) -> Result<(Master, Theme), Error> {
    Err(Error::invalid("A new master copies another: give from"))
}

fn master_index(deck: &Deck, id: &str) -> Result<usize, Error> {
    deck.masters
        .iter()
        .position(|m| m.id == id)
        .ok_or_else(|| Error::not_found("master", id))
}

const MAP_NAMES: &[&str] = &[
    "bg1", "tx1", "bg2", "tx2", "accent1", "accent2", "accent3", "accent4", "accent5", "accent6",
    "hlink", "folHlink",
];
const THEME_COLORS: &[&str] = &[
    "dk1", "lt1", "dk2", "lt2", "accent1", "accent2", "accent3", "accent4", "accent5", "accent6",
    "hlink", "folHlink",
];

/// `updateMaster`.
pub(crate) fn update_master(deck: &mut Deck, master: &str, set: &MasterSet) -> Result<(), Error> {
    let k = master_index(deck, master)?;
    if let Some(t) = &set.theme
        && deck.theme(t).is_none()
    {
        return Err(Error::not_found("theme", t));
    }
    let m = &mut deck.masters[k];
    if let Some(n) = &set.name {
        set_name(&mut m.xml.c_sld, n);
    }
    if let Some(t) = &set.theme {
        m.theme.clone_from(t);
    }
    if let Some(p) = set.preserve {
        m.xml.preserve = p.then_some(true);
    }
    if let Some(map) = &set.color_map {
        let c = m.xml.clr_map.get_or_insert_with(Box::default);
        for (name, value) in map {
            if !THEME_COLORS.contains(&value.as_str()) {
                return Err(Error::invalid(format!("{value:?} is not a theme colour")));
            }
            let slot = match name.as_str() {
                "bg1" => &mut c.bg1,
                "tx1" => &mut c.tx1,
                "bg2" => &mut c.bg2,
                "tx2" => &mut c.tx2,
                "accent1" => &mut c.accent1,
                "accent2" => &mut c.accent2,
                "accent3" => &mut c.accent3,
                "accent4" => &mut c.accent4,
                "accent5" => &mut c.accent5,
                "accent6" => &mut c.accent6,
                "hlink" => &mut c.hlink,
                "folHlink" => &mut c.fol_hlink,
                other => {
                    return Err(Error::invalid(format!(
                        "{other:?} is not a mapped colour: {}",
                        MAP_NAMES.join(", ")
                    )));
                }
            };
            *slot = Some(value.clone());
        }
    }
    Ok(())
}

/// The slides on any of `layouts`.
fn slides_on(deck: &Deck, layouts: &[&str]) -> Vec<String> {
    deck.slides
        .iter()
        .filter(|s| layouts.contains(&s.layout.as_str()))
        .map(|s| s.id.clone())
        .collect()
}

fn in_use(what: &str, slides: &[String]) -> Error {
    Error::new(
        "in_use",
        format!("{what:?} is used by {}", slides.join(", ")),
    )
    .with_details(serde_json::json!({ "slides": slides }))
}

/// `deleteMaster`.
pub(crate) fn delete_master(deck: &mut Deck, master: &str) -> Result<(), Error> {
    let k = master_index(deck, master)?;
    let layouts: Vec<&str> = deck.masters[k]
        .layouts
        .iter()
        .map(|l| l.id.as_str())
        .collect();
    let users = slides_on(deck, &layouts);
    if !users.is_empty() {
        return Err(in_use(master, &users));
    }
    if deck.masters.len() == 1 {
        return Err(Error::invalid("A deck keeps at least one master"));
    }
    let m = deck.masters.remove(k);
    let shared = deck.masters.iter().any(|x| x.theme == m.theme)
        || deck
            .notes_master
            .as_ref()
            .is_some_and(|n| n.theme.as_deref() == Some(&m.theme))
        || deck
            .handout_master
            .as_ref()
            .is_some_and(|n| n.theme.as_deref() == Some(&m.theme));
    if !shared {
        deck.themes.retain(|t| t.id != m.theme);
    }
    Ok(())
}

/// `addLayout`.
pub(crate) fn add_layout(
    deck: &mut Deck,
    id: &str,
    master: &str,
    name: &str,
    kind: Option<&str>,
    at: Option<usize>,
    from: Option<&str>,
) -> Result<(), Error> {
    let mut taken = taken_ids(deck);
    take_id(&mut taken, id)?;
    let k = master_index(deck, master)?;
    if let Some(kind) = kind {
        check_kind(kind)?;
    }
    let at = at.unwrap_or(deck.masters[k].layouts.len());
    if at > deck.masters[k].layouts.len() {
        return Err(Error::invalid(format!("at {at} is past the last layout")));
    }
    let path = free_path(deck, "ppt/slideLayouts/slideLayout", &[]);
    let number = next_entry(deck);
    let mut l = match from {
        Some(f) => {
            let (_, src) = deck
                .layout(f)
                .ok_or_else(|| Error::not_found("layout", f))?;
            copy_layout(src, id, path, number)
        }
        None => Layout {
            id: id.to_owned(),
            path,
            entry: entry("sldLayoutId", number),
            revision: 1,
            updated_by: None,
            updated_at: None,
            xml: element::<LayoutXml>(
                "<p:sldLayout preserve=\"1\" userDrawn=\"1\" type=\"cust\"><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id=\"1\" name=\"\"/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x=\"0\" y=\"0\"/><a:ext cx=\"0\" cy=\"0\"/><a:chOff x=\"0\" y=\"0\"/><a:chExt cx=\"0\" cy=\"0\"/></a:xfrm></p:grpSpPr></p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>",
            ),
            rels: Rels::new(),
        },
    };
    set_name(&mut l.xml.c_sld, name);
    if let Some(kind) = kind {
        l.xml.kind = Some(kind.to_owned());
    }
    deck.masters[k].layouts.insert(at, l);
    Ok(())
}

fn layout_index(deck: &Deck, id: &str) -> Result<(usize, usize), Error> {
    deck.masters
        .iter()
        .enumerate()
        .find_map(|(m, x)| x.layouts.iter().position(|l| l.id == id).map(|l| (m, l)))
        .ok_or_else(|| Error::not_found("layout", id))
}

/// `updateLayout`.
pub(crate) fn update_layout(deck: &mut Deck, layout: &str, set: &LayoutSet) -> Result<(), Error> {
    let (m, l) = layout_index(deck, layout)?;
    if let Some(k) = &set.kind {
        check_kind(k)?;
    }
    let x = &mut deck.masters[m].layouts[l].xml;
    if let Some(n) = &set.name {
        set_name(&mut x.c_sld, n);
    }
    if let Some(k) = &set.kind {
        x.kind = Some(k.clone());
    }
    if let Some(s) = set.show_master_shapes {
        x.show_master_sp = (!s).then_some(false);
    }
    if let Some(p) = set.preserve {
        x.preserve = p.then_some(true);
    }
    Ok(())
}

/// `moveLayout`.
pub(crate) fn move_layout(deck: &mut Deck, layout: &str, to: usize) -> Result<(), Error> {
    let (m, l) = layout_index(deck, layout)?;
    let list = &mut deck.masters[m].layouts;
    if to >= list.len() {
        return Err(Error::invalid(format!("to {to} is past the last layout")));
    }
    let x = list.remove(l);
    list.insert(to, x);
    Ok(())
}

/// `deleteLayout`.
pub(crate) fn delete_layout(deck: &mut Deck, layout: &str) -> Result<(), Error> {
    let (m, l) = layout_index(deck, layout)?;
    let users = slides_on(deck, &[layout]);
    if !users.is_empty() {
        return Err(in_use(layout, &users));
    }
    if deck.masters[m].layouts.len() == 1 {
        return Err(Error::invalid("A master keeps at least one layout"));
    }
    deck.masters[m].layouts.remove(l);
    Ok(())
}
