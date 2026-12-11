//! Ultra-lean headless WASM runtime for Cloudflare Durable Objects and server workers.
//!
//! Zero Office I/O (`.docx`/`.xlsx`/`.pptx`), zero editor/viewport view code (`EditorView`,
//! `OpenCells`, `DeltaMask`, `RenderBundle`), zero `tsify`, and zero `thread_local!` state.

use serde::Serialize;
use serde_json::value::RawValue;
use usual_base::{
    CheckpointDelta, FxBuildHasher, FxHashMap, pack_checkpoint, pack_checkpoint_batch,
};
use usual_book::{ApplyChangeOptions, PartFilter, WorkbookRuntime as InnerRuntime};
use wasm_bindgen::prelude::*;

#[allow(clippy::needless_pass_by_value)]
fn wire_err(e: usual_base::Error) -> JsError {
    JsError::new(&e.to_json_wire())
}

fn wire_code(code: &str, message: &str) -> JsError {
    JsError::new(&usual_base::error::to_json_wire(code, message, None))
}

fn chunk_slice_map<'a>(
    keys: &'a [String],
    data: &'a [u8],
    lengths: &[u32],
) -> Result<FxHashMap<&'a str, &'a [u8]>, JsError> {
    if keys.len() != lengths.len() {
        return Err(wire_code(
            "invalid_value",
            "chunk keys and lengths must have the same length",
        ));
    }
    let mut map = FxHashMap::with_capacity_and_hasher(keys.len(), FxBuildHasher);
    let mut at = 0usize;
    for (key, &len) in keys.iter().zip(lengths) {
        let end = at
            .checked_add(len as usize)
            .ok_or_else(|| wire_code("invalid_value", "chunk lengths overflow"))?;
        let slice = data
            .get(at..end)
            .ok_or_else(|| wire_code("invalid_value", "chunk data shorter than lengths"))?;
        map.insert(key.as_str(), slice);
        at = end;
    }
    if at != data.len() {
        return Err(wire_code("invalid_value", "chunk data has trailing bytes"));
    }
    Ok(map)
}

fn parse_apply_options(options_json: Option<&str>) -> Result<ApplyChangeOptions<'static>, JsError> {
    let mut opts = ApplyChangeOptions::default();
    if let Some(raw) = options_json.map(str::trim)
        && !matches!(raw, "" | "null" | "undefined")
    {
        let obj = usual_base::de::scan_object(raw)
            .map_err(|e| wire_code("invalid_value", &format!("options: {e}")))?;
        for (k, v) in &obj.fields {
            match k.as_ref() {
                "accepted" => {
                    opts.accepted = usual_base::de::field::<bool>(v).map_err(|e| {
                        wire_code("invalid_value", &format!("options.accepted: {e}"))
                    })?;
                }
                "noReverse" => {
                    opts.no_reverse = usual_base::de::field::<bool>(v).map_err(|e| {
                        wire_code("invalid_value", &format!("options.noReverse: {e}"))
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
                            wire_code("invalid_value", &format!("options.only: {e}"))
                        })?;
                        opts.only = Some(PartFilter::set(list));
                    } else {
                        return Err(wire_code(
                            "invalid_value",
                            "options.only must be \"mounted\" or an array of engine IDs",
                        ));
                    }
                }
                other => {
                    return Err(wire_code(
                        "invalid_value",
                        &format!("unknown option field {other:?}"),
                    ));
                }
            }
        }
    }
    Ok(opts)
}

/// One target's chunked binary checkpoint delta returned by [`WorkerRuntime`].
#[wasm_bindgen]
#[derive(Debug)]
pub struct WorkerCheckpointDelta {
    target: String,
    manifest: Vec<u8>,
    dirty_keys: Vec<String>,
    dirty_data: Vec<u8>,
    dirty_lengths: Vec<u32>,
    deleted: Vec<String>,
}

impl WorkerCheckpointDelta {
    fn from_delta(target: String, delta: CheckpointDelta) -> Self {
        let total: usize = delta.dirty.iter().map(|(_, b)| b.len()).sum();
        let mut dirty_keys = Vec::with_capacity(delta.dirty.len());
        let mut dirty_data = Vec::with_capacity(total);
        let mut dirty_lengths = Vec::with_capacity(delta.dirty.len());
        for (k, v) in delta.dirty {
            dirty_keys.push(k);
            dirty_lengths.push(v.len() as u32);
            dirty_data.extend_from_slice(&v);
        }
        Self {
            target,
            manifest: delta.manifest,
            dirty_keys,
            dirty_data,
            dirty_lengths,
            deleted: delta.deleted,
        }
    }
}

