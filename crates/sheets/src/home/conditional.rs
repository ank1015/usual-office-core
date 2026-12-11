use std::cmp::Ordering;
use std::collections::{BTreeMap, BTreeSet, HashMap};

use serde::{Deserialize, Deserializer, Serialize};

use crate::format::normalize_color;
use crate::formula::{compare_values, evaluate};
use crate::objects::{check_id, value_text};
use crate::{
    Border, CellRef, Change, Condition, Error, FormatPatch, Range, ValidationOperator, Value,
    Workbook, translate_formula,
};

use super::styles::{mix_color, rgb};

/// One rule and all places it applies.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ConditionalRule {
    pub id: String,
    pub ranges: Vec<Range>,
    /// The cell for which the rule's formulas are written (a custom formula, a cell value
    /// comparison's operands), including after clearing part of a rule. Relative references
    /// move from it to each cell, as when a formula is copied.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub anchor: Option<CellRef>,
    /// Excel's Stop If True: where this rule holds, rules of lower priority are not applied.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub stop_if_true: bool,
    /// An outline shown around each matching cell.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub border: Option<Border>,
    pub effect: ConditionalEffect,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
pub enum ConditionalEffect {
    /// Text, emptiness and custom formula conditions (the filter's conditions).
    Condition {
        condition: Condition,
        format: FormatPatch,
    },
    /// Excel's "Cell Value": the value compared with one operand, or two for between and
    /// outside (Excel's not between). Operands are formulas (`=10`, `="Done"`, `=$B$1`),
    /// written for the rule's anchor. An empty cell compares as 0 with a number and as empty
    /// text with text, as in Excel.
    CellValue {
        operator: ValidationOperator,
        formulas: Vec<String>,
        format: FormatPatch,
    },
    /// Excel's "A Date Occurring", by the workbook's clock. Weeks run Sunday to Saturday.
    DateOccurring {
        period: DatePeriod,
        format: FormatPatch,
    },
    /// Cells with an error value, or with `errors` false, those without one.
    Errors {
        errors: bool,
        format: FormatPatch,
    },
    Duplicate {
        unique: bool,
        format: FormatPatch,
    },
    /// Top or bottom items (1 to 1,000) or percent (1 to 100). Ties at the cutoff all match.
    Rank {
        bottom: bool,
        percent: bool,
        count: u32,
        format: FormatPatch,
    },
    /// Above or below the mean of the rule's numbers; with `equal`, the mean itself too; with
    /// `stdDev` (1 to 3), at least that many population standard deviations away from it.
    Average {
        below: bool,
        #[serde(default, skip_serializing_if = "std::ops::Not::not")]
        #[cfg_attr(feature = "tsify", tsify(optional))]
        equal: bool,
        #[serde(default, skip_serializing_if = "is_zero")]
        #[cfg_attr(feature = "tsify", tsify(optional))]
        std_dev: u8,
        format: FormatPatch,
    },
    /// Bars from `min` to `max`, by default Excel's automatic ones: the lowest value or 0,
    /// and the highest value or 0. Negative values default to red.
    DataBar {
        color: String,
        #[serde(default, skip_serializing_if = "std::ops::Not::not")]
        #[cfg_attr(feature = "tsify", tsify(optional))]
        gradient: bool,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "tsify", tsify(optional))]
        negative_color: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "tsify", tsify(optional))]
        min: Option<Threshold>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "tsify", tsify(optional))]
        max: Option<Threshold>,
        /// Excel's Show Bar Only: the cell's value is not shown.
        #[serde(default, skip_serializing_if = "std::ops::Not::not")]
        #[cfg_attr(feature = "tsify", tsify(optional))]
        bar_only: bool,
        /// Excel 2007's bars, from a workbook without Excel 2010's settings for them: from the
        /// lowest value to the highest, 10% to 90% of the cell, with no axis and one colour.
        #[serde(default, skip_serializing_if = "std::ops::Not::not")]
        #[cfg_attr(feature = "tsify", tsify(optional))]
        legacy: bool,
    },
    ColorScale {
        #[serde(deserialize_with = "color_stops")]
        #[cfg_attr(feature = "tsify", tsify(type = "SheetColorStop[]"))]
        stops: Vec<ColorStop>,
    },
    /// A value at or above a threshold gets the next icon up.
    Icons {
        set: IconSet,
        #[serde(deserialize_with = "thresholds")]
        #[cfg_attr(feature = "tsify", tsify(type = "SheetThreshold[]"))]
        thresholds: Vec<Threshold>,
        reverse: bool,
        /// Excel's Show Icon Only: the cell's value is not shown.
        #[serde(default, skip_serializing_if = "std::ops::Not::not")]
        #[cfg_attr(feature = "tsify", tsify(optional))]
        icon_only: bool,
    },
}

const CONDITIONAL_EFFECT_VARIANTS: &[&str] = &[
    "condition",
    "cellValue",
    "dateOccurring",
    "errors",
    "duplicate",
    "rank",
    "average",
    "dataBar",
    "colorScale",
    "icons",
];

