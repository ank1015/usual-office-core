//! Small rules shared by every part: caller ids, names, numbers, colours, UTF-16 lengths and
//! base64.

use crate::error::{Error, Result};

/// A caller-supplied id: 1–64 characters of `A–Z a–z 0–9 _ -` (README).
pub fn check_id(id: &str) -> Result<()> {
    if id.is_empty()
        || id.len() > 64
        || !id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
    {
        return Err(Error::invalid(format!(
            "{id:?} is not an id: 1 to 64 characters of A-Z, a-z, 0-9, _ and -"
        )));
    }
    Ok(())
}

/// Whether a byte can be part of a caller-supplied id.
pub fn is_id_byte(b: u8) -> bool {
    b.is_ascii_alphanumeric() || b == b'_' || b == b'-'
}

/// Length in UTF-16 code units, as JavaScript's `length` counts characters.
pub fn utf16_len(s: &str) -> usize {
    if s.is_ascii() {
        s.len()
    } else {
        s.chars().map(char::len_utf16).sum()
    }
}

/// A name: white space trimmed, then 1 to `max` characters.
pub fn check_name(name: &str, max: usize, what: &str) -> Result<String> {
    let name = name.trim();
    let len = utf16_len(name);
    if len == 0 || len > max {
        return Err(Error::invalid(format!(
            "a {what} is 1 to {max} characters, not {len}"
        )));
    }
    Ok(name.to_owned())
}

/// Text of 1 to `max` characters, kept as written.
pub fn check_text_len(text: &str, max: usize, what: &str) -> Result<()> {
    let len = utf16_len(text);
    if len == 0 || len > max {
        return Err(Error::invalid(format!(
            "a {what} is 1 to {max} characters, not {len}"
        )));
    }
    Ok(())
}

/// `text` cut from its end so that, with `suffix`, it is at most `max` characters.
pub fn fit_with_suffix(text: &str, suffix: &str, max: usize) -> String {
    let room = max.saturating_sub(utf16_len(suffix));
    let mut out = String::new();
    let mut used = 0;
    for c in text.chars() {
        if used + c.len_utf16() > room {
            break;
        }
        used += c.len_utf16();
        out.push(c);
    }
    out.push_str(suffix);
    out
}

/// Case-insensitive equality, as names are compared.
pub fn same_name(a: &str, b: &str) -> bool {
    if a.is_ascii() && b.is_ascii() {
        a.eq_ignore_ascii_case(b)
    } else {
        a.to_lowercase() == b.to_lowercase()
    }
}

/// A finite number within a range, rounded to 0.01, with −0 as 0.
pub fn coordinate(value: f64, min: f64, max: f64, what: &str) -> Result<f64> {
    if !value.is_finite() || value < min || value > max {
        return Err(Error::invalid(format!(
            "{what} must be a number from {min} to {max}"
        )));
    }
    Ok(round2(value))
}

pub fn round2(value: f64) -> f64 {
    let rounded = (value * 100.0).round() / 100.0;
    if rounded == 0.0 { 0.0 } else { rounded }
}

/// A rotation in degrees brought into (−180, 180], rounded to 0.01.
pub fn rotation(value: f64) -> Result<f64> {
    if !value.is_finite() {
        return Err(Error::invalid("rotation must be a finite number"));
    }
    let mut r = round2(value % 360.0);
    if r <= -180.0 {
        r += 360.0;
    } else if r > 180.0 {
        r -= 360.0;
    }
    Ok(round2(r))
}

/// `#rrggbb` in either case, read back in lowercase.
pub fn colour_rgb(value: &str) -> Result<String> {
    let ok = value.len() == 7
        && value.starts_with('#')
        && value[1..].bytes().all(|b| b.is_ascii_hexdigit());
    if !ok {
        return Err(Error::invalid(format!(
            "{value:?} is not a colour written #rrggbb"
        )));
    }
    Ok(value.to_ascii_lowercase())
}

/// A time: a whole number of milliseconds since the epoch, finite and not negative.
pub fn check_time(at: f64) -> Result<u64> {
    if !at.is_finite() || at < 0.0 || at.fract() != 0.0 || at > 9_007_199_254_740_991.0 {
        return Err(Error::invalid(
            "a time is a whole number of milliseconds, 0 or more",
        ));
    }
    #[allow(clippy::cast_sign_loss)]
    Ok(at as u64)
}