#[wasm_bindgen]
impl WorkerCheckpointDelta {
    #[must_use]
    pub fn target(&self) -> String {
        self.target.clone()
    }

    #[wasm_bindgen(js_name = takeManifest)]
    pub fn take_manifest(&mut self) -> Vec<u8> {
        std::mem::take(&mut self.manifest)
    }

    #[wasm_bindgen(js_name = takeDirtyKeys)]
    pub fn take_dirty_keys(&mut self) -> Vec<String> {
        std::mem::take(&mut self.dirty_keys)
    }

    #[wasm_bindgen(js_name = takeDirtyData)]
    pub fn take_dirty_data(&mut self) -> Vec<u8> {
        std::mem::take(&mut self.dirty_data)
    }

    #[wasm_bindgen(js_name = takeDirtyLengths)]
    pub fn take_dirty_lengths(&mut self) -> Vec<u32> {
        std::mem::take(&mut self.dirty_lengths)
    }

    #[wasm_bindgen(js_name = takeDeleted)]
    pub fn take_deleted(&mut self) -> Vec<String> {
        std::mem::take(&mut self.deleted)
    }

    #[must_use]
    pub fn pack(&self) -> Vec<u8> {
        let mut dirty = Vec::with_capacity(self.dirty_keys.len());
        let mut at = 0usize;
        for (k, &len) in self.dirty_keys.iter().zip(&self.dirty_lengths) {
            let end = at + len as usize;
            dirty.push((k.clone(), self.dirty_data[at..end].to_vec()));
            at = end;
        }
        pack_checkpoint(&CheckpointDelta {
            manifest: self.manifest.clone(),
            dirty,
            deleted: self.deleted.clone(),
        })
    }
}

/// Batch of dirty checkpoint deltas across all mounted targets.
#[wasm_bindgen]
#[derive(Debug)]
pub struct WorkerCheckpointBatch {
    items: Vec<Option<WorkerCheckpointDelta>>,
}

#[wasm_bindgen]
impl WorkerCheckpointBatch {
    #[must_use]
    pub fn len(&self) -> usize {
        self.items.len()
    }

    #[wasm_bindgen(js_name = isEmpty)]
    #[must_use]
    pub fn is_empty(&self) -> bool {
        self.items.is_empty()
    }

    #[wasm_bindgen(js_name = takeAt)]
    pub fn take_at(&mut self, index: usize) -> Option<WorkerCheckpointDelta> {
        self.items.get_mut(index).and_then(Option::take)
    }
}

/// Headless Durable Object / server workbook runtime owning `Book`, lazily mounted tab engines,
/// and an explicit evictable workbook-scoped asset store.
#[wasm_bindgen]
#[derive(Debug)]
pub struct WorkerRuntime {
    inner: InnerRuntime,
}

#[wasm_bindgen]
#[allow(
    clippy::needless_pass_by_value,
    reason = "wasm-bindgen passes optional strings and Vecs by value"
)]
impl WorkerRuntime {
    /// Creates a headless runtime from a validated `Book` JSON string.
    ///
    /// # Errors
    /// Returns a structured JSON wire error if `book_json` is invalid.
    pub fn create(book_json: &str) -> Result<WorkerRuntime, JsError> {
        Self::from_book_json(book_json)
    }

    /// Creates a headless runtime from a validated `Book` JSON string.
    ///
    /// # Errors
    /// Returns a structured JSON wire error if `book_json` is invalid.
    #[wasm_bindgen(js_name = fromBookJson)]
    pub fn from_book_json(book_json: &str) -> Result<WorkerRuntime, JsError> {
        Ok(Self {
            inner: InnerRuntime::from_book_json(book_json).map_err(wire_err)?,
        })
    }

    /// Creates a headless runtime from a binary book checkpoint produced by `bookCheckpoint()`.
    ///
    /// # Errors
    /// Returns `invalid_file` if the binary checkpoint is corrupt.
    #[wasm_bindgen(js_name = fromBookCheckpoint)]
    pub fn from_book_checkpoint(bytes: &[u8]) -> Result<WorkerRuntime, JsError> {
        Ok(Self {
            inner: InnerRuntime::from_book_checkpoint(bytes).map_err(wire_err)?,
        })
    }

    #[wasm_bindgen(js_name = bookJson)]
    #[must_use]
    pub fn book_json(&self) -> String {
        self.inner.book().to_json()
    }

    #[wasm_bindgen(js_name = bookCheckpoint)]
    #[must_use]
    pub fn book_checkpoint(&self) -> Vec<u8> {
        self.inner.book_checkpoint()
    }

