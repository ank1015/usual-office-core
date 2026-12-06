//! Canvas bindings in the shared wasm module (spec/canvas/README.md, "The handle").
//!
//! Everything crosses as JSON text or as primitive arguments: operations, contexts and queries
//! come in as JSON, reads go out as JSON, and bytes cross as `Uint8Array`s beside the JSON.
use std::collections::BTreeMap;

use usual_canvas::comments::CommentsQuery;
use usual_canvas::components::Library;
use usual_canvas::design::{ComponentsQuery, TokensQuery};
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
    let mut json = serde_json::json!({ "code": e.code(), "message": e.message() });
    if let Some(details) = e.details() {
        json["details"] = details.clone();
    }
    JsError::new(&json.to_string())
}

fn invalid(message: impl std::fmt::Display) -> JsError {
    refusal(usual_canvas::Error::invalid(message.to_string()))
}

/// A value sent as JSON. The message is `serde_json`'s, without the place in the text.
fn read<T: serde::de::DeserializeOwned>(json: &str) -> Result<T, JsError> {
    serde_json::from_str(json).map_err(|e| {
        let message = e.to_string();
        let place = format!(" at line {} column {}", e.line(), e.column());
        invalid(message.strip_suffix(&place).unwrap_or(&message))
    })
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

/// Byte strings sent one after another, cut at the given lengths.
fn split(data: &[u8], lengths: &[u32]) -> Result<Vec<Vec<u8>>, JsError> {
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
fn read_ops(ops_json: &str, data: &[u8], lengths: &[u32]) -> Result<Vec<Op>, JsError> {
    let items = match read::<serde_json::Value>(ops_json)? {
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

fn context(json: &str) -> Result<Context, JsError> {
    let input: ContextInput = read(json)?;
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
    ) -> Result<Canvas, JsError> {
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
    pub fn to_json(&self, asset_data: bool) -> Result<String, JsError> {
        self.inner.to_json(asset_data).map_err(refusal)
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
    ) -> Result<String, JsError> {
        let ops = read_ops(ops_json, data, &lengths)?;
        let cx = context(context_json)?;
        out(&self.inner.apply(ops, &cx).map_err(refusal)?)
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
        let ops = read_ops(ops_json, data, &lengths)?;
        let cx = context(context_json)?;
        out(&self.inner.check(ops, &cx))
    }

    /// Starts an atomic unit (CANVAS-AGENT-006).
    #[wasm_bindgen(js_name = beginUnit)]
    pub fn begin_unit(&mut self) {
        self.inner.begin_unit();
    }

    /// Ends the innermost unit, returning its batches as one `CanvasApplied`, as JSON.
    ///
    /// # Errors
    ///
    /// `invalid_value` when no unit is open.
    #[wasm_bindgen(js_name = commitUnit)]
    pub fn commit_unit(&mut self) -> Result<String, JsError> {
        out(&self.inner.commit_unit().map_err(refusal)?)
    }

    /// Undoes the innermost unit's batches, returning the `CanvasChange[]` undoing made, as JSON.
    ///
    /// # Errors
    ///
    /// `invalid_value` when no unit is open.
    #[wasm_bindgen(js_name = rollbackUnit)]
    pub fn rollback_unit(&mut self) -> Result<String, JsError> {
        out(&self.inner.rollback_unit().map_err(refusal)?)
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

    /// A frame's HTML. SEAM: the forms and options of CANVAS-EL's `frameHtml` come with the
    /// elements module; until then it is the source as stored.
    ///
    /// # Errors
    ///
    /// `not_found` for an unknown frame.
    #[wasm_bindgen(js_name = frameHtml)]
    pub fn frame_html(&self, frame: &str) -> Result<String, JsError> {
        self.inner
            .frame_source(frame)
            .map(str::to_owned)
            .map_err(refusal)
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

    /// # Errors
    ///
    /// `not_found` for an unknown asset.
    #[wasm_bindgen(js_name = assetBytes)]
    pub fn asset_bytes(&self, asset: &str) -> Result<Vec<u8>, JsError> {
        self.inner
            .asset_bytes(asset)
            .map(<[u8]>::to_vec)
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
    pub fn version_html(&self, frame: &str, version: &str) -> Result<String, JsError> {
        self.inner
            .state()
            .version_html(frame, version)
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
    pub fn set_libraries(&mut self, libraries_json: &str) -> Result<(), JsError> {
        let libraries: Vec<Library> = read(libraries_json)?;
        self.inner.set_libraries(libraries);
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
        let kind: TokenKind = serde_json::from_value(serde_json::Value::String(kind.to_owned()))
            .map_err(|e| invalid(format!("kind: {e}")))?;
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
