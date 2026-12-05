//! Reading a workbook by address, and a sheet's summary: what a program asking about a
//! workbook (an agent, later) gets.

use serde_json::json;
use usual_core::{Op, Range, Value, Workbook, parse_range, range_a1};

const S: &str = "sheet-1";

fn op(value: serde_json::Value) -> Op {
    serde_json::from_value(value).unwrap()
}

fn book() -> Workbook {
    let mut workbook = Workbook::new();
    for (row, col, input) in [
        (0, 0, "Item"),
        (0, 1, "Qty"),
        (1, 0, "pen"),
        (1, 1, "3"),
        (2, 1, "=B2*2"),
    ] {
        workbook
            .apply(Op::SetCell {
                sheet: S.into(),
                row,
                col,
                input: input.into(),
            })
            .unwrap();
    }
    for value in [
        json!({"type": "setFormat", "sheet": S, "range": {"startRow": 0, "startCol": 0, "endRow": 0, "endCol": 1}, "format": {"bold": true}}),
        json!({"type": "addTable", "sheet": S, "id": "t", "range": {"startRow": 0, "startCol": 0, "endRow": 2, "endCol": 1}, "name": "Stock", "hasHeader": true}),
        json!({"type": "freeze", "sheet": S, "rows": 1, "columns": 0}),
        json!({"type": "setDefinedName", "definition": {"id": "q", "name": "Pens", "sheet": S, "refersTo": "=$B$2"}}),
        json!({"type": "addChart", "sheet": S, "id": "c", "spec": {"kind": "pie", "series": [{"range": {"sheet": S, "range": {"startRow": 1, "startCol": 1, "endRow": 2, "endCol": 1}}, "rightAxis": false}]}, "anchor": {"row": 4, "col": 3, "dx": 0, "dy": 0}, "width": 100, "height": 100}),
        json!({"type": "merge", "sheet": S, "range": {"startRow": 5, "startCol": 0, "endRow": 5, "endCol": 1}, "how": "all"}),
    ] {
        workbook.apply(op(value)).unwrap();
    }
    workbook
}

#[test]
fn addresses_are_read_as_people_write_them() {
    let cases = [
        ("B3", (2, 1, 2, 1)),
        ("A1:D20", (0, 0, 19, 3)),
        ("D20:A1", (0, 0, 19, 3)),
        ("$A$1:$B$2", (0, 0, 1, 1)),
        ("A:C", (0, 0, 1_048_575, 2)),
        ("2:4", (1, 0, 3, 16_383)),
    ];
    for (address, (start_row, start_col, end_row, end_col)) in cases {
        let range = Range {
            start_row,
            start_col,
            end_row,
            end_col,
        };
        assert_eq!(parse_range(address).unwrap(), range, "{address}");
    }
    assert_eq!(range_a1(parse_range("A:C").unwrap()), "A:C");
    assert_eq!(range_a1(parse_range("2:4").unwrap()), "2:4");
    assert_eq!(range_a1(parse_range("b3").unwrap()), "B3");
    for bad in ["", "A", "A1:", "1A", "A0", "XFE1"] {
        assert!(parse_range(bad).is_err(), "{bad}");
    }
}

#[test]
fn a_range_is_read_with_values_inputs_and_formats_by_sheet_id_or_name() {
    let workbook = book();
    for sheet in [S, "Sheet1", "sheet1"] {
        let read = workbook.read_range(sheet, "A1:B3").unwrap();
        assert_eq!(read.sheet, S);
        assert_eq!(read.address, "A1:B3");
        let row = |r: usize| &read.rows[r];
        assert_eq!(row(0)[0].value, Value::Text("Item".into()));
        assert_eq!(row(0)[0].format.as_ref().and_then(|f| f.bold), Some(true));
        assert_eq!(row(2)[1].input.as_deref(), Some("=B2*2"));
        assert_eq!(row(2)[1].value, Value::Number(6.0));
        assert_eq!(row(2)[0].value, Value::Empty);
        assert_eq!(row(2)[0].input, None);
    }
    // Whole columns are read to the last row used.
    let read = workbook.read_range(S, "B:B").unwrap();
    assert_eq!(read.address, "B1:B6");
    assert_eq!(read.rows.len(), 6);
    assert_eq!(
        workbook.read_range("Nope", "A1").unwrap_err().code(),
        "unknown_sheet"
    );
    assert_eq!(
        workbook.read_range(S, "A1:Z9999").unwrap_err().code(),
        "out_of_bounds"
    );
}

#[test]
fn a_sheet_is_summed_up() {
    let workbook = book();
    let summary = serde_json::to_value(workbook.sheet_summary("Sheet1").unwrap()).unwrap();
    assert_eq!(
        summary,
        json!({
            "id": S,
            "name": "Sheet1",
            "hidden": false,
            "used": "A1:B6",
            "cells": 5,
            "formulas": 1,
            "frozenRows": 1,
            "frozenColumns": 0,
            "merges": ["A6:B6"],
            "tables": [{"id": "t", "name": "Stock", "range": "A1:B3", "hasHeader": true, "columns": ["Item", "Qty"]}],
            "charts": [{"id": "c", "label": "pie", "at": "D5"}],
            "pivots": [],
            "slicers": [],
            "drawings": [],
            "components": [],
            "names": [{"name": "Pens", "refersTo": "=$B$2", "scoped": false}],
            "conditionalRules": 0,
            "validationRanges": 0,
            "comments": 0,
            "notes": 0,
            "links": 0
        })
    );
}
