use std::collections::{BTreeMap, BTreeSet};

use serde::{Deserialize, Serialize};

use crate::objects::value_text;
use crate::{CellRef, ChartAnchor, Error, Range, Value, Workbook};

use super::drawing::check_anchor;
use super::pivot_values::contextual_values;
use super::{MAX_CELLS, arm_id, unknown};

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
pub enum PivotSource {
    Range { sheet: String, range: Range },
    Table { table: String },
    Missing,
}

impl PivotSource {
    fn from_json_str(raw: &str) -> Result<Self, serde_json::Error> {
        let obj = usual_base::de::scan_object(raw)?;
        let kind = obj
            .kind()
            .ok_or_else(|| usual_base::de::missing_field("type"))?;
        match kind.as_str() {
            "range" => usual_base::de_map!(
                obj,
                Self,
                deny("type"),
                { req "sheet" => sheet: String, req "range" => range: Range },
                Self::Range { sheet, range }
            ),
            "table" => usual_base::de_map!(
                obj,
                Self,
                deny("type"),
                { req "table" => table: String },
                Self::Table { table }
            ),
            "missing" => usual_base::de_map!(obj, Self, deny("type"), {}, Self::Missing),
            other => Err(serde::de::Error::unknown_variant(
                other,
                &["range", "table", "missing"],
            )),
        }
    }
}

impl<'de> Deserialize<'de> for PivotSource {
    fn deserialize<D: serde::Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        usual_base::de::from_raw(d, Self::from_json_str)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase")]
pub enum PivotAggregate {
    Sum,
    Count,
    CountNumbers,
    Average,
    Min,
    Max,
    Product,
    StandardDeviation,
    StandardDeviationPopulation,
    Variance,
    VariancePopulation,
}

/// Excel's Show Values As: a measure's numbers as they are, or as a fraction of a total.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase")]
pub enum PivotShowAs {
    /// No Calculation.
    #[default]
    Normal,
    PercentOfGrandTotal,
    PercentOfColumnTotal,
    PercentOfRowTotal,
    PercentOf,
    PercentOfParentRowTotal,
    PercentOfParentColumnTotal,
    PercentOfParentTotal,
    DifferenceFrom,
    PercentDifferenceFrom,
    RunningTotalIn,
    PercentRunningTotalIn,
    RankSmallestToLargest,
    RankLargestToSmallest,
    Index,
}

impl PivotShowAs {
    #[allow(clippy::trivially_copy_pass_by_ref)]
    fn is_normal(&self) -> bool {
        *self == Self::Normal
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PivotMeasure {
    pub field: u32,
    pub aggregate: PivotAggregate,
    #[serde(default, skip_serializing_if = "PivotShowAs::is_normal")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub show_as: PivotShowAs,
    #[serde(rename = "baseField", default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub base_field: Option<u32>,
    #[serde(rename = "baseItem", default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub base_item: Option<String>,
    /// Value Field Settings' Custom Name; without it, Excel's "Sum of Sales".
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub name: Option<String>,
}

/// How the row items are ordered, among those with the same outer item.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PivotSort {
    /// By this measure's totals (an index into the measures); without it, by the labels.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub measure: Option<u32>,
    pub descending: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(deny_unknown_fields)]
pub struct PivotFilter {
    pub field: u32,
    pub selected: Vec<Value>,
}

/// Excel's Top 10 counts items, a percent of the total, or items up to a sum.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase")]
pub enum PivotTopBy {
    Items,
    Percent,
    Sum,
}

/// What a value filter keeps: the items whose value of its value field passes.
#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
pub enum PivotValueCondition {
    Equal {
        value: f64,
    },
    NotEqual {
        value: f64,
    },
    Greater {
        value: f64,
    },
    GreaterOrEqual {
        value: f64,
    },
    Less {
        value: f64,
    },
    LessOrEqual {
        value: f64,
    },
    /// From `from` to `to`, both kept, in either order.
    Between {
        from: f64,
        to: f64,
    },
    NotBetween {
        from: f64,
        to: f64,
    },
    /// Excel's Top 10: the `count` largest items (or smallest, with `bottom`), the largest items
    /// making up `count` percent of their total, or up to a sum of `count`.
    Top {
        count: f64,
        by: PivotTopBy,
        bottom: bool,
    },
}

impl PivotValueCondition {
    fn from_json_str(raw: &str) -> Result<Self, serde_json::Error> {
        let obj = usual_base::de::scan_object(raw)?;
        let kind = obj
            .kind()
            .ok_or_else(|| usual_base::de::missing_field("type"))?;
        match kind.as_str() {
            "equal" => {
                usual_base::de_map!(obj, Self, deny("type"), { req "value" => value: f64 }, Self::Equal { value })
            }
            "notEqual" => {
                usual_base::de_map!(obj, Self, deny("type"), { req "value" => value: f64 }, Self::NotEqual { value })
            }
            "greater" => {
                usual_base::de_map!(obj, Self, deny("type"), { req "value" => value: f64 }, Self::Greater { value })
            }
            "greaterOrEqual" => {
                usual_base::de_map!(obj, Self, deny("type"), { req "value" => value: f64 }, Self::GreaterOrEqual { value })
            }
            "less" => {
                usual_base::de_map!(obj, Self, deny("type"), { req "value" => value: f64 }, Self::Less { value })
            }
            "lessOrEqual" => {
                usual_base::de_map!(obj, Self, deny("type"), { req "value" => value: f64 }, Self::LessOrEqual { value })
            }
            "between" => {
                usual_base::de_map!(obj, Self, deny("type"), { req "from" => from: f64, req "to" => to: f64 }, Self::Between { from, to })
            }
            "notBetween" => {
                usual_base::de_map!(obj, Self, deny("type"), { req "from" => from: f64, req "to" => to: f64 }, Self::NotBetween { from, to })
            }
            "top" => usual_base::de_map!(
                obj,
                Self,
                deny("type"),
                { req "count" => count: f64, req "by" => by: PivotTopBy, req "bottom" => bottom: bool },
                Self::Top { count, by, bottom }
            ),
            other => Err(serde::de::Error::unknown_variant(
                other,
                &[
                    "equal",
                    "notEqual",
                    "greater",
                    "greaterOrEqual",
                    "less",
                    "lessOrEqual",
                    "between",
                    "notBetween",
                    "top",
                ],
            )),
        }
    }
}

impl<'de> Deserialize<'de> for PivotValueCondition {
    fn deserialize<D: serde::Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        usual_base::de::from_raw(d, Self::from_json_str)
    }
}

/// Excel's Value Filters, on a row or column field: its items (within each item around them)
/// whose value of a value field fails the condition are left out of the report, its totals too.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(deny_unknown_fields)]
pub struct PivotValueFilter {
    /// The row or column field it is on.
    pub field: u32,
    /// The value field it reads: an index into the measures.
    pub measure: u32,
    pub condition: PivotValueCondition,
}

impl PivotValueCondition {
    fn numbers(self) -> Vec<f64> {
        match self {
            Self::Equal { value }
            | Self::NotEqual { value }
            | Self::Greater { value }
            | Self::GreaterOrEqual { value }
            | Self::Less { value }
            | Self::LessOrEqual { value } => vec![value],
            Self::Between { from, to } | Self::NotBetween { from, to } => vec![from, to],
            Self::Top { count, .. } => vec![count],
        }
    }

