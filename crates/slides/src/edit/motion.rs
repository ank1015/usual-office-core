//! Transitions and animation effects (SLIDES-MOTION-001 to -005).

#![allow(
    clippy::format_push_string,
    clippy::format_collect,
    clippy::many_single_char_names,
    clippy::similar_names,
    clippy::too_many_lines
)]

use super::{Place, fragment, locate, take_id, taken_ids};
use crate::Error;
use crate::model::Deck;
use crate::motion::{Placed, Start};
use crate::ops::{AdvanceSpec, EffectSet, Targets, TransitionSpec};
use crate::pml::{ShapeChoice, TransitionItem, TransitionSlot};

/// The 44 transitions of `PowerPoint`'s gallery: the API's name, the element `PowerPoint` writes
/// with its default attributes, and the default duration (as p01-transitions has them).
const TRANSITIONS: [(&str, &str, &str, i64); 44] = [
    ("morph", "p159:morph", " option=\"byObject\"", 2000),
    ("fade", "p:fade", "", 700),
    ("push", "p:push", " dir=\"u\"", 1000),
    ("wipe", "p:wipe", "", 1000),
    ("split", "p:split", " orient=\"vert\"", 1500),
    ("reveal", "p14:reveal", "", 3400),
    ("cut", "p:cut", "", 100),
    ("randomBars", "p:randomBar", " dir=\"vert\"", 1000),
    ("shape", "p:circle", "", 800),
    ("uncover", "p:pull", "", 750),
    ("cover", "p:cover", "", 1000),
    ("fallOver", "p15:prstTrans", " prst=\"fallOver\"", 2000),
    ("drape", "p15:prstTrans", " prst=\"drape\"", 2000),
    ("curtains", "p15:prstTrans", " prst=\"curtains\"", 6000),
    ("wind", "p15:prstTrans", " prst=\"wind\"", 2000),
    ("prestige", "p15:prstTrans", " prst=\"prestige\"", 2000),
    ("fracture", "p15:prstTrans", " prst=\"fracture\"", 2000),
    ("crush", "p15:prstTrans", " prst=\"crush\"", 2000),
    ("peelOff", "p15:prstTrans", " prst=\"peelOff\"", 1250),
    (
        "pageCurl",
        "p15:prstTrans",
        " prst=\"pageCurlDouble\"",
        1250,
    ),
    ("airplane", "p15:prstTrans", " prst=\"airplane\"", 1250),
    ("origami", "p15:prstTrans", " prst=\"origami\"", 3250),
    ("dissolve", "p:dissolve", "", 1200),
    ("checkerboard", "p:checker", "", 2500),
    ("blinds", "p:blinds", " dir=\"vert\"", 1600),
    ("clock", "p:wheel", " spokes=\"1\"", 1000),
    ("ripple", "p14:ripple", "", 1400),
    ("glitter", "p14:glitter", " pattern=\"hexagon\"", 3900),
    ("vortex", "p14:vortex", " dir=\"r\"", 4000),
    ("switch", "p14:switch", " dir=\"r\"", 1250),
    ("flip", "p14:flip", " dir=\"r\"", 1250),
    ("gallery", "p14:gallery", " dir=\"l\"", 1600),
    ("cube", "p14:prism", "", 1200),
    ("doors", "p14:doors", " dir=\"vert\"", 1400),
    ("box", "p14:prism", " isInverted=\"1\"", 1600),
    ("comb", "p:comb", "", 1000),
    ("zoom", "p14:warp", " dir=\"in\"", 900),
    ("random", "p:random", "", 1500),
    ("pan", "p14:pan", " dir=\"u\"", 1300),
    ("conveyor", "p14:conveyor", " dir=\"l\"", 1600),
    ("rotate", "p14:prism", " isContent=\"1\"", 2000),
    ("window", "p14:window", " dir=\"vert\"", 1500),
    (
        "orbit",
        "p14:prism",
        " isContent=\"1\" isInverted=\"1\"",
        1600,
    ),
    ("flyThrough", "p14:flythrough", "", 800),
];

