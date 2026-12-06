//! Distribution functions share regularized gamma and beta integrals. Both
//! integrals evaluate the small tail directly, including during inversion.
// Endpoints and integer counts select exact distribution branches. An epsilon
// comparison here would discard probabilities in the tails.
#![expect(
    clippy::float_cmp,
    reason = "exact support endpoints and discrete counts"
)]
use super::{Call, Operand, Result, num};
use crate::FormulaError as Code;
use std::f64::consts::{PI, SQRT_2};

fn positive(x: f64) -> Result<f64> {
    if x > 0.0 { Ok(x) } else { Err(Code::Number) }
}
fn nonnegative(x: f64) -> Result<f64> {
    if x >= 0.0 { Ok(x) } else { Err(Code::Number) }
}
fn probability(x: f64) -> Result<f64> {
    if (0.0..=1.0).contains(&x) {
        Ok(x)
    } else {
        Err(Code::Number)
    }
}
fn interior(x: f64) -> Result<f64> {
    if x > 0.0 && x < 1.0 {
        Ok(x)
    } else {
        Err(Code::Number)
    }
}
fn df(call: &Call, i: usize) -> Result<f64> {
    positive(call.num(i)?.trunc())
}
fn density(z: f64) -> f64 {
    (-0.5 * z * z).exp() / (2.0 * PI).sqrt()
}
fn normal(z: f64) -> f64 {
    let tail = 0.5 * super::engineering::error_tail(z.abs() / SQRT_2);
    if z < 0.0 { tail } else { 1.0 - tail }
}

/// Invert an increasing CDF or a decreasing survival function on a positive
/// domain. Geometric midpoints avoid spending hundreds of steps near zero.
fn inverse(prob: f64, decreasing: bool, upper: Option<f64>, f: impl Fn(f64) -> f64) -> Result<f64> {
    let below = |x: f64| if decreasing { f(x) > prob } else { f(x) < prob };
    let mut hi = upper.unwrap_or(1.0);
    if upper.is_none() {
        while below(hi) {
            hi *= 2.0;
            if !hi.is_finite() {
                return Err(Code::Number);
            }
        }
    }
    let mut lo = 0.0;
    for _ in 0..160 {
        let mid = if lo == 0.0 && hi > 1e-280 {
            hi * 1e-16
        } else if lo > 0.0 && hi / lo > 4.0 {
            lo.sqrt() * hi.sqrt()
        } else {
            f64::midpoint(lo, hi)
        };
        if mid <= lo || mid >= hi {
            break;
        }
        if below(mid) {
            lo = mid;
        } else {
            hi = mid;
        }
    }
    Ok(f64::midpoint(lo, hi))
}
fn normal_inv(prob: f64) -> Result<f64> {
    interior(prob)?;
    if prob == 0.5 {
        return Ok(0.0);
    }
    let q = if prob > 0.5 { 1.0 - prob } else { prob };
    let x = inverse(q, true, Some(40.0), |x| normal(-x))?;
    Ok(if prob < 0.5 { -x } else { x })
}
pub(super) fn norm_dist(call: &mut Call) -> Result<Operand> {
    let sd = positive(call.num(2)?)?;
    let z = (call.num(0)? - call.num(1)?) / sd;
    num(if call.truth(3)? {
        normal(z)
    } else {
        density(z) / sd
    })
}
pub(super) fn norm_inv(call: &mut Call) -> Result<Operand> {
    num(call.num(1)? + positive(call.num(2)?)? * normal_inv(call.num(0)?)?)
}
pub(super) fn norm_s_dist(call: &mut Call) -> Result<Operand> {
    let z = call.num(0)?;
    num(if call.truth(1)? {
        normal(z)
    } else {
        density(z)
    })
}
pub(super) fn norm_s_inv(call: &mut Call) -> Result<Operand> {
    num(normal_inv(call.num(0)?)?)
}
pub(super) fn phi(call: &mut Call) -> Result<Operand> {
    num(density(call.num(0)?))
}
pub(super) fn gauss(call: &mut Call) -> Result<Operand> {
    num(super::engineering::erf_value(call.num(0)? / SQRT_2) / 2.0)
}
pub(super) fn standardize(call: &mut Call) -> Result<Operand> {
    num((call.num(0)? - call.num(1)?) / positive(call.num(2)?)?)
}
pub(super) fn fisher(call: &mut Call) -> Result<Operand> {
    num(call.num(0)?.atanh())
}
pub(super) fn fisherinv(call: &mut Call) -> Result<Operand> {
    num(call.num(0)?.tanh())
}
pub(super) fn lognorm_dist(call: &mut Call) -> Result<Operand> {
    let x = positive(call.num(0)?)?;
    let sd = positive(call.num(2)?)?;
    let z = (x.ln() - call.num(1)?) / sd;
    num(if call.truth(3)? {
        normal(z)
    } else {
        density(z) / (x * sd)
    })
}
pub(super) fn lognorm_inv(call: &mut Call) -> Result<Operand> {
    num((call.num(1)? + positive(call.num(2)?)? * normal_inv(call.num(0)?)?).exp())
}
pub(super) fn expon_dist(call: &mut Call) -> Result<Operand> {
    let x = nonnegative(call.num(0)?)?;
    let rate = positive(call.num(1)?)?;
    num(if call.truth(2)? {
        -(-rate * x).exp_m1()
    } else {
        rate * (-rate * x).exp()
    })
}
pub(super) fn weibull_dist(call: &mut Call) -> Result<Operand> {
    let x = nonnegative(call.num(0)?)?;
    let alpha = positive(call.num(1)?)?;
    let beta = positive(call.num(2)?)?;
    let t = (x / beta).powf(alpha);
    num(if call.truth(3)? {
        -(-t).exp_m1()
    } else {
        alpha / beta * (x / beta).powf(alpha - 1.0) * (-t).exp()
    })
}

