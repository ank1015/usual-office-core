//! Canvas bindings in the shared wasm module (spec/canvas/README.md, "The handle").
use std::collections::BTreeMap;

use super::to_js;
use usual_canvas::comments::CommentsQuery;
use usual_canvas::reads::{DesignContextQuery, ReadingOrderOptions, SummaryQuery};
use usual_canvas::{Context, ContextInput, Op};
use wasm_bindgen::prelude::*;

#[wasm_bindgen(typescript_custom_section)]
const CANVAS_TYPES: &str = r#"
/** An operation of any part of the canvas: the canvas root's, or one module's `{ type, … }`. */
export type CanvasOp = CanvasCanvasOp | { type: string; [field: string]: unknown };
/** What `check` returns (CANVAS-AGENT-007). */
export type CanvasChecked =
  | { ok: true; changes: CanvasChange[]; issues: CanvasIssue[] }
  | { ok: false; code: string; message: string; details?: unknown };
/** A refusal as the engine throws it, before the wrapper makes it a `CoreError`. */
export type CanvasRefusal = { code: string; message: string; details?: unknown };
"#;

/// A refusal, thrown as `{ code, message, details? }` so that `details` (such as the frames a
/// `conflict` names) reaches the caller.
// By value, as `map_err` passes it.
#[allow(clippy::needless_pass_by_value)]
fn refusal(e: usual_canvas::Error) -> JsValue {
    #[derive(serde::Serialize)]
    struct Refusal<'a> {
        code: &'a str,
        message: &'a str,
        #[serde(skip_serializing_if = "Option::is_none")]
        details: Option<&'a serde_json::Value>,
    }
    to_js(&Refusal {
        code: e.code(),
        message: e.message(),
        details: e.details(),
    })
    .unwrap_or_else(JsValue::from)
}

fn invalid(message: impl std::fmt::Display) -> JsValue {
    refusal(usual_canvas::Error::invalid(message.to_string()))
}

fn from_js<T: serde::de::DeserializeOwned>(value: JsValue) -> Result<T, JsValue> {
    serde_wasm_bindgen::from_value(value).map_err(invalid)
}

/// An optional argument: `undefined` or `null` as the type's default.
fn options<T: serde::de::DeserializeOwned + Default>(value: JsValue) -> Result<T, JsValue> {
    if value.is_undefined() || value.is_null() {
        Ok(T::default())
    } else {
        from_js(value)
    }
}

fn out<T: serde::Serialize>(value: &T) -> Result<JsValue, JsValue> {
    to_js(value).map_err(JsValue::from)
}

/// Byte strings sent one after another, cut at the given lengths.
fn split(data: &[u8], lengths: &[u32]) -> Result<Vec<Vec<u8>>, JsValue> {
    let mut parts = Vec::with_capacity(lengths.len());
    let mut at = 0usize;
    for &len in lengths {
        let end = at + len as usize;
        let part = data
            .get(at..end)
            .ok_or_else(|| invalid("the bytes are shorter than their lengths"))?;
        parts.push(part.to_vec());
        at = end;
    }
    Ok(parts)
}

/// Operations sent as JSON, with each `Uint8Array` replaced by `{ "$bytes": index }`.
fn read_ops(ops_json: &str, data: &[u8], lengths: &[u32]) -> Result<Vec<Op>, JsValue> {
    let value: serde_json::Value = serde_json::from_str(ops_json).map_err(invalid)?;
    let items = match value {
        serde_json::Value::Array(items) => items,
        one => vec![one],
    };
    let mut side: Vec<Option<Vec<u8>>> = split(data, lengths)?.into_iter().map(Some).collect();
    items
        .into_iter()
        .map(|item| {
            let mut op = Op::route(item).map_err(refusal)?;
            op.take_bytes(&mut side).map_err(refusal)?;
            Ok(op)
        })
        .collect()
}

fn context(value: JsValue) -> Result<Context, JsValue> {
    let input: ContextInput = from_js(value)?;
    Context::from_input(input).map_err(refusal)
}

#[allow(clippy::cast_precision_loss)]
fn number(n: u64) -> f64 {
    n as f64
}

