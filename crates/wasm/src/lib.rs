//! Browser bindings for the local document and spreadsheet engines.
mod book;
mod canvas;
mod canvas_view;
mod changes;
mod sheet_cells;
mod sheets;
use changes::EditorView;
use usual_core::Op;
use wasm_bindgen::prelude::*;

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
#[wasm_bindgen]
#[derive(Default, Debug)]
pub struct Document {
    inner: usual_core::Document,
    editor: Option<EditorView>,
}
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
    #[wasm_bindgen(js_name = fromJson)]
    pub fn from_json(json: &str) -> Result<Document, JsError> {
        let inner = if let Some((doc, comments)) = timed!(usual_core::Document::decode_v1(json)) {
            usual_core::Document::from_doc(doc, comments)
        } else {
            usual_core::Document::from_json(json)
        }
        .map_err(error)?;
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
    pub fn from_doc(doc: &str, comments: Option<String>) -> Result<Document, JsError> {
        let doc: usual_core::Doc = from_json(doc)?;
        let comments = match comments {
            Some(c) => from_json(&c)?,
            None => Vec::new(),
        };
        Ok(Self {
            editor: None,
            inner: usual_core::Document::from_doc(doc, comments).map_err(error)?,
        })
    }

    /// The document's file, at the current version.
    #[wasm_bindgen(js_name = toJson)]
    pub fn to_json(&self) -> String {
        timed!(self.inner.to_json())
    }

    /// Applies an operation batch (JSON). Throws, having changed nothing, when it is refused.
    ///
    /// # Errors
    ///
    /// Why the operation was refused, or that it is not an operation.
    pub fn apply(&mut self, ops: &str) -> Result<String, JsError> {
        let ops: Vec<Op> = from_json(ops)?;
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
        let editor = self
            .editor
            .as_mut()
            .ok_or_else(|| JsError::new("Open the editor view first"))?;
        let ops = from_json(ops)?;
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
                .map_err(|_| JsError::new("[missingAddress] Missing address"))?,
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
        let ops: Vec<Op> = from_json(ops)?;
        let mark = from_json(mark)?;
        to_json_str(&self.inner.suggest_edits(&ops, &mark).map_err(error)?)
    }

    /// A document's Word file (.docx), as its bytes.
    ///
    /// # Errors
    ///
    /// When the document cannot be serialized.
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
        let ops: Vec<Op> = from_json(ops)?;
        to_json_str(&self.inner.range_after(range, &ops).map_err(error)?)
    }
}

/// Reads a Word document (JSON).
///
/// # Errors
/// When it is not a Word file this reads.
#[wasm_bindgen(js_name = docFromDocx)]
pub fn doc_from_docx(bytes: &[u8]) -> Result<String, JsError> {
    to_json_str(&usual_core::doc_from_docx(bytes).map_err(error)?)
}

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
#[wasm_bindgen(js_name = snapshotFromDocx)]
pub fn snapshot_from_docx(bytes: &[u8]) -> Result<String, JsError> {
    let read = usual_core::doc_from_docx(bytes).map_err(error)?;
    let model = usual_core::Document::from_doc(read.doc, read.comments).map_err(error)?;
    to_json_str(&Snapshot {
        content: timed!(model.to_json()),
        left_out: read.left_out,
    })
}

// By value, as `map_err` passes it.
#[allow(clippy::needless_pass_by_value)]
fn error(e: usual_core::Error) -> JsError {
    JsError::new(&format!("[{}] {e}", e.code()))
}

/// Deserializes a JSON string from JavaScript using the single `serde_json` path shared with files.
fn from_json<T: serde::de::DeserializeOwned>(json: &str) -> Result<T, JsError> {
    timed!(serde_json::from_str(json)).map_err(|e: serde_json::Error| {
        let message = e.to_string();
        let place = format!(" at line {} column {}", e.line(), e.column());
        JsError::new(message.strip_suffix(&place).unwrap_or(&message))
    })
}

/// Serializes a value to JSON using the single `serde_json` path shared with files.
fn to_json_str<T: serde::Serialize>(value: &T) -> Result<String, JsError> {
    timed!(serde_json::to_string(value)).map_err(|e| JsError::new(&e.to_string()))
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
