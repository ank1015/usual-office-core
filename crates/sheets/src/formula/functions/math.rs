//! Math functions.

use std::f64::consts::PI;

use crate::{CellRef, FormulaError as Code, MAX_COLS, MAX_ROWS, Value};

use super::super::eval::{Operand, Result, finite};
use super::criteria::{Criterion, matching};
use super::stats::{Take, numbers, total};
use super::{Call, Grid, num, val};

pub(super) fn sum(c: &mut Call) -> Result<Operand> {
    let mut acc = 0.0_f64;
    for grid in c.grids(0) {
        if let Grid::Value(value) = grid {
            if !matches!(value, Value::Empty) {
                acc += super::super::eval::number(&value, c.book.this_year)?;
            }
            continue;
        }
        grid.visit_values(c.book, |value| {
            match value {
                Value::Number(n) => acc += *n,
                Value::Error(code) => return Err(*code),
                _ => {}
            }
            Ok(())
        })?;
    }
    num(acc)
}

/// A range made the shape of another from its top left, as `SUMIF`'s sum range is.
pub(super) fn reshape(grid: Grid, rows: usize, cols: usize) -> Result<Grid> {
    if grid.rows() == rows && grid.cols() == cols {
        return Ok(grid);
    }
    match grid {
        Grid::Range(area) => {
            let rows = u32::try_from(rows).map_err(|_| Code::Reference)?;
            let cols = u32::try_from(cols).map_err(|_| Code::Reference)?;
            let last = CellRef {
                row: (area.first.row + rows - 1).min(MAX_ROWS - 1),
                col: (area.first.col + cols - 1).min(MAX_COLS - 1),
            };
            Ok(Grid::Range(super::super::Area { last, ..area }))
        }
        _ => Err(Code::Value),
    }
}

/// The criteria ranges and criteria of a `…IFS` function, from argument `from` on.
pub(super) fn criteria_pairs(c: &Call, from: usize) -> Result<Vec<(Grid, Criterion)>> {
    if !(c.len() - from).is_multiple_of(2) {
        return Err(Code::NotAvailable);
    }
    Ok((from..c.len())
        .step_by(2)
        .map(|i| (c.grid(i), Criterion::new(&c.value(i + 1), c.book.this_year)))
        .collect())
}

/// The numbers of `values` where the criteria hold. An error there is the answer.
pub(super) fn matched_numbers(
    c: &Call,
    pairs: &[(Grid, Criterion)],
    values: &Grid,
) -> Result<Vec<f64>> {
    let mut out = Vec::new();
    for value in matching(c.book, pairs, Some(values))?.values {
        match value {
            Value::Number(n) => out.push(n),
            Value::Error(code) => return Err(code),
            _ => {}
        }
    }
    Ok(out)
}

pub(super) fn sumif(c: &mut Call) -> Result<Operand> {
    let range = c.grid(0);
    let values = if c.has(2) {
        reshape(c.grid(2), range.rows(), range.cols())?
    } else {
        range.clone()
    };
    let criterion = Criterion::new(&c.value(1), c.book.this_year);
    if let (Grid::Range(crit_area), Grid::Range(val_area)) = (&range, &values)
        && let Some((key, false)) = criterion.exact_key()
        && let Some(sum) = c.book.sum_exact(*crit_area, *val_area, &key)
    {
        return num(sum?);
    }
    let pairs = [(range, criterion)];
    num(total(&matched_numbers(c, &pairs, &values)?))
}

pub(super) fn sumifs(c: &mut Call) -> Result<Operand> {
    let pairs = criteria_pairs(c, 1)?;
    num(total(&matched_numbers(c, &pairs, &c.grid(0))?))
}

pub(super) fn sumproduct(c: &mut Call) -> Result<Operand> {
    let arrays = (0..c.len())
        .map(|i| c.grid(i).to_array(c.book))
        .collect::<Result<Vec<_>>>()?;
    let (rows, cols) = (arrays[0].rows, arrays[0].cols);
    if arrays.iter().any(|a| a.rows != rows || a.cols != cols) {
        return Err(Code::Value);
    }
    let mut total = 0.0;
    for i in 0..rows * cols {
        let mut product = 1.0;
        for array in &arrays {
            product *= match &array.values[i] {
                Value::Number(n) => *n,
                Value::Error(code) => return Err(*code),
                _ => 0.0,
            };
        }
        total += product;
    }
    num(total)
}

