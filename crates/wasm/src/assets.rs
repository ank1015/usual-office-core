//! The picture bytes this page was given, by asset ID (CHANGE-ASSET-001). Each document and
//! workbook keeps the bytes its content names; the page keeps every asset any of them was
//! given, so that a copy opened from JSON without the bytes, or an operation naming bytes added
//! first, finds them. An ID is the bytes' SHA-256, so one asset is the same bytes everywhere.
use std::cell::RefCell;
use usual_base::{Assets, FxHashSet, ImageFormat};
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

thread_local! {
    static PAGE: RefCell<Assets> = RefCell::new(Assets::default());
}

/// Keeps what a document or workbook was given for every later copy.
pub(crate) fn share(assets: &Assets) {
    PAGE.with(|page| page.borrow_mut().extend(assets));
}

/// Keeps bytes for every later copy, by their SHA-256.
pub(crate) fn keep(bytes: &[u8]) {
    PAGE.with(|page| {
        page.borrow_mut().add(bytes);
    });
}

/// The bytes of an asset the page was given, for an operation naming them (CHANGE-ASSET-003).
pub(crate) fn page_bytes(id: &str) -> Option<Vec<u8>> {
    PAGE.with(|page| page.borrow().get(id).map(<[u8]>::to_vec))
}

/// Returns a subset of page assets for `ids` not already in `held`, sharing `Arc<[u8]>` without
/// re-hashing or duplicating bytes.
pub(crate) fn subset_for_ids<'a>(ids: impl IntoIterator<Item = &'a str>, held: &Assets) -> Assets {
    PAGE.with(|page| page.borrow().subset_missing(ids, held))
}

/// The assets the JSON names that the page keeps and `held` does not yet, sharing `Arc<[u8]>`.
pub(crate) fn named(json: &str, held: &Assets) -> Assets {
    PAGE.with(|page| page.borrow().lend_named(json, held))
}

/// Keeps a picture's bytes and returns their asset ID: an operation may then name them. With a
/// format (`png`, `jpeg`, …), the bytes must be an image of it, up to 4 MB; without one, they
/// are an embedded part's, any bytes.
///
/// # Errors
///
/// When the bytes are not an image of that format, or it is not a format.
#[wasm_bindgen(js_name = addAsset)]
pub fn add_asset(bytes: &[u8], format: Option<String>) -> Result<String, JsError> {
    if let Some(format) = format {
        let Some(format) = ImageFormat::from_name(&format) else {
            return Err(crate::wire_code("invalid_value", "not an image format"));
        };
        if bytes.len() > 4 * 1024 * 1024 || !format.accepts(bytes) {
            return Err(crate::wire_code(
                "invalid_value",
                "the bytes are not a picture of that format, up to 4 MB",
            ));
        }
    }
    Ok(PAGE.with(|page| page.borrow_mut().add(bytes)))
}

/// The bytes of an asset this page was given, if it was (single-copy direct `Uint8Array`).
#[wasm_bindgen(js_name = assetBytes)]
#[must_use]
pub fn asset_bytes(id: &str) -> Option<JsUint8Array> {
    PAGE.with(|page| page.borrow().get(id).map(slice_to_uint8_array))
}

/// Evicts all page-cached assets whose IDs are not in `keep_ids`. Returns the number evicted.
#[wasm_bindgen(js_name = evictPageAssets)]
#[allow(clippy::needless_pass_by_value)]
pub fn evict_page_assets(keep_ids: Vec<String>) -> usize {
    let keep: FxHashSet<&str> = keep_ids.iter().map(String::as_str).collect();
    PAGE.with(|page| page.borrow_mut().retain(|id| keep.contains(id)))
}

/// Clears all page-cached assets. Returns the number of entries cleared.
#[wasm_bindgen(js_name = clearPageAssets)]
pub fn clear_page_assets() -> usize {
    PAGE.with(|page| {
        let mut store = page.borrow_mut();
        let count = store.len();
        *store = Assets::default();
        count
    })
}
