use usual_core::{
    Border, BorderPatch, BorderStyle, Change, Condition, FilterCriteria, FormatPatch, MergeHow, Op,
    SortKey, Value, Workbook,
};

use super::{SHEET, apply, filled, inputs, range, refused};

fn sort(range: usual_core::Range, keys: &[(u32, bool)], has_header: bool) -> Op {
    Op::SortRange {
        sheet: SHEET.into(),
        range,
        keys: keys
            .iter()
            .map(|&(column, ascending)| SortKey { column, ascending })
            .collect(),
        has_header,
    }
}

fn column(workbook: &Workbook, col: u32, rows: std::ops::RangeInclusive<u32>) -> Vec<String> {
    rows.map(|row| {
        workbook
            .cell(SHEET, row, col)
            .unwrap()
            .map(|c| c.input)
            .unwrap_or_default()
    })
    .collect()
}

#[test]
fn rows_are_sorted_by_a_column_below_the_header() {
    let mut workbook = filled(&[
        &["Name", "Amount"],
        &["b", "30"],
        &["a", "10"],
        &["c", "20"],
    ]);
    apply(&mut workbook, sort(range(0, 0, 3, 1), &[(1, true)], true));
    assert_eq!(column(&workbook, 0, 0..=3), ["Name", "a", "c", "b"]);
    assert_eq!(column(&workbook, 1, 0..=3), ["Amount", "10", "20", "30"]);
    apply(&mut workbook, sort(range(0, 0, 3, 1), &[(0, false)], true));
    assert_eq!(column(&workbook, 0, 0..=3), ["Name", "c", "b", "a"]);
    // Without a header, the first row is sorted too.
    apply(&mut workbook, sort(range(0, 0, 3, 1), &[(0, true)], false));
    assert_eq!(column(&workbook, 0, 0..=3), ["a", "b", "c", "Name"]);
}

#[test]
fn sheets_order_puts_numbers_then_text_then_booleans_then_errors_and_empty_cells_last() {
    let mut workbook = filled(&[
        &[""],
        &["TRUE"],
        &["banana"],
        &["=1/0"],
        &["10"],
        &["Apple"],
        &["FALSE"],
        &["-2"],
        &["apple2"],
    ]);
    apply(&mut workbook, sort(range(0, 0, 8, 0), &[(0, true)], false));
    assert_eq!(
        column(&workbook, 0, 0..=8),
        [
            "-2", "10", "Apple", "apple2", "banana", "FALSE", "TRUE", "=1/0", ""
        ]
    );
    apply(&mut workbook, sort(range(0, 0, 8, 0), &[(0, false)], false));
    assert_eq!(
        column(&workbook, 0, 0..=8),
        [
            "=1/0", "TRUE", "FALSE", "banana", "apple2", "Apple", "10", "-2", ""
        ]
    );
}

#[test]
fn later_keys_decide_ties_and_equal_rows_keep_their_order() {
    let mut workbook = filled(&[
        &["x", "2", "first"],
        &["y", "1", "second"],
        &["x", "1", "third"],
        &["X", "2", "fourth"],
    ]);
    apply(
        &mut workbook,
        sort(range(0, 0, 3, 2), &[(0, true), (1, false)], false),
    );
    assert_eq!(
        column(&workbook, 2, 0..=3),
        ["first", "fourth", "third", "second"]
    );
}

#[test]
fn formulas_move_as_if_copied_and_references_from_outside_stay() {
    let mut workbook = filled(&[
        &["3", "=A1*10", "=SUM($A$1:$A$3)"],
        &["1", "=A2*10", ""],
        &["2", "=A3*10", ""],
    ]);
    apply(&mut workbook, super::set(SHEET, 5, 0, "=B1"));
    apply(&mut workbook, sort(range(0, 0, 2, 2), &[(0, true)], false));
    assert_eq!(column(&workbook, 1, 0..=2), ["=A1*10", "=A2*10", "=A3*10"]);
    assert_eq!(column(&workbook, 2, 0..=2), ["", "", "=SUM($A$1:$A$3)"]);
    let value = |row, col| workbook.cell(SHEET, row, col).unwrap().unwrap().value;
    assert_eq!(value(0, 1), Value::Number(10.0));
    assert_eq!(value(2, 2), Value::Number(6.0));
    // A formula outside the range keeps pointing at the same cell, which now holds another row.
    assert_eq!(inputs(&workbook, SHEET).last().unwrap().2, "=B1");
    assert_eq!(value(5, 0), Value::Number(10.0));
}

#[test]
fn cells_outside_the_ranges_columns_stay() {
    let mut workbook = filled(&[&["2", "b", "kept 1"], &["1", "a", "kept 2"]]);
    apply(&mut workbook, sort(range(0, 0, 1, 1), &[(0, true)], false));
    assert_eq!(column(&workbook, 1, 0..=1), ["a", "b"]);
    assert_eq!(column(&workbook, 2, 0..=1), ["kept 1", "kept 2"]);
}

