//! Objects (SLIDES-SHAPE-001 to -016).

#![allow(
    clippy::format_push_string,
    clippy::format_collect,
    clippy::many_single_char_names,
    clippy::similar_names,
    clippy::too_many_lines
)]
// Lengths are EMU, at most about 5 × 10^7 (±5,376 px), far inside what an f64 holds exactly.
#![allow(clippy::cast_precision_loss)]

use super::{
    Loc, Place, at, at_mut, check_new_id, escape, fragment, list_mut, locate, next_drawing_id,
    place_of, rels_mut, take_id, tree, tree_mut,
};
use crate::Error;
use crate::api::{FillSpec, in_range, px, size};
use crate::model::{Deck, rel_id};
use crate::ops::{AddShape, Offset, RestackTo, ShapeSet};
use crate::pml::{Placeholder, ShapeChoice};
use std::collections::BTreeMap;
use usual_drawingml::geometry::is_preset_name;
use usual_drawingml::props::{Effects, Fill, Line, Locks, Point, ShapeProps, Size, Transform};

/// The theme's default shape style (SLIDES-THEME-006): line accent 1 darker, fill accent 1,
/// text light 1 in the minor font.
const SHAPE_STYLE: &str = "<p:style><a:lnRef idx=\"2\"><a:schemeClr val=\"accent1\"><a:shade val=\"50000\"/></a:schemeClr></a:lnRef><a:fillRef idx=\"1\"><a:schemeClr val=\"accent1\"/></a:fillRef><a:effectRef idx=\"0\"><a:schemeClr val=\"accent1\"/></a:effectRef><a:fontRef idx=\"minor\"><a:schemeClr val=\"lt1\"/></a:fontRef></p:style>";
const LINE_STYLE: &str = "<p:style><a:lnRef idx=\"1\"><a:schemeClr val=\"accent1\"/></a:lnRef><a:fillRef idx=\"0\"><a:schemeClr val=\"accent1\"/></a:fillRef><a:effectRef idx=\"0\"><a:schemeClr val=\"accent1\"/></a:effectRef><a:fontRef idx=\"minor\"><a:schemeClr val=\"tx1\"/></a:fontRef></p:style>";

/// `PowerPoint`'s name for a new object of a geometry.
fn default_name(kind: &str, geometry: &str) -> String {
    match (kind, geometry) {
        ("textBox", _) => "TextBox".into(),
        ("picture", _) => "Picture".into(),
        ("table", _) => "Table".into(),
        ("chart", _) => "Chart".into(),
        ("connector", "line") => "Straight Connector".into(),
        ("connector", "straightConnector1") => "Straight Arrow Connector".into(),
        ("connector", g) if g.starts_with("bent") => "Connector: Elbow".into(),
        ("connector", _) => "Connector: Curved".into(),
        (_, "rect") => "Rectangle".into(),
        (_, "roundRect") => "Rectangle: Rounded Corners".into(),
        (_, "ellipse") => "Oval".into(),
        (_, "triangle") => "Isosceles Triangle".into(),
        (_, "rtTriangle") => "Right Triangle".into(),
        (_, "line") => "Straight Connector".into(),
        (_, "rightArrow") => "Arrow: Right".into(),
        (_, "leftArrow") => "Arrow: Left".into(),
        (_, "upArrow") => "Arrow: Up".into(),
        (_, "downArrow") => "Arrow: Down".into(),
        (_, "star5") => "Star: 5 Points".into(),
        (_, "hexagon") => "Hexagon".into(),
        (_, "diamond") => "Diamond".into(),
        (_, g) => {
            let mut c = g.chars();
            c.next()
                .map_or_else(String::new, |f| f.to_uppercase().chain(c).collect())
        }
    }
}

fn check_geometry(name: &str) -> Result<(), Error> {
    if is_preset_name(name) {
        Ok(())
    } else {
        Err(Error::invalid(format!("{name:?} is not a preset geometry")))
    }
}

fn geometry_xml(name: &str, adjust: Option<&BTreeMap<String, f64>>) -> Result<String, Error> {
    check_geometry(name)?;
    let mut gd = String::new();
    for (k, v) in adjust.into_iter().flatten() {
        if !super::valid_id(k) {
            return Err(Error::invalid(format!("{k:?} is not an adjust name")));
        }
        gd.push_str(&format!(
            "<a:gd name=\"{k}\" fmla=\"val {}\"/>",
            in_range(*v, -1e7, 1e7, "An adjust")?.round()
        ));
    }
    Ok(format!(
        "<a:prstGeom prst=\"{name}\"><a:avLst>{gd}</a:avLst></a:prstGeom>"
    ))
}

fn rotation(deg: f64) -> Result<i64, Error> {
    let d = crate::api::finite(deg, "rotation")?;
    if !(0.0..360.0).contains(&d) {
        return Err(Error::invalid(format!(
            "rotation is from 0 up to 360, not {d}"
        )));
    }
    Ok((d * 60_000.0).round() as i64)
}

fn xfrm_xml(a: &AddShape, w: f64, h: f64) -> Result<String, Error> {
    let rot = match a.rotation {
        Some(r) if r != 0.0 => format!(" rot=\"{}\"", rotation(r)?),
        _ => String::new(),
    };
    Ok(format!(
        "<a:xfrm{rot}><a:off x=\"{}\" y=\"{}\"/><a:ext cx=\"{}\" cy=\"{}\"/></a:xfrm>",
        px(a.x.unwrap_or(0.0), "x")?,
        px(a.y.unwrap_or(0.0), "y")?,
        size(w, "width")?,
        size(h, "height")?
    ))
}

/// Paragraphs of plain text, `\n` between them.
pub(crate) fn paragraphs_xml(text: &str) -> String {
    text.split('\n')
        .map(|p| {
            if p.is_empty() {
                "<a:p><a:endParaRPr lang=\"en-US\" dirty=\"0\"/></a:p>".to_owned()
            } else {
                let runs: Vec<String> = p
                    .split(usual_drawingml::text::LINE_BREAK)
                    .map(|r| {
                        if r.is_empty() {
                            String::new()
                        } else {
                            format!(
                                "<a:r><a:rPr lang=\"en-US\" dirty=\"0\"/><a:t>{}</a:t></a:r>",
                                escape(r)
                            )
                        }
                    })
                    .collect();
                format!(
                    "<a:p>{}</a:p>",
                    runs.join("<a:br><a:rPr lang=\"en-US\" dirty=\"0\"/></a:br>")
                )
            }
        })
        .collect()
}

