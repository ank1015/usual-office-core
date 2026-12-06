//! Coupon dates are anchored to maturity, preserving its end-of-month convention.
use super::{Call, Operand, Result, date, num};
use crate::FormulaError as Code;
fn positive(x: f64) -> Result<f64> {
    if x > 0.0 { Ok(x) } else { Err(Code::Number) }
}
fn nonnegative(x: f64) -> Result<f64> {
    if x >= 0.0 { Ok(x) } else { Err(Code::Number) }
}
fn basis(call: &Call, i: usize) -> Result<i32> {
    let v = call.num_or(i, 0.0)?.trunc();
    if (0.0..=4.0).contains(&v) {
        Ok(v as i32)
    } else {
        Err(Code::Number)
    }
}
fn dates(call: &Call) -> Result<(f64, f64)> {
    let settlement = date::date_arg(call, 0)?.floor();
    let maturity = date::date_arg(call, 1)?.floor();
    if settlement >= maturity {
        Err(Code::Number)
    } else {
        Ok((settlement, maturity))
    }
}
fn days(settlement: f64, maturity: f64, convention: i32) -> f64 {
    if matches!(convention, 0 | 4) {
        date::days_360(settlement, maturity, convention == 4)
    } else {
        maturity - settlement
    }
}
fn frequency(call: &Call, i: usize) -> Result<i32> {
    match call.num(i)?.trunc() as i32 {
        payments_per_year @ (1 | 2 | 4) => Ok(payments_per_year),
        _ => Err(Code::Number),
    }
}
fn span(a: f64, convention: f64, basis: i32) -> Result<f64> {
    date::year_fraction(a, convention, f64::from(basis))
}
struct Coupon {
    previous: f64,
    next: f64,
    periods: i32,
    elapsed: f64,
    remaining: f64,
    length: f64,
}
fn coupon(
    settlement: f64,
    maturity: f64,
    payments_per_year: i32,
    convention: i32,
) -> Result<Coupon> {
    let (year, month, day) = date::civil(maturity);
    let (sy, sm, _) = date::civil(settlement);
    let eom = day == date::days_in_month(year, month);
    let step = 12 / i64::from(payments_per_year);
    let months = 12 * (year - sy) + i64::from(month) - i64::from(sm);
    let mut periods = i32::try_from(months.div_euclid(step)).map_err(|_| Code::Number)?;
    let shift = |periods: i32| date::add_months(maturity, -i64::from(periods) * step, eom);
    let mut previous = shift(periods)?;
    if previous > settlement {
        periods += 1;
        previous = shift(periods)?;
    }
    let next = shift(periods - 1)?;
    let elapsed = days(previous, settlement, convention);
    let length = match convention {
        1 => next - previous,
        3 => 365.0 / f64::from(payments_per_year),
        _ => 360.0 / f64::from(payments_per_year),
    };
    let remaining = if matches!(convention, 0 | 4) {
        length - elapsed
    } else {
        next - settlement
    };
    Ok(Coupon {
        previous,
        next,
        periods,
        elapsed,
        remaining,
        length,
    })
}
fn period(call: &Call) -> Result<Coupon> {
    let (settlement, maturity) = dates(call)?;
    coupon(settlement, maturity, frequency(call, 2)?, basis(call, 3)?)
}
pub(super) fn coupdaybs(call: &mut Call) -> Result<Operand> {
    num(period(call)?.elapsed)
}
pub(super) fn coupdays(call: &mut Call) -> Result<Operand> {
    num(period(call)?.length)
}
pub(super) fn coupdaysnc(call: &mut Call) -> Result<Operand> {
    num(period(call)?.remaining)
}
pub(super) fn coupncd(call: &mut Call) -> Result<Operand> {
    num(period(call)?.next)
}
pub(super) fn couppcd(call: &mut Call) -> Result<Operand> {
    num(period(call)?.previous)
}
pub(super) fn coupnum(call: &mut Call) -> Result<Operand> {
    num(f64::from(period(call)?.periods))
}

