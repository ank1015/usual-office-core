//! Excel represents complex numbers as text, with an i or j unit.

use crate::{FormulaError as Code, Value};

use super::super::super::eval::{number_text, text};
use super::{Call, Operand, Result, num};

#[derive(Clone, Copy)]
struct Complex {
    real: f64,
    imaginary: f64,
    unit: Option<char>,
}

impl Complex {
    fn parse(value: Value) -> Result<Self> {
        if matches!(value, Value::Bool(_)) {
            return Err(Code::Value);
        }
        let written = text(value)?;
        let written = written.trim();
        if written.is_empty() {
            return Ok(Self {
                real: 0.0,
                imaginary: 0.0,
                unit: None,
            });
        }
        let Some(unit) = written
            .chars()
            .last()
            .filter(|unit| matches!(unit, 'i' | 'j'))
        else {
            let real = coefficient(written)?;
            return Ok(Self {
                real,
                imaginary: 0.0,
                unit: None,
            });
        };
        let parts = &written[..written.len() - 1];
        let split = parts
            .as_bytes()
            .windows(2)
            .position(|pair| !matches!(pair[0], b'e' | b'E') && matches!(pair[1], b'+' | b'-'))
            .map_or(0, |at| at + 1);
        let (real, imaginary) = parts.split_at(split);
        let real = if real.is_empty() {
            0.0
        } else {
            coefficient(real)?
        };
        let imaginary = match imaginary {
            "" | "+" => 1.0,
            "-" => -1.0,
            s => coefficient(s)?,
        };
        Ok(Self {
            real,
            imaginary,
            unit: Some(unit),
        })
    }

    fn operand(self) -> Result<Operand> {
        let Self {
            real,
            imaginary,
            unit,
        } = self;
        if !real.is_finite() || !imaginary.is_finite() {
            return Err(Code::Number);
        }
        let mut output = if real == 0.0 && imaginary != 0.0 {
            String::new()
        } else {
            number_text(real)
        };
        if imaginary != 0.0 {
            if imaginary < 0.0 {
                output.push('-');
            } else if real != 0.0 {
                output.push('+');
            }
            if !imaginary.abs().total_cmp(&1.0).is_eq() {
                output.push_str(&number_text(imaginary.abs()));
            }
            output.push(unit.unwrap_or('i'));
        }
        Ok(Operand::Value(Value::Text(output.into())))
    }

    fn with(self, real: f64, imaginary: f64) -> Self {
        Self {
            real,
            imaginary,
            unit: self.unit,
        }
    }

    fn match_unit(self, rhs: Self) -> Result<Self> {
        if self.unit.is_some() && rhs.unit.is_some() && self.unit != rhs.unit {
            return Err(Code::Value);
        }
        Ok(Self {
            unit: self.unit.or(rhs.unit),
            ..self
        })
    }

    fn sum(self, rhs: Self) -> Result<Self> {
        Ok(self
            .match_unit(rhs)?
            .with(self.real + rhs.real, self.imaginary + rhs.imaginary))
    }

    fn product(self, rhs: Self) -> Result<Self> {
        Ok(self.match_unit(rhs)?.with(
            self.real.mul_add(rhs.real, -self.imaginary * rhs.imaginary),
            self.real.mul_add(rhs.imaginary, self.imaginary * rhs.real),
        ))
    }

    fn divide(self, rhs: Self) -> Result<Self> {
        let value = self.match_unit(rhs)?;
        let scale = rhs.real.abs().max(rhs.imaginary.abs());
        if scale == 0.0 {
            return Err(Code::Number);
        }
        let (c, d) = (rhs.real / scale, rhs.imaginary / scale);
        let divisor = c.mul_add(c, d * d);
        let (a, b) = (self.real / scale, self.imaginary / scale);
        Ok(value.with(
            a.mul_add(c, b * d) / divisor,
            b.mul_add(c, -a * d) / divisor,
        ))
    }

    fn reciprocal(self) -> Result<Self> {
        self.with(1.0, 0.0).divide(self)
    }

    fn abs(self) -> f64 {
        self.real.hypot(self.imaginary)
    }

    fn angle(self) -> f64 {
        self.imaginary.atan2(self.real)
    }

    fn polar(self, radius: f64, angle: f64) -> Self {
        let (sin, cos) = angle.sin_cos();
        self.with(radius * cos, radius * sin)
    }

    fn sin(self) -> Self {
        self.with(
            self.real.sin() * self.imaginary.cosh(),
            self.real.cos() * self.imaginary.sinh(),
        )
    }

    fn cos(self) -> Self {
        self.with(
            self.real.cos() * self.imaginary.cosh(),
            -self.real.sin() * self.imaginary.sinh(),
        )
    }

    fn sinh(self) -> Self {
        self.with(
            self.real.sinh() * self.imaginary.cos(),
            self.real.cosh() * self.imaginary.sin(),
        )
    }

