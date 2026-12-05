//! Distribution functions share regularized gamma and beta integrals. Both
//! integrals evaluate the small tail directly, including during inversion.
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
fn df(c: &Call, i: usize) -> Result<f64> {
    positive(c.num(i)?.trunc())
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
fn inverse(p: f64, decreasing: bool, upper: Option<f64>, f: impl Fn(f64) -> f64) -> Result<f64> {
    let below = |x: f64| if decreasing { f(x) > p } else { f(x) < p };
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
fn normal_inv(p: f64) -> Result<f64> {
    interior(p)?;
    if p == 0.5 {
        return Ok(0.0);
    }
    let q = if p > 0.5 { 1.0 - p } else { p };
    let x = inverse(q, true, Some(40.0), |x| normal(-x))?;
    Ok(if p < 0.5 { -x } else { x })
}
pub(super) fn norm_dist(c: &mut Call) -> Result<Operand> {
    let sd = positive(c.num(2)?)?;
    let z = (c.num(0)? - c.num(1)?) / sd;
    num(if c.truth(3)? {
        normal(z)
    } else {
        density(z) / sd
    })
}
pub(super) fn norm_inv(c: &mut Call) -> Result<Operand> {
    num(c.num(1)? + positive(c.num(2)?)? * normal_inv(c.num(0)?)?)
}
pub(super) fn norm_s_dist(c: &mut Call) -> Result<Operand> {
    let z = c.num(0)?;
    num(if c.truth(1)? { normal(z) } else { density(z) })
}
pub(super) fn norm_s_inv(c: &mut Call) -> Result<Operand> {
    num(normal_inv(c.num(0)?)?)
}
pub(super) fn phi(c: &mut Call) -> Result<Operand> {
    num(density(c.num(0)?))
}
pub(super) fn gauss(c: &mut Call) -> Result<Operand> {
    num(super::engineering::erf_value(c.num(0)? / SQRT_2) / 2.0)
}
pub(super) fn standardize(c: &mut Call) -> Result<Operand> {
    num((c.num(0)? - c.num(1)?) / positive(c.num(2)?)?)
}
pub(super) fn fisher(c: &mut Call) -> Result<Operand> {
    num(c.num(0)?.atanh())
}
pub(super) fn fisherinv(c: &mut Call) -> Result<Operand> {
    num(c.num(0)?.tanh())
}
pub(super) fn lognorm_dist(c: &mut Call) -> Result<Operand> {
    let x = positive(c.num(0)?)?;
    let sd = positive(c.num(2)?)?;
    let z = (x.ln() - c.num(1)?) / sd;
    num(if c.truth(3)? {
        normal(z)
    } else {
        density(z) / (x * sd)
    })
}
pub(super) fn lognorm_inv(c: &mut Call) -> Result<Operand> {
    num((c.num(1)? + positive(c.num(2)?)? * normal_inv(c.num(0)?)?).exp())
}
pub(super) fn expon_dist(c: &mut Call) -> Result<Operand> {
    let x = nonnegative(c.num(0)?)?;
    let rate = positive(c.num(1)?)?;
    num(if c.truth(2)? {
        -(-rate * x).exp_m1()
    } else {
        rate * (-rate * x).exp()
    })
}
pub(super) fn weibull_dist(c: &mut Call) -> Result<Operand> {
    let x = nonnegative(c.num(0)?)?;
    let a = positive(c.num(1)?)?;
    let b = positive(c.num(2)?)?;
    let t = (x / b).powf(a);
    num(if c.truth(3)? {
        -(-t).exp_m1()
    } else {
        a / b * (x / b).powf(a - 1.0) * (-t).exp()
    })
}

// Lanczos approximation with g = 7.
pub(super) fn log_gamma(x: f64) -> f64 {
    const COEFF: [f64; 8] = [
        676.520_368_121_885_1,
        -1259.139_216_722_402_8,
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
        .fold(0.999_999_999_999_809_9, |s, (v, i)| {
            s + v / (x + f64::from(i))
        });
    let t = x + 6.5;
    0.5 * (2.0 * PI).ln() + (x - 0.5) * t.ln() - t + sum.ln()
}
pub(super) fn gamma(c: &mut Call) -> Result<Operand> {
    let x = c.num(0)?;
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
pub(super) fn gammaln(c: &mut Call) -> Result<Operand> {
    num(log_gamma(positive(c.num(0)?)?))
}
fn floor_tiny(x: f64) -> f64 {
    if x.abs() < 1e-300 {
        1e-300_f64.copysign(x)
    } else {
        x
    }
}
fn gamma_integral(a: f64, x: f64, upper: bool) -> f64 {
    if x == 0.0 {
        return f64::from(upper);
    }
    if !x.is_finite() {
        return f64::from(!upper);
    }
    let factor = (a * x.ln() - x - log_gamma(a)).exp();
    if x < a + 1.0 {
        let mut term = 1.0 / a;
        let mut sum = term;
        for n in 1..=10000 {
            term *= x / (a + f64::from(n));
            sum += term;
            if term <= sum * f64::EPSILON {
                break;
            }
        }
        let lower = factor * sum;
        if upper { 1.0 - lower } else { lower }
    } else {
        let mut b = x + 1.0 - a;
        let mut c = 1e300;
        let mut d = 1.0 / b;
        let mut h = d;
        for i in 1..=10000 {
            let n = f64::from(i);
            let an = n * (a - n);
            b += 2.0;
            d = floor_tiny(an * d + b).recip();
            c = floor_tiny(b + an / c);
            h *= d * c;
            if (d * c - 1.0).abs() <= 2.0 * f64::EPSILON {
                break;
            }
        }
        let tail = factor * h;
        if upper { tail } else { 1.0 - tail }
    }
}
fn gamma_density(a: f64, x: f64) -> f64 {
    if x == 0.0 {
        return if a < 1.0 {
            f64::INFINITY
        } else {
            f64::from(a == 1.0)
        };
    }
    ((a - 1.0) * x.ln() - x - log_gamma(a)).exp()
}
pub(super) fn gamma_dist(c: &mut Call) -> Result<Operand> {
    let x = nonnegative(c.num(0)?)?;
    let a = positive(c.num(1)?)?;
    let b = positive(c.num(2)?)?;
    num(if c.truth(3)? {
        gamma_integral(a, x / b, false)
    } else {
        gamma_density(a, x / b) / b
    })
}
fn gamma_quantile(a: f64, p: f64, upper: bool) -> Result<f64> {
    probability(p)?;
    if p == f64::from(upper) {
        return Ok(0.0);
    }
    if p == f64::from(!upper) {
        return Err(Code::Number);
    }
    let (p, upper) = if p > 0.5 {
        (1.0 - p, !upper)
    } else {
        (p, upper)
    };
    inverse(p, upper, None, |x| gamma_integral(a, x, upper))
}
pub(super) fn gamma_inv(c: &mut Call) -> Result<Operand> {
    num(positive(c.num(2)?)? * gamma_quantile(positive(c.num(1)?)?, c.num(0)?, false)?)
}

fn beta_fraction(a: f64, b: f64, x: f64) -> f64 {
    let mut c = 1.0;
    let mut d = floor_tiny(1.0 - (a + b) * x / (a + 1.0)).recip();
    let mut h = d;
    for step in 1..=10000 {
        let m = f64::from(step);
        let n = 2.0 * m;
        let first = m * (b - m) * x / ((a + n - 1.0) * (a + n));
        let second = -(a + m) * (a + b + m) * x / ((a + n) * (a + n + 1.0));
        let mut delta = 1.0;
        for coef in [first, second] {
            d = floor_tiny(1.0 + coef * d).recip();
            c = floor_tiny(1.0 + coef / c);
            delta = d * c;
            h *= delta;
        }
        if (delta - 1.0).abs() < 3.0 * f64::EPSILON {
            break;
        }
    }
    h
}
fn log_beta(a: f64, b: f64) -> f64 {
    log_gamma(a) + log_gamma(b) - log_gamma(a + b)
}
fn beta_integral(a: f64, b: f64, x: f64) -> f64 {
    if x <= 0.0 {
        return 0.0;
    }
    if x >= 1.0 {
        return 1.0;
    }
    let factor = (a * x.ln() + b * (-x).ln_1p() - log_beta(a, b)).exp();
    if x < (a + 1.0) / (a + b + 2.0) {
        factor * beta_fraction(a, b, x) / a
    } else {
        1.0 - factor * beta_fraction(b, a, 1.0 - x) / b
    }
}
fn beta_density(a: f64, b: f64, x: f64) -> f64 {
    if x == 0.0 {
        return if a < 1.0 {
            f64::INFINITY
        } else if a == 1.0 {
            b
        } else {
            0.0
        };
    }
    if x == 1.0 {
        return beta_density(b, a, 0.0);
    }
    ((a - 1.0) * x.ln() + (b - 1.0) * (-x).ln_1p() - log_beta(a, b)).exp()
}
pub(super) fn beta_dist(c: &mut Call) -> Result<Operand> {
    let a = positive(c.num(1)?)?;
    let b = positive(c.num(2)?)?;
    let lo = c.num_or(4, 0.0)?;
    let scale = positive(c.num_or(5, 1.0)? - lo)?;
    let x = probability((c.num(0)? - lo) / scale)?;
    num(if c.truth(3)? {
        beta_integral(a, b, x)
    } else {
        beta_density(a, b, x) / scale
    })
}
pub(super) fn beta_inv(c: &mut Call) -> Result<Operand> {
    let p = probability(c.num(0)?)?;
    let a = positive(c.num(1)?)?;
    let b = positive(c.num(2)?)?;
    let lo = c.num_or(3, 0.0)?;
    let scale = positive(c.num_or(4, 1.0)? - lo)?;
    let x = if p == 0.0 || p == 1.0 {
        p
    } else if p > 0.5 {
        1.0 - inverse(1.0 - p, false, Some(1.0), |x| beta_integral(b, a, x))?
    } else {
        inverse(p, false, Some(1.0), |x| beta_integral(a, b, x))?
    };
    num(lo + scale * x)
}

fn student_tail(x: f64, v: f64) -> f64 {
    let z = v / (v + x * x);
    let tail = 0.5 * beta_integral(v / 2.0, 0.5, z);
    if x < 0.0 { 1.0 - tail } else { tail }
}
fn student_quantile(p: f64, v: f64) -> Result<f64> {
    interior(p)?;
    if p == 0.5 {
        return Ok(0.0);
    }
    let x = inverse(p.min(1.0 - p), true, None, |x| student_tail(x, v))?;
    Ok(if p < 0.5 { -x } else { x })
}
pub(super) fn t_dist(c: &mut Call) -> Result<Operand> {
    let x = c.num(0)?;
    let v = df(c, 1)?;
    num(if c.truth(2)? {
        student_tail(-x, v)
    } else {
        (log_gamma((v + 1.0) / 2.0)
            - log_gamma(v / 2.0)
            - 0.5 * (v * PI).ln()
            - (v + 1.0) / 2.0 * (x * x / v).ln_1p())
        .exp()
    })
}
pub(super) fn t_dist_rt(c: &mut Call) -> Result<Operand> {
    num(student_tail(c.num(0)?, df(c, 1)?))
}
pub(super) fn t_dist_2t(c: &mut Call) -> Result<Operand> {
    num(2.0 * student_tail(nonnegative(c.num(0)?)?, df(c, 1)?))
}
pub(super) fn t_inv(c: &mut Call) -> Result<Operand> {
    num(student_quantile(c.num(0)?, df(c, 1)?)?)
}
pub(super) fn t_inv_2t(c: &mut Call) -> Result<Operand> {
    num(-student_quantile(probability(c.num(0)?)? / 2.0, df(c, 1)?)?)
}
pub(super) fn chisq_dist(c: &mut Call) -> Result<Operand> {
    let x = nonnegative(c.num(0)?)? / 2.0;
    let a = df(c, 1)? / 2.0;
    num(if c.truth(2)? {
        gamma_integral(a, x, false)
    } else {
        gamma_density(a, x) / 2.0
    })
}
pub(super) fn chisq_dist_rt(c: &mut Call) -> Result<Operand> {
    num(gamma_integral(
        df(c, 1)? / 2.0,
        nonnegative(c.num(0)?)? / 2.0,
        true,
    ))
}
pub(super) fn chisq_inv(c: &mut Call) -> Result<Operand> {
    num(2.0 * gamma_quantile(df(c, 1)? / 2.0, c.num(0)?, false)?)
}
pub(super) fn chisq_inv_rt(c: &mut Call) -> Result<Operand> {
    num(2.0 * gamma_quantile(df(c, 1)? / 2.0, c.num(0)?, true)?)
}
fn f_probability(x: f64, a: f64, b: f64, upper: bool) -> f64 {
    if upper {
        beta_integral(b / 2.0, a / 2.0, b / (b + a * x))
    } else {
        beta_integral(a / 2.0, b / 2.0, a * x / (b + a * x))
    }
}
pub(super) fn f_dist(c: &mut Call) -> Result<Operand> {
    let x = nonnegative(c.num(0)?)?;
    let a = df(c, 1)?;
    let b = df(c, 2)?;
    num(if c.truth(3)? {
        f_probability(x, a, b, false)
    } else if x == 0.0 {
        beta_density(a / 2.0, b / 2.0, 0.0) * a / b
    } else {
        ((a / 2.0) * (a / b).ln() + (a / 2.0 - 1.0) * x.ln()
            - (a + b) / 2.0 * (a * x / b).ln_1p()
            - log_beta(a / 2.0, b / 2.0))
        .exp()
    })
}
pub(super) fn f_dist_rt(c: &mut Call) -> Result<Operand> {
    num(f_probability(
        nonnegative(c.num(0)?)?,
        df(c, 1)?,
        df(c, 2)?,
        true,
    ))
}
fn f_quantile(c: &Call, upper: bool) -> Result<Operand> {
    let p = probability(c.num(0)?)?;
    let a = df(c, 1)?;
    let b = df(c, 2)?;
    if p == f64::from(upper) {
        return num(0.0);
    }
    interior(p)?;
    let (p, upper) = if p > 0.5 {
        (1.0 - p, !upper)
    } else {
        (p, upper)
    };
    num(inverse(p, upper, None, |x| f_probability(x, a, b, upper))?)
}
pub(super) fn f_inv(c: &mut Call) -> Result<Operand> {
    f_quantile(c, false)
}
pub(super) fn f_inv_rt(c: &mut Call) -> Result<Operand> {
    f_quantile(c, true)
}
fn binomial(k: f64, n: f64, p: f64, cumulative: bool) -> f64 {
    if p == 0.0 {
        return f64::from(cumulative || k == 0.0);
    }
    if p == 1.0 {
        return f64::from(k == n);
    }
    if cumulative {
        if k == n {
            1.0
        } else {
            beta_integral(n - k, k + 1.0, 1.0 - p)
        }
    } else {
        (log_gamma(n + 1.0) - log_gamma(k + 1.0) - log_gamma(n - k + 1.0)
            + k * p.ln()
            + (n - k) * (-p).ln_1p())
        .exp()
    }
}
fn successes(x: f64, n: f64) -> Result<f64> {
    let k = x.trunc();
    if (0.0..=n).contains(&k) {
        Ok(k)
    } else {
        Err(Code::Number)
    }
}
pub(super) fn binom_dist(c: &mut Call) -> Result<Operand> {
    let n = nonnegative(c.num(1)?.trunc())?;
    num(binomial(
        successes(c.num(0)?, n)?,
        n,
        probability(c.num(2)?)?,
        c.truth(3)?,
    ))
}
pub(super) fn binom_dist_range(c: &mut Call) -> Result<Operand> {
    let n = nonnegative(c.num(0)?.trunc())?;
    let p = probability(c.num(1)?)?;
    let lo = successes(c.num(2)?, n)?;
    let hi = successes(c.num_or(3, lo)?, n)?;
    if lo > hi {
        return Err(Code::Number);
    }
    if lo == hi {
        return num(binomial(lo, n, p, false));
    }
    if lo > n * p {
        return num(binomial(n - lo, n, 1.0 - p, true)
            - if hi == n {
                0.0
            } else {
                binomial(n - hi - 1.0, n, 1.0 - p, true)
            });
    }
    num(binomial(hi, n, p, true)
        - if lo == 0.0 {
            0.0
        } else {
            binomial(lo - 1.0, n, p, true)
        })
}
pub(super) fn binom_inv(c: &mut Call) -> Result<Operand> {
    let n = nonnegative(c.num(0)?.trunc())?;
    let p = probability(c.num(1)?)?;
    let alpha = probability(c.num(2)?)?;
    let (mut lo, mut hi) = (0.0, n);
    while lo < hi {
        let mid = f64::midpoint(lo, hi).floor();
        if mid >= hi || mid + 1.0 == mid {
            break;
        }
        if binomial(mid, n, p, true) >= alpha {
            hi = mid;
        } else {
            lo = mid + 1.0;
        }
    }
    num(lo)
}
pub(super) fn poisson_dist(c: &mut Call) -> Result<Operand> {
    let x = nonnegative(c.num(0)?.trunc())?;
    let m = nonnegative(c.num(1)?)?;
    num(if c.truth(2)? {
        gamma_integral(x + 1.0, m, true)
    } else if m == 0.0 {
        f64::from(x == 0.0)
    } else {
        (x * m.ln() - m - log_gamma(x + 1.0)).exp()
    })
}
fn confidence(c: &Call, t: bool) -> Result<Operand> {
    let p = interior(c.num(0)?)? / 2.0;
    let sd = positive(c.num(1)?)?;
    let n = df(c, 2)?;
    if t && n == 1.0 {
        return Err(Code::DivideByZero);
    }
    let z = if t {
        student_quantile(p, n - 1.0)?
    } else {
        normal_inv(p)?
    };
    num(-sd * z / n.sqrt())
}
pub(super) fn confidence_norm(c: &mut Call) -> Result<Operand> {
    confidence(c, false)
}
pub(super) fn confidence_t(c: &mut Call) -> Result<Operand> {
    confidence(c, true)
}

fn sample(c: &Call, i: usize) -> Result<(f64, f64, f64)> {
    let a = super::stats::data(c, i)?;
    Ok((
        super::super::eval::count(a.len()),
        super::stats::mean(&a)?,
        super::stats::variance(&a, true)?,
    ))
}
pub(super) fn f_test(c: &mut Call) -> Result<Operand> {
    let (n, _, v) = sample(c, 0)?;
    let (m, _, w) = sample(c, 1)?;
    if v == 0.0 || w == 0.0 {
        return Err(Code::DivideByZero);
    }
    num(2.0
        * f_probability(v / w, n - 1.0, m - 1.0, true).min(f_probability(
            v / w,
            n - 1.0,
            m - 1.0,
            false,
        )))
}
pub(super) fn t_test(c: &mut Call) -> Result<Operand> {
    let tails = c.num(2)?.trunc();
    let kind = c.num(3)?.trunc();
    if !matches!(tails, 1.0 | 2.0) || !matches!(kind, 1.0 | 2.0 | 3.0) {
        return Err(Code::Number);
    }
    let (t, v) = if kind == 1.0 {
        let a = c.grid(0).to_array(c.book)?;
        let b = c.grid(1).to_array(c.book)?;
        if a.values.len() != b.values.len() {
            return Err(Code::NotAvailable);
        }
        let mut diffs = Vec::new();
        for (x, y) in a.values.iter().zip(&b.values) {
            match (x, y) {
                (crate::Value::Number(x), crate::Value::Number(y)) => diffs.push(x - y),
                (crate::Value::Error(e), _) | (_, crate::Value::Error(e)) => return Err(*e),
                _ => {}
            }
        }
        let n = super::super::eval::count(diffs.len());
        let variance = super::stats::variance(&diffs, true)?;
        if variance == 0.0 {
            return Err(Code::DivideByZero);
        }
        (super::stats::mean(&diffs)? / (variance / n).sqrt(), n - 1.0)
    } else {
        let (n, m1, v1) = sample(c, 0)?;
        let (m, m2, v2) = sample(c, 1)?;
        let a = v1 / n;
        let b = v2 / m;
        if a + b == 0.0 {
            return Err(Code::DivideByZero);
        }
        if kind == 2.0 {
            let df = n + m - 2.0;
            let pooled = ((n - 1.0) * v1 + (m - 1.0) * v2) / df;
            ((m1 - m2) / (pooled * (1.0 / n + 1.0 / m)).sqrt(), df)
        } else {
            (
                (m1 - m2) / (a + b).sqrt(),
                (a + b).powi(2) / (a * a / (n - 1.0) + b * b / (m - 1.0)),
            )
        }
    };
    num(tails * student_tail(t.abs(), v))
}
pub(super) fn chisq_test(c: &mut Call) -> Result<Operand> {
    let a = c.grid(0).to_array(c.book)?;
    let b = c.grid(1).to_array(c.book)?;
    if (a.rows, a.cols) != (b.rows, b.cols) || a.values.len() == 1 {
        return Err(Code::NotAvailable);
    }
    let df = if a.rows == 1 || a.cols == 1 {
        a.values.len() - 1
    } else {
        (a.rows - 1) * (a.cols - 1)
    };
    let mut statistic = 0.0;
    for (x, y) in a.values.iter().zip(&b.values) {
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
pub(super) fn z_test(c: &mut Call) -> Result<Operand> {
    let a = super::stats::data(c, 0)?;
    if a.is_empty() {
        return Err(Code::NotAvailable);
    }
    let sd = if c.has(2) {
        c.num(2)?
    } else {
        super::stats::variance(&a, true)?.sqrt()
    };
    if sd == 0.0 {
        return Err(Code::DivideByZero);
    }
    num(normal(
        (c.num(1)? - super::stats::mean(&a)?) * super::super::eval::count(a.len()).sqrt() / sd,
    ))
}
pub(super) fn negbinom_dist(c: &mut Call) -> Result<Operand> {
    let failures = nonnegative(c.num(0)?.trunc())?;
    let successes = positive(c.num(1)?.trunc())?;
    let p = probability(c.num(2)?)?;
    num(if c.truth(3)? {
        beta_integral(successes, failures + 1.0, p)
    } else if p == 1.0 {
        f64::from(failures == 0.0)
    } else if p == 0.0 {
        0.0
    } else {
        (log_gamma(failures + successes) - log_gamma(successes) - log_gamma(failures + 1.0)
            + successes * p.ln()
            + failures * (-p).ln_1p())
        .exp()
    })
}
fn log_combin(n: f64, k: f64) -> f64 {
    log_gamma(n + 1.0) - log_gamma(k + 1.0) - log_gamma(n - k + 1.0)
}
pub(super) fn hypgeom_dist(c: &mut Call) -> Result<Operand> {
    let pop = positive(c.num(3)?.trunc())?;
    let draws = successes(c.num(1)?, pop)?;
    let red = successes(c.num(2)?, pop)?;
    let k = successes(c.num(0)?, draws.min(red))?;
    let low = (draws + red - pop).max(0.0);
    if k < low {
        return Err(Code::Number);
    }
    let log_denom = log_combin(pop, draws);
    let mass = |i| (log_combin(red, i) + log_combin(pop - red, draws - i) - log_denom).exp();
    if !c.truth(4)? {
        return num(mass(k));
    }
    let mode = ((draws + 1.0) * (red + 1.0) / (pop + 2.0))
        .floor()
        .clamp(low, k);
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
    while i < k {
        term *= (red - i) * (draws - i) / ((i + 1.0) * (pop - red - draws + i + 1.0));
        if term <= sum * f64::EPSILON || i + 1.0 == i {
            break;
        }
        sum += term;
        i += 1.0;
    }
    num(sum.min(1.0))
}
pub(super) fn permut(c: &mut Call) -> Result<Operand> {
    let n = positive(c.num(0)?.trunc())?;
    let k = successes(c.num(1)?, n)?;
    let mut value = 1.0;
    let mut i = 0.0;
    while i < k {
        value *= n - i;
        if !value.is_finite() {
            return Err(Code::Number);
        }
        i += 1.0;
    }
    num(value)
}
pub(super) fn permutationa(c: &mut Call) -> Result<Operand> {
    num(nonnegative(c.num(0)?.trunc())?.powf(nonnegative(c.num(1)?.trunc())?))
}

pub(super) fn normsdist(c: &mut Call) -> Result<Operand> {
    num(normal(c.num(0)?))
}
pub(super) fn lognormdist(c: &mut Call) -> Result<Operand> {
    c.args.push(Operand::Value(crate::Value::Bool(true)));
    lognorm_dist(c)
}
pub(super) fn betadist(c: &mut Call) -> Result<Operand> {
    c.args.insert(3, Operand::Value(crate::Value::Bool(true)));
    beta_dist(c)
}
pub(super) fn tdist(c: &mut Call) -> Result<Operand> {
    let tails = c.num(2)?.trunc();
    if !matches!(tails, 1.0 | 2.0) {
        return Err(Code::Number);
    }
    num(tails * student_tail(nonnegative(c.num(0)?)?, df(c, 1)?))
}
pub(super) fn negbinomdist(c: &mut Call) -> Result<Operand> {
    c.args.push(Operand::Value(crate::Value::Bool(false)));
    negbinom_dist(c)
}
pub(super) fn hypgeomdist(c: &mut Call) -> Result<Operand> {
    c.args.push(Operand::Value(crate::Value::Bool(false)));
    hypgeom_dist(c)
}
