use serde::{Deserialize, Serialize};
/// A stroke on an edge of a cell.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(deny_unknown_fields)]
pub struct Border {
    pub style: BorderStyle,
    pub color: String,
}

/// The stroke styles supported on a cell edge.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase")]
pub enum BorderStyle {
    Solid,
    SolidMedium,
    SolidThick,
    Dashed,
    Dotted,
    Double,
}

/// One marked line segment along the top or left edge at `(row, col)`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
pub struct BorderEdge {
    pub row: u32,
    pub col: u32,
    pub border: Border,
}

/// Marked horizontal and vertical edges, each ordered by row then column.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
pub struct BorderLines {
    pub horizontal: Vec<BorderEdge>,
    pub vertical: Vec<BorderEdge>,
}
