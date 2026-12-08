//! Borders belong to the shared edges between cells, not to either cell's format.

use serde::{Deserialize, Serialize};

use crate::format::normalize_color;
use crate::{Change, Error, Range};

/// A stroke on an edge of a cell.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(deny_unknown_fields)]
pub struct Border {
    pub style: BorderStyle,
    pub color: String,
}

/// The stroke styles supported on a cell edge: Excel's thirteen.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase")]
pub enum BorderStyle {
    Hairline,
    Solid,
    SolidMedium,
    SolidThick,
    Dashed,
    Dotted,
    Double,
    MediumDashed,
    DashDot,
    MediumDashDot,
    DashDotDot,
    MediumDashDotDot,
    SlantDashDot,
}

impl BorderStyle {
    /// Which of two lines on the same edge Excel draws: the heavier one, then by its style.
    #[cfg(feature = "files")]
    pub(crate) fn weight(self) -> u8 {
        match self {
            Self::Hairline => 0,
            Self::Dotted => 1,
            Self::DashDotDot => 2,
            Self::DashDot => 3,
            Self::Dashed => 4,
            Self::Solid => 5,
            Self::MediumDashDotDot => 6,
            Self::SlantDashDot => 7,
            Self::MediumDashDot => 8,
            Self::MediumDashed => 9,
            Self::SolidMedium => 10,
            Self::SolidThick => 11,
            Self::Double => 12,
        }
    }
}

/// Changes to the sides or inside lines of a range.
#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct BorderPatch {
    #[serde(default, skip_serializing_if = "Change::is_keep")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub top: Change<Border>,
    #[serde(default, skip_serializing_if = "Change::is_keep")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub bottom: Change<Border>,
    #[serde(default, skip_serializing_if = "Change::is_keep")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub left: Change<Border>,
    #[serde(default, skip_serializing_if = "Change::is_keep")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub right: Change<Border>,
    #[serde(default, skip_serializing_if = "Change::is_keep")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub inner_horizontal: Change<Border>,
    #[serde(default, skip_serializing_if = "Change::is_keep")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub inner_vertical: Change<Border>,
}

/// One marked line segment along the top or left edge at `(row, col)`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
pub struct BorderEdge {
    pub row: u32,
    pub col: u32,
    pub border: Border,
}

/// The same line on the top (or left) edge of each cell of a rectangle: a horizontal one's
/// `endRow` may be the sheet's row count, the line under its last row.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
pub struct BorderRegion {
    pub range: Range,
    pub border: Border,
}

/// Marked horizontal and vertical lines, as rectangles that do not overlap.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
pub struct BorderRegions {
    pub horizontal: Vec<BorderRegion>,
    pub vertical: Vec<BorderRegion>,
}

/// Marked horizontal and vertical edges, each ordered by row then column.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
pub struct BorderLines {
    pub horizontal: Vec<BorderEdge>,
    pub vertical: Vec<BorderEdge>,
}

impl BorderPatch {
    pub(crate) fn normalize(&mut self) -> Result<(), Error> {
        for side in [
            &mut self.top,
            &mut self.bottom,
            &mut self.left,
            &mut self.right,
            &mut self.inner_horizontal,
            &mut self.inner_vertical,
        ] {
            if let Change::Set(border) = side {
                normalize_color(&mut border.color)?;
            }
        }
        Ok(())
    }

    pub(crate) fn horizontal(&self, range: Range) -> impl Iterator<Item = LineEdit<'_>> {
        lines(range, &self.top, &self.bottom, &self.inner_horizontal)
    }

    pub(crate) fn vertical(&self, range: Range) -> impl Iterator<Item = LineEdit<'_>> {
        lines(
            range.transpose(),
            &self.left,
            &self.right,
            &self.inner_vertical,
        )
        .map(|edit| LineEdit {
            edges: edit.edges.transpose(),
            last_row: edit.last_col,
            last_col: edit.last_row,
            change: edit.change,
        })
    }
}

#[derive(Clone, Copy)]
pub(crate) struct LineEdit<'a> {
    pub(crate) edges: Range,
    // Last cell addressed by the line (not an edge coordinate).
    pub(crate) last_row: u32,
    pub(crate) last_col: u32,
    pub(crate) change: &'a Change<Border>,
}

fn lines<'a>(
    range: Range,
    top: &'a Change<Border>,
    bottom: &'a Change<Border>,
    inner: &'a Change<Border>,
) -> impl Iterator<Item = LineEdit<'a>> {
    let edit = move |from, to, last_row, change| LineEdit {
        edges: Range {
            start_row: from,
            end_row: to,
            ..range
        },
        last_row,
        last_col: range.end_col,
        change,
    };
    let first = range.start_row;
    let last = range.end_row;
    [
        Some(edit(first, first, first, top)),
        Some(edit(last + 1, last + 1, last, bottom)),
        (first < last).then(|| edit(first + 1, last, last, inner)),
    ]
    .into_iter()
    .flatten()
    .filter(|edit| !edit.change.is_keep())
}