#[allow(clippy::too_many_lines)]
pub(crate) fn add(deck: &mut Deck, a: &AddShape) -> Result<(), Error> {
    check_new_id(deck, &a.id)?;
    let place = place_of(deck, &a.on)?;
    let n = next_drawing_id(tree(deck, place));
    let geometry = a.geometry.clone().unwrap_or_else(|| {
        if a.kind == "connector" {
            "line"
        } else {
            "rect"
        }
        .to_owned()
    });
    let name = escape(
        &a.name
            .clone()
            .unwrap_or_else(|| format!("{} {}", default_name(&a.kind, &geometry), n - 1)),
    );
    let text = a.text.as_deref().map(paragraphs_xml);
    let xml = match a.kind.as_str() {
        "shape" => format!(
            "<p:sp><p:nvSpPr><p:cNvPr id=\"{n}\" name=\"{name}\"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr>{}{}</p:spPr>{SHAPE_STYLE}<p:txBody><a:bodyPr rtlCol=\"0\" anchor=\"ctr\"/><a:lstStyle/>{}</p:txBody></p:sp>",
            xfrm_xml(a, a.width.unwrap_or(100.0), a.height.unwrap_or(100.0))?,
            geometry_xml(&geometry, a.adjust.as_ref())?,
            text.map_or_else(
                || "<a:p><a:pPr algn=\"ctr\"/><a:endParaRPr lang=\"en-US\" dirty=\"0\"/></a:p>"
                    .to_owned(),
                |t| t.replace("<a:p>", "<a:p><a:pPr algn=\"ctr\"/>")
            )
        ),
        "textBox" => format!(
            "<p:sp><p:nvSpPr><p:cNvPr id=\"{n}\" name=\"{name}\"/><p:cNvSpPr txBox=\"1\"/><p:nvPr/></p:nvSpPr><p:spPr>{}<a:prstGeom prst=\"rect\"><a:avLst/></a:prstGeom><a:noFill/></p:spPr><p:txBody><a:bodyPr wrap=\"square\" rtlCol=\"0\"><a:spAutoFit/></a:bodyPr><a:lstStyle/>{}</p:txBody></p:sp>",
            xfrm_xml(a, a.width.unwrap_or(200.0), a.height.unwrap_or(38.4))?,
            text.unwrap_or_else(
                || "<a:p><a:endParaRPr lang=\"en-US\" dirty=\"0\"/></a:p>".to_owned()
            )
        ),
        "picture" => {
            let asset = a
                .asset
                .as_deref()
                .ok_or_else(|| Error::invalid("A picture names its asset"))?;
            let found = deck
                .asset(asset)
                .ok_or_else(|| Error::not_found("asset", asset))?;
            if !found.content_type.starts_with("image/") {
                return Err(Error::invalid(format!("{asset:?} is not a picture")));
            }
            let (Some(w), Some(h)) = (a.width, a.height) else {
                return Err(Error::invalid("A picture gives its width and height"));
            };
            let path = found.path.clone();
            let rid = rel_id(rels_mut(deck, place), "image", &path);
            format!(
                "<p:pic><p:nvPicPr><p:cNvPr id=\"{n}\" name=\"{name}\"/><p:cNvPicPr><a:picLocks noChangeAspect=\"1\"/></p:cNvPicPr><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed=\"{rid}\"/><a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr>{}<a:prstGeom prst=\"rect\"><a:avLst/></a:prstGeom></p:spPr></p:pic>",
                xfrm_xml(a, w, h)?
            )
        }
        "table" => super::tables::new_table_xml(deck, a, n, &name)?,
        "chart" => {
            // 640 × 360 px in the middle of the slide, unless given.
            let (w, h) = (a.width.unwrap_or(640.0), a.height.unwrap_or(360.0));
            let placed = AddShape {
                x: a.x.or(Some((crate::api::to_px(deck.size.width) - w) / 2.0)),
                y: a.y
                    .or(Some((crate::api::to_px(deck.size.height) - h) / 2.0)),
                ..a.clone()
            };
            let xfrm = xfrm_xml(&placed, w, h)?;
            super::charts::new_chart_xml(
                deck,
                place,
                a.chart.as_ref(),
                a.data.as_ref(),
                &xfrm,
                n,
                &name,
            )?
        }
        "connector" => {
            if !matches!(
                geometry.as_str(),
                "line"
                    | "straightConnector1"
                    | "bentConnector2"
                    | "bentConnector3"
                    | "bentConnector4"
                    | "bentConnector5"
                    | "curvedConnector2"
                    | "curvedConnector3"
                    | "curvedConnector4"
                    | "curvedConnector5"
            ) {
                return Err(Error::invalid(format!(
                    "{geometry:?} is not a connector's geometry"
                )));
            }
            format!(
                "<p:cxnSp><p:nvCxnSpPr><p:cNvPr id=\"{n}\" name=\"{name}\"/><p:cNvCxnSpPr/><p:nvPr/></p:nvCxnSpPr><p:spPr>{}{}</p:spPr>{LINE_STYLE}</p:cxnSp>",
                xfrm_xml(a, a.width.unwrap_or(100.0), a.height.unwrap_or(0.0))?,
                geometry_xml(&geometry, a.adjust.as_ref())?
            )
        }
        "placeholder" => placeholder_xml(deck, place, a, n)?,
        "group" => return Err(Error::invalid("A group is made with the group operation")),
        k => {
            return Err(Error::invalid(format!(
                "{k:?} is not a kind addShape makes"
            )));
        }
    };
    let mut shape: ShapeChoice = fragment(&xml).expect("the engine writes objects it reads");
    shape.set_id(a.id.clone());
    if a.kind == "table" {
        super::tables::name_rows_and_columns(&mut shape, a);
        super::tables::ensure_default_style(deck);
    }
    if a.fill.is_some() || a.line.is_some() || a.effects.is_some() {
        let set = ShapeSet {
            fill: a.fill.clone().map(Some),
            line: a.line.clone().map(Some),
            effects: a.effects.clone().map(Some),
            ..ShapeSet::default()
        };
        apply_style(deck, place, &mut shape, &set)?;
    }
    let list = &mut tree_mut(deck, place).shapes;
    let at = a.at.unwrap_or(list.len());
    if at > list.len() {
        return Err(Error::invalid(format!("at {at} is past the last object")));
    }
    list.insert(at, shape);
    deck.invalidate_index();
    Ok(())
}

