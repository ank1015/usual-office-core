//! Canvas bindings in the shared wasm module (spec/canvas/README.md, "The handle").
//!
//! Everything crosses as JSON text or as primitive arguments: operations, contexts and queries
//! come in as JSON, reads go out as JSON, and bytes cross as `Uint8Array`s beside the JSON.
use std::collections::BTreeMap;

use crate::canvas_view::{DeltaMask, EditorDelta, EditorSnapshot, MirrorTracker, RenderBundle};
use usual_canvas::comments::CommentsQuery;
use usual_canvas::components::Library;
use usual_canvas::design::{ComponentsQuery, TokensQuery};
use usual_canvas::elements::{
    CountTextOptions, ElementHtmlOptions, FrameHtmlOptions, RenderOptions, SearchOptions,
    SelectOptions, TreeOptions, VersionHtmlOptions,
};
use usual_canvas::html::{OutlineOptions, ReadHtmlOptions};
use usual_canvas::model::LibraryAsset;
use usual_canvas::reads::{DesignContextQuery, ReadingOrderOptions, SummaryQuery};
use usual_canvas::tokens::TokenKind;
use usual_canvas::{Context, ContextInput, Op};
use wasm_bindgen::prelude::*;

#[wasm_bindgen(typescript_custom_section)]
const CANVAS_TYPES: &str = r#"
/** An operation of any part of the canvas: the canvas root's, or one module's `{ type, … }`. */
export type CanvasOp =
  | CanvasCanvasOp
  | CanvasTokenOp
  | CanvasComponentOp
  | CanvasProtoOp
  | Exclude<CanvasElementOp, { type: 'restoreHtml' }>
  | { type: string; [field: string]: unknown };
/** What `check` returns (CANVAS-AGENT-007). */
export type CanvasChecked =
  | { ok: true; changes: CanvasChange[]; issues: CanvasIssue[] }
  | { ok: false; code: string; message: string; details?: unknown };
/** A refusal as the engine throws it: an Error whose message is this object as JSON. */
export type CanvasRefusal = { code: string; message: string; details?: unknown };
"#;

/// A refusal, thrown as an `Error` whose message is `{ code, message, details? }` as JSON, so
/// that `details` (such as the frames a `conflict` names) reaches the caller.
// By value, as `map_err` passes it.
#[allow(clippy::needless_pass_by_value)]
fn refusal(e: usual_canvas::Error) -> JsError {
    crate::wire_error(e)
}

fn invalid(message: impl std::fmt::Display) -> JsError {
    refusal(usual_canvas::Error::invalid(message.to_string()))
}

fn clean_json_error(e: &serde_json::Error) -> usual_canvas::Error {
    usual_canvas::Error::invalid(usual_base::validate::json_message(e))
}

/// A value sent as JSON. The message is `serde_json`'s, without the place in the text.
fn read<T: serde::de::DeserializeOwned>(json: &str) -> Result<T, JsError> {
    parse(json).map_err(refusal)
}

/// An optional argument sent as JSON: empty, `null` or `undefined` text as the default.
fn options<T: serde::de::DeserializeOwned + Default>(json: Option<&str>) -> Result<T, JsError> {
    match json.map(str::trim) {
        None | Some("" | "null" | "undefined") => Ok(T::default()),
        Some(json) => read(json),
    }
}

fn out<T: serde::Serialize>(value: &T) -> Result<String, JsError> {
    serde_json::to_string(value).map_err(invalid)
}

/// A value sent as JSON, as the engine's error.
fn parse<T: serde::de::DeserializeOwned>(json: &str) -> Result<T, usual_canvas::Error> {
    serde_json::from_str(json).map_err(|e| clean_json_error(&e))
}

/// Operations sent as JSON, with each `Uint8Array` replaced by `{ "$bytes": index }`.
/// Parses directly from raw JSON slices without building intermediate `serde_json::Value` ASTs.
fn parse_ops(ops_json: &str, data: &[u8], lengths: &[u32]) -> Result<Vec<Op>, usual_canvas::Error> {
    let trimmed = ops_json.trim_start();
    let raw_items: Vec<&serde_json::value::RawValue> = if trimmed.starts_with('[') {
        serde_json::from_str(ops_json).map_err(|e| clean_json_error(&e))?
    } else {
        let one: &serde_json::value::RawValue =
            serde_json::from_str(ops_json).map_err(|e| clean_json_error(&e))?;
        vec![one]
    };
    let mut side: Vec<Option<Vec<u8>>> = usual_base::asset::split_packed(data, lengths)?
        .into_iter()
        .map(Some)
        .collect();
    raw_items
        .into_iter()
        .map(|item| {
            let mut op = Op::from_json_str(item.get())?;
            op.take_bytes(&mut side)?;
            // Named assets are resolved into `$bytes` by the JS asset registry before crossing WASM;
            // any remaining unresolved asset ID triggers the canonical `unknown asset` error.
            op.take_assets(|_| None)?;
            Ok(op)
        })
        .collect()
}

fn read_ops(ops_json: &str, data: &[u8], lengths: &[u32]) -> Result<Vec<Op>, JsError> {
    parse_ops(ops_json, data, lengths).map_err(refusal)
}

fn parse_context(json: &str) -> Result<Context, usual_canvas::Error> {
    let input: ContextInput = parse(json)?;
    Context::from_input(input)
}

fn context(json: &str) -> Result<Context, JsError> {
    parse_context(json).map_err(refusal)
}

#[allow(clippy::cast_precision_loss)]
fn number(n: u64) -> f64 {
    n as f64
}

/// A batch's result: `CanvasApplied` as JSON, each asset's bytes in its reverses crossing
/// beside it (named in the JSON as `{ "$bytes": index }`), as `apply` takes them.
#[wasm_bindgen]
#[derive(Debug)]
pub struct CanvasBatchResult {
    json: String,
    data: Vec<u8>,
    lengths: Vec<u32>,
    delta: Option<String>,
}

#[wasm_bindgen]
impl CanvasBatchResult {
    #[wasm_bindgen(js_name = takeJson)]
    pub fn take_json(&mut self) -> String {
        std::mem::take(&mut self.json)
    }