impl ConditionalEffect {
    #[allow(clippy::too_many_lines)]
    fn from_json_str(raw: &str) -> Result<Self, serde_json::Error> {
        let obj = usual_base::de::scan_object(raw)?;
        let kind = obj
            .kind()
            .ok_or_else(|| usual_base::de::missing_field("type"))?;
        match kind.as_str() {
            "condition" => usual_base::de_map!(
                obj,
                Self,
                deny("type"),
                { req "condition" => condition: Condition, req "format" => format: FormatPatch },
                Self::Condition { condition, format }
            ),
            "cellValue" => usual_base::de_map!(
                obj,
                Self,
                deny("type"),
                {
                    req "operator" => operator: ValidationOperator,
                    req "formulas" => formulas: Vec<String>,
                    req "format" => format: FormatPatch
                },
                Self::CellValue { operator, formulas, format }
            ),
            "dateOccurring" => usual_base::de_map!(
                obj,
                Self,
                deny("type"),
                { req "period" => period: DatePeriod, req "format" => format: FormatPatch },
                Self::DateOccurring { period, format }
            ),
            "errors" => usual_base::de_map!(
                obj,
                Self,
                deny("type"),
                { req "errors" => errors: bool, req "format" => format: FormatPatch },
                Self::Errors { errors, format }
            ),
            "duplicate" => usual_base::de_map!(
                obj,
                Self,
                deny("type"),
                { req "unique" => unique: bool, req "format" => format: FormatPatch },
                Self::Duplicate { unique, format }
            ),
            "rank" => usual_base::de_map!(
                obj,
                Self,
                deny("type"),
                {
                    req "bottom" => bottom: bool,
                    req "percent" => percent: bool,
                    req "count" => count: u32,
                    req "format" => format: FormatPatch
                },
                Self::Rank { bottom, percent, count, format }
            ),
            "average" => usual_base::de_map!(
                obj,
                Self,
                deny("type"),
                {
                    req "below" => below: bool,
                    def "equal" => equal: bool,
                    def "stdDev" => std_dev: u8,
                    req "format" => format: FormatPatch
                },
                Self::Average { below, equal, std_dev, format }
            ),
            "dataBar" => usual_base::de_map!(
                obj,
                Self,
                deny("type"),
                {
                    req "color" => color: String,
                    def "gradient" => gradient: bool,
                    opt "negativeColor" => negative_color: String,
                    opt "min" => min: Threshold,
                    opt "max" => max: Threshold,
                    def "barOnly" => bar_only: bool,
                    def "legacy" => legacy: bool
                },
                Self::DataBar {
                    color,
                    gradient,
                    negative_color,
                    min,
                    max,
                    bar_only,
                    legacy,
                }
            ),
            "colorScale" => usual_base::de_map!(
                obj,
                Self,
                deny("type"),
                { raw "stops" => stops: Vec<ColorStop>, color_stops_str },
                Self::ColorScale { stops }
            ),
            "icons" => usual_base::de_map!(
                obj,
                Self,
                deny("type"),
                {
                    req "set" => set: IconSet,
                    raw "thresholds" => thresholds: Vec<Threshold>, thresholds_str,
                    req "reverse" => reverse: bool,
                    def "iconOnly" => icon_only: bool
                },
                Self::Icons { set, thresholds, reverse, icon_only }
            ),
            other => Err(serde::de::Error::unknown_variant(
                other,
                CONDITIONAL_EFFECT_VARIANTS,
            )),
        }
    }
}

impl<'de> Deserialize<'de> for ConditionalEffect {
    fn deserialize<D: Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        usual_base::de::from_raw(d, Self::from_json_str)
    }
}

#[allow(clippy::trivially_copy_pass_by_ref)]
fn is_zero(n: &u8) -> bool {
    *n == 0
}

/// Excel's "A Date Occurring" choices.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase")]
pub enum DatePeriod {
    Yesterday,
    Today,
    Tomorrow,
    Last7Days,
    LastWeek,
    ThisWeek,
    NextWeek,
    LastMonth,
    ThisMonth,
    NextMonth,
}

/// A point of a color scale, data bar or icon set, as Excel's rule editor chooses one.
/// Percent and percentile are 0 to 100; a formula (`=...`) is worked out at the rule's anchor.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
pub enum Threshold {
    Min,
    Max,
    Number { value: f64 },
    Percent { value: f64 },
    Percentile { value: f64 },
    Formula { formula: String },
}

impl Threshold {
    fn from_json_str(raw: &str) -> Result<Self, serde_json::Error> {
        let obj = usual_base::de::scan_object(raw)?;
        let kind = obj
            .kind()
            .ok_or_else(|| usual_base::de::missing_field("type"))?;
        match kind.as_str() {
            "min" => usual_base::de_map!(obj, Self, deny("type"), {}, Self::Min),
            "max" => usual_base::de_map!(obj, Self, deny("type"), {}, Self::Max),
            "number" => usual_base::de_map!(
                obj,
                Self,
                deny("type"),
                { req "value" => value: f64 },
                Self::Number { value }
            ),
            "percent" => usual_base::de_map!(
                obj,
                Self,
                deny("type"),
                { req "value" => value: f64 },
                Self::Percent { value }
            ),
            "percentile" => usual_base::de_map!(
                obj,
                Self,
                deny("type"),
                { req "value" => value: f64 },
                Self::Percentile { value }
            ),
            "formula" => usual_base::de_map!(
                obj,
                Self,
                deny("type"),
                { req "formula" => formula: String },
                Self::Formula { formula }
            ),
            other => Err(serde::de::Error::unknown_variant(
                other,
                &["min", "max", "number", "percent", "percentile", "formula"],
            )),
        }
    }
}

