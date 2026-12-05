//! Statistical functions.

use crate::{FormulaError as Code, Value};

use super::super::eval::{Operand, Result, count as counted, number};
use super::criteria::{Criterion, matching};
use super::math::{criteria_pairs, matched_numbers, reshape};
use super::{Call, Grid, num, whole};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum Take {
    /// In ranges, only numbers: `SUM`.
    Numbers,
    /// In ranges, text as 0 and booleans as 1 or 0 too: `AVERAGEA`.
    Everything,
}

/// The numbers of the arguments from `from` on, as `SUM` takes them: in ranges and arrays only
/// numbers count; given directly, a value that reads as a number. An error is the answer.
pub(super) fn numbers(c: &Call, from: usize, take: Take) -> Result<Vec<f64>> {
    let mut out = Vec::new();
    for grid in c.grids(from) {
        collect(c, &grid, take, &mut out)?;
    }
    Ok(out)
}

fn collect(c: &Call, grid: &Grid, take: Take, out: &mut Vec<f64>) -> Result<()> {
    if let Grid::Value(value) = grid {
        if !matches!(value, Value::Empty) {
            out.push(number(value)?);
        }
        return Ok(());
    }
    grid.visit_values(c.book, |value| {
        match value {
            Value::Number(n) => out.push(*n),
            Value::Error(code) => return Err(*code),
            Value::Bool(b) if take == Take::Everything => out.push(f64::from(*b)),
            Value::Text(_) if take == Take::Everything => out.push(0.0),
            _ => {}
        }
        Ok(())
    })
}

/// The numbers of one range argument.
pub(super) fn data(c: &Call, i: usize) -> Result<Vec<f64>> {
    let mut out = Vec::new();
    collect(c, &c.grid(i), Take::Numbers, &mut out)?;
    Ok(out)
}

/// The sum of numbers: 0 for none (not `-0`, where Rust's float sum starts).
pub(super) fn total(values: &[f64]) -> f64 {
    values.iter().fold(0.0, |sum, n| sum + n)
}

fn mean(values: &[f64]) -> Result<f64> {
    if values.is_empty() {
        return Err(Code::DivideByZero);
    }
    Ok(total(values) / counted(values.len()))
}

pub(super) fn average(c: &mut Call) -> Result<Operand> {
    num(mean(&numbers(c, 0, Take::Numbers)?)?)
}

pub(super) fn averagea(c: &mut Call) -> Result<Operand> {
    num(mean(&numbers(c, 0, Take::Everything)?)?)
}

pub(super) fn averageif(c: &mut Call) -> Result<Operand> {
    let range = c.grid(0);
    let values = if c.has(2) {
        reshape(c.grid(2), range.rows(), range.cols())?
    } else {
        range.clone()
    };
    let pairs = [(range, Criterion::new(&c.value(1)))];
    num(mean(&matched_numbers(c, &pairs, &values)?)?)
}

pub(super) fn averageifs(c: &mut Call) -> Result<Operand> {
    let pairs = criteria_pairs(c, 1)?;
    num(mean(&matched_numbers(c, &pairs, &c.grid(0))?)?)
}

pub(super) fn count(c: &mut Call) -> Result<Operand> {
    let mut n = 0;
    for grid in c.grids(0) {
        let _ = grid.visit_values(c.book, |v| {
            if matches!(v, Value::Number(_)) {
                n += 1;
            }
            Ok::<(), ()>(())
        });
    }
    num(counted(n))
}

pub(super) fn counta(c: &mut Call) -> Result<Operand> {
    let mut n = 0;
    for grid in c.grids(0) {
        let _ = grid.visit_values(c.book, |_| {
            n += 1;
            Ok::<(), ()>(())
        });
    }
    num(counted(n))
}

pub(super) fn countblank(c: &mut Call) -> Result<Operand> {
    let grid = c.grid(0);
    let mut filled = 0;
    let _ = grid.visit_values(c.book, |v| {
        if !matches!(v, Value::Text(t) if t.is_empty()) {
            filled += 1;
        }
        Ok::<(), ()>(())
    });
    // A whole column reads only its used rows; the rest of its million are blank too.
    if let Some(area) = c.written_area(0) {
        return num(f64::from(area.rows()) * f64::from(area.cols()) - counted(filled));
    }
    num(counted(grid.size() - filled))
}

