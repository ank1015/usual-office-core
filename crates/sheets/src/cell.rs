//! A cell's address, and the value its input stands for.

use std::cmp::Ordering;
use std::sync::Arc;

use serde::{Deserialize, Serialize};

use crate::Error;

/// Zero-allocation case-insensitive text comparison matching `x.to_lowercase().cmp(&y.to_lowercase())`.
#[inline]
pub(crate) fn cmp_lower(x: &str, y: &str) -> Ordering {
    if x.is_ascii() && y.is_ascii() {
        for (a, b) in x.bytes().zip(y.bytes()) {
            let ord = a.to_ascii_lowercase().cmp(&b.to_ascii_lowercase());
            if ord.is_ne() {
                return ord;
            }
        }
        return x.len().cmp(&y.len());
    }
    x.chars()
        .flat_map(char::to_lowercase)
        .cmp(y.chars().flat_map(char::to_lowercase))
}

/// Zero-allocation case-insensitive equality matching `x.to_lowercase() == y.to_lowercase()`.
#[inline]
pub(crate) fn eq_lower(x: &str, y: &str) -> bool {
    if x.is_ascii() && y.is_ascii() {
        return x.eq_ignore_ascii_case(y);
    }
    cmp_lower(x, y).is_eq()
}

/// Maximum rows in a sheet: the same as Excel's, so that any workbook it opens fits.
pub const MAX_ROWS: u32 = 1_048_576;
/// Maximum columns in a sheet (A to XFD): the same as Excel's.
pub const MAX_COLS: u32 = 16_384;
/// Characters in one cell's input: the same as Excel's.
pub const MAX_INPUT_LEN: usize = 32_767;

pub(crate) fn check_input_length(input: &str) -> Result<(), Error> {
    if input.len() > MAX_INPUT_LEN {
        let len = input.chars().count();
        if len > MAX_INPUT_LEN {
            return Err(Error::InputTooLong { len });
        }
    }
    Ok(())
}

/// Where a cell is: its row and column, both from 0. `A1` is row 0, column 0.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
pub struct CellRef {
    #[serde(deserialize_with = "crate::op::whole_number")]
    pub row: u32,
    #[serde(deserialize_with = "crate::op::whole_number")]
    pub col: u32,
}

impl CellRef {
    /// A cell, if it is inside a sheet.
    ///
    /// # Errors
    ///
    /// [`Error::OutOfBounds`] when the row or column is past the sheet's last.
    pub fn new(row: u32, col: u32) -> Result<Self, Error> {
        if row >= MAX_ROWS || col >= MAX_COLS {
            return Err(Error::OutOfBounds { row, col });
        }
        Ok(Self { row, col })
    }

    /// Its address as people write it, such as `B3`.
    pub fn to_a1(self) -> String {
        format!("{}{}", column_name(self.col), self.row + 1)
    }

    /// The cell an address such as `B3` names. Letters may be of either case.
    ///
    /// # Errors
    ///
    /// [`Error::InvalidAddress`] when it is not an address, [`Error::OutOfBounds`] when it is
    /// past the sheet's last row or column.
    pub fn from_a1(address: &str) -> Result<Self, Error> {
        let invalid = || Error::InvalidAddress(address.to_owned());
        let split = address
            .find(|c: char| c.is_ascii_digit())
            .ok_or_else(invalid)?;
        let (letters, digits) = address.split_at(split);
        if letters.is_empty()
            || letters.len() > 3
            || !letters.chars().all(|c| c.is_ascii_alphabetic())
            || !digits.chars().all(|c| c.is_ascii_digit())
            || digits.starts_with('0')
        {
            return Err(invalid());
        }
        let col = letters.chars().fold(0u32, |n, c| {
            n * 26 + (c.to_ascii_uppercase() as u32 - 'A' as u32 + 1)
        }) - 1;
        let row = digits.parse::<u32>().map_err(|_| invalid())? - 1;
        Self::new(row, col)
    }
}

/// The letters of a column: 0 is `A`, 25 is `Z`, 26 is `AA`.
pub fn column_name(col: u32) -> String {
    let mut n = col + 1;
    let mut letters = Vec::new();
    while n > 0 {
        let rem = (n - 1) % 26;
        letters.push(char::from(b'A' + rem as u8));
        n = (n - 1) / 26;
    }
    letters.iter().rev().collect()
}