impl<'de> Deserialize<'de> for Threshold {
    fn deserialize<D: Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        usual_base::de::from_raw(d, Self::from_json_str)
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(deny_unknown_fields)]
pub struct ColorStop {
    pub at: Threshold,
    pub color: String,
}

// Files of versions 6 to 9 wrote a stop as `{ percent, color }` and an icon threshold as a
// percent: both still read.
fn color_stops_str(raw: &str) -> Result<Vec<ColorStop>, serde_json::Error> {
    usual_base::de::parse_array(raw, |item| {
        let obj = usual_base::de::scan_object(item)?;
        if obj.has("percent") {
            usual_base::de_map!(
                obj,
                ColorStop,
                deny(""),
                { req "percent" => percent: f64, req "color" => color: String },
                ColorStop {
                    at: Threshold::Percent { value: percent },
                    color,
                }
            )
        } else {
            serde_json::from_str::<ColorStop>(item)
        }
    })
}

fn thresholds_str(raw: &str) -> Result<Vec<Threshold>, serde_json::Error> {
    usual_base::de::parse_array(raw, |item| {
        if item.trim_start().starts_with('{') {
            Threshold::from_json_str(item)
        } else {
            serde_json::from_str::<f64>(item).map(|value| Threshold::Percent { value })
        }
    })
}

/// The icon treatment and bin count. Each set orders its icons from lowest to highest.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase")]
pub enum IconSet {
    ThreeArrows,
    ThreeArrowsGray,
    ThreeTriangles,
    ThreeTrafficLights,
    ThreeTrafficLightsRimmed,
    ThreeSigns,
    ThreeSymbolsCircled,
    ThreeSymbols,
    ThreeFlags,
    ThreeStars,
    FourArrows,
    FourArrowsGray,
    FourTrafficLights,
    FourRatings,
    FourRedToBlack,
    FiveArrows,
    FiveArrowsGray,
    FiveRatings,
    FiveQuarters,
    FiveBoxes,
}