    #[wasm_bindgen(js_name = takeData)]
    pub fn take_data(&mut self) -> Vec<u8> {
        std::mem::take(&mut self.data)
    }

    #[wasm_bindgen(js_name = takeLengths)]
    pub fn take_lengths(&mut self) -> Vec<u32> {
        std::mem::take(&mut self.lengths)
    }

    #[wasm_bindgen(js_name = takeDelta)]
    pub fn take_delta(&mut self) -> Option<String> {
        self.delta.take()
    }
}

fn batch_result(
    mut applied: usual_canvas::Applied,
    delta: Option<EditorDelta>,
) -> Result<JsValue, JsError> {
    let mut side = Vec::new();
    for op in applied
        .reverse
        .iter_mut()
        .chain(applied.stream_reverse.iter_mut().flatten())
    {
        op.put_bytes(&mut side);
    }
    if side.is_empty() {
        #[derive(serde::Serialize)]
        struct WireFastBatch<'a> {
            applied: &'a usual_canvas::Applied,
            #[serde(skip_serializing_if = "Option::is_none")]
            delta: Option<EditorDelta>,
        }
        let wire = out(&WireFastBatch {
            applied: &applied,
            delta,
        })?;
        return Ok(JsValue::from_str(&wire));
    }
    let mut data = Vec::new();
    let mut lengths = Vec::with_capacity(side.len());
    for bytes in &side {
        data.extend_from_slice(bytes);
        lengths.push(u32::try_from(bytes.len()).map_err(invalid)?);
    }
    let delta_json = delta.as_ref().map(out).transpose()?;
    Ok(JsValue::from(CanvasBatchResult {
        json: out(&applied)?,
        data,
        lengths,
        delta: delta_json,
    }))
}

/// One canvas tab, held in the module's memory. Call `free()` when done with it.
#[wasm_bindgen]
#[derive(Debug, Default)]
pub struct Canvas {
    inner: usual_canvas::Canvas,
    delta_mask: Option<DeltaMask>,
    mirror_tracker: Option<MirrorTracker>,
    unit_depth: usize,
}

#[wasm_bindgen]
#[allow(
    clippy::needless_pass_by_value,
    reason = "wasm-bindgen takes optional strings and number arrays by value"
)]
impl Canvas {
    /// An empty canvas: one page, no frames.
    #[wasm_bindgen(constructor)]
    pub fn new() -> Self {
        Self::default()
    }

    /// Encodes the full canvas into a packed binary checkpoint blob.
    #[wasm_bindgen(js_name = checkpointPacked)]
    #[must_use]
    pub fn checkpoint_packed(&self) -> Vec<u8> {
        usual_base::encode_checkpoint(&self.inner)
    }

    /// Restores a canvas from a packed binary checkpoint blob.
    ///
    /// # Errors
    /// Returns `invalid_file` if the checkpoint is corrupt or unsupported.
    #[wasm_bindgen(js_name = fromCheckpointPacked)]
    pub fn from_checkpoint_packed(bytes: &[u8]) -> Result<Canvas, JsError> {
        let inner: usual_canvas::Canvas =
            usual_base::decode_checkpoint(bytes).map_err(crate::wire_error)?;
        Ok(Self {
            inner,
            delta_mask: None,
            mirror_tracker: None,
            unit_depth: 0,
        })
    }

    /// Emits a full chunked binary checkpoint (manifest + all frame chunks).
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

    /// Restores a canvas from a binary manifest and packed chunk payloads.
    ///
    /// # Errors
    /// Returns `invalid_file` if the manifest or any chunk is missing or corrupt.
    #[wasm_bindgen(js_name = fromCheckpoint)]
    pub fn from_checkpoint(
        manifest: &[u8],
        keys: Vec<String>,
        data: &[u8],
        lengths: Vec<u32>,
    ) -> Result<Canvas, JsError> {
        use usual_base::ChunkedCheckpoint;
        let map = crate::checkpoint::chunk_slice_map(&keys, data, &lengths)?;
        let inner = usual_canvas::Canvas::from_checkpoint(manifest, &|k| map.get(k).copied())
            .map_err(crate::wire_error)?;
        Ok(Self {
            inner,
            delta_mask: None,
            mirror_tracker: None,
            unit_depth: 0,
        })
    }

    /// The canvas a native file holds. Asset data the file keeps beside it comes as `ids`
    /// with their bytes one after another in `data`, cut at `lengths`.
    ///
    /// # Errors
    ///
    /// Why the file was refused (`invalid_file`).
    /// With `loading`, a video whose bytes are not given is taken as loading
    /// (CANVAS-MODEL-002): `fillAsset` gives them later.
    #[wasm_bindgen(js_name = fromJson)]
    pub fn from_json(
        json: &str,
        ids: Vec<String>,
        data: &[u8],
        lengths: Vec<u32>,
        loading: Option<bool>,
    ) -> Result<Canvas, JsError> {
        let parts = usual_base::asset::split_packed(data, &lengths).map_err(refusal)?;
        if parts.len() != ids.len() {
            return Err(invalid("each asset id has its bytes"));
        }
        let beside: BTreeMap<String, Vec<u8>> = ids.into_iter().zip(parts).collect();
        let beside = (!beside.is_empty()).then_some(&beside);
        let inner = if loading == Some(true) {
            usual_canvas::Canvas::from_json_loading(json, beside)
        } else {
            usual_canvas::Canvas::from_json(json, beside)
        };
        Ok(Self {
            inner: inner.map_err(refusal)?,
            delta_mask: None,
            mirror_tracker: None,
            unit_depth: 0,
        })
    }

    /// The canvas's native file. With `assetData` false, assets are written without their
    /// bytes, which the caller keeps beside the file.
    ///
    /// # Errors
    ///
    /// `conflict` while a unit is open.
    #[wasm_bindgen(js_name = toJson)]
    pub fn to_json(&self, asset_data: bool) -> Result<String, JsError> {
        self.inner.to_json(asset_data).map_err(refusal)
    }

