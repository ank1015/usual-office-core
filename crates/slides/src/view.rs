//! Reads for the editor (SLIDES-MODEL-018, SLIDES-SHAPE-002, SLIDES-EDIT-004): a slide's
//! objects with their boxes, the layouts, the assets, and the geometry's adjust handles, without
//! a measurer.

#![allow(
    clippy::cast_precision_loss,
    clippy::many_single_char_names,
    clippy::struct_excessive_bools,
    clippy::type_complexity
)]

use crate::Error;
use crate::api::{round2, to_px};
use crate::edit::shapes::{LOCKS, locked};
use crate::model::{Deck, Owner};
use crate::pml::ShapeChoice;
use crate::reads::object_kind;
use serde::Serialize;
use std::collections::BTreeMap;
use usual_drawingml::geometry::{AdjustHandle, CustomGeometry, Geometry, Guide, GuideList, Guides};
use usual_drawingml::props::Transform;

/// A placeholder as [`ObjectView`] gives it.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Slides"))]
pub struct PlaceholderView {
    /// `title`, `ctrTitle`, `body`, `subTitle`, `obj`, `dt`, `ftr`, `sldNum`, …
    #[serde(rename = "type")]
    pub kind: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub index: Option<u32>,
}

/// An object on a slide, as `deck.slide` gives it: its box in slide px, before rotation.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Slides"))]
#[serde(rename_all = "camelCase")]
pub struct ObjectView {
    pub id: String,
    pub name: String,
    /// As `addShape` names it: `shape`, `textBox`, `picture`, `table`, `group`, `connector`, …
    pub kind: String,
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
    /// Degrees clockwise.
    pub rotation: f64,
    pub flip_h: bool,
    pub flip_v: bool,
    pub hidden: bool,
    /// Its alt text's description.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    /// Marked as decorative.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub decorative: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub placeholder: Option<PlaceholderView>,
    /// A placeholder with no text, which shows its prompt in the editor.
    pub empty: bool,
    /// A preset's name, or `custom`.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub geometry: Option<String>,
    /// The preset's adjust values the object sets.
    pub adjust: BTreeMap<String, f64>,
    /// It has a text body.
    pub text: bool,
    /// The locks set (SLIDES-SHAPE-004), by the spec's names.
    pub locks: Vec<String>,
    /// A group's objects, back to front.
    pub children: Vec<ObjectView>,
}

/// A slide with its objects, as `deck.slide` gives it.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Slides"))]
#[serde(rename_all = "camelCase")]
pub struct SlideView {
    pub id: String,
    pub index: usize,
    pub layout: String,
    pub hidden: bool,
    /// Whether the layout's and master's objects show behind it (Hide Background Graphics).
    pub show_master_shapes: bool,
    /// Whether it has a background of its own, not its layout's or master's: Reset Background
    /// is on only then, as in `PowerPoint` for the web.
    pub own_background: bool,
    pub revision: u64,
    /// The slide's own objects, back to front (not the layout's and master's).
    pub shapes: Vec<ObjectView>,
}

/// A layout, as `deck.layouts` gives it.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Slides"))]
pub struct LayoutView {
    pub id: String,
    pub name: String,
    pub master: String,
    /// Its type (`title`, `obj`, `secHead`, `twoObj`, `titleOnly`, `blank`, …), when it gives one.
    #[serde(rename = "type", skip_serializing_if = "Option::is_none")]
    pub kind: Option<String>,
    /// Its placeholders but the date, footer and slide number, in px: what the layout's picture
    /// in the New Slide and Layout galleries outlines.
    pub placeholders: Vec<PlaceholderBox>,
}

