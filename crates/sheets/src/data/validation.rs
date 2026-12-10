//! Worksheet validation: local rules and evaluation of a proposed value.

use serde::{Deserialize, Serialize};

use crate::formula::{evaluate, moved_input, removed_sheet, renamed_qualifiers};
use crate::objects::moves::{Moved, move_range, moved_or_gone};
use crate::range::{Region, Regions};
use crate::structure::{Move, Shift};
use crate::{CellRef, Error, MAX_INPUT_LEN, Range, Value, Workbook, translate_formula};

use super::ValidationRangeSource;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase")]
pub enum ValidationAlertStyle {
    /// Excel's Stop: a failing input is refused.
    Blocking,
    /// Excel's Warning: the person decides whether to keep a failing input (default No).
    Warning,
    /// Excel's Information: the person is told, and keeps the input unless they cancel.
    Information,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(deny_unknown_fields)]
pub struct ValidationMessage {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub text: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(deny_unknown_fields)]
pub struct ValidationAlert {
    pub style: ValidationAlertStyle,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub message: Option<ValidationMessage>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase")]
pub enum ValidationOperator {
    Between,
    Outside,
    Equal,
    NotEqual,
    Less,
    LessOrEqual,
    Greater,
    GreaterOrEqual,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(tag = "type", rename_all = "camelCase", deny_unknown_fields)]
pub enum ValidationBound {
    Value { value: f64 },
    Formula { formula: String },
}

impl ValidationBound {
    fn from_json_str(raw: &str) -> Result<Self, serde_json::Error> {
        let obj = usual_base::de::scan_object(raw)?;
        let kind = obj
            .kind()
            .ok_or_else(|| usual_base::de::missing_field("type"))?;
        match kind.as_str() {
            "value" => usual_base::de_map!(
                obj,
                Self,
                deny("type"),
                { req "value" => value: f64 },
                Self::Value { value }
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
                &["value", "formula"],
            )),
        }
    }
}

impl<'de> Deserialize<'de> for ValidationBound {
    fn deserialize<D: serde::Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        usual_base::de::from_raw(d, Self::from_json_str)
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(deny_unknown_fields)]
pub struct ValidationComparison {
    pub operator: ValidationOperator,
    pub first: ValidationBound,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub second: Option<ValidationBound>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(tag = "type", rename_all = "camelCase", deny_unknown_fields)]
pub enum ValidationList {
    Values {
        values: Vec<String>,
    },
    Range {
        source: ValidationRangeSource,
    },
    /// Excel's Source written as a formula (`=Fruits`, `=$A$1:$A$9`, `=INDIRECT(B1)`),
    /// for the rule's first cell: its values, row by row, are the choices.
    Formula {
        formula: String,
    },
    /// A list source removed by a structural edit.
    Unavailable,
}

impl ValidationList {
    fn from_json_str(raw: &str) -> Result<Self, serde_json::Error> {
        let obj = usual_base::de::scan_object(raw)?;
        let kind = obj
            .kind()
            .ok_or_else(|| usual_base::de::missing_field("type"))?;
        match kind.as_str() {
            "values" => usual_base::de_map!(
                obj,
                Self,
                deny("type"),
                { req "values" => values: Vec<String> },
                Self::Values { values }
            ),
            "range" => usual_base::de_map!(
                obj,
                Self,
                deny("type"),
                { req "source" => source: ValidationRangeSource },
                Self::Range { source }
            ),
            "formula" => usual_base::de_map!(
                obj,
                Self,
                deny("type"),
                { req "formula" => formula: String },
                Self::Formula { formula }
            ),
            "unavailable" => usual_base::de_map!(obj, Self, deny("type"), {}, Self::Unavailable),
            other => Err(serde::de::Error::unknown_variant(
                other,
                &["values", "range", "formula", "unavailable"],
            )),
        }
    }
}