// Lanczos approximation with g = 7.
pub(super) fn log_gamma(x: f64) -> f64 {
    const COEFF: [f64; 8] = [
        676.520_368_121_885_1,
        -1_259.139_216_722_402_8,
        771.323_428_777_653_1,
        -176.615_029_162_140_6,
        12.507_343_278_686_905,
        -0.138_571_095_265_720_12,
        9.984_369_578_019_572e-6,
        1.505_632_735_149_311_6e-7,
    ];
    if x < 0.5 {
        return PI.ln() - (PI * x).sin().abs().ln() - log_gamma(1.0 - x);
    }
    let sum = COEFF
        .iter()
        .zip(0..)
        .fold(0.999_999_999_999_809_9, |s, (degrees, i)| {
            s + degrees / (x + f64::from(i))
        });
    let t = x + 6.5;
    0.5 * (2.0 * PI).ln() + (x - 0.5) * t.ln() - t + sum.ln()
}
pub(super) fn gamma(call: &mut Call) -> Result<Operand> {
    let x = call.num(0)?;
    if x <= 0.0 && x.fract() == 0.0 {
        return Err(Code::Number);
    }
    num(log_gamma(x).exp()
        * if x < 0.0 {
            (PI * x).sin().signum()
        } else {
            1.0
        })
}
pub(super) fn gammaln(call: &mut Call) -> Result<Operand> {
    num(log_gamma(positive(call.num(0)?)?))
}
fn floor_tiny(x: f64) -> f64 {
    if x.abs() < 1e-300 {
        1e-300_f64.copysign(x)
    } else {
        x
    }
}
fn gamma_integral(alpha: f64, x: f64, upper: bool) -> f64 {
    if x == 0.0 {
        return f64::from(upper);
    }
    if !x.is_finite() {
        return f64::from(!upper);
    }
    let factor = (alpha * x.ln() - x - log_gamma(alpha)).exp();
    if x < alpha + 1.0 {
        let mut term = 1.0 / alpha;
        let mut sum = term;
        for count in 1..=10000 {
            term *= x / (alpha + f64::from(count));
            sum += term;
            if term <= sum * f64::EPSILON {
                break;
            }
        }
        let lower = factor * sum;
        if upper { 1.0 - lower } else { lower }
    } else {
        let mut beta = x + 1.0 - alpha;
        let mut numerator = 1e300;
        let mut denominator = 1.0 / beta;
        let mut h = denominator;
        for i in 1..=10000 {
            let count = f64::from(i);
            let an = count * (alpha - count);
            beta += 2.0;
            denominator = floor_tiny(an * denominator + beta).recip();
            numerator = floor_tiny(beta + an / numerator);
            h *= denominator * numerator;
            if (denominator * numerator - 1.0).abs() <= 2.0 * f64::EPSILON {
                break;
            }
        }
        let tail = factor * h;
        if upper { tail } else { 1.0 - tail }
    }
}
fn gamma_density(alpha: f64, x: f64) -> f64 {
    if x == 0.0 {
        return if alpha < 1.0 {
            f64::INFINITY
        } else {
            f64::from(alpha == 1.0)
        };
    }
    ((alpha - 1.0) * x.ln() - x - log_gamma(alpha)).exp()
}
pub(super) fn gamma_dist(call: &mut Call) -> Result<Operand> {
    let x = nonnegative(call.num(0)?)?;
    let alpha = positive(call.num(1)?)?;
    let beta = positive(call.num(2)?)?;
    num(if call.truth(3)? {
        gamma_integral(alpha, x / beta, false)
    } else {
        gamma_density(alpha, x / beta) / beta
    })
}
fn gamma_quantile(alpha: f64, prob: f64, upper: bool) -> Result<f64> {
    probability(prob)?;
    if prob == f64::from(upper) {
        return Ok(0.0);
    }
    if prob == f64::from(!upper) {
        return Err(Code::Number);
    }
    let (prob, upper) = if prob > 0.5 {
        (1.0 - prob, !upper)
    } else {
        (prob, upper)
    };
    inverse(prob, upper, None, |x| gamma_integral(alpha, x, upper))
}
pub(super) fn gamma_inv(call: &mut Call) -> Result<Operand> {
    num(positive(call.num(2)?)? * gamma_quantile(positive(call.num(1)?)?, call.num(0)?, false)?)
}