    /// Whether a value passes a comparing condition; a missing value passes none but Does Not
    /// Equal and Not Between, as Excel's.
    fn passes(self, value: Option<f64>) -> bool {
        let Some(v) = value else {
            return matches!(self, Self::NotEqual { .. } | Self::NotBetween { .. });
        };
        let within = |from: f64, to: f64| from.min(to) <= v && v <= from.max(to);
        match self {
            Self::Equal { value } => same(v, value),
            Self::NotEqual { value } => !same(v, value),
            Self::Greater { value } => v > value,
            Self::GreaterOrEqual { value } => v >= value,
            Self::Less { value } => v < value,
            Self::LessOrEqual { value } => v <= value,
            Self::Between { from, to } => within(from, to),
            Self::NotBetween { from, to } => !within(from, to),
            Self::Top { .. } => true,
        }
    }
}

/// Whether two numbers are equal but for the last digit's rounding, as sums of decimals are.
fn same(a: f64, b: f64) -> bool {
    (a - b).abs() <= f64::EPSILON * a.abs().max(b.abs()).max(1.0)
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase")]
pub enum PivotLayout {
    Compact,
    Outline,
    Tabular,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase")]
pub enum PivotSubtotals {
    Top,
    Bottom,
    None,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase")]
pub enum TimelinePeriod {
    Years,
    Quarters,
    Months,
    Days,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[derive(Default)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PivotDesign {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub layout: Option<PivotLayout>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub indent: Option<u8>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub subtotals: Option<PivotSubtotals>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub style: Option<crate::TableStylePreset>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub grand_rows: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub grand_columns: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub blank_rows: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub repeat_labels: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub field_headers: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub expand_buttons: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub row_headers: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub column_headers: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub banded_rows: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub banded_columns: Option<bool>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Timeline {
    pub period: TimelinePeriod,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub days: Option<[i32; 2]>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(deny_unknown_fields)]
pub struct PivotTable {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub name: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub design: Option<PivotDesign>,
    pub id: String,
    pub anchor: CellRef,
    pub source: PivotSource,
    pub rows: Vec<u32>,
    pub columns: Vec<u32>,
    pub measures: Vec<PivotMeasure>,
    pub filters: Vec<PivotFilter>,
    #[serde(
        rename = "labelFilters",
        default,
        skip_serializing_if = "Vec::is_empty"
    )]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub label_filters: Vec<PivotFilter>,
    /// Without it, the row items are in Excel's order: by label, ascending, (blank) last.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub sort: Option<PivotSort>,
    /// At most one for each row or column field.
    #[serde(
        rename = "valueFilters",
        default,
        skip_serializing_if = "Vec::is_empty"
    )]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub value_filters: Vec<PivotValueFilter>,
}

/// A line of the report's rows in Excel's compact layout: an outer item with its subtotals,
/// then the items inside it, one level deeper.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase")]
pub struct PivotRowItem {
    /// 0 for the first row field's items.
    pub depth: u32,
    pub label: Value,
    /// As a row of `PivotData::values`: for each column group, each measure.
    pub values: Vec<Option<f64>>,
    /// For each measure, the item's total across the columns.
    pub totals: Vec<Option<f64>>,
    /// An item of the last row field, with nothing inside it.
    pub leaf: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(deny_unknown_fields)]
pub struct Slicer {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub timeline: Option<Timeline>,
    pub id: String,
    /// The pivot tables it filters; empty when it filters a table.
    pub pivots: Vec<String>,
    /// The table whose rows it filters, as Excel's table slicer; then `field` is the table's
    /// column, and `pivots` is empty.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub table: Option<String>,
    pub field: u32,
    pub selected: Vec<Value>,
    pub anchor: ChartAnchor,
    pub width: u32,
    pub height: u32,
}

#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase")]
pub struct PivotData {
    pub fields: Vec<String>,
    pub row_labels: Vec<Vec<Value>>,
    pub column_labels: Vec<Vec<Value>>,
    /// For each row group, the measures of each column group.
    pub values: Vec<Vec<Option<f64>>>,
    pub row_totals: Vec<Vec<Option<f64>>>,
    pub column_totals: Vec<Vec<Option<f64>>>,
    pub grand_totals: Vec<Option<f64>>,
    /// The rows in display order with each outer item's subtotals; empty without row fields.
    pub row_items: Vec<PivotRowItem>,
    /// Source rows that remain after report, label, slicer and value filters.
    pub source_rows: Vec<u32>,
}

fn invalid(message: &'static str) -> Error {
    Error::InvalidFormat(message)
}

fn valid_values(selected: &[Value]) -> Result<(), Error> {
    if selected.len() > MAX_CELLS
        || selected.iter().any(|value| match value {
            Value::Number(number) => !number.is_finite(),
            Value::Text(text) => text.chars().count() > crate::MAX_INPUT_LEN,
            _ => false,
        })
    {
        return Err(invalid(
            "the pivot filter has invalid values or more than 100,000 selections",
        ));
    }
    Ok(())
}

pub(crate) struct Source {
    pub(crate) sheet: usize,
    pub(crate) range: Range,
    pub(crate) header: bool,
    pub(crate) fields: Vec<String>,
}

impl Source {
    fn check_size(&self) -> Result<(), Error> {
        let rows = u64::from(self.range.end_row - self.range.start_row + 1);
        let cols = u64::from(self.range.end_col - self.range.start_col + 1);
        if rows * cols > MAX_CELLS as u64 {
            return Err(Error::Bounds("a pivot source can have up to 100,000 cells"));
        }
        Ok(())
    }
}

impl Workbook {
    fn pivot_source(&self, source: &PivotSource) -> Result<Option<Source>, Error> {
        let (sheet, range, header, fields) = match source {
            PivotSource::Missing => return Ok(None),
            PivotSource::Range { sheet, range } => (self.sheet_index(sheet)?, *range, true, None),
            PivotSource::Table { table } => {
                let (index, data) = self
                    .sheets
                    .iter()
                    .enumerate()
                    .find(|(_, s)| s.objects.tables.iter().any(|t| t.id == *table))
                    .ok_or_else(|| unknown("table", table))?;
                let entry = self
                    .tables(&data.id)?
                    .into_iter()
                    .find(|t| t.id == *table)
                    .ok_or_else(|| unknown("table", table))?;
                let fields = entry
                    .columns
                    .into_iter()
                    .map(|field| field.name)
                    .collect::<Vec<_>>();
                (index, entry.range, entry.has_header, Some(fields))
            }
        };
        range.check()?;
        if !self.sheets[sheet].bounds().contains(range) {
            return Err(Error::Bounds("the pivot source must be on its sheet"));
        }
        // Whole columns are read as far as the sheet is used.
        let range = self.clip_whole(sheet, range);
        let fields = fields.unwrap_or_else(|| {
            (range.start_col..=range.end_col)
                .map(|col| {
                    let text = value_text(&self.calculated_value_at(
                        sheet,
                        CellRef {
                            row: range.start_row,
                            col,
                        },
                    ));
                    if text.is_empty() {
                        format!("Column {}", col - range.start_col + 1)
                    } else {
                        text
                    }
                })
                .collect()
        });
        Ok(Some(Source {
            sheet,
            range,
            header,
            fields,
        }))
    }

    fn check_pivot_design(&self, pivot: &PivotTable) -> Result<(), Error> {
        if let Some(name) = &pivot.name {
            if name.trim() != name || name.is_empty() || name.chars().count() > 255 {
                return Err(invalid("a PivotTable name must have 1 to 255 characters"));
            }
            if self
                .sheets
                .iter()
                .flat_map(|s| &s.objects.insert.pivots)
                .any(|p| {
                    p.id != pivot.id
                        && p.name
                            .as_ref()
                            .is_some_and(|n| n.eq_ignore_ascii_case(name))
                })
            {
                return Err(invalid("a PivotTable with that name already exists"));
            }
        }
        if pivot
            .design
            .as_ref()
            .and_then(|d| d.style)
            .is_some_and(|s| !(1..=28).contains(&s.index))
        {
            return Err(invalid("a PivotTable style must be between 1 and 28"));
        }
        Ok(())
    }

    pub(super) fn set_pivot(&mut self, sheet: &str, pivot: PivotTable) -> Result<(), Error> {
        let index = self.sheet_index(sheet)?;
        arm_id(
            &pivot.id,
            "pivot table",
            self.sheets.iter().enumerate().any(|(i, s)| {
                i != index && s.objects.insert.pivots.iter().any(|p| p.id == pivot.id)
            }),
        )?;
        self.check_pivot_design(&pivot)?;
        let data = &self.sheets[index];
        if !data.bounds().has(pivot.anchor) {
            return Err(Error::Bounds("a pivot table's anchor must be on the sheet"));
        }
        let source = self.pivot_source(&pivot.source)?;
        if source
            .as_ref()
            .is_some_and(|source| !fields_fit(&pivot, source.fields.len()))
        {
            return Err(invalid("a pivot field is outside the source"));
        }
        for filter in &pivot.filters {
            valid_values(&filter.selected)?;
        }
        // Excel's limit for a value field's name.
        if pivot.measures.iter().any(|measure| {
            measure
                .name
                .as_ref()
                .is_some_and(|name| name.trim().is_empty() || name.chars().count() > 255)
        }) {
            return Err(invalid(
                "a value field's name must have 1 to 255 characters",
            ));
        }
        if pivot
            .sort
            .and_then(|sort| sort.measure)
            .is_some_and(|measure| measure as usize >= pivot.measures.len())
        {
            return Err(invalid(
                "a pivot table is sorted by a value it does not have",
            ));
        }
        check_value_filters(&pivot)?;
        for filter in &pivot.label_filters {
            if !pivot.rows.contains(&filter.field) && !pivot.columns.contains(&filter.field) {
                return Err(invalid("a label filter must target a row or column field"));
            }
            valid_values(&filter.selected)?;
        }
        for slicer in self.sheets.iter().flat_map(|s| &s.objects.insert.slicers) {
            if slicer.pivots.contains(&pivot.id) {
                let field_fits = source
                    .as_ref()
                    .is_some_and(|source| (slicer.field as usize) < source.fields.len());
                let sources_match = slicer
                    .pivots
                    .iter()
                    .filter(|&id| id != &pivot.id)
                    .all(|id| {
                        self.pivot(id)
                            .is_some_and(|other| other.source == pivot.source)
                    });
                if !field_fits || !sources_match {
                    return Err(invalid(
                        "a connected slicer needs the same source on all its pivot tables",
                    ));
                }
            }
        }
        let pivots = &mut self.sheets[index].objects.insert.pivots;
        if let Some(before) = pivots.iter_mut().find(|p| p.id == pivot.id) {
            *before = pivot;
        } else {
            pivots.push(pivot);
        }
        Ok(())
    }

    pub(super) fn remove_pivot(&mut self, sheet: &str, id: &str) -> Result<(), Error> {
        let items = &mut self.sheet_mut(sheet)?.objects.insert.pivots;
        let index = items
            .iter()
            .position(|p| p.id == id)
            .ok_or_else(|| unknown("pivot table", id))?;
        items.remove(index);
        self.disconnect_pivots(&[id.to_owned()]);
        Ok(())
    }

    pub(crate) fn disconnect_pivots(&mut self, removed: &[String]) {
        for sheet in &mut self.sheets {
            sheet.objects.insert.slicers.retain_mut(|slicer| {
                slicer.pivots.retain(|id| !removed.contains(id));
                slicer.table.is_some() || !slicer.pivots.is_empty()
            });
        }
    }

    fn pivot(&self, id: &str) -> Option<&PivotTable> {
        self.sheets
            .iter()
            .flat_map(|s| &s.objects.insert.pivots)
            .find(|p| p.id == id)
    }

    pub(super) fn set_slicer(&mut self, id: &str, mut slicer: Slicer) -> Result<(), Error> {
        let index = self.sheet_index(id)?;
        arm_id(
            &slicer.id,
            "slicer",
            self.sheets.iter().enumerate().any(|(i, s)| {
                i != index
                    && s.objects
                        .insert
                        .slicers
                        .iter()
                        .any(|existing| existing.id == slicer.id)
            }),
        )?;
        check_anchor(
            self.sheets[index].bounds(),
            slicer.anchor,
            slicer.width,
            slicer.height,
        )?;
        if let Some(t) = &slicer.timeline
            && (slicer.table.is_some()
                || !slicer.selected.is_empty()
                || t.days.is_some_and(|[lo, hi]| lo > hi))
        {
            return Err(invalid("invalid timeline date range or source"));
        }
        valid_values(&slicer.selected)?;
        usual_base::sort::sort(&mut slicer.pivots);
        slicer.pivots.dedup();
        if let Some(table) = &slicer.table {
            if !slicer.pivots.is_empty() {
                return Err(invalid(
                    "a slicer filters pivot tables or a table, not both",
                ));
            }
            let (_, range, _) = self
                .slicer_table(table)
                .ok_or_else(|| unknown("table", table))?;
            if slicer.field > range.end_col - range.start_col {
                return Err(invalid("a slicer's field is outside its table"));
            }
        } else {
            self.check_pivot_slicer(&slicer)?;
        }
        let items = &mut self.sheets[index].objects.insert.slicers;
        if let Some(before) = items.iter_mut().find(|s| s.id == slicer.id) {
            *before = slicer;
        } else {
            items.push(slicer);
        }
        Ok(())
    }

    /// The sheet, range and header of the table a slicer filters.
    pub(crate) fn slicer_table(&self, table: &str) -> Option<(usize, Range, bool)> {
        self.sheets.iter().enumerate().find_map(|(index, sheet)| {
            sheet
                .objects
                .tables
                .iter()
                .find(|t| t.id == table)
                .map(|t| {
                    (
                        index,
                        Range {
                            end_row: t
                                .range
                                .end_row
                                .saturating_sub(u32::from(t.style.total_row == Some(true))),
                            ..t.range
                        },
                        t.has_header,
                    )
                })
        })
    }

    fn check_pivot_slicer(&self, slicer: &Slicer) -> Result<(), Error> {
        let mut sources = slicer.pivots.iter().map(|id| {
            self.pivot(id)
                .map(|p| &p.source)
                .ok_or_else(|| unknown("pivot table", id))
        });
        let source = sources
            .next()
            .ok_or_else(|| invalid("a slicer needs a pivot table or a table"))??;
        let fields = self
            .pivot_source(source)?
            .map_or(0, |source| source.fields.len());
        if slicer.field as usize >= fields {
            return Err(invalid("a slicer's field is outside the pivot source"));
        }
        for other in sources {
            if source != other? {
                return Err(invalid(
                    "a slicer can only connect to pivot tables with the same source",
                ));
            }
        }
        Ok(())
    }

    pub(super) fn remove_slicer(&mut self, sheet: &str, id: &str) -> Result<(), Error> {
        let items = &mut self.sheet_mut(sheet)?.objects.insert.slicers;
        let index = items
            .iter()
            .position(|s| s.id == id)
            .ok_or_else(|| unknown("slicer", id))?;
        items.remove(index);
        Ok(())
    }

    /// Pivot table definitions on this sheet.
    ///
    /// # Errors
    ///
    /// When the sheet is unknown.
    pub fn pivot_tables(&self, sheet: &str) -> Result<Vec<PivotTable>, Error> {
        Ok(self.sheet(sheet)?.objects.insert.pivots.clone())
    }

    /// Slicer definitions on this sheet.
    ///
    /// # Errors
    ///
    /// When the sheet is unknown.
    pub fn slicers(&self, sheet: &str) -> Result<Vec<Slicer>, Error> {
        Ok(self.sheet(sheet)?.objects.insert.slicers.clone())
    }

    /// The distinct source values selectable by a slicer, before filters.
    ///
    /// # Errors
    ///
    /// When the sheet, slicer or source is invalid.
    pub fn slicer_values(&self, sheet: &str, id: &str) -> Result<Vec<Value>, Error> {
        let slicer = self
            .sheet(sheet)?
            .objects
            .insert
            .slicers
            .iter()
            .find(|s| s.id == id)
            .ok_or_else(|| unknown("slicer", id))?;
        if let Some(table) = &slicer.table {
            let Some((sheet, range, header)) = self.slicer_table(table) else {
                return Ok(Vec::new());
            };
            let source = Source {
                sheet,
                range: Range {
                    start_col: range.start_col + slicer.field,
                    end_col: range.start_col + slicer.field,
                    ..range
                },
                header,
                fields: Vec::new(),
            };
            source.check_size()?;
            let mut found = BTreeMap::new();
            for (_, value) in self.column_values(&source) {
                found.entry(key(&value)).or_insert(value);
            }
            return Ok(found.into_values().collect());
        }
        let Some(pivot) = slicer.pivots.first().and_then(|id| self.pivot(id)) else {
            return Ok(Vec::new());
        };
        let source = match self.pivot_source(&pivot.source) {
            Ok(Some(source)) => source,
            Ok(None) | Err(Error::UnknownObject { .. } | Error::UnknownSheet(_)) => {
                return Ok(Vec::new());
            }
            Err(error) => return Err(error),
        };
        source.check_size()?;
        if slicer.field as usize >= source.fields.len() {
            return Ok(Vec::new());
        }
        let col = source.range.start_col + slicer.field;
        let mut found = BTreeMap::new();
        for row in source.range.start_row + u32::from(source.header)..=source.range.end_row {
            let value = self.calculated_value_at(source.sheet, CellRef { row, col });
            found.entry(key(&value)).or_insert(value);
        }
        Ok(found.into_values().collect())
    }

    /// The data rows of a one-column source, with their values.
    fn column_values<'a>(&'a self, source: &'a Source) -> impl Iterator<Item = (u32, Value)> + 'a {
        let first = source.range.start_row + u32::from(source.header);
        (first..=source.range.end_row).map(move |row| {
            let at = CellRef {
                row,
                col: source.range.start_col,
            };
            (row, self.calculated_value_at(source.sheet, at))
        })
    }

    /// The rows of a sheet's tables that their slicers' selections hide: a row is hidden when
    /// its value in a slicer's column is not selected. Added to the rows its filter hides.
    pub(crate) fn slicer_hidden_rows(&self, sheet: usize) -> BTreeSet<u32> {
        let mut hidden = BTreeSet::new();
        for slicer in self.sheets.iter().flat_map(|s| &s.objects.insert.slicers) {
            let Some(table) = &slicer.table else { continue };
            let Some((at, range, header)) = self.slicer_table(table) else {
                continue;
            };
            if at != sheet || slicer.selected.is_empty() {
                continue;
            }
            let chosen = slicer.selected.iter().map(key).collect::<BTreeSet<_>>();
            let col = range.start_col + slicer.field;
            let source = Source {
                sheet,
                range: Range {
                    start_col: col,
                    end_col: col,
                    ..range
                },
                header,
                fields: Vec::new(),
            };
            hidden.extend(
                self.column_values(&source)
                    .filter(|(_, value)| !chosen.contains(&key(value)))
                    .map(|(row, _)| row),
            );
        }
        hidden
    }

    /// The report with current source values and slicer selections applied.
    ///
    /// # Errors
    ///
    /// When the sheet, report or source is invalid, or the output exceeds its limit.
    pub fn pivot_data(&self, sheet: &str, id: &str) -> Result<PivotData, Error> {
        let pivot = self
            .sheet(sheet)?
            .objects
            .insert
            .pivots
            .iter()
            .find(|p| p.id == id)
            .ok_or_else(|| unknown("pivot table", id))?;
        let source = match self.pivot_source(&pivot.source) {
            Ok(Some(source)) => source,
            Ok(None) | Err(Error::UnknownObject { .. } | Error::UnknownSheet(_)) => {
                return Ok(PivotData::default());
            }
            Err(error) => return Err(error),
        };
        let sheet_index = source.sheet;
        report_data(&self.sheets, pivot, source, |at| {
            self.calculated_value_at(sheet_index, at)
        })
    }
}

pub(crate) fn report_data(
    sheets: &[crate::sheet::Sheet],
    pivot: &PivotTable,
    source: Source,
    value: impl Fn(CellRef) -> Value,
) -> Result<PivotData, Error> {
    source.check_size()?;
    if !fields_fit(pivot, source.fields.len()) {
        return Err(invalid("a pivot field is outside the source"));
    }
    let connected = sheets
        .iter()
        .flat_map(|sheet| &sheet.objects.insert.slicers)
        .filter(|slicer| slicer.pivots.iter().any(|p| p == &pivot.id));
    let timelines: Vec<_> = connected
        .clone()
        .filter_map(|s| Some((s.field, s.timeline.as_ref()?.days?)))
        .collect();
    let slicer_filters = connected.map(|slicer| (slicer.field, &slicer.selected));
    let filters = pivot
        .filters
        .iter()
        .map(|filter| (filter.field, &filter.selected))
        .chain(slicer_filters)
        .filter(|(_, values)| !values.is_empty())
        .chain(
            pivot
                .label_filters
                .iter()
                .map(|filter| (filter.field, &filter.selected)),
        )
        .map(|(field, values)| (field, values.iter().map(key).collect::<BTreeSet<_>>()))
        .collect::<Vec<_>>();
    let value_at = |row| {
        let value = &value;
        move |field| {
            value(CellRef {
                row,
                col: source.range.start_col + field,
            })
        }
    };
    // The source rows the report filters keep.
    let kept = (source.range.start_row + u32::from(source.header)..=source.range.end_row)
        .filter(|&row| {
            let value = value_at(row);
            filters
                .iter()
                .all(|(field, choices)| choices.contains(&key(&value(*field))))
                && timelines.iter().all(|(field, [lo, hi])| {
                    matches!(value(*field), Value::Number(n)
                        if n.floor() >= f64::from(*lo) && n.floor() <= f64::from(*hi))
                })
        })
        .collect::<Vec<_>>();
    let build = |rows: &mut dyn Iterator<Item = u32>| {
        let mut report = Report::default();
        for row in rows {
            report.push(pivot, value_at(row));
            if report.size(pivot.measures.len()) > MAX_CELLS {
                return Err(Error::Bounds(
                    "a pivot report can have up to 100,000 output values",
                ));
            }
        }
        Ok(report)
    };
    let report = build(&mut kept.iter().copied())?;
    if pivot.value_filters.is_empty() {
        return Ok(report.finish(pivot, source.fields, kept));
    }
    // Value filters read the report: the items they leave out go, with their source rows,
    // and the report is made again without them, its totals too.
    let out = report.left_out(pivot);
    let shown = kept
        .into_iter()
        .filter(|&row| {
            let value = value_at(row);
            let row_key = pivot
                .rows
                .iter()
                .map(|&f| key(&value(f)))
                .collect::<Vec<_>>();
            let col_key = pivot
                .columns
                .iter()
                .map(|&f| key(&value(f)))
                .collect::<Vec<_>>();
            !out.rows.iter().any(|item| row_key.starts_with(item))
                && !out.columns.iter().any(|item| col_key.starts_with(item))
        })
        .collect::<Vec<_>>();
    Ok(build(&mut shown.iter().copied())?.finish(pivot, source.fields, shown))
}

/// The row and column items value filters leave out: each the keys of its field and those
/// around it.
#[derive(Default)]
struct LeftOut {
    rows: Vec<GroupKey>,
    columns: Vec<GroupKey>,
}

/// The items one value filter leaves out, of `items` (each with its value): grouped by the
/// items around them, as Excel reads a filter on an inner field within each outer item.
fn left_out_of(
    condition: PivotValueCondition,
    items: Vec<(&GroupKey, Option<f64>)>,
) -> Vec<GroupKey> {
    let PivotValueCondition::Top { count, by, bottom } = condition else {
        return items
            .into_iter()
            .filter(|(_, value)| !condition.passes(*value))
            .map(|(item, _)| item.clone())
            .collect();
    };
    let mut siblings: BTreeMap<&[Key], Vec<(&GroupKey, Option<f64>)>> = BTreeMap::new();
    for (item, value) in items {
        siblings
            .entry(&item[..item.len() - 1])
            .or_default()
            .push((item, value));
    }
    let mut out = Vec::new();
    for mut group in siblings.into_values() {
        // Largest first for Top, smallest for Bottom; an item without a value never kept.
        usual_base::sort::sort_by(&mut group, |a, b| match (a.1, b.1) {
            (Some(x), Some(y)) if bottom => x.total_cmp(&y),
            (Some(x), Some(y)) => y.total_cmp(&x),
            (Some(_), None) => std::cmp::Ordering::Less,
            (None, Some(_)) => std::cmp::Ordering::Greater,
            (None, None) => std::cmp::Ordering::Equal,
        });
        let total: f64 = group.iter().filter_map(|(_, value)| *value).sum();
        let target = match by {
            PivotTopBy::Items => count.ceil(),
            PivotTopBy::Percent => total * count / 100.0,
            PivotTopBy::Sum => count,
        };
        let mut reached = 0.0;
        let mut kept = 0.0;
        for (item, value) in group {
            let keep = value.is_some()
                && match by {
                    PivotTopBy::Items => kept < target,
                    // Items are kept, in order, until together they reach the target.
                    PivotTopBy::Percent | PivotTopBy::Sum => reached < target,
                };
            if keep {
                kept += 1.0;
                reached += value.unwrap_or(0.0);
            } else {
                out.push(item.clone());
            }
        }
    }
    out
}

/// Each value filter is on a row or column field, one at most for each, reads a value field the
/// pivot has, and has finite numbers; a Top 10's count is above 0, a percent at most 100.
fn check_value_filters(pivot: &PivotTable) -> Result<(), Error> {
    let mut on = BTreeSet::new();
    for filter in &pivot.value_filters {
        if !pivot.rows.contains(&filter.field) && !pivot.columns.contains(&filter.field) {
            return Err(invalid(
                "a value filter must be on a row or column field of its pivot table",
            ));
        }
        if !on.insert(filter.field) {
            return Err(invalid("a pivot field can have one value filter"));
        }
        if filter.measure as usize >= pivot.measures.len() {
            return Err(invalid(
                "a value filter reads a value field its pivot table does not have",
            ));
        }
        let condition = filter.condition;
        let top = match condition {
            PivotValueCondition::Top { count, by, .. } => {
                count > 0.0 && (by != PivotTopBy::Percent || count <= 100.0)
            }
            _ => true,
        };
        if !top || condition.numbers().iter().any(|n| !n.is_finite()) {
            return Err(invalid(
                "a value filter needs finite numbers, and a Top 10 a count above 0 (a percent up to 100)",
            ));
        }
    }
    Ok(())
}

fn fields_fit(pivot: &PivotTable, field_count: usize) -> bool {
    pivot
        .rows
        .iter()
        .copied()
        .chain(pivot.columns.iter().copied())
        .chain(pivot.measures.iter().map(|measure| measure.field))
        .chain(
            pivot
                .filters
                .iter()
                .chain(&pivot.label_filters)
                .map(|filter| filter.field),
        )
        .chain(
            pivot
                .measures
                .iter()
                .filter_map(|measure| measure.base_field),
        )
        .chain(pivot.value_filters.iter().map(|filter| filter.field))
        .all(|field| (field as usize) < field_count)
}

/// A value as it is grouped and ordered: Excel's order, numbers, text, booleans, errors, then
/// (blank) last.
#[derive(Clone, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub(super) enum Key {
    Number(u64),
    Text(String),
    Boolean(bool),
    Error(String),
    Empty,
}

pub(super) fn key(value: &Value) -> Key {
    match value {
        Value::Empty => Key::Empty,
        Value::Text(text) if text.is_empty() => Key::Empty,
        Value::Text(text) => Key::Text(text.to_lowercase()),
        Value::Bool(value) => Key::Boolean(*value),
        Value::Error(_) => Key::Error(value_text(value)),
        Value::Number(n) => {
            let bits = if *n == 0.0 { 0 } else { n.to_bits() };
            let sign = 1 << 63;
            Key::Number(if bits & sign == 0 { bits | sign } else { !bits })
        }
    }
}

#[derive(Clone, Default)]
struct Measure {
    count: f64,
    numeric: f64,
    sum: f64,
    product: f64,
    mean: f64,
    squares: f64,
    min: Option<f64>,
    max: Option<f64>,
}

impl Measure {
    fn push(&mut self, value: &Value) {
        if key(value) != Key::Empty {
            self.count += 1.0;
        }
        if let Value::Number(n) = value {
            self.product = if self.numeric > 0.0 {
                self.product * n
            } else {
                *n
            };
            self.numeric += 1.0;
            self.sum += n;
            self.min = Some(self.min.map_or(*n, |min| min.min(*n)));
            self.max = Some(self.max.map_or(*n, |max| max.max(*n)));
            let delta = n - self.mean;
            self.mean += delta / self.numeric;
            self.squares += delta * (n - self.mean);
        }
    }

    fn result(&self, aggregate: PivotAggregate) -> Option<f64> {
        use PivotAggregate as A;
        let variance = |sample| {
            let count = self.numeric - f64::from(u8::from(sample));
            (count > 0.0).then(|| self.squares.max(0.0) / count)
        };
        match aggregate {
            A::Sum => Some(self.sum),
            A::Count => Some(self.count),
            A::CountNumbers => Some(self.numeric),
            A::Average => (self.numeric > 0.0).then_some(self.mean),
            A::Min => self.min,
            A::Max => self.max,
            A::Product => Some(self.product),
            A::Variance => variance(true),
            A::VariancePopulation => variance(false),
            A::StandardDeviation => variance(true).map(f64::sqrt),
            A::StandardDeviationPopulation => variance(false).map(f64::sqrt),
        }
        .filter(|value| value.is_finite())
    }
}

type GroupKey = Vec<Key>;
type Groups = BTreeMap<GroupKey, (Vec<Value>, Vec<Measure>)>;
type Pairs = BTreeMap<(GroupKey, GroupKey), Vec<Measure>>;

#[derive(Default)]
struct Report {
    /// The groups of every row field: the leaves of the rows.
    rows: Groups,
    columns: Groups,
    by_pair: Pairs,
    overall: Vec<Measure>,
    /// The groups of the first one, two… row fields: the outer items, with their subtotals.
    prefixes: Groups,
    prefix_pairs: Pairs,
    /// The measures of the first one, two… column fields' items, for value filters on them.
    column_prefixes: BTreeMap<GroupKey, Vec<Measure>>,
    /// The column subtotals for the row prefix (or for all rows with an empty prefix).
    column_parent_pairs: Pairs,
}

fn group(groups: &mut Groups, fields: &[u32], value: &impl Fn(u32) -> Value) -> GroupKey {
    let values = fields.iter().map(|&field| value(field)).collect::<Vec<_>>();
    let key = values.iter().map(key).collect::<Vec<_>>();
    groups.entry(key.clone()).or_insert((values, Vec::new()));
    key
}

fn add(measures: &mut Vec<Measure>, values: &[Value]) {
    measures.resize_with(values.len(), Measure::default);
    for (measure, value) in measures.iter_mut().zip(values) {
        measure.push(value);
    }
}

/// Excel's built-in custom lists for the months of the year. Grouping still uses the original
/// labels, so for instance Jan and January may be distinct items in the same report.
fn month_rank(key: &Key) -> Option<usize> {
    const MONTHS: [&str; 12] = [
        "january",
        "february",
        "march",
        "april",
        "may",
        "june",
        "july",
        "august",
        "september",
        "october",
        "november",
        "december",
    ];
    let Key::Text(text) = key else { return None };
    MONTHS
        .iter()
        .position(|month| text == month || text == &month[..3])
}

fn label_order(a: &Key, b: &Key, descending: bool, months: bool) -> std::cmp::Ordering {
    use std::cmp::Ordering;
    match (a, b) {
        (Key::Empty, Key::Empty) => Ordering::Equal,
        (Key::Empty, _) => Ordering::Greater,
        (_, Key::Empty) => Ordering::Less,
        (a, b) if descending => label_order(b, a, false, months),
        (a, b) if months => month_rank(a).cmp(&month_rank(b)).then_with(|| a.cmp(b)),
        (a, b) => a.cmp(b),
    }
}

/// A row's place among its siblings: by label (ascending or not, but (blank) always last), or
/// by one measure's total (missing ones last), then by label.
fn sibling_order(
    sort: Option<PivotSort>,
    a: (&Key, Option<f64>),
    b: (&Key, Option<f64>),
    months: bool,
) -> std::cmp::Ordering {
    use std::cmp::Ordering;
    let descending = sort.is_some_and(|sort| sort.descending);
    if sort.and_then(|sort| sort.measure).is_none() {
        return label_order(a.0, b.0, descending, months);
    }
    let by_value = match (a.1, b.1) {
        (Some(x), Some(y)) if descending => y.total_cmp(&x),
        (Some(x), Some(y)) => x.total_cmp(&y),
        (Some(_), None) => Ordering::Less,
        (None, Some(_)) => Ordering::Greater,
        (None, None) => Ordering::Equal,
    };
    by_value.then_with(|| label_order(a.0, b.0, false, months))
}

pub(super) fn ratio(value: Option<f64>, of: Option<f64>) -> Option<f64> {
    match (value, of) {
        (Some(value), Some(of)) if of != 0.0 => Some(value / of).filter(|n| n.is_finite()),
        _ => None,
    }
}

/// The report's numbers as its measures show them (Show Values As).
struct Shown<'a> {
    pivot: &'a PivotTable,
    grand: Vec<Option<f64>>,
    /// For each column group, each measure's total, as computed.
    column_totals: Vec<Vec<Option<f64>>>,
}

impl Shown<'_> {
    fn result(&self, measures: &[Measure], i: usize) -> Option<f64> {
        measures
            .get(i)
            .and_then(|measure| measure.result(self.pivot.measures[i].aggregate))
    }

