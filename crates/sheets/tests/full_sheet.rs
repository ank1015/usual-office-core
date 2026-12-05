//! A sheet has Excel's 1,048,576 rows and 16,384 columns. What works on whole rows, whole
//! columns or the whole sheet reads only the part that holds anything: each test here would
//! take hours if it walked every row or every cell.

mod common;

use common::{FIRST, book, n, set, t, value};
use serde_json::json;
use usual_sheets::{CellRef, MAX_COLS, MAX_ROWS, Op, Range, Value, Workbook};

/// Whole columns, by index: `columns(0, 1)` is A:B.
fn columns(first: u32, last: u32) -> Range {
    Range {
        start_row: 0,
        start_col: first,
        end_row: MAX_ROWS - 1,
        end_col: last,
    }
}

fn rows(first: u32, last: u32) -> Range {
    Range {
        start_row: first,
        start_col: 0,
        end_row: last,
        end_col: MAX_COLS - 1,
    }
}

fn sheet() -> Range {
    columns(0, MAX_COLS - 1)
}

fn range_json(range: Range) -> serde_json::Value {
    serde_json::to_value(range).unwrap()
}

/// An operation from its JSON, as the app sends it.
fn op(value: serde_json::Value) -> Op {
    let shown = value.to_string();
    serde_json::from_value(value).unwrap_or_else(|e| panic!("{e}: {shown}"))
}

fn apply(workbook: &mut Workbook, value: serde_json::Value) {
    let shown = value.to_string();
    workbook
        .apply(op(value))
        .unwrap_or_else(|e| panic!("{shown}: {e}"));
}

/// A small table in A1:C5 with a header, and something far down and far right.
fn data() -> Workbook {
    book(&[
        ("A1", "Name"),
        ("B1", "Count"),
        ("C1", "Text"),
        ("A2", "pear"),
        ("B2", "3"),
        ("C2", "a,b"),
        ("A3", "apple"),
        ("B3", "1"),
        ("C3", "c,d"),
        ("A4", "fig"),
        ("B4", "2"),
        ("C4", "e,f"),
        ("A5", "apple"),
        ("B5", "1"),
        ("C5", "g,h"),
    ])
}

fn column(workbook: &Workbook, col: &str, count: u32) -> Vec<Value> {
    (1..=count)
        .map(|row| value(workbook, &format!("{col}{row}")))
        .collect()
}

#[test]
fn formulas_over_whole_columns_read_only_the_used_rows() {
    let mut workbook = data();
    set(&mut workbook, "E1", "=SUM(B:B)");
    set(&mut workbook, "E2", "=VLOOKUP(\"fig\", A:D, 2, FALSE)");
    set(&mut workbook, "E3", "=COUNTIF(A:A, \"apple\")");
    set(&mut workbook, "E4", "=MATCH(\"fig\", A:A, 0)");
    set(&mut workbook, "E5", "=SUMIF(A:A, \"apple\", B:B)");
    set(&mut workbook, "E6", "=XLOOKUP(\"pear\", A:A, B:B)");
    set(&mut workbook, "E7", "=COUNTA(1:1)");
    set(&mut workbook, "XFD2", "=SUM(A:D)");
    set(&mut workbook, "E9", "=COUNTBLANK(A:A)");
    set(&mut workbook, "E10", "=ROWS(A:A)*COLUMNS(1:1)");
    set(&mut workbook, "XFD1048576", "100");
    set(&mut workbook, "E11", "=SUM(XFD:XFD)+INDEX(A:A, 1048576)");
    assert_eq!(value(&workbook, "E1"), n(7.0));
    assert_eq!(value(&workbook, "E2"), n(2.0));
    assert_eq!(value(&workbook, "E3"), n(2.0));
    assert_eq!(value(&workbook, "E4"), n(4.0));
    assert_eq!(value(&workbook, "E5"), n(2.0));
    assert_eq!(value(&workbook, "E6"), n(3.0));
    assert_eq!(value(&workbook, "E7"), n(4.0));
    assert_eq!(value(&workbook, "XFD2"), n(7.0));
    assert_eq!(value(&workbook, "E9"), n(f64::from(MAX_ROWS) - 5.0));
    assert_eq!(
        value(&workbook, "E10"),
        n(f64::from(MAX_ROWS) * f64::from(MAX_COLS))
    );
    assert_eq!(value(&workbook, "E11"), n(107.0));
}