fn beta_fraction(alpha: f64, beta: f64, x: f64) -> f64 {
    let mut numerator = 1.0;
    let mut denominator = floor_tiny(1.0 - (alpha + beta) * x / (alpha + 1.0)).recip();
    let mut h = denominator;
    for step in 1..=10000 {
        let other_count = f64::from(step);
        let count = 2.0 * other_count;
        let first =
            other_count * (beta - other_count) * x / ((alpha + count - 1.0) * (alpha + count));
        let second = -(alpha + other_count) * (alpha + beta + other_count) * x
            / ((alpha + count) * (alpha + count + 1.0));
        let mut delta = 1.0;
        for coef in [first, second] {
            denominator = floor_tiny(1.0 + coef * denominator).recip();
            numerator = floor_tiny(1.0 + coef / numerator);
            delta = denominator * numerator;
            h *= delta;
        }
        if (delta - 1.0).abs() < 3.0 * f64::EPSILON {
            break;
        }
    }
    h
}
fn log_beta(alpha: f64, beta: f64) -> f64 {
    log_gamma(alpha) + log_gamma(beta) - log_gamma(alpha + beta)
}
fn beta_integral(alpha: f64, beta: f64, x: f64) -> f64 {
    if x <= 0.0 {
        return 0.0;
    }
    if x >= 1.0 {
        return 1.0;
    }
    let factor = (alpha * x.ln() + beta * (-x).ln_1p() - log_beta(alpha, beta)).exp();
    if x < (alpha + 1.0) / (alpha + beta + 2.0) {
        factor * beta_fraction(alpha, beta, x) / alpha
    } else {
        1.0 - factor * beta_fraction(beta, alpha, 1.0 - x) / beta
    }
}
fn beta_density(alpha: f64, beta: f64, x: f64) -> f64 {
    if x == 0.0 {
        return if alpha < 1.0 {
            f64::INFINITY
        } else if alpha == 1.0 {
            beta
        } else {
            0.0
        };
    }
    if x == 1.0 {
        return beta_density(beta, alpha, 0.0);
    }
    ((alpha - 1.0) * x.ln() + (beta - 1.0) * (-x).ln_1p() - log_beta(alpha, beta)).exp()
}
pub(super) fn beta_dist(call: &mut Call) -> Result<Operand> {
    let alpha = positive(call.num(1)?)?;
    let beta = positive(call.num(2)?)?;
    let lo = call.num_or(4, 0.0)?;
    let scale = positive(call.num_or(5, 1.0)? - lo)?;
    let x = probability((call.num(0)? - lo) / scale)?;
    num(if call.truth(3)? {
        beta_integral(alpha, beta, x)
    } else {
        beta_density(alpha, beta, x) / scale
    })
}
pub(super) fn beta_inv(call: &mut Call) -> Result<Operand> {
    let prob = probability(call.num(0)?)?;
    let alpha = positive(call.num(1)?)?;
    let beta = positive(call.num(2)?)?;
    let lo = call.num_or(3, 0.0)?;
    let scale = positive(call.num_or(4, 1.0)? - lo)?;
    let x = if prob == 0.0 || prob == 1.0 {
        prob
    } else if prob > 0.5 {
        1.0 - inverse(1.0 - prob, false, Some(1.0), |x| {
            beta_integral(beta, alpha, x)
        })?
    } else {
        inverse(prob, false, Some(1.0), |x| beta_integral(alpha, beta, x))?
    };
    num(lo + scale * x)
}

