//! `p:timing`, `PresentationML`'s timing tree (SLIDES-MOTION-005): time nodes, their conditions,
//! the behaviours that animate objects, and the build list for text. Every element keeps what it
//! does not model, as everywhere in the deck, so an untouched tree saves byte for byte.

use usual_drawingml::color::ColorHolder;
use usual_drawingml::xml::{Empty, Raw, Text};
use usual_drawingml::{xml_choice, xml_element};

xml_element! {
    /// `p:timing`.
    pub struct Timing {
        attrs {}
        children {
            tn_lst: Option<Box<TimeNodeList>> = one "p:tnLst",
            bld_lst: Option<Box<BuildList>> = one "p:bldLst",
        }
    }
}

xml_element! {
    /// `p:tnLst`, `p:childTnLst`, `p:subTnLst`: time nodes in order.
    pub struct TimeNodeList {
        attrs {}
        children { nodes: Vec<TimeNode> = choices }
    }
}

xml_choice! {
    /// A time node: a container (`par`, `seq`, `excl`) or a behaviour.
    pub enum TimeNode {
        Par(Container) = "p:par",
        Seq(Sequence) = "p:seq",
        Excl(Container) = "p:excl",
        Anim(Anim) = "p:anim",
        AnimClr(AnimColor) = "p:animClr",
        AnimEffect(AnimEffect) = "p:animEffect",
        AnimMotion(AnimMotion) = "p:animMotion",
        AnimRot(AnimRotate) = "p:animRot",
        AnimScale(AnimScale) = "p:animScale",
        Cmd(Command) = "p:cmd",
        Set(SetBehavior) = "p:set",
        Audio(Raw) = "p:audio",
        Video(Raw) = "p:video",
    }
    other Other
}

xml_element! {
    /// `p:par`, `p:excl`.
    pub struct Container {
        attrs {}
        children { c_tn: Option<Box<CommonTimeNode>> = one "p:cTn" }
    }
}

xml_element! {
    /// `p:seq`: the main sequence, or a trigger's.
    pub struct Sequence {
        attrs { concurrent: bool = "concurrent", prev_ac: String = "prevAc", next_ac: String = "nextAc" }
        children {
            c_tn: Option<Box<CommonTimeNode>> = one "p:cTn",
            prev_cond_lst: Option<Box<CondList>> = one "p:prevCondLst",
            next_cond_lst: Option<Box<CondList>> = one "p:nextCondLst",
        }
    }
}

xml_element! {
    /// `p:cTn`: what every time node has.
    pub struct CommonTimeNode {
        plain {
            /// The deck's id of the animation effect this node is, for an effect's node.
            effect: String
        }
        attrs {
            id: u32 = "id", preset_id: i32 = "presetID", preset_class: String = "presetClass",
            preset_subtype: i32 = "presetSubtype", dur: String = "dur",
            repeat_count: String = "repeatCount", repeat_dur: String = "repeatDur", spd: i64 = "spd",
            accel: i64 = "accel", decel: i64 = "decel", auto_rev: bool = "autoRev",
            restart: String = "restart", fill: String = "fill", sync_behavior: String = "syncBehavior",
            tm_filter: String = "tmFilter", evt_filter: String = "evtFilter", display: bool = "display",
            master_rel: String = "masterRel", bld_lvl: i32 = "bldLvl", grp_id: u32 = "grpId",
            after_effect: bool = "afterEffect", node_type: String = "nodeType", node_ph: bool = "nodePh",
        }
        children {
            st_cond_lst: Option<Box<CondList>> = one "p:stCondLst",
            end_cond_lst: Option<Box<CondList>> = one "p:endCondLst",
            end_sync: Option<Box<Condition>> = one "p:endSync",
            iterate: Option<Box<Raw>> = one "p:iterate",
            child_tn_lst: Option<Box<TimeNodeList>> = one "p:childTnLst",
            sub_tn_lst: Option<Box<TimeNodeList>> = one "p:subTnLst",
        }
    }
}

xml_element! {
    /// `p:stCondLst`, `p:endCondLst`, `p:prevCondLst`, `p:nextCondLst`.
    pub struct CondList {
        attrs {}
        children { conds: Vec<Condition> = many "p:cond" }
    }
}

