//! A sheet's filter, as Sheets' basic filter: a range whose first row is its header, and per
//! column the criteria a row's cell must meet to be shown. Which rows it hides is computed from
//! the cells' current values whenever it is read, so it follows every edit; it is kept apart
//! from rows hidden by hand.

use serde::{Deserialize, Serialize};

use crate::format::normalize_color;
use crate::formula::{Place, evaluate};
use crate::numfmt::{display, months_after};
use crate::{CellRef, Error, MAX_INPUT_LEN, Range, SortKey, Value, Workbook, translate_formula};

/// A sheet's filter.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Filter {
    /// The filtered cells. Its first row is the header, which is never hidden.
    pub range: Range,
    /// The columns with criteria, in column order.
    pub criteria: Vec<ColumnFilter>,
    /// The last sort of this filter's data, when it has one.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub sort: Option<SortKey>,
}

/// One column's criteria in a filter.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ColumnFilter {
    /// The sheet's column (not the column's place in the range).
    pub column: u32,
    pub criteria: FilterCriteria,
}

/// What a row's cell in one column must be for the row to be shown. Each part given must
/// hold: a row is shown when its cell's value is not among `hiddenValues`, it meets
/// `condition`, and it has `color`. A row is shown when it meets every column's criteria.
#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct FilterCriteria {
    /// Filter by values: the values whose rows are hidden, as text as their cells show them,
    /// by their number format (`$1,234.50`, `1/2/2027`, `TRUE`, "" for blanks), as Sheets
    /// lists them. Compared exactly.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub hidden_values: Vec<String>,
    /// Filter by condition.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub condition: Option<Condition>,
    /// Filter by colour: the cell's fill or text colour.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub color: Option<ColorFilter>,
}

impl FilterCriteria {
    fn is_empty(&self) -> bool {
        self.hidden_values.is_empty() && self.condition.is_none() && self.color.is_none()
    }
}

/// Filter by colour: rows whose cell has this fill (or text) colour are shown.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ColorFilter {
    pub target: ColorTarget,
    /// `#rrggbb`. A cell with no fill is white (`#ffffff`), with no text colour black.
    pub color: String,
}

/// Which of a cell's colours a colour filter looks at.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase")]
pub enum ColorTarget {
    Fill,
    Text,
}

/// Sheets' filter conditions. Text conditions compare the text the cell shows (by its number
/// format), without case, except
/// `textIsExactly`, which keeps it. Number conditions show only numbers (`notEqualTo` shows
/// every value but the number). Dates are day numbers, as cells hold them (1 is 31 December
/// 1899, as in Sheets): `dateIs` compares the day, ignoring the time. The relative date
/// conditions (`dateIsRelative`…) compare with a day counted from today, by the clock the app
/// gives the engine. `between` includes both ends, in either order.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
pub enum Condition {
    IsEmpty,
    IsNotEmpty,
    TextContains {
        value: String,
    },
    TextDoesNotContain {
        value: String,
    },
    TextStartsWith {
        value: String,
    },
    TextEndsWith {
        value: String,
    },
    TextIsExactly {
        value: String,
    },
    DateIs {
        date: f64,
    },
    DateIsBefore {
        date: f64,
    },
    DateIsAfter {
        date: f64,
    },
    /// The day is today, tomorrow or yesterday, or in the past week, month or year (from that
    /// long before today to today, both included).
    DateIsRelative {
        date: RelativeDate,
    },
    /// The day is before today, tomorrow, yesterday, or one week, month or year before today.
    DateIsBeforeRelative {
        date: RelativeDate,
    },
    /// The day is after today, tomorrow, yesterday, or one week, month or year before today.
    DateIsAfterRelative {
        date: RelativeDate,
    },
    GreaterThan {
        value: f64,
    },
    GreaterThanOrEqualTo {
        value: f64,
    },
    LessThan {
        value: f64,
    },
    LessThanOrEqualTo {
        value: f64,
    },
    EqualTo {
        value: f64,
    },
    NotEqualTo {
        value: f64,
    },
    Between {
        low: f64,
        high: f64,
    },
    NotBetween {
        low: f64,
        high: f64,
    },
    /// A formula (`=...`) written for the first row below the header: for each row its
    /// relative references move down with it, as when copied. The row is shown when it is
    /// TRUE or a nonzero number.
    CustomFormula {
        formula: String,
    },
}

