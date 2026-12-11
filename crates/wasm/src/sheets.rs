//! Spreadsheet bindings in the shared wasm module.
use super::{from_json, json_error, to_json_str};
use crate::sheet_cells::{ChangesRead, OpenCells};
use usual_sheets::{
    CellRef, Clock, HomeNumberFormat, NumberFormat, Op, PrintPlanRequest, Range, SplitDelimiter,
    SplitOptions, Value, numfmt,
};
use wasm_bindgen::prelude::*;

/// `SpreadsheetML` SHA-512 verifier with a caller-supplied random salt (JSON).
///
/// # Errors
/// When the password or salt is refused.
#[wasm_bindgen(js_name = protectionHash)]
pub fn protection_hash(password: &str, salt: &[u8]) -> Result<String, JsError> {
    to_json_str(&usual_sheets::PasswordHash::new(password, salt, 100_000).map_err(error)?)
}

/// Result of exporting an `.xlsx` workbook: raw bytes plus omitted feature notes (JSON).
#[cfg(feature = "files")]
#[wasm_bindgen]
#[derive(Debug)]
pub struct XlsxExport {
    bytes: Vec<u8>,
    omitted_json: String,
}

#[cfg(feature = "files")]
#[wasm_bindgen]
impl XlsxExport {
    /// Takes ownership of the `.xlsx` bytes without copying.
    #[wasm_bindgen(js_name = takeBytes)]
    pub fn take_bytes(&mut self) -> Vec<u8> {
        std::mem::take(&mut self.bytes)
    }

    /// JSON array of omitted feature descriptions.
    #[wasm_bindgen(js_name = omittedJson)]
    pub fn omitted_json(&self) -> String {
        self.omitted_json.clone()
    }
}

/// What one person or agent applying changes to a workbook has unlocked (CHANGE-SAME-003),
/// held in the module's memory: give it to a workbook with `swapAccess`. Call `free()` when
/// done with it.
#[wasm_bindgen]
#[derive(Debug, Default)]
pub struct SheetAccess {
    inner: usual_sheets::Access,
}

#[wasm_bindgen]
impl SheetAccess {
    /// An access that has unlocked nothing.
    #[wasm_bindgen(constructor)]
    pub fn new() -> Self {
        Self::default()
    }

    /// The access a copy applies others' accepted changes with: they were checked where they
    /// were made, so it trusts every operation.
    pub fn accepted() -> Self {
        Self {
            inner: usual_sheets::Access::accepted(),
        }
    }
}

/// A workbook, held in the module's memory. Call `free()` when done with it.
#[wasm_bindgen]
#[derive(Debug, Default)]
pub struct Workbook {
    inner: usual_sheets::Workbook,
    /// The sheet an editor has open, whose cells it keeps in step (`openCells`).
    open: Option<OpenCells>,
}

fn range_of(start_row: u32, start_col: u32, end_row: u32, end_col: u32) -> Range {
    Range {
        start_row,
        start_col,
        end_row,
        end_col,
    }
}

fn clock_of(unix_ms: f64, utc_offset_minutes: f64) -> Clock {
    Clock {
        unix_ms,
        utc_offset_minutes,
    }
}

#[wasm_bindgen]
impl Workbook {
    /// A new workbook, with one empty sheet.
    #[wasm_bindgen(constructor)]
    pub fn new() -> Self {
        Self::default()
    }

    /// The workbook a file holds. Throws when it is not one, or a newer app wrote it.
    ///
    /// # Errors
    ///
    /// Why the file was refused.
    /// Pictures that hold their bytes, as files did before assets, name them instead, and the
    /// workbook keeps the bytes; so does one written with them. Bytes it names that the page
    /// was given are its own too (CHANGE-ASSET-001).
    #[wasm_bindgen(js_name = fromJson)]
    pub fn from_json(json: &str) -> Result<Workbook, JsError> {
        Ok(Self {
            inner: read_file(json)?,
            open: None,
        })
    }