    /// One number, with the totals of its row and its column.
    fn show(
        &self,
        i: usize,
        value: Option<f64>,
        row: Option<f64>,
        column: Option<f64>,
    ) -> Option<f64> {
        match self.pivot.measures[i].show_as {
            PivotShowAs::PercentOfGrandTotal => ratio(value, self.grand[i]),
            PivotShowAs::PercentOfColumnTotal => ratio(value, column),
            PivotShowAs::PercentOfRowTotal => ratio(value, row),
            _ => value,
        }
    }

    /// A row's values (each column group's measures) and its totals.
    fn line(
        &self,
        pairs: &Pairs,
        columns: &[&GroupKey],
        row: &GroupKey,
        measures: &[Measure],
    ) -> (Vec<Option<f64>>, Vec<Option<f64>>) {
        let n = self.pivot.measures.len();
        let totals = (0..n).map(|i| self.result(measures, i)).collect::<Vec<_>>();
        let values = columns
            .iter()
            .enumerate()
            .flat_map(|(c, &col)| {
                let cell = pairs
                    .get(&(row.clone(), col.clone()))
                    .map_or(&[][..], Vec::as_slice);
                (0..n)
                    .map(|i| {
                        let column = self.column_totals[c][i];
                        self.show(i, self.result(cell, i), totals[i], column)
                    })
                    .collect::<Vec<_>>()
            })
            .collect();
        let shown = (0..n)
            .map(|i| self.show(i, totals[i], totals[i], self.grand[i]))
            .collect();
        (values, shown)
    }
}