const CONDITION_VARIANTS: &[&str] = &[
    "isEmpty",
    "isNotEmpty",
    "textContains",
    "textDoesNotContain",
    "textStartsWith",
    "textEndsWith",
    "textIsExactly",
    "dateIs",
    "dateIsBefore",
    "dateIsAfter",
    "dateIsRelative",
    "dateIsBeforeRelative",
    "dateIsAfterRelative",
    "greaterThan",
    "greaterThanOrEqualTo",
    "lessThan",
    "lessThanOrEqualTo",
    "equalTo",
    "notEqualTo",
    "between",
    "notBetween",
    "customFormula",
];

impl Condition {
    fn from_json_str(raw: &str) -> Result<Self, serde_json::Error> {
        let obj = usual_base::de::scan_object(raw)?;
        let kind = obj
            .kind()
            .ok_or_else(|| usual_base::de::missing_field("type"))?;
        match kind.as_str() {
            "isEmpty" => usual_base::de_map!(obj, Self, deny("type"), {}, Self::IsEmpty),
            "isNotEmpty" => usual_base::de_map!(obj, Self, deny("type"), {}, Self::IsNotEmpty),
            "textContains" => {
                usual_base::de_map!(obj, Self, deny("type"), { req "value" => value: String }, Self::TextContains { value })
            }
            "textDoesNotContain" => {
                usual_base::de_map!(obj, Self, deny("type"), { req "value" => value: String }, Self::TextDoesNotContain { value })
            }
            "textStartsWith" => {
                usual_base::de_map!(obj, Self, deny("type"), { req "value" => value: String }, Self::TextStartsWith { value })
            }
            "textEndsWith" => {
                usual_base::de_map!(obj, Self, deny("type"), { req "value" => value: String }, Self::TextEndsWith { value })
            }
            "textIsExactly" => {
                usual_base::de_map!(obj, Self, deny("type"), { req "value" => value: String }, Self::TextIsExactly { value })
            }
            "dateIs" => {
                usual_base::de_map!(obj, Self, deny("type"), { req "date" => date: f64 }, Self::DateIs { date })
            }
            "dateIsBefore" => {
                usual_base::de_map!(obj, Self, deny("type"), { req "date" => date: f64 }, Self::DateIsBefore { date })
            }
            "dateIsAfter" => {
                usual_base::de_map!(obj, Self, deny("type"), { req "date" => date: f64 }, Self::DateIsAfter { date })
            }
            "dateIsRelative" => {
                usual_base::de_map!(obj, Self, deny("type"), { req "date" => date: RelativeDate }, Self::DateIsRelative { date })
            }
            "dateIsBeforeRelative" => {
                usual_base::de_map!(obj, Self, deny("type"), { req "date" => date: RelativeDate }, Self::DateIsBeforeRelative { date })
            }
            "dateIsAfterRelative" => {
                usual_base::de_map!(obj, Self, deny("type"), { req "date" => date: RelativeDate }, Self::DateIsAfterRelative { date })
            }
            "greaterThan" => {
                usual_base::de_map!(obj, Self, deny("type"), { req "value" => value: f64 }, Self::GreaterThan { value })
            }
            "greaterThanOrEqualTo" => {
                usual_base::de_map!(obj, Self, deny("type"), { req "value" => value: f64 }, Self::GreaterThanOrEqualTo { value })
            }
            "lessThan" => {
                usual_base::de_map!(obj, Self, deny("type"), { req "value" => value: f64 }, Self::LessThan { value })
            }
            "lessThanOrEqualTo" => {
                usual_base::de_map!(obj, Self, deny("type"), { req "value" => value: f64 }, Self::LessThanOrEqualTo { value })
            }
            "equalTo" => {
                usual_base::de_map!(obj, Self, deny("type"), { req "value" => value: f64 }, Self::EqualTo { value })
            }
            "notEqualTo" => {
                usual_base::de_map!(obj, Self, deny("type"), { req "value" => value: f64 }, Self::NotEqualTo { value })
            }
            "between" => {
                usual_base::de_map!(obj, Self, deny("type"), { req "low" => low: f64, req "high" => high: f64 }, Self::Between { low, high })
            }
            "notBetween" => {
                usual_base::de_map!(obj, Self, deny("type"), { req "low" => low: f64, req "high" => high: f64 }, Self::NotBetween { low, high })
            }
            "customFormula" => {
                usual_base::de_map!(obj, Self, deny("type"), { req "formula" => formula: String }, Self::CustomFormula { formula })
            }
            other => Err(serde::de::Error::unknown_variant(other, CONDITION_VARIANTS)),
        }
    }
}

