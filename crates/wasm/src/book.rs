//! A workbook's structure, runtime, and the change envelope (spec/changes) behind wasm-bindgen.

#[cfg(feature = "book")]
use serde::Serialize;
#[cfg(feature = "book")]
use serde_json::value::RawValue;
#[cfg(feature = "book")]
use usual_book::{ApplyChangeOptions, PartFilter, WorkbookRuntime as InnerRuntime};
use usual_book::{BookOp, GridSheet};
use wasm_bindgen::prelude::*;

#[allow(clippy::needless_pass_by_value, reason = "used as a map_err function")]
fn refusal(e: usual_book::Error) -> JsError {
    crate::wire_error(e)
}

fn read<T: serde::de::DeserializeOwned>(json: &str, what: &str) -> Result<T, JsError> {
    serde_json::from_str(json)
        .map_err(|e| crate::wire_code("invalid_value", &format!("{what}: {e}")))
}

#[cfg(feature = "book")]
fn parse_apply_options(options_json: Option<&str>) -> Result<ApplyChangeOptions<'static>, JsError> {
    let mut opts = ApplyChangeOptions::default();
    if let Some(raw) = options_json.map(str::trim)
        && !matches!(raw, "" | "null" | "undefined")
    {
        let obj = usual_base::de::scan_object(raw)
            .map_err(|e| crate::wire_code("invalid_value", &format!("options: {e}")))?;
        for (k, v) in &obj.fields {
            match k.as_ref() {
                "accepted" => {
                    opts.accepted = usual_base::de::field::<bool>(v).map_err(|e| {
                        crate::wire_code("invalid_value", &format!("options.accepted: {e}"))
                    })?;
                }
                "noReverse" => {
                    opts.no_reverse = usual_base::de::field::<bool>(v).map_err(|e| {
                        crate::wire_code("invalid_value", &format!("options.noReverse: {e}"))
                    })?;
                }
                "only" => {
                    let s = v.get().trim();
                    if s == "null" {
                        opts.only = None;
                    } else if s == "\"mounted\"" {
                        opts.only = Some(PartFilter::Mounted);
                    } else if s.starts_with('[') {
                        let list: Vec<String> = usual_base::de::field(v).map_err(|e| {
                            crate::wire_code("invalid_value", &format!("options.only: {e}"))
                        })?;
                        opts.only = Some(PartFilter::set(list));
                    } else {
                        return Err(crate::wire_code(
                            "invalid_value",
                            "options.only must be \"mounted\" or an array of engine IDs",
                        ));
                    }
                }
                other => {
                    return Err(crate::wire_code(
                        "invalid_value",
                        &format!("unknown option field {other:?}"),
                    ));
                }
            }
        }
    }
    Ok(opts)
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

    /// Checks the sheet tabs against the grids' sheets, given as JSON (CHANGE-BOOK-004).
    ///
    /// # Errors
    /// The first difference.
    #[wasm_bindgen(js_name = checkGrids)]
    pub fn check_grids(&self, sheets_json: &str) -> Result<(), JsError> {
        let sheets: Vec<GridSheet> = read(sheets_json, "the grids' sheets")?;
        self.inner.check_grids(&sheets).map_err(refusal)
    }
}

/// Workbook runtime owning [`usual_book::Book`], lazily mounted tab engines, and an explicit
/// workbook-scoped asset store. Executes cross-engine changes atomically inside WASM.
#[cfg(feature = "book")]
#[wasm_bindgen]
#[derive(Debug)]
pub struct WorkbookRuntime {
    inner: InnerRuntime,
}

#[cfg(feature = "book")]
#[wasm_bindgen]
#[allow(
    clippy::needless_pass_by_value,
    reason = "wasm-bindgen passes optional JS strings by value"
)]
impl WorkbookRuntime {
    /// Creates a runtime from a workbook structure JSON payload.
    ///
    /// # Errors
    /// Why the book JSON was refused.
    #[wasm_bindgen(js_name = fromBookJson)]
    pub fn from_book_json(json: &str) -> Result<WorkbookRuntime, JsError> {
        Ok(Self {
            inner: InnerRuntime::from_book_json(json).map_err(refusal)?,
        })
    }

