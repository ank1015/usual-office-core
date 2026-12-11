//! Shared WASM bindings for chunked binary checkpoints across all engines.

use usual_base::{CheckpointDelta, FxBuildHasher, FxHashMap, pack_checkpoint};
use wasm_bindgen::prelude::*;

/// Chunked binary checkpoint delta returned across the WASM boundary with packed chunk payloads.
#[wasm_bindgen]
#[derive(Debug)]
pub struct WasmCheckpointDelta {
    manifest: Vec<u8>,
    dirty_keys: Vec<String>,
    dirty_data: Vec<u8>,
    dirty_lengths: Vec<u32>,
    deleted: Vec<String>,
}

impl WasmCheckpointDelta {
    pub(crate) fn from_delta(delta: CheckpointDelta) -> Self {
        let total_bytes: usize = delta.dirty.iter().map(|(_, b)| b.len()).sum();
        let mut dirty_keys = Vec::with_capacity(delta.dirty.len());
        let mut dirty_data = Vec::with_capacity(total_bytes);
        let mut dirty_lengths = Vec::with_capacity(delta.dirty.len());
        for (k, v) in delta.dirty {
            dirty_keys.push(k);
            dirty_lengths.push(v.len() as u32);
            dirty_data.extend_from_slice(&v);
        }
        Self {
            manifest: delta.manifest,
            dirty_keys,
            dirty_data,
            dirty_lengths,
            deleted: delta.deleted,
        }
    }
}

#[wasm_bindgen]
impl WasmCheckpointDelta {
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

    /// Packs this delta into a single self-contained binary blob.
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

/// Zero-copy map from chunk key to slice inside a packed `data` buffer.
pub(crate) fn chunk_slice_map<'a>(
    keys: &'a [String],
    data: &'a [u8],
    lengths: &[u32],
) -> Result<FxHashMap<&'a str, &'a [u8]>, JsError> {
    if keys.len() != lengths.len() {
        return Err(crate::wire_code(
            "invalid_value",
            "chunk keys and lengths must have the same length",
        ));
    }
    let mut map = FxHashMap::with_capacity_and_hasher(keys.len(), FxBuildHasher);
    let mut at = 0usize;
    for (key, &len) in keys.iter().zip(lengths) {
        let end = at
            .checked_add(len as usize)
            .ok_or_else(|| crate::wire_code("invalid_value", "chunk lengths overflow"))?;
        let slice = data
            .get(at..end)
            .ok_or_else(|| crate::wire_code("invalid_value", "chunk data shorter than lengths"))?;
        map.insert(key.as_str(), slice);
        at = end;
    }
    if at != data.len() {
        return Err(crate::wire_code(
            "invalid_value",
            "chunk data has trailing bytes",
        ));
    }
    Ok(map)
}
