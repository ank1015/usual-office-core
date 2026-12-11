//! Stateless asset validation, SHA-256 hashing, and direct JS `Uint8Array` helpers.
//!
//! Page-wide asset sharing across split per-engine WASM modules lives in JS
//! (`packages/core/src/assets.ts`) so no WASM module retains process-global mutable asset state.
use usual_base::ImageFormat;
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
extern "C" {
    #[wasm_bindgen(js_name = Uint8Array, typescript_type = "Uint8Array")]
    pub type JsUint8Array;

    #[wasm_bindgen(constructor, js_class = Uint8Array)]
    fn new(bytes: &[u8]) -> JsUint8Array;
}

/// Copies a Rust byte slice directly into a JS `Uint8Array` in 1 copy (zero intermediate `Vec<u8>`).
#[inline]
pub(crate) fn slice_to_uint8_array(slice: &[u8]) -> JsUint8Array {
    JsUint8Array::new(slice)
}

/// Validates an optional image format (and 4 MB size limit) and returns the bytes' lowercase hex
/// SHA-256 asset ID.
pub(crate) fn validate_and_hash(bytes: &[u8], format: Option<&str>) -> Result<String, JsError> {
    if let Some(format) = format {
        let Some(format) = ImageFormat::from_name(format) else {
            return Err(crate::wire_code("invalid_value", "not an image format"));
        };
        if bytes.len() > 4 * 1024 * 1024 || !format.accepts(bytes) {
            return Err(crate::wire_code(
                "invalid_value",
                "the bytes are not a picture of that format, up to 4 MB",
            ));
        }
    }
    Ok(usual_base::asset::id(bytes))
}

/// Unpacks a contiguous packed binary buffer `(data, lengths)` into an [`usual_base::Assets`] set.
#[cfg(any(feature = "docs", feature = "sheets"))]
pub(crate) fn assets_from_packed(
    data: &[u8],
    lengths: &[u32],
) -> Result<usual_base::Assets, JsError> {
    let parts = usual_base::asset::split_packed(data, lengths).map_err(crate::wire_error)?;
    let mut store = usual_base::Assets::default();
    for part in parts {
        store.add(&part);
    }
    Ok(store)
}

/// Validates an optional image format (`png`, `jpeg`, …; up to 4 MB) and returns the bytes'
/// lowercase hex SHA-256 asset ID without retaining any bytes in WASM memory.
///
/// # Errors
///
/// When `format` is given and is unknown, or the bytes are not a valid image of that format.
#[wasm_bindgen(js_name = hashAsset)]
#[allow(
    clippy::needless_pass_by_value,
    reason = "wasm-bindgen passes optional JS strings by value"
)]
pub fn hash_asset(bytes: &[u8], format: Option<String>) -> Result<String, JsError> {
    validate_and_hash(bytes, format.as_deref())
}
