//! Shared identifier, name, UTF-16 length, timestamp, comment, and JSON error helpers.

use crate::{Error, Result};

/// Longest author name accepted in comments.
pub const MAX_COMMENT_AUTHOR_LEN: usize = 256;
/// Longest comment text accepted in docs and sheets.
pub const MAX_COMMENT_TEXT_LEN: usize = 32_767;

/// Length in UTF-16 code units, matching JavaScript's `string.length`.
pub fn utf16_len(s: &str) -> usize {
    if s.is_ascii() {
        s.len()
    } else {
        s.chars().map(char::len_utf16).sum()
    }
}

/// Case-insensitive name comparison.
pub fn same_name(a: &str, b: &str) -> bool {
    if a.is_ascii() && b.is_ascii() {
        a.eq_ignore_ascii_case(b)
    } else {
        a.to_lowercase() == b.to_lowercase()
    }
}

/// Whether a byte can appear in a strict ASCII identifier (`A-Z`, `a-z`, `0-9`, `_`, `-`).
pub const fn is_id_byte(b: u8) -> bool {
    b.is_ascii_alphanumeric() || b == b'_' || b == b'-'
}

/// Validates a strict caller-supplied identifier: 1 to 64 ASCII bytes of `A-Z a-z 0-9 _ -`.
///
/// # Errors
///
/// Returns `invalid_value` when `id` violates the identifier rules.
pub fn check_id(id: &str) -> Result<()> {
    if id.is_empty() || id.len() > 64 || !id.bytes().all(is_id_byte) {
        return Err(Error::invalid(format!(
            "{id:?} is not an id: 1 to 64 characters of A-Z, a-z, 0-9, _ and -"
        )));
    }
    Ok(())
}

/// Whether `id` is a non-empty, non-whitespace-only identifier up to `max` characters (used by
/// document and spreadsheet engines).
pub fn is_valid_id(id: &str, max: usize) -> bool {
    !id.trim().is_empty() && id.chars().count() <= max
}

/// Whether `at` is a finite, non-negative timestamp in milliseconds since 1970.
pub fn check_time(at: f64) -> bool {
    at.is_finite() && at >= 0.0
}

/// Validates a whole-number millisecond timestamp `0..=2^53 - 1` (JavaScript safe integer range).
///
/// # Errors
///
/// Returns `invalid_value` if `at` is not a whole non-negative safe integer.
pub fn check_time_ms(at: f64) -> Result<u64> {
    if !at.is_finite() || at < 0.0 || at.fract() != 0.0 || at > 9_007_199_254_740_991.0 {
        return Err(Error::invalid(
            "a time is a whole number of milliseconds, 0 or more",
        ));
    }
    #[allow(clippy::cast_sign_loss)]
    Ok(at as u64)
}

/// Strips `serde_json`'s trailing `" at line ... column ..."` suffix when reporting caller errors.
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

/// Common comment message validation shared by docs and sheets.
///
/// # Errors
///
/// Returns a static error reason string when author, text, or time is invalid.
pub fn check_comment_message(
    author: Option<&str>,
    text: &str,
    at: f64,
    too_long_message: &'static str,
) -> std::result::Result<(), &'static str> {
    if let Some(author) = author
        && (author.trim().is_empty() || author.chars().count() > MAX_COMMENT_AUTHOR_LEN)
    {
        return Err("a comment's author is 1 to 256 characters");
    }
    if text.trim().is_empty() {
        return Err("a comment's text is empty");
    }
    if text.chars().count() > MAX_COMMENT_TEXT_LEN {
        return Err(too_long_message);
    }
    if !check_time(at) {
        return Err("a comment's time is milliseconds since 1970, not negative");
    }
    Ok(())
}
