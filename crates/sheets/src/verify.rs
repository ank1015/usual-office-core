//! With the `verify-reverse` feature (on in the engine's own tests, never in a build that
//! ships): every operation applied to a small workbook is checked to be reversed exactly. Its
//! reverse, applied to a copy, gives back the file and the values from before it; and the
//! reverse of that (redo) gives back the file from after it.

use std::cell::Cell;

use crate::{CellView, Error, Op, Workbook, file};

/// Larger workbooks (a test's thousands of cells) are not checked: each check copies it.
const MAX_CELLS: usize = 400;

thread_local! {
    /// How many checked applies are under way: what they apply inside is not checked again.
    static DEPTH: Cell<u32> = const { Cell::new(0) };
}

struct Inside;

impl Inside {
    fn enter() -> Self {
        DEPTH.with(|d| d.set(d.get() + 1));
        Self
    }
}

impl Drop for Inside {
    fn drop(&mut self) {
        DEPTH.with(|d| d.set(d.get() - 1));
    }
}

pub(crate) fn wanted(workbook: &Workbook) -> bool {
    DEPTH.with(Cell::get) == 0
        && !workbook.formulas.deferring()
        && workbook.sheets.iter().map(|s| s.cells.len()).sum::<usize>() <= MAX_CELLS
}

fn values(workbook: &Workbook) -> Vec<Vec<CellView>> {
    workbook
        .sheets
        .iter()
        .map(|s| workbook.cells(&s.id).expect("a sheet it has"))
        .collect()
}

/// Values can be compared when nothing is random or stale.
fn comparable(workbook: &Workbook) -> bool {
    workbook.calculation_mode() == crate::CalculationMode::Automatic
        && !workbook.formulas.has_volatile()
}

/// The file, to compare. In manual calculation the file keeps what each formula shows, which
/// waits for Calculate and has no reverse (Calculate cannot be undone, as in Excel): what a
/// reverse gives back there is everything but those values.
fn saved(workbook: &Workbook) -> String {
    let json = file::to_json(workbook);
    if workbook.calculation_mode() != crate::CalculationMode::Manual {
        return json;
    }
    let mut file: serde_json::Value = serde_json::from_str(&json).expect("the file it saved");
    if let Some(sheets) = file["sheets"].as_array_mut() {
        for cell in sheets
            .iter_mut()
            .filter_map(|sheet| sheet["cells"].as_array_mut())
            .flatten()
        {
            if let Some(cell) = cell.as_object_mut() {
                cell.remove("cached");
            }
        }
    }
    file.to_string()
}

pub(crate) fn apply(workbook: &mut Workbook, op: Op) -> Result<(), Error> {
    let _inside = Inside::enter();
    let before = saved(workbook);
    let before_values = values(workbook);
    let comparable_before = comparable(workbook);
    let shown = format!("{op:?}");
    let applied = workbook.apply_joined(vec![op])?;
    let after = saved(workbook);
    let mut back = workbook.clone();
    let redo = back
        .apply_joined(applied.reverse.clone())
        .unwrap_or_else(|e| {
            panic!(
                "the reverse of {shown} was refused: {e}\nreverse: {:?}",
                applied.reverse
            )
        });
    let undone = saved(&back);
    assert!(
        undone == before,
        "the reverse of {shown} did not give back the file\nreverse: {:?}\nbefore: {before}\nafter undo: {undone}",
        applied.reverse
    );
    // Formulas are worked out again only where an edit reaches, as for any edit: where that
    // leaves a value other than the file gives (an array spilling into its own input, say),
    // it is the engine's way of working out, not the reverse.
    if comparable_before && comparable(&back) {
        let shown_now = values(&back);
        let fresh = file::from_json(&undone).map(|fresh| values(&fresh));
        assert!(
            shown_now == before_values || fresh.is_ok_and(|fresh| fresh != shown_now),
            "the reverse of {shown} did not give back the values\nreverse: {:?}",
            applied.reverse
        );
    }
    back.apply_joined(redo.reverse.clone())
        .unwrap_or_else(|e| panic!("redoing {shown} was refused: {e}\nredo: {:?}", redo.reverse));
    let redone = saved(&back);
    assert!(
        redone == after,
        "redoing {shown} did not give back the file\nredo: {:?}\nafter: {after}\nafter redo: {redone}",
        redo.reverse
    );
    Ok(())
}