/// A layout's new content or text placeholder, with the master's five levels of prompt text,
/// as Slide Master › Insert Placeholder adds it (SLIDES-EDIT-013).
fn placeholder_xml(deck: &Deck, place: Place, a: &AddShape, n: u32) -> Result<String, Error> {
    if !matches!(place, Place::Layout(..)) {
        return Err(Error::invalid("A placeholder is added to a layout"));
    }
    let (ph, label) = match a.placeholder.as_deref() {
        Some("content") => ("", "Content Placeholder"),
        Some("text") => (" type=\"body\" sz=\"quarter\"", "Text Placeholder"),
        _ => return Err(Error::invalid("A placeholder is content or text")),
    };
    let idx = tree(deck, place)
        .and_then(|t| t.shapes.iter().filter_map(|s| s.placeholder()?.idx).max())
        .unwrap_or(0)
        .max(9)
        + 1;
    let name = escape(
        &a.name
            .clone()
            .unwrap_or_else(|| format!("{label} {}", n - 1)),
    );
    let levels = [
        "Click to edit Master text styles",
        "Second level",
        "Third level",
        "Fourth level",
        "Fifth level",
    ]
    .iter()
    .enumerate()
    .map(|(i, t)| {
        let lvl = if i == 0 {
            String::new()
        } else {
            format!("<a:pPr lvl=\"{i}\"/>")
        };
        format!("<a:p>{lvl}<a:r><a:rPr lang=\"en-US\"/><a:t>{t}</a:t></a:r></a:p>")
    })
    .collect::<String>();
    Ok(format!(
        "<p:sp><p:nvSpPr><p:cNvPr id=\"{n}\" name=\"{name}\"/><p:cNvSpPr><a:spLocks noGrp=\"1\"/></p:cNvSpPr><p:nvPr><p:ph{ph} idx=\"{idx}\"/></p:nvPr></p:nvSpPr><p:spPr>{}</p:spPr><p:txBody><a:bodyPr/><a:lstStyle/>{levels}</p:txBody></p:sp>",
        xfrm_xml(a, a.width.unwrap_or(480.0), a.height.unwrap_or(270.0))?
    ))
}

/// An object's own locks.
fn locks(s: &ShapeChoice) -> Option<&Locks> {
    match s {
        ShapeChoice::Shape(x) => x.nv.as_deref()?.c_nv_sp_pr.as_deref()?.locks.as_deref(),
        ShapeChoice::Picture(x) => x.nv.as_deref()?.c_nv_pic_pr.as_deref()?.locks.as_deref(),
        ShapeChoice::Connector(x) => x.nv.as_deref()?.c_nv_cxn_sp_pr.as_deref()?.locks.as_deref(),
        ShapeChoice::Group(x) => x.nv.as_deref()?.c_nv_grp_sp_pr.as_deref()?.locks.as_deref(),
        ShapeChoice::Frame(x) => {
            x.nv.as_deref()?
                .c_nv_graphic_frame_pr
                .as_deref()?
                .locks
                .as_deref()
        }
        _ => None,
    }
}

fn locks_mut(s: &mut ShapeChoice) -> Option<&mut Locks> {
    Some(match s {
        ShapeChoice::Shape(x) => {
            x.nv.get_or_insert_with(Box::default)
                .c_nv_sp_pr
                .get_or_insert_with(Box::default)
                .locks
                .get_or_insert_with(Box::default)
        }
        ShapeChoice::Picture(x) => {
            x.nv.get_or_insert_with(Box::default)
                .c_nv_pic_pr
                .get_or_insert_with(Box::default)
                .locks
                .get_or_insert_with(Box::default)
        }
        ShapeChoice::Connector(x) => {
            x.nv.get_or_insert_with(Box::default)
                .c_nv_cxn_sp_pr
                .get_or_insert_with(Box::default)
                .locks
                .get_or_insert_with(Box::default)
        }
        ShapeChoice::Group(x) => {
            x.nv.get_or_insert_with(Box::default)
                .c_nv_grp_sp_pr
                .get_or_insert_with(Box::default)
                .locks
                .get_or_insert_with(Box::default)
        }
        ShapeChoice::Frame(x) => {
            x.nv.get_or_insert_with(Box::default)
                .c_nv_graphic_frame_pr
                .get_or_insert_with(Box::default)
                .locks
                .get_or_insert_with(Box::default)
        }
        _ => return None,
    })
}

/// The spec's lock names and `DrawingML`'s flags.
pub(crate) const LOCKS: [&str; 12] = [
    "group",
    "select",
    "rotate",
    "aspect",
    "move",
    "resize",
    "editPoints",
    "adjust",
    "arrowheads",
    "shapeType",
    "text",
    "crop",
];

fn lock_flag<'a>(l: &'a mut Locks, name: &str) -> &'a mut Option<bool> {
    match name {
        "group" => &mut l.no_grp,
        "select" => &mut l.no_select,
        "rotate" => &mut l.no_rot,
        "aspect" => &mut l.no_change_aspect,
        "move" => &mut l.no_move,
        "resize" => &mut l.no_resize,
        "editPoints" => &mut l.no_edit_points,
        "adjust" => &mut l.no_adjust_handles,
        "arrowheads" => &mut l.no_change_arrowheads,
        "shapeType" => &mut l.no_change_shape_type,
        "text" => &mut l.no_text_edit,
        _ => &mut l.no_crop,
    }
}

/// Whether an object is locked against a change (SLIDES-SHAPE-004).
pub(crate) fn locked(s: &ShapeChoice, name: &str) -> bool {
    let Some(l) = locks(s) else { return false };
    let flag = match name {
        "group" => l.no_grp,
        "select" => l.no_select,
        "rotate" => l.no_rot,
        "aspect" => l.no_change_aspect,
        "move" => l.no_move,
        "resize" => l.no_resize,
        "editPoints" => l.no_edit_points,
        "adjust" => l.no_adjust_handles,
        "arrowheads" => l.no_change_arrowheads,
        "shapeType" => l.no_change_shape_type,
        "text" => l.no_text_edit,
        _ => l.no_crop,
    };
    flag == Some(true)
}

pub(crate) fn kept_check(s: &ShapeChoice) -> Result<(), Error> {
    if matches!(s, ShapeChoice::Alternate(_) | ShapeChoice::Other(_)) {
        Err(Error::kept(s.id()))
    } else {
        Ok(())
    }
}

/// An object's own transform, made when it has none.
fn transform_mut(s: &mut ShapeChoice) -> Option<&mut Transform> {
    Some(match s {
        ShapeChoice::Shape(x) => x
            .sp_pr
            .get_or_insert_with(Box::default)
            .xfrm
            .get_or_insert_with(Box::default),
        ShapeChoice::Connector(x) => x
            .sp_pr
            .get_or_insert_with(Box::default)
            .xfrm
            .get_or_insert_with(Box::default),
        ShapeChoice::Picture(x) => x
            .sp_pr
            .get_or_insert_with(Box::default)
            .xfrm
            .get_or_insert_with(Box::default),
        ShapeChoice::Group(x) => x
            .grp_sp_pr
            .get_or_insert_with(Box::default)
            .xfrm
            .get_or_insert_with(Box::default),
        ShapeChoice::Frame(x) => x.xfrm.get_or_insert_with(Box::default),
        ShapeChoice::ContentPart(x) => x.xfrm.get_or_insert_with(Box::default),
        _ => return None,
    })
}

