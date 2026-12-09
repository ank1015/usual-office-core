//! Operations (README, "Operations"): every change to a deck is one, applied alone or in an
//! atomic batch with a context, and giving back its reverse, change records and issues.

use crate::api::{EffectsSpec, FillSpec, LineSpec, ParaSet, RunSet, Set, nullable};
pub use crate::model::Author;
use crate::model::{
    Asset, CustomShow, KeptPart, Master, NotesMaster, NotesSize, Package, Part, Section, Slide,
    SlideSize, Theme,
};
use crate::motion::Start;
use crate::pml::{CommentAuthorListXml, CorePropsXml, PresentationPropsXml, PresentationXml};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use usual_drawingml::Kept;
use usual_drawingml::table::TableStyleList;

/// A batch's context.
#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Context {
    pub author: Author,
    /// Milliseconds since the epoch: the engine never reads a clock.
    pub at: i64,
    /// Revisions the caller read, by slide, layout or master id (SLIDES-AGENT-004).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub if_revision: Option<BTreeMap<String, u64>>,
}

/// What a successful batch gives (README).
#[derive(Debug, Clone, PartialEq, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Applied {
    /// The batch that undoes it, in the order to apply it.
    pub reverse: Vec<Op>,
    pub changes: Vec<Change>,
    pub issues: Vec<Issue>,
}

/// A change record (SLIDES-AGENT-002), plain JSON without text content.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Change {
    pub kind: String,
    #[serde(flatten)]
    pub fields: serde_json::Map<String, serde_json::Value>,
}

/// A warning that did not refuse the batch (SLIDES-AGENT-009).
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Issue {
    pub code: String,
    pub slide: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub shape: Option<String>,
    pub message: String,
}

/// Slides an operation names: a list, or `all`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(untagged)]
pub enum Targets {
    All(String),
    List(Vec<String>),
}

/// A slide's own fields to set.
#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SlideSet {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub hidden: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub show_master_shapes: Option<bool>,
}

/// A transition (SLIDES-MOTION-001).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct TransitionSpec {
    pub effect: String,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub options: BTreeMap<String, String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub duration: Option<i64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub advance: Option<AdvanceSpec>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AdvanceSpec {
    #[serde(default = "yes")]
    pub on_click: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub after: Option<i64>,
}

fn yes() -> bool {
    true
}

/// An object's fields to set (SLIDES-SHAPE-002, -003); `null` goes back to inheriting or the
/// default.
#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ShapeSet {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    #[serde(
        default,
        deserialize_with = "nullable",
        skip_serializing_if = "Option::is_none"
    )]
    pub x: Set<f64>,
    #[serde(
        default,
        deserialize_with = "nullable",
        skip_serializing_if = "Option::is_none"
    )]
    pub y: Set<f64>,
    #[serde(
        default,
        deserialize_with = "nullable",
        skip_serializing_if = "Option::is_none"
    )]
    pub width: Set<f64>,
    #[serde(
        default,
        deserialize_with = "nullable",
        skip_serializing_if = "Option::is_none"
    )]
    pub height: Set<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub rotation: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub flip_h: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub flip_v: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub hidden: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub alt_text: Option<AltText>,
    #[serde(
        default,
        deserialize_with = "nullable",
        skip_serializing_if = "Option::is_none"
    )]
    pub fill: Set<FillSpec>,
    #[serde(
        default,
        deserialize_with = "nullable",
        skip_serializing_if = "Option::is_none"
    )]
    pub line: Set<LineSpec>,
    #[serde(
        default,
        deserialize_with = "nullable",
        skip_serializing_if = "Option::is_none"
    )]
    pub effects: Set<EffectsSpec>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub locks: Option<BTreeMap<String, bool>>,
}

#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AltText {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
}

/// A new object (SLIDES-SHAPE-001).
#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AddShape {
    pub id: String,
    pub on: String,
    /// `shape`, `textBox`, `picture`, `table`, `connector`.
    pub kind: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub at: Option<usize>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub geometry: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub adjust: Option<BTreeMap<String, f64>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub x: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub y: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub width: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub height: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub rotation: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub fill: Option<FillSpec>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub line: Option<LineSpec>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub effects: Option<EffectsSpec>,
    /// Plain text, with `\n` between paragraphs.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub text: Option<String>,
    /// A picture's asset.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub asset: Option<String>,
    /// A table's rows and columns.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub rows: Vec<RowSpec>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub columns: Vec<ColumnSpec>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RowSpec {
    pub id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub height: Option<f64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ColumnSpec {
    pub id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub width: Option<f64>,
}