    /// Serializes the workbook structure (`Book`) as JSON.
    #[wasm_bindgen(js_name = bookJson)]
    #[must_use]
    pub fn book_json(&self) -> String {
        self.inner.book().to_json()
    }

    /// Mounts a document tab from native JSON.
    ///
    /// # Errors
    /// Why the document JSON was refused.
    #[wasm_bindgen(js_name = mountDocumentJson)]
    pub fn mount_document_json(&mut self, tab: &str, json: &str) -> Result<(), JsError> {
        let doc = usual_core::Document::from_json(json)
            .map_err(|e| refusal(usual_base::Error::from(e)))?;
        self.inner.mount_doc(tab, doc);
        Ok(())
    }

    /// Mounts an empty document tab.
    #[wasm_bindgen(js_name = mountNewDocument)]
    pub fn mount_new_document(&mut self, tab: &str) {
        self.inner.mount_doc(tab, usual_core::Document::default());
    }

    #[wasm_bindgen(js_name = unmountDocument)]
    pub fn unmount_document(&mut self, tab: &str) -> bool {
        self.inner.unmount_doc(tab).is_some()
    }

    /// Serializes a mounted document tab as JSON.
    ///
    /// # Errors
    /// Returns `not_found` if the document tab is not mounted.
    #[wasm_bindgen(js_name = documentJson)]
    pub fn document_json(&self, tab: &str, with_assets: Option<bool>) -> Result<String, JsError> {
        let doc = self
            .inner
            .doc(tab)
            .ok_or_else(|| refusal(usual_base::Error::not_found("document", tab)))?;
        Ok(if with_assets == Some(true) {
            doc.to_json_with_assets()
        } else {
            doc.to_json()
        })
    }

    /// Mounts the sheets engine from native JSON.
    ///
    /// # Errors
    /// Why the sheets JSON was refused.
    #[wasm_bindgen(js_name = mountSheetsJson)]
    pub fn mount_sheets_json(&mut self, json: &str) -> Result<(), JsError> {
        let wb =
            usual_sheets::file::from_json(json).map_err(|e| refusal(usual_base::Error::from(e)))?;
        self.inner.mount_sheets(wb);
        Ok(())
    }

    /// Mounts a fresh single-sheet workbook engine.
    #[wasm_bindgen(js_name = mountNewSheets)]
    pub fn mount_new_sheets(&mut self) {
        self.inner.mount_sheets(usual_sheets::Workbook::new());
    }

    #[wasm_bindgen(js_name = unmountSheets)]
    pub fn unmount_sheets(&mut self) -> bool {
        self.inner.unmount_sheets().is_some()
    }

    /// Serializes the mounted sheets engine as JSON.
    ///
    /// # Errors
    /// Returns `not_found` if sheets is not mounted.
    #[wasm_bindgen(js_name = sheetsJson)]
    pub fn sheets_json(&self, with_assets: Option<bool>) -> Result<String, JsError> {
        let wb = self
            .inner
            .sheets()
            .ok_or_else(|| refusal(usual_base::Error::not_found_msg("sheets is not mounted")))?;
        Ok(if with_assets == Some(true) {
            usual_sheets::file::to_json_with_assets(wb)
        } else {
            usual_sheets::file::to_json(wb)
        })
    }

    /// Mounts a canvas tab from native JSON.
    ///
    /// # Errors
    /// Why the canvas JSON was refused.
    #[wasm_bindgen(js_name = mountCanvasJson)]
    pub fn mount_canvas_json(&mut self, tab: &str, json: &str) -> Result<(), JsError> {
        let canvas = usual_canvas::Canvas::from_json(json, None).map_err(refusal)?;
        self.inner.mount_canvas(tab, canvas);
        Ok(())
    }