fn clear_transform(s: &mut ShapeChoice) {
    match s {
        ShapeChoice::Shape(x) => {
            if let Some(p) = &mut x.sp_pr {
                p.xfrm = None;
            }
        }
        ShapeChoice::Picture(x) => {
            if let Some(p) = &mut x.sp_pr {
                p.xfrm = None;
            }
        }
        ShapeChoice::Frame(x) => x.xfrm = None,
        _ => {}
    }
}

pub(crate) fn set_transform(s: &mut ShapeChoice, t: Transform) {
    if let Some(x) = transform_mut(s) {
        *x = t;
    }
}

/// Points a slide placeholder at another layout placeholder: its type and index, and its own
/// position goes, so it takes the layout's.
pub(crate) fn retarget_placeholder(s: &mut ShapeChoice, to: &Placeholder) {
    let nv = match s {
        ShapeChoice::Shape(x) => x.nv.as_deref_mut().and_then(|n| n.nv_pr.as_deref_mut()),
        ShapeChoice::Picture(x) => x.nv.as_deref_mut().and_then(|n| n.nv_pr.as_deref_mut()),
        ShapeChoice::Frame(x) => x.nv.as_deref_mut().and_then(|n| n.nv_pr.as_deref_mut()),
        _ => None,
    };
    if let Some(nv) = nv
        && let Some(ph) = nv.ph.as_deref_mut()
    {
        ph.kind.clone_from(&to.kind);
        ph.idx = to.idx;
        ph.orient.clone_from(&to.orient);
        ph.sz.clone_from(&to.sz);
    }
    clear_transform(s);
}

fn props_mut(s: &mut ShapeChoice) -> Option<&mut ShapeProps> {
    match s {
        ShapeChoice::Shape(x) => Some(x.sp_pr.get_or_insert_with(Box::default)),
        ShapeChoice::Connector(x) => Some(x.sp_pr.get_or_insert_with(Box::default)),
        ShapeChoice::Picture(x) => Some(x.sp_pr.get_or_insert_with(Box::default)),
        _ => None,
    }
}

/// Fill, line and effects.
fn apply_style(
    deck: &mut Deck,
    place: Place,
    s: &mut ShapeChoice,
    set: &ShapeSet,
) -> Result<(), Error> {
    let mut rels = rels_mut(deck, place).clone();
    let result = (|| {
        if let Some(fill) = &set.fill {
            let model = match fill {
                Some(f) => f.to_model(deck, &mut rels)?,
                None => None,
            };
            let background = matches!(fill, Some(FillSpec::Background));
            match &mut *s {
                ShapeChoice::Group(g) => {
                    if background {
                        return Err(Error::invalid("A group's fill is not the background"));
                    }
                    g.grp_sp_pr.get_or_insert_with(Box::default).fill = model.map(Box::new);
                }
                ShapeChoice::Shape(sp) => {
                    sp.use_bg_fill = background.then_some(true);
                    sp.sp_pr.get_or_insert_with(Box::default).fill = model.map(Box::new);
                }
                other => {
                    if matches!(other, ShapeChoice::Frame(_) | ShapeChoice::ContentPart(_)) {
                        return Err(Error::invalid("This object has no fill of its own"));
                    }
                    if background {
                        return Err(Error::invalid("Only a shape's fill is the background"));
                    }
                    if let Some(p) = props_mut(other) {
                        p.fill = model.map(Box::new);
                    }
                }
            }
        }
        if let Some(line) = &set.line {
            let p =
                props_mut(s).ok_or_else(|| Error::invalid("This object has no line of its own"))?;
            match line {
                None => p.ln = None,
                Some(spec) => {
                    let mut l = p.ln.as_deref().cloned().unwrap_or_else(Line::default);
                    spec.apply(&mut l, deck, &mut rels)?;
                    p.ln = Some(Box::new(l));
                }
            }
        }
        if let Some(effects) = &set.effects {
            let model: Option<Effects> = effects
                .as_ref()
                .map(crate::api::EffectsSpec::to_model)
                .transpose()?;
            match &mut *s {
                ShapeChoice::Group(g) => {
                    g.grp_sp_pr.get_or_insert_with(Box::default).effects = model.map(Box::new);
                }
                other => {
                    props_mut(other)
                        .ok_or_else(|| Error::invalid("This object has no effects of its own"))?
                        .effects = model.map(Box::new);
                }
            }
        }
        Ok(())
    })();
    *rels_mut(deck, place) = rels;
    result
}

#[allow(clippy::too_many_lines)]
pub(crate) fn update(deck: &mut Deck, id: &str, set: &ShapeSet) -> Result<(), Error> {
    update_plain(deck, id, set)?;
    if let Some(glue) = &set.glue {
        super::glue::set(deck, id, glue)?;
    } else if let Ok(loc) = locate(deck, id) {
        super::glue::reroute(deck, loc.place);
    }
    Ok(())
}

/// An update and its groups' refit, without moving glued connectors.
pub(crate) fn update_plain(deck: &mut Deck, id: &str, set: &ShapeSet) -> Result<(), Error> {
    update_one(deck, id, set)?;
    if let Ok(loc) = locate(deck, id) {
        refit_groups(deck, &loc);
    }
    Ok(())
}

