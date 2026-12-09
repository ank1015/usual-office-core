//! `PresentationML`'s elements (ECMA-376 Part 1, §19), as the deck holds them: slides, layouts,
//! masters, notes, the objects on them, and the presentation's own parts. Each keeps what it does
//! not model, as `DrawingML`'s do (`usual_drawingml::xml`).

use serde::{Deserialize, Serialize};
use usual_drawingml::color::ColorHolder;
use usual_drawingml::props::{
    BlipFill, Connection, Effects, Fill, GroupProps, Locks, NonVisual, Point, ShapeProps,
    ShapeStyle, Size, StyleRef, Transform,
};
use usual_drawingml::table::Table;
use usual_drawingml::text::{ListStyle, TextBody};
use usual_drawingml::xml::{Child, Cx, Empty, Kept, Node, Out, Raw, Text, XmlChoice, XmlElement};
use usual_drawingml::{xml_choice, xml_element};

xml_element! {
    /// `p:ph`: the place on the layout or master an object names.
    pub struct Placeholder {
        attrs {
            kind: String = "type", orient: String = "orient", sz: String = "sz", idx: u32 = "idx",
            has_custom_prompt: bool = "hasCustomPrompt",
        }
        children {}
    }
}

impl Placeholder {
    /// Its type, `obj` when it gives none.
    pub fn kind(&self) -> &str {
        self.kind.as_deref().unwrap_or("obj")
    }
}

xml_element! {
    /// `p:nvPr`: the placeholder, and what PowerPoint adds (media, custom data, extensions; kept).
    pub struct AppProps {
        attrs { is_photo: bool = "isPhoto", user_drawn: bool = "userDrawn" }
        children { ph: Option<Box<Placeholder>> = one "p:ph" }
    }
}

xml_element! {
    /// `p:cNvSpPr`.
    pub struct ShapeDrawingProps {
        attrs { tx_box: bool = "txBox" }
        children { locks: Option<Box<Locks>> = one "a:spLocks" }
    }
}

xml_element! {
    /// `p:nvSpPr`.
    pub struct NvShape {
        attrs {}
        children {
            c_nv_pr: Option<Box<NonVisual>> = one "p:cNvPr",
            c_nv_sp_pr: Option<Box<ShapeDrawingProps>> = one "p:cNvSpPr",
            nv_pr: Option<Box<AppProps>> = one "p:nvPr",
        }
    }
}

xml_element! {
    /// `p:sp`: a shape, text box or placeholder. `id` is the deck's.
    pub struct Sp {
        plain { id: String }
        attrs { use_bg_fill: bool = "useBgFill" }
        children {
            nv: Option<Box<NvShape>> = one "p:nvSpPr",
            sp_pr: Option<Box<ShapeProps>> = one "p:spPr",
            style: Option<Box<ShapeStyle>> = one "p:style",
            tx_body: Option<Box<TextBody>> = one "p:txBody",
        }
    }
}

xml_element! {
    /// `p:cNvPicPr`.
    pub struct PictureDrawingProps {
        attrs { prefer_relative_resize: bool = "preferRelativeResize" }
        children { locks: Option<Box<Locks>> = one "a:picLocks" }
    }
}

xml_element! {
    /// `p:nvPicPr`.
    pub struct NvPicture {
        attrs {}
        children {
            c_nv_pr: Option<Box<NonVisual>> = one "p:cNvPr",
            c_nv_pic_pr: Option<Box<PictureDrawingProps>> = one "p:cNvPicPr",
            nv_pr: Option<Box<AppProps>> = one "p:nvPr",
        }
    }
}

xml_element! {
    /// `p:pic`: a picture, or a video or audio clip with its poster.
    pub struct Pic {
        plain { id: String }
        attrs {}
        children {
            nv: Option<Box<NvPicture>> = one "p:nvPicPr",
            blip_fill: Option<Box<BlipFill>> = one "p:blipFill",
            sp_pr: Option<Box<ShapeProps>> = one "p:spPr",
            style: Option<Box<ShapeStyle>> = one "p:style",
        }
    }
}

xml_element! {
    /// `p:cNvGrpSpPr`.
    pub struct GroupDrawingProps {
        attrs {}
        children { locks: Option<Box<Locks>> = one "a:grpSpLocks" }
    }
}

xml_element! {
    /// `p:nvGrpSpPr`.
    pub struct NvGroup {
        attrs {}
        children {
            c_nv_pr: Option<Box<NonVisual>> = one "p:cNvPr",
            c_nv_grp_sp_pr: Option<Box<GroupDrawingProps>> = one "p:cNvGrpSpPr",
            nv_pr: Option<Box<AppProps>> = one "p:nvPr",
        }
    }
}