impl IconSet {
    fn count(self) -> usize {
        match self {
            Self::FourArrows
            | Self::FourArrowsGray
            | Self::FourTrafficLights
            | Self::FourRatings
            | Self::FourRedToBlack => 4,
            Self::FiveArrows
            | Self::FiveArrowsGray
            | Self::FiveRatings
            | Self::FiveQuarters
            | Self::FiveBoxes => 5,
            _ => 3,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase")]
pub struct ConditionalFormat {
    pub row: u32,
    pub col: u32,
    #[serde(default, skip_serializing_if = "FormatPatch::is_empty")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub format: FormatPatch,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub border: Option<Border>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub data_bar: Option<DataBar>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub icon: Option<RuleIcon>,
    /// A data bar or icon set shows instead of the value.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub hide_value: bool,
    /// Pre-formatted display string when a matching rule sets `numberFormat` on a numeric cell.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub shown: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
pub struct DataBar {
    pub color: String,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub gradient: bool,
    /// Signed extent relative to the full cell width.
    pub fraction: f64,
    /// Where zero is measured from the left.
    pub axis: f64,
    /// Excel 2007's bar: its gradient fades to white, with no border.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub legacy: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
pub struct RuleIcon {
    pub set: IconSet,
    pub index: u32,
}

fn invalid() -> Error {
    Error::InvalidFormat("the conditional formatting rule's settings are invalid")
}

fn check_formula(formula: &str) -> Result<(), Error> {
    let len = formula.chars().count();
    if len > crate::MAX_INPUT_LEN {
        return Err(Error::InputTooLong { len });
    }
    if !formula.starts_with('=') || formula[1..].trim().is_empty() {
        return Err(invalid());
    }
    Ok(())
}

impl Threshold {
    fn check(&self, allow_bounds: bool) -> Result<(), Error> {
        match self {
            Self::Min | Self::Max if allow_bounds => Ok(()),
            Self::Number { value } if value.is_finite() => Ok(()),
            Self::Percent { value } | Self::Percentile { value }
                if (0.0..=100.0).contains(value) =>
            {
                Ok(())
            }
            Self::Formula { formula } => check_formula(formula),
            _ => Err(invalid()),
        }
    }

    fn formula_mut(&mut self) -> Option<&mut String> {
        match self {
            Self::Formula { formula } => Some(formula),
            _ => None,
        }
    }
}

impl ConditionalEffect {
    fn normalize(&mut self) -> Result<(), Error> {
        match self {
            Self::Condition { condition, format } => {
                condition.check().map_err(|_| invalid())?;
                format.normalize()
            }
            Self::CellValue {
                operator,
                formulas,
                format,
            } => {
                let two = matches!(
                    operator,
                    ValidationOperator::Between | ValidationOperator::Outside
                );
                if formulas.len() != 1 + usize::from(two) {
                    return Err(invalid());
                }
                for formula in formulas {
                    check_formula(formula)?;
                }
                format.normalize()
            }
            Self::Rank {
                count,
                percent,
                format,
                ..
            } => {
                if *count == 0 || *count > if *percent { 100 } else { 1000 } {
                    return Err(invalid());
                }
                format.normalize()
            }
            Self::Average {
                equal,
                std_dev,
                format,
                ..
            } => {
                if *std_dev > 3 || (*equal && *std_dev > 0) {
                    return Err(invalid());
                }
                format.normalize()
            }
            Self::Duplicate { format, .. }
            | Self::DateOccurring { format, .. }
            | Self::Errors { format, .. } => format.normalize(),
            Self::DataBar {
                color,
                negative_color,
                min,
                max,
                ..
            } => {
                normalize_color(color)?;
                if let Some(color) = negative_color {
                    normalize_color(color)?;
                }
                if matches!(min, Some(Threshold::Max)) || matches!(max, Some(Threshold::Min)) {
                    return Err(invalid());
                }
                for threshold in min.iter().chain(max.iter()) {
                    threshold.check(true)?;
                }
                Ok(())
            }
            Self::ColorScale { stops } => {
                let count = stops.len();
                if !(2..=3).contains(&count)
                    || matches!(stops[count - 1].at, Threshold::Min)
                    || matches!(stops[0].at, Threshold::Max)
                    || (count == 3 && matches!(stops[1].at, Threshold::Min | Threshold::Max))
                    || ordered_percents(stops.iter().map(|stop| &stop.at)).is_err()
                {
                    return Err(invalid());
                }
                for stop in stops {
                    stop.at.check(true)?;
                    normalize_color(&mut stop.color)?;
                }
                Ok(())
            }
            Self::Icons {
                set, thresholds, ..
            } => {
                if thresholds.len() + 1 != set.count() {
                    return Err(invalid());
                }
                for threshold in thresholds.iter() {
                    threshold.check(false)?;
                }
                ordered_percents(thresholds.iter())
            }
        }
    }

    /// The formulas the rule keeps, to follow sheets and names being renamed and moved.
    pub(crate) fn formulas_mut(&mut self) -> Vec<&mut String> {
        match self {
            Self::Condition {
                condition: Condition::CustomFormula { formula },
                ..
            } => vec![formula],
            Self::CellValue { formulas, .. } => formulas.iter_mut().collect(),
            Self::DataBar { min, max, .. } => min
                .iter_mut()
                .chain(max.iter_mut())
                .filter_map(Threshold::formula_mut)
                .collect(),
            Self::ColorScale { stops } => stops
                .iter_mut()
                .filter_map(|stop| stop.at.formula_mut())
                .collect(),
            Self::Icons { thresholds, .. } => thresholds
                .iter_mut()
                .filter_map(Threshold::formula_mut)
                .collect(),
            _ => Vec::new(),
        }
    }

    /// Whether the rule's formulas are written for a cell, and so need an anchor.
    fn relative(&self) -> bool {
        !self.clone().formulas_mut().is_empty()
    }
}

/// Points of one kind out of order (a lower percent after a higher) are refused, as Excel's
/// editor refuses them; kinds whose values depend on the data are checked when shown.
fn ordered_percents<'a>(points: impl Iterator<Item = &'a Threshold>) -> Result<(), Error> {
    let mut last: Option<(u8, f64)> = None;
    for point in points {
        let current = match point {
            Threshold::Number { value } => Some((0, *value)),
            Threshold::Percent { value } => Some((1, *value)),
            Threshold::Percentile { value } => Some((2, *value)),
            _ => None,
        };
        if let (Some((kind, before)), Some((now, value))) = (last, current)
            && kind == now
            && value < before
        {
            return Err(invalid());
        }
        if current.is_some() {
            last = current;
        }
    }
    Ok(())
}

pub(super) fn subtract_rules(rules: &mut Vec<ConditionalRule>, areas: &[Range]) {
    for area in areas {
        rules.retain_mut(|rule| {
            rule.ranges = rule
                .ranges
                .iter()
                .flat_map(|&range| match range.intersection(*area) {
                    Some(overlap) => range.around(overlap).collect(),
                    None => vec![range],
                })
                .collect();
            !rule.ranges.is_empty()
        });
    }
}

impl Workbook {
    /// The rules' formulas after a sheet's rows or columns move: by sheet, rule ID and the
    /// formulas in [`ConditionalEffect::formulas_mut`]'s order.
    pub(crate) fn rule_formulas_after_move(
        &self,
        from: usize,
        name: &str,
        change: crate::structure::Move,
    ) -> Result<Vec<(usize, String, Vec<String>)>, Error> {
        self.rule_formulas_rewritten(|index, formula| {
            crate::formula::moved_input(formula, change, |named| {
                named.map_or(index == from, |named| named == name)
            })
        })
    }

    /// The rules' formulas that `edit` changes (given the rule's sheet), checked to fit.
    pub(crate) fn rule_formulas_rewritten(
        &self,
        edit: impl Fn(usize, &str) -> Option<String>,
    ) -> Result<Vec<(usize, String, Vec<String>)>, Error> {
        let mut changed = Vec::new();
        for (index, sheet) in self.sheets.iter().enumerate() {
            for rule in &sheet.objects.conditional_rules {
                let mut effect = rule.effect.clone();
                let formulas = effect.formulas_mut();
                let mut any = false;
                let mut written = Vec::with_capacity(formulas.len());
                for formula in formulas {
                    match edit(index, formula) {
                        Some(next) => {
                            let len = next.chars().count();
                            if len > crate::MAX_INPUT_LEN {
                                return Err(Error::InputTooLong { len });
                            }
                            any = true;
                            written.push(next);
                        }
                        None => written.push(formula.clone()),
                    }
                }
                if any {
                    changed.push((index, rule.id.clone(), written));
                }
            }
        }
        Ok(changed)
    }

    pub(crate) fn set_rule_formulas(&mut self, changes: Vec<(usize, String, Vec<String>)>) {
        for (sheet, id, formulas) in changes {
            if let Some(rule) = self.sheets[sheet]
                .objects
                .conditional_rules
                .iter_mut()
                .find(|rule| rule.id == id)
            {
                for (slot, formula) in rule.effect.formulas_mut().into_iter().zip(formulas) {
                    *slot = formula;
                }
            }
        }
    }

    pub(super) fn set_conditional_rule(
        &mut self,
        id: &str,
        mut rule: ConditionalRule,
    ) -> Result<(), Error> {
        check_id(&rule.id)?;
        if rule.ranges.is_empty() {
            return Err(invalid());
        }
        for &range in &rule.ranges {
            range.check()?;
        }
        rule.effect.normalize()?;
        if let Some(border) = &mut rule.border {
            normalize_color(&mut border.color)?;
        }
        if rule.effect.relative() {
            let range = rule.ranges[0];
            let anchor = *rule.anchor.get_or_insert(CellRef {
                row: range.start_row,
                col: range.start_col,
            });
            CellRef::new(anchor.row, anchor.col)?;
        } else {
            rule.anchor = None;
        }
        let sheet = self.sheet_mut(id)?;
        let rules = &mut sheet.objects.conditional_rules;
        if let Some(existing) = rules.iter_mut().find(|existing| existing.id == rule.id) {
            *existing = rule;
        } else {
            rules.insert(0, rule);
        }
        Ok(())
    }

    pub(super) fn edit_rule_order(
        &mut self,
        sheet: &str,
        id: &str,
        to: Option<usize>,
    ) -> Result<(), Error> {
        let rules = &mut self.sheet_mut(sheet)?.objects.conditional_rules;
        let from =
            rules
                .iter()
                .position(|rule| rule.id == id)
                .ok_or_else(|| Error::UnknownObject {
                    kind: "conditional rule",
                    id: id.to_owned(),
                })?;
        if to.is_some_and(|to| to >= rules.len()) {
            return Err(Error::Bounds(
                "the conditional rule's priority is past the last rule",
            ));
        }
        let rule = rules.remove(from);
        if let Some(to) = to {
            rules.insert(to, rule);
        }
        Ok(())
    }

    pub(super) fn clear_conditional_rules(
        &mut self,
        sheet: &str,
        areas: Option<&[Range]>,
    ) -> Result<(), Error> {
        let rules = &mut self.sheet_mut(sheet)?.objects.conditional_rules;
        if let Some(areas) = areas {
            for area in areas {
                area.check()?;
            }
            subtract_rules(rules, areas);
        } else {
            rules.clear();
        }
        Ok(())
    }

    /// The sheet's conditional rules, in priority order.
    ///
    /// # Errors
    ///
    /// When no sheet has the ID.
    pub fn conditional_rules(&self, sheet: &str) -> Result<Vec<ConditionalRule>, Error> {
        Ok(self.sheet(sheet)?.objects.conditional_rules.clone())
    }

    /// Effective conditional effects in the requested area, ordered by row then column.
    ///
    /// # Errors
    ///
    /// When the sheet or range is invalid, or a query covers over one million cells.
    pub fn conditional_formats(
        &self,
        id: &str,
        area: Range,
    ) -> Result<Vec<ConditionalFormat>, Error> {
        let index = self.sheet_index(id)?;
        area.check()?;
        let Some(area) = area.intersection(self.sheets[index].bounds()) else {
            return Ok(Vec::new());
        };
        if u64::from(area.end_row - area.start_row + 1)
            * u64::from(area.end_col - area.start_col + 1)
            > 1_000_000
        {
            return Err(Error::Bounds(
                "a conditional formatting query can cover up to one million cells",
            ));
        }
        let rules = &self.sheets[index].objects.conditional_rules;
        let mut result = BTreeMap::new();
        let mut stopped = BTreeSet::new();
        for rule in rules {
            let visible = rule
                .ranges
                .iter()
                .filter_map(|range| range.intersection(area))
                .collect::<Vec<_>>();
            if visible.is_empty() {
                continue;
            }
            let stats = if rule.effect.needs_stats() {
                Stats::new(self, index, rule)
            } else {
                Stats::default()
            };
            let mut seen = BTreeSet::new();
            for inside in visible {
                for row in inside.start_row..=inside.end_row {
                    for col in inside.start_col..=inside.end_col {
                        let at = CellRef { row, col };
                        if stopped.contains(&at) || !seen.insert(at) {
                            continue;
                        }
                        let value = self.calculated_value_at(index, at);
                        let Some(effect) = self.rule_effect(index, at, rule, &stats, &value) else {
                            continue;
                        };
                        if rule.stop_if_true {
                            stopped.insert(at);
                        }
                        let result = result.entry(at).or_insert_with(|| ConditionalFormat {
                            row,
                            col,
                            format: FormatPatch::default(),
                            border: None,
                            data_bar: None,
                            icon: None,
                            hide_value: false,
                            shown: None,
                        });
                        if result.border.is_none() {
                            result.border.clone_from(&rule.border);
                        }
                        apply_effect(result, effect);
                    }
                }
            }
        }
        Ok(result
            .into_iter()
            .filter_map(|(at, mut cf)| {
                let non_empty = !cf.format.is_empty()
                    || cf.border.is_some()
                    || cf.data_bar.is_some()
                    || cf.icon.is_some();
                if !non_empty {
                    return None;
                }
                if let Change::Set(ref nf) = cf.format.number_format
                    && let Value::Number(n) = self.calculated_value_at(index, at)
                {
                    cf.shown = Some(crate::numfmt::format_number(n, Some(nf)).text);
                }
                Some(cf)
            })
            .collect())
    }

    fn rule_effect<'a>(
        &self,
        sheet: usize,
        at: CellRef,
        rule: &'a ConditionalRule,
        stats: &Stats,
        value: &Value,
    ) -> Option<Effect<'a>> {
        let anchored = |formula: &str| {
            let anchor = rule.anchor?;
            let moved = translate_formula(
                formula,
                i64::from(at.row) - i64::from(anchor.row),
                i64::from(at.col) - i64::from(anchor.col),
            );
            Some(evaluate(&self.formulas, &self.sheets, sheet, at, &moved))
        };
        let format = |holds: bool, format| holds.then_some(Effect::Format(format));
        match &rule.effect {
            ConditionalEffect::Condition { condition, format } => {
                let holds = if let Condition::CustomFormula { formula } = condition {
                    match anchored(formula) {
                        Some(Value::Bool(b)) => b,
                        Some(Value::Number(n)) => n != 0.0,
                        _ => false,
                    }
                } else {
                    condition.holds(value, &value_text(value), self.formulas.now().floor())
                };
                holds.then_some(Effect::Format(format))
            }
            ConditionalEffect::CellValue {
                operator,
                formulas,
                format: patch,
            } => {
                let operands = formulas
                    .iter()
                    .map(|formula| anchored(formula))
                    .collect::<Option<Vec<_>>>()?;
                format(cell_value_holds(*operator, value, &operands), patch)
            }
            ConditionalEffect::DateOccurring {
                period,
                format: patch,
            } => {
                let Value::Number(n) = value else {
                    return None;
                };
                format(period.holds(n.floor(), self.formulas.now().floor()), patch)
            }
            ConditionalEffect::Errors {
                errors,
                format: patch,
            } => format(matches!(value, Value::Error(_)) == *errors, patch),
            effect => stats.effect(effect, value),
        }
    }
}

impl DatePeriod {
    fn holds(self, day: f64, today: f64) -> bool {
        // Day 1 (31 December 1899) was a Sunday.
        let week_start = today - (today - 1.0).rem_euclid(7.0);
        let month = |offset: i32| {
            let first = crate::numfmt::months_after(today, offset);
            let (_, _, day_of_month) = crate::numfmt::date_of(first);
            let start = first - f64::from(day_of_month - 1);
            (start, crate::numfmt::months_after(start, 1))
        };
        let (start, end) = match self {
            Self::Yesterday => (today - 1.0, today),
            Self::Today => (today, today + 1.0),
            Self::Tomorrow => (today + 1.0, today + 2.0),
            Self::Last7Days => (today - 6.0, today + 1.0),
            Self::LastWeek => (week_start - 7.0, week_start),
            Self::ThisWeek => (week_start, week_start + 7.0),
            Self::NextWeek => (week_start + 7.0, week_start + 14.0),
            Self::LastMonth => month(-1),
            Self::ThisMonth => month(0),
            Self::NextMonth => month(1),
        };
        (start..end).contains(&day)
    }
}

fn cell_value_holds(operator: ValidationOperator, value: &Value, operands: &[Value]) -> bool {
    use ValidationOperator as O;
    let order = |operand: &Value| compare_values(value, operand);
    match operator {
        O::Between | O::Outside => {
            let (Some(a), Some(b)) = (operands.first(), operands.get(1)) else {
                return false;
            };
            // Either order, as Excel: between 10 and 1 is between 1 and 10.
            let (low, high) = if compare_values(a, b) == Some(Ordering::Greater) {
                (b, a)
            } else {
                (a, b)
            };
            let (Some(above), Some(below)) = (order(low), order(high)) else {
                return false;
            };
            let inside = above.is_ge() && below.is_le();
            inside == (operator == O::Between)
        }
        _ => operands
            .first()
            .and_then(order)
            .is_some_and(|ordering| match operator {
                O::Equal => ordering.is_eq(),
                O::NotEqual => ordering.is_ne(),
                O::Less => ordering.is_lt(),
                O::LessOrEqual => ordering.is_le(),
                O::Greater => ordering.is_gt(),
                _ => ordering.is_ge(),
            }),
    }
}

impl ConditionalEffect {
    fn needs_stats(&self) -> bool {
        matches!(
            self,
            Self::Duplicate { .. }
                | Self::Rank { .. }
                | Self::Average { .. }
                | Self::DataBar { .. }
                | Self::ColorScale { .. }
                | Self::Icons { .. }
        )
    }
}

enum Effect<'a> {
    Format(&'a FormatPatch),
    Color(String),
    Bar(DataBar, bool),
    Icon(RuleIcon, bool),
}

fn apply_effect(result: &mut ConditionalFormat, effect: Effect<'_>) {
    match effect {
        Effect::Format(format) => result.format.fill_missing(format),
        Effect::Color(color) if result.format.fill_color.is_keep() => {
            result.format.fill_color = Change::Set(color);
        }
        Effect::Bar(bar, hide) if result.data_bar.is_none() => {
            result.data_bar = Some(bar);
            result.hide_value |= hide;
        }
        Effect::Icon(icon, hide) if result.icon.is_none() => {
            result.icon = Some(icon);
            result.hide_value |= hide;
        }
        _ => {}
    }
}

/// What a rule's ranking, scale or bar needs from all of its cells, each counted once.
#[derive(Default)]
struct Stats {
    counts: HashMap<String, usize>,
    /// The rule's numbers, ascending.
    numbers: Vec<f64>,
    cutoff: Option<f64>,
    /// The points of a color scale, a bar's ends, or an icon set's thresholds.
    points: Vec<Option<f64>>,
}

impl Stats {
    fn new(workbook: &Workbook, sheet: usize, rule: &ConditionalRule) -> Self {
        let values = rule_values(workbook, sheet, &rule.ranges);
        let mut stats = Self::default();
        if matches!(rule.effect, ConditionalEffect::Duplicate { .. }) {
            for key in values.iter().filter_map(duplicate_key) {
                *stats.counts.entry(key).or_default() += 1;
            }
            return stats;
        }
        stats.numbers = values.iter().filter_map(number).collect();
        usual_base::sort::sort_by(&mut stats.numbers, f64::total_cmp);
        let numbers = &stats.numbers;
        let resolve =
            |threshold: &Threshold| resolve_threshold(workbook, sheet, rule, threshold, numbers);
        match &rule.effect {
            ConditionalEffect::Rank {
                bottom,
                percent,
                count,
                ..
            } if !numbers.is_empty() => {
                let count = *count as usize;
                // Excel takes the whole number of items the percent gives, at least one.
                let n = if *percent {
                    (numbers.len() * count / 100).max(1)
                } else {
                    count
                }
                .min(numbers.len());
                stats.cutoff = Some(numbers[if *bottom { n - 1 } else { numbers.len() - n }]);
            }
            ConditionalEffect::Average { std_dev, .. } if !numbers.is_empty() => {
                #[allow(clippy::cast_precision_loss)]
                let count = numbers.len() as f64;
                let mean = numbers.iter().map(|n| n / count).sum::<f64>();
                let spread = if *std_dev > 0 {
                    let variance = numbers.iter().map(|n| (n - mean).powi(2)).sum::<f64>() / count;
                    f64::from(*std_dev) * variance.sqrt()
                } else {
                    0.0
                };
                stats.cutoff = Some(mean);
                stats.points = vec![Some(spread)];
            }
            ConditionalEffect::DataBar {
                min, max, legacy, ..
            } if !numbers.is_empty() => {
                let (lowest, highest) = (numbers[0], numbers[numbers.len() - 1]);
                let (lowest, highest) = if *legacy {
                    (lowest, highest)
                } else {
                    (lowest.min(0.0), highest.max(0.0))
                };
                let low = min.as_ref().map_or(Some(lowest), resolve);
                let high = max.as_ref().map_or(Some(highest), resolve);
                stats.points = vec![low, high];
            }
            ConditionalEffect::ColorScale { stops } if !numbers.is_empty() => {
                stats.points = stops.iter().map(|stop| resolve(&stop.at)).collect();
            }
            ConditionalEffect::Icons { thresholds, .. } if !numbers.is_empty() => {
                stats.points = thresholds.iter().map(resolve).collect();
            }
            _ => {}
        }
        stats
    }

    fn effect<'a>(&self, effect: &'a ConditionalEffect, value: &Value) -> Option<Effect<'a>> {
        if let ConditionalEffect::Duplicate { unique, format } = effect {
            let key = duplicate_key(value)?;
            let count = *self.counts.get(&key)?;
            return if *unique { count == 1 } else { count > 1 }.then_some(Effect::Format(format));
        }
        let n = number(value)?;
        match effect {
            ConditionalEffect::Rank { bottom, format, .. } => {
                let cutoff = self.cutoff?;
                if *bottom { n <= cutoff } else { n >= cutoff }.then_some(Effect::Format(format))
            }
            ConditionalEffect::Average {
                below,
                equal,
                format,
                ..
            } => {
                let mean = self.cutoff?;
                let spread = self.points.first().copied().flatten().unwrap_or(0.0);
                let holds = match (*below, *equal || spread > 0.0) {
                    (true, true) => n <= mean - spread,
                    (true, false) => n < mean,
                    (false, true) => n >= mean + spread,
                    (false, false) => n > mean,
                };
                holds.then_some(Effect::Format(format))
            }
            ConditionalEffect::DataBar {
                color,
                negative_color,
                gradient,
                bar_only,
                legacy,
                ..
            } => {
                let (Some(left), Some(right)) = (self.points[0], self.points[1]) else {
                    return None;
                };
                let (left, right) = if left <= right {
                    (left, right)
                } else {
                    (right, left)
                };
                let bar = if *legacy {
                    legacy_bar(color, n, left, right)
                } else {
                    data_bar(color, negative_color.as_deref(), *gradient, n, left, right)
                };
                Some(Effect::Bar(bar, *bar_only))
            }
            ConditionalEffect::ColorScale { stops } => {
                self.scale_color(stops, n).map(Effect::Color)
            }
            ConditionalEffect::Icons {
                set,
                reverse,
                icon_only,
                ..
            } => {
                // A threshold a formula could not give does not raise the icon.
                let index = self
                    .points
                    .iter()
                    .filter(|point| point.is_some_and(|point| n >= point))
                    .count();
                let index = if *reverse {
                    self.points.len() - index
                } else {
                    index
                };
                Some(Effect::Icon(
                    RuleIcon {
                        set: *set,
                        index: index as u32,
                    },
                    *icon_only,
                ))
            }
            _ => None,
        }
    }
}