impl Report {
    fn size(&self, measures: usize) -> usize {
        self.rows
            .len()
            .saturating_mul(self.columns.len())
            .saturating_mul(measures.max(1))
    }

    fn push(&mut self, pivot: &PivotTable, value: impl Fn(u32) -> Value) {
        let measured = pivot
            .measures
            .iter()
            .map(|measure| value(measure.field))
            .collect::<Vec<_>>();
        let row = group(&mut self.rows, &pivot.rows, &value);
        let col = group(&mut self.columns, &pivot.columns, &value);
        add(
            &mut self.rows.get_mut(&row).expect("just inserted").1,
            &measured,
        );
        add(
            &mut self.columns.get_mut(&col).expect("just inserted").1,
            &measured,
        );
        add(
            self.by_pair.entry((row.clone(), col.clone())).or_default(),
            &measured,
        );
        add(&mut self.overall, &measured);
        if !pivot.value_filters.is_empty() {
            for len in 1..=col.len() {
                add(
                    self.column_prefixes.entry(col[..len].to_vec()).or_default(),
                    &measured,
                );
            }
        }
        self.add_column_parents(pivot, &row, &col, &measured);
        if row.is_empty() {
            return;
        }
        let labels = &self.rows[&row].0;
        for len in 1..=row.len() {
            let prefix = row[..len].to_vec();
            let entry = self
                .prefixes
                .entry(prefix.clone())
                .or_insert_with(|| (labels[..len].to_vec(), Vec::new()));
            add(&mut entry.1, &measured);
            add(
                self.prefix_pairs.entry((prefix, col.clone())).or_default(),
                &measured,
            );
        }
    }