    /// A new HTML tab's page canvas (HTML-MODEL-001), made by the context's author.
    ///
    /// # Errors
    ///
    /// When the context is not read.
    #[wasm_bindgen(js_name = createHtml)]
    pub fn create_html(context_json: &str) -> Result<Canvas, JsError> {
        let cx = context(context_json)?;
        Ok(Self {
            inner: usual_canvas::Canvas::new_html(&cx).map_err(refusal)?,
            delta_mask: None,
            mirror_tracker: None,
            unit_depth: 0,
        })
    }

    /// `"canvas"` or `"html"` (HTML-MODEL-001).
    pub fn kind(&self) -> String {
        match self.inner.kind() {
            usual_canvas::Kind::Canvas => "canvas".into(),
            usual_canvas::Kind::Html => "html".into(),
        }
    }

    /// A page canvas made from a copy of a frame (HTML-TAB-002). This canvas is unchanged.
    ///
    /// # Errors
    ///
    /// `not_found` for an unknown frame, `invalid_value` for a standalone one.
    #[wasm_bindgen(js_name = htmlPage)]
    pub fn html_page(&self, frame: &str, context_json: &str) -> Result<Canvas, JsError> {
        let cx = context(context_json)?;
        Ok(Self {
            inner: self.inner.html_page(frame, &cx).map_err(refusal)?,
            delta_mask: None,
            mirror_tracker: None,
            unit_depth: 0,
        })
    }

    /// The canvas's revision (CANVAS-AGENT-003).
    pub fn revision(&self) -> f64 {
        number(self.inner.revision())
    }

    /// Applies a batch: operations as JSON, their `Uint8Array`s as `{ "$bytes": index }` into
    /// `data` cut at `lengths`, and the context as JSON. Returns `CanvasApplied` as JSON.
    ///
    /// # Errors
    ///
    /// The refusal; nothing changed.
    pub fn apply(
        &mut self,
        ops_json: &str,
        data: &[u8],
        lengths: Vec<u32>,
        context_json: &str,
    ) -> Result<JsValue, JsError> {
        let ops = read_ops(ops_json, data, &lengths)?;
        let cx = context(context_json)?;
        let applied = self.inner.apply(ops, &cx).map_err(refusal)?;
        let delta = if self.unit_depth == 0
            && let Some(mask) = self.delta_mask.as_mut()
        {
            let tracker = self
                .mirror_tracker
                .get_or_insert_with(|| MirrorTracker::snapshot(&self.inner));
            mask.note(&applied.changes, &self.inner, tracker);
            let built = EditorDelta::read(&self.inner, mask);
            *mask = DeltaMask::default();
            Some(built)
        } else {
            None
        };
        batch_result(applied, delta)
    }

    /// Runs a batch as `apply` would and undoes it (CANVAS-AGENT-007). Returns `CanvasChecked`
    /// as JSON.
    ///
    /// # Errors
    ///
    /// When the operations or the context are not read.
    pub fn check(
        &self,
        ops_json: &str,
        data: &[u8],
        lengths: Vec<u32>,
        context_json: &str,
    ) -> Result<String, JsError> {
        // An operation or context that is not read is a refusal like any other (`ok: false`).
        let read = parse_ops(ops_json, data, &lengths)
            .and_then(|ops| parse_context(context_json).map(|cx| (ops, cx)));
        match read {
            Ok((ops, cx)) => out(&self.inner.check(ops, &cx)),
            Err(e) => out(&usual_canvas::Checked::Refused {
                ok: false,
                code: e.code().to_owned(),
                message: e.message().to_owned(),
                details: e.details().cloned(),
            }),
        }
    }

    /// Starts an atomic unit (CANVAS-AGENT-006).
    #[wasm_bindgen(js_name = beginUnit)]
    pub fn begin_unit(&mut self) {
        self.unit_depth += 1;
        self.inner.begin_unit();
    }

    /// Ends the innermost unit, returning its batches as one `CanvasApplied`, as JSON.
    ///
    /// # Errors
    ///
    /// `invalid_value` when no unit is open.
    #[wasm_bindgen(js_name = commitUnit)]
    pub fn commit_unit(&mut self) -> Result<JsValue, JsError> {
        let applied = self.inner.commit_unit().map_err(refusal)?;
        self.unit_depth = self.unit_depth.saturating_sub(1);
        let delta = if self.unit_depth == 0
            && let Some(mask) = self.delta_mask.as_mut()
        {
            let tracker = self
                .mirror_tracker
                .get_or_insert_with(|| MirrorTracker::snapshot(&self.inner));
            mask.note(&applied.changes, &self.inner, tracker);
            let built = EditorDelta::read(&self.inner, mask);
            *mask = DeltaMask::default();
            Some(built)
        } else {
            None
        };
        batch_result(applied, delta)
    }

    /// Undoes the innermost unit's batches, returning the `CanvasChange[]` undoing made, as JSON.
    ///
    /// # Errors
    ///
    /// `invalid_value` when no unit is open.
    #[wasm_bindgen(js_name = rollbackUnit)]
    pub fn rollback_unit(&mut self) -> Result<String, JsError> {
        let changes = self.inner.rollback_unit().map_err(refusal)?;
        self.unit_depth = self.unit_depth.saturating_sub(1);
        out(&changes)
    }

    /// Lightweight mirror of the canvas shell (metadata only; no HTML sources or asset bytes),
    /// and starts tracking incremental `CanvasEditorDelta`s on subsequent `apply` / `commitUnit`.
    ///
    /// # Errors
    ///
    /// When the snapshot cannot be serialized.
    #[wasm_bindgen(js_name = editorSnapshot)]
    pub fn editor_snapshot(&mut self) -> Result<String, JsError> {
        self.delta_mask = Some(DeltaMask::default());
        self.mirror_tracker = Some(MirrorTracker::snapshot(&self.inner));
        out(&EditorSnapshot::read(&self.inner))
    }