xml_element! {
    /// `p:grpSp`, and `p:spTree`, the group of everything on a slide.
    pub struct GrpSp {
        plain { id: String }
        attrs {}
        children {
            nv: Option<Box<NvGroup>> = one "p:nvGrpSpPr",
            grp_sp_pr: Option<Box<GroupProps>> = one "p:grpSpPr",
            shapes: Vec<ShapeChoice> = choices,
        }
    }
}

xml_element! {
    /// `p:cNvCxnSpPr`.
    pub struct ConnectorDrawingProps {
        attrs {}
        children {
            locks: Option<Box<Locks>> = one "a:cxnSpLocks",
            st_cxn: Option<Box<Connection>> = one "a:stCxn",
            end_cxn: Option<Box<Connection>> = one "a:endCxn",
        }
    }
}

xml_element! {
    /// `p:nvCxnSpPr`.
    pub struct NvConnector {
        attrs {}
        children {
            c_nv_pr: Option<Box<NonVisual>> = one "p:cNvPr",
            c_nv_cxn_sp_pr: Option<Box<ConnectorDrawingProps>> = one "p:cNvCxnSpPr",
            nv_pr: Option<Box<AppProps>> = one "p:nvPr",
        }
    }
}

xml_element! {
    /// `p:cxnSp`: a connector.
    pub struct CxnSp {
        plain { id: String }
        attrs {}
        children {
            nv: Option<Box<NvConnector>> = one "p:nvCxnSpPr",
            sp_pr: Option<Box<ShapeProps>> = one "p:spPr",
            style: Option<Box<ShapeStyle>> = one "p:style",
        }
    }
}

xml_element! {
    /// `p:cNvGraphicFramePr`.
    pub struct FrameDrawingProps {
        attrs {}
        children { locks: Option<Box<Locks>> = one "a:graphicFrameLocks" }
    }
}

xml_element! {
    /// `p:nvGraphicFramePr`.
    pub struct NvFrame {
        attrs {}
        children {
            c_nv_pr: Option<Box<NonVisual>> = one "p:cNvPr",
            c_nv_graphic_frame_pr: Option<Box<FrameDrawingProps>> = one "p:cNvGraphicFramePr",
            nv_pr: Option<Box<AppProps>> = one "p:nvPr",
        }
    }
}

xml_element! {
    /// `a:graphicData`: a table is modelled; a chart, SmartArt, OLE object or 3D model is kept.
    pub struct GraphicData {
        attrs { uri: String = "uri" }
        children { table: Option<Box<Table>> = one "a:tbl" }
    }
}

xml_element! {
    /// `a:graphic`.
    pub struct Graphic {
        attrs {}
        children { data: Option<Box<GraphicData>> = one "a:graphicData" }
    }
}

xml_element! {
    /// `p:graphicFrame`: a table, chart, SmartArt, OLE object or 3D model.
    pub struct GraphicFrame {
        plain { id: String }
        attrs { bw_mode: String = "bwMode" }
        children {
            nv: Option<Box<NvFrame>> = one "p:nvGraphicFramePr",
            xfrm: Option<Box<Transform>> = one "p:xfrm",
            graphic: Option<Box<Graphic>> = one "a:graphic",
        }
    }
}

/// What a graphic frame's `uri` says it holds.
pub const TABLE_URI: &str = "http://schemas.openxmlformats.org/drawingml/2006/table";
pub const CHART_URI: &str = "http://schemas.openxmlformats.org/drawingml/2006/chart";
pub const DIAGRAM_URI: &str = "http://schemas.openxmlformats.org/drawingml/2006/diagram";
pub const OLE_URI: &str = "http://schemas.openxmlformats.org/presentationml/2006/ole";

xml_element! {
    /// `p14:nvContentPartPr`.
    pub struct NvContentPart {
        attrs {}
        children { c_nv_pr: Option<Box<NonVisual>> = one "p14:cNvPr" }
    }
}

xml_element! {
    /// `p:contentPart`: ink, its strokes in a part of their own (`r:id`).
    pub struct ContentPart {
        plain { id: String }
        attrs { bw_mode: String = "p14:bwMode", rel: String = "r:id" }
        children {
            nv: Option<Box<NvContentPart>> = one "p14:nvContentPartPr",
            xfrm: Option<Box<Transform>> = one "p14:xfrm",
        }
    }
}

/// One branch of `mc:AlternateContent`: an `mc:Choice` with what it `Requires`, or the
/// `mc:Fallback`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Branch<T> {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub requires: Option<String>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub items: Vec<T>,
    #[serde(skip_serializing_if = "Kept::is_empty")]
    pub kept: Kept,
}

/// `mc:AlternateContent`: what newer readers take, and what older ones take instead. The
/// engine reads the first choice it knows and writes every branch back. `id` is the deck's, when
/// it stands for an object.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Alternate<T> {
    #[serde(skip_serializing_if = "String::is_empty")]
    pub id: String,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub choices: Vec<Branch<T>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub fallback: Option<Branch<T>>,
    #[serde(skip_serializing_if = "Kept::is_empty")]
    pub kept: Kept,
}