/// A layout placeholder's kind and box.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Slides"))]
pub struct PlaceholderBox {
    #[serde(rename = "type")]
    pub kind: String,
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

/// An asset, as `deck.assets` gives it.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Slides"))]
pub struct AssetView {
    pub id: String,
    #[serde(rename = "type")]
    pub content_type: String,
    pub sha256: String,
}

/// An adjust handle of an object's geometry, in the object's own px (its box from 0, 0, before
/// rotation and flips).
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Slides"))]
pub struct HandleView {
    pub x: f64,
    pub y: f64,
    /// `xy` or `polar`.
    pub kind: String,
}

/// A box in slide px: x, y, width, height.
type Frame = [f64; 4];

fn frame_of(t: Option<&Transform>) -> Frame {
    let Some(t) = t else { return [0.0; 4] };
    let o = t.off.as_deref();
    let e = t.ext.as_deref();
    [
        to_px(o.and_then(|o| o.x).unwrap_or(0)),
        to_px(o.and_then(|o| o.y).unwrap_or(0)),
        to_px(e.and_then(|e| e.cx).unwrap_or(0)),
        to_px(e.and_then(|e| e.cy).unwrap_or(0)),
    ]
}

/// How a group maps its children's space to its parent's: scale and offset on each axis.
#[derive(Debug, Clone, Copy)]
pub(crate) struct Space {
    sx: f64,
    sy: f64,
    dx: f64,
    dy: f64,
}

pub(crate) const SAME: Space = Space {
    sx: 1.0,
    sy: 1.0,
    dx: 0.0,
    dy: 0.0,
};

impl Space {
    fn apply(self, [x, y, w, h]: Frame) -> Frame {
        [
            x * self.sx + self.dx,
            y * self.sy + self.dy,
            w * self.sx,
            h * self.sy,
        ]
    }

    /// A box in slide px back in this space: `x`, `y`, `width`, `height`, each when given.
    pub(crate) fn unapply(self, [x, y, w, h]: [Option<f64>; 4]) -> [Option<f64>; 4] {
        [
            x.map(|x| (x - self.dx) / self.sx),
            y.map(|y| (y - self.dy) / self.sy),
            w.map(|w| w / self.sx),
            h.map(|h| h / self.sy),
        ]
    }

    /// A group's children's space, inside this one.
    pub(crate) fn inside(self, t: &Transform) -> Space {
        let [x, y, w, h] = frame_of(Some(t));
        let c = t.ch_off.as_deref();
        let e = t.ch_ext.as_deref();
        let cx = to_px(c.and_then(|c| c.x).unwrap_or(0));
        let cy = to_px(c.and_then(|c| c.y).unwrap_or(0));
        let cw = e.and_then(|e| e.cx).map_or(w, to_px);
        let ch = e.and_then(|e| e.cy).map_or(h, to_px);
        let sx = if cw > 0.0 { w / cw } else { 1.0 };
        let sy = if ch > 0.0 { h / ch } else { 1.0 };
        let local = Space {
            sx,
            sy,
            dx: x - cx * sx,
            dy: y - cy * sy,
        };
        Space {
            sx: self.sx * local.sx,
            sy: self.sy * local.sy,
            dx: self.dx + local.dx * self.sx,
            dy: self.dy + local.dy * self.sy,
        }
    }
}

fn geometry_name(g: &Geometry) -> String {
    match g {
        Geometry::Preset(p) => p.prst.clone().unwrap_or_else(|| "rect".into()),
        Geometry::Custom(_) => "custom".into(),
    }
}

fn own_adjust(g: &Geometry) -> BTreeMap<String, f64> {
    let Geometry::Preset(p) = g else {
        return BTreeMap::new();
    };
    p.av_lst
        .iter()
        .flat_map(|l| &l.guides)
        .filter_map(|gd| {
            let name = gd.name.clone()?;
            let value = gd
                .fmla
                .as_deref()?
                .strip_prefix("val ")?
                .trim()
                .parse()
                .ok()?;
            Some((name, value))
        })
        .collect()
}

impl Deck {
    fn object_view(&self, s: &ShapeChoice, space: Space, resolved: bool) -> ObjectView {
        let r = resolved.then(|| self.resolved_shape(s.id())).flatten();
        let transform = s
            .transform()
            .or_else(|| r.as_ref().and_then(|r| r.transform.as_ref()));
        let [x, y, width, height] = space.apply(frame_of(transform));
        let geometry = s
            .shape_props()
            .and_then(|p| p.geometry.as_deref())
            .or_else(|| r.as_ref().and_then(|r| r.geometry.as_ref()));
        let nv = s.non_visual();
        let children = match s {
            ShapeChoice::Group(_) => {
                let inner = s.transform().map_or(space, |t| space.inside(t));
                s.children()
                    .iter()
                    .map(|c| self.object_view(c, inner, resolved))
                    .collect()
            }
            _ => Vec::new(),
        };
        let placeholder = s.placeholder().map(|p| PlaceholderView {
            kind: p.kind().to_owned(),
            index: p.idx,
        });
        let text = s.text_body();
        ObjectView {
            id: s.id().to_owned(),
            name: nv.and_then(|n| n.name.clone()).unwrap_or_default(),
            kind: object_kind(s).to_owned(),
            x: round2(x),
            y: round2(y),
            width: round2(width),
            height: round2(height),
            rotation: round2(transform.and_then(|t| t.rot).unwrap_or(0) as f64 / 60_000.0),
            flip_h: transform.and_then(|t| t.flip_h) == Some(true),
            flip_v: transform.and_then(|t| t.flip_v) == Some(true),
            hidden: nv.and_then(|n| n.hidden) == Some(true),
            description: nv.and_then(|n| n.descr.clone()),
            decorative: nv.is_some_and(crate::edit::shapes::decorative),
            empty: placeholder.is_some()
                && text.is_none_or(|b| b.plain_text().is_empty())
                && !matches!(s, ShapeChoice::Picture(_) | ShapeChoice::Frame(_)),
            placeholder,
            geometry: geometry.map(geometry_name),
            adjust: geometry.map(own_adjust).unwrap_or_default(),
            text: text.is_some(),
            locks: LOCKS
                .iter()
                .filter(|l| locked(s, l))
                .map(|l| (*l).to_owned())
                .collect(),
            children,
        }
    }