impl<'de> Deserialize<'de> for Condition {
    fn deserialize<D: serde::Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        usual_base::de::from_raw(d, Self::from_json_str)
    }
}

/// A day counted from today, as Sheets' date conditions offer them.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase")]
pub enum RelativeDate {
    Today,
    Tomorrow,
    Yesterday,
    PastWeek,
    PastMonth,
    PastYear,
}

impl RelativeDate {
    /// The day it names, from today: for the past week, month or year, the day that long ago.
    fn day(self, today: f64) -> f64 {
        match self {
            Self::Today => today,
            Self::Tomorrow => today + 1.0,
            Self::Yesterday => today - 1.0,
            Self::PastWeek => today - 7.0,
            Self::PastMonth => months_after(today, -1),
            Self::PastYear => months_after(today, -12),
        }
    }

    fn is_span(self) -> bool {
        matches!(self, Self::PastWeek | Self::PastMonth | Self::PastYear)
    }
}

fn check_text(text: &str) -> Result<(), Error> {
    if text.chars().count() > MAX_INPUT_LEN {
        return Err(Error::InvalidFilter(
            "a filter's text is longer than a cell's input may be",
        ));
    }
    Ok(())
}

impl Condition {
    pub(crate) fn check(&self) -> Result<(), Error> {
        let finite = |n: f64| {
            if n.is_finite() {
                Ok(())
            } else {
                Err(Error::InvalidFilter("a filter's number must be finite"))
            }
        };
        match self {
            Self::IsEmpty
            | Self::IsNotEmpty
            | Self::DateIsRelative { .. }
            | Self::DateIsBeforeRelative { .. }
            | Self::DateIsAfterRelative { .. } => Ok(()),
            Self::TextContains { value }
            | Self::TextDoesNotContain { value }
            | Self::TextStartsWith { value }
            | Self::TextEndsWith { value }
            | Self::TextIsExactly { value } => check_text(value),
            Self::DateIs { date: n }
            | Self::DateIsBefore { date: n }
            | Self::DateIsAfter { date: n }
            | Self::GreaterThan { value: n }
            | Self::GreaterThanOrEqualTo { value: n }
            | Self::LessThan { value: n }
            | Self::LessThanOrEqualTo { value: n }
            | Self::EqualTo { value: n }
            | Self::NotEqualTo { value: n } => finite(*n),
            Self::Between { low, high } | Self::NotBetween { low, high } => {
                finite(*low)?;
                finite(*high)
            }
            Self::CustomFormula { formula } => {
                if !formula.starts_with('=') || formula.len() < 2 {
                    return Err(Error::InvalidFilter(
                        "a custom formula starts with = and has something after it",
                    ));
                }
                check_text(formula)
            }
        }
    }

    /// Whether a value, which its cell shows as `text`, meets the condition, `today` being the
    /// day it is. A custom formula is decided by the caller.
    pub(crate) fn holds(&self, value: &Value, text: &str, today: f64) -> bool {
        let empty =
            matches!(value, Value::Empty) || matches!(value, Value::Text(t) if t.is_empty());
        let number = match value {
            Value::Number(n) => Some(*n),
            _ => None,
        };
        let folded = || text.to_lowercase();
        let num = |test: &dyn Fn(f64) -> bool| number.is_some_and(test);
        match self {
            Self::IsEmpty => empty,
            Self::IsNotEmpty => !empty,
            Self::TextContains { value } => folded().contains(&value.to_lowercase()),
            Self::TextDoesNotContain { value } => !folded().contains(&value.to_lowercase()),
            Self::TextStartsWith { value } => folded().starts_with(&value.to_lowercase()),
            Self::TextEndsWith { value } => folded().ends_with(&value.to_lowercase()),
            Self::TextIsExactly { value: wanted } => text == wanted,
            Self::DateIs { date } => num(&|n| same(n.floor(), date.floor())),
            Self::DateIsBefore { date } => num(&|n| n < date.floor()),
            Self::DateIsAfter { date } => num(&|n| n.floor() > date.floor()),
            Self::DateIsRelative { date } if date.is_span() => {
                num(&|n| (date.day(today)..=today).contains(&n.floor()))
            }
            Self::DateIsRelative { date } => num(&|n| same(n.floor(), date.day(today))),
            Self::DateIsBeforeRelative { date } => num(&|n| n < date.day(today)),
            Self::DateIsAfterRelative { date } => num(&|n| n.floor() > date.day(today)),
            Self::GreaterThan { value } => num(&|n| n > *value),
            Self::GreaterThanOrEqualTo { value } => num(&|n| n >= *value),
            Self::LessThan { value } => num(&|n| n < *value),
            Self::LessThanOrEqualTo { value } => num(&|n| n <= *value),
            Self::EqualTo { value } => num(&|n| same(n, *value)),
            Self::NotEqualTo { value } => !num(&|n| same(n, *value)),
            Self::Between { low, high } => num(&|n| n >= low.min(*high) && n <= low.max(*high)),
            Self::NotBetween { low, high } => num(&|n| n < low.min(*high) || n > low.max(*high)),
            Self::CustomFormula { .. } => true,
        }
    }
}