    /// Keeps a picture's bytes for this workbook and returns their SHA-256 asset ID.
    ///
    /// # Errors
    ///
    /// When the bytes are not an image of that format, or it is not a format.
    #[wasm_bindgen(js_name = addAsset)]
    #[allow(
        clippy::needless_pass_by_value,
        reason = "wasm-bindgen takes JS strings by value"
    )]
    pub fn add_asset(&mut self, bytes: &[u8], format: String) -> Result<String, JsError> {
        let id = crate::assets::validate_and_hash(bytes, Some(&format))?;
        let mut store = usual_base::Assets::default();
        store.add(bytes);
        self.inner.keep_assets(&store);
        Ok(id)
    }

    /// Lends packed asset blobs from the JS page registry into this workbook instance.
    ///
    /// # Errors
    ///
    /// When `data` and `lengths` are malformed.
    #[wasm_bindgen(js_name = keepAssets)]
    #[allow(clippy::needless_pass_by_value)]
    pub fn keep_assets(&mut self, data: &[u8], lengths: Vec<u32>) -> Result<(), JsError> {
        let store = crate::assets::assets_from_packed(data, &lengths)?;
        if !store.is_empty() {
            self.inner.keep_assets(&store);
        }
        Ok(())
    }

    /// The asset IDs whose bytes this workbook currently holds.
    #[wasm_bindgen(js_name = heldAssetIds)]
    #[must_use]
    pub fn held_asset_ids(&self) -> Vec<String> {
        self.inner.assets().ids().map(str::to_owned).collect()
    }

    /// The asset IDs this workbook's pictures name whose bytes are not yet held by it.
    #[wasm_bindgen(js_name = missingAssetIds)]
    #[must_use]
    pub fn missing_asset_ids(&self) -> Vec<String> {
        self.inner
            .asset_ids()
            .into_iter()
            .filter(|id| !self.inner.assets().contains(id))
            .collect()
    }

    /// Returns an asset's bytes held by this workbook (single-copy direct `Uint8Array`).
    #[wasm_bindgen(js_name = assetBytes)]
    #[must_use]
    pub fn asset_bytes(&self, id: &str) -> Option<crate::assets::JsUint8Array> {
        self.inner
            .assets()
            .get(id)
            .map(crate::assets::slice_to_uint8_array)
    }

    /// The asset IDs its pictures name.
    #[wasm_bindgen(js_name = assetIds)]
    #[must_use]
    pub fn asset_ids(&self) -> Vec<String> {
        self.inner.asset_ids().into_iter().collect()
    }

    /// Decode Excel on the importing worker; returns JSON `[content, omitted]`.
    ///
    /// # Errors
    /// When the bytes cannot be read as an Excel workbook.
    #[cfg(feature = "files")]
    #[wasm_bindgen(js_name = readXlsx)]
    pub fn read_xlsx(bytes: &[u8], prefix: &str) -> Result<String, JsError> {
        let (book, omitted) = usual_sheets::xlsx::read_with_prefix(bytes, prefix).map_err(error)?;
        to_json_str(&(usual_sheets::file::to_json(&book), omitted))
    }

    /// Prepare a single replaceWorkbook edit containing all the new sheets.
    ///
    /// # Errors
    /// When either workbook snapshot cannot be read or combined.
    #[cfg(feature = "files")]
    #[wasm_bindgen(js_name = appendImported)]
    pub fn append_imported(
        existing: &str,
        source: &str,
        names: Vec<String>,
    ) -> Result<String, JsError> {
        let dest = read_file(existing)?;
        let source = read_file(source)?;
        let combined = usual_sheets::xlsx::append(dest, source, names).map_err(error)?;
        Ok(usual_sheets::file::to_json(&combined))
    }

    /// Writes the workbook to Excel `.xlsx` bytes and omitted notes.
    ///
    /// # Errors
    /// When writing the workbook fails.
    #[cfg(feature = "files")]
    #[wasm_bindgen(js_name = toXlsx)]
    pub fn to_xlsx(&self) -> Result<XlsxExport, JsError> {
        let (bytes, omitted) = usual_sheets::xlsx::write(&self.inner).map_err(error)?;
        Ok(XlsxExport {
            bytes,
            omitted_json: to_json_str(&omitted)?,
        })
    }

    /// The workbook's file, at the current version.
    /// The workbook's file. With `withAssets`, the file holds the bytes of the assets its
    /// pictures name too, for a copy with nowhere else to find them.
    #[wasm_bindgen(js_name = toJson)]
    pub fn to_json(&self, with_assets: Option<bool>) -> String {
        if with_assets == Some(true) {
            usual_sheets::file::to_json_with_assets(&self.inner)
        } else {
            usual_sheets::file::to_json(&self.inner)
        }
    }

    /// Encodes the full workbook into a packed binary checkpoint (for zero-copy handoff to
    /// `usual-wasm-io` without JSON serialization).
    #[wasm_bindgen(js_name = checkpointPacked)]
    #[must_use]
    pub fn checkpoint_packed(&self) -> Vec<u8> {
        usual_base::encode_checkpoint(&self.inner)
    }

    /// Restores a workbook from a packed binary checkpoint blob.
    ///
    /// # Errors
    /// Returns `invalid_file` if the checkpoint is corrupt or unsupported.
    #[wasm_bindgen(js_name = fromCheckpointPacked)]
    pub fn from_checkpoint_packed(bytes: &[u8]) -> Result<Workbook, JsError> {
        let inner: usual_sheets::Workbook =
            usual_base::decode_checkpoint(bytes).map_err(crate::wire_error)?;
        Ok(Self { inner, open: None })
    }

    /// Emits a full chunked binary checkpoint (manifest + pools + all row blocks).
    #[wasm_bindgen(js_name = checkpointFull)]
    #[must_use]
    pub fn checkpoint_full(&self) -> crate::checkpoint::WasmCheckpointDelta {
        use usual_base::ChunkedCheckpoint;
        crate::checkpoint::WasmCheckpointDelta::from_delta(self.inner.checkpoint_full())
    }

    /// Emits an incremental dirty chunked binary checkpoint and clears dirty flags.
    #[wasm_bindgen(js_name = checkpointDirty)]
    pub fn checkpoint_dirty(&mut self) -> crate::checkpoint::WasmCheckpointDelta {
        use usual_base::ChunkedCheckpoint;
        crate::checkpoint::WasmCheckpointDelta::from_delta(self.inner.checkpoint_dirty())
    }

    /// Restores a workbook from a binary manifest and packed chunk payloads.
    ///
    /// # Errors
    /// Returns `invalid_file` if the manifest or any chunk is missing or corrupt.
    #[wasm_bindgen(js_name = fromCheckpoint)]
    #[allow(clippy::needless_pass_by_value)]
    pub fn from_checkpoint(
        manifest: &[u8],
        keys: Vec<String>,
        data: &[u8],
        lengths: Vec<u32>,
    ) -> Result<Workbook, JsError> {
        use usual_base::ChunkedCheckpoint;
        let map = crate::checkpoint::chunk_slice_map(&keys, data, &lengths)?;
        let inner = usual_sheets::Workbook::from_checkpoint(manifest, &|k| map.get(k).copied())
            .map_err(crate::wire_error)?;
        Ok(Self { inner, open: None })
    }

    #[wasm_bindgen(js_name = structureProtected)]
    pub fn structure_protected(&self) -> bool {
        self.inner.structure_protected()
    }

    #[wasm_bindgen(js_name = structurePasswordRequired)]
    pub fn structure_password_required(&self) -> bool {
        self.inner.structure_password_required()
    }

    /// Authorizes workbook structure changes for the current session.
    ///
    /// # Errors
    /// When the password does not match.
    #[wasm_bindgen(js_name = authorizeStructure)]
    pub fn authorize_structure(&mut self, password: &str) -> Result<(), JsError> {
        self.inner.authorize_structure(password).map_err(error)?;
        self.invalidate();
        Ok(())
    }

    #[wasm_bindgen(js_name = hasSessionProtectionAccess)]
    pub fn has_session_protection_access(&self) -> bool {
        self.inner.has_session_protection_access()
    }

    #[wasm_bindgen(js_name = protectionPaused)]
    pub fn protection_paused(&self, sheet: &str) -> bool {
        self.inner.protection_paused(sheet)
    }

    /// Unlocked ranges on a protected sheet (JSON).
    ///
    /// # Errors
    /// When no sheet has the ID.
    #[wasm_bindgen(js_name = unlockedAreas)]
    pub fn unlocked_areas(&self, sheet: &str) -> Result<String, JsError> {
        to_json_str(&self.inner.unlocked_areas(sheet).map_err(error)?)
    }

    /// Whether every cell in the range can be edited.
    ///
    /// # Errors
    /// When no sheet has the ID or the range is invalid.
    #[wasm_bindgen(js_name = editableRange)]
    pub fn editable_range(
        &self,
        sheet: &str,
        start_row: u32,
        start_col: u32,
        end_row: u32,
        end_col: u32,
    ) -> Result<bool, JsError> {
        self.inner
            .editable_range(sheet, range_of(start_row, start_col, end_row, end_col))
            .map_err(error)
    }

    /// Pauses or resumes sheet or range protection.
    ///
    /// # Errors
    /// When the sheet, range or password is invalid.
    #[expect(
        clippy::needless_pass_by_value,
        reason = "wasm-bindgen takes optional strings by value"
    )]
    #[wasm_bindgen(js_name = accessProtection)]
    pub fn access_protection(
        &mut self,
        sheet: &str,
        range: Option<String>,
        password: &str,
        resume: bool,
    ) -> Result<(), JsError> {
        self.inner
            .access_protection(sheet, range.as_deref(), password, resume)
            .map_err(error)?;
        self.invalidate();
        Ok(())
    }

    /// Gives the workbook the access of whoever applies the next changes, and gives back the
    /// one it had. The access given is taken: its handle is spent.
    #[wasm_bindgen(js_name = swapAccess)]
    pub fn swap_access(&mut self, access: SheetAccess) -> SheetAccess {
        let had = self.inner.swap_access(access.inner);
        self.invalidate();
        SheetAccess { inner: had }
    }

    /// The ID of the latest change applied, which random numbers start from.
    #[wasm_bindgen(js_name = lastChange)]
    pub fn last_change(&self) -> Option<String> {
        self.inner.last_change().map(str::to_owned)
    }

    /// Puts back the latest change a refused change found.
    #[wasm_bindgen(js_name = setLastChange)]
    #[allow(
        clippy::needless_pass_by_value,
        reason = "wasm-bindgen takes optional strings by value"
    )]
    pub fn set_last_change(&mut self, id: Option<String>) {
        self.inner.set_last_change(id.as_deref());
    }

    /// Applies an operation, as JSON. Throws, having changed nothing, when it is refused.
    ///
    /// # Errors
    ///
    /// Why the operation was refused, or that it is not an operation.
    pub fn apply(&mut self, op: &str) -> Result<(), JsError> {
        let op = Op::from_json_str(op).map_err(json_error)?;
        self.inner.apply(op).map_err(error)?;
        self.invalidate();
        Ok(())
    }

    /// Apply one batch (operations as JSON) at the caller's clock and return `Applied` as JSON.
    /// With `change`, the batch is that change, its ID what random numbers start from.
    ///
    /// # Errors
    /// Why any operation was refused or malformed.
    #[wasm_bindgen(js_name = applyBatch)]
    pub fn apply_batch(
        &mut self,
        ops: &str,
        unix_ms: f64,
        utc_offset_minutes: f64,
        change: Option<String>,
    ) -> Result<String, JsError> {
        let ops = Op::vec_from_json_str(ops).map_err(json_error)?;
        let clock = clock_of(unix_ms, utc_offset_minutes);
        let applied = match change {
            Some(id) => self.inner.apply_change(ops, clock, &id),
            None => self.inner.apply_ops_at(ops, clock),
        }
        .map_err(error)?;
        self.note(&applied.changed);
        to_json_str(&applied)
    }

    /// Applies a batch of accepted changes (JSON array of `{ id, unixMs, utcOffsetMinutes, ops }`)
    /// without computing reverse operations or change summaries.
    ///
    /// # Errors
    /// Why any change was refused or malformed.
    #[wasm_bindgen(js_name = applyAccepted)]
    pub fn apply_accepted(&mut self, changes: &str) -> Result<(), JsError> {
        #[derive(serde::Deserialize)]
        #[serde(rename_all = "camelCase")]
        struct AcceptedSheetChange<'a> {
            id: std::borrow::Cow<'a, str>,
            unix_ms: f64,
            utc_offset_minutes: f64,
            #[serde(borrow)]
            ops: Vec<&'a serde_json::value::RawValue>,
        }
        let changes: Vec<AcceptedSheetChange<'_>> =
            serde_json::from_str(changes).map_err(json_error)?;
        if changes.is_empty() {
            return Ok(());
        }
        for change in changes {
            let mut ops = Vec::with_capacity(change.ops.len());
            for raw in change.ops {
                ops.push(Op::from_json_str(raw.get()).map_err(json_error)?);
            }
            let clock = clock_of(change.unix_ms, change.utc_offset_minutes);
            self.inner
                .apply_change_no_reverse(ops, clock, &change.id)
                .map_err(error)?;
        }
        self.invalidate();
        Ok(())
    }

    /// Fast path for a single `setCell` edit without JSON-parsing `Op`.
    ///
    /// # Errors
    /// When the edit is refused.
    #[wasm_bindgen(js_name = applySetCell)]
    pub fn apply_set_cell(
        &mut self,
        sheet: String,
        row: u32,
        col: u32,
        input: String,
        unix_ms: f64,
        utc_offset_minutes: f64,
    ) -> Result<String, JsError> {
        let op = Op::SetCell {
            sheet,
            row,
            col,
            input,
        };
        let applied = self
            .inner
            .apply_ops_at(vec![op], clock_of(unix_ms, utc_offset_minutes))
            .map_err(error)?;
        self.note(&applied.changed);
        to_json_str(&applied)
    }

    /// Fast path for a single summarized `setCell` edit without JSON-parsing `Op` or calling
    /// `lastChange()` separately. Returns JSON `{ reverse, changed, summary, previousChange? }`.
    ///
    /// # Errors
    /// When the edit is refused.
    #[wasm_bindgen(js_name = applySetCellSummarized)]
    #[allow(
        clippy::too_many_arguments,
        reason = "flat scalar WASM fast path avoids JSON serialization"
    )]
    pub fn apply_set_cell_summarized(
        &mut self,
        sheet: String,
        row: u32,
        col: u32,
        input: String,
        undo: bool,
        unix_ms: f64,
        utc_offset_minutes: f64,
        change: Option<String>,
    ) -> Result<String, JsError> {
        #[derive(serde::Serialize)]
        #[serde(rename_all = "camelCase")]
        struct WireSetCellSummarized {
            reverse: Vec<Op>,
            changed: usual_sheets::Changed,
            summary: usual_sheets::Summary,
            #[serde(skip_serializing_if = "Option::is_none")]
            previous_change: Option<String>,
        }
        let previous_change = self.inner.last_change().map(str::to_owned);
        let op = Op::SetCell {
            sheet,
            row,
            col,
            input,
        };
        let clock = clock_of(unix_ms, utc_offset_minutes);
        let summarized = match change {
            Some(id) => self
                .inner
                .apply_change_summarized(vec![op], undo, clock, &id),
            None => self.inner.apply_ops_summarized_at(vec![op], undo, clock),
        }
        .map_err(error)?;
        self.note(&summarized.applied.changed);
        to_json_str(&WireSetCellSummarized {
            reverse: summarized.applied.reverse,
            changed: summarized.applied.changed,
            summary: summarized.summary,
            previous_change,
        })
    }

    /// Apply a batch (operations as JSON) and return `Summarized` as JSON. With `change`, the
    /// batch is that change, its ID what random numbers start from.
    ///
    /// # Errors
    /// Why any operation was refused or malformed.
    #[wasm_bindgen(js_name = applySummarized)]
    pub fn apply_summarized(
        &mut self,
        ops: &str,
        undo: bool,
        unix_ms: f64,
        utc_offset_minutes: f64,
        change: Option<String>,
    ) -> Result<String, JsError> {
        let ops = Op::vec_from_json_str(ops).map_err(json_error)?;
        let clock = clock_of(unix_ms, utc_offset_minutes);
        let summarized = match change {
            Some(id) => self.inner.apply_change_summarized(ops, undo, clock, &id),
            None => self.inner.apply_ops_summarized_at(ops, undo, clock),
        }
        .map_err(error)?;
        self.note(&summarized.applied.changed);
        to_json_str(&summarized)
    }

    /// A range's values, inputs and formats by its address (`A1:D20`), as JSON.
    ///
    /// # Errors
    ///
    /// When there is no such sheet, it is not an address, or the range is too large to read.
    #[wasm_bindgen(js_name = readRange)]
    pub fn read_range(&self, sheet: &str, address: &str) -> Result<String, JsError> {
        to_json_str(&self.inner.read_range(sheet, address).map_err(error)?)
    }

    /// What a sheet, given by its ID or name, holds, in short (JSON).
    ///
    /// # Errors
    ///
    /// When there is no such sheet.
    #[wasm_bindgen(js_name = sheetSummary)]
    pub fn sheet_summary(&self, sheet: &str) -> Result<String, JsError> {
        to_json_str(&self.inner.sheet_summary(sheet).map_err(error)?)
    }

    /// Applies an operation (as JSON) at a time.
    ///
    /// # Errors
    ///
    /// Why the operation was refused, or that it is not an operation.
    #[wasm_bindgen(js_name = applyAt)]
    pub fn apply_at(
        &mut self,
        op: &str,
        unix_ms: f64,
        utc_offset_minutes: f64,
    ) -> Result<(), JsError> {
        let op = Op::from_json_str(op).map_err(json_error)?;
        self.inner
            .apply_at(op, clock_of(unix_ms, utc_offset_minutes))
            .map_err(error)?;
        self.invalidate();
        Ok(())
    }

    /// Sets the date and time `TODAY` and `NOW` see, for this copy's view.
    #[wasm_bindgen(js_name = setClock)]
    pub fn set_clock(&mut self, unix_ms: f64, utc_offset_minutes: f64) {
        self.inner.set_clock(clock_of(unix_ms, utc_offset_minutes));
        if let Some(open) = &mut self.open {
            open.recalculated();
        }
    }

    /// Moves the clock on: formulas are worked out again only when the date has changed.
    pub fn tick(&mut self, unix_ms: f64, utc_offset_minutes: f64) -> bool {
        let changed = self.inner.tick(clock_of(unix_ms, utc_offset_minutes));
        if changed && let Some(open) = &mut self.open {
            open.recalculated();
        }
        changed
    }

    /// The sheets, in order (JSON).
    ///
    /// # Errors
    /// When serialization fails.
    pub fn sheets(&self) -> Result<String, JsError> {
        to_json_str(&self.inner.sheets())
    }

    /// The cells of a sheet that have an input or spilled value, in compact wire JSON.
    ///
    /// # Errors
    ///
    /// When no sheet has the ID.
    pub fn cells(&self, sheet: &str) -> Result<String, JsError> {
        self.inner.open_cells_compact(sheet).map_err(error)
    }

    /// Starts following a sheet's cell deltas via `cellChanges` without serializing every cell.
    ///
    /// # Errors
    ///
    /// When no sheet has the ID.
    #[wasm_bindgen(js_name = watchCells)]
    pub fn watch_cells(&mut self, sheet: &str) -> Result<(), JsError> {
        self.open = None;
        self.inner.track_recalc(false);
        // Verify the sheet exists in O(1) before enabling tracking.
        let _ = self.inner.merges(sheet).map_err(error)?;
        self.inner.track_recalc(true);
        self.open = Some(OpenCells::new(sheet));
        Ok(())
    }

    /// One cell's view (JSON), or `None` when the cell is empty.
    ///
    /// # Errors
    ///
    /// When no sheet has the ID, or the coordinate is outside the engine limits.
    pub fn cell(&self, sheet: &str, row: u32, col: u32) -> Result<Option<String>, JsError> {
        let cell = self.inner.cell(sheet, row, col).map_err(error)?;
        cell.map(|c| to_json_str(&c)).transpose()
    }

    /// The cells of a rectangular area in compact wire JSON.
    ///
    /// # Errors
    ///
    /// When no sheet has the ID.
    #[wasm_bindgen(js_name = cellsIn)]
    pub fn cells_in(
        &self,
        sheet: &str,
        start_row: u32,
        start_col: u32,
        end_row: u32,
        end_col: u32,
    ) -> Result<String, JsError> {
        self.inner
            .cells_in_compact(
                sheet,
                Range {
                    start_row,
                    start_col,
                    end_row,
                    end_col,
                },
            )
            .map_err(error)
    }

    /// The last row and column on `sheet` with anything in them (JSON), or `None` when empty.
    ///
    /// # Errors
    ///
    /// When no sheet has the ID.
    #[wasm_bindgen(js_name = usedEnd)]
    pub fn used_end(&self, sheet: &str) -> Result<Option<String>, JsError> {
        let end = self.inner.used_end_of(sheet).map_err(error)?;
        end.map(|r| to_json_str(&r)).transpose()
    }

    /// The first column strictly after `col` in `row` with an input or spilled value.
    ///
    /// # Errors
    ///
    /// When no sheet has the ID.
    #[wasm_bindgen(js_name = nextInputCol)]
    pub fn next_input_col(&self, sheet: &str, row: u32, col: u32) -> Result<Option<u32>, JsError> {
        self.inner.next_input_col(sheet, row, col).map_err(error)
    }

    /// Ctrl+Arrow jump target from `(row, col)` (JSON `CellRef`).
    ///
    /// # Errors
    ///
    /// When no sheet has the ID.
    #[wasm_bindgen(js_name = jumpCell)]
    pub fn jump_cell(
        &self,
        sheet: &str,
        row: u32,
        col: u32,
        by_row: bool,
        forward: bool,
        count: u32,
    ) -> Result<String, JsError> {
        to_json_str(
            &self
                .inner
                .jump_cell(sheet, CellRef { row, col }, by_row, forward, count)
                .map_err(error)?,
        )
    }

    /// The contiguous data region around `(row, col)` (JSON `Range`).
    ///
    /// # Errors
    ///
    /// When no sheet has the ID.
    #[wasm_bindgen(js_name = currentRegion)]
    pub fn current_region(&self, sheet: &str, row: u32, col: u32) -> Result<String, JsError> {
        to_json_str(
            &self
                .inner
                .current_region(sheet, CellRef { row, col })
                .map_err(error)?,
        )
    }

    /// The cells of a sheet in compact wire JSON, and from now on followed by `cellChanges`.
    ///
    /// # Errors
    ///
    /// When no sheet has the ID.
    #[wasm_bindgen(js_name = openCells)]
    pub fn open_cells(&mut self, sheet: &str) -> Result<String, JsError> {
        self.open = None;
        self.inner.track_recalc(false);
        let encoded = self.inner.open_cells_compact(sheet).map_err(error)?;
        self.inner.track_recalc(true);
        self.open = Some(OpenCells::new(sheet));
        Ok(encoded)
    }

    /// What changed on the sheet `openCells` follows since it or this was last called:
    /// `None` when it must be read whole again (or none is followed), `Some("")` when nothing
    /// changed, or `Some(json)` with `{ areas, cells (compact), removed }`.
    ///
    /// # Errors
    ///
    /// When the followed sheet is gone, which then is no longer followed.
    #[wasm_bindgen(js_name = cellChanges)]
    pub fn cell_changes(&mut self) -> Result<Option<String>, JsError> {
        let Some(open) = self.open.as_mut().filter(|open| !open.whole()) else {
            return Ok(None);
        };
        match open.read(&mut self.inner) {
            Ok(ChangesRead::Unchanged) => Ok(Some(String::new())),
            Ok(ChangesRead::Whole) => Ok(None),
            Ok(ChangesRead::Delta(json)) => Ok(Some(json)),
            Err(e) => {
                self.open = None;
                self.inner.track_recalc(false);
                Err(error(e))
            }
        }
    }

    /// The selected cell's spill range and anchor formula (JSON, or `None`).
    ///
    /// # Errors
    /// When the cell or sheet is unknown.
    #[wasm_bindgen(js_name = spillRange)]
    pub fn spill_range(&self, sheet: &str, row: u32, col: u32) -> Result<Option<String>, JsError> {
        let range = self
            .inner
            .spill_range(sheet, CellRef { row, col })
            .map_err(error)?;
        range.map(|r| to_json_str(&r)).transpose()
    }

    /// The first circular reference, preferring the current sheet (JSON, or `None`).
    ///
    /// # Errors
    /// When no sheet has the ID.
    #[wasm_bindgen(js_name = circularReference)]
    pub fn circular_reference(&self, sheet: &str) -> Result<Option<String>, JsError> {
        let reference = self.inner.circular_reference(sheet).map_err(error)?;
        reference.map(|r| to_json_str(&r)).transpose()
    }

    /// One cell's format (JSON).
    ///
    /// # Errors
    /// When no sheet has the ID, or the coordinate is outside the engine limits.
    pub fn format(&self, sheet: &str, row: u32, col: u32) -> Result<String, JsError> {
        to_json_str(&self.inner.format(sheet, row, col).map_err(error)?)
    }

    /// The formatted cells, in row and then column order (JSON).
    ///
    /// # Errors
    /// When no sheet has the ID.
    pub fn formats(&self, sheet: &str) -> Result<String, JsError> {
        to_json_str(&self.inner.formats(sheet).map_err(error)?)
    }

    /// The formatted cells, as rectangles of the same format (JSON).
    ///
    /// # Errors
    /// When no sheet has the ID.
    #[wasm_bindgen(js_name = formatRegions)]
    pub fn format_regions(&self, sheet: &str) -> Result<String, JsError> {
        to_json_str(&self.inner.format_regions(sheet).map_err(error)?)
    }

    /// The marked border lines, as rectangles of the same line (JSON).
    ///
    /// # Errors
    /// When no sheet has the ID.
    #[wasm_bindgen(js_name = borderRegions)]
    pub fn border_regions(&self, sheet: &str) -> Result<String, JsError> {
        to_json_str(&self.inner.border_regions(sheet).map_err(error)?)
    }

    /// The marked border lines, horizontal and vertical (JSON).
    ///
    /// # Errors
    /// When no sheet has the ID.
    pub fn borders(&self, sheet: &str) -> Result<String, JsError> {
        to_json_str(&self.inner.borders(sheet).map_err(error)?)
    }

    /// The merged ranges, in top-left cell order (JSON).
    ///
    /// # Errors
    /// When no sheet has the ID.
    pub fn merges(&self, sheet: &str) -> Result<String, JsError> {
        to_json_str(&self.inner.merges(sheet).map_err(error)?)
    }

    /// The sheet size, row and column overrides, and frozen counts (JSON).
    ///
    /// # Errors
    /// When no sheet has the ID.
    pub fn layout(&self, sheet: &str) -> Result<String, JsError> {
        to_json_str(&self.inner.layout(sheet).map_err(error)?)
    }

    /// The linked cells, in row and then column order (JSON).
    ///
    /// # Errors
    /// When no sheet has the ID.
    pub fn links(&self, sheet: &str, stored_only: Option<bool>) -> Result<String, JsError> {
        let links = if stored_only.unwrap_or(false) {
            self.inner.stored_links(sheet)
        } else {
            self.inner.links(sheet)
        };
        to_json_str(&links.map_err(error)?)
    }

    /// The comment threads, by cell in row and then column order (JSON).
    ///
    /// # Errors
    /// When no sheet has the ID.
    pub fn comments(&self, sheet: &str) -> Result<String, JsError> {
        to_json_str(&self.inner.comments(sheet).map_err(error)?)
    }

    /// The sheet's filter, or null (JSON).
    ///
    /// # Errors
    /// When no sheet has the ID.
    pub fn filter(&self, sheet: &str) -> Result<String, JsError> {
        to_json_str(&self.inner.filter(sheet).map_err(error)?)
    }

    /// The rows the sheet's filter hides, in order.
    ///
    /// # Errors
    /// When no sheet has the ID.
    #[wasm_bindgen(js_name = filteredRows)]
    pub fn filtered_rows(&self, sheet: &str) -> Result<Vec<u32>, JsError> {
        self.inner.filtered_rows(sheet).map_err(error)
    }

    /// The tables, in the order they were added (JSON).
    ///
    /// # Errors
    /// When no sheet has the ID.
    pub fn tables(&self, sheet: &str) -> Result<String, JsError> {
        to_json_str(&self.inner.tables(sheet).map_err(error)?)
    }

    /// The notes on this sheet (JSON).
    ///
    /// # Errors
    /// When the sheet is unknown.
    pub fn notes(&self, sheet: &str) -> Result<String, JsError> {
        to_json_str(&self.inner.notes(sheet).map_err(error)?)
    }

    /// The sheet's conditional rules in priority order (JSON).
    ///
    /// # Errors
    /// When the sheet is unknown.
    #[wasm_bindgen(js_name = conditionalRules)]
    pub fn conditional_rules(&self, sheet: &str) -> Result<String, JsError> {
        to_json_str(&self.inner.conditional_rules(sheet).map_err(error)?)
    }

    /// Conditional effects in the supplied area (JSON).
    ///
    /// # Errors
    /// When the sheet or area is invalid.
    #[wasm_bindgen(js_name = conditionalFormats)]
    pub fn conditional_formats(
        &self,
        sheet: &str,
        start_row: u32,
        start_col: u32,
        end_row: u32,
        end_col: u32,
    ) -> Result<String, JsError> {
        to_json_str(
            &self
                .inner
                .conditional_formats(sheet, range_of(start_row, start_col, end_row, end_col))
                .map_err(error)?,
        )
    }

    /// Captures the source range for a clipboard command (JSON).
    ///
    /// # Errors
    /// When the sheet or source is invalid.
    #[wasm_bindgen(js_name = copyRange)]
    pub fn copy_range(
        &self,
        sheet: &str,
        start_row: u32,
        start_col: u32,
        end_row: u32,
        end_col: u32,
    ) -> Result<String, JsError> {
        to_json_str(
            &self
                .inner
                .copy_range(sheet, range_of(start_row, start_col, end_row, end_col))
                .map_err(error)?,
        )
    }

    /// Captures one sheet as a clipboard file.
    ///
    /// # Errors
    /// When the sheet is unknown.
    #[wasm_bindgen(js_name = copySheet)]
    pub fn copy_sheet(&self, sheet: &str) -> Result<String, JsError> {
        self.inner.copy_sheet(sheet).map_err(error)
    }

    /// The nearby range proposed by the `AutoSum` command, when there is one (JSON).
    ///
    /// # Errors
    /// When the sheet or address is invalid.
    #[wasm_bindgen(js_name = autoSumRange)]
    pub fn auto_sum_range(&self, sheet: &str, row: u32, col: u32) -> Result<String, JsError> {
        to_json_str(
            &self
                .inner
                .auto_sum_range(sheet, CellRef { row, col })
                .map_err(error)?,
        )
    }

    /// The sheet's drawing objects (JSON).
    ///
    /// # Errors
    /// When the sheet is invalid.
    pub fn drawings(&self, sheet: &str) -> Result<String, JsError> {
        to_json_str(&self.inner.drawings(sheet).map_err(error)?)
    }

    /// The sheet's pivot table definitions (JSON).
    ///
    /// # Errors
    /// When the sheet is invalid.
    #[wasm_bindgen(js_name = pivotTables)]
    pub fn pivot_tables(&self, sheet: &str) -> Result<String, JsError> {
        to_json_str(&self.inner.pivot_tables(sheet).map_err(error)?)
    }

    /// The calculated pivot table report (JSON).
    ///
    /// # Errors
    /// When the sheet or requested object is invalid.
    #[wasm_bindgen(js_name = pivotData)]
    pub fn pivot_data(&self, sheet: &str, id: &str) -> Result<String, JsError> {
        to_json_str(&self.inner.pivot_data(sheet, id).map_err(error)?)
    }

    /// The sheet's saved print settings (JSON).
    ///
    /// # Errors
    /// When the sheet does not exist.
    #[wasm_bindgen(js_name = pageLayout)]
    pub fn page_layout(&self, sheet: &str) -> Result<String, JsError> {
        to_json_str(self.inner.page_layout(sheet).map_err(error)?)
    }

    /// Plans the physical pages of a document (JSON in/out).
    ///
    /// # Errors
    /// When the request is malformed or the engine refuses it.
    #[wasm_bindgen(js_name = printPlan)]
    pub fn print_plan(&self, request: &str) -> Result<String, JsError> {
        let request: PrintPlanRequest = from_json(request)?;
        to_json_str(&self.inner.print_plan(&request).map_err(error)?)
    }

    /// All workbook-scoped defined names (JSON).
    ///
    /// # Errors
    /// When serialization fails.
    #[wasm_bindgen(js_name = definedNames)]
    pub fn defined_names(&self) -> Result<String, JsError> {
        to_json_str(&self.inner.defined_names())
    }

    /// What a sheet's cells, a defined name or a Sheet Table give a document (JSON in/out).
    ///
    /// # Errors
    /// `[missingAddress]` when there is no such sheet, anchor or address.
    #[wasm_bindgen(js_name = linkValue)]
    pub fn link_value(&self, sheet: &str, at: &str) -> Result<String, JsError> {
        let at: usual_sheets::LinkAddress = from_json(at)?;
        let value = self
            .inner
            .link_value(sheet, &at)
            .map_err(|_| JsError::new("[missingAddress] Missing address"))?;
        to_json_str(&value)
    }

    /// The documents' anchors the workbook's formulas name (JSON).
    ///
    /// # Errors
    /// When serialization fails.
    #[wasm_bindgen(js_name = dataLinks)]
    pub fn data_links(&self) -> Result<String, JsError> {
        to_json_str(&self.inner.data_links())
    }

    /// The places of a sheet a document can link to (JSON).
    ///
    /// # Errors
    /// When no sheet has the ID.
    #[wasm_bindgen(js_name = linkSources)]
    pub fn link_sources(&self, sheet: &str) -> Result<String, JsError> {
        to_json_str(&self.inner.link_sources(sheet).map_err(error)?)
    }

    /// The ID of the table or name a range of a sheet is exactly, if any.
    ///
    /// # Errors
    /// When no sheet has the ID.
    #[wasm_bindgen(js_name = linkAnchorAt)]
    pub fn link_anchor_at(
        &self,
        sheet: &str,
        start_row: u32,
        start_col: u32,
        end_row: u32,
        end_col: u32,
    ) -> Result<Option<String>, JsError> {
        self.inner
            .link_anchor_at(sheet, range_of(start_row, start_col, end_row, end_col))
            .map_err(error)
    }

    /// The name the next hidden link anchor takes (`_Link1`, `_Link2`, …).
    #[wasm_bindgen(js_name = nextLinkName)]
    pub fn next_link_name(&self) -> String {
        self.inner.next_link_name()
    }

    /// The links a formula names by names the workbook has no link for yet (JSON).
    ///
    /// # Errors
    /// When serialization fails.
    #[wasm_bindgen(js_name = unknownLinks)]
    pub fn unknown_links(&self, input: &str) -> Result<String, JsError> {
        to_json_str(&self.inner.unknown_links(input))
    }

    /// The links one cell's formula names, each once (JSON).
    ///
    /// # Errors
    /// When no sheet has the ID.
    #[wasm_bindgen(js_name = cellLinks)]
    pub fn cell_links(&self, sheet: &str, row: u32, col: u32) -> Result<String, JsError> {
        to_json_str(
            &self
                .inner
                .cell_data_links(sheet, CellRef { row, col })
                .map_err(error)?,
        )
    }

    /// The link the workbook keeps for a document's anchor, if any (JSON, or `None`).
    ///
    /// # Errors
    /// When serialization fails.
    #[wasm_bindgen(js_name = dataLink)]
    pub fn data_link(&self, part: &str, anchor: &str) -> Result<Option<String>, JsError> {
        self.inner
            .data_link(part, anchor)
            .map(|link| to_json_str(&link))
            .transpose()
    }

    /// The references of the links one sheet's formulas name, each once (JSON).
    ///
    /// # Errors
    /// When no sheet has the ID.
    #[wasm_bindgen(js_name = sheetLinkReferences)]
    pub fn sheet_link_references(&self, sheet: &str) -> Result<String, JsError> {
        to_json_str(&self.inner.sheet_link_references(sheet).map_err(error)?)
    }

    /// The cells a Sheet Table or defined name covers, by its ID (JSON, or `None`).
    ///
    /// # Errors
    /// When serialization fails.
    #[wasm_bindgen(js_name = linkAnchorArea)]
    pub fn link_anchor_area(&self, anchor: &str) -> Result<Option<String>, JsError> {
        self.inner
            .link_anchor_area(anchor)
            .map(|area| to_json_str(&area))
            .transpose()
    }

    /// What a formula gives in a cell without being put there (JSON).
    ///
    /// # Errors
    /// When the worksheet or address is invalid.
    #[wasm_bindgen(js_name = evaluateFormula)]
    pub fn evaluate_formula(
        &self,
        sheet: &str,
        row: u32,
        col: u32,
        input: &str,
    ) -> Result<String, JsError> {
        to_json_str(
            &self
                .inner
                .evaluate_formula(sheet, CellRef { row, col }, input)
                .map_err(error)?,
        )
    }

    /// The colours of the imported workbook's theme, or null (JSON).
    ///
    /// # Errors
    /// When serialization fails.
    pub fn theme(&self) -> Result<String, JsError> {
        to_json_str(&self.inner.theme())
    }

    /// The workbook's calculation mode (JSON).
    ///
    /// # Errors
    /// When serialization fails.
    #[wasm_bindgen(js_name = calculationMode)]
    pub fn calculation_mode(&self) -> Result<String, JsError> {
        to_json_str(&self.inner.calculation_mode())
    }

    /// The worksheet's row and column outline groups (JSON).
    ///
    /// # Errors
    /// When the sheet does not exist.
    #[wasm_bindgen(js_name = outlineGroups)]
    pub fn outline_groups(&self, sheet: &str) -> Result<String, JsError> {
        to_json_str(&self.inner.outline_groups(sheet).map_err(error)?)
    }

    /// The validation rule that applies to a cell (JSON).
    ///
    /// # Errors
    /// When the worksheet or address is invalid.
    #[wasm_bindgen(js_name = dataValidation)]
    pub fn data_validation(&self, sheet: &str, row: u32, col: u32) -> Result<String, JsError> {
        to_json_str(
            &self
                .inner
                .data_validation(sheet, CellRef { row, col })
                .map_err(error)?,
        )
    }

    /// The choices a list rule offers in the cell's dropdown (JSON).
    ///
    /// # Errors
    /// When the worksheet or address is invalid.
    #[wasm_bindgen(js_name = validationChoices)]
    pub fn validation_choices(&self, sheet: &str, row: u32, col: u32) -> Result<String, JsError> {
        to_json_str(
            &self
                .inner
                .validation_choices(sheet, CellRef { row, col })
                .map_err(error)?,
        )
    }

    /// Checks a prospective input against the cell's validation rule (JSON).
    ///
    /// # Errors
    /// When the worksheet, address or input is invalid.
    #[wasm_bindgen(js_name = validateCellInput)]
    pub fn validate_cell_input(
        &self,
        sheet: &str,
        row: u32,
        col: u32,
        input: &str,
    ) -> Result<String, JsError> {
        to_json_str(
            &self
                .inner
                .validate_cell_input(sheet, CellRef { row, col }, input)
                .map_err(error)?,
        )
    }

    /// Preview of a delimiter split, including the first occupied destination (JSON).
    ///
    /// # Errors
    /// When the range, delimiters or output cells are invalid.
    #[allow(clippy::too_many_arguments)]
    #[expect(
        clippy::needless_pass_by_value,
        reason = "wasm-bindgen takes optional strings by value"
    )]
    #[wasm_bindgen(js_name = splitTextPreview)]
    pub fn split_text_preview(
        &self,
        sheet: &str,
        start_row: u32,
        start_col: u32,
        end_row: u32,
        end_col: u32,
        delimiters: &str,
        options: Option<String>,
    ) -> Result<String, JsError> {
        let range = range_of(start_row, start_col, end_row, end_col);
        let delimiters: Vec<SplitDelimiter> = from_json(delimiters)?;
        let options: SplitOptions = match options {
            Some(ref s) => from_json(s)?,
            None => SplitOptions::default(),
        };
        to_json_str(
            &self
                .inner
                .split_text_preview(sheet, range, &delimiters, &options)
                .map_err(error)?,
        )
    }

    /// Excel's Circle Invalid Data: the cells of the range that fail their validation rule (JSON).
    ///
    /// # Errors
    /// When the worksheet or range is invalid.
    #[wasm_bindgen(js_name = invalidCells)]
    pub fn invalid_cells(
        &self,
        sheet: &str,
        start_row: u32,
        start_col: u32,
        end_row: u32,
        end_col: u32,
    ) -> Result<String, JsError> {
        to_json_str(
            &self
                .inner
                .invalid_cells(sheet, range_of(start_row, start_col, end_row, end_col))
                .map_err(error)?,
        )
    }

    /// Writes Flash Fill can learn from the destination's examples (JSON).
    ///
    /// # Errors
    /// When the range, destination or examples are invalid.
    #[wasm_bindgen(js_name = flashFillPreview)]
    pub fn flash_fill_preview(
        &self,
        sheet: &str,
        start_row: u32,
        start_col: u32,
        end_row: u32,
        end_col: u32,
        output_column: u32,
    ) -> Result<String, JsError> {
        to_json_str(
            &self
                .inner
                .flash_fill_preview(
                    sheet,
                    range_of(start_row, start_col, end_row, end_col),
                    output_column,
                )
                .map_err(error)?,
        )
    }

    /// Rows that Remove Duplicates would remove from the selected range.
    ///
    /// # Errors
    /// When the worksheet, range or columns are invalid.
    #[allow(clippy::too_many_arguments)]
    #[wasm_bindgen(js_name = duplicateRows)]
    pub fn duplicate_rows(
        &self,
        sheet: &str,
        start_row: u32,
        start_col: u32,
        end_row: u32,
        end_col: u32,
        columns: &[u32],
        has_header: bool,
    ) -> Result<Vec<u32>, JsError> {
        self.inner
            .duplicate_rows(
                sheet,
                range_of(start_row, start_col, end_row, end_col),
                columns,
                has_header,
            )
            .map_err(error)
    }

    /// The sheet's slicers (JSON).
    ///
    /// # Errors
    /// When the sheet is invalid.
    pub fn slicers(&self, sheet: &str) -> Result<String, JsError> {
        to_json_str(&self.inner.slicers(sheet).map_err(error)?)
    }

    /// The distinct values a slicer can select (JSON).
    ///
    /// # Errors
    /// When the sheet or requested object is invalid.
    #[wasm_bindgen(js_name = slicerValues)]
    pub fn slicer_values(&self, sheet: &str, id: &str) -> Result<String, JsError> {
        to_json_str(&self.inner.slicer_values(sheet, id).map_err(error)?)
    }

    /// Chart data for an Insert gallery type (JSON).
    ///
    /// # Errors
    /// When the sheet or requested object is invalid.
    #[wasm_bindgen(js_name = insertChartData)]
    pub fn insert_chart_data(&self, sheet: &str, id: &str) -> Result<String, JsError> {
        to_json_str(&self.inner.insert_chart_data(sheet, id).map_err(error)?)
    }

    /// The charts, bottom to top (JSON).
    ///
    /// # Errors
    /// When no sheet has the ID.
    pub fn charts(&self, sheet: &str) -> Result<String, JsError> {
        to_json_str(&self.inner.charts(sheet).map_err(error)?)
    }

    /// A chart's labels and series values, read from the cells (JSON).
    ///
    /// # Errors
    /// When no sheet has the ID, or no chart on it has `id`.
    #[wasm_bindgen(js_name = chartData)]
    pub fn chart_data(&self, sheet: &str, id: &str) -> Result<String, JsError> {
        to_json_str(&self.inner.chart_data(sheet, id).map_err(error)?)
    }
}

