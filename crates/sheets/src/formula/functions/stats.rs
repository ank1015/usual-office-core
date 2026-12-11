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
            out.push(number(value, c.book.this_year)?);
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

pub(super) fn mean(values: &[f64]) -> Result<f64> {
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
    let pairs = [(range, Criterion::new(&c.value(1), c.book.this_year))];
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
    let criterion = Criterion::new(&c.value(1), c.book.this_year);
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
    usual_base::sort::sort_by(&mut values, f64::total_cmp);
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

pub(super) fn variance(values: &[f64], sample: bool) -> Result<f64> {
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

struct Regression {
    n: f64,
    mx: f64,
    my: f64,
    sxx: f64,
    syy: f64,
    sxy: f64,
}

fn regression(c: &Call, first: usize) -> Result<Regression> {
    let ys = c.grid(first).to_array(c.book)?;
    let xs = c.grid(first + 1).to_array(c.book)?;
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
    if pairs.is_empty() {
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
    Ok(Regression {
        n,
        mx,
        my,
        sxx,
        syy,
        sxy,
    })
}

pub(super) fn correl(c: &mut Call) -> Result<Operand> {
    let Regression { sxx, syy, sxy, .. } = regression(c, 0)?;
    if sxx == 0.0 || syy == 0.0 {
        return Err(Code::DivideByZero);
    }
    num(sxy / (sxx * syy).sqrt())
}

fn ratio(a: f64, b: f64) -> Result<f64> {
    if b == 0.0 {
        Err(Code::DivideByZero)
    } else {
        Ok(a / b)
    }
}
pub(super) fn slope(c: &mut Call) -> Result<Operand> {
    let s = regression(c, 0)?;
    num(ratio(s.sxy, s.sxx)?)
}
pub(super) fn intercept(c: &mut Call) -> Result<Operand> {
    let s = regression(c, 0)?;
    num(s.my - s.mx * ratio(s.sxy, s.sxx)?)
}
pub(super) fn forecast(c: &mut Call) -> Result<Operand> {
    let s = regression(c, 1)?;
    num(s.my + (c.num(0)? - s.mx) * ratio(s.sxy, s.sxx)?)
}
pub(super) fn covariance_s(c: &mut Call) -> Result<Operand> {
    let s = regression(c, 0)?;
    num(ratio(s.sxy, s.n - 1.0)?)
}
pub(super) fn covariance_p(c: &mut Call) -> Result<Operand> {
    let s = regression(c, 0)?;
    num(s.sxy / s.n)
}
pub(super) fn rsq(c: &mut Call) -> Result<Operand> {
    let s = regression(c, 0)?;
    num(ratio(s.sxy, s.sxx.sqrt() * s.syy.sqrt())?.powi(2))
}
pub(super) fn steyx(c: &mut Call) -> Result<Operand> {
    let s = regression(c, 0)?;
    if s.n < 3.0 {
        return Err(Code::DivideByZero);
    }
    num(((s.syy - s.sxy * ratio(s.sxy, s.sxx)?).max(0.0) / (s.n - 2.0)).sqrt())
}

fn exclusive(c: &Call, p: f64) -> Result<Operand> {
    let values = sorted(data(c, 0)?);
    let rank = p * (counted(values.len()) + 1.0);
    if rank < 1.0 || rank > counted(values.len()) {
        return Err(Code::Number);
    }
    let i = whole(rank).ok_or(Code::Number)? - 1;
    num(values[i] + rank.fract() * (values.get(i + 1).unwrap_or(&values[i]) - values[i]))
}
pub(super) fn percentile_exc(c: &mut Call) -> Result<Operand> {
    exclusive(c, c.num(1)?)
}
pub(super) fn quartile_exc(c: &mut Call) -> Result<Operand> {
    exclusive(c, c.num(1)?.trunc() / 4.0)
}
pub(super) fn rank_avg(call: &mut Call) -> Result<Operand> {
    let x = call.num(0)?;
    let ties = data(call, 1)?
        .iter()
        .filter(|v| v.total_cmp(&x).is_eq())
        .count();
    let Operand::Value(Value::Number(rank_value)) = rank(call)? else {
        unreachable!()
    };
    num(rank_value + (counted(ties) - 1.0) / 2.0)
}
pub(super) fn mode_mult(c: &mut Call) -> Result<Operand> {
    let values = numbers(c, 0, Take::Numbers)?;
    let mut counts = std::collections::HashMap::new();
    let mut order = Vec::new();
    for n in values {
        let key = if n == 0.0 { 0 } else { n.to_bits() };
        let count = counts.entry(key).or_insert(0);
        if *count == 0 {
            order.push((n, key));
        }
        *count += 1;
    }
    let max = counts.values().copied().max().unwrap_or(0);
    if max < 2 {
        return Err(Code::NotAvailable);
    }
    let modes: Vec<_> = order
        .into_iter()
        .filter(|(_, k)| counts[k] == max)
        .map(|(n, _)| Value::Number(n))
        .collect();
    Ok(super::array(super::Array::new(modes.len(), 1, modes)?))
}
fn positive_mean(c: &Call, geometric: bool) -> Result<Operand> {
    let a = numbers(c, 0, Take::Numbers)?;
    if a.iter().any(|&x| x <= 0.0) {
        return Err(Code::Number);
    }
    let a: Vec<_> = a
        .iter()
        .map(|x| if geometric { x.ln() } else { x.recip() })
        .collect();
    let m = mean(&a)?;
    num(if geometric { m.exp() } else { m.recip() })
}
pub(super) fn geomean(c: &mut Call) -> Result<Operand> {
    positive_mean(c, true)
}
pub(super) fn harmean(c: &mut Call) -> Result<Operand> {
    positive_mean(c, false)
}
fn moment(call: &Call, power: i32, sample: bool) -> Result<Operand> {
    let sample_values = numbers(call, 0, Take::Numbers)?;
    let n = counted(sample_values.len());
    let average = mean(&sample_values)?;
    if power == 1 {
        return num(sample_values
            .iter()
            .map(|v| (v - average).abs())
            .sum::<f64>()
            / n);
    }
    if power == 2 {
        return num(sample_values.iter().map(|v| (v - average).powi(2)).sum());
    }
    if n < f64::from(power) {
        return Err(Code::DivideByZero);
    }
    let sd = variance(&sample_values, sample)?.sqrt();
    if sd == 0.0 {
        return Err(Code::DivideByZero);
    }
    let z = sample_values
        .iter()
        .map(|v| ((v - average) / sd).powi(power))
        .sum::<f64>();
    num(match (power, sample) {
        (4, _) => {
            (n * (n + 1.0) * z / (n - 1.0) - 3.0 * (n - 1.0).powi(2)) / ((n - 2.0) * (n - 3.0))
        }
        (_, true) => z * n / ((n - 1.0) * (n - 2.0)),
        _ => z / n,
    })
}
pub(super) fn skew(c: &mut Call) -> Result<Operand> {
    moment(c, 3, true)
}
pub(super) fn skew_p(c: &mut Call) -> Result<Operand> {
    moment(c, 3, false)
}
pub(super) fn kurt(c: &mut Call) -> Result<Operand> {
    moment(c, 4, true)
}
pub(super) fn devsq(c: &mut Call) -> Result<Operand> {
    moment(c, 2, false)
}
pub(super) fn avedev(c: &mut Call) -> Result<Operand> {
    moment(c, 1, false)
}
pub(super) fn vara(c: &mut Call) -> Result<Operand> {
    num(variance(&numbers(c, 0, Take::Everything)?, true)?)
}
pub(super) fn varpa(c: &mut Call) -> Result<Operand> {
    num(variance(&numbers(c, 0, Take::Everything)?, false)?)
}
pub(super) fn stdeva(c: &mut Call) -> Result<Operand> {
    num(variance(&numbers(c, 0, Take::Everything)?, true)?.sqrt())
}
pub(super) fn stdevpa(c: &mut Call) -> Result<Operand> {
    num(variance(&numbers(c, 0, Take::Everything)?, false)?.sqrt())
}

pub(super) fn frequency(c: &mut Call) -> Result<Operand> {
    let values = sorted(data(c, 0)?);
    let bins = data(c, 1)?;
    let mut order: Vec<_> = (0..bins.len()).collect();
    usual_base::sort::sort_by(&mut order, |&a, &b| bins[a].total_cmp(&bins[b]));
    let mut counts = vec![Value::Number(0.0); bins.len() + 1];
    let mut index = 0;
    for i in order {
        let end = values.partition_point(|&v| v <= bins[i]);
        counts[i] = Value::Number(counted(end - index));
        index = end;
    }
    counts[bins.len()] = Value::Number(counted(values.len() - index));
    Ok(super::array(super::Array::new(counts.len(), 1, counts)?))
}
pub(super) fn prob(c: &mut Call) -> Result<Operand> {
    let (x, p) = (data(c, 0)?, data(c, 1)?);
    if x.len() != p.len() {
        return Err(Code::NotAvailable);
    }
    if p.iter().any(|v| *v <= 0.0 || *v > 1.0) || (total(&p) - 1.0).abs() > 1e-12 {
        return Err(Code::Number);
    }
    let low = c.num(2)?;
    let high = c.num_or(3, low)?;
    num(x
        .iter()
        .zip(p)
        .filter_map(|(&x, p)| ((low..=high).contains(&x)).then_some(p))
        .sum())
}

pub(super) fn trimmean(c: &mut Call) -> Result<Operand> {
    let sorted = sorted(data(c, 0)?);
    let p = c.num(1)?;
    if !(0.0..1.0).contains(&p) {
        return Err(Code::Number);
    }
    let trim = whole(counted(sorted.len()) * p / 2.0).ok_or(Code::Number)?;
    num(mean(&sorted[trim..sorted.len() - trim])?)
}
fn percent_rank(c: &Call, exclusive: bool) -> Result<Operand> {
    let observations = sorted(data(c, 0)?);
    let x = c.num(1)?;
    let digits = c.num_or(2, 3.0)?.trunc();
    if digits < 1.0 || observations.is_empty() {
        return Err(Code::Number);
    }
    if x < observations[0] || x > observations[observations.len() - 1] {
        return Err(Code::NotAvailable);
    }
    let i = observations.partition_point(|&v| v < x);
    let rank = if observations[i] <= x {
        counted(i)
    } else {
        counted(i - 1) + (x - observations[i - 1]) / (observations[i] - observations[i - 1])
    };
    let p = if exclusive {
        (rank + 1.0) / (counted(observations.len()) + 1.0)
    } else if observations.len() == 1 {
        0.0
    } else {
        rank / counted(observations.len() - 1)
    };
    let scale = 10.0_f64.powf(digits.min(15.0));
    num((p * scale).trunc() / scale)
}
pub(super) fn percentrank_inc(c: &mut Call) -> Result<Operand> {
    percent_rank(c, false)
}
pub(super) fn percentrank_exc(c: &mut Call) -> Result<Operand> {
    percent_rank(c, true)
}

pub(super) fn aggregate(c: &mut Call) -> Result<Operand> {
    let kind = whole(c.num(0)?)
        .filter(|n| (1..=19).contains(n))
        .ok_or(Code::Value)?;
    let opt = whole(c.num(1)?).filter(|n| *n < 8).ok_or(Code::Value)?;
    let end = if kind >= 14 {
        if c.len() != 4 {
            return Err(Code::Value);
        }
        3
    } else {
        c.len()
    };
    let mut vals = Vec::new();
    for i in 2..end {
        let grid = c.grid(i);
        if let Grid::Range(area) = grid {
            for (at, v) in c.book.cells_in(area).iter() {
                if c.book.aggregate_includes(
                    super::Place {
                        sheet: area.sheet,
                        at: *at,
                    },
                    opt & 1 != 0,
                    opt < 4,
                ) {
                    vals.push(v.clone());
                }
            }
        } else {
            vals.extend(grid.values(c.book));
        }
    }
    if opt & 2 != 0 {
        vals.retain(|v| !matches!(v, Value::Error(_)));
    }
    let mut args = vec![if vals.is_empty() {
        Operand::Value(Value::Empty)
    } else {
        Operand::Array(std::rc::Rc::new(super::Array::new(vals.len(), 1, vals)?))
    }];
    if kind >= 14 {
        args.push(c.args[3].clone());
    }
    c.args = args;
    match kind {
        1 => average(c),
        2 => count(c),
        3 => counta(c),
        4 => max(c),
        5 => min(c),
        6 => super::math::product(c),
        7 => stdev(c),
        8 => stdevp(c),
        9 => super::math::sum(c),
        10 => var(c),
        11 => varp(c),
        12 => median(c),
        13 => mode(c),
        14 => large(c),
        15 => small(c),
        16 => percentile(c),
        17 => quartile(c),
        18 => percentile_exc(c),
        19 => quartile_exc(c),
        _ => unreachable!(),
    }
}