pub(super) fn product(c: &mut Call) -> Result<Operand> {
    let values = numbers(c, 0, Take::Numbers)?;
    if values.is_empty() {
        return num(0.0);
    }
    num(values.iter().product())
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum Rounding {
    /// Halves away from zero.
    Half,
    /// Away from zero.
    Up,
    /// Toward zero.
    Down,
}

/// Exact powers of ten representable in `f64` (10^0 ..= 10^22).
const POW10_F64: [f64; 23] = [
    1e0, 1e1, 1e2, 1e3, 1e4, 1e5, 1e6, 1e7, 1e8, 1e9, 1e10, 1e11, 1e12, 1e13, 1e14, 1e15, 1e16,
    1e17, 1e18, 1e19, 1e20, 1e21, 1e22,
];

/// Exact powers of ten in `u64` (10^0 ..= 10^15).
const POW10_U64: [u64; 16] = [
    1,
    10,
    100,
    1_000,
    10_000,
    100_000,
    1_000_000,
    10_000_000,
    100_000_000,
    1_000_000_000,
    10_000_000_000,
    100_000_000_000,
    1_000_000_000_000,
    10_000_000_000_000,
    100_000_000_000_000,
    1_000_000_000_000_000,
];

/// Scales `abs > 0` into its exact 15-significant-digit integer `m` (`10^14 <= m < 10^15`) and
/// decimal exponent `exp` (such that `abs ≈ m * 10^(exp - 14)`) using exact `f64` powers of 10
/// when in the common range (`-8 <= exp <= 22`). Returns `None` outside the exact fast range.
#[inline]
#[allow(clippy::cast_sign_loss)]
fn sig15_fast(abs: f64) -> Option<(u64, i32)> {
    // Only use exact POW10_F64 scaling when |14 - exp| <= 22 => -8 <= exp <= 36.
    // Restrict slightly further so `abs * 10^shift` or `abs / 10^(-shift)` never loses precision
    // before rounding to the 15-digit integer.
    if !(1e-8..1e22).contains(&abs) {
        return None;
    }
    let mut exp = abs.log10().floor() as i32;
    // Correct any off-by-one from `log10()` rounding near exact powers of 10
    // (e.g. `9.99999999999999e15.log10()` rounds up to `16.0`).
    if exp >= 0 {
        let e = exp as usize;
        if e < POW10_F64.len() && abs < POW10_F64[e] {
            exp -= 1;
        } else if e + 1 < POW10_F64.len() && abs >= POW10_F64[e + 1] {
            exp += 1;
        }
    } else {
        let e = (-exp) as usize;
        if e < POW10_F64.len() && abs * POW10_F64[e] < 1.0 {
            exp -= 1;
        } else if e >= 1 && e - 1 < POW10_F64.len() && abs * POW10_F64[e - 1] >= 1.0 {
            exp += 1;
        }
    }
    let shift = 14 - exp;
    let scaled = if shift >= 0 {
        let s = usize::try_from(shift).ok()?;
        if s >= POW10_F64.len() {
            return None;
        }
        abs * POW10_F64[s]
    } else {
        let s = usize::try_from(-shift).ok()?;
        if s >= POW10_F64.len() {
            return None;
        }
        abs / POW10_F64[s]
    };
    let mut m = scaled.round() as u64;
    if m >= 1_000_000_000_000_000 {
        // Rounding carried to 10^15 (e.g. 9.999999999999999 -> 10.0) or log10 underestimated exp.
        exp += 1;
        let shift2 = 14 - exp;
        let scaled2 = if shift2 >= 0 {
            let s = usize::try_from(shift2).ok()?;
            if s >= POW10_F64.len() {
                return None;
            }
            abs * POW10_F64[s]
        } else {
            let s = usize::try_from(-shift2).ok()?;
            if s >= POW10_F64.len() {
                return None;
            }
            abs / POW10_F64[s]
        };
        m = scaled2.round() as u64;
    } else if m < 100_000_000_000_000 {
        exp -= 1;
        let shift2 = 14 - exp;
        let s = usize::try_from(shift2).ok()?;
        if s >= POW10_F64.len() {
            return None;
        }
        m = (abs * POW10_F64[s]).round() as u64;
    }
    if !(100_000_000_000_000..1_000_000_000_000_000).contains(&m) {
        return None;
    }
    Some((m, exp))
}

#[inline]
#[allow(clippy::cast_precision_loss)]
fn scale_u64_pow10(rounded: u64, exp10: i32) -> Option<f64> {
    if exp10 == 0 {
        return Some(rounded as f64);
    }
    if exp10 > 0 {
        let s = usize::try_from(exp10).ok()?;
        POW10_F64.get(s).map(|&p| (rounded as f64) * p)
    } else {
        let s = usize::try_from(-exp10).ok()?;
        POW10_F64.get(s).map(|&p| (rounded as f64) / p)
    }
}

/// Rounds to `places` decimals by shifting the decimal digits, not multiplying by a binary
/// approximation: 1.005 rounds to 1.01 at two places. Numbers are first taken to the 15
/// significant digits Sheets keeps, so that `ROUNDUP(0.1+0.2, 1)` is 0.3.
pub(super) fn round_decimal(n: f64, places: f64, mode: Rounding) -> Result<f64> {
    if !n.is_finite() {
        return Err(Code::Number);
    }
    if n == 0.0 || places >= 340.0 {
        return Ok(n);
    }
    if places <= -340.0 {
        return Ok(0.0);
    }
    let places = places.trunc() as i32;
    let abs = n.abs();

    // Zero-alloc numeric fast path for normal-range numbers and exact f64 powers of 10.
    if let Some((m, exp)) = sig15_fast(abs) {
        let drop = 14 - exp - places;
        if drop <= 0 {
            if let Some(sig) = scale_u64_pow10(m, exp - 14) {
                return Ok(sig.copysign(n));
            }
        } else if drop > 15 {
            return Ok(if mode == Rounding::Up {
                10f64.powi(-places).copysign(n)
            } else {
                0.0
            });
        } else if let Ok(d) = usize::try_from(drop)
            && d < POW10_U64.len()
        {
            let div = POW10_U64[d];
            let q = m / div;
            let r = m % div;
            let carry = match mode {
                Rounding::Half => r >= div / 2,
                Rounding::Up => r > 0,
                Rounding::Down => false,
            };
            let rounded = q + u64::from(carry);
            if let Some(res) = scale_u64_pow10(rounded, -places)
                && res.is_finite()
            {
                return Ok(res.copysign(n));
            }
        }
    }

    // Fallback for extreme exponents (|exp| outside [-8, 22) or |places| > 22).
    let scientific = format!("{abs:.14e}");
    let (mantissa, exponent) = scientific.split_once('e').expect("scientific notation");
    let exponent: i32 = exponent.parse().expect("scientific exponent");
    let digits = mantissa.replace('.', "");
    let digits = digits.trim_end_matches('0');
    let kept = exponent + places + 1;
    let kept = match usize::try_from(kept) {
        Ok(kept) if kept >= digits.len() => return Ok(significant(n)),
        Ok(kept) => kept,
        Err(_) => {
            // Every digit is dropped: only rounding away from zero leaves anything.
            return Ok(if mode == Rounding::Up {
                10f64.powi(-places).copysign(n)
            } else {
                0.0
            });
        }
    };
    let units: u64 = if kept == 0 {
        0
    } else {
        digits[..kept].parse().expect("significand digits")
    };
    let rest = &digits[kept..];
    let carry = match mode {
        Rounding::Half => rest.as_bytes()[0] >= b'5',
        Rounding::Up => rest.bytes().any(|b| b != b'0'),
        Rounding::Down => false,
    };
    let rounded = units + u64::from(carry);
    let result: f64 = format!("{rounded}e{}", -places)
        .parse()
        .map_err(|_| Code::Number)?;
    if !result.is_finite() {
        return Err(Code::Number);
    }
    Ok(result.copysign(n))
}

/// A number at the 15 significant digits Sheets keeps.
pub(super) fn significant(n: f64) -> f64 {
    if n == 0.0 || !n.is_finite() {
        return n;
    }
    if let Some((m, exp)) = sig15_fast(n.abs())
        && let Some(res) = scale_u64_pow10(m, exp - 14)
    {
        return res.copysign(n);
    }
    format!("{n:.14e}").parse().unwrap_or(n)
}

fn rounding(c: &Call, mode: Rounding) -> Result<Operand> {
    num(round_decimal(c.num(0)?, c.num_or(1, 0.0)?, mode)?)
}

pub(super) fn round(c: &mut Call) -> Result<Operand> {
    rounding(c, Rounding::Half)
}

pub(super) fn roundup(c: &mut Call) -> Result<Operand> {
    rounding(c, Rounding::Up)
}

pub(super) fn rounddown(c: &mut Call) -> Result<Operand> {
    rounding(c, Rounding::Down)
}

pub(super) fn trunc(c: &mut Call) -> Result<Operand> {
    rounding(c, Rounding::Down)
}

pub(super) fn int(c: &mut Call) -> Result<Operand> {
    num(c.num(0)?.floor())
}

pub(super) fn modulo(c: &mut Call) -> Result<Operand> {
    let (a, b) = (c.num(0)?, c.num(1)?);
    if b == 0.0 {
        return Err(Code::DivideByZero);
    }
    num(modulo_of(a, b))
}

pub(super) fn modulo_of(a: f64, b: f64) -> f64 {
    let r = a - b * significant(a / b).floor();
    // A remainder that is the divisor up to rounding error is none.
    if (r - b).abs() < b.abs() * 1e-15 {
        0.0
    } else {
        r
    }
}

pub(super) fn power(c: &mut Call) -> Result<Operand> {
    let (a, b) = (c.num(0)?, c.num(1)?);
    if a == 0.0 && b == 0.0 {
        return Err(Code::Number);
    }
    if a == 0.0 && b < 0.0 {
        return Err(Code::DivideByZero);
    }
    num(a.powf(b))
}

pub(super) fn sqrt(c: &mut Call) -> Result<Operand> {
    let n = c.num(0)?;
    if n < 0.0 {
        return Err(Code::Number);
    }
    num(n.sqrt())
}

pub(super) fn abs(c: &mut Call) -> Result<Operand> {
    num(c.num(0)?.abs())
}

pub(super) fn sign(c: &mut Call) -> Result<Operand> {
    let n = c.num(0)?;
    num(if n > 0.0 {
        1.0
    } else if n < 0.0 {
        -1.0
    } else {
        0.0
    })
}

pub(super) fn ceiling(c: &mut Call) -> Result<Operand> {
    let (value, factor) = (c.num(0)?, c.num_or(1, 1.0)?);
    if factor == 0.0 {
        return num(0.0);
    }
    if value > 0.0 && factor < 0.0 {
        return Err(Code::Number);
    }
    num(significant(significant(value / factor).ceil() * factor))
}

pub(super) fn floor(c: &mut Call) -> Result<Operand> {
    let (value, factor) = (c.num(0)?, c.num_or(1, 1.0)?);
    if factor == 0.0 {
        return if value == 0.0 {
            num(0.0)
        } else {
            Err(Code::DivideByZero)
        };
    }
    if value > 0.0 && factor < 0.0 {
        return Err(Code::Number);
    }
    num(significant(significant(value / factor).floor() * factor))
}

pub(super) fn mround(c: &mut Call) -> Result<Operand> {
    let (value, factor) = (c.num(0)?, c.num(1)?);
    if factor == 0.0 || value == 0.0 {
        return num(0.0);
    }
    if (value > 0.0) != (factor > 0.0) {
        return Err(Code::Number);
    }
    num(significant(significant(value / factor).round() * factor))
}

pub(super) fn exp(c: &mut Call) -> Result<Operand> {
    num(c.num(0)?.exp())
}

pub(super) fn ln(c: &mut Call) -> Result<Operand> {
    let n = c.num(0)?;
    if n <= 0.0 {
        return Err(Code::Number);
    }
    num(n.ln())
}

pub(super) fn log(c: &mut Call) -> Result<Operand> {
    let (n, base) = (c.num(0)?, c.num_or(1, 10.0)?);
    if n <= 0.0 || base <= 0.0 {
        return Err(Code::Number);
    }
    if base.total_cmp(&1.0).is_eq() {
        return Err(Code::DivideByZero);
    }
    num(if base.total_cmp(&10.0).is_eq() {
        n.log10()
    } else {
        n.ln() / base.ln()
    })
}

pub(super) fn log10(c: &mut Call) -> Result<Operand> {
    let n = c.num(0)?;
    if n <= 0.0 {
        return Err(Code::Number);
    }
    num(n.log10())
}

pub(super) fn pi(_: &mut Call) -> Result<Operand> {
    num(PI)
}

pub(super) fn rand(c: &mut Call) -> Result<Operand> {
    num(c.random.next())
}

pub(super) fn randbetween(c: &mut Call) -> Result<Operand> {
    let (low, high) = (c.num(0)?.ceil(), c.num(1)?.floor());
    if low > high {
        return Err(Code::Number);
    }
    num(low + (c.random.next() * (high - low + 1.0)).floor())
}

pub(super) fn quotient(c: &mut Call) -> Result<Operand> {
    let (a, b) = (c.num(0)?, c.num(1)?);
    if b == 0.0 {
        return Err(Code::DivideByZero);
    }
    num((a / b).trunc())
}

fn integers(c: &Call) -> Result<Vec<f64>> {
    let values = numbers(c, 0, Take::Numbers)?;
    if values.iter().any(|n| *n < 0.0) {
        return Err(Code::Number);
    }
    Ok(values.into_iter().map(f64::trunc).collect())
}

fn gcd_of(mut a: f64, mut b: f64) -> f64 {
    while b != 0.0 {
        (a, b) = (b, a % b);
    }
    a
}

pub(super) fn gcd(c: &mut Call) -> Result<Operand> {
    num(integers(c)?.into_iter().fold(0.0, gcd_of))
}

pub(super) fn lcm(c: &mut Call) -> Result<Operand> {
    let values = integers(c)?;
    if values.contains(&0.0) {
        return num(0.0);
    }
    num(values.into_iter().fold(1.0, |a, b| a / gcd_of(a, b) * b))
}

pub(super) fn fact(c: &mut Call) -> Result<Operand> {
    let n = c.num(0)?.trunc();
    if n < 0.0 {
        return Err(Code::Number);
    }
    let mut result = 1.0;
    let mut i = 2.0;
    while i <= n {
        result *= i;
        if !result.is_finite() {
            return Err(Code::Number);
        }
        i += 1.0;
    }
    num(result)
}

fn unary(c: &Call, f: fn(f64) -> f64) -> Result<Operand> {
    val(finite(f(c.num(0)?)))
}

pub(super) fn sin(c: &mut Call) -> Result<Operand> {
    unary(c, f64::sin)
}

pub(super) fn cos(c: &mut Call) -> Result<Operand> {
    unary(c, f64::cos)
}

pub(super) fn tan(c: &mut Call) -> Result<Operand> {
    unary(c, f64::tan)
}

pub(super) fn asin(c: &mut Call) -> Result<Operand> {
    unary(c, f64::asin)
}

pub(super) fn acos(c: &mut Call) -> Result<Operand> {
    unary(c, f64::acos)
}

pub(super) fn atan(c: &mut Call) -> Result<Operand> {
    unary(c, f64::atan)
}

pub(super) fn atan2(c: &mut Call) -> Result<Operand> {
    let (x, y) = (c.num(0)?, c.num(1)?);
    if x == 0.0 && y == 0.0 {
        return Err(Code::DivideByZero);
    }
    num(y.atan2(x))
}

pub(super) fn degrees(c: &mut Call) -> Result<Operand> {
    unary(c, f64::to_degrees)
}

pub(super) fn radians(c: &mut Call) -> Result<Operand> {
    unary(c, f64::to_radians)
}

fn parity(c: &Call, odd: bool) -> Result<Operand> {
    let n = c.num(0)?;
    let mut m = n.abs().ceil();
    if (m % 2.0 != 0.0) != odd {
        m += 1.0;
    }
    num(m.copysign(if n == 0.0 { 1.0 } else { n }))
}

pub(super) fn even(c: &mut Call) -> Result<Operand> {
    parity(c, false)
}

pub(super) fn odd(c: &mut Call) -> Result<Operand> {
    parity(c, true)
}
pub(super) fn sinh(c: &mut Call) -> Result<Operand> {
    unary(c, f64::sinh)
}
pub(super) fn cosh(c: &mut Call) -> Result<Operand> {
    unary(c, f64::cosh)
}
pub(super) fn tanh(c: &mut Call) -> Result<Operand> {
    unary(c, f64::tanh)
}
pub(super) fn asinh(c: &mut Call) -> Result<Operand> {
    unary(c, f64::asinh)
}
pub(super) fn acosh(c: &mut Call) -> Result<Operand> {
    unary(c, f64::acosh)
}
pub(super) fn atanh(c: &mut Call) -> Result<Operand> {
    unary(c, f64::atanh)
}
pub(super) fn sec(c: &mut Call) -> Result<Operand> {
    let x = c.num(0)?;
    if x.abs() >= 134_217_728.0 {
        return Err(Code::Number);
    }
    reciprocal(x.cos())
}
pub(super) fn csc(c: &mut Call) -> Result<Operand> {
    let x = c.num(0)?;
    if x.abs() >= 134_217_728.0 {
        return Err(Code::Number);
    }
    reciprocal(x.sin())
}
pub(super) fn cot(c: &mut Call) -> Result<Operand> {
    let x = c.num(0)?;
    if x.abs() >= 134_217_728.0 {
        return Err(Code::Number);
    }
    reciprocal(x.tan())
}
pub(super) fn sech(c: &mut Call) -> Result<Operand> {
    let x = c.num(0)?;
    reciprocal(x.cosh())
}
pub(super) fn csch(c: &mut Call) -> Result<Operand> {
    let x = c.num(0)?;
    reciprocal(x.sinh())
}
pub(super) fn coth(c: &mut Call) -> Result<Operand> {
    let x = c.num(0)?;
    reciprocal(x.tanh())
}
fn reciprocal(value: f64) -> Result<Operand> {
    if value == 0.0 {
        Err(Code::DivideByZero)
    } else {
        num(value.recip())
    }
}
pub(super) fn acot(c: &mut Call) -> Result<Operand> {
    num(1.0_f64.atan2(c.num(0)?))
}
pub(super) fn acoth(c: &mut Call) -> Result<Operand> {
    num(c.num(0)?.recip().atanh())
}
pub(super) fn sqrtpi(c: &mut Call) -> Result<Operand> {
    num((c.num(0)? * PI).sqrt())
}
pub(super) fn sumsq(c: &mut Call) -> Result<Operand> {
    num(numbers(c, 0, Take::Numbers)?.iter().map(|v| v * v).sum())
}

fn paired_sum(call: &Call, combine: impl Fn(f64, f64) -> f64) -> Result<Operand> {
    let left = call.grid(0).to_array(call.book)?;
    let right = call.grid(1).to_array(call.book)?;
    if left.values.len() != right.values.len() {
        return Err(Code::NotAvailable);
    }
    let mut total = 0.0;
    for (x, y) in left.values.iter().zip(&right.values) {
        match (x, y) {
            (Value::Error(e), _) | (_, Value::Error(e)) => return Err(*e),
            (Value::Number(x), Value::Number(y)) => total += combine(*x, *y),
            _ => {}
        }
    }
    num(total)
}
pub(super) fn sumx2my2(c: &mut Call) -> Result<Operand> {
    paired_sum(c, |x, y| x * x - y * y)
}
pub(super) fn sumx2py2(c: &mut Call) -> Result<Operand> {
    paired_sum(c, |x, y| x * x + y * y)
}
pub(super) fn sumxmy2(c: &mut Call) -> Result<Operand> {
    paired_sum(c, |x, y| (x - y).powi(2))
}
pub(super) fn factdouble(c: &mut Call) -> Result<Operand> {
    let mut n = c.num(0)?.trunc();
    if !(-1.0..=300.0).contains(&n) {
        return Err(Code::Number);
    }
    let mut product = 1.0;
    while n > 1.0 {
        product *= n;
        n -= 2.0;
    }
    num(product)
}
pub(super) fn combinations(n: f64, k: f64) -> Result<f64> {
    if n < 0.0 || k < 0.0 || k > n {
        return Err(Code::Number);
    }
    let k = k.min(n - k);
    let mut value = 1.0;
    let mut i = 1.0;
    while i <= k {
        value *= (n - k + i) / i;
        if !value.is_finite() {
            return Err(Code::Number);
        }
        i += 1.0;
    }
    Ok(value.round())
}
pub(super) fn combin(c: &mut Call) -> Result<Operand> {
    num(combinations(c.num(0)?.trunc(), c.num(1)?.trunc())?)
}
pub(super) fn combina(c: &mut Call) -> Result<Operand> {
    let n = c.num(0)?.trunc();
    let k = c.num(1)?.trunc();
    if n == 0.0 && k == 0.0 {
        return num(1.0);
    }
    num(combinations(n + k - 1.0, k)?)
}
pub(super) fn multinomial(c: &mut Call) -> Result<Operand> {
    let mut total = 0.0;
    let mut product = 1.0;
    for n in integers(c)? {
        total += n;
        product *= combinations(total, n)?;
    }
    num(product)
}
pub(super) fn seriessum(c: &mut Call) -> Result<Operand> {
    let (x, n, m) = (c.num(0)?, c.num(1)?, c.num(2)?);
    let mut sum = 0.0;
    let mut exp = n;
    for v in &c.grid(3).to_array(c.book)?.values {
        if let Value::Error(e) = v {
            return Err(*e);
        }
        let Value::Number(coeff) = v else {
            return Err(Code::Value);
        };
        sum += coeff * x.powf(exp);
        exp += m;
    }
    num(sum)
}
fn round_multiple(c: &Call, up: bool) -> Result<Operand> {
    let x = c.num(0)?;
    let d = c.num_or(1, 1.0)?.abs();
    if d == 0.0 {
        return num(0.0);
    }
    let round_up = up ^ (x < 0.0 && c.num_or(2, 0.0)? != 0.0);
    let units = significant(x / d);
    num(significant(
        (if round_up {
            units.ceil()
        } else {
            units.floor()
        }) * d,
    ))
}
pub(super) fn ceiling_math(c: &mut Call) -> Result<Operand> {
    round_multiple(c, true)
}
pub(super) fn floor_math(c: &mut Call) -> Result<Operand> {
    round_multiple(c, false)
}
fn radix(c: &Call) -> Result<u32> {
    let radix = c.num(1)?.trunc();
    if !(2.0..=36.0).contains(&radix) {
        return Err(Code::Number);
    }
    Ok(u32::try_from(radix as i64).expect("validated radix"))
}
pub(super) fn base(c: &mut Call) -> Result<Operand> {
    let base = radix(c)?;
    let n = c.num(0)?.trunc();
    let min = c.num_or(2, 0.0)?.trunc();
    if !(0.0..2.0_f64.powi(53)).contains(&n) || !(0.0..=255.0).contains(&min) {
        return Err(Code::Number);
    }
    let mut digits = Vec::new();
    let mut n = n as i64;
    let base = i64::from(base);
    loop {
        let digit = u32::try_from(n % base).expect("positive remainder");
        digits.push(
            char::from_digit(digit, u32::try_from(base).expect("radix"))
                .unwrap()
                .to_ascii_uppercase(),
        );
        n /= base;
        if n == 0 {
            break;
        }
    }
    digits.resize(digits.len().max(super::whole(min).unwrap_or(0)), '0');
    let s: String = digits.into_iter().rev().collect();
    Ok(Operand::Value(Value::Text(s.into())))
}
pub(super) fn decimal(c: &mut Call) -> Result<Operand> {
    let text = c.text(0)?;
    let radix = radix(c)?;
    let text = text.trim_start();
    if text.is_empty() || text.len() > 255 {
        return Err(Code::Number);
    }
    let mut n = 0.0;
    for d in text.chars() {
        n = n * f64::from(radix) + f64::from(d.to_digit(radix).ok_or(Code::Number)?);
    }
    num(n)
}
const ROMAN_DIGITS: [(i32, char); 7] = [
    (1, 'I'),
    (5, 'V'),
    (10, 'X'),
    (50, 'L'),
    (100, 'C'),
    (500, 'D'),
    (1000, 'M'),
];
pub(super) fn roman(c: &mut Call) -> Result<Operand> {
    let n = c.num(0)?.trunc();
    let form = match c.args.get(1) {
        None => 0.0,
        _ => match c.value(1) {
            Value::Bool(b) => {
                if b {
                    0.0
                } else {
                    4.0
                }
            }
            _ => c.num(1)?.trunc(),
        },
    };
    if !(0.0..=3999.0).contains(&n) || !(0.0..=4.0).contains(&form) {
        return Err(Code::Value);
    }
    let mut n = n as i32;
    let mut out = String::new();
    let form = super::whole(form).expect("validated form");
    for (i, &(v, s)) in ROMAN_DIGITS.iter().enumerate().rev() {
        while n >= v {
            out.push(s);
            n -= v;
        }
        if i == 0 {
            continue;
        }
        let classic = (i - 1) & !1;
        for &(sub, letter) in &ROMAN_DIGITS[classic.saturating_sub(form)..=classic] {
            if n >= v - sub {
                out.push(letter);
                out.push(s);
                n -= v - sub;
                break;
            }
        }
    }
    Ok(Operand::Value(Value::Text(out.into())))
}
pub(super) fn arabic(c: &mut Call) -> Result<Operand> {
    let text = c.text(0)?;
    let text = text.trim();
    let (sign, digits) = text.strip_prefix('-').map_or((1, text), |s| (-1, s));
    let (mut max, mut total) = (0, 0);
    for ch in digits.chars().rev() {
        let &(v, _) = ROMAN_DIGITS
            .iter()
            .find(|(_, s)| *s == ch.to_ascii_uppercase())
            .ok_or(Code::Value)?;
        total += if v < max { -v } else { v };
        max = max.max(v);
    }
    num(f64::from(sign * total))
}

pub(super) fn percentof(c: &mut Call) -> Result<Operand> {
    let total = super::stats::total(&super::stats::data(c, 1)?);
    if total == 0.0 {
        return Err(Code::DivideByZero);
    }
    num(super::stats::total(&super::stats::data(c, 0)?) / total)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ref_round_decimal(n: f64, places: f64, mode: Rounding) -> f64 {
        if n == 0.0 || places >= 340.0 {
            return n;
        }
        if places <= -340.0 {
            return 0.0;
        }
        let places = places.trunc() as i32;
        let scientific = format!("{:.14e}", n.abs());
        let (mantissa, exponent) = scientific.split_once('e').unwrap();
        let exponent: i32 = exponent.parse().unwrap();
        let digits = mantissa.replace('.', "");
        let digits = digits.trim_end_matches('0');
        let kept = exponent + places + 1;
        let kept = match usize::try_from(kept) {
            Ok(kept) if kept >= digits.len() => return format!("{n:.14e}").parse().unwrap_or(n),
            Ok(kept) => kept,
            Err(_) => {
                return if mode == Rounding::Up {
                    10f64.powi(-places).copysign(n)
                } else {
                    0.0
                };
            }
        };
        let units: u64 = if kept == 0 {
            0
        } else {
            digits[..kept].parse().unwrap()
        };
        let rest = &digits[kept..];
        let carry = match mode {
            Rounding::Half => rest.as_bytes()[0] >= b'5',
            Rounding::Up => rest.bytes().any(|b| b != b'0'),
            Rounding::Down => false,
        };
        let rounded = units + u64::from(carry);
        format!("{rounded}e{}", -places)
            .parse::<f64>()
            .unwrap()
            .copysign(n)
    }

    #[test]
    fn fast_round_decimal_and_significant_match_reference() {
        let numbers = [
            0.0,
            1.0,
            -1.0,
            1.005,
            -1.005,
            0.1 + 0.2,
            0.1 + 0.2 + 0.3,
            2.675,
            35.855,
            9.999_999_999_999_99,
            123_456.789_123_456,
            -987_654_321.123_456,
            1e-7,
            1.234_567_89e-6,
            9.999_999_999_999_99e15,
            1e20,
            1e-20,
            1e100,
        ];
        for n in numbers {
            let expected_sig: f64 = if n == 0.0 {
                n
            } else {
                format!("{n:.14e}").parse().unwrap_or(n)
            };
            assert_eq!(
                significant(n).to_bits(),
                expected_sig.to_bits(),
                "significant({n})"
            );
            for places in [-10, -3, -1, 0, 1, 2, 3, 5, 10, 15] {
                for mode in [Rounding::Half, Rounding::Up, Rounding::Down] {
                    let got = round_decimal(n, f64::from(places), mode).unwrap();
                    let want = ref_round_decimal(n, f64::from(places), mode);
                    assert_eq!(
                        got.to_bits(),
                        want.to_bits(),
                        "round_decimal({n}, {places}, {mode:?}): got {got}, want {want}"
                    );
                }
            }
        }
    }
}
