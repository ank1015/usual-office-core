//! Operations (README, "Operations"): every change to a deck is one, applied alone or in an
//! atomic batch with a context, and giving back its reverse, change records and issues.

use crate::api::{
    ColorSpec, EffectsSpec, FillSpec, LineSpec, ParaSet, RunSet, Set, StyleSpec, nullable,
};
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
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Slides"))]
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
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Slides"))]
#[serde(rename_all = "camelCase")]
pub struct Applied {
    /// The batch that undoes it, in the order to apply it.
    pub reverse: Vec<Op>,
    pub changes: Vec<Change>,
    pub issues: Vec<Issue>,
}

/// A change record (SLIDES-AGENT-002), plain JSON without text content.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Slides"))]
#[serde(rename_all = "camelCase")]
pub struct Change {
    pub kind: String,
    #[serde(flatten)]
    #[cfg_attr(feature = "tsify", tsify(type = "Record<string, unknown>"))]
    pub fields: serde_json::Map<String, serde_json::Value>,
}

/// A warning that did not refuse the batch (SLIDES-AGENT-009).
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Slides"))]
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
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Slides"))]
#[serde(untagged)]
pub enum Targets {
    All(String),
    List(Vec<String>),
}

/// A slide's own fields to set.
#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Slides"))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SlideSet {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub hidden: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub show_master_shapes: Option<bool>,
}

/// A transition (SLIDES-MOTION-001).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Slides"))]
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
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Slides"))]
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
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Slides"))]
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
    /// A picture's crop (SLIDES-SHAPE-011); `null` takes it off.
    #[serde(
        default,
        deserialize_with = "nullable",
        skip_serializing_if = "Option::is_none"
    )]
    pub crop: Set<CropSpec>,
    /// A picture's adjustments.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub adjust: Option<AdjustSet>,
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
    /// A connector's ends glued to connection sites (`deck.connectionSites`), or `null` for
    /// free; glued ends move with the objects (SLIDES-SHAPE-014).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub glue: Option<GlueSet>,
}

/// A connector's glue to set: each end to a site, `null` to unglue it.
#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Slides"))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct GlueSet {
    #[serde(
        default,
        deserialize_with = "nullable",
        skip_serializing_if = "Option::is_none"
    )]
    pub start: Set<Glue>,
    #[serde(
        default,
        deserialize_with = "nullable",
        skip_serializing_if = "Option::is_none"
    )]
    pub end: Set<Glue>,
}

/// An object's connection site, by its index.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Slides"))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Glue {
    pub shape: String,
    pub site: u32,
}

#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Slides"))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AltText {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    /// Mark as decorative: a screen reader skips the object.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub decorative: Option<bool>,
}

/// A picture's crop: fractions of the picture cut from each side, negative to add space.
#[derive(Debug, Clone, Copy, PartialEq, Default, Serialize, Deserialize)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Slides"))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CropSpec {
    #[serde(default)]
    pub left: f64,
    #[serde(default)]
    pub top: f64,
    #[serde(default)]
    pub right: f64,
    #[serde(default)]
    pub bottom: f64,
}

/// A picture's adjustments to set.
#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Slides"))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AdjustSet {
    /// 0 to 1; `null` takes it off.
    #[serde(
        default,
        deserialize_with = "nullable",
        skip_serializing_if = "Option::is_none"
    )]
    pub transparency: Set<f64>,
    /// Picture Corrections: -1 to 1, 0 for none; `null` takes it off.
    #[serde(
        default,
        deserialize_with = "nullable",
        skip_serializing_if = "Option::is_none"
    )]
    pub brightness: Set<f64>,
    #[serde(
        default,
        deserialize_with = "nullable",
        skip_serializing_if = "Option::is_none"
    )]
    pub contrast: Set<f64>,
    /// 0 to 4, 1 for none: `a:hsl` up to 200%, Office's `a14:saturation` past it.
    #[serde(
        default,
        deserialize_with = "nullable",
        skip_serializing_if = "Option::is_none"
    )]
    pub saturation: Set<f64>,
}

/// A link of text (SLIDES-TEXT-010): an address, or a slide of the deck.
#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Slides"))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct LinkSpec {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub url: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub slide: Option<String>,
    /// `first`, `last`, `next` or `previous`: a jump in the show (This Presentation's first four).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub jump: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tooltip: Option<String>,
}

/// A new object (SLIDES-SHAPE-001).
#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Slides"))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AddShape {
    pub id: String,
    pub on: String,
    /// `shape`, `textBox`, `picture`, `table`, `connector`, or `placeholder` on a layout.
    pub kind: String,
    /// A placeholder's kind: `content` or `text` (Slide Master › Insert Placeholder,
    /// SLIDES-EDIT-013).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub placeholder: Option<String>,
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
    /// A chart's spec and data (SLIDES-CHART-001).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub chart: Option<crate::chart::ChartSpec>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(
        feature = "tsify",
        tsify(type = "(string | number | boolean | null)[][]", optional)
    )]
    #[cfg_attr(
        feature = "schema",
        schemars(with = "Option<Vec<Vec<serde_json::Value>>>")
    )]
    pub data: Option<Vec<Vec<serde_json::Value>>>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Slides"))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RowSpec {
    pub id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub height: Option<f64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Slides"))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ColumnSpec {
    pub id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub width: Option<f64>,
}

