//! Charts: objects floating over a sheet, anchored at a cell, drawing data from ranges of the
//! workbook. The engine keeps their spec and resolves their data (`chartData`); the app draws.

use serde::{Deserialize, Serialize};

use super::{check_id, value_text};
use crate::format::normalize_color;
use crate::{CellRef, Error, NumberFormat, NumberFormatKind, Range, Value, Workbook};

/// A chart on a sheet.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Chart {
    /// Unique among the workbook's charts.
    pub id: String,
    pub spec: ChartSpec,
    /// Where its top-left corner is.
    pub anchor: ChartAnchor,
    /// In pixels.
    pub width: u32,
    /// In pixels.
    pub height: u32,
    /// Its place in the sheet's one stack of charts and drawings (see
    /// [`Workbook::object_order`]): higher is in front. Set by the workbook.
    #[serde(default, skip_serializing_if = "crate::insert::is_ground")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub z: u32,
}

/// Where a chart's top-left corner is: `dx` and `dy` pixels right of and below the top-left
/// corner of the cell at `row`, `col`. It moves with that cell when rows and columns are
/// inserted or deleted; when the cell is deleted, it goes to the first row (or column) after
/// the deleted ones.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ChartAnchor {
    #[serde(deserialize_with = "crate::op::whole_number")]
    pub row: u32,
    #[serde(deserialize_with = "crate::op::whole_number")]
    pub col: u32,
    #[serde(deserialize_with = "crate::op::whole_number")]
    pub dx: u32,
    #[serde(deserialize_with = "crate::op::whole_number")]
    pub dy: u32,
}

/// What a chart shows and how, as Sheets' chart editor sets it.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ChartSpec {
    pub kind: ChartKind,
    /// For column, bar, area and line charts: none, stacked, or stacked to 100%.
    #[serde(default)]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub stacking: Stacking,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub title: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub subtitle: Option<String>,
    /// The horizontal axis's title (for a bar chart, the axis of the labels is vertical).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub x_axis_title: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub y_axis_title: Option<String>,
    #[serde(default)]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub legend: LegendPosition,
    /// The labels (Sheets' X-axis, a pie's slices; a scatter chart's x values), one row or
    /// one column of cells.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub labels: Option<DataRange>,
    /// The series, each one row or one column of cells. A pie or doughnut draws the first.
    pub series: Vec<ChartSeries>,
    /// Sheets' "Use row 1 as headers": the first cell of each range is a header, not data;
    /// a series' header is its name.
    #[serde(default)]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub header: bool,
    /// Sheets' "Plot hidden data": without it, rows and columns hidden (by hand or by the
    /// sheet's filter) are left out of the data.
    #[serde(default)]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub include_hidden: bool,
    /// The chart's background, `#rrggbb`; white when absent.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub background: Option<String>,
    /// The font of all the chart's text; the app's when absent.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub font: Option<String>,
    /// The colour of the chart's border, `#rrggbb`; none when absent.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub border: Option<String>,
    /// The axis along the bottom: the labels' (a bar chart's values, a scatter chart's x).
    #[serde(default, skip_serializing_if = "AxisOptions::is_default")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub horizontal_axis: AxisOptions,
    /// The axis on the left: the values' (a bar chart's labels).
    #[serde(default, skip_serializing_if = "AxisOptions::is_default")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub vertical_axis: AxisOptions,
    /// The axis on the right, of the series drawn against it.
    #[serde(default, skip_serializing_if = "AxisOptions::is_default")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub right_vertical_axis: AxisOptions,
    /// What a pie's slices are labelled with.
    #[serde(default, skip_serializing_if = "PieLabel::is_default")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub pie_label: PieLabel,
    /// The hole of a pie, as a percentage of its radius: 0 for none. Absent, a doughnut's is
    /// 50 and a pie's 0.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub hole: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub insert_options: Option<Box<crate::ChartOptions>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub appearance: Option<Box<ChartAppearance>>,
}

