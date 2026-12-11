//! Small rules shared by every part: caller ids, names, numbers, colours, UTF-16 lengths and
//! base64. Foundational helpers are re-exported from `usual-base`.

use crate::error::{Error, Result};

pub use usual_base::asset::{base64 as base64_encode, from_base64 as base64_decode};
pub use usual_base::color::colour_rgb;
pub use usual_base::validate::{
    check_id, check_time_ms as check_time, is_id_byte, json_message, same_name, utf16_len,
};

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

#[cfg(test)]
mod tests {
    use super::*;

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
