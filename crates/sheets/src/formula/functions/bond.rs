//! Coupon dates are anchored to maturity, preserving its end-of-month convention.
use super::{Call, Operand, Result, date, num};
use crate::FormulaError as Code;
fn positive(x: f64) -> Result<f64> {
    if x > 0.0 { Ok(x) } else { Err(Code::Number) }
}
fn nonnegative(x: f64) -> Result<f64> {
    if x >= 0.0 { Ok(x) } else { Err(Code::Number) }
}
fn basis(c: &Call, i: usize) -> Result<i32> {
    let v = c.num_or(i, 0.0)?.trunc();
    if (0.0..=4.0).contains(&v) {
        Ok(v as i32)
    } else {
        Err(Code::Number)
    }
}
fn dates(c: &Call) -> Result<(f64, f64)> {
    let s = date::date_arg(c, 0)?.floor();
    let m = date::date_arg(c, 1)?.floor();
    if s >= m {
        Err(Code::Number)
    } else {
        Ok((s, m))
    }
}
fn days(s: f64, m: f64, b: i32) -> f64 {
    if matches!(b, 0 | 4) {
        date::days_360(s, m, b == 4)
    } else {
        m - s
    }
}
fn frequency(c: &Call, i: usize) -> Result<i32> {
    match c.num(i)?.trunc() as i32 {
        f @ (1 | 2 | 4) => Ok(f),
        _ => Err(Code::Number),
    }
}
fn span(a: f64, b: f64, basis: i32) -> Result<f64> {
    date::year_fraction(a, b, f64::from(basis))
}
struct Coupon {
    previous: f64,
    next: f64,
    n: i32,
    elapsed: f64,
    remaining: f64,
    length: f64,
}
fn coupon(s: f64, m: f64, f: i32, b: i32) -> Result<Coupon> {
    let (y, month, day) = date::civil(m);
    let (sy, sm, _) = date::civil(s);
    let eom = day == date::days_in_month(y, month);
    let step = 12 / i64::from(f);
    let months = 12 * (y - sy) + i64::from(month) - i64::from(sm);
    let mut n = i32::try_from(months.div_euclid(step)).map_err(|_| Code::Number)?;
    let shift = |n: i32| date::add_months(m, -i64::from(n) * step, eom);
    let mut previous = shift(n)?;
    if previous > s {
        n += 1;
        previous = shift(n)?;
    }
    let next = shift(n - 1)?;
    let elapsed = days(previous, s, b);
    let length = match b {
        1 => next - previous,
        3 => 365.0 / f64::from(f),
        _ => 360.0 / f64::from(f),
    };
    let remaining = if matches!(b, 0 | 4) {
        length - elapsed
    } else {
        next - s
    };
    Ok(Coupon {
        previous,
        next,
        n,
        elapsed,
        remaining,
        length,
    })
}
fn period(c: &Call) -> Result<Coupon> {
    let (s, m) = dates(c)?;
    coupon(s, m, frequency(c, 2)?, basis(c, 3)?)
}
pub(super) fn coupdaybs(c: &mut Call) -> Result<Operand> {
    num(period(c)?.elapsed)
}
pub(super) fn coupdays(c: &mut Call) -> Result<Operand> {
    num(period(c)?.length)
}
pub(super) fn coupdaysnc(c: &mut Call) -> Result<Operand> {
    num(period(c)?.remaining)
}
pub(super) fn coupncd(c: &mut Call) -> Result<Operand> {
    num(period(c)?.next)
}
pub(super) fn couppcd(c: &mut Call) -> Result<Operand> {
    num(period(c)?.previous)
}
pub(super) fn coupnum(c: &mut Call) -> Result<Operand> {
    num(f64::from(period(c)?.n))
}