    /// A slide with its own objects, back to front (`deck.slide(id, { resolved })`). Boxes are
    /// in slide px, a group's children too. With `resolved`, a placeholder without a box or
    /// geometry of its own gives its layout's or master's.
    ///
    /// # Errors
    ///
    /// `not_found` for a missing slide.
    pub fn slide_view(&self, id: &str, resolved: bool) -> Result<SlideView, Error> {
        let Some((index, s)) = self.slides.iter().enumerate().find(|(_, s)| s.id == id) else {
            return self.layer_view(id, resolved);
        };
        Ok(SlideView {
            id: s.id.clone(),
            index,
            layout: s.layout.clone(),
            hidden: s.xml.show == Some(false),
            show_master_shapes: s.xml.show_master_sp != Some(false),
            own_background: s.xml.c_sld.as_deref().is_some_and(|c| c.bg.is_some()),
            revision: s.revision,
            shapes: Owner::Slide(s)
                .shapes()
                .iter()
                .map(|x| self.object_view(x, SAME, resolved))
                .collect(),
        })
    }

    /// A layout or master as `deck.slide` gives it, for Slide Master view (SLIDES-EDIT-013):
    /// its index in its master (a master's among the masters), and its master as `layout`.
    fn layer_view(&self, id: &str, resolved: bool) -> Result<SlideView, Error> {
        let (index, layout, revision, show_master_shapes, own_background, owner) =
            if let Some((m, l)) = self.layout(id) {
                let index = m.layouts.iter().position(|x| x.id == id).unwrap_or(0);
                let show = l.xml.show_master_sp != Some(false);
                let own = l.xml.c_sld.as_deref().is_some_and(|c| c.bg.is_some());
                (
                    index,
                    m.id.clone(),
                    l.revision,
                    show,
                    own,
                    Owner::Layout(m, l),
                )
            } else if let Some((index, m)) =
                self.masters.iter().enumerate().find(|(_, m)| m.id == id)
            {
                let own = m.xml.c_sld.as_deref().is_some_and(|c| c.bg.is_some());
                (index, m.id.clone(), m.revision, true, own, Owner::Master(m))
            } else {
                return Err(Error::not_found("slide", id));
            };
        Ok(SlideView {
            id: id.to_owned(),
            index,
            layout,
            hidden: false,
            show_master_shapes,
            own_background,
            revision,
            shapes: owner
                .shapes()
                .iter()
                .map(|x| self.object_view(x, SAME, resolved))
                .collect(),
        })
    }

    /// The layouts of a master, or of every master, in order (`deck.layouts(master?)`).
    ///
    /// # Errors
    ///
    /// `not_found` for a missing master.
    pub fn layout_views(&self, master: Option<&str>) -> Result<Vec<LayoutView>, Error> {
        if let Some(m) = master
            && self.master(m).is_none()
        {
            return Err(Error::not_found("master", m));
        }
        Ok(self
            .masters
            .iter()
            .filter(|m| master.is_none_or(|id| id == m.id))
            .flat_map(|m| {
                m.layouts.iter().map(|l| LayoutView {
                    id: l.id.clone(),
                    name: l
                        .xml
                        .c_sld
                        .as_deref()
                        .and_then(|c| c.name.clone())
                        .unwrap_or_default(),
                    master: m.id.clone(),
                    kind: l.xml.kind.clone(),
                    placeholders: l
                        .xml
                        .c_sld
                        .as_deref()
                        .and_then(|c| c.sp_tree.as_deref())
                        .map(|tree| {
                            tree.shapes
                                .iter()
                                .filter_map(|s| {
                                    let kind = s
                                        .placeholder()?
                                        .kind
                                        .clone()
                                        .unwrap_or_else(|| "body".into());
                                    if matches!(kind.as_str(), "dt" | "ftr" | "sldNum") {
                                        return None;
                                    }
                                    let resolved = self.resolved_shape(s.id());
                                    let t = s.transform().or_else(|| {
                                        resolved.as_ref().and_then(|r| r.transform.as_ref())
                                    });
                                    let [x, y, width, height] = frame_of(t);
                                    Some(PlaceholderBox {
                                        kind,
                                        x: round2(x),
                                        y: round2(y),
                                        width: round2(width),
                                        height: round2(height),
                                    })
                                })
                                .collect()
                        })
                        .unwrap_or_default(),
                })
            })
            .collect())
    }