/// What a cell's input stands for.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(tag = "type", content = "value", rename_all = "camelCase")]
pub enum Value {
    Number(f64),
    Text(
        #[cfg_attr(feature = "tsify", tsify(type = "string"))]
        #[cfg_attr(feature = "schema", schemars(with = "String"))]
        Arc<str>,
    ),
    Bool(bool),
    Empty,
    Error(FormulaError),
}

impl Value {
    fn from_json_str(raw: &str) -> Result<Self, serde_json::Error> {
        let obj = usual_base::de::scan_object(raw)?;
        let kind = obj
            .kind()
            .ok_or_else(|| usual_base::de::missing_field("type"))?;
        match kind.as_str() {
            "number" => usual_base::de_map!(
                obj,
                Self,
                deny("type"),
                { req "value" => value: f64 },
                Self::Number(value)
            ),
            "text" => usual_base::de_map!(
                obj,
                Self,
                deny("type"),
                { req "value" => value: String },
                Self::Text(Arc::from(value))
            ),
            "bool" => usual_base::de_map!(
                obj,
                Self,
                deny("type"),
                { req "value" => value: bool },
                Self::Bool(value)
            ),
            "empty" => usual_base::de_map!(obj, Self, deny("type"), {}, Self::Empty),
            "error" => usual_base::de_map!(
                obj,
                Self,
                deny("type"),
                { req "value" => value: FormulaError },
                Self::Error(value)
            ),
            other => Err(serde::de::Error::unknown_variant(
                other,
                &["number", "text", "bool", "empty", "error"],
            )),
        }
    }
}

impl<'de> Deserialize<'de> for Value {
    fn deserialize<D: serde::Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        usual_base::de::from_raw(d, Self::from_json_str)
    }
}

/// The error a formula evaluates to (not a refusal to apply an operation).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(type_prefix = "Sheet"))]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
pub enum FormulaError {
    #[serde(rename = "#NULL!")]
    Null,
    #[serde(rename = "#DIV/0!")]
    DivideByZero,
    #[serde(rename = "#VALUE!", alias = "#ERROR!")]
    Value,
    #[serde(rename = "#REF!")]
    Reference,
    #[serde(rename = "#NAME?")]
    Name,
    #[serde(rename = "#N/A")]
    NotAvailable,
    #[serde(rename = "#NUM!")]
    Number,
    #[serde(rename = "#SPILL!")]
    Spill,
    #[serde(rename = "#CALC!")]
    Calc,
}

impl Value {
    /// Parses a literal `Arc<str>` input, reusing the same `Arc<str>` allocation when the input
    /// is plain text.
    pub(crate) fn parse_arc(input: &Arc<str>) -> Option<Self> {
        let s: &str = input;
        if let Some(text) = s.strip_prefix('\'') {
            return Some(Self::Text(Arc::from(text)));
        }
        let raw = s.as_bytes();
        let trimmed = if !raw.is_empty()
            && (b'!'..=b'~').contains(&raw[0])
            && (b'!'..=b'~').contains(&raw[raw.len() - 1])
        {
            s
        } else {
            s.trim()
        };
        if trimmed.is_empty() {
            return None;
        }
        if let Some(n) = parse_fast_int(trimmed.as_bytes()) {
            return Some(Self::Number(n));
        }
        if trimmed.eq_ignore_ascii_case("true") {
            return Some(Self::Bool(true));
        }
        if trimmed.eq_ignore_ascii_case("false") {
            return Some(Self::Bool(false));
        }
        if is_decimal(trimmed)
            && let Ok(n) = trimmed.parse::<f64>()
            && n.is_finite()
        {
            return Some(Self::Number(n));
        }
        Some(Self::Text(Arc::clone(input)))
    }