#[derive(Debug, Clone, Copy, PartialEq, Default, Serialize, Deserialize)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Slides"))]
#[serde(deny_unknown_fields)]
pub struct Offset {
    pub x: f64,
    pub y: f64,
}

/// Where `restack` moves objects.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Slides"))]
#[serde(untagged)]
pub enum RestackTo {
    Index(usize),
    Named(String),
}

/// A text box's properties to set (SLIDES-TEXT-005); `null` clears one.
#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Slides"))]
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
    #[cfg_attr(
        feature = "tsify",
        tsify(
            type = "'none' | 'resize' | { shrink: { fontScale?: number; lineSpacingReduction?: number } } | null"
        )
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
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Slides"))]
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
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Slides"))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Columns {
    pub count: u8,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub spacing: Option<f64>,
}

/// Cells' fields to set (SLIDES-TABLE-003).
#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Slides"))]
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
    /// Borders by side: `left`, `right`, `top`, `bottom`, `diagonalDown`, `diagonalUp`; `null`
    /// takes one off, to the style's.
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub borders: BTreeMap<String, Option<LineSpec>>,
    /// Text margins in px; `null` gives back the default.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub margins: Option<MarginSet>,
    /// `horizontal`, `vertical`, `vertical270` or `stacked`.
    #[serde(
        default,
        deserialize_with = "nullable",
        skip_serializing_if = "Option::is_none"
    )]
    pub vertical: Set<String>,
}

/// A cell's margins to set, in px.
#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Slides"))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct MarginSet {
    #[serde(
        default,
        deserialize_with = "nullable",
        skip_serializing_if = "Option::is_none"
    )]
    pub left: Set<f64>,
    #[serde(
        default,
        deserialize_with = "nullable",
        skip_serializing_if = "Option::is_none"
    )]
    pub right: Set<f64>,
    #[serde(
        default,
        deserialize_with = "nullable",
        skip_serializing_if = "Option::is_none"
    )]
    pub top: Set<f64>,
    #[serde(
        default,
        deserialize_with = "nullable",
        skip_serializing_if = "Option::is_none"
    )]
    pub bottom: Set<f64>,
}

/// Cells: a list of `<table>:<row>:<column>`, or the rectangle between two.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Slides"))]
#[serde(untagged)]
pub enum Cells {
    List(Vec<String>),
    Rectangle { from: String, to: String },
}

/// The ids of the rows and columns a split adds.
#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Slides"))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SplitIds {
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub rows: Vec<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub columns: Vec<String>,
}

/// A table's style options (SLIDES-TABLE-004).
#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Slides"))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct TableOptions {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub first_row: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_row: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub band_row: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub first_col: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_col: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub band_col: Option<bool>,
}

/// An effect's fields to set.
#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Slides"))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct EffectSet {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub start: Option<Start>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub delay: Option<i64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub duration: Option<i64>,
}

/// What Copy takes from a deck for `pasteFrom` in another (`deck.clip`, SLIDES-EDIT-012):
/// slides, or objects with the relationships their pictures and charts use, each as the
/// engine's model (the native file's) holds it. Pictures' bytes are not in it: each is named by
/// its SHA-256, and the deck it is pasted into holds them first (`addAsset`).
#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Clip {
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub slides: Vec<Slide>,
    /// Each slide's layout, by its id: its name and kind, matched in the deck pasted into.
    #[serde(skip_serializing_if = "BTreeMap::is_empty")]
    pub layouts: BTreeMap<String, ClipLayout>,
    /// Objects, as they show: a placeholder becomes a plain object in its place.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub shapes: Vec<crate::pml::ShapeChoice>,
    /// The relationships the objects name.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub rels: crate::model::Rels,
    /// The assets the slides or objects use: path and SHA-256.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub assets: Vec<ClipAsset>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub charts: Vec<crate::chart::ChartPart>,
}

/// A copied slide's layout, as `Clip` names it.
#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct ClipLayout {
    pub name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub kind: Option<String>,
}

/// An asset a `Clip` uses: its path there and its SHA-256.
#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct ClipAsset {
    pub path: String,
    pub sha256: String,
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
    pub authors: Option<Option<Part<crate::pml::ModernAuthorListXml>>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub table_styles: Option<Option<Part<TableStyleList>>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub kept: Option<Vec<KeptPart>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub charts: Option<Vec<crate::chart::ChartPart>>,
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

/// One of the theme's background styles (SLIDES-THEME-005): 1 to 3, in a colour (default `bg1`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Slides"))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct BackgroundStyle {
    pub index: u32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub color: Option<ColorSpec>,
}

/// The date of `setHeaderFooter`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Slides"))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DateSpec {
    pub show: bool,
    /// `auto` (default) or `fixed`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub kind: Option<String>,
    /// `datetime1` (default) to `datetime13`, for an auto date.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub format: Option<String>,
    /// A fixed date's text.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub text: Option<String>,
}

