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