    /// Mounts an empty canvas tab.
    #[wasm_bindgen(js_name = mountNewCanvas)]
    pub fn mount_new_canvas(&mut self, tab: &str) {
        self.inner.mount_canvas(tab, usual_canvas::Canvas::new());
    }

    #[wasm_bindgen(js_name = unmountCanvas)]
    pub fn unmount_canvas(&mut self, tab: &str) -> bool {
        self.inner.unmount_canvas(tab).is_some()
    }

    /// Serializes a mounted canvas tab as JSON.
    ///
    /// # Errors
    /// Returns `not_found` if not mounted or `conflict` if a unit/loading asset prevents export.
    #[wasm_bindgen(js_name = canvasJson)]
    pub fn canvas_json(&self, tab: &str, with_assets: Option<bool>) -> Result<String, JsError> {
        let canvas = self
            .inner
            .canvas(tab)
            .ok_or_else(|| refusal(usual_base::Error::not_found("canvas", tab)))?;
        canvas.to_json(with_assets == Some(true)).map_err(refusal)
    }

    /// Mounts a slides tab from native JSON.
    ///
    /// # Errors
    /// Why the slides JSON was refused.
    #[wasm_bindgen(js_name = mountSlidesJson)]
    pub fn mount_slides_json(&mut self, tab: &str, json: &str) -> Result<(), JsError> {
        let deck = usual_slides::Deck::from_json(json, None).map_err(refusal)?;
        self.inner.mount_slides(tab, deck);
        Ok(())
    }

    #[wasm_bindgen(js_name = unmountSlides)]
    pub fn unmount_slides(&mut self, tab: &str) -> bool {
        self.inner.unmount_slides(tab).is_some()
    }

    /// Serializes a mounted slides tab as JSON.
    ///
    /// # Errors
    /// Returns `not_found` if the slides tab is not mounted.
    #[wasm_bindgen(js_name = slidesJson)]
    pub fn slides_json(&self, tab: &str, with_assets: Option<bool>) -> Result<String, JsError> {
        let deck = self
            .inner
            .slides(tab)
            .ok_or_else(|| refusal(usual_base::Error::not_found("slides", tab)))?;
        Ok(deck.to_json(with_assets == Some(true)))
    }

    #[wasm_bindgen(js_name = isMounted)]
    #[must_use]
    pub fn is_mounted(&self, engine: &str) -> bool {
        self.inner.is_mounted(engine)
    }

    #[wasm_bindgen(js_name = mountedEngines)]
    #[must_use]
    pub fn mounted_engines(&self) -> Vec<String> {
        self.inner.mounted_engines()
    }

    #[wasm_bindgen(js_name = evictUnlistedTabs)]
    pub fn evict_unlisted_tabs(&mut self) -> usize {
        self.inner.evict_unlisted_tabs()
    }

    /// Stores asset bytes in this workbook's explicit asset store, returning their SHA-256 ID.
    ///
    /// # Errors
    /// Returns `invalid_value` if `format` is provided and does not match the bytes.
    #[wasm_bindgen(js_name = addAsset)]
    pub fn add_asset(&mut self, bytes: &[u8], format: Option<String>) -> Result<String, JsError> {
        self.inner
            .add_validated_asset(bytes, format.as_deref())
            .map_err(refusal)
    }

    #[wasm_bindgen(js_name = assetBytes)]
    #[must_use]
    pub fn asset_bytes(&self, id: &str) -> Option<crate::assets::JsUint8Array> {
        self.inner
            .asset_bytes(id)
            .map(crate::assets::slice_to_uint8_array)
    }

    #[wasm_bindgen(js_name = evictUnusedAssets)]
    pub fn evict_unused_assets(&mut self) -> usize {
        self.inner.evict_unused_assets()
    }

    #[wasm_bindgen(js_name = bookCheckpoint)]
    #[must_use]
    pub fn book_checkpoint(&self) -> Vec<u8> {
        self.inner.book_checkpoint()
    }

