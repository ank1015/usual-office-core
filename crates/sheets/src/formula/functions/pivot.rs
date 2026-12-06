//! GETPIVOTDATA reads the report's displayed subtotals, including Show Values As.
use super::{Call, Operand, Place, Result, num};
use crate::{FormulaError as Code, PivotAggregate, PivotData, PivotTable, Value};
use std::collections::BTreeMap;

fn measure_index(pivot: &PivotTable, data: &PivotData, name: &str) -> Result<usize> {
    pivot
        .measures
        .iter()
        .position(|measure| {
            let field = &data.fields[measure.field as usize];
            let operation = match measure.aggregate {
                PivotAggregate::Sum => "Sum",
                PivotAggregate::Average => "Average",
                PivotAggregate::Count | PivotAggregate::CountNumbers => "Count",
                PivotAggregate::Max => "Max",
                PivotAggregate::Min => "Min",
                PivotAggregate::Product => "Product",
                PivotAggregate::StandardDeviation => "StdDev",
                PivotAggregate::StandardDeviationPopulation => "StdDevp",
                PivotAggregate::Variance => "Var",
                PivotAggregate::VariancePopulation => "Varp",
            };
            field.eq_ignore_ascii_case(name)
                || measure.name.as_ref().map_or_else(
                    || format!("{operation} of {field}").eq_ignore_ascii_case(name),
                    |caption| caption.eq_ignore_ascii_case(name),
                )
        })
        .ok_or(Code::Reference)
}
fn same(a: &Value, b: &Value) -> bool {
    match (a, b) {
        (Value::Text(a), Value::Text(b)) => a.eq_ignore_ascii_case(b),
        _ => a == b,
    }
}
fn fields<'a>(axis: &[u32], items: &BTreeMap<usize, &'a Value>) -> Result<Vec<&'a Value>> {
    let mut path = Vec::new();
    for (depth, field) in axis.iter().enumerate() {
        if let Some(&value) = items.get(&(*field as usize)) {
            if depth != path.len() {
                return Err(Code::Reference);
            }
            path.push(value);
        }
    }
    Ok(path)
}
pub(super) fn getpivotdata(c: &mut Call) -> Result<Operand> {
    let reference = c.written_area(1).ok_or(Code::Reference)?;
    let (pivot, data) = c
        .book
        .pivot_report(Place {
            sheet: reference.sheet,
            at: reference.first,
        })
        .ok_or(Code::Reference)?;
    let measure = measure_index(pivot, &data, &c.text(0)?)?;
    let mut values = Vec::new();
    if !c.args.len().is_multiple_of(2) {
        return Err(Code::Value);
    }
    for i in (2..c.args.len()).step_by(2) {
        let name = c.text(i)?;
        let field = data
            .fields
            .iter()
            .position(|s| s.eq_ignore_ascii_case(&name))
            .ok_or(Code::Reference)?;
        if !pivot.rows.contains(&(field as u32)) && !pivot.columns.contains(&(field as u32)) {
            return Err(Code::Reference);
        }
        values.push((field, c.value(i + 1)));
    }
    let items = values
        .iter()
        .map(|(field, value)| (*field, value))
        .collect::<BTreeMap<_, _>>();
    let row = fields(&pivot.rows, &items)?;
    let col = fields(&pivot.columns, &items)?;
    let col_index = if col.is_empty() {
        None
    } else {
        Some(
            data.column_labels
                .iter()
                .position(|label| {
                    label.len() == col.len() && label.iter().zip(&col).all(|(a, b)| same(a, b))
                })
                .ok_or(Code::Reference)?,
        )
    };
    let result = if row.is_empty() {
        col_index.map_or_else(
            || data.grand_totals.get(measure),
            |i| data.column_totals.get(i)?.get(measure),
        )
    } else {
        let mut path = Vec::new();
        let item = data
            .row_items
            .iter()
            .find(|item| {
                path.truncate(item.depth as usize);
                path.push(&item.label);
                path.len() == row.len() && path.iter().zip(&row).all(|(a, b)| same(a, b))
            })
            .ok_or(Code::Reference)?;
        col_index.map_or_else(
            || item.totals.get(measure),
            |i| item.values.get(i * pivot.measures.len() + measure),
        )
    };
    num(result.ok_or(Code::Reference)?.unwrap_or(0.0))
}