    fn add_column_parents(
        &mut self,
        pivot: &PivotTable,
        row: &[Key],
        column: &[Key],
        values: &[Value],
    ) {
        let depths: BTreeSet<_> = pivot
            .measures
            .iter()
            .filter_map(|measure| match measure.show_as {
                PivotShowAs::PercentOfParentColumnTotal => Some(column.len().saturating_sub(1)),
                PivotShowAs::PercentOfParentTotal => pivot
                    .columns
                    .iter()
                    .position(|field| Some(*field) == measure.base_field),
                _ => None,
            })
            .collect();
        for depth in depths {
            // The empty column path already has its aggregate in the row subtotal.
            if depth == 0 {
                continue;
            }
            for row_depth in 0..=row.len() {
                add(
                    self.column_parent_pairs
                        .entry((row[..row_depth].to_vec(), column[..depth].to_vec()))
                        .or_default(),
                    values,
                );
            }
        }
    }

    /// The items the pivot's value filters leave out, by its measures' values as computed.
    fn left_out(&self, pivot: &PivotTable) -> LeftOut {
        let mut out = LeftOut::default();
        for filter in &pivot.value_filters {
            let measure = filter.measure as usize;
            let aggregate = pivot.measures[measure].aggregate;
            let value = |measures: &[Measure]| measures.get(measure)?.result(aggregate);
            if let Some(at) = pivot.rows.iter().position(|&f| f == filter.field) {
                let items = self
                    .prefixes
                    .iter()
                    .filter(|(prefix, _)| prefix.len() == at + 1)
                    .map(|(prefix, (_, measures))| (prefix, value(measures)))
                    .collect();
                out.rows.extend(left_out_of(filter.condition, items));
            } else if let Some(at) = pivot.columns.iter().position(|&f| f == filter.field) {
                let items = self
                    .column_prefixes
                    .iter()
                    .filter(|(prefix, _)| prefix.len() == at + 1)
                    .map(|(prefix, measures)| (prefix, value(measures)))
                    .collect();
                out.columns.extend(left_out_of(filter.condition, items));
            }
        }
        out
    }