pub(super) fn countif(c: &mut Call) -> Result<Operand> {
    let range = c.grid(0);
    let criterion = Criterion::new(&c.value(1));
    if let Grid::Range(area) = &range
        && let Some((key, negated)) = criterion.exact_key()
        && let Some(n) = c.book.count_exact(*area, &key, negated)
    {
        return num(counted(n));
    }
    let pairs = [(range, criterion)];
    num(counted(matching(c.book, &pairs, None)?.count))
}

pub(super) fn countifs(c: &mut Call) -> Result<Operand> {
    let pairs = criteria_pairs(c, 0)?;
    num(counted(matching(c.book, &pairs, None)?.count))
}

pub(super) fn subtotal(c: &mut Call) -> Result<Operand> {
    let code = c.num(0)?;
    let function = whole(code)
        .filter(|_| code.fract() == 0.0)
        .ok_or(Code::Value)?;
    let (kind, ignore_hidden) = match function {
        1..=11 => (function, false),
        101..=111 => (function - 100, true),
        _ => return Err(Code::Value),
    };
    let mut numbers = Vec::new();
    let mut nonempty = 0;
    for i in 1..c.len() {
        let area = c.written_area(i).ok_or(Code::Value)?;
        for (at, value) in c.book.cells_in(area).iter() {
            if !c.book.subtotal_includes(
                super::Place {
                    sheet: area.sheet,
                    at: *at,
                },
                ignore_hidden,
            ) {
                continue;
            }
            nonempty += 1;
            match value {
                Value::Number(n) => numbers.push(*n),
                Value::Error(e) if kind != 2 && kind != 3 => return Err(*e),
                _ => {}
            }
        }
    }
    num(match kind {
        1 => mean(&numbers)?,
        2 => counted(numbers.len()),
        3 => counted(nonempty),
        4 => largest(&numbers),
        5 => smallest(&numbers),
        6 => {
            if numbers.is_empty() {
                0.0
            } else {
                numbers.iter().product()
            }
        }
        7 | 8 => variance(&numbers, kind == 7)?.sqrt(),
        9 => total(&numbers),
        10 | 11 => variance(&numbers, kind == 10)?,
        _ => unreachable!(),
    })
}

fn largest(values: &[f64]) -> f64 {
    values.iter().copied().reduce(f64::max).unwrap_or(0.0)
}

fn smallest(values: &[f64]) -> f64 {
    values.iter().copied().reduce(f64::min).unwrap_or(0.0)
}

pub(super) fn max(c: &mut Call) -> Result<Operand> {
    num(largest(&numbers(c, 0, Take::Numbers)?))
}

pub(super) fn maxa(c: &mut Call) -> Result<Operand> {
    num(largest(&numbers(c, 0, Take::Everything)?))
}

pub(super) fn maxifs(c: &mut Call) -> Result<Operand> {
    let pairs = criteria_pairs(c, 1)?;
    num(largest(&matched_numbers(c, &pairs, &c.grid(0))?))
}

pub(super) fn min(c: &mut Call) -> Result<Operand> {
    num(smallest(&numbers(c, 0, Take::Numbers)?))
}

pub(super) fn mina(c: &mut Call) -> Result<Operand> {
    num(smallest(&numbers(c, 0, Take::Everything)?))
}

pub(super) fn minifs(c: &mut Call) -> Result<Operand> {
    let pairs = criteria_pairs(c, 1)?;
    num(smallest(&matched_numbers(c, &pairs, &c.grid(0))?))
}

fn sorted(mut values: Vec<f64>) -> Vec<f64> {
    values.sort_by(f64::total_cmp);
    values
}

pub(super) fn median(c: &mut Call) -> Result<Operand> {
    let values = sorted(numbers(c, 0, Take::Numbers)?);
    let n = values.len();
    if n == 0 {
        return Err(Code::Number);
    }
    num(if n % 2 == 1 {
        values[n / 2]
    } else {
        f64::midpoint(values[n / 2 - 1], values[n / 2])
    })
}

pub(super) fn mode(c: &mut Call) -> Result<Operand> {
    let values = numbers(c, 0, Take::Numbers)?;
    let mut best: Option<(f64, usize)> = None;
    for (i, &value) in values.iter().enumerate() {
        if values[..i].contains(&value) {
            continue;
        }
        let n = values[i..]
            .iter()
            .filter(|v| v.total_cmp(&value).is_eq())
            .count();
        if n > 1 && best.is_none_or(|(_, m)| n > m) {
            best = Some((value, n));
        }
    }
    best.map_or(Err(Code::NotAvailable), |(value, _)| num(value))
}