/// The values of the populated cells in the ranges, each cell once, spilled values included.
fn rule_values(workbook: &Workbook, sheet: usize, ranges: &[Range]) -> Vec<Value> {
    let data = &workbook.sheets[sheet];
    let mut cells = BTreeSet::new();
    for range in ranges {
        cells.extend(data.cells.range(*range).map(|(at, _)| at));
    }
    let spilled = workbook.formulas.spilled_cells(sheet);
    cells.extend(
        spilled
            .iter()
            .map(|(at, _)| *at)
            .filter(|&at| ranges.iter().any(|range| range.has(at))),
    );
    cells
        .into_iter()
        .map(|at| workbook.calculated_value_at(sheet, at))
        .collect()
}

fn resolve_threshold(
    workbook: &Workbook,
    sheet: usize,
    rule: &ConditionalRule,
    threshold: &Threshold,
    numbers: &[f64],
) -> Option<f64> {
    let (min, max) = (*numbers.first()?, *numbers.last()?);
    match threshold {
        Threshold::Min => Some(min),
        Threshold::Max => Some(max),
        Threshold::Number { value } => Some(*value),
        Threshold::Percent { value } => Some(min + (max - min) * value / 100.0),
        Threshold::Percentile { value } => {
            // PERCENTILE.INC.
            #[allow(clippy::cast_precision_loss)]
            let rank = value / 100.0 * (numbers.len() - 1) as f64;
            let lower = rank.floor();
            #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
            let index = lower as usize;
            let next = numbers.get(index + 1).copied().unwrap_or(numbers[index]);
            Some(numbers[index] + (rank - lower) * (next - numbers[index]))
        }
        Threshold::Formula { formula } => {
            let at = rule.anchor.unwrap_or(CellRef {
                row: rule.ranges[0].start_row,
                col: rule.ranges[0].start_col,
            });
            number(&evaluate(
                &workbook.formulas,
                &workbook.sheets,
                sheet,
                at,
                formula,
            ))
        }
    }
}

