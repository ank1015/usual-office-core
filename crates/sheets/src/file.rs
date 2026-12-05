//! The native spreadsheet file. Rebuild and validate its contents through operations.
mod grid;
mod snapshot;
use std::borrow::Cow;

use serde::{Deserialize, Serialize};

use crate::{Error, Op, Workbook};

/// What every workbook file says it is.
pub const FORMAT: &str = "usual-office/workbook";
/// The highest native version this engine reads and writes.
pub const VERSION: u32 = 2;
/// Version used when all contents fit the original native format.
pub const BASE_VERSION: u32 = 1;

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
    cached: Option<crate::Value>,
}

/// The file of a workbook, at the current version.
///
/// # Panics
///
/// Never: a workbook holds only strings and numbers, which JSON always takes.
pub fn to_json(workbook: &Workbook) -> String {
    serde_json::to_string(&snapshot::FileRef::from(workbook))
        .expect("a workbook's file is always JSON")
}

/// The workbook a file holds, of the supported version.
///
/// # Errors
///
/// [`Error::NewerFile`] when a newer app wrote it, [`Error::InvalidFile`] when it is not a
/// workbook, or holds one that operations could not make.
pub fn from_json(json: &str) -> Result<Workbook, Error> {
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
        BASE_VERSION | VERSION => snapshot::read(json),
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
    for cell in cells {
        let at = crate::CellRef::new(cell.row, cell.col)?;
        if cell.cached.is_some() && !cell.input.starts_with('=') {
            return Err(invalid("a cached result requires a formula"));
        }
        workbook
            .apply(Op::SetCell {
                sheet: id.to_owned(),
                row: cell.row,
                col: cell.col,
                input: cell.input,
            })
            .map_err(invalid)?;
        if let Some(v) = cell.cached {
            workbook.sheet_mut(id)?.cached.insert(at, v);
        }
    }
    Ok(())
}

fn invalid(why: impl std::fmt::Display) -> Error {
    Error::InvalidFile(why.to_string())
}