/// Whether to show something, and its text.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Slides"))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ShowSpec {
    pub show: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub text: Option<String>,
}

/// What fills a placeholder: a picture of an asset, or a table.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Slides"))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PlaceholderFill {
    /// `picture` or `table`.
    pub kind: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub asset: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub rows: Vec<RowSpec>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub columns: Vec<ColumnSpec>,
}

/// A master's fields to set (SLIDES-MODEL-004).
#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Slides"))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct MasterSet {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    /// A theme of the deck, by id.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub theme: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub preserve: Option<bool>,
    /// Which theme colour each mapped name takes: `bg1` to `folHlink` to `dk1` to `folHlink`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub color_map: Option<BTreeMap<String, String>>,
}

/// A layout's fields to set (SLIDES-MODEL-005).
#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Slides"))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct LayoutSet {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub kind: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub show_master_shapes: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub preserve: Option<bool>,
}

/// Bytes in an operation (`addAsset`), as on the canvas: from JavaScript they cross beside the
/// operations' JSON and are named in it as `{ "$bytes": index }`; an array of numbers is read
/// too. In a change kept in a workbook's log they are named by their SHA-256,
/// `{ "asset": "<SHA-256>" }`, and whoever applies it gives them first (CHANGE-ASSET-003).
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Bytes {
    Data(std::sync::Arc<[u8]>),
    Pending(usize),
    Asset(String),
}

impl Bytes {
    /// The bytes, or none while they are only named.
    pub fn data(&self) -> Option<&std::sync::Arc<[u8]>> {
        match self {
            Self::Data(d) => Some(d),
            Self::Pending(_) | Self::Asset(_) => None,
        }
    }
}

impl From<Vec<u8>> for Bytes {
    fn from(v: Vec<u8>) -> Self {
        Self::Data(v.into())
    }
}

impl Serialize for Bytes {
    fn serialize<S: serde::Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        use serde::ser::SerializeMap;
        match self {
            Self::Data(d) => s.serialize_bytes(d),
            Self::Pending(i) => {
                let mut m = s.serialize_map(Some(1))?;
                m.serialize_entry("$bytes", i)?;
                m.end()
            }
            Self::Asset(id) => {
                let mut m = s.serialize_map(Some(1))?;
                m.serialize_entry("asset", id)?;
                m.end()
            }
        }
    }
}

impl<'de> Deserialize<'de> for Bytes {
    fn deserialize<D: serde::Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        struct V;
        impl<'de> serde::de::Visitor<'de> for V {
            type Value = Bytes;
            fn expecting(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result {
                f.write_str("bytes, { \"$bytes\": index } or { \"asset\": sha256 }")
            }
            fn visit_bytes<E: serde::de::Error>(self, v: &[u8]) -> Result<Bytes, E> {
                Ok(v.to_vec().into())
            }
            fn visit_byte_buf<E: serde::de::Error>(self, v: Vec<u8>) -> Result<Bytes, E> {
                Ok(v.into())
            }
            fn visit_seq<A: serde::de::SeqAccess<'de>>(
                self,
                mut seq: A,
            ) -> Result<Bytes, A::Error> {
                let mut out = Vec::with_capacity(seq.size_hint().unwrap_or(0));
                while let Some(b) = seq.next_element::<u8>()? {
                    out.push(b);
                }
                Ok(out.into())
            }
            fn visit_map<A: serde::de::MapAccess<'de>>(
                self,
                mut map: A,
            ) -> Result<Bytes, A::Error> {
                let (mut index, mut asset) = (None, None);
                while let Some(k) = map.next_key::<String>()? {
                    match k.as_str() {
                        "$bytes" => index = Some(map.next_value::<usize>()?),
                        "asset" => asset = Some(map.next_value::<String>()?),
                        _ => {
                            map.next_value::<serde::de::IgnoredAny>()?;
                        }
                    }
                }
                match (index, asset) {
                    (Some(i), _) => Ok(Bytes::Pending(i)),
                    (None, Some(a))
                        if a.len() == 64
                            && a.bytes()
                                .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b)) =>
                    {
                        Ok(Bytes::Asset(a))
                    }
                    (None, Some(_)) => Err(serde::de::Error::custom(
                        "an asset is named by the lowercase hex SHA-256 of its bytes",
                    )),
                    (None, None) => Err(serde::de::Error::custom("bytes are a Uint8Array")),
                }
            }
        }
        d.deserialize_any(V)
    }
}

/// How [`Bytes`] are described in the operation schema.
#[cfg(feature = "schema")]
#[derive(schemars::JsonSchema)]
#[serde(untagged)]
#[allow(dead_code)]
enum BytesSchema {
    /// The bytes, as numbers.
    Data(Vec<u8>),
    /// The index of the bytes that cross beside the JSON.
    Pending {
        #[serde(rename = "$bytes")]
        index: usize,
    },
    /// The SHA-256 of bytes given before the operation.
    Asset { asset: String },
}