    /// Consumes any pending `CanvasEditorDelta` (for example after `setLibraries`), or `undefined`.
    ///
    /// # Errors
    ///
    /// When the delta cannot be serialized.
    #[wasm_bindgen(js_name = takeEditorDelta)]
    pub fn take_editor_delta(&mut self) -> Result<Option<String>, JsError> {
        let Some(mask) = self.delta_mask.as_mut() else {
            return Ok(None);
        };
        if !mask.dirty {
            return Ok(None);
        }
        let built = out(&EditorDelta::read(&self.inner, mask))?;
        *mask = DeltaMask::default();
        Ok(Some(built))
    }

    /// Bundled frame render: render HTML + unmarked list + referenced assets + used font families
    /// in a single engine call.
    ///
    /// # Errors
    ///
    /// `not_found` for an unknown frame; options not read.
    #[wasm_bindgen(js_name = renderFrameBundle)]
    pub fn render_frame_bundle(
        &self,
        frame: &str,
        options_json: Option<String>,
    ) -> Result<String, JsError> {
        let opts: RenderOptions = options(options_json.as_deref())?;
        out(&RenderBundle::read(self.inner.state(), frame, &opts).map_err(refusal)?)
    }

    /// Evaluates multiple CSS selectors against a list of elements in one call.
    ///
    /// # Errors
    ///
    /// `not_found` for an unknown frame; invalid JSON arguments.
    #[wasm_bindgen(js_name = matchSelectors)]
    pub fn match_selectors(
        &self,
        frame: &str,
        elements_json: &str,
        selectors_json: &str,
    ) -> Result<String, JsError> {
        let elements: Vec<String> = read(elements_json)?;
        let selectors: Vec<String> = read(selectors_json)?;
        out(&self
            .inner
            .state()
            .match_selectors(frame, &elements, &selectors)
            .map_err(refusal)?)
    }

    /// The canvas summary (CANVAS-AGENT-008): `CanvasSummaryQuery` in, `CanvasSummary` out.
    ///
    /// # Errors
    ///
    /// `not_found` for an unknown page.
    pub fn summary(&self, query_json: Option<String>) -> Result<String, JsError> {
        let query: SummaryQuery = options(query_json.as_deref())?;
        out(&self.inner.state().summary(&query).map_err(refusal)?)
    }

    /// `CanvasPageEntry[]` as JSON.
    ///
    /// # Errors
    ///
    /// When the result cannot be written.
    pub fn pages(&self) -> Result<String, JsError> {
        out(&self.inner.state().pages_read())
    }

    /// `CanvasFrameEntry[]` as JSON.
    ///
    /// # Errors
    ///
    /// `not_found` for an unknown page.
    pub fn frames(&self, page: Option<String>) -> Result<String, JsError> {
        out(&self
            .inner
            .state()
            .frames_read(page.as_deref())
            .map_err(refusal)?)
    }

    /// `CanvasFrameEntry` as JSON.
    ///
    /// # Errors
    ///
    /// `not_found` for an unknown frame.
    pub fn frame(&self, frame: &str) -> Result<String, JsError> {
        out(&self.inner.state().frame_read(frame).map_err(refusal)?)
    }

    /// A frame's HTML in a form (CANVAS-EL-008, -010): `CanvasFrameHtmlOptions` as JSON.
    ///
    /// # Errors
    ///
    /// `not_found` for an unknown frame; the options not read.
    #[wasm_bindgen(js_name = frameHtml)]
    pub fn frame_html(&self, frame: &str, options_json: Option<String>) -> Result<String, JsError> {
        let opts: FrameHtmlOptions = options(options_json.as_deref())?;
        self.inner.state().frame_html(frame, &opts).map_err(refusal)
    }

    /// `CanvasRenderOptions` in, `CanvasRendered` out, as JSON (CANVAS-EL-009).
    ///
    /// # Errors
    ///
    /// `not_found` for an unknown frame; the options not read.
    #[wasm_bindgen(js_name = renderFrame)]
    pub fn render_frame(
        &self,
        frame: &str,
        options_json: Option<String>,
    ) -> Result<String, JsError> {
        let opts: RenderOptions = options(options_json.as_deref())?;
        out(&self
            .inner
            .state()
            .render_frame(frame, &opts)
            .map_err(refusal)?)
    }

    /// `CanvasLayerEntry[]` as JSON (CANVAS-EDIT-041).
    ///
    /// # Errors
    ///
    /// `not_found` for an unknown frame.
    #[wasm_bindgen(js_name = layers)]
    pub fn layers(&self, frame: &str) -> Result<String, JsError> {
        out(&self.inner.state().layers(frame).map_err(refusal)?)
    }

    /// `CanvasTreeOptions` in, `CanvasTreeEntry[]` out, as JSON (CANVAS-EL-032).
    ///
    /// # Errors
    ///
    /// `not_found` for an unknown frame or element.
    #[wasm_bindgen(js_name = elementTree)]
    pub fn element_tree(
        &self,
        frame: &str,
        options_json: Option<String>,
    ) -> Result<String, JsError> {
        let opts: TreeOptions = options(options_json.as_deref())?;
        out(&self
            .inner
            .state()
            .element_tree(frame, &opts)
            .map_err(refusal)?)
    }

    /// `CanvasElementEntry` as JSON (CANVAS-EL-033).
    ///
    /// # Errors
    ///
    /// `not_found` for an unknown frame or element.
    pub fn element(&self, frame: &str, element: &str) -> Result<String, JsError> {
        out(&self
            .inner
            .state()
            .element_read(frame, element)
            .map_err(refusal)?)
    }

    /// `CanvasChildNode[]` as JSON (CANVAS-EL-033).
    ///
    /// # Errors
    ///
    /// `not_found` for an unknown frame or element.
    #[wasm_bindgen(js_name = childNodes)]
    pub fn child_nodes(&self, frame: &str, element: &str) -> Result<String, JsError> {
        out(&self
            .inner
            .state()
            .child_nodes(frame, element)
            .map_err(refusal)?)
    }

    /// `CanvasAncestor[]` as JSON (CANVAS-EL-033).
    ///
    /// # Errors
    ///
    /// `not_found` for an unknown frame or element.
    pub fn ancestors(&self, frame: &str, element: &str) -> Result<String, JsError> {
        out(&self
            .inner
            .state()
            .ancestors(frame, element)
            .map_err(refusal)?)
    }

