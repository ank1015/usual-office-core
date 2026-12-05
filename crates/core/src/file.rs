//! The file a workbook is kept in: JSON, with its format and version first.
//!
//! **The file is the users' data.** It lives in their browser, and before there is a cloud
//! copy nothing else has it. So:
//!
//! - A file of any version this app ever wrote must open in every later version. Each version
//!   has a fixture in `tests/fixtures/`, and a test opens every one.
//! - A change to what is written is a new version: [`LATEST`] goes up, the old version's
//!   reader stays, and a fixture of the new version is added. A workbook is written at
//!   [`VERSION`] unless it holds what only a later version holds (version 16: a pivot table's
//!   value filters; 17: a page; 18: sites its pages may reach; 19: comments on a page's
//!   elements; 20: a document; 21: its blocks; 22: review; 23: text columns; 24: linked ranges), so that an app of that version still opens what it could hold.
//! - A file of a newer version than this app reads is refused, never opened and overwritten.
//!
//! A file is read by applying operations to a new workbook, so a file, however it was made,
//! cannot hold a workbook that operations could not.

use std::borrow::Cow;

use serde::{Deserialize, Serialize};

use crate::{Error, Op, Workbook};

mod v10;
mod v11;
mod v12;
mod v13;
mod v14;
mod v15;
mod v16;
mod v17;
mod v18;
mod v19;
mod v2;
mod v20;
mod v21;
mod v22;
mod v3;
mod v4;
mod v5;
mod v6;
mod v7;
mod v8;
mod v9;

/// What every workbook file says it is.
pub const FORMAT: &str = "usual-office/workbook";
/// The version of the file this app writes, for a workbook holding nothing a later one adds.
pub const VERSION: u32 = 15;
/// What a workbook holding a pivot table's value filters, and no page, is written at.
pub const VALUE_FILTERS: u32 = 16;
/// What a workbook holding a page, and allowing no site, is written at.
pub const PAGES: u32 = 17;
/// What a workbook allowing a site its pages may reach (decision 0023), with no comment on a
/// page, is written at.
pub const SITES: u32 = 18;
/// What a workbook with a comment on an element of a page (decision 0024), and no document, is
/// written at.
pub const PAGE_COMMENTS: u32 = 19;
/// The version of a document with blocks and no review data (decision 0030).
pub const DOC_BLOCKS: u32 = 21;
/// The latest version this app reads and writes, for live document tables.
pub const LATEST: u32 = 24;

/// Lightweight header parsed directly from JSON without materializing a `serde_json::Value` DOM.
#[derive(Deserialize)]
struct FileHeader<'a> {
    #[serde(default, borrow)]
    format: Option<Cow<'a, str>>,
    #[serde(default)]
    version: Option<u64>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct FileV1 {
    #[serde(rename = "format")]
    _format: String,
    #[serde(rename = "version")]
    _version: u32,
    sheets: Vec<SheetV1>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct SheetV1 {
    id: String,
    name: String,
    cells: Vec<CellV1>,
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct CellV1 {
    row: u32,
    col: u32,
    input: String,
}

/// The file of a workbook, at the current version.
///
/// # Panics
///
/// Never: a workbook holds only strings and numbers, which JSON always takes.
pub fn to_json(workbook: &Workbook) -> String {
    serde_json::to_string(&v22::FileRef::from(workbook)).expect("a workbook's file is always JSON")
}

/// The workbook a file holds, of this version or any earlier one.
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
        1 => read_v1(json),
        2 => v2::read(json),
        3 => v5::without_relative_dates(v3::read(json)?, 3),
        4 => v5::without_relative_dates(v4::read(json)?, 4),
        5 => v5::read(json),
        6 => v6::read(json),
        7 => v7::read(json),
        8 => v8::read(json),
        9 => v9::read(json),
        10 => v10::read(json),
        11 => v11::read(json),
        12 => v12::read(json),
        13 => v13::read(json),
        14 => v14::read(json),
        15 => v15::read(json),
        16 => v16::read(json),
        17 => v17::read(json),
        18 => v18::read(json),
        19 => v19::read(json),
        20 => v20::read(json),
        21 => v21::read(json),
        22..=24 => v22::read(json),
        v if v > LATEST => Err(Error::NewerFile { version: v }),
        v => Err(Error::InvalidFile(format!("there is no version {v}"))),
    }
}

/// The IDs of the sheets a file holds, without making its workbook: every version lists its
/// sheets, each with its ID. `None` when it is not such a file.
pub(crate) fn sheet_ids(json: &str) -> Option<Vec<String>> {
    #[derive(Deserialize)]
    struct Sheets {
        sheets: Vec<Id>,
    }
    #[derive(Deserialize)]
    struct Id {
        id: String,
    }
    let file: Sheets = serde_json::from_str(json).ok()?;
    Some(file.sheets.into_iter().map(|sheet| sheet.id).collect())
}

fn read_v1(json: &str) -> Result<Workbook, Error> {
    let file: FileV1 = serde_json::from_str(json).map_err(|e| Error::InvalidFile(e.to_string()))?;
    let mut workbook = empty_workbook(file.sheets.is_empty())?;
    workbook.formulas.set_defer_recalc(true);
    for sheet in file.sheets {
        workbook
            .apply(Op::AddSheet {
                id: sheet.id.clone(),
                name: sheet.name,
            })
            .map_err(invalid)?;
        read_cells(&mut workbook, &sheet.id, sheet.cells)?;
    }
    workbook.formulas.set_defer_recalc(false);
    workbook.formulas.rebuild(&workbook.sheets);
    Ok(workbook)
}

fn empty_workbook(empty: bool) -> Result<Workbook, Error> {
    if empty {
        return Err(Error::InvalidFile("it has no sheet".into()));
    }
    // Built from nothing by the same operations a person's edits are, so that it is checked
    // as they are.
    Ok(Workbook::without_sheets())
}

fn read_cells(workbook: &mut Workbook, id: &str, cells: Vec<CellV1>) -> Result<(), Error> {
    for cell in cells {
        workbook
            .apply(Op::SetCell {
                sheet: id.to_owned(),
                row: cell.row,
                col: cell.col,
                input: cell.input,
            })
            .map_err(invalid)?;
    }
    Ok(())
}

fn invalid(why: impl std::fmt::Display) -> Error {
    Error::InvalidFile(why.to_string())
}
