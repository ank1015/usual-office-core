//! Slides and sections (SLIDES-MODEL-006, -009, -011).

#![allow(
    clippy::format_push_string,
    clippy::format_collect,
    clippy::many_single_char_names,
    clippy::similar_names,
    clippy::too_many_lines
)]

use super::{Place, check_new_id, element, escape, fresh_id, next_drawing_id, take_id};
use crate::Error;
use crate::model::{Deck, RT, Rel, Section, Slide, rel_is};
use crate::ops::SlideSet;
use crate::pml::{IdEntry, Placeholder, ShapeChoice, SlideXml};
use std::collections::{BTreeMap, BTreeSet};

/// The sections of each slide by id, in slide order.
fn membership(deck: &Deck) -> Vec<(String, Option<String>)> {
    deck.slides
        .iter()
        .enumerate()
        .map(|(i, s)| (s.id.clone(), deck.section_of(i).map(|x| x.id.clone())))
        .collect()
}

/// Gives sections their first slides again from each slide's section. Sections keep their
/// order; an empty one starts where the one before it ends.
fn reflow(deck: &mut Deck, member: &BTreeMap<String, Option<String>>) {
    let mut end = 0;
    for sec in &mut deck.sections {
        let first = deck
            .slides
            .iter()
            .position(|s| member.get(&s.id).and_then(Option::as_ref) == Some(&sec.id));
        let last = deck
            .slides
            .iter()
            .rposition(|s| member.get(&s.id).and_then(Option::as_ref) == Some(&sec.id));
        sec.start = first.unwrap_or(end).max(end);
        end = last.map_or(sec.start, |l| l + 1).max(sec.start);
    }
}

/// The section a slide put at `at` joins: that of the slide before it, or of the first slide.
fn section_at(deck: &Deck, at: usize) -> Option<String> {
    if deck.slides.is_empty() {
        return deck.sections.first().map(|s| s.id.clone());
    }
    deck.section_of(at.saturating_sub(1).min(deck.slides.len() - 1))
        .map(|s| s.id.clone())
}

/// Puts slides into the list at `at`, in the section there.
pub(crate) fn insert_slides(deck: &mut Deck, at: usize, new: Vec<Slide>) {
    let mut member: BTreeMap<String, Option<String>> = membership(deck).into_iter().collect();
    let section = section_at(deck, at);
    for s in &new {
        member.insert(s.id.clone(), section.clone());
    }
    let at = at.min(deck.slides.len());
    deck.slides
        .splice(at..at, new.into_iter().map(std::sync::Arc::new));
    reflow(deck, &member);
}

fn slide_index(deck: &Deck, id: &str) -> Result<usize, Error> {
    deck.slides
        .iter()
        .position(|s| s.id == id)
        .ok_or_else(|| Error::not_found("slide", id))
}

/// A path for a new part: `prefix<n>.xml` with n past every part of the deck.
pub(crate) fn new_path(deck: &Deck, prefix: &str) -> String {
    new_path_besides(deck, prefix, &[])
}

/// `new_path`, past `besides` too: parts about to be added.
pub(crate) fn new_path_besides(deck: &Deck, prefix: &str, besides: &[String]) -> String {
    let mut taken: BTreeSet<String> = deck.package.order.iter().cloned().collect();
    taken.extend(besides.iter().cloned());
    for s in &deck.slides {
        taken.insert(s.path.clone());
        taken.extend(s.notes.iter().map(|n| n.path.clone()));
        taken.extend(s.comments.iter().map(|n| n.path.clone()));
    }
    for m in &deck.masters {
        taken.insert(m.path.clone());
        taken.extend(m.layouts.iter().map(|l| l.path.clone()));
    }
    taken.extend(deck.themes.iter().map(|t| t.path.clone()));
    taken.extend(deck.notes_master.iter().map(|t| t.path.clone()));
    let mut n = 1;
    loop {
        let p = format!("{prefix}{n}.xml");
        if !taken.contains(&p) {
            return p;
        }
        n += 1;
    }
}

pub(crate) fn new_entry(deck: &Deck) -> IdEntry {
    let next = deck
        .slides
        .iter()
        .filter_map(|s| s.entry.id)
        .max()
        .map_or(256, |n| n + 1);
    IdEntry {
        name: "sldId".into(),
        id: Some(next),
        ..IdEntry::default()
    }
}

pub(crate) fn rel(kind: &str, target: &str, id: &str) -> Rel {
    Rel {
        id: id.into(),
        kind: format!("{RT}{kind}"),
        target: target.into(),
        external: false,
        written: String::new(),
    }
}

