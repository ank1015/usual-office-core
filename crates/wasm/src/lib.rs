//! Browser bindings for the local document, spreadsheet, canvas, slides and book engines.
#![cfg_attr(
    not(all(
        feature = "docs",
        feature = "sheets",
        feature = "canvas",
        feature = "slides",
        feature = "book"
    )),
    allow(dead_code)
)]
mod assets;
#[cfg(feature = "book")]
mod book;
#[cfg(feature = "canvas")]
mod canvas;
#[cfg(feature = "canvas")]
mod canvas_view;
#[cfg(feature = "docs")]
mod changes;
mod checkpoint;
#[cfg(feature = "sheets")]
mod sheet_cells;
#[cfg(feature = "sheets")]
mod sheets;
#[cfg(feature = "slides")]
mod slides;
#[cfg(feature = "docs")]
use changes::EditorView;
#[cfg(feature = "docs")]
use checkpoint::{WasmCheckpointDelta, chunk_slice_map};
#[cfg(feature = "docs")]
use usual_base::{ChunkedCheckpoint, decode_checkpoint, encode_checkpoint};
#[cfg(feature = "docs")]
use usual_core::Op;
use wasm_bindgen::prelude::*;

// `tsify(type_prefix = "...")` prefixes referenced shared `usual-base` types inside engine structs.
// Alias those prefixed names once onto the single canonical `usual-base` definitions.
#[wasm_bindgen(typescript_custom_section)]
const SHARED_TYPE_ALIASES: &str = r#"
export type SheetBorder = Border;
export type SheetBorderStyle = BorderStyle;
export type SheetBorderEdge = BorderEdge;
export type SheetBorderLines = BorderLines;
export type SheetChange<T> = Change<T>;
export type SheetComment = Comment;
export type SheetClock = Time;
export type SheetImageFormat = ImageFormat;
export type SheetDataLink = LinkState;
export type SheetLinkReference = LinkReference;
export type SheetLinkAddress = LinkAddress;
export type SheetLinkScalar = LinkScalar;
export type SheetLinkValue = LinkValue;
export type SheetLinkParagraph = LinkParagraph;
export type SheetLinkColumn = LinkColumn;
export type SheetLinkCell = LinkCell;
export type SheetLinkError = LinkError;
export type CanvasAuthor = Author;
export type CanvasAuthorKind = AuthorKind;
export type CanvasLinkReference = LinkReference;
export type CanvasLinkValue = LinkValue;
export type CanvasLinkError = LinkError;
export type SlidesAuthor = Author;
export type SlidesAuthorKind = AuthorKind;
export type BookAuthor = Author;
export type BookTime = Time;
"#;

macro_rules! timed {
    ($expression:expr) => {{
        #[cfg(feature = "boundary-perf")]
        {
            measure(|| $expression)
        }
        #[cfg(not(feature = "boundary-perf"))]
        {
            $expression
        }
    }};
}
#[cfg(feature = "docs")]
#[wasm_bindgen]
#[derive(Default, Debug)]
pub struct Document {
    inner: usual_core::Document,
    editor: Option<EditorView>,
}
#[cfg(feature = "docs")]
#[wasm_bindgen]
impl Document {
    #[wasm_bindgen(constructor)]
    pub fn new() -> Self {
        Self::default()
    }
    /// The document a file holds. Throws when it is not one, or a newer app wrote it.
    ///
    /// # Errors
    ///
    /// Why the file was refused.
    /// Pictures that hold their bytes, as files did before assets, name them instead, and the
    /// document keeps the bytes; so does one written with them. Bytes it names that the page
    /// was given are its own too (CHANGE-ASSET-001).
    #[wasm_bindgen(js_name = fromJson)]
    pub fn from_json(json: &str) -> Result<Document, JsError> {
        let mut inner = timed!(usual_core::Document::from_json(json)).map_err(error)?;
        assets::share(inner.assets());
        inner.keep_assets(&assets::named(json, inner.assets()));
        Ok(Self {
            inner,
            editor: None,
        })
    }