    fn cosh(self) -> Self {
        self.with(
            self.real.cosh() * self.imaginary.cos(),
            self.real.sinh() * self.imaginary.sin(),
        )
    }

    fn logarithm(self, scale: f64) -> Result<Self> {
        let radius = self.abs();
        if radius == 0.0 {
            return Err(Code::Number);
        }
        Ok(self.with(radius.ln() / scale, self.angle() / scale))
    }

    fn sqrt(self) -> Self {
        let radius = self.abs();
        if radius == 0.0 {
            return self;
        }
        let component = radius.sqrt() * (0.5 * (1.0 + self.real.abs() / radius)).sqrt();
        if self.real >= 0.0 {
            self.with(component, self.imaginary / (2.0 * component))
        } else {
            self.with(
                self.imaginary.abs() / (2.0 * component),
                component.copysign(self.imaginary),
            )
        }
    }
}

fn coefficient(text: &str) -> Result<f64> {
    text.parse::<f64>()
        .ok()
        .filter(|n| n.is_finite())
        .ok_or(Code::Number)
}

pub(in crate::formula::functions) fn complex(call: &mut Call) -> Result<Operand> {
    let unit = if call.has(2) {
        match call.text(2)?.as_str() {
            "i" => Some('i'),
            "j" => Some('j'),
            _ => return Err(Code::Value),
        }
    } else {
        None
    };
    Complex {
        real: call.num(0)?,
        imaginary: call.num(1)?,
        unit,
    }
    .operand()
}

macro_rules! complex_functions {
    ($($name:ident: $operation:expr),+ $(,)?) => {
        $(pub(in crate::formula::functions) fn $name(call: &mut Call) -> Result<Operand> {
            let z = Complex::parse(call.value(0))?;
            ($operation)(z)
        })+
    };
}

complex_functions! {
    imreal: |z: Complex| num(z.real),
    imaginary: |z: Complex| num(z.imaginary),
    imabs: |z: Complex| num(z.abs()),
    imargument: |z: Complex| if z.abs() == 0.0 { Err(Code::DivideByZero) } else { num(z.angle()) },
    imconjugate: |z: Complex| z.with(z.real, -z.imaginary).operand(),
    imsin: |z: Complex| z.sin().operand(),
    imcos: |z: Complex| z.cos().operand(),
    imtan: |z: Complex| z.sin().divide(z.cos())?.operand(),
    imcot: |z: Complex| z.cos().divide(z.sin())?.operand(),
    imsec: |z: Complex| z.cos().reciprocal()?.operand(),
    imcsc: |z: Complex| z.sin().reciprocal()?.operand(),
    imsinh: |z: Complex| z.sinh().operand(),
    imcosh: |z: Complex| z.cosh().operand(),
    imsech: |z: Complex| z.cosh().reciprocal()?.operand(),
    imcsch: |z: Complex| z.sinh().reciprocal()?.operand(),
    imexp: |z: Complex| z.polar(z.real.exp(), z.imaginary).operand(),
    imln: |z: Complex| z.logarithm(1.0)?.operand(),
    imlog10: |z: Complex| z.logarithm(std::f64::consts::LN_10)?.operand(),
    imlog2: |z: Complex| z.logarithm(std::f64::consts::LN_2)?.operand(),
    imsqrt: |z: Complex| z.sqrt().operand(),
}

pub(in crate::formula::functions) fn imdiv(call: &mut Call) -> Result<Operand> {
    Complex::parse(call.value(0))?
        .divide(Complex::parse(call.value(1))?)?
        .operand()
}

pub(in crate::formula::functions) fn imsub(call: &mut Call) -> Result<Operand> {
    let rhs = Complex::parse(call.value(1))?;
    Complex::parse(call.value(0))?
        .sum(rhs.with(-rhs.real, -rhs.imaginary))?
        .operand()
}

pub(in crate::formula::functions) fn impower(call: &mut Call) -> Result<Operand> {
    let z = Complex::parse(call.value(0))?;
    let n = call.num(1)?;
    if z.imaginary == 0.0 && (z.real >= 0.0 || n.fract() == 0.0) {
        return z.with(z.real.powf(n), 0.0).operand();
    }
    z.polar(z.abs().powf(n), z.angle() * n).operand()
}

fn fold(
    call: &Call,
    initial: f64,
    operation: fn(Complex, Complex) -> Result<Complex>,
) -> Result<Operand> {
    let mut total = Complex {
        real: initial,
        imaginary: 0.0,
        unit: None,
    };
    for grid in call.grids(0) {
        grid.visit_values(call.book, |value| {
            total = operation(total, Complex::parse(value.clone())?)?;
            Ok(())
        })?;
    }
    total.operand()
}

pub(in crate::formula::functions) fn imsum(call: &mut Call) -> Result<Operand> {
    fold(call, 0.0, Complex::sum)
}

pub(in crate::formula::functions) fn improduct(call: &mut Call) -> Result<Operand> {
    fold(call, 1.0, Complex::product)
}
