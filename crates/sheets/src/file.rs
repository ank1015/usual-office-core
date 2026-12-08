//! The native spreadsheet file, version 1. Rebuild and validate its stored contents.
mod grid;
mod snapshot;
use std::borrow::Cow;

use serde::{Deserialize, Serialize};

use crate::cell::check_input_length;
use crate::{CellRef, Error, Workbook};

/// What every workbook file says it is.
pub const FORMAT: &str = "usual-office/workbook";
/// The version of the file this app writes, for every workbook.
pub const VERSION: u32 = 1;

/// Lightweight header parsed directly from JSON without materializing a `serde_json::Value` DOM.
#[derive(Deserialize)]
struct FileHeader<'a> {
    #[serde(default, borrow)]
    format: Option<Cow<'a, str>>,
    #[serde(default)]
    version: Option<u64>,
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Cell {
    row: u32,
    col: u32,
    input: String,
    #[serde(default)]
    cached: Option<Box<crate::Value>>,
}

/// The file of a workbook, at the current version.
///
/// # Panics
///
/// Never: a workbook holds only strings and numbers, which JSON always takes.
pub fn to_json(workbook: &Workbook) -> String {
    write(&snapshot::FileRef::from(workbook), workbook)
}

/// The file with the bytes of every asset its pictures name that the workbook keeps, as base64
/// under `assets`, for a copy with nowhere else to find them (CHANGE-ASSET-001).
///
/// # Panics
///
/// Never: a workbook holds only strings and numbers, which JSON always takes.
pub fn to_json_with_assets(workbook: &Workbook) -> String {
    let mut file = snapshot::FileRef::from(workbook);
    file.assets = workbook
        .asset_ids()
        .into_iter()
        .filter_map(|id| {
            let bytes = usual_ooxml::asset::base64(workbook.assets.get(&id)?);
            Some((id, bytes))
        })
        .collect();
    write(&file, workbook)
}

fn write(file: &snapshot::FileRef<'_>, workbook: &Workbook) -> String {
    let total_cells: usize = workbook.sheets.iter().map(|s| s.cells.len()).sum();
    let mut buf = Vec::with_capacity(total_cells.saturating_mul(40).saturating_add(4096));
    serde_json::to_writer(&mut buf, file).expect("a workbook's file is always JSON");
    String::from_utf8(buf).expect("serde_json writes UTF-8")
}

/// The workbook a file holds, of the supported version.
///
/// # Errors
///
/// [`Error::NewerFile`] when a newer app wrote it, [`Error::InvalidFile`] when it is not a
/// workbook, or holds one that operations could not make.
pub fn from_json(json: &str) -> Result<Workbook, Error> {
    // Pictures that hold their bytes, as files did before assets, name them instead, and the
    // workbook keeps the bytes (CHANGE-ASSET-001). Read so, a picture may name bytes that come
    // after the file.
    let (workbook, met) = usual_ooxml::asset::reading(|| read(json));
    let mut workbook = workbook?;
    workbook.assets.extend(&met);
    Ok(workbook)
}

fn read(json: &str) -> Result<Workbook, Error> {
    let parsed = serde_json::from_str::<snapshot::File>(json);
    let parsed = match parsed {
        Ok(file) if file.format == FORMAT && file.version == VERSION => {
            return snapshot::read(file);
        }
        other => other,
    };
    // Older, newer and malformed files retain the header error precedence.
    let header: FileHeader<'_> =
        serde_json::from_str(json).map_err(|e| Error::InvalidFile(e.to_string()))?;
    if header.format.as_deref() != Some(FORMAT) {
        return Err(Error::InvalidFile(format!("its format is not {FORMAT:?}")));
    }
    let version = header
        .version
        .and_then(|v| u32::try_from(v).ok())
        .ok_or_else(|| Error::InvalidFile("it has no version".into()))?;
    match version {
        VERSION => snapshot::read(parsed.map_err(invalid)?),
        v if v > VERSION => Err(Error::NewerFile { version: v }),
        v => Err(Error::InvalidFile(format!("there is no version {v}"))),
    }
}

fn empty_workbook(empty: bool) -> Result<Workbook, Error> {
    if empty {
        return Err(Error::InvalidFile("it has no sheet".into()));
    }
    // Built from nothing by the same operations a person's edits are, so that it is checked
    // as they are.
    Ok(Workbook::without_sheets())
}

fn read_cells(workbook: &mut Workbook, id: &str, cells: Vec<Cell>) -> Result<(), Error> {
    let sheet = workbook.sheet_mut(id).map_err(invalid)?;
    // A file lists a new sheet's inputs in order, each once and none blank, as it writes them.
    // Validate and collect in a single pass, falling back to set_cell only if unsorted or blank.
    if sheet.cells.is_empty() && sheet.cached.is_empty() {
        let mut fast = true;
        let mut prev: Option<(u32, u32)> = None;
        for cell in &cells {
            let key = (cell.row, cell.col);
            if prev.is_some_and(|p| p >= key) || cell.input.trim().is_empty() {
                fast = false;
                break;
            }
            prev = Some(key);
        }
        if fast {
            let mut inputs = Vec::with_capacity(cells.len());
            for cell in cells {
                let at = CellRef::new(cell.row, cell.col).map_err(invalid)?;
                check_input_length(&cell.input).map_err(invalid)?;
                if cell.cached.is_some() && !cell.input.starts_with('=') {
                    return Err(invalid("a cached result requires a formula"));
                }
                if !sheet.merges.is_empty() {
                    sheet.check_uncovered(at).map_err(invalid)?;
                }
                if let Some(v) = cell.cached {
                    sheet.cached.insert(at, *v);
                }
                inputs.push((at, cell.input));
            }
            sheet.cells = inputs.into_iter().collect();
            return Ok(());
        }
    }
    for cell in cells {
        let at = CellRef::new(cell.row, cell.col).map_err(invalid)?;
        check_input_length(&cell.input).map_err(invalid)?;
        if cell.cached.is_some() && !cell.input.starts_with('=') {
            return Err(invalid("a cached result requires a formula"));
        }
        // These inputs were already interpreted when entered. Formula calculation is deferred
        // until the workbook is built; a cached result from Excel is kept for it.
        sheet.set_cell(at, cell.input).map_err(invalid)?;
        if let Some(v) = cell.cached {
            sheet.cached.insert(at, *v);
        }
    }
    Ok(())
}

fn invalid(why: impl std::fmt::Display) -> Error {
    Error::InvalidFile(why.to_string())
}