#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ChartAppearance {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub alt_text: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub title_position: Option<ChartTitlePosition>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub title_text: Option<ChartTextStyle>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub legend_text: Option<ChartTextStyle>,
    #[serde(default, skip_serializing_if = "is_false")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub data_table: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub gap_width: Option<u32>,
}

#[derive(Debug, Clone, PartialEq, Eq, Copy, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase")]
pub enum ChartTitlePosition {
    None,
    Above,
    Overlay,
}

#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ChartTextStyle {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub size: Option<u32>,
    #[serde(default, skip_serializing_if = "is_false")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub bold: bool,
    #[serde(default, skip_serializing_if = "is_false")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub italic: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub color: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Copy, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase")]
pub enum ChartTickPosition {
    None,
    Inside,
    Outside,
    Cross,
}

/// The options of one axis, as Sheets' Customize tab has them for the horizontal and vertical
/// axis and for their gridlines and ticks. The defaults draw it as Sheets does.
#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[allow(
    clippy::struct_excessive_bools,
    reason = "Axis visibility, labels, scale and direction are independent workbook settings"
)]
pub struct AxisOptions {
    #[serde(default, skip_serializing_if = "is_false")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub hidden: bool,
    /// For an axis of values: where it starts, instead of a round number below the data.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub min: Option<f64>,
    /// For an axis of values: where it ends.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub max: Option<f64>,
    /// For an axis of values: powers of ten apart instead of evenly.
    #[serde(default, skip_serializing_if = "is_false")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub log_scale: bool,
    /// How its labels show their numbers; the data's format when absent.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub format: Option<NumberFormat>,
    /// Drawn the other way: values from the top (or the right), labels from the last.
    #[serde(default, skip_serializing_if = "is_false")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub reverse: bool,
    /// Without its labels.
    #[serde(default, skip_serializing_if = "is_false")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub hide_labels: bool,
    /// Its gridlines and ticks.
    #[serde(default, skip_serializing_if = "Gridlines::is_default")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub gridlines: Gridlines,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub appearance: Option<Box<ChartAxisAppearance>>,
}

/// Optional sizing, ticks and label formatting for one axis.
#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ChartAxisAppearance {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub major_unit: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub minor_unit: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub crosses_at: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub major_ticks: Option<ChartTickPosition>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub minor_ticks: Option<ChartTickPosition>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub text: Option<ChartTextStyle>,
}

/// An axis's gridlines and tick marks, as Sheets' "Gridlines and ticks".
#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Gridlines {
    /// The major gridlines: absent, an axis of values has them and an axis of labels not.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub major: Option<bool>,
    /// `#rrggbb`; a light grey when absent.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub major_color: Option<String>,
    /// Minor gridlines, between the major ones.
    #[serde(default, skip_serializing_if = "is_false")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub minor: bool,
    /// `#rrggbb`; a lighter grey when absent.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub minor_color: Option<String>,
    /// How many minor gridlines between two major ones, 1 to 10; 1 when absent.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub minor_count: Option<u32>,
    /// Tick marks at the major gridlines, outside the plot.
    #[serde(default, skip_serializing_if = "is_false")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub major_ticks: bool,
    /// Tick marks at the minor gridlines.
    #[serde(default, skip_serializing_if = "is_false")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub minor_ticks: bool,
}

impl Gridlines {
    fn is_default(&self) -> bool {
        *self == Self::default()
    }

    fn normalize(&mut self) -> Result<(), Error> {
        if self.minor_count.is_some_and(|n| !(1..=10).contains(&n)) {
            return Err(Error::InvalidChart(
                "an axis has 1 to 10 minor gridlines between two major ones",
            ));
        }
        for color in [&mut self.major_color, &mut self.minor_color]
            .into_iter()
            .flatten()
        {
            normalize_color(color)?;
        }
        Ok(())
    }
}

