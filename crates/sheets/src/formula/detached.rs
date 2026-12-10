//! A formula evaluated on its own, as if in a cell of a sheet, without being kept in one: a
//! filter's custom formula. It reads the cells' current values and changes nothing.

use crate::sheet::Sheet;
use crate::{CellRef, Value};

use super::names::compile;
use super::{Formulas, Place};

/// The value `input` (a formula, `=...`) has in the cell `at` of the sheet at `sheet`, its
/// relative references read from where they point.
pub(crate) fn evaluate(
    formulas: &Formulas,
    sheets: &[Sheet],
    sheet: usize,
    at: CellRef,
    input: &str,
) -> Value {
    let formula = compile(input, Place { sheet, at }, sheets, &formulas.names);
    formulas.evaluate_alone(sheets, Place { sheet, at }, &formula)
}

pub(crate) fn evaluate_with_overrides(
    formulas: &Formulas,
    sheets: &[Sheet],
    sheet: usize,
    at: CellRef,
    input: &str,
    overrides: &usual_base::FxHashMap<Place, Value>,
    override_formula: Option<(Place, Option<&str>)>,
) -> Value {
    let formula = compile(input, Place { sheet, at }, sheets, &formulas.names);
    formulas.evaluate_alone_with_overrides(
        sheets,
        Place { sheet, at },
        &formula,
        Some(overrides),
        override_formula,
    )
}

/// Every value `input` gives, as [`evaluate`] does, row by row: a list validation's choices.
pub(crate) fn evaluate_values(
    workbook: &crate::Workbook,
    sheet: usize,
    at: CellRef,
    input: &str,
) -> Vec<Value> {
    let formula = compile(
        input,
        Place { sheet, at },
        &workbook.sheets,
        &workbook.formulas.names,
    );
    let filtered = formula
        .calls()
        .any(|f| f.name() == Some("SUBTOTAL"))
        .then(|| workbook.filter_visibility());
    workbook.formulas.evaluate_alone_values(
        &workbook.sheets,
        Place { sheet, at },
        &formula,
        filtered.as_deref(),
    )
}

pub(crate) fn evaluate_values_with_overrides(
    workbook: &crate::Workbook,
    sheet: usize,
    at: CellRef,
    input: &str,
    overrides: &usual_base::FxHashMap<Place, Value>,
    override_formula: Option<(Place, Option<&str>)>,
) -> Vec<Value> {
    let formula = compile(
        input,
        Place { sheet, at },
        &workbook.sheets,
        &workbook.formulas.names,
    );
    let filtered = formula
        .calls()
        .any(|f| f.name() == Some("SUBTOTAL"))
        .then(|| workbook.filter_visibility());
    workbook.formulas.evaluate_alone_values_with_overrides(
        &workbook.sheets,
        Place { sheet, at },
        &formula,
        filtered.as_deref(),
        Some(overrides),
        override_formula,
    )
}
