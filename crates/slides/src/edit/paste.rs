//! Copying between decks (SLIDES-EDIT-012): `deck.clip` takes slides or objects out of one deck
//! with what they use, and `pasteFrom` puts them into another, as `PowerPoint` pastes into
//! another presentation with its theme.

use super::shapes::{blips_mut, renumber};
#[cfg(feature = "views")]
use super::shapes::{kept_check, set_transform};
use super::slides::{insert_slides, new_entry, new_path_besides, rename_tree};
use super::{Place, chart_rel, tree, tree_mut};
#[cfg(feature = "views")]
use super::{at, locate};
use super::{fresh_id, next_drawing_id, place_of, rels_mut, take_id};
use crate::Error;
use crate::chart::ChartPart;
use crate::model::{Deck, Rels, rel_id, rel_is, rel_target};
use crate::ops::Clip;
#[cfg(feature = "views")]
use crate::ops::{ClipAsset, ClipLayout};
use crate::pml::ShapeChoice;
use std::collections::BTreeMap;

/// The relationships of a place.
pub(crate) fn rels_of(deck: &Deck, place: Place) -> Option<&Rels> {
    Some(match place {
        Place::Slide(i) => &deck.slides[i].rels,
        Place::Notes(i) => &deck.slides[i].notes.as_ref()?.rels,
        Place::Layout(m, l) => &deck.masters[m].layouts[l].rels,
        Place::Master(m) => &deck.masters[m].rels,
    })
}

/// Adds to the clip the asset or chart part at `target`; `false` for neither.
#[cfg(feature = "views")]
fn take_part(deck: &Deck, clip: &mut Clip, target: &str) -> bool {
    if let Some(a) = deck.assets.iter().find(|a| a.path == target) {
        if !clip.assets.iter().any(|c| c.path == a.path) {
            clip.assets.push(ClipAsset {
                path: a.path.clone(),
                sha256: a.sha256.clone(),
            });
        }
        return true;
    }
    if let Some(c) = deck.charts.iter().find(|c| c.path == target) {
        if !clip.charts.iter().any(|x| x.path == c.path) {
            clip.charts.push((**c).clone());
        }
        return true;
    }
    false
}

/// Slides, or objects (all from one slide, layout or master), with what they use.
#[cfg(feature = "views")]
pub(crate) fn clip(deck: &Deck, ids: &[String]) -> Result<Clip, Error> {
    let mut out = Clip::default();
    if !ids.is_empty() && ids.iter().all(|id| deck.slide(id).is_some()) {
        for id in ids {
            let mut s = deck.slide(id).expect("a slide").clone();
            super::slides::drop_comments(&mut s);
            if let Some((_, l)) = deck.layout(&s.layout) {
                out.layouts.insert(
                    s.layout.clone(),
                    ClipLayout {
                        name: l
                            .xml
                            .c_sld
                            .as_deref()
                            .and_then(|c| c.name.clone())
                            .unwrap_or_default(),
                        kind: l.xml.kind.clone(),
                    },
                );
            }
            for r in s.rels.iter().chain(s.notes.iter().flat_map(|n| &n.rels)) {
                if !r.external && deck.kept.iter().any(|k| k.path == r.target) {
                    return Err(Error::kept(id));
                }
                take_part(deck, &mut out, &r.target);
            }
            out.slides.push(s);
        }
        return Ok(out);
    }
    let mut place = None;
    for id in ids {
        let loc = locate(deck, id)?;
        if place.is_some_and(|p| p != loc.place) {
            return Err(Error::invalid("The objects are on more than one slide"));
        }
        place = Some(loc.place);
        let mut copy = at(deck, &loc).clone();
        kept_check(&copy)?;
        if matches!(copy, ShapeChoice::Frame(_))
            && super::tables::table_of(&copy).is_none()
            && chart_rel(&copy).is_none()
        {
            return Err(Error::kept(id));
        }
        if copy.placeholder().is_some() {
            // In another deck it is a plain object where it showed.
            let t = deck.resolved_shape(id).and_then(|r| r.transform);
            if let ShapeChoice::Shape(sp) = &mut copy
                && let Some(nv) = sp.nv.as_deref_mut().and_then(|n| n.nv_pr.as_deref_mut())
            {
                nv.ph = None;
            }
            if let Some(t) = t {
                set_transform(&mut copy, t);
            }
        }
        out.shapes.push(copy);
    }
    let Some(place) = place else {
        return Ok(out);
    };
    let rels = rels_of(deck, place).cloned().unwrap_or_default();
    let mut used = Vec::new();
    for s in &mut out.shapes {
        blips_mut(s, &mut |embed| {
            if let Some(rid) = embed.as_deref() {
                used.push(rid.to_owned());
            }
        });
        if let Some(rid) = chart_rel(s) {
            used.push(rid);
        }
    }
    for r in rels {
        if used.contains(&r.id) && take_part(deck, &mut out, &r.target) {
            out.rels.push(r);
        }
    }
    Ok(out)
}

