//! Numbers as decimal digits, rounded as people round: to 15 significant digits first (what a
//! double holds for certain), then half away from zero. So 2.675 rounds to 2.68, as Sheets
//! shows it, though the double is a little under 2.675.

/// A number that is not negative, as `0.d₁d₂d₃… × 10^point`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct Digits {
    /// No leading or trailing zeros; empty for zero.
    digits: Vec<u8>,
    /// How many digits come before the decimal point (zero or negative for a number below 0.1).
    point: i32,
}

impl Digits {
    pub(crate) fn new(x: f64) -> Self {
        let x = x.abs();
        if x == 0.0 || !x.is_finite() {
            return Self {
                digits: Vec::new(),
                point: 0,
            };
        }
        let text = format!("{x:.14e}");
        let (mantissa, exponent) = text.split_once('e').unwrap_or((&text, "0"));
        let mut digits: Vec<u8> = mantissa
            .bytes()
            .filter(u8::is_ascii_digit)
            .map(|b| b - b'0')
            .collect();
        while digits.last() == Some(&0) {
            digits.pop();
        }
        Self {
            digits,
            point: exponent.parse::<i32>().unwrap_or(0) + 1,
        }
    }

    pub(crate) fn is_zero(&self) -> bool {
        self.digits.is_empty()
    }

    /// The power of ten of the first digit: 2 for 123, -1 for 0.5. Zero for zero.
    pub(crate) fn exponent(&self) -> i32 {
        if self.is_zero() { 0 } else { self.point - 1 }
    }

    /// The same digits, times `10^shift`.
    pub(crate) fn shifted(&self, shift: i32) -> Self {
        Self {
            digits: self.digits.clone(),
            point: if self.is_zero() {
                0
            } else {
                self.point + shift
            },
        }
    }

    /// Rounded to `decimals` places: the whole part's digits (empty for none) and exactly
    /// `decimals` digits after the point.
    pub(crate) fn fixed(&self, decimals: usize) -> (String, String) {
        let decimals_i = i32::try_from(decimals).unwrap_or(i32::MAX / 2);
        let mut digits = self.digits.clone();
        let mut point = self.point;
        let keep = point + decimals_i;
        if keep < 0 {
            digits.clear();
            point = 0;
        } else {
            let keep = usize::try_from(keep).unwrap_or(0);
            if keep < digits.len() {
                let up = digits[keep] >= 5;
                digits.truncate(keep);
                if up {
                    let mut i = keep;
                    loop {
                        if i == 0 {
                            digits.insert(0, 1);
                            point += 1;
                            break;
                        }
                        i -= 1;
                        if digits[i] == 9 {
                            digits[i] = 0;
                        } else {
                            digits[i] += 1;
                            break;
                        }
                    }
                }
            }
        }
        while digits.last() == Some(&0) {
            digits.pop();
        }
        let digit = |i: i32| -> char {
            usize::try_from(i)
                .ok()
                .and_then(|i| digits.get(i))
                .map_or('0', |&d| char::from(b'0' + d))
        };
        let whole: String = if digits.is_empty() {
            String::new()
        } else {
            (0..point).map(digit).collect()
        };
        let fraction: String = (point..point + decimals_i).map(digit).collect();
        (whole, fraction)
    }
}

/// Sheets' automatic format: up to 10 significant digits (all of a whole number's), and in
/// scientific notation from 10^15 up and below 10^-9.
pub(crate) fn general(n: f64) -> String {
    if !n.is_finite() {
        return "#NUM!".into();
    }
    let digits = Digits::new(n);
    if digits.is_zero() {
        return "0".into();
    }
    let sign = if n < 0.0 { "-" } else { "" };
    let exponent = digits.exponent();
    if !(-9..15).contains(&exponent) {
        return format!("{sign}{}", scientific(&digits, 5));
    }
    let decimals = usize::try_from(9 - exponent).unwrap_or(0);
    let (whole, fraction) = digits.fixed(decimals);
    let fraction = fraction.trim_end_matches('0');
    let whole = if whole.is_empty() { "0" } else { &whole };
    if fraction.is_empty() {
        format!("{sign}{whole}")
    } else {
        format!("{sign}{whole}.{fraction}")
    }
}

