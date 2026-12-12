//! The native spreadsheet file, version 1. Rebuild and validate its stored contents.
mod grid;
pub(crate) mod snapshot;
use std::borrow::Cow;
use std::collections::BTreeMap;
use std::fmt;

use serde::de::{Deserializer, SeqAccess, Visitor};
use serde::{Deserialize, Serialize};

use crate::cell::check_input_length;
use crate::cell_store::CellStore;
use crate::{CellRef, Error, Sheets};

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

/// A cell that is not blank: what was typed in it, and, for a formula in manual calculation,
/// the value it shows.
#[derive(Serialize, Deserialize)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(deny_unknown_fields)]
struct Cell {
    row: u32,
    col: u32,
    input: String,
    #[serde(default)]
    cached: Option<Box<crate::Value>>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct CellBorrow<'a> {
    row: u32,
    col: u32,
    #[serde(borrow)]
    input: Cow<'a, str>,
    #[serde(default)]
    cached: Option<Box<crate::Value>>,
}

/// Cells streamed directly from JSON into a chunked [`CellStore`] when sorted and
/// valid (the common case for saved workbooks), falling back to `Vec<Cell>` on any out-of-order,
/// duplicate, blank, or invalid entry so exact validation and error messages are preserved.
struct ParsedCells {
    cells: CellStore,
    cached: BTreeMap<CellRef, crate::Value>,
    fallback: Vec<Cell>,
}

impl<'de> Deserialize<'de> for ParsedCells {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        struct CellsVisitor;

        impl<'de> Visitor<'de> for CellsVisitor {
            type Value = ParsedCells;

            fn expecting(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
                f.write_str("a sequence of cells")
            }

            fn visit_seq<A: SeqAccess<'de>>(self, mut seq: A) -> Result<Self::Value, A::Error> {
                let mut cells = CellStore::new();
                let mut cached = BTreeMap::new();
                let mut fallback = Vec::new();
                let mut prev: Option<CellRef> = None;
                while let Some(cell) = seq.next_element::<CellBorrow<'de>>()? {
                    if fallback.is_empty()
                        && cell.row < crate::MAX_ROWS
                        && cell.col < crate::MAX_COLS
                        && !cell.input.trim().is_empty()
                        && check_input_length(&cell.input).is_ok()
                        && (cell.cached.is_none() || cell.input.starts_with('='))
                    {
                        let at = CellRef {
                            row: cell.row,
                            col: cell.col,
                        };
                        if prev.is_none_or(|p| p < at) {
                            prev = Some(at);
                            if let Some(v) = cell.cached {
                                cached.insert(at, *v);
                            }
                            cells.push_sorted(at, &cell.input);
                            continue;
                        }
                    }
                    fallback.push(Cell {
                        row: cell.row,
                        col: cell.col,
                        input: cell.input.into_owned(),
                        cached: cell.cached,
                    });
                    break;
                }
                cells.finish_bulk_load();
                if !fallback.is_empty() {
                    while let Some(cell) = seq.next_element::<Cell>()? {
                        fallback.push(cell);
                    }
                }
                Ok(ParsedCells {
                    cells,
                    cached,
                    fallback,
                })
            }
        }

        deserializer.deserialize_seq(CellsVisitor)
    }
}

/// The file of a workbook, at the current version.
///
/// # Panics
///
/// Never: a workbook holds only strings and numbers, which JSON always takes.
pub fn to_json(workbook: &Sheets) -> String {
    write(&snapshot::FileRef::from(workbook), workbook)
}

/// The file with the bytes of every asset its pictures name that the workbook keeps, as base64
/// under `assets`, for a copy with nowhere else to find them (CHANGE-ASSET-001).
///
/// # Panics
///
/// Never: a workbook holds only strings and numbers, which JSON always takes.
pub fn to_json_with_assets(workbook: &Sheets) -> String {
    let mut file = snapshot::FileRef::from(workbook);
    if !workbook.assets.is_empty() {
        file.assets = workbook
            .asset_ids()
            .into_iter()
            .filter_map(|id| {
                let bytes = usual_base::asset::base64(workbook.assets.get(&id)?);
                Some((id, bytes))
            })
            .collect();
    }
    write(&file, workbook)
}

fn write(file: &snapshot::FileRef<'_>, workbook: &Sheets) -> String {
    let total_cells: usize = workbook.sheets.iter().map(|s| s.cells.len()).sum();
    let cap = total_cells.saturating_mul(44).saturating_add(4096);
    let mut buf = Vec::with_capacity(cap);
    serde_json::to_writer(&mut buf, file).expect("a workbook's file is always JSON");
    String::from_utf8(buf).expect("serde_json writes UTF-8")
}

/// The workbook a file holds, of the supported version.
///
/// # Errors
///
/// [`Error::NewerFile`] when a newer app wrote it, [`Error::InvalidFile`] when it is not a
/// workbook, or holds one that operations could not make.
pub fn from_json(json: &str) -> Result<Sheets, Error> {
    read(json)
}

fn read(json: &str) -> Result<Sheets, Error> {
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

fn empty_workbook(empty: bool) -> Result<Sheets, Error> {
    if empty {
        return Err(Error::InvalidFile("it has no sheet".into()));
    }
    // Built from nothing by the same operations a person's edits are, so that it is checked
    // as they are.
    Ok(Sheets::without_sheets())
}

fn read_cells(workbook: &mut Sheets, id: &str, parsed: ParsedCells) -> Result<(), Error> {
    let sheet = workbook.sheet_mut(id).map_err(invalid)?;
    if sheet.cells.is_empty() && sheet.cached.is_empty() {
        sheet.cells = parsed.cells;
        sheet.cached = parsed.cached;
        if !sheet.merges.is_empty() {
            for &m in &sheet.merges {
                let start = CellRef {
                    row: m.start_row,
                    col: m.start_col,
                };
                if sheet.cells.range(m).any(|(at, _)| at != start) {
                    return Err(invalid(Error::InvalidMerge));
                }
            }
        }
    } else {
        for (at, val) in parsed.cells.iter() {
            let input = parsed.cells.input_string(val);
            sheet.set_cell(at, &input).map_err(invalid)?;
        }
        for (at, value) in parsed.cached {
            sheet.cached.insert(at, value);
        }
    }
    for cell in parsed.fallback {
        let at = CellRef::new(cell.row, cell.col).map_err(invalid)?;
        check_input_length(&cell.input).map_err(invalid)?;
        if cell.cached.is_some() && !cell.input.starts_with('=') {
            return Err(invalid("a cached result requires a formula"));
        }
        // These inputs were already interpreted when entered. Formula calculation is deferred
        // until the workbook is built; a cached result from Excel is kept for it.
        sheet.set_cell(at, &cell.input).map_err(invalid)?;
        if let Some(v) = cell.cached {
            sheet.cached.insert(at, *v);
        }
    }
    Ok(())
}

fn invalid(why: impl std::fmt::Display) -> Error {
    Error::InvalidFile(why.to_string())
}
