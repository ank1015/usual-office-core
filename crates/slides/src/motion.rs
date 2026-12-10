//! A slide's animations as effects (SLIDES-MOTION-003 to -005): read from its timing tree, and
//! written back into it as `PowerPoint` writes each preset.
//!
//! The main sequence is click groups (`par`, started by a click), each of sub-groups (`par`,
//! started after the ones before), each of effects (`par` with a preset class and id). An
//! effect starts on a click, with the previous effect or after it. Reading keeps each effect's
//! node as the file has it; an edit takes the effects out, changes the list, and puts them back
//! in `PowerPoint`'s arrangement, so an untouched slide keeps its tree byte for byte.

use crate::model::{Slide, walk};
use crate::timing::{
    Anim, AnimEffect, AnimRotate, AnimValue, AttrNames, Build, BuildList, BuildParagraph,
    CommonBehavior, CommonTimeNode, CondList, Condition, Container, KeyTime, KeyTimes, Sequence,
    SetBehavior, ShapeTarget, TargetElement, TimeNode, TimeNodeList, Timing, ValueAttr, walk_nodes,
    walk_nodes_mut,
};
use serde::{Deserialize, Serialize};
use usual_drawingml::xml::Text;

/// When an effect starts.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Slides"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
pub enum Start {
    #[default]
    OnClick,
    WithPrevious,
    AfterPrevious,
}

/// An animation effect, as the Animation pane lists it.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Effect {
    pub id: String,
    pub shape: Option<String>,
    /// `entrance`, `emphasis`, `exit`, `path` or `media`.
    pub class: String,
    /// The preset's name, or `custom` for a tree no preset makes.
    pub preset: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub preset_id: Option<i32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub direction: Option<String>,
    pub start: Start,
    pub delay: i64,
    pub duration: i64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub repeat: Option<String>,
    pub rewind: bool,
    /// The object whose click starts it, for a triggered effect.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub trigger: Option<String>,
}

const CLASSES: [(&str, &str); 5] = [
    ("entr", "entrance"),
    ("emph", "emphasis"),
    ("exit", "exit"),
    ("path", "path"),
    ("mediacall", "media"),
];

/// The presets the engine names, by class and `PowerPoint`'s preset id.
pub const PRESETS: [(&str, i32, &str); 37] = [
    ("entr", 1, "appear"),
    ("entr", 2, "flyIn"),
    ("entr", 3, "blinds"),
    ("entr", 4, "box"),
    ("entr", 5, "checkerboard"),
    ("entr", 10, "fade"),
    ("entr", 12, "peekIn"),
    ("entr", 14, "randomBars"),
    ("entr", 16, "split"),
    ("entr", 17, "stretch"),
    ("entr", 18, "strips"),
    ("entr", 22, "wipe"),
    ("entr", 23, "zoom"),
    ("entr", 31, "growAndTurn"),
    ("entr", 37, "riseUp"),
    ("entr", 53, "basicZoom"),
    ("entr", 55, "expand"),
    ("emph", 1, "fillColor"),
    ("emph", 3, "fontColor"),
    ("emph", 6, "growShrink"),
    ("emph", 7, "lineColor"),
    ("emph", 8, "spin"),
    ("emph", 9, "transparency"),
    ("exit", 1, "disappear"),
    ("exit", 2, "flyOut"),
    ("exit", 3, "blinds"),
    ("exit", 4, "box"),
    ("exit", 5, "checkerboard"),
    ("exit", 10, "fade"),
    ("exit", 12, "peekOut"),
    ("exit", 14, "randomBars"),
    ("exit", 16, "split"),
    ("exit", 17, "stretchy"),
    ("exit", 18, "strips"),
    ("exit", 22, "wipe"),
    ("exit", 23, "zoom"),
    ("exit", 53, "basicZoom"),
];

