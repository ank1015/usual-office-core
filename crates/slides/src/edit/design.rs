//! Backgrounds (SLIDES-MODEL-010), header and footer (SLIDES-MODEL-013), filling placeholders
//! (SLIDES-MODEL-007) and the slide size (SLIDES-MODEL-003).

#![allow(clippy::cast_precision_loss, clippy::cast_possible_truncation)]

use super::{
    Place, at, element, escape, locate, next_drawing_id, place_of, rels_mut, tree, tree_mut,
};
use crate::Error;
use crate::api::FillSpec;
use crate::model::{Deck, Owner};
use crate::ops::{AddShape, BackgroundStyle, DateSpec, PlaceholderFill, ShowSpec, Targets};
use crate::pml::{Background, BackgroundProps, CommonSlideData, ShapeChoice};
use usual_drawingml::props::StyleRef;
use usual_drawingml::text::TextBody;

fn c_sld_mut(deck: &mut Deck, p: Place) -> &mut Option<Box<CommonSlideData>> {
    match p {
        Place::Slide(i) => &mut deck.slide_mut(i).xml.c_sld,
        Place::Notes(i) => {
            &mut deck
                .slide_mut(i)
                .notes
                .as_mut()
                .expect("a notes page")
                .xml
                .c_sld
        }
        Place::Layout(m, l) => &mut deck.layout_mut(m, l).xml.c_sld,
        Place::Master(m) => &mut deck.master_mut(m).xml.c_sld,
    }
}

/// `setBackground`.
#[allow(clippy::option_option)]
pub(crate) fn set_background(
    deck: &mut Deck,
    targets: &Targets,
    fill: Option<Option<&FillSpec>>,
    style: Option<&BackgroundStyle>,
    hide_master_shapes: Option<bool>,
) -> Result<(), Error> {
    if fill.is_some() == style.is_some() {
        return Err(Error::invalid(
            "A background gives a fill or a style, not both",
        ));
    }
    let places: Vec<Place> = match targets {
        Targets::All(a) if a == "all" => (0..deck.slides.len()).map(Place::Slide).collect(),
        Targets::All(a) => {
            return Err(Error::invalid(format!(
                "targets is a list or 'all', not {a:?}"
            )));
        }
        Targets::List(ids) => ids
            .iter()
            .map(|id| place_of(deck, id))
            .collect::<Result<_, _>>()?,
    };
    for p in places {
        let bg = match (fill, style) {
            (Some(None), _) => None,
            (Some(Some(FillSpec::Group | FillSpec::Background)), _) => {
                return Err(Error::invalid(
                    "A background is none, solid, gradient, picture or pattern",
                ));
            }
            (Some(Some(f)), _) => {
                let mut rels = rels_mut(deck, p).clone();
                let model = f.to_model(deck, &mut rels)?;
                *rels_mut(deck, p) = rels;
                let mut pr: BackgroundProps = element("<p:bgPr><a:noFill/><a:effectLst/></p:bgPr>");
                pr.fill = model.map(Box::new);
                Some(Background {
                    bg_pr: Some(Box::new(pr)),
                    ..Background::default()
                })
            }
            (None, Some(s)) => {
                if !(1..=3).contains(&s.index) {
                    return Err(Error::invalid("A background style is 1, 2 or 3"));
                }
                let color = match &s.color {
                    Some(c) => c.to_model()?,
                    None => usual_drawingml::Color::scheme("bg1"),
                };
                Some(Background {
                    bg_ref: Some(Box::new(StyleRef {
                        idx: Some(1000 + s.index),
                        color: Some(Box::new(color)),
                        ..StyleRef::default()
                    })),
                    ..Background::default()
                })
            }
            (None, None) => unreachable!("checked above"),
        };
        c_sld_mut(deck, p).get_or_insert_with(Box::default).bg = bg.map(Box::new);
        if let Some(hide) = hide_master_shapes {
            let v = hide.then_some(false);
            match p {
                Place::Slide(i) => deck.slide_mut(i).xml.show_master_sp = v,
                Place::Layout(m, l) => deck.layout_mut(m, l).xml.show_master_sp = v,
                Place::Master(_) | Place::Notes(_) => {
                    return Err(Error::invalid(
                        "Only slides and layouts hide their master's objects",
                    ));
                }
            }
        }
    }
    Ok(())
}

