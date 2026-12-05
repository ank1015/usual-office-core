//! Financial functions. Money paid out is negative, money received positive; `type` 1 means
//! payments at the beginning of each period, 0 (the default) at the end.

use crate::FormulaError as Code;

use super::super::eval::{Operand, Result};
use super::stats::{Take, data, numbers};
use super::{Call, num};

/// Whether payments are at the beginning of periods.
fn timing(c: &Call, i: usize) -> Result<f64> {
    Ok(if c.num_or(i, 0.0)? == 0.0 { 0.0 } else { 1.0 })
}

pub(super) fn pmt(c: &mut Call) -> Result<Operand> {
    let (rate, n, pv) = (c.num(0)?, c.num(1)?, c.num(2)?);
    let fv = c.num_or(3, 0.0)?;
    let kind = timing(c, 4)?;
    if n == 0.0 {
        return Err(Code::Number);
    }
    if rate == 0.0 {
        return num(-(pv + fv) / n);
    }
    let growth = (1.0 + rate).powf(n);
    num(-(rate * (pv * growth + fv)) / ((1.0 + rate * kind) * (growth - 1.0)))
}

pub(super) fn fv(c: &mut Call) -> Result<Operand> {
    let (rate, n, payment) = (c.num(0)?, c.num(1)?, c.num(2)?);
    let pv = c.num_or(3, 0.0)?;
    let kind = timing(c, 4)?;
    if rate == 0.0 {
        return num(-(pv + payment * n));
    }
    let growth = (1.0 + rate).powf(n);
    num(-(pv * growth + payment * (1.0 + rate * kind) * (growth - 1.0) / rate))
}

pub(super) fn pv(c: &mut Call) -> Result<Operand> {
    let (rate, n, payment) = (c.num(0)?, c.num(1)?, c.num(2)?);
    let fv = c.num_or(3, 0.0)?;
    let kind = timing(c, 4)?;
    if rate == 0.0 {
        return num(-(fv + payment * n));
    }
    let growth = (1.0 + rate).powf(n);
    num(-(fv + payment * (1.0 + rate * kind) * (growth - 1.0) / rate) / growth)
}

pub(super) fn npv(c: &mut Call) -> Result<Operand> {
    let rate = c.num(0)?;
    if rate + 1.0 == 0.0 {
        return Err(Code::DivideByZero);
    }
    let mut factor = 1.0;
    let mut total = 0.0;
    for value in numbers(c, 1, Take::Numbers)? {
        factor *= 1.0 + rate;
        total += value / factor;
    }
    num(total)
}

/// A root of `f` near `guess`, by Newton's method with a numerical derivative.
fn solve(guess: f64, f: impl Fn(f64) -> f64) -> Option<f64> {
    let mut x = guess;
    for _ in 0..100 {
        let y = f(x);
        if !y.is_finite() {
            return None;
        }
        if y.abs() < 1e-10 {
            return Some(x);
        }
        let h = 1e-7 * x.abs().max(1e-7);
        let slope = (f(x + h) - f(x - h)) / (2.0 * h);
        if slope == 0.0 || !slope.is_finite() {
            return None;
        }
        let next = x - y / slope;
        if (next - x).abs() < 1e-12 {
            return Some(next);
        }
        x = next;
    }
    (f(x).abs() < 1e-7).then_some(x)
}

pub(super) fn irr(c: &mut Call) -> Result<Operand> {
    let values = data(c, 0)?;
    let guess = c.num_or(1, 0.1)?;
    if !values.iter().any(|v| *v > 0.0) || !values.iter().any(|v| *v < 0.0) {
        return Err(Code::Number);
    }
    let npv = |rate: f64| {
        let mut factor = 1.0;
        let mut total = 0.0;
        for value in &values {
            total += value / factor;
            factor *= 1.0 + rate;
        }
        total
    };
    let root = solve(guess, npv)
        .filter(|r| *r > -1.0)
        .or_else(|| bisect(-0.999_999, 1e6, npv));
    root.map_or(Err(Code::Number), num)
}

/// A root of `f` between `low` and `high` where it changes sign, by bisection.
fn bisect(mut low: f64, mut high: f64, f: impl Fn(f64) -> f64) -> Option<f64> {
    let mut f_low = f(low);
    if f_low.signum() == f(high).signum() {
        return None;
    }
    for _ in 0..300 {
        let mid = f64::midpoint(low, high);
        let f_mid = f(mid);
        if f_mid.abs() < 1e-10 {
            return Some(mid);
        }
        if f_mid.signum() == f_low.signum() {
            low = mid;
            f_low = f_mid;
        } else {
            high = mid;
        }
    }
    Some(f64::midpoint(low, high))
}

pub(super) fn rate(c: &mut Call) -> Result<Operand> {
    let (n, payment, pv) = (c.num(0)?, c.num(1)?, c.num(2)?);
    let fv = c.num_or(3, 0.0)?;
    let kind = timing(c, 4)?;
    let guess = c.num_or(5, 0.1)?;
    if n <= 0.0 {
        return Err(Code::Number);
    }
    let balance = |rate: f64| {
        if rate == 0.0 {
            pv + payment * n + fv
        } else {
            let growth = (1.0 + rate).powf(n);
            pv * growth + payment * (1.0 + rate * kind) * (growth - 1.0) / rate + fv
        }
    };
    solve(guess, balance)
        .filter(|r| *r > -1.0)
        .map_or(Err(Code::Number), num)
}

pub(super) fn nper(c: &mut Call) -> Result<Operand> {
    let (rate, payment, pv) = (c.num(0)?, c.num(1)?, c.num(2)?);
    let fv = c.num_or(3, 0.0)?;
    let kind = timing(c, 4)?;
    if rate == 0.0 {
        if payment == 0.0 {
            return Err(Code::Number);
        }
        return num(-(pv + fv) / payment);
    }
    let paid = payment * (1.0 + rate * kind);
    let ratio = (paid - fv * rate) / (paid + pv * rate);
    if ratio <= 0.0 || rate <= -1.0 {
        return Err(Code::Number);
    }
    num(ratio.ln() / (1.0 + rate).ln())
}
