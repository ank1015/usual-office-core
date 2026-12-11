//! Connector glue (SLIDES-SHAPE-014): a connector's ends glued to connection sites of other
//! objects, as `a:stCxn` and `a:endCxn`, and moved with those objects.

#[cfg(feature = "views")]
use super::shapes;
use super::{Place, locate, tree};
use crate::Error;
use crate::model::{Deck, walk};
#[cfg(feature = "views")]
use crate::ops::ShapeSet;
use crate::ops::{Glue, GlueSet};
use crate::pml::ShapeChoice;
#[cfg(feature = "views")]
use crate::view::ObjectView;
use usual_drawingml::props::Connection;

/// Glues or unglues a connector's ends.
pub(crate) fn set(deck: &mut Deck, id: &str, glue: &GlueSet) -> Result<(), Error> {
    let loc = locate(deck, id)?;
    let ids = drawing_ids(deck, loc.place);
    let connection = |g: &Option<Glue>| -> Result<Option<Box<Connection>>, Error> {
        g.as_ref()
            .map(|g| {
                let (n, _) = ids
                    .iter()
                    .find(|(_, own)| *own == g.shape)
                    .ok_or_else(|| Error::not_found("object", &g.shape))?;
                if g.shape == id {
                    return Err(Error::invalid("A connector does not glue to itself"));
                }
                Ok(Box::new(Connection {
                    id: Some(*n),
                    idx: Some(g.site),
                    ..Connection::default()
                }))
            })
            .transpose()
    };
    let start = glue.start.as_ref().map(&connection).transpose()?;
    let end = glue.end.as_ref().map(&connection).transpose()?;
    let ShapeChoice::Connector(c) = super::at_mut(deck, &loc) else {
        return Err(Error::invalid(format!("{id} is not a connector")));
    };
    let props =
        c.nv.get_or_insert_with(Box::default)
            .c_nv_cxn_sp_pr
            .get_or_insert_with(Box::default);
    if let Some(s) = start {
        props.st_cxn = s;
    }
    if let Some(e) = end {
        props.end_cxn = e;
    }
    reroute(deck, loc.place);
    Ok(())
}

/// Every object's `DrawingML` id with its own id, in a place.
fn drawing_ids(deck: &Deck, place: Place) -> Vec<(u32, String)> {
    let mut out = Vec::new();
    if let Some(t) = tree(deck, place) {
        walk(&t.shapes, &mut |s| {
            if let Some(n) = s.non_visual().and_then(|n| n.id) {
                out.push((n, s.id().to_owned()));
            }
        });
    }
    out
}

/// A connection site of an object in slide px, worked out from its view.
#[cfg(feature = "views")]
fn site(deck: &Deck, o: &ObjectView, index: u32) -> Option<(f64, f64)> {
    let (sites, w, h) = deck.connection_sites_own(&o.id).ok()?;
    let &(sx, sy) = sites.get(index as usize)?;
    let fx = if w > 0.0 { sx / w } else { 0.5 };
    let fy = if h > 0.0 { sy / h } else { 0.5 };
    let mut x = fx * o.width;
    let mut y = fy * o.height;
    if o.flip_h {
        x = o.width - x;
    }
    if o.flip_v {
        y = o.height - y;
    }
    let (cx, cy) = (o.width / 2.0, o.height / 2.0);
    let a = o.rotation.to_radians();
    let (dx, dy) = (x - cx, y - cy);
    Some((
        o.x + cx + dx * a.cos() - dy * a.sin(),
        o.y + cy + dx * a.sin() + dy * a.cos(),
    ))
}

/// A top-level connector with glue: its id and each end's object and site.
#[cfg(feature = "views")]
type Glued = (String, Option<(u32, u32)>, Option<(u32, u32)>);

#[cfg(feature = "views")]
fn flatten<'a>(list: &'a [ObjectView], out: &mut Vec<&'a ObjectView>) {
    for o in list {
        out.push(o);
        flatten(&o.children, out);
    }
}

/// Moves the ends of a slide's glued connectors to the sites they are glued to.
#[cfg(not(feature = "views"))]
pub(crate) fn reroute(_deck: &mut Deck, _place: Place) {}

/// Moves the ends of a slide's glued connectors to the sites they are glued to.
#[cfg(feature = "views")]
pub(crate) fn reroute(deck: &mut Deck, place: Place) {
    let Place::Slide(i) = place else { return };
    let Some(t) = tree(deck, place) else { return };
    // The top-level connectors that have glue: their id and their two ends' glue.
    let glued: Vec<Glued> = t
        .shapes
        .iter()
        .filter_map(|s| {
            let ShapeChoice::Connector(c) = s else {
                return None;
            };
            let p = c.nv.as_deref()?.c_nv_cxn_sp_pr.as_deref()?;
            let end = |c: &Option<Box<Connection>>| {
                c.as_deref().and_then(|c| Some((c.id?, c.idx.unwrap_or(0))))
            };
            let (a, b) = (end(&p.st_cxn), end(&p.end_cxn));
            (a.is_some() || b.is_some()).then(|| (s.id().to_owned(), a, b))
        })
        .collect();
    if glued.is_empty() {
        return;
    }
    let ids = drawing_ids(deck, place);
    let slide = deck.slides[i].id.clone();
    let Ok(view) = deck.slide_view(&slide, false) else {
        return;
    };
    let mut flat = Vec::new();
    flatten(&view.shapes, &mut flat);
    let by_drawing = |n: u32| {
        let own = ids.iter().find(|(d, _)| *d == n)?.1.as_str();
        flat.iter().find(|o| o.id == own).copied()
    };
    let mut sets = Vec::new();
    for (id, a, b) in glued {
        let Some(c) = flat.iter().find(|o| o.id == id) else {
            continue;
        };
        // The ends as the connector has them, then each glued one where its site is.
        let mut start = (
            if c.flip_h { c.x + c.width } else { c.x },
            if c.flip_v { c.y + c.height } else { c.y },
        );
        let mut end = (
            if c.flip_h { c.x } else { c.x + c.width },
            if c.flip_v { c.y } else { c.y + c.height },
        );
        if let Some(p) = a.and_then(|(n, k)| site(deck, by_drawing(n)?, k)) {
            start = p;
        }
        if let Some(p) = b.and_then(|(n, k)| site(deck, by_drawing(n)?, k)) {
            end = p;
        }
        let r = |v: f64| (v * 100.0).round() / 100.0;
        let set = ShapeSet {
            x: Some(Some(r(start.0.min(end.0)))),
            y: Some(Some(r(start.1.min(end.1)))),
            width: Some(Some(r((end.0 - start.0).abs()))),
            height: Some(Some(r((end.1 - start.1).abs()))),
            rotation: Some(0.0),
            flip_h: Some(end.0 < start.0),
            flip_v: Some(end.1 < start.1),
            ..ShapeSet::default()
        };
        let near =
            |a: f64, b: Option<Option<f64>>| (r(a) - b.flatten().unwrap_or_default()).abs() < 0.01;
        let same = near(c.x, set.x)
            && near(c.y, set.y)
            && near(c.width, set.width)
            && near(c.height, set.height)
            && c.flip_h == (end.0 < start.0)
            && c.flip_v == (end.1 < start.1);
        if !same {
            sets.push((id, set));
        }
    }
    for (id, set) in sets {
        let _ = shapes::update_plain(deck, &id, &set);
    }
}