xml_element! {
    /// `p:cond`, `p:endSync`: an event, a delay, or another node.
    pub struct Condition {
        attrs { evt: String = "evt", delay: String = "delay" }
        children {
            tgt_el: Option<Box<TargetElement>> = one "p:tgtEl",
            tn: Option<Box<ValueAttr>> = one "p:tn",
            rtn: Option<Box<ValueAttr>> = one "p:rtn",
        }
    }
}

xml_element! {
    /// An element with only `val`: `p:tn`, `p:rtn`, `p:strVal`, `p:boolVal`, `p:intVal`, `p:fltVal`.
    pub struct ValueAttr {
        attrs { val: String = "val" }
        children {}
    }
}

xml_element! {
    /// `p:tgtEl`: what a behaviour or condition names.
    pub struct TargetElement {
        attrs {}
        children {
            sld_tgt: Option<Box<Empty>> = one "p:sldTgt",
            snd_tgt: Option<Box<Raw>> = one "p:sndTgt",
            sp_tgt: Option<Box<ShapeTarget>> = one "p:spTgt",
            ink_tgt: Option<Box<Raw>> = one "p:inkTgt",
        }
    }
}

xml_element! {
    /// `p:spTgt`: an object by its `DrawingML` id, or a part of it.
    pub struct ShapeTarget {
        attrs { spid: String = "spid" }
        children {
            bg: Option<Box<Empty>> = one "p:bg",
            sub_sp: Option<Box<Raw>> = one "p:subSp",
            ole_chart_el: Option<Box<Raw>> = one "p:oleChartEl",
            tx_el: Option<Box<TextElement>> = one "p:txEl",
            graphic_el: Option<Box<Raw>> = one "p:graphicEl",
        }
    }
}

xml_element! {
    /// `p:txEl`: a range of characters or paragraphs.
    pub struct TextElement {
        attrs {}
        children {
            char_rg: Option<Box<IndexRange>> = one "p:charRg",
            p_rg: Option<Box<IndexRange>> = one "p:pRg",
        }
    }
}

xml_element! {
    pub struct IndexRange {
        attrs { st: u32 = "st", end: u32 = "end" }
        children {}
    }
}

xml_element! {
    /// `p:cBhvr`: what every behaviour has.
    pub struct CommonBehavior {
        attrs {
            additive: String = "additive", accumulate: String = "accumulate",
            xfrm_type: String = "xfrmType", from: String = "from", to: String = "to", by: String = "by",
            rctx: String = "rctx", over: String = "override",
        }
        children {
            c_tn: Option<Box<CommonTimeNode>> = one "p:cTn",
            tgt_el: Option<Box<TargetElement>> = one "p:tgtEl",
            attr_name_lst: Option<Box<AttrNames>> = one "p:attrNameLst",
        }
    }
}

xml_element! {
    /// `p:attrNameLst`: what a behaviour animates (`style.visibility`, `ppt_x`, `r`, …).
    pub struct AttrNames {
        attrs {}
        children { names: Vec<Text> = many "p:attrName" }
    }
}

xml_element! {
    /// `p:to`, `p:val`, `p:progress`: one value of a behaviour.
    pub struct AnimValue {
        attrs {}
        children {
            bool_val: Option<Box<ValueAttr>> = one "p:boolVal",
            int_val: Option<Box<ValueAttr>> = one "p:intVal",
            flt_val: Option<Box<ValueAttr>> = one "p:fltVal",
            str_val: Option<Box<ValueAttr>> = one "p:strVal",
            clr_val: Option<Box<ColorHolder>> = one "p:clrVal",
        }
    }
}

xml_element! {
    /// `p:set`.
    pub struct SetBehavior {
        attrs {}
        children {
            c_bhvr: Option<Box<CommonBehavior>> = one "p:cBhvr",
            to: Option<Box<AnimValue>> = one "p:to",
        }
    }
}

xml_element! {
    /// `p:anim`: a property animated through key times.
    pub struct Anim {
        attrs { by: String = "by", from: String = "from", to: String = "to", calcmode: String = "calcmode", value_type: String = "valueType" }
        children {
            c_bhvr: Option<Box<CommonBehavior>> = one "p:cBhvr",
            tav_lst: Option<Box<KeyTimes>> = one "p:tavLst",
        }
    }
}

xml_element! {
    /// `p:tavLst`.
    pub struct KeyTimes {
        attrs {}
        children { tavs: Vec<KeyTime> = many "p:tav" }
    }
}