    /// Serializes any mounted engine (`"book"`, `"sheets"`, or a tab ID) as JSON.
    ///
    /// # Errors
    /// Returns `not_found` if `target` is not mounted.
    #[cfg(feature = "json-snapshots")]
    #[wasm_bindgen(js_name = tabJson)]
    pub fn tab_json(&self, target: &str) -> Result<String, JsError> {
        self.inner.tab_json(target).map_err(wire_err)
    }

    // -------------------------------------------------------------------------
    // Lazy tab mounting from binary checkpoints or JSON
    // -------------------------------------------------------------------------

    /// # Errors
    /// Returns `invalid_file` if the manifest or chunks are invalid.
    #[wasm_bindgen(js_name = mountDocCheckpoint)]
    pub fn mount_doc_checkpoint(
        &mut self,
        tab: &str,
        manifest: &[u8],
        keys: Vec<String>,
        data: &[u8],
        lengths: Vec<u32>,
    ) -> Result<(), JsError> {
        let map = chunk_slice_map(&keys, data, &lengths)?;
        self.inner
            .mount_doc_from_checkpoint(tab, manifest, &|k| map.get(k).copied())
            .map_err(wire_err)
    }

    /// # Errors
    /// Returns `invalid_file` if the packed checkpoint is invalid.
    #[wasm_bindgen(js_name = mountDocPacked)]
    pub fn mount_doc_packed(&mut self, tab: &str, bytes: &[u8]) -> Result<(), JsError> {
        self.inner.mount_doc_packed(tab, bytes).map_err(wire_err)
    }

    /// # Errors
    /// Returns an error if the JSON is invalid.
    #[cfg(feature = "json-snapshots")]
    #[wasm_bindgen(js_name = mountDocJson)]
    pub fn mount_doc_json(&mut self, tab: &str, json: &str) -> Result<(), JsError> {
        self.inner.mount_doc_from_json(tab, json).map_err(wire_err)
    }

    #[wasm_bindgen(js_name = mountNewDoc)]
    pub fn mount_new_doc(&mut self, tab: &str) {
        self.inner.mount_new_doc(tab);
    }

    /// # Errors
    /// Returns `invalid_file` if the manifest or chunks are invalid.
    #[wasm_bindgen(js_name = mountSheetsCheckpoint)]
    pub fn mount_sheets_checkpoint(
        &mut self,
        manifest: &[u8],
        keys: Vec<String>,
        data: &[u8],
        lengths: Vec<u32>,
    ) -> Result<(), JsError> {
        let map = chunk_slice_map(&keys, data, &lengths)?;
        self.inner
            .mount_sheets_from_checkpoint(manifest, &|k| map.get(k).copied())
            .map_err(wire_err)
    }

    /// # Errors
    /// Returns `invalid_file` if the packed checkpoint is invalid.
    #[wasm_bindgen(js_name = mountSheetsPacked)]
    pub fn mount_sheets_packed(&mut self, bytes: &[u8]) -> Result<(), JsError> {
        self.inner.mount_sheets_packed(bytes).map_err(wire_err)
    }

    /// # Errors
    /// Returns an error if the JSON is invalid.
    #[cfg(feature = "json-snapshots")]
    #[wasm_bindgen(js_name = mountSheetsJson)]
    pub fn mount_sheets_json(&mut self, json: &str) -> Result<(), JsError> {
        self.inner.mount_sheets_from_json(json).map_err(wire_err)
    }

    #[wasm_bindgen(js_name = mountNewSheets)]
    pub fn mount_new_sheets(&mut self) {
        self.inner.mount_new_sheets();
    }

    /// # Errors
    /// Returns `invalid_file` if the manifest or chunks are invalid.
    #[wasm_bindgen(js_name = mountCanvasCheckpoint)]
    pub fn mount_canvas_checkpoint(
        &mut self,
        tab: &str,
        manifest: &[u8],
        keys: Vec<String>,
        data: &[u8],
        lengths: Vec<u32>,
    ) -> Result<(), JsError> {
        let map = chunk_slice_map(&keys, data, &lengths)?;
        self.inner
            .mount_canvas_from_checkpoint(tab, manifest, &|k| map.get(k).copied())
            .map_err(wire_err)
    }

    /// # Errors
    /// Returns `invalid_file` if the packed checkpoint is invalid.
    #[wasm_bindgen(js_name = mountCanvasPacked)]
    pub fn mount_canvas_packed(&mut self, tab: &str, bytes: &[u8]) -> Result<(), JsError> {
        self.inner.mount_canvas_packed(tab, bytes).map_err(wire_err)
    }