/// Fly In's and Fly Out's directions, by preset subtype.
const DIRECTIONS: [(i32, &str); 8] = [
    (1, "fromTop"),
    (2, "fromRight"),
    (3, "fromTopRight"),
    (4, "fromBottom"),
    (6, "fromBottomRight"),
    (8, "fromLeft"),
    (9, "fromTopLeft"),
    (12, "fromBottomLeft"),
];

pub fn class_name(file: &str) -> &str {
    CLASSES
        .iter()
        .find(|(f, _)| *f == file)
        .map_or(file, |(_, n)| n)
}

pub fn class_file(name: &str) -> Option<&'static str> {
    CLASSES.iter().find(|(_, n)| *n == name).map(|(f, _)| *f)
}

/// The presets the engine writes, with their default durations: `addEffect` takes these.
pub const WRITTEN: [(&str, &str, i64); 6] = [
    ("entrance", "appear", 0),
    ("entrance", "fade", 500),
    ("entrance", "flyIn", 500),
    ("exit", "disappear", 0),
    ("exit", "fade", 500),
    ("emphasis", "spin", 2000),
];

/// An effect taken out of the main sequence: its node, as the file has it, and when it starts.
#[derive(Debug, Clone)]
pub struct Placed {
    pub node: TimeNode,
    pub start: Start,
    /// Its delay after what it follows, in milliseconds.
    pub delay: i64,
}

fn effect_ctn(node: &TimeNode) -> Option<&CommonTimeNode> {
    let c = node.c_tn()?;
    c.preset_class.as_ref().map(|_| c)
}

fn start_of(c: &CommonTimeNode) -> Start {
    match c.node_type.as_deref() {
        Some("withEffect") => Start::WithPrevious,
        Some("afterEffect") => Start::AfterPrevious,
        _ => Start::OnClick,
    }
}

fn node_type(start: Start) -> &'static str {
    match start {
        Start::OnClick => "clickEffect",
        Start::WithPrevious => "withEffect",
        Start::AfterPrevious => "afterEffect",
    }
}

/// How long a node runs: its own duration, or the longest of its children's ends.
fn span(node: &TimeNode) -> i64 {
    let c = node.c_tn();
    let own = c.and_then(CommonTimeNode::duration).unwrap_or(0);
    let children = node
        .children()
        .iter()
        .map(|n| n.c_tn().and_then(CommonTimeNode::delay).unwrap_or(0) + span(n))
        .max()
        .unwrap_or(0);
    let repeat = c
        .and_then(|c| c.repeat_count.as_deref())
        .and_then(|r| r.parse::<i64>().ok())
        .map_or(1, |r| (r / 1000).max(1));
    own.max(children) * repeat
}

/// The main sequence's node list.
fn main_sequence(timing: &Timing) -> Option<&Sequence> {
    timing
        .sequences()
        .find(|s| s.c_tn.as_deref().and_then(|c| c.node_type.as_deref()) == Some("mainSeq"))
}

fn main_sequence_mut(timing: &mut Timing) -> Option<&mut Sequence> {
    timing
        .tn_lst
        .as_deref_mut()?
        .nodes
        .first_mut()?
        .children_mut()?
        .iter_mut()
        .find_map(|n| match n {
            TimeNode::Seq(s)
                if s.c_tn.as_deref().and_then(|c| c.node_type.as_deref()) == Some("mainSeq") =>
            {
                Some(s)
            }
            _ => None,
        })
}

/// The effects of the main sequence, in order, taken as they are.
pub fn take(timing: &Timing) -> Option<Vec<Placed>> {
    let seq = main_sequence(timing)?;
    let mut out = Vec::new();
    let clicks = seq
        .c_tn
        .as_deref()
        .and_then(|c| c.child_tn_lst.as_deref())
        .map_or(&[][..], |l| l.nodes.as_slice());
    for click in clicks {
        for group in click.children() {
            for effect in group.children() {
                let c = effect_ctn(effect)?;
                out.push(Placed {
                    node: effect.clone(),
                    start: start_of(c),
                    delay: c.delay().unwrap_or(0),
                });
            }
        }
    }
    Some(out)
}