    /// Creates a runtime from a binary book checkpoint produced by `bookCheckpoint()`.
    ///
    /// # Errors
    /// Returns `invalid_file` if the checkpoint is corrupt or invalid.
    #[wasm_bindgen(js_name = fromBookCheckpoint)]
    pub fn from_book_checkpoint(bytes: &[u8]) -> Result<WorkbookRuntime, JsError> {
        Ok(Self {
            inner: InnerRuntime::from_book_checkpoint(bytes).map_err(refusal)?,
        })
    }

    /// Mounts a document tab from a binary checkpoint manifest + packed chunks.
    ///
    /// # Errors
    /// Returns `invalid_file` if the manifest or any chunk is missing or corrupt.
    #[wasm_bindgen(js_name = mountDocCheckpoint)]
    pub fn mount_doc_checkpoint(
        &mut self,
        tab: &str,
        manifest: &[u8],
        keys: Vec<String>,
        data: &[u8],
        lengths: Vec<u32>,
    ) -> Result<(), JsError> {
        let map = crate::checkpoint::chunk_slice_map(&keys, data, &lengths)?;
        self.inner
            .mount_doc_from_checkpoint(tab, manifest, &|k| map.get(k).copied())
            .map_err(refusal)
    }

    /// Mounts the sheets engine from a binary checkpoint manifest + packed chunks.
    ///
    /// # Errors
    /// Returns `invalid_file` if the manifest or any chunk is missing or corrupt.
    #[wasm_bindgen(js_name = mountSheetsCheckpoint)]
    pub fn mount_sheets_checkpoint(
        &mut self,
        manifest: &[u8],
        keys: Vec<String>,
        data: &[u8],
        lengths: Vec<u32>,
    ) -> Result<(), JsError> {
        let map = crate::checkpoint::chunk_slice_map(&keys, data, &lengths)?;
        self.inner
            .mount_sheets_from_checkpoint(manifest, &|k| map.get(k).copied())
            .map_err(refusal)
    }

    /// Mounts a canvas tab from a binary checkpoint manifest + packed chunks.
    ///
    /// # Errors
    /// Returns `invalid_file` if the manifest or any chunk is missing or corrupt.
    #[wasm_bindgen(js_name = mountCanvasCheckpoint)]
    pub fn mount_canvas_checkpoint(
        &mut self,
        tab: &str,
        manifest: &[u8],
        keys: Vec<String>,
        data: &[u8],
        lengths: Vec<u32>,
    ) -> Result<(), JsError> {
        let map = crate::checkpoint::chunk_slice_map(&keys, data, &lengths)?;
        self.inner
            .mount_canvas_from_checkpoint(tab, manifest, &|k| map.get(k).copied())
            .map_err(refusal)
    }

    /// Mounts a slides tab from a binary checkpoint manifest + packed chunks.
    ///
    /// # Errors
    /// Returns `invalid_file` if the manifest or any chunk is missing or corrupt.
    #[wasm_bindgen(js_name = mountSlidesCheckpoint)]
    pub fn mount_slides_checkpoint(
        &mut self,
        tab: &str,
        manifest: &[u8],
        keys: Vec<String>,
        data: &[u8],
        lengths: Vec<u32>,
    ) -> Result<(), JsError> {
        let map = crate::checkpoint::chunk_slice_map(&keys, data, &lengths)?;
        self.inner
            .mount_slides_from_checkpoint(tab, manifest, &|k| map.get(k).copied())
            .map_err(refusal)
    }

    /// Emits a full chunked binary checkpoint for `target`.
    ///
    /// # Errors
    /// Returns `not_found` if `target` is not mounted.
    #[wasm_bindgen(js_name = checkpointFull)]
    pub fn checkpoint_full(
        &self,
        target: &str,
    ) -> Result<crate::checkpoint::WasmCheckpointDelta, JsError> {
        self.inner
            .checkpoint_tab_full(target)
            .map(crate::checkpoint::WasmCheckpointDelta::from_delta)
            .map_err(refusal)
    }