    /// The row prefixes in display order: each outer item, then what is inside it.
    fn row_order(&self, pivot: &PivotTable, shown: &Shown) -> Vec<GroupKey> {
        let mut children: BTreeMap<&[Key], Vec<&GroupKey>> = BTreeMap::new();
        for prefix in self.prefixes.keys() {
            children
                .entry(&prefix[..prefix.len() - 1])
                .or_default()
                .push(prefix);
        }
        let sort = pivot.sort;
        let sort_value = |prefix: &GroupKey| {
            sort.and_then(|sort| sort.measure)
                .and_then(|measure| shown.result(&self.prefixes[prefix].1, measure as usize))
        };
        for items in children.values_mut() {
            let months = items
                .iter()
                .filter_map(|item| item.last())
                .all(|key| *key == Key::Empty || month_rank(key).is_some());
            usual_base::sort::sort_by(items, |a, b| {
                sibling_order(
                    sort,
                    (a.last().expect("a prefix"), sort_value(a)),
                    (b.last().expect("a prefix"), sort_value(b)),
                    months,
                )
            });
        }
        let mut order = Vec::with_capacity(self.prefixes.len());
        let mut stack = children
            .get(&[][..])
            .map(|items| items.iter().rev().copied().collect::<Vec<_>>())
            .unwrap_or_default();
        while let Some(prefix) = stack.pop() {
            order.push(prefix.clone());
            if let Some(items) = children.get(&prefix[..]) {
                stack.extend(items.iter().rev().copied());
            }
        }
        order
    }