#[allow(clippy::trivially_copy_pass_by_ref)] // serde's skip_serializing_if passes a reference
fn is_false(value: &bool) -> bool {
    !*value
}

impl ChartTextStyle {
    fn normalize(&mut self) -> Result<(), Error> {
        if self.size.is_some_and(|size| !(6..=72).contains(&size)) {
            return Err(Error::InvalidChart("chart text size is 6 to 72 pixels"));
        }
        if let Some(color) = &mut self.color {
            normalize_color(color)?;
        }
        Ok(())
    }
}

impl AxisOptions {
    fn is_default(&self) -> bool {
        *self == Self::default()
    }

    fn normalize(&mut self) -> Result<(), Error> {
        if [self.min, self.max]
            .into_iter()
            .flatten()
            .any(|v| !v.is_finite())
        {
            return Err(Error::InvalidChart("an axis's ends are numbers"));
        }
        if let (Some(min), Some(max)) = (self.min, self.max)
            && min >= max
        {
            return Err(Error::InvalidChart(
                "an axis's minimum is below its maximum",
            ));
        }
        if self.log_scale && [self.min, self.max].into_iter().flatten().any(|v| v <= 0.0) {
            return Err(Error::InvalidChart("a log scale's ends are above zero"));
        }
        if let Some(format) = &self.format {
            check_number_format(format)?;
        }
        if let Some(appearance) = &mut self.appearance {
            appearance.normalize()?;
        }
        self.gridlines.normalize()
    }
}

impl ChartAxisAppearance {
    fn normalize(&mut self) -> Result<(), Error> {
        if [self.major_unit, self.minor_unit]
            .into_iter()
            .flatten()
            .any(|unit| !unit.is_finite() || unit <= 0.0)
        {
            return Err(Error::InvalidChart("an axis unit is a positive number"));
        }
        if self.crosses_at.is_some_and(|cross| !cross.is_finite()) {
            return Err(Error::InvalidChart("an axis crossing is a number"));
        }
        if let Some(text) = &mut self.text {
            text.normalize()?;
        }
        Ok(())
    }
}

fn check_number_format(format: &NumberFormat) -> Result<(), Error> {
    if format.kind == NumberFormatKind::Custom && format.pattern.is_none() {
        return Err(Error::InvalidChart(
            "a custom number format needs a pattern",
        ));
    }
    Ok(())
}

/// What a pie's slices are labelled with, as Sheets' "Slice label".
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase")]
pub enum PieLabel {
    None,
    /// Its share of the whole, as Sheets labels a new pie.
    #[default]
    Percent,
    /// Its value.
    Value,
    /// Its label.
    Label,
}

impl PieLabel {
    #[allow(clippy::trivially_copy_pass_by_ref)] // serde's skip_serializing_if passes a reference
    fn is_default(&self) -> bool {
        *self == Self::default()
    }
}

/// The shape of a series' points.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase")]
pub enum PointShape {
    Circle,
    Triangle,
    Square,
    Diamond,
    Star,
    Polygon,
}

/// A series' data labels: each value written by its mark.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DataLabels {
    #[serde(default)]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub position: LabelPosition,
    /// How the values are written; the data's format when absent.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub format: Option<NumberFormat>,
    /// `#rrggbb`; the chart's text colour when absent.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub color: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub text: Option<ChartTextStyle>,
}

/// Where a data label is, by its mark: the first five for columns and bars, Auto, Center and
/// the last four for points.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase")]
pub enum LabelPosition {
    #[default]
    Auto,
    Center,
    InsideEnd,
    InsideBase,
    OutsideEnd,
    Above,
    Below,
    Left,
    Right,
}

/// The curve a trendline fits to a series.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase")]
pub enum TrendlineKind {
    Linear,
    Exponential,
    Polynomial,
    Logarithmic,
    Power,
    MovingAverage,
}