    /// A document with the supplied contents and comment threads (encoded as JSON).
    ///
    /// # Errors
    ///
    /// Why the tab or the document was refused, or that it is not a document's content.
    #[wasm_bindgen(js_name = fromDoc)]
    pub fn from_doc(json: &str, comments: Option<String>) -> Result<Document, JsError> {
        let doc: usual_core::Doc = from_json(json)?;
        let comments = match comments {
            Some(c) => from_json(&c)?,
            None => Vec::new(),
        };
        let mut inner = usual_core::Document::from_doc(doc, comments).map_err(error)?;
        inner.keep_assets(&assets::named(json, inner.assets()));
        Ok(Self {
            editor: None,
            inner,
        })
    }

    /// The document's file, at the current version. With `withAssets`, the file holds the bytes
    /// of the assets it names too, for a copy with nowhere else to find them.
    #[wasm_bindgen(js_name = toJson)]
    pub fn to_json(&self, with_assets: Option<bool>) -> String {
        if with_assets == Some(true) {
            timed!(self.inner.to_json_with_assets())
        } else {
            timed!(self.inner.to_json())
        }
    }

    /// Encodes the full document into a single self-contained binary checkpoint blob (for
    /// zero-copy handoff to `usual-wasm-io` or snapshot storage).
    #[wasm_bindgen(js_name = checkpointPacked)]
    #[must_use]
    pub fn checkpoint_packed(&self) -> Vec<u8> {
        encode_checkpoint(&self.inner)
    }

    /// Restores a document from a packed binary checkpoint blob.
    ///
    /// # Errors
    /// Returns `invalid_file` if the checkpoint is corrupt or unsupported.
    #[wasm_bindgen(js_name = fromCheckpointPacked)]
    pub fn from_checkpoint_packed(bytes: &[u8]) -> Result<Document, JsError> {
        let mut inner: usual_core::Document = decode_checkpoint(bytes).map_err(wire_error)?;
        let mut page = usual_base::Assets::default();
        for id in inner.asset_ids() {
            if let Some(b) = assets::page_bytes(&id) {
                page.add(&b);
            }
        }
        if !page.is_empty() {
            inner.keep_assets(&page);
        }
        Ok(Self {
            inner,
            editor: None,
        })
    }

    /// Emits a full chunked binary checkpoint (manifest + all block groups).
    #[wasm_bindgen(js_name = checkpointFull)]
    #[must_use]
    pub fn checkpoint_full(&self) -> WasmCheckpointDelta {
        WasmCheckpointDelta::from_delta(self.inner.checkpoint_full())
    }

    /// Emits an incremental dirty chunked binary checkpoint and clears dirty flags.
    #[wasm_bindgen(js_name = checkpointDirty)]
    pub fn checkpoint_dirty(&mut self) -> WasmCheckpointDelta {
        WasmCheckpointDelta::from_delta(self.inner.checkpoint_dirty())
    }