/// The placeholder types a slide shows from its layout (not date, footer, number, header).
fn shown(ph: &Placeholder) -> bool {
    !matches!(ph.kind(), "dt" | "ftr" | "sldNum" | "hdr" | "sldImg")
}

fn ph_xml(ph: &Placeholder) -> String {
    let mut a = String::new();
    if let Some(k) = &ph.kind {
        a.push_str(&format!(" type=\"{k}\""));
    }
    if let Some(o) = &ph.orient {
        a.push_str(&format!(" orient=\"{o}\""));
    }
    if let Some(s) = &ph.sz {
        a.push_str(&format!(" sz=\"{s}\""));
    }
    if let Some(i) = ph.idx {
        a.push_str(&format!(" idx=\"{i}\""));
    }
    format!("<p:ph{a}/>")
}

/// A layout object's name without its number: "Title 1" gives "Title".
fn base_name(name: &str) -> &str {
    match name.rsplit_once(' ') {
        Some((base, n)) if n.bytes().all(|b| b.is_ascii_digit()) && !base.is_empty() => base,
        _ => name,
    }
}

/// An empty placeholder on a slide for a layout's placeholder.
pub(crate) fn empty_placeholder(
    layout_shape: &ShapeChoice,
    drawing_id: u32,
) -> Option<ShapeChoice> {
    let ph = layout_shape.placeholder()?;
    let name = base_name(
        layout_shape
            .non_visual()
            .and_then(|n| n.name.as_deref())
            .unwrap_or("Placeholder"),
    );
    let text = if matches!(
        ph.kind(),
        "pic" | "tbl" | "chart" | "media" | "clipArt" | "dgm"
    ) {
        ""
    } else {
        "<p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:endParaRPr lang=\"en-US\" dirty=\"0\"/></a:p></p:txBody>"
    };
    super::fragment(&format!(
        "<p:sp><p:nvSpPr><p:cNvPr id=\"{drawing_id}\" name=\"{} {}\"/><p:cNvSpPr><a:spLocks noGrp=\"1\"/></p:cNvSpPr><p:nvPr>{}</p:nvPr></p:nvSpPr><p:spPr/>{text}</p:sp>",
        escape(name),
        drawing_id - 1,
        ph_xml(ph)
    ))
}

/// The layout's placeholders a slide shows, in its order.
fn layout_placeholders(deck: &Deck, layout: &str) -> Result<Vec<ShapeChoice>, Error> {
    let (m, l) = deck
        .layout(layout)
        .ok_or_else(|| Error::not_found("layout", layout))?;
    Ok(crate::model::Owner::Layout(m, l)
        .shapes()
        .iter()
        .filter(|s| s.placeholder().is_some_and(shown))
        .cloned()
        .collect())
}

pub(crate) fn add(deck: &mut Deck, id: &str, layout: &str, at: Option<usize>) -> Result<(), Error> {
    let mut added = usual_base::FxHashSet::default();
    take_id(deck, &mut added, id)?;
    let (_, l) = deck
        .layout(layout)
        .ok_or_else(|| Error::not_found("layout", layout))?;
    let layout_path = l.path.clone();
    let phs = layout_placeholders(deck, layout)?;

    let mut xml: SlideXml = element(
        "<p:sld><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id=\"1\" name=\"\"/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x=\"0\" y=\"0\"/><a:ext cx=\"0\" cy=\"0\"/><a:chOff x=\"0\" y=\"0\"/><a:chExt cx=\"0\" cy=\"0\"/></a:xfrm></p:grpSpPr></p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>",
    );
    let tree = xml
        .c_sld
        .as_deref_mut()
        .and_then(|c| c.sp_tree.as_deref_mut())
        .expect("a new slide's tree");
    for (n, p) in phs.iter().enumerate() {
        if let Some(mut s) = empty_placeholder(p, n as u32 + 2) {
            s.set_id(fresh_id(deck, &mut added, &format!("{id}-{}", n + 1)));
            tree.shapes.push(s);
        }
    }
    let path = new_path(deck, "ppt/slides/slide");
    let slide = Slide {
        id: id.into(),
        path,
        entry: new_entry(deck),
        layout: layout.into(),
        revision: 1,
        updated_by: None,
        updated_at: None,
        xml,
        rels: vec![rel("slideLayout", &layout_path, "rId1")],
        notes: None,
        comments: None,
        threads: None,
    };
    let at = at.unwrap_or(deck.slides.len());
    if at > deck.slides.len() {
        return Err(Error::invalid(format!("at {at} is past the last slide")));
    }
    insert_slides(deck, at, vec![slide]);
    Ok(())
}

