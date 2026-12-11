//! Base conversions, bit operations and scientific functions as Excel takes their arguments.

mod complex;
mod units;

pub(super) use complex::*;
pub(super) use units::convert;

use crate::{FormulaError as Code, Value};

use super::{Call, Operand, Result, num};

const DIGITS: usize = 10;
const MAX_BIT_WORD: u64 = (1 << 48) - 1;

#[derive(Clone, Copy)]
struct Base(u32, u32);

const BINARY: Base = Base(2, 10);
const OCTAL: Base = Base(8, 30);
const HEX: Base = Base(16, 40);

fn exact_int(n: u64) -> f64 {
    // All operands are below 2^53. Each u32 component converts exactly.
    f64::from((n >> 32) as u32).mul_add(4_294_967_296.0, f64::from(n as u32))
}

impl Base {
    fn parse(self, text: &str) -> Result<i64> {
        if text.is_empty() || text.len() > DIGITS || !text.chars().all(|ch| ch.is_digit(self.0)) {
            return Err(Code::Number);
        }
        let unsigned = i64::from_str_radix(text, self.0).map_err(|_| Code::Number)?;
        Ok(if unsigned >= 1 << (self.1 - 1) {
            unsigned - (1 << self.1)
        } else {
            unsigned
        })
    }

    fn format(self, n: i64, call: &Call) -> Result<Operand> {
        let half = 1 << (self.1 - 1);
        if !(-half..half).contains(&n) {
            return Err(Code::Number);
        }
        let unsigned = if n < 0 { n + (half << 1) } else { n };
        let digits = match self.0 {
            2 => format!("{unsigned:b}"),
            8 => format!("{unsigned:o}"),
            _ => format!("{unsigned:X}"),
        };
        let minimum = if n < 0 || !call.has(1) {
            digits.len()
        } else {
            let width = call.num(1)?.trunc();
            if !(1.0..=10.0).contains(&width) {
                return Err(Code::Number);
            }
            usize::try_from(width as i32).map_err(|_| Code::Number)?
        };
        if minimum < digits.len() {
            return Err(Code::Number);
        }
        Ok(Operand::Value(Value::Text(
            format!("{digits:0>minimum$}").into(),
        )))
    }
}

fn base_conversion(call: &Call, from: Option<Base>, to: Option<Base>) -> Result<Operand> {
    let n = if let Some(base) = from {
        base.parse(&call.text(0)?)?
    } else {
        let raw = call.num(0)?.trunc();
        if !(-549_755_813_888.0..549_755_813_888.0).contains(&raw) {
            return Err(Code::Number);
        }
        raw as i64
    };
    if let Some(base) = to {
        base.format(n, call)
    } else {
        num(exact_int(n.unsigned_abs()).copysign(if n < 0 { -1.0 } else { 1.0 }))
    }
}

macro_rules! conversions {
    ($($name:ident: $from:expr => $to:expr),+ $(,)?) => {
        $(pub(super) fn $name(call: &mut Call) -> Result<Operand> {
            base_conversion(call, $from, $to)
        })+
    };
}

conversions! {
    bin2dec: Some(BINARY) => None,
    bin2hex: Some(BINARY) => Some(HEX),
    bin2oct: Some(BINARY) => Some(OCTAL),
    dec2bin: None => Some(BINARY),
    dec2hex: None => Some(HEX),
    dec2oct: None => Some(OCTAL),
    hex2bin: Some(HEX) => Some(BINARY),
    hex2dec: Some(HEX) => None,
    hex2oct: Some(HEX) => Some(OCTAL),
    oct2bin: Some(OCTAL) => Some(BINARY),
    oct2dec: Some(OCTAL) => None,
    oct2hex: Some(OCTAL) => Some(HEX),
}

fn bit_word(n: f64) -> Result<u64> {
    if !(0.0..=exact_int(MAX_BIT_WORD)).contains(&n) || n.fract() != 0.0 {
        return Err(Code::Number);
    }
    Ok((n as i64).unsigned_abs())
}

