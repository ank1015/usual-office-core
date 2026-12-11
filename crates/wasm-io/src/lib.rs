//! Lazy Office I/O WASM module containing `.docx`, `.xlsx`, and `.pptx` import/export.
//!
//! Normal browser startup never loads this module; it is fetched on demand when importing or
//! exporting Office formats. Exports accept either a compact binary checkpoint (`MAGIC = b"UOCK"`)
//! from `usual-wasm` (zero JSON serialization overhead!) or native UTF-8 JSON.

use std::collections::BTreeMap;

use usual_base::asset::{Assets, split_packed};
use usual_base::bin::MAGIC;
use usual_base::{decode_checkpoint, encode_checkpoint};
use wasm_bindgen::prelude::*;

fn wire_code(code: &str, message: &str) -> JsError {
    JsError::new(&usual_base::error::to_json_wire(code, message, None))
}

#[allow(clippy::needless_pass_by_value)]
fn wire_base(e: usual_base::Error) -> JsError {
    JsError::new(&e.to_json_wire())
}

#[allow(clippy::needless_pass_by_value)]
fn core_err(e: usual_core::Error) -> JsError {
    wire_code(e.code(), &e.to_string())
}

#[allow(clippy::needless_pass_by_value)]
fn sheet_err(e: usual_sheets::Error) -> JsError {
    wire_code(e.code(), &e.to_string())
}

fn to_json_str<T: serde::Serialize>(value: &T) -> Result<String, JsError> {
    serde_json::to_string(value).map_err(|e| wire_code("invalid_value", &e.to_string()))
}

fn is_checkpoint(bytes: &[u8]) -> bool {
    bytes.len() >= 4 && bytes[..4] == MAGIC
}

fn unpack_assets(
    ids: &[String],
    data: &[u8],
    lengths: &[u32],
) -> Result<(Assets, BTreeMap<String, Vec<u8>>), JsError> {
    let parts = split_packed(data, lengths).map_err(wire_base)?;
    if parts.len() != ids.len() {
        return Err(wire_code(
            "invalid_value",
            "asset ids and lengths must have the same length",
        ));
    }
    let mut store = Assets::default();
    let mut by_id = BTreeMap::new();
    for (id, payload) in ids.iter().zip(parts) {
        store.add(&payload);
        by_id.insert(id.clone(), payload);
    }
    Ok((store, by_id))
}

fn pack_assets(assets: &Assets) -> (Vec<String>, Vec<u8>, Vec<u32>) {
    let mut ids = Vec::with_capacity(assets.len());
    let mut data = Vec::with_capacity(assets.total_bytes());
    let mut lengths = Vec::with_capacity(assets.len());
    for (id, bytes) in assets.iter() {
        ids.push(id.to_owned());
        lengths.push(bytes.len() as u32);
        data.extend_from_slice(bytes);
    }
    (ids, data, lengths)
}

/// Imported Word/Excel JSON payload plus packed sideband assets extracted from the Office file.
#[wasm_bindgen]
#[derive(Debug)]
pub struct ImportedOffice {
    json: String,
    asset_ids: Vec<String>,
    asset_data: Vec<u8>,
    asset_lengths: Vec<u32>,
}

#[wasm_bindgen]
impl ImportedOffice {
    #[wasm_bindgen(js_name = takeJson)]
    pub fn take_json(&mut self) -> String {
        std::mem::take(&mut self.json)
    }

    #[wasm_bindgen(js_name = takeAssetIds)]
    pub fn take_asset_ids(&mut self) -> Vec<String> {
        std::mem::take(&mut self.asset_ids)
    }

    #[wasm_bindgen(js_name = takeAssetData)]
    pub fn take_asset_data(&mut self) -> Vec<u8> {
        std::mem::take(&mut self.asset_data)
    }

    #[wasm_bindgen(js_name = takeAssetLengths)]
    pub fn take_asset_lengths(&mut self) -> Vec<u32> {
        std::mem::take(&mut self.asset_lengths)
    }
}

/// Exported Excel `.xlsx` archive plus JSON-encoded list of omitted features.
#[wasm_bindgen]
#[derive(Debug)]
pub struct XlsxExport {
    bytes: Vec<u8>,
    omitted_json: String,
}

#[wasm_bindgen]
impl XlsxExport {
    #[wasm_bindgen(js_name = takeBytes)]
    pub fn take_bytes(&mut self) -> Vec<u8> {
        std::mem::take(&mut self.bytes)
    }

    #[wasm_bindgen(js_name = omittedJson)]
    #[must_use]
    pub fn omitted_json(&self) -> String {
        self.omitted_json.clone()
    }
}

/// Imported `PowerPoint` deck encoded as a packed binary checkpoint plus packed sideband assets.
#[wasm_bindgen]
#[derive(Debug)]
pub struct ImportedPptx {
    checkpoint: Vec<u8>,
    asset_ids: Vec<String>,
    asset_data: Vec<u8>,
    asset_lengths: Vec<u32>,
}

