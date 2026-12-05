use usual_sheets::{CellLink, InsertShift, MAX_ROWS, MergeHow, Op, Workbook};

use super::{SHEET, apply, inputs, range, refused, round_trips, set};

fn link(row: u32, col: u32, url: Option<&str>, text: Option<&str>) -> Op {
    Op::SetLink {
        sheet: SHEET.into(),
        row,
        col,
        url: url.map(Into::into),
        text: text.map(Into::into),
    }
}

fn links(workbook: &Workbook) -> Vec<(u32, u32, String)> {
    workbook
        .links(SHEET)
        .unwrap()
        .into_iter()
        .map(|l| (l.row, l.col, l.url))
        .collect()
}

#[test]
fn a_whole_cell_links_to_a_url_and_the_link_comes_off() {
    let mut workbook = Workbook::new();
    apply(&mut workbook, set(SHEET, 0, 0, "Docs"));
    apply(
        &mut workbook,
        link(0, 0, Some("https://example.com/docs"), None),
    );
    assert_eq!(
        workbook.links(SHEET).unwrap(),
        [CellLink {
            row: 0,
            col: 0,
            url: "https://example.com/docs".into()
        }]
    );
    assert_eq!(inputs(&workbook, SHEET), [(0, 0, "Docs".into())]);
    // Linking again replaces the URL.
    apply(&mut workbook, link(0, 0, Some("#gid=0"), None));
    assert_eq!(links(&workbook), [(0, 0, "#gid=0".into())]);
    apply(&mut workbook, link(0, 0, None, None));
    assert!(workbook.links(SHEET).unwrap().is_empty());
    assert_eq!(inputs(&workbook, SHEET), [(0, 0, "Docs".into())]);
}

#[test]
fn a_link_with_text_types_the_text_into_the_cell() {
    let mut workbook = Workbook::new();
    apply(&mut workbook, set(SHEET, 1, 0, "=A3"));
    apply(
        &mut workbook,
        link(2, 0, Some("mailto:a@example.com"), Some("Write to us")),
    );
    assert_eq!(links(&workbook), [(2, 0, "mailto:a@example.com".into())]);
    let formula = workbook.cell(SHEET, 1, 0).unwrap().unwrap();
    assert_eq!(
        formula.value,
        usual_sheets::Value::Text("Write to us".into())
    );
}

#[test]
fn emptying_or_clearing_a_cell_takes_its_link_off_and_retyping_keeps_it() {
    let mut workbook = Workbook::new();
    for (row, text) in [(0, "a"), (1, "b"), (2, "c")] {
        apply(&mut workbook, link(row, 0, Some("example.com"), Some(text)));
    }
    apply(&mut workbook, set(SHEET, 0, 0, "retyped"));
    apply(&mut workbook, set(SHEET, 1, 0, ""));
    apply(
        &mut workbook,
        Op::ClearCells {
            sheet: SHEET.into(),
            ranges: vec![range(2, 0, 2, 0)],
        },
    );
    assert_eq!(links(&workbook), [(0, 0, "example.com".into())]);
}

#[test]
fn links_move_with_rows_columns_and_cells_and_go_with_deleted_ones() {
    let mut workbook = Workbook::new();
    apply(&mut workbook, link(2, 2, Some("example.com/a"), None));
    apply(&mut workbook, link(5, 1, Some("example.com/b"), None));
    apply(
        &mut workbook,
        Op::InsertRows {
            sheet: SHEET.into(),
            at: 0,
            count: 2,
        },
    );
    assert_eq!(
        links(&workbook),
        [
            (4, 2, "example.com/a".into()),
            (7, 1, "example.com/b".into())
        ]
    );
    apply(
        &mut workbook,
        Op::DeleteColumns {
            sheet: SHEET.into(),
            start: 1,
            end: 1,
        },
    );
    assert_eq!(links(&workbook), [(4, 1, "example.com/a".into())]);
    apply(
        &mut workbook,
        Op::InsertCells {
            sheet: SHEET.into(),
            range: range(0, 1, 0, 1),
            shift: InsertShift::Down,
        },
    );
    assert_eq!(links(&workbook), [(5, 1, "example.com/a".into())]);
    apply(
        &mut workbook,
        Op::DeleteRows {
            sheet: SHEET.into(),
            start: 5,
            end: 5,
        },
    );
    assert!(links(&workbook).is_empty());
}

#[test]
fn merging_drops_the_links_of_the_cells_it_covers() {
    let mut workbook = Workbook::new();
    apply(&mut workbook, link(0, 0, Some("example.com/kept"), None));
    apply(&mut workbook, link(0, 1, Some("example.com/covered"), None));
    apply(
        &mut workbook,
        Op::Merge {
            sheet: SHEET.into(),
            range: range(0, 0, 0, 1),
            how: MergeHow::All,
        },
    );
    assert_eq!(links(&workbook), [(0, 0, "example.com/kept".into())]);
}

#[test]
fn deleted_rows_take_their_links() {
    let mut workbook = Workbook::new();
    apply(&mut workbook, link(0, 0, Some("example.com/a"), None));
    apply(&mut workbook, link(10, 0, Some("example.com/b"), None));
    apply(
        &mut workbook,
        Op::DeleteRows {
            sheet: SHEET.into(),
            start: 5,
            end: usual_sheets::MAX_ROWS - 1,
        },
    );
    assert_eq!(links(&workbook), [(0, 0, "example.com/a".into())]);
}

#[test]
fn links_that_could_not_be_opened_safely_or_are_misplaced_are_refused() {
    let mut workbook = Workbook::new();
    apply(
        &mut workbook,
        Op::Merge {
            sheet: SHEET.into(),
            range: range(0, 0, 1, 1),
            how: MergeHow::All,
        },
    );
    for (op, code) in [
        (
            link(3, 0, Some("javascript:alert(1)"), None),
            "invalid_link",
        ),
        (link(3, 0, Some(" "), None), "invalid_link"),
        (link(3, 0, None, Some("text")), "invalid_link"),
        (link(3, 0, Some("example.com"), Some(" ")), "invalid_link"),
        (link(1, 1, Some("example.com"), None), "invalid_merge"),
        (link(1, 1, Some("example.com"), Some("x")), "invalid_merge"),
        (
            link(MAX_ROWS, 0, Some("example.com"), None),
            "out_of_bounds",
        ),
        // Without text, a link does not grow the sheet as typing does.
        (
            link(usual_sheets::MAX_ROWS, 0, Some("example.com"), None),
            "out_of_bounds",
        ),
        (
            Op::SetLink {
                sheet: "nope".into(),
                row: 0,
                col: 0,
                url: Some("example.com".into()),
                text: None,
            },
            "unknown_sheet",
        ),
    ] {
        refused(&mut workbook, op, code);
    }
}

#[test]
fn links_are_kept_in_the_file_and_copied_with_their_sheet() {
    let mut workbook = Workbook::new();
    apply(
        &mut workbook,
        link(0, 0, Some("https://example.com"), Some("x")),
    );
    apply(&mut workbook, link(3, 4, Some("#gid=0"), None));
    round_trips(&workbook);
    apply(
        &mut workbook,
        Op::DuplicateSheet {
            sheet: SHEET.into(),
            id: "copy".into(),
        },
    );
    assert_eq!(
        workbook.links("copy").unwrap(),
        workbook.links(SHEET).unwrap()
    );
    round_trips(&workbook);
}
