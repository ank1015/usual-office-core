//! Criteria on the same row are combined with AND, criteria rows with OR.
use super::criteria::Criterion;
use super::{Array, Call, Operand, Result, math, stats};
use crate::{FormulaError as Code, Value};

fn field(headers: &[Value], v: &Value) -> Result<usize> {
    if let Value::Number(n) = v {
        return super::whole(*n)
            .filter(|n| (1..=headers.len()).contains(n))
            .map(|n| n - 1)
            .ok_or(Code::Value);
    }
    if let Value::Text(name) = v {
        return headers
            .iter()
            .position(|v| matches!(v,Value::Text(header) if header.eq_ignore_ascii_case(name)))
            .ok_or(Code::Value);
    }
    Err(Code::Value)
}
fn criteria(a: &Array, headers: &[Value], year: i32) -> Result<Vec<Vec<(usize, Criterion)>>> {
    if a.rows < 2 {
        return Err(Code::Value);
    }
    let mut filters = Vec::new();
    for row in 1..a.rows {
        let mut clause = Vec::new();
        for (i, v) in a.row(row).iter().enumerate() {
            if matches!(v, Value::Empty) {
                continue;
            }
            let col = field(headers, a.get(0, i))?;
            // An unqualified string is a prefix match in Excel's database criteria.
            let pattern = match v {
                Value::Text(s)
                    if !s.is_empty()
                        && !s.starts_with(['=', '<', '>'])
                        && s.parse::<f64>().is_err() =>
                {
                    Value::Text(format!("{s}*").into())
                }
                other => other.clone(),
            };
            clause.push((col, Criterion::new(&pattern, year)));
        }
        filters.push(clause);
    }
    Ok(filters)
}
fn select(c: &Call, allow_no_field: bool) -> Result<Vec<Value>> {
    let db = c.grid(0).to_array(c.book)?;
    let headers = db.row(0);
    let column = if allow_no_field && matches!(c.value(1), Value::Empty) {
        None
    } else {
        Some(field(headers, &c.value(1))?)
    };
    let filters = criteria(
        c.grid(2).to_array(c.book)?.as_ref(),
        headers,
        c.book.this_year,
    )?;
    let mut values = Vec::new();
    for row in 1..db.rows {
        if filters.iter().any(|clause| {
            clause
                .iter()
                .all(|(col, criterion)| criterion.matches(db.get(row, *col)))
        }) {
            values.push(column.map_or(Value::Number(1.0), |col| db.get(row, col).clone()));
        }
    }
    Ok(values)
}
fn aggregate(
    c: &mut Call,
    allow_no_field: bool,
    aggregate: fn(&mut Call) -> Result<Operand>,
) -> Result<Operand> {
    let values = select(c, allow_no_field)?;
    let arg = if values.is_empty() {
        Operand::Value(Value::Empty)
    } else {
        Operand::Array(std::rc::Rc::new(Array::new(values.len(), 1, values)?))
    };
    c.args = vec![arg];
    aggregate(c)
}
pub(super) fn dget(c: &mut Call) -> Result<Operand> {
    let mut values = select(c, false)?;
    match values.len() {
        0 => Err(Code::Value),
        1 => Ok(Operand::Value(values.pop().unwrap())),
        _ => Err(Code::Number),
    }
}
pub(super) fn dsum(c: &mut Call) -> Result<Operand> {
    aggregate(c, false, math::sum)
}
pub(super) fn daverage(c: &mut Call) -> Result<Operand> {
    aggregate(c, false, stats::average)
}
pub(super) fn dcount(c: &mut Call) -> Result<Operand> {
    aggregate(c, true, stats::count)
}
pub(super) fn dcounta(c: &mut Call) -> Result<Operand> {
    aggregate(c, true, stats::counta)
}
pub(super) fn dmax(c: &mut Call) -> Result<Operand> {
    aggregate(c, false, stats::max)
}
pub(super) fn dmin(c: &mut Call) -> Result<Operand> {
    aggregate(c, false, stats::min)
}
pub(super) fn dproduct(c: &mut Call) -> Result<Operand> {
    aggregate(c, false, math::product)
}
pub(super) fn dstdev(c: &mut Call) -> Result<Operand> {
    aggregate(c, false, stats::stdev)
}
pub(super) fn dstdevp(c: &mut Call) -> Result<Operand> {
    aggregate(c, false, stats::stdevp)
}
pub(super) fn dvar(c: &mut Call) -> Result<Operand> {
    aggregate(c, false, stats::var)
}
pub(super) fn dvarp(c: &mut Call) -> Result<Operand> {
    aggregate(c, false, stats::varp)
}