fn bond_price(p: &Coupon, interest: f64, y: f64, redemption: f64) -> f64 {
    let t = p.remaining / p.length;
    let accrued = interest * p.elapsed / p.length;
    if p.n == 1 {
        return (redemption + interest) / (1.0 + t * y) - accrued;
    }
    let n = f64::from(p.n);
    let log = y.ln_1p();
    let annuity = if y == 0.0 {
        n
    } else {
        -(-n * log).exp_m1() / y
    };
    ((1.0 - t) * log).exp() * (interest * annuity + redemption * (-n * log).exp()) - accrued
}
fn trade(c: &Call, yielding: bool) -> Result<Operand> {
    let (s, m) = dates(c)?;
    let f = frequency(c, 5)?;
    let p = coupon(s, m, f, basis(c, 6)?)?;
    let rate = nonnegative(c.num(2)?)? * 100.0 / f64::from(f);
    let redemption = positive(c.num(4)?)?;
    if !yielding {
        return num(bond_price(
            &p,
            rate,
            nonnegative(c.num(3)?)? / f64::from(f),
            redemption,
        ));
    }
    let price = positive(c.num(3)?)?;
    if p.n == 1 {
        return num(
            ((redemption + rate) / (price + rate * p.elapsed / p.length) - 1.0) * p.length
                / p.remaining
                * f64::from(f),
        );
    }
    let mut lo = -0.999_999_999;
    let mut hi = 1.0;
    while bond_price(&p, rate, hi, redemption) > price {
        hi *= 2.0;
        if !hi.is_finite() {
            return Err(Code::Number);
        }
    }
    for _ in 0..128 {
        let mid = f64::midpoint(lo, hi);
        if bond_price(&p, rate, mid, redemption) > price {
            lo = mid;
        } else {
            hi = mid;
        }
    }
    num(f64::midpoint(lo, hi) * f64::from(f))
}
pub(super) fn price(c: &mut Call) -> Result<Operand> {
    trade(c, false)
}
pub(super) fn yield_(c: &mut Call) -> Result<Operand> {
    trade(c, true)
}
fn duration_of(c: &Call, modified: bool) -> Result<Operand> {
    let (s, m) = dates(c)?;
    let f = frequency(c, 4)?;
    let p = coupon(s, m, f, basis(c, 5)?)?;
    let rate = nonnegative(c.num(2)?)? / f64::from(f);
    let y = nonnegative(c.num(3)?)? / f64::from(f);
    let mut weighted = 0.0;
    let mut total = 0.0;
    for k in 0..p.n {
        let t = f64::from(k) + p.remaining / p.length;
        let value = (rate + f64::from(k == p.n - 1)) * (-t * y.ln_1p()).exp();
        weighted += t * value;
        total += value;
    }
    num(weighted / (total * f64::from(f) * if modified { 1.0 + y } else { 1.0 }))
}
pub(super) fn duration(c: &mut Call) -> Result<Operand> {
    duration_of(c, false)
}
pub(super) fn mduration(c: &mut Call) -> Result<Operand> {
    duration_of(c, true)
}
fn discount(c: &Call, f: impl Fn(f64, f64, f64) -> f64) -> Result<Operand> {
    let (s, m) = dates(c)?;
    let t = span(s, m, basis(c, 4)?)?;
    num(f(positive(c.num(2)?)?, positive(c.num(3)?)?, t))
}
pub(super) fn disc(c: &mut Call) -> Result<Operand> {
    discount(c, |p, r, t| (r - p) / r / t)
}
pub(super) fn intrate(c: &mut Call) -> Result<Operand> {
    discount(c, |p, r, t| (r - p) / p / t)
}
pub(super) fn received(c: &mut Call) -> Result<Operand> {
    discount(c, |p, r, t| {
        if t * r >= 1.0 {
            f64::NAN
        } else {
            p / (1.0 - t * r)
        }
    })
}
pub(super) fn pricedisc(c: &mut Call) -> Result<Operand> {
    discount(c, |d, r, t| r * (1.0 - d * t))
}
pub(super) fn yielddisc(c: &mut Call) -> Result<Operand> {
    intrate(c)
}
pub(super) fn accrintm(c: &mut Call) -> Result<Operand> {
    let (s, m) = dates(c)?;
    num(span(s, m, basis(c, 4)?)? * positive(c.num(2)?)? * positive(c.num_or(3, 1000.0)?)?)
}
pub(super) fn accrint(c: &mut Call) -> Result<Operand> {
    let issue = date::date_arg(c, 0)?.floor();
    let first = date::date_arg(c, 1)?.floor();
    let s = date::date_arg(c, 2)?.floor();
    if issue >= s || issue >= first {
        return Err(Code::Number);
    }
    let rate = positive(c.num(3)?)?;
    let par = positive(c.num(4)?)?;
    let f = frequency(c, 5)?;
    let b = basis(c, 6)?;
    let start = if !c.truth_or(7, true)? && s > first {
        first
    } else {
        issue
    };
    let (y, m, d) = date::civil(first);
    let (ey, em, _) = date::civil(s);
    let delta = 12 * (ey - y) + i64::from(em) - i64::from(m);
    let step = 12 / i64::from(f);
    let anchor = date::add_months(
        first,
        ((delta.div_euclid(step) + 2) * step).max(0),
        d == date::days_in_month(y, m),
    )?;
    let from = coupon(start, anchor, f, b)?;
    let to = coupon(s, anchor, f, b)?;
    let periods = f64::from(from.n - to.n) + to.elapsed / to.length - from.elapsed / from.length;
    num(par * rate * periods / f64::from(f))
}
fn at_maturity(c: &Call, yielding: bool) -> Result<Operand> {
    let (s, m) = dates(c)?;
    let issue = date::date_arg(c, 2)?.floor();
    if issue > s {
        return Err(Code::Number);
    }
    let b = basis(c, 5)?;
    let rate = nonnegative(c.num(3)?)?;
    let redemption = 100.0 * (1.0 + rate * span(issue, m, b)?);
    let accrued = 100.0 * rate * span(issue, s, b)?;
    let t = span(s, m, b)?;
    if yielding {
        num((redemption / (positive(c.num(4)?)? + accrued) - 1.0) / t)
    } else {
        num(redemption / (1.0 + t * nonnegative(c.num(4)?)?) - accrued)
    }
}
pub(super) fn pricemat(c: &mut Call) -> Result<Operand> {
    at_maturity(c, false)
}
pub(super) fn yieldmat(c: &mut Call) -> Result<Operand> {
    at_maturity(c, true)
}
fn bill(c: &Call) -> Result<(f64, f64)> {
    let (s, m) = dates(c)?;
    if m > date::add_months(s, 12, false)? {
        return Err(Code::Number);
    }
    Ok((m - s, positive(c.num(2)?)?))
}
pub(super) fn tbillprice(c: &mut Call) -> Result<Operand> {
    let (d, r) = bill(c)?;
    num(positive(100.0 * (1.0 - d * r / 360.0))?)
}
pub(super) fn tbillyield(c: &mut Call) -> Result<Operand> {
    let (d, p) = bill(c)?;
    num((100.0 - p) / p * 360.0 / d)
}
pub(super) fn tbilleq(c: &mut Call) -> Result<Operand> {
    let (d, r) = bill(c)?;
    let price = positive(1.0 - d * r / 360.0)?;
    if d <= 182.0 {
        return num(365.0 * r / (360.0 * price));
    }
    let years = d / (if d > 365.0 { 366.0 } else { 365.0 });
    let gain = 1.0 / price - 1.0;
    num(2.0 * gain / (years + (years * years + (2.0 * years - 1.0) * gain).sqrt()))
}