/// The API's option values and the file's.
const DIRECTIONS: [(&str, &str); 12] = [
    ("up", "u"),
    ("down", "d"),
    ("left", "l"),
    ("right", "r"),
    ("leftUp", "lu"),
    ("rightUp", "ru"),
    ("leftDown", "ld"),
    ("rightDown", "rd"),
    ("horizontal", "horz"),
    ("vertical", "vert"),
    ("in", "in"),
    ("out", "out"),
];

pub(crate) fn slides_of(deck: &Deck, targets: &Targets) -> Result<Vec<usize>, Error> {
    match targets {
        Targets::All(a) if a == "all" => Ok((0..deck.slides.len()).collect()),
        Targets::All(a) => Err(Error::invalid(format!(
            "slides is a list or 'all', not {a:?}"
        ))),
        Targets::List(l) => l
            .iter()
            .map(|id| {
                deck.slides
                    .iter()
                    .position(|s| &s.id == id)
                    .ok_or_else(|| Error::not_found("slide", id))
            })
            .collect(),
    }
}

/// `spd` for a duration, as `PowerPoint` picks it.
fn speed(duration: i64) -> &'static str {
    if duration > 750 {
        " spd=\"slow\""
    } else if duration > 500 {
        " spd=\"med\""
    } else {
        ""
    }
}

fn speed_length(spd: &str) -> i64 {
    match spd {
        " spd=\"slow\"" => 1000,
        " spd=\"med\"" => 750,
        _ => 500,
    }
}

fn advance_attrs(a: Option<&AdvanceSpec>) -> Result<String, Error> {
    let Some(a) = a else { return Ok(String::new()) };
    let mut s = String::new();
    if !a.on_click {
        s.push_str(" advClick=\"0\"");
    }
    if let Some(t) = a.after {
        if !(0..=86_399_000).contains(&t) {
            return Err(Error::invalid("advance.after is 0 to 86,399,000 ms"));
        }
        s.push_str(&format!(" advTm=\"{t}\""));
    }
    Ok(s)
}

/// The slot `PowerPoint` writes for a transition.
fn transition_xml(t: &TransitionSpec) -> Result<String, Error> {
    let adv = advance_attrs(t.advance.as_ref())?;
    if t.effect == "none" {
        return Ok(format!("<p:transition{adv}/>"));
    }
    let (_, element, defaults, default_duration) = TRANSITIONS
        .iter()
        .find(|(n, ..)| *n == t.effect)
        .ok_or_else(|| Error::invalid(format!("{:?} is not a transition", t.effect)))?;
    let duration = t.duration.unwrap_or(*default_duration);
    if !(10..=59_990).contains(&duration) {
        return Err(Error::invalid("A transition's duration is 10 to 59,990 ms"));
    }
    let mut element = (*element).to_owned();
    let mut attrs = (*defaults).to_owned();
    for (k, v) in &t.options {
        let set = |attrs: &mut String, name: &str, value: &str| {
            let cleared: String = attrs
                .split(' ')
                .filter(|a| !a.is_empty() && !a.starts_with(&format!("{name}=")))
                .map(|a| format!(" {a}"))
                .collect();
            *attrs = format!("{cleared} {name}=\"{value}\"");
        };
        match k.as_str() {
            "direction" => {
                let d = DIRECTIONS
                    .iter()
                    .find(|(a, _)| a == v)
                    .ok_or_else(|| Error::invalid(format!("{v:?} is not a direction")))?;
                set(&mut attrs, "dir", d.1);
            }
            "orientation" => set(
                &mut attrs,
                "orient",
                if v == "horizontal" { "horz" } else { "vert" },
            ),
            "throughBlack" => {
                if v == "true" {
                    set(&mut attrs, "thruBlk", "1");
                }
            }
            "by" if t.effect == "morph" => {
                let o = match v.as_str() {
                    "object" => "byObject",
                    "word" => "byWord",
                    "character" => "byChar",
                    _ => return Err(Error::invalid(format!("{v:?} is not a morph option"))),
                };
                set(&mut attrs, "option", o);
            }
            "shape" if t.effect == "shape" => {
                element = match v.as_str() {
                    "circle" => "p:circle".into(),
                    "diamond" => "p:diamond".into(),
                    "plus" => "p:plus".into(),
                    "in" | "out" => {
                        set(&mut attrs, "dir", v);
                        "p:zoom".into()
                    }
                    _ => return Err(Error::invalid(format!("{v:?} is not a shape option"))),
                };
            }
            _ => {
                return Err(Error::invalid(format!(
                    "{k:?} is not an option of {:?}",
                    t.effect
                )));
            }
        }
    }
    let spd = speed(duration);
    let effect = format!("<{element}{attrs}/>");
    let ns = element.split(':').next().unwrap_or("p");
    if ns == "p" && duration == speed_length(spd) {
        return Ok(format!("<p:transition{spd}{adv}>{effect}</p:transition>"));
    }
    let requires = if ns == "p" { "p14" } else { ns };
    let uri = match requires {
        "p159" => "http://schemas.microsoft.com/office/powerpoint/2015/09/main",
        "p15" => "http://schemas.microsoft.com/office/powerpoint/2012/main",
        _ => "http://schemas.microsoft.com/office/powerpoint/2010/main",
    };
    let fallback = if ns == "p" {
        effect.clone()
    } else {
        "<p:fade/>".to_owned()
    };
    Ok(format!(
        "<mc:AlternateContent xmlns:mc=\"http://schemas.openxmlformats.org/markup-compatibility/2006\"><mc:Choice xmlns:{requires}=\"{uri}\" Requires=\"{requires}\"><p:transition{spd} p14:dur=\"{duration}\"{adv}>{effect}</p:transition></mc:Choice><mc:Fallback><p:transition{spd}{adv}>{fallback}</p:transition></mc:Fallback></mc:AlternateContent>"
    ))
}

