//! What a sheet holds besides its cells' inputs and formats: links, comment threads, its filter,
//! tables and charts. Each is changed only by its operations (see [`crate::Op`]), moves with
//! structural operations, goes with its sheet, and is copied by `duplicateSheet`.
//!
//! IDs (of comments, tables and charts) are given by the caller and unique in the workbook, per
//! kind. `duplicateSheet` derives the copies' IDs, deterministically: see [`derive_id`].

mod apply;
pub(crate) mod chart;
mod comment;
pub(crate) mod filter;
mod link;
pub(crate) mod moves;
mod sort;
mod table;

use std::collections::BTreeMap;

use crate::{CellRef, ConditionalRule, Error, Value};

pub use chart::{
    AxisOptions, Chart, ChartAnchor, ChartAppearance, ChartAxisAppearance, ChartData, ChartKind,
    ChartSeries, ChartSpec, ChartTextStyle, ChartTickPosition, ChartTitlePosition, DataLabels,
    DataRange, Gridlines, LabelPosition, LegendPosition, PieLabel, PointShape, SeriesData,
    SeriesKind, Stacking, Trendline, TrendlineKind,
};
pub use comment::{Comment, CommentThread};
pub use filter::{
    ColorFilter, ColorTarget, ColumnFilter, Condition, Filter, FilterCriteria, RelativeDate,
};
pub use link::CellLink;
pub(crate) use link::check_url;
pub use sort::{DataSortKey, DataSortOptions, DataSortOrder, SortKey};
pub use table::{
    ColumnType, DropdownOption, Table, TableColumn, TableColumnView, TableStyle, TableView,
};
pub(crate) use table::{check_table_name, column_names};

/// Everything on a sheet that is not a cell's input, format or border.
#[derive(Debug, Clone, PartialEq, Default)]
pub(crate) struct Objects {
    /// Each linked cell's URL.
    pub(crate) links: BTreeMap<CellRef, String>,
    /// In the order they were added.
    pub(crate) comments: Vec<CommentThread>,
    pub(crate) notes: BTreeMap<CellRef, crate::home::NoteContent>,
    pub(crate) conditional_rules: Vec<ConditionalRule>,
    pub(crate) filter: Option<Filter>,
    /// In the order they were added.
    pub(crate) tables: Vec<Table>,
    /// In the order they were added, which is also their stacking order: the last on top.
    pub(crate) charts: Vec<Chart>,
    pub(crate) insert: crate::insert::InsertObjects,
}

/// The longest ID a comment, table or chart may have.
pub(crate) const MAX_ID_LEN: usize = 256;

pub(crate) fn check_id(id: &str) -> Result<(), Error> {
    if id.is_empty() || id.chars().count() > MAX_ID_LEN {
        return Err(Error::InvalidId(id.to_owned()));
    }
    Ok(())
}

/// The ID of an object's copy on a duplicated sheet: the copy's sheet ID, a colon, and the
/// original's ID, from which a prefix of the source sheet's ID and a colon is first taken off.
/// So a comment `c1` on sheet `s1` copied to sheet `s2` is `s2:c1`, and that copied again to
/// sheet `s3` is `s3:c1`, not `s3:s2:c1`: IDs do not grow with each copy.
pub(crate) fn derive_id(source_sheet: &str, copy_sheet: &str, id: &str) -> String {
    let base = id
        .strip_prefix(source_sheet)
        .and_then(|rest| rest.strip_prefix(':'))
        .unwrap_or(id);
    format!("{copy_sheet}:{base}")
}

/// A value as text, as chart labels and table dropdowns show it: a number in its shortest
/// decimal form, a boolean as `TRUE` or `FALSE`, an error as written, empty as "".
///
/// It does not apply the cell's number format (filters do: see `filter.rs`).
pub(crate) fn value_text(value: &Value) -> String {
    match value {
        Value::Number(n) => {
            if *n == 0.0 {
                "0".into()
            } else {
                n.to_string()
            }
        }
        Value::Text(text) => text.clone(),
        Value::Bool(b) => if *b { "TRUE" } else { "FALSE" }.into(),
        Value::Empty => String::new(),
        Value::Error(code) => match code {
            crate::FormulaError::Null => "#NULL!",
            crate::FormulaError::DivideByZero => "#DIV/0!",
            crate::FormulaError::Value => "#VALUE!",
            crate::FormulaError::Reference => "#REF!",
            crate::FormulaError::Name => "#NAME?",
            crate::FormulaError::NotAvailable => "#N/A",
            crate::FormulaError::Number => "#NUM!",
            crate::FormulaError::Spill => "#SPILL!",
            crate::FormulaError::Calc => "#CALC!",
        }
        .to_owned(),
    }
}

/// A time in milliseconds since 1970, as JavaScript's `Date.now()` gives it.
pub(crate) fn check_time(at: f64) -> bool {
    at.is_finite() && at >= 0.0
}