/// A series' trendline, fitted to its points as Sheets fits it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Trendline {
    pub kind: TrendlineKind,
    /// For a polynomial: its degree, 2 to 10; 2 when absent.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub degree: Option<u32>,
    /// For a moving average: how many points it averages, 2 to 10; 2 when absent.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub period: Option<u32>,
    /// `#rrggbb`; the series' when absent.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub color: Option<String>,
    /// In pixels, 1 to 32; 2 when absent.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub width: Option<u32>,
}

/// Sheets' common chart types.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase")]
pub enum ChartKind {
    Column,
    Bar,
    Line,
    Area,
    Pie,
    Doughnut,
    Scatter,
    Bubble,
    Histogram,
    Pareto,
    BoxAndWhisker,
    Treemap,
    Sunburst,
    Waterfall,
    Radar,
    Funnel,
    /// Each series a column, line or area (see [`ChartSeries::kind`]).
    Combo,
}

/// How a chart's series stack.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase")]
pub enum Stacking {
    #[default]
    None,
    Stacked,
    /// Stacked, each label's total drawn as 100%.
    Percent,
}

/// Where the legend is.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase")]
pub enum LegendPosition {
    #[default]
    Auto,
    Top,
    Bottom,
    Left,
    Right,
    Inside,
    None,
}

/// How a combo chart draws one series.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase")]
pub enum SeriesKind {
    Column,
    Line,
    Area,
}

/// Cells of a sheet in the workbook (not necessarily the chart's).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DataRange {
    /// The sheet's ID.
    pub sheet: String,
    pub range: Range,
}

/// One series of a chart.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ChartSeries {
    pub range: DataRange,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub name: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub outline: Option<String>,
    /// `#rrggbb`; the app's palette when absent.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub color: Option<String>,
    /// For a combo chart: how this series is drawn. Absent, the first series is columns and
    /// the others lines, as in Sheets.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub kind: Option<SeriesKind>,
    /// Drawn against an axis on the right.
    #[serde(default)]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub right_axis: bool,
    /// A line's (or an area's outline) thickness in pixels, 0 to 32; 2 when absent.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub line_width: Option<u32>,
    /// The size of its points in pixels, 0 to 64; absent, a scatter chart's are 7 and a
    /// line's are not drawn.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub point_size: Option<u32>,
    /// Circles when absent.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub point_shape: Option<PointShape>,
    /// Its values written by its marks; none when absent.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub data_labels: Option<DataLabels>,
    /// None when absent.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub trendline: Option<Trendline>,
}

impl ChartSeries {
    fn normalize(&mut self) -> Result<(), Error> {
        if self
            .name
            .as_ref()
            .is_some_and(|name| name.chars().count() > MAX_TITLE_LEN)
        {
            return Err(Error::InvalidChart(
                "a series name is at most 1000 characters",
            ));
        }
        for color in [&mut self.color, &mut self.outline].into_iter().flatten() {
            normalize_color(color)?;
        }
        if let Some(text) = self
            .data_labels
            .as_mut()
            .and_then(|labels| labels.text.as_mut())
        {
            text.normalize()?;
        }
        if self.line_width.is_some_and(|w| w > 32) {
            return Err(Error::InvalidChart("a line is 0 to 32 pixels thick"));
        }
        if self.point_size.is_some_and(|w| w > 64) {
            return Err(Error::InvalidChart("a point is 0 to 64 pixels across"));
        }
        if let Some(labels) = &mut self.data_labels {
            if let Some(format) = &labels.format {
                check_number_format(format)?;
            }
            if let Some(color) = &mut labels.color {
                normalize_color(color)?;
            }
        }
        if let Some(trend) = &mut self.trendline {
            if trend.degree.is_some_and(|d| !(2..=10).contains(&d)) {
                return Err(Error::InvalidChart("a polynomial's degree is 2 to 10"));
            }
            if trend.period.is_some_and(|p| !(2..=10).contains(&p)) {
                return Err(Error::InvalidChart("a moving average is of 2 to 10 points"));
            }
            if trend.width.is_some_and(|w| !(1..=32).contains(&w)) {
                return Err(Error::InvalidChart("a trendline is 1 to 32 pixels thick"));
            }
            if let Some(color) = &mut trend.color {
                normalize_color(color)?;
            }
        }
        Ok(())
    }
}