/// `d.ddddE+xx`, with up to `decimals` digits after the point, trailing zeros dropped.
fn scientific(digits: &Digits, decimals: usize) -> String {
    let mut exponent = digits.exponent();
    let (mut whole, mut fraction) = digits.shifted(-exponent).fixed(decimals);
    if whole.len() > 1 {
        exponent += 1;
        (whole, fraction) = digits.shifted(-exponent).fixed(decimals);
    }
    let fraction = fraction.trim_end_matches('0');
    let sign = if exponent < 0 { '-' } else { '+' };
    let point = if fraction.is_empty() { "" } else { "." };
    format!("{whole}{point}{fraction}E{sign}{:02}", exponent.abs())
}

/// A number as the formula bar shows one: up to 15 significant digits, never in scientific
/// notation unless it is very large or small.
pub(crate) fn plain(n: f64) -> String {
    let digits = Digits::new(n);
    if digits.is_zero() {
        return "0".into();
    }
    let exponent = digits.exponent();
    if !(-20..21).contains(&exponent) {
        return general(n);
    }
    let sign = if n < 0.0 { "-" } else { "" };
    let decimals = usize::try_from(14 - exponent).unwrap_or(0);
    let (whole, fraction) = digits.fixed(decimals);
    let fraction = fraction.trim_end_matches('0');
    let whole = if whole.is_empty() { "0" } else { &whole };
    if fraction.is_empty() {
        format!("{sign}{whole}")
    } else {
        format!("{sign}{whole}.{fraction}")
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rounding_is_half_away_from_zero_on_what_was_meant() {
        let fixed = |x: f64, d| Digits::new(x).fixed(d);
        assert_eq!(fixed(2.675, 2), ("2".into(), "68".into()));
        assert_eq!(fixed(1.005, 2), ("1".into(), "01".into()));
        assert_eq!(fixed(0.5, 0), ("1".into(), String::new()));
        assert_eq!(fixed(0.4, 0), (String::new(), String::new()));
        assert_eq!(fixed(9.999, 2), ("10".into(), "00".into()));
        assert_eq!(fixed(0.001, 2), (String::new(), "00".into()));
        assert_eq!(fixed(0.005, 2), (String::new(), "01".into()));
        assert_eq!(fixed(1234.5, 0), ("1235".into(), String::new()));
        assert_eq!(fixed(1e20, 1), ("100000000000000000000".into(), "0".into()));
        assert_eq!(fixed(0.1 + 0.2, 20).1, "30000000000000000000");
    }

    #[test]
    fn the_automatic_format_is_sheets_general() {
        for (n, shown) in [
            (0.0, "0"),
            (-0.0, "0"),
            (1.0, "1"),
            (-1.5, "-1.5"),
            (1234.5, "1234.5"),
            (1.0 / 3.0, "0.3333333333"),
            (10.0 / 3.0, "3.333333333"),
            (2.0 / 3.0, "0.6666666667"),
            (1.0 / 7000.0, "0.0001428571429"),
            (0.1 + 0.2, "0.3"),
            (123_456_789_012.0, "123456789012"),
            (12_345_678_901.5, "12345678902"),
            (999_999_999_999_999.0, "999999999999999"),
            (1e15, "1E+15"),
            (1_234_567_890_123_456.0, "1.23457E+15"),
            (-2.5e20, "-2.5E+20"),
            (0.000_000_001, "0.000000001"),
            (1.5e-10, "1.5E-10"),
            (9.999_999_999_9, "10"),
            (1e300, "1E+300"),
        ] {
            assert_eq!(general(n), shown, "{n}");
        }
    }

    #[test]
    fn the_formula_bar_shows_15_digits() {
        assert_eq!(plain(0.1 + 0.2), "0.3");
        assert_eq!(plain(12.000_000_000_000_002), "12");
        assert_eq!(plain(1234.5), "1234.5");
        assert_eq!(plain(-0.12), "-0.12");
        assert_eq!(plain(1e20), "100000000000000000000");
    }
}