pub(super) fn bitand(call: &mut Call) -> Result<Operand> {
    num(exact_int(bit_word(call.num(0)?)? & bit_word(call.num(1)?)?))
}

pub(super) fn bitor(call: &mut Call) -> Result<Operand> {
    num(exact_int(bit_word(call.num(0)?)? | bit_word(call.num(1)?)?))
}

pub(super) fn bitxor(call: &mut Call) -> Result<Operand> {
    num(exact_int(bit_word(call.num(0)?)? ^ bit_word(call.num(1)?)?))
}

fn shift(call: &Call, direction: f64) -> Result<Operand> {
    let number = bit_word(call.num(0)?)?;
    let amount = call.num(1)? * direction;
    if !(-53.0..=53.0).contains(&amount) {
        return Err(Code::Number);
    }
    let bits = (amount as i32).unsigned_abs();
    let result = if amount < 0.0 {
        number >> bits
    } else {
        if number > MAX_BIT_WORD >> bits {
            return Err(Code::Number);
        }
        number << bits
    };
    num(exact_int(result))
}

pub(super) fn bitlshift(call: &mut Call) -> Result<Operand> {
    shift(call, 1.0)
}

pub(super) fn bitrshift(call: &mut Call) -> Result<Operand> {
    shift(call, -1.0)
}

pub(super) fn delta(call: &mut Call) -> Result<Operand> {
    num(f64::from(
        call.num(0)?
            .partial_cmp(&call.num_or(1, 0.0)?)
            .is_some_and(std::cmp::Ordering::is_eq),
    ))
}

pub(super) fn gestep(call: &mut Call) -> Result<Operand> {
    num(f64::from(call.num(0)? >= call.num_or(1, 0.0)?))
}

// For x < 1 the alternating power series converges rapidly. For the upper tail,
// evaluate the incomplete gamma continued fraction directly to avoid cancellation.
pub(super) fn error_tail(x: f64) -> f64 {
    if x >= 27.3 {
        return 0.0;
    }
    let t = x * x;
    if x < 1.0 {
        return 1.0 - erf_value(x);
    }
    let mut denominator = t + 0.5;
    let mut numerator_update = 1e300_f64;
    let mut denominator_update = denominator.recip();
    let mut fraction = denominator_update;
    for step in 1..=200 {
        let k = f64::from(step);
        let coefficient = -k * (k - 0.5);
        denominator += 2.0;
        denominator_update = coefficient.mul_add(denominator_update, denominator).recip();
        numerator_update = denominator + coefficient / numerator_update;
        let factor = numerator_update * denominator_update;
        fraction *= factor;
        if (factor - 1.0).abs() <= 2.0 * f64::EPSILON {
            break;
        }
    }
    x * (-t).exp() * std::f64::consts::FRAC_2_SQRT_PI * 0.5 * fraction
}

pub(super) fn erf_value(x: f64) -> f64 {
    if x.abs() < 1.0 {
        let t = x * x;
        let mut term = x;
        let mut sum = x;
        for k in 1..21 {
            term *= -t / f64::from(k);
            sum += term / f64::from(2 * k + 1);
        }
        return std::f64::consts::FRAC_2_SQRT_PI * sum;
    }
    (1.0 - error_tail(x.abs())).copysign(x)
}

pub(super) fn erf(call: &mut Call) -> Result<Operand> {
    let lo = call.num(0)?;
    if !call.has(1) {
        return num(erf_value(lo));
    }
    let hi = call.num(1)?;
    let result = if lo >= 1.0 && hi >= 1.0 {
        error_tail(lo) - error_tail(hi)
    } else if lo <= -1.0 && hi <= -1.0 {
        error_tail(-hi) - error_tail(-lo)
    } else {
        erf_value(hi) - erf_value(lo)
    };
    num(result)
}

pub(super) fn erfc(call: &mut Call) -> Result<Operand> {
    let x = call.num(0)?;
    let tail = error_tail(x.abs());
    num(if x < 0.0 { 2.0 - tail } else { tail })
}