#[derive(Debug, Clone, Copy, PartialEq, Default, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Offset {
    pub x: f64,
    pub y: f64,
}

/// Where `restack` moves objects.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(untagged)]
pub enum RestackTo {
    Index(usize),
    Named(String),
}

/// A text box's properties to set (SLIDES-TEXT-005); `null` clears one.
#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct BodySet {
    /// `top`, `middle`, `bottom`, `justified` or `distributed`.
    #[serde(
        default,
        deserialize_with = "nullable",
        skip_serializing_if = "Option::is_none"
    )]
    pub anchor: Set<String>,
    #[serde(
        default,
        deserialize_with = "nullable",
        skip_serializing_if = "Option::is_none"
    )]
    pub anchor_center: Set<bool>,
    #[serde(
        default,
        deserialize_with = "nullable",
        skip_serializing_if = "Option::is_none"
    )]
    pub wrap: Set<bool>,
    #[serde(
        default,
        deserialize_with = "nullable",
        skip_serializing_if = "Option::is_none"
    )]
    pub insets: Set<Insets>,
    /// `none`, `resize`, or `{ shrink: { fontScale, lineSpacingReduction } }`.
    #[serde(
        default,
        deserialize_with = "nullable",
        skip_serializing_if = "Option::is_none"
    )]
    pub autofit: Set<serde_json::Value>,
    #[serde(
        default,
        deserialize_with = "nullable",
        skip_serializing_if = "Option::is_none"
    )]
    pub vertical: Set<String>,
    #[serde(
        default,
        deserialize_with = "nullable",
        skip_serializing_if = "Option::is_none"
    )]
    pub rotation: Set<f64>,
    #[serde(
        default,
        deserialize_with = "nullable",
        skip_serializing_if = "Option::is_none"
    )]
    pub columns: Set<Columns>,
}

#[derive(Debug, Clone, Copy, PartialEq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Insets {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub left: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub top: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub right: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub bottom: Option<f64>,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Columns {
    pub count: u8,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub spacing: Option<f64>,
}

/// Cells' fields to set (SLIDES-TABLE-003).
#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CellSet {
    #[serde(
        default,
        deserialize_with = "nullable",
        skip_serializing_if = "Option::is_none"
    )]
    pub fill: Set<FillSpec>,
    #[serde(
        default,
        deserialize_with = "nullable",
        skip_serializing_if = "Option::is_none"
    )]
    pub anchor: Set<String>,
}

/// An effect's fields to set.
#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct EffectSet {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub start: Option<Start>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub delay: Option<i64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub duration: Option<i64>,
}

/// What a reverse puts back: the slides, masters (with their layouts) and themes a batch
/// changed, as they were, and the deck's other parts it changed. Any engine batch is reversed
/// this way, exactly (the sheets engine's `restore`).
#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Restore {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub slides: Option<Put<Slide>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub masters: Option<Put<Master>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub themes: Option<Put<Theme>>,
    /// The deck's other parts that changed, as they were.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub deck: Option<Box<DeckParts>>,
}

/// A deck's parts beside its slides, masters and themes, each as it was when it changed.
#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct DeckParts {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub size: Option<SlideSize>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub notes_size: Option<NotesSize>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub sections: Option<Vec<Section>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub sections_kept: Option<Kept>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub shows: Option<Vec<CustomShow>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub properties: Option<Option<Part<CorePropsXml>>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub show_settings: Option<Option<Part<PresentationPropsXml>>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub presentation: Option<Part<PresentationXml>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub notes_master: Option<Option<NotesMaster>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub handout_master: Option<Option<NotesMaster>>,
    /// Assets as they were; their bytes stay in memory only.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub assets: Option<Vec<Asset>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub comment_authors: Option<Option<Part<CommentAuthorListXml>>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub table_styles: Option<Option<Part<TableStyleList>>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub kept: Option<Vec<KeptPart>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub package: Option<Package>,
}