#[allow(clippy::unnecessary_box_returns)]
fn cond(delay: &str) -> Box<CondList> {
    Box::new(CondList {
        conds: vec![Condition {
            delay: Some(delay.into()),
            ..Condition::default()
        }],
        ..CondList::default()
    })
}

fn par(delay: &str, children: Vec<TimeNode>) -> TimeNode {
    TimeNode::Par(Container {
        c_tn: Some(Box::new(CommonTimeNode {
            fill: Some("hold".into()),
            st_cond_lst: Some(cond(delay)),
            child_tn_lst: Some(Box::new(TimeNodeList {
                nodes: children,
                ..TimeNodeList::default()
            })),
            ..CommonTimeNode::default()
        })),
        ..Container::default()
    })
}

/// Puts effects back in the main sequence in `PowerPoint`'s arrangement, making the timing tree
/// when the slide has none and removing it when nothing is left.
///
/// # Panics
///
/// Never: the groups it fills are made before they are filled.
pub fn put(timing: &mut Option<Box<Timing>>, effects: Vec<Placed>) {
    let mut clicks: Vec<Vec<(i64, Vec<TimeNode>)>> = Vec::new();
    let mut group_end = 0;
    for mut e in effects {
        if let Some(c) = e.node.c_tn_mut() {
            c.node_type = Some(node_type(e.start).into());
            c.st_cond_lst = Some(cond(&e.delay.to_string()));
        }
        let length = e.delay + span(&e.node);
        match e.start {
            Start::WithPrevious if !clicks.is_empty() => {
                let groups = clicks.last_mut().expect("a click group");
                let group = groups.last_mut().expect("a sub-group");
                group.1.push(e.node);
                group_end = group_end.max(group.0 + length);
            }
            Start::AfterPrevious if !clicks.is_empty() => {
                let groups = clicks.last_mut().expect("a click group");
                let at = group_end;
                groups.push((at, vec![e.node]));
                group_end = at + length;
            }
            // On a click; and the first effect, with or after nothing, starts a group too.
            _ => {
                clicks.push(vec![(0, vec![e.node])]);
                group_end = length;
            }
        }
    }
    let empty = clicks.is_empty();
    let nodes: Vec<TimeNode> = clicks
        .into_iter()
        .map(|groups| {
            let inner = groups
                .into_iter()
                .map(|(at, nodes)| par(&at.to_string(), nodes))
                .collect();
            par("indefinite", inner)
        })
        .collect();
    let t = timing.get_or_insert_with(|| Box::new(new_timing()));
    if main_sequence(t).is_none() {
        let root = t
            .tn_lst
            .get_or_insert_with(Default::default)
            .nodes
            .first_mut()
            .and_then(TimeNode::children_mut);
        if let Some(root) = root {
            root.insert(0, main_seq_node());
        } else {
            **t = new_timing();
        }
    }
    let seq = main_sequence_mut(t).expect("a main sequence");
    let list = seq
        .c_tn
        .get_or_insert_with(Default::default)
        .child_tn_lst
        .get_or_insert_with(Default::default);
    list.nodes = nodes;
    if empty && t.sequences().count() == 1 && t.bld_lst.as_ref().is_none_or(|b| b.builds.is_empty())
    {
        *timing = None;
        return;
    }
    renumber(t);
}

fn main_seq_node() -> TimeNode {
    TimeNode::Seq(Sequence {
        concurrent: Some(true),
        next_ac: Some("seek".into()),
        c_tn: Some(Box::new(CommonTimeNode {
            dur: Some("indefinite".into()),
            node_type: Some("mainSeq".into()),
            child_tn_lst: Some(Box::default()),
            ..CommonTimeNode::default()
        })),
        prev_cond_lst: Some(Box::new(seq_conds("onPrev"))),
        next_cond_lst: Some(Box::new(seq_conds("onNext"))),
        ..Sequence::default()
    })
}