impl Stats {
    /// A color scale's color for a number: a stop's own at or past it, or between two stops.
    fn scale_color(&self, stops: &[ColorStop], n: f64) -> Option<String> {
        let points = self.points.iter().copied().collect::<Option<Vec<_>>>()?;
        if n <= points[0] {
            return Some(stops[0].color.clone());
        }
        let last = points.len() - 1;
        if n >= points[last] {
            return Some(stops[last].color.clone());
        }
        let idx = points.partition_point(|point| *point <= n).clamp(1, last);
        let t = position(n, points[idx - 1], points[idx]);
        Some(mix_color(
            rgb(&stops[idx - 1].color),
            rgb(&stops[idx].color),
            t,
        ))
    }
}

/// Excel 2010's bar: from an axis at zero, negative values in their own colour.
fn data_bar(
    color: &str,
    negative_color: Option<&str>,
    gradient: bool,
    n: f64,
    left: f64,
    right: f64,
) -> DataBar {
    let axis = if left >= 0.0 {
        0.0
    } else if right <= 0.0 {
        1.0
    } else {
        position(0.0, left, right)
    };
    let color = if n < 0.0 {
        negative_color.unwrap_or("#ff0000")
    } else {
        color
    };
    DataBar {
        color: color.to_owned(),
        gradient,
        fraction: if n == 0.0 {
            0.0
        } else {
            position(n, left, right) - axis
        },
        axis,
        legacy: false,
    }
}

