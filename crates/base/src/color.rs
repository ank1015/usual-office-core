//! Hex colour validation and normalization (`#rrggbb`), shared across engines.

use crate::{Error, Result};

/// Whether `color` is a six-digit hex colour `#rrggbb` in either case.
pub fn valid_color(color: &str) -> bool {
    color
        .strip_prefix('#')
        .is_some_and(|hex| hex.len() == 6 && hex.bytes().all(|b| b.is_ascii_hexdigit()))
}

/// Checks `#rrggbb` and lowercases it in place.
///
/// # Errors
///
/// Returns `invalid_value` if `color` is not `#rrggbb`.
pub fn normalize_color(color: &mut str) -> Result<()> {
    if !valid_color(color) {
        return Err(Error::invalid("a colour must be written as #rrggbb"));
    }
    color.make_ascii_lowercase();
    Ok(())
}

/// Checks `#rrggbb` in either case and returns it lowercased.
///
/// # Errors
///
/// Returns `invalid_value` if `value` is not `#rrggbb`.
pub fn colour_rgb(value: &str) -> Result<String> {
    if !valid_color(value) {
        return Err(Error::invalid(format!(
            "{value:?} is not a colour written #rrggbb"
        )));
    }
    Ok(value.to_ascii_lowercase())
}