fn seq_conds(evt: &str) -> CondList {
    CondList {
        conds: vec![Condition {
            evt: Some(evt.into()),
            delay: Some("0".into()),
            tgt_el: Some(Box::new(TargetElement {
                sld_tgt: Some(Box::default()),
                ..TargetElement::default()
            })),
            ..Condition::default()
        }],
        ..CondList::default()
    }
}

fn new_timing() -> Timing {
    Timing {
        tn_lst: Some(Box::new(TimeNodeList {
            nodes: vec![TimeNode::Par(Container {
                c_tn: Some(Box::new(CommonTimeNode {
                    dur: Some("indefinite".into()),
                    restart: Some("never".into()),
                    node_type: Some("tmRoot".into()),
                    child_tn_lst: Some(Box::new(TimeNodeList {
                        nodes: vec![main_seq_node()],
                        ..TimeNodeList::default()
                    })),
                    ..CommonTimeNode::default()
                })),
                ..Container::default()
            })],
            ..TimeNodeList::default()
        })),
        ..Timing::default()
    }
}

/// Numbers every time node from 1 in document order, as `PowerPoint` does when it saves.
fn renumber(t: &mut Timing) {
    let mut n = 0;
    if let Some(l) = t.tn_lst.as_deref_mut() {
        walk_nodes_mut(&mut l.nodes, &mut |node| {
            if let Some(c) = node.c_tn_mut() {
                n += 1;
                c.id = Some(n);
            }
        });
    }
}

/// The `DrawingML` id a behaviour targets.
pub fn target(node: &TimeNode) -> Option<String> {
    let mut found = None;
    walk_nodes(std::slice::from_ref(node), &mut |n| {
        if found.is_none()
            && let Some(sp) = n
                .behavior()
                .and_then(|b| b.tgt_el.as_deref())
                .and_then(|t| t.sp_tgt.as_deref())
        {
            found.clone_from(&sp.spid);
        }
    });
    found
}

/// The deck's id of the object with a `DrawingML` id on a slide.
pub fn shape_by_drawing_id(slide: &Slide, spid: &str) -> Option<String> {
    let mut out = None;
    walk(crate::model::Owner::Slide(slide).shapes(), &mut |s| {
        if out.is_none()
            && s.non_visual()
                .and_then(|n| n.id)
                .map(|i| i.to_string())
                .as_deref()
                == Some(spid)
        {
            out = Some(s.id().to_owned());
        }
    });
    out
}

/// The `DrawingML` id of an object on a slide.
pub fn drawing_id(slide: &Slide, shape: &str) -> Option<u32> {
    let mut out = None;
    walk(crate::model::Owner::Slide(slide).shapes(), &mut |s| {
        if s.id() == shape {
            out = s.non_visual().and_then(|n| n.id);
        }
    });
    out
}

fn view(
    slide: &Slide,
    node: &TimeNode,
    start: Start,
    delay: i64,
    trigger: Option<String>,
) -> Option<Effect> {
    let c = effect_ctn(node)?;
    let class_file = c.preset_class.as_deref().unwrap_or("");
    let preset = PRESETS
        .iter()
        .find(|(cl, id, _)| *cl == class_file && Some(*id) == c.preset_id)
        .map_or("custom", |(_, _, n)| n);
    let direction = (matches!(preset, "flyIn" | "flyOut"))
        .then(|| {
            DIRECTIONS
                .iter()
                .find(|(s, _)| Some(*s) == c.preset_subtype)
                .map(|(_, d)| (*d).to_owned())
        })
        .flatten();
    Some(Effect {
        id: c.effect.clone(),
        shape: target(node).and_then(|spid| shape_by_drawing_id(slide, &spid)),
        class: class_name(class_file).to_owned(),
        preset: preset.to_owned(),
        preset_id: c.preset_id,
        direction,
        start,
        delay,
        duration: node.children().iter().map(span).max().unwrap_or(0),
        repeat: c.repeat_count.clone(),
        rewind: c.fill.as_deref() == Some("remove"),
        trigger,
    })
}