#[test]
fn sorting_whole_columns_sorts_the_used_rows() {
    let mut workbook = data();
    apply(
        &mut workbook,
        json!({"type": "sortData", "sheet": FIRST, "range": range_json(columns(0, 2)),
            "options": {"axis": "rows", "hasHeader": true,
                "keys": [{"index": 0, "order": {"type": "values", "ascending": true}}]}}),
    );
    assert_eq!(
        column(&workbook, "A", 6),
        [
            t("Name"),
            t("apple"),
            t("apple"),
            t("fig"),
            t("pear"),
            Value::Empty
        ]
    );
    apply(
        &mut workbook,
        json!({"type": "sortRange", "sheet": FIRST, "range": range_json(columns(0, 2)),
            "keys": [{"column": 1, "ascending": false}], "hasHeader": true}),
    );
    assert_eq!(value(&workbook, "B2"), n(3.0));
    // A whole sheet sorted by columns: only the used columns move.
    apply(
        &mut workbook,
        json!({"type": "sortData", "sheet": FIRST, "range": range_json(sheet()),
            "options": {"axis": "columns", "hasHeader": false,
                "keys": [{"index": 0, "order": {"type": "values", "ascending": true}}]}}),
    );
    assert_eq!(value(&workbook, "A1"), t("Count"));
}

#[test]
fn filters_and_duplicates_on_whole_columns() {
    let mut workbook = data();
    apply(
        &mut workbook,
        json!({"type": "setFilter", "sheet": FIRST, "range": range_json(columns(0, 2))}),
    );
    apply(
        &mut workbook,
        json!({"type": "setFilterCriteria", "sheet": FIRST, "column": 0,
            "criteria": {"hiddenValues": ["apple"]}}),
    );
    assert_eq!(workbook.filtered_rows(FIRST).unwrap(), [2, 4]);
    apply(
        &mut workbook,
        json!({"type": "sortFilter", "sheet": FIRST, "column": 1, "ascending": true}),
    );
    apply(
        &mut workbook,
        json!({"type": "setFilter", "sheet": FIRST, "range": null}),
    );

    let mut workbook = data();
    assert_eq!(
        workbook
            .duplicate_rows(FIRST, columns(0, 1), &[0, 1], true)
            .unwrap(),
        [4]
    );
    apply(
        &mut workbook,
        json!({"type": "removeDuplicates", "sheet": FIRST, "range": range_json(columns(0, 1)),
            "columns": [0, 1], "hasHeader": true}),
    );
    assert_eq!(value(&workbook, "A5"), Value::Empty);
    assert_eq!(value(&workbook, "C5"), t("g,h"));
}

#[test]
fn validation_on_whole_columns() {
    let mut workbook = data();
    apply(
        &mut workbook,
        json!({"type": "setDataValidation", "sheet": FIRST, "range": range_json(columns(1, 1)),
            "rule": {"criteria": {"type": "wholeNumber",
                "comparison": {"operator": "less", "first": {"type": "value", "value": 3}}},
                "ignoreBlank": true}}),
    );
    assert_eq!(
        workbook.invalid_cells(FIRST, sheet()).unwrap(),
        [CellRef { row: 0, col: 1 }, CellRef { row: 1, col: 1 }]
    );
    assert!(
        workbook
            .data_validation(
                FIRST,
                CellRef {
                    row: MAX_ROWS - 1,
                    col: 1
                }
            )
            .unwrap()
            .is_some()
    );
    apply(
        &mut workbook,
        json!({"type": "setDataValidation", "sheet": FIRST, "range": range_json(sheet())}),
    );
    assert!(workbook.invalid_cells(FIRST, sheet()).unwrap().is_empty());
}

#[test]
fn text_to_columns_and_flash_fill_on_whole_columns() {
    let mut workbook = data();
    let preview = workbook
        .split_text_preview(
            FIRST,
            Range {
                start_row: 1,
                ..columns(2, 2)
            },
            &[usual_sheets::SplitDelimiter::Comma],
            &usual_sheets::SplitOptions::default(),
        )
        .unwrap();
    assert!(!preview.writes.is_empty());
    apply(
        &mut workbook,
        json!({"type": "splitTextToColumns", "sheet": FIRST,
            "range": range_json(Range { start_row: 1, ..columns(2, 2) }),
            "delimiters": [{"type": "comma"}], "overwrite": true}),
    );
    assert_eq!(value(&workbook, "C2"), t("a"));
    assert_eq!(value(&workbook, "D5"), t("h"));

    let mut workbook = book(&[("A1", "Ann Lee"), ("A2", "Bo Chan"), ("B1", "Ann")]);
    let writes = workbook
        .flash_fill_preview(FIRST, columns(0, 0), 1)
        .unwrap();
    assert_eq!(writes.len(), 1);
    apply(
        &mut workbook,
        json!({"type": "flashFill", "sheet": FIRST, "source": range_json(columns(0, 0)),
            "outputColumn": 1}),
    );
    assert_eq!(value(&workbook, "B2"), t("Bo"));
}