fn bond_price(period: &Coupon, interest: f64, period_yield: f64, redemption: f64) -> f64 {
    let t = period.remaining / period.length;
    let accrued = interest * period.elapsed / period.length;
    if period.periods == 1 {
        return (redemption + interest) / (1.0 + t * period_yield) - accrued;
    }
    let periods = f64::from(period.periods);
    let log = period_yield.ln_1p();
    let annuity = if period_yield == 0.0 {
        periods
    } else {
        -(-periods * log).exp_m1() / period_yield
    };
    ((1.0 - t) * log).exp() * (interest * annuity + redemption * (-periods * log).exp()) - accrued
}
fn trade(call: &Call, yielding: bool) -> Result<Operand> {
    let (settlement, maturity) = dates(call)?;
    let payments_per_year = frequency(call, 5)?;
    let period = coupon(settlement, maturity, payments_per_year, basis(call, 6)?)?;
    let rate = nonnegative(call.num(2)?)? * 100.0 / f64::from(payments_per_year);
    let redemption = positive(call.num(4)?)?;
    if !yielding {
        return num(bond_price(
            &period,
            rate,
            nonnegative(call.num(3)?)? / f64::from(payments_per_year),
            redemption,
        ));
    }
    let price = positive(call.num(3)?)?;
    if period.periods == 1 {
        return num(
            ((redemption + rate) / (price + rate * period.elapsed / period.length) - 1.0)
                * period.length
                / period.remaining
                * f64::from(payments_per_year),
        );
    }
    let mut lo = -0.999_999_999;
    let mut hi = 1.0;
    while bond_price(&period, rate, hi, redemption) > price {
        hi *= 2.0;
        if !hi.is_finite() {
            return Err(Code::Number);
        }
    }
    for _ in 0..128 {
        let mid = f64::midpoint(lo, hi);
        if bond_price(&period, rate, mid, redemption) > price {
            lo = mid;
        } else {
            hi = mid;
        }
    }
    num(f64::midpoint(lo, hi) * f64::from(payments_per_year))
}
pub(super) fn price(call: &mut Call) -> Result<Operand> {
    trade(call, false)
}
pub(super) fn yield_(call: &mut Call) -> Result<Operand> {
    trade(call, true)
}
fn duration_of(call: &Call, modified: bool) -> Result<Operand> {
    let (settlement, maturity) = dates(call)?;
    let payments_per_year = frequency(call, 4)?;
    let period = coupon(settlement, maturity, payments_per_year, basis(call, 5)?)?;
    let rate = nonnegative(call.num(2)?)? / f64::from(payments_per_year);
    let period_yield = nonnegative(call.num(3)?)? / f64::from(payments_per_year);
    let mut weighted = 0.0;
    let mut total = 0.0;
    for k in 0..period.periods {
        let t = f64::from(k) + period.remaining / period.length;
        let value = (rate + f64::from(k == period.periods - 1)) * (-t * period_yield.ln_1p()).exp();
        weighted += t * value;
        total += value;
    }
    num(weighted
        / (total * f64::from(payments_per_year) * if modified { 1.0 + period_yield } else { 1.0 }))
}
pub(super) fn duration(call: &mut Call) -> Result<Operand> {
    duration_of(call, false)
}
pub(super) fn mduration(call: &mut Call) -> Result<Operand> {
    duration_of(call, true)
}
fn discount(call: &Call, calculate: impl Fn(f64, f64, f64) -> f64) -> Result<Operand> {
    let (settlement, maturity) = dates(call)?;
    let t = span(settlement, maturity, basis(call, 4)?)?;
    num(calculate(
        positive(call.num(2)?)?,
        positive(call.num(3)?)?,
        t,
    ))
}
pub(super) fn disc(call: &mut Call) -> Result<Operand> {
    discount(call, |period, r, t| (r - period) / r / t)
}
pub(super) fn intrate(call: &mut Call) -> Result<Operand> {
    discount(call, |period, r, t| (r - period) / period / t)
}
pub(super) fn received(call: &mut Call) -> Result<Operand> {
    discount(call, |period, r, t| {
        if t * r >= 1.0 {
            f64::NAN
        } else {
            period / (1.0 - t * r)
        }
    })
}
pub(super) fn pricedisc(call: &mut Call) -> Result<Operand> {
    discount(call, |d, r, t| r * (1.0 - d * t))
}
pub(super) fn yielddisc(call: &mut Call) -> Result<Operand> {
    intrate(call)
}
pub(super) fn accrintm(call: &mut Call) -> Result<Operand> {
    let (settlement, maturity) = dates(call)?;
    num(span(settlement, maturity, basis(call, 4)?)?
        * positive(call.num(2)?)?
        * positive(call.num_or(3, 1000.0)?)?)
}
pub(super) fn accrint(call: &mut Call) -> Result<Operand> {
    let issue = date::date_arg(call, 0)?.floor();
    let first = date::date_arg(call, 1)?.floor();
    let settlement = date::date_arg(call, 2)?.floor();
    if issue >= settlement || issue >= first {
        return Err(Code::Number);
    }
    let rate = positive(call.num(3)?)?;
    let par = positive(call.num(4)?)?;
    let payments_per_year = frequency(call, 5)?;
    let convention = basis(call, 6)?;
    let start = if !call.truth_or(7, true)? && settlement > first {
        first
    } else {
        issue
    };
    let (year, month, d) = date::civil(first);
    let (ey, em, _) = date::civil(settlement);
    let delta = 12 * (ey - year) + i64::from(em) - i64::from(month);
    let step = 12 / i64::from(payments_per_year);
    let anchor = date::add_months(
        first,
        ((delta.div_euclid(step) + 2) * step).max(0),
        d == date::days_in_month(year, month),
    )?;
    let from = coupon(start, anchor, payments_per_year, convention)?;
    let to = coupon(settlement, anchor, payments_per_year, convention)?;
    let periods =
        f64::from(from.periods - to.periods) + to.elapsed / to.length - from.elapsed / from.length;
    num(par * rate * periods / f64::from(payments_per_year))
}
fn at_maturity(call: &Call, yielding: bool) -> Result<Operand> {
    let (settlement, maturity) = dates(call)?;
    let issue = date::date_arg(call, 2)?.floor();
    if issue > settlement {
        return Err(Code::Number);
    }
    let convention = basis(call, 5)?;
    let rate = nonnegative(call.num(3)?)?;
    let redemption = 100.0 * (1.0 + rate * span(issue, maturity, convention)?);
    let accrued = 100.0 * rate * span(issue, settlement, convention)?;
    let t = span(settlement, maturity, convention)?;
    if yielding {
        num((redemption / (positive(call.num(4)?)? + accrued) - 1.0) / t)
    } else {
        num(redemption / (1.0 + t * nonnegative(call.num(4)?)?) - accrued)
    }
}
pub(super) fn pricemat(call: &mut Call) -> Result<Operand> {
    at_maturity(call, false)
}
pub(super) fn yieldmat(call: &mut Call) -> Result<Operand> {
    at_maturity(call, true)
}
fn bill(call: &Call) -> Result<(f64, f64)> {
    let (settlement, maturity) = dates(call)?;
    if maturity > date::add_months(settlement, 12, false)? {
        return Err(Code::Number);
    }
    Ok((maturity - settlement, positive(call.num(2)?)?))
}
pub(super) fn tbillprice(call: &mut Call) -> Result<Operand> {
    let (d, r) = bill(call)?;
    num(positive(100.0 * (1.0 - d * r / 360.0))?)
}
pub(super) fn tbillyield(call: &mut Call) -> Result<Operand> {
    let (d, period) = bill(call)?;
    num((100.0 - period) / period * 360.0 / d)
}
pub(super) fn tbilleq(call: &mut Call) -> Result<Operand> {
    let (d, r) = bill(call)?;
    let price = positive(1.0 - d * r / 360.0)?;
    if d <= 182.0 {
        return num(365.0 * r / (360.0 * price));
    }
    let years = d / (if d > 365.0 { 366.0 } else { 365.0 });
    let gain = 1.0 / price - 1.0;
    num(2.0 * gain / (years + (years * years + (2.0 * years - 1.0) * gain).sqrt()))
}