/// A chart's data, read from the workbook: what the app draws.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase")]
pub struct ChartData {
    /// One per point, as text: the labels' cells, or 1, 2, 3... when the chart has none.
    pub labels: Vec<String>,
    /// One per point: the labels' cells that are numbers (a scatter chart's x values).
    pub x: Vec<Option<f64>>,
    pub series: Vec<SeriesData>,
}

/// One series' data. Its values line up with the labels.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase")]
pub struct SeriesData {
    /// Its header, with `header`; absent otherwise.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub name: Option<String>,
    /// One per point: the cell's number, or `null` for a cell that is not a number (a gap).
    pub values: Vec<Option<f64>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub color: Option<String>,
    /// For a combo chart, how it is drawn (decided, never absent); absent for the others.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub kind: Option<SeriesKind>,
    pub right_axis: bool,
}

/// The largest chart, in pixels either way.
const MAX_CHART_SIZE: u32 = 10_000;
/// The most series a chart has.
const MAX_SERIES: usize = 256;
/// The longest title a chart keeps.
const MAX_TITLE_LEN: usize = 1000;
/// The longest name of a chart's font.
const MAX_FONT_LEN: usize = 100;

impl ChartSpec {
    pub(crate) fn normalize(&mut self, workbook: &Workbook) -> Result<(), Error> {
        for title in [
            &self.title,
            &self.subtitle,
            &self.x_axis_title,
            &self.y_axis_title,
        ]
        .into_iter()
        .flatten()
        {
            if title.chars().count() > MAX_TITLE_LEN {
                return Err(Error::InvalidChart(
                    "a chart's title is at most 1000 characters",
                ));
            }
        }
        if self.series.len() > MAX_SERIES {
            return Err(Error::InvalidChart("a chart has at most 256 series"));
        }
        if let Some(labels) = &self.labels {
            check_data_range(workbook, labels)?;
        }
        for series in &mut self.series {
            check_data_range(workbook, &series.range)?;
            series.normalize()?;
        }
        for color in [&mut self.background, &mut self.border]
            .into_iter()
            .flatten()
        {
            normalize_color(color)?;
        }
        if let Some(font) = &self.font
            && (font.trim().is_empty() || font.chars().count() > MAX_FONT_LEN)
        {
            return Err(Error::InvalidChart(
                "a chart's font is named, in at most 100 characters",
            ));
        }
        for axis in [
            &mut self.horizontal_axis,
            &mut self.vertical_axis,
            &mut self.right_vertical_axis,
        ] {
            axis.normalize()?;
        }
        if let Some(options) = &mut self.insert_options {
            options.normalize(workbook)?;
        }
        if let Some(appearance) = &mut self.appearance {
            if appearance.gap_width.is_some_and(|gap| gap > 500) {
                return Err(Error::InvalidChart("gap width is 0 to 500%"));
            }
            if appearance
                .alt_text
                .as_ref()
                .is_some_and(|text| text.chars().count() > MAX_TITLE_LEN)
            {
                return Err(Error::InvalidChart(
                    "chart alt text is at most 1000 characters",
                ));
            }
            for text in [&mut appearance.title_text, &mut appearance.legend_text]
                .into_iter()
                .flatten()
            {
                text.normalize()?;
            }
        }
        if self.hole.is_some_and(|h| h > 90) {
            return Err(Error::InvalidChart("a pie's hole is 0 to 90% of it"));
        }
        Ok(())
    }
}

pub(crate) fn check_data_range(workbook: &Workbook, data: &DataRange) -> Result<(), Error> {
    workbook.sheet(&data.sheet)?;
    data.range.check()?;
    let r = data.range;
    if r.start_row != r.end_row && r.start_col != r.end_col {
        return Err(Error::InvalidChart(
            "a chart's range is one row or one column of cells",
        ));
    }
    Ok(())
}