    /// `CanvasHyperlink` as JSON (CANVAS-EL-028).
    ///
    /// # Errors
    ///
    /// `not_found` for an unknown frame or element.
    pub fn hyperlink(&self, frame: &str, element: &str) -> Result<String, JsError> {
        out(&self
            .inner
            .state()
            .hyperlink(frame, element)
            .map_err(refusal)?)
    }

    /// The selector that finds the element in the agent and render forms (CANVAS-AGENT-010).
    ///
    /// # Errors
    ///
    /// `not_found` for an unknown frame or element.
    #[wasm_bindgen(js_name = elementSelector)]
    pub fn element_selector(&self, frame: &str, element: &str) -> Result<String, JsError> {
        self.inner
            .state()
            .element_selector(frame, element)
            .map_err(refusal)
    }

    /// An element's HTML (CANVAS-EL-033): `CanvasElementHtmlOptions` as JSON.
    ///
    /// # Errors
    ///
    /// `not_found` for an unknown frame or element; the options not read.
    #[wasm_bindgen(js_name = elementHtml)]
    pub fn element_html(
        &self,
        frame: &str,
        element: &str,
        options_json: Option<String>,
    ) -> Result<String, JsError> {
        let opts: ElementHtmlOptions = options(options_json.as_deref())?;
        self.inner
            .state()
            .element_html(frame, element, &opts)
            .map_err(refusal)
    }

    /// `CanvasReadHtmlOptions` in, `{ revision } & CanvasReadHtml` out, as JSON
    /// (CANVAS-AGENT-009).
    ///
    /// # Errors
    ///
    /// `not_found`, `invalid_value` for options out of range.
    #[wasm_bindgen(js_name = readHtml)]
    pub fn read_html(&self, frame: &str, options_json: Option<String>) -> Result<String, JsError> {
        let opts: ReadHtmlOptions = options(options_json.as_deref())?;
        out(&self
            .inner
            .state()
            .read_html(frame, &opts)
            .map_err(refusal)?)
    }

    /// `CanvasOutlineOptions` in, `{ revision } & CanvasOutline` out, as JSON (CANVAS-AGENT-011).
    ///
    /// # Errors
    ///
    /// `not_found`, `invalid_value` for options out of range.
    pub fn outline(&self, frame: &str, options_json: Option<String>) -> Result<String, JsError> {
        let opts: OutlineOptions = options(options_json.as_deref())?;
        out(&self.inner.state().outline(frame, &opts).map_err(refusal)?)
    }

    /// `CanvasSearchOptions` in, `CanvasSearched` out, as JSON (CANVAS-AGENT-012).
    ///
    /// # Errors
    ///
    /// `not_found` for an unknown frame or page, `invalid_value` for options out of range.
    pub fn search(&self, query: &str, options_json: Option<String>) -> Result<String, JsError> {
        let opts: SearchOptions = options(options_json.as_deref())?;
        out(&self.inner.state().search(query, &opts).map_err(refusal)?)
    }

    /// `replaceText`'s dry run (CANVAS-AGENT-015): `CanvasCountTextOptions` in,
    /// `{ revision } & CanvasTextCount` out, as JSON.
    ///
    /// # Errors
    ///
    /// `not_found` for an unknown frame, `invalid_value` for an empty `find`, `too_large`.
    #[wasm_bindgen(js_name = countText)]
    pub fn count_text(
        &self,
        frame: &str,
        find: &str,
        options_json: Option<String>,
    ) -> Result<String, JsError> {
        let opts: CountTextOptions = options(options_json.as_deref())?;
        out(&self
            .inner
            .state()
            .count_text(frame, find, &opts)
            .map_err(refusal)?)
    }

    /// `CanvasSelectOptions` in, `{ revision } & CanvasSelected` out, as JSON
    /// (CANVAS-AGENT-014).
    ///
    /// # Errors
    ///
    /// `not_found`, `invalid_selector`, `unsupported_selector`, `invalid_value`.
    pub fn select(
        &self,
        frame: &str,
        selector: &str,
        options_json: Option<String>,
    ) -> Result<String, JsError> {
        let opts: SelectOptions = options(options_json.as_deref())?;
        out(&self
            .inner
            .state()
            .select(frame, selector, &opts)
            .map_err(refusal)?)
    }

    /// `selectMany` (CANVAS-AGENT-014): `frames_json` a `string[]` or `"all"`; `CanvasSelectedMany`
    /// out, as JSON.
    ///
    /// # Errors
    ///
    /// `not_found`, `invalid_selector`, `unsupported_selector`, `invalid_value`.
    #[wasm_bindgen(js_name = selectMany)]
    pub fn select_many(
        &self,
        frames_json: &str,
        selector: &str,
        options_json: Option<String>,
    ) -> Result<String, JsError> {
        let trimmed = frames_json.trim();
        let frames: Option<Vec<String>> = if trimmed == "\"all\"" {
            None
        } else {
            Some(
                serde_json::from_str(trimmed)
                    .map_err(|_| invalid("frames is an id array or 'all'"))?,
            )
        };
        let opts: SelectOptions = options(options_json.as_deref())?;
        out(&self
            .inner
            .state()
            .select_many(frames.as_deref(), selector, opts.limit)
            .map_err(refusal)?)
    }

    /// Whether an element matches a selector (CANVAS-AGENT-014).
    ///
    /// # Errors
    ///
    /// `not_found`, `invalid_selector`, `unsupported_selector`.
    pub fn matches(&self, frame: &str, element: &str, selector: &str) -> Result<bool, JsError> {
        self.inner
            .state()
            .matches(frame, element, selector)
            .map_err(refusal)
    }

    /// `CanvasFrameAssets` as JSON (CANVAS-AGENT-027).
    ///
    /// # Errors
    ///
    /// `not_found` for an unknown frame.
    #[wasm_bindgen(js_name = frameAssets)]
    pub fn frame_assets(&self, frame: &str) -> Result<String, JsError> {
        out(&self.inner.state().frame_assets(frame).map_err(refusal)?)
    }