/// One canvas tab, held in the module's memory. Call `free()` when done with it.
#[wasm_bindgen]
#[derive(Debug, Default)]
pub struct Canvas {
    inner: usual_canvas::Canvas,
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

    /// The canvas a native file holds. Asset data the file keeps beside it comes as `ids`
    /// with their bytes one after another in `data`, cut at `lengths`.
    ///
    /// # Errors
    ///
    /// Why the file was refused (`invalid_file`).
    #[wasm_bindgen(js_name = fromJson)]
    pub fn from_json(
        json: &str,
        ids: Vec<String>,
        data: &[u8],
        lengths: Vec<u32>,
    ) -> Result<Canvas, JsValue> {
        let parts = split(data, &lengths)?;
        if parts.len() != ids.len() {
            return Err(invalid("each asset id has its bytes"));
        }
        let beside: BTreeMap<String, Vec<u8>> = ids.into_iter().zip(parts).collect();
        let beside = (!beside.is_empty()).then_some(&beside);
        Ok(Self {
            inner: usual_canvas::Canvas::from_json(json, beside).map_err(refusal)?,
        })
    }

    /// The canvas's native file. With `assetData` false, assets are written without their
    /// bytes, which the caller keeps beside the file.
    ///
    /// # Errors
    ///
    /// `conflict` while a unit is open.
    #[wasm_bindgen(js_name = toJson)]
    pub fn to_json(&self, asset_data: bool) -> Result<String, JsValue> {
        self.inner.to_json(asset_data).map_err(refusal)
    }

    /// The canvas's revision (CANVAS-AGENT-003).
    pub fn revision(&self) -> f64 {
        number(self.inner.revision())
    }

    /// Applies a batch: operations as JSON, their `Uint8Array`s as `{ "$bytes": index }` into
    /// `data` cut at `lengths`.
    ///
    /// # Errors
    ///
    /// The refusal, as `{ code, message, details? }`; nothing changed.
    #[wasm_bindgen(unchecked_return_type = "CanvasApplied")]
    pub fn apply(
        &mut self,
        ops_json: &str,
        data: &[u8],
        lengths: Vec<u32>,
        #[wasm_bindgen(unchecked_param_type = "CanvasContextInput")] cx: JsValue,
    ) -> Result<JsValue, JsValue> {
        let ops = read_ops(ops_json, data, &lengths)?;
        let cx = context(cx)?;
        out(&self.inner.apply(ops, &cx).map_err(refusal)?)
    }

    /// Runs a batch as `apply` would and undoes it (CANVAS-AGENT-007).
    ///
    /// # Errors
    ///
    /// When the operations or the context are not read.
    #[wasm_bindgen(unchecked_return_type = "CanvasChecked")]
    pub fn check(
        &self,
        ops_json: &str,
        data: &[u8],
        lengths: Vec<u32>,
        #[wasm_bindgen(unchecked_param_type = "CanvasContextInput")] cx: JsValue,
    ) -> Result<JsValue, JsValue> {
        let checked =
            match read_ops(ops_json, data, &lengths).and_then(|ops| Ok((ops, context(cx)?))) {
                Ok((ops, cx)) => self.inner.check(ops, &cx),
                Err(refused) => return Err(refused),
            };
        out(&checked)
    }

    /// Starts an atomic unit (CANVAS-AGENT-006).
    #[wasm_bindgen(js_name = beginUnit)]
    pub fn begin_unit(&mut self) {
        self.inner.begin_unit();
    }

    /// Ends the innermost unit, returning its batches as one.
    ///
    /// # Errors
    ///
    /// `invalid_value` when no unit is open.
    #[wasm_bindgen(js_name = commitUnit, unchecked_return_type = "CanvasApplied")]
    pub fn commit_unit(&mut self) -> Result<JsValue, JsValue> {
        out(&self.inner.commit_unit().map_err(refusal)?)
    }

