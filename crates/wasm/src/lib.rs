//! Browser bindings for the local document and spreadsheet engines.
mod canvas;
mod changes;
mod sheet_cells;
mod sheets;
use changes::EditorView;
use usual_core::Op;
use wasm_bindgen::prelude::*;

#[cfg(not(feature = "boundary-perf"))]
use serde_wasm_bindgen::from_value as from_js;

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

    /// A document with the supplied contents and comment threads.
    ///
    /// # Errors
    ///
    /// Why the tab or the document was refused, or that it is not a document's content.
    #[wasm_bindgen(js_name = fromDoc)]
    pub fn from_doc(
        #[wasm_bindgen(unchecked_param_type = "Doc")] doc: JsValue,
        #[wasm_bindgen(unchecked_param_type = "CommentThread[] | undefined")] comments: Option<
            JsValue,
        >,
    ) -> Result<Document, JsValue> {
        let doc: usual_core::Doc = from_js(doc)?;
        Ok(Self {
            editor: None,
            inner: usual_core::Document::from_doc(
                doc,
                comments.map(from_js).transpose()?.unwrap_or_default(),
            )
            .map_err(error)?,
        })
    }

    /// The document's file, at the current version.
    #[wasm_bindgen(js_name = toJson)]
    pub fn to_json(&self) -> String {
        timed!(self.inner.to_json())
    }

    /// Applies an operation. Throws, having changed nothing, when it is refused.
    ///
    /// # Errors
    ///
    /// Why the operation was refused, or that it is not an operation.
    #[wasm_bindgen(unchecked_return_type = "Op[]")]
    pub fn apply(
        &mut self,
        #[wasm_bindgen(unchecked_param_type = "Op[]")] op: JsValue,
    ) -> Result<JsValue, JsValue> {
        let op: Vec<Op> = from_js(op)?;
        Ok(to_js(&self.inner.apply(op).map_err(error)?)?)
    }

    /// Alternate full-view encoding for the conversion benchmark.
    #[cfg(feature = "boundary-perf")]
    #[wasm_bindgen(js_name = editorViewJson)]
    pub fn editor_view_json(&self) -> String {
        let doc = self.inner.view();
        timed!(doc.editor_json(self.inner.comments()))
    }

    /// Start tracking the resolved view for an editor.
    /// # Errors
    /// When the view cannot be serialized.
    #[wasm_bindgen(js_name = editorView, unchecked_return_type = "{ doc: Doc; comments: CommentThread[] }")]
    pub fn editor_view(&mut self) -> Result<JsValue, JsError> {
        let view = EditorView::read(&self.inner);
        let result = to_js(&view)?;
        self.editor = Some(view);
        Ok(result)
    }

    /// Apply one batch and publish its reverse and all derived view changes together.
    /// # Errors
    /// When tracking has not begun, the batch is refused or serialization fails.
    #[wasm_bindgen(js_name = applyChanges, unchecked_return_type = "ViewChanges")]
    pub fn apply_changes(
        &mut self,
        #[wasm_bindgen(unchecked_param_type = "Op[]")] ops: JsValue,
    ) -> Result<JsValue, JsValue> {
        let editor = self
            .editor
            .as_mut()
            .ok_or_else(|| JsError::new("Open the editor view first"))?;
        let ops = from_js(ops)?;
        Ok(editor
            .apply(&mut self.inner, ops, |changes| to_js(changes))
            .map_err(error)??)
    }

    /// A document's content: its page, and its paragraphs, each list paragraph with its label.
    ///
    /// # Errors
    ///
    /// When the document cannot be serialized.
    #[wasm_bindgen(unchecked_return_type = "Doc")]
    pub fn view(&self) -> Result<JsValue, JsError> {
        to_js(&self.inner.view())
    }

    /// Reads the cached source data at an anchor.
    /// # Errors
    /// Returns missingAddress if the anchor is gone.
    #[wasm_bindgen(js_name=linkValue, unchecked_return_type="LinkValue")]
    pub fn link_value(&self, id: &str) -> Result<JsValue, JsError> {
        to_js(
            &self
                .inner
                .link_value(id)
                .map_err(|_| JsError::new("[missingAddress] Missing address"))?,
        )
    }

    /// Resolves an anchor in the open file to its current text and range.
    /// # Errors
    /// When the result cannot be serialized.
    #[wasm_bindgen(js_name=resolveAnchor, unchecked_return_type="ResolvedAnchor | null")]
    pub fn resolve_anchor(&self, id: &str) -> Result<JsValue, JsError> {
        to_js(&self.inner.resolve_anchor(id))
    }

    /// Converts ordinary document edits to suggestions on their common starting document.
    ///
    /// # Errors
    ///
    /// The input or an edit is invalid.
    #[wasm_bindgen(js_name = suggestEdits, unchecked_return_type = "Op[]")]
    pub fn suggest_edits(
        &self,
        #[wasm_bindgen(unchecked_param_type = "Op[]")] ops: JsValue,
        #[wasm_bindgen(unchecked_param_type = "Suggestion")] mark: JsValue,
    ) -> Result<JsValue, JsValue> {
        let ops: Vec<Op> = from_js(ops)?;
        let mark = from_js(mark)?;
        Ok(to_js(
            &self.inner.suggest_edits(&ops, &mark).map_err(error)?,
        )?)
    }

    /// A document's Word file (.docx), as its bytes.
    ///
    /// # Errors
    ///
    /// When the document cannot be serialized.
    pub fn docx(&self, title: &str) -> Result<Vec<u8>, JsError> {
        self.inner.docx(title).map_err(error)
    }

    /// The built-in table styles.
    ///
    /// # Errors
    /// When the styles cannot be serialized.
    #[wasm_bindgen(js_name = docTableStyles, unchecked_return_type = "DocTableStyle[]")]
    pub fn doc_table_styles(&self) -> Result<JsValue, JsError> {
        to_js(&self.inner.doc_table_styles())
    }

    /// The styles every document has, as Word's built-in ones.
    ///
    /// # Errors
    ///
    /// Never, in practice: when they cannot be turned into JavaScript values.
    #[wasm_bindgen(js_name = docStyles, unchecked_return_type = "DocStyle[]")]
    pub fn doc_styles(&self) -> Result<JsValue, JsError> {
        to_js(&self.inner.doc_styles())
    }

    /// Local comment threads.
    /// # Errors
    /// When the threads cannot be serialized.
    #[wasm_bindgen(unchecked_return_type = "CommentThread[]")]
    pub fn comments(&self) -> Result<JsValue, JsError> {
        to_js(&self.inner.comments())
    }
    /// Moves a text range through local edits.
    /// # Errors
    /// Invalid input or document edit.
    #[wasm_bindgen(js_name=rangeAfter, unchecked_return_type="DocRange")]
    pub fn range_after(
        &self,
        #[wasm_bindgen(unchecked_param_type = "DocRange")] range: JsValue,
        #[wasm_bindgen(unchecked_param_type = "Op[]")] ops: JsValue,
    ) -> Result<JsValue, JsValue> {
        let ops: Vec<Op> = from_js(ops)?;
        Ok(to_js(
            &self
                .inner
                .range_after(from_js(range)?, &ops)
                .map_err(error)?,
        )?)
    }
}
/// Reads a Word document.
///
/// # Errors
/// When it is not a Word file this reads.
#[wasm_bindgen(js_name = docFromDocx, unchecked_return_type = "DocxRead")]
pub fn doc_from_docx(bytes: &[u8]) -> Result<JsValue, JsError> {
    to_js(&usual_core::doc_from_docx(bytes).map_err(error)?)
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct Snapshot {
    content: String,
    left_out: usual_core::DocxLeftOut,
}

/// Read Word directly into a native snapshot for local storage. The intermediate document
/// stays in wasm, including image data and embedded parts.
///
/// # Errors
/// When the Word file cannot be read or the document cannot be validated.
#[wasm_bindgen(js_name = snapshotFromDocx, unchecked_return_type = "{ content: string; leftOut: DocxLeftOut }")]
pub fn snapshot_from_docx(bytes: &[u8]) -> Result<JsValue, JsError> {
    let read = usual_core::doc_from_docx(bytes).map_err(error)?;
    let model = usual_core::Document::from_doc(read.doc, read.comments).map_err(error)?;
    to_js(&Snapshot {
        content: timed!(model.to_json()),
        left_out: read.left_out,
    })
}

// By value, as `map_err` passes it.
#[allow(clippy::needless_pass_by_value)]
fn error(e: usual_core::Error) -> JsError {
    JsError::new(&format!("[{}] {e}", e.code()))
}

/// What JavaScript sends as JSON: the spreadsheet's operations, read by the JSON reader the
/// file already needs rather than by a second one, for JavaScript values, made for each
/// operation type. The message is what the other gives, without the place in the text.
fn from_json<T: serde::de::DeserializeOwned>(json: &str) -> Result<T, JsError> {
    timed!(serde_json::from_str(json)).map_err(|e: serde_json::Error| {
        let message = e.to_string();
        let place = format!(" at line {} column {}", e.line(), e.column());
        JsError::new(message.strip_suffix(&place).unwrap_or(&message))
    })
}

fn to_js<T: serde::Serialize>(value: &T) -> Result<JsValue, JsError> {
    timed!(value.serialize(&serde_wasm_bindgen::Serializer::json_compatible()))
        .map_err(|e| JsError::new(&e.to_string()))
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

#[cfg(feature = "boundary-perf")]
fn from_js<T: serde::de::DeserializeOwned>(value: JsValue) -> Result<T, serde_wasm_bindgen::Error> {
    timed!(serde_wasm_bindgen::from_value(value))
}

/// Decode a structured batch for the conversion-only benchmark.
///
/// # Errors
/// Returns the serde error if the input cannot be decoded as an operation batch.
#[cfg(feature = "boundary-perf")]
#[wasm_bindgen(js_name = probeOps)]
pub fn probe_ops(ops: JsValue) -> Result<(), JsValue> {
    let parsed: Vec<Op> = from_js(ops)?;
    std::hint::black_box(parsed);
    Ok(())
}

#[cfg(feature = "boundary-perf")]
#[wasm_bindgen(js_name = probeInsertText)]
pub fn probe_insert_text(paragraph: String, at: u32, text: String) {
    std::hint::black_box(vec![Op::InsertText {
        paragraph,
        at,
        text,
        marks: None,
    }]);
}