pub(crate) fn set_transition(
    deck: &mut Deck,
    slides: &Targets,
    transition: Option<&TransitionSpec>,
) -> Result<(), Error> {
    let slot: Option<TransitionSlot> = match transition {
        None => None,
        Some(t) => {
            Some(fragment(&transition_xml(t)?).ok_or_else(|| Error::invalid("A transition"))?)
        }
    };
    for i in slides_of(deck, slides)? {
        deck.slides[i].xml.transition = slot.clone().map(Box::new);
    }
    Ok(())
}

pub(crate) fn set_advance(
    deck: &mut Deck,
    slides: &Targets,
    advance: &AdvanceSpec,
) -> Result<(), Error> {
    advance_attrs(Some(advance))?;
    for i in slides_of(deck, slides)? {
        let x = &mut deck.slides[i].xml;
        let slot = x
            .transition
            .get_or_insert_with(|| Box::new(fragment("<p:transition/>").expect("a transition")));
        let set = |t: &mut crate::pml::Transition| {
            t.adv_click = (!advance.on_click).then_some(false);
            t.adv_tm = advance.after;
        };
        match &mut **slot {
            TransitionSlot::Plain(t) => set(t),
            TransitionSlot::Alternate(a) => {
                for branch in a.branches_mut() {
                    for TransitionItem::Transition(t) in branch.iter_mut() {
                        set(t);
                    }
                }
            }
        }
    }
    Ok(())
}

/// The slide an effect is on and its index in the main sequence.
fn find_effect(deck: &Deck, id: &str) -> Result<(usize, Vec<Placed>, usize), Error> {
    for (i, s) in deck.slides.iter().enumerate() {
        if let Some(placed) = s.xml.timing.as_deref().and_then(crate::motion::take)
            && let Some(k) = placed
                .iter()
                .position(|p| p.node.c_tn().is_some_and(|c| c.effect == id))
        {
            return Ok((i, placed, k));
        }
    }
    Err(Error::not_found("effect", id))
}

fn check_ms(v: i64, what: &str) -> Result<(), Error> {
    if (0..=86_400_000).contains(&v) {
        Ok(())
    } else {
        Err(Error::invalid(format!("{what} is 0 to 86,400,000 ms")))
    }
}