impl Op {
    /// The operation's bytes, when it has some.
    pub fn bytes_mut(&mut self) -> Option<&mut Bytes> {
        match self {
            Self::AddAsset { bytes, .. } => Some(bytes),
            _ => None,
        }
    }

    /// Takes the bytes that crossed beside the JSON for `{ "$bytes": index }`.
    ///
    /// # Errors
    ///
    /// `invalid_value` when they are not there.
    pub fn take_bytes(&mut self, side: &mut [Option<Vec<u8>>]) -> Result<(), crate::Error> {
        if let Some(b) = self.bytes_mut()
            && let Bytes::Pending(i) = *b
        {
            let data = side
                .get_mut(i)
                .and_then(Option::take)
                .ok_or_else(|| crate::Error::invalid("an asset's bytes are missing"))?;
            *b = data.into();
        }
        Ok(())
    }

    /// Gives bytes named by their SHA-256 their data, from `bytes_of`: an `addAsset`'s
    /// `{ "asset": … }`, and the assets of a reverse that crossed as JSON without their bytes.
    ///
    /// # Errors
    ///
    /// `not_found` when `bytes_of` has none for an `addAsset` (CHANGE-ASSET-003).
    pub fn take_assets(
        &mut self,
        bytes_of: impl Fn(&str) -> Option<Vec<u8>>,
    ) -> Result<(), crate::Error> {
        match self {
            Self::AddAsset { bytes, .. } => {
                if let Bytes::Asset(id) = &*bytes {
                    let data = bytes_of(id).ok_or_else(|| {
                        crate::Error::new(
                            "not_found",
                            format!("the bytes of asset {id} were not added before the operation"),
                        )
                    })?;
                    *bytes = data.into();
                }
            }
            Self::Restore(r) => {
                if let Some(assets) = r.deck.as_mut().and_then(|d| d.assets.as_mut()) {
                    for a in assets.iter_mut().filter(|a| a.bytes.is_empty()) {
                        if let Some(b) = bytes_of(&a.sha256) {
                            a.bytes = b.into();
                        }
                    }
                }
            }
            _ => {}
        }
        Ok(())
    }
}