xml_element! {
    /// `p:tav`: a value at a time, in thousandths of a percent of the duration.
    pub struct KeyTime {
        attrs { tm: String = "tm", fmla: String = "fmla" }
        children { val: Option<Box<AnimValue>> = one "p:val" }
    }
}

xml_element! {
    /// `p:animEffect`: a filter such as `fade` or `wipe(down)`.
    pub struct AnimEffect {
        attrs { transition: String = "transition", filter: String = "filter", pr_lst: String = "prLst" }
        children {
            c_bhvr: Option<Box<CommonBehavior>> = one "p:cBhvr",
            progress: Option<Box<AnimValue>> = one "p:progress",
        }
    }
}

xml_element! {
    /// `p:animMotion`: a motion path.
    pub struct AnimMotion {
        attrs {
            origin: String = "origin", path: String = "path", path_edit_mode: String = "pathEditMode",
            r_ang: i64 = "rAng", pts_types: String = "ptsTypes",
        }
        children {
            c_bhvr: Option<Box<CommonBehavior>> = one "p:cBhvr",
            by: Option<Box<TimePoint>> = one "p:by",
            from: Option<Box<TimePoint>> = one "p:from",
            to: Option<Box<TimePoint>> = one "p:to",
            r_ctr: Option<Box<TimePoint>> = one "p:rCtr",
        }
    }
}

xml_element! {
    /// A point in a behaviour, in thousandths of a percent.
    pub struct TimePoint {
        attrs { x: i64 = "x", y: i64 = "y" }
        children {}
    }
}

xml_element! {
    /// `p:animRot`: a turn, in 60,000ths of a degree.
    pub struct AnimRotate {
        attrs { by: i64 = "by", from: i64 = "from", to: i64 = "to" }
        children { c_bhvr: Option<Box<CommonBehavior>> = one "p:cBhvr" }
    }
}

xml_element! {
    /// `p:animScale`.
    pub struct AnimScale {
        attrs { zoom_contents: bool = "zoomContents" }
        children {
            c_bhvr: Option<Box<CommonBehavior>> = one "p:cBhvr",
            by: Option<Box<TimePoint>> = one "p:by",
            from: Option<Box<TimePoint>> = one "p:from",
            to: Option<Box<TimePoint>> = one "p:to",
        }
    }
}

xml_element! {
    /// `p:animClr`.
    pub struct AnimColor {
        attrs { clr_spc: String = "clrSpc", dir: String = "dir" }
        children {
            c_bhvr: Option<Box<CommonBehavior>> = one "p:cBhvr",
            by: Option<Box<Raw>> = one "p:by",
            from: Option<Box<ColorHolder>> = one "p:from",
            to: Option<Box<ColorHolder>> = one "p:to",
        }
    }
}

xml_element! {
    /// `p:cmd`: a command, such as playing media.
    pub struct Command {
        attrs { kind: String = "type", cmd: String = "cmd" }
        children { c_bhvr: Option<Box<CommonBehavior>> = one "p:cBhvr" }
    }
}

xml_element! {
    /// `p:bldLst`: how text and graphics build.
    pub struct BuildList {
        attrs {}
        children { builds: Vec<Build> = choices }
    }
}

xml_choice! {
    pub enum Build {
        Paragraph(BuildParagraph) = "p:bldP",
        Diagram(Raw) = "p:bldDgm",
        OleChart(Raw) = "p:bldOleChart",
        Graphic(Raw) = "p:bldGraphic",
    }
    other Other
}

xml_element! {
    /// `p:bldP`: a text body's build, by paragraph or as one.
    pub struct BuildParagraph {
        attrs {
            spid: String = "spid", grp_id: u32 = "grpId", ui_expand: bool = "uiExpand",
            build: String = "build", bld_lvl: i32 = "bldLvl", anim_bg: bool = "animBg",
            auto_update_anim_bg: bool = "autoUpdateAnimBg", rev: bool = "rev", adv_auto: String = "advAuto",
        }
        children { tmpl_lst: Option<Box<Raw>> = one "p:tmplLst" }
    }
}

impl TimeNode {
    /// Its common time node: a container's own, or a behaviour's.
    pub fn c_tn(&self) -> Option<&CommonTimeNode> {
        match self {
            TimeNode::Par(c) | TimeNode::Excl(c) => c.c_tn.as_deref(),
            TimeNode::Seq(s) => s.c_tn.as_deref(),
            _ => self.behavior()?.c_tn.as_deref(),
        }
    }