/// Every function formulas can call, with its category, syntax and description (JSON).
///
/// # Errors
/// When serialization fails.
#[wasm_bindgen(js_name = functionCatalog)]
pub fn function_catalog() -> Result<String, JsError> {
    to_json_str(&usual_sheets::function_catalog())
}

/// A formula as it is when copied `rows` down and `cols` right (negative: up, left).
#[wasm_bindgen(js_name = translateFormula)]
pub fn translate_formula(input: &str, rows: i32, cols: i32) -> String {
    usual_sheets::translate_formula(input, i64::from(rows), i64::from(cols))
}

/// A formula moved from one cell to another while transposing a copied range.
#[wasm_bindgen(js_name = transposeFormula)]
pub fn transpose_formula(
    input: &str,
    from_row: u32,
    from_col: u32,
    to_row: u32,
    to_col: u32,
) -> String {
    usual_sheets::transpose_formula(
        input,
        CellRef {
            row: from_row,
            col: from_col,
        },
        CellRef {
            row: to_row,
            col: to_col,
        },
    )
}

/// A number as a format shows it (automatic format when `format` is `None`), as JSON.
///
/// # Errors
/// When the format is not a number format.
#[expect(
    clippy::needless_pass_by_value,
    reason = "wasm-bindgen takes optional strings by value"
)]
#[wasm_bindgen(js_name = formatNumber)]
pub fn format_number(value: f64, format: Option<String>) -> Result<String, JsError> {
    let format: Option<NumberFormat> = format.as_deref().map(from_json).transpose()?;
    to_json_str(&numfmt::format_number(value, format.as_ref()))
}