    /// The id of the data link an element names, or `undefined` (CANVAS-LINK-005).
    ///
    /// # Errors
    ///
    /// `not_found` for an unknown frame or element.
    #[wasm_bindgen(js_name = elementLink)]
    pub fn element_link(&self, frame: &str, element: &str) -> Result<Option<String>, JsError> {
        self.inner
            .state()
            .element_link(frame, element)
            .map_err(refusal)
    }

    /// The value an anchor gives (CANVAS-LINK-007), as JSON: `text`, `table`, or `picture`
    /// naming its asset.
    ///
    /// # Errors
    ///
    /// `not_found` for an unknown anchor; `missingAddress` when its element is gone.
    #[wasm_bindgen(js_name = linkValue)]
    pub fn link_value(&self, anchor: &str) -> Result<String, JsError> {
        out(&self.inner.state().link_value(anchor).map_err(refusal)?)
    }

    /// `CanvasGuide[]` as JSON.
    ///
    /// # Errors
    ///
    /// When the result cannot be written.
    pub fn guides(&self, page: Option<String>) -> Result<String, JsError> {
        out(&self.inner.state().guides_read(page.as_deref()))
    }

    /// `CanvasAssetEntry[]` as JSON.
    ///
    /// # Errors
    ///
    /// When the result cannot be written.
    pub fn assets(&self) -> Result<String, JsError> {
        out(&self.inner.state().assets_read())
    }

    /// The ids of the assets whose bytes are still loading (CANVAS-MODEL-002).
    #[wasm_bindgen(js_name = loadingAssets)]
    pub fn loading_assets(&self) -> Vec<String> {
        self.inner.loading_assets()
    }

    /// Gives a loading asset its bytes (CANVAS-MODEL-002). Not an edit: no change is made.
    ///
    /// # Errors
    ///
    /// `not_found` for an unknown asset, `conflict` for one not loading, and why the bytes are
    /// refused.
    #[wasm_bindgen(js_name = fillAsset)]
    pub fn fill_asset(&mut self, asset: &str, bytes: Vec<u8>) -> Result<(), JsError> {
        self.inner.fill_asset(asset, bytes).map_err(refusal)?;
        if let Some(mask) = self.delta_mask.as_mut() {
            mask.dirty = true;
            mask.assets = true;
        }
        Ok(())
    }

    /// # Errors
    ///
    /// `not_found` for an unknown asset.
    #[wasm_bindgen(js_name = assetBytes)]
    pub fn asset_bytes(&self, asset: &str) -> Result<crate::assets::JsUint8Array, JsError> {
        self.inner
            .asset_bytes(asset)
            .map(crate::assets::slice_to_uint8_array)
            .map_err(refusal)
    }

    /// `CanvasAssetUses` as JSON.
    ///
    /// # Errors
    ///
    /// `not_found` for an unknown asset.
    #[wasm_bindgen(js_name = assetUses)]
    pub fn asset_uses(&self, asset: &str) -> Result<String, JsError> {
        out(&self.inner.asset_uses(asset).map_err(refusal)?)
    }

    /// `CanvasFontFamily[]` as JSON.
    ///
    /// # Errors
    ///
    /// When the result cannot be written.
    pub fn fonts(&self) -> Result<String, JsError> {
        out(&self.inner.state().fonts_read())
    }

    /// `CanvasFamilyUse[]` as JSON.
    ///
    /// # Errors
    ///
    /// `not_found` for an unknown frame.
    #[wasm_bindgen(js_name = fontFamilies)]
    pub fn font_families(&self, frame: Option<String>) -> Result<String, JsError> {
        out(&self
            .inner
            .state()
            .font_families(frame.as_deref())
            .map_err(refusal)?)
    }

    /// `CanvasVersionEntry[]` as JSON.
    ///
    /// # Errors
    ///
    /// `not_found` for an unknown frame.
    pub fn versions(&self, frame: &str) -> Result<String, JsError> {
        out(&self.inner.state().versions_read(frame).map_err(refusal)?)
    }

    /// # Errors
    ///
    /// `not_found` for an unknown frame or version.
    #[wasm_bindgen(js_name = versionHtml)]
    pub fn version_html(
        &self,
        frame: &str,
        version: &str,
        options_json: Option<String>,
    ) -> Result<String, JsError> {
        let opts: VersionHtmlOptions = options(options_json.as_deref())?;
        self.inner
            .state()
            .version_form(frame, version, &opts)
            .map_err(refusal)
    }

    /// `CanvasReadingOrderOptions` in, `string[]` out, as JSON.
    ///
    /// # Errors
    ///
    /// `not_found` for an unknown page.
    #[wasm_bindgen(js_name = readingOrder)]
    pub fn reading_order(
        &self,
        page: &str,
        options_json: Option<String>,
    ) -> Result<String, JsError> {
        let options_: ReadingOrderOptions = options(options_json.as_deref())?;
        out(&self
            .inner
            .state()
            .reading_order(page, &options_)
            .map_err(refusal)?)
    }

    /// `CanvasStreamInfo[]` as JSON.
    ///
    /// # Errors
    ///
    /// When the result cannot be written.
    pub fn streams(&self) -> Result<String, JsError> {
        out(&self.inner.state().streams_read())
    }

    /// `CanvasCommentsQuery` in, `CanvasThreadView[]` out, as JSON.
    ///
    /// # Errors
    ///
    /// When the query is not read.
    pub fn comments(&self, query_json: Option<String>) -> Result<String, JsError> {
        let query: CommentsQuery = options(query_json.as_deref())?;
        out(&self.inner.state().comments_read(&query))
    }

    /// `CanvasThreadView` as JSON.
    ///
    /// # Errors
    ///
    /// `not_found` for an unknown comment.
    pub fn comment(&self, comment: &str) -> Result<String, JsError> {
        out(&self.inner.comment(comment).map_err(refusal)?)
    }

    /// `Record<string, CanvasCommentCount>` as JSON.
    ///
    /// # Errors
    ///
    /// When the result cannot be written.
    #[wasm_bindgen(js_name = commentCounts)]
    pub fn comment_counts(&self) -> Result<String, JsError> {
        out(&self.inner.state().comment_counts())
    }