fn student_tail(x: f64, degrees: f64) -> f64 {
    let z = degrees / (degrees + x * x);
    let tail = 0.5 * beta_integral(degrees / 2.0, 0.5, z);
    if x < 0.0 { 1.0 - tail } else { tail }
}
fn student_quantile(prob: f64, degrees: f64) -> Result<f64> {
    interior(prob)?;
    if prob == 0.5 {
        return Ok(0.0);
    }
    let x = inverse(prob.min(1.0 - prob), true, None, |x| {
        student_tail(x, degrees)
    })?;
    Ok(if prob < 0.5 { -x } else { x })
}
pub(super) fn t_dist(call: &mut Call) -> Result<Operand> {
    let x = call.num(0)?;
    let degrees = df(call, 1)?;
    num(if call.truth(2)? {
        student_tail(-x, degrees)
    } else {
        (log_gamma(f64::midpoint(degrees, 1.0))
            - log_gamma(degrees / 2.0)
            - 0.5 * (degrees * PI).ln()
            - f64::midpoint(degrees, 1.0) * (x * x / degrees).ln_1p())
        .exp()
    })
}
pub(super) fn t_dist_rt(call: &mut Call) -> Result<Operand> {
    num(student_tail(call.num(0)?, df(call, 1)?))
}
pub(super) fn t_dist_2t(call: &mut Call) -> Result<Operand> {
    num(2.0 * student_tail(nonnegative(call.num(0)?)?, df(call, 1)?))
}
pub(super) fn t_inv(call: &mut Call) -> Result<Operand> {
    num(student_quantile(call.num(0)?, df(call, 1)?)?)
}
pub(super) fn t_inv_2t(call: &mut Call) -> Result<Operand> {
    num(-student_quantile(
        probability(call.num(0)?)? / 2.0,
        df(call, 1)?,
    )?)
}
pub(super) fn chisq_dist(call: &mut Call) -> Result<Operand> {
    let x = nonnegative(call.num(0)?)? / 2.0;
    let alpha = df(call, 1)? / 2.0;
    num(if call.truth(2)? {
        gamma_integral(alpha, x, false)
    } else {
        gamma_density(alpha, x) / 2.0
    })
}
pub(super) fn chisq_dist_rt(call: &mut Call) -> Result<Operand> {
    num(gamma_integral(
        df(call, 1)? / 2.0,
        nonnegative(call.num(0)?)? / 2.0,
        true,
    ))
}
pub(super) fn chisq_inv(call: &mut Call) -> Result<Operand> {
    num(2.0 * gamma_quantile(df(call, 1)? / 2.0, call.num(0)?, false)?)
}
pub(super) fn chisq_inv_rt(call: &mut Call) -> Result<Operand> {
    num(2.0 * gamma_quantile(df(call, 1)? / 2.0, call.num(0)?, true)?)
}
fn f_probability(x: f64, alpha: f64, beta: f64, upper: bool) -> f64 {
    if upper {
        beta_integral(beta / 2.0, alpha / 2.0, beta / (beta + alpha * x))
    } else {
        beta_integral(alpha / 2.0, beta / 2.0, alpha * x / (beta + alpha * x))
    }
}
pub(super) fn f_dist(call: &mut Call) -> Result<Operand> {
    let x = nonnegative(call.num(0)?)?;
    let alpha = df(call, 1)?;
    let beta = df(call, 2)?;
    num(if call.truth(3)? {
        f_probability(x, alpha, beta, false)
    } else if x == 0.0 {
        beta_density(alpha / 2.0, beta / 2.0, 0.0) * alpha / beta
    } else {
        ((alpha / 2.0) * (alpha / beta).ln() + (alpha / 2.0 - 1.0) * x.ln()
            - f64::midpoint(alpha, beta) * (alpha * x / beta).ln_1p()
            - log_beta(alpha / 2.0, beta / 2.0))
        .exp()
    })
}
pub(super) fn f_dist_rt(call: &mut Call) -> Result<Operand> {
    num(f_probability(
        nonnegative(call.num(0)?)?,
        df(call, 1)?,
        df(call, 2)?,
        true,
    ))
}
fn f_quantile(call: &Call, upper: bool) -> Result<Operand> {
    let prob = probability(call.num(0)?)?;
    let alpha = df(call, 1)?;
    let beta = df(call, 2)?;
    if prob == f64::from(upper) {
        return num(0.0);
    }
    interior(prob)?;
    let (prob, upper) = if prob > 0.5 {
        (1.0 - prob, !upper)
    } else {
        (prob, upper)
    };
    num(inverse(prob, upper, None, |x| {
        f_probability(x, alpha, beta, upper)
    })?)
}
pub(super) fn f_inv(call: &mut Call) -> Result<Operand> {
    f_quantile(call, false)
}
pub(super) fn f_inv_rt(call: &mut Call) -> Result<Operand> {
    f_quantile(call, true)
}
fn binomial(index: f64, count: f64, prob: f64, cumulative: bool) -> f64 {
    if prob == 0.0 {
        return f64::from(cumulative || index == 0.0);
    }
    if prob == 1.0 {
        return f64::from(index == count);
    }
    if cumulative {
        if index == count {
            1.0
        } else {
            beta_integral(count - index, index + 1.0, 1.0 - prob)
        }
    } else {
        (log_gamma(count + 1.0) - log_gamma(index + 1.0) - log_gamma(count - index + 1.0)
            + index * prob.ln()
            + (count - index) * (-prob).ln_1p())
        .exp()
    }
}
fn successes(x: f64, count: f64) -> Result<f64> {
    let index = x.trunc();
    if (0.0..=count).contains(&index) {
        Ok(index)
    } else {
        Err(Code::Number)
    }
}
pub(super) fn binom_dist(call: &mut Call) -> Result<Operand> {
    let count = nonnegative(call.num(1)?.trunc())?;
    num(binomial(
        successes(call.num(0)?, count)?,
        count,
        probability(call.num(2)?)?,
        call.truth(3)?,
    ))
}
pub(super) fn binom_dist_range(call: &mut Call) -> Result<Operand> {
    let count = nonnegative(call.num(0)?.trunc())?;
    let prob = probability(call.num(1)?)?;
    let lo = successes(call.num(2)?, count)?;
    let hi = successes(call.num_or(3, lo)?, count)?;
    if lo > hi {
        return Err(Code::Number);
    }
    if lo == hi {
        return num(binomial(lo, count, prob, false));
    }
    if lo > count * prob {
        return num(binomial(count - lo, count, 1.0 - prob, true)
            - if hi == count {
                0.0
            } else {
                binomial(count - hi - 1.0, count, 1.0 - prob, true)
            });
    }
    num(binomial(hi, count, prob, true)
        - if lo == 0.0 {
            0.0
        } else {
            binomial(lo - 1.0, count, prob, true)
        })
}
pub(super) fn binom_inv(call: &mut Call) -> Result<Operand> {
    let count = nonnegative(call.num(0)?.trunc())?;
    let prob = probability(call.num(1)?)?;
    let alpha = probability(call.num(2)?)?;
    let (mut lo, mut hi) = (0.0, count);
    while lo < hi {
        let mid = f64::midpoint(lo, hi).floor();
        if mid >= hi || mid + 1.0 == mid {
            break;
        }
        if binomial(mid, count, prob, true) >= alpha {
            hi = mid;
        } else {
            lo = mid + 1.0;
        }
    }
    num(lo)
}
pub(super) fn poisson_dist(call: &mut Call) -> Result<Operand> {
    let x = nonnegative(call.num(0)?.trunc())?;
    let other_count = nonnegative(call.num(1)?)?;
    num(if call.truth(2)? {
        gamma_integral(x + 1.0, other_count, true)
    } else if other_count == 0.0 {
        f64::from(x == 0.0)
    } else {
        (x * other_count.ln() - other_count - log_gamma(x + 1.0)).exp()
    })
}
fn confidence(call: &Call, t: bool) -> Result<Operand> {
    let prob = interior(call.num(0)?)? / 2.0;
    let sd = positive(call.num(1)?)?;
    let count = df(call, 2)?;
    if t && count == 1.0 {
        return Err(Code::DivideByZero);
    }
    let z = if t {
        student_quantile(prob, count - 1.0)?
    } else {
        normal_inv(prob)?
    };
    num(-sd * z / count.sqrt())
}
pub(super) fn confidence_norm(call: &mut Call) -> Result<Operand> {
    confidence(call, false)
}
pub(super) fn confidence_t(call: &mut Call) -> Result<Operand> {
    confidence(call, true)
}