/// A list put back: its order by id, and the items that changed, as they were.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Put<T> {
    pub order: Vec<String>,
    #[serde(default = "Vec::new", skip_serializing_if = "Vec::is_empty")]
    pub put: Vec<T>,
}

/// An operation (README). Each names its targets by id.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
pub enum Op {
    AddSlide {
        id: String,
        layout: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        at: Option<usize>,
    },
    DuplicateSlides {
        slides: Vec<String>,
        ids: BTreeMap<String, String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        at: Option<usize>,
    },
    DeleteSlides {
        slides: Vec<String>,
    },
    MoveSlides {
        slides: Vec<String>,
        to: usize,
    },
    UpdateSlide {
        slide: String,
        set: SlideSet,
    },
    SetLayout {
        slides: Vec<String>,
        layout: String,
    },
    AddSection {
        id: String,
        name: String,
        at: usize,
    },
    RenameSection {
        section: String,
        name: String,
    },
    MoveSection {
        section: String,
        to: usize,
    },
    DeleteSection {
        section: String,
        /// `keep` or `delete`.
        slides: String,
    },
    SetTransition {
        slides: Targets,
        transition: Option<TransitionSpec>,
    },
    SetAdvance {
        slides: Targets,
        advance: AdvanceSpec,
    },
    AddShape(Box<AddShape>),
    UpdateShape {
        shape: String,
        set: Box<ShapeSet>,
    },
    UpdateShapes {
        shapes: Vec<String>,
        set: Box<ShapeSet>,
    },
    DeleteShapes {
        shapes: Vec<String>,
    },
    DuplicateShapes {
        shapes: Vec<String>,
        ids: BTreeMap<String, String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        offset: Option<Offset>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        on: Option<String>,
    },
    ChangeShape {
        shape: String,
        geometry: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        adjust: Option<BTreeMap<String, f64>>,
    },
    Group {
        id: String,
        shapes: Vec<String>,
    },
    Ungroup {
        group: String,
    },
    Restack {
        shapes: Vec<String>,
        to: RestackTo,
    },
    InsertText {
        target: String,
        at: usize,
        text: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        properties: Option<RunSet>,
    },
    DeleteText {
        target: String,
        from: usize,
        to: usize,
    },
    ReplaceText {
        target: String,
        from: usize,
        to: usize,
        text: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        properties: Option<RunSet>,
    },
    FormatText {
        target: String,
        from: usize,
        to: usize,
        set: RunSet,
    },
    FormatParagraphs {
        target: String,
        from: usize,
        to: usize,
        set: ParaSet,
    },
    SetPlainText {
        target: String,
        text: String,
    },
    SetBodyProperties {
        target: String,
        set: BodySet,
    },
    InsertRows {
        table: String,
        at: usize,
        rows: Vec<RowSpec>,
    },
    DeleteRows {
        table: String,
        rows: Vec<String>,
    },
    InsertColumns {
        table: String,
        at: usize,
        columns: Vec<ColumnSpec>,
    },
    DeleteColumns {
        table: String,
        columns: Vec<String>,
    },
    SetColumnWidth {
        table: String,
        column: String,
        width: f64,
    },
    SetRowHeight {
        table: String,
        row: String,
        height: f64,
    },
    MergeCells {
        table: String,
        from: String,
        to: String,
    },
    UpdateCells {
        cells: Vec<String>,
        set: CellSet,
    },
    AddEffect {
        id: String,
        shape: String,
        class: String,
        preset: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        direction: Option<String>,
        #[serde(default)]
        start: Start,
        #[serde(default)]
        delay: i64,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        duration: Option<i64>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        at: Option<usize>,
    },
    DeleteEffects {
        effects: Vec<String>,
    },
    MoveEffect {
        effect: String,
        to: usize,
    },
    UpdateEffect {
        effect: String,
        set: EffectSet,
    },
    AddComment {
        id: String,
        slide: String,
        text: String,
        #[serde(default)]
        x: f64,
        #[serde(default)]
        y: f64,
    },
    DeleteComment {
        comment: String,
    },
    /// What a reverse puts back (made by the engine).
    Restore(Box<Restore>),
}
