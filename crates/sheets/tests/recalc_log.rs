//! The log of formula results that changed, which an editor reads instead of the whole sheet.

mod common;

use common::{FIRST, book};
use usual_sheets::{CellRef, Op};

fn set(row: u32, col: u32, sheet: &str, input: &str) -> Op {
    Op::SetCell {
        sheet: sheet.into(),
        row,
        col,
        input: input.into(),
    }
}

#[test]
fn a_refused_batch_keeps_the_log_and_logging() {
    // A volatile formula makes a batch keep the formulas, to put them back when it is refused.
    let mut workbook = book(&[("A1", "1"), ("B1", "=A1*2"), ("C1", "=NOW()")]);
    workbook.track_recalc(true);
    workbook
        .apply_ops_with_reverse(vec![set(0, 0, FIRST, "2")])
        .unwrap();
    let refused =
        workbook.apply_ops_with_reverse(vec![set(0, 0, FIRST, "3"), set(0, 0, "nowhere", "1")]);
    assert!(refused.is_err());
    let changes = workbook.take_recalc_changes(FIRST).unwrap();
    assert!(!changes.all, "still logging after the refused batch");
    assert!(changes.places.contains(&CellRef { row: 0, col: 1 }));
    workbook
        .apply_ops_with_reverse(vec![set(0, 0, FIRST, "4")])
        .unwrap();
    let changes = workbook.take_recalc_changes(FIRST).unwrap();
    assert!(!changes.all);
    assert_eq!(changes.places, vec![CellRef { row: 0, col: 1 }]);
}