    /// # Errors
    /// Returns an error if the JSON is invalid.
    #[cfg(feature = "json-snapshots")]
    #[wasm_bindgen(js_name = mountCanvasJson)]
    pub fn mount_canvas_json(&mut self, tab: &str, json: &str) -> Result<(), JsError> {
        self.inner
            .mount_canvas_from_json(tab, json)
            .map_err(wire_err)
    }

    #[wasm_bindgen(js_name = mountNewCanvas)]
    pub fn mount_new_canvas(&mut self, tab: &str) {
        self.inner.mount_new_canvas(tab);
    }

    /// # Errors
    /// Returns `invalid_file` if the manifest or chunks are invalid.
    #[wasm_bindgen(js_name = mountSlidesCheckpoint)]
    pub fn mount_slides_checkpoint(
        &mut self,
        tab: &str,
        manifest: &[u8],
        keys: Vec<String>,
        data: &[u8],
        lengths: Vec<u32>,
    ) -> Result<(), JsError> {
        let map = chunk_slice_map(&keys, data, &lengths)?;
        self.inner
            .mount_slides_from_checkpoint(tab, manifest, &|k| map.get(k).copied())
            .map_err(wire_err)
    }

    /// # Errors
    /// Returns `invalid_file` if the packed checkpoint is invalid.
    #[wasm_bindgen(js_name = mountSlidesPacked)]
    pub fn mount_slides_packed(&mut self, tab: &str, bytes: &[u8]) -> Result<(), JsError> {
        self.inner.mount_slides_packed(tab, bytes).map_err(wire_err)
    }

    /// # Errors
    /// Returns an error if the JSON is invalid.
    #[cfg(feature = "json-snapshots")]
    #[wasm_bindgen(js_name = mountSlidesJson)]
    pub fn mount_slides_json(&mut self, tab: &str, json: &str) -> Result<(), JsError> {
        self.inner
            .mount_slides_from_json(tab, json)
            .map_err(wire_err)
    }

    /// Mounts a fresh blank widescreen slides deck tab without JSON.
    ///
    /// # Errors
    /// Returns an error if the built-in blank template fails to construct.
    #[wasm_bindgen(js_name = mountNewSlides)]
    pub fn mount_new_slides(&mut self, tab: &str) -> Result<(), JsError> {
        self.inner.mount_new_slides(tab).map_err(wire_err)
    }

    #[wasm_bindgen(js_name = unmountTab)]
    pub fn unmount_tab(&mut self, target: &str) -> bool {
        self.inner.unmount_tab(target)
    }

    #[wasm_bindgen(js_name = evictUnlistedTabs)]
    pub fn evict_unlisted_tabs(&mut self) -> usize {
        self.inner.evict_unlisted_tabs()
    }

    #[wasm_bindgen(js_name = mountedTabs)]
    #[must_use]
    pub fn mounted_tabs(&self) -> Vec<String> {
        self.inner.mounted_engines()
    }

    #[wasm_bindgen(js_name = isMounted)]
    #[must_use]
    pub fn is_mounted(&self, target: &str) -> bool {
        self.inner.is_mounted(target)
    }

    // -------------------------------------------------------------------------
    // Single-pass atomic cross-engine Change execution
    // -------------------------------------------------------------------------

    /// Applies a `Change` JSON envelope atomically across all targeted mounted engines.
    /// Optional `options_json`: `{ accepted?: boolean, only?: "mounted" | string[], noReverse?: boolean }`.
    /// Returns JSON `{ reverseId, reverse?, touched }` with `reverse` embedded directly (zero double-escaping).
    ///
    /// # Errors
    /// Returns a structured JSON wire error; on failure, all engines are rolled back.
    #[wasm_bindgen(js_name = applyChangeJson)]
    pub fn apply_change_json(
        &mut self,
        change_json: &str,
        options_json: Option<String>,
    ) -> Result<String, JsError> {
        #[derive(Serialize)]
        #[serde(rename_all = "camelCase")]
        struct WireApplied {
            reverse_id: String,
            #[serde(skip_serializing_if = "Option::is_none")]
            reverse: Option<Box<RawValue>>,
            touched: Vec<String>,
        }

        let opts = parse_apply_options(options_json.as_deref())?;
        let applied = self
            .inner
            .apply_change_json(change_json, &opts)
            .map_err(wire_err)?;
        let reverse = if opts.no_reverse {
            None
        } else {
            Some(
                RawValue::from_string(applied.reverse_json)
                    .map_err(|e| wire_code("invalid_value", &e.to_string()))?,
            )
        };
        serde_json::to_string(&WireApplied {
            reverse_id: applied.reverse_id,
            reverse,
            touched: applied.touched,
        })
        .map_err(|e| wire_code("invalid_value", &e.to_string()))
    }