/// A slide's effects (`deck.animations(slide)`): the main sequence's in order, then each
/// trigger's.
///
/// # Panics
///
/// Never: only effect nodes are listed.
pub fn effects(slide: &Slide) -> Vec<Effect> {
    let Some(t) = slide.xml.timing.as_deref() else {
        return Vec::new();
    };
    let mut out: Vec<Effect> = take(t)
        .unwrap_or_default()
        .into_iter()
        .filter_map(|p| view(slide, &p.node, p.start, p.delay, None))
        .collect();
    for seq in t.sequences() {
        let Some(c) = seq.c_tn.as_deref() else {
            continue;
        };
        if c.node_type.as_deref() != Some("interactiveSeq") {
            continue;
        }
        let trigger = c
            .st_cond_lst
            .as_deref()
            .and_then(|l| l.conds.first())
            .and_then(|c| c.tgt_el.as_deref())
            .and_then(|t| t.sp_tgt.as_deref())
            .and_then(|s| s.spid.as_deref())
            .and_then(|spid| shape_by_drawing_id(slide, spid));
        let mut nodes = Vec::new();
        walk_nodes(
            std::slice::from_ref(&TimeNode::Seq(seq.clone())),
            &mut |n| {
                if effect_ctn(n).is_some() {
                    nodes.push(n.clone());
                }
            },
        );
        for n in nodes {
            let c = effect_ctn(&n).expect("an effect");
            out.extend(view(
                slide,
                &n,
                start_of(c),
                c.delay().unwrap_or(0),
                trigger.clone(),
            ));
        }
    }
    out
}

/// The effect ids of a slide's file, worked out as `<slide>-a<node id>` where it has none.
pub fn assign_ids(slide: &mut Slide) {
    let prefix = slide.id.clone();
    if let Some(l) = slide
        .xml
        .timing
        .as_deref_mut()
        .and_then(|t| t.tn_lst.as_deref_mut())
    {
        walk_nodes_mut(&mut l.nodes, &mut |n| {
            if let Some(c) = n.c_tn_mut()
                && c.preset_class.is_some()
                && c.effect.is_empty()
            {
                c.effect = format!("{prefix}-a{}", c.id.unwrap_or(0));
            }
        });
    }
}

#[allow(clippy::unnecessary_box_returns)]
fn behavior(dur: &str, spid: u32, attrs: &[&str]) -> Box<CommonBehavior> {
    Box::new(CommonBehavior {
        c_tn: Some(Box::new(CommonTimeNode {
            dur: Some(dur.into()),
            fill: Some("hold".into()),
            ..CommonTimeNode::default()
        })),
        tgt_el: Some(Box::new(TargetElement {
            sp_tgt: Some(Box::new(ShapeTarget {
                spid: Some(spid.to_string()),
                ..ShapeTarget::default()
            })),
            ..TargetElement::default()
        })),
        attr_name_lst: (!attrs.is_empty()).then(|| {
            Box::new(AttrNames {
                names: attrs
                    .iter()
                    .map(|a| Text {
                        text: (*a).into(),
                        ..Text::default()
                    })
                    .collect(),
                ..AttrNames::default()
            })
        }),
        ..CommonBehavior::default()
    })
}

/// A filter's behaviour, which `PowerPoint` writes without `fill`.
#[allow(clippy::unnecessary_box_returns)]
fn filter_behavior(dur: i64, spid: u32) -> Box<CommonBehavior> {
    let mut b = behavior(&dur.to_string(), spid, &[]);
    if let Some(c) = b.c_tn.as_deref_mut() {
        c.fill = None;
    }
    b
}

