//! A workbook's structure and the change envelope (spec/changes) behind wasm-bindgen.

use usual_book::{BookOp, SharedPart};
use wasm_bindgen::prelude::*;

#[allow(clippy::needless_pass_by_value, reason = "used as a map_err function")]
fn refusal(e: usual_book::Error) -> JsError {
    crate::wire_error(e)
}

fn read<T: serde::de::DeserializeOwned>(json: &str, what: &str) -> Result<T, JsError> {
    serde_json::from_str(json)
        .map_err(|e| crate::wire_code("invalid_value", &format!("{what}: {e}")))
}

/// A workbook's name, timezone and tabs (CHANGE-BOOK-001).
#[wasm_bindgen]
#[derive(Debug)]
pub struct BookModel {
    inner: usual_book::Book,
}

#[wasm_bindgen]
impl BookModel {
    /// The structure a JSON holds, checked (CHANGE-BOOK-003).
    ///
    /// # Errors
    /// Why it was refused.
    #[wasm_bindgen(js_name = fromJson)]
    pub fn from_json(json: &str) -> Result<BookModel, JsError> {
        Ok(Self {
            inner: usual_book::Book::from_json(json).map_err(refusal)?,
        })
    }

    #[wasm_bindgen(js_name = toJson)]
    pub fn to_json(&self) -> String {
        self.inner.to_json()
    }

    /// Applies a batch of `BookOp`s as JSON; returns its reverse as JSON. Refused, nothing
    /// changed.
    ///
    /// # Errors
    /// Why the batch was refused.
    pub fn apply(&mut self, ops_json: &str) -> Result<String, JsError> {
        let ops = BookOp::list_from_json_str(ops_json)
            .map_err(|e| crate::wire_code("invalid_value", &format!("the operations: {e}")))?;
        let reverse = self.inner.apply(ops).map_err(refusal)?;
        serde_json::to_string(&reverse)
            .map_err(|e| crate::wire_code("invalid_value", &e.to_string()))
    }

    /// Checks the tabs of `tab_kinds`, which one shared engine backs, against that engine's
    /// parts, given as JSON (CHANGE-BOOK-004): for the sheets, `["sheet"]` and the grid sheets.
    ///
    /// # Errors
    /// The first difference.
    #[wasm_bindgen(js_name = checkParts)]
    #[allow(
        clippy::needless_pass_by_value,
        reason = "wasm-bindgen passes Vecs by value"
    )]
    pub fn check_parts(&self, tab_kinds: Vec<String>, parts_json: &str) -> Result<(), JsError> {
        let parts: Vec<SharedPart> = read(parts_json, "the engine's parts")?;
        let kinds: Vec<&str> = tab_kinds.iter().map(String::as_str).collect();
        self.inner.check_parts(&kinds, &parts).map_err(refusal)
    }
}

/// Checks a change's envelope (CHANGE-ENV-001) and each part's shape, whatever its kind, without
/// reading the operations; each engine checks its own when they are applied.
///
/// # Errors
/// Why it is not a change.
#[wasm_bindgen(js_name = checkChange)]
pub fn check_change(json: &str) -> Result<(), JsError> {
    usual_book::check_change_json(json).map_err(refusal)
}