    /// Restores a document from a binary manifest and packed chunk payloads.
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
    ) -> Result<Document, JsError> {
        let map = chunk_slice_map(&keys, data, &lengths)?;
        let mut inner = usual_core::Document::from_checkpoint(manifest, &|k| map.get(k).copied())
            .map_err(wire_error)?;
        let mut page = usual_base::Assets::default();
        for id in inner.asset_ids() {
            if let Some(b) = assets::page_bytes(&id) {
                page.add(&b);
            }
        }
        if !page.is_empty() {
            inner.keep_assets(&page);
        }
        Ok(Self {
            inner,
            editor: None,
        })
    }

    /// Keeps a picture's bytes for this document and the page, and returns their asset ID, as
    /// the global `addAsset` does.
    ///
    /// # Errors
    ///
    /// When the bytes are not an image of that format, or it is not a format.
    #[wasm_bindgen(js_name = addAsset)]
    pub fn add_asset(&mut self, bytes: &[u8], format: Option<String>) -> Result<String, JsError> {
        let id = assets::add_asset(bytes, format)?;
        self.inner.keep_assets(&assets::named(
            &format!("\"asset\":\"{id}\""),
            self.inner.assets(),
        ));
        Ok(id)
    }

    /// The asset IDs its content names: its pictures', their originals' and embedded parts'.
    #[wasm_bindgen(js_name = assetIds)]
    #[must_use]
    pub fn asset_ids(&self) -> Vec<String> {
        self.inner.asset_ids().into_iter().collect()
    }

    /// The bytes the page was given that operations name, kept by the document before it
    /// applies them: they bring only the asset (CHANGE-ASSET-001).
    fn lend(&mut self, ops: &str) {
        let lent = assets::named(ops, self.inner.assets());
        if !lent.is_empty() {
            self.inner.keep_assets(&lent);
        }
    }

    /// Applies an operation batch (JSON). Throws, having changed nothing, when it is refused.
    ///
    /// # Errors
    ///
    /// Why the operation was refused, or that it is not an operation.
    pub fn apply(&mut self, ops: &str) -> Result<String, JsError> {
        self.lend(ops);
        let ops = Op::vec_from_json_str(ops).map_err(json_error)?;
        to_json_str(&self.inner.apply(ops).map_err(error)?)
    }

    /// Start tracking the resolved view for an editor, returned as JSON.
    ///
    /// # Errors
    /// When the view cannot be serialized.
    #[wasm_bindgen(js_name = editorView)]
    pub fn editor_view(&mut self) -> Result<String, JsError> {
        let view = EditorView::read(&self.inner);
        let result = to_json_str(&view)?;
        self.editor = Some(view);
        Ok(result)
    }

    /// Apply one batch (JSON) and publish its reverse and all derived view changes together (JSON).
    ///
    /// # Errors
    /// When tracking has not begun, the batch is refused or serialization fails.
    #[wasm_bindgen(js_name = applyChanges)]
    pub fn apply_changes(&mut self, ops: &str) -> Result<String, JsError> {
        self.lend(ops);
        let editor = self
            .editor
            .as_mut()
            .ok_or_else(|| wire_code("invalid_value", "Open the editor view first"))?;
        let ops = Op::vec_from_json_str(ops).map_err(json_error)?;
        editor
            .apply(&mut self.inner, ops, |changes| to_json_str(changes))
            .map_err(error)?
    }

    /// A document's content (JSON): its page, and its paragraphs, each list paragraph with its label.
    ///
    /// # Errors
    ///
    /// When the document cannot be serialized.
    pub fn view(&self) -> Result<String, JsError> {
        to_json_str(&self.inner.view())
    }

    /// Reads the cached source data at an anchor (JSON).
    ///
    /// # Errors
    /// Returns missingAddress if the anchor is gone.
    #[wasm_bindgen(js_name = linkValue)]
    pub fn link_value(&self, id: &str) -> Result<String, JsError> {
        to_json_str(
            &self
                .inner
                .link_value(id)
                .map_err(|_| wire_code("missingAddress", "Missing address"))?,
        )
    }

    /// Resolves an anchor in the open file to its current text and range (JSON).
    ///
    /// # Errors
    /// When the result cannot be serialized.
    #[wasm_bindgen(js_name = resolveAnchor)]
    pub fn resolve_anchor(&self, id: &str) -> Result<String, JsError> {
        to_json_str(&self.inner.resolve_anchor(id))
    }

    /// Converts ordinary document edits to suggestions on their common starting document (JSON).
    ///
    /// # Errors
    ///
    /// The input or an edit is invalid.
    #[wasm_bindgen(js_name = suggestEdits)]
    pub fn suggest_edits(&self, ops: &str, mark: &str) -> Result<String, JsError> {
        let ops = Op::vec_from_json_str(ops).map_err(json_error)?;
        let mark = from_json(mark)?;
        to_json_str(&self.inner.suggest_edits(&ops, &mark).map_err(error)?)
    }

    /// A document's Word file (.docx), as its bytes.
    ///
    /// # Errors
    ///
    /// When the document cannot be serialized.
    #[cfg(feature = "files")]
    pub fn docx(&self, title: &str) -> Result<Vec<u8>, JsError> {
        self.inner.docx(title).map_err(error)
    }

    /// The built-in table styles (JSON).
    ///
    /// # Errors
    /// When the styles cannot be serialized.
    #[wasm_bindgen(js_name = docTableStyles)]
    pub fn doc_table_styles(&self) -> Result<String, JsError> {
        to_json_str(&self.inner.doc_table_styles())
    }

    /// The styles every document has, as Word's built-in ones (JSON).
    ///
    /// # Errors
    ///
    /// Never, in practice: when they cannot be serialized.
    #[wasm_bindgen(js_name = docStyles)]
    pub fn doc_styles(&self) -> Result<String, JsError> {
        to_json_str(&self.inner.doc_styles())
    }

    /// Local comment threads (JSON).
    ///
    /// # Errors
    /// When the threads cannot be serialized.
    pub fn comments(&self) -> Result<String, JsError> {
        to_json_str(&self.inner.comments())
    }

    /// Moves a text range through local edits (JSON).
    ///
    /// # Errors
    /// Invalid input or document edit.
    #[wasm_bindgen(js_name = rangeAfter)]
    pub fn range_after(&self, range: &str, ops: &str) -> Result<String, JsError> {
        let range = from_json(range)?;
        let ops = Op::vec_from_json_str(ops).map_err(json_error)?;
        to_json_str(&self.inner.range_after(range, &ops).map_err(error)?)
    }
}