    fn finish(self, pivot: &PivotTable, fields: Vec<String>, source_rows: Vec<u32>) -> PivotData {
        let n = pivot.measures.len();
        let mut shown = Shown {
            pivot,
            grand: Vec::new(),
            column_totals: Vec::new(),
        };
        shown.grand = (0..n).map(|i| shown.result(&self.overall, i)).collect();
        let mut columns = self.columns.keys().collect::<Vec<_>>();
        let mut months = vec![true; pivot.columns.len()];
        for column in &columns {
            for (is_month, key) in months.iter_mut().zip(*column) {
                *is_month &= *key == Key::Empty || month_rank(key).is_some();
            }
        }
        if months.iter().any(|&month| month) {
            usual_base::sort::sort_by(&mut columns, |a, b| {
                a.iter()
                    .zip(*b)
                    .zip(&months)
                    .map(|((a, b), &month)| label_order(a, b, false, month))
                    .find(|order| !order.is_eq())
                    .unwrap_or(std::cmp::Ordering::Equal)
            });
        }
        shown.column_totals = columns
            .iter()
            .map(|&column| {
                let measures = &self.columns[column].1;
                (0..n).map(|i| shown.result(measures, i)).collect()
            })
            .collect();
        let order = self.row_order(pivot, &shown);
        let row_items = order
            .iter()
            .map(|prefix| {
                let (labels, measures) = &self.prefixes[prefix];
                let (values, totals) = shown.line(&self.prefix_pairs, &columns, prefix, measures);
                PivotRowItem {
                    depth: u32::try_from(prefix.len() - 1).unwrap_or(u32::MAX),
                    label: labels.last().cloned().unwrap_or(Value::Empty),
                    values,
                    totals,
                    leaf: prefix.len() == pivot.rows.len(),
                }
            })
            .collect();
        let leaves = if pivot.rows.is_empty() {
            self.rows.keys().cloned().collect::<Vec<_>>()
        } else {
            order
                .into_iter()
                .filter(|prefix| prefix.len() == pivot.rows.len())
                .collect()
        };
        let mut values = Vec::with_capacity(leaves.len());
        let mut row_totals = Vec::with_capacity(leaves.len());
        let mut row_labels = Vec::with_capacity(leaves.len());
        for leaf in &leaves {
            let (labels, measures) = &self.rows[leaf];
            let (line, totals) = shown.line(&self.by_pair, &columns, leaf, measures);
            values.push(line);
            row_totals.push(totals);
            row_labels.push(labels.clone());
        }
        let column_totals = shown
            .column_totals
            .iter()
            .map(|totals| {
                (0..n)
                    .map(|i| shown.show(i, totals[i], shown.grand[i], totals[i]))
                    .collect()
            })
            .collect();
        let grand_totals = (0..n)
            .map(|i| shown.show(i, shown.grand[i], shown.grand[i], shown.grand[i]))
            .collect();
        let mut data = PivotData {
            fields,
            row_labels,
            column_labels: columns
                .iter()
                .map(|&column| self.columns[column].0.clone())
                .collect(),
            values,
            row_totals,
            column_totals,
            grand_totals,
            row_items,
            source_rows,
        };
        contextual_values(pivot, &mut data, |index, row, column| {
            shown.result(
                self.column_parent_pairs
                    .get(&(row.to_vec(), column.to_vec()))?,
                index,
            )
        });
        data
    }
}

