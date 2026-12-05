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
fn polynomial(x: f64, coefficients: &[f64]) -> f64 {
    coefficients
        .iter()
        .rev()
        .fold(0.0, |value, c| value * x + c)
}

// Low-order approximations retain the rounding of Excel's engineering functions.
fn small_base(x: f64, order: i32, kind: Kind) -> Option<f64> {
    let y = x * x;
    let p = |c: &[f64]| polynomial(y, c);
    if kind == Kind::J && x < 8.0 {
        return Some(if order == 0 {
            p(&[
                57_568_490_574.0,
                -13_362_590_354.0,
                651_619_640.7,
                -11_214_424.18,
                77_392.330_17,
                -184.905_245_6,
            ]) / p(&[
                57_568_490_411.0,
                1_029_532_985.0,
                9_494_680.718,
                59_272.648_53,
                267.853_271_2,
                1.0,
            ])
        } else {
            x * p(&[
                72_362_614_232.0,
                -7_895_059_235.0,
                242_396_853.1,
                -2_972_611.439,
                15_704.482_60,
                -30.160_366_06,
            ]) / p(&[
                144_725_228_442.0,
                2_300_535_178.0,
                18_583_304.74,
                99_447.433_94,
                376.999_139_7,
                1.0,
            ])
        });
    }
    if kind == Kind::Y && x < 8.0 {
        let j = small_base(x, order, Kind::J)?;
        // This rounded 2/pi is part of the rational approximation.
        let scale = 636_619_772.0 / 1e9;
        return Some(if order == 0 {
            p(&[
                -2_957_821_389.0,
                7_062_834_065.0,
                -512_359_803.6,
                10_879_881.29,
                -86_327.927_57,
                228.462_273_3,
            ]) / p(&[
                40_076_544_269.0,
                745_249_964.8,
                7_189_466.438,
                47_447.264_70,
                226.103_024_4,
                1.0,
            ]) + scale * j * x.ln()
        } else {
            x * p(&[
                -4_900_604_943_000.0,
                1_275_274_390_000.0,
                -51_534_381_390.0,
                734_926_455.1,
                -4_237_922.726,
                8_511.937_935,
            ]) / p(&[
                24_995_805_700_000.0,
                424_441_966_400.0,
                3_733_650_367.0,
                22_459_040.02,
                102_042.605,
                354.963_288_5,
                1.0,
            ]) + scale * (j * x.ln() - 1.0 / x)
        });
    }
    small_modified(x, order, kind)
}

fn small_modified(x: f64, order: i32, kind: Kind) -> Option<f64> {
    if kind == Kind::I && x < 3.75 {
        let z = (x / 3.75).powi(2);
        return Some(if order == 0 {
            polynomial(
                z,
                &[
                    1.0,
                    3.515_622_9,
                    3.089_942_4,
                    1.206_749_2,
                    0.265_973_2,
                    0.036_076_8,
                    0.004_581_3,
                ],
            )
        } else {
            x * polynomial(
                z,
                &[
                    0.5,
                    0.878_905_94,
                    0.514_988_69,
                    0.150_849_34,
                    0.026_587_33,
                    0.003_015_32,
                    0.000_324_11,
                ],
            )
        });
    }
    if kind == Kind::K && x <= 2.0 {
        let z = x * x / 4.0;
        let log_i = (x / 2.0).ln() * small_base(x, order, Kind::I)?;
        return Some(if order == 0 {
            polynomial(
                z,
                &[
                    -0.577_215_66,
                    0.422_784_20,
                    0.230_697_56,
                    0.034_885_90,
                    0.002_626_98,
                    0.000_107_50,
                    0.000_007_40,
                ],
            ) - log_i
        } else {
            polynomial(
                z,
                &[
                    1.0,
                    0.154_431_44,
                    -0.672_785_79,
                    -0.181_568_97,
                    -0.019_194_02,
                    -0.001_104_04,
                    -0.000_046_86,
                ],
            ) / x
                + log_i
        });
    }
    None
}

// Miller's downward recurrence for J when its order exceeds its argument.
// Normalise with J0 + 2*(J2 + J4 + ...) = 1.
fn downward_j(x: f64, n: i32) -> f64 {
    let start = 2 * n.midpoint((40.0 * f64::from(n)).sqrt() as i32);
    let (mut above, mut current, mut answer, mut sum) = (0.0, 1.0, 0.0, 0.0);
    for k in (1..=start).rev() {
        let next = (2.0 * f64::from(k) / x) * current - above;
        above = current;
        current = next;
        if current.abs() > 1e10 {
            current *= 1e-10;
            above *= 1e-10;
            answer *= 1e-10;
            sum *= 1e-10;
        }
        if k % 2 == 1 {
            sum += current;
        }
        if k == n {
            answer = above;
        }
    }
    answer / (2.0 * sum - current)
}
fn base(x: f64, order: i32, kind: Kind) -> f64 {
    if let Some(value) = small_base(x, order, kind) {
        return value;
    }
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
    if kind == Kind::J && x <= order {
        return num(sign * downward_j(x, n));
    }
    if kind == Kind::I && x < 512.0 {
        return num(sign * series(x, n, kind == Kind::I));
    }
    if kind == Kind::I {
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