/// Serializes a whole number without a fraction, so files read `120`, not `120.0`.
#[allow(clippy::trivially_copy_pass_by_ref)]
pub fn num<S: serde::Serializer>(value: &f64, s: S) -> std::result::Result<S::Ok, S::Error> {
    if value.fract() == 0.0 && value.abs() < 9_007_199_254_740_992.0 {
        #[allow(clippy::cast_possible_truncation)]
        s.serialize_i64(*value as i64)
    } else {
        s.serialize_f64(*value)
    }
}

#[allow(clippy::trivially_copy_pass_by_ref)]
pub fn is_zero(value: &f64) -> bool {
    *value == 0.0
}

#[allow(clippy::trivially_copy_pass_by_ref)]
pub fn is_false(value: &bool) -> bool {
    !*value
}

const BASE64: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

pub fn base64_encode(bytes: &[u8]) -> String {
    let mut out = String::with_capacity(bytes.len().div_ceil(3) * 4);
    for chunk in bytes.chunks(3) {
        let b = [
            chunk[0],
            chunk.get(1).copied().unwrap_or(0),
            chunk.get(2).copied().unwrap_or(0),
        ];
        let n = (u32::from(b[0]) << 16) | (u32::from(b[1]) << 8) | u32::from(b[2]);
        out.push(BASE64[(n >> 18) as usize & 63] as char);
        out.push(BASE64[(n >> 12) as usize & 63] as char);
        out.push(if chunk.len() > 1 {
            BASE64[(n >> 6) as usize & 63] as char
        } else {
            '='
        });
        out.push(if chunk.len() > 2 {
            BASE64[n as usize & 63] as char
        } else {
            '='
        });
    }
    out
}

pub fn base64_decode(text: &str) -> Option<Vec<u8>> {
    fn value(c: u8) -> Option<u32> {
        Some(u32::from(match c {
            b'A'..=b'Z' => c - b'A',
            b'a'..=b'z' => c - b'a' + 26,
            b'0'..=b'9' => c - b'0' + 52,
            b'+' => 62,
            b'/' => 63,
            _ => return None,
        }))
    }
    let text = text.trim_end_matches('=').as_bytes();
    if text.len() % 4 == 1 {
        return None;
    }
    let mut out = Vec::with_capacity(text.len() * 3 / 4);
    for chunk in text.chunks(4) {
        let mut n = 0u32;
        for (i, &c) in chunk.iter().enumerate() {
            n |= value(c)? << (18 - 6 * i);
        }
        out.push((n >> 16) as u8);
        if chunk.len() > 2 {
            out.push((n >> 8) as u8);
        }
        if chunk.len() > 3 {
            out.push(n as u8);
        }
    }
    Some(out)
}

/// A JSON error's message without `serde_json`'s " at line … column …" (the text it was read
/// from is not the caller's: a `Value` gave none).
pub fn json_message(e: &serde_json::Error) -> String {
    let text = e.to_string();
    if e.line() == 0 {
        return text;
    }
    match text.rfind(" at line ") {
        Some(at) => text[..at].to_owned(),
        None => text,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn base64_round_trips() {
        for len in 0..10 {
            let bytes: Vec<u8> = (0..len)
                .map(|i: u8| i.wrapping_mul(37).wrapping_add(5))
                .collect();
            assert_eq!(base64_decode(&base64_encode(&bytes)), Some(bytes));
        }
        assert_eq!(base64_encode(b"Man"), "TWFu");
        assert_eq!(base64_encode(b"Ma"), "TWE=");
    }

    #[test]
    fn rotations_wrap() {
        assert_eq!(rotation(270.0).unwrap(), -90.0);
        assert_eq!(rotation(-180.0).unwrap(), 180.0);
        assert_eq!(rotation(-0.0).unwrap(), 0.0);
        assert_eq!(rotation(540.0).unwrap(), 180.0);
    }

    #[test]
    fn names_fit() {
        assert_eq!(fit_with_suffix("abcdef", " copy", 8), "abc copy");
    }
}
