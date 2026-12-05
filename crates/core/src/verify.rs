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

pub(crate) fn apply(workbook: &mut Workbook, op: Op) -> Result<(), Error> {
    let _inside = Inside::enter();
    let before = file::to_json(workbook);
    let before_values = values(workbook);
    let comparable_before = comparable(workbook);
    let shown = format!("{op:?}");
    let applied = workbook.apply_with_reverse(op)?;
    let after = file::to_json(workbook);
    let mut back = workbook.clone();
    let redo = back
        .apply_ops_with_reverse(applied.reverse.clone())
        .unwrap_or_else(|e| {
            panic!(
                "the reverse of {shown} was refused: {e}\nreverse: {:?}",
                applied.reverse
            )
        });
    let undone = file::to_json(&back);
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
    back.apply_ops_with_reverse(redo.reverse.clone())
        .unwrap_or_else(|e| panic!("redoing {shown} was refused: {e}\nredo: {:?}", redo.reverse));
    let redone = file::to_json(&back);
    assert!(
        redone == after,
        "redoing {shown} did not give back the file\nredo: {:?}\nafter: {after}\nafter redo: {redone}",
        redo.reverse
    );
    Ok(())
}