/// A date as `datetime1` writes it (US English: M/D/YYYY), from ms since the epoch.
fn us_date(ms: i64) -> String {
    let iso = super::notes::iso(ms);
    let (y, m, d) = (&iso[0..4], &iso[5..7], &iso[8..10]);
    format!(
        "{}/{}/{y}",
        m.trim_start_matches('0'),
        d.trim_start_matches('0')
    )
}

fn body_xml(paragraph: &str) -> TextBody {
    element(&format!(
        "<p:txBody><a:bodyPr/><a:lstStyle/><a:p>{paragraph}</a:p></p:txBody>"
    ))
}

/// `setHeaderFooter`.
pub(crate) fn set_header_footer(
    deck: &mut Deck,
    slides: &Targets,
    date: Option<&DateSpec>,
    number: Option<&ShowSpec>,
    footer: Option<&ShowSpec>,
    hide_on_title: Option<bool>,
    context: &crate::ops::Context,
) -> Result<(), Error> {
    let date_text = match date {
        Some(d) if d.show => Some(match d.kind.as_deref().unwrap_or("auto") {
            "auto" => {
                let f = d.format.as_deref().unwrap_or("datetime1");
                let n: Option<u32> = f.strip_prefix("datetime").and_then(|n| n.parse().ok());
                if !n.is_some_and(|n| (1..=13).contains(&n)) {
                    return Err(Error::invalid(format!(
                        "{f:?} is not datetime1 to datetime13"
                    )));
                }
                format!(
                    "<a:fld id=\"{}\" type=\"{f}\"><a:rPr lang=\"en-US\"/><a:t>{}</a:t></a:fld>",
                    super::slides::guid(&format!("date:{}", context.at)),
                    us_date(context.at)
                )
            }
            "fixed" => format!(
                "<a:r><a:rPr lang=\"en-US\"/><a:t>{}</a:t></a:r>",
                escape(d.text.as_deref().unwrap_or(""))
            ),
            k => {
                return Err(Error::invalid(format!(
                    "{k:?} is not a date kind: auto or fixed"
                )));
            }
        }),
        _ => None,
    };
    let wanted: Vec<(&str, Option<bool>, Option<String>)> = vec![
        ("dt", date.map(|d| d.show), date_text),
        (
            "sldNum",
            number.map(|n| n.show),
            Some(format!(
                "<a:fld id=\"{}\" type=\"slidenum\"><a:rPr lang=\"en-US\"/><a:t>‹#›</a:t></a:fld>",
                super::slides::guid("slidenum")
            )),
        ),
        (
            "ftr",
            footer.map(|f| f.show),
            footer.map(|f| {
                format!(
                    "<a:r><a:rPr lang=\"en-US\"/><a:t>{}</a:t></a:r>",
                    escape(f.text.as_deref().unwrap_or(""))
                )
            }),
        ),
    ];
    if let Some(h) = hide_on_title {
        std::sync::Arc::make_mut(&mut deck.presentation)
            .xml
            .show_special_pls_on_title_sld = h.then_some(false);
    }
    for i in super::motion::slides_of(deck, slides)? {
        let (m, l) = deck
            .layout(&deck.slides[i].layout)
            .ok_or_else(|| Error::not_found("layout", &deck.slides[i].layout))?;
        let title = l.xml.kind.as_deref() == Some("title");
        let layout_shapes: Vec<ShapeChoice> = Owner::Layout(m, l).shapes().to_vec();
        for (kind, show, text) in &wanted {
            let Some(show) = *show else { continue };
            let show = show && !(title && hide_on_title == Some(true));
            let place = Place::Slide(i);
            let list = &mut tree_mut(deck, place).shapes;
            let have = list
                .iter()
                .position(|s| s.placeholder().is_some_and(|p| p.kind() == *kind));
            match (show, have) {
                (false, Some(k)) => {
                    list.remove(k);
                }
                (true, have) => {
                    let k = if let Some(k) = have {
                        k
                    } else {
                        // From the layout's placeholder; a layout without one shows none.
                        let Some(from) = layout_shapes
                            .iter()
                            .find(|s| s.placeholder().is_some_and(|p| p.kind() == *kind))
                        else {
                            continue;
                        };
                        let n = next_drawing_id(tree(deck, place));
                        let Some(mut s) = super::slides::empty_placeholder(from, n) else {
                            continue;
                        };
                        let mut added = usual_base::FxHashSet::default();
                        let id = super::fresh_id(
                            deck,
                            &mut added,
                            &format!("{}-{n}", deck.slides[i].id),
                        );
                        s.set_id(id);
                        let list = &mut tree_mut(deck, place).shapes;
                        list.push(s);
                        let idx = list.len() - 1;
                        deck.invalidate_index();
                        idx
                    };
                    if let Some(t) = text
                        && let ShapeChoice::Shape(x) = &mut tree_mut(deck, place).shapes[k]
                    {
                        x.tx_body = Some(Box::new(body_xml(t)));
                    }
                }
                (false, None) => {}
            }
        }
    }
    Ok(())
}