#[test]
fn outlines_on_whole_rows_and_the_whole_sheet() {
    let mut workbook = book(&[("A1", "1"), ("A2", "2"), ("A3", "=SUM(A1:A2)")]);
    apply(
        &mut workbook,
        json!({"type": "autoOutline", "sheet": FIRST, "id": "auto"}),
    );
    assert!(!workbook.outline_groups(FIRST).unwrap().is_empty());
    apply(
        &mut workbook,
        json!({"type": "clearOutline", "sheet": FIRST}),
    );
    apply(
        &mut workbook,
        json!({"type": "groupLines", "sheet": FIRST, "axis": "rows", "start": 0,
            "end": MAX_ROWS - 1, "id": "all"}),
    );
    apply(
        &mut workbook,
        json!({"type": "setOutlineCollapsed", "sheet": FIRST, "id": "all", "collapsed": true}),
    );
    apply(
        &mut workbook,
        json!({"type": "setOutlineLevel", "sheet": FIRST, "axis": "rows", "level": 2}),
    );
    apply(
        &mut workbook,
        json!({"type": "groupLines", "sheet": FIRST, "axis": "columns", "start": 0,
            "end": MAX_COLS - 1, "id": "cols"}),
    );
    workbook.layout(FIRST).unwrap();
}

#[test]
fn conditional_formats_on_the_whole_sheet() {
    let mut workbook = data();
    let bold = json!({"bold": true});
    for (id, effect) in [
        (
            "duplicate",
            json!({"type": "duplicate", "unique": false, "format": bold}),
        ),
        (
            "scale",
            json!({"type": "colorScale", "stops": [
                {"at": {"type": "min"}, "color": "#ffffff"},
                {"at": {"type": "max"}, "color": "#ff0000"}]}),
        ),
        (
            "blank",
            json!({"type": "condition", "condition": {"type": "isEmpty"}, "format": bold}),
        ),
        (
            "top",
            json!({"type": "rank", "bottom": false, "percent": false, "count": 2, "format": bold}),
        ),
    ] {
        apply(
            &mut workbook,
            json!({"type": "setConditionalRule", "sheet": FIRST,
                "rule": {"id": id, "ranges": [range_json(sheet())], "effect": effect}}),
        );
    }
    let view = Range {
        start_row: 0,
        start_col: 0,
        end_row: 40,
        end_col: 20,
    };
    let formats = workbook.conditional_formats(FIRST, view).unwrap();
    // Every cell but the nine texts that appear once has a format.
    assert_eq!(formats.len(), 41 * 21 - 9);
    let far = Range {
        start_row: MAX_ROWS - 40,
        start_col: MAX_COLS - 20,
        end_row: MAX_ROWS - 1,
        end_col: MAX_COLS - 1,
    };
    assert_eq!(
        workbook.conditional_formats(FIRST, far).unwrap().len(),
        40 * 20
    );
    // Clearing the whole sheet's formats takes the rules off.
    apply(
        &mut workbook,
        json!({"type": "clearConditionalRules", "sheet": FIRST, "range": range_json(sheet())}),
    );
    assert!(workbook.conditional_rules(FIRST).unwrap().is_empty());
}