    pub fn c_tn_mut(&mut self) -> Option<&mut CommonTimeNode> {
        match self {
            TimeNode::Par(c) | TimeNode::Excl(c) => c.c_tn.as_deref_mut(),
            TimeNode::Seq(s) => s.c_tn.as_deref_mut(),
            _ => self.behavior_mut()?.c_tn.as_deref_mut(),
        }
    }

    /// A behaviour's common behaviour.
    pub fn behavior(&self) -> Option<&CommonBehavior> {
        match self {
            TimeNode::Anim(b) => b.c_bhvr.as_deref(),
            TimeNode::AnimClr(b) => b.c_bhvr.as_deref(),
            TimeNode::AnimEffect(b) => b.c_bhvr.as_deref(),
            TimeNode::AnimMotion(b) => b.c_bhvr.as_deref(),
            TimeNode::AnimRot(b) => b.c_bhvr.as_deref(),
            TimeNode::AnimScale(b) => b.c_bhvr.as_deref(),
            TimeNode::Cmd(b) => b.c_bhvr.as_deref(),
            TimeNode::Set(b) => b.c_bhvr.as_deref(),
            _ => None,
        }
    }

    pub fn behavior_mut(&mut self) -> Option<&mut CommonBehavior> {
        match self {
            TimeNode::Anim(b) => b.c_bhvr.as_deref_mut(),
            TimeNode::AnimClr(b) => b.c_bhvr.as_deref_mut(),
            TimeNode::AnimEffect(b) => b.c_bhvr.as_deref_mut(),
            TimeNode::AnimMotion(b) => b.c_bhvr.as_deref_mut(),
            TimeNode::AnimRot(b) => b.c_bhvr.as_deref_mut(),
            TimeNode::AnimScale(b) => b.c_bhvr.as_deref_mut(),
            TimeNode::Cmd(b) => b.c_bhvr.as_deref_mut(),
            TimeNode::Set(b) => b.c_bhvr.as_deref_mut(),
            _ => None,
        }
    }

    /// The nodes inside it.
    pub fn children(&self) -> &[TimeNode] {
        self.c_tn()
            .and_then(|c| c.child_tn_lst.as_deref())
            .map_or(&[], |l| l.nodes.as_slice())
    }

    pub fn children_mut(&mut self) -> Option<&mut Vec<TimeNode>> {
        self.c_tn_mut()?
            .child_tn_lst
            .as_deref_mut()
            .map(|l| &mut l.nodes)
    }
}

impl CommonTimeNode {
    /// Its first start condition's delay, in milliseconds: `None` when indefinite or absent.
    pub fn delay(&self) -> Option<i64> {
        self.st_cond_lst
            .as_deref()?
            .conds
            .first()?
            .delay
            .as_deref()?
            .parse()
            .ok()
    }

    /// Its duration in milliseconds, when it is a number.
    pub fn duration(&self) -> Option<i64> {
        self.dur.as_deref()?.parse().ok()
    }
}

impl Timing {
    /// The root's children: the main sequence and the triggers' sequences.
    pub fn sequences(&self) -> impl Iterator<Item = &Sequence> {
        self.tn_lst
            .iter()
            .flat_map(|l| l.nodes.iter())
            .flat_map(TimeNode::children)
            .filter_map(|n| match n {
                TimeNode::Seq(s) => Some(s),
                _ => None,
            })
    }
}

/// Walks a time node tree, depth first.
pub fn walk_nodes<'a>(nodes: &'a [TimeNode], f: &mut dyn FnMut(&'a TimeNode)) {
    for n in nodes {
        f(n);
        walk_nodes(n.children(), f);
        if let Some(sub) = n.c_tn().and_then(|c| c.sub_tn_lst.as_deref()) {
            walk_nodes(&sub.nodes, f);
        }
    }
}

/// Walks a time node tree, depth first, mutably.
pub fn walk_nodes_mut(nodes: &mut [TimeNode], f: &mut dyn FnMut(&mut TimeNode)) {
    for n in nodes {
        f(n);
        if let Some(children) = n.children_mut() {
            walk_nodes_mut(children, f);
        }
        if let Some(sub) = n.c_tn_mut().and_then(|c| c.sub_tn_lst.as_deref_mut()) {
            walk_nodes_mut(&mut sub.nodes, f);
        }
    }
}