/// The display of a typed formatted number, for choosing its column's width.
///
/// # Errors
/// When the format is not a number format.
#[expect(
    clippy::needless_pass_by_value,
    reason = "wasm-bindgen takes optional strings by value"
)]
#[wasm_bindgen(js_name = formattedEntryDisplay)]
pub fn formatted_entry_display(
    input: &str,
    format: Option<String>,
    year: i32,
) -> Result<Option<String>, JsError> {
    let format: Option<NumberFormat> = format.as_deref().map(from_json).transpose()?;
    Ok(numfmt::formatted_entry_display(
        input,
        format.as_ref(),
        year,
    ))
}

/// The pattern a number format shows by: its own, or its kind's; `None` for automatic.
///
/// # Errors
/// When the format is not a number format.
#[wasm_bindgen(js_name = numberFormatPattern)]
pub fn number_format_pattern(format: &str) -> Result<Option<String>, JsError> {
    let format: NumberFormat = from_json(format)?;
    Ok(numfmt::pattern_of(&format))
}

/// Whether a custom number format pattern can be read.
#[wasm_bindgen(js_name = isValidNumberFormat)]
pub fn is_valid_number_format(pattern: &str) -> bool {
    numfmt::is_valid_pattern(pattern)
}

/// The number format after Increase (`more`) or Decrease decimal places (JSON, or `None`).
///
/// # Errors
/// When the format or the value is not one.
#[expect(
    clippy::needless_pass_by_value,
    reason = "wasm-bindgen takes optional strings by value"
)]
#[wasm_bindgen(js_name = changeDecimals)]
pub fn change_decimals(
    format: Option<String>,
    value: Option<String>,
    more: bool,
) -> Result<Option<String>, JsError> {
    let format: Option<NumberFormat> = format.as_deref().map(from_json).transpose()?;
    let value: Option<Value> = value.as_deref().map(from_json).transpose()?;
    numfmt::change_decimals(format.as_ref(), value.as_ref(), more)
        .map(|changed| to_json_str(&changed))
        .transpose()
}