fn update_one(deck: &mut Deck, id: &str, set: &ShapeSet) -> Result<(), Error> {
    let loc = locate(deck, id)?;
    // A child's box comes in slide px and goes into its group's space (SLIDES-SHAPE-006).
    let space = group_space(deck, &loc);
    let mut owned;
    let set = if let Some(space) = space {
        owned = set.clone();
        let given = |f: Option<Option<f64>>| f.flatten();
        let [x, y, w, h] = space.unapply([
            given(set.x),
            given(set.y),
            given(set.width),
            given(set.height),
        ]);
        for (field, value) in [
            (&mut owned.x, x),
            (&mut owned.y, y),
            (&mut owned.width, w),
            (&mut owned.height, h),
        ] {
            if value.is_some() {
                *field = Some(value);
            }
        }
        &owned
    } else {
        set
    };
    let current = at(deck, &loc).clone();
    kept_check(&current)?;
    let moves = [set.x, set.y].iter().any(Option::is_some);
    let sizes = [set.width, set.height].iter().any(Option::is_some);
    if moves && locked(&current, "move") {
        return Err(crate::error::locked_against(id, "moving"));
    }
    if sizes && locked(&current, "resize") {
        return Err(crate::error::locked_against(id, "resizing"));
    }
    if (set.rotation.is_some() || set.flip_h.is_some() || set.flip_v.is_some())
        && locked(&current, "rotate")
    {
        return Err(crate::error::locked_against(id, "rotating"));
    }
    let mut s = current.clone();
    let resolved = deck.resolved_shape(id).and_then(|r| r.transform);
    if let Some(name) = &set.name {
        nv_mut(&mut s).name = Some(name.clone());
    }
    if let Some(h) = set.hidden {
        nv_mut(&mut s).hidden = h.then_some(true);
    }
    if let Some(alt) = &set.alt_text {
        let nv = nv_mut(&mut s);
        if let Some(t) = &alt.title {
            nv.title = (!t.is_empty()).then(|| t.clone());
        }
        if let Some(d) = &alt.description {
            nv.descr = (!d.is_empty()).then(|| d.clone());
        }
        if let Some(on) = alt.decorative {
            set_decorative(nv, on);
        }
    }
    let drawable = |rid: &str| {
        super::paste::rels_of(deck, loc.place)
            .and_then(|rels| crate::model::rel_target(rels, rid))
            .and_then(|path| deck.assets.iter().find(|a| a.path == path))
            .is_some_and(|a| {
                matches!(
                    a.content_type.as_str(),
                    "image/png" | "image/jpeg" | "image/gif" | "image/bmp" | "image/webp"
                )
            })
    };
    super::pictures::apply(&mut s, set, id, &drawable)?;
    let box_fields = [set.x, set.y, set.width, set.height];
    if box_fields.iter().any(|f| matches!(f, Some(None))) {
        if s.placeholder().is_some() {
            // Back to inheriting: position and size are inherited whole.
            clear_transform(&mut s);
        } else if let Some(t) = transform_mut(&mut s) {
            let off = t.off.get_or_insert_with(Box::default);
            if matches!(set.x, Some(None)) {
                off.x = Some(0);
            }
            if matches!(set.y, Some(None)) {
                off.y = Some(0);
            }
            let ext = t.ext.get_or_insert_with(Box::default);
            if matches!(set.width, Some(None)) {
                ext.cx = Some(0);
            }
            if matches!(set.height, Some(None)) {
                ext.cy = Some(0);
            }
        }
    }
    let values = box_fields.iter().any(|f| matches!(f, Some(Some(_))))
        || set.rotation.is_some()
        || set.flip_h.is_some()
        || set.flip_v.is_some();
    if values {
        let had = s.transform().cloned();
        let t = transform_mut(&mut s).ok_or_else(|| Error::kept(id))?;
        if had.is_none()
            && let Some(r) = resolved
        {
            *t = r;
        }
        let off = t.off.get_or_insert_with(|| Box::new(Point::default()));
        if let Some(Some(x)) = set.x {
            off.x = Some(px(x, "x")?);
        }
        if let Some(Some(y)) = set.y {
            off.y = Some(px(y, "y")?);
        }
        off.x.get_or_insert(0);
        off.y.get_or_insert(0);
        let ext = t.ext.get_or_insert_with(|| Box::new(Size::default()));
        if let Some(Some(w)) = set.width {
            ext.cx = Some(size(w, "width")?);
        }
        if let Some(Some(h)) = set.height {
            ext.cy = Some(size(h, "height")?);
        }
        ext.cx.get_or_insert(0);
        ext.cy.get_or_insert(0);
        if let Some(r) = set.rotation {
            let r = rotation(r)?;
            t.rot = (r != 0).then_some(r);
        }
        if let Some(f) = set.flip_h {
            t.flip_h = f.then_some(true);
        }
        if let Some(f) = set.flip_v {
            t.flip_v = f.then_some(true);
        }
        if matches!(s, ShapeChoice::Group(_)) {
            let t = transform_mut(&mut s).expect("a group's transform");
            if t.ch_off.is_none() {
                t.ch_off = t.off.clone();
            }
            if t.ch_ext.is_none() {
                t.ch_ext = t.ext.clone();
            }
        }
    }
    if let Some(l) = &set.locks {
        let locks = locks_mut(&mut s).ok_or_else(|| Error::kept(id))?;
        for (name, on) in l {
            if !LOCKS.contains(&name.as_str()) {
                return Err(Error::invalid(format!("{name:?} is not a lock")));
            }
            *lock_flag(locks, name) = on.then_some(true);
        }
    }
    apply_style(deck, loc.place, &mut s, set)?;
    *at_mut(deck, &loc) = s;
    Ok(())
}

pub(crate) fn nv_mut(s: &mut ShapeChoice) -> &mut usual_drawingml::props::NonVisual {
    match s {
        ShapeChoice::Shape(x) => {
            x.nv.get_or_insert_with(Box::default)
                .c_nv_pr
                .get_or_insert_with(Box::default)
        }
        ShapeChoice::Picture(x) => {
            x.nv.get_or_insert_with(Box::default)
                .c_nv_pr
                .get_or_insert_with(Box::default)
        }
        ShapeChoice::Connector(x) => {
            x.nv.get_or_insert_with(Box::default)
                .c_nv_pr
                .get_or_insert_with(Box::default)
        }
        ShapeChoice::Group(x) => {
            x.nv.get_or_insert_with(Box::default)
                .c_nv_pr
                .get_or_insert_with(Box::default)
        }
        ShapeChoice::Frame(x) => {
            x.nv.get_or_insert_with(Box::default)
                .c_nv_pr
                .get_or_insert_with(Box::default)
        }
        ShapeChoice::ContentPart(x) => {
            x.nv.get_or_insert_with(Box::default)
                .c_nv_pr
                .get_or_insert_with(Box::default)
        }
        _ => unreachable!("kept objects are refused first"),
    }
}

/// The `DrawingML` ids in an object, its own and its children's.
fn drawing_ids(s: &ShapeChoice, out: &mut Vec<u32>) {
    if let Some(n) = s.non_visual().and_then(|n| n.id) {
        out.push(n);
    }
    for c in s.children() {
        drawing_ids(c, out);
    }
}

/// Takes out a slide's effects on objects that went.
fn drop_effects(deck: &mut Deck, place: Place, gone: &[u32]) {
    let Place::Slide(i) = place else { return };
    let Some(timing) = deck.slides[i].xml.timing.as_deref() else {
        return;
    };
    let Some(placed) = crate::motion::take(timing) else {
        return;
    };
    let slide = deck.slide_mut(i);
    let spids: Vec<String> = gone.iter().map(u32::to_string).collect();
    let keep: Vec<_> = placed
        .into_iter()
        .filter(|p| !crate::motion::target(&p.node).is_some_and(|t| spids.contains(&t)))
        .collect();
    crate::motion::put(&mut slide.xml.timing, keep);
    if let Some(t) = slide.xml.timing.as_deref_mut() {
        if let Some(b) = t.bld_lst.as_deref_mut() {
            b.builds.retain(|x| match x {
                crate::timing::Build::Paragraph(p) => {
                    p.spid.as_ref().is_none_or(|s| !spids.contains(s))
                }
                _ => true,
            });
        }
        crate::motion::prune_builds(t);
    }
}