/// Copies an object tree with new ids: from `ids`, or made for what a caller does not name
/// (notes pages, effects).
pub(crate) fn rename_tree(
    shapes: &mut [ShapeChoice],
    ids: &BTreeMap<String, String>,
    missing: &mut Vec<String>,
) {
    for s in shapes {
        if !s.id().is_empty() {
            match ids.get(s.id()) {
                Some(n) => s.set_id(n.clone()),
                None => missing.push(s.id().to_owned()),
            }
        }
        if let ShapeChoice::Group(g) = s {
            rename_tree(&mut g.shapes, ids, missing);
        }
    }
}

pub(crate) fn duplicate(
    deck: &mut Deck,
    slides: &[String],
    ids: &BTreeMap<String, String>,
    at: Option<usize>,
) -> Result<(), Error> {
    let mut added = usual_base::FxHashSet::default();
    for new in ids.values() {
        take_id(deck, &mut added, new)?;
    }
    let mut last = 0;
    let mut copies = Vec::new();
    for sid in slides {
        let i = slide_index(deck, sid)?;
        last = last.max(i + 1);
        let mut s = (*deck.slides[i]).clone();
        let new_id = ids
            .get(sid)
            .ok_or_else(|| Error::invalid(format!("ids names no new id for the slide {sid:?}")))?;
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
        // Rels to kept parts (charts, embedded objects) can't be shared by two slides.
        for r in &s.rels {
            if !r.external && deck.kept.iter().any(|k| k.path == r.target) {
                return Err(Error::kept(sid));
            }
        }
        // Comments stay with their slide, as PowerPoint copies slides.
        drop_comments(&mut s);
        s.id.clone_from(new_id);
        s.path = new_path(deck, "ppt/slides/slide");
        // Paths taken by copies before this one.
        while copies.iter().any(|c: &Slide| c.path == s.path) {
            let n = crate::ids::part_number(&s.path).unwrap_or(1) + 1;
            s.path = format!("ppt/slides/slide{n}.xml");
        }
        s.entry = new_entry(deck);
        if let Some(n) = s.entry.id {
            s.entry.id = Some(n + copies.len() as u32);
        }
        s.revision = 1;
        s.comments = None;
        s.rels.retain(|r| !rel_is(r, "comments"));
        if let Some(n) = &mut s.notes {
            let mut notes_path = new_path(deck, "ppt/notesSlides/notesSlide");
            while copies
                .iter()
                .any(|c: &Slide| c.notes.as_ref().is_some_and(|x| x.path == notes_path))
            {
                let k = crate::ids::part_number(&notes_path).unwrap_or(1) + 1;
                notes_path = format!("ppt/notesSlides/notesSlide{k}.xml");
            }
            for r in &mut s.rels {
                if rel_is(r, "notesSlide") {
                    r.target.clone_from(&notes_path);
                    r.written.clear();
                }
            }
            n.path = notes_path;
            for r in &mut n.rels {
                if rel_is(r, "slide") {
                    r.target.clone_from(&s.path);
                    r.written.clear();
                }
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
        }
        if let Some(timing) = s.xml.timing.as_deref_mut() {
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
        copies.push(s);
    }
    let at = at.unwrap_or(last);
    if at > deck.slides.len() {
        return Err(Error::invalid(format!("at {at} is past the last slide")));
    }
    insert_slides(deck, at, copies);
    Ok(())
}

pub(crate) fn delete(deck: &mut Deck, slides: &[String]) -> Result<(), Error> {
    let gone: BTreeSet<&str> = slides.iter().map(String::as_str).collect();
    for s in slides {
        slide_index(deck, s)?;
    }
    let member: BTreeMap<String, Option<String>> = membership(deck).into_iter().collect();
    deck.slides.retain(|s| !gone.contains(s.id.as_str()));
    for show in &mut deck.shows {
        show.slides.retain(|s| !gone.contains(s.as_str()));
    }
    reflow(deck, &member);
    Ok(())
}

pub(crate) fn move_to(
    deck: &mut Deck,
    slides: &[String],
    to: usize,
    into: Option<&str>,
) -> Result<(), Error> {
    for s in slides {
        slide_index(deck, s)?;
    }
    if let Some(id) = into
        && !deck.sections.iter().any(|s| s.id == id)
    {
        return Err(Error::not_found("section", id));
    }
    let mut member: BTreeMap<String, Option<String>> = membership(deck).into_iter().collect();
    let mut moving: Vec<std::sync::Arc<Slide>> = Vec::new();
    for id in slides {
        let i = slide_index(deck, id)?;
        moving.push(deck.slides.remove(i));
    }
    if to > deck.slides.len() {
        // The batch puts everything back.
        return Err(Error::invalid(format!(
            "to {to} is past the slides that remain"
        )));
    }
    // The moved slides join the section asked for, or that of the slide before them, or of the
    // first.
    let section = if let Some(id) = into {
        Some(id.to_owned())
    } else if to == 0 {
        deck.slides
            .first()
            .and_then(|s| member.get(&s.id).cloned().flatten())
    } else {
        member.get(&deck.slides[to - 1].id).cloned().flatten()
    }
    .or_else(|| {
        if deck.slides.is_empty() {
            deck.sections.first().map(|s| s.id.clone())
        } else {
            None
        }
    });
    for s in &moving {
        member.insert(s.id.clone(), section.clone());
    }
    deck.slides.splice(to..to, moving);
    reflow(deck, &member);
    Ok(())
}

pub(crate) fn update(deck: &mut Deck, slide: &str, set: &SlideSet) -> Result<(), Error> {
    let i = slide_index(deck, slide)?;
    let x = &mut deck.slide_mut(i).xml;
    if let Some(h) = set.hidden {
        x.show = (h).then_some(false);
    }
    if let Some(m) = set.show_master_shapes {
        x.show_master_sp = (!m).then_some(false);
    }
    Ok(())
}

/// How well a slide's placeholder matches a layout's: by type and index, by type, or as
/// content.
fn match_rank(slide: &Placeholder, layout: &Placeholder) -> Option<u8> {
    let same_type = slide.kind() == layout.kind()
        || (matches!(slide.kind(), "title" | "ctrTitle")
            && matches!(layout.kind(), "title" | "ctrTitle"));
    if same_type && slide.idx == layout.idx {
        Some(0)
    } else if same_type {
        Some(1)
    } else if matches!(slide.kind(), "obj" | "body") && matches!(layout.kind(), "obj" | "body") {
        Some(2)
    } else {
        None
    }
}

fn has_content(s: &ShapeChoice) -> bool {
    match s {
        ShapeChoice::Shape(sp) => sp.tx_body.as_deref().is_some_and(|t| !t.is_empty()),
        _ => true,
    }
}

pub(crate) fn set_layout(deck: &mut Deck, slides: &[String], layout: &str) -> Result<(), Error> {
    let (_, l) = deck
        .layout(layout)
        .ok_or_else(|| Error::not_found("layout", layout))?;
    let layout_path = l.path.clone();
    let targets = layout_placeholders(deck, layout)?;
    let mut added = usual_base::FxHashSet::default();
    for sid in slides {
        let i = slide_index(deck, sid)?;
        if deck.slides[i].layout == layout {
            continue;
        }
        // Each slide placeholder takes the best free match, in the slide's order.
        let shapes: Vec<ShapeChoice> = crate::model::Owner::Slide(&deck.slides[i])
            .shapes()
            .to_vec();
        let mut used = vec![false; targets.len()];
        let mut plan: Vec<Option<usize>> = Vec::new();
        for s in &shapes {
            let Some(ph) = s.placeholder().filter(|p| shown(p)) else {
                plan.push(None);
                continue;
            };
            let best = (0..3u8).find_map(|rank| {
                targets.iter().enumerate().position(|(k, t)| {
                    !used[k] && t.placeholder().and_then(|tp| match_rank(ph, tp)) == Some(rank)
                })
            });
            if let Some(k) = best {
                used[k] = true;
            }
            plan.push(best.or(Some(usize::MAX)));
        }
        let mut kept = Vec::new();
        for (s, p) in shapes.into_iter().zip(plan) {
            match p {
                None => kept.push(s),
                Some(usize::MAX) => {
                    if has_content(&s) {
                        // Unmatched with content: stays where it shows now.
                        let at = deck.resolved_shape(s.id()).and_then(|r| r.transform);
                        let mut s = s;
                        if let Some(t) = at {
                            super::shapes::set_transform(&mut s, t);
                        }
                        kept.push(s);
                    }
                }
                Some(k) => {
                    let mut s = s;
                    let tp = targets[k].placeholder().cloned().unwrap_or_default();
                    super::shapes::retarget_placeholder(&mut s, &tp);
                    kept.push(s);
                }
            }
        }
        let tree = super::tree_mut(deck, Place::Slide(i));
        tree.shapes = kept;
        for (k, t) in targets.iter().enumerate() {
            if !used[k] {
                let next = next_drawing_id(super::tree(deck, Place::Slide(i)));
                if let Some(mut s) = empty_placeholder(t, next) {
                    let new_id = fresh_id(deck, &mut added, &format!("{sid}-{}", k + 1));
                    s.set_id(new_id);
                    super::tree_mut(deck, Place::Slide(i)).shapes.push(s);
                }
            }
        }
        let s = deck.slide_mut(i);
        s.layout = layout.into();
        for r in &mut s.rels {
            if rel_is(r, "slideLayout") {
                r.target.clone_from(&layout_path);
                r.written.clear();
            }
        }
    }
    Ok(())
}

/// A section's GUID, from its id: the same every time.
pub(crate) fn guid(id: &str) -> String {
    let h = crate::sha256_hex(id.as_bytes()).to_ascii_uppercase();
    format!(
        "{{{}-{}-{}-{}-{}}}",
        &h[0..8],
        &h[8..12],
        &h[12..16],
        &h[16..20],
        &h[20..32]
    )
}

pub(crate) fn add_section(deck: &mut Deck, id: &str, name: &str, at: usize) -> Result<(), Error> {
    check_new_id(deck, id)?;
    if at > deck.slides.len() {
        return Err(Error::invalid(format!("at {at} is past the last slide")));
    }
    let k = deck.sections.iter().filter(|s| s.start <= at).count();
    deck.sections.insert(
        k,
        Section {
            id: id.into(),
            name: name.into(),
            start: at,
            guid: Some(guid(id)),
            kept: usual_drawingml::Kept::default(),
        },
    );
    Ok(())
}

fn section_index(deck: &Deck, id: &str) -> Result<usize, Error> {
    deck.sections
        .iter()
        .position(|s| s.id == id)
        .ok_or_else(|| Error::not_found("section", id))
}

pub(crate) fn rename_section(deck: &mut Deck, section: &str, name: &str) -> Result<(), Error> {
    let i = section_index(deck, section)?;
    name.clone_into(&mut deck.sections[i].name);
    Ok(())
}

pub(crate) fn move_section(deck: &mut Deck, section: &str, to: usize) -> Result<(), Error> {
    let i = section_index(deck, section)?;
    if to >= deck.sections.len() {
        return Err(Error::invalid(format!("to {to} is past the last section")));
    }
    let member: BTreeMap<String, Option<String>> = membership(deck).into_iter().collect();
    let sec = deck.sections.remove(i);
    deck.sections.insert(to, sec);
    // Slides in no section stay first; then each section's slides in the sections' order.
    let mut slides = std::mem::take(&mut deck.slides);
    let mut ordered: Vec<std::sync::Arc<Slide>> = slides
        .iter()
        .filter(|s| member.get(&s.id).cloned().flatten().is_none())
        .cloned()
        .collect();
    for sec in &deck.sections {
        ordered.extend(
            slides
                .iter()
                .filter(|s| member.get(&s.id).and_then(Option::as_ref) == Some(&sec.id))
                .cloned(),
        );
    }
    slides.clear();
    deck.slides = ordered;
    reflow(deck, &member);
    Ok(())
}

pub(crate) fn delete_section(deck: &mut Deck, section: &str, slides: &str) -> Result<(), Error> {
    let i = section_index(deck, section)?;
    let end = deck
        .sections
        .get(i + 1)
        .map_or(deck.slides.len(), |s| s.start);
    let mut member: BTreeMap<String, Option<String>> = membership(deck).into_iter().collect();
    match slides {
        "keep" => {
            let before = i.checked_sub(1).map(|k| deck.sections[k].id.clone());
            for v in member.values_mut() {
                if v.as_deref() == Some(section) {
                    v.clone_from(&before);
                }
            }
            deck.sections.remove(i);
            reflow(deck, &member);
        }
        "delete" => {
            let ids: Vec<String> = deck.slides[deck.sections[i].start..end]
                .iter()
                .map(|s| s.id.clone())
                .collect();
            deck.sections.remove(i);
            delete(deck, &ids)?;
        }
        other => {
            return Err(Error::invalid(format!(
                "slides is keep or delete, not {other:?}"
            )));
        }
    }
    Ok(())
}

/// Takes a slide's comments off it, with their relationships and the extension that names
/// the modern ones.
pub(crate) fn drop_comments(s: &mut Slide) {
    s.comments = None;
    s.threads = None;
    s.rels.retain(|r| {
        !(crate::model::rel_is(r, "comments") || r.kind == crate::model::MODERN_COMMENTS)
    });
    super::comments::set_comment_rel(s, None);
}