    /// The value of a literal input. Formulas are evaluated by the workbook. `None` for an empty one, which is no cell.
    ///
    /// A number is written in decimal, with an optional sign, point and exponent: `inf` and
    /// `NaN` are text, as they are to people.
    pub fn parse(input: &str) -> Option<Self> {
        if let Some(text) = input.strip_prefix('\'') {
            return Some(Self::Text(Arc::from(text)));
        }
        let raw = input.as_bytes();
        let trimmed = if !raw.is_empty()
            && (b'!'..=b'~').contains(&raw[0])
            && (b'!'..=b'~').contains(&raw[raw.len() - 1])
        {
            input
        } else {
            input.trim()
        };
        if trimmed.is_empty() {
            return None;
        }
        if let Some(n) = parse_fast_int(trimmed.as_bytes()) {
            return Some(Self::Number(n));
        }
        if trimmed.eq_ignore_ascii_case("true") {
            return Some(Self::Bool(true));
        }
        if trimmed.eq_ignore_ascii_case("false") {
            return Some(Self::Bool(false));
        }
        if is_decimal(trimmed)
            && let Ok(n) = trimmed.parse::<f64>()
            && n.is_finite()
        {
            return Some(Self::Number(n));
        }
        Some(Self::Text(Arc::from(input)))
    }
}

/// Fast path for exact ASCII integers (up to 15 digits, exact in IEEE-754 `f64`).
#[inline]
fn parse_fast_int(bytes: &[u8]) -> Option<f64> {
    let (neg, digits) = match bytes.first()? {
        b'-' => (true, &bytes[1..]),
        b'+' => (false, &bytes[1..]),
        _ => (false, bytes),
    };
    if digits.is_empty() || digits.len() > 15 {
        return None;
    }
    let mut acc: u64 = 0;
    for &b in digits {
        if !b.is_ascii_digit() {
            return None;
        }
        acc = acc * 10 + u64::from(b - b'0');
    }
    #[allow(clippy::cast_precision_loss)]
    let value = acc as f64;
    Some(if neg { -value } else { value })
}

pub(crate) fn is_decimal(s: &str) -> bool {
    let bytes = s.as_bytes();
    let mut i = 0;
    if matches!(bytes.first(), Some(b'+' | b'-')) {
        i += 1;
    }
    let mut digits = false;
    let mut point = false;
    while i < bytes.len() {
        match bytes[i] {
            b'0'..=b'9' => digits = true,
            b'.' if !point => point = true,
            b'e' | b'E' => {
                if !digits {
                    return false;
                }
                i += 1;
                if matches!(bytes.get(i), Some(b'+' | b'-')) {
                    i += 1;
                }
                let exp_start = i;
                while i < bytes.len() {
                    if !bytes[i].is_ascii_digit() {
                        return false;
                    }
                    i += 1;
                }
                return i > exp_start;
            }
            _ => return false,
        }
        i += 1;
    }
    digits
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn addresses_go_both_ways() {
        for (address, row, col) in [
            ("A1", 0, 0),
            ("Z1", 0, 25),
            ("AA1", 0, 26),
            ("AZ10", 9, 51),
            ("XFD1048576", MAX_ROWS - 1, MAX_COLS - 1),
        ] {
            let cell = CellRef::from_a1(address).unwrap();
            assert_eq!((cell.row, cell.col), (row, col), "{address}");
            assert_eq!(cell.to_a1(), address);
        }
        assert_eq!(CellRef::from_a1("b3").unwrap().to_a1(), "B3");
    }

    #[test]
    fn what_is_not_an_address_is_refused() {
        for address in ["", "A", "1", "A0", "A01", "1A", "A-1", "ABCD1", "A1B"] {
            assert!(
                matches!(CellRef::from_a1(address), Err(Error::InvalidAddress(_))),
                "{address}"
            );
        }
        assert!(matches!(
            CellRef::from_a1("XFE1"),
            Err(Error::OutOfBounds { .. })
        ));
        assert!(matches!(
            CellRef::from_a1("A1048577"),
            Err(Error::OutOfBounds { .. })
        ));
    }

    #[test]
    fn inputs_are_numbers_text_or_booleans() {
        assert_eq!(Value::parse(""), None);
        assert_eq!(Value::parse("   "), None);
        assert_eq!(Value::parse("42"), Some(Value::Number(42.0)));
        assert_eq!(Value::parse(" -1.5e3 "), Some(Value::Number(-1500.0)));
        assert_eq!(Value::parse(".5"), Some(Value::Number(0.5)));
        assert_eq!(Value::parse("TRUE"), Some(Value::Bool(true)));
        assert_eq!(Value::parse("false"), Some(Value::Bool(false)));
        for text in ["inf", "NaN", "1e", "1.2.3", "12abc", "-", "1e400", "=1+2"] {
            assert_eq!(Value::parse(text), Some(Value::Text(text.into())), "{text}");
        }
    }
}