fn check_place(
    workbook: &Workbook,
    sheet: usize,
    anchor: ChartAnchor,
    width: u32,
    height: u32,
) -> Result<(), Error> {
    if !workbook.sheets[sheet].bounds().has(CellRef {
        row: anchor.row,
        col: anchor.col,
    }) {
        return Err(Error::Bounds(
            "a chart's anchor must be a cell of the sheet",
        ));
    }
    if !(1..=MAX_CHART_SIZE).contains(&width) || !(1..=MAX_CHART_SIZE).contains(&height) {
        return Err(Error::InvalidChart(
            "a chart is 1 to 10000 pixels wide and high",
        ));
    }
    if anchor.dx > MAX_CHART_SIZE || anchor.dy > MAX_CHART_SIZE {
        return Err(Error::InvalidChart(
            "a chart's offset from its cell is at most 10000 pixels",
        ));
    }
    Ok(())
}

/// Where a chart is: its sheet and its place in the sheet's charts.
#[derive(Clone, Copy)]
struct Found {
    sheet: usize,
    chart: usize,
}

impl Workbook {
    fn find_chart(&self, id: &str) -> Result<Found, Error> {
        self.sheets
            .iter()
            .enumerate()
            .find_map(|(sheet, data)| {
                data.objects
                    .charts
                    .iter()
                    .position(|c| c.id == id)
                    .map(|chart| Found { sheet, chart })
            })
            .ok_or_else(|| Error::UnknownObject {
                kind: "chart",
                id: id.to_owned(),
            })
    }

    pub(crate) fn check_new_chart_id(&self, id: &str) -> Result<(), Error> {
        check_id(id)?;
        if self.find_chart(id).is_ok() {
            return Err(Error::DuplicateId {
                kind: "chart",
                id: id.to_owned(),
            });
        }
        Ok(())
    }

    pub(super) fn add_chart(&mut self, sheet: &str, mut chart: Chart) -> Result<(), Error> {
        let index = self.sheet_index(sheet)?;
        self.check_new_chart_id(&chart.id)?;
        chart.spec.normalize(self)?;
        check_place(self, index, chart.anchor, chart.width, chart.height)?;
        chart.z = self.top_z(index);
        self.sheets[index].objects.charts.push(chart);
        Ok(())
    }

    pub(super) fn update_chart(&mut self, id: &str, mut spec: ChartSpec) -> Result<(), Error> {
        let found = self.find_chart(id)?;
        spec.normalize(self)?;
        self.sheets[found.sheet].objects.charts[found.chart].spec = spec;
        Ok(())
    }

    pub(super) fn move_chart(
        &mut self,
        id: &str,
        anchor: ChartAnchor,
        width: u32,
        height: u32,
    ) -> Result<(), Error> {
        let found = self.find_chart(id)?;
        check_place(self, found.sheet, anchor, width, height)?;
        let chart = &mut self.sheets[found.sheet].objects.charts[found.chart];
        chart.anchor = anchor;
        chart.width = width;
        chart.height = height;
        Ok(())
    }

    pub(super) fn remove_chart(&mut self, id: &str) -> Result<(), Error> {
        let found = self.find_chart(id)?;
        self.sheets[found.sheet].objects.charts.remove(found.chart);
        Ok(())
    }

    /// The charts on a sheet, bottom to top (see [`Workbook::object_order`] for their place
    /// among the sheet's drawings).
    ///
    /// # Errors
    ///
    /// [`Error::UnknownSheet`] when no sheet has the ID.
    pub fn charts(&self, sheet: &str) -> Result<Vec<Chart>, Error> {
        Ok(self.sheet(sheet)?.objects.charts.clone())
    }