/// `setFirstSlideNumber`.
pub(crate) fn set_first_slide_number(deck: &mut Deck, number: i32) -> Result<(), Error> {
    if !(0..=9999).contains(&number) {
        return Err(Error::invalid("The first slide's number is 0 to 9,999"));
    }
    std::sync::Arc::make_mut(&mut deck.presentation)
        .xml
        .first_slide_num = (number != 1).then_some(number);
    Ok(())
}

/// `fillPlaceholder`: the new object takes the placeholder's place in the stack, its id, its
/// `DrawingML` id and its `p:ph`, at the box it shows at.
pub(crate) fn fill_placeholder(
    deck: &mut Deck,
    shape: &str,
    with: &PlaceholderFill,
) -> Result<(), Error> {
    let loc = locate(deck, shape)?;
    if loc.path.len() != 1 {
        return Err(Error::invalid(format!("{shape:?} is in a group")));
    }
    let s = at(deck, &loc);
    let ph = s
        .placeholder()
        .cloned()
        .ok_or_else(|| Error::invalid(format!("{shape:?} is not a placeholder")))?;
    let fits = match with.kind.as_str() {
        "picture" => matches!(ph.kind(), "obj" | "pic" | "clipArt"),
        "table" => matches!(ph.kind(), "obj" | "tbl"),
        k => {
            return Err(Error::invalid(format!(
                "{k:?} does not fill a placeholder: picture or table"
            )));
        }
    };
    if !fits {
        return Err(Error::invalid(format!(
            "A {} placeholder does not take a {}",
            ph.kind(),
            with.kind
        )));
    }
    if !matches!(s, ShapeChoice::Shape(_)) || s.text_body().is_some_and(|b| !b.is_empty()) {
        return Err(Error::invalid(format!("{shape:?} is not empty")));
    }
    let nv = s.non_visual().cloned().unwrap_or_default();
    let place = loc.place;
    let on = match place {
        Place::Slide(i) => deck.slides[i].id.clone(),
        Place::Layout(m, l) => deck.masters[m].layouts[l].id.clone(),
        Place::Master(m) => deck.masters[m].id.clone(),
        Place::Notes(_) => return Err(Error::invalid("A notes page's placeholder is not filled")),
    };
    let t = deck
        .resolved_shape(shape)
        .and_then(|r| r.transform)
        .ok_or_else(|| Error::invalid(format!("{shape:?} has no place to fill")))?;
    let off = t.off.as_deref().cloned().unwrap_or_default();
    let ext = t.ext.as_deref().cloned().unwrap_or_default();
    let px = |v: Option<i64>| crate::api::to_px(v.unwrap_or(0));
    let mut added = usual_base::FxHashSet::default();
    let tmp = super::fresh_id(deck, &mut added, "fill");
    let index = loc.path[0];
    super::shapes::add(
        deck,
        &AddShape {
            id: tmp,
            on,
            kind: with.kind.clone(),
            at: Some(index),
            x: Some(px(off.x)),
            y: Some(px(off.y)),
            width: Some(px(ext.cx)),
            height: Some(px(ext.cy)),
            asset: with.asset.clone(),
            rows: with.rows.clone(),
            columns: with.columns.clone(),
            ..AddShape::default()
        },
    )?;
    let list = &mut tree_mut(deck, place).shapes;
    list.remove(index + 1);
    let new = &mut list[index];
    new.set_id(shape.to_owned());
    let n = super::shapes::nv_mut(new);
    n.id = nv.id;
    if nv.name.is_some() {
        n.name = nv.name;
    }
    let app = match new {
        ShapeChoice::Picture(x) => {
            x.nv.as_deref_mut()
                .map(|n| n.nv_pr.get_or_insert_with(Box::default))
        }
        ShapeChoice::Frame(x) => {
            x.nv.as_deref_mut()
                .map(|n| n.nv_pr.get_or_insert_with(Box::default))
        }
        _ => None,
    };
    if let Some(app) = app {
        app.ph = Some(Box::new(ph));
    }
    Ok(())
}