impl<T> Default for Branch<T> {
    fn default() -> Self {
        Self {
            requires: None,
            items: Vec::new(),
            kept: Kept::default(),
        }
    }
}

impl<T> Default for Alternate<T> {
    fn default() -> Self {
        Self {
            id: String::new(),
            choices: Vec::new(),
            fallback: None,
            kept: Kept::default(),
        }
    }
}

fn read_branch<T: XmlChoice>(node: &Node, cx: &Cx<'_>) -> Branch<T> {
    let mut b = Branch {
        requires: None,
        items: Vec::new(),
        kept: Kept::default(),
    };
    for a in &node.attrs {
        if !a.is_declaration() && a.prefix.is_empty() && a.local == "Requires" {
            b.requires = Some(a.value.clone());
        } else {
            b.kept.attr(a);
        }
    }
    for child in &node.children {
        match child {
            Child::Text(t) => b.kept.text(b.items.len() as u16, t),
            Child::Element(n) if T::accepts(n) => b.items.push(T::read(n, cx)),
            Child::Element(n) => match T::other(n, cx) {
                Some(v) => b.items.push(v),
                None => b.kept.child(b.items.len() as u16, n, cx),
            },
        }
    }
    b
}

fn write_branch<T: XmlChoice>(b: &Branch<T>, out: &mut Out, qname: &str) {
    let mut attrs: Vec<(&str, std::borrow::Cow<'_, str>)> = Vec::new();
    if let Some(r) = &b.requires {
        attrs.push(("Requires", r.as_str().into()));
    }
    usual_drawingml::xml::write_start(out, qname, &attrs, &b.kept);
    for (i, item) in b.items.iter().enumerate() {
        b.kept.write_slot(i as u16, out);
        item.write(out);
    }
    b.kept.write_slot(b.items.len() as u16, out);
    out.end(qname);
}

impl<T: XmlChoice> XmlElement for Alternate<T> {
    fn read(node: &Node, cx: &Cx<'_>) -> Self {
        let mut v = Self {
            id: String::new(),
            choices: Vec::new(),
            fallback: None,
            kept: Kept::default(),
        };
        for a in &node.attrs {
            v.kept.attr(a);
        }
        for child in &node.children {
            match child {
                Child::Text(t) => v.kept.text(v.choices.len() as u16, t),
                Child::Element(n) if n.is("mc:Choice") => v.choices.push(read_branch(n, cx)),
                Child::Element(n) if n.is("mc:Fallback") && v.fallback.is_none() => {
                    v.fallback = Some(read_branch(n, cx));
                }
                Child::Element(n) => {
                    let slot = v.choices.len() as u16 + u16::from(v.fallback.is_some());
                    v.kept.child(slot, n, cx);
                }
            }
        }
        v
    }

    fn write(&self, out: &mut Out, qname: &str) {
        usual_drawingml::xml::write_start(out, qname, &[], &self.kept);
        for (i, c) in self.choices.iter().enumerate() {
            self.kept.write_slot(i as u16, out);
            write_branch(c, out, "mc:Choice");
        }
        let n = self.choices.len() as u16;
        self.kept.write_slot(n, out);
        if let Some(f) = &self.fallback {
            write_branch(f, out, "mc:Fallback");
            self.kept.write_slot(n + 1, out);
        }
        out.end(qname);
    }
}

impl<T> Alternate<T> {
    /// What the engine reads: the first choice's items.
    pub fn chosen(&self) -> &[T] {
        self.choices
            .first()
            .or(self.fallback.as_ref())
            .map_or(&[], |b| b.items.as_slice())
    }

    /// Every branch's items: choices, then the fallback.
    pub fn branches_mut(&mut self) -> impl Iterator<Item = &mut Vec<T>> {
        self.choices
            .iter_mut()
            .chain(self.fallback.iter_mut())
            .map(|b| &mut b.items)
    }

    pub fn branches(&self) -> impl Iterator<Item = &Vec<T>> {
        self.choices
            .iter()
            .chain(self.fallback.iter())
            .map(|b| &b.items)
    }
}

xml_choice! {
    /// An object in a shape tree. Anything else there is kept in its place (`Other`).
    #[allow(clippy::large_enum_variant)]
    pub enum ShapeChoice {
        Shape(Sp) = "p:sp",
        Group(GrpSp) = "p:grpSp",
        Frame(GraphicFrame) = "p:graphicFrame",
        Connector(CxnSp) = "p:cxnSp",
        Picture(Pic) = "p:pic",
        ContentPart(ContentPart) = "p:contentPart",
        Alternate(Alternate<ShapeChoice>) = "mc:AlternateContent",
    }
    other Other
}

xml_element! {
    /// `p:bgPr`.
    pub struct BackgroundProps {
        attrs { shade_to_title: bool = "shadeToTitle" }
        children {
            fill: Option<Box<Fill>> = choice,
            effects: Option<Box<Effects>> = choice,
        }
    }
}

xml_element! {
    /// `p:bg`: a background of its own, or one of the theme's background styles.
    pub struct Background {
        attrs { bw_mode: String = "bwMode" }
        children {
            bg_pr: Option<Box<BackgroundProps>> = one "p:bgPr",
            bg_ref: Option<Box<StyleRef>> = one "p:bgRef",
        }
    }
}

xml_element! {
    /// `p:cSld`.
    pub struct CommonSlideData {
        attrs { name: String = "name" }
        children {
            bg: Option<Box<Background>> = one "p:bg",
            sp_tree: Option<Box<GrpSp>> = one "p:spTree",
        }
    }
}

xml_element! {
    /// `p:clrMap`, `a:overrideClrMapping`: which theme colour each mapped name takes.
    pub struct ColorMap {
        attrs {
            bg1: String = "bg1", tx1: String = "tx1", bg2: String = "bg2", tx2: String = "tx2",
            accent1: String = "accent1", accent2: String = "accent2", accent3: String = "accent3",
            accent4: String = "accent4", accent5: String = "accent5", accent6: String = "accent6",
            hlink: String = "hlink", fol_hlink: String = "folHlink",
        }
        children {}
    }
}

impl ColorMap {
    /// The theme colour a name maps to: `tx1` to `dk1` by default, and so on.
    pub fn map<'a>(&'a self, name: &'a str) -> &'a str {
        let set = match name {
            "bg1" => &self.bg1,
            "tx1" => &self.tx1,
            "bg2" => &self.bg2,
            "tx2" => &self.tx2,
            "accent1" => &self.accent1,
            "accent2" => &self.accent2,
            "accent3" => &self.accent3,
            "accent4" => &self.accent4,
            "accent5" => &self.accent5,
            "accent6" => &self.accent6,
            "hlink" => &self.hlink,
            "folHlink" => &self.fol_hlink,
            _ => return name,
        };
        set.as_deref().unwrap_or(match name {
            "bg1" => "lt1",
            "tx1" => "dk1",
            "bg2" => "lt2",
            "tx2" => "dk2",
            other => other,
        })
    }
}

xml_element! {
    /// `p:clrMapOvr`: the master's map, or an override.
    pub struct ColorMapOverride {
        attrs {}
        children {
            master: Option<Box<Empty>> = one "a:masterClrMapping",
            over: Option<Box<ColorMap>> = one "a:overrideClrMapping",
        }
    }
}

xml_element! {
    /// `p:hf`: which of the header and footer placeholders show.
    pub struct HeaderFooter {
        attrs { sld_num: bool = "sldNum", hdr: bool = "hdr", ftr: bool = "ftr", dt: bool = "dt" }
        children {}
    }
}

xml_element! {
    /// `p:txStyles`: the master's title, body and other text styles.
    pub struct TextStyles {
        attrs {}
        children {
            title: Option<Box<ListStyle>> = one "p:titleStyle",
            body: Option<Box<ListStyle>> = one "p:bodyStyle",
            other: Option<Box<ListStyle>> = one "p:otherStyle",
        }
    }
}

/// A transition's effect element (`p:fade`, `p:push`, `p14:vortex`, `p15:prstTrans`, …): its
/// name with the prefix Office gives its namespace, and its options as written.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct TransitionEffect {
    /// `fade`, `push`, `p14:vortex`, …: `PresentationML`'s own without a prefix.
    pub effect: String,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub options: Vec<(String, String)>,
    #[serde(skip_serializing_if = "Kept::is_empty")]
    pub kept: Kept,
}