    /// Undoes the innermost unit's batches, returning the changes undoing made.
    ///
    /// # Errors
    ///
    /// `invalid_value` when no unit is open.
    #[wasm_bindgen(js_name = rollbackUnit, unchecked_return_type = "CanvasChange[]")]
    pub fn rollback_unit(&mut self) -> Result<JsValue, JsValue> {
        out(&self.inner.rollback_unit().map_err(refusal)?)
    }

    /// The canvas summary (CANVAS-AGENT-008).
    ///
    /// # Errors
    ///
    /// `not_found` for an unknown page.
    #[wasm_bindgen(unchecked_return_type = "CanvasSummary")]
    pub fn summary(
        &self,
        #[wasm_bindgen(unchecked_param_type = "CanvasSummaryQuery | undefined")] query: JsValue,
    ) -> Result<JsValue, JsValue> {
        let query: SummaryQuery = options(query)?;
        out(&self.inner.state().summary(&query).map_err(refusal)?)
    }

    /// # Errors
    ///
    /// When the result cannot be serialized.
    #[wasm_bindgen(unchecked_return_type = "CanvasPageEntry[]")]
    pub fn pages(&self) -> Result<JsValue, JsValue> {
        out(&self.inner.state().pages_read())
    }

    /// # Errors
    ///
    /// `not_found` for an unknown page.
    #[wasm_bindgen(unchecked_return_type = "CanvasFrameEntry[]")]
    pub fn frames(&self, page: Option<String>) -> Result<JsValue, JsValue> {
        out(&self
            .inner
            .state()
            .frames_read(page.as_deref())
            .map_err(refusal)?)
    }

    /// # Errors
    ///
    /// `not_found` for an unknown frame.
    #[wasm_bindgen(unchecked_return_type = "CanvasFrameEntry")]
    pub fn frame(&self, frame: &str) -> Result<JsValue, JsValue> {
        out(&self.inner.state().frame_read(frame).map_err(refusal)?)
    }

    /// A frame's HTML. SEAM: the forms and options of CANVAS-EL's `frameHtml` come with the
    /// elements module; until then it is the source as stored.
    ///
    /// # Errors
    ///
    /// `not_found` for an unknown frame.
    #[wasm_bindgen(js_name = frameHtml)]
    pub fn frame_html(&self, frame: &str) -> Result<String, JsValue> {
        self.inner
            .frame_source(frame)
            .map(str::to_owned)
            .map_err(refusal)
    }

    /// # Errors
    ///
    /// When the result cannot be serialized.
    #[wasm_bindgen(unchecked_return_type = "CanvasGuide[]")]
    pub fn guides(&self, page: Option<String>) -> Result<JsValue, JsValue> {
        out(&self.inner.state().guides_read(page.as_deref()))
    }

    /// # Errors
    ///
    /// When the result cannot be serialized.
    #[wasm_bindgen(unchecked_return_type = "CanvasAssetEntry[]")]
    pub fn assets(&self) -> Result<JsValue, JsValue> {
        out(&self.inner.state().assets_read())
    }

    /// # Errors
    ///
    /// `not_found` for an unknown asset.
    #[wasm_bindgen(js_name = assetBytes)]
    pub fn asset_bytes(&self, asset: &str) -> Result<Vec<u8>, JsValue> {
        self.inner
            .asset_bytes(asset)
            .map(<[u8]>::to_vec)
            .map_err(refusal)
    }

    /// # Errors
    ///
    /// `not_found` for an unknown asset.
    #[wasm_bindgen(js_name = assetUses, unchecked_return_type = "CanvasAssetUses")]
    pub fn asset_uses(&self, asset: &str) -> Result<JsValue, JsValue> {
        out(&self.inner.asset_uses(asset).map_err(refusal)?)
    }

    /// # Errors
    ///
    /// When the result cannot be serialized.
    #[wasm_bindgen(unchecked_return_type = "CanvasFontFamily[]")]
    pub fn fonts(&self) -> Result<JsValue, JsValue> {
        out(&self.inner.state().fonts_read())
    }

    /// # Errors
    ///
    /// `not_found` for an unknown frame.
    #[wasm_bindgen(js_name = fontFamilies, unchecked_return_type = "CanvasFamilyUse[]")]
    pub fn font_families(&self, frame: Option<String>) -> Result<JsValue, JsValue> {
        out(&self
            .inner
            .state()
            .font_families(frame.as_deref())
            .map_err(refusal)?)
    }