pub(super) fn ispmt(call: &mut Call) -> Result<Operand> {
    let periods = call.num(2)?;
    if periods == 0.0 {
        return Err(Code::DivideByZero);
    }
    num(call.num(0)? * call.num(3)? * (call.num(1)? / periods - 1.0))
}
pub(super) fn amorlinc(call: &mut Call) -> Result<Operand> {
    let cost = positive(call.num(0)?)?;
    let bought = date::date_arg(call, 1)?;
    let first = date::date_arg(call, 2)?;
    let salvage = nonnegative(call.num(3)?)?;
    let period = nonnegative(call.num(4)?.trunc())?;
    let rate = positive(call.num(5)?)?;
    let basis = basis(call, 6)?;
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
fn odd(call: &Call, first: bool, yielding: bool) -> Result<Operand> {
    let (settlement, maturity) = dates(call)?;
    let offset = usize::from(first);
    let anchor = date::date_arg(call, 2)?;
    let payments_per_year = frequency(call, 6 + offset)?;
    let convention = basis(call, 7 + offset)?;
    let rate = nonnegative(call.num(3 + offset)?)? * 100.0 / f64::from(payments_per_year);
    let red = positive(call.num(5 + offset)?)?;
    let price_at = if first {
        let first_coupon = date::date_arg(call, 3)?;
        if anchor >= settlement || settlement >= first_coupon || first_coupon >= maturity {
            return Err(Code::Number);
        }
        let remaining = coupon(first_coupon, maturity, payments_per_year, convention)?;
        if remaining.previous.total_cmp(&first_coupon).is_ne() {
            return Err(Code::Number);
        }
        let from = coupon(anchor, first_coupon, payments_per_year, convention)?;
        let current_period = coupon(settlement, first_coupon, payments_per_year, convention)?;
        let time = f64::from(current_period.periods - 1)
            + current_period.remaining / current_period.length;
        let length = f64::from(from.periods - 1) + from.remaining / from.length;
        let accrued = rate * (length - time);
        let count = f64::from(remaining.periods);
        (time, length, accrued, count)
    } else {
        if anchor > settlement {
            return Err(Code::Number);
        }
        let (year, month, day) = date::civil(anchor);
        let (ey, em, _) = date::civil(maturity);
        let months = 12 * (ey - year) + i64::from(em) - i64::from(month);
        let step = 12 / i64::from(payments_per_year);
        let next = date::add_months(
            anchor,
            (months.div_euclid(step) + 1) * step,
            day == date::days_in_month(year, month),
        )?;
        let start = coupon(anchor, next, payments_per_year, convention)?;
        let maturity_period = coupon(maturity, next, payments_per_year, convention)?;
        let current_period = coupon(settlement, next, payments_per_year, convention)?;
        let distance = |period: &Coupon| {
            f64::from(start.periods - period.periods) + period.elapsed / period.length
                - start.elapsed / start.length
        };
        let length = distance(&maturity_period);
        let accrued = distance(&current_period);
        (length - accrued, length, rate * accrued, 0.0)
    };
    let (time, length, accrued, regular) = price_at;
    let price = |annual: f64| {
        let period_yield = annual / f64::from(payments_per_year);
        if !first {
            return (red + rate * length) / (1.0 + time * period_yield) - accrued;
        }
        let log = period_yield.ln_1p();
        let coupons = if period_yield == 0.0 {
            regular
        } else {
            -(-regular * log).exp_m1() / period_yield
        };
        (-time * log).exp() * (length * rate + coupons * rate + red * (-regular * log).exp())
            - accrued
    };
    let arg = call.num(4 + offset)?;
    if !yielding {
        return num(price(nonnegative(arg)?));
    }
    positive(arg)?;
    let mut lo = if first {
        -0.999_999 * f64::from(payments_per_year)
    } else {
        -0.999_999 * f64::from(payments_per_year) / time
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
pub(super) fn oddfprice(call: &mut Call) -> Result<Operand> {
    odd(call, true, false)
}
pub(super) fn oddfyield(call: &mut Call) -> Result<Operand> {
    odd(call, true, true)
}
pub(super) fn oddlprice(call: &mut Call) -> Result<Operand> {
    odd(call, false, false)
}
pub(super) fn oddlyield(call: &mut Call) -> Result<Operand> {
    odd(call, false, true)
}