const PML: &str = "http://schemas.openxmlformats.org/presentationml/2006/main";

fn standard_prefix(ns: &str) -> Option<&'static str> {
    ["p14", "p15", "p159", "p16", "p188", "a14", "a"]
        .into_iter()
        .find(|p| usual_ooxml::tree::standard_namespace(p) == Some(ns))
}

impl XmlChoice for TransitionEffect {
    fn accepts(node: &Node) -> bool {
        !(node.is("p:sndAc") || node.local == "extLst")
            && (node.ns == PML || standard_prefix(&node.ns).is_some())
    }

    fn read(node: &Node, cx: &Cx<'_>) -> Self {
        let effect = if node.ns == PML {
            node.local.clone()
        } else {
            format!(
                "{}:{}",
                standard_prefix(&node.ns).unwrap_or("p"),
                node.local
            )
        };
        let mut v = Self {
            effect,
            options: Vec::new(),
            kept: Kept::default(),
        };
        for a in &node.attrs {
            if a.is_declaration() {
                v.kept.attr(a);
            } else {
                v.options.push((a.qname(), a.value.clone()));
            }
        }
        for n in node.elements() {
            v.kept.child(0, n, cx);
        }
        v
    }

    fn write(&self, out: &mut Out) {
        let qname = if self.effect.contains(':') {
            self.effect.clone()
        } else {
            format!("p:{}", self.effect)
        };
        let attrs: Vec<(&str, std::borrow::Cow<'_, str>)> = self
            .options
            .iter()
            .map(|(k, v)| (k.as_str(), v.as_str().into()))
            .collect();
        usual_drawingml::xml::write_start(out, &qname, &attrs, &self.kept);
        self.kept.write_slot(0, out);
        out.end(&qname);
    }
}

xml_element! {
    /// `p:transition`: speed or duration (ms, `p14:dur`), advance on click and after a time
    /// (ms), the effect, and its sound (kept).
    pub struct Transition {
        attrs {
            spd: String = "spd", dur: i64 = "p14:dur", adv_click: bool = "advClick", adv_tm: i64 = "advTm",
        }
        children { effect: Option<Box<TransitionEffect>> = choice }
    }
}

xml_choice! {
    pub enum TransitionItem {
        Transition(Transition) = "p:transition",
    }
}

xml_choice! {
    /// A slide's transition: on its own, or in `mc:AlternateContent` with the fallback older
    /// PowerPoint reads.
    pub enum TransitionSlot {
        Plain(Transition) = "p:transition",
        Alternate(Alternate<TransitionItem>) = "mc:AlternateContent",
    }
}

impl TransitionSlot {
    /// The transition the engine reads: the first choice's, or the plain one.
    pub fn transition(&self) -> Option<&Transition> {
        match self {
            Self::Plain(t) => Some(t),
            Self::Alternate(a) => a
                .chosen()
                .iter()
                .map(|TransitionItem::Transition(t)| t)
                .next(),
        }
    }
}

xml_element! {
    /// `p:sld`.
    pub struct SlideXml {
        attrs { show: bool = "show", show_master_sp: bool = "showMasterSp", show_master_ph_anim: bool = "showMasterPhAnim" }
        children {
            c_sld: Option<Box<CommonSlideData>> = one "p:cSld",
            clr_map_ovr: Option<Box<ColorMapOverride>> = one "p:clrMapOvr",
            transition: Option<Box<TransitionSlot>> = choice,
            timing: Option<Box<crate::timing::Timing>> = one "p:timing",
        }
    }
}

xml_element! {
    /// `p:sldLayout`.
    pub struct LayoutXml {
        attrs {
            matching_name: String = "matchingName", kind: String = "type", preserve: bool = "preserve",
            user_drawn: bool = "userDrawn", show_master_sp: bool = "showMasterSp",
            show_master_ph_anim: bool = "showMasterPhAnim",
        }
        children {
            c_sld: Option<Box<CommonSlideData>> = one "p:cSld",
            clr_map_ovr: Option<Box<ColorMapOverride>> = one "p:clrMapOvr",
            transition: Option<Box<TransitionSlot>> = choice,
            timing: Option<Box<crate::timing::Timing>> = one "p:timing",
            hf: Option<Box<HeaderFooter>> = one "p:hf",
        }
    }
}

xml_element! {
    /// An entry of an id list: `p:sldId`, `p:sldMasterId`, `p:sldLayoutId`, `p:notesMasterId`.
    /// `name` is its element's own name.
    pub struct IdEntry {
        plain { name: String }
        attrs { id: u32 = "id", rel: String = "r:id" }
        children {}
    }
}

xml_element! {
    /// `p:sldIdLst`, `p:sldMasterIdLst`, `p:sldLayoutIdLst`, … The deck holds the order of
    /// what they list; the entries are written again from it.
    pub struct IdList {
        attrs {}
        children { entries: Vec<IdEntry> = choices }
    }
}

impl XmlChoice for IdEntry {
    fn accepts(node: &Node) -> bool {
        node.ns == PML && node.local.ends_with("Id")
    }
    fn read(node: &Node, cx: &Cx<'_>) -> Self {
        let mut v = <Self as XmlElement>::read(node, cx);
        v.name.clone_from(&node.local);
        v
    }
    fn write(&self, out: &mut Out) {
        XmlElement::write(self, out, &format!("p:{}", self.name));
    }
}

xml_element! {
    /// `p:sldMaster`.
    pub struct MasterXml {
        attrs { preserve: bool = "preserve" }
        children {
            c_sld: Option<Box<CommonSlideData>> = one "p:cSld",
            clr_map: Option<Box<ColorMap>> = one "p:clrMap",
            sld_layout_id_lst: Option<Box<IdList>> = one "p:sldLayoutIdLst",
            transition: Option<Box<TransitionSlot>> = choice,
            timing: Option<Box<crate::timing::Timing>> = one "p:timing",
            hf: Option<Box<HeaderFooter>> = one "p:hf",
            tx_styles: Option<Box<TextStyles>> = one "p:txStyles",
        }
    }
}

xml_element! {
    /// `p:notes`.
    pub struct NotesXml {
        attrs { show_master_sp: bool = "showMasterSp", show_master_ph_anim: bool = "showMasterPhAnim" }
        children {
            c_sld: Option<Box<CommonSlideData>> = one "p:cSld",
            clr_map_ovr: Option<Box<ColorMapOverride>> = one "p:clrMapOvr",
        }
    }
}

xml_element! {
    /// `p:notesMaster` and `p:handoutMaster` (which has no notes style).
    pub struct NotesMasterXml {
        attrs {}
        children {
            c_sld: Option<Box<CommonSlideData>> = one "p:cSld",
            clr_map: Option<Box<ColorMap>> = one "p:clrMap",
            hf: Option<Box<HeaderFooter>> = one "p:hf",
            notes_style: Option<Box<ListStyle>> = one "p:notesStyle",
        }
    }
}

xml_element! {
    /// `p:sldSz`.
    pub struct SlideSizeXml {
        attrs { cx: i64 = "cx", cy: i64 = "cy", kind: String = "type" }
        children {}
    }
}

xml_element! {
    /// `p:presentation`, without what the deck holds itself: its id lists' entries, its custom
    /// shows and the sections in its extensions.
    pub struct PresentationXml {
        attrs {
            server_zoom: String = "serverZoom", first_slide_num: i32 = "firstSlideNum",
            show_special_pls_on_title_sld: bool = "showSpecialPlsOnTitleSld", rtl: bool = "rtl",
            remove_personal_info_on_save: bool = "removePersonalInfoOnSave",
            compat_mode: bool = "compatMode", strict_first_and_last_chars: bool = "strictFirstAndLastChars",
            embed_true_type_fonts: bool = "embedTrueTypeFonts", save_subset_fonts: bool = "saveSubsetFonts",
            auto_compress_pictures: bool = "autoCompressPictures", bookmark_id_seed: u32 = "bookmarkIdSeed",
            conformance: String = "conformance",
        }
        children {
            sld_master_id_lst: Option<Box<IdList>> = one "p:sldMasterIdLst",
            notes_master_id_lst: Option<Box<IdList>> = one "p:notesMasterIdLst",
            handout_master_id_lst: Option<Box<IdList>> = one "p:handoutMasterIdLst",
            sld_id_lst: Option<Box<IdList>> = one "p:sldIdLst",
            sld_sz: Option<Box<SlideSizeXml>> = one "p:sldSz",
            notes_sz: Option<Box<Size>> = one "p:notesSz",
            smart_tags: Option<Box<Raw>> = one "p:smartTags",
            embedded_font_lst: Option<Box<Raw>> = one "p:embeddedFontLst",
            cust_show_lst: Option<Box<CustomShowList>> = one "p:custShowLst",
            photo_album: Option<Box<Raw>> = one "p:photoAlbum",
            cust_data_lst: Option<Box<Raw>> = one "p:custDataLst",
            kinsoku: Option<Box<Raw>> = one "p:kinsoku",
            default_text_style: Option<Box<ListStyle>> = one "p:defaultTextStyle",
            modify_verifier: Option<Box<Raw>> = one "p:modifyVerifier",
            ext_lst: Option<Box<Raw>> = one "p:extLst",
        }
    }
}

xml_element! {
    /// `p:sld` in a custom show: a slide by its relationship from the presentation.
    pub struct SlideRef {
        attrs { rel: String = "r:id" }
        children {}
    }
}

xml_element! {
    pub struct SlideRefList {
        attrs {}
        children { slides: Vec<SlideRef> = many "p:sld" }
    }
}

xml_element! {
    /// `p:custShow`.
    pub struct CustomShowXml {
        attrs { name: String = "name", id: u32 = "id" }
        children { sld_lst: Option<Box<SlideRefList>> = one "p:sldLst" }
    }
}

xml_element! {
    /// `p:custShowLst`. The deck holds the shows; the list is written again from them.
    pub struct CustomShowList {
        attrs {}
        children { shows: Vec<CustomShowXml> = many "p:custShow" }
    }
}

xml_element! {
    /// An element of one `id` attribute, such as `p:custShow` in show settings.
    pub struct IdAttr {
        attrs { id: u32 = "id" }
        children {}
    }
}

xml_element! {
    /// `p:sldRg`: a range of slides, numbered from 1.
    pub struct SlideRange {
        attrs { st: u32 = "st", end: u32 = "end" }
        children {}
    }
}

xml_element! {
    /// `p:showPr`: how the show runs (SLIDES-SHOW-001).
    pub struct ShowProps {
        attrs {
            looped: bool = "loop", show_narration: bool = "showNarration",
            show_animation: bool = "showAnimation", use_timings: bool = "useTimings",
        }
        children {
            present: Option<Box<Empty>> = one "p:present",
            browse: Option<Box<Raw>> = one "p:browse",
            kiosk: Option<Box<Raw>> = one "p:kiosk",
            sld_all: Option<Box<Empty>> = one "p:sldAll",
            sld_rg: Option<Box<SlideRange>> = one "p:sldRg",
            cust_show: Option<Box<IdAttr>> = one "p:custShow",
            pen_clr: Option<Box<ColorHolder>> = one "p:penClr",
        }
    }
}

xml_element! {
    /// `p:presentationPr`, the `presProps.xml` part: show settings; the rest is kept.
    pub struct PresentationPropsXml {
        attrs {}
        children {
            html_pub_pr: Option<Box<Raw>> = one "p:htmlPubPr",
            web_pr: Option<Box<Raw>> = one "p:webPr",
            prn_pr: Option<Box<Raw>> = one "p:prnPr",
            show_pr: Option<Box<ShowProps>> = one "p:showPr",
        }
    }
}

xml_element! {
    /// `p:cm`: a legacy comment.
    pub struct CommentXml {
        plain { id: String }
        attrs { author_id: u32 = "authorId", dt: String = "dt", idx: u32 = "idx" }
        children {
            pos: Option<Box<Point>> = one "p:pos",
            text: Option<Box<Text>> = one "p:text",
        }
    }
}

xml_element! {
    /// `p:cmLst`, a slide's legacy comments part.
    pub struct CommentListXml {
        attrs {}
        children { comments: Vec<CommentXml> = many "p:cm" }
    }
}

xml_element! {
    /// `p:cmAuthor`.
    pub struct CommentAuthorXml {
        attrs {
            id: u32 = "id", name: String = "name", initials: String = "initials",
            last_idx: u32 = "lastIdx", clr_idx: u32 = "clrIdx",
        }
        children {}
    }
}

xml_element! {
    /// `p:cmAuthorLst`, the `commentAuthors.xml` part.
    pub struct CommentAuthorListXml {
        attrs {}
        children { authors: Vec<CommentAuthorXml> = many "p:cmAuthor" }
    }
}

xml_element! {
    /// `p188:reply`: a reply in a modern comment's thread. `id` is the deck's
    /// (`<comment>-r<n>`); `guid` is `PowerPoint`'s.
    pub struct ModernReplyXml {
        plain { id: String }
        attrs { guid: String = "id", author_id: String = "authorId", status: String = "status", created: String = "created" }
        children { tx_body: Option<Box<TextBody>> = one "p188:txBody" }
    }
}

xml_element! {
    /// `p188:replyLst`.
    pub struct ModernReplyListXml {
        attrs {}
        children { replies: Vec<ModernReplyXml> = many "p188:reply" }
    }
}

xml_element! {
    /// `p188:cm`: a modern comment thread (SLIDES-AGENT-012). Its anchor (a slide or an object
    /// moniker) is kept as written.
    pub struct ModernCommentXml {
        plain { id: String }
        attrs {
            guid: String = "id", author_id: String = "authorId", status: String = "status",
            created: String = "created", complete: i64 = "complete", title: String = "title",
        }
        children {
            pos: Option<Box<Point>> = one "p188:pos",
            reply_lst: Option<Box<ModernReplyListXml>> = one "p188:replyLst",
            tx_body: Option<Box<TextBody>> = one "p188:txBody",
        }
    }
}

xml_element! {
    /// `p188:cmLst`, a slide's modern comments part.
    pub struct ModernCommentListXml {
        attrs {}
        children { comments: Vec<ModernCommentXml> = many "p188:cm" }
    }
}

xml_element! {
    /// `p188:author`.
    pub struct ModernAuthorXml {
        attrs {
            id: String = "id", name: String = "name", initials: String = "initials",
            user_id: String = "userId", provider_id: String = "providerId",
        }
        children {}
    }
}

xml_element! {
    /// `p188:authorLst`, the `authors.xml` part.
    pub struct ModernAuthorListXml {
        attrs {}
        children { authors: Vec<ModernAuthorXml> = many "p188:author" }
    }
}

xml_element! {
    /// `cp:coreProperties`, `docProps/core.xml` (SLIDES-MODEL-017).
    pub struct CorePropsXml {
        attrs {}
        children {
            title: Option<Box<Text>> = one "dc:title",
            subject: Option<Box<Text>> = one "dc:subject",
            creator: Option<Box<Text>> = one "dc:creator",
            keywords: Option<Box<Text>> = one "cp:keywords",
            description: Option<Box<Text>> = one "dc:description",
            last_modified_by: Option<Box<Text>> = one "cp:lastModifiedBy",
            revision: Option<Box<Text>> = one "cp:revision",
            last_printed: Option<Box<Text>> = one "cp:lastPrinted",
            created: Option<Box<Text>> = one "dcterms:created",
            modified: Option<Box<Text>> = one "dcterms:modified",
            category: Option<Box<Text>> = one "cp:category",
            content_status: Option<Box<Text>> = one "cp:contentStatus",
            language: Option<Box<Text>> = one "dc:language",
            identifier: Option<Box<Text>> = one "dc:identifier",
            version: Option<Box<Text>> = one "cp:version",
        }
    }
}

impl ShapeChoice {
    /// The deck's id of the object.
    pub fn id(&self) -> &str {
        match self {
            Self::Shape(s) => &s.id,
            Self::Group(s) => &s.id,
            Self::Frame(s) => &s.id,
            Self::Connector(s) => &s.id,
            Self::Picture(s) => &s.id,
            Self::ContentPart(s) => &s.id,
            Self::Alternate(s) => &s.id,
            Self::Other(_) => "",
        }
    }