impl FilterCriteria {
    fn normalize(&mut self) -> Result<(), Error> {
        for value in &self.hidden_values {
            check_text(value)?;
        }
        usual_base::sort::sort(&mut self.hidden_values);
        self.hidden_values.dedup();
        if let Some(condition) = &self.condition {
            condition.check()?;
        }
        if let Some(color) = &mut self.color {
            normalize_color(&mut color.color)
                .map_err(|_| Error::InvalidFilter("a filter's colour is written as #rrggbb"))?;
        }
        Ok(())
    }
}

impl Workbook {
    /// The filters' custom formulas that `edit` changes, by sheet and column, checked to fit.
    pub(crate) fn filter_formulas_rewritten(
        &self,
        edit: impl Fn(usize, &str) -> Option<String>,
    ) -> Result<Vec<(usize, u32, String)>, Error> {
        let mut changed = Vec::new();
        for (index, sheet) in self.sheets.iter().enumerate() {
            for column in sheet.objects.filter.iter().flat_map(|f| &f.criteria) {
                if let Some(Condition::CustomFormula { formula }) = &column.criteria.condition
                    && let Some(next) = edit(index, formula)
                {
                    let len = next.chars().count();
                    if len > MAX_INPUT_LEN {
                        return Err(Error::InputTooLong { len });
                    }
                    changed.push((index, column.column, next));
                }
            }
        }
        Ok(changed)
    }

    pub(crate) fn set_filter_formulas(&mut self, changes: Vec<(usize, u32, String)>) {
        for (sheet, column, next) in changes {
            if let Some(Condition::CustomFormula { formula }) = self.sheets[sheet]
                .objects
                .filter
                .iter_mut()
                .flat_map(|f| &mut f.criteria)
                .find(|c| c.column == column)
                .and_then(|c| c.criteria.condition.as_mut())
            {
                *formula = next;
            }
        }
    }

    pub(super) fn set_filter(&mut self, sheet: &str, range: Option<Range>) -> Result<(), Error> {
        let index = self.sheet_index(sheet)?;
        let data = &mut self.sheets[index];
        let Some(range) = range else {
            data.objects.filter = None;
            return Ok(());
        };
        range.check()?;
        if !data.bounds().contains(range) {
            return Err(Error::Bounds("a filter's range must be on the sheet"));
        }
        // A new range keeps the criteria of the columns still in it, as in Sheets.
        let (mut criteria, sort) = data.objects.filter.take().map_or_else(
            || (Vec::new(), None),
            |filter| (filter.criteria, filter.sort),
        );
        let sort = sort.filter(|key| (range.start_col..=range.end_col).contains(&key.column));
        criteria.retain(|c| (range.start_col..=range.end_col).contains(&c.column));
        data.objects.filter = Some(Filter {
            range,
            criteria,
            sort,
        });
        Ok(())
    }