    /// Every asset: its id, content type and SHA-256 (`deck.assets()`).
    pub fn asset_views(&self) -> Vec<AssetView> {
        self.assets
            .iter()
            .map(|a| AssetView {
                id: a.id.clone(),
                content_type: a.content_type.clone(),
                sha256: a.sha256.clone(),
            })
            .collect()
    }

    /// An object's geometry with its definition, its adjust values and its size in px.
    fn handle_geometry(
        &self,
        id: &str,
    ) -> Result<(&'static CustomGeometry, BTreeMap<String, f64>, f64, f64), Error> {
        let (_, s) = self
            .shape(id)
            .ok_or_else(|| Error::not_found("object", id))?;
        let r = self.resolved_shape(id);
        let geometry = s
            .shape_props()
            .and_then(|p| p.geometry.as_deref())
            .or_else(|| r.as_ref().and_then(|r| r.geometry.as_ref()));
        let Some(Geometry::Preset(p)) = geometry else {
            return Err(Error::invalid(format!("{id} has no preset geometry")));
        };
        let def = p
            .definition()
            .ok_or_else(|| Error::invalid(format!("{id} has no preset geometry")))?;
        let t = s
            .transform()
            .or_else(|| r.as_ref().and_then(|r| r.transform.as_ref()));
        let [_, _, w, h] = frame_of(t);
        Ok((def, own_adjust(geometry.expect("a geometry")), w, h))
    }

    /// An object's adjust handles (SLIDES-EDIT-004), in its own px: none for a geometry without
    /// them.
    ///
    /// # Errors
    ///
    /// `not_found` for a missing object; `invalid_value` for one without a preset geometry.
    pub fn adjust_handles(&self, id: &str) -> Result<Vec<HandleView>, Error> {
        let (def, adjust, w, h) = self.handle_geometry(id)?;
        let evaluated = def.evaluate(w, h, Some(&guide_list(&adjust)));
        let kinds = def.ah_lst.iter().flat_map(|l| &l.handles).map(|h| match h {
            AdjustHandle::Xy(_) => "xy",
            AdjustHandle::Polar(_) => "polar",
        });
        Ok(evaluated
            .handles
            .iter()
            .zip(kinds)
            .map(|(&(x, y), kind)| HandleView {
                x: round2(x),
                y: round2(y),
                kind: kind.to_owned(),
            })
            .collect())
    }

    /// An object's connection sites (SLIDES-SHAPE-014), in its own px: what a connector's end
    /// glues to (`glue` on `updateShape`). None for an object without a preset geometry.
    ///
    /// # Errors
    ///
    /// `not_found` for a missing object.
    pub fn connection_sites(&self, id: &str) -> Result<Vec<HandleView>, Error> {
        let (sites, _, _) = self.connection_sites_own(id)?;
        Ok(sites
            .into_iter()
            .map(|(x, y)| HandleView {
                x: round2(x),
                y: round2(y),
                kind: "site".to_owned(),
            })
            .collect())
    }

    /// An object's connection sites in its own px, with its own width and height.
    pub(crate) fn connection_sites_own(
        &self,
        id: &str,
    ) -> Result<(Vec<(f64, f64)>, f64, f64), Error> {
        match self.handle_geometry(id) {
            Ok((def, adjust, w, h)) => {
                let e = def.evaluate(w, h, Some(&guide_list(&adjust)));
                Ok((e.sites.iter().map(|&(x, y, _)| (x, y)).collect(), w, h))
            }
            Err(e) if e.code() == "not_found" => Err(e),
            Err(_) => Ok((Vec::new(), 0.0, 0.0)),
        }
    }