/// The pptx `type` of a slide size kind.
fn size_type(kind: &str) -> Result<Option<&'static str>, Error> {
    Ok(match kind {
        "widescreen" => None,
        "standard" => Some("screen4x3"),
        "a4" => Some("A4"),
        "letter" => Some("letter"),
        "custom" => Some("custom"),
        k => {
            return Err(Error::invalid(format!(
                "{k:?} is not a slide size: widescreen, standard, a4, letter or custom"
            )));
        }
    })
}

/// Every top-level object transform of a tree, scaled by `k` and moved by `(dx, dy)`.
fn scale_tree(shapes: &mut [ShapeChoice], (kx, ky): (f64, f64), (dx, dy): (f64, f64)) {
    for s in shapes {
        let Some(mut t) = s.transform().cloned() else {
            continue;
        };
        if let Some(o) = t.off.as_deref_mut() {
            o.x = o.x.map(|x| (x as f64 * kx + dx).round() as i64);
            o.y = o.y.map(|y| (y as f64 * ky + dy).round() as i64);
        }
        if let Some(e) = t.ext.as_deref_mut() {
            e.cx = e.cx.map(|x| (x as f64 * kx).round() as i64);
            e.cy = e.cy.map(|y| (y as f64 * ky).round() as i64);
        }
        super::shapes::set_transform(s, t);
    }
}

/// `setSlideSize`.
pub(crate) fn set_slide_size(
    deck: &mut Deck,
    width: f64,
    height: f64,
    kind: Option<&str>,
    scale: Option<&str>,
) -> Result<(), Error> {
    for (v, what) in [(width, "width"), (height, "height")] {
        if !(96.0..=5376.0).contains(&v) {
            return Err(Error::invalid(format!(
                "A slide's {what} is 96 to 5,376 px"
            )));
        }
    }
    let (w, h) = (
        (width * 9525.0).round() as i64,
        (height * 9525.0).round() as i64,
    );
    let kind = match kind {
        Some(k) => size_type(k)?.map(str::to_owned),
        None => match (w, h) {
            (12_192_000, 6_858_000) => None,
            (9_144_000, 6_858_000) => Some("screen4x3".to_owned()),
            (9_906_000, 6_858_000) => Some("A4".to_owned()),
            _ => Some("custom".to_owned()),
        },
    };
    let (ow, oh) = (deck.size.width as f64, deck.size.height as f64);
    let (rx, ry) = (w as f64 / ow, h as f64 / oh);
    let k = match scale.unwrap_or("none") {
        "none" => None,
        "fit" => Some(rx.min(ry)),
        "maximize" => Some(rx.max(ry)),
        s => {
            return Err(Error::invalid(format!(
                "{s:?} is not a scale: none, fit or maximize"
            )));
        }
    };
    if let Some(k) = k {
        let d = ((w as f64 - ow * k) / 2.0, (h as f64 - oh * k) / 2.0);
        let mut places: Vec<Place> = (0..deck.slides.len()).map(Place::Slide).collect();
        for (m, master) in deck.masters.iter().enumerate() {
            places.push(Place::Master(m));
            places.extend((0..master.layouts.len()).map(|l| Place::Layout(m, l)));
        }
        for p in places {
            if tree(deck, p).is_some() {
                scale_tree(&mut tree_mut(deck, p).shapes, (k, k), d);
            }
        }
    }
    deck.size.width = w;
    deck.size.height = h;
    deck.size.kind = kind;
    Ok(())
}