    pub(super) fn set_filter_criteria(
        &mut self,
        sheet: &str,
        column: u32,
        criteria: Option<FilterCriteria>,
    ) -> Result<(), Error> {
        let index = self.sheet_index(sheet)?;
        let filter = self.sheets[index]
            .objects
            .filter
            .as_mut()
            .ok_or(Error::NoFilter)?;
        if !(filter.range.start_col..=filter.range.end_col).contains(&column) {
            return Err(Error::InvalidFilter(
                "a filter's criteria are for a column of its range",
            ));
        }
        let criteria = match criteria {
            Some(mut criteria) => {
                criteria.normalize()?;
                (!criteria.is_empty()).then_some(criteria)
            }
            None => None,
        };
        filter.criteria.retain(|c| c.column != column);
        if let Some(criteria) = criteria {
            let at = filter.criteria.partition_point(|c| c.column < column);
            filter
                .criteria
                .insert(at, ColumnFilter { column, criteria });
        }
        Ok(())
    }

    /// The sheet's filter, or `None` when it has none.
    ///
    /// # Errors
    ///
    /// [`Error::UnknownSheet`] when no sheet has the ID.
    pub fn filter(&self, sheet: &str) -> Result<Option<Filter>, Error> {
        Ok(self.sheet(sheet)?.objects.filter.clone())
    }

    /// The rows the sheet's filter hides, in order, from the cells' current values, with those
    /// its tables' slicers hide (a row is shown when it meets both, as in Excel). Rows hidden
    /// by hand are not among them (see `layout`); a row may be both.
    ///
    /// # Errors
    ///
    /// [`Error::UnknownSheet`] when no sheet has the ID.
    pub fn filtered_rows(&self, sheet: &str) -> Result<Vec<u32>, Error> {
        Ok(self.filtered_rows_at(self.sheet_index(sheet)?))
    }

    pub(crate) fn filtered_rows_at(&self, index: usize) -> Vec<u32> {
        let mut hidden = self.slicer_hidden_rows(index);
        if let Some(filter) = &self.sheets[index].objects.filter
            && !filter.criteria.is_empty()
        {
            let first = filter.range.start_row + 1;
            let today = self.formulas.now().floor();
            // A filter on whole columns filters the used rows.
            let last = self.clip_whole(index, filter.range).end_row;
            hidden.extend((first..=last).filter(|&row| {
                !filter
                    .criteria
                    .iter()
                    .all(|c| self.shows(index, row, first, c, today))
            }));
        }
        hidden.into_iter().collect()
    }

    /// Whether a row meets one column's criteria. `first` is the first row below the header.
    fn shows(&self, sheet: usize, row: u32, first: u32, filter: &ColumnFilter, today: f64) -> bool {
        let at = CellRef {
            row,
            col: filter.column,
        };
        let value = self.value_at(sheet, at);
        let format = self.sheets[sheet]
            .formats
            .get(at)
            .map(|&id| self.styles.get(id));
        let text = display(&value, format.and_then(|f| f.number_format.as_ref())).text;
        let criteria = &filter.criteria;
        if !criteria.hidden_values.is_empty() && criteria.hidden_values.binary_search(&text).is_ok()
        {
            return false;
        }
        if let Some(condition) = &criteria.condition {
            let holds = match condition {
                Condition::CustomFormula { formula } => {
                    let moved = translate_formula(formula, i64::from(row - first), 0);
                    match evaluate(&self.formulas, &self.sheets, sheet, at, &moved) {
                        Value::Bool(b) => b,
                        Value::Number(n) => n != 0.0,
                        _ => false,
                    }
                }
                condition => condition.holds(&value, &text, today),
            };
            if !holds {
                return false;
            }
        }
        if let Some(color) = &criteria.color {
            let has = match color.target {
                ColorTarget::Fill => format
                    .and_then(|f| f.fill_color.as_deref())
                    .unwrap_or("#ffffff"),
                ColorTarget::Text => format
                    .and_then(|f| f.text_color.as_deref())
                    .unwrap_or("#000000"),
            };
            if has != color.color {
                return false;
            }
        }
        true
    }

    /// A cell's current value: empty when it has no input.
    pub(crate) fn value_at(&self, sheet: usize, at: CellRef) -> Value {
        let data = &self.sheets[sheet];
        match data.cells.get_val(at) {
            Some(val) if val.is_formula() => self.formulas.formula_value(Place { sheet, at }),
            Some(val) => data.cells.value_of(val),
            None => Value::Empty,
        }
    }
}

/// Exact equality, as Sheets' "is equal to" (0 and -0 are the same).
fn same(a: f64, b: f64) -> bool {
    a.partial_cmp(&b) == Some(std::cmp::Ordering::Equal)
}