pub(crate) struct NewEffect<'a> {
    pub id: &'a str,
    pub shape: &'a str,
    pub class: &'a str,
    pub preset: &'a str,
    pub direction: Option<&'a str>,
    pub start: Start,
    pub delay: i64,
    pub duration: Option<i64>,
    pub at: Option<usize>,
}

pub(crate) fn add_effect(deck: &mut Deck, e: &NewEffect<'_>) -> Result<(), Error> {
    let mut taken = taken_ids(deck);
    take_id(&mut taken, e.id)?;
    check_ms(e.delay, "delay")?;
    if let Some(d) = e.duration {
        check_ms(d, "duration")?;
    }
    let loc = locate(deck, e.shape)?;
    let Place::Slide(i) = loc.place else {
        return Err(Error::invalid("Effects are on slides' objects"));
    };
    let shape = super::at(deck, &loc);
    let spid = shape
        .non_visual()
        .and_then(|n| n.id)
        .ok_or_else(|| Error::kept(e.shape))?;
    let has_text = matches!(shape, ShapeChoice::Shape(sp) if sp.tx_body.as_deref().is_some_and(|t| !t.is_empty()));
    let mut node =
        crate::motion::preset_node(e.id, e.class, e.preset, e.direction, spid, e.duration)
            .map_err(Error::invalid)?;
    let slide = &mut deck.slides[i];
    let mut placed = slide
        .xml
        .timing
        .as_deref()
        .and_then(crate::motion::take)
        .unwrap_or_default();
    let spid_text = spid.to_string();
    let grp = placed
        .iter()
        .filter(|p| crate::motion::target(&p.node).as_deref() == Some(spid_text.as_str()))
        .filter_map(|p| p.node.c_tn().and_then(|c| c.grp_id))
        .max()
        .map_or(0, |g| g + 1);
    if let Some(c) = node.c_tn_mut() {
        c.grp_id = Some(grp);
        e.id.clone_into(&mut c.effect);
    }
    let at = e.at.unwrap_or(placed.len());
    if at > placed.len() {
        return Err(Error::invalid(format!("at {at} is past the last effect")));
    }
    placed.insert(
        at,
        Placed {
            node,
            start: e.start,
            delay: e.delay,
        },
    );
    crate::motion::put(&mut slide.xml.timing, placed);
    if has_text && let Some(t) = slide.xml.timing.as_deref_mut() {
        crate::motion::ensure_build(t, spid, grp);
    }
    Ok(())
}

pub(crate) fn delete_effects(deck: &mut Deck, effects: &[String]) -> Result<(), Error> {
    for id in effects {
        let (i, mut placed, k) = find_effect(deck, id)?;
        placed.remove(k);
        let slide = &mut deck.slides[i];
        crate::motion::put(&mut slide.xml.timing, placed);
        if let Some(t) = slide.xml.timing.as_deref_mut() {
            crate::motion::prune_builds(t);
        }
    }
    Ok(())
}

pub(crate) fn move_effect(deck: &mut Deck, effect: &str, to: usize) -> Result<(), Error> {
    let (i, mut placed, k) = find_effect(deck, effect)?;
    if to >= placed.len() {
        return Err(Error::invalid(format!("to {to} is past the last effect")));
    }
    let p = placed.remove(k);
    placed.insert(to, p);
    crate::motion::put(&mut deck.slides[i].xml.timing, placed);
    Ok(())
}

pub(crate) fn update_effect(deck: &mut Deck, effect: &str, set: &EffectSet) -> Result<(), Error> {
    let (i, mut placed, k) = find_effect(deck, effect)?;
    let p = &mut placed[k];
    if let Some(s) = set.start {
        p.start = s;
    }
    if let Some(d) = set.delay {
        check_ms(d, "delay")?;
        p.delay = d;
    }
    if let Some(d) = set.duration {
        check_ms(d, "duration")?;
        crate::motion::set_duration(&mut p.node, d);
    }
    crate::motion::put(&mut deck.slides[i].xml.timing, placed);
    Ok(())
}