pub(crate) fn reindex(pivot: &mut PivotTable, map: &impl Fn(u32) -> Option<u32>) {
    for axis in [&mut pivot.rows, &mut pivot.columns] {
        *axis = axis.iter().filter_map(|&field| map(field)).collect();
    }
    // The sort follows its measure to its new place, and goes with it.
    let sorted = pivot.sort.and_then(|sort| sort.measure);
    let mut kept = 0_u32;
    let mut index = 0_u32;
    let mut sort_measure = None;
    // Where each measure went, for the value filters reading them.
    let mut measure_at = Vec::with_capacity(pivot.measures.len());
    pivot.measures.retain_mut(|measure| {
        let at = index;
        index += 1;
        if let Some(field) = map(measure.field) {
            measure.field = field;
            measure.base_field = measure.base_field.and_then(map);
            if sorted == Some(at) {
                sort_measure = Some(kept);
            }
            measure_at.push(Some(kept));
            kept += 1;
            true
        } else {
            measure_at.push(None);
            false
        }
    });
    // A value filter goes with its field or its measure.
    pivot.value_filters.retain_mut(|filter| {
        let field = map(filter.field);
        let measure = measure_at.get(filter.measure as usize).copied().flatten();
        let (Some(field), Some(measure)) = (field, measure) else {
            return false;
        };
        filter.field = field;
        filter.measure = measure;
        pivot.rows.contains(&field) || pivot.columns.contains(&field)
    });
    if let Some(sort) = pivot.sort
        && sort.measure.is_some()
    {
        pivot.sort = sort_measure.map(|measure| PivotSort {
            measure: Some(measure),
            ..sort
        });
    }
    let keep_filter = |filter: &mut PivotFilter| {
        if let Some(field) = map(filter.field) {
            filter.field = field;
            true
        } else {
            false
        }
    };
    pivot.filters.retain_mut(keep_filter);
    pivot.label_filters.retain_mut(keep_filter);
}

impl Workbook {
    pub(crate) fn refresh_pivot_sources(&mut self) {
        let bounds = self
            .sheets
            .iter()
            .map(|data| (data.id.clone(), data.bounds()))
            .collect::<BTreeMap<_, _>>();
        let tables = self
            .sheets
            .iter()
            .flat_map(|data| &data.objects.tables)
            .map(|table| (table.id.clone(), table.range))
            .collect::<BTreeMap<_, _>>();
        let mut widths = BTreeMap::new();
        for pivot in self
            .sheets
            .iter_mut()
            .flat_map(|data| &mut data.objects.insert.pivots)
        {
            let range = match &mut pivot.source {
                PivotSource::Range { sheet, range } => bounds.get(sheet).and_then(|bounds| {
                    let clipped = bounds.intersection(*range)?;
                    *range = clipped;
                    Some(clipped)
                }),
                PivotSource::Table { table } => tables.get(table).copied(),
                PivotSource::Missing => None,
            };
            if let Some(range) = range {
                let width = range.end_col - range.start_col + 1;
                widths.insert(pivot.id.clone(), width);
                reindex(pivot, &|field| (field < width).then_some(field));
            } else {
                pivot.source = PivotSource::Missing;
            }
        }
        // A table's slicer goes with its table or its column.
        let table_widths = tables
            .iter()
            .map(|(id, range)| (id.clone(), range.end_col - range.start_col + 1))
            .collect::<BTreeMap<_, _>>();
        for sheet in &mut self.sheets {
            sheet.objects.insert.slicers.retain_mut(|slicer| {
                if let Some(table) = &slicer.table {
                    return table_widths
                        .get(table)
                        .is_some_and(|width| slicer.field < *width);
                }
                slicer
                    .pivots
                    .retain(|pivot| widths.get(pivot).is_some_and(|width| slicer.field < *width));
                !slicer.pivots.is_empty()
            });
        }
    }

    pub(crate) fn move_pivot_sources(
        &mut self,
        sheet: &str,
        change: crate::structure::Move,
        old_tables: &[(String, Range)],
    ) {
        let found = self
            .sheets
            .iter()
            .flat_map(|data| &data.objects.tables)
            .map(|table| (table.id.clone(), table.range))
            .collect::<BTreeMap<_, _>>();
        let mut remapped = BTreeMap::new();
        for pivot in self
            .sheets
            .iter_mut()
            .flat_map(|data| &mut data.objects.insert.pivots)
        {
            let ranges = match &mut pivot.source {
                PivotSource::Range {
                    sheet: source,
                    range,
                } if source == sheet => {
                    let old = *range;
                    if let Some(next) = crate::objects::moves::moved_or_gone(change, old) {
                        *range = next;
                        Some((old, next))
                    } else {
                        pivot.source = PivotSource::Missing;
                        None
                    }
                }
                PivotSource::Table { table } => old_tables
                    .iter()
                    .find(|(id, _)| id == table)
                    .and_then(|(_, old)| found.get(table).map(|now| (*old, *now))),
                _ => None,
            };
            if let Some((old, now)) = ranges {
                let map = field_map(old, now, change);
                if change.columns && (change.band.is_none() || old != now) {
                    reindex(pivot, &map);
                    remapped.insert(pivot.id.clone(), (old, now));
                }
            }
        }
        for slicer in self
            .sheets
            .iter_mut()
            .flat_map(|data| &mut data.objects.insert.slicers)
        {
            if let Some((old, now)) = slicer.pivots.iter().find_map(|id| remapped.get(id)) {
                slicer.field = field_map(*old, *now, change)(slicer.field).unwrap_or(u32::MAX);
            }
            // A table's slicer follows its column as the table's columns move.
            if let Some(table) = &slicer.table
                && change.columns
                && let Some((_, old)) = old_tables.iter().find(|(id, _)| id == table)
                && let Some(now) = found.get(table)
                && (change.band.is_none() || old != now)
            {
                slicer.field = field_map(*old, *now, change)(slicer.field).unwrap_or(u32::MAX);
            }
        }
        self.refresh_pivot_sources();
    }
}

pub(crate) fn field_map(
    old: Range,
    now: Range,
    change: crate::structure::Move,
) -> impl Fn(u32) -> Option<u32> {
    move |field| {
        let col = change.shift.index(old.start_col + field)?;
        let field = col.checked_sub(now.start_col)?;
        (col <= now.end_col).then_some(field)
    }
}
