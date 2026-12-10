//! A cell's address, and the value its input stands for.

use std::borrow::{Borrow, Cow};
use std::fmt;
use std::ops::Deref;

use serde::{Deserialize, Serialize};

use crate::Error;

#[cfg(target_pointer_width = "32")]
const CELL_STR_INLINE_CAP: usize = 14;
#[cfg(not(target_pointer_width = "32"))]
const CELL_STR_INLINE_CAP: usize = 22;

/// Compact cell input string: stores short inputs inline (zero heap allocation) and spills
/// longer inputs to a slim `Box<str>` with no spare capacity word.
#[derive(Clone)]
pub(crate) enum CellStr {
    Inline {
        len: u8,
        buf: [u8; CELL_STR_INLINE_CAP],
    },
    Heap(Box<str>),
}

impl CellStr {
    #[inline]
    pub(crate) fn as_bytes(&self) -> &[u8] {
        match self {
            Self::Inline { len, buf } => &buf[..usize::from(*len)],
            Self::Heap(s) => s.as_bytes(),
        }
    }

    #[inline]
    pub(crate) fn is_formula(&self) -> bool {
        self.as_bytes().first() == Some(&b'=')
    }

    #[inline]
    pub(crate) fn as_str(&self) -> &str {
        match self {
            Self::Inline { len, buf } => {
                std::str::from_utf8(&buf[..usize::from(*len)]).expect("CellStr is valid UTF-8")
            }
            Self::Heap(s) => s,
        }
    }

    #[inline]
    pub(crate) fn to_string_owned(&self) -> String {
        self.as_str().to_owned()
    }
}

impl Deref for CellStr {
    type Target = str;

    #[inline]
    fn deref(&self) -> &str {
        self.as_str()
    }
}

impl AsRef<str> for CellStr {
    #[inline]
    fn as_ref(&self) -> &str {
        self.as_str()
    }
}

impl Borrow<str> for CellStr {
    #[inline]
    fn borrow(&self) -> &str {
        self.as_str()
    }
}

impl From<&str> for CellStr {
    #[inline]
    fn from(s: &str) -> Self {
        if s.len() <= CELL_STR_INLINE_CAP {
            let mut buf = [0u8; CELL_STR_INLINE_CAP];
            buf[..s.len()].copy_from_slice(s.as_bytes());
            #[allow(clippy::cast_possible_truncation)]
            Self::Inline {
                len: s.len() as u8,
                buf,
            }
        } else {
            Self::Heap(Box::from(s))
        }
    }
}

impl From<String> for CellStr {
    #[inline]
    fn from(s: String) -> Self {
        if s.len() <= CELL_STR_INLINE_CAP {
            Self::from(s.as_str())
        } else {
            Self::Heap(s.into_boxed_str())
        }
    }
}

impl From<Cow<'_, str>> for CellStr {
    #[inline]
    fn from(s: Cow<'_, str>) -> Self {
        match s {
            Cow::Borrowed(b) => Self::from(b),
            Cow::Owned(o) => Self::from(o),
        }
    }
}

impl PartialEq for CellStr {
    #[inline]
    fn eq(&self, other: &Self) -> bool {
        self.as_str() == other.as_str()
    }
}

impl Eq for CellStr {}

impl PartialEq<str> for CellStr {
    #[inline]
    fn eq(&self, other: &str) -> bool {
        self.as_str() == other
    }
}

impl PartialEq<&str> for CellStr {
    #[inline]
    fn eq(&self, other: &&str) -> bool {
        self.as_str() == *other
    }
}

impl PartialEq<String> for CellStr {
    #[inline]
    fn eq(&self, other: &String) -> bool {
        self.as_str() == other.as_str()
    }
}

impl fmt::Debug for CellStr {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        fmt::Debug::fmt(self.as_str(), f)
    }
}

impl fmt::Display for CellStr {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.as_str())
    }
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
    Text(String),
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
                Self::Text(value)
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
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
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
    /// Fast path parsing a stored `CellStr` without UTF-8 validation for plain integers.
    #[inline]
    pub(crate) fn parse_cell(input: &CellStr) -> Option<Self> {
        if let Some(n) = parse_fast_int(input.as_bytes()) {
            return Some(Self::Number(n));
        }
        Self::parse(input.as_str())
    }

    /// The value of a literal input. Formulas are evaluated by the workbook. `None` for an empty one, which is no cell.
    ///
    /// A number is written in decimal, with an optional sign, point and exponent: `inf` and
    /// `NaN` are text, as they are to people.
    pub fn parse(input: &str) -> Option<Self> {
        if let Some(text) = input.strip_prefix('\'') {
            return Some(Self::Text(text.to_owned()));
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
        Some(Self::Text(input.to_owned()))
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