    /// A chart's data, read from the cells' current values: its labels and each series'
    /// values, lined up, so that the app only draws them.
    ///
    /// # Errors
    ///
    /// [`Error::UnknownSheet`] when no sheet has the ID, [`Error::UnknownObject`] when no chart
    /// on it has `id`.
    pub fn chart_data(&self, sheet: &str, id: &str) -> Result<ChartData, Error> {
        let index = self.sheet_index(sheet)?;
        let chart = self.sheets[index]
            .objects
            .charts
            .iter()
            .find(|c| c.id == id)
            .ok_or_else(|| Error::UnknownObject {
                kind: "chart",
                id: id.to_owned(),
            })?;
        let spec = &chart.spec;
        let read = |data: &DataRange| -> (Option<Value>, Vec<Value>) {
            let mut values = self.range_values(data, spec.include_hidden);
            let header = (spec.header && !values.is_empty()).then(|| values.remove(0));
            (header, values)
        };
        let labels = spec.labels.as_ref().map(|data| read(data).1);
        let series: Vec<_> = spec.series.iter().map(|s| (s, read(&s.range))).collect();
        let points = labels
            .iter()
            .map(Vec::len)
            .chain(series.iter().map(|(_, (_, values))| values.len()))
            .max()
            .unwrap_or(0);
        let number = |v: Option<&Value>| match v {
            Some(Value::Number(n)) => Some(*n),
            _ => None,
        };
        let text_categories = spec.kind == ChartKind::Scatter
            && labels
                .as_ref()
                .is_some_and(|labels| labels.iter().any(|value| matches!(value, Value::Text(_))));
        Ok(ChartData {
            labels: (0..points)
                .map(|i| match &labels {
                    Some(labels) => labels.get(i).map(value_text).unwrap_or_default(),
                    None => (i + 1).to_string(),
                })
                .collect(),
            x: (0..points)
                .map(|i| match &labels {
                    Some(labels) if !text_categories => number(labels.get(i)),
                    _ => Some(f64::from((i + 1) as u32)),
                })
                .collect(),
            series: series
                .iter()
                .enumerate()
                .map(|(i, (s, (header, values)))| SeriesData {
                    name: s.name.clone().or_else(|| header.as_ref().map(value_text)),
                    values: (0..points).map(|p| number(values.get(p))).collect(),
                    color: s.color.clone(),
                    kind: (spec.kind == ChartKind::Combo).then(|| {
                        s.kind.unwrap_or(if i == 0 {
                            SeriesKind::Column
                        } else {
                            SeriesKind::Line
                        })
                    }),
                    right_axis: s.right_axis,
                })
                .collect(),
        })
    }

    /// The values of a one-row or one-column range, in order, without the hidden rows (or
    /// columns) unless `include_hidden`. Empty when its sheet is gone.
    pub(crate) fn range_values(&self, data: &DataRange, include_hidden: bool) -> Vec<Value> {
        let Ok(sheet) = self.sheet_index(&data.sheet) else {
            return Vec::new();
        };
        let layout = &self.sheets[sheet];
        // Cells past the sheet's end are empty, and whole columns read only their used rows.
        let Some(r) = data.range.intersection(layout.bounds()) else {
            return Vec::new();
        };
        let r = self.clip_whole(sheet, r);
        let filtered = if include_hidden {
            Vec::new()
        } else {
            self.filtered_rows(&data.sheet).unwrap_or_default()
        };
        let vertical = r.start_col == r.end_col && r.start_row != r.end_row;
        let cells: Vec<CellRef> = if vertical {
            (r.start_row..=r.end_row)
                .filter(|&row| {
                    include_hidden
                        || !(layout.rows.is_hidden(row) || filtered.binary_search(&row).is_ok())
                })
                .map(|row| CellRef {
                    row,
                    col: r.start_col,
                })
                .collect()
        } else {
            (r.start_col..=r.end_col)
                .filter(|&col| include_hidden || !layout.columns.is_hidden(col))
                .map(|col| CellRef {
                    row: r.start_row,
                    col,
                })
                .collect()
        };
        cells
            .into_iter()
            .map(|at| self.value_at(sheet, at))
            .collect()
    }
}
