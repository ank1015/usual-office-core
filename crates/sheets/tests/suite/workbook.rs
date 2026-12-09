//! Core workbook structure, formatting, number formats, tables, filters, charts, comments, and data tools.

use serde_json::json;
use usual_sheets::{NumberFormat, NumberFormatKind, Op, Range, SortKey, Value, Workbook, numfmt};

const S: &str = "sheet-1";

fn range(r1: u32, c1: u32, r2: u32, c2: u32) -> Range {
    Range {
        start_row: r1,
        start_col: c1,
        end_row: r2,
        end_col: c2,
    }
}

fn op(v: serde_json::Value) -> Op {
    serde_json::from_value(v).unwrap()
}

#[test]
fn sheet_structure_rows_columns_move_and_clear() {
    let mut wb = Workbook::new();
    wb.apply_ops_with_reverse(vec![
        Op::SetCell {
            sheet: S.into(),
            row: 0,
            col: 0,
            input: "10".into(),
        },
        Op::SetCell {
            sheet: S.into(),
            row: 1,
            col: 0,
            input: "=A1*2".into(),
        },
        Op::InsertRows {
            sheet: S.into(),
            at: 0,
            count: 1,
        },
    ])
    .unwrap();
    assert_eq!(
        wb.cell(S, 1, 0).unwrap().unwrap().value,
        Value::Number(10.0)
    );
    assert_eq!(wb.cell(S, 2, 0).unwrap().unwrap().input, "=A2*2");
    assert_eq!(
        wb.cell(S, 2, 0).unwrap().unwrap().value,
        Value::Number(20.0)
    );

    wb.apply(op(json!({
        "type": "moveRange",
        "sheet": S,
        "sourceSheet": S,
        "sources": [{"startRow": 1, "startCol": 0, "endRow": 1, "endCol": 0}],
        "at": {"row": 1, "col": 2}
    })))
    .unwrap();
    assert!(wb.cell(S, 1, 0).unwrap().is_none());
    assert_eq!(
        wb.cell(S, 1, 2).unwrap().unwrap().value,
        Value::Number(10.0)
    );
    assert_eq!(wb.cell(S, 2, 0).unwrap().unwrap().input, "=C2*2");

    wb.apply(Op::AddSheet {
        id: "s2".into(),
        name: "Two".into(),
    })
    .unwrap();
    wb.apply(op(json!({"type": "hideSheet", "sheet": "s2"})))
        .unwrap();
    assert!(wb.sheets().iter().find(|s| s.id == "s2").unwrap().hidden);
    wb.apply(op(json!({"type": "removeSheet", "sheet": "s2"})))
        .unwrap();
    assert_eq!(wb.sheets().len(), 1);
}

#[test]
fn formatting_merges_and_number_formats() {
    let mut wb = Workbook::new();
    wb.apply_ops_with_reverse(vec![
        Op::SetCell {
            sheet: S.into(),
            row: 0,
            col: 0,
            input: "1234.5".into(),
        },
        op(json!({
            "type": "setFormat",
            "sheet": S,
            "range": {"startRow": 0, "startCol": 0, "endRow": 0, "endCol": 0},
            "format": {"bold": true, "numberFormat": {"kind": "currency"}}
        })),
    ])
    .unwrap();
    let cell = wb.cell(S, 0, 0).unwrap().unwrap();
    assert_eq!(wb.format(S, 0, 0).unwrap().bold, Some(true));
    assert_eq!(cell.display, "$1,234.50");

    assert_eq!(
        numfmt::format_number(
            0.25,
            Some(&NumberFormat {
                kind: NumberFormatKind::Percent,
                pattern: None,
            }),
        )
        .text,
        "25.00%"
    );
    assert_eq!(
        numfmt::format_number(
            1234.5,
            Some(&NumberFormat {
                kind: NumberFormatKind::Custom,
                pattern: Some("#,##0.00".into()),
            }),
        )
        .text,
        "1,234.50"
    );
    assert!(numfmt::is_valid_pattern("0.00"));
}

#[test]
fn tables_sorting_filters_charts_comments_and_data_tools() {
    let mut wb = Workbook::new();
    for (r, (name, val)) in [
        ("Name", "Score"),
        ("Charlie", "30"),
        ("Alice", "10"),
        ("Bob", "20"),
        ("Alice", "10"),
    ]
    .into_iter()
    .enumerate()
    {
        wb.apply_ops_with_reverse(vec![
            Op::SetCell {
                sheet: S.into(),
                row: r as u32,
                col: 0,
                input: name.into(),
            },
            Op::SetCell {
                sheet: S.into(),
                row: r as u32,
                col: 1,
                input: val.into(),
            },
        ])
        .unwrap();
    }

    wb.apply(op(json!({
        "type": "removeDuplicates",
        "sheet": S,
        "range": {"startRow": 0, "startCol": 0, "endRow": 4, "endCol": 1},
        "columns": [0, 1],
        "hasHeader": true
    })))
    .unwrap();
    assert!(wb.cell(S, 4, 0).unwrap().is_none());

    wb.apply(Op::SortRange {
        sheet: S.into(),
        range: range(0, 0, 3, 1),
        keys: vec![SortKey {
            column: 0,
            ascending: true,
        }],
        has_header: true,
    })
    .unwrap();
    assert_eq!(wb.cell(S, 1, 0).unwrap().unwrap().display, "Alice");
    assert_eq!(wb.cell(S, 2, 0).unwrap().unwrap().display, "Bob");
    assert_eq!(wb.cell(S, 3, 0).unwrap().unwrap().display, "Charlie");

    wb.apply_ops_with_reverse(vec![
        op(json!({"type": "addTable", "sheet": S, "id": "t1", "name": "Scores", "range": {"startRow": 0, "startCol": 0, "endRow": 3, "endCol": 1}, "hasHeader": true})),
        op(json!({"type": "addChart", "sheet": S, "id": "c1", "spec": {"kind": "column", "labels": {"sheet": S, "range": {"startRow": 1, "startCol": 0, "endRow": 3, "endCol": 0}}, "series": [{"range": {"sheet": S, "range": {"startRow": 1, "startCol": 1, "endRow": 3, "endCol": 1}}, "rightAxis": false}]}, "anchor": {"row": 0, "col": 3, "dx": 0, "dy": 0}, "width": 400, "height": 260})),
        op(json!({"type": "addComment", "sheet": S, "row": 1, "col": 0, "id": "cm1", "author": "Ada", "text": "Top", "at": 1_700_000_000_000.0_f64})),
    ])
    .unwrap();
    assert_eq!(wb.tables(S).unwrap().len(), 1);
    assert_eq!(wb.charts(S).unwrap().len(), 1);
    assert_eq!(wb.comments(S).unwrap().len(), 1);
}