/// This deck's asset with the SHA-256 of the clip's asset at `path`.
fn asset_for(deck: &Deck, clip: &Clip, path: &str) -> Result<String, Error> {
    let sha = &clip
        .assets
        .iter()
        .find(|a| a.path == path)
        .ok_or_else(|| Error::not_found("asset", path))?
        .sha256;
    deck.assets
        .iter()
        .find(|a| &a.sha256 == sha)
        .map(|a| a.path.clone())
        .ok_or_else(|| {
            Error::invalid(format!(
                "The deck has no asset with SHA-256 {sha}: add it first (addAsset)"
            ))
        })
}

/// The clip's chart part at `path`, put into this deck under a new name.
fn chart_for(deck: &mut Deck, clip: &Clip, path: &str, id: &str) -> Result<String, Error> {
    let part = clip
        .charts
        .iter()
        .find(|c| c.path == path)
        .ok_or_else(|| Error::kept(id))?;
    if !part.rels.is_empty() {
        return Err(Error::kept(id));
    }
    let new = super::charts::new_path(deck);
    deck.charts.push(std::sync::Arc::new(ChartPart {
        path: new.clone(),
        ..part.clone()
    }));
    Ok(new)
}

/// `pasteFrom`.
pub(crate) fn paste(
    deck: &mut Deck,
    clip: &Clip,
    ids: &BTreeMap<String, String>,
    on: Option<&str>,
    at: Option<usize>,
) -> Result<(), Error> {
    let mut added = usual_base::FxHashSet::default();
    for new in ids.values() {
        take_id(deck, &mut added, new)?;
    }
    if !clip.shapes.is_empty() {
        let on = on.ok_or_else(|| Error::invalid("Objects are pasted on a slide: give on"))?;
        let target = place_of(deck, on)?;
        for s in &clip.shapes {
            let mut copy = s.clone();
            let mut rels = rels_mut(deck, target).clone();
            let mut failed = None;
            blips_mut(&mut copy, &mut |embed| {
                let Some(path) = embed.as_deref().and_then(|rid| rel_target(&clip.rels, rid))
                else {
                    return;
                };
                match asset_for(deck, clip, path) {
                    Ok(p) => *embed = Some(rel_id(&mut rels, "image", &p)),
                    Err(e) => failed = Some(e),
                }
            });
            if let Some(e) = failed {
                return Err(e);
            }
            if let Some(rid) = chart_rel(&copy) {
                let path = rel_target(&clip.rels, &rid).ok_or_else(|| Error::kept(s.id()))?;
                let new = chart_for(deck, clip, path, s.id())?;
                let id = rel_id(&mut rels, "chart", &new);
                if let ShapeChoice::Frame(f) = &mut copy
                    && let Some(data) = f.graphic.as_deref_mut().and_then(|g| g.data.as_deref_mut())
                    && !data.kept.children().is_empty()
                {
                    for k in data.kept.children_mut() {
                        if k.raw.xml.contains("c:chart") {
                            k.raw.xml = k
                                .raw
                                .xml
                                .replace(&format!("\"{rid}\""), &format!("\"{id}\""));
                        }
                    }
                }
            }
            *rels_mut(deck, target) = rels;
            let mut next = next_drawing_id(tree(deck, target));
            renumber(&mut copy, ids, &mut next)?;
            tree_mut(deck, target).shapes.push(copy);
        }
        return Ok(());
    }
    let at = at.unwrap_or(deck.slides.len());
    if at > deck.slides.len() {
        return Err(Error::invalid(format!("at {at} is past the last slide")));
    }
    // Where each copied slide goes, for links between them.
    let mut paths = BTreeMap::new();
    let mut copies: Vec<crate::model::Slide> = Vec::new();
    for source in &clip.slides {
        let new_id = ids.get(&source.id).ok_or_else(|| {
            Error::invalid(format!("ids names no new id for the slide {:?}", source.id))
        })?;
        let made: Vec<String> = copies.iter().map(|c| c.path.clone()).collect();
        let path = new_path_besides(deck, "ppt/slides/slide", &made);
        paths.insert(source.path.clone(), path.clone());
        let mut s = source.clone();
        s.id.clone_from(new_id);
        s.path = path;
        copies.push(s);
    }
    let layouts: Vec<(String, String, Option<String>, String)> = deck
        .masters
        .iter()
        .flat_map(|m| {
            m.layouts.iter().map(|l| {
                (
                    l.id.clone(),
                    l.xml
                        .c_sld
                        .as_deref()
                        .and_then(|c| c.name.clone())
                        .unwrap_or_default(),
                    l.xml.kind.clone(),
                    l.path.clone(),
                )
            })
        })
        .collect();
    let notes_master = if clip.slides.iter().any(|s| s.notes.is_some()) {
        Some(super::notes::ensure_notes_master(deck)?)
    } else {
        None
    };
    let mut notes_made: Vec<String> = Vec::new();
    for (k, s) in copies.iter_mut().enumerate() {
        let source = &clip.slides[k];
        let want = clip
            .layouts
            .get(&source.layout)
            .cloned()
            .unwrap_or_default();
        let layout = layouts
            .iter()
            .find(|l| !want.name.is_empty() && l.1 == want.name)
            .or_else(|| {
                layouts
                    .iter()
                    .find(|l| want.kind.is_some() && l.2 == want.kind)
            })
            .or_else(|| layouts.first())
            .ok_or_else(|| Error::invalid("The deck has no layout"))?;
        s.layout.clone_from(&layout.0);
        let mut missing = Vec::new();
        if let Some(t) = s
            .xml
            .c_sld
            .as_deref_mut()
            .and_then(|c| c.sp_tree.as_deref_mut())
        {
            rename_tree(&mut t.shapes, ids, &mut missing);
        }
        if let Some(m) = missing.first() {
            return Err(Error::invalid(format!("ids names no new id for {m:?}")));
        }
        let mut rels = Rels::new();
        for r in &s.rels {
            let mut r = r.clone();
            if r.external {
                rels.push(r);
                continue;
            }
            r.written.clear();
            if rel_is(&r, "slideLayout") {
                r.target.clone_from(&layout.3);
            } else if rel_is(&r, "notesSlide") {
                // Set with the notes page below.
            } else if rel_is(&r, "slide") {
                // A link to a slide not pasted with it goes to the copy itself.
                let to = paths.get(&r.target).unwrap_or(&s.path).clone();
                r.target = to;
            } else if rel_is(&r, "chart") {
                r.target = chart_for(deck, clip, &r.target, &s.id)?;
            } else if clip.assets.iter().any(|a| a.path == r.target) {
                r.target = asset_for(deck, clip, &r.target)?;
            } else {
                return Err(Error::kept(&source.id));
            }
            rels.push(r);
        }
        s.rels = rels;
        s.entry = new_entry(deck);
        if let Some(n) = s.entry.id {
            s.entry.id = Some(n + k as u32);
        }
        s.revision = 1;
        if let (Some(n), Some(master)) = (&mut s.notes, &notes_master) {
            let notes_path = new_path_besides(deck, "ppt/notesSlides/notesSlide", &notes_made);
            notes_made.push(notes_path.clone());
            for r in &mut s.rels {
                if rel_is(r, "notesSlide") {
                    r.target.clone_from(&notes_path);
                }
            }
            n.path = notes_path;
            n.rels
                .retain(|r| rel_is(r, "slide") || rel_is(r, "notesMaster"));
            for r in &mut n.rels {
                r.written.clear();
                r.target = if rel_is(r, "slide") {
                    s.path.clone()
                } else {
                    master.clone()
                };
            }
            if let Some(t) = n
                .xml
                .c_sld
                .as_deref_mut()
                .and_then(|c| c.sp_tree.as_deref_mut())
            {
                let prefix = format!("n{}", s.id.trim_start_matches('s'));
                let mut stack: Vec<&mut ShapeChoice> = t.shapes.iter_mut().collect();
                while let Some(x) = stack.pop() {
                    let base = format!(
                        "{prefix}-{}",
                        x.non_visual().and_then(|n| n.id).unwrap_or(0)
                    );
                    x.set_id(fresh_id(deck, &mut added, &base));
                    if let ShapeChoice::Group(g) = x {
                        stack.extend(g.shapes.iter_mut());
                    }
                }
            }
        } else {
            s.notes = None;
            s.rels.retain(|r| !rel_is(r, "notesSlide"));
        }
        if let Some(timing) = s.xml.timing.as_deref_mut() {
            let new_id = s.id.clone();
            crate::timing::walk_nodes_mut(
                timing
                    .tn_lst
                    .as_deref_mut()
                    .map_or(&mut [][..], |l| &mut l.nodes[..]),
                &mut |n| {
                    if let Some(c) = n.c_tn_mut()
                        && !c.effect.is_empty()
                    {
                        c.effect = fresh_id(
                            deck,
                            &mut added,
                            &format!("{new_id}-a{}", c.id.unwrap_or(0)),
                        );
                    }
                },
            );
        }
    }
    insert_slides(deck, at, copies);
    Ok(())
}