#[test]
fn formats_borders_and_styles_on_whole_columns_and_the_sheet() {
    let mut workbook = data();
    let pen = json!({"style": "solid", "color": "#000000"});
    for value in [
        json!({"type": "setFormat", "sheet": FIRST, "range": range_json(columns(1, 1)),
            "format": {"bold": true}}),
        json!({"type": "setBorders", "sheet": FIRST, "range": range_json(sheet()),
            "borders": {"top": pen}}),
        json!({"type": "applyBorderPreset", "sheet": FIRST, "range": range_json(rows(0, 0)),
            "preset": "all", "pen": pen}),
        json!({"type": "applyBorderPreset", "sheet": FIRST, "range": range_json(sheet()),
            "preset": "thickOutside", "pen": pen}),
        json!({"type": "applyCellStyle", "sheet": FIRST, "range": range_json(columns(2, 3)),
            "style": {"type": "good"}}),
        json!({"type": "setColumnWidth", "sheet": FIRST, "start": 0, "end": MAX_COLS - 1,
            "width": 80}),
        json!({"type": "setRowHeight", "sheet": FIRST, "start": 0, "end": MAX_ROWS - 1,
            "height": 30}),
        json!({"type": "hideRows", "sheet": FIRST, "start": 10, "end": MAX_ROWS - 1}),
        json!({"type": "insertColumns", "sheet": FIRST, "at": 1, "count": 1}),
        json!({"type": "deleteRows", "sheet": FIRST, "start": 1, "end": 1}),
        json!({"type": "insertRows", "sheet": FIRST, "at": 0, "count": 3}),
        json!({"type": "clearSelection", "sheet": FIRST, "ranges": [range_json(sheet())],
            "mode": "formats"}),
        json!({"type": "setFormat", "sheet": FIRST, "range": range_json(sheet()),
            "format": {"numberFormat": {"kind": "percent"}}}),
        json!({"type": "clearSelection", "sheet": FIRST, "ranges": [range_json(sheet())],
            "mode": "all"}),
    ] {
        apply(&mut workbook, value);
    }
    assert!(workbook.cells(FIRST).unwrap().is_empty());
    assert!(workbook.format_regions(FIRST).unwrap().len() <= 1);
}

#[test]
fn copying_and_pasting_whole_columns() {
    let mut workbook = data();
    let copied = workbook.copy_range(FIRST, columns(0, 1)).unwrap();
    assert_eq!(copied.cells.len(), 10);
    apply(
        &mut workbook,
        json!({"type": "pasteRange", "sheet": FIRST, "at": {"row": 0, "col": 5},
            "source": copied, "mode": "withSourceWidths"}),
    );
    assert_eq!(value(&workbook, "F3"), t("apple"));
    let column_b = workbook.copy_range(FIRST, columns(1, 1)).unwrap();
    apply(
        &mut workbook,
        json!({"type": "insertCopiedCells", "sheet": FIRST, "at": {"row": 0, "col": 0},
            "source": column_b, "shift": "right"}),
    );
    assert_eq!(value(&workbook, "A1"), t("Count"));
    let row = workbook.copy_range(FIRST, rows(0, 0)).unwrap();
    apply(
        &mut workbook,
        json!({"type": "pasteRange", "sheet": FIRST, "at": {"row": 20, "col": 0},
            "source": row, "mode": "withSourceWidths"}),
    );
    assert_eq!(value(&workbook, "A21"), t("Count"));
    workbook.copy_sheet(FIRST).unwrap();
    apply(
        &mut workbook,
        json!({"type": "duplicateSheet", "sheet": FIRST, "id": "copy"}),
    );
}

#[test]
fn tables_charts_pivots_and_print_areas_on_whole_columns() {
    let mut workbook = data();
    apply(
        &mut workbook,
        json!({"type": "addChart", "sheet": FIRST, "id": "chart",
            "spec": {"kind": "column", "legend": "bottom", "header": true,
                "labels": {"sheet": FIRST, "range": range_json(columns(0, 0))},
                "series": [{"range": {"sheet": FIRST, "range": range_json(columns(1, 1))}}]},
            "anchor": {"row": 1, "col": 6, "dx": 0, "dy": 0}, "width": 300, "height": 200}),
    );
    let chart = workbook.chart_data(FIRST, "chart").unwrap();
    assert_eq!(chart.labels.len(), 4);
    apply(
        &mut workbook,
        json!({"type": "setPivotTable", "sheet": FIRST, "pivot": {"id": "pivot",
            "anchor": {"row": 0, "col": 10},
            "source": {"type": "range", "sheet": FIRST, "range": range_json(columns(0, 1))},
            "rows": [0], "columns": [],
            "measures": [{"field": 1, "aggregate": "sum"}], "filters": []}}),
    );
    workbook.pivot_data(FIRST, "pivot").unwrap();
    apply(
        &mut workbook,
        json!({"type": "setPrintAreas", "sheet": FIRST, "areas": [range_json(columns(0, 3))]}),
    );
    let pages = workbook
        .print_plan(&serde_json::from_value(json!({"sheet": FIRST, "scope": "sheet"})).unwrap())
        .unwrap();
    assert_eq!(pages.len(), 1);
    let pages = workbook
        .print_plan(
            &serde_json::from_value(json!({"sheet": FIRST, "scope": "selection",
                "selection": range_json(sheet()), "ignorePrintArea": true}))
            .unwrap(),
        )
        .unwrap();
    assert!(!pages.is_empty());
    apply(
        &mut workbook,
        json!({"type": "addTable", "sheet": "sheet-1", "id": "t", "range": range_json(
            Range { start_row: 0, start_col: 20, end_row: MAX_ROWS - 1, end_col: 21 }),
            "name": "Everything", "hasHeader": true}),
    );
    set(&mut workbook, "X1", "=SUM(Everything[Column 1])");
    set(&mut workbook, "U2", "5");
    assert_eq!(value(&workbook, "X1"), n(5.0));
    workbook.tables(FIRST).unwrap();
}