/// A Home number format preset (JSON in/out).
///
/// # Errors
/// When the preset name is unknown.
#[wasm_bindgen(js_name = homeNumberFormat)]
pub fn home_number_format(preset: &str) -> Result<String, JsError> {
    let preset: HomeNumberFormat = from_json(preset)?;
    to_json_str(&usual_sheets::home_number_format(preset))
}

/// Named cell styles for the Home gallery (JSON).
///
/// # Errors
/// When serialization fails.
#[wasm_bindgen(js_name = cellStyleCatalog)]
pub fn cell_style_catalog() -> Result<String, JsError> {
    to_json_str(&usual_sheets::cell_style_catalog())
}

/// Named table styles for the Home gallery (JSON).
///
/// # Errors
/// When serialization fails.
#[wasm_bindgen(js_name = tableStyleCatalog)]
pub fn table_style_catalog() -> Result<String, JsError> {
    to_json_str(&usual_sheets::table_style_catalog())
}

/// Colors for the default workbook theme's color picker (JSON).
///
/// # Errors
/// When serialization fails.
#[wasm_bindgen(js_name = themeColors)]
pub fn theme_colors() -> Result<String, JsError> {
    to_json_str(&usual_sheets::theme_colors())
}

/// Shape presets for the Insert gallery (JSON).
///
/// # Errors
/// When serialization fails.
#[wasm_bindgen(js_name = shapeCatalog)]
pub fn shape_catalog() -> Result<String, JsError> {
    to_json_str(&usual_sheets::shape_catalog())
}