/// The `k`th of sorted values, from 1; a fraction rounds up.
fn kth(values: &[f64], k: f64) -> Result<f64> {
    let k = k.ceil();
    if k < 1.0 || k > counted(values.len()) {
        return Err(Code::Number);
    }
    Ok(values[whole(k).ok_or(Code::Number)? - 1])
}

pub(super) fn large(c: &mut Call) -> Result<Operand> {
    let mut values = sorted(data(c, 0)?);
    values.reverse();
    num(kth(&values, c.num(1)?)?)
}

pub(super) fn small(c: &mut Call) -> Result<Operand> {
    let values = sorted(data(c, 0)?);
    num(kth(&values, c.num(1)?)?)
}

pub(super) fn rank(c: &mut Call) -> Result<Operand> {
    let value = c.num(0)?;
    let values = data(c, 1)?;
    let ascending = c.has(2) && c.num(2)? != 0.0;
    if !values.contains(&value) {
        return Err(Code::NotAvailable);
    }
    let before = values
        .iter()
        .filter(|&&v| if ascending { v < value } else { v > value })
        .count();
    num(counted(before + 1))
}

fn variance(values: &[f64], sample: bool) -> Result<f64> {
    let n = values.len();
    if n == 0 || (sample && n < 2) {
        return Err(Code::DivideByZero);
    }
    let mean = mean(values)?;
    let squares: f64 = values.iter().map(|v| (v - mean).powi(2)).sum();
    Ok(squares / counted(if sample { n - 1 } else { n }))
}

pub(super) fn stdev(c: &mut Call) -> Result<Operand> {
    num(variance(&numbers(c, 0, Take::Numbers)?, true)?.sqrt())
}

pub(super) fn stdevp(c: &mut Call) -> Result<Operand> {
    num(variance(&numbers(c, 0, Take::Numbers)?, false)?.sqrt())
}

pub(super) fn var(c: &mut Call) -> Result<Operand> {
    num(variance(&numbers(c, 0, Take::Numbers)?, true)?)
}

pub(super) fn varp(c: &mut Call) -> Result<Operand> {
    num(variance(&numbers(c, 0, Take::Numbers)?, false)?)
}

fn percentile_of(values: &[f64], p: f64) -> Result<f64> {
    if values.is_empty() || !(0.0..=1.0).contains(&p) {
        return Err(Code::Number);
    }
    let rank = p * counted(values.len() - 1);
    let low = rank.floor();
    let i = whole(low).ok_or(Code::Number)?;
    let fraction = rank - low;
    Ok(match values.get(i + 1) {
        Some(next) => values[i] + fraction * (next - values[i]),
        None => values[i],
    })
}

pub(super) fn percentile(c: &mut Call) -> Result<Operand> {
    let values = sorted(data(c, 0)?);
    num(percentile_of(&values, c.num(1)?)?)
}

pub(super) fn quartile(c: &mut Call) -> Result<Operand> {
    let values = sorted(data(c, 0)?);
    let q = c.num(1)?.trunc();
    if !(0.0..=4.0).contains(&q) {
        return Err(Code::Number);
    }
    num(percentile_of(&values, q / 4.0)?)
}

pub(super) fn correl(c: &mut Call) -> Result<Operand> {
    let ys = c.grid(0).to_array(c.book)?;
    let xs = c.grid(1).to_array(c.book)?;
    if ys.values.len() != xs.values.len() {
        return Err(Code::NotAvailable);
    }
    let mut pairs = Vec::new();
    for (y, x) in ys.values.iter().zip(&xs.values) {
        match (y, x) {
            (Value::Error(code), _) | (_, Value::Error(code)) => return Err(*code),
            (Value::Number(y), Value::Number(x)) => pairs.push((*y, *x)),
            _ => {}
        }
    }
    if pairs.len() < 2 {
        return Err(Code::DivideByZero);
    }
    let n = counted(pairs.len());
    let my = pairs.iter().map(|p| p.0).sum::<f64>() / n;
    let mx = pairs.iter().map(|p| p.1).sum::<f64>() / n;
    let (mut sxy, mut sxx, mut syy) = (0.0, 0.0, 0.0);
    for (y, x) in pairs {
        sxy += (x - mx) * (y - my);
        sxx += (x - mx).powi(2);
        syy += (y - my).powi(2);
    }
    if sxx == 0.0 || syy == 0.0 {
        return Err(Code::DivideByZero);
    }
    num(sxy / (sxx * syy).sqrt())
}