#[test]
fn inserting_and_deleting_keep_whole_column_formats_and_validation_whole() {
    let mut workbook = data();
    apply(
        &mut workbook,
        json!({"type": "setFormat", "sheet": FIRST, "range": range_json(columns(1, 1)),
            "format": {"italic": true}}),
    );
    apply(
        &mut workbook,
        json!({"type": "insertColumns", "sheet": FIRST, "at": 0, "count": 2}),
    );
    let regions = workbook.format_regions(FIRST).unwrap();
    assert_eq!(regions.len(), 1);
    assert_eq!(regions[0].range, columns(3, 3));
    apply(
        &mut workbook,
        json!({"type": "insertRows", "sheet": FIRST, "at": 0, "count": 2}),
    );
    // The format pushed down keeps covering its whole column: its last rows go off the sheet.
    let regions = workbook.format_regions(FIRST).unwrap();
    assert_eq!(regions[0].range, columns(3, 3));
    apply(
        &mut workbook,
        json!({"type": "deleteColumns", "sheet": FIRST, "start": 0, "end": 2}),
    );
    assert_eq!(
        workbook.format_regions(FIRST).unwrap()[0].range,
        columns(0, 0)
    );
}

#[test]
fn validation_lists_and_circles_read_whole_columns_to_their_used_rows() {
    let mut workbook = data();
    apply(
        &mut workbook,
        json!({"type": "setDataValidation", "sheet": FIRST, "range": range_json(columns(5, 5)),
            "rule": {"criteria": {"type": "list", "source": {"type": "range",
                "source": {"sheet": FIRST, "range": range_json(columns(0, 0))}}},
                "ignoreBlank": true}}),
    );
    assert_eq!(
        workbook
            .validation_choices(FIRST, CellRef { row: 9, col: 5 })
            .unwrap()
            .len(),
        5
    );
    // Blanks pass this rule, so every row would be checked if the column were read whole.
    apply(
        &mut workbook,
        json!({"type": "setDataValidation", "sheet": FIRST, "range": range_json(columns(1, 1)),
            "rule": {"criteria": {"type": "custom", "formula": "=OR(B1=\"\", B1<3)"},
                "ignoreBlank": false}}),
    );
    assert_eq!(
        workbook.invalid_cells(FIRST, sheet()).unwrap(),
        [CellRef { row: 0, col: 1 }, CellRef { row: 1, col: 1 }]
    );
}

#[test]
fn whole_columns_merge_hide_and_freeze() {
    let mut workbook = book(&[("A1", "kept")]);
    apply(
        &mut workbook,
        json!({"type": "merge", "sheet": FIRST, "range": range_json(columns(0, 1)), "how": "all"}),
    );
    assert_eq!(workbook.merges(FIRST).unwrap(), [columns(0, 1)]);
    apply(
        &mut workbook,
        json!({"type": "unmerge", "sheet": FIRST, "range": range_json(sheet())}),
    );
    apply(
        &mut workbook,
        json!({"type": "hideColumns", "sheet": FIRST, "start": 1, "end": MAX_COLS - 1}),
    );
    apply(
        &mut workbook,
        json!({"type": "freeze", "sheet": FIRST, "rows": 1, "columns": 1}),
    );
    let layout = workbook.layout(FIRST).unwrap();
    assert_eq!(layout.columns.len(), 1);
    assert_eq!(layout.columns[0].end, Some(MAX_COLS - 1));
}