    /// Emits an incremental dirty chunked binary checkpoint for `target` and clears its dirty flags.
    ///
    /// # Errors
    /// Returns `not_found` if `target` is not mounted.
    #[wasm_bindgen(js_name = checkpointDirty)]
    pub fn checkpoint_dirty(
        &mut self,
        target: &str,
    ) -> Result<crate::checkpoint::WasmCheckpointDelta, JsError> {
        self.inner
            .checkpoint_tab_dirty(target)
            .map(crate::checkpoint::WasmCheckpointDelta::from_delta)
            .map_err(refusal)
    }

    /// Emits a packed binary dirty checkpoint for `target` in 1 WASM crossing.
    ///
    /// # Errors
    /// Returns `not_found` if `target` is not mounted.
    #[wasm_bindgen(js_name = checkpointDirtyPacked)]
    pub fn checkpoint_dirty_packed(&mut self, target: &str) -> Result<Vec<u8>, JsError> {
        let delta = self.inner.checkpoint_tab_dirty(target).map_err(refusal)?;
        Ok(usual_base::pack_checkpoint(&delta))
    }

    /// Emits a packed binary batch of dirty checkpoints across all dirty mounted targets.
    #[wasm_bindgen(js_name = checkpointAllDirtyPacked)]
    pub fn checkpoint_all_dirty_packed(&mut self) -> Vec<u8> {
        let items = self.inner.checkpoint_all_dirty();
        usual_base::pack_checkpoint_batch(&items)
    }

    /// Applies a `Change` JSON envelope atomically across all targeted mounted engines.
    /// Optional `options_json`: `{ accepted?: boolean, only?: "mounted" | string[], noReverse?: boolean }`.
    /// Returns JSON `{ reverse?: Change, touched: string[] }`.
    ///
    /// # Errors
    /// Why the change or options were refused; on error, every engine is restored.
    #[wasm_bindgen(js_name = applyChangeJson)]
    pub fn apply_change_json(
        &mut self,
        change_json: &str,
        options_json: Option<String>,
    ) -> Result<String, JsError> {
        #[derive(Serialize)]
        struct WireApplied {
            #[serde(skip_serializing_if = "Option::is_none")]
            reverse: Option<Box<RawValue>>,
            touched: Vec<String>,
        }

        let opts = parse_apply_options(options_json.as_deref())?;
        let applied = self
            .inner
            .apply_change_json(change_json, &opts)
            .map_err(refusal)?;
        let reverse = if opts.no_reverse {
            None
        } else {
            Some(
                RawValue::from_string(applied.reverse_json)
                    .map_err(|e| crate::wire_code("invalid_value", &e.to_string()))?,
            )
        };

        serde_json::to_string(&WireApplied {
            reverse,
            touched: applied.touched,
        })
        .map_err(|e| crate::wire_code("invalid_value", &e.to_string()))
    }

    /// Replays a JSON array of `Change` envelopes in 1 WASM call with `noReverse: true`.
    /// Returns JSON `{ applied, touched }`.
    ///
    /// # Errors
    /// Why the batch or any change was refused.
    #[wasm_bindgen(js_name = applyChangesBatchJson)]
    pub fn apply_changes_batch_json(
        &mut self,
        changes_json: &str,
        options_json: Option<String>,
    ) -> Result<String, JsError> {
        let opts = parse_apply_options(options_json.as_deref())?;
        let batch = self
            .inner
            .apply_changes_batch_json(changes_json, &opts)
            .map_err(refusal)?;
        serde_json::to_string(&batch).map_err(|e| crate::wire_code("invalid_value", &e.to_string()))
    }
}

/// Checks a change's envelope (CHANGE-ENV-001) and part shapes without deserializing individual
/// engine operations; each part's operations are checked by their engine when applied.
///
/// # Errors
/// Why it is not a change.
#[wasm_bindgen(js_name = checkChange)]
pub fn check_change(json: &str) -> Result<(), JsError> {
    usual_book::check_change_json(json).map_err(refusal)
}