pub(crate) fn delete(deck: &mut Deck, ids: &[String]) -> Result<(), Error> {
    for id in ids {
        let loc = locate(deck, id)?;
        let s = at(deck, &loc);
        if locked(s, "move") && locked(s, "resize") {
            return Err(crate::error::locked_against(id, "deleting"));
        }
        let mut gone = Vec::new();
        drawing_ids(s, &mut gone);
        let (list, i) = list_mut(deck, &loc);
        list.remove(i);
        drop_effects(deck, loc.place, &gone);
        deck.invalidate_index();
    }
    Ok(())
}

pub(crate) fn renumber(
    s: &mut ShapeChoice,
    ids: &BTreeMap<String, String>,
    next: &mut u32,
) -> Result<(), Error> {
    if !s.id().is_empty() {
        let new = ids
            .get(s.id())
            .ok_or_else(|| Error::invalid(format!("ids names no new id for {:?}", s.id())))?;
        s.set_id(new.clone());
    }
    if s.non_visual().is_some() {
        nv_mut(s).id = Some(*next);
        *next += 1;
    }
    if let ShapeChoice::Group(g) = s {
        for c in &mut g.shapes {
            renumber(c, ids, next)?;
        }
    }
    Ok(())
}

/// The relationships an object names by id: its pictures.
pub(crate) fn blips_mut(s: &mut ShapeChoice, f: &mut dyn FnMut(&mut Option<String>)) {
    match s {
        ShapeChoice::Picture(p) => {
            if let Some(b) = p
                .blip_fill
                .as_deref_mut()
                .and_then(|b| b.blip.as_deref_mut())
            {
                f(&mut b.embed);
            }
        }
        ShapeChoice::Shape(sp) => {
            if let Some(Fill::Picture(b)) =
                sp.sp_pr.as_deref_mut().and_then(|p| p.fill.as_deref_mut())
                && let Some(b) = b.blip.as_deref_mut()
            {
                f(&mut b.embed);
            }
        }
        ShapeChoice::Group(g) => {
            for c in &mut g.shapes {
                blips_mut(c, f);
            }
        }
        _ => {}
    }
}