impl<'de> Deserialize<'de> for ValidationList {
    fn deserialize<D: serde::Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        usual_base::de::from_raw(d, Self::from_json_str)
    }
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(tag = "type", rename_all = "camelCase", deny_unknown_fields)]
pub enum ValidationCriteria {
    /// Excel's Any value: only the input message is shown.
    Any,
    WholeNumber {
        comparison: ValidationComparison,
    },
    Decimal {
        comparison: ValidationComparison,
    },
    Date {
        comparison: ValidationComparison,
    },
    Time {
        comparison: ValidationComparison,
    },
    TextLength {
        comparison: ValidationComparison,
    },
    List {
        source: ValidationList,
    },
    Custom {
        formula: String,
    },
}

impl ValidationCriteria {
    fn from_json_str(raw: &str) -> Result<Self, serde_json::Error> {
        let obj = usual_base::de::scan_object(raw)?;
        let kind = obj
            .kind()
            .ok_or_else(|| usual_base::de::missing_field("type"))?;
        match kind.as_str() {
            "any" => usual_base::de_map!(obj, Self, deny("type"), {}, Self::Any),
            "wholeNumber" => usual_base::de_map!(
                obj,
                Self,
                deny("type"),
                { req "comparison" => comparison: ValidationComparison },
                Self::WholeNumber { comparison }
            ),
            "decimal" => usual_base::de_map!(
                obj,
                Self,
                deny("type"),
                { req "comparison" => comparison: ValidationComparison },
                Self::Decimal { comparison }
            ),
            "date" => usual_base::de_map!(
                obj,
                Self,
                deny("type"),
                { req "comparison" => comparison: ValidationComparison },
                Self::Date { comparison }
            ),
            "time" => usual_base::de_map!(
                obj,
                Self,
                deny("type"),
                { req "comparison" => comparison: ValidationComparison },
                Self::Time { comparison }
            ),
            "textLength" => usual_base::de_map!(
                obj,
                Self,
                deny("type"),
                { req "comparison" => comparison: ValidationComparison },
                Self::TextLength { comparison }
            ),
            "list" => usual_base::de_map!(
                obj,
                Self,
                deny("type"),
                { req "source" => source: ValidationList },
                Self::List { source }
            ),
            "custom" => usual_base::de_map!(
                obj,
                Self,
                deny("type"),
                { req "formula" => formula: String },
                Self::Custom { formula }
            ),
            other => Err(serde::de::Error::unknown_variant(
                other,
                &[
                    "any",
                    "wholeNumber",
                    "decimal",
                    "date",
                    "time",
                    "textLength",
                    "list",
                    "custom",
                ],
            )),
        }
    }
}