/// Excel 2007's bar: the lowest value's is a tenth of the cell, the highest's nine tenths, and
/// the rest in proportion between them.
fn legacy_bar(color: &str, n: f64, low: f64, high: f64) -> DataBar {
    let along = if high > low {
        ((n - low) / (high - low)).clamp(0.0, 1.0)
    } else {
        0.0
    };
    DataBar {
        color: color.to_owned(),
        gradient: true,
        fraction: 0.1 + 0.8 * along,
        axis: 0.0,
        legacy: true,
    }
}

fn position(value: f64, min: f64, max: f64) -> f64 {
    if value <= min {
        0.0
    } else if value >= max {
        1.0
    } else {
        let span = max - min;
        if span.is_finite() {
            (value - min) / span
        } else {
            let scale = min.abs().max(max.abs());
            ((value / scale - min / scale) / (max / scale - min / scale)).clamp(0.0, 1.0)
        }
    }
}

fn number(value: &Value) -> Option<f64> {
    match value {
        Value::Number(value) if value.is_finite() => Some(*value),
        _ => None,
    }
}

fn duplicate_key(value: &Value) -> Option<String> {
    Some(match value {
        Value::Empty => return None,
        Value::Text(t) if t.is_empty() => return None,
        Value::Text(t) => format!("t{}", t.to_lowercase()),
        Value::Number(n) => format!("n{}", if *n == 0.0 { 0.0 } else { *n }),
        Value::Bool(b) => format!("b{b}"),
        Value::Error(code) => format!("e{code:?}"),
    })
}