pub(super) fn ispmt(c: &mut Call) -> Result<Operand> {
    let periods = c.num(2)?;
    if periods == 0.0 {
        return Err(Code::DivideByZero);
    }
    num(c.num(0)? * c.num(3)? * (c.num(1)? / periods - 1.0))
}
pub(super) fn amorlinc(c: &mut Call) -> Result<Operand> {
    let cost = positive(c.num(0)?)?;
    let bought = date::date_arg(c, 1)?;
    let first = date::date_arg(c, 2)?;
    let salvage = nonnegative(c.num(3)?)?;
    let period = nonnegative(c.num(4)?.trunc())?;
    let rate = positive(c.num(5)?)?;
    let basis = basis(c, 6)?;
    if first < bought || salvage > cost || basis == 2 {
        return Err(Code::Number);
    }
    let annual = cost * rate;
    let initial = annual * span(bought, first, basis)?;
    num(if period == 0.0 {
        initial.min(cost - salvage)
    } else {
        (cost - salvage - initial - (period - 1.0) * annual).clamp(0.0, annual)
    })
}
fn odd(c: &Call, first: bool, yielding: bool) -> Result<Operand> {
    let (s, m) = dates(c)?;
    let offset = usize::from(first);
    let anchor = date::date_arg(c, 2)?;
    let f = frequency(c, 6 + offset)?;
    let b = basis(c, 7 + offset)?;
    let rate = nonnegative(c.num(3 + offset)?)? * 100.0 / f64::from(f);
    let red = positive(c.num(5 + offset)?)?;
    let price_at = if first {
        let first_coupon = date::date_arg(c, 3)?;
        if anchor >= s || s >= first_coupon || first_coupon >= m {
            return Err(Code::Number);
        }
        let remaining = coupon(first_coupon, m, f, b)?;
        if remaining.previous != first_coupon {
            return Err(Code::Number);
        }
        let from = coupon(anchor, first_coupon, f, b)?;
        let settle = coupon(s, first_coupon, f, b)?;
        let time = f64::from(settle.n - 1) + settle.remaining / settle.length;
        let length = f64::from(from.n - 1) + from.remaining / from.length;
        let accrued = rate * (length - time);
        let count = f64::from(remaining.n);
        (time, length, accrued, count)
    } else {
        if anchor > s {
            return Err(Code::Number);
        }
        let (y, month, day) = date::civil(anchor);
        let (ey, em, _) = date::civil(m);
        let months = 12 * (ey - y) + i64::from(em) - i64::from(month);
        let step = 12 / i64::from(f);
        let next = date::add_months(
            anchor,
            (months.div_euclid(step) + 1) * step,
            day == date::days_in_month(y, month),
        )?;
        let start = coupon(anchor, next, f, b)?;
        let stop = coupon(m, next, f, b)?;
        let settle = coupon(s, next, f, b)?;
        let distance = |p: &Coupon| {
            f64::from(start.n - p.n) + p.elapsed / p.length - start.elapsed / start.length
        };
        let length = distance(&stop);
        let accrued = distance(&settle);
        (length - accrued, length, rate * accrued, 0.0)
    };
    let (time, length, accrued, regular) = price_at;
    let price = |annual: f64| {
        let y = annual / f64::from(f);
        if !first {
            return (red + rate * length) / (1.0 + time * y) - accrued;
        }
        let log = y.ln_1p();
        let coupons = if y == 0.0 {
            regular
        } else {
            -(-regular * log).exp_m1() / y
        };
        (-time * log).exp() * (length * rate + coupons * rate + red * (-regular * log).exp())
            - accrued
    };
    let arg = c.num(4 + offset)?;
    if !yielding {
        return num(price(nonnegative(arg)?));
    }
    positive(arg)?;
    let mut lo = if first {
        -0.999_999 * f64::from(f)
    } else {
        -0.999_999 * f64::from(f) / time
    };
    let mut hi = 1.0;
    while price(hi) > arg {
        hi *= 2.0;
        if !hi.is_finite() {
            return Err(Code::Number);
        }
    }
    for _ in 0..150 {
        let mid = f64::midpoint(lo, hi);
        if price(mid) > arg {
            lo = mid;
        } else {
            hi = mid;
        }
    }
    num(f64::midpoint(lo, hi))
}
pub(super) fn oddfprice(c: &mut Call) -> Result<Operand> {
    odd(c, true, false)
}
pub(super) fn oddfyield(c: &mut Call) -> Result<Operand> {
    odd(c, true, true)
}
pub(super) fn oddlprice(c: &mut Call) -> Result<Operand> {
    odd(c, false, false)
}
pub(super) fn oddlyield(c: &mut Call) -> Result<Operand> {
    odd(c, false, true)
}