    /// `CanvasLinkView[]` as JSON.
    ///
    /// # Errors
    ///
    /// When the result cannot be written.
    pub fn links(&self, frame: Option<String>) -> Result<String, JsError> {
        out(&self.inner.state().links_read(frame.as_deref()))
    }

    /// `CanvasAnchor[]` as JSON.
    ///
    /// # Errors
    ///
    /// When the result cannot be written.
    pub fn anchors(&self) -> Result<String, JsError> {
        out(&self.inner.anchors())
    }

    /// `CanvasDesignContextQuery` in, `CanvasDesignContext` out, as JSON.
    ///
    /// # Errors
    ///
    /// When the query is not read.
    #[wasm_bindgen(js_name = designContext)]
    pub fn design_context(&self, query_json: Option<String>) -> Result<String, JsError> {
        let query: DesignContextQuery = options(query_json.as_deref())?;
        out(&self.inner.state().design_context(&query))
    }

    /// `CanvasLibrary[]` as JSON: the publications of the workbook's other canvas tabs
    /// (CANVAS-COMP-029).
    ///
    /// # Errors
    ///
    /// `invalid_value` when the libraries are not read.
    #[wasm_bindgen(js_name = setLibraries)]
    pub fn set_libraries(
        &mut self,
        libraries_json: &str,
        assets_json: Option<String>,
        data: Option<Vec<u8>>,
        lengths: Option<Vec<u32>>,
    ) -> Result<(), JsError> {
        let libraries: Vec<Library> = read(libraries_json)?;
        let mut assets: Vec<LibraryAsset> = options(assets_json.as_deref())?;
        let bytes = usual_base::asset::split_packed(
            data.as_deref().unwrap_or_default(),
            lengths.as_deref().unwrap_or_default(),
        )
        .map_err(refusal)?;
        if bytes.len() != assets.len() {
            return Err(invalid("each library asset comes with its bytes"));
        }
        for (asset, bytes) in assets.iter_mut().zip(bytes) {
            asset.bytes = std::sync::Arc::from(bytes);
        }
        self.inner.set_libraries(libraries);
        self.inner.set_library_assets(assets);
        if let Some(mask) = self.delta_mask.as_mut() {
            mask.dirty = true;
            mask.libraries = true;
        }
        Ok(())
    }

    /// `CanvasTokensQuery` in, `CanvasToken[]` out, as JSON.
    ///
    /// # Errors
    ///
    /// When the query is not read.
    pub fn tokens(&self, query_json: Option<String>) -> Result<String, JsError> {
        let query: TokensQuery = options(query_json.as_deref())?;
        out(&self.inner.state().tokens_read(&query))
    }

    /// `CanvasTheme[]` as JSON.
    ///
    /// # Errors
    ///
    /// When the result cannot be written.
    #[wasm_bindgen(js_name = tokenThemes)]
    pub fn token_themes(&self) -> Result<String, JsError> {
        out(&self.inner.state().token_themes())
    }

    /// The value a token comes to under a theme (an id or a name), or `undefined`.
    #[wasm_bindgen(js_name = resolveToken)]
    pub fn resolve_token(&self, name: &str, theme: Option<String>) -> Option<String> {
        self.inner.state().tokens.resolve(name, theme.as_deref())
    }

    /// `--<stem>-N` with the smallest free N for a token kind.
    ///
    /// # Errors
    ///
    /// `invalid_value` for an unknown kind.
    #[wasm_bindgen(js_name = nextTokenName)]
    pub fn next_token_name(&self, kind: &str) -> Result<String, JsError> {
        let kind = match kind {
            "color" => TokenKind::Color,
            "opacity" => TokenKind::Opacity,
            "radius" => TokenKind::Radius,
            "spacing" => TokenKind::Spacing,
            "container" => TokenKind::Container,
            "breakpoint" => TokenKind::Breakpoint,
            "fontFamily" => TokenKind::FontFamily,
            "fontWeight" => TokenKind::FontWeight,
            "fontSize" => TokenKind::FontSize,
            "lineHeight" => TokenKind::LineHeight,
            "letterSpacing" => TokenKind::LetterSpacing,
            other => return Err(invalid(format!("kind: unknown variant `{other}`"))),
        };
        Ok(self.inner.state().tokens.next_token_name(kind))
    }

    /// `CanvasTokenUsage` as JSON.
    ///
    /// # Errors
    ///
    /// When the result cannot be written.
    #[wasm_bindgen(js_name = tokenUsage)]
    pub fn token_usage(&self, name: &str) -> Result<String, JsError> {
        out(&self.inner.state().token_usage(name))
    }

    /// The theme id a frame's root names, or `undefined`.
    ///
    /// # Errors
    ///
    /// `not_found` for an unknown frame.
    #[wasm_bindgen(js_name = frameTheme)]
    pub fn frame_theme(&self, frame: &str) -> Result<Option<String>, JsError> {
        self.inner.state().frame_theme(frame).map_err(refusal)
    }

    /// The `<style data-uo-tokens>` block of a frame's render form, or `undefined`.
    ///
    /// # Errors
    ///
    /// `not_found` for an unknown frame.
    #[wasm_bindgen(js_name = tokenBlock)]
    pub fn token_block(&self, frame: &str) -> Result<Option<String>, JsError> {
        self.inner.state().token_block(frame).map_err(refusal)
    }

    /// The token block for all tokens.
    #[wasm_bindgen(js_name = tokensCss)]
    pub fn tokens_css(&self) -> String {
        self.inner.state().tokens.tokens_css()
    }

    /// The tokens as a Tailwind `@theme` block.
    #[wasm_bindgen(js_name = tokensTailwind)]
    pub fn tokens_tailwind(&self) -> String {
        self.inner.state().tokens.tokens_tailwind()
    }

    /// The tokens as Markdown tables.
    #[wasm_bindgen(js_name = tokensMarkdown)]
    pub fn tokens_markdown(&self) -> String {
        self.inner.state().tokens.tokens_markdown()
    }

