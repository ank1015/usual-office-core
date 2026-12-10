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

struct Annuity {
    rate: f64,
    principal: f64,
    payment: f64,
    due: bool,
}
impl Annuity {
    fn new(rate: f64, n: f64, pv: f64, fv: f64, kind: f64) -> Result<Self> {
        if n <= 0.0 || rate <= -1.0 || !matches!(kind, 0.0 | 1.0) {
            return Err(Code::Number);
        }
        let growth = (n * rate.ln_1p()).exp_m1();
        let payment = if rate == 0.0 {
            -(pv + fv) / n
        } else {
            -(pv * (growth + 1.0) + fv) * rate / (growth * (1.0 + kind * rate))
        };
        Ok(Self {
            rate,
            principal: pv,
            payment,
            due: kind != 0.0,
        })
    }
    fn balance(&self, k: f64) -> f64 {
        if k == 0.0 {
            return self.principal;
        }
        if self.rate == 0.0 {
            return self.principal + k * self.payment;
        }
        let growth = (k * self.rate.ln_1p()).exp_m1();
        self.principal * (1.0 + growth) / (if self.due { 1.0 + self.rate } else { 1.0 })
            + self.payment * growth / self.rate
    }
    fn interest(&self, k: f64) -> f64 {
        if matches!(k, 1.0) && self.due {
            0.0
        } else {
            -self.rate * self.balance(k - 1.0)
        }
    }
}
fn installment(c: &Call, interest: bool) -> Result<Operand> {
    let per = c.num(1)?;
    let n = c.num(2)?;
    if per < 1.0 || per > n {
        return Err(Code::Number);
    }
    let loan = Annuity::new(
        c.num(0)?,
        n,
        c.num(3)?,
        c.num_or(4, 0.0)?,
        c.num_or(5, 0.0)?,
    )?;
    num(if interest {
        loan.interest(per)
    } else {
        loan.payment - loan.interest(per)
    })
}
pub(super) fn ipmt(c: &mut Call) -> Result<Operand> {
    installment(c, true)
}
pub(super) fn ppmt(c: &mut Call) -> Result<Operand> {
    installment(c, false)
}
fn cumulative(c: &Call, interest: bool) -> Result<Operand> {
    let start = c.num(3)?.trunc();
    let end = c.num(4)?.trunc();
    let n = c.num(1)?;
    let rate = c.num(0)?;
    let pv = c.num(2)?;
    if start < 1.0 || end < start || end > n || rate <= 0.0 || pv <= 0.0 {
        return Err(Code::Number);
    }
    let loan = Annuity::new(rate, n, pv, 0.0, c.num(5)?)?;
    let principal = loan.balance(end) - loan.balance(start - 1.0);
    num(if interest {
        (end - start + 1.0) * loan.payment - principal
    } else {
        principal
    })
}
pub(super) fn cumipmt(c: &mut Call) -> Result<Operand> {
    cumulative(c, true)
}
pub(super) fn cumprinc(c: &mut Call) -> Result<Operand> {
    cumulative(c, false)
}
pub(super) fn sln(c: &mut Call) -> Result<Operand> {
    let life = c.num(2)?;
    if life == 0.0 {
        return Err(Code::DivideByZero);
    }
    num((c.num(0)? - c.num(1)?) / life)
}
pub(super) fn syd(c: &mut Call) -> Result<Operand> {
    let life = c.num(2)?;
    let per = c.num(3)?;
    if per <= 0.0 || per > life {
        return Err(Code::Number);
    }
    num(2.0 * (c.num(0)? - c.num(1)?) * (life - per + 1.0) / (life * (life + 1.0)))
}
pub(super) fn db(c: &mut Call) -> Result<Operand> {
    let (cost, salvage, life, period, months) = (
        c.num(0)?,
        c.num(1)?,
        c.num(2)?,
        c.num(3)?.trunc(),
        c.num_or(4, 12.0)?.trunc(),
    );
    if cost < 0.0
        || salvage < 0.0
        || life <= 0.0
        || !(1.0..=12.0).contains(&months)
        || period < 1.0
        || period > life + f64::from(months < 12.0)
    {
        return Err(Code::Number);
    }
    if cost == 0.0 {
        return num(0.0);
    }
    let rate = ((1.0 - (salvage / cost).powf(1.0 / life)) * 1000.0).round() / 1000.0;
    let first = cost * rate * months / 12.0;
    num(if matches!(period, 1.0) {
        first
    } else {
        (cost - first)
            * (1.0 - rate).powf(period - 2.0)
            * rate
            * if period > life {
                (12.0 - months) / 12.0
            } else {
                1.0
            }
    })
}
fn declining(c: &Call, variable: bool) -> Result<Operand> {
    let (cost, salvage, life) = (c.num(0)?, c.num(1)?, c.num(2)?);
    let (start, end, factor, switch) = if variable {
        (
            c.num(3)?,
            c.num(4)?,
            c.num_or(5, 2.0)?,
            !c.truth_or(6, false)?,
        )
    } else {
        (c.num(3)? - 1.0, c.num(3)?, c.num_or(4, 2.0)?, false)
    };
    if cost < 0.0
        || salvage < 0.0
        || life <= 0.0
        || start < 0.0
        || end < start
        || end > life
        || factor <= 0.0
    {
        return Err(Code::Number);
    }
    if salvage >= cost {
        return num(0.0);
    }
    let rate = (factor / life).min(1.0);
    let book = |period: f64| (cost * (1.0 - rate).powf(period)).max(salvage);
    if !variable {
        return num(book(start) - book(end));
    }
    // At the first period where straight-line exceeds declining balance,
    // its charge stays constant for the remaining life.
    let mut lo = 0.0;
    let mut hi = life.ceil();
    if switch {
        while lo < hi {
            let mid = f64::midpoint(lo, hi).floor();
            if mid >= hi || mid + 1.0 <= mid {
                break;
            }
            if book(mid) * rate < (book(mid) - salvage) / (life - mid) {
                hi = mid;
            } else {
                lo = mid + 1.0;
            }
        }
    }
    let switch_at = if switch { lo } else { life.ceil() };
    let balance = |period: f64| {
        if period > switch_at && switch_at < life {
            book(switch_at)
                - (period - switch_at) * (book(switch_at) - salvage) / (life - switch_at)
        } else {
            let k = period.floor();
            book(k) + (period - k) * (book(k + 1.0) - book(k))
        }
    };
    num(balance(start) - balance(end))
}
pub(super) fn ddb(c: &mut Call) -> Result<Operand> {
    declining(c, false)
}
pub(super) fn vdb(c: &mut Call) -> Result<Operand> {
    declining(c, true)
}
fn annual(c: &Call, effective: bool) -> Result<Operand> {
    let r = c.num(0)?;
    let n = c.num(1)?.trunc();
    if r <= 0.0 || n < 1.0 {
        return Err(Code::Number);
    }
    num(if effective {
        (n * (r / n).ln_1p()).exp_m1()
    } else {
        n * (r.ln_1p() / n).exp_m1()
    })
}
pub(super) fn effect(c: &mut Call) -> Result<Operand> {
    annual(c, true)
}
pub(super) fn nominal(c: &mut Call) -> Result<Operand> {
    annual(c, false)
}
fn schedule(c: &Call, i: usize) -> Result<Vec<(f64, f64)>> {
    let values = c.grid(i).to_array(c.book)?;
    let dates = c.grid(i + 1).to_array(c.book)?;
    if values.values.len() != dates.values.len() {
        return Err(Code::Number);
    }
    let first = super::number(&dates.values[0], c.book.this_year)?.floor();
    values
        .values
        .iter()
        .zip(&dates.values)
        .map(|(v, d)| {
            let date = super::number(d, c.book.this_year)?.floor();
            if date < first || !(0.0..=2_958_465.0).contains(&date) {
                return Err(Code::Number);
            }
            Ok((super::number(v, c.book.this_year)?, (date - first) / 365.0))
        })
        .collect()
}
fn discounted(flows: &[(f64, f64)], rate: f64) -> f64 {
    flows
        .iter()
        .map(|&(v, t)| v * (-t * rate.ln_1p()).exp())
        .sum()
}
pub(super) fn xnpv(c: &mut Call) -> Result<Operand> {
    let rate = c.num(0)?;
    if rate <= -1.0 {
        return Err(Code::Number);
    }
    num(discounted(&schedule(c, 1)?, rate))
}
pub(super) fn xirr(c: &mut Call) -> Result<Operand> {
    let flows = schedule(c, 0)?;
    if !flows.iter().any(|p| p.0 > 0.0) || !flows.iter().any(|p| p.0 < 0.0) {
        return Err(Code::Number);
    }
    let f = |rate| discounted(&flows, rate);
    solve(c.num_or(2, 0.1)?, f)
        .filter(|&r| r > -1.0)
        .or_else(|| bisect(-0.9999, 1e6, f))
        .map_or(Err(Code::Number), num)
}
pub(super) fn mirr(c: &mut Call) -> Result<Operand> {
    let a = data(c, 0)?;
    let finance = c.num(1)?;
    let reinvest = c.num(2)?;
    let (mut pv, mut fv) = (0.0, 0.0);
    for (i, &v) in a.iter().enumerate() {
        if v < 0.0 {
            pv += v / (1.0 + finance).powf(super::super::eval::count(i));
        }
        fv = fv * (1.0 + reinvest) + v.max(0.0);
    }
    if a.len() < 2 || pv == 0.0 || fv == 0.0 {
        return Err(Code::DivideByZero);
    }
    num((-fv / pv).powf(1.0 / super::super::eval::count(a.len() - 1)) - 1.0)
}
pub(super) fn fvschedule(c: &mut Call) -> Result<Operand> {
    let mut pv = c.num(0)?;
    for v in &c.grid(1).to_array(c.book)?.values {
        match v {
            crate::Value::Empty => {}
            crate::Value::Number(r) => pv *= 1.0 + r,
            crate::Value::Error(e) => return Err(*e),
            _ => return Err(Code::Value),
        }
    }
    num(pv)
}
pub(super) fn rri(c: &mut Call) -> Result<Operand> {
    let n = c.num(0)?;
    let pv = c.num(1)?;
    let fv = c.num(2)?;
    if n <= 0.0 || pv == 0.0 {
        return Err(Code::Number);
    }
    num((fv / pv).powf(1.0 / n) - 1.0)
}
pub(super) fn pduration(c: &mut Call) -> Result<Operand> {
    let r = c.num(0)?;
    let pv = c.num(1)?;
    let fv = c.num(2)?;
    if r <= 0.0 || pv <= 0.0 || fv <= 0.0 {
        return Err(Code::Number);
    }
    num((fv / pv).ln() / r.ln_1p())
}
fn dollar_fraction(c: &Call, decimal: bool) -> Result<Operand> {
    let price = c.num(0)?;
    let fraction = c.num(1)?.trunc();
    if fraction < 0.0 {
        return Err(Code::Number);
    }
    if fraction < 1.0 {
        return Err(Code::DivideByZero);
    }
    let scale = 10.0_f64.powf(fraction.log10().ceil());
    let frac = price.fract();
    num(price.trunc()
        + frac
            * if decimal {
                scale / fraction
            } else {
                fraction / scale
            })
}
pub(super) fn dollarde(c: &mut Call) -> Result<Operand> {
    dollar_fraction(c, true)
}
pub(super) fn dollarfr(c: &mut Call) -> Result<Operand> {
    dollar_fraction(c, false)
}