pub(crate) fn duplicate(
    deck: &mut Deck,
    shapes: &[String],
    ids: &BTreeMap<String, String>,
    offset: Offset,
    on: Option<&str>,
) -> Result<(), Error> {
    let mut added = usual_base::FxHashSet::default();
    for new in ids.values() {
        take_id(deck, &mut added, new)?;
    }
    let (dx, dy) = (px(offset.x, "offset.x")?, px(offset.y, "offset.y")?);
    for id in shapes {
        let loc = locate(deck, id)?;
        let mut copy = at(deck, &loc).clone();
        kept_check(&copy)?;
        let target = match on {
            Some(o) => place_of(deck, o)?,
            None => loc.place,
        };
        if target != loc.place {
            if matches!(copy, ShapeChoice::Frame(_))
                && super::tables::table_of(&copy).is_none()
                && super::charts::chart_rel(&copy).is_none()
            {
                return Err(Error::kept(id));
            }
            if copy.placeholder().is_some() {
                // Elsewhere it is a plain object where it showed.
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
            let source = rels_mut(deck, loc.place).clone();
            let mut rels = rels_mut(deck, target).clone();
            blips_mut(&mut copy, &mut |embed| {
                if let Some(rid) = embed.as_deref()
                    && let Some(path) = crate::model::rel_target(&source, rid).map(str::to_owned)
                {
                    *embed = Some(rel_id(&mut rels, "image", &path));
                }
            });
            *rels_mut(deck, target) = rels;
        }
        super::charts::copy_part(deck, &mut copy, loc.place, target)?;
        let mut next = next_drawing_id(tree(deck, target));
        renumber(&mut copy, ids, &mut next)?;
        if (dx, dy) != (0, 0)
            && let Some(t) = transform_mut(&mut copy)
            && let Some(o) = t.off.as_deref_mut()
        {
            o.x = Some(o.x.unwrap_or(0) + dx);
            o.y = Some(o.y.unwrap_or(0) + dy);
        }
        if target == loc.place {
            let (list, i) = list_mut(deck, &loc);
            list.insert(i + 1, copy);
        } else {
            tree_mut(deck, target).shapes.push(copy);
            deck.invalidate_index();
        }
    }
    Ok(())
}

pub(crate) fn change(
    deck: &mut Deck,
    id: &str,
    geometry: &str,
    adjust: Option<&BTreeMap<String, f64>>,
) -> Result<(), Error> {
    let loc = locate(deck, id)?;
    let s = at(deck, &loc);
    kept_check(s)?;
    if locked(s, "shapeType") {
        return Err(crate::error::locked_against(id, "changing its shape"));
    }
    let xml = geometry_xml(geometry, adjust)?;
    let g: usual_drawingml::geometry::Geometry =
        fragment(&xml).ok_or_else(|| Error::invalid("A geometry"))?;
    let s = at_mut(deck, &loc);
    let p = match s {
        ShapeChoice::Shape(_) | ShapeChoice::Connector(_) | ShapeChoice::Picture(_) => {
            props_mut(s).expect("props")
        }
        _ => {
            return Err(Error::invalid(
                "Only shapes, connectors and pictures have a geometry",
            ));
        }
    };
    p.geometry = Some(Box::new(g));
    Ok(())
}

/// An object's box in its parent's coordinates: x, y, width, height.
fn bounds(s: &ShapeChoice) -> Option<[i64; 4]> {
    let t = s.transform()?;
    let o = t.off.as_deref()?;
    let e = t.ext.as_deref()?;
    Some([o.x?, o.y?, e.cx?, e.cy?])
}

pub(crate) fn group(deck: &mut Deck, id: &str, shapes: &[String]) -> Result<(), Error> {
    check_new_id(deck, id)?;
    if shapes.len() < 2 {
        return Err(Error::invalid("A group has two or more objects"));
    }
    let locs: Vec<Loc> = shapes
        .iter()
        .map(|s| locate(deck, s))
        .collect::<Result<_, _>>()?;
    let first = &locs[0];
    let parent = &first.path[..first.path.len() - 1];
    if locs
        .iter()
        .any(|l| l.place != first.place || &l.path[..l.path.len() - 1] != parent)
    {
        return Err(Error::invalid(
            "The objects of a group are side by side in one list",
        ));
    }
    let mut boxes = Vec::new();
    for (l, id) in locs.iter().zip(shapes) {
        let s = at(deck, l);
        kept_check(s)?;
        if locked(s, "group") {
            return Err(crate::error::locked_against(id, "grouping"));
        }
        boxes.push(
            bounds(s)
                .ok_or_else(|| Error::invalid(format!("{id:?} has no position of its own")))?,
        );
    }
    let x0 = boxes.iter().map(|b| b[0]).min().unwrap_or(0);
    let y0 = boxes.iter().map(|b| b[1]).min().unwrap_or(0);
    let x1 = boxes.iter().map(|b| b[0] + b[2]).max().unwrap_or(0);
    let y1 = boxes.iter().map(|b| b[1] + b[3]).max().unwrap_or(0);
    let n = next_drawing_id(tree(deck, first.place));
    let mut indices: Vec<usize> = locs
        .iter()
        .map(|l| *l.path.last().expect("a path"))
        .collect();
    indices.sort_unstable();
    let top = *indices.last().expect("objects");
    let (list, _) = list_mut(deck, first);
    let mut members = Vec::new();
    for i in indices.iter().rev() {
        members.push(list.remove(*i));
    }
    members.reverse();
    let xml = format!(
        "<p:grpSp><p:nvGrpSpPr><p:cNvPr id=\"{n}\" name=\"Group {}\"/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x=\"{x0}\" y=\"{y0}\"/><a:ext cx=\"{}\" cy=\"{}\"/><a:chOff x=\"{x0}\" y=\"{y0}\"/><a:chExt cx=\"{}\" cy=\"{}\"/></a:xfrm></p:grpSpPr></p:grpSp>",
        n - 1,
        x1 - x0,
        y1 - y0,
        x1 - x0,
        y1 - y0
    );
    let mut g: ShapeChoice = fragment(&xml).expect("a group");
    g.set_id(id.into());
    if let ShapeChoice::Group(grp) = &mut g {
        grp.shapes = members;
    }
    let at = top + 1 - indices.len();
    list.insert(at.min(list.len()), g);
    Ok(())
}

/// Maps a child's box from a group's child space to the group's parent.
fn ungrouped(t: &Transform, child: &mut ShapeChoice) {
    let num = |v: Option<&Point>| v.map_or((0, 0), |p| (p.x.unwrap_or(0), p.y.unwrap_or(0)));
    let ext = |v: Option<&Size>| v.map_or((0, 0), |p| (p.cx.unwrap_or(0), p.cy.unwrap_or(0)));
    let (ox, oy) = num(t.off.as_deref());
    let (ex, ey) = ext(t.ext.as_deref());
    let (cx, cy) = num(t.ch_off.as_deref());
    let (cex, cey) = ext(t.ch_ext.as_deref());
    let sx = if cex == 0 {
        1.0
    } else {
        ex as f64 / cex as f64
    };
    let sy = if cey == 0 {
        1.0
    } else {
        ey as f64 / cey as f64
    };
    let group_rot = t.rot.unwrap_or(0);
    let Some(ct) = transform_mut(child) else {
        return;
    };
    let (x, y) = num(ct.off.as_deref());
    let (w, h) = ext(ct.ext.as_deref());
    let mut nx = ox as f64 + (x - cx) as f64 * sx;
    let mut ny = oy as f64 + (y - cy) as f64 * sy;
    let nw = w as f64 * sx;
    let nh = h as f64 * sy;
    if group_rot != 0 {
        // The child's centre turns about the group's.
        let (gcx, gcy) = (ox as f64 + ex as f64 / 2.0, oy as f64 + ey as f64 / 2.0);
        let (ccx, ccy) = (nx + nw / 2.0, ny + nh / 2.0);
        let a = (group_rot as f64 / 60_000.0).to_radians();
        let (dx, dy) = (ccx - gcx, ccy - gcy);
        let (rx, ry) = (dx * a.cos() - dy * a.sin(), dx * a.sin() + dy * a.cos());
        nx = gcx + rx - nw / 2.0;
        ny = gcy + ry - nh / 2.0;
        ct.rot = Some((ct.rot.unwrap_or(0) + group_rot).rem_euclid(21_600_000));
    }
    ct.off = Some(Box::new(Point {
        x: Some(nx.round() as i64),
        y: Some(ny.round() as i64),
        ..Point::default()
    }));
    ct.ext = Some(Box::new(Size {
        cx: Some(nw.round() as i64),
        cy: Some(nh.round() as i64),
        ..Size::default()
    }));
    if matches!(child, ShapeChoice::Group(_)) {
        // A group inside keeps its own child space.
    }
}

pub(crate) fn ungroup(deck: &mut Deck, id: &str) -> Result<(), Error> {
    let loc = locate(deck, id)?;
    let orig = at(deck, &loc);
    if !matches!(orig, ShapeChoice::Group(_)) {
        return Err(Error::invalid(format!("{id:?} is not a group")));
    }
    if locked(orig, "group") {
        return Err(crate::error::locked_against(id, "ungrouping"));
    }
    let ShapeChoice::Group(g) = orig.clone() else {
        unreachable!()
    };
    let t = g
        .grp_sp_pr
        .as_deref()
        .and_then(|p| p.xfrm.as_deref())
        .cloned()
        .unwrap_or_default();
    let mut children = g.shapes.clone();
    for c in &mut children {
        ungrouped(&t, c);
    }
    let own =
        g.nv.as_deref()
            .and_then(|n| n.c_nv_pr.as_deref())
            .and_then(|c| c.id);
    let (list, i) = list_mut(deck, &loc);
    list.splice(i..=i, children);
    drop_effects(deck, loc.place, &own.into_iter().collect::<Vec<_>>());
    Ok(())
}

pub(crate) fn restack(deck: &mut Deck, shapes: &[String], to: &RestackTo) -> Result<(), Error> {
    let locs: Vec<Loc> = shapes
        .iter()
        .map(|s| locate(deck, s))
        .collect::<Result<_, _>>()?;
    let Some(first) = locs.first() else {
        return Ok(());
    };
    let parent = &first.path[..first.path.len() - 1];
    if locs
        .iter()
        .any(|l| l.place != first.place || &l.path[..l.path.len() - 1] != parent)
    {
        return Err(Error::invalid("Objects restacked together are in one list"));
    }
    let mut indices: Vec<usize> = locs
        .iter()
        .map(|l| *l.path.last().expect("a path"))
        .collect();
    indices.sort_unstable();
    let (list, _) = list_mut(deck, first);
    let len = list.len();
    let lowest = indices[0];
    let highest = *indices.last().expect("objects");
    let mut moving = Vec::new();
    for i in indices.iter().rev() {
        moving.push(list.remove(*i));
    }
    moving.reverse();
    let rest = list.len();
    let at = match to {
        RestackTo::Index(n) => {
            if *n > rest {
                return Err(Error::invalid(format!("to {n} is past the last object")));
            }
            *n
        }
        RestackTo::Named(n) => match n.as_str() {
            "front" => rest,
            "back" => 0,
            "forward" => (highest + 2 - indices.len()).min(rest),
            "backward" => lowest.saturating_sub(1),
            other => {
                return Err(Error::invalid(format!(
                    "to is an index, front, back, forward or backward, not {other:?}"
                )));
            }
        },
    };
    let _ = len;
    list.splice(at..at, moving);
    Ok(())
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
    #[cfg(feature = "views")]
    pub(crate) fn apply(self, [x, y, w, h]: [f64; 4]) -> [f64; 4] {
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
        use crate::api::to_px;
        let off = t.off.as_deref();
        let ext = t.ext.as_deref();
        let x = to_px(off.and_then(|o| o.x).unwrap_or(0));
        let y = to_px(off.and_then(|o| o.y).unwrap_or(0));
        let w = to_px(ext.and_then(|e| e.cx).unwrap_or(0));
        let h = to_px(ext.and_then(|e| e.cy).unwrap_or(0));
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

/// The space of the group an object is in, when it is in one.
fn group_space(deck: &Deck, loc: &Loc) -> Option<Space> {
    let (_, parents) = loc.path.split_last()?;
    if parents.is_empty() {
        return None;
    }
    let mut shapes: &[ShapeChoice] = &tree(deck, loc.place)?.shapes;
    let mut space = SAME;
    for &i in parents {
        let g = shapes.get(i)?;
        space = space.inside(g.transform()?);
        shapes = g.children();
    }
    Some(space)
}

/// After a child changes, each group around it takes the box of its children again, as
/// `PowerPoint` keeps a group's box (SLIDES-SHAPE-006). A turned group keeps its box.
fn refit_groups(deck: &mut Deck, loc: &Loc) {
    for depth in (1..loc.path.len()).rev() {
        let mut shapes: &mut [ShapeChoice] = &mut tree_mut(deck, loc.place).shapes;
        for &i in &loc.path[..depth - 1] {
            let Some(ShapeChoice::Group(g)) = shapes.get_mut(i) else {
                return;
            };
            shapes = &mut g.shapes;
        }
        let Some(ShapeChoice::Group(g)) = shapes.get_mut(loc.path[depth - 1]) else {
            return;
        };
        let mut union: Option<(i64, i64, i64, i64)> = None;
        for c in &g.shapes {
            let Some(t) = c.transform() else { continue };
            let (x, y) = t
                .off
                .as_deref()
                .map_or((0, 0), |p| (p.x.unwrap_or(0), p.y.unwrap_or(0)));
            let (w, h) = t
                .ext
                .as_deref()
                .map_or((0, 0), |e| (e.cx.unwrap_or(0), e.cy.unwrap_or(0)));
            union = Some(match union {
                None => (x, y, x + w, y + h),
                Some((a, b, c, d)) => (a.min(x), b.min(y), c.max(x + w), d.max(y + h)),
            });
        }
        let Some((x0, y0, x1, y1)) = union else {
            return;
        };
        let Some(t) = g
            .grp_sp_pr
            .as_deref_mut()
            .and_then(|p| p.xfrm.as_deref_mut())
        else {
            return;
        };
        if t.rot.unwrap_or(0) != 0 {
            return;
        }
        let num = |v: Option<&Point>| v.map_or((0, 0), |p| (p.x.unwrap_or(0), p.y.unwrap_or(0)));
        let ext = |v: Option<&Size>| v.map_or((0, 0), |p| (p.cx.unwrap_or(0), p.cy.unwrap_or(0)));
        let (ox, oy) = num(t.off.as_deref());
        let (ex, ey) = ext(t.ext.as_deref());
        let (cx, cy) = num(t.ch_off.as_deref());
        let (cex, cey) = ext(t.ch_ext.as_deref());
        if (x0, y0, x1 - x0, y1 - y0) == (cx, cy, cex, cey) {
            continue;
        }
        let sx = if cex == 0 {
            1.0
        } else {
            ex as f64 / cex as f64
        };
        let sy = if cey == 0 {
            1.0
        } else {
            ey as f64 / cey as f64
        };
        t.off = Some(Box::new(Point {
            x: Some((ox as f64 + (x0 - cx) as f64 * sx).round() as i64),
            y: Some((oy as f64 + (y0 - cy) as f64 * sy).round() as i64),
            ..Point::default()
        }));
        t.ext = Some(Box::new(Size {
            cx: Some(((x1 - x0) as f64 * sx).round() as i64),
            cy: Some(((y1 - y0) as f64 * sy).round() as i64),
            ..Size::default()
        }));
        t.ch_off = Some(Box::new(Point {
            x: Some(x0),
            y: Some(y0),
            ..Point::default()
        }));
        t.ch_ext = Some(Box::new(Size {
            cx: Some(x1 - x0),
            cy: Some(y1 - y0),
            ..Size::default()
        }));
    }
}

/// Office's extension that marks an object decorative.
pub(crate) const DECORATIVE: &str = "{C183D7F6-B498-43B3-948B-1728B52AA6E4}";
const ADEC: &str = "http://schemas.microsoft.com/office/drawing/2017/decorative";
const A: &str = "http://schemas.openxmlformats.org/drawingml/2006/main";

/// Whether an object is marked decorative.
#[cfg(feature = "views")]
pub(crate) fn decorative(nv: &usual_drawingml::props::NonVisual) -> bool {
    nv.kept
        .extension(DECORATIVE)
        .and_then(|ext| {
            ext.elements()
                .find(|e| e.local == "decorative")
                .map(|e| matches!(e.attr("val"), Some("1" | "true")))
        })
        .unwrap_or(false)
}

/// Marks an object decorative, or not, in its `a:extLst`.
fn set_decorative(nv: &mut usual_drawingml::props::NonVisual, on: bool) {
    use usual_drawingml::xml::{KeptChild, Raw};
    let kept = &mut nv.kept;
    let start = format!("<a:ext uri=\"{DECORATIVE}\">");
    let k = kept
        .children()
        .iter()
        .position(|c| c.raw.xml.starts_with("<a:extLst"));
    if let Some(k) = k {
        let xml = &mut kept.children_mut()[k].raw.xml;
        if let Some(a) = xml.find(&start)
            && let Some(len) = xml[a..].find("</a:ext>")
        {
            xml.replace_range(a..a + len + "</a:ext>".len(), "");
        }
    }
    let ext =
        on.then(|| format!("{start}<adec:decorative xmlns:adec=\"{ADEC}\" val=\"1\"/></a:ext>"));
    match (k, ext) {
        (Some(k), Some(ext)) => {
            let xml = &mut kept.children_mut()[k].raw.xml;
            match xml.rfind("</a:extLst>") {
                Some(at) => xml.insert_str(at, &ext),
                None => *xml = format!("<a:extLst>{ext}</a:extLst>"),
            }
        }
        (None, Some(ext)) => kept.children_mut().push(KeptChild {
            // After the links: the extension list is last.
            slot: 2,
            raw: Raw {
                xml: format!("<a:extLst>{ext}</a:extLst>"),
                ns: vec![("a".into(), A.into())],
            },
        }),
        (Some(k), None) => {
            if matches!(
                kept.children()[k].raw.xml.as_str(),
                "<a:extLst></a:extLst>" | "<a:extLst/>"
            ) {
                kept.children_mut().remove(k);
            }
        }
        (None, None) => {}
    }
}
