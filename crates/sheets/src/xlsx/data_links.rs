//! Data links in .xlsx (LINK-SHEET-006). Excel cannot read a document's anchor, so a formula
//! that names one is written as its cell's value (and a table's spilled values as constants);
//! the formulas and the workbook's link cache go in a custom XML part, which Excel keeps and
//! ignores, and reading the file puts them back.

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};
use usual_ooxml::{xml::Writer, zip::Archive};

use super::package::{Relationships, part};
use crate::formula::Place;
use crate::{CellRef, DataLink, MAX_INPUT_LEN, Workbook};

/// The namespace of the part's root element, by which it is known.
const NS: &str = "urn:usual-office:data-links";
/// Where the part is written, and the relationship that names it.
pub(super) const PART: &str = "customXml/usualOfficeLinks.xml";
pub(super) const KIND: &str = "customXml";

/// What the part holds, as JSON.
#[derive(Serialize, Deserialize)]
struct Kept {
    links: Vec<DataLink>,
    cells: Vec<KeptCell>,
}

#[derive(Serialize, Deserialize)]
struct KeptCell {
    /// The sheet's place among the file's sheets, from 0.
    sheet: usize,
    cell: String,
    formula: String,
    /// The rows and columns its value spilled over, as written.
    #[serde(default = "one")]
    rows: u32,
    #[serde(default = "one")]
    cols: u32,
}

const fn one() -> u32 {
    1
}

/// The part, when the workbook has formulas that name links.
pub(super) fn write(book: &Workbook) -> Option<Vec<u8>> {
    let mut cells = Vec::new();
    for (place, _) in book.formulas.link_uses() {
        let Some(formula) = book.sheets[place.sheet].cells.get_formula(place.at) else {
            continue;
        };
        let (rows, cols) = book.formulas.spill_last(place).map_or((1, 1), |end| {
            (end.row - place.at.row + 1, end.col - place.at.col + 1)
        });
        cells.push(KeptCell {
            sheet: place.sheet,
            cell: place.at.to_a1(),
            formula: formula.to_owned(),
            rows,
            cols,
        });
    }
    if cells.is_empty() {
        return None;
    }
    let kept = Kept {
        links: book.formulas.links.values().cloned().collect(),
        cells,
    };
    let json = serde_json::to_string(&kept).ok()?;
    let mut w = Writer::new();
    w.leaf("links", &[("xmlns", NS)], &json);
    Some(w.finish())
}

/// Puts back the formulas and the cache a file written here keeps. `sheets` gives the IDs of
/// the file's sheets by their place in it. A part that is not whole is left out, said in
/// `omitted`.
pub(super) fn read(
    book: &mut Workbook,
    zip: &Archive<'_>,
    rels: &Relationships,
    sheets: &BTreeMap<usize, String>,
    omitted: &mut super::Omissions,
) {
    for rel in rels.values().filter(|r| r.kind == KIND && !r.external) {
        let Ok(root) = part(zip, &rel.target) else {
            continue;
        };
        if !root.is(NS, "links") {
            continue;
        }
        if restore(book, &root.text(), sheets).is_none() {
            omitted.insert("data links".into());
        }
    }
}

fn restore(book: &mut Workbook, json: &str, sheets: &BTreeMap<usize, String>) -> Option<()> {
    let kept: Kept = serde_json::from_str(json).ok()?;
    let mut links = BTreeMap::new();
    for link in kept.links {
        let key = crate::data_links::check_link(&link).ok()?;
        links.insert(key, link);
    }
    let mut cells = Vec::new();
    for cell in kept.cells {
        let id = sheets.get(&cell.sheet)?;
        let sheet = book.sheet_index(id).ok()?;
        let at = CellRef::from_a1(&cell.cell).ok()?;
        if !cell.formula.starts_with('=')
            || cell.formula.len() > MAX_INPUT_LEN
            || cell.rows == 0
            || cell.cols == 0
        {
            return None;
        }
        cells.push((Place { sheet, at }, cell));
    }
    for (place, cell) in cells {
        let data = &mut book.sheets[place.sheet];
        // The values written where the table spilled make way for the spill again.
        for row in place.at.row..place.at.row.saturating_add(cell.rows) {
            for col in place.at.col..place.at.col.saturating_add(cell.cols) {
                if (row, col) != (place.at.row, place.at.col) {
                    let at = CellRef { row, col };
                    data.cells.remove(at);
                    data.cached.remove(&at);
                }
            }
        }
        data.set_cell(place.at, &cell.formula).ok()?;
    }
    std::rc::Rc::make_mut(&mut book.formulas.links).extend(links);
    Some(())
}