    /// Replays a JSON array of `Change` envelopes in a single WASM crossing with `noReverse: true`.
    /// Returns JSON `{ applied, touched }`.
    ///
    /// # Errors
    /// Returns a structured JSON wire error if the array or any change fails.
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
            .map_err(wire_err)?;
        serde_json::to_string(&batch).map_err(|e| wire_code("invalid_value", &e.to_string()))
    }

    // -------------------------------------------------------------------------
    // Chunked persistence
    // -------------------------------------------------------------------------

    /// # Errors
    /// Returns `not_found` if `target` is not mounted.
    #[wasm_bindgen(js_name = checkpointDirty)]
    pub fn checkpoint_dirty(&mut self, target: &str) -> Result<WorkerCheckpointDelta, JsError> {
        let delta = self.inner.checkpoint_tab_dirty(target).map_err(wire_err)?;
        Ok(WorkerCheckpointDelta::from_delta(target.to_owned(), delta))
    }

    /// Single-call packed dirty checkpoint delta for `target` (1 WASM crossing, zero redundant clones).
    ///
    /// # Errors
    /// Returns `not_found` if `target` is not mounted.
    #[wasm_bindgen(js_name = checkpointDirtyPacked)]
    pub fn checkpoint_dirty_packed(&mut self, target: &str) -> Result<Vec<u8>, JsError> {
        let delta = self.inner.checkpoint_tab_dirty(target).map_err(wire_err)?;
        Ok(pack_checkpoint(&delta))
    }

    /// # Errors
    /// Returns `not_found` if `target` is not mounted.
    #[wasm_bindgen(js_name = checkpointFull)]
    pub fn checkpoint_full(&self, target: &str) -> Result<WorkerCheckpointDelta, JsError> {
        let delta = self.inner.checkpoint_tab_full(target).map_err(wire_err)?;
        Ok(WorkerCheckpointDelta::from_delta(target.to_owned(), delta))
    }

    /// Single-call packed full checkpoint for `target` (1 WASM crossing, zero redundant clones).
    ///
    /// # Errors
    /// Returns `not_found` if `target` is not mounted.
    #[wasm_bindgen(js_name = checkpointFullPacked)]
    pub fn checkpoint_full_packed(&self, target: &str) -> Result<Vec<u8>, JsError> {
        let delta = self.inner.checkpoint_tab_full(target).map_err(wire_err)?;
        Ok(pack_checkpoint(&delta))
    }

    #[wasm_bindgen(js_name = checkpointAllDirty)]
    pub fn checkpoint_all_dirty(&mut self) -> WorkerCheckpointBatch {
        let items = self
            .inner
            .checkpoint_all_dirty()
            .into_iter()
            .map(|(target, delta)| Some(WorkerCheckpointDelta::from_delta(target, delta)))
            .collect();
        WorkerCheckpointBatch { items }
    }

    /// Single-call packed batch of dirty checkpoints across all dirty mounted targets
    /// (skips clean tabs; 1 WASM crossing total).
    #[wasm_bindgen(js_name = checkpointAllDirtyPacked)]
    pub fn checkpoint_all_dirty_packed(&mut self) -> Vec<u8> {
        let items = self.inner.checkpoint_all_dirty();
        pack_checkpoint_batch(&items)
    }

    // -------------------------------------------------------------------------
    // Explicit evictable assets
    // -------------------------------------------------------------------------

    /// # Errors
    /// Returns `invalid_value` if `format` is given and invalid.
    #[wasm_bindgen(js_name = addAsset)]
    pub fn add_asset(&mut self, bytes: &[u8], format: Option<String>) -> Result<String, JsError> {
        self.inner
            .add_validated_asset(bytes, format.as_deref())
            .map_err(wire_err)
    }

    #[wasm_bindgen(js_name = assetBytes)]
    #[must_use]
    pub fn asset_bytes(&self, id: &str) -> Option<Vec<u8>> {
        self.inner.asset_bytes(id).map(<[u8]>::to_vec)
    }

    #[wasm_bindgen(js_name = referencedAssetIds)]
    #[must_use]
    pub fn referenced_asset_ids(&self) -> Vec<String> {
        self.inner.referenced_asset_ids().into_iter().collect()
    }

    #[wasm_bindgen(js_name = evictUnusedAssets)]
    pub fn evict_unused_assets(&mut self) -> usize {
        self.inner.evict_unused_assets()
    }

    #[wasm_bindgen(js_name = totalAssetBytes)]
    #[must_use]
    pub fn total_asset_bytes(&self) -> usize {
        self.inner.assets().total_bytes()
    }
}