/// Defines `Op` (internally tagged for `Serialize`, `Tsify` and `JsonSchema`) with an externally
/// tagged `OpDe` that only deserializes, and `From<OpDe> for Op`. Reading `{ "type": … }`
/// through serde's internally tagged path buffers every operation, and so the whole model in a
/// reverse, through its content type: a second copy of every deserializer in the wasm. Reading
/// `{ "<type>": { … } }` from the text instead keeps one, as the sheets' operations do.
macro_rules! define_op {
    (
        $(#[$enum_meta:meta])*
        pub enum Op {
            $($body:tt)*
        }
    ) => {
        $(#[$enum_meta])*
        pub enum Op {
            $($body)*
        }
        define_op!(@de [] $($body)*);
        define_op!(@from [] $($body)*);
    };

    (@de [$($acc:tt)*]) => {
        #[derive(Deserialize)]
        #[serde(rename_all = "camelCase", rename_all_fields = "camelCase", deny_unknown_fields)]
        enum OpDe {
            $($acc)*
        }
    };
    (@de [$($acc:tt)*] $(#[$_vm:meta])* $v:ident { $($fields:tt)* }, $($rest:tt)*) => {
        define_op!(@fields [$($acc)*] $v [] [$($fields)*] $($rest)*);
    };
    (@de [$($acc:tt)*] $(#[$_vm:meta])* $v:ident ( $(#[$_fm:meta])* $ty:ty $(,)? ), $($rest:tt)*) => {
        define_op!(@de [$($acc)* $v($ty),] $($rest)*);
    };

    (@fields [$($acc:tt)*] $v:ident [$($f_acc:tt)*] [] $($rest:tt)*) => {
        define_op!(@de [$($acc)* $v { $($f_acc)* },] $($rest)*);
    };
    (@fields [$($acc:tt)*] $v:ident [$($f_acc:tt)*] [#[serde($($s:tt)*)] $($f_rest:tt)*] $($rest:tt)*) => {
        define_op!(@fields [$($acc)*] $v [$($f_acc)* #[serde($($s)*)]] [$($f_rest)*] $($rest)*);
    };
    (@fields [$($acc:tt)*] $v:ident [$($f_acc:tt)*] [#[$_other:meta] $($f_rest:tt)*] $($rest:tt)*) => {
        define_op!(@fields [$($acc)*] $v [$($f_acc)*] [$($f_rest)*] $($rest)*);
    };
    (@fields [$($acc:tt)*] $v:ident [$($f_acc:tt)*] [$f:ident : $ty:ty $(, $($f_rest:tt)*)?] $($rest:tt)*) => {
        define_op!(@fields [$($acc)*] $v [$($f_acc)* $f : $ty,] [$($($f_rest)*)?] $($rest)*);
    };

    (@from [$($arms:tt)*]) => {
        impl From<OpDe> for Op {
            #[allow(clippy::too_many_lines)]
            fn from(op: OpDe) -> Self {
                match op {
                    $($arms)*
                }
            }
        }
    };
    (@from [$($arms:tt)*] $(#[$_vm:meta])* $v:ident { $($(#[$_fm:meta])* $f:ident : $_ty:ty),* $(,)? }, $($rest:tt)*) => {
        define_op!(@from [$($arms)* OpDe::$v { $($f),* } => Self::$v { $($f),* },] $($rest)*);
    };
    (@from [$($arms:tt)*] $(#[$_vm:meta])* $v:ident ( $(#[$_fm:meta])* $_ty:ty $(,)? ), $($rest:tt)*) => {
        define_op!(@from [$($arms)* OpDe::$v(inner) => Self::$v(inner),] $($rest)*);
    };
}

define_op! {
/// An operation (README). Each names its targets by id.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Slides"))]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
pub enum Op {
    /// Adds a slide on a layout at index `at` (default the end), with an empty placeholder `<id>-<n>` for each of the layout's placeholders a slide shows (SLIDES-MODEL-006).
    AddSlide {
        id: String,
        layout: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        at: Option<usize>,
    },
    /// Copies slides with everything on them; `ids` maps every old slide and object id to its new one. The copies go after the last of the slides, or at `at`.
    DuplicateSlides {
        slides: Vec<String>,
        ids: BTreeMap<String, String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        at: Option<usize>,
    },
    /// Removes slides with their objects, notes, animations and comments.
    DeleteSlides { slides: Vec<String> },
    /// Moves slides, keeping their order, so that the first is at index `to` of the slides that remain.
    /// They join `section`, or else the section of the slide before them (SLIDES-MODEL-011).
    MoveSlides {
        slides: Vec<String>,
        to: usize,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        section: Option<String>,
    },
    /// Sets a slide's `hidden` and `showMasterShapes`.
    UpdateSlide { slide: String, set: SlideSet },
    /// Moves slides to another layout, matching placeholders as `PowerPoint`'s Layout menu does (SLIDES-MODEL-009).
    SetLayout { slides: Vec<String>, layout: String },
    /// Starts a section at slide index `at` (SLIDES-MODEL-011).
    AddSection { id: String, name: String, at: usize },
    /// Renames a section.
    RenameSection { section: String, name: String },
    /// Moves a section with its slides to section index `to`.
    MoveSection { section: String, to: usize },
    /// Deletes a section; `keep` joins its slides to the section before, `delete` deletes them.
    DeleteSection {
        section: String,
        /// `keep` or `delete`.
        slides: String,
    },
    /// Sets the transition of slides, or of `all`; `null` removes it (SLIDES-MOTION-001). Durations are ms.
    SetTransition {
        slides: Targets,
        transition: Option<TransitionSpec>,
    },
    /// Sets how slides advance: on a click, after `after` ms, or both.
    SetAdvance {
        slides: Targets,
        advance: AdvanceSpec,
    },
    /// Adds an object (`shape`, `textBox`, `picture`, `table` or `connector`) to a slide, layout or master, at stacking index `at` (default in front). Lengths are px (SLIDES-SHAPE-001).
    AddShape(Box<AddShape>),
    /// Sets an object's name, box, rotation, flips, fill, line, effects, alt text, hidden and locks; `null` goes back to what it inherits.
    UpdateShape { shape: String, set: Box<ShapeSet> },
    /// `updateShape` for several objects at once.
    UpdateShapes {
        shapes: Vec<String>,
        set: Box<ShapeSet>,
    },
    /// Removes objects with their animations.
    DeleteShapes { shapes: Vec<String> },
    /// Copies objects; `ids` maps each old id to its new one. The copies are moved by `offset` (default 10, 10 px) or put on another slide `on`.
    DuplicateShapes {
        shapes: Vec<String>,
        ids: BTreeMap<String, String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        offset: Option<Offset>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        on: Option<String>,
    },
    /// Pastes what Copy took from another deck (`deck.clip`): its slides at index `at` (default
    /// the end), each on this deck's layout of the same name, else of the same kind, else the
    /// first; or its objects on the slide `on`, where they were. `ids` maps every old slide and
    /// object id to its new one. The clip's pictures are this deck's assets of the same SHA-256
    /// (SLIDES-EDIT-012).
    PasteFrom {
        #[cfg_attr(feature = "schema", schemars(with = "ClipSchema"))]
        #[cfg_attr(feature = "tsify", tsify(type = "SlidesClip"))]
        clip: Box<Clip>,
        ids: BTreeMap<String, String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        on: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        at: Option<usize>,
    },
    /// Gives a shape another preset geometry, with adjust values by guide name.
    ChangeShape {
        shape: String,
        geometry: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        adjust: Option<BTreeMap<String, f64>>,
    },
    /// Gives objects a style from the theme, clearing their own fill, line and effects
    /// (SLIDES-SHAPE-010).
    SetShapeStyle { shapes: Vec<String>, style: StyleSpec },
    /// Groups objects of one owner as `id`, where the frontmost of them was.
    Group { id: String, shapes: Vec<String> },
    /// Puts a group's objects back on its owner in its place, and removes it.
    Ungroup { group: String },
    /// Moves objects to `front`, `back`, `forward`, `backward` or a stacking index.
    Restack { shapes: Vec<String>, to: RestackTo },
    /// Inserts text at a UTF-16 offset of a body's plain text; `\n` starts a paragraph, `\u000b` breaks a line (SLIDES-TEXT-001).
    InsertText {
        target: String,
        at: usize,
        text: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        properties: Option<RunSet>,
    },
    /// Deletes the text between two offsets.
    DeleteText {
        target: String,
        from: usize,
        to: usize,
    },
    /// Replaces the text between two offsets.
    ReplaceText {
        target: String,
        from: usize,
        to: usize,
        text: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        properties: Option<RunSet>,
    },
    /// Inserts a field at an offset (SLIDES-TEXT-009): `slidenum`, `datetime` or `datetime1` to
    /// `datetime13`, or `link`, a data link's value (SLIDES-TAB-006) with its reference in `link`
    /// (LINK-REF-001), showing the reference's `shown` text until it is refreshed.
    InsertField {
        target: String,
        at: usize,
        field: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "tsify", tsify(type = "LinkReference", optional))]
        link: Option<serde_json::Value>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        properties: Option<RunSet>,
    },
    /// Sets the text the field at an offset shows: a link field's value as its source shows it
    /// now (SLIDES-TAB-006).
    RefreshField {
        target: String,
        at: usize,
        text: String,
    },
    /// Changes the case of the text between two offsets, keeping every run's formatting
    /// (SLIDES-TEXT-002): `sentence`, `lower`, `upper`, `capitalize` (each word) or `toggle`.
    ChangeCase {
        target: String,
        from: usize,
        to: usize,
        case: String,
    },
    /// Sets character properties between two offsets; `null` goes back to what the run inherits (SLIDES-TEXT-002).
    FormatText {
        target: String,
        from: usize,
        to: usize,
        set: RunSet,
    },
    /// Sets the properties of the paragraphs the offsets touch (SLIDES-TEXT-003).
    FormatParagraphs {
        target: String,
        from: usize,
        to: usize,
        set: ParaSet,
    },
    /// Replaces all of a body's text, keeping the first run's properties.
    SetPlainText { target: String, text: String },
    /// Sets a body's anchor, wrap, insets, `AutoFit`, vertical text, rotation and columns.
    SetBodyProperties { target: String, set: BodySet },
    /// Inserts rows into a table at index `at`, like the row above (SLIDES-TABLE-002).
    InsertRows {
        table: String,
        at: usize,
        rows: Vec<RowSpec>,
    },
    /// Deletes rows of a table; deleting them all deletes the table.
    DeleteRows { table: String, rows: Vec<String> },
    /// Inserts columns into a table at index `at`.
    InsertColumns {
        table: String,
        at: usize,
        columns: Vec<ColumnSpec>,
    },
    /// Deletes columns of a table; deleting them all deletes the table.
    DeleteColumns { table: String, columns: Vec<String> },
    /// Sets a column's width in px.
    SetColumnWidth {
        table: String,
        column: String,
        width: f64,
    },
    /// Sets a row's height in px.
    SetRowHeight {
        table: String,
        row: String,
        height: f64,
    },
    /// Merges the rectangle of cells between two `<row>:<column>` corners, joining their text.
    MergeCells {
        table: String,
        from: String,
        to: String,
    },
    /// Splits a cell (`<table>:<row>:<column>`) into `rows` × `columns` cells, or undoes a merge:
    /// by default into the cells it covers. A cell that covers one row or column splits by adding
    /// rows or columns, whose ids `ids` gives.
    SplitCell {
        cell: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        rows: Option<usize>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        columns: Option<usize>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        ids: Option<SplitIds>,
    },
    /// Evens the heights of a table's rows (`axis: 'rows'`) or the widths of its columns
    /// (`axis: 'columns'`), of those named or all.
    Distribute {
        table: String,
        axis: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        rows: Option<Vec<String>>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        columns: Option<Vec<String>>,
    },
    /// Sets cells' fill, borders, margins, anchor and text direction.
    UpdateCells { cells: Cells, set: CellSet },
    /// Sets a table's style by its GUID (`null` for none) and its options (SLIDES-TABLE-004).
    SetTableStyle {
        table: String,
        #[serde(
            default,
            deserialize_with = "nullable",
            skip_serializing_if = "Option::is_none"
        )]
        style: Set<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        options: Option<TableOptions>,
    },
    /// Swaps a picture's asset, keeping its size, crop and formatting (SLIDES-SHAPE-011).
    ChangePicture { shape: String, asset: String },
    /// Gives a picture one of the 28 Picture Styles, 0 to 27 in the gallery's order, or with
    /// none takes its style off (SLIDES-SHAPE-011).
    SetPictureStyle {
        shape: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        style: Option<usize>,
    },
    /// Changes a chart's spec (SLIDES-CHART-001).
    UpdateChart {
        shape: String,
        set: crate::chart::ChartSpec,
    },
    /// Sets a chart's data: rows, the first the series' names, the first column the categories.
    SetChartData {
        shape: String,
        #[cfg_attr(feature = "tsify", tsify(type = "(string | number | boolean | null)[][]"))]
        #[cfg_attr(feature = "schema", schemars(with = "Vec<Vec<serde_json::Value>>"))]
        data: Vec<Vec<serde_json::Value>>,
    },
    /// Sets or takes off the link of a range of text (SLIDES-TEXT-010).
    SetLink {
        target: String,
        from: usize,
        to: usize,
        #[serde(default, deserialize_with = "nullable")]
        link: Set<LinkSpec>,
    },
    /// Adds a text box of `WordArt` in one of the 20 styles (SLIDES-TEXT-013).
    InsertWordArt {
        id: String,
        on: String,
        style: usize,
        text: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        x: Option<f64>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        y: Option<f64>,
    },
    /// Adds an animation effect to an object (SLIDES-MOTION-003). Durations and delays are ms.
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
    /// Removes animation effects.
    DeleteEffects { effects: Vec<String> },
    /// Moves an effect to index `to` of its slide's effects.
    MoveEffect { effect: String, to: usize },
    /// Sets an effect's start, delay and duration.
    UpdateEffect { effect: String, set: EffectSet },
    /// Starts a comment thread on a slide, at a point of it (px) or on one of its objects.
    AddComment {
        id: String,
        slide: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        shape: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        x: Option<f64>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        y: Option<f64>,
        text: String,
    },
    /// Adds a reply at the end of a thread.
    ReplyComment {
        comment: String,
        id: String,
        text: String,
    },
    /// Gives a thread, a reply or a legacy comment new text.
    EditComment { comment: String, text: String },
    /// Marks a thread resolved, or open again.
    ResolveComment { comment: String, resolved: bool },
    /// Deletes a thread with its replies, one reply, or a legacy comment.
    DeleteComment { comment: String },
    /// Adds a picture, video or audio clip the deck holds once (SLIDES-MODEL-015). Its bytes are
    /// checked against `mime`.
    AddAsset {
        id: String,
        mime: String,
        #[cfg_attr(feature = "schema", schemars(with = "BytesSchema"))]
        #[cfg_attr(
            feature = "tsify",
            tsify(type = "Uint8Array | { $bytes: number } | { asset: string }")
        )]
        bytes: Bytes,
    },
    /// Removes an asset no object, background, bullet or kept part names.
    RemoveAsset { asset: String },
    /// Sets the background of slides, layouts or masters (`'all'`: every slide, Apply to All)
    /// to a fill, a theme background style, or `fill: null` to inherit (SLIDES-MODEL-010).
    SetBackground {
        targets: Targets,
        #[serde(
            default,
            deserialize_with = "nullable",
            skip_serializing_if = "Option::is_none"
        )]
        fill: Set<FillSpec>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        style: Option<BackgroundStyle>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        hide_master_shapes: Option<bool>,
    },
    /// Shows or hides slides' date, number and footer placeholders (SLIDES-MODEL-013).
    SetHeaderFooter {
        slides: Targets,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        date: Option<DateSpec>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        slide_number: Option<ShowSpec>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        footer: Option<ShowSpec>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        hide_on_title: Option<bool>,
    },
    /// Sets the number of the first slide, 0 to 9,999.
    SetFirstSlideNumber { number: i32 },
    /// Fills an empty content placeholder with a picture or a table at its place and size; it
    /// stays a placeholder (SLIDES-MODEL-007).
    FillPlaceholder {
        shape: String,
        with: PlaceholderFill,
    },
    /// Sets the size of every slide, 96 to 5,376 px, scaling objects `none` (default), to `fit`
    /// or to `maximize` (SLIDES-MODEL-003). `kind` is `widescreen`, `standard`, `a4`, `letter`
    /// or `custom`, worked out from the size when left out.
    SetSlideSize {
        width: f64,
        height: f64,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        kind: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        scale: Option<String>,
    },
    /// Adds a master after the last, a copy of `from` with its layouts (ids in `layoutIds`) or a
    /// new deck's, with a copy of the theme `theme` (SLIDES-MODEL-004).
    AddMaster {
        id: String,
        name: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        theme: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        from: Option<String>,
        layout_ids: Vec<String>,
    },
    /// Sets a master's name, theme, colour map and `preserve`.
    UpdateMaster { master: String, set: MasterSet },
    /// Deletes a master no slide uses, with its layouts, unless it is the last.
    DeleteMaster { master: String },
    /// Adds a layout to a master at index `at` (default the end), empty or a copy of `from`
    /// (SLIDES-MODEL-005).
    AddLayout {
        id: String,
        master: String,
        name: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        kind: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        at: Option<usize>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        from: Option<String>,
    },
    /// Sets a layout's name, kind, `showMasterShapes` and `preserve`.
    UpdateLayout { layout: String, set: LayoutSet },
    /// Moves a layout to index `to` in its master.
    MoveLayout { layout: String, to: usize },
    /// Deletes a layout no slide uses, unless it is its master's last.
    DeleteLayout { layout: String },
    /// What a reverse puts back (made by the engine).
    Restore(
        #[cfg_attr(feature = "schema", schemars(with = "RestoreSchema"))]
        #[cfg_attr(feature = "tsify", tsify(type = "SlidesRestore"))]
        Box<Restore>,
    ),
}
}

/// `{ "type": "<t>", …fields }` as `{ "<t>": { …fields } }`, from the text.
fn retagged(raw: &str) -> Result<String, serde_json::Error> {
    use serde::de::{Error as _, MapAccess, Visitor};
    use serde_json::value::RawValue;
    use std::borrow::Cow;
    struct Scan;
    impl<'de> Visitor<'de> for Scan {
        type Value = (Option<&'de RawValue>, Vec<(Cow<'de, str>, &'de RawValue)>);
        fn expecting(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
            f.write_str("an operation")
        }
        fn visit_map<A: MapAccess<'de>>(self, mut map: A) -> Result<Self::Value, A::Error> {
            let mut tag = None;
            let mut fields = Vec::new();
            while let Some((k, v)) = map.next_entry::<Cow<'de, str>, &'de RawValue>()? {
                if k == "type" {
                    if tag.is_some() {
                        return Err(A::Error::duplicate_field("type"));
                    }
                    tag = Some(v);
                } else {
                    fields.push((k, v));
                }
            }
            Ok((tag, fields))
        }
    }
    let mut d = serde_json::Deserializer::from_str(raw);
    let (tag, fields) = serde::Deserializer::deserialize_map(&mut d, Scan)?;
    d.end()?;
    let tag = tag.ok_or_else(|| serde_json::Error::missing_field("type"))?;
    if !tag.get().starts_with('"') {
        return Err(serde_json::Error::custom("an operation's type is a string"));
    }
    let mut out = String::with_capacity(raw.len() + 4);
    out.push('{');
    out.push_str(tag.get());
    out.push_str(":{");
    for (i, (k, v)) in fields.iter().enumerate() {
        if i > 0 {
            out.push(',');
        }
        out.push_str(&serde_json::to_string(k.as_ref())?);
        out.push(':');
        out.push_str(v.get());
    }
    out.push_str("}}");
    Ok(out)
}

impl Op {
    /// An operation from its JSON text.
    ///
    /// # Errors
    ///
    /// When it is not an operation.
    pub fn from_json_str(raw: &str) -> Result<Self, serde_json::Error> {
        serde_json::from_str::<OpDe>(&retagged(raw)?).map(Self::from)
    }

    /// One operation or an array of them, from JSON text.
    ///
    /// # Errors
    ///
    /// When they are not operations.
    pub fn list_from_json_str(raw: &str) -> Result<Vec<Self>, serde_json::Error> {
        if raw.trim_start().starts_with('[') {
            let items: Vec<&serde_json::value::RawValue> = serde_json::from_str(raw)?;
            items
                .into_iter()
                .map(|i| Self::from_json_str(i.get()))
                .collect()
        } else {
            Ok(vec![Self::from_json_str(raw)?])
        }
    }
}

impl<'de> Deserialize<'de> for Op {
    fn deserialize<D: serde::Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        let value = serde_json::Value::deserialize(d)?;
        Self::from_json_str(&value.to_string()).map_err(serde::de::Error::custom)
    }
}

/// How a `Clip` is described in the operation schema: made by `deck.clip`, applied as it is.
#[cfg(feature = "schema")]
#[derive(schemars::JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[allow(dead_code)]
struct ClipSchema {
    /// Slides, in the engine's model.
    #[serde(default)]
    slides: Option<Vec<serde_json::Value>>,
    /// Each slide's layout by id: `{ name, kind }`.
    #[serde(default)]
    layouts: Option<serde_json::Map<String, serde_json::Value>>,
    /// Objects, in the engine's model.
    #[serde(default)]
    shapes: Option<Vec<serde_json::Value>>,
    /// The relationships the objects name: `{ id, kind, target }`.
    #[serde(default)]
    rels: Option<Vec<serde_json::Value>>,
    /// `{ path, sha256 }` of each asset used.
    #[serde(default)]
    assets: Option<Vec<serde_json::Value>>,
    /// Chart parts.
    #[serde(default)]
    charts: Option<Vec<serde_json::Value>>,
}

/// How `restore` is described in the operation schema: written by the engine as the reverse of
/// a batch, never by hand. Each part holds the slides, masters, themes or deck parts as they
/// were, in the engine's own model (the native file's), and is applied as a whole.
#[cfg(feature = "schema")]
#[derive(schemars::JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[allow(dead_code)]
struct RestoreSchema {
    /// `{ order, put }`: the slide ids in order, and the slides to put back by id.
    #[serde(default)]
    slides: Option<serde_json::Map<String, serde_json::Value>>,
    /// `{ order, put }` for masters with their layouts.
    #[serde(default)]
    masters: Option<serde_json::Map<String, serde_json::Value>>,
    /// `{ order, put }` for themes.
    #[serde(default)]
    themes: Option<serde_json::Map<String, serde_json::Value>>,
    /// The deck's parts as they were: size, sections, shows, properties and the rest.
    #[serde(default)]
    deck: Option<serde_json::Map<String, serde_json::Value>>,
}