#[test]
fn formats_side_borders_links_comments_and_one_row_merges_move_with_their_rows() {
    let mut workbook = filled(&[&["2", "b"], &["1", "a"], &["3", "c"]]);
    apply(
        &mut workbook,
        Op::SetFormat {
            sheet: SHEET.into(),
            range: range(0, 0, 0, 1),
            format: FormatPatch {
                bold: Change::Set(true),
                ..FormatPatch::default()
            },
        },
    );
    let line = Border {
        style: BorderStyle::Solid,
        color: "#000000".into(),
    };
    apply(
        &mut workbook,
        Op::SetBorders {
            sheet: SHEET.into(),
            range: range(0, 0, 0, 0),
            borders: BorderPatch {
                left: Change::Set(line.clone()),
                bottom: Change::Set(line.clone()),
                ..BorderPatch::default()
            },
        },
    );
    apply(
        &mut workbook,
        Op::SetLink {
            sheet: SHEET.into(),
            row: 0,
            col: 1,
            url: Some("example.com".into()),
            text: None,
        },
    );
    apply(
        &mut workbook,
        Op::AddComment {
            sheet: SHEET.into(),
            anchor: usual_core::CommentAnchor::Cell { row: 1, col: 0 },
            id: "c".into(),
            author: "a".into(),
            text: "on the 1".into(),
            at: 0.0,
            element: None,
        },
    );
    apply(&mut workbook, super::set(SHEET, 2, 3, "merged"));
    apply(
        &mut workbook,
        Op::Merge {
            sheet: SHEET.into(),
            range: range(2, 2, 2, 3),
            how: MergeHow::All,
        },
    );
    apply(&mut workbook, sort(range(0, 0, 2, 3), &[(0, true)], false));
    // The 2 row (bold, left line, link) is now second; the 1 row (comment) first; the 3 row
    // (merge) third.
    assert_eq!(column(&workbook, 0, 0..=2), ["1", "2", "3"]);
    let bold: Vec<_> = workbook
        .formats(SHEET)
        .unwrap()
        .into_iter()
        .map(|f| (f.row, f.col))
        .collect();
    assert_eq!(bold, [(1, 0), (1, 1)]);
    let borders = workbook.borders(SHEET).unwrap();
    let vertical: Vec<_> = borders.vertical.iter().map(|e| (e.row, e.col)).collect();
    assert_eq!(vertical, [(1, 0)]);
    // A line between rows stays where it was.
    let horizontal: Vec<_> = borders.horizontal.iter().map(|e| (e.row, e.col)).collect();
    assert_eq!(horizontal, [(1, 0)]);
    let linked = &workbook.links(SHEET).unwrap()[0];
    assert_eq!((linked.row, linked.col), (1, 1));
    let thread = &workbook.comments(SHEET).unwrap()[0];
    assert_eq!((thread.row, thread.col), (0, 0));
    assert_eq!(workbook.merges(SHEET).unwrap(), [range(2, 2, 2, 3)]);
}

#[test]
fn a_merge_across_rows_or_partly_in_the_range_is_refused_and_so_are_bad_keys() {
    let mut workbook = filled(&[&["2"], &["1"], &["3"]]);
    for (op, code) in [
        (sort(range(0, 0, 2, 0), &[], false), "invalid_filter"),
        (
            sort(range(0, 0, 2, 0), &[(1, true)], false),
            "invalid_filter",
        ),
        (
            sort(range(0, 0, usual_core::MAX_ROWS, 0), &[(0, true)], false),
            "out_of_bounds",
        ),
        (
            sort(range(2, 0, 0, 0), &[(0, true)], false),
            "out_of_bounds",
        ),
    ] {
        refused(&mut workbook, op, code);
    }
    apply(
        &mut workbook,
        Op::Merge {
            sheet: SHEET.into(),
            range: range(1, 1, 2, 1),
            how: MergeHow::All,
        },
    );
    refused(
        &mut workbook,
        sort(range(0, 0, 2, 1), &[(0, true)], false),
        "invalid_filter",
    );
    apply(
        &mut workbook,
        Op::Unmerge {
            sheet: SHEET.into(),
            range: range(1, 1, 1, 1),
        },
    );
    apply(
        &mut workbook,
        Op::Merge {
            sheet: SHEET.into(),
            range: range(1, 1, 1, 2),
            how: MergeHow::All,
        },
    );
    refused(
        &mut workbook,
        sort(range(0, 0, 2, 1), &[(0, true)], false),
        "invalid_filter",
    );
    // A header-only range, and a range already in order, change nothing.
    let before = workbook.clone();
    apply(&mut workbook, sort(range(0, 0, 0, 0), &[(0, true)], true));
    apply(&mut workbook, sort(range(1, 0, 1, 0), &[(0, true)], false));
    assert_eq!(workbook, before);
}

#[test]
fn sorting_by_a_filters_column_sorts_its_range_and_the_filter_follows() {
    let mut workbook = filled(&[
        &["Name", "Amount"],
        &["b", "30"],
        &["a", "10"],
        &["c", "20"],
        &["outside", "0"],
    ]);
    apply(
        &mut workbook,
        Op::SetFilter {
            sheet: SHEET.into(),
            range: Some(range(0, 0, 3, 1)),
        },
    );
    apply(
        &mut workbook,
        Op::SetFilterCriteria {
            sheet: SHEET.into(),
            column: 1,
            criteria: Some(FilterCriteria {
                condition: Some(Condition::GreaterThan { value: 15.0 }),
                ..FilterCriteria::default()
            }),
        },
    );
    assert_eq!(workbook.filtered_rows(SHEET).unwrap(), [2]);
    apply(
        &mut workbook,
        Op::SortFilter {
            sheet: SHEET.into(),
            column: 1,
            ascending: false,
        },
    );
    assert_eq!(
        column(&workbook, 0, 0..=4),
        ["Name", "b", "c", "a", "outside"]
    );
    assert_eq!(workbook.filtered_rows(SHEET).unwrap(), [3]);
    refused(
        &mut workbook,
        Op::SortFilter {
            sheet: SHEET.into(),
            column: 2,
            ascending: true,
        },
        "invalid_filter",
    );
}
