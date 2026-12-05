//! Integer-order Bessel functions. Compute the low orders from convergent
//! series or the large-argument expansion, then recur in the stable direction.
use super::{Call, Operand, Result, num};
use crate::FormulaError as Code;
use std::f64::consts::PI;

#[derive(Clone, Copy, PartialEq, Eq)]
enum Kind {
    J,
    Y,
    I,
    K,
}
const EULER: f64 = 0.577_215_664_901_532_9;

fn large(x: f64, n: i32, kind: Kind) -> f64 {
    let mu = f64::from(4 * n * n);
    let mut term = 1.0;
    let (mut even, mut odd, mut modified) = (1.0, 0.0, 1.0);
    for k in 1..100 {
        let next = term * (mu - f64::from((2 * k - 1) * (2 * k - 1))) / (f64::from(8 * k) * x);
        if next.abs() > term.abs() {
            break;
        }
        term = next;
        match k % 4 {
            0 => even += term,
            1 => odd += term,
            2 => even -= term,
            _ => odd -= term,
        }
        modified += if kind == Kind::I && k % 2 == 1 {
            -term
        } else {
            term
        };
        if term.abs() < 1e-18 {
            break;
        }
    }
    let phase = x - (f64::from(n) / 2.0 + 0.25) * PI;
    match kind {
        Kind::J => (2.0 / (PI * x)).sqrt() * (even * phase.cos() - odd * phase.sin()),
        Kind::Y => (2.0 / (PI * x)).sqrt() * (even * phase.sin() + odd * phase.cos()),
        Kind::I => ((x - 0.5 * (2.0 * PI * x).ln()).exp()) * modified,
        Kind::K => (PI / (2.0 * x)).sqrt() * (-x).exp() * modified,
    }
}

fn series(x: f64, n: i32, modified: bool) -> f64 {
    if x == 0.0 {
        return f64::from(n == 0);
    }
    let mut term = 1.0;
    for i in 1..=n {
        term *= x / (2.0 * f64::from(i));
    }
    let ratio = if modified {
        0.25 * x * x
    } else {
        -0.25 * x * x
    };
    let mut sum = term;
    for k in 1..=10000 {
        term *= ratio / (f64::from(k) * f64::from(n + k));
        sum += term;
        if term.abs() <= sum.abs() * f64::EPSILON {
            break;
        }
    }
    sum
}
fn base(x: f64, order: i32, kind: Kind) -> f64 {
    if x >= 16.0 {
        return large(x, order, kind);
    }
    if matches!(kind, Kind::J | Kind::I) {
        return series(x, order, kind == Kind::I);
    }
    if kind == Kind::K && x > 2.0 {
        // K_n(x) = integral exp(-x cosh(t)) cosh(nt) dt. The
        // integrand is even and decays double-exponentially.
        let mut s = 0.5 * (-x).exp();
        for step in 1..=256 {
            let t = f64::from(step) / 16.0;
            let term = (-x * t.cosh()).exp() * (f64::from(order) * t).cosh();
            s += term;
            if term < s * 1e-18 {
                break;
            }
        }
        return s / 16.0;
    }
    let modified = kind == Kind::K;
    let z = if modified { x * x / 4.0 } else { -x * x / 4.0 };
    let (mut term, mut harmonic, mut sum, mut derivative) = (1.0, 0.0, 0.0, 0.0);
    for step in 1..=128 {
        let step = f64::from(step);
        harmonic += 1.0 / step;
        term *= z / (step * step);
        sum += term * harmonic;
        derivative += 2.0 * step * term * harmonic / x;
        if term.abs() < 1e-18 {
            break;
        }
    }
    let log = (x / 2.0).ln() + EULER;
    let zero_order = series(x, 0, modified);
    let first_order = series(x, 1, modified);
    match (kind, order) {
        (Kind::Y, 0) => 2.0 / PI * (log * zero_order - sum),
        (Kind::Y, _) => 2.0 / PI * (log * first_order - zero_order / x + derivative),
        (Kind::K, 0) => sum - log * zero_order,
        _ => zero_order / x + log * first_order - derivative,
    }
}
fn bessel(c: &Call, kind: Kind) -> Result<Operand> {
    let arg = c.num(0)?;
    let order = c.num(1)?.trunc();
    if !(0.0..=100_000.0).contains(&order) || arg <= 0.0 && matches!(kind, Kind::Y | Kind::K) {
        return Err(Code::Number);
    }
    let n = order as i32;
    let x = arg.abs();
    let sign = if arg < 0.0 && n % 2 == 1 { -1.0 } else { 1.0 };
    if n <= 1 {
        return num(sign * base(x, n, kind));
    }
    if x == 0.0 {
        return num(0.0);
    }
    if kind == Kind::I && x < 512.0 || kind == Kind::J && x * x < 4.0 * (order + 1.0) {
        return num(sign * series(x, n, kind == Kind::I));
    }
    if kind == Kind::J && order > x || kind == Kind::I && order > 1.0 {
        let start =
            n.max(x.min(100_000.0) as i32) + 32 + (8.0 * (order + x).sqrt()).min(10000.0) as i32;
        let (mut upper, mut current, mut target) = (0.0, 1.0, 0.0);
        for k in (1..=start).rev() {
            let lower =
                2.0 * f64::from(k) / x * current + if kind == Kind::I { upper } else { -upper };
            upper = current;
            current = lower;
            if k == n {
                target = upper;
            }
            if current.abs() > 1e100 {
                upper *= 1e-100;
                current *= 1e-100;
                target *= 1e-100;
            }
        }
        let normalized = if current.abs() > upper.abs() {
            target / current * base(x, 0, kind)
        } else {
            target / upper * base(x, 1, kind)
        };
        return num(sign * normalized);
    }
    let mut previous = base(x, 0, kind);
    let mut current = base(x, 1, kind);
    for k in 1..n {
        let next =
            2.0 * f64::from(k) / x * current + if kind == Kind::K { previous } else { -previous };
        previous = current;
        current = next;
    }
    num(sign * current)
}
pub(super) fn besselj(c: &mut Call) -> Result<Operand> {
    bessel(c, Kind::J)
}
pub(super) fn bessely(c: &mut Call) -> Result<Operand> {
    bessel(c, Kind::Y)
}
pub(super) fn besseli(c: &mut Call) -> Result<Operand> {
    bessel(c, Kind::I)
}
pub(super) fn besselk(c: &mut Call) -> Result<Operand> {
    bessel(c, Kind::K)
}
