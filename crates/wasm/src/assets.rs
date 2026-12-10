//! The picture bytes this page was given, by asset ID (CHANGE-ASSET-001). Each document and
//! workbook keeps the bytes its content names; the page keeps every asset any of them was
//! given, so that a copy opened from JSON without the bytes, or an operation naming bytes added
//! first, finds them. An ID is the bytes' SHA-256, so one asset is the same bytes everywhere.
use std::cell::RefCell;
use usual_core::Assets;
use wasm_bindgen::prelude::*;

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

/// The assets the JSON names that the page keeps and `held` does not yet.
pub(crate) fn named(json: &str, held: &Assets) -> Assets {
    let mut lent = Assets::default();
    PAGE.with(|page| {
        let page = page.borrow();
        if page.is_empty() {
            return;
        }
        for id in usual_core::named_assets(json) {
            if !held.contains(&id)
                && let Some(bytes) = page.get(&id)
            {
                lent.add(bytes);
            }
        }
    });
    lent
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
        let format = match format.as_str() {
            "png" => usual_core::ImageFormat::Png,
            "jpeg" => usual_core::ImageFormat::Jpeg,
            "gif" => usual_core::ImageFormat::Gif,
            "webp" => usual_core::ImageFormat::Webp,
            "bmp" => usual_core::ImageFormat::Bmp,
            "tiff" => usual_core::ImageFormat::Tiff,
            "ico" => usual_core::ImageFormat::Ico,
            "svg" => usual_core::ImageFormat::Svg,
            "emf" => usual_core::ImageFormat::Emf,
            "wmf" => usual_core::ImageFormat::Wmf,
            _ => return Err(JsError::new("[invalid_value] not an image format")),
        };
        if bytes.len() > 4 * 1024 * 1024 || !format.accepts(bytes) {
            return Err(JsError::new(
                "[invalid_value] the bytes are not a picture of that format, up to 4 MB",
            ));
        }
    }
    Ok(PAGE.with(|page| page.borrow_mut().add(bytes)))
}

/// The bytes of an asset this page was given, if it was.
#[wasm_bindgen(js_name = assetBytes)]
#[must_use]
pub fn asset_bytes(id: &str) -> Option<Vec<u8>> {
    PAGE.with(|page| page.borrow().get(id).map(<[u8]>::to_vec))
}