    /// Gives it another deck id.
    pub fn set_id(&mut self, id: String) {
        match self {
            Self::Shape(s) => s.id = id,
            Self::Group(s) => s.id = id,
            Self::Frame(s) => s.id = id,
            Self::Connector(s) => s.id = id,
            Self::Picture(s) => s.id = id,
            Self::ContentPart(s) => s.id = id,
            Self::Alternate(s) => s.id = id,
            Self::Other(_) => {}
        }
    }

    /// Its `DrawingML` non-visual properties: id, name, alt text.
    pub fn non_visual(&self) -> Option<&NonVisual> {
        match self {
            Self::Shape(s) => s.nv.as_deref()?.c_nv_pr.as_deref(),
            Self::Group(s) => s.nv.as_deref()?.c_nv_pr.as_deref(),
            Self::Frame(s) => s.nv.as_deref()?.c_nv_pr.as_deref(),
            Self::Connector(s) => s.nv.as_deref()?.c_nv_pr.as_deref(),
            Self::Picture(s) => s.nv.as_deref()?.c_nv_pr.as_deref(),
            Self::ContentPart(s) => s.nv.as_deref()?.c_nv_pr.as_deref(),
            Self::Alternate(a) => a.chosen().iter().find_map(ShapeChoice::non_visual),
            Self::Other(_) => None,
        }
    }