    /// # Errors
    ///
    /// `not_found` for an unknown frame.
    #[wasm_bindgen(unchecked_return_type = "CanvasVersionEntry[]")]
    pub fn versions(&self, frame: &str) -> Result<JsValue, JsValue> {
        out(&self.inner.state().versions_read(frame).map_err(refusal)?)
    }

    /// # Errors
    ///
    /// `not_found` for an unknown frame or version.
    #[wasm_bindgen(js_name = versionHtml)]
    pub fn version_html(&self, frame: &str, version: &str) -> Result<String, JsValue> {
        self.inner
            .state()
            .version_html(frame, version)
            .map_err(refusal)
    }

    /// # Errors
    ///
    /// `not_found` for an unknown page.
    #[wasm_bindgen(js_name = readingOrder, unchecked_return_type = "string[]")]
    pub fn reading_order(
        &self,
        page: &str,
        #[wasm_bindgen(unchecked_param_type = "CanvasReadingOrderOptions | undefined")]
        options_: JsValue,
    ) -> Result<JsValue, JsValue> {
        let options_: ReadingOrderOptions = options(options_)?;
        out(&self
            .inner
            .state()
            .reading_order(page, &options_)
            .map_err(refusal)?)
    }

    /// # Errors
    ///
    /// When the result cannot be serialized.
    #[wasm_bindgen(unchecked_return_type = "CanvasStreamInfo[]")]
    pub fn streams(&self) -> Result<JsValue, JsValue> {
        out(&self.inner.state().streams_read())
    }

    /// # Errors
    ///
    /// When the query is not read.
    #[wasm_bindgen(unchecked_return_type = "CanvasThreadView[]")]
    pub fn comments(
        &self,
        #[wasm_bindgen(unchecked_param_type = "CanvasCommentsQuery | undefined")] query: JsValue,
    ) -> Result<JsValue, JsValue> {
        let query: CommentsQuery = options(query)?;
        out(&self.inner.state().comments_read(&query))
    }

    /// # Errors
    ///
    /// `not_found` for an unknown comment.
    #[wasm_bindgen(unchecked_return_type = "CanvasThreadView")]
    pub fn comment(&self, comment: &str) -> Result<JsValue, JsValue> {
        out(&self.inner.comment(comment).map_err(refusal)?)
    }

    /// # Errors
    ///
    /// When the result cannot be serialized.
    #[wasm_bindgen(js_name = commentCounts, unchecked_return_type = "Record<string, CanvasCommentCount>")]
    pub fn comment_counts(&self) -> Result<JsValue, JsValue> {
        out(&self.inner.state().comment_counts())
    }

    /// # Errors
    ///
    /// When the result cannot be serialized.
    #[wasm_bindgen(unchecked_return_type = "CanvasLinkView[]")]
    pub fn links(&self, frame: Option<String>) -> Result<JsValue, JsValue> {
        out(&self.inner.state().links_read(frame.as_deref()))
    }

    /// # Errors
    ///
    /// When the result cannot be serialized.
    #[wasm_bindgen(unchecked_return_type = "CanvasAnchor[]")]
    pub fn anchors(&self) -> Result<JsValue, JsValue> {
        out(&self.inner.anchors())
    }

    /// # Errors
    ///
    /// When the query is not read.
    #[wasm_bindgen(js_name = designContext, unchecked_return_type = "CanvasDesignContext")]
    pub fn design_context(
        &self,
        #[wasm_bindgen(unchecked_param_type = "CanvasDesignContextQuery | undefined")]
        query: JsValue,
    ) -> Result<JsValue, JsValue> {
        let query: DesignContextQuery = options(query)?;
        out(&self.inner.state().design_context(&query))
    }

    /// The bytes of frame HTML the engine has parsed (CANVAS-EL-035).
    #[wasm_bindgen(js_name = parseCount)]
    pub fn parse_count(&self) -> f64 {
        number(self.inner.parse_count())
    }
}