    /// One paragraph on the tokens for an agent.
    #[wasm_bindgen(js_name = tokensBrief)]
    pub fn tokens_brief(&self) -> String {
        self.inner.state().tokens.tokens_brief()
    }

    /// `CanvasComponentsQuery` in, `CanvasCatalogEntry[]` out, as JSON.
    ///
    /// # Errors
    ///
    /// When the query is not read.
    pub fn components(&self, query_json: Option<String>) -> Result<String, JsError> {
        let query: ComponentsQuery = options(query_json.as_deref())?;
        out(&self.inner.state().components_read(&query))
    }

    /// `CanvasComponentView` as JSON.
    ///
    /// # Errors
    ///
    /// `not_found` for an unknown component.
    pub fn component(&self, component: &str) -> Result<String, JsError> {
        out(&self
            .inner
            .state()
            .component_read(component)
            .map_err(refusal)?)
    }

    /// The one-line signature of a component.
    ///
    /// # Errors
    ///
    /// `not_found` for an unknown component.
    #[wasm_bindgen(js_name = componentSignature)]
    pub fn component_signature(&self, component: &str) -> Result<String, JsError> {
        self.inner
            .state()
            .component_signature(component)
            .map_err(refusal)
    }

    /// `CanvasRevisionEntry[]` as JSON, newest first.
    ///
    /// # Errors
    ///
    /// `not_found` for an unknown component.
    #[wasm_bindgen(js_name = componentRevisions)]
    pub fn component_revisions(&self, component: &str, full: bool) -> Result<String, JsError> {
        out(&self
            .inner
            .state()
            .component_revisions(component, full)
            .map_err(refusal)?)
    }

    /// `CanvasUsageRead[]` as JSON: a component's instances in every frame.
    ///
    /// # Errors
    ///
    /// `not_found` for an unknown component.
    #[wasm_bindgen(js_name = componentUsages)]
    pub fn component_usages(&self, component: &str) -> Result<String, JsError> {
        out(&self
            .inner
            .state()
            .component_usages(component)
            .map_err(refusal)?)
    }

    /// `CanvasUsageRead[]` as JSON: every instance of a frame.
    ///
    /// # Errors
    ///
    /// `not_found` for an unknown frame.
    pub fn instances(&self, frame: &str) -> Result<String, JsError> {
        out(&self.inner.state().instances_read(frame).map_err(refusal)?)
    }

    /// `{ props?: Record<string, CanvasPreviewValue> }` in, the preview sheet's document out.
    ///
    /// # Errors
    ///
    /// `not_found`, `invalid_value` or `too_large`.
    #[wasm_bindgen(js_name = componentPreview)]
    pub fn component_preview(
        &self,
        component: &str,
        options_json: Option<String>,
    ) -> Result<String, JsError> {
        #[derive(serde::Deserialize, Default)]
        #[serde(default, deny_unknown_fields)]
        struct PreviewOptions {
            props: std::collections::BTreeMap<String, usual_canvas::components::PreviewValue>,
        }
        let options: PreviewOptions = options(options_json.as_deref())?;
        self.inner
            .state()
            .component_preview(component, &options.props)
            .map_err(refusal)
    }

    /// `CanvasCandidateOptions` in, `CanvasCandidate[]` out, as JSON.
    ///
    /// # Errors
    ///
    /// When the options are not read.
    #[wasm_bindgen(js_name = componentCandidates)]
    pub fn component_candidates(&self, options_json: Option<String>) -> Result<String, JsError> {
        let options: usual_canvas::components::CandidateOptions = options(options_json.as_deref())?;
        out(&self
            .inner
            .state()
            .component_candidates(options)
            .map_err(refusal)?)
    }

    /// `CanvasPublication | null` as JSON.
    ///
    /// # Errors
    ///
    /// When the result cannot be written.
    pub fn publication(&self) -> Result<String, JsError> {
        out(&self.inner.state().components.publication)
    }

    /// `string[] | null` in (the components to publish, or all), `CanvasPublishEntry[]` out.
    ///
    /// # Errors
    ///
    /// When the list is not read.
    #[wasm_bindgen(js_name = publishPreview)]
    pub fn publish_preview(&self, components_json: Option<String>) -> Result<String, JsError> {
        let components: Option<Vec<String>> = options(components_json.as_deref())?;
        out(&self.inner.state().publish_preview(components.as_deref()))
    }

    /// `CanvasLibraryLink[]` as JSON.
    ///
    /// # Errors
    ///
    /// When the result cannot be written.
    #[wasm_bindgen(js_name = libraryLinks)]
    pub fn library_links(&self) -> Result<String, JsError> {
        out(&self.inner.state().components.library_links())
    }

    /// `CanvasLibraryUpdate[]` as JSON.
    ///
    /// # Errors
    ///
    /// When the result cannot be written.
    #[wasm_bindgen(js_name = libraryUpdates)]
    pub fn library_updates(&self) -> Result<String, JsError> {
        out(&self.inner.state().library_updates())
    }

    /// `CanvasFlowStart | null` as JSON.
    ///
    /// # Errors
    ///
    /// `not_found` for an unknown page.
    #[wasm_bindgen(js_name = flowStart)]
    pub fn flow_start(&self, page: &str) -> Result<String, JsError> {
        out(&self.inner.state().flow_start_read(page).map_err(refusal)?)
    }

    /// `CanvasInteraction[]` as JSON.
    ///
    /// # Errors
    ///
    /// `not_found` for an unknown frame or element.
    pub fn interactions(&self, frame: &str, element: &str) -> Result<String, JsError> {
        out(&self
            .inner
            .state()
            .interactions_read(frame, element)
            .map_err(refusal)?)
    }

    /// `CanvasPrototype` as JSON.
    ///
    /// # Errors
    ///
    /// When the result cannot be written.
    pub fn prototype(&self) -> Result<String, JsError> {
        out(&self.inner.state().prototype_read())
    }

    /// The bytes of frame HTML the engine has parsed (CANVAS-EL-035).
    #[wasm_bindgen(js_name = parseCount)]
    pub fn parse_count(&self) -> f64 {
        number(self.inner.parse_count())
    }
}