#[allow(clippy::unnecessary_box_returns)]
fn str_value(v: &str) -> Box<AnimValue> {
    Box::new(AnimValue {
        str_val: Some(Box::new(ValueAttr {
            val: Some(v.into()),
            ..ValueAttr::default()
        })),
        ..AnimValue::default()
    })
}

fn visibility(spid: u32, value: &str, delay: Option<&str>) -> TimeNode {
    let mut b = behavior("1", spid, &["style.visibility"]);
    if let Some(c) = b.c_tn.as_deref_mut() {
        c.st_cond_lst = Some(cond(delay.unwrap_or("0")));
    }
    TimeNode::Set(SetBehavior {
        c_bhvr: Some(b),
        to: Some(str_value(value)),
        ..SetBehavior::default()
    })
}

fn motion(spid: u32, attr: &str, from: &str, to: &str, dur: i64) -> TimeNode {
    let mut b = behavior(&dur.to_string(), spid, &[attr]);
    b.additive = Some("base".into());
    let tav = |tm: &str, v: &str| KeyTime {
        tm: Some(tm.into()),
        val: Some(str_value(v)),
        ..KeyTime::default()
    };
    TimeNode::Anim(Anim {
        calcmode: Some("lin".into()),
        value_type: Some("num".into()),
        c_bhvr: Some(b),
        tav_lst: Some(Box::new(KeyTimes {
            tavs: vec![tav("0", from), tav("100000", to)],
            ..KeyTimes::default()
        })),
        ..Anim::default()
    })
}

/// An effect's node for one of the presets the engine writes, as `PowerPoint` writes it.
///
/// # Errors
///
/// The preset or direction, when the engine does not write it.
pub fn preset_node(
    id: &str,
    class: &str,
    preset: &str,
    direction: Option<&str>,
    spid: u32,
    duration: Option<i64>,
) -> Result<TimeNode, String> {
    let (_, _, default) = WRITTEN
        .iter()
        .find(|(c, p, _)| *c == class && *p == preset)
        .ok_or_else(|| format!("The {class} preset {preset} can't be added here yet"))?;
    let dur = duration.unwrap_or(*default);
    let file_class = class_file(class).unwrap_or("entr");
    let (preset_id, subtype, children) = match preset {
        "appear" => (1, 0, vec![visibility(spid, "visible", None)]),
        "disappear" => (1, 0, vec![visibility(spid, "hidden", None)]),
        "fade" if class == "entrance" => (
            10,
            0,
            vec![
                visibility(spid, "visible", None),
                TimeNode::AnimEffect(AnimEffect {
                    transition: Some("in".into()),
                    filter: Some("fade".into()),
                    c_bhvr: Some(filter_behavior(dur, spid)),
                    ..AnimEffect::default()
                }),
            ],
        ),
        "fade" => (
            10,
            0,
            vec![
                TimeNode::AnimEffect(AnimEffect {
                    transition: Some("out".into()),
                    filter: Some("fade".into()),
                    c_bhvr: Some(filter_behavior(dur, spid)),
                    ..AnimEffect::default()
                }),
                visibility(spid, "hidden", Some(&(dur - 1).max(0).to_string())),
            ],
        ),
        "flyIn" => {
            let direction = direction.unwrap_or("fromBottom");
            let (subtype, _) = *DIRECTIONS
                .iter()
                .find(|(_, d)| *d == direction)
                .ok_or_else(|| format!("Fly In has no direction {direction}"))?;
            let x = match direction {
                d if d.ends_with("Left") => "0-#ppt_w/2",
                d if d.ends_with("Right") => "1+#ppt_w/2",
                _ => "#ppt_x",
            };
            let y = match direction {
                d if d.starts_with("fromTop") => "0-#ppt_h/2",
                d if d.starts_with("fromBottom") => "1+#ppt_h/2",
                _ => "#ppt_y",
            };
            (
                2,
                subtype,
                vec![
                    visibility(spid, "visible", None),
                    motion(spid, "ppt_x", x, "#ppt_x", dur),
                    motion(spid, "ppt_y", y, "#ppt_y", dur),
                ],
            )
        }
        "spin" => {
            let mut b = behavior(&dur.to_string(), spid, &["r"]);
            if let Some(c) = b.c_tn.as_deref_mut() {
                c.fill = Some("hold".into());
            }
            (
                8,
                0,
                vec![TimeNode::AnimRot(AnimRotate {
                    by: Some(21_600_000),
                    c_bhvr: Some(b),
                    ..AnimRotate::default()
                })],
            )
        }
        _ => {
            return Err(format!(
                "The {class} preset {preset} can't be added here yet"
            ));
        }
    };
    Ok(TimeNode::Par(Container {
        c_tn: Some(Box::new(CommonTimeNode {
            effect: id.to_owned(),
            preset_id: Some(preset_id),
            preset_class: Some(file_class.into()),
            preset_subtype: Some(subtype),
            fill: Some("hold".into()),
            grp_id: Some(0),
            node_type: Some("clickEffect".into()),
            st_cond_lst: Some(cond("0")),
            child_tn_lst: Some(Box::new(TimeNodeList {
                nodes: children,
                ..TimeNodeList::default()
            })),
            ..CommonTimeNode::default()
        })),
        ..Container::default()
    }))
}