    /// The adjust values that bring handle `handle` nearest to a point in the object's own px,
    /// within the handle's ranges (`deck.adjustAt(shape, handle, point)`): every adjust value
    /// the object has, with the handle's changed, for `changeShape`.
    ///
    /// # Errors
    ///
    /// As [`Deck::adjust_handles`]; `not_found` for a handle it does not have.
    pub fn adjust_at(
        &self,
        id: &str,
        handle: usize,
        point: (f64, f64),
    ) -> Result<BTreeMap<String, f64>, Error> {
        let (def, mut adjust, w, h) = self.handle_geometry(id)?;
        let found = def
            .ah_lst
            .iter()
            .flat_map(|l| &l.handles)
            .nth(handle)
            .ok_or_else(|| Error::not_found("adjust handle", &handle.to_string()))?;
        // The handle's guides, each with its range: from the definition, as guides or numbers
        // worked out with the values as they are.
        let refs: Vec<(String, String, String)> = match found {
            AdjustHandle::Xy(x) => [
                (x.gd_ref_x.clone(), x.min_x.clone(), x.max_x.clone()),
                (x.gd_ref_y.clone(), x.min_y.clone(), x.max_y.clone()),
            ]
            .into_iter()
            .filter_map(|(r, lo, hi)| Some((r?, lo.unwrap_or_default(), hi.unwrap_or_default())))
            .collect(),
            AdjustHandle::Polar(p) => [
                (p.gd_ref_r.clone(), p.min_r.clone(), p.max_r.clone()),
                (p.gd_ref_ang.clone(), p.min_ang.clone(), p.max_ang.clone()),
            ]
            .into_iter()
            .filter_map(|(r, lo, hi)| Some((r?, lo.unwrap_or_default(), hi.unwrap_or_default())))
            .collect(),
        };
        for (name, _, _) in &refs {
            if !adjust.contains_key(name) {
                let default = def
                    .av_lst
                    .iter()
                    .flat_map(|l| &l.guides)
                    .find(|g| g.name.as_deref() == Some(name))
                    .and_then(|g| g.fmla.as_deref()?.strip_prefix("val ")?.trim().parse().ok())
                    .unwrap_or(0.0);
                adjust.insert(name.clone(), default);
            }
        }
        let distance = |adjust: &BTreeMap<String, f64>| {
            let e = def.evaluate(w, h, Some(&guide_list(adjust)));
            e.handles
                .get(handle)
                .map_or(f64::INFINITY, |&(x, y)| (x - point.0).hypot(y - point.1))
        };
        // Each guide in turn, over its range: sampled, then narrowed around the best.
        for _ in 0..2 {
            for (name, lo, hi) in &refs {
                let guides = guides(def, &adjust, w, h);
                let (mut a, mut b) = (guides.get(lo), guides.get(hi));
                if a > b {
                    std::mem::swap(&mut a, &mut b);
                }
                for _ in 0..4 {
                    let step = (b - a) / 24.0;
                    if step <= 0.0 {
                        break;
                    }
                    let mut best = (f64::INFINITY, adjust[name]);
                    for i in 0..=24 {
                        let v = (a + step * f64::from(i)).round();
                        let mut trial = adjust.clone();
                        trial.insert(name.clone(), v);
                        let d = distance(&trial);
                        if d < best.0 {
                            best = (d, v);
                        }
                    }
                    adjust.insert(name.clone(), best.1);
                    let (lo, hi) = (a, b);
                    a = (best.1 - step).max(lo);
                    b = (best.1 + step).min(hi);
                }
            }
        }
        Ok(adjust)
    }
}

fn guide_list(adjust: &BTreeMap<String, f64>) -> GuideList {
    GuideList {
        guides: adjust
            .iter()
            .map(|(k, v)| Guide {
                name: Some(k.clone()),
                fmla: Some(format!("val {}", v.round())),
                ..Guide::default()
            })
            .collect(),
        ..GuideList::default()
    }
}

/// A geometry's guides at a size with adjust values: what a handle's range names.
fn guides(def: &CustomGeometry, adjust: &BTreeMap<String, f64>, w: f64, h: f64) -> Guides {
    let mut g = Guides::new(w, h);
    let own = guide_list(adjust);
    for list in [def.av_lst.as_deref(), Some(&own), def.gd_lst.as_deref()]
        .into_iter()
        .flatten()
    {
        for gd in &list.guides {
            if let (Some(n), Some(f)) = (&gd.name, &gd.fmla) {
                g.define(n, f);
            }
        }
    }
    g
}