#[wasm_bindgen]
impl ImportedPptx {
    #[wasm_bindgen(js_name = takeCheckpoint)]
    pub fn take_checkpoint(&mut self) -> Vec<u8> {
        std::mem::take(&mut self.checkpoint)
    }

    #[wasm_bindgen(js_name = takeAssetIds)]
    pub fn take_asset_ids(&mut self) -> Vec<String> {
        std::mem::take(&mut self.asset_ids)
    }

    #[wasm_bindgen(js_name = takeAssetData)]
    pub fn take_asset_data(&mut self) -> Vec<u8> {
        std::mem::take(&mut self.asset_data)
    }

    #[wasm_bindgen(js_name = takeAssetLengths)]
    pub fn take_asset_lengths(&mut self) -> Vec<u32> {
        std::mem::take(&mut self.asset_lengths)
    }
}

// -----------------------------------------------------------------------------
// Word (.docx)
// -----------------------------------------------------------------------------

/// Reads a Word `.docx` file and returns the `DocxRead` JSON plus extracted assets.
///
/// # Errors
/// Returns `invalid_docx` if the bytes cannot be read as a `.docx` file.
#[wasm_bindgen(js_name = docFromDocx)]
pub fn doc_from_docx(bytes: &[u8]) -> Result<ImportedOffice, JsError> {
    let read = usual_core::doc_from_docx(bytes).map_err(core_err)?;
    let (asset_ids, asset_data, asset_lengths) = pack_assets(&read.assets);
    let json = to_json_str(&read)?;
    Ok(ImportedOffice {
        json,
        asset_ids,
        asset_data,
        asset_lengths,
    })
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct DocSnapshot {
    content: String,
    left_out: usual_core::DocxLeftOut,
}

/// Reads a Word `.docx` file directly into a native document JSON snapshot + extracted assets.
///
/// # Errors
/// Returns `invalid_docx` or validation error if the file cannot be read.
#[wasm_bindgen(js_name = snapshotFromDocx)]
pub fn snapshot_from_docx(bytes: &[u8]) -> Result<ImportedOffice, JsError> {
    let read = usual_core::doc_from_docx(bytes).map_err(core_err)?;
    let (asset_ids, asset_data, asset_lengths) = pack_assets(&read.assets);
    let model = usual_core::Document::from_doc(read.doc, read.comments).map_err(core_err)?;
    let json = to_json_str(&DocSnapshot {
        content: model.to_json(),
        left_out: read.left_out,
    })?;
    Ok(ImportedOffice {
        json,
        asset_ids,
        asset_data,
        asset_lengths,
    })
}

/// Exports a document (passed as either a packed binary checkpoint or native JSON bytes) to `.docx`.
///
/// # Errors
/// Returns an error if the document payload is invalid or export fails.
#[wasm_bindgen(js_name = docToDocx)]
#[allow(clippy::needless_pass_by_value)]
pub fn doc_to_docx(
    checkpoint_or_json: &[u8],
    asset_ids: Vec<String>,
    asset_data: &[u8],
    asset_lengths: Vec<u32>,
    title: &str,
) -> Result<Vec<u8>, JsError> {
    let (assets, _) = unpack_assets(&asset_ids, asset_data, &asset_lengths)?;
    let mut doc = if is_checkpoint(checkpoint_or_json) {
        decode_checkpoint::<usual_core::Document>(checkpoint_or_json).map_err(wire_base)?
    } else {
        let json = std::str::from_utf8(checkpoint_or_json)
            .map_err(|_| wire_code("invalid_file", "document JSON is not valid UTF-8"))?;
        usual_core::Document::from_json(json).map_err(core_err)?
    };
    if !assets.is_empty() {
        doc.keep_assets(&assets);
    }
    doc.docx(title).map_err(core_err)
}

// -----------------------------------------------------------------------------
// Excel (.xlsx)
// -----------------------------------------------------------------------------

/// Reads an Excel `.xlsx` file, returning JSON `[content, leftOut]` plus extracted assets.
///
/// # Errors
/// Returns an error if the bytes cannot be read as an Excel workbook.
#[wasm_bindgen(js_name = readXlsx)]
pub fn read_xlsx(bytes: &[u8], prefix: &str) -> Result<ImportedOffice, JsError> {
    let (book, omitted) = usual_sheets::xlsx::read_with_prefix(bytes, prefix).map_err(sheet_err)?;
    let (asset_ids, asset_data, asset_lengths) = pack_assets(book.assets());
    let json = to_json_str(&(usual_sheets::file::to_json(&book), omitted))?;
    Ok(ImportedOffice {
        json,
        asset_ids,
        asset_data,
        asset_lengths,
    })
}

fn load_workbook(bytes: &[u8]) -> Result<usual_sheets::Workbook, JsError> {
    if is_checkpoint(bytes) {
        decode_checkpoint::<usual_sheets::Workbook>(bytes).map_err(wire_base)
    } else {
        let json = std::str::from_utf8(bytes)
            .map_err(|_| wire_code("invalid_file", "workbook JSON is not valid UTF-8"))?;
        usual_sheets::file::from_json(json).map_err(sheet_err)
    }
}

/// Exports a workbook (passed as either a packed binary checkpoint or native JSON bytes) to `.xlsx`.
///
/// # Errors
/// Returns an error if the workbook payload is invalid or export fails.
#[wasm_bindgen(js_name = workbookToXlsx)]
#[allow(clippy::needless_pass_by_value)]
pub fn workbook_to_xlsx(
    checkpoint_or_json: &[u8],
    asset_ids: Vec<String>,
    asset_data: &[u8],
    asset_lengths: Vec<u32>,
) -> Result<XlsxExport, JsError> {
    let (assets, _) = unpack_assets(&asset_ids, asset_data, &asset_lengths)?;
    let mut wb = load_workbook(checkpoint_or_json)?;
    if !assets.is_empty() {
        wb.keep_assets(&assets);
    }
    let (bytes, omitted) = usual_sheets::xlsx::write(&wb).map_err(sheet_err)?;
    Ok(XlsxExport {
        bytes,
        omitted_json: to_json_str(&omitted)?,
    })
}

/// Appends imported workbook sheets into an existing workbook (each accepted as binary checkpoint
/// or UTF-8 JSON), returning the combined workbook JSON.
///
/// # Errors
/// Returns an error if either workbook cannot be read or combined.
#[wasm_bindgen(js_name = appendXlsx)]
#[allow(clippy::needless_pass_by_value)]
pub fn append_xlsx(
    existing_bytes: &[u8],
    source_bytes: &[u8],
    names: Vec<String>,
) -> Result<String, JsError> {
    let dest = load_workbook(existing_bytes)?;
    let source = load_workbook(source_bytes)?;
    let combined = usual_sheets::xlsx::append(dest, source, names).map_err(sheet_err)?;
    Ok(usual_sheets::file::to_json(&combined))
}

// -----------------------------------------------------------------------------
// PowerPoint (.pptx)
// -----------------------------------------------------------------------------

/// Opens a `PowerPoint` `.pptx`/`.potx`/`.ppsx` file and returns a packed binary checkpoint +
/// packed sideband assets for zero-copy transfer into `usual-wasm`.
///
/// # Errors
/// Returns an error if the `PowerPoint` file cannot be read.
#[wasm_bindgen(js_name = fromPptx)]
pub fn from_pptx(bytes: &[u8]) -> Result<ImportedPptx, JsError> {
    let deck = usual_slides::Deck::from_pptx(bytes).map_err(wire_base)?;
    let checkpoint = encode_checkpoint(&deck);
    let mut asset_ids = Vec::with_capacity(deck.assets.len());
    let mut asset_data = Vec::new();
    let mut asset_lengths = Vec::with_capacity(deck.assets.len());
    for a in &deck.assets {
        if !a.bytes.is_empty() {
            asset_ids.push(a.id.clone());
            asset_lengths.push(a.bytes.len() as u32);
            asset_data.extend_from_slice(&a.bytes);
        }
    }
    Ok(ImportedPptx {
        checkpoint,
        asset_ids,
        asset_data,
        asset_lengths,
    })
}

/// Exports a deck (passed as either a packed binary checkpoint or native JSON bytes) to `.pptx`,
/// `.potx`, or `.ppsx`.
///
/// # Errors
/// Returns an error if the deck payload or assets are invalid.
#[wasm_bindgen(js_name = slidesToPptx)]
#[allow(clippy::needless_pass_by_value)]
pub fn slides_to_pptx(
    checkpoint_or_json: &[u8],
    asset_ids: Vec<String>,
    asset_data: &[u8],
    asset_lengths: Vec<u32>,
    format: Option<String>,
) -> Result<Vec<u8>, JsError> {
    use usual_slides::pptx::{Format, PptxOptions};
    let (asset_store, by_id) = unpack_assets(&asset_ids, asset_data, &asset_lengths)?;
    let mut deck = if is_checkpoint(checkpoint_or_json) {
        let mut d =
            decode_checkpoint::<usual_slides::Deck>(checkpoint_or_json).map_err(wire_base)?;
        for a in &mut d.assets {
            if a.bytes.is_empty() {
                if let Some(b) = by_id.get(&a.id) {
                    a.bytes = b.as_slice().into();
                } else if let Some(b) = asset_store.get(&a.sha256) {
                    a.bytes = b.into();
                }
            }
        }
        d
    } else {
        let json = std::str::from_utf8(checkpoint_or_json)
            .map_err(|_| wire_code("invalid_file", "slides JSON is not valid UTF-8"))?;
        let beside = (!by_id.is_empty()).then_some(&by_id);
        usual_slides::Deck::from_json(json, beside).map_err(wire_base)?
    };
    for a in &mut deck.assets {
        if a.bytes.is_empty()
            && let Some(b) = asset_store.get(&a.sha256)
        {
            a.bytes = b.into();
        }
    }
    let fmt = match format.as_deref() {
        Some("potx") => Some(Format::Potx),
        Some("ppsx") => Some(Format::Ppsx),
        Some("pptx") => Some(Format::Pptx),
        _ => None,
    };
    Ok(deck.to_pptx(&PptxOptions {
        format: fmt,
        ..Default::default()
    }))
}