    /// Its placeholder, when it is one.
    pub fn placeholder(&self) -> Option<&Placeholder> {
        let nv = match self {
            Self::Shape(s) => s.nv.as_deref()?.nv_pr.as_deref(),
            Self::Frame(s) => s.nv.as_deref()?.nv_pr.as_deref(),
            Self::Picture(s) => s.nv.as_deref()?.nv_pr.as_deref(),
            Self::Group(s) => s.nv.as_deref()?.nv_pr.as_deref(),
            Self::Connector(s) => s.nv.as_deref()?.nv_pr.as_deref(),
            Self::Alternate(a) => return a.chosen().iter().find_map(ShapeChoice::placeholder),
            Self::ContentPart(_) | Self::Other(_) => None,
        }?;
        nv.ph.as_deref()
    }

    /// Its own transform.
    pub fn transform(&self) -> Option<&Transform> {
        match self {
            Self::Shape(s) => s.sp_pr.as_deref()?.xfrm.as_deref(),
            Self::Group(s) => s.grp_sp_pr.as_deref()?.xfrm.as_deref(),
            Self::Frame(s) => s.xfrm.as_deref(),
            Self::Connector(s) => s.sp_pr.as_deref()?.xfrm.as_deref(),
            Self::Picture(s) => s.sp_pr.as_deref()?.xfrm.as_deref(),
            Self::ContentPart(s) => s.xfrm.as_deref(),
            Self::Alternate(a) => a.chosen().iter().find_map(ShapeChoice::transform),
            Self::Other(_) => None,
        }
    }

    /// Its own shape properties, when it has them.
    pub fn shape_props(&self) -> Option<&ShapeProps> {
        match self {
            Self::Shape(s) => s.sp_pr.as_deref(),
            Self::Connector(s) => s.sp_pr.as_deref(),
            Self::Picture(s) => s.sp_pr.as_deref(),
            _ => None,
        }
    }

    /// Its text body, when it has one.
    pub fn text_body(&self) -> Option<&TextBody> {
        match self {
            Self::Shape(s) => s.tx_body.as_deref(),
            _ => None,
        }
    }

    /// The objects in it: a group's children, or the chosen branch of alternate content.
    pub fn children(&self) -> &[ShapeChoice] {
        match self {
            Self::Group(g) => &g.shapes,
            _ => &[],
        }
    }
}