/// Chart presets for the Insert gallery (JSON).
///
/// # Errors
/// When serialization fails.
#[wasm_bindgen(js_name = insertChartCatalog)]
pub fn insert_chart_catalog() -> Result<String, JsError> {
    to_json_str(&usual_sheets::insert_chart_catalog())
}

/// The highest native workbook version this build supports.
#[wasm_bindgen(js_name = fileVersion)]
pub fn file_version() -> u32 {
    usual_sheets::file::VERSION
}

impl Workbook {
    /// Notes what an applied change changed on the followed sheet.
    fn note(&mut self, changed: &usual_sheets::Changed) {
        if let Some(open) = &mut self.open {
            open.changed(changed);
        }
    }

    /// Something changed without saying what: the followed sheet is read whole next time.
    fn invalidate(&mut self) {
        if let Some(open) = &mut self.open {
            open.invalidate();
        }
    }
}

/// The core's error in the canonical JSON wire format.
// By value, as `map_err` passes it.
#[allow(clippy::needless_pass_by_value)]
fn error(e: usual_sheets::Error) -> JsError {
    crate::wire_code(e.code(), &e.to_string())
}

/// Reads a workbook file from JSON. Asset lending/sharing is handled by the JS asset registry.
fn read_file(json: &str) -> Result<usual_sheets::Workbook, JsError> {
    usual_sheets::file::from_json(json).map_err(error)
}
