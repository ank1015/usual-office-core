//! What a sheet holds besides its cells: links, comments, filters and sorting, tables, charts.

mod charts;
mod comments;
mod filters;
mod links;
mod sorting;
mod tables;

use usual_sheets::{Op, Range, Workbook, file};

pub(crate) const SHEET: &str = "sheet-1";

pub(crate) fn set(sheet: &str, row: u32, col: u32, input: &str) -> Op {
    Op::SetCell {
        sheet: sheet.into(),
        row,
        col,
        input: input.into(),
    }
}

pub(crate) fn range(start_row: u32, start_col: u32, end_row: u32, end_col: u32) -> Range {
    Range {
        start_row,
        start_col,
        end_row,
        end_col,
    }
}

pub(crate) fn apply(workbook: &mut Workbook, op: Op) {
    let shown = format!("{op:?}");
    if let Err(e) = workbook.apply(op) {
        panic!("{shown}: {e}");
    }
}

/// Fills cells from rows of inputs, starting at A1 of the first sheet ("" leaves a cell empty).
pub(crate) fn filled(rows: &[&[&str]]) -> Workbook {
    let mut workbook = Workbook::new();
    for (row, inputs) in (0..).zip(rows) {
        for (col, input) in (0..).zip(inputs.iter()) {
            if !input.is_empty() {
                apply(&mut workbook, set(SHEET, row, col, input));
            }
        }
    }
    workbook
}

/// The operation is refused with the code, and the workbook is as it was.
pub(crate) fn refused(workbook: &mut Workbook, op: Op, code: &str) {
    let before = workbook.clone();
    let shown = format!("{op:?}");
    match workbook.apply(op) {
        Ok(()) => panic!("{shown} was applied"),
        Err(e) => assert_eq!(e.code(), code, "{shown}: {e}"),
    }
    assert_eq!(*workbook, before, "{shown}");
}

/// The workbook comes back from its file the same, and is written the same again.
pub(crate) fn round_trips(workbook: &Workbook) {
    let json = file::to_json(workbook);
    let read = file::from_json(&json).unwrap_or_else(|e| panic!("{e}\n{json}"));
    assert_eq!(read, *workbook);
    assert_eq!(file::to_json(&read), json);
}

pub(crate) fn inputs(workbook: &Workbook, sheet: &str) -> Vec<(u32, u32, String)> {
    workbook
        .cells(sheet)
        .unwrap()
        .into_iter()
        .map(|c| (c.row, c.col, c.input))
        .collect()
}
