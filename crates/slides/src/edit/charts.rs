//! Charts (SLIDES-CHART-001, -003): a new chart's frame and part, `updateChart` and
//! `setChartData`, and a chart part copied with its frame.

use super::{Place, at, locate, rels_mut};
use crate::Error;
use crate::chart::{self, ChartPart, ChartSpec};
use crate::model::{Deck, rel_target};
use crate::pml::ShapeChoice;
use serde_json::Value;

/// The `r:id` a chart frame names its part by.
pub(crate) fn chart_rel(s: &ShapeChoice) -> Option<String> {
    let ShapeChoice::Frame(f) = s else {
        return None;
    };
    let data = f.graphic.as_deref()?.data.as_deref()?;
    if data.uri.as_deref() != Some(crate::pml::CHART_URI) {
        return None;
    }
    data.kept.children().iter().find_map(|k| {
        let node = k.raw.parse()?;
        node.is("c:chart")
            .then(|| node.attr("r:id").map(str::to_owned))
            .flatten()
    })
}

/// The index in `deck.charts` of a chart object's part.
pub(crate) fn part_of(deck: &Deck, shape: &str) -> Result<usize, Error> {
    let loc = locate(deck, shape)?;
    let s = at(deck, &loc);
    let rid = chart_rel(s).ok_or_else(|| Error::invalid(format!("{shape:?} is not a chart")))?;
    let (owner, _) = deck
        .shape(shape)
        .ok_or_else(|| Error::not_found("chart", shape))?;
    let rels = crate::insert::owner_rels(&owner).ok_or_else(|| Error::kept(shape))?;
    let path = rel_target(rels, &rid).ok_or_else(|| Error::kept(shape))?;
    deck.charts
        .iter()
        .position(|c| c.path == path)
        .ok_or_else(|| Error::kept(shape))
}

/// A part name for a new chart.
pub(crate) fn new_path(deck: &Deck) -> String {
    let taken = |p: &str| {
        deck.charts.iter().any(|c| c.path.eq_ignore_ascii_case(p))
            || deck.kept.iter().any(|k| k.path.eq_ignore_ascii_case(p))
            || deck.assets.iter().any(|a| a.path.eq_ignore_ascii_case(p))
    };
    let mut n = 1;
    loop {
        let p = format!("ppt/charts/chart{n}.xml");
        if !taken(&p) {
            return p;
        }
        n += 1;
    }
}

/// A new chart's frame XML, its part added to the deck and named from `place`'s relationships.
pub(crate) fn new_chart_xml(
    deck: &mut Deck,
    place: Place,
    spec: Option<&ChartSpec>,
    data: Option<&Vec<Vec<Value>>>,
    xfrm: &str,
    n: u32,
    name: &str,
) -> Result<String, Error> {
    let spec = spec.cloned().unwrap_or_default();
    chart::check_spec(&spec)?;
    let data = data.cloned().unwrap_or_default();
    chart::check_data(&data)?;
    let mut model = chart::new_model(&spec, &data);
    if model.series.is_empty() {
        return Err(Error::invalid("A chart's data has a series"));
    }
    let link = spec.link.clone().flatten();
    model.style = spec.style.clone().unwrap_or_else(|| "colorful".into());
    let path = new_path(deck);
    deck.charts.push(std::sync::Arc::new(ChartPart {
        path: path.clone(),
        xml: chart::part_xml(&model),
        rels: Vec::new(),
        link,
    }));
    let rid = crate::model::rel_id(rels_mut(deck, place), "chart", &path);
    // The frame's transform is `p:xfrm`.
    let xfrm = xfrm
        .replace("<a:xfrm", "<p:xfrm")
        .replace("</a:xfrm>", "</p:xfrm>");
    Ok(format!(
        "<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id=\"{n}\" name=\"{name}\"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr>{xfrm}<a:graphic><a:graphicData uri=\"{}\"><c:chart xmlns:c=\"http://schemas.openxmlformats.org/drawingml/2006/chart\" r:id=\"{rid}\"/></a:graphicData></a:graphic></p:graphicFrame>",
        crate::pml::CHART_URI
    ))
}