impl<'de> Deserialize<'de> for ValidationCriteria {
    fn deserialize<D: serde::Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        usual_base::de::from_raw(d, Self::from_json_str)
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DataValidation {
    pub criteria: ValidationCriteria,
    pub ignore_blank: bool,
    /// Excel's In-cell dropdown, for a list: whether the cell offers its choices.
    #[serde(default = "yes", skip_serializing_if = "is_true")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub in_cell_dropdown: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub input_message: Option<ValidationMessage>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub error_alert: Option<ValidationAlert>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(deny_unknown_fields)]
pub struct ValidationResult {
    pub valid: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub alert: Option<ValidationAlert>,
}

fn yes() -> bool {
    true
}

#[allow(clippy::trivially_copy_pass_by_ref)]
fn is_true(value: &bool) -> bool {
    *value
}

pub(crate) type ValidationRegions = Regions<DataValidation>;

fn check_formula(formula: &str) -> Result<(), Error> {
    let len = formula.chars().count();
    if len > MAX_INPUT_LEN {
        return Err(Error::InputTooLong { len });
    }
    if !formula.starts_with('=') || formula[1..].trim().is_empty() {
        return Err(Error::InvalidData("a validation formula must start with ="));
    }
    Ok(())
}

impl ValidationComparison {
    pub(crate) fn check(&self) -> Result<(), Error> {
        if matches!(
            self.operator,
            ValidationOperator::Between | ValidationOperator::Outside
        ) != self.second.is_some()
        {
            return Err(Error::InvalidData(
                "between and outside need two bounds, other comparisons need one",
            ));
        }
        for bound in std::iter::once(&self.first).chain(&self.second) {
            match bound {
                ValidationBound::Value { value } if !value.is_finite() => {
                    return Err(Error::InvalidData(
                        "a validation bound must be a finite number",
                    ));
                }
                ValidationBound::Formula { formula } => check_formula(formula)?,
                ValidationBound::Value { .. } => {}
            }
        }
        Ok(())
    }

    fn matches(&self, value: f64, calculate: impl Fn(&str) -> Value) -> bool {
        let resolved = |bound: &ValidationBound| match bound {
            ValidationBound::Value { value } => Some(*value),
            ValidationBound::Formula { formula } => match calculate(formula) {
                Value::Number(n) => Some(n),
                _ => None,
            },
        };
        let Some(first) = resolved(&self.first) else {
            return false;
        };
        match self.operator {
            ValidationOperator::Between | ValidationOperator::Outside => self
                .second
                .as_ref()
                .and_then(resolved)
                .is_some_and(|second| {
                    let between = (first..=second).contains(&value);
                    first <= second
                        && if self.operator == ValidationOperator::Between {
                            between
                        } else {
                            !between
                        }
                }),
            ValidationOperator::Equal => value
                .partial_cmp(&first)
                .is_some_and(std::cmp::Ordering::is_eq),
            ValidationOperator::NotEqual => value
                .partial_cmp(&first)
                .is_some_and(std::cmp::Ordering::is_ne),
            ValidationOperator::Less => value < first,
            ValidationOperator::LessOrEqual => value <= first,
            ValidationOperator::Greater => value > first,
            ValidationOperator::GreaterOrEqual => value >= first,
        }
    }
}

impl ValidationMessage {
    pub(crate) fn check(&self) -> Result<(), Error> {
        if self
            .title
            .as_ref()
            .is_some_and(|text| text.chars().count() > 32)
            || self
                .text
                .as_ref()
                .is_some_and(|text| text.chars().count() > 255)
        {
            return Err(Error::InvalidData(
                "a validation message has up to 32 title characters and 255 body characters",
            ));
        }
        Ok(())
    }
}

impl DataValidation {
    pub(crate) fn check(&self) -> Result<(), Error> {
        if let Some(message) = &self.input_message {
            message.check()?;
        }
        if let Some(message) = self
            .error_alert
            .as_ref()
            .and_then(|alert| alert.message.as_ref())
        {
            message.check()?;
        }
        match &self.criteria {
            ValidationCriteria::WholeNumber { comparison }
            | ValidationCriteria::Decimal { comparison }
            | ValidationCriteria::Date { comparison }
            | ValidationCriteria::Time { comparison }
            | ValidationCriteria::TextLength { comparison } => comparison.check(),
            ValidationCriteria::Custom { formula } => check_formula(formula),
            ValidationCriteria::Any => Ok(()),
            ValidationCriteria::List { source } => match source {
                ValidationList::Values { values } => {
                    if values.is_empty()
                        || values.len() > 1000
                        || values
                            .iter()
                            .any(|value| value.chars().count() > MAX_INPUT_LEN)
                    {
                        return Err(Error::InvalidData(
                            "a validation list needs from one to 1,000 valid entries",
                        ));
                    }
                    Ok(())
                }
                ValidationList::Range { source } => {
                    source.range.check()?;
                    if source.sheet.is_empty()
                        || (source.range.start_row != source.range.end_row
                            && source.range.start_col != source.range.end_col)
                    {
                        return Err(Error::InvalidData(
                            "a list source needs a sheet and one row or column",
                        ));
                    }
                    Ok(())
                }
                ValidationList::Formula { formula } => check_formula(formula),
                ValidationList::Unavailable => Ok(()),
            },
        }
    }

    /// Whether checking a value may read cells: a formula, or a list that includes this cell.
    fn reads_cells(&self, sheet: &str, at: CellRef) -> bool {
        match &self.criteria {
            ValidationCriteria::WholeNumber { comparison }
            | ValidationCriteria::Decimal { comparison }
            | ValidationCriteria::Date { comparison }
            | ValidationCriteria::Time { comparison }
            | ValidationCriteria::TextLength { comparison } => std::iter::once(&comparison.first)
                .chain(&comparison.second)
                .any(|bound| matches!(bound, ValidationBound::Formula { .. })),
            ValidationCriteria::Custom { .. }
            | ValidationCriteria::List {
                source: ValidationList::Formula { .. },
            } => true,
            ValidationCriteria::List {
                source: ValidationList::Range { source },
            } => source.sheet == sheet && source.range.has(at),
            ValidationCriteria::List { .. } | ValidationCriteria::Any => false,
        }
    }

    pub(crate) fn rewrite(&mut self, edit: impl Fn(&str) -> Option<String>) -> Result<(), Error> {
        let change = |formula: &mut String| {
            if let Some(text) = edit(formula) {
                check_formula(&text)?;
                *formula = text;
            }
            Ok(())
        };
        match &mut self.criteria {
            ValidationCriteria::WholeNumber { comparison }
            | ValidationCriteria::Decimal { comparison }
            | ValidationCriteria::Date { comparison }
            | ValidationCriteria::Time { comparison }
            | ValidationCriteria::TextLength { comparison } => {
                for bound in std::iter::once(&mut comparison.first).chain(&mut comparison.second) {
                    if let ValidationBound::Formula { formula } = bound {
                        change(formula)?;
                    }
                }
            }
            ValidationCriteria::Custom { formula }
            | ValidationCriteria::List {
                source: ValidationList::Formula { formula },
            } => change(formula)?,
            ValidationCriteria::List { .. } | ValidationCriteria::Any => {}
        }
        Ok(())
    }

    pub(crate) fn translated(&self, from: Range, to: Range) -> Result<Self, Error> {
        let mut result = self.clone();
        let rows = i64::from(to.start_row) - i64::from(from.start_row);
        let cols = i64::from(to.start_col) - i64::from(from.start_col);
        if rows != 0 || cols != 0 {
            result.rewrite(|input| Some(translate_formula(input, rows, cols)))?;
        }
        Ok(result)
    }
}

impl Workbook {
    /// The applicable validation rule, interpreted from the requested cell.
    ///
    /// # Errors
    /// Returns an error for an unknown sheet or invalid address.
    pub fn data_validation(
        &self,
        sheet: &str,
        at: CellRef,
    ) -> Result<Option<DataValidation>, Error> {
        CellRef::new(at.row, at.col)?;
        let data = self.sheet(sheet)?;
        data.validation
            .iter()
            .find(|part| part.range.has(at))
            .map(|part| {
                part.value.translated(
                    part.range,
                    Range {
                        start_row: at.row,
                        end_row: at.row,
                        start_col: at.col,
                        end_col: at.col,
                    },
                )
            })
            .transpose()
    }

    /// Checks a proposed edit without changing the current workbook.
    ///
    /// # Errors
    /// Returns an error for an invalid edit, address or sheet.
    pub fn validate_cell_input(
        &self,
        sheet: &str,
        at: CellRef,
        input: &str,
    ) -> Result<ValidationResult, Error> {
        let Some(rule) = self.data_validation(sheet, at)? else {
            return Ok(ValidationResult {
                valid: true,
                alert: None,
            });
        };
        let index = self.sheet_index(sheet)?;
        let blank = |value: &Value| {
            *value == Value::Empty || matches!(value, Value::Text(text) if text.is_empty())
        };
        // Most rules read only the proposed value: work it out as typing would, without a
        // copy of the workbook. A formula, or a rule whose formulas or list may read the cell
        // itself, is checked on a copy with the input in place.
        if !input.starts_with('=') && !rule.reads_cells(sheet, at) {
            CellRef::new(at.row, at.col)?;
            let len = input.chars().count();
            if len > MAX_INPUT_LEN {
                return Err(Error::InputTooLong { len });
            }
            let current = self.sheets[index]
                .formats
                .get(at)
                .and_then(|&id| self.styles.get(id).number_format.as_ref());
            let (entry, _) =
                crate::numfmt::entry(input.to_owned(), current, self.formulas.this_year());
            let value = if entry.trim().is_empty() {
                Value::Empty
            } else {
                Value::parse(&entry).unwrap_or(Value::Empty)
            };
            let valid = (rule.ignore_blank && blank(&value))
                || self.meets_validation(index, at, &rule.criteria, &value);
            return Ok(ValidationResult {
                valid,
                alert: if valid { None } else { rule.error_alert },
            });
        }
        CellRef::new(at.row, at.col)?;
        let len = input.chars().count();
        if len > MAX_INPUT_LEN {
            return Err(Error::InputTooLong { len });
        }
        self.sheets[index].check_uncovered(at)?;
        let current = self.sheets[index]
            .formats
            .get(at)
            .and_then(|&id| self.styles.get(id).number_format.as_ref());
        let (entry, _) = crate::numfmt::entry(input.to_owned(), current, self.formulas.this_year());
        let entry = self.stored_formula(entry);
        let stored_len = entry.chars().count();
        if stored_len > MAX_INPUT_LEN {
            return Err(Error::InputTooLong { len: stored_len });
        }
        let place = crate::formula::Place { sheet: index, at };
        let (value, overrides) = self
            .formulas
            .preview_cell_overrides(&self.sheets, place, &entry);
        let ov_formula = if entry.starts_with('=') {
            Some((place, Some(entry.as_str())))
        } else {
            Some((place, None))
        };
        let valid = (rule.ignore_blank && blank(&value))
            || self.meets_validation_with_overrides(
                index,
                at,
                &rule.criteria,
                &value,
                &overrides,
                ov_formula,
            );
        Ok(ValidationResult {
            valid,
            alert: if valid { None } else { rule.error_alert },
        })
    }

    fn meets_validation(
        &self,
        sheet: usize,
        at: CellRef,
        criteria: &ValidationCriteria,
        value: &Value,
    ) -> bool {
        let calculate = |input: &str| evaluate(&self.formulas, &self.sheets, sheet, at, input);
        self.meets_validation_with(sheet, at, criteria, value, calculate, None, None)
    }

    fn meets_validation_with_overrides(
        &self,
        sheet: usize,
        at: CellRef,
        criteria: &ValidationCriteria,
        value: &Value,
        overrides: &usual_base::FxHashMap<crate::formula::Place, Value>,
        override_formula: Option<(crate::formula::Place, Option<&str>)>,
    ) -> bool {
        let calculate = |input: &str| {
            crate::formula::evaluate_with_overrides(
                &self.formulas,
                &self.sheets,
                sheet,
                at,
                input,
                overrides,
                override_formula,
            )
        };
        self.meets_validation_with(
            sheet,
            at,
            criteria,
            value,
            calculate,
            Some(overrides),
            override_formula,
        )
    }

    #[allow(clippy::too_many_arguments)]
    fn meets_validation_with(
        &self,
        sheet: usize,
        at: CellRef,
        criteria: &ValidationCriteria,
        value: &Value,
        calculate: impl Fn(&str) -> Value,
        overrides: Option<&usual_base::FxHashMap<crate::formula::Place, Value>>,
        override_formula: Option<(crate::formula::Place, Option<&str>)>,
    ) -> bool {
        let compare = |comparison: &ValidationComparison, accept: fn(f64) -> bool| matches!(value, Value::Number(n) if accept(*n) && comparison.matches(*n, &calculate));
        match criteria {
            ValidationCriteria::WholeNumber { comparison } => {
                compare(comparison, |n| n.fract() == 0.0)
            }
            ValidationCriteria::Decimal { comparison } => compare(comparison, |_| true),
            ValidationCriteria::Date { comparison } => compare(comparison, |n| {
                (0.0..2_958_466.0).contains(&n) && n.fract() == 0.0
            }),
            ValidationCriteria::Time { comparison } => {
                compare(comparison, |n| (0.0..1.0).contains(&n))
            }
            ValidationCriteria::TextLength { comparison } => {
                let len = crate::objects::value_text(value).chars().count() as u32;
                comparison.matches(f64::from(len), &calculate)
            }
            ValidationCriteria::Custom { formula } => match calculate(formula) {
                Value::Bool(test) => test,
                Value::Number(n) => n != 0.0,
                _ => false,
            },
            ValidationCriteria::List { source } => {
                self.validation_list_contains(sheet, at, source, value, overrides, override_formula)
            }
            ValidationCriteria::Any => true,
        }
    }

    fn validation_list_contains(
        &self,
        sheet: usize,
        at: CellRef,
        list: &ValidationList,
        value: &Value,
        overrides: Option<&usual_base::FxHashMap<crate::formula::Place, Value>>,
        override_formula: Option<(crate::formula::Place, Option<&str>)>,
    ) -> bool {
        if matches!(value, Value::Error(_)) {
            return false;
        }
        let proposed = crate::objects::value_text(value).to_lowercase();
        self.list_choices_with_overrides(sheet, at, list, overrides, override_formula)
            .iter()
            .any(|choice| choice.to_lowercase() == proposed)
    }

    /// A list's choices for a cell, in order, errors and empty cells left out.
    fn list_choices(&self, sheet: usize, at: CellRef, list: &ValidationList) -> Vec<String> {
        self.list_choices_with_overrides(sheet, at, list, None, None)
    }

    fn list_choices_with_overrides(
        &self,
        sheet: usize,
        at: CellRef,
        list: &ValidationList,
        overrides: Option<&usual_base::FxHashMap<crate::formula::Place, Value>>,
        override_formula: Option<(crate::formula::Place, Option<&str>)>,
    ) -> Vec<String> {
        let texts = |values: Vec<Value>| {
            values
                .into_iter()
                .filter(|value| !matches!(value, Value::Error(_) | Value::Empty))
                .map(|value| crate::objects::value_text(&value))
                .filter(|text| !text.is_empty())
                .collect()
        };
        match list {
            ValidationList::Values { values } => values.clone(),
            ValidationList::Range { source } => {
                let Ok(index) = self.sheet_index(&source.sheet) else {
                    return Vec::new();
                };
                let Some(range) = source.range.intersection(self.sheets[index].bounds()) else {
                    return Vec::new();
                };
                let range = self.clip_whole(index, range);
                texts(
                    (range.start_row..=range.end_row)
                        .flat_map(|row| {
                            (range.start_col..=range.end_col).map(move |col| CellRef { row, col })
                        })
                        .map(|cell| {
                            if let Some(ov) = overrides
                                && let Some(v) = ov.get(&crate::formula::Place {
                                    sheet: index,
                                    at: cell,
                                })
                            {
                                return v.clone();
                            }
                            self.data_value(index, cell)
                        })
                        .collect(),
                )
            }
            ValidationList::Formula { formula } => {
                let values = match overrides {
                    Some(ov) => crate::formula::evaluate_values_with_overrides(
                        self,
                        sheet,
                        at,
                        formula,
                        ov,
                        override_formula,
                    ),
                    None => crate::formula::evaluate_values(self, sheet, at, formula),
                };
                texts(values)
            }
            ValidationList::Unavailable => Vec::new(),
        }
    }

    /// The choices a list rule offers in a cell's dropdown, as Excel lists them; empty when
    /// the cell has no list rule or the rule hides its dropdown.
    ///
    /// # Errors
    /// Returns an error for an unknown sheet or invalid address.
    pub fn validation_choices(&self, sheet: &str, at: CellRef) -> Result<Vec<String>, Error> {
        let Some(rule) = self.data_validation(sheet, at)? else {
            return Ok(Vec::new());
        };
        let index = self.sheet_index(sheet)?;
        Ok(match &rule.criteria {
            ValidationCriteria::List { source } if rule.in_cell_dropdown => {
                self.list_choices(index, at, source)
            }
            _ => Vec::new(),
        })
    }

    /// Excel's Circle Invalid Data: the cells of `range` whose value fails their validation
    /// rule, row by row, at most 255 (Excel's limit). A blank fails only a rule that does
    /// not ignore blanks.
    ///
    /// # Errors
    /// Returns an error for an unknown sheet or invalid range.
    pub fn invalid_cells(&self, sheet: &str, range: Range) -> Result<Vec<CellRef>, Error> {
        const MAX_CIRCLES: usize = 255;
        range.check()?;
        let index = self.sheet_index(sheet)?;
        let data = &self.sheets[index];
        let mut found = Vec::new();
        for part in data.validation.iter() {
            let Some(area) = part.range.intersection(range) else {
                continue;
            };
            // On whole columns, only the used rows are checked, as in Excel.
            let area = self.clip_whole(index, area);
            if part.value.criteria == ValidationCriteria::Any {
                continue;
            }
            let check = |at: CellRef| -> Result<bool, Error> {
                let rule = part.value.translated(
                    part.range,
                    Range {
                        start_row: at.row,
                        end_row: at.row,
                        start_col: at.col,
                        end_col: at.col,
                    },
                )?;
                let value = self.data_value(index, at);
                let blank =
                    value == Value::Empty || matches!(&value, Value::Text(text) if text.is_empty());
                let passes = (rule.ignore_blank && blank)
                    || self.meets_validation(index, at, &rule.criteria, &value);
                Ok(!passes)
            };
            let mut here = Vec::new();
            if part.value.ignore_blank {
                // Only cells with something in them can fail.
                for (at, _) in data.cells.range(area) {
                    if here.len() >= MAX_CIRCLES {
                        break;
                    }
                    if check(at)? {
                        here.push(at);
                    }
                }
            } else {
                'rows: for row in area.start_row..=area.end_row {
                    for col in area.start_col..=area.end_col {
                        if here.len() >= MAX_CIRCLES {
                            break 'rows;
                        }
                        let at = CellRef { row, col };
                        if check(at)? {
                            here.push(at);
                        }
                    }
                }
            }
            found.extend(here);
        }
        usual_base::sort::sort_by_key(&mut found, |at| (at.row, at.col));
        found.truncate(MAX_CIRCLES);
        Ok(found)
    }

    pub(crate) fn edit_with_validation(
        &mut self,
        sheet: &str,
        row: u32,
        col: u32,
        input: String,
    ) -> Result<(), Error> {
        let at = CellRef::new(row, col)?;
        if !input.trim().is_empty()
            && self
                .sheet(sheet)?
                .validation
                .get(at)
                .and_then(|rule| rule.error_alert.as_ref())
                .is_some_and(|alert| alert.style == ValidationAlertStyle::Blocking)
            && !self.validate_cell_input(sheet, at, &input)?.valid
        {
            return Err(Error::DataValidationFailed);
        }
        self.set_cell(sheet, row, col, input)
    }

    pub(crate) fn set_data_validation(
        &mut self,
        sheet: &str,
        range: Range,
        rule: Option<DataValidation>,
    ) -> Result<(), Error> {
        range.check()?;
        if let Some(rule) = &rule {
            rule.check()?;
        }
        let data = self.sheet_mut(sheet)?;
        if !data.bounds().contains(range) {
            return Err(Error::Bounds(
                "the validation range must be inside the sheet",
            ));
        }
        let mut result = Vec::new();
        for entry in data.validation.iter() {
            if let Some(overlap) = entry.range.intersection(range) {
                for piece in entry.range.around(overlap) {
                    result.push(Region {
                        range: piece,
                        value: entry.value.translated(entry.range, piece)?,
                    });
                }
            } else {
                result.push(entry.clone());
            }
        }
        if let Some(value) = rule {
            result.push(Region { range, value });
        }
        usual_base::sort::sort_by_key(&mut result, |part| part.range);
        data.validation.replace_sorted(result);
        Ok(())
    }

    pub(crate) fn validations_after_move(
        &self,
        sheet: usize,
        change: Move,
    ) -> Result<Vec<ValidationRegions>, Error> {
        let name = self.sheets[sheet].name.to_lowercase();
        let id = &self.sheets[sheet].id;
        self.sheets
            .iter()
            .enumerate()
            .map(|(owner, data)| {
                let mut regions = Vec::new();
                for entry in data.validation.iter() {
                    let local = owner == sheet;
                    let parts = if local {
                        moving_parts(entry.range, change)
                    } else {
                        vec![(entry.range, entry.range)]
                    };
                    for (original, range) in parts {
                        let mut value = entry.value.translated(entry.range, original)?;
                        value.rewrite(|input| {
                            moved_input(input, change, |qualifier| {
                                qualifier.map_or(local, |q| q == name)
                            })
                        })?;
                        if let ValidationCriteria::List {
                            source: ValidationList::Range { source },
                        } = &mut value.criteria
                            && &source.sheet == id
                        {
                            if let Some(range) = moved_or_gone(change, source.range) {
                                source.range = range;
                            } else {
                                value.criteria = ValidationCriteria::List {
                                    source: ValidationList::Unavailable,
                                };
                            }
                        }
                        regions.push(Region { range, value });
                    }
                }
                usual_base::sort::sort_by_key(&mut regions, |part| part.range);
                Ok(Regions::from_sorted(regions))
            })
            .collect()
    }

    pub(crate) fn validations_after_rename(
        &self,
        old: &str,
        new: &str,
    ) -> Result<Vec<ValidationRegions>, Error> {
        self.validations_after_reference_rewrite(|_, input| {
            renamed_qualifiers(input, &self.sheets, old, new)
        })
    }

    pub(crate) fn validations_after_reference_rewrite(
        &self,
        edit: impl Fn(usize, &str) -> Option<String>,
    ) -> Result<Vec<ValidationRegions>, Error> {
        self.sheets
            .iter()
            .enumerate()
            .map(|(index, sheet)| {
                let mut items = sheet.validation.as_slice().to_vec();
                for entry in &mut items {
                    entry.value.rewrite(|input| edit(index, input))?;
                }
                Ok(Regions::from_sorted(items))
            })
            .collect()
    }

    pub(crate) fn validations_after_removal(
        &self,
        removed: usize,
    ) -> Result<Vec<ValidationRegions>, Error> {
        let source_sheet = &self.sheets[removed];
        self.sheets
            .iter()
            .enumerate()
            .filter(|(i, _)| *i != removed)
            .map(|(_, sheet)| {
                let mut items = sheet.validation.as_slice().to_vec();
                for entry in &mut items {
                    let value = &mut entry.value;
                    if let ValidationCriteria::List {
                        source: ValidationList::Range { source },
                    } = &value.criteria
                        && source.sheet == source_sheet.id
                    {
                        value.criteria = ValidationCriteria::List {
                            source: ValidationList::Unavailable,
                        };
                    }
                    value.rewrite(|input| removed_sheet(input, &source_sheet.name, false))?;
                }
                Ok(Regions::from_sorted(items))
            })
            .collect()
    }

    pub(crate) fn restore_moved_validations(&mut self, moved: Vec<ValidationRegions>) {
        for (sheet, mut rules) in self.sheets.iter_mut().zip(moved) {
            rules.clip(sheet.bounds());
            sheet.validation = rules;
        }
    }
}

impl crate::sheet::Sheet {
    pub(crate) fn rebind_validation_source(&mut self, old: &str, new: &str) {
        self.validation.mutate_sorted(|items| {
            for entry in items {
                if let ValidationCriteria::List {
                    source: ValidationList::Range { source },
                } = &mut entry.value.criteria
                    && source.sheet == old
                {
                    new.clone_into(&mut source.sheet);
                }
            }
        });
    }
}

pub(crate) fn moving_parts(range: Range, change: Move) -> Vec<(Range, Range)> {
    let axis = if change.columns {
        super::DataAxis::Columns
    } else {
        super::DataAxis::Rows
    };
    let originals = if move_range(change, range) == Moved::Split {
        let (start, end) = change.band.expect("a partial edit has a band");
        let range = axis.orient(range);
        let inside = Range {
            start_col: range.start_col.max(start),
            end_col: range.end_col.min(end),
            ..range
        };
        range
            .around(inside)
            .chain([inside])
            .map(|piece| axis.orient(piece))
            .collect()
    } else {
        vec![range]
    };
    originals
        .into_iter()
        .filter_map(|old| {
            let moved = moved_or_gone(change, old)?;
            let mut source = axis.orient(old);
            let first = axis.cell(source.start_row, source.start_col);
            if change.cell(first).is_none()
                && let Shift::Delete { end, .. } = change.shift
            {
                source.start_row = end + 1;
            }
            Some((axis.orient(source), moved))
        })
        .collect()
}