/// Sets a placed effect's duration: every behaviour of it that runs takes the new length.
pub fn set_duration(node: &mut TimeNode, duration: i64) {
    let old = node.children().iter().map(span).max().unwrap_or(0);
    walk_nodes_mut(
        node.children_mut()
            .map_or(&mut [][..], |v| v.as_mut_slice()),
        &mut |n| {
            if let Some(c) = n.behavior_mut().and_then(|b| b.c_tn.as_deref_mut()) {
                match c.duration() {
                    Some(d) if d > 1 && d == old => c.dur = Some(duration.to_string()),
                    _ => {}
                }
                // A hide at the end moves with the end.
                if let Some(delay) = c.delay()
                    && delay > 0
                    && delay >= old - 1
                {
                    c.st_cond_lst = Some(cond(&(duration - (old - delay)).max(0).to_string()));
                }
            }
        },
    );
}

/// A text body's build entry for an effect on it, as `PowerPoint` adds one (`p:bldP`).
pub fn ensure_build(timing: &mut Timing, spid: u32, grp_id: u32) {
    let list = timing
        .bld_lst
        .get_or_insert_with(|| Box::new(BuildList::default()));
    let spid = spid.to_string();
    if !list
        .builds
        .iter()
        .any(|b| matches!(b, Build::Paragraph(p) if p.spid.as_deref() == Some(spid.as_str()) && p.grp_id.unwrap_or(0) == grp_id))
    {
        list.builds.push(Build::Paragraph(BuildParagraph {
                        spid: Some(spid),
            grp_id: Some(grp_id),
            anim_bg: Some(true),
            ..BuildParagraph::default()
        }));
    }
}

/// Drops build entries no effect uses any more.
pub fn prune_builds(timing: &mut Timing) {
    let mut used = std::collections::BTreeSet::new();
    if let Some(l) = timing.tn_lst.as_deref() {
        walk_nodes(&l.nodes, &mut |n| {
            if let Some(sp) = n
                .behavior()
                .and_then(|b| b.tgt_el.as_deref())
                .and_then(|t| t.sp_tgt.as_deref())
                .and_then(|s| s.spid.clone())
            {
                used.insert(sp);
            }
        });
    }
    if let Some(list) = timing.bld_lst.as_deref_mut() {
        list.builds.retain(|b| match b {
            Build::Paragraph(p) => p.spid.as_ref().is_none_or(|s| used.contains(s)),
            _ => true,
        });
        if list.builds.is_empty() && list.kept.is_empty() {
            timing.bld_lst = None;
        }
    }
}