/// `updateChart`.
pub(crate) fn update(deck: &mut Deck, shape: &str, set: &ChartSpec) -> Result<(), Error> {
    chart::check_spec(set)?;
    let i = part_of(deck, shape)?;
    let part = std::sync::Arc::make_mut(&mut deck.charts[i]);
    let mut model = chart::read(&part.xml).ok_or_else(|| Error::kept(shape))?;
    if model.kind == "other" && set.kind.is_none() && set != &ChartSpec::default() {
        return Err(Error::kept(shape));
    }
    chart::apply_spec(&mut model, set);
    if let Some(link) = &set.link {
        part.link.clone_from(link);
    }
    let only_link = ChartSpec {
        link: None,
        ..set.clone()
    } == ChartSpec::default();
    if !only_link {
        part.xml = chart::rewrite(&part.xml, &model, set.style.is_none());
    }
    Ok(())
}

/// `setChartData`.
pub(crate) fn set_data(deck: &mut Deck, shape: &str, data: &[Vec<Value>]) -> Result<(), Error> {
    chart::check_data(data)?;
    let i = part_of(deck, shape)?;
    let part = std::sync::Arc::make_mut(&mut deck.charts[i]);
    let mut model = chart::read(&part.xml).ok_or_else(|| Error::kept(shape))?;
    if model.kind == "other" {
        return Err(Error::kept(shape));
    }
    chart::set_data(&mut model, data);
    if model.series.is_empty() {
        return Err(Error::invalid("A chart's data has a series"));
    }
    part.xml = chart::rewrite(&part.xml, &model, true);
    Ok(())
}

/// A copied chart frame gets a part of its own, named from the place it goes to. A chart whose
/// part has relationships of its own (an embedded workbook) is kept: copying is refused.
pub(crate) fn copy_part(
    deck: &mut Deck,
    copy: &mut ShapeChoice,
    from: Place,
    to: Place,
) -> Result<(), Error> {
    let Some(rid) = chart_rel(copy) else {
        return Ok(());
    };
    let source = rels_mut(deck, from).clone();
    let path = rel_target(&source, &rid)
        .ok_or_else(|| Error::kept(copy.id()))?
        .to_owned();
    let part = deck
        .charts
        .iter()
        .find(|c| c.path == path)
        .map(|c| (**c).clone())
        .ok_or_else(|| Error::kept(copy.id()))?;
    if !part.rels.is_empty() {
        return Err(Error::kept(copy.id()));
    }
    let new = new_path(deck);
    deck.charts.push(std::sync::Arc::new(ChartPart {
        path: new.clone(),
        ..part
    }));
    let id = crate::model::rel_id(rels_mut(deck, to), "chart", &new);
    if let ShapeChoice::Frame(f) = copy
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
    Ok(())
}

/// Drops chart parts no object names any more, and the relationships to them: their object was
/// deleted. A place holding objects the engine keeps as they were is left alone.
pub(crate) fn prune(deck: &mut Deck) {
    if deck.charts.is_empty() {
        return;
    }
    let chart_kind = |r: &crate::model::Rel| r.kind.ends_with("/chart");
    for place in super::places(deck) {
        let mut used = std::collections::BTreeSet::new();
        let mut unsure = false;
        if let Some(t) = super::tree(deck, place) {
            crate::model::walk(&t.shapes, &mut |s| match s {
                ShapeChoice::Alternate(_) | ShapeChoice::Other(_) => unsure = true,
                _ => {
                    if let Some(id) = chart_rel(s) {
                        used.insert(id);
                    }
                }
            });
        }
        if unsure {
            continue;
        }
        rels_mut(deck, place).retain(|r| !chart_kind(r) || used.contains(&r.id));
    }
    let mut named = std::collections::BTreeSet::new();
    for place in super::places(deck) {
        named.extend(rels_mut(deck, place).iter().map(|r| r.target.clone()));
    }
    deck.charts.retain(|c| named.contains(&c.path));
}