/// Reads a Word document (JSON).
///
/// # Errors
/// When it is not a Word file this reads.
#[cfg(all(feature = "docs", feature = "files"))]
#[wasm_bindgen(js_name = docFromDocx)]
pub fn doc_from_docx(bytes: &[u8]) -> Result<String, JsError> {
    let read = usual_core::doc_from_docx(bytes).map_err(error)?;
    // Its pictures name their bytes, which the page keeps (CHANGE-ASSET-002).
    assets::share(&read.assets);
    to_json_str(&read)
}

#[cfg(all(feature = "docs", feature = "files"))]
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct Snapshot {
    content: String,
    left_out: usual_core::DocxLeftOut,
}

/// Read Word directly into a native snapshot for local storage (JSON). The intermediate document
/// stays in wasm, including image data and embedded parts.
///
/// # Errors
/// When the Word file cannot be read or the document cannot be validated.
#[cfg(all(feature = "docs", feature = "files"))]
#[wasm_bindgen(js_name = snapshotFromDocx)]
pub fn snapshot_from_docx(bytes: &[u8]) -> Result<String, JsError> {
    let read = usual_core::doc_from_docx(bytes).map_err(error)?;
    // Its pictures name their bytes, which the page keeps (CHANGE-ASSET-002).
    assets::share(&read.assets);
    let model = usual_core::Document::from_doc(read.doc, read.comments).map_err(error)?;
    to_json_str(&Snapshot {
        content: timed!(model.to_json()),
        left_out: read.left_out,
    })
}

/// Encodes a [`usual_base::Error`] in the canonical JSON wire format:
/// `{"code": "...", "message": "...", "details"?: ...}`.
#[allow(clippy::needless_pass_by_value)]
pub(crate) fn wire_error(e: usual_base::Error) -> JsError {
    JsError::new(&e.to_json_wire())
}

/// Encodes a `(code, message)` pair in the canonical JSON wire format.
pub(crate) fn wire_code(code: &str, message: &str) -> JsError {
    JsError::new(&usual_base::error::to_json_wire(code, message, None))
}

// By value, as `map_err` passes it.
#[cfg(feature = "docs")]
#[allow(clippy::needless_pass_by_value)]
fn error(e: usual_core::Error) -> JsError {
    wire_code(e.code(), &e.to_string())
}

#[allow(clippy::needless_pass_by_value)]
pub(crate) fn json_error(e: serde_json::Error) -> JsError {
    wire_code("invalid_value", &usual_base::validate::json_message(&e))
}

/// Deserializes a JSON string from JavaScript using the single `serde_json` path shared with files.
fn from_json<T: serde::de::DeserializeOwned>(json: &str) -> Result<T, JsError> {
    timed!(serde_json::from_str(json)).map_err(json_error)
}

/// Serializes a value to JSON using the single `serde_json` path shared with files.
fn to_json_str<T: serde::Serialize>(value: &T) -> Result<String, JsError> {
    timed!(serde_json::to_string(value)).map_err(|e| wire_code("invalid_value", &e.to_string()))
}

#[cfg(feature = "boundary-perf")]
fn measure<T>(f: impl FnOnce() -> T) -> T {
    #[wasm_bindgen]
    extern "C" {
        #[wasm_bindgen(js_namespace = performance)]
        fn now() -> f64;
        #[wasm_bindgen(js_name = boundarySerde)]
        fn record(ms: f64);
    }
    let start = now();
    let result = f();
    record(now() - start);
    result
}