fn sample(call: &Call, i: usize) -> Result<(f64, f64, f64)> {
    let alpha = super::stats::data(call, i)?;
    Ok((
        super::super::eval::count(alpha.len()),
        super::stats::mean(&alpha)?,
        super::stats::variance(&alpha, true)?,
    ))
}
pub(super) fn f_test(call: &mut Call) -> Result<Operand> {
    let (count, _, degrees) = sample(call, 0)?;
    let (other_count, _, w) = sample(call, 1)?;
    if degrees == 0.0 || w == 0.0 {
        return Err(Code::DivideByZero);
    }
    num(2.0
        * f_probability(degrees / w, count - 1.0, other_count - 1.0, true).min(f_probability(
            degrees / w,
            count - 1.0,
            other_count - 1.0,
            false,
        )))
}
pub(super) fn t_test(call: &mut Call) -> Result<Operand> {
    let tails = call.num(2)?.trunc();
    let kind = call.num(3)?.trunc();
    if !matches!(tails, 1.0 | 2.0) || !matches!(kind, 1.0 | 2.0 | 3.0) {
        return Err(Code::Number);
    }
    let (t, degrees) = if kind == 1.0 {
        let alpha = call.grid(0).to_array(call.book)?;
        let beta = call.grid(1).to_array(call.book)?;
        if alpha.values.len() != beta.values.len() {
            return Err(Code::NotAvailable);
        }
        let mut diffs = Vec::new();
        for (x, y) in alpha.values.iter().zip(&beta.values) {
            match (x, y) {
                (crate::Value::Number(x), crate::Value::Number(y)) => diffs.push(x - y),
                (crate::Value::Error(e), _) | (_, crate::Value::Error(e)) => return Err(*e),
                _ => {}
            }
        }
        let count = super::super::eval::count(diffs.len());
        let variance = super::stats::variance(&diffs, true)?;
        if variance == 0.0 {
            return Err(Code::DivideByZero);
        }
        (
            super::stats::mean(&diffs)? / (variance / count).sqrt(),
            count - 1.0,
        )
    } else {
        let (count, m1, v1) = sample(call, 0)?;
        let (other_count, m2, v2) = sample(call, 1)?;
        let alpha = v1 / count;
        let beta = v2 / other_count;
        if alpha + beta == 0.0 {
            return Err(Code::DivideByZero);
        }
        if kind == 2.0 {
            let df = count + other_count - 2.0;
            let pooled = ((count - 1.0) * v1 + (other_count - 1.0) * v2) / df;
            (
                (m1 - m2) / (pooled * (1.0 / count + 1.0 / other_count)).sqrt(),
                df,
            )
        } else {
            (
                (m1 - m2) / (alpha + beta).sqrt(),
                (alpha + beta).powi(2)
                    / (alpha * alpha / (count - 1.0) + beta * beta / (other_count - 1.0)),
            )
        }
    };
    num(tails * student_tail(t.abs(), degrees))
}
pub(super) fn chisq_test(call: &mut Call) -> Result<Operand> {
    let alpha = call.grid(0).to_array(call.book)?;
    let beta = call.grid(1).to_array(call.book)?;
    if (alpha.rows, alpha.cols) != (beta.rows, beta.cols) || alpha.values.len() == 1 {
        return Err(Code::NotAvailable);
    }
    let df = if alpha.rows == 1 || alpha.cols == 1 {
        alpha.values.len() - 1
    } else {
        (alpha.rows - 1) * (alpha.cols - 1)
    };
    let mut statistic = 0.0;
    for (x, y) in alpha.values.iter().zip(&beta.values) {
        match (x, y) {
            (crate::Value::Number(x), crate::Value::Number(y)) => {
                if *y == 0.0 {
                    return Err(Code::DivideByZero);
                }
                statistic += (x - y).powi(2) / y;
            }
            (crate::Value::Error(e), _) | (_, crate::Value::Error(e)) => return Err(*e),
            _ => {}
        }
    }
    num(gamma_integral(
        super::super::eval::count(df) / 2.0,
        nonnegative(statistic)? / 2.0,
        true,
    ))
}
pub(super) fn z_test(call: &mut Call) -> Result<Operand> {
    let alpha = super::stats::data(call, 0)?;
    if alpha.is_empty() {
        return Err(Code::NotAvailable);
    }
    let sd = if call.has(2) {
        call.num(2)?
    } else {
        super::stats::variance(&alpha, true)?.sqrt()
    };
    if sd == 0.0 {
        return Err(Code::DivideByZero);
    }
    num(normal(
        (call.num(1)? - super::stats::mean(&alpha)?)
            * super::super::eval::count(alpha.len()).sqrt()
            / sd,
    ))
}
pub(super) fn negbinom_dist(call: &mut Call) -> Result<Operand> {
    let failures = nonnegative(call.num(0)?.trunc())?;
    let successes = positive(call.num(1)?.trunc())?;
    let prob = probability(call.num(2)?)?;
    num(if call.truth(3)? {
        beta_integral(successes, failures + 1.0, prob)
    } else if prob == 1.0 {
        f64::from(failures == 0.0)
    } else if prob == 0.0 {
        0.0
    } else {
        (log_gamma(failures + successes) - log_gamma(successes) - log_gamma(failures + 1.0)
            + successes * prob.ln()
            + failures * (-prob).ln_1p())
        .exp()
    })
}
fn log_combin(count: f64, index: f64) -> f64 {
    log_gamma(count + 1.0) - log_gamma(index + 1.0) - log_gamma(count - index + 1.0)
}
pub(super) fn hypgeom_dist(call: &mut Call) -> Result<Operand> {
    let pop = positive(call.num(3)?.trunc())?;
    let draws = successes(call.num(1)?, pop)?;
    let red = successes(call.num(2)?, pop)?;
    let index = successes(call.num(0)?, draws.min(red))?;
    let low = (draws + red - pop).max(0.0);
    if index < low {
        return Err(Code::Number);
    }
    let log_denom = log_combin(pop, draws);
    let mass = |i| (log_combin(red, i) + log_combin(pop - red, draws - i) - log_denom).exp();
    if !call.truth(4)? {
        return num(mass(index));
    }
    let mode = ((draws + 1.0) * (red + 1.0) / (pop + 2.0))
        .floor()
        .clamp(low, index);
    let peak = mass(mode);
    let mut sum = peak;
    let mut i = mode;
    let mut term = peak;
    while i > low {
        term *= i * (pop - red - draws + i) / ((red - i + 1.0) * (draws - i + 1.0));
        if term <= sum * f64::EPSILON || i - 1.0 == i {
            break;
        }
        sum += term;
        i -= 1.0;
    }
    i = mode;
    term = peak;
    while i < index {
        term *= (red - i) * (draws - i) / ((i + 1.0) * (pop - red - draws + i + 1.0));
        if term <= sum * f64::EPSILON || i + 1.0 == i {
            break;
        }
        sum += term;
        i += 1.0;
    }
    num(sum.min(1.0))
}
pub(super) fn permut(call: &mut Call) -> Result<Operand> {
    let count = positive(call.num(0)?.trunc())?;
    let index = successes(call.num(1)?, count)?;
    let mut value = 1.0;
    let mut i = 0.0;
    while i < index {
        value *= count - i;
        if !value.is_finite() {
            return Err(Code::Number);
        }
        i += 1.0;
    }
    num(value)
}
pub(super) fn permutationa(call: &mut Call) -> Result<Operand> {
    num(nonnegative(call.num(0)?.trunc())?.powf(nonnegative(call.num(1)?.trunc())?))
}

pub(super) fn normsdist(call: &mut Call) -> Result<Operand> {
    num(normal(call.num(0)?))
}
pub(super) fn lognormdist(call: &mut Call) -> Result<Operand> {
    call.args.push(Operand::Value(crate::Value::Bool(true)));
    lognorm_dist(call)
}
pub(super) fn betadist(call: &mut Call) -> Result<Operand> {
    call.args
        .insert(3, Operand::Value(crate::Value::Bool(true)));
    beta_dist(call)
}
pub(super) fn tdist(call: &mut Call) -> Result<Operand> {
    let tails = call.num(2)?.trunc();
    if !matches!(tails, 1.0 | 2.0) {
        return Err(Code::Number);
    }
    num(tails * student_tail(nonnegative(call.num(0)?)?, df(call, 1)?))
}
pub(super) fn negbinomdist(call: &mut Call) -> Result<Operand> {
    call.args.push(Operand::Value(crate::Value::Bool(false)));
    negbinom_dist(call)
}
pub(super) fn hypgeomdist(call: &mut Call) -> Result<Operand> {
    call.args.push(Operand::Value(crate::Value::Bool(false)));
    hypgeom_dist(call)
}
